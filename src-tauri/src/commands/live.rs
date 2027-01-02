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
    DurationUnit, FixtureGroupDef, FxBlockDef, GroupMixerStripDef, HazerLaneDef, LiveFaderDef,
    PositionFixtureOverride, PositionPaletteDef, SceneDef, ShowState, TimelineDef,
};
use taktlight_engine::state::plan::{CompiledCell, RenderPlan, UniverseConfig};
use taktlight_engine::state::runtime::{
    AimHighlightRuntime, AudioReactiveRuntime, CalibrationPreviewRuntime, LiveBeamOverride,
    LivePositionOverride, PaletteOverrideRuntime, RuntimeControl,
};
use taktlight_engine::sync::link::AbletonLinkService;
use taktlight_engine::sync::{ExternalSyncSource, ExternalSyncStatus, MidiClockTracker};
use taktlight_engine::telemetry::jitter::JitterStats;

use crate::state::*;

#[tauri::command]
pub(crate) fn set_live_position_override_command(
    state: State<'_, AppState>,
    target: String,
    pan: f32,
    tilt: f32,
    pan_fan: Option<f32>,
    tilt_fan: Option<f32>,
    fixture_overrides: Option<BTreeMap<String, PositionFixtureOverride>>,
) -> EngineSnapshotDto {
    state.set_live_position_override_ex(
        target,
        pan,
        tilt,
        pan_fan.unwrap_or(0.0),
        tilt_fan.unwrap_or(0.0),
        fixture_overrides.unwrap_or_default(),
    )
}

#[tauri::command]
pub(crate) fn clear_live_position_override_command(
    state: State<'_, AppState>,
    target: Option<String>,
) -> EngineSnapshotDto {
    state.clear_live_position_override(target)
}

#[tauri::command]
pub(crate) fn set_live_beam_override_command(
    state: State<'_, AppState>,
    target: String,
    beam: LiveBeamOverride,
) -> EngineSnapshotDto {
    state.set_live_beam_override(target, beam)
}

#[tauri::command]
pub(crate) fn clear_live_beam_override_command(
    state: State<'_, AppState>,
    target: Option<String>,
) -> EngineSnapshotDto {
    state.clear_live_beam_override(target)
}

#[tauri::command]
pub(crate) fn set_calibration_preview_command(
    state: State<'_, AppState>,
    preview: Option<CalibrationPreviewRuntime>,
) -> EngineSnapshotDto {
    state.set_calibration_preview(preview)
}

#[tauri::command]
pub(crate) fn set_aim_highlight_command(
    state: State<'_, AppState>,
    highlight: Option<AimHighlightRuntime>,
) -> EngineSnapshotDto {
    state.set_aim_highlight(highlight)
}

#[tauri::command]
pub(crate) fn set_live_layers_command(
    state: State<'_, AppState>,
    layers: Vec<SmartControlLayer>,
) -> EngineSnapshotDto {
    state.update_runtime(|rt| rt.set_live_layers(layers));
    state.snapshot()
}

#[tauri::command]
pub(crate) fn trigger_scene_command(
    state: State<'_, AppState>,
    scene_id: String,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.trigger_scene(&scene_id, t_sec)
}

#[tauri::command]
pub(crate) fn release_scene_command(
    state: State<'_, AppState>,
    scene_id: String,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.release_scene(&scene_id, t_sec)
}

#[tauri::command]
pub(crate) fn release_all_scenes_command(
    state: State<'_, AppState>,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.release_all_scenes(t_sec)
}

#[tauri::command]
pub(crate) fn set_live_bpm_command(
    state: State<'_, AppState>,
    bpm: f32,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.set_live_bpm(bpm, t_sec)
}

#[tauri::command]
pub(crate) fn tap_tempo_command(
    state: State<'_, AppState>,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.tap_tempo(t_sec)
}

#[tauri::command]
pub(crate) fn set_tap_sync_mode_command(
    state: State<'_, AppState>,
    mode: TapSyncMode,
) -> EngineSnapshotDto {
    state.set_tap_sync_mode(mode)
}

#[tauri::command]
pub(crate) fn sync_tap_command(
    state: State<'_, AppState>,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.sync_tap(t_sec)
}

#[tauri::command]
pub(crate) fn set_speed_multiplier_command(
    state: State<'_, AppState>,
    multiplier: f32,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.set_speed_multiplier(multiplier, t_sec)
}

#[tauri::command]
pub(crate) fn set_speed_frozen_command(
    state: State<'_, AppState>,
    frozen: bool,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.set_speed_frozen(frozen, t_sec)
}

#[tauri::command]
pub(crate) fn set_flash_strobe_command(
    state: State<'_, AppState>,
    active: bool,
) -> EngineSnapshotDto {
    state.set_flash_strobe(active)
}

#[tauri::command]
pub(crate) fn set_group_dimmer_override_command(
    state: State<'_, AppState>,
    group_id: String,
    value: Option<f32>,
) -> EngineSnapshotDto {
    state.set_group_dimmer_override(group_id, value)
}

#[tauri::command]
pub(crate) fn upsert_hazer_lane_command(
    state: State<'_, AppState>,
    lane: HazerLaneDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_hazer_lane(lane)
}

#[tauri::command]
pub(crate) fn delete_hazer_lane_command(
    state: State<'_, AppState>,
    lane_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_hazer_lane(&lane_id)
}

#[tauri::command]
pub(crate) fn set_hazer_armed_command(
    state: State<'_, AppState>,
    lane_id: String,
    armed: bool,
) -> EngineSnapshotDto {
    state.set_hazer_armed(&lane_id, armed)
}

#[tauri::command]
pub(crate) fn set_hazer_levels_command(
    state: State<'_, AppState>,
    lane_id: String,
    output_level: Option<f32>,
    fan_level: Option<f32>,
) -> EngineSnapshotDto {
    state.set_hazer_levels(&lane_id, output_level, fan_level)
}

#[tauri::command]
pub(crate) fn trigger_hazer_burst_command(
    state: State<'_, AppState>,
    lane_id: String,
    duration_sec: Option<f32>,
    level: Option<f32>,
) -> Result<EngineSnapshotDto, String> {
    state.trigger_hazer_burst(&lane_id, duration_sec, level)
}

#[tauri::command]
pub(crate) fn stop_hazer_burst_command(
    state: State<'_, AppState>,
    lane_id: String,
) -> EngineSnapshotDto {
    state.stop_hazer_burst(&lane_id)
}

#[tauri::command]
pub(crate) fn disarm_all_hazers_command(state: State<'_, AppState>) -> EngineSnapshotDto {
    state.disarm_all_hazers()
}

#[tauri::command]
pub(crate) fn set_live_fade_override_command(
    state: State<'_, AppState>,
    fade_sec: Option<f32>,
) -> EngineSnapshotDto {
    state.set_live_fade_override(fade_sec)
}

#[tauri::command]
pub(crate) fn set_quick_color_override_command(
    state: State<'_, AppState>,
    hex: Option<String>,
) -> EngineSnapshotDto {
    state.set_quick_color_override(hex)
}

#[tauri::command]
pub(crate) fn set_live_fader_command(
    state: State<'_, AppState>,
    fader_id: String,
    value: f32,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.set_live_fader(fader_id, value, t_sec)
}

#[tauri::command]
pub(crate) fn upsert_live_fader_command(
    state: State<'_, AppState>,
    fader: LiveFaderDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_live_fader(fader)
}

#[tauri::command]
pub(crate) fn delete_live_fader_command(
    state: State<'_, AppState>,
    fader_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_live_fader(&fader_id)
}

#[tauri::command]
pub(crate) fn reorder_live_faders_command(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<ShowSnapshotDto, String> {
    state.reorder_live_faders(ordered_ids)
}

#[tauri::command]
pub(crate) fn set_live_color_var_command(
    state: State<'_, AppState>,
    slot: String,
    hex: String,
) -> Result<EngineSnapshotDto, String> {
    state.set_live_color_var(&slot, hex)
}

#[tauri::command]
pub(crate) fn set_color_mix_override_command(
    state: State<'_, AppState>,
    target_group: String,
    hex: String,
    fade_sec: Option<f32>,
) -> Result<EngineSnapshotDto, String> {
    state.set_color_mix_override(target_group, hex, fade_sec)
}

#[tauri::command]
pub(crate) fn release_color_mix_override_command(
    state: State<'_, AppState>,
    target_group: String,
    fade_sec: Option<f32>,
) -> EngineSnapshotDto {
    state.release_color_mix_override(target_group, fade_sec)
}

#[tauri::command]
pub(crate) fn clear_color_mix_overrides_command(
    state: State<'_, AppState>,
    fade_sec: Option<f32>,
) -> EngineSnapshotDto {
    state.clear_color_mix_overrides(fade_sec)
}

#[tauri::command]
pub(crate) fn upsert_color_list_command(
    state: State<'_, AppState>,
    list: taktlight_engine::show::xml::LiveColorListDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_color_list(list)
}

#[tauri::command]
pub(crate) fn delete_color_list_command(
    state: State<'_, AppState>,
    list_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_color_list(&list_id)
}

#[tauri::command]
pub(crate) fn set_active_color_list_command(
    state: State<'_, AppState>,
    list_id: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    state.set_active_color_list(list_id)
}

#[tauri::command]
pub(crate) fn cue_list_load_command(
    state: State<'_, AppState>,
    scene_id: Option<String>,
) -> EngineSnapshotDto {
    state.cue_list_load(scene_id)
}

#[tauri::command]
pub(crate) fn cue_list_go_command(
    state: State<'_, AppState>,
    fade_sec: Option<f32>,
) -> Result<EngineSnapshotDto, String> {
    state.cue_list_go(fade_sec)
}

#[tauri::command]
pub(crate) fn cue_list_back_command(
    state: State<'_, AppState>,
    fade_sec: Option<f32>,
) -> Result<EngineSnapshotDto, String> {
    state.cue_list_back(fade_sec)
}

#[tauri::command]
pub(crate) fn cue_list_jump_command(
    state: State<'_, AppState>,
    step_index: usize,
    fade_sec: Option<f32>,
) -> Result<EngineSnapshotDto, String> {
    state.cue_list_jump(step_index, fade_sec)
}

#[tauri::command]
pub(crate) fn cue_list_stop_command(
    state: State<'_, AppState>,
    fade_sec: Option<f32>,
) -> EngineSnapshotDto {
    state.cue_list_stop(fade_sec)
}

#[tauri::command]
pub(crate) fn upsert_live_tab_command(
    state: State<'_, AppState>,
    tab: taktlight_engine::show::xml::LiveTabDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_live_tab(tab)
}

#[tauri::command]
pub(crate) fn delete_live_tab_command(
    state: State<'_, AppState>,
    tab_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_live_tab(&tab_id)
}

#[tauri::command]
pub(crate) fn reorder_live_tabs_command(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<ShowSnapshotDto, String> {
    state.reorder_live_tabs(ordered_ids)
}

#[tauri::command]
pub(crate) fn set_identified_fixture_command(
    state: State<'_, AppState>,
    fixture_id: Option<String>,
) -> EngineSnapshotDto {
    state.set_identified_fixture(fixture_id)
}

#[tauri::command]
pub(crate) fn publish_audio_clock_snapshot_command(
    state: State<'_, AppState>,
    samples_played: Option<u64>,
    sample_rate: Option<u32>,
    buffer_duration_ms: Option<f64>,
    is_playing: bool,
) {
    state.publish_audio_clock_snapshot(samples_played, sample_rate, buffer_duration_ms, is_playing);
}
