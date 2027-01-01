#![recursion_limit = "512"]

pub mod api;
mod live_io;
mod logging;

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

use api::mcp::{build_mcp_client_configs, McpClientConfigsBundleDto};
use api::schemas::ApiEvent;
use api::{LocalApiConfigDto, LocalApiManager, LocalApiStatusDto};
use live_io::{load_local_live_io_config, save_local_live_io_config, LocalLiveIoConfig};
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
    pub hazer_runtime: BTreeMap<String, HazerLaneRuntimeDto>,
    pub live_position_overrides: BTreeMap<String, LivePositionOverride>,
    pub live_beam_overrides: BTreeMap<String, LiveBeamOverride>,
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

const NIC_CACHE_TTL: Duration = Duration::from_secs(5);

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
    runtime_write_lock: Arc<Mutex<()>>,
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
    allow_live_audio_hardware: bool,
    pub external_sync_source: Arc<RwLock<ExternalSyncSource>>,
    pub midi_clock_tracker: Arc<Mutex<MidiClockTracker>>,
    pub ableton_link: Mutex<AbletonLinkService>,
    autopilot_tick_stop: Arc<AtomicBool>,
    autopilot_tick_handle: Mutex<Option<std::thread::JoinHandle<()>>>,
    next_fixture_seq: AtomicU64,
    pub api_events_tx: tokio::sync::broadcast::Sender<ApiEvent>,
    pub api_server: Mutex<LocalApiManager>,
}

const MAX_RECENT_PROJECTS: usize = 10;

fn build_cached_energy_profiles(show: &ShowState, cell_count: usize) -> Vec<EnergyProfileDef> {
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

fn resolve_energy_profile_for_id(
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
    cached_profiles
        .first()
        .cloned()
        .unwrap_or_else(|| {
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

fn resolve_active_energy_profile(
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

fn compute_autopilot_beat_pos(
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

fn apply_autopilot_decision(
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
            rt.autopilot_role_banks.retain(|b| b != &action.managed_bank);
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
                if !rt.autopilot_role_banks.iter().any(|b| b == &action.managed_bank) {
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

fn resolve_app_data_dir() -> Option<PathBuf> {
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

fn resolve_default_recent_projects_file() -> Option<PathBuf> {
    resolve_app_data_dir().map(|dir| dir.join("recent_projects.txt"))
}

fn load_recent_projects_from_file(path: &std::path::Path) -> Vec<String> {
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

fn save_recent_projects_to_file(path: &std::path::Path, items: &[String]) {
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

fn resolve_default_fixtures_dir() -> Option<PathBuf> {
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

impl AppState {
    pub fn new(start_engine_thread: bool) -> Self {
        let fixtures_dir = if start_engine_thread {
            resolve_default_fixtures_dir()
        } else {
            None
        };
        Self::new_with_fixtures_dir(start_engine_thread, fixtures_dir)
    }

    pub fn new_with_fixtures_dir(
        start_engine_thread: bool,
        fixtures_dir: Option<PathBuf>,
    ) -> Self {
        if let Some(ref dir) = fixtures_dir {
            let _ = std::fs::create_dir_all(dir.join("user"));
        }
        let fixture_library = RwLock::new(FixtureLibrary::load(fixtures_dir.as_deref()));
        let show_state = Arc::new(RwLock::new(ShowState::default()));
        let undo_history = Arc::new(Mutex::new(UndoHistory::default()));
        let initial_plan = {
            let show = show_state.read();
            let lib = fixture_library.read();
            compile_render_plan(1, &show, &lib).unwrap_or_else(|_| RenderPlan::default_studio_plan())
        };

        let plan = Arc::new(ArcSwap::from_pointee(initial_plan));
        let runtime = Arc::new(ArcSwap::from_pointee(RuntimeControl::new()));
        let credit_gate = FrameCreditGate::new(true);
        let (frame_tx, frame_rx) = watch::channel(Vec::new());
        let telemetry = Arc::new(RwLock::new(EngineTelemetrySnapshot {
            is_offline: true,
            output_enabled: false,
            ..Default::default()
        }));
        let adapter_selection = Arc::new(RwLock::new(AdapterSelection::Auto));
        let app_epoch = Instant::now();
        let audio_clock = Arc::new(InterpolatedAudioClock::new());
        let initial_interfaces = enumerate_ipv4_interfaces();

        let recent_projects_file = if start_engine_thread {
            resolve_default_recent_projects_file()
        } else {
            None
        };
        let fallback_autosave_path = recent_projects_file
            .as_ref()
            .and_then(|p| p.parent())
            .map(|dir| dir.join("untitled.takt.xml"));
        let initial_recent = recent_projects_file
            .as_deref()
            .map(load_recent_projects_from_file)
            .unwrap_or_default();
        let live_io_config_file = recent_projects_file
            .as_ref()
            .and_then(|p| p.parent())
            .map(|dir| dir.join("live_io_config.json"));
        let initial_live_io = live_io_config_file
            .as_deref()
            .map(load_local_live_io_config)
            .unwrap_or_default();
        let initial_sync_source = initial_live_io.external_sync_source;
        let initial_midi_in = initial_live_io.midi_input_port.clone();
        let initial_midi_out = initial_live_io.midi_output_port.clone();
        let initial_api_cfg = LocalApiConfigDto {
            enabled: initial_live_io.api_enabled,
            port: initial_live_io.api_port,
            bearer_token: initial_live_io.api_bearer_token.clone(),
            clear_bearer_token: false,
        };
        let (api_events_tx, _) = tokio::sync::broadcast::channel::<ApiEvent>(128);
        let external_sync_source = Arc::new(RwLock::new(initial_sync_source));
        let initial_usb_pref = UsbDmxPreference {
            serial_number: initial_live_io.preferred_usb_dmx_serial.clone(),
            port_name: initial_live_io.preferred_usb_dmx_port.clone(),
        };

        let (usb_dmx_manager, usb_dmx_router) = if start_engine_thread {
            let mgr = UsbDmxManager::spawn(false, initial_usb_pref);
            let router = mgr.handle();
            router.update_routes(plan.load().extract_usb_dmx_routes());
            (Some(mgr), Some(router))
        } else {
            (None, None)
        };

        let engine_handle = if start_engine_thread {
            let mut engine_cfg = EngineConfig::default();
            engine_cfg.audio_clock = Some(Arc::clone(&audio_clock));
            engine_cfg.app_epoch = Some(app_epoch);
            engine_cfg.external_sync_source = Some(Arc::clone(&external_sync_source));
            engine_cfg.usb_dmx_router = usb_dmx_router.clone();
            Some(spawn_engine_loop(
                engine_cfg,
                Arc::clone(&plan),
                Arc::clone(&runtime),
                frame_tx,
                Arc::clone(&telemetry),
                AdapterSelection::Auto,
                false,
            ))
        } else {
            None
        };
        let initial_audio_capture = LiveAudioCapture::new();
        initial_audio_capture.update_config_only(LiveAudioConfig {
            device_name: initial_live_io.audio_device_name.clone(),
            loopback: initial_live_io.audio_loopback,
            auto_gain: initial_live_io.audio_auto_gain,
            gain: initial_live_io.audio_gain.clamp(0.05, 8.0),
            sensitivity: initial_live_io.audio_sensitivity.clamp(0.0, 1.0),
            reaction_speed: initial_live_io.audio_reaction_speed.clamp(0.05, 1.0),
            beat_sync_enabled: initial_live_io.audio_beat_sync_enabled,
            phase_offset_ms: initial_live_io.audio_phase_offset_ms.clamp(-150.0, 150.0),
            ..LiveAudioConfig::default()
        });

        let initial_profiles = {
            let show = show_state.read();
            build_cached_energy_profiles(&show, plan.load().cell_count as usize)
        };

        let autopilot_ctrl = Arc::new(Mutex::new(EnergyAutoPilotController::default()));
        let energy_profiles_cache = Arc::new(ArcSwap::from_pointee(initial_profiles));
        let runtime_write_lock = Arc::new(Mutex::new(()));
        let autopilot_tick_stop = Arc::new(AtomicBool::new(false));
        let autopilot_tick_handle = if start_engine_thread {
            let stop = Arc::clone(&autopilot_tick_stop);
            let ap_arc = Arc::clone(&autopilot_ctrl);
            let prof_arc = Arc::clone(&energy_profiles_cache);
            let plan_arc = Arc::clone(&plan);
            let rt_arc = Arc::clone(&runtime);
            let rt_lock = Arc::clone(&runtime_write_lock);
            let epoch = app_epoch;
            std::thread::Builder::new()
                .name("taktlight-autopilot-tick".into())
                .spawn(move || {
                    while !stop.load(Ordering::Relaxed) {
                        std::thread::sleep(Duration::from_millis(50));
                        if stop.load(Ordering::Relaxed) {
                            break;
                        }
                        if !ap_arc.lock().is_enabled() {
                            continue;
                        }
                        let t_now = epoch.elapsed().as_secs_f64();
                        let cur_plan = plan_arc.load();
                        let profiles = prof_arc.load();
                        let valid_scenes: Vec<String> =
                            cur_plan.scenes.iter().map(|s| s.id.clone()).collect();
                        let valid_palettes: Vec<String> = cur_plan
                            .color_palettes
                            .iter()
                            .map(|p| p.id.clone())
                            .collect();
                        let _g = rt_lock.lock();
                        let cur_rt = rt_arc.load();
                        let mut ap = ap_arc.lock();
                        let active_prof =
                            resolve_active_energy_profile(&profiles, ap.active_profile_id());
                        let fb = active_prof.as_ref().map(|p| p.fallback_bpm).unwrap_or(120.0);
                        let beat_pos = compute_autopilot_beat_pos(&cur_rt, t_now, fb);
                        if let Some(dec) = ap.tick_beat_rotation_fallback(
                            t_now,
                            beat_pos,
                            active_prof.as_ref(),
                            &valid_scenes,
                            &valid_palettes,
                        ) {
                            let mut next_rt = (**cur_rt).clone();
                            apply_autopilot_decision(&mut next_rt, &cur_plan, &dec, t_now);
                            rt_arc.store(Arc::new(next_rt));
                        }
                    }
                })
                .ok()
        } else {
            None
        };

        let state = Self(Arc::new(AppStateInner {
            plan,
            runtime,
            runtime_write_lock,
            midi_bindings_cache: Arc::new(ArcSwap::from_pointee(Vec::new())),
            energy_profiles_cache,
            autopilot: autopilot_ctrl,
            credit_gate,
            frame_rx,
            telemetry,
            adapter_selection,
            stream_generation: Arc::new(AtomicU64::new(0)),
            engine_handle: Mutex::new(engine_handle),
            usb_dmx_manager: Mutex::new(usb_dmx_manager),
            usb_dmx_router,
            fixture_library,
            fixture_library_revision: AtomicU64::new(1),
            show_state,
            undo_history,
            autosave_manager: Mutex::new(AutosaveManager::new(app_epoch)),
            autosave_enabled: AtomicBool::new(true),
            has_pending_recovery: AtomicBool::new(false),
            fallback_autosave_path: Mutex::new(fallback_autosave_path),
            rollover_enabled: AtomicBool::new(false),
            output_enabled: AtomicBool::new(false),
            app_epoch,
            audio_clock,
            audio_cache: Mutex::new(AudioAnalysisCache::new()),
            cached_interfaces: RwLock::new((app_epoch, initial_interfaces)),
            current_project_path: Mutex::new(None),
            recent_projects: Mutex::new(initial_recent),
            recent_projects_file: Mutex::new(recent_projects_file),
            live_io_config_file: Mutex::new(live_io_config_file),
            live_io_config: Mutex::new(initial_live_io),
            midi_manager: Arc::new(Mutex::new(MidiDeviceManager::new())),
            midi_learn_target: Arc::new(Mutex::new(None)),
            midi_last_message: Arc::new(Mutex::new(None)),
            midi_active_bank: Arc::new(AtomicU8::new(0)),
            midi_soft_takeover: Arc::new(Mutex::new(MidiSoftTakeoverTracker::new(true))),
            live_audio_capture: Mutex::new(initial_audio_capture),
            allow_live_audio_hardware: start_engine_thread,
            external_sync_source,
            midi_clock_tracker: Arc::new(Mutex::new(MidiClockTracker::new())),
            ableton_link: Mutex::new(AbletonLinkService::new()),
            autopilot_tick_stop,
            autopilot_tick_handle: Mutex::new(autopilot_tick_handle),
            next_fixture_seq: AtomicU64::new(1),
            api_events_tx,
            api_server: Mutex::new(LocalApiManager::new(LocalApiConfigDto {
                enabled: false,
                port: initial_api_cfg.port,
                bearer_token: initial_api_cfg.bearer_token.clone(),
                clear_bearer_token: false,
            })),
        }));
        state.sync_midi_bindings_cache();
        if start_engine_thread {
            if initial_api_cfg.enabled {
                if let Err(err) = state.configure_local_api(initial_api_cfg) {
                    logging::log_warn(&format!("Startup Local API restore warning: {err}"));
                }
            }
            if initial_sync_source == ExternalSyncSource::AbletonLink {
                if let Err(err) = state.set_external_sync_source(ExternalSyncSource::AbletonLink) {
                    logging::log_warn(&format!("Startup Ableton Link restore warning: {err}"));
                }
            }
            if let Some(in_port) = initial_midi_in {
                if let Err(err) = state.connect_midi_input(Some(in_port.clone())) {
                    logging::log_warn(&format!(
                        "Startup MIDI input '{in_port}' restore warning: {err}"
                    ));
                }
            }
            if let Some(out_port) = initial_midi_out {
                if let Err(err) = state.connect_midi_output(Some(out_port.clone())) {
                    logging::log_warn(&format!(
                        "Startup MIDI output '{out_port}' restore warning: {err}"
                    ));
                }
            }
        }
        state
    }

    pub fn default_color_palettes() -> Vec<ColorPaletteDef> {
        let defs: [(&str, &str, &[&str]); 12] = [
            (
                "pal_rainbow",
                "Rainbow",
                &[
                    "#FF0000", "#FF8800", "#FFFF00", "#00FF00", "#00CCFF", "#0044FF", "#AA00FF",
                ],
            ),
            ("pal_cyber", "Cyberpunk Dual", &["#FF5500", "#2255AA"]),
            (
                "pal_warm",
                "Warm Tungsten",
                &["#FFCC66", "#FF8822", "#CC4400"],
            ),
            (
                "pal_fire",
                "Fire & Ember",
                &["#FF1100", "#FF6600", "#FFCC00"],
            ),
            (
                "pal_ocean",
                "Ocean Ice",
                &["#001F66", "#0077CC", "#00EEFF", "#CCF9FF"],
            ),
            (
                "pal_synthwave",
                "Neon Synthwave",
                &["#FF00AA", "#8800FF", "#00E5FF"],
            ),
            (
                "pal_sunset",
                "Sunset Glow",
                &["#FF2E63", "#FF7B25", "#FFD166", "#5E2BFF"],
            ),
            (
                "pal_forest",
                "Forest Emerald",
                &["#004D25", "#00C853", "#AEEA00"],
            ),
            (
                "pal_police",
                "Emergency Red Blue",
                &["#FF0000", "#0033FF"],
            ),
            (
                "pal_uv",
                "UV Violet",
                &["#3A0088", "#9D00FF", "#FF4DFF"],
            ),
            (
                "pal_rgb",
                "RGB Primary",
                &["#FF0000", "#00FF00", "#0000FF"],
            ),
            (
                "pal_white_temp",
                "Warm to Cool White",
                &["#FFD28A", "#FFFFFF", "#B8DCFF"],
            ),
        ];
        defs.into_iter()
            .map(|(id, name, stops)| ColorPaletteDef {
                id: id.into(),
                name: name.into(),
                hex_start: stops.first().copied().unwrap_or("#FFFFFF").into(),
                hex_end: stops.last().copied().unwrap_or("#FFFFFF").into(),
                colors: stops.iter().map(|s| (*s).into()).collect(),
            })
            .collect()
    }

    pub fn seed_default_studio_show(&self) {
        let mut show = self.show_state.write();
        if !show.scenes.is_empty() || !show.fx_library.is_empty() {
            return;
        }
        if show.color_palettes.is_empty() {
            show.color_palettes = Self::default_color_palettes();
        }
        if show.dimmer_palettes.is_empty() {
            show.dimmer_palettes = vec![DimmerPaletteDef {
                id: "dim_full".into(),
                name: "Full Intensity".into(),
                value_start: 1.0,
                value_end: 1.0,
            }];
        }
        show.scenes.push(SceneDef {
            id: "sc_new_1".into(),
            name: "New Scene".into(),
            bank: Some("Bank 1".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: Vec::new(),
            timeline_ref: None,
            flash_mode: false,
        });
        let lib = self.fixture_library.read();
        let rev = self.undo_history.lock().revision();
        if let Ok(compiled) = compile_render_plan(rev, &show, &lib) {
            let cell_count = compiled.cell_count as usize;
            self.store_compiled_plan(compiled);
            self.energy_profiles_cache
                .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
        }
    }

    fn store_compiled_plan(&self, compiled: RenderPlan) {
        if let Some(router) = &self.usb_dmx_router {
            router.update_routes(compiled.extract_usb_dmx_routes());
        }
        self.plan.store(Arc::new(compiled));
    }

    pub fn record_recent_project(&self, path: &std::path::Path) {
        let normalized = path.to_string_lossy().to_string();
        if normalized.trim().is_empty() {
            return;
        }
        let mut recent = self.recent_projects.lock();
        recent.retain(|p| p != &normalized);
        recent.insert(0, normalized);
        recent.truncate(MAX_RECENT_PROJECTS);
        let snapshot = recent.clone();
        drop(recent);
        if let Some(storage_path) = self.recent_projects_file.lock().clone() {
            save_recent_projects_to_file(&storage_path, &snapshot);
        }
    }

    pub fn get_recent_projects(&self) -> Vec<String> {
        self.recent_projects.lock().clone()
    }

    pub fn new_project(&self) -> ShowSnapshotDto {
        {
            let mut show = self.show_state.write();
            *show = ShowState::default();
        }
        {
            let mut history = self.undo_history.lock();
            *history = UndoHistory::default();
        }
        *self.current_project_path.lock() = None;
        self.next_fixture_seq.store(1, Ordering::Release);
        self.autopilot.lock().reset_for_new_show();
        self.update_runtime(|rt| {
            rt.active_scenes.clear();
            rt.live_layers.clear();
            rt.active_timeline_id = None;
            rt.timeline_playing = false;
            rt.timeline_playhead_sec = 0.0;
            rt.parked_channels.clear();
            rt.beat_clock.bpm = 120.0;
            rt.identified_fixture_id = None;
            rt.palette_override = None;
            rt.autopilot_managed_bank = None;
            rt.autopilot_role_banks.clear();
            rt.autopilot_dimmer_ceiling = None;
            rt.live_position_overrides.clear();
            rt.live_beam_overrides.clear();
        });
        self.audio_clock.publish(None);
        self.set_output_enabled(false);
        self.autosave_manager.lock().reset_clean(Instant::now());
        self.has_pending_recovery.store(false, Ordering::Release);
        self.seed_default_studio_show();
        self.sync_midi_bindings_cache();
        self.build_show_snapshot(Some("Started new project".to_string()), false)
    }

    pub fn active_autosave_target(&self) -> Option<PathBuf> {
        self.current_project_path
            .lock()
            .clone()
            .or_else(|| self.fallback_autosave_path.lock().clone())
    }

    pub fn set_autosave_enabled(&self, enabled: bool) -> bool {
        self.autosave_enabled.store(enabled, Ordering::Release);
        if !enabled {
            self.has_pending_recovery.store(false, Ordering::Release);
            if let Some(target) = self.active_autosave_target() {
                let _ = std::fs::remove_file(AutosaveManager::autosave_path(&target));
            }
            self.autosave_manager.lock().reset_clean(Instant::now());
        }
        enabled
    }

    pub fn check_startup_autosave_recovery(&self) -> bool {
        if !self.autosave_enabled.load(Ordering::Acquire) {
            self.has_pending_recovery.store(false, Ordering::Release);
            return false;
        }
        let found = self
            .active_autosave_target()
            .as_deref()
            .is_some_and(AutosaveManager::has_newer_autosave);
        self.has_pending_recovery.store(found, Ordering::Release);
        found
    }

    pub fn has_autosave_recovery(&self) -> bool {
        self.has_pending_recovery.load(Ordering::Acquire)
    }

    pub fn on_project_saved(&self, path: &std::path::Path) {
        self.undo_history.lock().mark_clean();
        self.autosave_manager.lock().reset_clean(Instant::now());
        self.has_pending_recovery.store(false, Ordering::Release);
        let sidecar = AutosaveManager::autosave_path(path);
        let _ = std::fs::remove_file(sidecar);
        if let Some(fallback) = self.fallback_autosave_path.lock().clone() {
            let _ = std::fs::remove_file(AutosaveManager::autosave_path(&fallback));
        }
    }

    pub fn recover_autosave(&self) -> Result<ShowSnapshotDto, String> {
        let target = self
            .active_autosave_target()
            .ok_or_else(|| "No autosave target configured".to_string())?;
        let auto_path = AutosaveManager::autosave_path(&target);
        let xml = std::fs::read_to_string(&auto_path)
            .map_err(|e| format!("Failed to read autosave '{}': {e}", auto_path.display()))?;
        let mut snapshot = self.import_show_xml(&xml)?;
        self.undo_history.lock().mark_dirty();
        let _ = std::fs::remove_file(&auto_path);
        self.autosave_manager.lock().reset_clean(Instant::now());
        self.has_pending_recovery.store(false, Ordering::Release);
        snapshot.toast = Some("Recovered unsaved changes from autosave".to_string());
        snapshot.has_autosave_recovery = false;
        snapshot.is_dirty = true;
        Ok(snapshot)
    }

    pub fn discard_autosave(&self) -> Result<(), String> {
        if let Some(target) = self.active_autosave_target() {
            let auto_path = AutosaveManager::autosave_path(&target);
            if auto_path.exists() {
                std::fs::remove_file(&auto_path)
                    .map_err(|e| format!("Failed to discard autosave: {e}"))?;
            }
        }
        self.autosave_manager.lock().reset_clean(Instant::now());
        self.has_pending_recovery.store(false, Ordering::Release);
        Ok(())
    }

    pub fn cached_ipv4_interfaces(&self, force_refresh: bool) -> Vec<NetworkInterfaceInfo> {
        let now = Instant::now();
        if !force_refresh {
            let guard = self.cached_interfaces.read();
            if now.duration_since(guard.0) < NIC_CACHE_TTL {
                return guard.1.clone();
            }
        }
        let fresh = enumerate_ipv4_interfaces();
        let mut guard = self.cached_interfaces.write();
        *guard = (now, fresh.clone());
        fresh
    }

    pub fn open_project_path(&self, path: &std::path::Path) -> Result<ShowSnapshotDto, String> {
        let xml = std::fs::read_to_string(path)
            .map_err(|e| format!("Failed to read project file '{}': {e}", path.display()))?;
        let mut snapshot = self.import_show_xml(&xml)?;
        *self.current_project_path.lock() = Some(path.to_path_buf());
        self.autosave_manager.lock().reset_clean(Instant::now());
        self.record_recent_project(path);
        let has_recovery = self.autosave_enabled.load(Ordering::Acquire)
            && AutosaveManager::has_newer_autosave(path);
        self.has_pending_recovery
            .store(has_recovery, Ordering::Release);
        snapshot.has_autosave_recovery = has_recovery;
        Ok(snapshot)
    }

    pub fn update_runtime<F, R>(&self, f: F) -> R
    where
        F: FnOnce(&mut RuntimeControl) -> R,
    {
        let _guard = self.runtime_write_lock.lock();
        let mut next = (**self.runtime.load()).clone();
        let res = f(&mut next);
        self.runtime.store(Arc::new(next));
        drop(_guard);
        let _ = self.api_events_tx.send(ApiEvent::runtime_updated("runtime_changed"));
        res
    }

    pub fn show_snapshot(&self) -> ShowSnapshotDto {
        self.build_show_snapshot(None, false)
    }

    pub fn allocate_fixture_id(&self) -> String {
        let seq = self.next_fixture_seq.fetch_add(1, Ordering::AcqRel);
        format!("fx_{seq:03}")
    }

    pub fn local_api_status(&self) -> LocalApiStatusDto {
        self.api_server.lock().status()
    }

    pub fn configure_local_api(
        &self,
        cfg: LocalApiConfigDto,
    ) -> Result<LocalApiStatusDto, String> {
        let (status, effective_cfg) = {
            let mut srv = self.api_server.lock();
            let st = srv.configure(self.clone(), cfg.clone())?;
            (st, srv.config())
        };
        let file = self.live_io_config_file.lock().clone();
        {
            let mut io_cfg = self.live_io_config.lock();
            io_cfg.api_enabled = status.enabled;
            io_cfg.api_port = effective_cfg.port;
            io_cfg.api_bearer_token = effective_cfg.bearer_token;
            if let Some(ref path) = file {
                save_local_live_io_config(path, &io_cfg);
            }
        }
        Ok(status)
    }

    pub fn set_blackout(&self, active: bool) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_blackout(active));
        self.snapshot()
    }

    pub fn set_grand_master(&self, value: f32) -> EngineSnapshotDto {
        self.midi_soft_takeover
            .lock()
            .notify_software_value_changed("grand_master");
        self.update_runtime(|rt| rt.set_grand_master(value));
        self.snapshot()
    }

    pub fn set_channel_park(
        &self,
        universe: u16,
        channel: u16,
        value: Option<u8>,
    ) -> Result<EngineSnapshotDto, String> {
        self.update_runtime(|rt| rt.set_park(universe, channel, value))
            .map_err(|e| e.to_string())?;
        Ok(self.snapshot())
    }

    pub fn clear_all_parked_channels(&self, universe: Option<u16>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.clear_parked(universe));
        self.snapshot()
    }

    pub fn set_output_enabled(&self, enabled: bool) -> EngineSnapshotDto {
        self.output_enabled.store(enabled, Ordering::Release);
        if let Some(router) = &self.usb_dmx_router {
            router.set_output_enabled(enabled);
        }
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            let _ = handle.set_output_enabled(enabled);
        }
        let _ = self.api_events_tx.send(ApiEvent::runtime_updated("output_enabled"));
        self.snapshot()
    }

    pub fn list_usb_dmx_devices(&self) -> Vec<UsbDmxDeviceInfo> {
        if let Some(router) = &self.usb_dmx_router {
            router.trigger_scan_sync()
        } else if self.allow_live_audio_hardware {
            OsSerialPortBackend.enumerate_ports().unwrap_or_default()
        } else {
            self.telemetry.read().usb_dmx_devices.clone()
        }
    }

    pub fn set_preferred_usb_dmx_device(
        &self,
        serial: Option<String>,
        port: Option<String>,
    ) -> EngineSnapshotDto {
        let cleaned_serial = serial
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let cleaned_port = port
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        {
            let mut cfg = self.live_io_config.lock();
            cfg.preferred_usb_dmx_serial = cleaned_serial.clone();
            cfg.preferred_usb_dmx_port = cleaned_port.clone();
            if let Some(path) = self.live_io_config_file.lock().as_deref() {
                save_local_live_io_config(path, &cfg);
            }
        }
        if let Some(router) = &self.usb_dmx_router {
            router.set_preference(UsbDmxPreference {
                serial_number: cleaned_serial,
                port_name: cleaned_port,
            });
        }
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("usb_dmx_preference"));
        self.snapshot()
    }

    pub fn unpatch_fixture(&self, fixture_id: &str) -> Result<ShowSnapshotDto, String> {
        let (removed, group_updates) = {
            let show = self.show_state.read();
            let removed = show
                .patch
                .iter()
                .find(|f| f.id == fixture_id)
                .cloned()
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?;
            let group_updates: Vec<ShowCommand> = show
                .groups
                .iter()
                .filter(|g| g.targets.iter().any(|t| t == fixture_id))
                .map(|g| {
                    let mut updated = g.clone();
                    updated.targets.retain(|t| t != fixture_id);
                    ShowCommand::UpsertGroup {
                        before: Some(g.clone()),
                        after: updated,
                    }
                })
                .collect();
            (removed, group_updates)
        };
        let name = removed.name.clone();
        let cmd = if group_updates.is_empty() {
            ShowCommand::UnpatchFixture { removed }
        } else {
            let mut commands = Vec::with_capacity(1 + group_updates.len());
            commands.push(ShowCommand::UnpatchFixture { removed });
            commands.extend(group_updates);
            ShowCommand::Batch {
                label: format!("Removed {name} from patch"),
                commands,
            }
        };
        let res = self.execute_show_command(
            cmd,
            Some(format!("Removed {name} from patch")),
            false,
        )?;
        self.update_runtime(|rt| {
            if rt.identified_fixture_id.as_deref() == Some(fixture_id) {
                rt.identified_fixture_id = None;
            }
        });
        Ok(res)
    }

    pub fn batch_update_fixture_grid_pos(
        &self,
        updates: Vec<(String, GridPos)>,
    ) -> Result<ShowSnapshotDto, String> {
        if updates.is_empty() {
            return Ok(self.show_snapshot());
        }
        let cmds: Vec<ShowCommand> = {
            let show = self.show_state.read();
            let mut out = Vec::with_capacity(updates.len());
            for (fixture_id, after) in updates {
                if let Some(fx) = show.patch.iter().find(|f| f.id == fixture_id) {
                    out.push(ShowCommand::UpdateFixtureGridPos {
                        fixture_id,
                        before: fx.grid_pos,
                        after,
                        coalesce_key: None,
                    });
                }
            }
            out
        };
        if cmds.is_empty() {
            return Ok(self.show_snapshot());
        }
        self.execute_show_command(
            ShowCommand::Batch {
                label: "Quick Arrange 2D".to_string(),
                commands: cmds,
            },
            Some("Arranged fixtures on 2D stage".to_string()),
            false,
        )
    }

    pub fn update_fixture_grid_pos(
        &self,
        fixture_id: &str,
        grid_pos: GridPos,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.grid_pos)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        self.execute_show_command(
            ShowCommand::UpdateFixtureGridPos {
                fixture_id: fixture_id.to_string(),
                before,
                after: grid_pos,
                coalesce_key,
            },
            None,
            false,
        )
    }

    pub fn update_fixture_calibration(
        &self,
        fixture_id: &str,
        calibration: FixtureCalibration,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.calibration)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        self.execute_show_command(
            ShowCommand::UpdateFixtureCalibration {
                fixture_id: fixture_id.to_string(),
                before,
                after: calibration,
                coalesce_key,
            },
            None,
            false,
        )
    }

    pub fn update_fixture_stage_bounds(
        &self,
        fixture_id: &str,
        stage_bounds: StageBounds,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.stage_bounds)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        let sanitized = stage_bounds.sanitized();
        self.execute_show_command(
            ShowCommand::UpdateFixtureStageBounds {
                fixture_id: fixture_id.to_string(),
                before,
                after: sanitized,
                coalesce_key,
            },
            None,
            false,
        )
    }

    pub fn update_fixture_role(
        &self,
        fixture_id: &str,
        role: Option<FixtureRole>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.role)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        if before == role {
            return Ok(self.build_show_snapshot(None, false));
        }
        let toast = match role {
            Some(r) => format!("Set Auto-Pilot category to {}", r.as_str()),
            None => "Cleared Auto-Pilot category (Global)".to_string(),
        };
        self.execute_show_command(
            ShowCommand::UpdateFixtureRoles {
                changes: vec![(fixture_id.to_string(), before, role)],
            },
            Some(toast),
            false,
        )
    }

    pub fn rename_fixture(&self, fixture_id: &str, name: &str) -> Result<ShowSnapshotDto, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("fixture name must not be empty".to_string());
        }
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.name.clone())
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        if before == trimmed {
            return Ok(self.show_snapshot());
        }
        self.execute_show_command(
            ShowCommand::RenameFixture {
                fixture_id: fixture_id.to_string(),
                before,
                after: trimmed.to_string(),
            },
            Some(format!("Renamed fixture to {trimmed}")),
            false,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_fixture_patch_atomic(
        &self,
        fixture_id: &str,
        universe: Option<u16>,
        address: Option<u16>,
        rollover_split: bool,
        grid_pos: Option<GridPos>,
        calibration: Option<FixtureCalibration>,
        role: Option<Option<FixtureRole>>,
        name: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let (commands, toast) = {
            let show = self.show_state.read();
            let fx = show
                .patch
                .iter()
                .find(|f| f.id == fixture_id)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?;
            let mut cmds = Vec::new();
            let mut toast = None;

            if let (Some(u), Some(a)) = (universe, address) {
                let outcome = find_placement(
                    &show.patch,
                    &show.network_outputs.universes,
                    &fx.name,
                    u,
                    a,
                    fx.channel_count,
                    rollover_split,
                    Some(fixture_id),
                )
                .map_err(|e| e.to_string())?;
                toast = Some(if outcome.moved_from_requested || outcome.was_split {
                    outcome.toast_message
                } else {
                    format!("{} moved to U{}.{:03}", fx.name, outcome.universe, outcome.address)
                });
                cmds.push(ShowCommand::MoveFixturePatch {
                    fixture_id: fixture_id.to_string(),
                    before_universe: fx.universe,
                    before_address: fx.address,
                    after_universe: outcome.universe,
                    after_address: outcome.address,
                    auto_created_universes: outcome.auto_create_universes,
                });
            }

            if let Some(pos) = grid_pos {
                cmds.push(ShowCommand::UpdateFixtureGridPos {
                    fixture_id: fixture_id.to_string(),
                    before: fx.grid_pos,
                    after: pos,
                    coalesce_key: None,
                });
            }

            if let Some(cal) = calibration {
                cmds.push(ShowCommand::UpdateFixtureCalibration {
                    fixture_id: fixture_id.to_string(),
                    before: fx.calibration,
                    after: cal,
                    coalesce_key: None,
                });
            }

            if let Some(role_opt) = role {
                if fx.role != role_opt {
                    cmds.push(ShowCommand::UpdateFixtureRoles {
                        changes: vec![(fixture_id.to_string(), fx.role, role_opt)],
                    });
                }
            }

            if let Some(next_name) = name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                if fx.name != next_name {
                    cmds.push(ShowCommand::RenameFixture {
                        fixture_id: fixture_id.to_string(),
                        before: fx.name.clone(),
                        after: next_name.to_string(),
                    });
                }
            }

            (cmds, toast)
        };

        if commands.is_empty() {
            return Ok(self.show_snapshot());
        }
        let cmd = if commands.len() == 1 {
            commands.into_iter().next().unwrap()
        } else {
            ShowCommand::Batch {
                label: format!("Updated fixture {fixture_id}"),
                commands,
            }
        };
        self.execute_show_command(cmd, toast, false)
    }

    pub fn delete_user_fixture(&self, id: &str) -> Result<(), String> {
        let mut lib = self.fixture_library.write();
        lib.delete_user_fixture(id)?;
        drop(lib);
        let rev = self.fixture_library_revision.fetch_add(1, Ordering::AcqRel) + 1;
        let _ = self
            .api_events_tx
            .send(ApiEvent::fixtures_updated(rev, "fixture_deleted"));
        Ok(())
    }

    pub fn delete_user_fixture_checked(&self, id: &str, force: bool) -> Result<(), String> {
        if !force {
            let patched_count = self
                .show_state
                .read()
                .patch
                .iter()
                .filter(|f| f.profile == id)
                .count();
            if patched_count > 0 {
                return Err(format!(
                    "fixture '{id}' is currently patched {patched_count} time(s) in the active show; pass force=true to delete anyway"
                ));
            }
        }
        self.delete_user_fixture(id)
    }

    pub fn search_fixture_database(&self, query: &CatalogSearchQuery) -> CatalogSearchResult {
        let lib = self.fixture_library.read();
        search_unified_catalog(&lib, query)
    }

    pub fn get_fixture_profile(&self, id: &str) -> Result<FixtureDetail, String> {
        if let Some(detail) = self.fixture_library.read().resolve_entry(id) {
            return Ok((*detail).clone());
        }
        get_catalog_fixture_detail(id)
    }

    pub fn clone_fixture_from_database(
        &self,
        source_id: &str,
        slug_override: Option<&str>,
        new_name: Option<&str>,
    ) -> Result<FixtureDetail, String> {
        let mut raw_json = if let Some(entry) = self.fixture_library.read().resolve_entry(source_id) {
            entry.raw_json.clone()
        } else {
            get_catalog_fixture_json(source_id)?
        };

        let mut parsed_val: serde_json::Value = serde_json::from_str(&raw_json)
            .map_err(|e| format!("source fixture JSON is invalid: {e}"))?;
        let current_name = parsed_val
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Cloned Fixture")
            .to_string();

        if let Some(renamed) = new_name.map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(obj) = parsed_val.as_object_mut() {
                obj.insert(
                    "name".to_string(),
                    serde_json::Value::String(renamed.to_string()),
                );
                if obj.get("shortName").is_some() {
                    obj.insert(
                        "shortName".to_string(),
                        serde_json::Value::String(renamed.chars().take(24).collect()),
                    );
                }
            }
            raw_json = serde_json::to_string_pretty(&parsed_val)
                .map_err(|e| format!("failed to serialize cloned fixture: {e}"))?;
        }

        let target_name = new_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&current_name);
        let base_slug = slug_override
            .and_then(sanitize_fixture_slug)
            .or_else(|| sanitize_fixture_slug(target_name))
            .unwrap_or_else(|| "cloned_fixture".to_string());

        // Avoid accidentally overwriting an existing user fixture if no explicit slug_override was given
        let final_slug = if slug_override.is_some() {
            base_slug
        } else {
            let lib = self.fixture_library.read();
            let candidate_id = format!("user/{base_slug}.json");
            if lib.get_entry(&candidate_id).is_none() || source_id.starts_with("ofl/") || source_id.starts_with("qlcplus/") {
                base_slug
            } else {
                let mut n = 2usize;
                loop {
                    let next = format!("{base_slug}_{n}");
                    if lib.get_entry(&format!("user/{next}.json")).is_none() {
                        break next;
                    }
                    n += 1;
                }
            }
        };

        self.save_fixture(&final_slug, &raw_json).map_err(|issues| {
            let msgs: Vec<String> = issues.iter().map(|i| i.message.clone()).collect();
            format!("cloned fixture validation failed: {}", msgs.join("; "))
        })
    }

    pub fn import_fixture_bytes(
        &self,
        file_name: &str,
        bytes: &[u8],
        slug_override: Option<&str>,
    ) -> Result<ImportedFixtureDto, String> {
        const MAX_IMPORT_BYTES: usize = 20 * 1024 * 1024;
        if bytes.len() > MAX_IMPORT_BYTES {
            return Err("fixture import file exceeds 20 MiB safety limit".to_string());
        }
        let cand = import_fixture_file_bytes(file_name, bytes)?;
        let slug = slug_override
            .and_then(sanitize_fixture_slug)
            .unwrap_or(cand.suggested_slug);
        let detail = self.save_fixture(&slug, &cand.raw_json).map_err(|issues| {
            let msgs: Vec<String> = issues.iter().map(|i| i.message.clone()).collect();
            format!("imported fixture failed validation: {}", msgs.join("; "))
        })?;
        Ok(ImportedFixtureDto {
            detail,
            source_format: cand.source_format,
        })
    }

    pub fn import_fixture_path(
        &self,
        path: &Path,
        slug_override: Option<&str>,
    ) -> Result<ImportedFixtureDto, String> {
        let meta = std::fs::metadata(path)
            .map_err(|e| format!("could not inspect '{}': {e}", path.display()))?;
        if meta.len() > 20 * 1024 * 1024 {
            return Err("fixture import file exceeds 20 MiB safety limit".to_string());
        }
        let bytes = std::fs::read(path)
            .map_err(|e| format!("could not read '{}': {e}", path.display()))?;
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("fixture.json");
        self.import_fixture_bytes(file_name, &bytes, slug_override)
    }

    pub fn parse_fixture_creator_spec(&self, id_or_json: &str) -> Result<FixtureCreatorSpec, String> {
        let trimmed = id_or_json.trim();
        if trimmed.starts_with('{') {
            return parse_ofl_json_to_creator_spec(trimmed);
        }
        let detail = self.get_fixture_profile(trimmed)?;
        parse_ofl_json_to_creator_spec(&detail.raw_json)
    }

    pub fn compile_fixture_creator_spec(spec: &FixtureCreatorSpec) -> CompiledCreatorFixture {
        compile_creator_spec(spec)
    }

    pub fn save_fixture_creator_spec(
        &self,
        slug: &str,
        spec: &FixtureCreatorSpec,
    ) -> Result<FixtureDetail, Vec<SchemaValidationIssue>> {
        let compiled = compile_creator_spec(spec);
        if !compiled.valid {
            return Err(compiled.issues);
        }
        self.save_fixture(slug, &compiled.raw_json)
    }

    pub fn snapshot(&self) -> EngineSnapshotDto {
        let rt = self.runtime.load();
        let plan = self.plan.load();
        let tel = self.telemetry.read();
        let selection = self.adapter_selection.read().clone();

        let parked_channels = rt
            .parked_channels
            .iter()
            .map(|(&(universe, channel), &value)| ParkedChannelDto {
                universe,
                channel,
                value,
            })
            .collect();

        let t_now = self.app_epoch.elapsed().as_secs_f64();

        let midi_status = self.midi_status_snapshot(false);
        let live_audio_config = self.live_audio_capture.lock().config();
        let live_audio_metrics = self.live_audio_capture.lock().metrics();
        let external_sync = self.external_sync_status_snapshot(t_now, &tel);

        // Keep beat-quantized Auto-Pilot rotation ticking in headless tests where background ticker is off
        if self.autopilot_tick_handle.lock().is_none() {
            let profiles = self.energy_profiles_cache.load();
            let valid_scenes: Vec<String> = plan.scenes.iter().map(|s| s.id.clone()).collect();
            let valid_palettes: Vec<String> =
                plan.color_palettes.iter().map(|p| p.id.clone()).collect();
            let active_prof = {
                let ctrl = self.autopilot.lock();
                resolve_active_energy_profile(&profiles, ctrl.active_profile_id())
            };
            let fb = active_prof.as_ref().map(|p| p.fallback_bpm).unwrap_or(120.0);
            let beat_pos = compute_autopilot_beat_pos(&rt, t_now, fb);
            let maybe_dec = self.autopilot.lock().tick_beat_rotation_fallback(
                t_now,
                beat_pos,
                active_prof.as_ref(),
                &valid_scenes,
                &valid_palettes,
            );
            if let Some(dec) = maybe_dec {
                self.update_runtime(|next_rt| {
                    apply_autopilot_decision(next_rt, &plan, &dec, t_now);
                });
            }
        }

        let rt = self.runtime.load();
        let active_scenes = rt
            .active_scenes
            .iter()
            .filter(|s| !s.is_finished(t_now))
            .cloned()
            .collect();
        let autopilot_status = {
            let profiles = self.energy_profiles_cache.load();
            let ctrl = self.autopilot.lock();
            let active_prof = resolve_active_energy_profile(&profiles, ctrl.active_profile_id());
            let fb = active_prof.as_ref().map(|p| p.fallback_bpm).unwrap_or(120.0);
            let cur_beat = compute_autopilot_beat_pos(&rt, t_now, fb);
            ctrl.status_at(active_prof.as_ref(), cur_beat)
        };

        let (preferred_usb_dmx_serial, preferred_usb_dmx_port) = {
            let io_cfg = self.live_io_config.lock();
            (
                io_cfg.preferred_usb_dmx_serial.clone(),
                io_cfg.preferred_usb_dmx_port.clone(),
            )
        };
        let (usb_dmx_devices, usb_dmx_bindings, last_usb_dmx_error) =
            if let Some(router) = &self.usb_dmx_router {
                let usb_snap = router.telemetry_snapshot();
                (usb_snap.devices, usb_snap.bindings, usb_snap.last_error)
            } else {
                (
                    tel.usb_dmx_devices.clone(),
                    tel.usb_dmx_bindings.clone(),
                    tel.last_usb_dmx_error.clone(),
                )
            };

        EngineSnapshotDto {
            grand_master: rt.grand_master,
            blackout: rt.blackout,
            parked_channels,
            live_layers: rt.live_layers.clone(),
            active_scenes,
            live_bpm: rt.beat_clock.bpm,
            tap_sync_mode: rt.tap_sync_mode,
            beat_phase: rt.beat_clock.beat_phase_at(t_now),
            beat_index: rt.beat_clock.beat_index_at(t_now),
            speed_multiplier: rt.beat_clock.speed_multiplier,
            speed_frozen: rt.beat_clock.frozen,
            flash_strobe_active: rt.flash_strobe_active,
            live_fade_override_sec: rt.live_fade_override_sec,
            quick_color_override_hex: rt.quick_color_override_hex.clone(),
            group_dimmer_overrides: rt.group_dimmer_overrides.clone(),
            active_timeline_id: rt.active_timeline_id.clone(),
            timeline_playing: rt.timeline_playing,
            timeline_playhead_sec: if external_sync.source == ExternalSyncSource::ArtTimeCode {
                match (tel.last_arttimecode, tel.last_arttimecode_sec) {
                    (Some(tc), Some(rx_t)) if (-0.05..=1.0).contains(&(t_now - rx_t)) => {
                        (tc.to_seconds()
                            + (t_now - rx_t).max(0.0)
                            + rt.latency_offset_ms / 1000.0)
                            .max(0.0)
                    }
                    _ => rt
                        .effective_timeline_playhead_sec(t_now)
                        .unwrap_or(rt.timeline_playhead_sec),
                }
            } else {
                rt.effective_timeline_playhead_sec(t_now)
                    .unwrap_or(rt.timeline_playhead_sec)
            },
            latency_offset_ms: rt.latency_offset_ms,
            universes: plan.universes.clone(),
            interfaces: self.cached_ipv4_interfaces(false),
            adapter_selection: selection,
            is_offline: tel.is_offline,
            output_enabled: self.output_enabled.load(Ordering::Acquire),
            discovery_available: tel.discovery_available,
            active_interface: tel.active_interface.clone(),
            discovered_nodes: tel.discovered_nodes.clone(),
            discovered_rdm_devices: tel.discovered_rdm_devices.clone(),
            jitter_stats: tel.jitter_stats,
            jitter_samples_us: tel.jitter_samples_us.clone(),
            identified_fixture_id: rt.identified_fixture_id.clone(),
            last_network_error: tel.last_network_error.clone(),
            usb_dmx_devices,
            usb_dmx_bindings,
            last_usb_dmx_error,
            preferred_usb_dmx_serial,
            preferred_usb_dmx_port,
            midi_status,
            live_audio_config,
            live_audio_metrics,
            live_audio_last_error: self.live_audio_capture.lock().last_error(),
            external_sync,
            autopilot_status,
            show_revision: self.undo_history.lock().revision(),
            fixture_library_revision: self.fixture_library_revision.load(Ordering::Acquire),
            local_api: self.api_server.lock().status(),
            hazer_runtime: plan
                .hazer_lanes
                .iter()
                .map(|lane| {
                    let st = rt.hazer_lanes.get(&lane.id).cloned().unwrap_or_default();
                    let burst_active = st.is_burst_active_at(t_now, lane.max_burst_sec);
                    let burst_remaining_sec = st.burst_remaining_sec_at(t_now, lane.max_burst_sec);
                    (
                        lane.id.clone(),
                        HazerLaneRuntimeDto {
                            armed: st.armed,
                            output_level: st.output_level,
                            fan_level: st.fan_level,
                            burst_active,
                            burst_remaining_sec,
                            burst_duration_sec: st.burst_duration_sec,
                            burst_level: st.burst_level,
                        },
                    )
                })
                .collect(),
            live_position_overrides: rt.live_position_overrides.clone(),
            live_beam_overrides: rt.live_beam_overrides.clone(),
        }
    }

    pub fn validate_fixture(raw_json: &str) -> FixtureValidationResult {
        match validate_and_parse_ofl(raw_json) {
            Ok((_def, expanded_modes)) => {
                let pixel_count = expanded_modes
                    .iter()
                    .map(|m| m.cells.len() as u16)
                    .max()
                    .unwrap_or(1);
                FixtureValidationResult {
                    valid: true,
                    issues: Vec::new(),
                    expanded_modes,
                    pixel_count,
                }
            }
            Err(issues) => FixtureValidationResult {
                valid: false,
                issues,
                expanded_modes: Vec::new(),
                pixel_count: 0,
            },
        }
    }

    pub fn save_fixture(
        &self,
        slug: &str,
        raw_json: &str,
    ) -> Result<FixtureDetail, Vec<SchemaValidationIssue>> {
        let mut lib = self.fixture_library.write();
        let res = lib.save_user_fixture(slug, raw_json).map_err(|err| match err {
            SaveFixtureError::Validation(issues) => issues,
            other => vec![SchemaValidationIssue {
                instance_path: "/".to_string(),
                schema_path: "".to_string(),
                message: other.to_string(),
            }],
        });
        drop(lib);
        if res.is_ok() {
            let rev = self.fixture_library_revision.fetch_add(1, Ordering::AcqRel) + 1;
            let _ = self
                .api_events_tx
                .send(ApiEvent::fixtures_updated(rev, "fixture_saved"));
        }
        res
    }

    fn collect_missing_fixtures(&self, show: &ShowState) -> Vec<MissingFixtureDto> {
        let lib = self.fixture_library.read();
        let mut grouped: std::collections::BTreeMap<(String, String), MissingFixtureDto> =
            std::collections::BTreeMap::new();
        for fx in &show.patch {
            let reason = match lib.resolve_entry(&fx.profile) {
                None => Some("missing_profile"),
                Some(detail) => {
                    if detail.expanded_modes.iter().any(|m| m.name == fx.mode) {
                        None
                    } else {
                        Some("missing_mode")
                    }
                }
            };
            if let Some(reason_str) = reason {
                let entry = grouped
                    .entry((fx.profile.clone(), fx.mode.clone()))
                    .or_insert_with(|| MissingFixtureDto {
                        profile: fx.profile.clone(),
                        mode: fx.mode.clone(),
                        fixture_ids: Vec::new(),
                        fixture_names: Vec::new(),
                        reason: reason_str.to_string(),
                    });
                entry.fixture_ids.push(fx.id.clone());
                entry.fixture_names.push(fx.name.clone());
            }
        }
        grouped.into_values().collect()
    }

    pub fn export_show_xml_with_embedded(&self) -> Result<String, String> {
        let mut show = self.show_state.read().clone();
        {
            let lib = self.fixture_library.read();
            show.embedded_fixtures.clear();
            for fx in &show.patch {
                if show.embedded_fixtures.contains_key(&fx.profile) {
                    continue;
                }
                if let Some(detail) = lib.resolve_entry(&fx.profile) {
                    show.embedded_fixtures
                        .insert(fx.profile.clone(), detail.raw_json.clone());
                }
            }
        }
        serialize_show_xml(&show).map_err(|e| e.to_string())
    }

    fn build_show_snapshot(
        &self,
        toast: Option<String>,
        cross_protocol_warning: bool,
    ) -> ShowSnapshotDto {
        let show = self.show_state.read().clone();
        let missing_fixtures = self.collect_missing_fixtures(&show);
        let history = self.undo_history.lock();
        let plan = self.plan.load();
        ShowSnapshotDto {
            revision: history.revision(),
            show,
            compiled_cells: plan.cells.clone(),
            can_undo: history.can_undo(),
            can_redo: history.can_redo(),
            is_dirty: history.is_dirty(),
            rollover_enabled: self.rollover_enabled.load(Ordering::Acquire),
            toast,
            cross_protocol_warning,
            has_autosave_recovery: self.has_autosave_recovery(),
            missing_fixtures,
        }
    }

    /// Background dirty-check: writes an `.autosave` snapshot when the 60 s interval elapsed
    /// since the last write, even if no further commands arrive. Returns true when written.
    pub fn autosave_tick(&self) -> bool {
        if !self.autosave_enabled.load(Ordering::Acquire) {
            return false;
        }
        let now = Instant::now();
        let Some(show) = self.show_state.try_read() else {
            return false;
        };
        let mut autosave = self.autosave_manager.lock();
        if !autosave.should_autosave(now) {
            return false;
        }
        let Some(target_path) = self.active_autosave_target() else {
            return false;
        };
        match autosave.write_autosave(&target_path, &show, now) {
            Ok(_) => true,
            Err(err) => {
                logging::log_error(&format!(
                    "Autosave failed for '{}': {err}",
                    target_path.display()
                ));
                false
            }
        }
    }

    pub fn execute_show_command(
        &self,
        cmd: ShowCommand,
        toast: Option<String>,
        cross_protocol_warning: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let mut show = self.show_state.write();
        let mut history = self.undo_history.lock();
        let revision = history
            .execute(&mut show, cmd)
            .map_err(|e| e.to_string())?;
        let lib = self.fixture_library.read();
        let compiled = compile_render_plan(revision, &show, &lib).map_err(|e| e.to_string())?;
        let cell_count = compiled.cell_count as usize;
        self.store_compiled_plan(compiled);
        self.energy_profiles_cache
            .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
        drop(lib);
        drop(history);

        let mut final_toast = toast;
        if self.autosave_enabled.load(Ordering::Acquire) {
            let now = Instant::now();
            let mut autosave = self.autosave_manager.lock();
            autosave.record_dirty_revision();
            if autosave.should_autosave(now) {
                if let Some(target_path) = self.active_autosave_target() {
                    if let Err(err) = autosave.write_autosave(&target_path, &show, now) {
                        logging::log_error(&format!(
                            "Autosave failed for '{}': {err}",
                            target_path.display()
                        ));
                        if final_toast.is_none() {
                            final_toast = Some(format!("Autosave warning: {err}"));
                        }
                    }
                }
            }
        }
        drop(show);
        let _ = self
            .api_events_tx
            .send(ApiEvent::show_updated(revision, "show_command"));
        Ok(self.build_show_snapshot(final_toast, cross_protocol_warning))
    }

    pub fn patch_fixtures(
        &self,
        profile_id: &str,
        mode_name: &str,
        name_prefix: &str,
        count: u16,
        universe: u16,
        address: u16,
        rollover_split: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let count = count.clamp(1, 64);
        let (channel_count, pixel_count) = {
            let lib = self.fixture_library.read();
            let detail = lib
                .resolve_entry(profile_id)
                .ok_or_else(|| format!("profile '{profile_id}' not found"))?;
            let mode = detail
                .expanded_modes
                .iter()
                .find(|m| m.name == mode_name)
                .ok_or_else(|| format!("mode '{mode_name}' not found"))?;
            (mode.channel_count as u16, detail.summary.pixel_count.max(1))
        };

        let existing_show = self.show_state.read().clone();
        let mut batch = Vec::with_capacity(count as usize);
        let existing_count = existing_show.patch.len();
        let is_multicell = pixel_count > 1;
        for idx in 0..count {
            let seq = self.next_fixture_seq.fetch_add(1, Ordering::AcqRel);
            let id = format!("fx_{seq:03}");
            let name = if count == 1 {
                name_prefix.trim().to_string()
            } else {
                format!("{} {}", name_prefix.trim(), idx + 1)
            };
            let slot = existing_count + (idx as usize);
            let (grid_x, grid_y, scale_x) = if is_multicell {
                // Multi-cell bars/matrices: 2 wide non-overlapping columns (spacing 0.48 > scale_x 0.28)
                let row = slot % 6;
                let col = (slot / 6) % 2;
                (
                    (0.24 + (col as f32) * 0.50).min(0.82),
                    (0.14 + (row as f32) * 0.14).min(0.88),
                    0.28_f32,
                )
            } else {
                (
                    (0.22 + ((slot / 6) % 3) as f32 * 0.28).min(0.86),
                    (0.15 + (slot % 6) as f32 * 0.14).min(0.88),
                    0.30_f32,
                )
            };
            batch.push((
                id,
                profile_id.to_string(),
                mode_name.to_string(),
                name,
                channel_count,
                GridPos {
                    x: grid_x,
                    y: grid_y,
                    rotation: 0.0,
                    scale_x,
                    scale_y: 0.05,
                },
                FixtureCalibration::default(),
            ));
        }

        let (added, auto_created, outcomes) = auto_patch_batch(
            &existing_show.patch,
            &existing_show.network_outputs.universes,
            batch,
            universe,
            address,
            rollover_split,
        )
        .map_err(|e| e.to_string())?;

        let cross_warning = outcomes.iter().any(|o| o.cross_protocol_warning);
        let toast = if outcomes.len() == 1 {
            Some(outcomes[0].toast_message.clone())
        } else if let Some(first) = outcomes.first() {
            Some(format!(
                "Patched {} fixtures starting at U{}.{:03}",
                outcomes.len(),
                first.universe,
                first.address
            ))
        } else {
            None
        };

        self.execute_show_command(
            ShowCommand::PatchFixtures {
                added,
                auto_created_universes: auto_created,
            },
            toast,
            cross_warning,
        )
    }

    pub fn move_fixture_patch(
        &self,
        fixture_id: &str,
        universe: u16,
        address: u16,
        rollover_split: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let show = self.show_state.read().clone();
        let fx = show
            .patch
            .iter()
            .find(|f| f.id == fixture_id)
            .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?;

        let outcome = find_placement(
            &show.patch,
            &show.network_outputs.universes,
            &fx.name,
            universe,
            address,
            fx.channel_count,
            rollover_split,
            Some(fixture_id),
        )
        .map_err(|e| e.to_string())?;

        let before_universe = fx.universe;
        let before_address = fx.address;
        let toast = if outcome.moved_from_requested || outcome.was_split {
            Some(outcome.toast_message)
        } else {
            Some(format!(
                "{} moved to U{}.{:03}",
                fx.name, outcome.universe, outcome.address
            ))
        };

        self.execute_show_command(
            ShowCommand::MoveFixturePatch {
                fixture_id: fixture_id.to_string(),
                before_universe,
                before_address,
                after_universe: outcome.universe,
                after_address: outcome.address,
                auto_created_universes: outcome.auto_create_universes,
            },
            toast,
            outcome.cross_protocol_warning,
        )
    }

    pub fn change_fixture_mode(
        &self,
        fixture_id: &str,
        new_mode: &str,
        strategy: ModeSwitchStrategy,
        rollover_split: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let show = self.show_state.read().clone();
        let fx = show
            .patch
            .iter()
            .find(|f| f.id == fixture_id)
            .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
            .clone();

        let new_channel_count = {
            let lib = self.fixture_library.read();
            let detail = lib
                .resolve_entry(&fx.profile)
                .ok_or_else(|| format!("profile '{}' not found", fx.profile))?;
            let mode = detail
                .expanded_modes
                .iter()
                .find(|m| m.name == new_mode)
                .ok_or_else(|| format!("mode '{new_mode}' not found on '{}'", fx.profile))?;
            mode.channel_count as u16
        };

        if fx.mode == new_mode && fx.channel_count == new_channel_count {
            return Ok(self.build_show_snapshot(None, false));
        }

        let outcome = plan_mode_switch(
            &show.patch,
            &show.network_outputs.universes,
            fixture_id,
            new_channel_count,
            strategy,
            rollover_split,
        )
        .map_err(|e| e.to_string())?;

        match outcome {
            ModeSwitchOutcome::Conflict(conflict) => {
                if conflict.overflows_universe_boundary && conflict.colliding_fixtures.is_empty() {
                    Err(format!(
                        "Mode '{new_mode}' ({new_channel_count}ch) overflows Universe {} channel 512 at address {:03}; use 'move_to_next_free' or enable Rollover Split",
                        fx.universe, fx.address
                    ))
                } else {
                    let names: Vec<String> = conflict
                        .colliding_fixtures
                        .iter()
                        .map(|c| format!("{} (U{}.{:03})", c.name, c.universe, c.address))
                        .collect();
                    let extra = if conflict.overflows_universe_boundary {
                        " and overflows channel 512"
                    } else {
                        ""
                    };
                    Err(format!(
                        "Mode '{new_mode}' ({new_channel_count}ch) collides with {}{extra}; choose 'shift_following' or 'move_to_next_free'",
                        names.join(", ")
                    ))
                }
            }
            ModeSwitchOutcome::Ready(plan) => {
                let toast = if !plan.shifted_fixtures.is_empty() {
                    format!(
                        "Switched {} to {} ({}ch) and shifted {} following fixture(s)",
                        fx.name,
                        new_mode,
                        new_channel_count,
                        plan.shifted_fixtures.len()
                    )
                } else if plan.target_universe != fx.universe || plan.target_address != fx.address {
                    format!(
                        "Switched {} to {} ({}ch) and moved to U{}.{:03}",
                        fx.name,
                        new_mode,
                        new_channel_count,
                        plan.target_universe,
                        plan.target_address
                    )
                } else {
                    format!(
                        "Switched {} to {} ({}ch)",
                        fx.name, new_mode, new_channel_count
                    )
                };

                self.execute_show_command(
                    ShowCommand::ChangeFixtureMode {
                        fixture_id: fixture_id.to_string(),
                        before_mode: fx.mode,
                        before_channel_count: fx.channel_count,
                        before_universe: fx.universe,
                        before_address: fx.address,
                        after_mode: new_mode.to_string(),
                        after_channel_count: new_channel_count,
                        after_universe: plan.target_universe,
                        after_address: plan.target_address,
                        shifted_fixtures: plan.shifted_fixtures,
                        auto_created_universes: plan.auto_create_universes,
                    },
                    Some(toast),
                    plan.cross_protocol_warning,
                )
            }
        }
    }

    pub fn batch_unpatch_fixtures(
        &self,
        fixture_ids: &[String],
    ) -> Result<ShowSnapshotDto, String> {
        let cmds: Vec<ShowCommand> = {
            let show = self.show_state.read();
            let id_set: std::collections::HashSet<&str> =
                fixture_ids.iter().map(String::as_str).collect();
            show.patch
                .iter()
                .filter(|f| id_set.contains(f.id.as_str()))
                .cloned()
                .map(|removed| ShowCommand::UnpatchFixture { removed })
                .collect()
        };
        if cmds.is_empty() {
            return Ok(self.build_show_snapshot(None, false));
        }
        let count = cmds.len();
        self.execute_show_command(
            ShowCommand::Batch {
                label: format!("Unpatch {count} fixture(s)"),
                commands: cmds,
            },
            Some(format!("Unpatched {count} fixture(s)")),
            false,
        )
    }

    pub fn batch_update_fixture_roles(
        &self,
        fixture_ids: &[String],
        role: Option<FixtureRole>,
    ) -> Result<ShowSnapshotDto, String> {
        let changes: Vec<(String, Option<FixtureRole>, Option<FixtureRole>)> = {
            let show = self.show_state.read();
            let id_set: std::collections::HashSet<&str> =
                fixture_ids.iter().map(String::as_str).collect();
            show.patch
                .iter()
                .filter(|f| id_set.contains(f.id.as_str()) && f.role != role)
                .map(|f| (f.id.clone(), f.role, role))
                .collect()
        };
        if changes.is_empty() {
            return Ok(self.build_show_snapshot(None, false));
        }
        let count = changes.len();
        let label = match role {
            Some(r) => format!("Set Auto-Pilot category to {} on {count} fixture(s)", r.as_str()),
            None => format!("Cleared Auto-Pilot category on {count} fixture(s)"),
        };
        self.execute_show_command(
            ShowCommand::UpdateFixtureRoles { changes },
            Some(label),
            false,
        )
    }

    pub fn batch_update_fixture_calibration(
        &self,
        fixture_ids: &[String],
        calibration: FixtureCalibration,
    ) -> Result<ShowSnapshotDto, String> {
        let cmds: Vec<ShowCommand> = {
            let show = self.show_state.read();
            let id_set: std::collections::HashSet<&str> =
                fixture_ids.iter().map(String::as_str).collect();
            show.patch
                .iter()
                .filter(|f| id_set.contains(f.id.as_str()))
                .map(|f| ShowCommand::UpdateFixtureCalibration {
                    fixture_id: f.id.clone(),
                    before: f.calibration,
                    after: calibration,
                    coalesce_key: None,
                })
                .collect()
        };
        if cmds.is_empty() {
            return Ok(self.build_show_snapshot(None, false));
        }
        let count = cmds.len();
        self.execute_show_command(
            ShowCommand::Batch {
                label: format!("Update calibration on {count} fixture(s)"),
                commands: cmds,
            },
            Some(format!("Updated calibration on {count} fixture(s)")),
            false,
        )
    }

    pub fn resolve_split_fixtures(&self) -> Result<ShowSnapshotDto, String> {
        let before_show = self.show_state.read().clone();
        let mut after_show = before_show.clone();
        let mut moved_count = 0usize;

        for idx in 0..after_show.patch.len() {
            let fx = after_show.patch[idx].clone();
            if fx.address + fx.channel_count.saturating_sub(1) <= 512 {
                continue;
            }
            let outcome = find_placement(
                &after_show.patch,
                &after_show.network_outputs.universes,
                &fx.name,
                fx.universe,
                fx.address,
                fx.channel_count,
                false,
                Some(&fx.id),
            )
            .map_err(|e| e.to_string())?;

            for auto_u in outcome.auto_create_universes {
                if !after_show
                    .network_outputs
                    .universes
                    .iter()
                    .any(|u| u.id == auto_u.id)
                {
                    after_show.network_outputs.universes.push(auto_u);
                }
            }
            after_show.network_outputs.universes.sort_by_key(|u| u.id);
            after_show.patch[idx].universe = outcome.universe;
            after_show.patch[idx].address = outcome.address;
            moved_count += 1;
        }

        if moved_count == 0 {
            return Ok(self.build_show_snapshot(None, false));
        }

        self.execute_show_command(
            ShowCommand::ReplaceShowState {
                before: Box::new(before_show),
                after: Box::new(after_show),
            },
            Some(format!("Moved {moved_count} split fixture(s) to valid addresses")),
            false,
        )
    }

    pub fn undo(&self) -> Result<ShowSnapshotDto, String> {
        let mut show = self.show_state.write();
        let mut history = self.undo_history.lock();
        let Some(revision) = history.undo(&mut show).map_err(|e| e.to_string())? else {
            drop(history);
            drop(show);
            return Ok(self.build_show_snapshot(None, false));
        };
        let lib = self.fixture_library.read();
        let compiled = compile_render_plan(revision, &show, &lib).map_err(|e| e.to_string())?;
        let cell_count = compiled.cell_count as usize;
        self.store_compiled_plan(compiled);
        self.energy_profiles_cache
            .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
        let is_dirty = history.is_dirty();
        drop(lib);
        drop(history);
        drop(show);
        if !is_dirty {
            self.autosave_manager.lock().reset_clean(Instant::now());
        }
        self.sync_midi_bindings_cache();
        self.sync_running_autopilot_with_profile();
        let _ = self.api_events_tx.send(ApiEvent::show_updated(revision, "undo"));
        Ok(self.build_show_snapshot(Some("Undid last change".to_string()), false))
    }

    pub fn redo(&self) -> Result<ShowSnapshotDto, String> {
        let mut show = self.show_state.write();
        let mut history = self.undo_history.lock();
        let Some(revision) = history.redo(&mut show).map_err(|e| e.to_string())? else {
            drop(history);
            drop(show);
            return Ok(self.build_show_snapshot(None, false));
        };
        let lib = self.fixture_library.read();
        let compiled = compile_render_plan(revision, &show, &lib).map_err(|e| e.to_string())?;
        let cell_count = compiled.cell_count as usize;
        self.store_compiled_plan(compiled);
        self.energy_profiles_cache
            .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
        let is_dirty = history.is_dirty();
        drop(lib);
        drop(history);
        drop(show);
        if !is_dirty {
            self.autosave_manager.lock().reset_clean(Instant::now());
        }
        self.sync_midi_bindings_cache();
        self.sync_running_autopilot_with_profile();
        let _ = self.api_events_tx.send(ApiEvent::show_updated(revision, "redo"));
        Ok(self.build_show_snapshot(Some("Redid change".to_string()), false))
    }

    /// Replaces the entire show state as a fresh project baseline (clearing undo/redo
    /// history so Ctrl+Z can never unload an opened/imported project back into the
    /// previous empty or unrelated show).
    fn replace_show_clearing_history(
        &self,
        next_show: ShowState,
        toast: Option<String>,
        cross_protocol_warning: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let mut show = self.show_state.write();
        let mut history = self.undo_history.lock();
        let revision = history.clear_and_advance();
        let lib = self.fixture_library.read();
        let compiled = compile_render_plan(revision, &next_show, &lib).map_err(|e| e.to_string())?;
        let cell_count = compiled.cell_count as usize;
        *show = next_show;
        self.store_compiled_plan(compiled);
        self.energy_profiles_cache
            .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
        drop(lib);
        drop(history);
        drop(show);
        self.autosave_manager.lock().reset_clean(Instant::now());
        let _ = self
            .api_events_tx
            .send(ApiEvent::show_updated(revision, "show_loaded"));
        Ok(self.build_show_snapshot(toast, cross_protocol_warning))
    }

    pub fn export_show_bundle_to_path(
        &self,
        dest_path: &std::path::Path,
    ) -> Result<BundleExportReport, String> {
        let show = self.show_state.read().clone();
        let lib = self.fixture_library.read();
        let project_dir = self
            .current_project_path
            .lock()
            .as_ref()
            .and_then(|p| p.parent().map(PathBuf::from));
        export_show_bundle_to_path(dest_path, &show, &lib, project_dir.as_deref())
            .map_err(|e| e.to_string())
    }

    pub fn import_show_bundle_from_path(
        &self,
        bundle_path: &std::path::Path,
        extract_dir_override: Option<&std::path::Path>,
    ) -> Result<BundleImportResponseDto, String> {
        let default_extract_dir = {
            let stem = bundle_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("bundle")
                .trim_end_matches(".takt");
            let clean_stem: String = stem
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let base_folder = if clean_stem.is_empty() {
                "imported_bundle".to_string()
            } else {
                clean_stem
            };
            let hash_suffix = taktlight_engine::show::xml::compute_file_sha256_hex(bundle_path)
                .ok()
                .map(|full| full.chars().take(8).collect::<String>())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "00000000".to_string());
            let folder_name = format!("{base_folder}_{hash_suffix}");
            if let Some(app_data) = resolve_app_data_dir() {
                app_data.join("bundles").join(folder_name)
            } else {
                bundle_path
                    .parent()
                    .unwrap_or_else(|| std::path::Path::new("."))
                    .join(format!("{folder_name}_assets"))
            }
        };
        let extract_dir = extract_dir_override.unwrap_or(default_extract_dir.as_path());

        let imported = {
            let mut lib = self.fixture_library.write();
            import_show_bundle_from_path(bundle_path, &mut lib, Some(extract_dir))
                .map_err(|e| e.to_string())?
        };
        if !imported.summary.fixtures_imported.is_empty() {
            let rev = self.fixture_library_revision.fetch_add(1, Ordering::AcqRel) + 1;
            let _ = self
                .api_events_tx
                .send(ApiEvent::fixtures_updated(rev, "bundle_imported"));
        }

        let mut parsed = imported.show;
        let mut missing_count: usize = 0;
        {
            let lib = self.fixture_library.read();
            for fx in &mut parsed.patch {
                if let Some(detail) = lib.resolve_entry(&fx.profile) {
                    if let Some(mode) = detail.expanded_modes.iter().find(|m| m.name == fx.mode) {
                        fx.channel_count = mode.channel_count as u16;
                        continue;
                    }
                }
                if fx.channel_count == 0 {
                    fx.channel_count = 1;
                }
                missing_count += 1;
            }
        }
        validate_patch_no_collisions(&parsed.patch).map_err(|e| e.to_string())?;

        let toast = if missing_count > 0 {
            format!(
                "Imported .takt.zip bundle ({} SHA-256 verified, {missing_count} fixture(s) missing OFL profiles)",
                imported.summary.verified_sha256_count
            )
        } else {
            format!(
                "Imported .takt.zip bundle ({} SHA-256 verified, {} fixture(s), {} audio file(s))",
                imported.summary.verified_sha256_count,
                imported.summary.fixtures_imported.len(),
                imported.summary.audio_extracted.len()
            )
        };
        let snapshot = self.replace_show_clearing_history(parsed, Some(toast), false)?;
        self.autopilot.lock().reset_for_new_show();
        self.sync_midi_bindings_cache();
        self.update_runtime(|rt| {
            rt.active_scenes.clear();
            rt.palette_override = None;
            rt.autopilot_managed_bank = None;
            rt.autopilot_role_banks.clear();
            rt.autopilot_dimmer_ceiling = None;
            rt.live_position_overrides.clear();
            rt.live_beam_overrides.clear();
        });
        *self.current_project_path.lock() = None;

        Ok(BundleImportResponseDto {
            snapshot,
            summary: imported.summary,
        })
    }

    pub fn import_show_xml(&self, xml_str: &str) -> Result<ShowSnapshotDto, String> {
        let mut parsed = deserialize_show_xml(xml_str).map_err(|e| e.to_string())?;
        // Auto-install any embedded OFL profiles that are not already resolvable natively
        if !parsed.embedded_fixtures.is_empty() {
            let mut lib = self.fixture_library.write();
            for (profile_id, raw_json) in &parsed.embedded_fixtures {
                if lib.resolve_entry(profile_id).is_none() {
                    if let Err(err) = lib.import_fixture_with_id(profile_id, raw_json) {
                        logging::log_warn(&format!(
                            "Failed to restore embedded fixture '{profile_id}': {err}"
                        ));
                    }
                }
            }
        }
        let mut missing_count: usize = 0;
        {
            let lib = self.fixture_library.read();
            for fx in &mut parsed.patch {
                if let Some(detail) = lib.resolve_entry(&fx.profile) {
                    if let Some(mode) = detail.expanded_modes.iter().find(|m| m.name == fx.mode) {
                        fx.channel_count = mode.channel_count as u16;
                        continue;
                    }
                }
                if fx.channel_count == 0 {
                    fx.channel_count = 1;
                }
                missing_count += 1;
            }
        }
        validate_patch_no_collisions(&parsed.patch).map_err(|e| e.to_string())?;
        let toast = if missing_count > 0 {
            format!(
                "Imported show with {missing_count} fixture(s) missing OFL profiles"
            )
        } else {
            "Imported .takt.xml show".to_string()
        };
        let res = self.replace_show_clearing_history(parsed, Some(toast), false)?;
        self.autopilot.lock().reset_for_new_show();
        self.sync_midi_bindings_cache();
        self.update_runtime(|rt| {
            rt.active_scenes.clear();
            rt.palette_override = None;
            rt.autopilot_managed_bank = None;
            rt.autopilot_role_banks.clear();
            rt.autopilot_dimmer_ceiling = None;
            rt.live_position_overrides.clear();
            rt.live_beam_overrides.clear();
        });
        Ok(res)
    }

    pub fn import_missing_fixture_json(
        &self,
        profile_id: &str,
        raw_json: &str,
    ) -> Result<ShowSnapshotDto, String> {
        let detail = {
            let mut lib = self.fixture_library.write();
            lib.import_fixture_with_id(profile_id, raw_json)
                .map_err(|e| e.to_string())?
        };
        let mut show = self.show_state.write();
        let mut candidate_patch = show.patch.clone();
        for fx in &mut candidate_patch {
            if fx.profile == detail.summary.id {
                if let Some(mode) = detail.expanded_modes.iter().find(|m| m.name == fx.mode) {
                    fx.channel_count = mode.channel_count as u16;
                }
            }
        }
        validate_patch_no_collisions(&candidate_patch).map_err(|e| e.to_string())?;
        show.patch = candidate_patch;
        let lib = self.fixture_library.read();
        let rev = self.undo_history.lock().revision();
        let compiled = compile_render_plan(rev, &show, &lib).map_err(|e| e.to_string())?;
        self.store_compiled_plan(compiled);
        drop(lib);
        drop(show);
        Ok(self.build_show_snapshot(
            Some(format!("Imported missing fixture profile {}", detail.summary.name)),
            false,
        ))
    }

    pub fn remap_missing_fixture(
        &self,
        old_profile: &str,
        old_mode: &str,
        new_profile: &str,
        new_mode: &str,
    ) -> Result<ShowSnapshotDto, String> {
        let new_channel_count = {
            let lib = self.fixture_library.read();
            let detail = lib
                .resolve_entry(new_profile)
                .ok_or_else(|| format!("profile '{new_profile}' not found"))?;
            let mode = detail
                .expanded_modes
                .iter()
                .find(|m| m.name == new_mode)
                .ok_or_else(|| format!("mode '{new_mode}' not found in '{new_profile}'"))?;
            mode.channel_count as u16
        };
        let before = Box::new(self.show_state.read().clone());
        let mut after = before.clone();
        let mut remapped = 0usize;
        for fx in &mut after.patch {
            if fx.profile == old_profile && fx.mode == old_mode {
                fx.profile = new_profile.to_string();
                fx.mode = new_mode.to_string();
                fx.channel_count = new_channel_count;
                remapped += 1;
            }
        }
        if remapped == 0 {
            return Err("No patched fixtures matched the missing profile and mode".to_string());
        }
        validate_patch_no_collisions(&after.patch).map_err(|e| e.to_string())?;
        self.execute_show_command(
            ShowCommand::ReplaceShowState { before, after },
            Some(format!("Remapped {remapped} fixture(s) to {new_profile} ({new_mode})")),
            false,
        )
    }

    pub fn upsert_color_palette(&self, palette: ColorPaletteDef) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .color_palettes
            .iter()
            .find(|p| p.id == palette.id)
            .cloned();
        let label = palette.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertColorPalette {
                before,
                after: palette,
            },
            Some(format!("Saved color palette {label}")),
            false,
        )
    }

    pub fn delete_color_palette(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let removed = before
            .color_palettes
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| format!("color palette '{id}' not found"))?;
        let label = removed.name.clone();
        let mut after = before.clone();
        after.color_palettes.retain(|p| p.id != id);
        taktlight_engine::show::undo::unlink_palette_references(&mut after, id);
        let refs_changed = after.fx_library != before.fx_library
            || after.timelines != before.timelines
            || after.energy_profiles != before.energy_profiles;
        let cmd = if refs_changed {
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            }
        } else {
            ShowCommand::DeleteColorPalette { removed }
        };
        let res = self.execute_show_command(
            cmd,
            Some(format!("Deleted color palette {label}")),
            false,
        )?;
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    pub fn upsert_dimmer_palette(
        &self,
        palette: DimmerPaletteDef,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .dimmer_palettes
            .iter()
            .find(|p| p.id == palette.id)
            .cloned();
        let label = palette.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertDimmerPalette {
                before,
                after: palette,
            },
            Some(format!("Saved dimmer palette {label}")),
            false,
        )
    }

    pub fn delete_dimmer_palette(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let removed = before
            .dimmer_palettes
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| format!("dimmer palette '{id}' not found"))?;
        let label = removed.name.clone();
        let mut after = before.clone();
        after.dimmer_palettes.retain(|p| p.id != id);
        taktlight_engine::show::undo::unlink_palette_references(&mut after, id);
        let refs_changed =
            after.fx_library != before.fx_library || after.timelines != before.timelines;
        let cmd = if refs_changed {
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            }
        } else {
            ShowCommand::DeleteDimmerPalette { removed }
        };
        self.execute_show_command(
            cmd,
            Some(format!("Deleted dimmer palette {label}")),
            false,
        )
    }

    pub fn upsert_position_palette(
        &self,
        mut palette: PositionPaletteDef,
    ) -> Result<ShowSnapshotDto, String> {
        palette.id = palette.id.trim().to_string();
        palette.name = palette.name.trim().to_string();
        if palette.id.is_empty() || palette.name.is_empty() {
            return Err("position palette id and name must be non-empty".to_string());
        }
        palette.pan = if palette.pan.is_finite() {
            palette.pan.clamp(0.0, 1.0)
        } else {
            0.5
        };
        palette.tilt = if palette.tilt.is_finite() {
            palette.tilt.clamp(0.0, 1.0)
        } else {
            0.5
        };
        let before = self
            .show_state
            .read()
            .position_palettes
            .iter()
            .find(|p| p.id == palette.id)
            .cloned();
        let label = palette.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertPositionPalette {
                before,
                after: palette,
            },
            Some(format!("Saved position palette {label}")),
            false,
        )
    }

    pub fn delete_position_palette(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .position_palettes
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| format!("position palette '{id}' not found"))?;
        let label = removed.name.clone();
        self.execute_show_command(
            ShowCommand::DeletePositionPalette { removed },
            Some(format!("Deleted position palette {label}")),
            false,
        )
    }

    pub fn upsert_beam_palette(
        &self,
        mut palette: BeamPaletteDef,
    ) -> Result<ShowSnapshotDto, String> {
        palette.id = palette.id.trim().to_string();
        palette.name = palette.name.trim().to_string();
        if palette.id.is_empty() || palette.name.is_empty() {
            return Err("beam palette id and name must be non-empty".to_string());
        }
        palette.zoom = palette.zoom.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0));
        palette.focus = palette.focus.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0));
        palette.iris = palette.iris.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0));
        palette.gobo_rotation = palette
            .gobo_rotation
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(-1.0, 1.0));
        palette.prism = palette.prism.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0));
        palette.prism_rotation = palette
            .prism_rotation
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(-1.0, 1.0));
        palette.frost = palette.frost.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0));
        let before = self
            .show_state
            .read()
            .beam_palettes
            .iter()
            .find(|p| p.id == palette.id)
            .cloned();
        let label = palette.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertBeamPalette {
                before,
                after: palette,
            },
            Some(format!("Saved beam palette {label}")),
            false,
        )
    }

    pub fn delete_beam_palette(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .beam_palettes
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| format!("beam palette '{id}' not found"))?;
        let label = removed.name.clone();
        self.execute_show_command(
            ShowCommand::DeleteBeamPalette { removed },
            Some(format!("Deleted beam palette {label}")),
            false,
        )
    }

    pub fn set_live_position_override(
        &self,
        target: String,
        pan: f32,
        tilt: f32,
    ) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_live_position_override(target, pan, tilt));
        self.snapshot()
    }

    pub fn clear_live_position_override(&self, target: Option<String>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.clear_live_position_override(target.as_deref()));
        self.snapshot()
    }

    pub fn set_live_beam_override(
        &self,
        target: String,
        beam: LiveBeamOverride,
    ) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_live_beam_override(target, beam));
        self.snapshot()
    }

    pub fn clear_live_beam_override(&self, target: Option<String>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.clear_live_beam_override(target.as_deref()));
        self.snapshot()
    }

    pub fn rdm_discover(
        &self,
        net: Option<u8>,
        addresses: Option<Vec<u8>>,
        target_ip: Option<String>,
    ) -> Result<EngineSnapshotDto, String> {
        let parsed_ip = match target_ip.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(s) => Some(
                s.parse::<std::net::Ipv4Addr>()
                    .map_err(|_| format!("invalid target_ip '{s}'"))?,
            ),
            None => None,
        };
        let addrs = addresses.unwrap_or_else(|| {
            let plan = self.plan.load();
            let mut list: Vec<u8> = plan
                .universes
                .iter()
                .filter_map(|u| match u.protocol {
                    taktlight_engine::state::plan::ProtocolKind::ArtNet { subnet, uni, .. } => {
                        Some(((subnet & 0x0F) << 4) | (uni & 0x0F))
                    }
                    _ => None,
                })
                .collect();
            if list.is_empty() {
                list.push(0);
            }
            list.sort_unstable();
            list.dedup();
            list
        });
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            handle.rdm_discover(net.unwrap_or(0) & 0x7F, addrs, parsed_ip)?;
        }
        Ok(self.snapshot())
    }

    pub fn rdm_set_dmx_address(
        &self,
        uid_str: &str,
        dmx_address: u16,
    ) -> Result<EngineSnapshotDto, String> {
        let uid: RdmUid = uid_str.parse()?;
        if !(1..=512).contains(&dmx_address) {
            return Err(format!("invalid DMX address {dmx_address}: expected 1..=512"));
        }
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            handle.rdm_set_dmx_address(uid, dmx_address)?;
        }
        {
            let mut tel = self.telemetry.write();
            if let Some(dev) = tel
                .discovered_rdm_devices
                .iter_mut()
                .find(|d| d.uid == uid.to_string())
            {
                dev.dmx_start_address = Some(dmx_address);
            }
        }
        Ok(self.snapshot())
    }

    pub fn rdm_set_personality(
        &self,
        uid_str: &str,
        personality: u8,
    ) -> Result<EngineSnapshotDto, String> {
        let uid: RdmUid = uid_str.parse()?;
        if personality == 0 {
            return Err("invalid RDM personality 0: expected >= 1".to_string());
        }
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            handle.rdm_set_personality(uid, personality)?;
        }
        {
            let mut tel = self.telemetry.write();
            if let Some(dev) = tel
                .discovered_rdm_devices
                .iter_mut()
                .find(|d| d.uid == uid.to_string())
            {
                dev.current_personality = Some(personality);
            }
        }
        Ok(self.snapshot())
    }

    pub fn rdm_set_identify(
        &self,
        uid_str: &str,
        identify: bool,
    ) -> Result<EngineSnapshotDto, String> {
        let uid: RdmUid = uid_str.parse()?;
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            handle.rdm_set_identify(uid, identify)?;
        }
        {
            let mut tel = self.telemetry.write();
            if let Some(dev) = tel
                .discovered_rdm_devices
                .iter_mut()
                .find(|d| d.uid == uid.to_string())
            {
                dev.identify_active = identify;
            }
        }
        Ok(self.snapshot())
    }

    pub fn upsert_group(&self, group: FixtureGroupDef) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .groups
            .iter()
            .find(|g| g.id == group.id)
            .cloned();
        let label = group.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertGroup {
                before,
                after: group,
            },
            Some(format!("Saved group {label}")),
            false,
        )
    }

    pub fn delete_group(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .groups
            .iter()
            .find(|g| g.id == id)
            .cloned()
            .ok_or_else(|| format!("group '{id}' not found"))?;
        let label = removed.name.clone();
        let mut res = self.execute_show_command(
            ShowCommand::DeleteGroup { removed },
            Some(format!("Deleted group {label}")),
            false,
        )?;
        {
            let mut show = self.show_state.write();
            show.group_mixer_strips.remove(id);
        }
        res.show.group_mixer_strips.remove(id);
        self.update_runtime(|rt| {
            rt.group_dimmer_overrides.remove(id);
        });
        Ok(res)
    }

    pub fn upsert_fx_block(&self, block: FxBlockDef) -> Result<ShowSnapshotDto, String> {
        self.upsert_fx_block_with_coalesce(block, None)
    }

    pub fn upsert_fx_block_with_coalesce(
        &self,
        block: FxBlockDef,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .fx_library
            .iter()
            .find(|b| b.id == block.id)
            .cloned();
        let label = block.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertFxBlock {
                before,
                after: block,
                coalesce_key,
            },
            Some(format!("Saved FX block {label}")),
            false,
        )
    }

    pub fn delete_fx_block(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let removed = before
            .fx_library
            .iter()
            .find(|b| b.id == id)
            .cloned()
            .ok_or_else(|| format!("fx block '{id}' not found"))?;
        let label = removed.name.clone();
        let mut after = before.clone();
        after.fx_library.retain(|b| b.id != id);
        taktlight_engine::show::undo::unlink_fx_block_references(&mut after, id);
        let refs_changed =
            after.scenes != before.scenes || after.timelines != before.timelines;
        let cmd = if refs_changed {
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            }
        } else {
            ShowCommand::DeleteFxBlock { removed }
        };
        self.execute_show_command(
            cmd,
            Some(format!("Deleted FX block {label}")),
            false,
        )
    }

    pub fn upsert_scene(&self, scene: SceneDef) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .scenes
            .iter()
            .find(|s| s.id == scene.id)
            .cloned();
        let label = scene.name.clone();
        let res = self.execute_show_command(
            ShowCommand::UpsertScene {
                before,
                after: scene,
            },
            Some(format!("Saved scene {label}")),
            false,
        )?;
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    pub fn delete_scene(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .scenes
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| format!("scene '{id}' not found"))?;
        let label = removed.name.clone();
        let res = self.execute_show_command(
            ShowCommand::DeleteScene { removed },
            Some(format!("Deleted scene {label}")),
            false,
        )?;
        self.update_runtime(|rt| {
            rt.active_scenes.retain(|s| s.scene_id != id);
        });
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    pub fn trigger_scene(
        &self,
        scene_id: &str,
        t_sec: Option<f64>,
    ) -> Result<EngineSnapshotDto, String> {
        let scene = self
            .show_state
            .read()
            .scenes
            .iter()
            .find(|s| s.id == scene_id)
            .cloned()
            .ok_or_else(|| format!("scene '{scene_id}' not found"))?;
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        let plan = self.plan.load();
        let profiles = self.energy_profiles_cache.load();
        self.update_runtime(|rt| {
            let color_override_dec = {
                let mut ap = self.autopilot.lock();
                let active_prof = resolve_active_energy_profile(&profiles, ap.active_profile_id());
                ap.notify_manual_scene_trigger_ex(
                    &scene.id,
                    scene.bank.as_deref(),
                    active_prof.as_ref(),
                )
            };
            if let Some(ref dec) = color_override_dec {
                apply_autopilot_decision(rt, &plan, dec, t_now);
            }
            rt.trigger_scene(&scene, t_now);
        });
        Ok(self.snapshot())
    }

    pub fn release_scene(&self, scene_id: &str, t_sec: Option<f64>) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.update_runtime(|rt| {
            rt.release_scene(scene_id, t_now);
            rt.prune_finished_scenes(t_now);
        });
        self.snapshot()
    }

    pub fn release_all_scenes(&self, t_sec: Option<f64>) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.update_runtime(|rt| {
            rt.release_all_scenes(t_now);
            rt.prune_finished_scenes(t_now);
            if self.autopilot.lock().pause_by_release_all() {
                rt.palette_override = None;
                rt.autopilot_managed_bank = None;
                rt.autopilot_role_banks.clear();
                rt.autopilot_dimmer_ceiling = None;
            }
        });
        self.snapshot()
    }

    pub fn configure_universe(&self, config: UniverseConfig) -> Result<ShowSnapshotDto, String> {
        if !(1..=64).contains(&config.id) {
            return Err(format!("Universe id {} out of range [1, 64]", config.id));
        }
        if let taktlight_engine::state::plan::ProtocolKind::UsbDmx {
            profile,
            port_index,
            ..
        } = &config.protocol
        {
            if !(1..=2).contains(port_index) {
                return Err(format!(
                    "USB-DMX port_index {} out of range [1, 2]",
                    port_index
                ));
            }
            if *profile == taktlight_engine::protocol::usb_dmx::UsbDmxProfile::OpenDmx
                && *port_index != 1
            {
                return Err("Open DMX interfaces only support port_index 1".to_string());
            }
        }
        let before = self
            .show_state
            .read()
            .network_outputs
            .universes
            .iter()
            .find(|u| u.id == config.id)
            .cloned();
        let uni_id = config.id;
        self.execute_show_command(
            ShowCommand::ConfigureUniverse {
                before,
                after: config,
            },
            Some(format!("Configured Universe {uni_id}")),
            false,
        )
    }

    pub fn rename_scene_bank(
        &self,
        old_name: &str,
        new_name: &str,
    ) -> Result<ShowSnapshotDto, String> {
        let from = old_name.trim();
        let to = new_name.trim();
        if from.is_empty() || to.is_empty() || from == to {
            return Ok(self.build_show_snapshot(None, false));
        }
        let affected_scene_ids: Vec<String> = self
            .show_state
            .read()
            .scenes
            .iter()
            .filter(|s| s.bank.as_deref().map(str::trim) == Some(from))
            .map(|s| s.id.clone())
            .collect();
        if affected_scene_ids.is_empty() {
            let mut show = self.show_state.write();
            if let Some(color) = show.bank_colors.remove(from) {
                if !show.bank_colors.contains_key(to) {
                    show.bank_colors.insert(to.to_string(), color);
                }
            }
            if let Some(tier) = show.bank_energy_tiers.remove(from) {
                if !show.bank_energy_tiers.contains_key(to) {
                    show.bank_energy_tiers.insert(to.to_string(), tier);
                }
            }
            let mut seen_to = false;
            let mut next_color_banks = Vec::with_capacity(show.autopilot_color_banks.len());
            for b in &show.autopilot_color_banks {
                let mapped = if b == from { to } else { b.as_str() };
                if mapped == to {
                    if seen_to {
                        continue;
                    }
                    seen_to = true;
                }
                next_color_banks.push(mapped.to_string());
            }
            show.autopilot_color_banks = next_color_banks;
            let cell_count = self.plan.load().cell_count as usize;
            self.energy_profiles_cache
                .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
            drop(show);
            self.sync_running_autopilot_with_profile();
            return Ok(self.build_show_snapshot(None, false));
        }
        let rename_cmd = {
            let show = self.show_state.read();
            ShowCommand::rename_scene_bank(&show, from, to, affected_scene_ids)
        };
        let res = self.execute_show_command(
            rename_cmd,
            Some(format!("Renamed bank {from} to {to}")),
            false,
        )?;
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    pub fn set_bank_color(&self, bank_name: &str, color: Option<String>) -> ShowSnapshotDto {
        let target = bank_name.trim();
        if target.is_empty() {
            return self.build_show_snapshot(None, false);
        }
        let after = color
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .map(str::to_string);
        let before = self.show_state.read().bank_colors.get(target).cloned();
        if before == after {
            return self.build_show_snapshot(None, false);
        }
        self.execute_show_command(
            ShowCommand::SetBankColor {
                bank_name: target.to_string(),
                before,
                after,
            },
            None,
            false,
        )
        .unwrap_or_else(|_| self.build_show_snapshot(None, false))
    }

    pub fn set_bank_energy_tier(
        &self,
        bank_name: &str,
        tier: Option<EnergyTier>,
    ) -> ShowSnapshotDto {
        self.set_bank_autopilot_role(bank_name, tier.map(|t| t.as_str().to_string()))
    }

    pub fn set_bank_autopilot_role(
        &self,
        bank_name: &str,
        role: Option<String>,
    ) -> ShowSnapshotDto {
        let target = bank_name.trim();
        if target.is_empty() {
            return self.build_show_snapshot(None, false);
        }
        let (before_tier, before_is_color) = {
            let show = self.show_state.read();
            (
                show.bank_energy_tiers.get(target).copied(),
                show.autopilot_color_banks.iter().any(|b| b == target),
            )
        };
        let (after_tier, after_is_color) =
            match role.as_deref().map(str::trim).map(str::to_ascii_lowercase).as_deref() {
                Some("color") => (None, true),
                Some("silence" | "low" | "medium" | "med" | "high") => (
                    Some(EnergyTier::parse_lossy(role.as_deref().unwrap_or("silence"))),
                    false,
                ),
                _ => (None, false),
            };
        if before_tier == after_tier && before_is_color == after_is_color {
            return self.build_show_snapshot(None, false);
        }
        let snap = self
            .execute_show_command(
                ShowCommand::SetBankAutoPilotRole {
                    bank_name: target.to_string(),
                    before_tier,
                    before_is_color,
                    after_tier,
                    after_is_color,
                },
                None,
                false,
            )
            .unwrap_or_else(|_| self.build_show_snapshot(None, false));
        self.sync_running_autopilot_with_profile();
        snap
    }

    pub fn set_key_binding(&self, target_id: &str, key: Option<String>) -> ShowSnapshotDto {
        let target = target_id.trim();
        if !target.is_empty() {
            let mut show = self.show_state.write();
            match key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
                Some(clean) => {
                    show.key_bindings
                        .insert(target.to_string(), clean.to_string());
                }
                None => {
                    show.key_bindings.remove(target);
                }
            }
        }
        self.build_show_snapshot(None, false)
    }

    pub fn set_group_mixer_strip(
        &self,
        group_id: &str,
        strip: Option<GroupMixerStripDef>,
    ) -> ShowSnapshotDto {
        let target = group_id.trim();
        if !target.is_empty() {
            let mut show = self.show_state.write();
            match strip {
                Some(def) => {
                    show.group_mixer_strips.insert(target.to_string(), def);
                }
                None => {
                    show.group_mixer_strips.remove(target);
                }
            }
        }
        self.build_show_snapshot(None, false)
    }

    pub fn set_identified_fixture(&self, fixture_id: Option<String>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_identified_fixture(fixture_id));
        self.snapshot()
    }

    pub fn publish_audio_clock_snapshot(
        &self,
        samples_played: Option<u64>,
        sample_rate: Option<u32>,
        buffer_duration_ms: Option<f64>,
        is_playing: bool,
    ) {
        if let (Some(samples), Some(sr)) = (samples_played, sample_rate) {
            if sr > 0 {
                let now_ns = self.app_epoch.elapsed().as_nanos() as u64;
                let buf_ns = (buffer_duration_ms.unwrap_or(25.0).clamp(2.0, 250.0) * 1_000_000.0)
                    .round() as u64;
                self.audio_clock.publish(Some(AudioCallbackSnapshot {
                    samples_played: samples,
                    sample_rate: sr,
                    callback_instant_ns: now_ns,
                    buffer_duration_ns: buf_ns,
                    is_playing,
                }));
                return;
            }
        }
        self.audio_clock.publish(None);
    }

    pub fn set_live_bpm(&self, bpm: f32, t_sec: Option<f64>) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.update_runtime(|rt| rt.set_live_bpm(bpm, t_now));
        self.snapshot()
    }

    pub fn tap_tempo(&self, t_sec: Option<f64>) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.update_runtime(|rt| {
            rt.trigger_tap(t_now);
        });
        self.snapshot()
    }

    pub fn set_tap_sync_mode(&self, mode: TapSyncMode) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_tap_sync_mode(mode));
        self.snapshot()
    }

    pub fn sync_tap(&self, t_sec: Option<f64>) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.update_runtime(|rt| {
            rt.sync_tap(t_now);
        });
        self.snapshot()
    }

    pub fn set_speed_multiplier(&self, multiplier: f32, t_sec: Option<f64>) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.update_runtime(|rt| {
            rt.set_speed_multiplier(multiplier, t_now);
        });
        self.refresh_midi_feedback();
        self.snapshot()
    }

    pub fn set_speed_frozen(&self, frozen: bool, t_sec: Option<f64>) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.update_runtime(|rt| {
            rt.set_speed_frozen(frozen, t_now);
            self.autopilot.lock().notify_manual_speed_frozen(frozen);
        });
        self.refresh_midi_feedback();
        self.snapshot()
    }

    pub fn set_flash_strobe(&self, active: bool) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_flash_strobe(active));
        self.refresh_midi_feedback();
        self.snapshot()
    }

    pub fn set_group_dimmer_override(
        &self,
        group_id: String,
        value: Option<f32>,
    ) -> EngineSnapshotDto {
        self.midi_soft_takeover
            .lock()
            .notify_software_value_changed(&format!("group:{group_id}"));
        self.update_runtime(|rt| rt.set_group_dimmer_override(group_id, value));
        self.refresh_midi_feedback();
        self.snapshot()
    }

    fn persist_local_live_io_config(&self) {
        if let Some(ref path) = *self.live_io_config_file.lock() {
            let cfg = self.live_io_config.lock().clone();
            save_local_live_io_config(path, &cfg);
        }
    }

    pub fn midi_status_snapshot(&self, enumerate_ports: bool) -> MidiDeviceStatus {
        let (input_ports, output_ports) = if enumerate_ports {
            list_midi_ports()
        } else {
            (Vec::new(), Vec::new())
        };
        let mgr = self.midi_manager.lock();
        let learn = self.midi_learn_target.lock();
        let learn_target = learn.as_ref().map(|t| format!("{t:?}"));
        let last_message = self.midi_last_message.lock().clone();
        let active_bank = self.midi_active_bank.load(Ordering::Acquire);
        let (soft_takeover_enabled, pending_pickups) = {
            let st = self.midi_soft_takeover.lock();
            (st.enabled, st.pending_pickups())
        };
        MidiDeviceStatus {
            input_ports,
            output_ports,
            connected_input: mgr.connected_input().map(str::to_string),
            connected_output: mgr.connected_output().map(str::to_string),
            learn_active: learn.is_some(),
            learn_target,
            last_message,
            last_error: mgr.last_error().map(str::to_string),
            active_bank,
            soft_takeover_enabled,
            pending_pickups,
        }
    }

    pub fn external_sync_status_snapshot(
        &self,
        t_now: f64,
        tel: &EngineTelemetrySnapshot,
    ) -> ExternalSyncStatus {
        let source = *self.external_sync_source.read();
        let link_state = self.ableton_link.lock().state();
        let midi_clk = self.midi_clock_tracker.lock();
        let midi_locked = midi_clk.is_locked(t_now);
        let tc_locked = tel
            .last_arttimecode_sec
            .map(|rx_t| (t_now - rx_t) <= 1.0)
            .unwrap_or(false);
        let (locked, external_bpm) = match source {
            ExternalSyncSource::Internal => (false, None),
            ExternalSyncSource::MidiClock => (midi_locked, midi_clk.estimated_bpm),
            ExternalSyncSource::ArtTimeCode => (tc_locked, None),
            ExternalSyncSource::AbletonLink => (
                link_state.enabled && link_state.peer_count > 0,
                link_state.enabled.then_some(link_state.bpm),
            ),
        };
        ExternalSyncStatus {
            source,
            locked,
            external_bpm,
            link_peers: link_state.peer_count,
            link_quantum: link_state.quantum,
            midi_clock_running: midi_clk.running,
            timecode_smpte: tel.last_arttimecode.map(|tc| tc.format_smpte()),
            timecode_sec: tel.last_arttimecode.map(|tc| tc.to_seconds()),
            last_error: link_state.last_error,
        }
    }

    fn build_midi_feedback_snapshot(
        rt: &RuntimeControl,
        autopilot: &Mutex<EnergyAutoPilotController>,
        active_bank: u8,
        t_now: f64,
    ) -> MidiFeedbackSnapshot {
        let active_scene_ids = rt
            .active_scenes
            .iter()
            .filter(|s| s.release_t_sec.is_none() && !s.is_finished(t_now))
            .map(|s| s.scene_id.clone())
            .collect();
        let group_dimmers: HashMap<String, f32> = rt
            .group_dimmer_overrides
            .iter()
            .map(|(k, &v)| (k.clone(), v))
            .collect();
        let (autopilot_enabled, autopilot_tier_locked) = {
            let ap = autopilot.lock();
            let st = ap.status(None);
            (st.enabled, st.tier_locked)
        };
        let armed_hazer_ids: Vec<String> = rt
            .hazer_lanes
            .iter()
            .filter(|(_, h)| h.armed)
            .map(|(id, _)| id.clone())
            .collect();
        let hazer_levels: HashMap<String, f32> = rt
            .hazer_lanes
            .iter()
            .map(|(id, h)| (id.clone(), h.output_level))
            .collect();
        MidiFeedbackSnapshot {
            active_scene_ids,
            blackout: rt.blackout,
            flash_strobe: rt.flash_strobe_active,
            speed_frozen: rt.beat_clock.frozen,
            speed_multiplier: rt.beat_clock.speed_multiplier,
            grand_master: rt.grand_master,
            group_dimmers,
            autopilot_enabled,
            autopilot_tier_locked,
            active_bank,
            armed_hazer_ids,
            hazer_levels,
        }
    }

    pub fn refresh_midi_feedback(&self) {
        let rt = self.runtime.load();
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        let active_bank = self.midi_active_bank.load(Ordering::Acquire);
        let snap = Self::build_midi_feedback_snapshot(&rt, &self.autopilot, active_bank, t_now);
        let bindings = self.midi_bindings_cache.load();
        self.midi_manager.lock().send_feedback(&bindings, &snap);
    }

    pub fn list_midi_presets(&self) -> Vec<MidiControllerPresetInfo> {
        list_midi_controller_presets()
    }

    pub fn apply_midi_preset(
        &self,
        preset_id: MidiControllerPresetId,
        replace_existing: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let scene_ids: Vec<String> = before.scenes.iter().map(|s| s.id.clone()).collect();
        let group_ids: Vec<String> = before.groups.iter().map(|g| g.id.clone()).collect();
        let hazer_ids: Vec<String> = before.hazer_lanes.iter().map(|h| h.id.clone()).collect();
        let generated = build_midi_controller_preset(preset_id, &scene_ids, &group_ids, &hazer_ids);
        let mut after = before.clone();
        if replace_existing {
            after.midi_mappings = generated;
        } else {
            for b in generated {
                if let Some(existing) = after.midi_mappings.iter_mut().find(|x| x.id == b.id) {
                    *existing = b;
                } else {
                    after.midi_mappings.push(b);
                }
            }
        }
        let res = self.execute_show_command(
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            },
            Some("Applied MIDI controller preset".to_string()),
            false,
        );
        self.sync_midi_bindings_cache();
        self.midi_soft_takeover.lock().on_bank_switch();
        self.refresh_midi_feedback();
        res
    }

    pub fn set_midi_bank(&self, bank: u8) -> EngineSnapshotDto {
        let clamped = bank.min(MAX_MIDI_BANKS - 1);
        let prev = self.midi_active_bank.swap(clamped, Ordering::AcqRel);
        if prev != clamped {
            self.midi_soft_takeover.lock().on_bank_switch();
            self.refresh_midi_feedback();
            let _ = self.api_events_tx.send(ApiEvent::runtime_updated("midi_bank_changed"));
        }
        self.snapshot()
    }

    pub fn set_midi_soft_takeover(&self, enabled: bool) -> EngineSnapshotDto {
        self.midi_soft_takeover.lock().set_enabled(enabled);
        let _ = self.api_events_tx.send(ApiEvent::runtime_updated("midi_soft_takeover_changed"));
        self.snapshot()
    }

    pub fn upsert_hazer_lane(&self, mut lane: HazerLaneDef) -> Result<ShowSnapshotDto, String> {
        lane.id = lane.id.trim().to_string();
        lane.name = lane.name.trim().to_string();
        if lane.id.is_empty() {
            return Err("Hazer lane id cannot be empty".to_string());
        }
        if lane.name.is_empty() {
            lane.name = lane.id.clone();
        }
        if lane.universe == 0 {
            return Err("Hazer lane universe must be >= 1".to_string());
        }
        if !(1..=512).contains(&lane.output_channel) {
            return Err("Hazer lane output_channel must be in 1..=512".to_string());
        }
        if let Some(fan_ch) = lane.fan_channel {
            if !(1..=512).contains(&fan_ch) {
                return Err("Hazer lane fan_channel must be in 1..=512".to_string());
            }
        }
        lane.max_burst_sec = lane.max_burst_sec.clamp(1.0, 60.0);
        lane.cooldown_sec = lane.cooldown_sec.clamp(0.0, 120.0);

        let (before, missing_universe) = {
            let show = self.show_state.read();
            let prev = show
                .hazer_lanes
                .iter()
                .find(|h| h.id == lane.id)
                .cloned();
            let needs_uni = !show
                .network_outputs
                .universes
                .iter()
                .any(|u| u.id == lane.universe);
            let uni_cfg = if needs_uni {
                let template = show
                    .network_outputs
                    .universes
                    .iter()
                    .filter(|u| u.id < lane.universe)
                    .max_by_key(|u| u.id)
                    .cloned()
                    .unwrap_or_else(|| {
                        UniverseConfig::new(
                            1,
                            taktlight_engine::state::plan::ProtocolKind::ArtNet {
                                mode: taktlight_engine::state::plan::ArtNetOutputMode::Broadcast,
                                net: 0,
                                subnet: 0,
                                uni: 0,
                            },
                        )
                    });
                Some(taktlight_engine::show::patch::inherit_next_universe(
                    &template,
                    lane.universe,
                ))
            } else {
                None
            };
            (prev, uni_cfg)
        };
        let cmd = if let Some(new_uni) = missing_universe {
            ShowCommand::Batch {
                label: format!("Upsert hazer lane {} (auto-create U{})", lane.name, lane.universe),
                commands: vec![
                    ShowCommand::ConfigureUniverse {
                        before: None,
                        after: new_uni,
                    },
                    ShowCommand::UpsertHazerLane {
                        before,
                        after: lane,
                    },
                ],
            }
        } else {
            ShowCommand::UpsertHazerLane {
                before,
                after: lane,
            }
        };
        self.execute_show_command(
            cmd,
            Some("Updated hazer safety lane".to_string()),
            false,
        )
    }

    pub fn delete_hazer_lane(&self, lane_id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .hazer_lanes
            .iter()
            .find(|h| h.id == lane_id)
            .cloned()
            .ok_or_else(|| format!("Hazer lane '{lane_id}' not found"))?;
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            rt.set_hazer_armed(lane_id, false, t_now);
            rt.hazer_lanes.remove(lane_id);
        });
        self.execute_show_command(
            ShowCommand::DeleteHazerLane { removed },
            Some("Removed hazer safety lane".to_string()),
            false,
        )
    }

    pub fn set_hazer_armed(&self, lane_id: &str, armed: bool) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| rt.set_hazer_armed(lane_id, armed, t_now));
        self.refresh_midi_feedback();
        let _ = self.api_events_tx.send(ApiEvent::runtime_updated("hazer_arm_changed"));
        self.snapshot()
    }

    pub fn set_hazer_levels(
        &self,
        lane_id: &str,
        output_level: Option<f32>,
        fan_level: Option<f32>,
    ) -> EngineSnapshotDto {
        self.midi_soft_takeover
            .lock()
            .notify_software_value_changed(&format!("hazer:{lane_id}"));
        self.update_runtime(|rt| rt.set_hazer_levels(lane_id, output_level, fan_level));
        self.refresh_midi_feedback();
        let _ = self.api_events_tx.send(ApiEvent::runtime_updated("hazer_level_changed"));
        self.snapshot()
    }

    pub fn trigger_hazer_burst(
        &self,
        lane_id: &str,
        duration_sec: Option<f32>,
        level: Option<f32>,
    ) -> Result<EngineSnapshotDto, String> {
        let lane = self
            .plan
            .load()
            .hazer_lanes
            .iter()
            .find(|h| h.id == lane_id)
            .cloned()
            .ok_or_else(|| format!("Hazer lane '{lane_id}' not found"))?;
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        let dur = duration_sec.unwrap_or(lane.max_burst_sec.min(5.0));
        let lvl = level.unwrap_or(1.0);
        let res = self.update_runtime(|rt| {
            rt.trigger_hazer_burst(
                lane_id,
                dur,
                lane.max_burst_sec,
                lane.cooldown_sec,
                lvl,
                t_now,
            )
        });
        res?;
        self.refresh_midi_feedback();
        let _ = self.api_events_tx.send(ApiEvent::runtime_updated("hazer_burst_triggered"));
        Ok(self.snapshot())
    }

    pub fn stop_hazer_burst(&self, lane_id: &str) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| rt.stop_hazer_burst(lane_id, t_now));
        self.refresh_midi_feedback();
        let _ = self.api_events_tx.send(ApiEvent::runtime_updated("hazer_burst_stopped"));
        self.snapshot()
    }

    pub fn disarm_all_hazers(&self) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| rt.disarm_all_hazers(t_now));
        self.refresh_midi_feedback();
        let _ = self.api_events_tx.send(ApiEvent::runtime_updated("hazer_disarm_all"));
        self.snapshot()
    }

    pub fn sync_midi_bindings_cache(&self) {
        let bindings = self.show_state.read().midi_mappings.clone();
        self.midi_bindings_cache.store(Arc::new(bindings));
    }

    pub fn set_midi_learn_target(&self, target: Option<MidiTarget>) -> EngineSnapshotDto {
        *self.midi_learn_target.lock() = target;
        self.snapshot()
    }

    pub fn upsert_midi_binding(
        &self,
        binding: MidiBindingDef,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let mut after = before.clone();
        if let Some(existing) = after.midi_mappings.iter_mut().find(|b| b.id == binding.id) {
            *existing = binding;
        } else {
            after.midi_mappings.push(binding);
        }
        let res = self.execute_show_command(
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            },
            Some("Updated MIDI binding".to_string()),
            false,
        );
        self.sync_midi_bindings_cache();
        self.refresh_midi_feedback();
        res
    }

    pub fn delete_midi_binding(&self, binding_id: &str) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let mut after = before.clone();
        after.midi_mappings.retain(|b| b.id != binding_id);
        let res = self.execute_show_command(
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            },
            Some("Removed MIDI binding".to_string()),
            false,
        );
        self.sync_midi_bindings_cache();
        res
    }

    #[allow(clippy::too_many_arguments)]
    fn dispatch_midi_event_shared(
        event: MidiEvent,
        t_now: f64,
        runtime: &Arc<ArcSwap<RuntimeControl>>,
        runtime_lock: &Arc<Mutex<()>>,
        plan: &Arc<ArcSwap<RenderPlan>>,
        show_state: &Arc<RwLock<ShowState>>,
        undo_history: &Arc<Mutex<UndoHistory>>,
        bindings_cache: &Arc<ArcSwap<Vec<MidiBindingDef>>>,
        profiles_cache: &Arc<ArcSwap<Vec<EnergyProfileDef>>>,
        autopilot_ctrl: &Arc<Mutex<EnergyAutoPilotController>>,
        midi_learn_target: &Arc<Mutex<Option<MidiTarget>>>,
        last_msg: &Arc<Mutex<Option<String>>>,
        active_bank: &Arc<AtomicU8>,
        soft_takeover: &Arc<Mutex<MidiSoftTakeoverTracker>>,
        sync_source: &Arc<RwLock<ExternalSyncSource>>,
        clk_tracker: &Arc<Mutex<MidiClockTracker>>,
        midi_manager: &Arc<Mutex<MidiDeviceManager>>,
        nonblocking_feedback: bool,
    ) {
        *last_msg.lock() = Some(format_midi_event_label(event));

        // 1. Check MIDI Learn capture first
        let learned = {
            let mut learn = midi_learn_target.lock();
            if let Some(target) = learn.as_ref() {
                let captured = match event {
                    MidiEvent::NoteOn { channel, note, .. } => {
                        Some((channel, MidiMessageKind::Note, note, target.clone()))
                    }
                    MidiEvent::ControlChange {
                        channel,
                        controller,
                        ..
                    } => Some((
                        channel,
                        MidiMessageKind::ControlChange,
                        controller,
                        target.clone(),
                    )),
                    _ => None,
                };
                if captured.is_some() {
                    *learn = None;
                }
                captured
            } else {
                None
            }
        };

        if let Some((channel, kind, number, target)) = learned {
            if kind == MidiMessageKind::ControlChange {
                let rt_now = runtime.load();
                match &target {
                    MidiTarget::GrandMaster => {
                        soft_takeover.lock().latch_learned_fader(
                            channel,
                            number,
                            "grand_master",
                            rt_now.grand_master,
                        );
                    }
                    MidiTarget::GroupDimmer { group_id } => {
                        let cur = rt_now
                            .group_dimmer_overrides
                            .get(group_id)
                            .copied()
                            .unwrap_or(1.0);
                        soft_takeover.lock().latch_learned_fader(
                            channel,
                            number,
                            &format!("group:{group_id}"),
                            cur,
                        );
                    }
                    MidiTarget::HazerLevel { lane_id } => {
                        let cur = rt_now
                            .hazer_lanes
                            .get(lane_id)
                            .map(|h| h.output_level)
                            .unwrap_or(0.0);
                        soft_takeover.lock().latch_learned_fader(
                            channel,
                            number,
                            &format!("hazer:{lane_id}"),
                            cur,
                        );
                    }
                    _ => {}
                }
            }
            let binding = MidiBindingDef {
                id: format!("midi_{}_{:?}_{}", channel, kind, number).to_lowercase(),
                channel,
                kind,
                number,
                target,
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            };
            {
                let mut show = show_state.write();
                let before = show.clone();
                let mut after = before.clone();
                if let Some(existing) = after.midi_mappings.iter_mut().find(|b| b.id == binding.id) {
                    *existing = binding;
                } else {
                    after.midi_mappings.push(binding);
                }
                let mut history = undo_history.lock();
                let _ = history.execute(
                    &mut show,
                    ShowCommand::ReplaceShowState {
                        before: Box::new(before),
                        after: Box::new(after),
                    },
                );
                let updated = show.midi_mappings.clone();
                bindings_cache.store(Arc::new(updated));
            }
            let rt = runtime.load();
            let bank_now = active_bank.load(Ordering::Acquire);
            let snap = Self::build_midi_feedback_snapshot(&rt, autopilot_ctrl, bank_now, t_now);
            let bindings = bindings_cache.load();
            if nonblocking_feedback {
                if let Some(mut mgr) = midi_manager.try_lock() {
                    mgr.send_feedback(&bindings, &snap);
                }
            } else {
                midi_manager.lock().send_feedback(&bindings, &snap);
            }
            return;
        }

        // 2. MIDI Clock messages (when ExternalSyncSource::MidiClock is active)
        match event {
            MidiEvent::ClockStart => {
                clk_tracker.lock().on_start();
                return;
            }
            MidiEvent::ClockContinue => {
                clk_tracker.lock().on_continue();
                return;
            }
            MidiEvent::ClockStop => {
                clk_tracker.lock().on_stop();
                return;
            }
            MidiEvent::ClockTick => {
                let maybe_sync = clk_tracker.lock().on_clock_tick(t_now);
                if *sync_source.read() == ExternalSyncSource::MidiClock {
                    if let Some((bpm, phase)) = maybe_sync {
                        let _g = runtime_lock.lock();
                        let mut next = (**runtime.load()).clone();
                        next.beat_clock.set_external_clock(bpm, phase, t_now);
                        runtime.store(Arc::new(next));
                    }
                }
                return;
            }
            _ => {}
        }

        // 3. Match controller bindings for the active bank (+ global bindings) and dispatch actions
        let bindings = bindings_cache.load();
        let cur_bank = active_bank.load(Ordering::Acquire);
        let actions = match_midi_bindings_in_bank(&bindings, event, cur_bank);
        if actions.is_empty() {
            return;
        }
        let cc_origin = match event {
            MidiEvent::ControlChange {
                channel,
                controller,
                ..
            } => Some((channel, controller)),
            _ => None,
        };
        let cur_plan = plan.load();
        {
            let _g = runtime_lock.lock();
            let mut next = (**runtime.load()).clone();
            for action in &actions {
                match action {
                    MidiAction::SetGrandMaster { value } => {
                        let apply_val = if let Some((ch, cc)) = cc_origin {
                            soft_takeover.lock().evaluate_cc(
                                ch,
                                cc,
                                "grand_master",
                                *value,
                                next.grand_master,
                            )
                        } else {
                            Some(*value)
                        };
                        if let Some(v) = apply_val {
                            next.set_grand_master(v);
                        }
                    }
                    MidiAction::ToggleBlackout => next.set_blackout(!next.blackout),
                    MidiAction::SetBlackout { active } => next.set_blackout(*active),
                    MidiAction::TriggerTap => {
                        next.trigger_tap(t_now);
                    }
                    MidiAction::SetFlashStrobe { active } => next.set_flash_strobe(*active),
                    MidiAction::SetSpeedMultiplier { multiplier } => {
                        next.set_speed_multiplier(*multiplier, t_now);
                    }
                    MidiAction::ToggleSpeedFreeze => {
                        let frozen = !next.beat_clock.frozen;
                        next.set_speed_frozen(frozen, t_now);
                        autopilot_ctrl.lock().notify_manual_speed_frozen(frozen);
                    }
                    MidiAction::SetGroupDimmer { group_id, value } => {
                        let cur_val = next
                            .group_dimmer_overrides
                            .get(group_id)
                            .copied()
                            .unwrap_or(1.0);
                        let apply_val = if let Some((ch, cc)) = cc_origin {
                            soft_takeover.lock().evaluate_cc(
                                ch,
                                cc,
                                &format!("group:{group_id}"),
                                *value,
                                cur_val,
                            )
                        } else {
                            Some(*value)
                        };
                        if let Some(v) = apply_val {
                            next.set_group_dimmer_override(group_id.clone(), Some(v));
                        }
                    }
                    MidiAction::MidiBankPrev => {
                        let prev = active_bank.load(Ordering::Acquire);
                        let next_b = prev.saturating_sub(1);
                        if next_b != prev {
                            active_bank.store(next_b, Ordering::Release);
                            soft_takeover.lock().on_bank_switch();
                        }
                    }
                    MidiAction::MidiBankNext => {
                        let prev = active_bank.load(Ordering::Acquire);
                        let next_b = (prev + 1).min(MAX_MIDI_BANKS - 1);
                        if next_b != prev {
                            active_bank.store(next_b, Ordering::Release);
                            soft_takeover.lock().on_bank_switch();
                        }
                    }
                    MidiAction::MidiBankSelect { bank } => {
                        let clamped = (*bank).min(MAX_MIDI_BANKS - 1);
                        let prev = active_bank.swap(clamped, Ordering::AcqRel);
                        if prev != clamped {
                            soft_takeover.lock().on_bank_switch();
                        }
                    }
                    MidiAction::ToggleHazerArm { lane_id } => {
                        let currently_armed = next
                            .hazer_lanes
                            .get(lane_id)
                            .map(|h| h.armed)
                            .unwrap_or(false);
                        next.set_hazer_armed(lane_id, !currently_armed, t_now);
                    }
                    MidiAction::TriggerHazerBurst { lane_id } => {
                        if let Some(lane) = cur_plan.hazer_lanes.iter().find(|h| h.id == *lane_id) {
                            let _ = next.trigger_hazer_burst(
                                lane_id,
                                lane.max_burst_sec.min(5.0),
                                lane.max_burst_sec,
                                lane.cooldown_sec,
                                1.0,
                                t_now,
                            );
                        }
                    }
                    MidiAction::SetHazerLevel { lane_id, value } => {
                        let cur_val = next
                            .hazer_lanes
                            .get(lane_id)
                            .map(|h| h.output_level)
                            .unwrap_or(0.0);
                        let apply_val = if let Some((ch, cc)) = cc_origin {
                            soft_takeover.lock().evaluate_cc(
                                ch,
                                cc,
                                &format!("hazer:{lane_id}"),
                                *value,
                                cur_val,
                            )
                        } else {
                            Some(*value)
                        };
                        if let Some(v) = apply_val {
                            next.set_hazer_levels(lane_id, Some(v), None);
                        }
                    }
                    MidiAction::ToggleScene { scene_id } => {
                        let is_active = next
                            .active_scenes
                            .iter()
                            .any(|s| s.scene_id == *scene_id && s.release_t_sec.is_none());
                        let scene_opt = cur_plan.scenes.iter().find(|s| s.id == *scene_id);
                        let is_flash = scene_opt.map(|s| s.flash_mode).unwrap_or(false);
                        if is_active && !is_flash {
                            next.release_scene(scene_id, t_now);
                        } else if let Some(scene) = scene_opt {
                            let profiles = profiles_cache.load();
                            let dec_opt = {
                                let mut ap = autopilot_ctrl.lock();
                                let active_prof = resolve_active_energy_profile(
                                    &profiles,
                                    ap.active_profile_id(),
                                );
                                ap.notify_manual_scene_trigger_ex(
                                    &scene.id,
                                    scene.bank.as_deref(),
                                    active_prof.as_ref(),
                                )
                            };
                            if let Some(ref dec) = dec_opt {
                                apply_autopilot_decision(&mut next, &cur_plan, dec, t_now);
                            }
                            next.trigger_scene(scene, t_now);
                        }
                    }
                    MidiAction::ReleaseMomentaryScene { scene_id } => {
                        let is_flash = cur_plan
                            .scenes
                            .iter()
                            .find(|s| s.id == *scene_id)
                            .map(|s| s.flash_mode)
                            .unwrap_or(false);
                        if is_flash {
                            next.release_scene(scene_id, t_now);
                        }
                    }
                    MidiAction::ToggleAutoPilot
                    | MidiAction::ToggleAutoPilotLockTier
                    | MidiAction::AutoPilotNextScene
                    | MidiAction::AutoPilotNextColor => {
                        let profiles = profiles_cache.load();
                        let mut ap = autopilot_ctrl.lock();
                        let active_prof =
                            resolve_active_energy_profile(&profiles, ap.active_profile_id());
                        let valid_scenes: Vec<String> =
                            cur_plan.scenes.iter().map(|s| s.id.clone()).collect();
                        let valid_palettes: Vec<String> = cur_plan
                            .color_palettes
                            .iter()
                            .map(|p| p.id.clone())
                            .collect();
                        let fb = active_prof.as_ref().map(|p| p.fallback_bpm).unwrap_or(120.0);
                        let beat = compute_autopilot_beat_pos(&next, t_now, fb);
                        match action {
                            MidiAction::ToggleAutoPilot => {
                                let st = ap.status(active_prof.as_ref());
                                let dec = ap.configure_with_frozen(
                                    EnergyAutoPilotConfig {
                                        enabled: !st.enabled,
                                        profile_id: active_prof.as_ref().map(|p| p.id.clone()),
                                        tier_locked: st.tier_locked,
                                        forced_tier: st.forced_tier,
                                        resume_if_paused: true,
                                    },
                                    next.beat_clock.autopilot_speed_multiplier,
                                    next.beat_clock.frozen,
                                    next.audio_reactive.kick_flash_enabled,
                                    active_prof.as_ref(),
                                    &valid_scenes,
                                    &valid_palettes,
                                    beat,
                                );
                                apply_autopilot_decision(&mut next, &cur_plan, &dec, t_now);
                            }
                            MidiAction::ToggleAutoPilotLockTier => {
                                let st = ap.status(active_prof.as_ref());
                                let _ = ap.configure_with_frozen(
                                    EnergyAutoPilotConfig {
                                        enabled: st.enabled,
                                        profile_id: active_prof.as_ref().map(|p| p.id.clone()),
                                        tier_locked: !st.tier_locked,
                                        forced_tier: st.forced_tier,
                                        resume_if_paused: false,
                                    },
                                    next.beat_clock.autopilot_speed_multiplier,
                                    next.beat_clock.frozen,
                                    next.audio_reactive.kick_flash_enabled,
                                    active_prof.as_ref(),
                                    &valid_scenes,
                                    &valid_palettes,
                                    beat,
                                );
                            }
                            MidiAction::AutoPilotNextScene => {
                                if let Some(ref p) = active_prof {
                                    let dec = ap.trigger_next(
                                        AutoPilotNextKind::Scene,
                                        p,
                                        &valid_scenes,
                                        &valid_palettes,
                                        beat,
                                    );
                                    apply_autopilot_decision(&mut next, &cur_plan, &dec, t_now);
                                }
                            }
                            MidiAction::AutoPilotNextColor => {
                                if let Some(ref p) = active_prof {
                                    let dec = ap.trigger_next(
                                        AutoPilotNextKind::Color,
                                        p,
                                        &valid_scenes,
                                        &valid_palettes,
                                        beat,
                                    );
                                    apply_autopilot_decision(&mut next, &cur_plan, &dec, t_now);
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            runtime.store(Arc::new(next));
        }

        let rt = runtime.load();
        let bank_now = active_bank.load(Ordering::Acquire);
        let snap = Self::build_midi_feedback_snapshot(&rt, autopilot_ctrl, bank_now, t_now);
        if nonblocking_feedback {
            if let Some(mut mgr) = midi_manager.try_lock() {
                mgr.send_feedback(&bindings, &snap);
            }
        } else {
            midi_manager.lock().send_feedback(&bindings, &snap);
        }
    }

    pub fn process_midi_event(&self, event: MidiEvent, t_sec: Option<f64>) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        Self::dispatch_midi_event_shared(
            event,
            t_now,
            &self.runtime,
            &self.runtime_write_lock,
            &self.plan,
            &self.show_state,
            &self.undo_history,
            &self.midi_bindings_cache,
            &self.energy_profiles_cache,
            &self.autopilot,
            &self.midi_learn_target,
            &self.midi_last_message,
            &self.midi_active_bank,
            &self.midi_soft_takeover,
            &self.external_sync_source,
            &self.midi_clock_tracker,
            &self.midi_manager,
            false,
        );
        self.snapshot()
    }

    pub fn connect_midi_input(&self, port_name: Option<String>) -> Result<EngineSnapshotDto, String> {
        let mut mgr = self.midi_manager.lock();
        let Some(name) = port_name.filter(|s| !s.trim().is_empty()) else {
            mgr.disconnect_input();
            drop(mgr);
            self.live_io_config.lock().midi_input_port = None;
            self.persist_local_live_io_config();
            return Ok(self.snapshot());
        };

        let runtime = Arc::clone(&self.runtime);
        let runtime_lock = Arc::clone(&self.runtime_write_lock);
        let plan = Arc::clone(&self.plan);
        let show_state = Arc::clone(&self.show_state);
        let undo_history = Arc::clone(&self.undo_history);
        let bindings_cache = Arc::clone(&self.midi_bindings_cache);
        let profiles_cache = Arc::clone(&self.energy_profiles_cache);
        let autopilot_ctrl = Arc::clone(&self.autopilot);
        let learn_target = Arc::clone(&self.midi_learn_target);
        let last_msg = Arc::clone(&self.midi_last_message);
        let active_bank = Arc::clone(&self.midi_active_bank);
        let soft_takeover = Arc::clone(&self.midi_soft_takeover);
        let sync_source = Arc::clone(&self.external_sync_source);
        let clk_tracker = Arc::clone(&self.midi_clock_tracker);
        let midi_manager = Arc::clone(&self.midi_manager);
        let app_epoch = self.app_epoch;

        let callback = Arc::new(move |ev: MidiEvent| {
            let t_now = app_epoch.elapsed().as_secs_f64();
            Self::dispatch_midi_event_shared(
                ev,
                t_now,
                &runtime,
                &runtime_lock,
                &plan,
                &show_state,
                &undo_history,
                &bindings_cache,
                &profiles_cache,
                &autopilot_ctrl,
                &learn_target,
                &last_msg,
                &active_bank,
                &soft_takeover,
                &sync_source,
                &clk_tracker,
                &midi_manager,
                true,
            );
        });

        let connected = mgr.connect_input(&name, callback)?;
        drop(mgr);
        self.live_io_config.lock().midi_input_port = Some(connected);
        self.persist_local_live_io_config();
        Ok(self.snapshot())
    }

    pub fn connect_midi_output(&self, port_name: Option<String>) -> Result<EngineSnapshotDto, String> {
        let mut mgr = self.midi_manager.lock();
        let Some(name) = port_name.filter(|s| !s.trim().is_empty()) else {
            mgr.disconnect_output();
            drop(mgr);
            self.live_io_config.lock().midi_output_port = None;
            self.persist_local_live_io_config();
            return Ok(self.snapshot());
        };
        let connected = mgr.connect_output(&name)?;
        drop(mgr);
        self.live_io_config.lock().midi_output_port = Some(connected);
        self.persist_local_live_io_config();
        self.refresh_midi_feedback();
        Ok(self.snapshot())
    }

    pub fn configure_live_audio(&self, cfg: LiveAudioConfig) -> Result<EngineSnapshotDto, String> {
        {
            let mut io_cfg = self.live_io_config.lock();
            io_cfg.audio_device_name = cfg.device_name.clone();
            io_cfg.audio_loopback = cfg.loopback;
            io_cfg.audio_configured = true;
            io_cfg.audio_auto_gain = cfg.auto_gain;
            io_cfg.audio_gain = cfg.gain.clamp(0.05, 8.0);
            io_cfg.audio_sensitivity = cfg.sensitivity.clamp(0.0, 1.0);
            io_cfg.audio_reaction_speed = cfg.reaction_speed.clamp(0.05, 1.0);
            io_cfg.audio_beat_sync_enabled = cfg.beat_sync_enabled;
            io_cfg.audio_phase_offset_ms = if cfg.phase_offset_ms.is_finite() {
                cfg.phase_offset_ms.clamp(-150.0, 150.0)
            } else {
                0.0
            };
        }
        self.persist_local_live_io_config();

        let mut cap = self.live_audio_capture.lock();
        if !cfg.enabled {
            cap.stop();
            cap.update_config_only(cfg.clone());
            drop(cap);
            self.update_runtime(|rt| rt.set_audio_reactive_runtime(AudioReactiveRuntime::default()));
            return Ok(self.snapshot());
        }

        let prev_cfg = cap.config();
        let needs_restart = self.allow_live_audio_hardware
            && (cap.active_device().is_none()
                || prev_cfg.device_name != cfg.device_name
                || prev_cfg.loopback != cfg.loopback);

        if !needs_restart {
            cap.update_config_only(cfg.clone());
            drop(cap);
            let profiles = self.energy_profiles_cache.load();
            self.update_runtime(|rt| {
                let mut ap = self.autopilot.lock();
                let active_prof =
                    resolve_active_energy_profile(&profiles, ap.active_profile_id());
                let ap_overrides_kick = ap.has_explicit_kick_flash_override(active_prof.as_ref());
                if !ap_overrides_kick {
                    rt.audio_reactive.kick_flash_enabled = cfg.kick_flash_enabled;
                    ap.notify_manual_kick_flash(cfg.kick_flash_enabled);
                } else if prev_cfg.kick_flash_enabled != cfg.kick_flash_enabled {
                    ap.notify_manual_kick_flash(cfg.kick_flash_enabled);
                }
                rt.audio_reactive.enabled = cfg.enabled;
                rt.audio_reactive.beat_sync_enabled = cfg.beat_sync_enabled;
                rt.audio_reactive.dimmer_mod_depth = cfg.dimmer_mod_depth.clamp(0.0, 1.0);
                rt.audio_reactive.fx_speed_mod_depth = cfg.fx_speed_mod_depth.clamp(0.0, 1.0);
            });
            return Ok(self.snapshot());
        }

        let runtime = Arc::clone(&self.runtime);
        let runtime_lock = Arc::clone(&self.runtime_write_lock);
        let plan = Arc::clone(&self.plan);
        let profiles_cache = Arc::clone(&self.energy_profiles_cache);
        let autopilot_ctrl = Arc::clone(&self.autopilot);
        let sync_source = Arc::clone(&self.external_sync_source);
        let shared_audio_cfg = cap.shared_config();
        let shared_audio_metrics = cap.shared_metrics();
        let app_epoch = self.app_epoch;
        let cb = Arc::new(move |mut m: LiveAudioMetrics| {
            let t_now = app_epoch.elapsed().as_secs_f64();
            let live_cfg = shared_audio_cfg.load();
            let cur_plan = plan.load();
            let profiles = profiles_cache.load();
            let _g = runtime_lock.lock();
            let mut next = (**runtime.load()).clone();
            let prev_kick_flash = next.audio_reactive.kick_flash_enabled;
            next.audio_reactive = AudioReactiveRuntime {
                enabled: live_cfg.enabled,
                beat_sync_enabled: live_cfg.beat_sync_enabled,
                kick_flash_enabled: if autopilot_ctrl.lock().is_enabled() {
                    prev_kick_flash
                } else {
                    live_cfg.kick_flash_enabled
                },
                dimmer_mod_depth: live_cfg.dimmer_mod_depth.clamp(0.0, 1.0),
                fx_speed_mod_depth: live_cfg.fx_speed_mod_depth.clamp(0.0, 1.0),
                rms_level: m.rms_level,
                bass_energy: m.bass_energy,
                mid_energy: m.mid_energy,
                high_energy: m.high_energy,
                spectrum_bands: m.spectrum_bands,
                timeline_band_sample: None,
                kick_pulse: m.kick_pulse,
                snare_pulse: m.snare_pulse,
            };
            let active_sync_source = *sync_source.read();
            if live_cfg.beat_sync_enabled
                && active_sync_source == ExternalSyncSource::Internal
                && next.tap_sync_mode != TapSyncMode::SyncTap
                && m.tempo_confidence >= TEMPO_LOCK_CONFIDENCE
            {
                if let Some(est_bpm) = m.estimated_bpm {
                    next.beat_clock.nudge_external_pll_ex(
                        est_bpm,
                        m.beat_phase as f64,
                        m.tempo_confidence,
                        0.08,
                        m.kick_triggered,
                        t_now,
                    );
                }
                if m.downbeat_confidence >= 0.55 {
                    next.beat_clock.align_bar_slot(m.bar_beat_index, t_now);
                }
            }
            {
                let mut ap = autopilot_ctrl.lock();
                let active_prof =
                    resolve_active_energy_profile(&profiles, ap.active_profile_id());
                let fb = active_prof.as_ref().map(|p| p.fallback_bpm).unwrap_or(120.0);
                let beat_pos = compute_autopilot_beat_pos(&next, t_now, fb);
                let valid_scenes: Vec<String> =
                    cur_plan.scenes.iter().map(|s| s.id.clone()).collect();
                let valid_palettes: Vec<String> = cur_plan
                    .color_palettes
                    .iter()
                    .map(|p| p.id.clone())
                    .collect();
                let (reading, maybe_dec) = ap.process_audio_tick(
                    m,
                    t_now,
                    beat_pos,
                    active_prof.as_ref(),
                    &valid_scenes,
                    &valid_palettes,
                );
                if reading.tier == EnergyTier::Silence {
                    next.beat_clock.clear_manual_downbeat_lock();
                }
                m.raw_energy = reading.raw_energy;
                m.normalized_energy = reading.normalized_energy;
                m.onset_density = reading.onset_density;
                m.energy_tier = reading.tier;
                m.pulse_regularity = reading.pulse_regularity;
                m.spectral_brightness = reading.spectral_brightness;
                m.sub_sustain = reading.sub_sustain;
                shared_audio_metrics.store(Arc::new(m));
                if let Some(dec) = maybe_dec {
                    apply_autopilot_decision(&mut next, &cur_plan, &dec, t_now);
                }
                if ap.is_enabled() && !ap.is_paused_by_manual() {
                    if let Some(ref prof) = active_prof {
                        let rule = prof.rule_for(ap.effective_tier());
                        if next.audio_reactive.kick_flash_enabled {
                            let beat_locked = active_sync_source != ExternalSyncSource::Internal
                                || (live_cfg.beat_sync_enabled
                                    && m.tempo_confidence >= TEMPO_LOCK_CONFIDENCE);
                            next.audio_reactive.kick_pulse = ap.filter_accent_pulse_beat_synced(
                                m,
                                t_now,
                                Some(next.beat_clock.beat_index_at(t_now)),
                                Some(next.beat_clock.beat_phase_at(t_now)),
                                beat_locked,
                                rule.kick_flash_divider,
                                prof.style_adaptation,
                                live_cfg.reaction_speed,
                            );
                        }
                    }
                }
            }
            runtime.store(Arc::new(next));
        });

        cap.start(cfg, cb)?;
        drop(cap);
        Ok(self.snapshot())
    }

    pub fn upsert_energy_profile(
        &self,
        profile: EnergyProfileDef,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .energy_profiles
            .iter()
            .find(|p| p.id == profile.id)
            .cloned();
        let toast = if before.is_some() {
            format!("Updated Energy Profile '{}'", profile.name)
        } else {
            format!("Created Energy Profile '{}'", profile.name)
        };
        let res = self.execute_show_command(
            ShowCommand::UpsertEnergyProfile {
                before,
                after: profile,
            },
            Some(toast),
            false,
        )?;
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    fn sync_running_autopilot_with_profile(&self) {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        let plan = self.plan.load();
        let profiles = self.energy_profiles_cache.load();
        let active_prof = {
            let ap = self.autopilot.lock();
            if !ap.is_enabled() || ap.is_paused_by_manual() {
                return;
            }
            resolve_active_energy_profile(&profiles, ap.active_profile_id())
        };
        let Some(prof) = active_prof else {
            return;
        };
        let valid_scenes: Vec<String> = plan.scenes.iter().map(|s| s.id.clone()).collect();
        let valid_palettes: Vec<String> = plan.color_palettes.iter().map(|p| p.id.clone()).collect();
        self.update_runtime(|rt| {
            let beat = compute_autopilot_beat_pos(rt, t_now, prof.fallback_bpm);
            let mut ap = self.autopilot.lock();
            if let Some(dec) = ap.sync_profile_update(&prof, &valid_scenes, &valid_palettes, beat) {
                apply_autopilot_decision(rt, &plan, &dec, t_now);
            }
        });
    }

    pub fn delete_energy_profile(&self, profile_id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .energy_profiles
            .iter()
            .find(|p| p.id == profile_id)
            .cloned()
            .ok_or_else(|| format!("energy profile '{profile_id}' not found"))?;
        let toast = format!("Deleted Energy Profile '{}'", removed.name);
        self.execute_show_command(
            ShowCommand::DeleteEnergyProfile { removed },
            Some(toast),
            false,
        )
    }

    pub fn configure_energy_autopilot(
        &self,
        cfg: EnergyAutoPilotConfig,
        t_sec: Option<f64>,
    ) -> Result<EngineSnapshotDto, String> {
        // Zero-touch activation: when enabling Auto-Pilot without a forced tier, automatically
        // start live audio capture (preferring saved hardware or WASAPI loopback) & PLL beat sync.
        // If live audio capture is already running with beat_sync_enabled=false on Internal sync,
        // enable beat sync on the disabled->enabled transition without restarting the audio stream.
        let was_autopilot_enabled = self.autopilot.lock().is_enabled();
        if !cfg.enabled && was_autopilot_enabled {
            let mut stop_audio_cfg = self.live_audio_capture.lock().config();
            if stop_audio_cfg.enabled {
                stop_audio_cfg.enabled = false;
                if let Err(err) = self.configure_live_audio(stop_audio_cfg.clone()) {
                    logging::log_warn(&format!(
                        "Auto-Pilot stop audio capture warning: {err}"
                    ));
                    self.live_audio_capture.lock().stop();
                    self.live_audio_capture
                        .lock()
                        .update_config_only(stop_audio_cfg);
                    self.update_runtime(|rt| {
                        rt.audio_reactive.enabled = false;
                    });
                }
            }
        } else if cfg.enabled && cfg.forced_tier.is_none() {
            let (cur_audio_cfg, needs_start) = {
                let cap = self.live_audio_capture.lock();
                let c = cap.config();
                let hw_missing = self.allow_live_audio_hardware && cap.active_device().is_none();
                (c.clone(), !c.enabled || hw_missing)
            };
            let use_internal_beat_sync =
                *self.external_sync_source.read() == ExternalSyncSource::Internal;
            if needs_start {
                let saved_io = self.live_io_config.lock().clone();
                let use_saved = saved_io.audio_configured
                    || saved_io.audio_device_name.is_some()
                    || saved_io.audio_loopback;
                let auto_cfg = LiveAudioConfig {
                    enabled: true,
                    device_name: if use_saved {
                        saved_io.audio_device_name
                    } else {
                        cur_audio_cfg.device_name
                    },
                    loopback: if use_saved {
                        saved_io.audio_loopback
                    } else if cfg!(target_os = "windows") {
                        true
                    } else {
                        cur_audio_cfg.loopback
                    },
                    auto_gain: cur_audio_cfg.auto_gain,
                    beat_sync_enabled: use_internal_beat_sync,
                    ..cur_audio_cfg
                };
                if let Err(err) = self.configure_live_audio(auto_cfg.clone()) {
                    logging::log_warn(&format!(
                        "Auto-Pilot zero-touch audio capture start warning: {err}"
                    ));
                    self.live_audio_capture.lock().update_config_only(auto_cfg.clone());
                    self.update_runtime(|rt| {
                        rt.audio_reactive.enabled = true;
                        rt.audio_reactive.beat_sync_enabled = auto_cfg.beat_sync_enabled;
                    });
                }
            } else if !was_autopilot_enabled
                && use_internal_beat_sync
                && !cur_audio_cfg.beat_sync_enabled
            {
                let synced_cfg = LiveAudioConfig {
                    beat_sync_enabled: true,
                    ..cur_audio_cfg
                };
                if let Err(err) = self.configure_live_audio(synced_cfg.clone()) {
                    logging::log_warn(&format!(
                        "Auto-Pilot beat sync enable warning: {err}"
                    ));
                    self.live_audio_capture.lock().update_config_only(synced_cfg);
                    self.update_runtime(|rt| {
                        rt.audio_reactive.beat_sync_enabled = true;
                    });
                }
            }
        }

        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        let plan = self.plan.load();
        let profiles = self.energy_profiles_cache.load();
        let current_active_id = self
            .autopilot
            .lock()
            .active_profile_id()
            .map(str::to_string);
        let target_profile = resolve_active_energy_profile(
            &profiles,
            cfg.profile_id.as_deref().or(current_active_id.as_deref()),
        );
        let valid_scenes: Vec<String> = plan.scenes.iter().map(|s| s.id.clone()).collect();
        let valid_palettes: Vec<String> = plan.color_palettes.iter().map(|p| p.id.clone()).collect();
        let fb = target_profile.as_ref().map(|p| p.fallback_bpm).unwrap_or(120.0);

        self.update_runtime(|rt| {
            let beat = compute_autopilot_beat_pos(rt, t_now, fb);
            let mut ap = self.autopilot.lock();
            let dec = ap.configure_with_frozen(
                cfg.clone(),
                rt.beat_clock.autopilot_speed_multiplier,
                rt.beat_clock.frozen,
                rt.audio_reactive.kick_flash_enabled,
                target_profile.as_ref(),
                &valid_scenes,
                &valid_palettes,
                beat,
            );
            apply_autopilot_decision(rt, &plan, &dec, t_now);
        });
        self.refresh_midi_feedback();
        Ok(self.snapshot())
    }

    pub fn trigger_autopilot_next(
        &self,
        kind: AutoPilotNextKind,
        t_sec: Option<f64>,
    ) -> Result<EngineSnapshotDto, String> {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        let plan = self.plan.load();
        let profiles = self.energy_profiles_cache.load();
        let active_id = self.autopilot.lock().active_profile_id().map(str::to_string);
        let profile = resolve_active_energy_profile(&profiles, active_id.as_deref())
            .ok_or_else(|| "No Energy Profile configured in show".to_string())?;
        let valid_scenes: Vec<String> = plan.scenes.iter().map(|s| s.id.clone()).collect();
        let valid_palettes: Vec<String> = plan.color_palettes.iter().map(|p| p.id.clone()).collect();

        self.update_runtime(|rt| {
            let beat = compute_autopilot_beat_pos(rt, t_now, profile.fallback_bpm);
            let mut ap = self.autopilot.lock();
            let dec = ap.trigger_next(kind, &profile, &valid_scenes, &valid_palettes, beat);
            apply_autopilot_decision(rt, &plan, &dec, t_now);
        });
        Ok(self.snapshot())
    }

    pub fn promote_autopilot_scene(
        &self,
        scene_id: &str,
        t_sec: Option<f64>,
    ) -> Result<EngineSnapshotDto, String> {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        let plan = self.plan.load();
        let profiles = self.energy_profiles_cache.load();
        let active_id = self.autopilot.lock().active_profile_id().map(str::to_string);
        let profile = resolve_active_energy_profile(&profiles, active_id.as_deref())
            .ok_or_else(|| "No Energy Profile configured in show".to_string())?;
        let valid_scenes: Vec<String> = plan.scenes.iter().map(|s| s.id.clone()).collect();

        let mut err_out: Option<String> = None;
        self.update_runtime(|rt| {
            let beat = compute_autopilot_beat_pos(rt, t_now, profile.fallback_bpm);
            let mut ap = self.autopilot.lock();
            match ap.promote_scene(scene_id, &profile, &valid_scenes, beat) {
                Ok(dec) => apply_autopilot_decision(rt, &plan, &dec, t_now),
                Err(e) => err_out = Some(e),
            }
        });
        if let Some(err) = err_out {
            return Err(err);
        }
        Ok(self.snapshot())
    }

    pub fn set_live_fade_override(&self, fade_sec: Option<f32>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_live_fade_override(fade_sec));
        self.snapshot()
    }

    pub fn set_quick_color_override(&self, hex: Option<String>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_quick_color_override(hex));
        self.snapshot()
    }

    pub fn set_external_sync_source(
        &self,
        source: ExternalSyncSource,
    ) -> Result<EngineSnapshotDto, String> {
        *self.external_sync_source.write() = source;
        self.live_io_config.lock().external_sync_source = source;
        self.persist_local_live_io_config();

        if source == ExternalSyncSource::AbletonLink {
            let initial_bpm = self.runtime.load().beat_clock.bpm;
            let runtime = Arc::clone(&self.runtime);
            let runtime_lock = Arc::clone(&self.runtime_write_lock);
            let sync_source = Arc::clone(&self.external_sync_source);
            let app_epoch = self.app_epoch;
            self.ableton_link.lock().start(
                initial_bpm,
                Arc::new(move |bpm, phase| {
                    if *sync_source.read() != ExternalSyncSource::AbletonLink {
                        return;
                    }
                    let t_now = app_epoch.elapsed().as_secs_f64();
                    let _g = runtime_lock.lock();
                    let mut next = (**runtime.load()).clone();
                    next.beat_clock.set_external_clock(bpm, phase, t_now);
                    runtime.store(Arc::new(next));
                }),
            )?;
        } else {
            self.ableton_link.lock().stop();
        }

        Ok(self.snapshot())
    }

    pub fn upsert_timeline(
        &self,
        timeline: TimelineDef,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .timelines
            .iter()
            .find(|t| t.id == timeline.id)
            .cloned();
        let label = timeline.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertTimeline {
                before,
                after: timeline,
                coalesce_key,
            },
            Some(format!("Saved timeline {label}")),
            false,
        )
    }

    pub fn delete_timeline(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .timelines
            .iter()
            .find(|t| t.id == id)
            .cloned()
            .ok_or_else(|| format!("timeline '{id}' not found"))?;
        let label = removed.name.clone();
        self.execute_show_command(
            ShowCommand::DeleteTimeline { removed },
            Some(format!("Deleted timeline {label}")),
            false,
        )
    }

    pub fn set_timeline_transport(
        &self,
        timeline_id: Option<String>,
        playing: bool,
        playhead_sec: Option<f64>,
        t_sec: Option<f64>,
    ) -> EngineSnapshotDto {
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.update_runtime(|rt| rt.set_timeline_transport(timeline_id, playing, playhead_sec, t_now));
        self.snapshot()
    }

    pub fn set_latency_offset_ms(&self, offset_ms: f64) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_latency_offset_ms(offset_ms));
        self.snapshot()
    }

    pub fn analyze_audio(
        &self,
        wav_path: Option<String>,
        synthetic_bpm: Option<f32>,
        synthetic_duration_sec: Option<f64>,
        transient_sensitivity: f32,
    ) -> Result<AudioAnalysisResult, String> {
        let sens = transient_sensitivity.clamp(0.0, 1.0);
        if let Some(path_str) = wav_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let bytes = std::fs::read(path_str)
                .map_err(|e| format!("failed to read audio file '{path_str}': {e}"))?;
            let sha = compute_sha256_hex(&bytes);
            if let Some(hit) = self.audio_cache.lock().get(&sha, sens) {
                return Ok(hit);
            }
            let res = analyze_audio_bytes_symphonia(&bytes, sens)?;
            self.audio_cache.lock().insert(sens, res.clone());
            return Ok(res);
        }

        let bpm = synthetic_bpm.unwrap_or(120.0).clamp(60.0, 230.0);
        let dur = synthetic_duration_sec.unwrap_or(16.0).clamp(2.0, 120.0);
        let sha_key = compute_sha256_hex(format!("synthetic:{bpm:.2}:{dur:.2}").as_bytes());
        if let Some(hit) = self.audio_cache.lock().get(&sha_key, sens) {
            return Ok(hit);
        }
        let chunks = generate_synthetic_drum_track_chunks(44_100, bpm, dur, 0.120);
        let res = analyze_streaming_chunks(44_100, 1, sha_key, sens, chunks);
        self.audio_cache.lock().insert(sens, res.clone());
        Ok(res)
    }

    pub fn analyze_track_energy(
        &self,
        mono_pcm: Vec<f32>,
        sample_rate: u32,
        transient_sensitivity: f32,
    ) -> Result<taktlight_engine::audio::track_energy::TrackEnergyAnalysis, String> {
        if mono_pcm.is_empty() {
            return Err("PCM buffer is empty".to_string());
        }
        if sample_rate < 8000 {
            return Err(format!("invalid sample rate {sample_rate}: must be >= 8000"));
        }
        let sens = transient_sensitivity.clamp(0.0, 1.0);
        let mut raw_bytes = Vec::with_capacity(mono_pcm.len() * 4);
        for &s in &mono_pcm {
            raw_bytes.extend_from_slice(&s.to_le_bytes());
        }
        let cache_key = format!(
            "{}:{}:{}",
            compute_sha256_hex(&raw_bytes),
            sample_rate,
            (sens * 1000.0).round() as u32
        );
        if let Some(hit) = self.audio_cache.lock().get_track_energy(&cache_key) {
            return Ok(hit);
        }
        let result = taktlight_engine::audio::track_energy::analyze_track_energy_with_key(
            &mono_pcm,
            sample_rate,
            sens,
            cache_key,
        );
        self.audio_cache.lock().insert_track_energy(result.clone());
        Ok(result)
    }

    /// Decodes a persisted audio file on disk via `symphonia` and computes its TrackEnergyAnalysis.
    pub fn analyze_track_energy_from_file(
        &self,
        path_str: &str,
        transient_sensitivity: f32,
    ) -> Result<taktlight_engine::audio::track_energy::TrackEnergyAnalysis, String> {
        let trimmed = path_str.trim();
        if trimmed.is_empty() {
            return Err("audio file path is empty".to_string());
        }
        let bytes = std::fs::read(trimmed)
            .map_err(|e| format!("failed to read audio file '{trimmed}': {e}"))?;
        let (mono_pcm, sample_rate) = decode_mono_pcm_symphonia(&bytes)?;
        self.analyze_track_energy(mono_pcm, sample_rate, transient_sensitivity)
    }

    pub fn detect_auto_zones(
        &self,
        timeline_id: &str,
        cache_key: &str,
        audio_clip_start_sec: f64,
        profile_id: Option<&str>,
        beats_per_bar: u8,
        phrase_bars: u8,
        vocabulary: Option<taktlight_engine::show::SectionVocabulary>,
    ) -> Result<Vec<taktlight_engine::show::AutoZoneDef>, String> {
        let analysis = self
            .audio_cache
            .lock()
            .get_track_energy(cache_key)
            .ok_or_else(|| "Analyze the track first".to_string())?;
        let show = self.show_state.read();
        let timeline = show
            .timelines
            .iter()
            .find(|t| t.id == timeline_id)
            .ok_or_else(|| format!("timeline '{timeline_id}' not found"))?;
        let cell_count = self.plan.load().cell_count as usize;
        let cached = self.energy_profiles_cache.load();
        let profile = resolve_energy_profile_for_id(&show, cell_count, &cached, profile_id);
        let resolved_vocab = vocabulary.unwrap_or_else(|| {
            timeline
                .auto_settings
                .as_ref()
                .map(|s| s.vocabulary)
                .unwrap_or_default()
        });
        let zones = taktlight_engine::audio::auto_zones::detect_auto_zones(
            &taktlight_engine::audio::auto_zones::ZoneDetectInput {
                analysis: &analysis,
                timeline,
                show_bpm: show.bpm,
                audio_clip_start_sec,
                profile: &profile,
                beats_per_bar,
                phrase_bars,
                vocabulary: resolved_vocab,
            },
        );
        Ok(zones)
    }

    pub fn generate_auto_timeline(
        &self,
        timeline_id: &str,
        cache_key: &str,
        audio_clip_start_sec: f64,
    ) -> Result<AutoTimelineResultDto, String> {
        let analysis = self
            .audio_cache
            .lock()
            .get_track_energy(cache_key)
            .ok_or_else(|| "Analyze the track first".to_string())?;
        let plan = self.plan.load();
        let cell_count = plan.cell_count as usize;
        let cached = self.energy_profiles_cache.load();

        let output = {
            let show = self.show_state.read();
            let timeline = show
                .timelines
                .iter()
                .find(|t| t.id == timeline_id)
                .ok_or_else(|| format!("timeline '{timeline_id}' not found"))?;
            let profile_id = timeline
                .auto_settings
                .as_ref()
                .and_then(|s| s.profile_id.as_deref());
            let profile = resolve_energy_profile_for_id(&show, cell_count, &cached, profile_id);
            taktlight_engine::show::auto_timeline::generate_auto_timeline(
                &taktlight_engine::show::auto_timeline::AutoTimelineInput {
                    show: &show,
                    timeline_id,
                    analysis: &analysis,
                    audio_clip_start_sec,
                    profile: &profile,
                    compiled_fixtures: &plan.fixtures,
                    cell_count,
                },
            )
            .map_err(|e| e.to_string())?
        };

        let track_count = output.report.tracks_created.len() + output.report.tracks_updated.len();
        let toast = format!(
            "Auto Timeline: {} clips on {} tracks",
            output.report.clips_created, track_count
        );
        let snapshot = self.execute_show_command(
            ShowCommand::Batch {
                label: "Auto Timeline".into(),
                commands: output.commands,
            },
            Some(toast),
            false,
        )?;
        Ok(AutoTimelineResultDto {
            snapshot,
            report: output.report,
        })
    }
}

#[tauri::command]
fn subscribe_frames(
    state: State<'_, AppState>,
    channel: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    let my_gen = state.stream_generation.fetch_add(1, Ordering::AcqRel) + 1;
    let stream_gen = Arc::clone(&state.stream_generation);
    let gate = state.credit_gate.clone();
    let mut rx = state.frame_rx.clone();
    gate.grant_credit();

    tauri::async_runtime::spawn(async move {
        while stream_gen.load(Ordering::Acquire) == my_gen {
            let Some(frame_bytes) = gate.wait_for_frame(&mut rx).await else {
                break;
            };
            if stream_gen.load(Ordering::Acquire) != my_gen {
                gate.grant_credit();
                break;
            }
            if channel.send(InvokeResponseBody::Raw(frame_bytes)).is_err() {
                gate.grant_credit();
                break;
            }
        }
    });

    Ok(())
}

#[tauri::command]
fn ack_frame(state: State<'_, AppState>) {
    state.credit_gate.grant_credit();
}

#[tauri::command]
fn set_channel_park(
    state: State<'_, AppState>,
    universe: u16,
    channel: u16,
    value: Option<u8>,
) -> Result<(), String> {
    state
        .update_runtime(|rt| rt.set_park(universe, channel, value))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_all_parked_channels(state: State<'_, AppState>, universe: Option<u16>) {
    state.update_runtime(|rt| rt.clear_parked(universe));
}

#[tauri::command]
fn set_blackout(state: State<'_, AppState>, active: bool) {
    state.update_runtime(|rt| rt.set_blackout(active));
}

#[tauri::command]
fn set_grand_master(state: State<'_, AppState>, value: f32) {
    state.update_runtime(|rt| rt.set_grand_master(value));
}

#[tauri::command]
fn get_engine_snapshot(state: State<'_, AppState>) -> EngineSnapshotDto {
    state.snapshot()
}

#[tauri::command]
fn set_network_adapter(
    state: State<'_, AppState>,
    selection: AdapterSelection,
) -> Result<EngineSnapshotDto, String> {
    {
        let mut guard = state.adapter_selection.write();
        *guard = selection.clone();
    }
    if let Some(handle) = state.engine_handle.lock().as_ref() {
        handle.set_adapter(selection)?;
    }
    let _ = state.cached_ipv4_interfaces(true);
    Ok(state.snapshot())
}

#[tauri::command]
fn set_output_enabled_command(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<EngineSnapshotDto, String> {
    Ok(state.set_output_enabled(enabled))
}

#[tauri::command]
fn configure_universe_command(
    state: State<'_, AppState>,
    config: UniverseConfig,
) -> Result<ShowSnapshotDto, String> {
    state.configure_universe(config)
}

#[tauri::command]
fn list_usb_dmx_devices(state: State<'_, AppState>) -> Vec<UsbDmxDeviceInfo> {
    state.list_usb_dmx_devices()
}

#[tauri::command]
fn set_preferred_usb_dmx_device(
    state: State<'_, AppState>,
    serial: Option<String>,
    port: Option<String>,
) -> EngineSnapshotDto {
    state.set_preferred_usb_dmx_device(serial, port)
}

#[tauri::command]
fn rename_scene_bank_command(
    state: State<'_, AppState>,
    old_name: String,
    new_name: String,
) -> Result<ShowSnapshotDto, String> {
    state.rename_scene_bank(&old_name, &new_name)
}

#[tauri::command]
fn list_fixtures(state: State<'_, AppState>) -> Vec<FixtureSummary> {
    state.fixture_library.read().list_summaries()
}

#[tauri::command]
fn get_fixture_detail(state: State<'_, AppState>, id: String) -> Result<FixtureDetail, String> {
    state.get_fixture_profile(&id)
}

#[tauri::command]
fn search_fixture_database_command(
    state: State<'_, AppState>,
    query: CatalogSearchQuery,
) -> CatalogSearchResult {
    state.search_fixture_database(&query)
}

#[tauri::command]
fn clone_fixture_from_database_command(
    state: State<'_, AppState>,
    source_id: String,
    slug_override: Option<String>,
    new_name: Option<String>,
) -> Result<FixtureDetail, String> {
    state.clone_fixture_from_database(&source_id, slug_override.as_deref(), new_name.as_deref())
}

#[tauri::command]
fn import_fixture_file_command(
    state: State<'_, AppState>,
    file_name: String,
    bytes: Vec<u8>,
    slug_override: Option<String>,
) -> Result<ImportedFixtureDto, String> {
    state.import_fixture_bytes(&file_name, &bytes, slug_override.as_deref())
}

#[tauri::command]
fn import_fixture_from_path_command(
    state: State<'_, AppState>,
    path: String,
    slug_override: Option<String>,
) -> Result<ImportedFixtureDto, String> {
    state.import_fixture_path(Path::new(&path), slug_override.as_deref())
}

#[tauri::command]
fn list_creator_templates_command() -> Vec<CreatorTemplateInfo> {
    list_creator_templates()
}

#[tauri::command]
fn get_creator_template_spec_command(template_id: String) -> FixtureCreatorSpec {
    creator_template_spec(&template_id)
}

#[tauri::command]
fn parse_fixture_creator_spec_command(
    state: State<'_, AppState>,
    id_or_json: String,
) -> Result<FixtureCreatorSpec, String> {
    state.parse_fixture_creator_spec(&id_or_json)
}

#[tauri::command]
fn compile_fixture_creator_spec_command(spec: FixtureCreatorSpec) -> CompiledCreatorFixture {
    AppState::compile_fixture_creator_spec(&spec)
}

#[tauri::command]
fn save_fixture_creator_spec_command(
    state: State<'_, AppState>,
    slug: String,
    spec: FixtureCreatorSpec,
) -> Result<FixtureDetail, Vec<SchemaValidationIssue>> {
    state.save_fixture_creator_spec(&slug, &spec)
}

#[tauri::command]
fn validate_fixture_json(raw_json: String) -> FixtureValidationResult {
    AppState::validate_fixture(&raw_json)
}

#[tauri::command]
fn save_user_fixture(
    state: State<'_, AppState>,
    slug: String,
    raw_json: String,
) -> Result<FixtureDetail, Vec<SchemaValidationIssue>> {
    state.save_fixture(&slug, &raw_json)
}

#[tauri::command]
fn delete_user_fixture(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.delete_user_fixture(&id)
}

#[tauri::command]
fn get_show_snapshot(state: State<'_, AppState>) -> ShowSnapshotDto {
    state.build_show_snapshot(None, false)
}

#[tauri::command]
fn patch_fixtures_command(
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
fn move_fixture_patch_command(
    state: State<'_, AppState>,
    fixture_id: String,
    universe: u16,
    address: u16,
    rollover_split: bool,
) -> Result<ShowSnapshotDto, String> {
    state.move_fixture_patch(&fixture_id, universe, address, rollover_split)
}

#[tauri::command]
fn change_fixture_mode_command(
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
fn batch_unpatch_fixtures_command(
    state: State<'_, AppState>,
    fixture_ids: Vec<String>,
) -> Result<ShowSnapshotDto, String> {
    state.batch_unpatch_fixtures(&fixture_ids)
}

#[tauri::command]
fn batch_update_fixture_roles_command(
    state: State<'_, AppState>,
    fixture_ids: Vec<String>,
    role: Option<FixtureRole>,
) -> Result<ShowSnapshotDto, String> {
    state.batch_update_fixture_roles(&fixture_ids, role)
}

#[tauri::command]
fn batch_update_fixture_calibration_command(
    state: State<'_, AppState>,
    fixture_ids: Vec<String>,
    calibration: FixtureCalibration,
) -> Result<ShowSnapshotDto, String> {
    state.batch_update_fixture_calibration(&fixture_ids, calibration)
}

#[tauri::command]
fn unpatch_fixture_command(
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
fn rename_fixture_command(
    state: State<'_, AppState>,
    fixture_id: String,
    name: String,
) -> Result<ShowSnapshotDto, String> {
    state.rename_fixture(&fixture_id, &name)
}

#[tauri::command]
fn batch_update_fixture_grid_pos_command(
    state: State<'_, AppState>,
    updates: Vec<(String, GridPos)>,
) -> Result<ShowSnapshotDto, String> {
    state.batch_update_fixture_grid_pos(updates)
}

#[tauri::command]
fn update_fixture_grid_pos_command(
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
fn update_fixture_calibration_command(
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
fn update_fixture_role_command(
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
fn auto_detect_fixture_roles_command(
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
        Some(format!("Auto-detected Auto-Pilot categories for {count} fixture(s)")),
        false,
    )
}

#[tauri::command]
fn set_rollover_enabled_command(state: State<'_, AppState>, enabled: bool) -> ShowSnapshotDto {
    state.rollover_enabled.store(enabled, Ordering::Release);
    state.build_show_snapshot(None, false)
}

#[tauri::command]
fn mark_universe_reviewed_command(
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
fn undo_command(state: State<'_, AppState>) -> Result<ShowSnapshotDto, String> {
    state.undo()
}

#[tauri::command]
fn redo_command(state: State<'_, AppState>) -> Result<ShowSnapshotDto, String> {
    state.redo()
}

#[tauri::command]
fn export_show_xml_command(state: State<'_, AppState>) -> Result<String, String> {
    state.export_show_xml_with_embedded()
}

#[cfg(any(debug_assertions, test))]
#[derive(Debug, Clone, PartialEq, Eq)]
enum DebugDialogOverride {
    Path(PathBuf),
    Cancel,
}

#[cfg(any(debug_assertions, test))]
fn pop_dialog_queue_file(queue_file: &std::path::Path) -> Option<DebugDialogOverride> {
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
fn take_debug_dialog_override() -> Option<DebugDialogOverride> {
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

async fn run_file_dialog<F>(dialog_fn: F, error_context: &str) -> Result<Option<PathBuf>, String>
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
async fn export_show_bundle_command(
    state: State<'_, AppState>,
    suggested_name: String,
) -> Result<Option<BundleExportResponseDto>, String> {
    let base_name = if suggested_name.trim().is_empty() {
        "taktlight_show.takt.zip".to_string()
    } else if suggested_name.ends_with(".takt.zip") {
        suggested_name
    } else {
        format!("{}.takt.zip", suggested_name.trim_end_matches(".takt.xml").trim_end_matches(".zip"))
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
async fn import_show_bundle_command(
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
fn export_show_bundle_path_command(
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
fn import_show_bundle_path_command(
    state: State<'_, AppState>,
    path: String,
) -> Result<BundleImportResponseDto, String> {
    let target = PathBuf::from(path.trim());
    state.import_show_bundle_from_path(&target, None)
}

#[tauri::command]
fn import_missing_fixture_json_command(
    state: State<'_, AppState>,
    profile_id: String,
    raw_json: String,
) -> Result<ShowSnapshotDto, String> {
    state.import_missing_fixture_json(&profile_id, &raw_json)
}

#[tauri::command]
fn remap_missing_fixture_command(
    state: State<'_, AppState>,
    old_profile: String,
    old_mode: String,
    new_profile: String,
    new_mode: String,
) -> Result<ShowSnapshotDto, String> {
    state.remap_missing_fixture(&old_profile, &old_mode, &new_profile, &new_mode)
}

#[tauri::command]
fn import_show_xml_command(
    state: State<'_, AppState>,
    xml_str: String,
) -> Result<ShowSnapshotDto, String> {
    let snapshot = state.import_show_xml(&xml_str)?;
    *state.current_project_path.lock() = None;
    Ok(snapshot)
}

#[tauri::command]
async fn open_project_file_command(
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
async fn open_project_path_command(
    state: State<'_, AppState>,
    path: String,
) -> Result<ShowSnapshotDto, String> {
    state.open_project_path(std::path::Path::new(&path))
}

#[tauri::command]
fn new_project_command(state: State<'_, AppState>) -> ShowSnapshotDto {
    state.new_project()
}

#[tauri::command]
fn get_recent_projects_command(state: State<'_, AppState>) -> Vec<String> {
    state.get_recent_projects()
}

#[tauri::command]
async fn save_project_file_command(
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
    std::fs::write(&target_path, xml)
        .map_err(|e| format!("Failed to write project file '{}': {e}", target_path.display()))?;
    *state.current_project_path.lock() = Some(target_path.clone());
    state.on_project_saved(&target_path);
    state.record_recent_project(&target_path);
    Ok(true)
}

#[tauri::command]
async fn save_project_as_command(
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
    std::fs::write(&target_path, xml)
        .map_err(|e| format!("Failed to write project file '{}': {e}", target_path.display()))?;
    *state.current_project_path.lock() = Some(target_path.clone());
    state.on_project_saved(&target_path);
    state.record_recent_project(&target_path);
    Ok(true)
}

#[tauri::command]
fn set_bank_color_command(
    state: State<'_, AppState>,
    bank_name: String,
    color: Option<String>,
) -> ShowSnapshotDto {
    state.set_bank_color(&bank_name, color)
}

#[tauri::command]
fn set_bank_energy_tier_command(
    state: State<'_, AppState>,
    bank_name: String,
    tier: Option<EnergyTier>,
) -> ShowSnapshotDto {
    state.set_bank_energy_tier(&bank_name, tier)
}

#[tauri::command]
fn set_bank_autopilot_role_command(
    state: State<'_, AppState>,
    bank_name: String,
    role: Option<String>,
) -> ShowSnapshotDto {
    state.set_bank_autopilot_role(&bank_name, role)
}

#[tauri::command]
fn upsert_color_palette_command(
    state: State<'_, AppState>,
    palette: ColorPaletteDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_color_palette(palette)
}

#[tauri::command]
fn delete_color_palette_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_color_palette(&id)
}

#[tauri::command]
fn upsert_dimmer_palette_command(
    state: State<'_, AppState>,
    palette: DimmerPaletteDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_dimmer_palette(palette)
}

#[tauri::command]
fn delete_dimmer_palette_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_dimmer_palette(&id)
}

#[tauri::command]
fn upsert_position_palette_command(
    state: State<'_, AppState>,
    palette: PositionPaletteDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_position_palette(palette)
}

#[tauri::command]
fn delete_position_palette_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_position_palette(&id)
}

#[tauri::command]
fn upsert_beam_palette_command(
    state: State<'_, AppState>,
    palette: BeamPaletteDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_beam_palette(palette)
}

#[tauri::command]
fn delete_beam_palette_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_beam_palette(&id)
}

#[tauri::command]
fn update_fixture_stage_bounds_command(
    state: State<'_, AppState>,
    fixture_id: String,
    stage_bounds: StageBounds,
    coalesce_key: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    state.update_fixture_stage_bounds(&fixture_id, stage_bounds, coalesce_key)
}

#[tauri::command]
fn set_live_position_override_command(
    state: State<'_, AppState>,
    target: String,
    pan: f32,
    tilt: f32,
) -> EngineSnapshotDto {
    state.set_live_position_override(target, pan, tilt)
}

#[tauri::command]
fn clear_live_position_override_command(
    state: State<'_, AppState>,
    target: Option<String>,
) -> EngineSnapshotDto {
    state.clear_live_position_override(target)
}

#[tauri::command]
fn set_live_beam_override_command(
    state: State<'_, AppState>,
    target: String,
    beam: LiveBeamOverride,
) -> EngineSnapshotDto {
    state.set_live_beam_override(target, beam)
}

#[tauri::command]
fn clear_live_beam_override_command(
    state: State<'_, AppState>,
    target: Option<String>,
) -> EngineSnapshotDto {
    state.clear_live_beam_override(target)
}

#[tauri::command]
fn rdm_discover_command(
    state: State<'_, AppState>,
    net: Option<u8>,
    addresses: Option<Vec<u8>>,
    target_ip: Option<String>,
) -> Result<EngineSnapshotDto, String> {
    state.rdm_discover(net, addresses, target_ip)
}

#[tauri::command]
fn rdm_set_dmx_address_command(
    state: State<'_, AppState>,
    uid: String,
    dmx_address: u16,
) -> Result<EngineSnapshotDto, String> {
    state.rdm_set_dmx_address(&uid, dmx_address)
}

#[tauri::command]
fn rdm_set_personality_command(
    state: State<'_, AppState>,
    uid: String,
    personality: u8,
) -> Result<EngineSnapshotDto, String> {
    state.rdm_set_personality(&uid, personality)
}

#[tauri::command]
fn rdm_set_identify_command(
    state: State<'_, AppState>,
    uid: String,
    identify: bool,
) -> Result<EngineSnapshotDto, String> {
    state.rdm_set_identify(&uid, identify)
}

#[tauri::command]
fn upsert_group_command(
    state: State<'_, AppState>,
    group: FixtureGroupDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_group(group)
}

#[tauri::command]
fn delete_group_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_group(&id)
}

#[tauri::command]
fn set_live_layers_command(
    state: State<'_, AppState>,
    layers: Vec<SmartControlLayer>,
) -> EngineSnapshotDto {
    state.update_runtime(|rt| rt.set_live_layers(layers));
    state.snapshot()
}

#[tauri::command]
fn upsert_fx_block_command(
    state: State<'_, AppState>,
    block: FxBlockDef,
    coalesce_key: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_fx_block_with_coalesce(block, coalesce_key)
}

#[tauri::command]
fn delete_fx_block_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_fx_block(&id)
}

#[tauri::command]
fn upsert_scene_command(
    state: State<'_, AppState>,
    scene: SceneDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_scene(scene)
}

#[tauri::command]
fn delete_scene_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_scene(&id)
}

#[tauri::command]
fn trigger_scene_command(
    state: State<'_, AppState>,
    scene_id: String,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.trigger_scene(&scene_id, t_sec)
}

#[tauri::command]
fn release_scene_command(
    state: State<'_, AppState>,
    scene_id: String,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.release_scene(&scene_id, t_sec)
}

#[tauri::command]
fn release_all_scenes_command(
    state: State<'_, AppState>,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.release_all_scenes(t_sec)
}

#[tauri::command]
fn set_live_bpm_command(
    state: State<'_, AppState>,
    bpm: f32,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.set_live_bpm(bpm, t_sec)
}

#[tauri::command]
fn tap_tempo_command(state: State<'_, AppState>, t_sec: Option<f64>) -> EngineSnapshotDto {
    state.tap_tempo(t_sec)
}

#[tauri::command]
fn set_tap_sync_mode_command(
    state: State<'_, AppState>,
    mode: TapSyncMode,
) -> EngineSnapshotDto {
    state.set_tap_sync_mode(mode)
}

#[tauri::command]
fn sync_tap_command(state: State<'_, AppState>, t_sec: Option<f64>) -> EngineSnapshotDto {
    state.sync_tap(t_sec)
}

#[tauri::command]
fn set_speed_multiplier_command(
    state: State<'_, AppState>,
    multiplier: f32,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.set_speed_multiplier(multiplier, t_sec)
}

#[tauri::command]
fn set_speed_frozen_command(
    state: State<'_, AppState>,
    frozen: bool,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.set_speed_frozen(frozen, t_sec)
}

#[tauri::command]
fn set_flash_strobe_command(state: State<'_, AppState>, active: bool) -> EngineSnapshotDto {
    state.set_flash_strobe(active)
}

#[tauri::command]
fn set_group_dimmer_override_command(
    state: State<'_, AppState>,
    group_id: String,
    value: Option<f32>,
) -> EngineSnapshotDto {
    state.set_group_dimmer_override(group_id, value)
}

#[tauri::command]
fn list_midi_ports_command(state: State<'_, AppState>) -> MidiDeviceStatus {
    state.midi_status_snapshot(true)
}

#[tauri::command]
fn connect_midi_input_command(
    state: State<'_, AppState>,
    port_name: Option<String>,
) -> Result<EngineSnapshotDto, String> {
    state.connect_midi_input(port_name)
}

#[tauri::command]
fn connect_midi_output_command(
    state: State<'_, AppState>,
    port_name: Option<String>,
) -> Result<EngineSnapshotDto, String> {
    state.connect_midi_output(port_name)
}

#[tauri::command]
fn set_midi_learn_target_command(
    state: State<'_, AppState>,
    target: Option<MidiTarget>,
) -> EngineSnapshotDto {
    state.set_midi_learn_target(target)
}

#[tauri::command]
fn upsert_midi_binding_command(
    state: State<'_, AppState>,
    binding: MidiBindingDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_midi_binding(binding)
}

#[tauri::command]
fn delete_midi_binding_command(
    state: State<'_, AppState>,
    binding_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_midi_binding(&binding_id)
}

#[tauri::command]
fn simulate_midi_event_command(
    state: State<'_, AppState>,
    event: MidiEvent,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.process_midi_event(event, t_sec)
}

#[tauri::command]
fn list_midi_presets_command(state: State<'_, AppState>) -> Vec<MidiControllerPresetInfo> {
    state.list_midi_presets()
}

#[tauri::command]
fn apply_midi_preset_command(
    state: State<'_, AppState>,
    preset_id: MidiControllerPresetId,
    replace_existing: Option<bool>,
) -> Result<ShowSnapshotDto, String> {
    state.apply_midi_preset(preset_id, replace_existing.unwrap_or(true))
}

#[tauri::command]
fn set_midi_bank_command(state: State<'_, AppState>, bank: u8) -> EngineSnapshotDto {
    state.set_midi_bank(bank)
}

#[tauri::command]
fn set_midi_soft_takeover_command(state: State<'_, AppState>, enabled: bool) -> EngineSnapshotDto {
    state.set_midi_soft_takeover(enabled)
}

#[tauri::command]
fn upsert_hazer_lane_command(
    state: State<'_, AppState>,
    lane: HazerLaneDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_hazer_lane(lane)
}

#[tauri::command]
fn delete_hazer_lane_command(
    state: State<'_, AppState>,
    lane_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_hazer_lane(&lane_id)
}

#[tauri::command]
fn set_hazer_armed_command(
    state: State<'_, AppState>,
    lane_id: String,
    armed: bool,
) -> EngineSnapshotDto {
    state.set_hazer_armed(&lane_id, armed)
}

#[tauri::command]
fn set_hazer_levels_command(
    state: State<'_, AppState>,
    lane_id: String,
    output_level: Option<f32>,
    fan_level: Option<f32>,
) -> EngineSnapshotDto {
    state.set_hazer_levels(&lane_id, output_level, fan_level)
}

#[tauri::command]
fn trigger_hazer_burst_command(
    state: State<'_, AppState>,
    lane_id: String,
    duration_sec: Option<f32>,
    level: Option<f32>,
) -> Result<EngineSnapshotDto, String> {
    state.trigger_hazer_burst(&lane_id, duration_sec, level)
}

#[tauri::command]
fn stop_hazer_burst_command(state: State<'_, AppState>, lane_id: String) -> EngineSnapshotDto {
    state.stop_hazer_burst(&lane_id)
}

#[tauri::command]
fn disarm_all_hazers_command(state: State<'_, AppState>) -> EngineSnapshotDto {
    state.disarm_all_hazers()
}

#[tauri::command]
fn list_audio_input_devices_command() -> Vec<AudioInputDeviceInfo> {
    list_audio_input_devices()
}

#[tauri::command]
fn configure_live_audio_command(
    state: State<'_, AppState>,
    config: LiveAudioConfig,
) -> Result<EngineSnapshotDto, String> {
    state.configure_live_audio(config)
}

#[tauri::command]
fn upsert_energy_profile_command(
    state: State<'_, AppState>,
    profile: EnergyProfileDef,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_energy_profile(profile)
}

#[tauri::command]
fn delete_energy_profile_command(
    state: State<'_, AppState>,
    profile_id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_energy_profile(&profile_id)
}

#[tauri::command]
fn configure_energy_autopilot_command(
    state: State<'_, AppState>,
    config: EnergyAutoPilotConfig,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.configure_energy_autopilot(config, t_sec)
}

#[tauri::command]
fn trigger_autopilot_next_command(
    state: State<'_, AppState>,
    kind: AutoPilotNextKind,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.trigger_autopilot_next(kind, t_sec)
}

#[tauri::command]
fn promote_autopilot_scene_command(
    state: State<'_, AppState>,
    scene_id: String,
    t_sec: Option<f64>,
) -> Result<EngineSnapshotDto, String> {
    state.promote_autopilot_scene(&scene_id, t_sec)
}

#[tauri::command]
fn set_live_fade_override_command(
    state: State<'_, AppState>,
    fade_sec: Option<f32>,
) -> EngineSnapshotDto {
    state.set_live_fade_override(fade_sec)
}

#[tauri::command]
fn set_quick_color_override_command(
    state: State<'_, AppState>,
    hex: Option<String>,
) -> EngineSnapshotDto {
    state.set_quick_color_override(hex)
}

#[tauri::command]
fn set_external_sync_source_command(
    state: State<'_, AppState>,
    source: ExternalSyncSource,
) -> Result<EngineSnapshotDto, String> {
    state.set_external_sync_source(source)
}

#[tauri::command]
fn upsert_timeline_command(
    state: State<'_, AppState>,
    timeline: TimelineDef,
    coalesce_key: Option<String>,
) -> Result<ShowSnapshotDto, String> {
    state.upsert_timeline(timeline, coalesce_key)
}

#[tauri::command]
fn delete_timeline_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ShowSnapshotDto, String> {
    state.delete_timeline(&id)
}

#[tauri::command]
fn set_timeline_transport_command(
    state: State<'_, AppState>,
    timeline_id: Option<String>,
    playing: bool,
    playhead_sec: Option<f64>,
    t_sec: Option<f64>,
) -> EngineSnapshotDto {
    state.set_timeline_transport(timeline_id, playing, playhead_sec, t_sec)
}

#[tauri::command]
fn set_latency_offset_ms_command(
    state: State<'_, AppState>,
    offset_ms: f64,
) -> EngineSnapshotDto {
    state.set_latency_offset_ms(offset_ms)
}

#[tauri::command]
fn analyze_audio_command(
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
async fn analyze_track_energy_command(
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
        return Err(format!("invalid sample rate {sample_rate}: must be >= 8000"));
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
fn detect_auto_zones_command(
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
async fn analyze_track_energy_file_command(
    state: State<'_, AppState>,
    path: String,
    transient_sensitivity: Option<f32>,
) -> Result<taktlight_engine::audio::track_energy::TrackEnergyAnalysis, String> {
    let sens = transient_sensitivity.unwrap_or(0.65).clamp(0.0, 1.0);
    let bytes = tokio::task::spawn_blocking(move || std::fs::read(&path).map_err(|e| format!("failed to read audio file '{path}': {e}")))
        .await
        .map_err(|e| format!("audio read task failed: {e}"))??;
    let (mono_pcm, sample_rate) = tokio::task::spawn_blocking(move || decode_mono_pcm_symphonia(&bytes))
        .await
        .map_err(|e| format!("audio decode task failed: {e}"))??;
    state.analyze_track_energy(mono_pcm, sample_rate, sens)
}

#[tauri::command]
fn generate_auto_timeline_command(
    state: State<'_, AppState>,
    timeline_id: String,
    cache_key: String,
    audio_clip_start_sec: f64,
) -> Result<AutoTimelineResultDto, String> {
    state.generate_auto_timeline(&timeline_id, &cache_key, audio_clip_start_sec)
}

#[tauri::command]
fn resolve_split_fixtures_command(state: State<'_, AppState>) -> Result<ShowSnapshotDto, String> {
    state.resolve_split_fixtures()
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

fn collect_files_recursive(dir: &std::path::Path, depth: usize, out: &mut Vec<PathBuf>) {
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

fn normalize_display_path(p: &std::path::Path) -> String {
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
async fn pick_audio_file_command(title: Option<String>) -> Result<Option<String>, String> {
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
async fn pick_audio_folder_command(title: Option<String>) -> Result<Option<String>, String> {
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
fn read_audio_file_bytes_command(path: String) -> Result<AudioFileBytesDto, String> {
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
fn resolve_audio_in_folder_command(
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
fn file_uri_to_path(uri: &str) -> Result<PathBuf, String> {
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
fn resolve_audio_file_uri_command(uri: String) -> Result<String, String> {
    let p = file_uri_to_path(&uri)?;
    if !p.is_file() {
        return Err(format!("Audio file not found: {}", p.display()));
    }
    Ok(normalize_display_path(&p))
}

#[tauri::command]
fn read_audio_file_raw_command(path: String) -> Result<IpcResponse, String> {
    let p = PathBuf::from(path.trim());
    if !p.is_file() {
        return Err(format!("Audio file not found: {}", p.display()));
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("Failed to read audio file: {e}"))?;
    Ok(IpcResponse::new(bytes))
}

#[tauri::command]
fn set_identified_fixture_command(
    state: State<'_, AppState>,
    fixture_id: Option<String>,
) -> EngineSnapshotDto {
    state.set_identified_fixture(fixture_id)
}

#[tauri::command]
fn publish_audio_clock_snapshot_command(
    state: State<'_, AppState>,
    samples_played: Option<u64>,
    sample_rate: Option<u32>,
    buffer_duration_ms: Option<f64>,
    is_playing: bool,
) {
    state.publish_audio_clock_snapshot(samples_played, sample_rate, buffer_duration_ms, is_playing);
}

#[tauri::command]
fn set_autosave_enabled_command(state: State<'_, AppState>, enabled: bool) -> bool {
    state.set_autosave_enabled(enabled)
}

#[tauri::command]
fn check_autosave_recovery_command(state: State<'_, AppState>) -> bool {
    state.check_startup_autosave_recovery()
}

#[tauri::command]
fn recover_autosave_command(state: State<'_, AppState>) -> Result<ShowSnapshotDto, String> {
    state.recover_autosave()
}

#[tauri::command]
fn discard_autosave_command(state: State<'_, AppState>) -> Result<(), String> {
    state.discard_autosave()
}

#[tauri::command]
fn set_key_binding_command(
    state: State<'_, AppState>,
    target_id: String,
    key: Option<String>,
) -> ShowSnapshotDto {
    state.set_key_binding(&target_id, key)
}

#[tauri::command]
fn set_group_mixer_strip_command(
    state: State<'_, AppState>,
    group_id: String,
    strip: Option<GroupMixerStripDef>,
) -> ShowSnapshotDto {
    state.set_group_mixer_strip(&group_id, strip)
}

#[tauri::command]
fn log_frontend_error(level: String, message: String) {
    let normalized = match level.to_ascii_uppercase().as_str() {
        "INFO" => "INFO",
        "WARN" | "WARNING" => "WARN",
        _ => "ERROR",
    };
    logging::write_log(normalized, &format!("[UI] {message}"));
}

#[tauri::command]
fn get_local_api_status_command(state: State<'_, AppState>) -> LocalApiStatusDto {
    state.local_api_status()
}

#[tauri::command]
fn configure_local_api_command(
    state: State<'_, AppState>,
    config: LocalApiConfigDto,
) -> Result<LocalApiStatusDto, String> {
    state.configure_local_api(config)
}

#[tauri::command]
fn get_mcp_client_configs_command(state: State<'_, AppState>) -> McpClientConfigsBundleDto {
    let status = state.local_api_status();
    build_mcp_client_configs(status.port, status.auth_required)
}

#[tauri::command]
fn close_splashscreen(app: tauri::AppHandle) {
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
        return Err(format!(
            "Disallowed documentation URL origin: '{trimmed}'"
        ));
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
fn open_docs_url(url: String) -> Result<(), String> {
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
struct NativeFileDropPayload {
    paths: Vec<String>,
    x: f64,
    y: f64,
}

/// Converts a `file://` URI (e.g. from GTK `SelectionData::uris()`) into a local path string.
#[allow(dead_code)]
fn parse_file_uri_to_path(uri: &str) -> Option<String> {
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(app_data) = resolve_app_data_dir() {
        logging::init_logging(app_data.join("logs"));
    }
    let app_state = AppState::new(true);
    app_state.seed_default_studio_show();

    let app = tauri::Builder::default()
        .manage(app_state)
        .setup(|app| {
            // Only fall back to Tauri's app_config_dir when resolve_app_data_dir() could not resolve one,
            // keeping fixtures/, recent_projects.txt, and untitled autosaves unified in one folder.
            if let Some(state) = app.try_state::<AppState>() {
                let needs_fallback = state.recent_projects_file.lock().is_none();
                if needs_fallback {
                    if let Ok(config_dir) = app.path().app_config_dir() {
                        let recent_file = config_dir.join("recent_projects.txt");
                        let loaded = load_recent_projects_from_file(&recent_file);
                        if !loaded.is_empty() {
                            *state.recent_projects.lock() = loaded;
                        }
                        *state.recent_projects_file.lock() = Some(recent_file);
                        *state.fallback_autosave_path.lock() =
                            Some(config_dir.join("untitled.takt.xml"));
                    }
                }
            }
            if let Some(state) = app.try_state::<AppState>() {
                let mut rx = state.api_events_tx.subscribe();
                let ev_handle = app.handle().clone();
                std::thread::Builder::new()
                    .name("taktlight-api-event-bridge".into())
                    .spawn(move || loop {
                        match rx.blocking_recv() {
                            Ok(ev) => {
                                let _ = ev_handle.emit("taktlight:api-event", &ev);
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                                let _ = ev_handle.emit(
                                    "taktlight:api-event",
                                    &api::schemas::ApiEvent::runtime_updated("lagged"),
                                );
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                        }
                    })
                    .ok();
            }
            let autosave_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("taktlight-autosave".into())
                .spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    if let Some(state) = autosave_handle.try_state::<AppState>() {
                        state.autosave_tick();
                    }
                })
                .ok();
            #[cfg(target_os = "linux")]
            if let Some(main_win) = app.get_webview_window("main") {
                let drop_handle = app.handle().clone();
                let _ = main_win.with_webview(move |webview| {
                    use gtk::prelude::WidgetExt;
                    let widget = webview.inner();
                    widget.connect_drag_data_received(move |_w, _ctx, x, y, data, _info, _time| {
                        let paths: Vec<String> = data
                            .uris()
                            .into_iter()
                            .filter_map(|uri| parse_file_uri_to_path(uri.as_str()))
                            .collect();
                        if !paths.is_empty() {
                            let _ = drop_handle.emit(
                                "taktlight://native-file-drop",
                                NativeFileDropPayload {
                                    paths,
                                    x: x as f64,
                                    y: y as f64,
                                },
                            );
                        }
                    });
                });
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(6));
                if let Some(splash) = handle.get_webview_window("splashscreen") {
                    let _ = splash.close();
                }
                if let Some(main) = handle.get_webview_window("main") {
                    let _ = main.show();
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            subscribe_frames,
            ack_frame,
            set_channel_park,
            clear_all_parked_channels,
            set_blackout,
            set_grand_master,
            get_engine_snapshot,
            set_network_adapter,
            set_output_enabled_command,
            configure_universe_command,
            list_usb_dmx_devices,
            set_preferred_usb_dmx_device,
            rename_scene_bank_command,
            list_fixtures,
            get_fixture_detail,
            search_fixture_database_command,
            clone_fixture_from_database_command,
            import_fixture_file_command,
            import_fixture_from_path_command,
            list_creator_templates_command,
            get_creator_template_spec_command,
            parse_fixture_creator_spec_command,
            compile_fixture_creator_spec_command,
            save_fixture_creator_spec_command,
            validate_fixture_json,
            save_user_fixture,
            delete_user_fixture,
            get_show_snapshot,
            patch_fixtures_command,
            move_fixture_patch_command,
            change_fixture_mode_command,
            unpatch_fixture_command,
            batch_unpatch_fixtures_command,
            batch_update_fixture_roles_command,
            batch_update_fixture_calibration_command,
            rename_fixture_command,
            batch_update_fixture_grid_pos_command,
            update_fixture_grid_pos_command,
            update_fixture_calibration_command,
            update_fixture_stage_bounds_command,
            update_fixture_role_command,
            auto_detect_fixture_roles_command,
            set_rollover_enabled_command,
            mark_universe_reviewed_command,
            undo_command,
            redo_command,
            export_show_xml_command,
            export_show_bundle_command,
            import_show_bundle_command,
            export_show_bundle_path_command,
            import_show_bundle_path_command,
            import_show_xml_command,
            import_missing_fixture_json_command,
            remap_missing_fixture_command,
            open_project_file_command,
            open_project_path_command,
            new_project_command,
            get_recent_projects_command,
            save_project_file_command,
            save_project_as_command,
            set_bank_color_command,
            set_bank_energy_tier_command,
            set_bank_autopilot_role_command,
            upsert_color_palette_command,
            delete_color_palette_command,
            upsert_dimmer_palette_command,
            delete_dimmer_palette_command,
            upsert_position_palette_command,
            delete_position_palette_command,
            upsert_beam_palette_command,
            delete_beam_palette_command,
            set_live_position_override_command,
            clear_live_position_override_command,
            set_live_beam_override_command,
            clear_live_beam_override_command,
            rdm_discover_command,
            rdm_set_dmx_address_command,
            rdm_set_personality_command,
            rdm_set_identify_command,
            upsert_group_command,
            delete_group_command,
            set_live_layers_command,
            upsert_fx_block_command,
            delete_fx_block_command,
            upsert_scene_command,
            delete_scene_command,
            trigger_scene_command,
            release_scene_command,
            release_all_scenes_command,
            set_live_bpm_command,
            tap_tempo_command,
            set_tap_sync_mode_command,
            sync_tap_command,
            set_speed_multiplier_command,
            set_speed_frozen_command,
            set_flash_strobe_command,
            set_group_dimmer_override_command,
            list_midi_ports_command,
            connect_midi_input_command,
            connect_midi_output_command,
            set_midi_learn_target_command,
            upsert_midi_binding_command,
            delete_midi_binding_command,
            simulate_midi_event_command,
            list_midi_presets_command,
            apply_midi_preset_command,
            set_midi_bank_command,
            set_midi_soft_takeover_command,
            upsert_hazer_lane_command,
            delete_hazer_lane_command,
            set_hazer_armed_command,
            set_hazer_levels_command,
            trigger_hazer_burst_command,
            stop_hazer_burst_command,
            disarm_all_hazers_command,
            list_audio_input_devices_command,
            configure_live_audio_command,
            upsert_energy_profile_command,
            delete_energy_profile_command,
            configure_energy_autopilot_command,
            trigger_autopilot_next_command,
            promote_autopilot_scene_command,
            set_live_fade_override_command,
            set_quick_color_override_command,
            set_external_sync_source_command,
            upsert_timeline_command,
            delete_timeline_command,
            set_timeline_transport_command,
            set_latency_offset_ms_command,
            analyze_audio_command,
            analyze_track_energy_command,
            analyze_track_energy_file_command,
            detect_auto_zones_command,
            generate_auto_timeline_command,
            resolve_split_fixtures_command,
            pick_audio_file_command,
            pick_audio_folder_command,
            read_audio_file_bytes_command,
            read_audio_file_raw_command,
            resolve_audio_file_uri_command,
            resolve_audio_in_folder_command,
            set_identified_fixture_command,
            publish_audio_clock_snapshot_command,
            set_autosave_enabled_command,
            check_autosave_recovery_command,
            recover_autosave_command,
            discard_autosave_command,
            set_key_binding_command,
            set_group_mixer_strip_command,
            get_local_api_status_command,
            configure_local_api_command,
            get_mcp_client_configs_command,
            log_frontend_error,
            close_splashscreen,
            open_docs_url,
        ])
        .build(tauri::generate_context!())
        .expect("error while building TaktLight application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.api_server.lock().stop();
                state.autopilot_tick_stop.store(true, Ordering::SeqCst);
                if let Some(th) = state.autopilot_tick_handle.lock().take() {
                    let _ = th.join();
                }
                state.live_audio_capture.lock().stop();
                state.midi_manager.lock().disconnect_output();
                state.midi_manager.lock().disconnect_input();
                if let Some(handle) = state.engine_handle.lock().take() {
                    handle.shutdown();
                }
                if let Some(usb_mgr) = state.usb_dmx_manager.lock().take() {
                    usb_mgr.shutdown();
                }
            }
        }
    });
}

impl Drop for AppStateInner {
    fn drop(&mut self) {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_state_updates_runtime_controls_without_pushing_undo_or_recompiling_plan() {
        let state = AppState::new(false);
        let initial_plan_ptr = Arc::as_ptr(&state.plan.load());
        let initial_rev = state.undo_history.lock().revision();

        state
            .update_runtime(|rt| rt.set_park(1, 12, Some(220)))
            .unwrap();
        state.update_runtime(|rt| rt.set_blackout(true));
        state.update_runtime(|rt| rt.set_grand_master(0.75));

        assert_eq!(Arc::as_ptr(&state.plan.load()), initial_plan_ptr);
        assert_eq!(state.undo_history.lock().revision(), initial_rev);
        assert!(!state.undo_history.lock().can_undo());

        let snap = state.snapshot();
        assert!(snap.blackout);
        assert!((snap.grand_master - 0.75).abs() < 1e-6);
        assert_eq!(
            snap.parked_channels,
            vec![ParkedChannelDto {
                universe: 1,
                channel: 12,
                value: 220
            }]
        );
        assert_eq!(snap.universes.len(), 2);

        state.update_runtime(|rt| rt.clear_parked(None));
        assert!(state.snapshot().parked_channels.is_empty());
    }

    const TEST_TUBE_8SEG_JSON: &str = r#"{
  "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
  "name": "Test 8-Segment RGBW Tube",
  "shortName": "Test-8Px",
  "categories": ["Pixel Bar", "Color Changer"],
  "meta": {
    "authors": ["Test Suite"],
    "createDate": "2026-11-17",
    "lastModifyDate": "2026-11-18"
  },
  "matrix": {
    "pixelCount": [8, 1, 1],
    "pixelGroups": { "All": "all" }
  },
  "availableChannels": {
    "Master Dimmer": { "defaultValue": 0, "capability": { "type": "Intensity" } },
    "Strobe": {
      "defaultValue": 0,
      "capabilities": [
        { "dmxRange": [0, 7], "type": "ShutterStrobe", "shutterEffect": "Closed" },
        { "dmxRange": [8, 15], "type": "ShutterStrobe", "shutterEffect": "Open" },
        { "dmxRange": [16, 200], "type": "ShutterStrobe", "shutterEffect": "Strobe", "speedStart": "1Hz", "speedEnd": "20Hz" },
        { "dmxRange": [201, 255], "type": "ShutterStrobe", "shutterEffect": "Strobe", "randomTiming": true, "speedStart": "1Hz", "speedEnd": "20Hz" }
      ]
    },
    "Red": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Red" } },
    "Green": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Green" } },
    "Blue": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Blue" } },
    "White": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "White" } }
  },
  "templateChannels": {
    "Red $pixelKey": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Red" } },
    "Green $pixelKey": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Green" } },
    "Blue $pixelKey": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Blue" } },
    "White $pixelKey": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "White" } }
  },
  "modes": [
    {
      "name": "34ch Pixel Mode",
      "shortName": "34ch",
      "channels": [
        "Master Dimmer",
        "Strobe",
        {
          "insert": "matrixChannels",
          "repeatFor": "eachPixelABC",
          "channelOrder": "perPixel",
          "templateChannels": ["Red $pixelKey", "Green $pixelKey", "Blue $pixelKey", "White $pixelKey"]
        }
      ]
    },
    {
      "name": "6ch Basic Mode",
      "shortName": "6ch",
      "channels": ["Master Dimmer", "Strobe", "Red", "Green", "Blue", "White"]
    }
  ]
}"#;

    fn new_test_state_with_tube() -> AppState {
        let state = AppState::new(false);
        state
            .save_fixture("test_tube_8seg", TEST_TUBE_8SEG_JSON)
            .expect("register test 8-segment tube fixture");
        state
    }

    #[test]
    fn resolve_default_fixtures_dir_uses_writable_app_data_location() {
        let dir = resolve_default_fixtures_dir().expect("resolved fixtures dir");
        assert!(dir.is_absolute(), "fixtures dir must be absolute: {dir:?}");
        assert_eq!(dir.file_name().and_then(|s| s.to_str()), Some("fixtures"));

        let recent = resolve_default_recent_projects_file().expect("resolved recent projects file");
        assert_eq!(
            dir.parent(),
            recent.parent(),
            "fixtures and recent projects must share the same TaktLight app-data root"
        );
    }

    #[test]
    fn app_state_lists_validates_saves_and_deletes_ofl_fixtures() {
        let temp_dir = std::env::temp_dir().join(format!(
            "taktlight_tauri_ofl_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&temp_dir);

        let state = AppState::new_with_fixtures_dir(false, Some(temp_dir.clone()));
        assert!(temp_dir.join("user").exists());
        let summaries = state.fixture_library.read().list_summaries();
        assert_eq!(summaries.len(), 6);
        assert_eq!(summaries[0].id, "standard/rlcv3.json");

        let validation = AppState::validate_fixture(TEST_TUBE_8SEG_JSON);
        assert!(validation.valid);
        assert_eq!(validation.pixel_count, 8);
        assert_eq!(validation.expanded_modes[0].channel_count, 34);

        let bad_validation = AppState::validate_fixture("{\"name\": \"\"}");
        assert!(!bad_validation.valid);
        assert!(!bad_validation.issues.is_empty());

        let saved = state
            .save_fixture("my_custom_tube", TEST_TUBE_8SEG_JSON)
            .expect("valid user fixture saved");
        assert_eq!(saved.summary.id, "user/my_custom_tube.json");

        assert_eq!(state.fixture_library.read().list_summaries().len(), 7);
        state
            .fixture_library
            .write()
            .delete_user_fixture("user/my_custom_tube.json")
            .unwrap();
        assert_eq!(state.fixture_library.read().list_summaries().len(), 6);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn batch_update_fixture_grid_pos_moves_multiple_fixtures_in_single_undo_step() {
        let state = new_test_state_with_tube();
        let snap = state
            .patch_fixtures(
                "standard/generic_rgb_3ch.json",
                "3ch RGB",
                "RGB",
                2,
                1,
                1,
                false,
            )
            .expect("patch 2 RGB fixtures");
        assert_eq!(snap.show.patch.len(), 2);
        let id1 = snap.show.patch[0].id.clone();
        let id2 = snap.show.patch[1].id.clone();
        let orig_x1 = snap.show.patch[0].grid_pos.x;
        let orig_x2 = snap.show.patch[1].grid_pos.x;

        let moved = state
            .batch_update_fixture_grid_pos(vec![
                (id1.clone(), GridPos { x: 0.3, y: 0.5, rotation: 45.0, scale_x: 1.0, scale_y: 1.0 }),
                (id2.clone(), GridPos { x: 0.7, y: 0.5, rotation: 90.0, scale_x: 1.0, scale_y: 1.0 }),
            ])
            .expect("batch move");
        assert!((moved.show.patch[0].grid_pos.x - 0.3).abs() < 1e-5);
        assert!((moved.show.patch[1].grid_pos.x - 0.7).abs() < 1e-5);
        assert!((moved.show.patch[1].grid_pos.rotation - 90.0).abs() < 1e-5);

        // Single undo restores both fixtures atomically
        let undone = state.undo().expect("undo batch move");
        assert!((undone.show.patch[0].grid_pos.x - orig_x1).abs() < 1e-5);
        assert!((undone.show.patch[1].grid_pos.x - orig_x2).abs() < 1e-5);
    }

    #[test]
    fn app_state_patches_moves_undoes_and_recompiles_render_plan() {
        let state = new_test_state_with_tube();
        state.show_state.write().network_outputs.universes[1] = UniverseConfig::new(
            2,
            taktlight_engine::state::plan::ProtocolKind::Sacn {
                mode: taktlight_engine::state::plan::SacnOutputMode::Multicast,
                sacn_universe: 2,
                priority: 100,
            },
        );
        let snap = state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "Tube Left",
                1,
                1,
                505,
                true,
            )
            .unwrap();

        assert_eq!(snap.show.patch.len(), 1);
        assert_eq!(snap.compiled_cells.len(), 8);
        assert!(snap.cross_protocol_warning);
        assert_eq!(
            snap.toast.as_deref(),
            Some("Tube Left split: U1.505 to U1.512 + U2.001 to U2.026")
        );
        assert_eq!(state.plan.load().cell_count, 8);

        let undone = state.undo().unwrap();
        assert!(undone.show.patch.is_empty());
        assert_eq!(state.plan.load().cell_count, 0);

        let redone = state.redo().unwrap();
        assert_eq!(redone.show.patch.len(), 1);
        assert_eq!(state.plan.load().cell_count, 8);
    }

    #[test]
    fn app_state_manages_palettes_groups_and_live_layers() {
        use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
        use taktlight_engine::mixer::traits::{MergeOp, SmartLayerTrait};
        use taktlight_engine::show::spatial::OrderRule;

        let state = new_test_state_with_tube();
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "Tube 1",
                1,
                1,
                1,
                true,
            )
            .unwrap();

        let color_snap = state
            .upsert_color_palette(ColorPaletteDef {
                id: "pal_white".into(),
                name: "Studio White".into(),
                hex_start: "#FFFFFF".into(),
                hex_end: "#FFFFFF".into(),
                colors: Vec::new(),
            })
            .unwrap();
        assert_eq!(color_snap.show.color_palettes.len(), 1);
        assert_eq!(state.plan.load().color_palettes.len(), 1);

        let dim_snap = state
            .upsert_dimmer_palette(DimmerPaletteDef {
                id: "dim_full".into(),
                name: "Full".into(),
                value_start: 1.0,
                value_end: 1.0,
            })
            .unwrap();
        assert_eq!(dim_snap.show.dimmer_palettes.len(), 1);

        let grp_snap = state
            .upsert_group(FixtureGroupDef {
                id: "grp_all".into(),
                name: "All Cells".into(),
                order: OrderRule::Mirror,
                targets: vec!["fx_001:0..7".into()],
            })
            .unwrap();
        assert_eq!(grp_snap.show.groups.len(), 1);
        assert_eq!(state.plan.load().groups[0].cells.len(), 8);

        let rev_before_live = state.undo_history.lock().revision();
        let plan_ptr_before_live = Arc::as_ptr(&state.plan.load());
        state.update_runtime(|rt| {
            rt.set_live_layers(vec![
                SmartControlLayer {
                    id: "live_dim".into(),
                    name: "Live Dimmer".into(),
                    enabled: true,
                    priority: 1,
                    trigger_order: 1,
                    alpha: 1.0,
                    target: "grp_all".into(),
                    order_override: None,
                    trait_spec: SmartLayerTrait::Dimmer {
                        op: MergeOp::Htp,
                        palette_ref: Some("dim_full".into()),
                        value_start: 0.0,
                        value_end: 0.0,
                    },
                },
                SmartControlLayer {
                    id: "live_col".into(),
                    name: "Live Color".into(),
                    enabled: true,
                    priority: 1,
                    trigger_order: 2,
                    alpha: 1.0,
                    target: "grp_all".into(),
                    order_override: None,
                    trait_spec: SmartLayerTrait::Color {
                        op: MergeOp::Ltp,
                        palette_ref: Some("pal_white".into()),
                        hex_start: "#000000".into(),
                        hex_end: "#000000".into(),
                    },
                },
            ])
        });
        assert_eq!(state.undo_history.lock().revision(), rev_before_live);
        assert_eq!(Arc::as_ptr(&state.plan.load()), plan_ptr_before_live);
        assert_eq!(state.snapshot().live_layers.len(), 2);

        let plan = state.plan.load();
        let rt = state.runtime.load();
        let mut q = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut q,
        );
        // Master Dimmer untouched fallback = 255, Cell 1 White = 255
        assert_eq!(frame.universes[0].dmx[0], 255);
        assert_eq!(frame.universes[0].dmx[5], 255);

        let deleted = state.delete_color_palette("pal_white").unwrap();
        assert!(deleted.show.color_palettes.is_empty());
        let undone_del = state.undo().unwrap();
        assert_eq!(undone_del.show.color_palettes.len(), 1);
    }

    #[test]
    fn app_state_triggers_scenes_with_bank_exclusivity_and_tap_tempo() {
        use taktlight_engine::show::spatial::OrderRule;
        use taktlight_engine::show::xml::FxElementDef;

        let state = new_test_state_with_tube();
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "Tube FX",
                1,
                1,
                1,
                true,
            )
            .unwrap();
        state
            .upsert_group(FixtureGroupDef {
                id: "grp_fx".into(),
                name: "FX Group".into(),
                order: OrderRule::CenterOut,
                targets: vec!["fx_001:0..7".into()],
            })
            .unwrap();
        state
            .upsert_fx_block(FxBlockDef {
                id: "blk_wave".into(),
                name: "Wave".into(),
                target_group: Some("grp_fx".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::Curve1D {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    waveform: "sine".into(),
                    amplitude: 1.0,
                    offset: 0.0,
                    rate_beats: Some(2.0),
                    speed_hz: None,
                    rate_cycles: None,
                    phase_deg: 0.0,
                    phase_spread_deg: 360.0,
                    duty: None,
                    grayscale: false,
                    color_width: 1.0,
                    gradient: 1.0,
                    angle_deg: 0.0,
                    fx_kind_tag: None,
                    inline_colors: Vec::new(),
                    value_stops: Vec::new(),
                    palette_ref: None,
                    order: None,
                }],
            })
            .unwrap();

        state
            .upsert_scene(SceneDef {
                id: "sc_1".into(),
                name: "Scene 1".into(),
                bank: Some("main".into()),
                target_group: None,
                priority: 10,
                fade_in_sec: 0.0,
                fade_out_sec: 1.0,
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec!["blk_wave".into()],
                timeline_ref: None,
                flash_mode: false,
            })
            .unwrap();
        state
            .upsert_scene(SceneDef {
                id: "sc_2".into(),
                name: "Scene 2".into(),
                bank: Some("main".into()),
                target_group: None,
                priority: 10,
                fade_in_sec: 0.0,
                fade_out_sec: 1.0,
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec!["blk_wave".into()],
                timeline_ref: None,
                flash_mode: false,
            })
            .unwrap();

        let s1 = state.trigger_scene("sc_1", Some(1.0)).unwrap();
        assert_eq!(s1.active_scenes.len(), 1);

        let s2 = state.trigger_scene("sc_2", Some(2.0)).unwrap();
        assert_eq!(s2.active_scenes.len(), 2);
        let releasing_1 = s2.active_scenes.iter().find(|s| s.scene_id == "sc_1").unwrap();
        assert_eq!(releasing_1.release_t_sec, Some(2.0));

        state.tap_tempo(Some(5.0));
        let tapped = state.tap_tempo(Some(5.5));
        assert!((tapped.live_bpm - 120.0).abs() < 1e-3);
        let set_bpm_snap = state.set_live_bpm(140.0, Some(6.0));
        assert!((set_bpm_snap.live_bpm - 140.0).abs() < 1e-3);

        let rel_all = state.release_all_scenes(Some(7.0));
        assert!(rel_all.active_scenes.iter().all(|s| s.release_t_sec.is_some()));
    }

    #[test]
    fn app_state_manages_timelines_transport_and_audio_analysis() {
        use taktlight_engine::show::xml::{ClipDef, FxElementDef, TempoPointDef, TrackDef};

        let state = AppState::new(false);
        state
            .upsert_timeline(
                TimelineDef {
                    id: "tl_test".into(),
                    name: "Test Show".into(),
                    duration_sec: 16.0,
                    grid_offset_sec: 0.12,
                    tempo_map: vec![TempoPointDef {
                        at_sec: 0.0,
                        bpm: 128.0,
                    }],
                    audio_track: None,
                    loop_timeline: false,
                    tracks: vec![TrackDef {
                        id: "trk_1".into(),
                        name: "Track 1".into(),
                        target_group: Some("all".into()),
                        clips: vec![ClipDef {
                            ref_block: None,
                            start_sec: 0.5,
                            duration_sec: 4.0,
                            fade_in_sec: 0.25,
                            fade_out_sec: 0.25,
                            inline_fx: vec![FxElementDef::StaticTrait {
                                trait_name: "dimmer".into(),
                                op: "htp".into(),
                                target_group: None,
                                palette_ref: None,
                                value_start: Some(1.0),
                                value_end: Some(1.0),
                                hex_start: None,
                                hex_end: None,
                                shutter_mode: None,
                                order: None,
                            }],
                            ..Default::default()
                        }],
                        ..Default::default()
                    }],
                    ..Default::default()
                },
                None,
            )
            .unwrap();

        let snap = state.set_timeline_transport(Some("tl_test".into()), true, Some(1.0), Some(10.0));
        assert_eq!(snap.active_timeline_id.as_deref(), Some("tl_test"));
        assert!(snap.timeline_playing);

        let lat = state.set_latency_offset_ms(-12.5);
        assert!((lat.latency_offset_ms - (-12.5)).abs() < 1e-6);

        let a1 = state
            .analyze_audio(None, Some(128.0), Some(8.0), 0.65)
            .unwrap();
        assert!((a1.estimated_bpm - 128.0).abs() <= 1.5);
        let a2 = state
            .analyze_audio(None, Some(128.0), Some(8.0), 0.65)
            .unwrap();
        assert_eq!(a1, a2);
        assert_eq!(state.audio_cache.lock().cache_hits, 1);

        let pcm: Vec<f32> = taktlight_engine::audio::generate_synthetic_sectioned_track_chunks(
            44_100,
            128.0,
            &[(4.0, 0.2, false), (4.0, 1.0, true)],
        )
        .into_iter()
        .flatten()
        .collect();
        let te1 = state.analyze_track_energy(pcm.clone(), 44_100, 0.65).unwrap();
        let te2 = state.analyze_track_energy(pcm, 44_100, 0.65).unwrap();
        assert_eq!(te1, te2);
        assert_eq!(state.audio_cache.lock().track_energy_cache_hits, 1);

        state.undo().unwrap();
        assert!(state.show_state.read().timelines.is_empty());
    }

    #[test]
    fn seed_default_studio_show_populates_single_bank_and_scene() {
        let state = AppState::new(false);
        assert!(!state.snapshot().output_enabled);
        state.seed_default_studio_show();
        let snap = state.build_show_snapshot(None, false);
        assert_eq!(snap.show.scenes.len(), 1);
        assert_eq!(snap.show.scenes[0].name, "New Scene");
        assert_eq!(snap.show.scenes[0].bank.as_deref(), Some("Bank 1"));
        assert_eq!(snap.show.scenes[0].fade_in_sec, 0.0);
        assert_eq!(snap.show.scenes[0].fade_out_sec, 0.0);
        assert!(snap.show.scenes[0].block_refs.is_empty());
        assert!(snap.show.fx_library.is_empty());
        assert_eq!(snap.show.color_palettes.len(), 12);
        assert!(!snap.can_undo);
    }

    #[test]
    fn file_uri_to_path_decodes_escapes_and_rejects_foreign_schemes() {
        assert_eq!(
            file_uri_to_path("file:///home/u/My%20Music/a%C3%A9.mp3").unwrap(),
            PathBuf::from("/home/u/My Music/aé.mp3")
        );
        assert_eq!(
            file_uri_to_path("file://localhost/tmp/x.wav\r\n").unwrap(),
            PathBuf::from("/tmp/x.wav")
        );
        assert!(file_uri_to_path("http://example.com/a.mp3").is_err());
        assert!(file_uri_to_path("file://otherhost/a.mp3").is_err());
        assert!(file_uri_to_path("file:///a%ZZ.mp3").is_err());
        assert!(resolve_audio_file_uri_command("file:///definitely/missing.mp3".into()).is_err());
    }

    #[test]
    fn audio_file_check_and_folder_relink_commands_resolve_and_report_missing() {
        let dir = std::env::temp_dir().join(format!(
            "taktlight_audio_cmd_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let sub = dir.join("stems");
        std::fs::create_dir_all(&sub).unwrap();
        let track_path = sub.join("Intro.WAV");
        std::fs::write(&track_path, b"RIFFtestbytes").unwrap();

        // Direct read succeeds for existing file and fails for missing file
        let ok = read_audio_file_bytes_command(track_path.to_string_lossy().to_string()).unwrap();
        assert_eq!(ok.file_name, "Intro.WAV");
        assert_eq!(ok.bytes, b"RIFFtestbytes");
        assert!(!ok.resolved_path.starts_with(r"\\?\"));
        assert!(read_audio_file_bytes_command(
            dir.join("does_not_exist.wav").to_string_lossy().to_string()
        )
        .is_err());

        // Folder scan matches case-insensitively across nested subfolders
        let matches = resolve_audio_in_folder_command(
            dir.to_string_lossy().to_string(),
            vec![
                "C:\\Old\\intro.wav".to_string(),
                "C:\\Old\\missing.mp3".to_string(),
            ],
        )
        .unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].requested, "C:\\Old\\intro.wav");
        assert_eq!(matches[0].file_name, "Intro.WAV");
        assert!(!matches[0].resolved_path.starts_with(r"\\?\"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn app_state_xml_export_import_roundtrip_and_malformed_rejection() {
        let state = new_test_state_with_tube();
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "Tube XML",
                1,
                1,
                1,
                true,
            )
            .unwrap();
        let xml = serialize_show_xml(&state.show_state.read()).expect("export XML");
        assert!(xml.contains("Tube XML"));

        let fresh = new_test_state_with_tube();
        let imported = fresh.import_show_xml(&xml).expect("import exported XML");
        assert_eq!(imported.show.patch.len(), 1);
        assert_eq!(imported.show.patch[0].name, "Tube XML");
        assert_eq!(fresh.plan.load().cell_count, 8);

        assert!(fresh.import_show_xml("<TaktLightShow><broken").is_err());
        assert!(fresh.import_show_xml("<WrongRoot />").is_err());
    }

    #[test]
    fn app_state_resolves_splits_configures_universes_manages_bank_colors_and_deletions() {
        use taktlight_engine::state::plan::{ProtocolKind, SacnOutputMode};

        let state = new_test_state_with_tube();
        state.seed_default_studio_show();

        // Patch a split fixture straddling U1.505 -> U2 and resolve splits
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "SplitTube",
                1,
                1,
                505,
                true,
            )
            .unwrap();
        let resolved = state.resolve_split_fixtures().unwrap();
        assert!(resolved
            .show
            .patch
            .iter()
            .all(|f| f.address + f.channel_count - 1 <= 512));

        // Configure universe 2 as sACN
        let u2 = UniverseConfig::new(
            2,
            ProtocolKind::Sacn {
                mode: SacnOutputMode::Multicast,
                sacn_universe: 2,
                priority: 120,
            },
        );
        let cfg_snap = state.configure_universe(u2).unwrap();
        assert!(matches!(
            cfg_snap.show.network_outputs.universes.iter().find(|u| u.id == 2).unwrap().protocol,
            ProtocolKind::Sacn { priority: 120, .. }
        ));

        // Bank color set & clear
        let colored = state.set_bank_color("Bank 1", Some("#FF5500".into()));
        assert_eq!(
            colored.show.bank_colors.get("Bank 1").map(|s| s.as_str()),
            Some("#FF5500")
        );
        let cleared = state.set_bank_color("Bank 1", None);
        assert!(!cleared.show.bank_colors.contains_key("Bank 1"));

        // Delete scene, fx_block, palette, group, and timeline cleanly
        let first_scene_id = state.show_state.read().scenes[0].id.clone();
        state.delete_scene(&first_scene_id).unwrap();
        assert!(state.show_state.read().scenes.is_empty());
        state.undo().unwrap();
        assert_eq!(state.show_state.read().scenes.len(), 1);

        let first_cp_id = state.show_state.read().color_palettes[0].id.clone();
        state.delete_color_palette(&first_cp_id).unwrap();
        state.undo().unwrap();

        state
            .upsert_group(FixtureGroupDef {
                id: "grp_del".into(),
                name: "Temp".into(),
                order: taktlight_engine::show::spatial::OrderRule::Linear,
                targets: vec![],
            })
            .unwrap();
        state.delete_group("grp_del").unwrap();
        assert!(state.show_state.read().groups.is_empty());

        state
            .upsert_fx_block(FxBlockDef {
                id: "blk_del".into(),
                name: "Temp".into(),
                target_group: Some("all".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![],
            })
            .unwrap();
        state.delete_fx_block("blk_del").unwrap();
        assert!(state.show_state.read().fx_library.is_empty());

        state
            .upsert_timeline(
                TimelineDef {
                    id: "tl_del".into(),
                    name: "Temp TL".into(),
                    duration_sec: 8.0,
                    grid_offset_sec: 0.0,
                    tempo_map: vec![],
                    audio_track: None,
                    loop_timeline: false,
                    tracks: vec![],
                    ..Default::default()
                },
                None,
            )
            .unwrap();
        state.delete_timeline("tl_del").unwrap();
        assert!(state.show_state.read().timelines.is_empty());
    }

    #[test]
    fn new_project_and_recent_projects_manage_lifecycle_and_dedup() {
        let dir = std::env::temp_dir().join(format!(
            "taktlight_project_lifecycle_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let state = new_test_state_with_tube();
        *state.recent_projects_file.lock() = Some(dir.join("recent.txt"));
        state.seed_default_studio_show();
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "LifecycleTube",
                1,
                1,
                1,
                true,
            )
            .unwrap();

        let p1 = dir.join("alpha.takt.xml");
        let p2 = dir.join("beta.takt.xml");
        let xml = serialize_show_xml(&state.show_state.read()).unwrap();
        std::fs::write(&p1, &xml).unwrap();
        std::fs::write(&p2, &xml).unwrap();

        // Open p1 then p2 then p1 again -> deduplicated, p1 first
        state.open_project_path(&p1).unwrap();
        state.open_project_path(&p2).unwrap();
        state.open_project_path(&p1).unwrap();

        let recent = state.get_recent_projects();
        assert_eq!(recent.len(), 2);
        assert_eq!(recent[0], p1.to_string_lossy().to_string());
        assert_eq!(recent[1], p2.to_string_lossy().to_string());

        // Missing path returns a clear error
        assert!(state.open_project_path(&dir.join("does_not_exist.takt.xml")).is_err());

        // new_project resets patch, undo, current_project_path, and keeps 1 default scene
        let reset_snap = state.new_project();
        assert!(reset_snap.show.patch.is_empty());
        assert_eq!(reset_snap.show.scenes.len(), 1);
        assert!(!reset_snap.can_undo);
        assert!(state.current_project_path.lock().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn autosave_audio_clock_locate_and_bindings_persist_cleanly() {
        let dir = std::env::temp_dir().join(format!(
            "taktlight_enhancements_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let state = AppState::new(false);
        state.seed_default_studio_show();
        let show_path = dir.join("live.takt.xml");
        let initial_xml = serialize_show_xml(&state.show_state.read()).unwrap();
        std::fs::write(&show_path, &initial_xml).unwrap();
        *state.current_project_path.lock() = Some(show_path.clone());

        // Key bindings & group mixer strips round-trip through XML
        state.set_key_binding("sc_new_1", Some("F1".into()));
        state.set_group_mixer_strip(
            "all",
            Some(GroupMixerStripDef {
                dimmer: 0.75,
                hue_shift_deg: 30.0,
                saturation: 1.2,
                strobe_enabled: false,
                strobe_hz: 8.0,
                mode: "normal".into(),
            }),
        );
        let xml = serialize_show_xml(&state.show_state.read()).unwrap();
        let roundtrip = deserialize_show_xml(&xml).unwrap();
        assert_eq!(roundtrip.key_bindings.get("sc_new_1").map(String::as_str), Some("F1"));
        assert!((roundtrip.group_mixer_strips["all"].dimmer - 0.75).abs() < 1e-5);

        // Autosave triggers silently after 20 dirty revisions (must NOT show recovery banner mid-session!)
        let mut last_snap = None;
        for i in 0..20 {
            last_snap = Some(
                state
                    .upsert_dimmer_palette(DimmerPaletteDef {
                        id: format!("dim_auto_{i}"),
                        name: format!("Auto {i}"),
                        value_start: 0.5,
                        value_end: 0.5,
                    })
                    .unwrap(),
            );
        }
        assert!(
            !last_snap.unwrap().has_autosave_recovery,
            "mid-session autosave must not trigger recovery banner while actively editing"
        );
        // On reopen / restart, recovery IS detected and restores unsaved changes
        let reopened = state.open_project_path(&show_path).unwrap();
        assert!(reopened.has_autosave_recovery);
        assert!(state.has_autosave_recovery());
        let recovered = state.recover_autosave().unwrap();
        assert!(!recovered.has_autosave_recovery);
        assert!(recovered
            .show
            .dimmer_palettes
            .iter()
            .any(|p| p.id == "dim_auto_19"));

        // Disabling autosave prevents writing sidecars
        assert!(!state.set_autosave_enabled(false));
        for i in 0..25 {
            let _ = state.upsert_dimmer_palette(DimmerPaletteDef {
                id: format!("dim_off_{i}"),
                name: format!("Off {i}"),
                value_start: 0.4,
                value_end: 0.4,
            });
        }
        assert!(!AutosaveManager::autosave_path(&show_path).exists());
        assert!(state.set_autosave_enabled(true));

        // Locate / Identify sets runtime field and surfaces in EngineSnapshotDto
        let loc_snap = state.set_identified_fixture(Some("fx_001".into()));
        assert_eq!(loc_snap.identified_fixture_id.as_deref(), Some("fx_001"));
        let clear_snap = state.set_identified_fixture(None);
        assert!(clear_snap.identified_fixture_id.is_none());

        // Audio clock publishes and clears snapshots
        state.publish_audio_clock_snapshot(Some(48_000), Some(48_000), Some(20.0), true);
        assert!(state.audio_clock.latest_snapshot().is_some());
        state.publish_audio_clock_snapshot(None, None, None, false);
        assert!(state.audio_clock.latest_snapshot().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn embedded_fixtures_roundtrip_and_missing_fixture_recovery() {
        let custom_json = r#"{
          "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
          "name": "Portable RGB Bar",
          "shortName": "PortBar",
          "categories": ["Color Changer"],
          "meta": { "authors": ["AGE"], "createDate": "2026-11-29", "lastModifyDate": "2026-11-29" },
          "availableChannels": {
            "Red": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Red" } },
            "Green": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Green" } },
            "Blue": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Blue" } }
          },
          "modes": [
            { "name": "3ch RGB", "shortName": "3ch", "channels": ["Red", "Green", "Blue"] }
          ]
        }"#;

        // 1. Export show with embedded custom fixture -> fresh AppState auto-restores it
        let src = AppState::new_with_fixtures_dir(false, None);
        let saved = src.save_fixture("portable_bar", custom_json).unwrap();
        assert_eq!(saved.summary.id, "user/portable_bar.json");
        src.patch_fixtures("user/portable_bar.json", "3ch RGB", "Bar", 1, 1, 1, true)
            .unwrap();
        let exported_xml = src.export_show_xml_with_embedded().unwrap();
        assert!(exported_xml.contains("<EmbeddedFixtures>"));
        assert!(exported_xml.contains("user/portable_bar.json"));

        let dst = AppState::new_with_fixtures_dir(false, None);
        assert!(dst.fixture_library.read().get_entry("user/portable_bar.json").is_none());
        let imported = dst.import_show_xml(&exported_xml).unwrap();
        assert!(imported.missing_fixtures.is_empty());
        assert!(dst.fixture_library.read().get_entry("user/portable_bar.json").is_some());
        assert_eq!(imported.compiled_cells.len(), 1);

        // 2. Legacy XML without <EmbeddedFixtures> loads cleanly and reports missing_fixtures
        let legacy_xml = serialize_show_xml(&src.show_state.read()).unwrap();
        assert!(!legacy_xml.contains("<EmbeddedFixtures>"));
        let dst2 = AppState::new_with_fixtures_dir(false, None);
        let snap_missing = dst2.import_show_xml(&legacy_xml).unwrap();
        assert_eq!(snap_missing.missing_fixtures.len(), 1);
        assert_eq!(snap_missing.missing_fixtures[0].profile, "user/portable_bar.json");
        assert_eq!(snap_missing.missing_fixtures[0].reason, "missing_profile");

        // 3. Recovery via remap to standard/rlcv3.json clears missing_fixtures and compiles cells
        let remapped = dst2
            .remap_missing_fixture(
                "user/portable_bar.json",
                "3ch RGB",
                "standard/rlcv3.json",
                "1 Segment (RGB Only)",
            )
            .unwrap();
        assert!(remapped.missing_fixtures.is_empty());
        assert_eq!(remapped.show.patch[0].profile, "standard/rlcv3.json");
        assert_eq!(remapped.compiled_cells.len(), 1);
    }

    #[test]
    fn drop2_live_control_sync_tap_speed_master_midi_learn_and_sync_clock() {
        let state = AppState::new_with_fixtures_dir(false, None);
        let initial_rev = state.plan.load().revision;

        // 1. Switchable Sync Tap preserves BPM while re-zeroing beat phase
        state.set_live_bpm(128.0, Some(0.0));
        let mode_snap = state.set_tap_sync_mode(TapSyncMode::SyncTap);
        assert_eq!(mode_snap.tap_sync_mode, TapSyncMode::SyncTap);
        let synced = state.tap_tempo(Some(0.6));
        assert!((synced.live_bpm - 128.0).abs() < 1e-4);

        // 2. Speed Master multipliers and Freeze do not recompile RenderPlan
        let s2x = state.set_speed_multiplier(2.0, Some(1.0));
        assert!((s2x.speed_multiplier - 2.0).abs() < 1e-6);
        assert!(!s2x.speed_frozen);
        let sfrz = state.set_speed_frozen(true, Some(1.5));
        assert!(sfrz.speed_frozen);
        assert_eq!(state.plan.load().revision, initial_rev);

        // 3. MIDI Learn captures incoming CC and binds to Grand Master, then dispatches live
        state.set_midi_learn_target(Some(MidiTarget::GrandMaster));
        let learned_snap = state.process_midi_event(
            MidiEvent::ControlChange {
                channel: 0,
                controller: 7,
                value: 100,
            },
            Some(2.0),
        );
        assert!(!learned_snap.midi_status.learn_active);
        assert_eq!(state.show_state.read().midi_mappings.len(), 1);

        let driven = state.process_midi_event(
            MidiEvent::ControlChange {
                channel: 0,
                controller: 7,
                value: 64,
            },
            Some(2.1),
        );
        assert!((driven.grand_master - (64.0 / 127.0)).abs() < 1e-3);

        // 4. External MIDI Clock locks BPM from 24 PPQN pulses
        state
            .set_external_sync_source(ExternalSyncSource::MidiClock)
            .unwrap();
        state.process_midi_event(MidiEvent::ClockStart, Some(10.0));
        let dt = 1.0 / 56.0; // 140 BPM = 140/60 * 24 = 56 pulses/sec
        let mut last = state.snapshot();
        for i in 0..26 {
            last = state.process_midi_event(MidiEvent::ClockTick, Some(10.0 + (i as f64) * dt));
        }
        assert!((last.live_bpm - 140.0).abs() < 1.0);
        assert_eq!(last.external_sync.source, ExternalSyncSource::MidiClock);
    }

    #[test]
    fn zero_config_procedural_autopilot_bank_undo_io_restore_and_project_reset() {
        let state = AppState::new_with_fixtures_dir(false, None);

        // 1. Patch one RGB fixture with zero user scenes & trigger procedural Auto-Pilot
        state
            .patch_fixtures(
                "standard/rlcv3.json",
                "1 Segment (RGB Only)",
                "Wash",
                1,
                1,
                1,
                true,
            )
            .unwrap();
        let snap_ap = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: Some(EnergyTier::High),
                    resume_if_paused: true,
                },
                Some(1.0),
            )
            .unwrap();
        assert!(snap_ap.autopilot_status.enabled);
        assert!(snap_ap.autopilot_status.current_scene_id.is_some());
        // Compiled RenderPlan receives internal `__auto_*` fallback without polluting ShowState
        assert!(state
            .show_state
            .read()
            .scenes
            .iter()
            .all(|s| !s.id.starts_with("__auto_")));

        let plan = state.plan.load();
        let rt = state.runtime.load();
        let mut qs = taktlight_engine::engine::evaluator::QuantizerState::default();
        let frame = taktlight_engine::engine::evaluator::Engine::evaluate_frame(
            &plan,
            &taktlight_engine::engine::evaluator::ClockInput {
                t_sec: 1.5,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        let sum_dmx: u32 = frame.universes[0].dmx.iter().take(6).map(|&b| b as u32).sum();
        assert!(sum_dmx > 0, "procedural Auto-Pilot must output non-zero DMX on patched fixtures");

        // 2. Bank role and bank color edits flow through UndoHistory (dirty/revision/undo/redo)
        let before_rev = state.undo_history.lock().revision();
        let after_role = state.set_bank_autopilot_role("Bank 1", Some("high".into()));
        assert_eq!(
            after_role.show.bank_energy_tiers.get("Bank 1").copied(),
            Some(EnergyTier::High)
        );
        assert!(after_role.revision > before_rev);
        assert!(after_role.can_undo);

        let after_color = state.set_bank_color("Bank 1", Some("#FF5500".into()));
        assert_eq!(
            after_color.show.bank_colors.get("Bank 1").map(String::as_str),
            Some("#FF5500")
        );

        let undone_color = state.undo().unwrap();
        assert!(!undone_color.show.bank_colors.contains_key("Bank 1"));
        let undone_role = state.undo().unwrap();
        assert!(!undone_role.show.bank_energy_tiers.contains_key("Bank 1"));
        let redone_role = state.redo().unwrap();
        assert_eq!(
            redone_role.show.bank_energy_tiers.get("Bank 1").copied(),
            Some(EnergyTier::High)
        );

        // 3. LocalLiveIoConfig round-trip & restore into LiveAudioCapture (including audio trims)
        let tmp_dir = std::env::temp_dir().join("taktlight_live_io_test");
        let _ = std::fs::create_dir_all(&tmp_dir);
        let io_path = tmp_dir.join("live_io.json");
        let saved_io = crate::live_io::LocalLiveIoConfig {
            audio_device_name: Some("Focusrite USB".into()),
            audio_loopback: true,
            audio_auto_gain: false,
            audio_gain: 1.75,
            audio_sensitivity: 0.42,
            audio_reaction_speed: 0.80,
            audio_beat_sync_enabled: true,
            ..Default::default()
        };
        crate::live_io::save_local_live_io_config(&io_path, &saved_io);
        let loaded_io = crate::live_io::load_local_live_io_config(&io_path);
        assert_eq!(loaded_io.audio_device_name.as_deref(), Some("Focusrite USB"));
        assert!(loaded_io.audio_loopback);
        assert!(!loaded_io.audio_auto_gain);
        assert!((loaded_io.audio_gain - 1.75).abs() < 1e-5);
        assert!((loaded_io.audio_sensitivity - 0.42).abs() < 1e-5);
        assert!((loaded_io.audio_reaction_speed - 0.80).abs() < 1e-5);
        assert!(loaded_io.audio_beat_sync_enabled);
        {
            let cap = state.live_audio_capture.lock();
            cap.update_config_only(LiveAudioConfig {
                device_name: loaded_io.audio_device_name.clone(),
                loopback: loaded_io.audio_loopback,
                auto_gain: loaded_io.audio_auto_gain,
                gain: loaded_io.audio_gain,
                sensitivity: loaded_io.audio_sensitivity,
                reaction_speed: loaded_io.audio_reaction_speed,
                beat_sync_enabled: loaded_io.audio_beat_sync_enabled,
                ..LiveAudioConfig::default()
            });
            let restored = cap.config();
            assert_eq!(restored.device_name.as_deref(), Some("Focusrite USB"));
            assert!(restored.loopback);
            assert!(!restored.auto_gain);
            assert!((restored.gain - 1.75).abs() < 1e-5);
            assert!((restored.sensitivity - 0.42).abs() < 1e-5);
            assert!((restored.reaction_speed - 0.80).abs() < 1e-5);
            assert!(restored.beat_sync_enabled);
        }
        let _ = std::fs::remove_dir_all(&tmp_dir);

        // Re-seed auto_gain=true cleanly before testing one-click activation
        state.live_audio_capture.lock().update_config_only(LiveAudioConfig::default());

        // 4. One-click enable without forced_tier auto-enables live audio + beat sync + auto_gain
        let one_click = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: None,
                    resume_if_paused: true,
                },
                Some(2.0),
            )
            .unwrap();
        assert!(one_click.autopilot_status.enabled);
        assert!(one_click.live_audio_config.enabled);
        assert!(one_click.live_audio_config.beat_sync_enabled);
        assert!(one_click.live_audio_config.auto_gain);

        // 4b. Turning Auto-Pilot off, disabling Beat Sync while live audio stays on, then
        // re-enabling Auto-Pilot automatically re-enables Beat Sync without manual toggle.
        let _ = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: false,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: None,
                    resume_if_paused: true,
                },
                Some(2.2),
            )
            .unwrap();
        let mut no_sync_cfg = state.live_audio_capture.lock().config();
        no_sync_cfg.beat_sync_enabled = false;
        if state.live_audio_capture.lock().active_device().is_some() {
            let _ = state.configure_live_audio(no_sync_cfg);
        } else {
            state.live_audio_capture.lock().update_config_only(no_sync_cfg);
        }
        assert!(!state.live_audio_capture.lock().config().beat_sync_enabled);

        let re_enabled = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: None,
                    resume_if_paused: true,
                },
                Some(2.4),
            )
            .unwrap();
        assert!(re_enabled.live_audio_config.beat_sync_enabled);

        // Respect explicit manual Beat Sync OFF while Auto-Pilot is already active (e.g. Lock Tier)
        let mut manual_off = state.live_audio_capture.lock().config();
        manual_off.beat_sync_enabled = false;
        if state.live_audio_capture.lock().active_device().is_some() {
            let _ = state.configure_live_audio(manual_off);
        } else {
            state.live_audio_capture.lock().update_config_only(manual_off);
        }
        let locked_snap = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: true,
                    forced_tier: None,
                    resume_if_paused: false,
                },
                Some(2.6),
            )
            .unwrap();
        assert!(!locked_snap.live_audio_config.beat_sync_enabled);

        // Stop any hardware audio stream opened on test machine before finishing
        state.live_audio_capture.lock().stop();

        // 5. new_project and import_show_xml cleanly reset active Auto-Pilot state
        let reset_snap = state.new_project();
        assert!(reset_snap.show.scenes.iter().any(|s| s.id == "sc_new_1"));
        assert!(!state.autopilot.lock().is_enabled());
        assert!(state.snapshot().autopilot_status.current_scene_id.is_none());

        state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: Some(EnergyTier::Medium),
                    resume_if_paused: true,
                },
                Some(3.0),
            )
            .unwrap();
        assert!(state.autopilot.lock().is_enabled());
        let empty_xml = taktlight_engine::show::xml::serialize_show_xml(&ShowState::default()).unwrap();
        let _ = state.import_show_xml(&empty_xml).unwrap();
        assert!(!state.autopilot.lock().is_enabled());
        assert!(state.snapshot().autopilot_status.current_scene_id.is_none());

        // 6. EnergyTierRuleDef JSON serializes None modifiers as explicit null, and
        // upsert_energy_profile persists rotation + tier modifiers across XML export/import.
        let mut prof = EnergyProfileDef::new_default("ep_custom", "Club Save");
        prof.high.effect_rotate_beats = 48.0;
        prof.high.color_rotate_beats = 96.0;
        prof.high.speed_multiplier = Some(2.0);
        prof.high.transition_fade_sec = Some(0.5);
        prof.high.kick_flash_enabled = Some(true);
        prof.high.kick_flash_divider = 8;
        prof.high.dimmer_ceiling = Some(0.75);
        let json_val = serde_json::to_value(&prof).unwrap();
        assert!(json_val["medium"]["speed_multiplier"].is_null());
        assert!(json_val["medium"]["dimmer_ceiling"].is_null());

        let saved_snap = state.upsert_energy_profile(prof).unwrap();
        assert_eq!(saved_snap.show.energy_profiles.len(), 1);
        let xml_saved = state.export_show_xml_with_embedded().unwrap();
        let dst = AppState::new_with_fixtures_dir(false, None);
        let reimported = dst.import_show_xml(&xml_saved).unwrap();
        let round_prof = &reimported.show.energy_profiles[0];
        assert!((round_prof.high.effect_rotate_beats - 48.0).abs() < 1e-4);
        assert!((round_prof.high.color_rotate_beats - 96.0).abs() < 1e-4);
        assert_eq!(round_prof.high.speed_multiplier, Some(2.0));
        assert_eq!(round_prof.high.transition_fade_sec, Some(0.5));
        assert_eq!(round_prof.high.kick_flash_enabled, Some(true));
        assert_eq!(round_prof.high.kick_flash_divider, 8);
        assert_eq!(round_prof.high.dimmer_ceiling, Some(0.75));
    }

    #[test]
    fn audit_regressions_midi_cache_autopilot_overrides_release_all_and_arttimecode() {
        let state = AppState::new_with_fixtures_dir(false, None);
        state.seed_default_studio_show();

        // 1. Hardware MIDI Learn path updates show_state, undo_history, and midi_bindings_cache
        state.set_midi_learn_target(Some(MidiTarget::Blackout));
        let learn_snap = state.process_midi_event(
            MidiEvent::NoteOn {
                channel: 0,
                note: 48,
                velocity: 127,
            },
            Some(0.5),
        );
        assert!(!learn_snap.midi_status.learn_active);
        assert_eq!(state.midi_bindings_cache.load().len(), 1);
        assert_eq!(state.show_state.read().midi_mappings.len(), 1);

        // Export XML with <MidiMappings>, import into a fresh AppState -> cache is immediately hydrated
        let xml_with_midi = state.export_show_xml_with_embedded().unwrap();
        let state2 = AppState::new_with_fixtures_dir(false, None);
        let _ = state2.import_show_xml(&xml_with_midi).unwrap();
        assert_eq!(
            state2.midi_bindings_cache.load().len(),
            1,
            "import_show_xml must hydrate midi_bindings_cache"
        );
        // Undo & Redo keep midi_bindings_cache synchronized
        let _ = state.undo().unwrap();
        assert_eq!(state.midi_bindings_cache.load().len(), 0);
        let _ = state.redo().unwrap();
        assert_eq!(state.midi_bindings_cache.load().len(), 1);
        // new_project clears midi_bindings_cache
        let _ = state.new_project();
        assert_eq!(state.midi_bindings_cache.load().len(), 0);

        // 2. Disabling Auto-Pilot clears rt.palette_override immediately (never stuck with prev_palette_id)
        let _ = state
            .patch_fixtures(
                "standard/rlcv3.json",
                "1 Segment (RGB Only)",
                "Tube",
                1,
                1,
                1,
                true,
            )
            .unwrap();
        let _ = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: Some(EnergyTier::High),
                    resume_if_paused: true,
                },
                Some(1.0),
            )
            .unwrap();
        assert!(state.runtime.load().palette_override.is_some());
        let _ = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: false,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: None,
                    resume_if_paused: false,
                },
                Some(2.0),
            )
            .unwrap();
        assert!(
            state.runtime.load().palette_override.is_none(),
            "palette_override must be cleared on Auto-Pilot disable"
        );

        // 3. release_all_scenes pauses running Auto-Pilot & clears overrides so UI and stage agree
        let _ = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: Some(EnergyTier::Medium),
                    resume_if_paused: true,
                },
                Some(3.0),
            )
            .unwrap();
        let after_stop = state.release_all_scenes(Some(3.5));
        assert!(after_stop.autopilot_status.paused_by_manual);
        assert!(after_stop.autopilot_status.current_scene_id.is_none());
        assert!(state.runtime.load().palette_override.is_none());

        // 4. ArtTimeCode sync mode drives snapshot().timeline_playhead_sec from fresh SMPTE packets
        let _ = state
            .set_external_sync_source(ExternalSyncSource::ArtTimeCode)
            .unwrap();
        let now_t = state.app_epoch.elapsed().as_secs_f64();
        {
            let mut tel = state.telemetry.write();
            tel.last_arttimecode = Some(taktlight_engine::protocol::artnet::ArtTimeCodePacket {
                stream_id: 0,
                frames: 0,
                seconds: 12,
                minutes: 1,
                hours: 0,
                tc_type: taktlight_engine::protocol::artnet::ArtTimeCodeType::Smpte30,
            });
            tel.last_arttimecode_sec = Some(now_t);
        }
        let tc_snap = state.snapshot();
        assert!(tc_snap.external_sync.locked);
        assert!(
            (tc_snap.timeline_playhead_sec - 72.0).abs() < 0.25,
            "expected timeline_playhead_sec ~72.0s, got {}",
            tc_snap.timeline_playhead_sec
        );
    }

    #[test]
    fn generate_auto_timeline_command_is_one_undo_step_and_recompiles_plan() {
        let state = AppState::new(false);
        // Patch one fixture so procedural starter scenes can be generated
        let (first_id, first_mode) = {
            let lib = state.fixture_library.read();
            let first = lib.list_summaries().into_iter().next().expect("fixture");
            (first.id, first.modes[0].name.clone())
        };
        let _ = state
            .patch_fixtures(&first_id, &first_mode, "Tube", 1, 1, 1, true)
            .unwrap();
        let pcm: Vec<f32> = taktlight_engine::audio::generate_synthetic_sectioned_track_chunks(
            44_100,
            120.0,
            &[(8.0, 0.2, false), (8.0, 1.0, true), (8.0, 0.2, false)],
        )
        .into_iter()
        .flatten()
        .collect();
        let analysis = state.analyze_track_energy(pcm, 44_100, 0.65).unwrap();

        let tl = TimelineDef {
            id: "tl_auto".into(),
            name: "Auto Song".into(),
            duration_sec: analysis.duration_sec,
            grid_offset_sec: 0.0,
            tempo_map: vec![taktlight_engine::show::xml::TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            }],
            tracks: vec![taktlight_engine::show::xml::TrackDef {
                id: "trk_music".into(),
                name: "Music".into(),
                track_type: taktlight_engine::show::xml::TrackType::Music,
                target_group: None,
                height_px: None,
                clips: vec![taktlight_engine::show::xml::ClipDef {
                    audio_file: Some("song.wav".into()),
                    start_sec: 0.0,
                    duration_sec: analysis.duration_sec,
                    ..Default::default()
                }],
            }],
            ..Default::default()
        };
        let _ = state.upsert_timeline(tl.clone(), None).unwrap();
        let zones = state
            .detect_auto_zones("tl_auto", &analysis.cache_key, 0.0, None, 4, 8, None)
            .unwrap();
        assert!(!zones.is_empty());

        let mut tl_with_zones = tl;
        tl_with_zones.auto_zones = zones;
        let _ = state.upsert_timeline(tl_with_zones, None).unwrap();

        let rev_before = state.plan.load().revision;
        let res = state
            .generate_auto_timeline("tl_auto", &analysis.cache_key, 0.0)
            .unwrap();
        assert!(res.report.clips_created > 0);
        assert!(state.plan.load().revision > rev_before);
        let tracks_after = state.show_state.read().timelines[0].tracks.len();
        assert!(tracks_after > 1);

        // Single undo restores pre-generation state
        let _ = state.undo().unwrap();
        assert_eq!(state.show_state.read().timelines[0].tracks.len(), 1);
    }

    #[test]
    fn generate_without_analysis_returns_error_and_does_not_touch_history() {
        let state = AppState::new(false);
        let rev_before = state.plan.load().revision;
        let err = state.generate_auto_timeline("tl_missing", "no_such_key", 0.0);
        assert!(err.is_err());
        assert_eq!(state.plan.load().revision, rev_before);
        assert!(!state.undo_history.lock().can_undo());
    }

    #[test]
    fn app_state_exports_and_imports_portable_takt_zip_bundle_with_undo() {
        let temp_dir = std::env::temp_dir().join(format!(
            "taktlight_app_bundle_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let audio_path = temp_dir.join("set_opener.wav");
        std::fs::write(&audio_path, b"RIFF0000WAVEfmt data1234").unwrap();

        let custom_ofl = r#"{
          "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
          "name": "Bundle Test Par",
          "shortName": "BPar",
          "categories": ["Color Changer"],
          "meta": { "authors": ["Test"], "createDate": "2026-12-06", "lastModifyDate": "2026-12-06" },
          "availableChannels": {
            "Dimmer": { "defaultValue": 0, "capability": { "type": "Intensity" } },
            "Red": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Red" } },
            "Green": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Green" } },
            "Blue": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Blue" } }
          },
          "modes": [
            { "name": "4ch RGBD", "shortName": "4ch", "channels": ["Dimmer", "Red", "Green", "Blue"] }
          ]
        }"#;

        let src_state = AppState::new_with_fixtures_dir(false, None);
        let saved = src_state.save_fixture("bundle_test_par", custom_ofl).unwrap();
        let _ = src_state
            .patch_fixtures(&saved.summary.id, "4ch RGBD", "Par", 2, 1, 1, false)
            .unwrap();
        let _ = src_state
            .upsert_timeline(
                TimelineDef {
                    id: "tl_b".into(),
                    name: "Opener".into(),
                    duration_sec: 45.0,
                    audio_track: Some(taktlight_engine::show::xml::AudioTrackDef {
                        file: audio_path.to_string_lossy().into_owned(),
                        abs_fallback: None,
                        sha256: None,
                        offset_sec: 0.0,
                        transient_sensitivity: 0.65,
                    }),
                    ..Default::default()
                },
                None,
            )
            .unwrap();

        let bundle_path = temp_dir.join("tour_show.takt.zip");
        let export_report = src_state.export_show_bundle_to_path(&bundle_path).unwrap();
        assert_eq!(export_report.fixtures_bundled, 1);
        assert_eq!(export_report.audio_files_bundled, 1);
        assert!(bundle_path.is_file());

        // Import into a clean AppState
        let dst_state = AppState::new_with_fixtures_dir(false, None);
        let extract_dir = temp_dir.join("extracted");
        let imported = dst_state
            .import_show_bundle_from_path(&bundle_path, Some(&extract_dir))
            .unwrap();
        assert_eq!(imported.snapshot.show.patch.len(), 2);
        assert_eq!(imported.summary.fixtures_imported, vec!["user/bundle_test_par.json"]);
        assert_eq!(imported.summary.audio_extracted.len(), 1);
        assert!(dst_state
            .fixture_library
            .read()
            .get_entry("user/bundle_test_par.json")
            .is_some());

        // Importing a bundle establishes a fresh project baseline (undo must NOT unload it)
        assert!(!imported.snapshot.can_undo);
        let after_undo = dst_state.undo().unwrap();
        assert_eq!(after_undo.show.patch.len(), 2);
        assert!(after_undo.toast.is_none());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn opening_project_clears_undo_history_so_ctrl_z_never_unloads_show() {
        let src = AppState::new_with_fixtures_dir(false, None);
        let _ = src.upsert_dimmer_palette(DimmerPaletteDef {
            id: "dp_saved".into(),
            name: "Saved 80%".into(),
            value_start: 0.8,
            value_end: 0.8,
        });
        let xml = src.export_show_xml_with_embedded().unwrap();

        let temp_path = std::env::temp_dir().join(format!(
            "taktlight_undo_guard_{}.takt.xml",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::write(&temp_path, &xml).unwrap();

        let dst = AppState::new_with_fixtures_dir(false, None);
        let opened = dst.open_project_path(&temp_path).unwrap();
        assert!(!opened.can_undo);
        assert!(!opened.can_redo);
        assert!(!opened.is_dirty);
        assert_eq!(opened.show.dimmer_palettes.len(), 1);

        // Make an edit, revert it manually, then press Undo repeatedly:
        // must stop at the opened project baseline, clear is_dirty, and never unload the project.
        let edited = dst
            .upsert_dimmer_palette(DimmerPaletteDef {
                id: "dp_temp".into(),
                name: "Temp".into(),
                value_start: 0.2,
                value_end: 0.2,
            })
            .unwrap();
        assert!(edited.is_dirty);
        let _ = dst.delete_dimmer_palette("dp_temp");
        for _ in 0..5 {
            let _ = dst.undo().unwrap();
        }
        let final_snap = dst.show_snapshot();
        assert!(!final_snap.can_undo);
        assert!(!final_snap.is_dirty);
        assert_eq!(final_snap.show.dimmer_palettes.len(), 1);
        assert_eq!(final_snap.show.dimmer_palettes[0].id, "dp_saved");

        // Redoing marks dirty again; saving marks clean; undoing then redoing returns to clean
        let redone = dst.redo().unwrap();
        assert!(redone.is_dirty);
        dst.on_project_saved(&temp_path);
        assert!(!dst.show_snapshot().is_dirty);
        let undone_after_save = dst.undo().unwrap();
        assert!(undone_after_save.is_dirty);
        let redone_to_saved = dst.redo().unwrap();
        assert!(!redone_to_saved.is_dirty);

        let _ = std::fs::remove_file(&temp_path);
    }

    #[test]
    fn linux_packaging_and_ci_workflows_are_configured() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let repo_root = manifest_dir
            .parent()
            .expect("src-tauri should have repo root parent");

        let tauri_conf_raw = std::fs::read_to_string(manifest_dir.join("tauri.conf.json"))
            .expect("tauri.conf.json should be readable");
        let tauri_conf: serde_json::Value =
            serde_json::from_str(&tauri_conf_raw).expect("tauri.conf.json should be valid JSON");

        assert_eq!(tauri_conf["bundle"]["category"], "Music");
        assert_eq!(tauri_conf["bundle"]["linux"]["deb"]["section"], "sound");
        assert!(tauri_conf["bundle"]["linux"]["appimage"].is_object());
        let icons = tauri_conf["bundle"]["icon"]
            .as_array()
            .expect("bundle.icon should be an array");
        assert!(
            icons
                .iter()
                .any(|v| v.as_str() == Some("icons/128x128.png")),
            "Linux desktop packaging requires PNG icons"
        );

        let ci_yml = std::fs::read_to_string(repo_root.join(".github/workflows/ci.yml"))
            .expect("ci.yml should be readable");
        assert!(ci_yml.contains("ubuntu-latest"));
        assert!(ci_yml.contains("libwebkit2gtk-4.1-dev"));
        assert!(ci_yml.contains("libasound2-dev"));
        assert!(ci_yml.contains("libayatana-appindicator3-dev"));

        let release_yml = std::fs::read_to_string(repo_root.join(".github/workflows/release.yml"))
            .expect("release.yml should be readable");
        assert!(release_yml.contains("build-linux:"));
        assert!(release_yml.contains("ubuntu-latest"));
        assert!(release_yml.contains("--bundles deb,appimage"));
        assert!(release_yml.contains("SHA256SUMS-linux.txt"));
        assert!(release_yml.contains("publish-release:"));

        let linux_script = std::fs::read_to_string(repo_root.join("scripts/build-linux-release.sh"))
            .expect("scripts/build-linux-release.sh should be readable");
        assert!(linux_script.contains("--bundles deb,appimage"));
    }

    #[test]
    fn unpatch_fixture_and_delete_group_prune_stale_runtime_and_show_references() {
        let state = AppState::new(false);
        let patched = state
            .patch_fixtures(
                "standard/rlcv3.json",
                "8 Segments (RGB + Dimmer)",
                "Tube",
                1,
                1,
                1,
                false,
            )
            .expect("patch fixture");
        let fx_id = patched.show.patch[0].id.clone();

        // Add group targeting the fixture, set mixer strip & runtime dimmer override, and identify the fixture
        state
            .upsert_group(FixtureGroupDef {
                id: "grp_stage".into(),
                name: "Stage".into(),
                targets: vec![fx_id.clone()],
                order: Default::default(),
            })
            .expect("upsert group");
        state.set_group_mixer_strip(
            "grp_stage",
            Some(GroupMixerStripDef {
                dimmer: 0.6,
                ..Default::default()
            }),
        );
        state.set_group_dimmer_override("grp_stage".into(), Some(0.4));
        state.set_identified_fixture(Some(fx_id.clone()));

        // 1. Unpatch fixture must clear identified_fixture_id AND prune fixture from groups[*].targets
        let after_unpatch = state.unpatch_fixture(&fx_id).expect("unpatch fixture");
        assert!(
            state.snapshot().identified_fixture_id.is_none(),
            "unpatching identified fixture must clear rt.identified_fixture_id"
        );
        let grp = after_unpatch
            .show
            .groups
            .iter()
            .find(|g| g.id == "grp_stage")
            .expect("group still exists");
        assert!(
            !grp.targets.contains(&fx_id),
            "unpatching fixture must remove its ID from show.groups[*].targets"
        );

        // Undo unpatch restores both fixture and its group target membership
        let after_undo_unpatch = state.undo().expect("undo unpatch");
        assert_eq!(after_undo_unpatch.show.patch.len(), 1);
        let grp_restored = after_undo_unpatch
            .show
            .groups
            .iter()
            .find(|g| g.id == "grp_stage")
            .unwrap();
        assert!(grp_restored.targets.contains(&fx_id));

        // 2. Delete group must clear rt.group_dimmer_overrides AND show.group_mixer_strips
        let after_del_grp = state.delete_group("grp_stage").expect("delete group");
        assert!(
            !state
                .snapshot()
                .group_dimmer_overrides
                .contains_key("grp_stage"),
            "deleting group must clear stale rt.group_dimmer_overrides entry"
        );
        assert!(
            !after_del_grp
                .show
                .group_mixer_strips
                .contains_key("grp_stage"),
            "deleting group must remove orphaned show.group_mixer_strips entry"
        );
    }

    #[test]
    fn validate_allowed_docs_url_enforces_origin_and_character_safety() {
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/guide/quickstart/"
        )
        .is_ok());
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/howto/api-and-mcp/#mcp-server-setup"
        )
        .is_ok());
        assert!(validate_allowed_docs_url(
            "https://github.com/nksb92/TaktLight/tree/main/examples"
        )
        .is_ok());
        assert!(validate_allowed_docs_url("http://127.0.0.1:8765/docs").is_ok());

        // Reject arbitrary origins, protocols, traversal, and shell metacharacters
        assert!(validate_allowed_docs_url("").is_err());
        assert!(validate_allowed_docs_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_allowed_docs_url("javascript:alert(1)").is_err());
        assert!(validate_allowed_docs_url("https://example.com/phishing").is_err());
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/guide/../secret"
        )
        .is_err());
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/guide/quickstart/&calc"
        )
        .is_err());
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/guide/quickstart/ --evil"
        )
        .is_err());
        assert!(validate_allowed_docs_url("http://127.0.0.1:8765@evil.com/phish").is_err());
        assert!(validate_allowed_docs_url("http://127.0.0.1:notaport/docs").is_err());
        assert!(validate_allowed_docs_url("http://127.0.0.1:0/docs").is_err());
        assert!(validate_allowed_docs_url("http://127.0.0.1:8765\\..\\secret").is_err());
    }

    #[test]
    fn pop_dialog_queue_file_consumes_fifo_paths_and_cancel_tokens() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let queue_path = std::env::temp_dir().join(format!("taktlight_dialog_queue_test_{unique}.txt"));

        // Missing file returns None without panicking
        assert_eq!(pop_dialog_queue_file(&queue_path), None);

        std::fs::write(
            &queue_path,
            "\n  examples/starter_wash_rig.takt.xml  \n__CANCEL__\nC:/tmp/exported.takt.zip\n\n",
        )
        .unwrap();

        assert_eq!(
            pop_dialog_queue_file(&queue_path),
            Some(DebugDialogOverride::Path(PathBuf::from(
                "examples/starter_wash_rig.takt.xml"
            )))
        );
        assert_eq!(
            pop_dialog_queue_file(&queue_path),
            Some(DebugDialogOverride::Cancel)
        );
        assert_eq!(
            pop_dialog_queue_file(&queue_path),
            Some(DebugDialogOverride::Path(PathBuf::from(
                "C:/tmp/exported.takt.zip"
            )))
        );
        // Queue is now empty, so subsequent calls fall back cleanly to None (real rfd dialog)
        assert_eq!(pop_dialog_queue_file(&queue_path), None);

        let _ = std::fs::remove_file(&queue_path);
    }

    #[test]
    fn phase1_autosave_tick_symphonia_file_energy_and_multicell_layout() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("taktlight_phase1_test_{unique}"));
        std::fs::create_dir_all(&dir).unwrap();

        let state = AppState::new(false);
        state.seed_default_studio_show();
        let show_path = dir.join("phase1.takt.xml");
        let xml = serialize_show_xml(&state.show_state.read()).unwrap();
        std::fs::write(&show_path, &xml).unwrap();
        *state.current_project_path.lock() = Some(show_path.clone());

        // 1) autosave_tick does not write when clean, and writes when dirty + threshold elapsed
        state.autosave_manager.lock().reset_clean(Instant::now());
        assert!(!state.autosave_tick());
        {
            let mut mgr = state.autosave_manager.lock();
            for _ in 0..20 {
                mgr.record_dirty_revision();
            }
        }
        assert!(state.autosave_tick());
        assert!(AutosaveManager::autosave_path(&show_path).exists());

        // 2) analyze_track_energy_from_file decodes a WAV file on disk via symphonia
        let chunks = generate_synthetic_drum_track_chunks(44_100, 124.0, 4.0, 0.05);
        let samples: Vec<i16> = chunks.iter().flatten().map(|s| (s * 32767.0) as i16).collect();
        let data_len = (samples.len() * 2) as u32;
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data_len).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&44_100u32.to_le_bytes());
        wav.extend_from_slice(&(44_100u32 * 2).to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_len.to_le_bytes());
        for s in &samples {
            wav.extend_from_slice(&s.to_le_bytes());
        }
        let wav_path = dir.join("beat.wav");
        std::fs::write(&wav_path, &wav).unwrap();
        let energy = state
            .analyze_track_energy_from_file(wav_path.to_str().unwrap(), 0.65)
            .unwrap();
        assert!(energy.duration_sec > 3.5);
        assert!(!energy.energy.is_empty());

        // 3) Multi-cell fixture auto-layout places columns >= scale_x apart (no horizontal overlap)
        let profile_id = state.fixture_library.read().list_summaries()[0].id.clone();
        let mode_name = state.fixture_library.read().list_summaries()[0].modes[0]
            .name
            .clone();
        let snap = state
            .patch_fixtures(&profile_id, &mode_name, "Bar", 8, 2, 1, false)
            .unwrap();
        let bars: Vec<_> = snap
            .show
            .patch
            .iter()
            .filter(|f| f.name.starts_with("Bar "))
            .collect();
        assert_eq!(bars.len(), 8);
        for i in 0..bars.len() {
            for j in (i + 1)..bars.len() {
                let dx = (bars[i].grid_pos.x - bars[j].grid_pos.x).abs();
                let dy = (bars[i].grid_pos.y - bars[j].grid_pos.y).abs();
                let min_x_sep = (bars[i].grid_pos.scale_x + bars[j].grid_pos.scale_x) * 0.5;
                assert!(
                    dy >= 0.10 || dx >= min_x_sep,
                    "bars {} and {} overlap: dx={dx:.3}, dy={dy:.3}, min_x_sep={min_x_sep:.3}",
                    bars[i].name,
                    bars[j].name
                );
            }
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drop11_rollover_defaults_false_file_uri_parses_and_flash_scene_releases_on_note_off() {
        // 1) DMX Universe Rollover Split defaults to false (#79)
        let state = AppState::new(false);
        assert!(!state.show_snapshot().rollover_enabled);

        // 2) Linux/Windows file:// URI decoding (#74)
        assert_eq!(
            parse_file_uri_to_path("file:///home/dj/My%20Track%20%231.mp3").as_deref(),
            Some("/home/dj/My Track #1.mp3")
        );
        assert_eq!(
            parse_file_uri_to_path("file://localhost/C:/Music/Set%201.wav").as_deref(),
            Some("C:/Music/Set 1.wav")
        );
        assert_eq!(parse_file_uri_to_path("https://example.com/a.mp3"), None);

        // 3) Momentary Flash SceneTrigger releases on MIDI NoteOff, while Toggle scene stays active (#77)
        let show = state.show_state.read().clone();
        let mut after = show.clone();
        after.scenes.push(SceneDef {
            id: "sc_flash_midi".into(),
            name: "Flash Hit".into(),
            bank: Some("FX".into()),
            priority: 20,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: Vec::new(),
            timeline_ref: None,
            target_group: Some("all".into()),
            flash_mode: true,
        });
        after.scenes.push(SceneDef {
            id: "sc_toggle_midi".into(),
            name: "Toggle Look".into(),
            bank: Some("FX".into()),
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: Vec::new(),
            timeline_ref: None,
            target_group: Some("all".into()),
            flash_mode: false,
        });
        after.midi_mappings.push(MidiBindingDef {
            id: "b_flash".into(),
            channel: 0,
            kind: MidiMessageKind::Note,
            number: 10,
            target: MidiTarget::SceneTrigger {
                scene_id: "sc_flash_midi".into(),
            },
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 5,
            feedback_off_value: 0,
            feedback_idle_value: Some(1),
            feedback_channel: Some(6),
        });
        after.midi_mappings.push(MidiBindingDef {
            id: "b_toggle".into(),
            channel: 0,
            kind: MidiMessageKind::Note,
            number: 11,
            target: MidiTarget::SceneTrigger {
                scene_id: "sc_toggle_midi".into(),
            },
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 5,
            feedback_off_value: 0,
            feedback_idle_value: Some(1),
            feedback_channel: Some(6),
        });
        state
            .execute_show_command(
                ShowCommand::ReplaceShowState {
                    before: Box::new(show),
                    after: Box::new(after),
                },
                None,
                false,
            )
            .unwrap();
        state.sync_midi_bindings_cache();

        // Press Flash pad -> active
        state.process_midi_event(
            MidiEvent::NoteOn { channel: 0, note: 10, velocity: 127 },
            Some(1.0),
        );
        assert!(state
            .runtime
            .load()
            .active_scenes
            .iter()
            .any(|s| s.scene_id == "sc_flash_midi" && s.release_t_sec.is_none()));

        // Release Flash pad -> released!
        state.process_midi_event(
            MidiEvent::NoteOff { channel: 0, note: 10, velocity: 0 },
            Some(1.2),
        );
        assert!(state
            .runtime
            .load()
            .active_scenes
            .iter()
            .all(|s| s.scene_id != "sc_flash_midi" || s.release_t_sec.is_some()));

        // Press Toggle pad -> active; Release Toggle pad -> STILL active!
        state.process_midi_event(
            MidiEvent::NoteOn { channel: 0, note: 11, velocity: 127 },
            Some(2.0),
        );
        state.process_midi_event(
            MidiEvent::NoteOff { channel: 0, note: 11, velocity: 0 },
            Some(2.1),
        );
        assert!(state
            .runtime
            .load()
            .active_scenes
            .iter()
            .any(|s| s.scene_id == "sc_toggle_midi" && s.release_t_sec.is_none()));
    }
}
