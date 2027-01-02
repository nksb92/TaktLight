#![allow(unused_imports)]
mod audio_timeline;
pub mod external_control;
mod fixtures;
mod lifecycle;
mod live;
mod midi;
mod patch;
mod show;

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
use crate::logging;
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
    PositionFixtureOverride, PositionPaletteDef, SceneDef, ShowState, TimelineDef,
};
use taktlight_engine::state::cue_list::{ColorMixOverride, CueListRuntime};
use taktlight_engine::state::plan::{CompiledCell, RenderPlan, UniverseConfig};
use taktlight_engine::state::runtime::{
    AimHighlightRuntime, AudioReactiveRuntime, CalibrationPreviewRuntime, LiveBeamOverride,
    LivePositionOverride, PaletteOverrideRuntime, RuntimeControl,
};
use taktlight_engine::sync::link::AbletonLinkService;
use taktlight_engine::sync::{ExternalSyncSource, ExternalSyncStatus, MidiClockTracker};
use taktlight_engine::telemetry::jitter::JitterStats;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ParkedChannelDto {
    pub universe: u16,
    pub channel: u16,
    pub value: u8,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct HazerLaneRuntimeDto {
    pub armed: bool,
    pub output_level: f32,
    pub fan_level: f32,
    pub burst_active: bool,
    pub burst_remaining_sec: f32,
    pub burst_duration_sec: f32,
    pub burst_level: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct EngineSnapshotDto {
    pub grand_master: f32,
    pub blackout: bool,
    pub parked_channels: Vec<ParkedChannelDto>,
    pub live_layers: Vec<SmartControlLayer>,
    pub active_scenes: Vec<ActiveSceneInstance>,
    pub live_bpm: f32,
    pub tap_sync_mode: TapSyncMode,
    pub beat_phase: f64,
    pub beat_index: i64,
    pub speed_multiplier: f32,
    pub speed_frozen: bool,
    pub flash_strobe_active: bool,
    pub live_fade_override_sec: Option<f32>,
    pub quick_color_override_hex: Option<String>,
    pub group_dimmer_overrides: BTreeMap<String, f32>,
    pub live_fader_values: BTreeMap<String, f32>,
    pub live_main_color: String,
    pub live_accent_color: String,
    pub color_mix_overrides: Vec<ColorMixOverride>,
    pub cue_list: CueListRuntime,
    pub active_timeline_id: Option<String>,
    pub timeline_playing: bool,
    pub timeline_playhead_sec: f64,
    pub latency_offset_ms: f64,
    pub universes: Vec<UniverseConfig>,
    pub interfaces: Vec<NetworkInterfaceInfo>,
    pub adapter_selection: AdapterSelection,
    pub is_offline: bool,
    pub output_enabled: bool,
    pub discovery_available: bool,
    pub active_interface: Option<NetworkInterfaceInfo>,
    pub discovered_nodes: Vec<TrackedArtNetNode>,
    pub discovered_rdm_devices: Vec<RdmDeviceInfo>,
    pub jitter_stats: JitterStats,
    pub jitter_samples_us: Vec<f32>,
    pub identified_fixture_id: Option<String>,
    pub last_network_error: Option<String>,
    pub usb_dmx_devices: Vec<UsbDmxDeviceInfo>,
    pub usb_dmx_bindings: Vec<UsbDmxBindingStatus>,
    pub last_usb_dmx_error: Option<String>,
    pub preferred_usb_dmx_serial: Option<String>,
    pub preferred_usb_dmx_port: Option<String>,
    pub midi_status: MidiDeviceStatus,
    pub live_audio_config: LiveAudioConfig,
    pub live_audio_metrics: LiveAudioMetrics,
    pub live_audio_last_error: Option<String>,
    pub external_sync: ExternalSyncStatus,
    pub autopilot_status: EnergyAutoPilotStatus,
    pub show_revision: u64,
    pub fixture_library_revision: u64,
    pub local_api: LocalApiStatusDto,
    pub external_control: external_control::ExternalControlStatusDto,
    pub hazer_runtime: BTreeMap<String, HazerLaneRuntimeDto>,
    pub live_position_overrides: BTreeMap<String, LivePositionOverride>,
    pub live_beam_overrides: BTreeMap<String, LiveBeamOverride>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub calibration_preview: Option<CalibrationPreviewRuntime>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aim_highlight: Option<AimHighlightRuntime>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FixtureValidationResult {
    pub valid: bool,
    pub issues: Vec<SchemaValidationIssue>,
    pub expanded_modes: Vec<ExpandedFixtureMode>,
    pub pixel_count: u16,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportedFixtureDto {
    pub detail: FixtureDetail,
    pub source_format: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct MissingFixtureDto {
    pub profile: String,
    pub mode: String,
    pub fixture_ids: Vec<String>,
    pub fixture_names: Vec<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct BundleExportResponseDto {
    pub path: String,
    pub report: BundleExportReport,
}

#[derive(Debug, Clone, Serialize)]
pub struct BundleImportResponseDto {
    pub snapshot: ShowSnapshotDto,
    pub summary: BundleImportSummary,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShowSnapshotDto {
    pub revision: u64,
    pub show: ShowState,
    pub compiled_cells: Vec<CompiledCell>,
    pub can_undo: bool,
    pub can_redo: bool,
    pub is_dirty: bool,
    pub rollover_enabled: bool,
    pub toast: Option<String>,
    pub cross_protocol_warning: bool,
    pub has_autosave_recovery: bool,
    pub missing_fixtures: Vec<MissingFixtureDto>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AutoTimelineResultDto {
    pub snapshot: ShowSnapshotDto,
    pub report: taktlight_engine::show::auto_timeline::AutoTimelineReport,
}

#[derive(Debug, Clone, Serialize)]
pub struct AudioFileBytesDto {
    pub resolved_path: String,
    pub file_name: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ResolvedAudioMatchDto {
    pub requested: String,
    pub resolved_path: String,
    pub file_name: String,
}

pub(crate) const NIC_CACHE_TTL: Duration = Duration::from_secs(5);

#[derive(Clone)]
pub struct AppState(pub Arc<AppStateInner>);

impl std::ops::Deref for AppState {
    type Target = AppStateInner;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

pub struct AppStateInner {
    pub plan: Arc<ArcSwap<RenderPlan>>,
    pub runtime: Arc<ArcSwap<RuntimeControl>>,
    pub(crate) runtime_write_lock: Arc<Mutex<()>>,
    pub midi_bindings_cache: Arc<ArcSwap<Vec<MidiBindingDef>>>,
    pub energy_profiles_cache: Arc<ArcSwap<Vec<EnergyProfileDef>>>,
    pub autopilot: Arc<Mutex<EnergyAutoPilotController>>,
    pub credit_gate: FrameCreditGate,
    pub frame_rx: watch::Receiver<Vec<u8>>,
    pub telemetry: Arc<RwLock<EngineTelemetrySnapshot>>,
    pub adapter_selection: Arc<RwLock<AdapterSelection>>,
    pub stream_generation: Arc<AtomicU64>,
    pub engine_handle: Mutex<Option<EngineRunnerHandle>>,
    pub usb_dmx_manager: Mutex<Option<UsbDmxManager>>,
    pub usb_dmx_router: Option<UsbDmxRouterHandle>,
    pub fixture_library: RwLock<FixtureLibrary>,
    pub fixture_library_revision: AtomicU64,
    pub show_state: Arc<RwLock<ShowState>>,
    pub undo_history: Arc<Mutex<UndoHistory>>,
    pub autosave_manager: Mutex<AutosaveManager>,
    pub autosave_enabled: AtomicBool,
    pub has_pending_recovery: AtomicBool,
    pub fallback_autosave_path: Mutex<Option<PathBuf>>,
    pub rollover_enabled: AtomicBool,
    pub output_enabled: AtomicBool,
    pub app_epoch: Instant,
    pub audio_clock: Arc<InterpolatedAudioClock>,
    pub audio_cache: Mutex<AudioAnalysisCache>,
    pub cached_interfaces: RwLock<(Instant, Vec<NetworkInterfaceInfo>)>,
    pub current_project_path: Mutex<Option<PathBuf>>,
    pub recent_projects: Mutex<Vec<String>>,
    pub recent_projects_file: Mutex<Option<PathBuf>>,
    pub live_io_config_file: Mutex<Option<PathBuf>>,
    pub live_io_config: Mutex<LocalLiveIoConfig>,
    pub midi_manager: Arc<Mutex<MidiDeviceManager>>,
    pub midi_learn_target: Arc<Mutex<Option<MidiTarget>>>,
    pub midi_last_message: Arc<Mutex<Option<String>>>,
    pub midi_active_bank: Arc<AtomicU8>,
    pub midi_soft_takeover: Arc<Mutex<MidiSoftTakeoverTracker>>,
    pub live_audio_capture: Mutex<LiveAudioCapture>,
    pub(crate) allow_live_audio_hardware: bool,
    pub external_sync_source: Arc<RwLock<ExternalSyncSource>>,
    pub midi_clock_tracker: Arc<Mutex<MidiClockTracker>>,
    pub ableton_link: Mutex<AbletonLinkService>,
    pub(crate) autopilot_tick_stop: Arc<AtomicBool>,
    pub(crate) autopilot_tick_handle: Mutex<Option<std::thread::JoinHandle<()>>>,
    pub(crate) next_fixture_seq: AtomicU64,
    pub api_events_tx: tokio::sync::broadcast::Sender<ApiEvent>,
    pub api_server: Mutex<LocalApiManager>,
    pub external_control: external_control::ExternalControlHub,
}

pub(crate) const MAX_RECENT_PROJECTS: usize = 10;

pub(crate) fn build_cached_energy_profiles(
    show: &ShowState,
    cell_count: usize,
) -> Vec<EnergyProfileDef> {
    vec![resolve_show_autopilot_profile_with_show(
        &show.energy_profiles,
        &show.scenes,
        &show.fx_library,
        &show.color_palettes,
        &show.bank_energy_tiers,
        &show.autopilot_color_banks,
        &show.patch,
        &show.groups,
        cell_count,
    )]
}

pub(crate) fn resolve_energy_profile_for_id(
    show: &ShowState,
    cell_count: usize,
    cached_profiles: &[EnergyProfileDef],
    profile_id: Option<&str>,
) -> EnergyProfileDef {
    if let Some(id) = profile_id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(p) = show.energy_profiles.iter().find(|ep| ep.id == id) {
            if cached_profiles.first().map(|c| c.id.as_str()) != Some(id) {
                return resolve_show_autopilot_profile_with_show(
                    &[p.clone()],
                    &show.scenes,
                    &show.fx_library,
                    &show.color_palettes,
                    &show.bank_energy_tiers,
                    &show.autopilot_color_banks,
                    &show.patch,
                    &show.groups,
                    cell_count,
                );
            }
        }
    }
    cached_profiles.first().cloned().unwrap_or_else(|| {
        resolve_show_autopilot_profile_with_show(
            &show.energy_profiles,
            &show.scenes,
            &show.fx_library,
            &show.color_palettes,
            &show.bank_energy_tiers,
            &show.autopilot_color_banks,
            &show.patch,
            &show.groups,
            cell_count,
        )
    })
}

pub(crate) fn resolve_active_energy_profile(
    profiles: &[EnergyProfileDef],
    active_id: Option<&str>,
) -> Option<EnergyProfileDef> {
    if let Some(id) = active_id {
        if let Some(found) = profiles.iter().find(|p| p.id == id) {
            return Some(found.clone());
        }
    }
    profiles.first().cloned()
}

pub(crate) fn compute_autopilot_beat_pos(
    rt: &RuntimeControl,
    t_now: f64,
    fallback_bpm: f32,
) -> f64 {
    if rt.beat_clock.bpm <= 1.0 {
        t_now * (fallback_bpm.clamp(40.0, 240.0) as f64) / 60.0
    } else {
        rt.beat_clock.musical_beat_at(t_now)
    }
}

pub(crate) fn apply_autopilot_decision(
    rt: &mut RuntimeControl,
    plan: &RenderPlan,
    dec: &AutoPilotDecision,
    t_now: f64,
) {
    if dec.noop {
        return;
    }
    if dec.release_managed_scene {
        rt.release_bank_scenes(&dec.managed_bank, dec.transition_fade_sec, t_now);
    }
    if dec.release_color_scene {
        rt.release_bank_scenes(&dec.color_bank, Some(dec.palette_fade_sec), t_now);
    }
    for manual_col_bank in &dec.release_manual_color_banks {
        rt.release_bank_scenes(manual_col_bank, Some(dec.palette_fade_sec), t_now);
    }
    if let Some(ref cid) = dec.trigger_color_scene_id {
        if let Some(col_scene) = plan.scenes.iter().find(|s| s.id == *cid) {
            rt.trigger_scene_in_bank_with_fade_ex(
                col_scene,
                Some(&dec.color_bank),
                Some(dec.palette_fade_sec),
                true,
                t_now,
            );
        }
    }
    for action in &dec.role_color_actions {
        if action.release_color_scene {
            rt.release_bank_scenes(&action.color_bank, Some(dec.palette_fade_sec), t_now);
        }
        if let Some(ref cid) = action.trigger_color_scene_id {
            if let Some(col_scene) = plan.scenes.iter().find(|s| s.id == *cid) {
                rt.trigger_scene_in_bank_with_fade_ex(
                    col_scene,
                    Some(&action.color_bank),
                    Some(dec.palette_fade_sec),
                    true,
                    t_now,
                );
            }
        }
    }
    if let Some(ref sid) = dec.trigger_scene_id {
        if let Some(scene) = plan.scenes.iter().find(|s| s.id == *sid) {
            rt.trigger_scene_in_bank_with_fade_ex(
                scene,
                Some(&dec.managed_bank),
                dec.transition_fade_sec,
                true,
                t_now,
            );
        }
    }
    for action in &dec.role_lane_actions {
        if action.release_managed_scene {
            rt.release_bank_scenes(&action.managed_bank, action.transition_fade_sec, t_now);
            rt.autopilot_role_banks
                .retain(|b| b != &action.managed_bank);
        }
        if let Some(ref sid) = action.trigger_scene_id {
            if let Some(scene) = plan.scenes.iter().find(|s| s.id == *sid) {
                rt.trigger_scene_in_bank_with_fade_ex(
                    scene,
                    Some(&action.managed_bank),
                    action.transition_fade_sec,
                    true,
                    t_now,
                );
                if !rt
                    .autopilot_role_banks
                    .iter()
                    .any(|b| b == &action.managed_bank)
                {
                    rt.autopilot_role_banks.push(action.managed_bank.clone());
                }
            }
        }
    }
    if dec.palette_override_changed {
        if (dec.active_palette_id.is_none() && dec.prev_palette_id.is_none())
            || (dec.restore_manual_modifiers && dec.active_palette_id.is_none())
        {
            rt.palette_override = None;
        } else {
            let preserved_scene_id = dec
                .trigger_scene_id
                .clone()
                .or_else(|| dec.current_scene_id.clone())
                .or_else(|| {
                    rt.palette_override
                        .as_ref()
                        .and_then(|p| p.target_scene_id.clone())
                });
            rt.palette_override = Some(PaletteOverrideRuntime {
                target_bank: Some(dec.managed_bank.clone()),
                target_scene_id: preserved_scene_id,
                prev_palette_id: dec.prev_palette_id.clone(),
                active_palette_id: dec.active_palette_id.clone(),
                fade_start_t_sec: t_now,
                fade_duration_sec: dec.palette_fade_sec,
            });
        }
    }
    if dec.restore_manual_modifiers {
        rt.set_autopilot_speed_multiplier(1.0, t_now);
    } else if let Some(mult) = dec.speed_multiplier {
        rt.set_autopilot_speed_multiplier(mult, t_now);
    }
    if let Some(frozen) = dec.speed_frozen {
        rt.set_speed_frozen(frozen, t_now);
    }
    if let Some(kf) = dec.kick_flash_enabled {
        rt.audio_reactive.kick_flash_enabled = kf;
    }
    rt.autopilot_managed_bank = if dec.restore_manual_modifiers {
        rt.autopilot_role_banks.clear();
        None
    } else {
        Some(dec.managed_bank.clone())
    };
    rt.autopilot_dimmer_ceiling = dec
        .dimmer_ceiling
        .map(|cap| (dec.managed_bank.clone(), cap.clamp(0.0, 1.0)));
}

pub(crate) fn resolve_app_data_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("APPDATA")
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME"))
        .map(PathBuf::from)
    {
        return Some(dir.join("TaktLight"));
    }
    if let Some(profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        return Some(profile.join("AppData").join("Roaming").join("TaktLight"));
    }
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        return Some(home.join(".config").join("TaktLight"));
    }
    None
}

pub(crate) fn resolve_default_recent_projects_file() -> Option<PathBuf> {
    resolve_app_data_dir().map(|dir| dir.join("recent_projects.txt"))
}

pub(crate) fn load_recent_projects_from_file(path: &std::path::Path) -> Vec<String> {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if !trimmed.is_empty() && !out.iter().any(|p| p == trimmed) {
            out.push(trimmed.to_string());
            if out.len() >= MAX_RECENT_PROJECTS {
                break;
            }
        }
    }
    out
}

pub(crate) fn save_recent_projects_to_file(path: &std::path::Path, items: &[String]) {
    if let Some(parent) = path.parent() {
        if let Err(err) = std::fs::create_dir_all(parent) {
            logging::log_warn(&format!(
                "Failed to create recent projects dir '{}': {err}",
                parent.display()
            ));
            return;
        }
    }
    let body = items.join("\n");
    if let Err(err) = std::fs::write(path, body) {
        logging::log_warn(&format!(
            "Failed to save recent projects '{}': {err}",
            path.display()
        ));
    }
}

pub(crate) fn resolve_default_fixtures_dir() -> Option<PathBuf> {
    if let Some(override_dir) = std::env::var_os("TAKTLIGHT_FIXTURES_DIR") {
        let path = PathBuf::from(override_dir);
        if !path.as_os_str().is_empty() {
            return Some(path);
        }
    }
    if let Some(app_data) = resolve_app_data_dir() {
        return Some(app_data.join("fixtures"));
    }
    std::env::current_dir().ok().map(|d| d.join("fixtures"))
}

impl Drop for AppStateInner {
    fn drop(&mut self) {
        self.external_control.stop_all();
        self.api_server.lock().stop();
        self.autopilot_tick_stop.store(true, Ordering::SeqCst);
        if let Some(th) = self.autopilot_tick_handle.lock().take() {
            let _ = th.join();
        }
        self.live_audio_capture.lock().stop();
        self.midi_manager.lock().disconnect_output();
        self.midi_manager.lock().disconnect_input();
        if let Some(handle) = self.engine_handle.lock().take() {
            handle.shutdown();
        }
        if let Some(usb_mgr) = self.usb_dmx_manager.lock().take() {
            usb_mgr.shutdown();
        }
    }
}
