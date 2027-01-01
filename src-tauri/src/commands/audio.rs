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

use crate::commands::show::run_file_dialog;
use crate::state::*;

#[tauri::command]
pub(crate) fn list_audio_input_devices_command() -> Vec<AudioInputDeviceInfo> {
    list_audio_input_devices()
}

#[tauri::command]
pub(crate) fn configure_live_audio_command(
    state: State<'_, AppState>,
    config: LiveAudioConfig,
) -> Result<EngineSnapshotDto, String> {
    state.configure_live_audio(config)
}

#[tauri::command]
pub(crate) fn upsert_energy_profile_command(
    state: State<'_, AppState>,
    profile: EnergyProfileDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_energy_profile(profile)
}

#[tauri::command]
pub(crate) fn delete_energy_profile_command(
    state: State<'_, AppState>,
    profile_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_energy_profile(&profile_id)
}

#[tauri::command]
pub(crate) fn configure_energy_autopilot_command(
    state: State<'_, AppState>,
    config: EnergyAutoPilotConfig,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.configure_energy_autopilot(config, t_sec)
}

#[tauri::command]
pub(crate) fn trigger_autopilot_next_command(
    state: State<'_, AppState>,
    kind: AutoPilotNextKind,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.trigger_autopilot_next(kind, t_sec)
}

#[tauri::command]
pub(crate) fn promote_autopilot_scene_command(
    state: State<'_, AppState>,
    scene_id: String,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.promote_autopilot_scene(&scene_id, t_sec)
}

#[tauri::command]
pub(crate) fn set_external_sync_source_command(
    state: State<'_, AppState>,
    source: ExternalSyncSource,
) -> Result<EngineSnapshotDto, String> {
    state.set_external_sync_source(source)
}

#[tauri::command]
pub(crate) fn upsert_timeline_command(
    state: State<'_, AppState>,
    timeline: TimelineDef,
    coalesce_key: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_timeline(timeline, coalesce_key)
}

#[tauri::command]
pub(crate) fn delete_timeline_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_timeline(&id)
}

#[tauri::command]
pub(crate) fn set_timeline_transport_command(
    state: State<'_, AppState>,
    timeline_id: Option<String>,
    playing: bool,
    playhead_sec: Option<f64>,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.set_timeline_transport(timeline_id, playing, playhead_sec, t_sec)
}

#[tauri::command]
pub(crate) fn set_latency_offset_ms_command(
    state: State<'_, AppState>,
    offset_ms: f64,
) -> EngineSnapshotDto {
    state.set_latency_offset_ms(offset_ms)
}

#[tauri::command]
pub(crate) fn analyze_audio_command(
    state: State<'_, AppState>,
    wav_path: Option<String>,
    synthetic_bpm: Option<f32>,
    synthetic_duration_sec: Option<f64>,
    transient_sensitivity: f32,
) -> Result<AudioAnalysisResult, String> {
    state.analyze_audio(
        wav_path,
        synthetic_bpm,
        synthetic_duration_sec,
        transient_sensitivity,
    )
}

#[tauri::command]
pub(crate) async fn analyze_track_energy_command(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<taktlight_engine::audio::track_energy::TrackEnergyAnalysis, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.as_slice(),
        _ => return Err("analyze_track_energy_command requires a raw binary body".to_string()),
    };
    if bytes.is_empty() || bytes.len() % 4 != 0 {
        return Err("PCM body must be non-empty and a multiple of 4 bytes".to_string());
    }
    let sample_rate: u32 = request
        .headers()
        .get("x-sample-rate")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u32>().ok())
        .ok_or_else(|| "missing or invalid x-sample-rate header".to_string())?;
    if sample_rate < 8000 {
        return Err(format!(
            "invalid sample rate {sample_rate}: must be >= 8000"
        ));
    }
    let sensitivity: f32 = request
        .headers()
        .get("x-transient-sensitivity")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<f32>().ok())
        .unwrap_or(0.65)
        .clamp(0.0, 1.0);

    let cache_key = format!(
        "{}:{}:{}",
        compute_sha256_hex(bytes),
        sample_rate,
        (sensitivity * 1000.0).round() as u32
    );
    if let Some(hit) = state.audio_cache.lock().get_track_energy(&cache_key) {
        return Ok(hit);
    }

    let pcm: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect();
    let cache_key_clone = cache_key.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        taktlight_engine::audio::track_energy::analyze_track_energy_with_key(
            &pcm,
            sample_rate,
            sensitivity,
            cache_key_clone,
        )
    })
    .await
    .map_err(|e| format!("track energy analysis task failed: {e}"))?;

    state.audio_cache.lock().insert_track_energy(result.clone());
    Ok(result)
}

#[tauri::command]
pub(crate) fn detect_auto_zones_command(
    state: State<'_, AppState>,
    timeline_id: String,
    cache_key: String,
    audio_clip_start_sec: f64,
    profile_id: Option<String>,
    beats_per_bar: u8,
    phrase_bars: u8,
    vocabulary: Option<taktlight_engine::show::SectionVocabulary>,
) -> Result<Vec<taktlight_engine::show::AutoZoneDef>, String> {
    state.detect_auto_zones(
        &timeline_id,
        &cache_key,
        audio_clip_start_sec,
        profile_id.as_deref(),
        beats_per_bar,
        phrase_bars,
        vocabulary,
    )
}

#[tauri::command]
pub(crate) async fn analyze_track_energy_file_command(
    state: State<'_, AppState>,
    path: String,
    transient_sensitivity: Option<f32>,
) -> Result<taktlight_engine::audio::track_energy::TrackEnergyAnalysis, String> {
    let sens = transient_sensitivity.unwrap_or(0.65).clamp(0.0, 1.0);
    let bytes = tokio::task::spawn_blocking(move || {
        std::fs::read(&path).map_err(|e| format!("failed to read audio file '{path}': {e}"))
    })
    .await
    .map_err(|e| format!("audio read task failed: {e}"))??;
    let (mono_pcm, sample_rate) =
        tokio::task::spawn_blocking(move || decode_mono_pcm_symphonia(&bytes))
            .await
            .map_err(|e| format!("audio decode task failed: {e}"))??;
    state.analyze_track_energy(mono_pcm, sample_rate, sens)
}

#[tauri::command]
pub(crate) fn generate_auto_timeline_command(
    state: State<'_, AppState>,
    timeline_id: String,
    cache_key: String,
    audio_clip_start_sec: f64,
) -> Result<AutoTimelineResultDto, String> {
    state.generate_auto_timeline(&timeline_id, &cache_key, audio_clip_start_sec)
}

pub(crate) fn collect_files_recursive(dir: &std::path::Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            out.push(path);
        } else if path.is_dir() && depth > 0 {
            collect_files_recursive(&path, depth - 1, out);
        }
    }
}

pub(crate) fn normalize_display_path(p: &std::path::Path) -> String {
    let canonical = p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    let raw = canonical.to_string_lossy();
    if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        raw.into_owned()
    }
}

#[tauri::command]
pub(crate) async fn pick_audio_file_command(
    title: Option<String>,
) -> Result<Option<String>, String> {
    let dialog_title = title
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| "Select Audio File".to_string());
    let picked = run_file_dialog(
        move || {
            rfd::FileDialog::new()
                .set_title(&dialog_title)
                .add_filter(
                    "Audio Files",
                    &["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus"],
                )
                .pick_file()
        },
        "Failed to open audio file dialog",
    )
    .await?;

    Ok(picked.map(|p| normalize_display_path(&p)))
}

#[tauri::command]
pub(crate) async fn pick_audio_folder_command(
    title: Option<String>,
) -> Result<Option<String>, String> {
    let dialog_title = title
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| "Select Music Folder".to_string());
    let picked = run_file_dialog(
        move || {
            rfd::FileDialog::new()
                .set_title(&dialog_title)
                .pick_folder()
        },
        "Failed to open folder dialog",
    )
    .await?;

    Ok(picked.map(|p| normalize_display_path(&p)))
}

#[tauri::command]
pub(crate) fn read_audio_file_bytes_command(path: String) -> Result<AudioFileBytesDto, String> {
    let p = PathBuf::from(path.trim());
    if !p.is_file() {
        return Err(format!("Audio file not found: {}", p.display()));
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("Failed to read audio file: {e}"))?;
    let resolved_path = normalize_display_path(&p);
    let file_name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("audio")
        .to_string();
    Ok(AudioFileBytesDto {
        resolved_path,
        file_name,
        bytes,
    })
}

#[tauri::command]
pub(crate) fn resolve_audio_in_folder_command(
    folder_path: String,
    file_names: Vec<String>,
) -> Result<Vec<ResolvedAudioMatchDto>, String> {
    let dir = PathBuf::from(folder_path.trim());
    if !dir.is_dir() {
        return Err(format!("Folder not found: {}", dir.display()));
    }
    let mut candidates = Vec::new();
    collect_files_recursive(&dir, 2, &mut candidates);

    let mut by_lower_name: std::collections::HashMap<String, PathBuf> =
        std::collections::HashMap::new();
    for path in candidates {
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            by_lower_name
                .entry(name.to_ascii_lowercase())
                .or_insert(path);
        }
    }

    let mut matches = Vec::new();
    for requested in file_names {
        let base = requested
            .rsplit(['/', '\\'])
            .find(|seg| !seg.is_empty())
            .unwrap_or(&requested)
            .to_ascii_lowercase();
        if let Some(found) = by_lower_name.get(&base) {
            let resolved_path = normalize_display_path(found);
            let file_name = found
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&requested)
                .to_string();
            matches.push(ResolvedAudioMatchDto {
                requested,
                resolved_path,
                file_name,
            });
        }
    }
    Ok(matches)
}

/// Convert a `file://` URI (as delivered by WebKitGTK drag-and-drop `text/uri-list`)
/// into a local filesystem path. Percent-escapes are decoded; non-file schemes are rejected.
pub(crate) fn file_uri_to_path(uri: &str) -> Result<PathBuf, String> {
    let trimmed = uri.trim();
    let rest = trimmed
        .strip_prefix("file://")
        .ok_or_else(|| format!("Not a file:// URI: {trimmed}"))?;
    // Strip optional authority ("localhost" or empty) up to the first '/'.
    let path_part = match rest.find('/') {
        Some(0) => rest,
        Some(i) if rest[..i].eq_ignore_ascii_case("localhost") => &rest[i..],
        Some(_) => return Err(format!("Unsupported file URI host: {trimmed}")),
        None => return Err(format!("Malformed file URI: {trimmed}")),
    };
    let path_part = path_part.split(['?', '#']).next().unwrap_or(path_part);
    let bytes = path_part.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|e| e.to_string())?;
            let v = u8::from_str_radix(hex, 16)
                .map_err(|_| format!("Invalid percent-escape in URI: {trimmed}"))?;
            out.push(v);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    let decoded = String::from_utf8(out).map_err(|_| "URI path is not valid UTF-8".to_string())?;
    // Windows drive form: /C:/Music/a.mp3
    let b = decoded.as_bytes();
    let decoded = if cfg!(windows) && b.len() > 2 && b[0] == b'/' && b[2] == b':' {
        decoded[1..].to_string()
    } else {
        decoded
    };
    Ok(PathBuf::from(decoded))
}

#[tauri::command]
pub(crate) fn resolve_audio_file_uri_command(uri: String) -> Result<String, String> {
    let p = file_uri_to_path(&uri)?;
    if !p.is_file() {
        return Err(format!("Audio file not found: {}", p.display()));
    }
    Ok(normalize_display_path(&p))
}

#[tauri::command]
pub(crate) fn read_audio_file_raw_command(path: String) -> Result<IpcResponse, String> {
    let p = PathBuf::from(path.trim());
    if !p.is_file() {
        return Err(format!("Audio file not found: {}", p.display()));
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("Failed to read audio file: {e}"))?;
    Ok(IpcResponse::new(bytes))
}
