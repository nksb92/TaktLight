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

use crate::commands::audio::normalize_display_path;
use crate::state::*;

#[tauri::command]
pub(crate) fn rename_scene_bank_command(
    state: State<'_, AppState>,
    old_name: String,
    new_name: String,
) -> Result<ShowSnapshotDto, String> {
    state.rename_scene_bank(&old_name, &new_name)
}

#[tauri::command]
pub(crate) fn get_show_snapshot(state: State<'_, AppState>) -> ShowSnapshotDto {
    state.build_show_snapshot(None, false)
}

#[tauri::command]
pub(crate) fn undo_command(state: State<'_, AppState>) -> Result<ShowSnapshotDto, String> {
    state.undo()
}

#[tauri::command]
pub(crate) fn redo_command(state: State<'_, AppState>) -> Result<ShowSnapshotDto, String> {
    state.redo()
}

#[tauri::command]
pub(crate) fn export_show_xml_command(state: State<'_, AppState>) -> Result<String, String> {
    state.export_show_xml_with_embedded()
}

#[cfg(any(debug_assertions, test))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum DebugDialogOverride {
    Path(PathBuf),
    Cancel,
}

#[cfg(any(debug_assertions, test))]
pub(crate) fn pop_dialog_queue_file(queue_file: &std::path::Path) -> Option<DebugDialogOverride> {
    static DIALOG_QUEUE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = DIALOG_QUEUE_LOCK.lock().ok()?;
    let raw = std::fs::read_to_string(queue_file).ok()?;
    let mut lines = raw.lines().map(str::trim).filter(|line| !line.is_empty());
    let first = lines.next()?.to_string();
    let remaining: Vec<&str> = lines.collect();
    let rewritten = if remaining.is_empty() {
        String::new()
    } else {
        format!("{}\n", remaining.join("\n"))
    };
    let _ = std::fs::write(queue_file, rewritten);
    if first.eq_ignore_ascii_case("__CANCEL__") {
        Some(DebugDialogOverride::Cancel)
    } else {
        Some(DebugDialogOverride::Path(PathBuf::from(first)))
    }
}

#[cfg(debug_assertions)]
pub(crate) fn take_debug_dialog_override() -> Option<DebugDialogOverride> {
    if let Ok(queue_path) = std::env::var("TAKTLIGHT_TEST_DIALOG_QUEUE_FILE") {
        let trimmed = queue_path.trim();
        if !trimmed.is_empty() {
            if let Some(entry) = pop_dialog_queue_file(std::path::Path::new(trimmed)) {
                return Some(entry);
            }
        }
    }
    None
}

pub(crate) async fn run_file_dialog<F>(
    dialog_fn: F,
    error_context: &str,
) -> Result<Option<PathBuf>, String>
where
    F: FnOnce() -> Option<PathBuf> + Send + 'static,
{
    #[cfg(debug_assertions)]
    if let Some(override_choice) = take_debug_dialog_override() {
        return Ok(match override_choice {
            DebugDialogOverride::Path(path) => Some(path),
            DebugDialogOverride::Cancel => None,
        });
    }
    tokio::task::spawn_blocking(dialog_fn)
        .await
        .map_err(|e| format!("{error_context}: {e}"))
}

#[tauri::command]
pub(crate) async fn export_show_bundle_command(
    state: State<'_, AppState>,
    suggested_name: String,
) -> Result<Option<BundleExportResponseDto>, String> {
    let base_name = if suggested_name.trim().is_empty() {
        "taktlight_show.takt.zip".to_string()
    } else if suggested_name.ends_with(".takt.zip") {
        suggested_name
    } else {
        format!(
            "{}.takt.zip",
            suggested_name
                .trim_end_matches(".takt.xml")
                .trim_end_matches(".zip")
        )
    };
    let picked = run_file_dialog(
        move || {
            rfd::FileDialog::new()
                .set_title("Export Portable Show Bundle (.takt.zip)")
                .set_file_name(&base_name)
                .add_filter("TaktLight Portable Bundle", &["zip"])
                .save_file()
        },
        "Failed to open export bundle dialog",
    )
    .await?;

    let Some(mut target_path) = picked else {
        return Ok(None);
    };
    if !target_path.to_string_lossy().ends_with(".takt.zip")
        && target_path.extension().and_then(|e| e.to_str()) != Some("zip")
    {
        target_path.set_extension("takt.zip");
    }

    let report = state.export_show_bundle_to_path(&target_path)?;
    Ok(Some(BundleExportResponseDto {
        path: normalize_display_path(&target_path),
        report,
    }))
}

#[tauri::command]
pub(crate) async fn import_show_bundle_command(
    state: State<'_, AppState>,
) -> Result<Option<BundleImportResponseDto>, String> {
    let picked = run_file_dialog(
        || {
            rfd::FileDialog::new()
                .set_title("Import Portable Show Bundle (.takt.zip)")
                .add_filter("TaktLight Portable Bundle", &["zip"])
                .pick_file()
        },
        "Failed to open import bundle dialog",
    )
    .await?;

    let Some(path) = picked else {
        return Ok(None);
    };

    let res = state.import_show_bundle_from_path(&path, None)?;
    Ok(Some(res))
}

#[tauri::command]
pub(crate) fn export_show_bundle_path_command(
    state: State<'_, AppState>,
    path: String,
) -> Result<BundleExportResponseDto, String> {
    let target = PathBuf::from(path.trim());
    let report = state.export_show_bundle_to_path(&target)?;
    Ok(BundleExportResponseDto {
        path: normalize_display_path(&target),
        report,
    })
}

#[tauri::command]
pub(crate) fn import_show_bundle_path_command(
    state: State<'_, AppState>,
    path: String,
) -> Result<BundleImportResponseDto, String> {
    let target = PathBuf::from(path.trim());
    state.import_show_bundle_from_path(&target, None)
}

#[tauri::command]
pub(crate) fn import_show_xml_command(
    state: State<'_, AppState>,
    xml_str: String,
) -> Result<ShowSnapshotDto, String> {
    let snapshot = state.import_show_xml(&xml_str)?;
    *state.current_project_path.lock() = None;
    Ok(snapshot)
}

#[tauri::command]
pub(crate) async fn open_project_file_command(
    state: State<'_, AppState>,
) -> Result<Option<ShowSnapshotDto>, String> {
    let picked = run_file_dialog(
        || {
            rfd::FileDialog::new()
                .set_title("Open TaktLight Project")
                .add_filter("TaktLight Show XML", &["xml"])
                .pick_file()
        },
        "Failed to open file dialog",
    )
    .await?;

    let Some(path) = picked else {
        return Ok(None);
    };

    let snapshot = state.open_project_path(&path)?;
    Ok(Some(snapshot))
}

#[tauri::command]
pub(crate) async fn open_project_path_command(
    state: State<'_, AppState>,
    path: String,
) -> Result<ShowSnapshotDto, String> {
    state.open_project_path(std::path::Path::new(&path))
}

#[tauri::command]
pub(crate) fn new_project_command(state: State<'_, AppState>) -> ShowSnapshotDto {
    state.new_project()
}

#[tauri::command]
pub(crate) fn get_recent_projects_command(state: State<'_, AppState>) -> Vec<String> {
    state.get_recent_projects()
}

#[tauri::command]
pub(crate) async fn save_project_file_command(
    state: State<'_, AppState>,
    suggested_name: String,
) -> Result<bool, String> {
    let existing_path = state.current_project_path.lock().clone();
    let target_path = match existing_path {
        Some(path) => path,
        None => {
            let file_name = if suggested_name.trim().is_empty() {
                "taktlight_show.takt.xml".to_string()
            } else {
                suggested_name
            };
            let picked = run_file_dialog(
                move || {
                    rfd::FileDialog::new()
                        .set_title("Save TaktLight Project")
                        .set_file_name(&file_name)
                        .add_filter("TaktLight Show XML", &["xml"])
                        .save_file()
                },
                "Failed to open save dialog",
            )
            .await?;

            match picked {
                Some(path) => path,
                None => return Ok(false),
            }
        }
    };

    let xml = state.export_show_xml_with_embedded()?;
    std::fs::write(&target_path, xml).map_err(|e| {
        format!(
            "Failed to write project file '{}': {e}",
            target_path.display()
        )
    })?;
    *state.current_project_path.lock() = Some(target_path.clone());
    state.on_project_saved(&target_path);
    state.record_recent_project(&target_path);
    Ok(true)
}

#[tauri::command]
pub(crate) async fn save_project_as_command(
    state: State<'_, AppState>,
    suggested_name: String,
) -> Result<bool, String> {
    let file_name = if suggested_name.trim().is_empty() {
        "taktlight_show.takt.xml".to_string()
    } else {
        suggested_name
    };
    let picked = run_file_dialog(
        move || {
            rfd::FileDialog::new()
                .set_title("Save TaktLight Project As")
                .set_file_name(&file_name)
                .add_filter("TaktLight Show XML", &["xml"])
                .save_file()
        },
        "Failed to open save dialog",
    )
    .await?;

    let Some(target_path) = picked else {
        return Ok(false);
    };

    let xml = state.export_show_xml_with_embedded()?;
    std::fs::write(&target_path, xml).map_err(|e| {
        format!(
            "Failed to write project file '{}': {e}",
            target_path.display()
        )
    })?;
    *state.current_project_path.lock() = Some(target_path.clone());
    state.on_project_saved(&target_path);
    state.record_recent_project(&target_path);
    Ok(true)
}

#[tauri::command]
pub(crate) fn set_bank_color_command(
    state: State<'_, AppState>,
    bank_name: String,
    color: Option<String>,
) -> ShowSnapshotDto {
    state.set_bank_color(&bank_name, color)
}

#[tauri::command]
pub(crate) fn set_bank_energy_tier_command(
    state: State<'_, AppState>,
    bank_name: String,
    tier: Option<EnergyTier>,
) -> ShowSnapshotDto {
    state.set_bank_energy_tier(&bank_name, tier)
}

#[tauri::command]
pub(crate) fn set_bank_autopilot_role_command(
    state: State<'_, AppState>,
    bank_name: String,
    role: Option<String>,
) -> ShowSnapshotDto {
    state.set_bank_autopilot_role(&bank_name, role)
}

#[tauri::command]
pub(crate) fn upsert_color_palette_command(
    state: State<'_, AppState>,
    palette: ColorPaletteDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_color_palette(palette)
}

#[tauri::command]
pub(crate) fn delete_color_palette_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_color_palette(&id)
}

#[tauri::command]
pub(crate) fn upsert_dimmer_palette_command(
    state: State<'_, AppState>,
    palette: DimmerPaletteDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_dimmer_palette(palette)
}

#[tauri::command]
pub(crate) fn delete_dimmer_palette_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_dimmer_palette(&id)
}

#[tauri::command]
pub(crate) fn upsert_position_palette_command(
    state: State<'_, AppState>,
    palette: PositionPaletteDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_position_palette(palette)
}

#[tauri::command]
pub(crate) fn delete_position_palette_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_position_palette(&id)
}

#[tauri::command]
pub(crate) fn upsert_beam_palette_command(
    state: State<'_, AppState>,
    palette: BeamPaletteDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_beam_palette(palette)
}

#[tauri::command]
pub(crate) fn delete_beam_palette_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_beam_palette(&id)
}

#[tauri::command]
pub(crate) fn upsert_group_command(
    state: State<'_, AppState>,
    group: FixtureGroupDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_group(group)
}

#[tauri::command]
pub(crate) fn delete_group_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_group(&id)
}

#[tauri::command]
pub(crate) fn upsert_fx_block_command(
    state: State<'_, AppState>,
    block: FxBlockDef,
    coalesce_key: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_fx_block_with_coalesce(block, coalesce_key)
}

#[tauri::command]
pub(crate) fn delete_fx_block_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_fx_block(&id)
}

#[tauri::command]
pub(crate) fn upsert_scene_command(
    state: State<'_, AppState>,
    scene: SceneDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_scene(scene)
}

#[tauri::command]
pub(crate) fn delete_scene_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_scene(&id)
}

#[tauri::command]
pub(crate) fn set_autosave_enabled_command(state: State<'_, AppState>, enabled: bool) -> bool {
    state.set_autosave_enabled(enabled)
}

#[tauri::command]
pub(crate) fn check_autosave_recovery_command(state: State<'_, AppState>) -> bool {
    state.check_startup_autosave_recovery()
}

#[tauri::command]
pub(crate) fn recover_autosave_command(
    state: State<'_, AppState>,
) -> Result<ShowSnapshotDto, String> {
    state.recover_autosave()
}

#[tauri::command]
pub(crate) fn discard_autosave_command(state: State<'_, AppState>) -> Result<(), String> {
    state.discard_autosave()
}

#[tauri::command]
pub(crate) fn set_key_binding_command(
    state: State<'_, AppState>,
    target_id: String,
    key: Option<String>,
) -> ShowSnapshotDto {
    state.set_key_binding(&target_id, key)
}

#[tauri::command]
pub(crate) fn set_group_mixer_strip_command(
    state: State<'_, AppState>,
    group_id: String,
    strip: Option<GroupMixerStripDef>,
) -> ShowSnapshotDto {
    state.set_group_mixer_strip(&group_id, strip)
}

#[tauri::command]
pub(crate) fn get_local_api_status_command(state: State<'_, AppState>) -> LocalApiStatusDto {
    state.local_api_status()
}

#[tauri::command]
pub(crate) fn configure_local_api_command(
    state: State<'_, AppState>,
    config: LocalApiConfigDto,
) -> Result<LocalApiStatusDto, String> {
    state.configure_local_api(config)
}

#[tauri::command]
pub(crate) fn get_mcp_client_configs_command(
    state: State<'_, AppState>,
) -> McpClientConfigsBundleDto {
    let status = state.local_api_status();
    build_mcp_client_configs(status.port, status.auth_required)
}
