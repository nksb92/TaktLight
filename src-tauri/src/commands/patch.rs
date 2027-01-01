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

use crate::state::*;

#[tauri::command]
pub(crate) fn patch_fixtures_command(
    state: State<'_, AppState>,
    profile_id: String,
    mode_name: String,
    name_prefix: String,
    count: u16,
    universe: u16,
    address: u16,
    rollover_split: bool,
) -> Result<ShowSnapshotDto, String> {
    state.patch_fixtures(
        &profile_id,
        &mode_name,
        &name_prefix,
        count,
        universe,
        address,
        rollover_split,
    )
}

#[tauri::command]
pub(crate) fn move_fixture_patch_command(
    state: State<'_, AppState>,
    fixture_id: String,
    universe: u16,
    address: u16,
    rollover_split: bool,
) -> Result<ShowSnapshotDto, String> {
    state.move_fixture_patch(&fixture_id, universe, address, rollover_split)
}

#[tauri::command]
pub(crate) fn change_fixture_mode_command(
    state: State<'_, AppState>,
    fixture_id: String,
    mode: String,
    strategy: Option<ModeSwitchStrategy>,
    rollover_split: Option<bool>,
) -> Result<ShowSnapshotDto, String> {
    let rollover = rollover_split.unwrap_or_else(|| state.rollover_enabled.load(Ordering::Acquire));
    state.change_fixture_mode(
        &fixture_id,
        &mode,
        strategy.unwrap_or(ModeSwitchStrategy::Strict),
        rollover,
    )
}

#[tauri::command]
pub(crate) fn batch_unpatch_fixtures_command(
    state: State<'_, AppState>,
    fixture_ids: Vec<String>,
) -> Result<ShowSnapshotDto, String> {
    state.batch_unpatch_fixtures(&fixture_ids)
}

#[tauri::command]
pub(crate) fn batch_update_fixture_roles_command(
    state: State<'_, AppState>,
    fixture_ids: Vec<String>,
    role: Option<FixtureRole>,
) -> Result<ShowSnapshotDto, String> {
    state.batch_update_fixture_roles(&fixture_ids, role)
}

#[tauri::command]
pub(crate) fn batch_update_fixture_calibration_command(
    state: State<'_, AppState>,
    fixture_ids: Vec<String>,
    calibration: FixtureCalibration,
) -> Result<ShowSnapshotDto, String> {
    state.batch_update_fixture_calibration(&fixture_ids, calibration)
}

#[tauri::command]
pub(crate) fn unpatch_fixture_command(
    state: State<'_, AppState>,
    fixture_id: String,
) -> Result<ShowSnapshotDto, String> {
    let removed = {
        let show = state.show_state.read();
        show.patch
            .iter()
            .find(|f| f.id == fixture_id)
            .cloned()
            .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
    };
    let name = removed.name.clone();
    state.execute_show_command(
        ShowCommand::UnpatchFixture { removed },
        Some(format!("Removed {name} from patch")),
        false,
    )
}

#[tauri::command]
pub(crate) fn rename_fixture_command(
    state: State<'_, AppState>,
    fixture_id: String,
    name: String,
) -> Result<ShowSnapshotDto, String> {
    state.rename_fixture(&fixture_id, &name)
}

#[tauri::command]
pub(crate) fn batch_update_fixture_grid_pos_command(
    state: State<'_, AppState>,
    updates: Vec<(String, GridPos)>,
) -> Result<ShowSnapshotDto, String> {
    state.batch_update_fixture_grid_pos(updates)
}

#[tauri::command]
pub(crate) fn update_fixture_grid_pos_command(
    state: State<'_, AppState>,
    fixture_id: String,
    grid_pos: GridPos,
    coalesce_key: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    let before = {
        let show = state.show_state.read();
        show.patch
            .iter()
            .find(|f| f.id == fixture_id)
            .map(|f| f.grid_pos)
            .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
    };
    state.execute_show_command(
        ShowCommand::UpdateFixtureGridPos {
            fixture_id,
            before,
            after: grid_pos,
            coalesce_key,
        },
        None,
        false,
    )
}

#[tauri::command]
pub(crate) fn update_fixture_calibration_command(
    state: State<'_, AppState>,
    fixture_id: String,
    calibration: FixtureCalibration,
    coalesce_key: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    let before = {
        let show = state.show_state.read();
        show.patch
            .iter()
            .find(|f| f.id == fixture_id)
            .map(|f| f.calibration)
            .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
    };
    state.execute_show_command(
        ShowCommand::UpdateFixtureCalibration {
            fixture_id,
            before,
            after: calibration,
            coalesce_key,
        },
        None,
        false,
    )
}

#[tauri::command]
pub(crate) fn update_fixture_role_command(
    state: State<'_, AppState>,
    fixture_id: String,
    role: Option<FixtureRole>,
) -> Result<ShowSnapshotDto, String> {
    let before = {
        let show = state.show_state.read();
        show.patch
            .iter()
            .find(|f| f.id == fixture_id)
            .map(|f| f.role)
            .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
    };
    if before == role {
        return Ok(state.build_show_snapshot(None, false));
    }
    let toast = match role {
        Some(r) => format!("Set Auto-Pilot category to {}", r.as_str()),
        None => "Cleared Auto-Pilot category (Global)".to_string(),
    };
    state.execute_show_command(
        ShowCommand::UpdateFixtureRoles {
            changes: vec![(fixture_id, before, role)],
        },
        Some(toast),
        false,
    )
}

#[tauri::command]
pub(crate) fn auto_detect_fixture_roles_command(
    state: State<'_, AppState>,
    overwrite_existing: Option<bool>,
) -> Result<ShowSnapshotDto, String> {
    let changes: Vec<(String, Option<FixtureRole>, Option<FixtureRole>)> = {
        let show = state.show_state.read();
        let lib = state.fixture_library.read();
        let has_unassigned = show.patch.iter().any(|f| f.role.is_none());
        let overwrite = overwrite_existing.unwrap_or(!has_unassigned);
        let mut out = Vec::new();
        for fx in &show.patch {
            if !overwrite && fx.role.is_some() {
                continue;
            }
            let Some(detail) = lib.resolve_entry(&fx.profile) else {
                continue;
            };
            let mode_opt = detail.expanded_modes.iter().find(|m| m.name == fx.mode);
            let cell_count = mode_opt.map(|m| m.cells.len() as u16).unwrap_or(1);
            let has_shutter = mode_opt.is_some_and(|m| {
                m.channels
                    .iter()
                    .any(|c| matches!(c.role, ChannelRole::ShutterStrobe { .. }))
            });
            let has_color = mode_opt.is_some_and(|m| {
                m.channels.iter().any(|c| {
                    matches!(
                        c.role,
                        ChannelRole::ColorIntensity { .. } | ChannelRole::WheelSlot { .. }
                    )
                })
            });
            let suggested = suggest_fixture_role(
                &detail.definition.categories,
                cell_count,
                has_shutter,
                has_color,
            );
            if suggested != fx.role {
                out.push((fx.id.clone(), fx.role, suggested));
            }
        }
        out
    };
    if changes.is_empty() {
        return Ok(state.build_show_snapshot(
            Some("All fixture categories already match detected profiles".to_string()),
            false,
        ));
    }
    let count = changes.len();
    state.execute_show_command(
        ShowCommand::UpdateFixtureRoles { changes },
        Some(format!(
            "Auto-detected Auto-Pilot categories for {count} fixture(s)"
        )),
        false,
    )
}

#[tauri::command]
pub(crate) fn set_rollover_enabled_command(
    state: State<'_, AppState>,
    enabled: bool,
) -> ShowSnapshotDto {
    state.rollover_enabled.store(enabled, Ordering::Release);
    state.build_show_snapshot(None, false)
}

#[tauri::command]
pub(crate) fn mark_universe_reviewed_command(
    state: State<'_, AppState>,
    universe_id: u16,
) -> Result<ShowSnapshotDto, String> {
    let before = {
        let show = state.show_state.read();
        show.network_outputs
            .universes
            .iter()
            .find(|u| u.id == universe_id)
            .cloned()
            .ok_or_else(|| format!("universe {universe_id} not found"))?
    };
    let mut after = before.clone();
    after.review_output = false;
    state.execute_show_command(
        ShowCommand::ConfigureUniverse {
            before: Some(before),
            after,
        },
        None,
        false,
    )
}

#[tauri::command]
pub(crate) fn update_fixture_stage_bounds_command(
    state: State<'_, AppState>,
    fixture_id: String,
    stage_bounds: StageBounds,
    coalesce_key: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    state.update_fixture_stage_bounds(&fixture_id, stage_bounds, coalesce_key)
}

#[tauri::command]
pub(crate) fn resolve_split_fixtures_command(
    state: State<'_, AppState>,
) -> Result<ShowSnapshotDto, String> {
    state.resolve_split_fixtures()
}
