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

use super::*;

impl AppState {
    pub fn new(start_engine_thread: bool) -> Self {
        let fixtures_dir = if start_engine_thread {
            resolve_default_fixtures_dir()
        } else {
            None
        };
        Self::new_with_fixtures_dir(start_engine_thread, fixtures_dir)
    }

    pub fn new_with_fixtures_dir(start_engine_thread: bool, fixtures_dir: Option<PathBuf>) -> Self {
        if let Some(ref dir) = fixtures_dir {
            let _ = std::fs::create_dir_all(dir.join("user"));
        }
        let fixture_library = RwLock::new(FixtureLibrary::load(fixtures_dir.as_deref()));
        let show_state = Arc::new(RwLock::new(ShowState::default()));
        let undo_history = Arc::new(Mutex::new(UndoHistory::default()));
        let initial_plan = {
            let show = show_state.read();
            let lib = fixture_library.read();
            compile_render_plan(1, &show, &lib)
                .unwrap_or_else(|_| RenderPlan::default_studio_plan())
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
            allow_lan_bind: initial_live_io.api_allow_lan_bind,
        };
        let initial_osc_cfg = initial_live_io.osc_config.clone();
        let initial_dmx_in_cfg = initial_live_io.dmx_input_config.clone();
        let initial_streamdeck_cfg = initial_live_io.streamdeck_config.clone();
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
                        let fb = active_prof
                            .as_ref()
                            .map(|p| p.fallback_bpm)
                            .unwrap_or(120.0);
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
                allow_lan_bind: initial_api_cfg.allow_lan_bind,
            })),
            external_control: external_control::ExternalControlHub::new(
                uuid::Uuid::new_v4().into_bytes(),
            ),
        }));
        state.sync_midi_bindings_cache();
        if start_engine_thread {
            if initial_api_cfg.enabled {
                if let Err(err) = state.configure_local_api(initial_api_cfg) {
                    logging::log_warn(&format!("Startup Local API restore warning: {err}"));
                }
            }
            if initial_osc_cfg.enabled {
                if let Err(err) = state.configure_osc(initial_osc_cfg) {
                    logging::log_warn(&format!("Startup OSC restore warning: {err}"));
                }
            }
            if initial_dmx_in_cfg.enabled {
                if let Err(err) = state.configure_dmx_input(initial_dmx_in_cfg) {
                    logging::log_warn(&format!("Startup DMX-In restore warning: {err}"));
                }
            }
            if initial_streamdeck_cfg.enabled {
                let _ = state.configure_streamdeck(initial_streamdeck_cfg);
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
            ("pal_police", "Emergency Red Blue", &["#FF0000", "#0033FF"]),
            ("pal_uv", "UV Violet", &["#3A0088", "#9D00FF", "#FF4DFF"]),
            ("pal_rgb", "RGB Primary", &["#FF0000", "#00FF00", "#0000FF"]),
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

    pub(crate) fn store_compiled_plan(&self, compiled: RenderPlan) {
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
            rt.calibration_preview = None;
            rt.aim_highlight = None;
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
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("runtime_changed"));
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

    pub fn configure_local_api(&self, cfg: LocalApiConfigDto) -> Result<LocalApiStatusDto, String> {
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
            io_cfg.api_allow_lan_bind = effective_cfg.allow_lan_bind;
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
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("output_enabled"));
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
        let cleaned_port = port.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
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
            let fb = active_prof
                .as_ref()
                .map(|p| p.fallback_bpm)
                .unwrap_or(120.0);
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
            let fb = active_prof
                .as_ref()
                .map(|p| p.fallback_bpm)
                .unwrap_or(120.0);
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
            live_fader_values: rt.live_fader_values.clone(),
            live_main_color: rt
                .effective_main_color_hex(&plan.live_main_color)
                .to_string(),
            live_accent_color: rt
                .effective_accent_color_hex(&plan.live_accent_color)
                .to_string(),
            color_mix_overrides: rt
                .color_mix_overrides
                .iter()
                .filter(|ov| !ov.is_finished(t_now))
                .cloned()
                .collect(),
            cue_list: {
                let mut cl = rt.cue_list.clone();
                cl.prune_finished(t_now);
                cl
            },
            active_timeline_id: rt.active_timeline_id.clone(),
            timeline_playing: rt.timeline_playing,
            timeline_playhead_sec: if external_sync.source == ExternalSyncSource::ArtTimeCode {
                match (tel.last_arttimecode, tel.last_arttimecode_sec) {
                    (Some(tc), Some(rx_t)) if (-0.05..=1.0).contains(&(t_now - rx_t)) => {
                        (tc.to_seconds() + (t_now - rx_t).max(0.0) + rt.latency_offset_ms / 1000.0)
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
            external_control: self.external_control.status(),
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
            calibration_preview: rt.calibration_preview.clone(),
            aim_highlight: rt.aim_highlight.clone(),
        }
    }

    pub(crate) fn collect_missing_fixtures(&self, show: &ShowState) -> Vec<MissingFixtureDto> {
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

    pub(crate) fn build_show_snapshot(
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
        let revision = history.execute(&mut show, cmd).map_err(|e| e.to_string())?;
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
}
