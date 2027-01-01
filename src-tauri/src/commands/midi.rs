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
pub(crate) fn list_midi_ports_command(state: State<'_, AppState>) -> MidiDeviceStatus {
    state.midi_status_snapshot(true)
}

#[tauri::command]
pub(crate) fn connect_midi_input_command(
    state: State<'_, AppState>,
    port_name: Option<String>,
) -> Result<EngineSnapshotDto, String> {
    state.connect_midi_input(port_name)
}

#[tauri::command]
pub(crate) fn connect_midi_output_command(
    state: State<'_, AppState>,
    port_name: Option<String>,
) -> Result<EngineSnapshotDto, String> {
    state.connect_midi_output(port_name)
}

#[tauri::command]
pub(crate) fn set_midi_learn_target_command(
    state: State<'_, AppState>,
    target: Option<MidiTarget>,
) -> EngineSnapshotDto {
    state.set_midi_learn_target(target)
}

#[tauri::command]
pub(crate) fn upsert_midi_binding_command(
    state: State<'_, AppState>,
    binding: MidiBindingDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_midi_binding(binding)
}

#[tauri::command]
pub(crate) fn delete_midi_binding_command(
    state: State<'_, AppState>,
    binding_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_midi_binding(&binding_id)
}

#[tauri::command]
pub(crate) fn simulate_midi_event_command(
    state: State<'_, AppState>,
    event: MidiEvent,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.process_midi_event(event, t_sec)
}

#[tauri::command]
pub(crate) fn list_midi_presets_command(
    state: State<'_, AppState>,
) -> Vec<MidiControllerPresetInfo> {
    state.list_midi_presets()
}

#[tauri::command]
pub(crate) fn apply_midi_preset_command(
    state: State<'_, AppState>,
    preset_id: MidiControllerPresetId,
    replace_existing: Option<bool>,
) -> Result<ShowSnapshotDto, String> {
    state.apply_midi_preset(preset_id, replace_existing.unwrap_or(true))
}

#[tauri::command]
pub(crate) fn set_midi_bank_command(state: State<'_, AppState>, bank: u8) -> EngineSnapshotDto {
    state.set_midi_bank(bank)
}

#[tauri::command]
pub(crate) fn set_midi_soft_takeover_command(
    state: State<'_, AppState>,
    enabled: bool,
) -> EngineSnapshotDto {
    state.set_midi_soft_takeover(enabled)
}
