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
    pub(crate) fn persist_local_live_io_config(&self) {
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

    pub(crate) fn build_midi_feedback_snapshot(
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
        let live_fader_values: HashMap<String, f32> = rt
            .live_fader_values
            .iter()
            .map(|(id, &v)| (id.clone(), v))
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
            live_fader_values,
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
            let _ = self
                .api_events_tx
                .send(ApiEvent::runtime_updated("midi_bank_changed"));
        }
        self.snapshot()
    }

    pub fn set_midi_soft_takeover(&self, enabled: bool) -> EngineSnapshotDto {
        self.midi_soft_takeover.lock().set_enabled(enabled);
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("midi_soft_takeover_changed"));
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

    pub fn upsert_midi_binding(&self, binding: MidiBindingDef) -> Result<ShowSnapshotDto, String> {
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
    pub(crate) fn dispatch_midi_event_shared(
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
                    MidiTarget::LiveFader { fader_id } => {
                        let cur = rt_now
                            .live_fader_values
                            .get(fader_id)
                            .copied()
                            .unwrap_or(0.0);
                        soft_takeover.lock().latch_learned_fader(
                            channel,
                            number,
                            &format!("fader:{fader_id}"),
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
                if let Some(existing) = after.midi_mappings.iter_mut().find(|b| b.id == binding.id)
                {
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
                    MidiAction::SetLiveFader { fader_id, value } => {
                        let is_group_dimmer = cur_plan
                            .live_faders
                            .iter()
                            .find(|f| f.id == *fader_id)
                            .map(|f| {
                                matches!(
                                    f.source,
                                    taktlight_engine::state::plan::CompiledLiveFaderSource::GroupDimmer { .. }
                                )
                            })
                            .unwrap_or(false);
                        let default_val = if is_group_dimmer { 1.0 } else { 0.0 };
                        let cur_val = next
                            .live_fader_values
                            .get(fader_id)
                            .copied()
                            .unwrap_or(default_val);
                        let apply_val = if let Some((ch, cc)) = cc_origin {
                            soft_takeover.lock().evaluate_cc(
                                ch,
                                cc,
                                &format!("fader:{fader_id}"),
                                *value,
                                cur_val,
                            )
                        } else {
                            Some(*value)
                        };
                        if let Some(v) = apply_val {
                            next.set_live_fader(fader_id.clone(), v, is_group_dimmer, t_now);
                        }
                    }
                    MidiAction::CueGo => {
                        if let Some(loaded_id) = next.cue_list.loaded_scene_id.clone() {
                            if let Some((steps, clear_cm)) =
                                AppState::resolve_cue_list_steps_from_plan(&cur_plan, &loaded_id)
                            {
                                let eff_fade = next.live_fade_override_sec;
                                next.cue_list.go(&steps, eff_fade, t_now);
                                if clear_cm {
                                    next.clear_all_color_mix_overrides(
                                        eff_fade.unwrap_or(0.25).max(0.0),
                                        t_now,
                                    );
                                }
                            }
                        }
                    }
                    MidiAction::CueBack => {
                        if let Some(loaded_id) = next.cue_list.loaded_scene_id.clone() {
                            if let Some((steps, _)) =
                                AppState::resolve_cue_list_steps_from_plan(&cur_plan, &loaded_id)
                            {
                                let eff_fade = next.live_fade_override_sec;
                                next.cue_list.back(&steps, eff_fade, t_now);
                            }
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
                        let fb = active_prof
                            .as_ref()
                            .map(|p| p.fallback_bpm)
                            .unwrap_or(120.0);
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

    pub fn connect_midi_input(
        &self,
        port_name: Option<String>,
    ) -> Result<EngineSnapshotDto, String> {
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

    pub fn connect_midi_output(
        &self,
        port_name: Option<String>,
    ) -> Result<EngineSnapshotDto, String> {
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
}
