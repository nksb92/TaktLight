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
    clamp_priority, deserialize_show_xml, serialize_show_xml, BeamPaletteDef, ColorPaletteDef,
    DimmerPaletteDef, DurationUnit, FixtureGroupDef, FxBlockDef, GroupMixerStripDef, HazerLaneDef,
    LiveFaderDef, LiveFaderSource, PositionFixtureOverride, PositionPaletteDef, SceneDef,
    ShowState, TimelineDef,
};
use taktlight_engine::state::plan::{CompiledCell, RenderPlan, UniverseConfig};
use taktlight_engine::state::runtime::{
    AimHighlightRuntime, AudioReactiveRuntime, CalibrationPreviewRuntime, LiveBeamOverride,
    LivePositionOverride, PaletteOverrideRuntime, RuntimeControl,
};
use taktlight_engine::sync::link::AbletonLinkService;
use taktlight_engine::sync::{ExternalSyncSource, ExternalSyncStatus, MidiClockTracker};
use taktlight_engine::telemetry::jitter::JitterStats;

use super::*;

impl AppState {
    pub fn set_live_position_override(
        &self,
        target: String,
        pan: f32,
        tilt: f32,
    ) -> EngineSnapshotDto {
        self.set_live_position_override_ex(target, pan, tilt, 0.0, 0.0, BTreeMap::new())
    }

    pub fn set_live_position_override_ex(
        &self,
        target: String,
        pan: f32,
        tilt: f32,
        pan_fan: f32,
        tilt_fan: f32,
        fixture_overrides: BTreeMap<String, PositionFixtureOverride>,
    ) -> EngineSnapshotDto {
        self.update_runtime(|rt| {
            rt.set_live_position_override_ex(
                target,
                pan,
                tilt,
                pan_fan,
                tilt_fan,
                fixture_overrides,
            )
        });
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

    pub fn set_calibration_preview(
        &self,
        preview: Option<CalibrationPreviewRuntime>,
    ) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_calibration_preview(preview));
        self.snapshot()
    }

    pub fn set_aim_highlight(&self, highlight: Option<AimHighlightRuntime>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_aim_highlight(highlight));
        self.snapshot()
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
            let prev = show.hazer_lanes.iter().find(|h| h.id == lane.id).cloned();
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
                label: format!(
                    "Upsert hazer lane {} (auto-create U{})",
                    lane.name, lane.universe
                ),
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
        self.execute_show_command(cmd, Some("Updated hazer safety lane".to_string()), false)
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
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("hazer_arm_changed"));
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
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("hazer_level_changed"));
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
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("hazer_burst_triggered"));
        Ok(self.snapshot())
    }

    pub fn stop_hazer_burst(&self, lane_id: &str) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| rt.stop_hazer_burst(lane_id, t_now));
        self.refresh_midi_feedback();
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("hazer_burst_stopped"));
        self.snapshot()
    }

    pub fn disarm_all_hazers(&self) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| rt.disarm_all_hazers(t_now));
        self.refresh_midi_feedback();
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("hazer_disarm_all"));
        self.snapshot()
    }

    pub fn set_live_fade_override(&self, fade_sec: Option<f32>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_live_fade_override(fade_sec));
        self.snapshot()
    }

    pub fn set_quick_color_override(&self, hex: Option<String>) -> EngineSnapshotDto {
        self.update_runtime(|rt| rt.set_quick_color_override(hex));
        self.snapshot()
    }

    pub fn set_live_fader(
        &self,
        fader_id: String,
        value: f32,
        t_sec: Option<f64>,
    ) -> Result<EngineSnapshotDto, String> {
        let key = fader_id.trim().to_string();
        if key.is_empty() {
            return Err("Live fader id cannot be empty".to_string());
        }
        let is_group_dimmer = self
            .plan
            .load()
            .live_faders
            .iter()
            .find(|f| f.id == key)
            .map(|f| {
                matches!(
                    f.source,
                    taktlight_engine::state::plan::CompiledLiveFaderSource::GroupDimmer { .. }
                )
            })
            .unwrap_or(false);
        let t_now = t_sec.unwrap_or_else(|| self.app_epoch.elapsed().as_secs_f64());
        self.midi_soft_takeover
            .lock()
            .notify_software_value_changed(&format!("fader:{key}"));
        self.update_runtime(|rt| rt.set_live_fader(key.clone(), value, is_group_dimmer, t_now));
        self.refresh_midi_feedback();
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("live_fader_changed"));
        Ok(self.snapshot())
    }

    pub fn upsert_live_fader(&self, mut fader: LiveFaderDef) -> Result<ShowSnapshotDto, String> {
        fader.id = fader.id.trim().to_string();
        fader.name = fader.name.trim().to_string();
        if fader.id.is_empty() {
            return Err("Live fader id cannot be empty".to_string());
        }
        if fader.name.is_empty() {
            fader.name = fader.id.clone();
        }
        fader.priority = clamp_priority(fader.priority);
        fader.color = fader
            .color
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty());

        let missing_universes: Vec<UniverseConfig> = {
            let show = self.show_state.read();
            match &mut fader.source {
                LiveFaderSource::RawDmx { channels, .. } => {
                    channels.retain(|c| c.universe >= 1 && (1..=512).contains(&c.channel));
                    if channels.is_empty() {
                        return Err(
                            "Raw DMX fader must include at least one valid universe:channel (1..=512)"
                                .to_string(),
                        );
                    }
                    let mut needed: Vec<u16> = channels
                        .iter()
                        .map(|c| c.universe)
                        .filter(|u| {
                            !show
                                .network_outputs
                                .universes
                                .iter()
                                .any(|cfg| cfg.id == *u)
                        })
                        .collect();
                    needed.sort_unstable();
                    needed.dedup();
                    let template = show
                        .network_outputs
                        .universes
                        .iter()
                        .max_by_key(|u| u.id)
                        .cloned()
                        .unwrap_or_else(|| {
                            UniverseConfig::new(
                                1,
                                taktlight_engine::state::plan::ProtocolKind::ArtNet {
                                    mode:
                                        taktlight_engine::state::plan::ArtNetOutputMode::Broadcast,
                                    net: 0,
                                    subnet: 0,
                                    uni: 0,
                                },
                            )
                        });
                    needed
                        .into_iter()
                        .map(|u| taktlight_engine::show::patch::inherit_next_universe(&template, u))
                        .collect()
                }
                LiveFaderSource::SceneIntensity { scene_id } => {
                    *scene_id = scene_id.trim().to_string();
                    if scene_id.is_empty() {
                        return Err("Scene fader requires a scene_id".to_string());
                    }
                    if let Some(sc) = show.scenes.iter().find(|s| s.id == *scene_id) {
                        fader.priority = clamp_priority(sc.priority);
                    }
                    Vec::new()
                }
                LiveFaderSource::GroupDimmer { group_id } => {
                    *group_id = group_id.trim().to_string();
                    if group_id.is_empty() {
                        return Err("Group dimmer fader requires a group_id".to_string());
                    }
                    Vec::new()
                }
            }
        };

        let before = self
            .show_state
            .read()
            .live_faders
            .iter()
            .find(|f| f.id == fader.id)
            .cloned();
        let cmd = if missing_universes.is_empty() {
            ShowCommand::UpsertLiveFader {
                before,
                after: fader,
            }
        } else {
            let mut commands: Vec<ShowCommand> = missing_universes
                .into_iter()
                .map(|u| ShowCommand::ConfigureUniverse {
                    before: None,
                    after: u,
                })
                .collect();
            commands.push(ShowCommand::UpsertLiveFader {
                before,
                after: fader,
            });
            ShowCommand::Batch {
                label: "Upsert live fader (auto-create universes)".to_string(),
                commands,
            }
        };
        self.execute_show_command(cmd, Some("Updated live fader".to_string()), false)
    }

    pub fn delete_live_fader(&self, fader_id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .live_faders
            .iter()
            .find(|f| f.id == fader_id)
            .cloned()
            .ok_or_else(|| format!("Live fader '{fader_id}' not found"))?;
        self.update_runtime(|rt| rt.clear_live_fader(fader_id));
        self.execute_show_command(
            ShowCommand::DeleteLiveFader { removed },
            Some("Removed live fader".to_string()),
            false,
        )
    }

    pub fn reorder_live_faders(&self, ordered_ids: Vec<String>) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().live_faders.clone();
        let mut after = Vec::with_capacity(before.len());
        for id in &ordered_ids {
            if let Some(f) = before.iter().find(|item| &item.id == id) {
                if !after.iter().any(|item: &LiveFaderDef| item.id == f.id) {
                    after.push(f.clone());
                }
            }
        }
        for f in &before {
            if !after.iter().any(|item| item.id == f.id) {
                after.push(f.clone());
            }
        }
        self.execute_show_command(
            ShowCommand::ReorderLiveFaders { before, after },
            Some("Reordered live faders".to_string()),
            false,
        )
    }

    pub(crate) fn resolve_cue_list_steps_from_plan(
        plan: &taktlight_engine::state::plan::RenderPlan,
        scene_id: &str,
    ) -> Option<(Vec<taktlight_engine::show::xml::SceneSequenceStepDef>, bool)> {
        let scene = plan.scenes.iter().find(|s| s.id == scene_id)?;
        for block_id in &scene.block_refs {
            let Some(block) = plan.fx_blocks.iter().find(|b| &b.id == block_id) else {
                continue;
            };
            for el in &block.elements {
                if let taktlight_engine::show::xml::FxElementDef::SceneSequence {
                    steps,
                    clear_color_mix_on_go,
                    ..
                } = el
                {
                    return Some((steps.clone(), *clear_color_mix_on_go));
                }
            }
        }
        None
    }

    pub fn set_live_color_var(&self, slot: &str, hex: String) -> Result<EngineSnapshotDto, String> {
        let normalized = hex.trim().to_uppercase();
        if normalized.is_empty() {
            return Err("Color hex cannot be empty".to_string());
        }
        let is_accent = match slot.trim().to_ascii_lowercase().as_str() {
            "accent" => true,
            "main" => false,
            other => {
                return Err(format!(
                    "Unknown color variable slot '{other}' (expected 'main' or 'accent')"
                ))
            }
        };
        // Update RuntimeControl immediately for zero-latency 44 Hz playback
        self.update_runtime(|rt| rt.set_live_color_var(is_accent, normalized.clone()));
        // Also persist on ShowState so saving .takt.xml preserves the active MAIN/ACCENT hex
        {
            let mut show = self.show_state.write();
            if is_accent {
                show.live_accent_color = normalized;
            } else {
                show.live_main_color = normalized;
            }
        }
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("color_mix_var_changed"));
        Ok(self.snapshot())
    }

    pub fn set_color_mix_override(
        &self,
        target_group: String,
        hex: String,
        fade_sec: Option<f32>,
    ) -> Result<EngineSnapshotDto, String> {
        let target = target_group.trim().to_string();
        let color = hex.trim().to_uppercase();
        if target.is_empty() || color.is_empty() {
            return Err("target_group and hex must be non-empty".to_string());
        }
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            let fade = fade_sec
                .or(rt.live_fade_override_sec)
                .unwrap_or(0.25)
                .max(0.0);
            rt.set_color_mix_override(&target, &color, fade, t_now);
        });
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("color_mix_override_set"));
        Ok(self.snapshot())
    }

    pub fn release_color_mix_override(
        &self,
        target_group: String,
        fade_sec: Option<f32>,
    ) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            let fade = fade_sec
                .or(rt.live_fade_override_sec)
                .unwrap_or(0.25)
                .max(0.0);
            rt.release_color_mix_override(&target_group, fade, t_now);
        });
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("color_mix_override_released"));
        self.snapshot()
    }

    pub fn clear_color_mix_overrides(&self, fade_sec: Option<f32>) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            let fade = fade_sec
                .or(rt.live_fade_override_sec)
                .unwrap_or(0.25)
                .max(0.0);
            rt.clear_all_color_mix_overrides(fade, t_now);
        });
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("color_mix_cleared"));
        self.snapshot()
    }

    pub fn upsert_color_list(
        &self,
        mut list: taktlight_engine::show::xml::LiveColorListDef,
    ) -> Result<ShowSnapshotDto, String> {
        list.id = list.id.trim().to_string();
        list.name = list.name.trim().to_string();
        if list.id.is_empty() || list.name.is_empty() {
            return Err("Color list id and name must be non-empty".to_string());
        }
        for sw in &mut list.swatches {
            sw.hex = sw.hex.trim().to_uppercase();
            sw.name = if sw.name.trim().is_empty() {
                sw.hex.clone()
            } else {
                sw.name.trim().to_string()
            };
        }
        list.swatches.retain(|sw| !sw.hex.is_empty());
        let previous = self
            .show_state
            .read()
            .color_lists
            .iter()
            .find(|l| l.id == list.id)
            .cloned();
        self.execute_show_command(
            ShowCommand::UpsertColorList { previous, list },
            Some("Saved color list".to_string()),
            false,
        )
    }

    pub fn delete_color_list(&self, list_id: &str) -> Result<ShowSnapshotDto, String> {
        let (removed, prev_active_id) = {
            let show = self.show_state.read();
            let removed = show
                .color_lists
                .iter()
                .find(|l| l.id == list_id)
                .cloned()
                .ok_or_else(|| format!("Color list '{list_id}' not found"))?;
            (removed, show.active_color_list_id.clone())
        };
        self.execute_show_command(
            ShowCommand::DeleteColorList {
                removed,
                prev_active_id,
            },
            Some("Deleted color list".to_string()),
            false,
        )
    }

    pub fn set_active_color_list(
        &self,
        list_id: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let normalized = list_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let (prev_main, prev_accent, prev_active_list_id) = {
            let show = self.show_state.read();
            (
                show.live_main_color.clone(),
                show.live_accent_color.clone(),
                show.active_color_list_id.clone(),
            )
        };
        self.execute_show_command(
            ShowCommand::SetLiveColorMixConfig {
                prev_main: prev_main.clone(),
                prev_accent: prev_accent.clone(),
                prev_active_list_id,
                next_main: prev_main,
                next_accent: prev_accent,
                next_active_list_id: normalized,
            },
            Some("Switched color list".to_string()),
            false,
        )
    }

    pub fn cue_list_load(&self, scene_id: Option<String>) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            let fade = rt.live_fade_override_sec.unwrap_or(0.25).max(0.0);
            rt.cue_list.load(scene_id, t_now, fade);
        });
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("cue_list_loaded"));
        self.snapshot()
    }

    pub fn cue_list_go(&self, fade_sec: Option<f32>) -> Result<EngineSnapshotDto, String> {
        let plan = self.plan.load();
        let loaded_id = self
            .runtime
            .load()
            .cue_list
            .loaded_scene_id
            .clone()
            .ok_or_else(|| "No Cue List loaded".to_string())?;
        let (steps, clear_color_mix) = Self::resolve_cue_list_steps_from_plan(&plan, &loaded_id)
            .ok_or_else(|| format!("Loaded Cue List '{loaded_id}' has no sequence steps"))?;
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            let eff_fade = fade_sec.or(rt.live_fade_override_sec);
            rt.cue_list.go(&steps, eff_fade, t_now);
            if clear_color_mix {
                let cm_fade = eff_fade.unwrap_or(0.25).max(0.0);
                rt.clear_all_color_mix_overrides(cm_fade, t_now);
            }
        });
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("cue_list_go"));
        Ok(self.snapshot())
    }

    pub fn cue_list_back(&self, fade_sec: Option<f32>) -> Result<EngineSnapshotDto, String> {
        let plan = self.plan.load();
        let loaded_id = self
            .runtime
            .load()
            .cue_list
            .loaded_scene_id
            .clone()
            .ok_or_else(|| "No Cue List loaded".to_string())?;
        let (steps, _clear_color_mix) =
            Self::resolve_cue_list_steps_from_plan(&plan, &loaded_id)
                .ok_or_else(|| format!("Loaded Cue List '{loaded_id}' has no sequence steps"))?;
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            let eff_fade = fade_sec.or(rt.live_fade_override_sec);
            rt.cue_list.back(&steps, eff_fade, t_now);
        });
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("cue_list_back"));
        Ok(self.snapshot())
    }

    pub fn cue_list_jump(
        &self,
        step_index: usize,
        fade_sec: Option<f32>,
    ) -> Result<EngineSnapshotDto, String> {
        let plan = self.plan.load();
        let loaded_id = self
            .runtime
            .load()
            .cue_list
            .loaded_scene_id
            .clone()
            .ok_or_else(|| "No Cue List loaded".to_string())?;
        let (steps, clear_color_mix) = Self::resolve_cue_list_steps_from_plan(&plan, &loaded_id)
            .ok_or_else(|| format!("Loaded Cue List '{loaded_id}' has no sequence steps"))?;
        if step_index >= steps.len() {
            return Err(format!("Cue step index {step_index} out of bounds"));
        }
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            let eff_fade = fade_sec.or(rt.live_fade_override_sec);
            rt.cue_list.jump(step_index, &steps, eff_fade, t_now);
            if clear_color_mix {
                let cm_fade = eff_fade.unwrap_or(0.25).max(0.0);
                rt.clear_all_color_mix_overrides(cm_fade, t_now);
            }
        });
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("cue_list_jump"));
        Ok(self.snapshot())
    }

    pub fn cue_list_stop(&self, fade_sec: Option<f32>) -> EngineSnapshotDto {
        let t_now = self.app_epoch.elapsed().as_secs_f64();
        self.update_runtime(|rt| {
            let fade = fade_sec
                .or(rt.live_fade_override_sec)
                .unwrap_or(0.25)
                .max(0.0);
            rt.cue_list.stop(t_now, fade);
        });
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("cue_list_stopped"));
        self.snapshot()
    }

    pub fn upsert_live_tab(
        &self,
        mut tab: taktlight_engine::show::xml::LiveTabDef,
    ) -> Result<ShowSnapshotDto, String> {
        tab.id = tab.id.trim().to_string();
        tab.name = tab.name.trim().to_string();
        if tab.id.is_empty() || tab.name.is_empty() {
            return Err("Live tab id and name must be non-empty".to_string());
        }
        let previous = self
            .show_state
            .read()
            .live_tabs
            .iter()
            .find(|t| t.id == tab.id)
            .cloned();
        self.execute_show_command(
            ShowCommand::UpsertLiveTab { previous, tab },
            Some("Updated Custom Live Tab".to_string()),
            false,
        )
    }

    pub fn delete_live_tab(&self, tab_id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .live_tabs
            .iter()
            .find(|t| t.id == tab_id)
            .cloned()
            .ok_or_else(|| format!("Custom Live Tab '{tab_id}' not found"))?;
        self.execute_show_command(
            ShowCommand::DeleteLiveTab { removed },
            Some("Deleted Custom Live Tab".to_string()),
            false,
        )
    }

    pub fn reorder_live_tabs(&self, ordered_ids: Vec<String>) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().live_tabs.clone();
        let mut after = Vec::with_capacity(before.len());
        for id in &ordered_ids {
            if let Some(t) = before.iter().find(|item| &item.id == id) {
                if !after
                    .iter()
                    .any(|item: &taktlight_engine::show::xml::LiveTabDef| item.id == t.id)
                {
                    after.push(t.clone());
                }
            }
        }
        for t in &before {
            if !after.iter().any(|item| item.id == t.id) {
                after.push(t.clone());
            }
        }
        self.execute_show_command(
            ShowCommand::ReorderLiveTabs { before, after },
            Some("Reordered Custom Live Tabs".to_string()),
            false,
        )
    }
}
