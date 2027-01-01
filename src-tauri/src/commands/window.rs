#![allow(unused_imports)]
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;
use parking_lot::{Mutex, RwLock};
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody, Response as IpcResponse};
use tauri::{Emitter, Manager, RunEvent, State};
use tokio::sync::watch;

use crate::api::mcp::{build_mcp_client_configs, McpClientConfigsBundleDto};
use crate::api::schemas::ApiEvent;
use crate::api::{LocalApiConfigDto, LocalApiManager, LocalApiStatusDto};
use crate::live_io::{load_local_live_io_config, save_local_live_io_config, LocalLiveIoConfig};
use taktlight_engine::audio::autopilot::{
    resolve_show_autopilot_profile_with_show, AutoPilotDecision, AutoPilotNextKind,
    EnergyAutoPilotConfig, EnergyAutoPilotController, EnergyAutoPilotStatus, EnergyProfileDef,
};
use taktlight_engine::audio::energy::EnergyTier;
use taktlight_engine::audio::live::{
    list_audio_input_devices, AudioInputDeviceInfo, LiveAudioCapture, LiveAudioConfig,
    LiveAudioMetrics, TEMPO_LOCK_CONFIDENCE,
};
use taktlight_engine::audio::{
    analyze_audio_bytes_symphonia, analyze_streaming_chunks, compute_sha256_hex,
    decode_mono_pcm_symphonia, generate_synthetic_drum_track_chunks, AudioAnalysisCache,
    AudioAnalysisResult, AudioCallbackSnapshot, InterpolatedAudioClock,
};
use taktlight_engine::engine::runner::{
    spawn_engine_loop, EngineConfig, EngineRunnerHandle, EngineTelemetrySnapshot,
};
use taktlight_engine::frame::flow::FrameCreditGate;
use taktlight_engine::fx::scene::{ActiveSceneInstance, TapSyncMode};
use taktlight_engine::midi::{
    build_midi_controller_preset, format_midi_event_label, list_midi_controller_presets,
    list_midi_ports, match_midi_bindings_in_bank, MidiAction, MidiBindingDef,
    MidiControllerPresetId, MidiControllerPresetInfo, MidiDeviceManager, MidiDeviceStatus,
    MidiEvent, MidiFeedbackSnapshot, MidiMessageKind, MidiSoftTakeoverTracker, MidiTarget,
    MAX_MIDI_BANKS,
};
use taktlight_engine::mixer::traits::SmartControlLayer;
use taktlight_engine::ofl::catalog::{
    get_catalog_fixture_detail, get_catalog_fixture_json, import_fixture_file_bytes,
    search_unified_catalog, CatalogSearchQuery, CatalogSearchResult,
};
use taktlight_engine::ofl::creator::{
    compile_creator_spec, creator_template_spec, list_creator_templates,
    parse_ofl_json_to_creator_spec, CompiledCreatorFixture, CreatorTemplateInfo,
    FixtureCreatorSpec,
};
use taktlight_engine::ofl::expander::{ChannelRole, ExpandedFixtureMode};
use taktlight_engine::ofl::library::{
    sanitize_fixture_slug, validate_and_parse_ofl, FixtureDetail, FixtureLibrary, FixtureSummary,
    SaveFixtureError,
};
use taktlight_engine::ofl::validator::SchemaValidationIssue;
use taktlight_engine::protocol::artnet::TrackedArtNetNode;
use taktlight_engine::protocol::nic::{
    enumerate_ipv4_interfaces, AdapterSelection, NetworkInterfaceInfo,
};
use taktlight_engine::protocol::rdm::{RdmDeviceInfo, RdmUid};
use taktlight_engine::protocol::usb_dmx::{
    OsSerialPortBackend, SerialPortBackend, UsbDmxBindingStatus, UsbDmxDeviceInfo, UsbDmxManager,
    UsbDmxPreference, UsbDmxRouterHandle,
};
use taktlight_engine::show::bundle::{
    export_show_bundle_to_path, import_show_bundle_from_path, BundleExportReport,
    BundleImportSummary,
};
use taktlight_engine::show::compiler::compile_render_plan;
use taktlight_engine::show::patch::{
    auto_patch_batch, find_placement, plan_mode_switch, suggest_fixture_role,
    validate_patch_no_collisions, FixtureCalibration, FixtureRole, ModeSwitchOutcome,
    ModeSwitchStrategy, StageBounds,
};
use taktlight_engine::show::spatial::GridPos;
use taktlight_engine::show::undo::{AutosaveManager, ShowCommand, UndoHistory};
use taktlight_engine::show::xml::{
    deserialize_show_xml, serialize_show_xml, BeamPaletteDef, ColorPaletteDef, DimmerPaletteDef,
    DurationUnit, FixtureGroupDef, FxBlockDef, GroupMixerStripDef, HazerLaneDef,
    PositionPaletteDef, SceneDef, ShowState, TimelineDef,
};
use taktlight_engine::state::plan::{CompiledCell, RenderPlan, UniverseConfig};
use taktlight_engine::state::runtime::{
    AudioReactiveRuntime, LiveBeamOverride, LivePositionOverride, PaletteOverrideRuntime,
    RuntimeControl,
};
use taktlight_engine::sync::link::AbletonLinkService;
use taktlight_engine::sync::{ExternalSyncSource, ExternalSyncStatus, MidiClockTracker};
use taktlight_engine::telemetry::jitter::JitterStats;

use crate::logging;
use crate::state::*;

#[tauri::command]
pub(crate) fn log_frontend_error(level: String, message: String) {
    let normalized = match level.to_ascii_uppercase().as_str() {
        "INFO" => "INFO",
        "WARN" | "WARNING" => "WARN",
        _ => "ERROR",
    };
    logging::write_log(normalized, &format!("[UI] {message}"));
}

#[tauri::command]
pub(crate) fn close_splashscreen(app: tauri::AppHandle) {
    if let Some(splash) = app.get_webview_window("splashscreen") {
        let _ = splash.close();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// Strictly validates external documentation or local API explorer URLs before
/// handing them to the OS browser launcher.
pub fn validate_allowed_docs_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.len() > 512 {
        return Err("Documentation URL is empty or exceeds maximum length".to_string());
    }
    if trimmed.chars().any(|c| {
        c.is_whitespace()
            || c.is_control()
            || matches!(
                c,
                '"' | '\'' | '`' | ';' | '|' | '&' | '<' | '>' | '@' | '\\'
            )
    }) {
        return Err("Documentation URL contains disallowed characters".to_string());
    }
    if trimmed.contains("..") {
        return Err("Documentation URL must not contain '..' path segments".to_string());
    }
    let allowed_loopback = if let Some(rest) = trimmed.strip_prefix("http://127.0.0.1:") {
        let port_str = rest.split(['/', '?', '#']).next().unwrap_or("");
        !port_str.is_empty()
            && port_str.chars().all(|c| c.is_ascii_digit())
            && port_str.parse::<u16>().is_ok_and(|p| p > 0)
    } else {
        false
    };
    let allowed_prefix = trimmed.starts_with("https://nksb92.github.io/TaktLight/")
        || trimmed.starts_with("https://github.com/nksb92/TaktLight/")
        || allowed_loopback;
    if !allowed_prefix {
        return Err(format!("Disallowed documentation URL origin: '{trimmed}'"));
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub(crate) fn open_docs_url(url: String) -> Result<(), String> {
    let safe_url = validate_allowed_docs_url(&url)?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &safe_url])
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&safe_url)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&safe_url)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }

    #[allow(unreachable_code)]
    Err("Opening documentation URLs is unsupported on this platform".to_string())
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize)]
pub(crate) struct NativeFileDropPayload {
    pub(crate) paths: Vec<String>,
    pub(crate) x: f64,
    pub(crate) y: f64,
}

/// Converts a `file://` URI (e.g. from GTK `SelectionData::uris()`) into a local path string.
#[allow(dead_code)]
pub(crate) fn parse_file_uri_to_path(uri: &str) -> Option<String> {
    let trimmed = uri.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let rest = trimmed
        .strip_prefix("file://localhost")
        .or_else(|| trimmed.strip_prefix("file://"))
        .or_else(|| trimmed.strip_prefix("FILE://localhost"))
        .or_else(|| trimmed.strip_prefix("FILE://"))?;
    let mut bytes = Vec::with_capacity(rest.len());
    let raw = rest.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' && i + 2 < raw.len() {
            if let Ok(hex) = std::str::from_utf8(&raw[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    bytes.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        bytes.push(raw[i]);
        i += 1;
    }
    let mut decoded = String::from_utf8_lossy(&bytes).into_owned();
    // Windows file URI: `/C:/Users/...` -> `C:/Users/...`
    if decoded.len() >= 3
        && decoded.as_bytes()[0] == b'/'
        && decoded.as_bytes()[1].is_ascii_alphabetic()
        && decoded.as_bytes()[2] == b':'
    {
        decoded.remove(0);
    }
    if decoded.is_empty() {
        None
    } else {
        Some(decoded)
    }
}

pub(crate) fn popout_label_for_panel(panel: &str) -> Result<String, String> {
    let trimmed = panel.trim();
    if trimmed.is_empty() {
        return Err("Pop-out panel identifier cannot be empty".to_string());
    }
    let slug: String = trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let clean = slug.trim_matches('-');
    if clean.is_empty() {
        return Err("Invalid pop-out panel identifier".to_string());
    }
    Ok(format!("popout-{clean}"))
}

fn collect_open_popout_labels(app: &tauri::AppHandle) -> Vec<String> {
    let mut labels: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|lbl| lbl.starts_with("popout-"))
        .cloned()
        .collect();
    labels.sort();
    labels
}

#[tauri::command]
pub(crate) async fn open_popout_window_command(
    app: tauri::AppHandle,
    panel: String,
    title: Option<String>,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<Vec<String>, String> {
    let label = popout_label_for_panel(&panel)?;
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(collect_open_popout_labels(&app));
    }
    let win_title = title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("TaktLight — {s}"))
        .unwrap_or_else(|| format!("TaktLight — {panel}"));
    let encoded_panel: String = panel
        .trim()
        .bytes()
        .flat_map(|b| {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':') {
                vec![b as char]
            } else {
                format!("%{b:02X}").chars().collect()
            }
        })
        .collect();
    let url = tauri::WebviewUrl::App(PathBuf::from(format!("index.html?popout={encoded_panel}")));
    let w = width.unwrap_or(960.0).clamp(420.0, 3840.0);
    let h = height.unwrap_or(640.0).clamp(320.0, 2160.0);
    let win = tauri::WebviewWindowBuilder::new(&app, &label, url)
        .title(&win_title)
        .inner_size(w, h)
        .min_inner_size(420.0, 320.0)
        .resizable(true)
        .build()
        .map_err(|e| format!("Failed to open pop-out window '{label}': {e}"))?;

    let app_for_close = app.clone();
    win.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let open = collect_open_popout_labels(&app_for_close);
            let _ = app_for_close.emit("taktlight:popout-windows-changed", &open);
        }
    });

    let open = collect_open_popout_labels(&app);
    let _ = app.emit("taktlight:popout-windows-changed", &open);
    Ok(open)
}

#[tauri::command]
pub(crate) async fn close_popout_window_command(
    app: tauri::AppHandle,
    panel: String,
) -> Result<Vec<String>, String> {
    let label = popout_label_for_panel(&panel)?;
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.close();
    }
    let open = collect_open_popout_labels(&app);
    let _ = app.emit("taktlight:popout-windows-changed", &open);
    Ok(open)
}

#[tauri::command]
pub(crate) fn list_popout_windows_command(app: tauri::AppHandle) -> Vec<String> {
    collect_open_popout_labels(&app)
}
