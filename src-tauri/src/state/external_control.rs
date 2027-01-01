use std::sync::Arc;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use taktlight_engine::audio::autopilot::EnergyAutoPilotConfig;
use taktlight_engine::protocol::dmx_input::{
    DmxInputConfig, DmxInputEvent, DmxInputManager, DmxInputMergeFrame, DmxInputStatus,
    DmxInputTriggerTarget,
};
use taktlight_engine::protocol::streamdeck::{
    StreamDeckConfig, StreamDeckEvent, StreamDeckManager, StreamDeckStatus,
};
use taktlight_engine::sync::osc::{OscAction, OscBridge, OscConfig, OscStatus};

use crate::api::schemas::ApiEvent;
use crate::live_io::save_local_live_io_config;

use super::AppState;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct ExternalControlStatusDto {
    pub osc: OscStatus,
    pub dmx_input: DmxInputStatus,
    pub streamdeck: StreamDeckStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct ExternalControlConfigsDto {
    pub osc: OscConfig,
    pub dmx_input: DmxInputConfig,
    pub streamdeck: StreamDeckConfig,
}

pub struct ExternalControlHub {
    pub osc: Mutex<OscBridge>,
    pub dmx_input: Mutex<DmxInputManager>,
    pub streamdeck: Mutex<StreamDeckManager>,
}

impl ExternalControlHub {
    pub fn new(local_sacn_cid: [u8; 16]) -> Self {
        Self {
            osc: Mutex::new(OscBridge::new()),
            dmx_input: Mutex::new(DmxInputManager::new(local_sacn_cid)),
            streamdeck: Mutex::new(StreamDeckManager::new_os()),
        }
    }

    pub fn status(&self) -> ExternalControlStatusDto {
        ExternalControlStatusDto {
            osc: self.osc.lock().status(),
            dmx_input: self.dmx_input.lock().status(),
            streamdeck: self.streamdeck.lock().status(),
        }
    }

    pub fn configs(&self) -> ExternalControlConfigsDto {
        ExternalControlConfigsDto {
            osc: self.osc.lock().config(),
            dmx_input: self.dmx_input.lock().config(),
            streamdeck: self.streamdeck.lock().config(),
        }
    }

    pub fn stop_all(&self) {
        self.osc.lock().stop();
        self.dmx_input.lock().stop();
        self.streamdeck.lock().stop();
    }
}

impl AppState {
    pub fn external_control_status(&self) -> ExternalControlStatusDto {
        self.external_control.status()
    }

    pub fn external_control_configs(&self) -> ExternalControlConfigsDto {
        self.external_control.configs()
    }

    pub fn configure_osc(&self, cfg: OscConfig) -> Result<ExternalControlStatusDto, String> {
        let app_cb = self.clone();
        self.external_control.osc.lock().configure(
            cfg.clone(),
            Arc::new(move |act| app_cb.dispatch_osc_action(act)),
        )?;
        {
            let mut io_cfg = self.live_io_config.lock();
            io_cfg.osc_config = cfg;
            if let Some(ref path) = *self.live_io_config_file.lock() {
                save_local_live_io_config(path, &io_cfg);
            }
        }
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("osc_configured"));
        Ok(self.external_control.status())
    }

    pub fn configure_dmx_input(
        &self,
        cfg: DmxInputConfig,
    ) -> Result<ExternalControlStatusDto, String> {
        let app_cb = self.clone();
        let enabled = cfg.enabled;
        self.external_control.dmx_input.lock().configure(
            cfg.clone(),
            Arc::new(move |ev| app_cb.dispatch_dmx_input_event(ev)),
        )?;
        if !enabled {
            self.update_runtime(|rt| rt.dmx_input_frames.clear());
        }
        {
            let mut io_cfg = self.live_io_config.lock();
            io_cfg.dmx_input_config = cfg;
            if let Some(ref path) = *self.live_io_config_file.lock() {
                save_local_live_io_config(path, &io_cfg);
            }
        }
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("dmx_input_configured"));
        Ok(self.external_control.status())
    }

    pub fn configure_streamdeck(&self, cfg: StreamDeckConfig) -> ExternalControlStatusDto {
        let app_cb = self.clone();
        self.external_control.streamdeck.lock().configure(
            cfg.clone(),
            Arc::new(move |ev| app_cb.dispatch_streamdeck_event(ev)),
        );
        {
            let mut io_cfg = self.live_io_config.lock();
            io_cfg.streamdeck_config = cfg;
            if let Some(ref path) = *self.live_io_config_file.lock() {
                save_local_live_io_config(path, &io_cfg);
            }
        }
        let _ = self
            .api_events_tx
            .send(ApiEvent::runtime_updated("streamdeck_configured"));
        self.external_control.status()
    }

    pub(crate) fn dispatch_osc_action(&self, action: OscAction) {
        match action {
            OscAction::GrandMaster(v) => {
                let _ = self.set_grand_master(v);
            }
            OscAction::Blackout(on) => {
                let _ = self.set_blackout(on);
            }
            OscAction::TapTempo => {
                let _ = self.tap_tempo(None);
            }
            OscAction::SetBpm(bpm) => {
                let _ = self.set_live_bpm(bpm, None);
            }
            OscAction::AutoPilot(enabled) => {
                let mut cfg = EnergyAutoPilotConfig::default();
                cfg.enabled = enabled;
                cfg.profile_id = self
                    .autopilot
                    .lock()
                    .active_profile_id()
                    .map(str::to_string);
                let _ = self.configure_energy_autopilot(cfg, None);
            }
            OscAction::FlashStrobe(active) => {
                let _ = self.set_flash_strobe(active);
            }
            OscAction::TriggerScene { scene_id } => {
                let _ = self.trigger_scene(&scene_id, None);
            }
            OscAction::ReleaseScene { scene_id } => {
                let _ = self.release_scene(&scene_id, None);
            }
            OscAction::SetLiveFader { fader_id, level } => {
                let _ = self.set_live_fader(fader_id, level, None);
            }
            OscAction::CueGo => {
                let _ = self.cue_list_go(None);
            }
            OscAction::CueBack => {
                let _ = self.cue_list_back(None);
            }
            OscAction::CueStop => {
                let _ = self.cue_list_stop(None);
            }
            OscAction::SetLiveColorVar { slot, hex } => {
                let _ = self.set_live_color_var(&slot, hex);
            }
            OscAction::SetColorMixOverride { group_id, hex } => {
                if let Some(h) = hex {
                    let _ = self.set_color_mix_override(group_id, h, None);
                } else {
                    let _ = self.release_color_mix_override(group_id, None);
                }
            }
        }
    }

    pub(crate) fn dispatch_dmx_input_event(&self, event: DmxInputEvent) {
        match event {
            DmxInputEvent::UniverseFrame {
                universe_id,
                merge_mode,
                dmx,
            } => {
                let _guard = self.runtime_write_lock.lock();
                let mut next = (**self.runtime.load()).clone();
                next.dmx_input_frames.insert(
                    universe_id,
                    DmxInputMergeFrame::from_slice(merge_mode, &dmx),
                );
                self.runtime.store(Arc::new(next));
            }
            DmxInputEvent::TriggerFired {
                target,
                value,
                active,
            } => {
                let norm = (value as f32) / 255.0;
                match target {
                    DmxInputTriggerTarget::Blackout => {
                        let _ = self.set_blackout(active);
                    }
                    DmxInputTriggerTarget::GrandMaster => {
                        let _ = self.set_grand_master(norm);
                    }
                    DmxInputTriggerTarget::CueGo => {
                        if active {
                            let _ = self.cue_list_go(None);
                        }
                    }
                    DmxInputTriggerTarget::CueBack => {
                        if active {
                            let _ = self.cue_list_back(None);
                        }
                    }
                    DmxInputTriggerTarget::Scene { scene_id } => {
                        if active {
                            let _ = self.trigger_scene(&scene_id, None);
                        } else {
                            let _ = self.release_scene(&scene_id, None);
                        }
                    }
                    DmxInputTriggerTarget::LiveFader { fader_id } => {
                        let _ = self.set_live_fader(fader_id, norm, None);
                    }
                    DmxInputTriggerTarget::GroupDimmer { group_id } => {
                        let _ = self.set_group_dimmer_override(group_id, Some(norm));
                    }
                }
            }
        }
    }

    pub(crate) fn dispatch_streamdeck_event(&self, event: StreamDeckEvent) {
        match event {
            StreamDeckEvent::KeyPress { key_index, page } => {
                let scene_info: Option<(String, bool)> = {
                    let show = self.show_state.read();
                    let idx = (page as usize) * 15 + key_index;
                    show.scenes.get(idx).map(|s| (s.id.clone(), s.flash_mode))
                };
                if let Some((sid, is_flash)) = scene_info {
                    let is_active = self
                        .runtime
                        .load()
                        .active_scenes
                        .iter()
                        .any(|a| a.scene_id == sid && a.release_t_sec.is_none());
                    if is_flash || !is_active {
                        let _ = self.trigger_scene(&sid, None);
                    } else {
                        let _ = self.release_scene(&sid, None);
                    }
                }
            }
            StreamDeckEvent::KeyRelease { key_index, page } => {
                let flash_sid: Option<String> = {
                    let show = self.show_state.read();
                    let idx = (page as usize) * 15 + key_index;
                    show.scenes
                        .get(idx)
                        .filter(|s| s.flash_mode)
                        .map(|s| s.id.clone())
                };
                if let Some(sid) = flash_sid {
                    let _ = self.release_scene(&sid, None);
                }
            }
            StreamDeckEvent::DialRotate { dial_index, delta } => {
                let step = (delta as f32) * 0.02;
                if dial_index == 0 {
                    let cur = self.runtime.load().grand_master;
                    let _ = self.set_grand_master((cur + step).clamp(0.0, 1.0));
                } else if dial_index == 1 {
                    let cur = self.runtime.load().beat_clock.bpm;
                    let _ = self.set_live_bpm((cur + (delta as f32)).clamp(20.0, 300.0), None);
                } else {
                    let fader_id = {
                        let show = self.show_state.read();
                        show.live_faders.get(dial_index - 2).map(|f| f.id.clone())
                    };
                    if let Some(fid) = fader_id {
                        let cur = self
                            .runtime
                            .load()
                            .live_fader_values
                            .get(&fid)
                            .copied()
                            .unwrap_or(0.0);
                        let _ = self.set_live_fader(fid, (cur + step).clamp(0.0, 1.0), None);
                    }
                }
            }
            StreamDeckEvent::DialPress { dial_index } => {
                if dial_index == 0 {
                    let bo = self.runtime.load().blackout;
                    let _ = self.set_blackout(!bo);
                } else if dial_index == 1 {
                    let _ = self.tap_tempo(None);
                } else if dial_index == 2 {
                    let _ = self.cue_list_go(None);
                } else if dial_index == 3 {
                    let _ = self.cue_list_back(None);
                }
            }
            StreamDeckEvent::DialRelease { .. } | StreamDeckEvent::PageChanged { .. } => {}
        }
    }
}
