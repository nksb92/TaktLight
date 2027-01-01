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
pub(crate) fn list_fixtures(state: State<'_, AppState>) -> Vec<FixtureSummary> {
    state.fixture_library.read().list_summaries()
}

#[tauri::command]
pub(crate) fn get_fixture_detail(
    state: State<'_, AppState>,
    id: String,
) -> Result<FixtureDetail, String> {
    state.get_fixture_profile(&id)
}

#[tauri::command]
pub(crate) fn search_fixture_database_command(
    state: State<'_, AppState>,
    query: CatalogSearchQuery,
) -> CatalogSearchResult {
    state.search_fixture_database(&query)
}

#[tauri::command]
pub(crate) fn clone_fixture_from_database_command(
    state: State<'_, AppState>,
    source_id: String,
    slug_override: Option<String>,
    new_name: Option<String>,
) -> Result<FixtureDetail, String> {
    state.clone_fixture_from_database(&source_id, slug_override.as_deref(), new_name.as_deref())
}

#[tauri::command]
pub(crate) fn import_fixture_file_command(
    state: State<'_, AppState>,
    file_name: String,
    bytes: Vec<u8>,
    slug_override: Option<String>,
) -> Result<ImportedFixtureDto, String> {
    state.import_fixture_bytes(&file_name, &bytes, slug_override.as_deref())
}

#[tauri::command]
pub(crate) fn import_fixture_from_path_command(
    state: State<'_, AppState>,
    path: String,
    slug_override: Option<String>,
) -> Result<ImportedFixtureDto, String> {
    state.import_fixture_path(Path::new(&path), slug_override.as_deref())
}

#[tauri::command]
pub(crate) fn list_creator_templates_command() -> Vec<CreatorTemplateInfo> {
    list_creator_templates()
}

#[tauri::command]
pub(crate) fn get_creator_template_spec_command(template_id: String) -> FixtureCreatorSpec {
    creator_template_spec(&template_id)
}

#[tauri::command]
pub(crate) fn parse_fixture_creator_spec_command(
    state: State<'_, AppState>,
    id_or_json: String,
) -> Result<FixtureCreatorSpec, String> {
    state.parse_fixture_creator_spec(&id_or_json)
}

#[tauri::command]
pub(crate) fn compile_fixture_creator_spec_command(
    spec: FixtureCreatorSpec,
) -> CompiledCreatorFixture {
    AppState::compile_fixture_creator_spec(&spec)
}

#[tauri::command]
pub(crate) fn save_fixture_creator_spec_command(
    state: State<'_, AppState>,
    slug: String,
    spec: FixtureCreatorSpec,
) -> Result<FixtureDetail, Vec<SchemaValidationIssue>> {
    state.save_fixture_creator_spec(&slug, &spec)
}

#[tauri::command]
pub(crate) fn validate_fixture_json(raw_json: String) -> FixtureValidationResult {
    AppState::validate_fixture(&raw_json)
}

#[tauri::command]
pub(crate) fn save_user_fixture(
    state: State<'_, AppState>,
    slug: String,
    raw_json: String,
) -> Result<FixtureDetail, Vec<SchemaValidationIssue>> {
    state.save_fixture(&slug, &raw_json)
}

#[tauri::command]
pub(crate) fn delete_user_fixture(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.delete_user_fixture(&id)
}

#[tauri::command]
pub(crate) fn import_missing_fixture_json_command(
    state: State<'_, AppState>,
    profile_id: String,
    raw_json: String,
) -> Result<ShowSnapshotDto, String> {
    state.import_missing_fixture_json(&profile_id, &raw_json)
}

#[tauri::command]
pub(crate) fn remap_missing_fixture_command(
    state: State<'_, AppState>,
    old_profile: String,
    old_mode: String,
    new_profile: String,
    new_mode: String,
) -> Result<ShowSnapshotDto, String> {
    state.remap_missing_fixture(&old_profile, &old_mode, &new_profile, &new_mode)
}
