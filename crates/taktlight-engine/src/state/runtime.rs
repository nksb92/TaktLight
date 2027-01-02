use std::collections::BTreeMap;

use super::cue_list::{ColorMixOverride, CueListRuntime};

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::fx::scene::{ActiveSceneInstance, BeatClockAnchor, TapSyncMode};
use crate::mixer::traits::SmartControlLayer;
use crate::show::xml::SceneDef;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct AudioReactiveRuntime {
    pub enabled: bool,
    pub beat_sync_enabled: bool,
    pub kick_flash_enabled: bool,
    pub dimmer_mod_depth: f32,
    pub fx_speed_mod_depth: f32,
    pub rms_level: f32,
    pub bass_energy: f32,
    #[serde(default)]
    pub mid_energy: f32,
    pub high_energy: f32,
    #[serde(default)]
    pub spectrum_bands: [f32; 24],
    /// Optional `[low, mid, high]` 3-band peak sample fed from Timeline `AudioAnalysisCache`
    /// when timeline audio plays without live mic/loopback capture.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeline_band_sample: Option<[f32; 3]>,
    pub kick_pulse: f32,
    pub snare_pulse: f32,
}

#[derive(Debug, Error)]
pub enum StateError {
    #[error("invalid universe id {0}: expected >= 1")]
    InvalidUniverseId(u16),
    #[error("invalid DMX channel {0}: expected 1..=512")]
    InvalidDmxChannel(u16),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PaletteOverrideRuntime {
    pub target_bank: Option<String>,
    pub target_scene_id: Option<String>,
    pub prev_palette_id: Option<String>,
    pub active_palette_id: Option<String>,
    pub fade_start_t_sec: f64,
    pub fade_duration_sec: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HazerLaneRuntime {
    pub armed: bool,
    pub output_level: f32,
    pub fan_level: f32,
    pub burst_active: bool,
    pub burst_start_t_sec: Option<f64>,
    pub burst_duration_sec: f32,
    pub burst_level: f32,
    pub last_burst_end_t_sec: Option<f64>,
}

impl Default for HazerLaneRuntime {
    fn default() -> Self {
        Self {
            armed: false,
            output_level: 0.0,
            fan_level: 0.5,
            burst_active: false,
            burst_start_t_sec: None,
            burst_duration_sec: 5.0,
            burst_level: 1.0,
            last_burst_end_t_sec: None,
        }
    }
}

impl HazerLaneRuntime {
    /// Evaluates whether a burst is still within its safety time window at `t_now_sec`.
    pub fn is_burst_active_at(&self, t_now_sec: f64, max_burst_sec: f32) -> bool {
        if !self.armed || !self.burst_active {
            return false;
        }
        let Some(start) = self.burst_start_t_sec else {
            return false;
        };
        let dur = self
            .burst_duration_sec
            .clamp(0.1, max_burst_sec.clamp(1.0, 60.0)) as f64;
        let elapsed = t_now_sec - start;
        elapsed >= 0.0 && elapsed < dur
    }

    pub fn burst_remaining_sec_at(&self, t_now_sec: f64, max_burst_sec: f32) -> f32 {
        if !self.is_burst_active_at(t_now_sec, max_burst_sec) {
            return 0.0;
        }
        let start = self.burst_start_t_sec.unwrap_or(t_now_sec);
        let dur = self
            .burst_duration_sec
            .clamp(0.1, max_burst_sec.clamp(1.0, 60.0)) as f64;
        ((start + dur) - t_now_sec).max(0.0) as f32
    }

    /// Returns the effective end timestamp of the most recent burst, accounting for
    /// natural expiry (`start + duration`) even when `stop_hazer_burst()` was never called.
    pub fn effective_last_burst_end_t_sec(
        &self,
        t_now_sec: f64,
        max_burst_sec: f32,
    ) -> Option<f64> {
        let mut latest = self.last_burst_end_t_sec;
        if self.burst_active {
            if let Some(start) = self.burst_start_t_sec {
                let dur = self
                    .burst_duration_sec
                    .clamp(0.1, max_burst_sec.clamp(1.0, 60.0)) as f64;
                let natural_end = start + dur;
                if t_now_sec >= natural_end {
                    latest = Some(match latest {
                        Some(prev) => prev.max(natural_end),
                        None => natural_end,
                    });
                }
            }
        }
        latest
    }
}

fn is_zero_runtime_fan(v: &f32) -> bool {
    v.abs() <= 1e-6
}

fn default_true_highlight() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default, ts_rs::TS)]
pub struct LivePositionOverride {
    pub pan: f32,
    pub tilt: f32,
    #[serde(default, skip_serializing_if = "is_zero_runtime_fan")]
    pub pan_fan: f32,
    #[serde(default, skip_serializing_if = "is_zero_runtime_fan")]
    pub tilt_fan: f32,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub fixture_overrides: BTreeMap<String, crate::show::xml::PositionFixtureOverride>,
}

/// Session-only non-destructive Moving Head aiming highlight (#106): outputs open white
/// (`Dimmer 100%`, open shutter/optics) strictly on `focused_fixture_id` while preserving
/// its evaluated Pan/Tilt and `StageBounds`, optionally dimming unselected heads in
/// `group_fixture_ids` to `0%`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
pub struct AimHighlightRuntime {
    pub focused_fixture_id: String,
    #[serde(default)]
    pub group_fixture_ids: Vec<String>,
    #[serde(default = "default_true_highlight")]
    pub dim_others: bool,
}

/// Session-only Moving Head calibration preview driving white open beam + raw physical Pan/Tilt
/// (bypassing `StageBounds` clamping so operators can physically aim beams to capture Min/Max).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct CalibrationPreviewRuntime {
    pub fixture_ids: Vec<String>,
    pub pan: f32,
    pub tilt: f32,
    #[serde(default)]
    pub mirrored_pan_fixture_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default, ts_rs::TS)]
pub struct LiveBeamOverride {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zoom: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub iris: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gobo_slot: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gobo_rotation: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prism: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prism_rotation: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frost: Option<f32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuntimeControl {
    pub grand_master: f32,
    pub blackout: bool,
    pub parked_channels: BTreeMap<(u16, u16), u8>,
    #[serde(default)]
    pub live_layers: Vec<SmartControlLayer>,
    #[serde(default)]
    pub beat_clock: BeatClockAnchor,
    #[serde(default)]
    pub tap_sync_mode: TapSyncMode,
    #[serde(default)]
    pub flash_strobe_active: bool,
    #[serde(default)]
    pub group_dimmer_overrides: BTreeMap<String, f32>,
    #[serde(default)]
    pub audio_reactive: AudioReactiveRuntime,
    #[serde(default)]
    pub active_scenes: Vec<ActiveSceneInstance>,
    #[serde(default)]
    pub tap_history_sec: Vec<f64>,
    #[serde(default)]
    pub next_scene_trigger_order: u64,
    #[serde(default)]
    pub active_timeline_id: Option<String>,
    #[serde(default)]
    pub timeline_playing: bool,
    #[serde(default)]
    pub timeline_playhead_sec: f64,
    #[serde(default)]
    pub timeline_start_anchor_t_sec: f64,
    #[serde(default)]
    pub latency_offset_ms: f64,
    #[serde(default)]
    pub identified_fixture_id: Option<String>,
    #[serde(default)]
    pub palette_override: Option<PaletteOverrideRuntime>,
    #[serde(default)]
    pub autopilot_managed_bank: Option<String>,
    #[serde(default)]
    pub autopilot_role_banks: Vec<String>,
    #[serde(default)]
    pub autopilot_dimmer_ceiling: Option<(String, f32)>,
    #[serde(default)]
    pub hazer_lanes: BTreeMap<String, HazerLaneRuntime>,
    #[serde(default)]
    pub live_position_overrides: BTreeMap<String, LivePositionOverride>,
    #[serde(default)]
    pub live_beam_overrides: BTreeMap<String, LiveBeamOverride>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calibration_preview: Option<CalibrationPreviewRuntime>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aim_highlight: Option<AimHighlightRuntime>,
    #[serde(default)]
    pub live_fade_override_sec: Option<f32>,
    #[serde(default)]
    pub quick_color_override_hex: Option<String>,
    #[serde(default)]
    pub live_fader_values: BTreeMap<String, f32>,
    #[serde(default)]
    pub live_fader_trigger_order: BTreeMap<String, u64>,
    #[serde(default)]
    pub live_fader_activation_t_sec: BTreeMap<String, f64>,
    #[serde(default)]
    pub live_fader_activation_beat: BTreeMap<String, f64>,
    #[serde(default)]
    pub live_main_color: Option<String>,
    #[serde(default)]
    pub live_accent_color: Option<String>,
    #[serde(default)]
    pub color_mix_overrides: Vec<ColorMixOverride>,
    #[serde(default)]
    pub color_mix_next_order: u64,
    #[serde(default)]
    pub cue_list: CueListRuntime,
    #[serde(default)]
    pub dmx_input_frames: BTreeMap<u16, crate::protocol::dmx_input::DmxInputMergeFrame>,
}

impl Default for RuntimeControl {
    fn default() -> Self {
        Self {
            grand_master: 1.0,
            blackout: false,
            parked_channels: BTreeMap::new(),
            live_layers: Vec::new(),
            beat_clock: BeatClockAnchor::new(120.0),
            tap_sync_mode: TapSyncMode::TempoTap,
            flash_strobe_active: false,
            group_dimmer_overrides: BTreeMap::new(),
            audio_reactive: AudioReactiveRuntime::default(),
            active_scenes: Vec::new(),
            tap_history_sec: Vec::new(),
            next_scene_trigger_order: 1,
            active_timeline_id: None,
            timeline_playing: false,
            timeline_playhead_sec: 0.0,
            timeline_start_anchor_t_sec: 0.0,
            latency_offset_ms: 0.0,
            identified_fixture_id: None,
            palette_override: None,
            autopilot_managed_bank: None,
            autopilot_role_banks: Vec::new(),
            autopilot_dimmer_ceiling: None,
            hazer_lanes: BTreeMap::new(),
            live_position_overrides: BTreeMap::new(),
            live_beam_overrides: BTreeMap::new(),
            calibration_preview: None,
            aim_highlight: None,
            live_fade_override_sec: None,
            quick_color_override_hex: None,
            live_fader_values: BTreeMap::new(),
            live_fader_trigger_order: BTreeMap::new(),
            live_fader_activation_t_sec: BTreeMap::new(),
            live_fader_activation_beat: BTreeMap::new(),
            live_main_color: None,
            live_accent_color: None,
            color_mix_overrides: Vec::new(),
            color_mix_next_order: 1,
            cue_list: CueListRuntime::default(),
            dmx_input_frames: BTreeMap::new(),
        }
    }
}

impl RuntimeControl {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_autopilot_fx_bank(&self, bank: Option<&str>) -> bool {
        let Some(b) = bank else {
            return false;
        };
        self.autopilot_managed_bank.as_deref() == Some(b)
            || self.autopilot_role_banks.iter().any(|rb| rb == b)
    }

    pub fn has_any_autopilot_fx_bank(&self) -> bool {
        self.autopilot_managed_bank.is_some() || !self.autopilot_role_banks.is_empty()
    }

    pub fn is_autopilot_color_bank(bank: Option<&str>) -> bool {
        let Some(b) = bank else {
            return false;
        };
        b == crate::audio::autopilot::DEFAULT_AUTOPILOT_COLOR_BANK
            || b.starts_with("__autopilot_color_")
    }

    pub fn set_park(
        &mut self,
        universe: u16,
        channel: u16,
        value: Option<u8>,
    ) -> Result<(), StateError> {
        if universe == 0 {
            return Err(StateError::InvalidUniverseId(universe));
        }
        if !(1..=512).contains(&channel) {
            return Err(StateError::InvalidDmxChannel(channel));
        }

        match value {
            Some(val) => {
                self.parked_channels.insert((universe, channel), val);
            }
            None => {
                self.parked_channels.remove(&(universe, channel));
            }
        }
        Ok(())
    }

    pub fn clear_parked(&mut self, universe: Option<u16>) {
        match universe {
            Some(uni) => self.parked_channels.retain(|&(u, _), _| u != uni),
            None => self.parked_channels.clear(),
        }
    }

    pub fn set_blackout(&mut self, active: bool) {
        self.blackout = active;
    }

    pub fn set_grand_master(&mut self, value: f32) {
        if value.is_nan() {
            return;
        }
        self.grand_master = value.clamp(0.0, 1.0);
    }

    pub fn set_live_layers(&mut self, layers: Vec<SmartControlLayer>) {
        self.live_layers = layers;
    }

    pub fn prune_finished_scenes(&mut self, t_now_sec: f64) {
        self.active_scenes.retain(|s| !s.is_finished(t_now_sec));
    }

    pub fn set_live_fade_override(&mut self, fade_sec: Option<f32>) {
        self.live_fade_override_sec = fade_sec.and_then(|v| {
            if v.is_finite() {
                Some(v.clamp(0.0, 30.0))
            } else {
                None
            }
        });
    }

    pub fn set_quick_color_override(&mut self, hex: Option<String>) {
        self.quick_color_override_hex = hex.and_then(|s| {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_uppercase())
            }
        });
    }

    pub fn trigger_scene(&mut self, scene: &SceneDef, t_now_sec: f64) {
        let fade = self.live_fade_override_sec;
        self.trigger_scene_in_bank_with_fade(scene, None, fade, t_now_sec);
    }

    pub fn trigger_scene_in_bank_with_fade(
        &mut self,
        scene: &SceneDef,
        bank_override: Option<&str>,
        fade_override_sec: Option<f32>,
        t_now_sec: f64,
    ) {
        self.trigger_scene_in_bank_with_fade_ex(
            scene,
            bank_override,
            fade_override_sec,
            false,
            t_now_sec,
        );
    }

    pub fn trigger_scene_in_bank_with_fade_ex(
        &mut self,
        scene: &SceneDef,
        bank_override: Option<&str>,
        fade_override_sec: Option<f32>,
        snap_to_bar: bool,
        t_now_sec: f64,
    ) {
        self.prune_finished_scenes(t_now_sec);
        let norm_bank = bank_override
            .or(scene.bank.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let new_prio = crate::show::xml::clamp_priority(scene.priority);
        if let Some(ref bank_name) = norm_bank {
            for active in &mut self.active_scenes {
                if active.scene_id != scene.id
                    && active.bank.as_deref() == Some(bank_name.as_str())
                    && active.release_t_sec.is_none()
                    && crate::show::xml::clamp_priority(active.priority) == new_prio
                {
                    let cur_alpha = active.alpha_at(t_now_sec);
                    active.release_start_alpha = cur_alpha;
                    active.release_t_sec = Some(t_now_sec);
                    if let Some(f) = fade_override_sec {
                        active.fade_out_sec = f.max(0.0);
                    }
                }
            }
        }

        self.active_scenes.retain(|s| s.scene_id != scene.id);
        let order = self.next_scene_trigger_order.max(1);
        self.next_scene_trigger_order = order.saturating_add(1);

        let fade_in = fade_override_sec.unwrap_or(scene.fade_in_sec).max(0.0);
        let fade_out = fade_override_sec.unwrap_or(scene.fade_out_sec).max(0.0);
        let cur_beat = self.beat_clock.beat_at(t_now_sec);
        let trigger_beat = if snap_to_bar {
            ((cur_beat / 4.0).floor() * 4.0).max(0.0)
        } else {
            cur_beat
        };

        self.active_scenes.push(ActiveSceneInstance {
            scene_id: scene.id.clone(),
            bank: norm_bank,
            priority: new_prio,
            trigger_t_sec: t_now_sec,
            trigger_beat,
            trigger_order: order,
            fade_in_sec: fade_in,
            fade_out_sec: fade_out,
            release_t_sec: None,
            release_start_alpha: 1.0,
        });
    }

    pub fn set_live_fader(
        &mut self,
        fader_id: String,
        value: f32,
        is_group_dimmer: bool,
        t_now_sec: f64,
    ) {
        let key = fader_id.trim();
        if key.is_empty() || !value.is_finite() {
            return;
        }
        let clamped = value.clamp(0.0, 1.0);
        let prev = self.live_fader_values.get(key).copied().unwrap_or(0.0);
        if is_group_dimmer {
            self.live_fader_values.insert(key.to_string(), clamped);
            return;
        }
        if clamped <= 1e-4 {
            self.live_fader_values.remove(key);
            self.live_fader_trigger_order.remove(key);
            self.live_fader_activation_t_sec.remove(key);
            self.live_fader_activation_beat.remove(key);
        } else {
            if prev <= 1e-4 || !self.live_fader_trigger_order.contains_key(key) {
                let order = self.next_scene_trigger_order.max(1);
                self.next_scene_trigger_order = order.saturating_add(1);
                self.live_fader_trigger_order.insert(key.to_string(), order);
                self.live_fader_activation_t_sec
                    .insert(key.to_string(), t_now_sec);
                self.live_fader_activation_beat
                    .insert(key.to_string(), self.beat_clock.beat_at(t_now_sec));
            }
            self.live_fader_values.insert(key.to_string(), clamped);
        }
    }

    pub fn clear_live_fader(&mut self, fader_id: &str) {
        let key = fader_id.trim();
        self.live_fader_values.remove(key);
        self.live_fader_trigger_order.remove(key);
        self.live_fader_activation_t_sec.remove(key);
        self.live_fader_activation_beat.remove(key);
    }

    pub fn release_bank_scenes(
        &mut self,
        bank_name: &str,
        fade_override_sec: Option<f32>,
        t_now_sec: f64,
    ) {
        let target = bank_name.trim();
        if target.is_empty() {
            return;
        }
        for active in &mut self.active_scenes {
            if active.bank.as_deref() == Some(target) && active.release_t_sec.is_none() {
                active.release_start_alpha = active.alpha_at(t_now_sec);
                active.release_t_sec = Some(t_now_sec);
                if let Some(f) = fade_override_sec {
                    active.fade_out_sec = f.max(0.0);
                }
            }
        }
        self.prune_finished_scenes(t_now_sec);
    }

    pub fn release_scene(&mut self, scene_id: &str, t_now_sec: f64) {
        let fade_ov = self.live_fade_override_sec;
        for active in &mut self.active_scenes {
            if active.scene_id == scene_id && active.release_t_sec.is_none() {
                active.release_start_alpha = active.alpha_at(t_now_sec);
                active.release_t_sec = Some(t_now_sec);
                if let Some(f) = fade_ov {
                    active.fade_out_sec = f.max(0.0);
                }
            }
        }
        self.prune_finished_scenes(t_now_sec);
    }

    pub fn release_all_scenes(&mut self, t_now_sec: f64) {
        for active in &mut self.active_scenes {
            if active.release_t_sec.is_none() {
                active.release_start_alpha = active.alpha_at(t_now_sec);
                active.release_t_sec = Some(t_now_sec);
            }
        }
        self.prune_finished_scenes(t_now_sec);
    }

    pub fn set_live_bpm(&mut self, bpm: f32, t_now_sec: f64) {
        if !bpm.is_nan() {
            self.beat_clock.set_bpm_phase_continuous(bpm, t_now_sec);
        }
    }

    pub fn set_tap_sync_mode(&mut self, mode: TapSyncMode) {
        if self.tap_sync_mode != mode {
            self.tap_sync_mode = mode;
            self.tap_history_sec.clear();
        }
    }

    /// Sync Tap: aligns beat phase to `0.0` at `tap_t_sec` without modifying `bpm`.
    pub fn sync_tap(&mut self, tap_t_sec: f64) -> f32 {
        self.beat_clock.sync_phase_at(tap_t_sec);
        self.beat_clock.bpm
    }

    /// Dispatches a tap event according to the active `tap_sync_mode`.
    pub fn trigger_tap(&mut self, tap_t_sec: f64) -> f32 {
        match self.tap_sync_mode {
            TapSyncMode::TempoTap => self.tap_tempo(tap_t_sec),
            TapSyncMode::SyncTap => self.sync_tap(tap_t_sec),
        }
    }

    pub fn set_speed_multiplier(&mut self, multiplier: f32, t_now_sec: f64) {
        self.beat_clock
            .set_speed_multiplier_phase_continuous(multiplier, t_now_sec);
    }

    pub fn set_autopilot_speed_multiplier(&mut self, multiplier: f32, t_now_sec: f64) {
        self.beat_clock
            .set_autopilot_speed_multiplier_phase_continuous(multiplier, t_now_sec);
    }

    pub fn set_speed_frozen(&mut self, frozen: bool, t_now_sec: f64) {
        self.beat_clock
            .set_frozen_phase_continuous(frozen, t_now_sec);
    }

    pub fn set_flash_strobe(&mut self, active: bool) {
        self.flash_strobe_active = active;
    }

    pub fn set_group_dimmer_override(&mut self, group_id: String, value: Option<f32>) {
        let trimmed = group_id.trim();
        if trimmed.is_empty() {
            return;
        }
        match value {
            Some(v) if !v.is_nan() => {
                self.group_dimmer_overrides
                    .insert(trimmed.to_string(), v.clamp(0.0, 1.0));
            }
            None => {
                self.group_dimmer_overrides.remove(trimmed);
            }
            _ => {}
        }
    }

    pub fn set_live_position_override(&mut self, target: String, pan: f32, tilt: f32) {
        self.set_live_position_override_ex(target, pan, tilt, 0.0, 0.0, BTreeMap::new());
    }

    pub fn set_live_position_override_ex(
        &mut self,
        target: String,
        pan: f32,
        tilt: f32,
        pan_fan: f32,
        tilt_fan: f32,
        fixture_overrides: BTreeMap<String, crate::show::xml::PositionFixtureOverride>,
    ) {
        let trimmed = target.trim();
        if trimmed.is_empty() || !pan.is_finite() || !tilt.is_finite() {
            return;
        }
        let clean_overrides = fixture_overrides
            .into_iter()
            .filter(|(fid, ov)| !fid.trim().is_empty() && ov.pan.is_finite() && ov.tilt.is_finite())
            .map(|(fid, ov)| {
                (
                    fid.trim().to_string(),
                    crate::show::xml::PositionFixtureOverride {
                        pan: ov.pan.clamp(0.0, 1.0),
                        tilt: ov.tilt.clamp(0.0, 1.0),
                    },
                )
            })
            .collect();
        self.live_position_overrides.insert(
            trimmed.to_string(),
            LivePositionOverride {
                pan: pan.clamp(0.0, 1.0),
                tilt: tilt.clamp(0.0, 1.0),
                pan_fan: if pan_fan.is_finite() {
                    pan_fan.clamp(-1.0, 1.0)
                } else {
                    0.0
                },
                tilt_fan: if tilt_fan.is_finite() {
                    tilt_fan.clamp(-1.0, 1.0)
                } else {
                    0.0
                },
                fixture_overrides: clean_overrides,
            },
        );
    }

    pub fn clear_live_position_override(&mut self, target: Option<&str>) {
        match target.map(str::trim).filter(|s| !s.is_empty()) {
            Some(t) => {
                self.live_position_overrides.remove(t);
            }
            None => self.live_position_overrides.clear(),
        }
    }

    pub fn set_live_beam_override(&mut self, target: String, mut beam: LiveBeamOverride) {
        let trimmed = target.trim();
        if trimmed.is_empty() {
            return;
        }
        beam.zoom = beam
            .zoom
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        beam.focus = beam
            .focus
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        beam.iris = beam
            .iris
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        beam.gobo_rotation = beam
            .gobo_rotation
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(-1.0, 1.0));
        beam.prism = beam
            .prism
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        beam.prism_rotation = beam
            .prism_rotation
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(-1.0, 1.0));
        beam.frost = beam
            .frost
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        self.live_beam_overrides.insert(trimmed.to_string(), beam);
    }

    pub fn clear_live_beam_override(&mut self, target: Option<&str>) {
        match target.map(str::trim).filter(|s| !s.is_empty()) {
            Some(t) => {
                self.live_beam_overrides.remove(t);
            }
            None => self.live_beam_overrides.clear(),
        }
    }

    pub fn set_audio_reactive_runtime(&mut self, reactive: AudioReactiveRuntime) {
        self.audio_reactive = reactive;
    }

    pub fn tap_tempo(&mut self, tap_t_sec: f64) -> f32 {
        if let Some(&last) = self.tap_history_sec.last() {
            if (tap_t_sec - last).abs() > 3.0 || tap_t_sec < last {
                self.tap_history_sec.clear();
            }
        }
        self.tap_history_sec.push(tap_t_sec);
        if self.tap_history_sec.len() > 8 {
            let excess = self.tap_history_sec.len() - 8;
            self.tap_history_sec.drain(0..excess);
        }
        if self.tap_history_sec.len() >= 2 {
            let span =
                self.tap_history_sec[self.tap_history_sec.len() - 1] - self.tap_history_sec[0];
            let intervals = (self.tap_history_sec.len() - 1) as f64;
            if span > 1e-4 {
                let bpm = ((60.0 * intervals) / span) as f32;
                self.set_live_bpm(bpm, tap_t_sec);
            }
        }
        self.beat_clock.bpm
    }

    pub fn set_timeline_transport(
        &mut self,
        timeline_id: Option<String>,
        playing: bool,
        playhead_sec: Option<f64>,
        clock_t_now_sec: f64,
    ) {
        self.active_timeline_id = timeline_id.filter(|s| !s.trim().is_empty());
        if self.active_timeline_id.is_none() {
            self.timeline_playing = false;
            self.timeline_playhead_sec = 0.0;
            self.timeline_start_anchor_t_sec = clock_t_now_sec;
            return;
        }
        if self.timeline_playing && playhead_sec.is_none() {
            self.timeline_playhead_sec +=
                (clock_t_now_sec - self.timeline_start_anchor_t_sec).max(0.0);
        }
        if let Some(pos) = playhead_sec {
            if !pos.is_nan() {
                self.timeline_playhead_sec = pos.max(0.0);
            }
        }
        self.timeline_playing = playing;
        self.timeline_start_anchor_t_sec = clock_t_now_sec;
    }

    pub fn seek_timeline(&mut self, playhead_sec: f64, clock_t_now_sec: f64) {
        if !playhead_sec.is_nan() {
            self.timeline_playhead_sec = playhead_sec.max(0.0);
            self.timeline_start_anchor_t_sec = clock_t_now_sec;
        }
    }

    pub fn set_latency_offset_ms(&mut self, offset_ms: f64) {
        if !offset_ms.is_nan() {
            self.latency_offset_ms = offset_ms.clamp(-500.0, 500.0);
        }
    }

    pub fn set_identified_fixture(&mut self, fixture_id: Option<String>) {
        self.identified_fixture_id = fixture_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
    }

    pub fn set_hazer_armed(&mut self, lane_id: &str, armed: bool, t_now_sec: f64) {
        let key = lane_id.trim();
        if key.is_empty() {
            return;
        }
        let entry = self.hazer_lanes.entry(key.to_string()).or_default();
        entry.armed = armed;
        if !armed {
            if entry.burst_active {
                entry.last_burst_end_t_sec = Some(t_now_sec);
            }
            entry.burst_active = false;
            entry.burst_start_t_sec = None;
            entry.output_level = 0.0;
        }
    }

    pub fn set_hazer_levels(
        &mut self,
        lane_id: &str,
        output_level: Option<f32>,
        fan_level: Option<f32>,
    ) {
        let key = lane_id.trim();
        if key.is_empty() {
            return;
        }
        let entry = self.hazer_lanes.entry(key.to_string()).or_default();
        if let Some(out) = output_level {
            if !out.is_nan() {
                entry.output_level = out.clamp(0.0, 1.0);
            }
        }
        if let Some(fan) = fan_level {
            if !fan.is_nan() {
                entry.fan_level = fan.clamp(0.0, 1.0);
            }
        }
    }

    /// Triggers a bounded atmospheric burst. Strictly ignored unless the lane is explicitly armed.
    pub fn trigger_hazer_burst(
        &mut self,
        lane_id: &str,
        duration_sec: f32,
        max_burst_sec: f32,
        cooldown_sec: f32,
        level: f32,
        t_now_sec: f64,
    ) -> Result<(), String> {
        let key = lane_id.trim();
        let entry = self
            .hazer_lanes
            .get_mut(key)
            .ok_or_else(|| format!("Hazer lane '{key}' is disarmed"))?;
        if !entry.armed {
            return Err(format!("Hazer lane '{key}' must be armed before bursting"));
        }
        if entry.is_burst_active_at(t_now_sec, max_burst_sec) {
            let rem = entry.burst_remaining_sec_at(t_now_sec, max_burst_sec);
            return Err(format!(
                "Hazer lane '{key}' already has an active burst ({rem:.1}s remaining)"
            ));
        }
        if entry.burst_active {
            // Burst expired naturally; settle last_burst_end_t_sec before cooldown check
            entry.last_burst_end_t_sec =
                entry.effective_last_burst_end_t_sec(t_now_sec, max_burst_sec);
            entry.burst_active = false;
            entry.burst_start_t_sec = None;
        }
        if cooldown_sec > 0.0 {
            if let Some(last_end) = entry.last_burst_end_t_sec {
                let rem = (last_end + cooldown_sec as f64) - t_now_sec;
                if rem > 0.05 {
                    return Err(format!(
                        "Hazer lane '{key}' is in safety cooldown ({rem:.1}s remaining)"
                    ));
                }
            }
        }
        let clamped_dur = duration_sec.clamp(0.5, max_burst_sec.clamp(1.0, 60.0));
        entry.burst_active = true;
        entry.burst_start_t_sec = Some(t_now_sec);
        entry.burst_duration_sec = clamped_dur;
        entry.burst_level = level.clamp(0.0, 1.0);
        Ok(())
    }

    pub fn stop_hazer_burst(&mut self, lane_id: &str, t_now_sec: f64) {
        if let Some(entry) = self.hazer_lanes.get_mut(lane_id.trim()) {
            if entry.burst_active {
                entry.last_burst_end_t_sec = Some(t_now_sec);
            }
            entry.burst_active = false;
            entry.burst_start_t_sec = None;
        }
    }

    pub fn disarm_all_hazers(&mut self, t_now_sec: f64) {
        for entry in self.hazer_lanes.values_mut() {
            if entry.burst_active {
                entry.last_burst_end_t_sec = Some(t_now_sec);
            }
            entry.armed = false;
            entry.burst_active = false;
            entry.burst_start_t_sec = None;
            entry.output_level = 0.0;
        }
    }

    pub fn set_calibration_preview(&mut self, preview: Option<CalibrationPreviewRuntime>) {
        self.calibration_preview = preview.and_then(|mut p| {
            p.fixture_ids = p
                .fixture_ids
                .into_iter()
                .map(|id| id.trim().to_string())
                .filter(|id| !id.is_empty())
                .collect();
            if p.fixture_ids.is_empty() {
                return None;
            }
            p.mirrored_pan_fixture_ids = p
                .mirrored_pan_fixture_ids
                .into_iter()
                .map(|id| id.trim().to_string())
                .filter(|id| !id.is_empty())
                .collect();
            p.pan = if p.pan.is_finite() {
                p.pan.clamp(0.0, 1.0)
            } else {
                0.5
            };
            p.tilt = if p.tilt.is_finite() {
                p.tilt.clamp(0.0, 1.0)
            } else {
                0.5
            };
            Some(p)
        });
    }

    pub fn set_aim_highlight(&mut self, highlight: Option<AimHighlightRuntime>) {
        self.aim_highlight = highlight.and_then(|mut h| {
            h.focused_fixture_id = h.focused_fixture_id.trim().to_string();
            if h.focused_fixture_id.is_empty() {
                return None;
            }
            h.group_fixture_ids = h
                .group_fixture_ids
                .into_iter()
                .map(|id| id.trim().to_string())
                .filter(|id| !id.is_empty())
                .collect();
            Some(h)
        });
    }

    pub fn effective_timeline_playhead_sec(&self, clock_t_sec: f64) -> Option<f64> {
        self.active_timeline_id.as_ref()?;
        let base = if self.timeline_playing {
            self.timeline_playhead_sec + (clock_t_sec - self.timeline_start_anchor_t_sec).max(0.0)
        } else {
            self.timeline_playhead_sec
        };
        Some((base + self.latency_offset_ms / 1000.0).max(0.0))
    }

    pub fn effective_main_color_hex<'a>(&'a self, plan_default: &'a str) -> &'a str {
        self.live_main_color.as_deref().unwrap_or(plan_default)
    }

    pub fn effective_accent_color_hex<'a>(&'a self, plan_default: &'a str) -> &'a str {
        self.live_accent_color.as_deref().unwrap_or(plan_default)
    }

    pub fn set_live_color_var(&mut self, is_accent: bool, hex: String) {
        let trimmed = hex.trim().to_uppercase();
        if trimmed.is_empty() {
            return;
        }
        if is_accent {
            self.live_accent_color = Some(trimmed);
        } else {
            self.live_main_color = Some(trimmed);
        }
    }

    pub fn set_color_mix_override(
        &mut self,
        target_group: &str,
        hex: &str,
        fade_sec: f32,
        t_sec: f64,
    ) {
        let target = target_group.trim();
        let color = hex.trim().to_uppercase();
        if target.is_empty() || color.is_empty() {
            return;
        }
        let fade = fade_sec.max(0.0);
        // Smoothly release any previous active override on the exact same target group
        for ov in &mut self.color_mix_overrides {
            if ov.target_group == target && ov.release_t_sec.is_none() {
                ov.release_start_alpha = ov.alpha_at(t_sec);
                ov.release_t_sec = Some(t_sec);
                ov.release_fade_sec = fade;
            }
        }
        self.color_mix_next_order = self.color_mix_next_order.wrapping_add(1);
        self.color_mix_overrides.push(ColorMixOverride {
            target_group: target.to_string(),
            hex: color,
            trigger_order: self.color_mix_next_order,
            activation_t_sec: t_sec,
            fade_in_sec: fade,
            release_t_sec: None,
            release_fade_sec: fade,
            release_start_alpha: 1.0,
        });
        self.prune_color_mix_overrides(t_sec);
    }

    pub fn release_color_mix_override(&mut self, target_group: &str, fade_sec: f32, t_sec: f64) {
        let target = target_group.trim();
        let fade = fade_sec.max(0.0);
        for ov in &mut self.color_mix_overrides {
            if ov.target_group == target && ov.release_t_sec.is_none() {
                ov.release_start_alpha = ov.alpha_at(t_sec);
                ov.release_t_sec = Some(t_sec);
                ov.release_fade_sec = fade;
            }
        }
        self.prune_color_mix_overrides(t_sec);
    }

    pub fn clear_all_color_mix_overrides(&mut self, fade_sec: f32, t_sec: f64) {
        let fade = fade_sec.max(0.0);
        for ov in &mut self.color_mix_overrides {
            if ov.release_t_sec.is_none() {
                ov.release_start_alpha = ov.alpha_at(t_sec);
                ov.release_t_sec = Some(t_sec);
                ov.release_fade_sec = fade;
            }
        }
        self.prune_color_mix_overrides(t_sec);
    }

    pub fn prune_color_mix_overrides(&mut self, t_sec: f64) {
        self.color_mix_overrides.retain(|ov| !ov.is_finished(t_sec));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn park_validates_universe_and_channel_and_clears_properly() {
        let mut rt = RuntimeControl::new();
        assert!(rt.set_park(0, 1, Some(100)).is_err());
        assert!(rt.set_park(1, 0, Some(100)).is_err());
        assert!(rt.set_park(1, 513, Some(100)).is_err());

        rt.set_park(1, 1, Some(255)).unwrap();
        rt.set_park(1, 10, Some(128)).unwrap();
        rt.set_park(2, 5, Some(64)).unwrap();
        assert_eq!(rt.parked_channels.len(), 3);

        rt.set_park(1, 10, None).unwrap();
        assert_eq!(rt.parked_channels.len(), 2);

        rt.clear_parked(Some(1));
        assert_eq!(rt.parked_channels.len(), 1);
        assert_eq!(rt.parked_channels.get(&(2, 5)), Some(&64));

        rt.clear_parked(None);
        assert!(rt.parked_channels.is_empty());
    }

    #[test]
    fn grand_master_clamps_to_unit_interval() {
        let mut rt = RuntimeControl::new();
        rt.set_grand_master(1.5);
        assert_eq!(rt.grand_master, 1.0);
        rt.set_grand_master(-0.2);
        assert_eq!(rt.grand_master, 0.0);
        rt.set_grand_master(0.45);
        assert!((rt.grand_master - 0.45).abs() < 1e-6);
    }

    #[test]
    fn sync_tap_aligns_phase_without_altering_bpm() {
        let mut rt = RuntimeControl::new();
        rt.set_live_bpm(128.0, 0.0);
        rt.set_tap_sync_mode(TapSyncMode::SyncTap);

        // At 128 BPM, 0.6s is 1.28 beats (fractional phase = 0.28)
        let phase_before = rt.beat_clock.beat_phase_at(0.6);
        assert!((phase_before - 0.28).abs() < 1e-3);

        let returned_bpm = rt.trigger_tap(0.6);
        assert!((returned_bpm - 128.0).abs() < 1e-6);
        assert!((rt.beat_clock.bpm - 128.0).abs() < 1e-6);
        // Phase at tap instant is immediately re-zeroed to Beat 1 (downbeat, multiple of 4)
        assert!(rt.beat_clock.beat_phase_at(0.6).abs() < 1e-6);
        assert_eq!(rt.beat_clock.beat_index_at(0.6).rem_euclid(4), 0);
    }

    #[test]
    fn speed_multiplier_and_freeze_preserve_phase_continuity() {
        let mut rt = RuntimeControl::new();
        rt.set_live_bpm(120.0, 0.0);
        // t = 1.0s at 120 BPM (1x) = 2.0 beats
        assert!((rt.beat_clock.beat_at(1.0) - 2.0).abs() < 1e-6);

        // Switch to 2x at t = 1.0s
        rt.set_speed_multiplier(2.0, 1.0);
        assert!((rt.beat_clock.beat_at(1.0) - 2.0).abs() < 1e-6);
        // 0.5s later at 2x = +2.0 beats -> 4.0 beats
        assert!((rt.beat_clock.beat_at(1.5) - 4.0).abs() < 1e-6);

        // Freeze at t = 1.5s
        rt.set_speed_frozen(true, 1.5);
        assert!((rt.beat_clock.beat_at(5.0) - 4.0).abs() < 1e-6);

        // Unfreeze at t = 5.0s, resumes from 4.0 beats at 2x
        rt.set_speed_frozen(false, 5.0);
        assert!((rt.beat_clock.beat_at(5.25) - 5.0).abs() < 1e-6);
    }

    #[test]
    fn bar_snapped_trigger_and_kick_assisted_pll_with_manual_downbeat_lock() {
        let mut rt = RuntimeControl::new();
        rt.set_live_bpm(120.0, 0.0);

        // At t = 2.685s (120 BPM), beat_at = 5.37 -> bar-snapped trigger_beat must anchor to 4.0 (Beat 1 of Bar 2)
        let sc = SceneDef {
            id: "sc_ap".into(),
            name: "Auto Chase".into(),
            bank: Some("__autopilot__".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.2,
            fade_out_sec: 0.2,
            duration_value: 4.0,
            duration_unit: crate::show::xml::DurationUnit::Beats,
            block_refs: vec![],
            timeline_ref: None,
            flash_mode: false,
        };
        rt.trigger_scene_in_bank_with_fade_ex(&sc, Some("__autopilot__"), Some(0.2), true, 2.685);
        assert!((rt.active_scenes[0].trigger_beat - 4.0).abs() < 1e-6);

        // align_bar_slot shifts beat_index % 4 forward while preserving fractional phase
        let phase_before = rt.beat_clock.beat_phase_at(2.685);
        rt.beat_clock.align_bar_slot(3, 2.685);
        assert_eq!(rt.beat_clock.beat_index_at(2.685).rem_euclid(4), 3);
        assert!((rt.beat_clock.beat_phase_at(2.685) - phase_before).abs() < 1e-6);

        // Manual Sync Tap locks Beat 1 and blocks subsequent automatic align_bar_slot shifts until cleared
        rt.sync_tap(3.0);
        assert!(rt.beat_clock.manual_downbeat_locked);
        assert_eq!(rt.beat_clock.beat_index_at(3.0).rem_euclid(4), 0);
        rt.beat_clock.align_bar_slot(2, 3.0);
        assert_eq!(rt.beat_clock.beat_index_at(3.0).rem_euclid(4), 0);
        rt.beat_clock.clear_manual_downbeat_lock();
        rt.beat_clock.align_bar_slot(2, 3.0);
        assert_eq!(rt.beat_clock.beat_index_at(3.0).rem_euclid(4), 2);

        // Kick-assisted PLL converges faster forward than standard PLL without rewinding
        let mut c_std = BeatClockAnchor::new(120.0);
        let mut c_kick = BeatClockAnchor::new(120.0);
        c_std.nudge_external_pll_ex(120.0, 0.40, 0.9, 0.15, false, 0.10);
        c_kick.nudge_external_pll_ex(120.0, 0.40, 0.9, 0.15, true, 0.10);
        assert!(c_kick.beat_at(0.10) > c_std.beat_at(0.10));
    }

    #[test]
    fn hazer_enforces_active_burst_rejection_natural_expiry_cooldown_and_disarm_zero() {
        let mut rt = RuntimeControl::new();
        rt.set_hazer_armed("hz_main", true, 10.0);
        rt.set_hazer_levels("hz_main", Some(0.8), Some(0.6));

        // Trigger 3s burst at t = 10.0s with 5s cooldown
        rt.trigger_hazer_burst("hz_main", 3.0, 10.0, 5.0, 1.0, 10.0)
            .expect("initial burst must succeed");

        // Re-triggering while active at t = 11.5s must fail (cannot bypass max_burst_sec)
        let err_active = rt
            .trigger_hazer_burst("hz_main", 3.0, 10.0, 5.0, 1.0, 11.5)
            .unwrap_err();
        assert!(err_active.contains("active burst"));

        // At t = 15.0s, burst expired naturally at 13.0s -> still in 5s cooldown (until 18.0s)
        let err_cd = rt
            .trigger_hazer_burst("hz_main", 3.0, 10.0, 5.0, 1.0, 15.0)
            .unwrap_err();
        assert!(err_cd.contains("cooldown"));

        // At t = 18.2s, cooldown has elapsed -> new burst allowed
        rt.trigger_hazer_burst("hz_main", 3.0, 10.0, 5.0, 1.0, 18.2)
            .expect("burst after cooldown must succeed");

        // Per-lane disarm must reset output_level to 0.0
        rt.set_hazer_armed("hz_main", false, 19.0);
        let entry = rt.hazer_lanes.get("hz_main").unwrap();
        assert!(!entry.armed);
        assert!(!entry.burst_active);
        assert_eq!(entry.output_level, 0.0);
    }
}
