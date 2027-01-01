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
            self.update_runtime(|rt| {
                rt.set_audio_reactive_runtime(AudioReactiveRuntime::default())
            });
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
                let active_prof = resolve_active_energy_profile(&profiles, ap.active_profile_id());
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
                let active_prof = resolve_active_energy_profile(&profiles, ap.active_profile_id());
                let fb = active_prof
                    .as_ref()
                    .map(|p| p.fallback_bpm)
                    .unwrap_or(120.0);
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

    pub(crate) fn sync_running_autopilot_with_profile(&self) {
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
        let valid_palettes: Vec<String> =
            plan.color_palettes.iter().map(|p| p.id.clone()).collect();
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
                    logging::log_warn(&format!("Auto-Pilot stop audio capture warning: {err}"));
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
                    self.live_audio_capture
                        .lock()
                        .update_config_only(auto_cfg.clone());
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
                    logging::log_warn(&format!("Auto-Pilot beat sync enable warning: {err}"));
                    self.live_audio_capture
                        .lock()
                        .update_config_only(synced_cfg);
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
        let valid_palettes: Vec<String> =
            plan.color_palettes.iter().map(|p| p.id.clone()).collect();
        let fb = target_profile
            .as_ref()
            .map(|p| p.fallback_bpm)
            .unwrap_or(120.0);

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
        let active_id = self
            .autopilot
            .lock()
            .active_profile_id()
            .map(str::to_string);
        let profile = resolve_active_energy_profile(&profiles, active_id.as_deref())
            .ok_or_else(|| "No Energy Profile configured in show".to_string())?;
        let valid_scenes: Vec<String> = plan.scenes.iter().map(|s| s.id.clone()).collect();
        let valid_palettes: Vec<String> =
            plan.color_palettes.iter().map(|p| p.id.clone()).collect();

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
        let active_id = self
            .autopilot
            .lock()
            .active_profile_id()
            .map(str::to_string);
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
        self.update_runtime(|rt| {
            rt.set_timeline_transport(timeline_id, playing, playhead_sec, t_now)
        });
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
            return Err(format!(
                "invalid sample rate {sample_rate}: must be >= 8000"
            ));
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
