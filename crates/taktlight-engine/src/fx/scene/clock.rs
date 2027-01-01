use serde::{Deserialize, Serialize};

use crate::mixer::traits::{CellTraitState, FixtureTraitState};
use crate::show::xml::{ClipDef, TempoPointDef};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
pub enum TapSyncMode {
    #[default]
    TempoTap,
    SyncTap,
}

pub const SPEED_MULTIPLIER_PRESETS: [f32; 5] = [0.25, 0.5, 1.0, 2.0, 4.0];

fn default_speed_multiplier() -> f32 {
    1.0
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct BeatClockAnchor {
    pub bpm: f32,
    pub t_anchor_sec: f64,
    pub beat_anchor: f64,
    #[serde(default)]
    pub musical_beat_anchor: f64,
    #[serde(default = "default_speed_multiplier")]
    pub speed_multiplier: f32,
    #[serde(default = "default_speed_multiplier")]
    pub autopilot_speed_multiplier: f32,
    #[serde(default)]
    pub frozen: bool,
    #[serde(default)]
    pub manual_downbeat_locked: bool,
}

impl Default for BeatClockAnchor {
    fn default() -> Self {
        Self::new(120.0)
    }
}

impl BeatClockAnchor {
    pub fn new(bpm: f32) -> Self {
        Self {
            bpm: bpm.clamp(20.0, 300.0),
            t_anchor_sec: 0.0,
            beat_anchor: 0.0,
            musical_beat_anchor: 0.0,
            speed_multiplier: 1.0,
            autopilot_speed_multiplier: 1.0,
            frozen: false,
            manual_downbeat_locked: false,
        }
    }

    pub fn effective_bpm(&self) -> f64 {
        if self.frozen {
            0.0
        } else {
            let combined = (self.speed_multiplier.clamp(0.0, 8.0) as f64)
                * (self.autopilot_speed_multiplier.clamp(0.0, 8.0) as f64);
            (self.bpm as f64) * combined.clamp(0.0, 8.0)
        }
    }

    pub fn beat_at(&self, t_sec: f64) -> f64 {
        self.beat_anchor + (t_sec - self.t_anchor_sec).max(0.0) * (self.effective_bpm() / 60.0)
    }

    /// Monotonic musical beat counter integrated strictly at musical BPM (`self.bpm`),
    /// unaffected by visual FX speed multipliers (`0.25x..4x` / `Freeze`) or PLL phase steps.
    pub fn musical_beat_at(&self, t_sec: f64) -> f64 {
        self.musical_beat_anchor + (t_sec - self.t_anchor_sec).max(0.0) * ((self.bpm as f64) / 60.0)
    }

    /// Fractional beat phase in `[0.0, 1.0)` for UI downbeat / beat-phase feedback.
    pub fn beat_phase_at(&self, t_sec: f64) -> f64 {
        self.beat_at(t_sec).rem_euclid(1.0)
    }

    /// Integer beat counter (floor of `beat_at`) for 4-beat bar indicator.
    pub fn beat_index_at(&self, t_sec: f64) -> i64 {
        self.beat_at(t_sec).floor() as i64
    }

    pub fn set_bpm_phase_continuous(&mut self, new_bpm: f32, t_now_sec: f64) {
        if new_bpm.is_nan() {
            return;
        }
        let t_eff = t_now_sec.max(self.t_anchor_sec);
        self.beat_anchor = self.beat_at(t_eff);
        self.musical_beat_anchor = self.musical_beat_at(t_eff);
        self.t_anchor_sec = t_eff;
        self.bpm = new_bpm.clamp(20.0, 300.0);
    }

    /// Updates the busking speed multiplier without phase jump or `RenderPlan` recompilation.
    pub fn set_speed_multiplier_phase_continuous(&mut self, new_multiplier: f32, t_now_sec: f64) {
        if new_multiplier.is_nan() {
            return;
        }
        self.beat_anchor = self.beat_at(t_now_sec);
        self.musical_beat_anchor = self.musical_beat_at(t_now_sec);
        self.t_anchor_sec = t_now_sec;
        self.speed_multiplier = new_multiplier.clamp(0.0, 8.0);
        if self.speed_multiplier > 0.0 {
            self.frozen = false;
        }
    }

    /// Updates the Auto-Pilot tier speed multiplier independently of the operator's
    /// busking `speed_multiplier`, preserving phase continuity.
    pub fn set_autopilot_speed_multiplier_phase_continuous(
        &mut self,
        new_multiplier: f32,
        t_now_sec: f64,
    ) {
        if new_multiplier.is_nan() {
            return;
        }
        self.beat_anchor = self.beat_at(t_now_sec);
        self.musical_beat_anchor = self.musical_beat_at(t_now_sec);
        self.t_anchor_sec = t_now_sec;
        self.autopilot_speed_multiplier = new_multiplier.clamp(0.0, 8.0);
    }

    /// Freezes or resumes BPM-synced FX clock cleanly while preserving the current phase.
    pub fn set_frozen_phase_continuous(&mut self, frozen: bool, t_now_sec: f64) {
        if self.frozen == frozen {
            return;
        }
        self.beat_anchor = self.beat_at(t_now_sec);
        self.musical_beat_anchor = self.musical_beat_at(t_now_sec);
        self.t_anchor_sec = t_now_sec;
        self.frozen = frozen;
    }

    /// Sync Tap: resets the 4-beat bar phase to Beat 1 (`beat_anchor % 4 == 0`,
    /// fractional phase `0.0`) at `t_now_sec` without altering `bpm`, and locks the bar
    /// downbeat against automatic audio bar-slot shifts until silence/track change.
    pub fn sync_phase_at(&mut self, t_now_sec: f64) {
        let cur_beat = self.beat_at(t_now_sec);
        let next_downbeat = ((cur_beat / 4.0).floor() + 1.0) * 4.0;
        self.musical_beat_anchor = self.musical_beat_at(t_now_sec);
        self.beat_anchor = next_downbeat.max(0.0);
        self.t_anchor_sec = t_now_sec;
        self.manual_downbeat_locked = true;
    }

    pub fn clear_manual_downbeat_lock(&mut self) {
        self.manual_downbeat_locked = false;
    }

    /// Shifts the integer beat count forward by `0..=3` beats so `beat_index % 4 == target_bar_beat % 4`
    /// while preserving exact fractional beat phase and monotonic `beat_at`. Ignored when the operator
    /// has manually locked Beat 1 via Sync Tap.
    pub fn align_bar_slot(&mut self, target_bar_beat: u8, t_now_sec: f64) {
        if self.manual_downbeat_locked {
            return;
        }
        let cur_beat = self.beat_at(t_now_sec);
        let cur_slot = (cur_beat.floor() as i64).rem_euclid(4);
        let desired = (target_bar_beat % 4) as i64;
        let delta = (desired - cur_slot).rem_euclid(4);
        if delta == 0 {
            return;
        }
        self.musical_beat_anchor = self.musical_beat_at(t_now_sec);
        self.beat_anchor = cur_beat + (delta as f64);
        self.t_anchor_sec = t_now_sec;
    }

    /// Aligns both BPM and fractional beat phase `[0, 1)` from an external clock source
    /// (e.g. Ableton Link or MIDI Clock).
    pub fn set_external_clock(&mut self, new_bpm: f32, beat_phase: f64, t_now_sec: f64) {
        if new_bpm.is_nan() || beat_phase.is_nan() {
            return;
        }
        self.musical_beat_anchor = self.musical_beat_at(t_now_sec);
        let cur_beat = self.beat_at(t_now_sec);
        let target_frac = beat_phase.rem_euclid(1.0);
        let base_whole = cur_beat.floor();
        let mut candidate = base_whole + target_frac;
        if (candidate - cur_beat) < -0.5 {
            candidate += 1.0;
        } else if (candidate - cur_beat) > 0.5 {
            candidate -= 1.0;
        }
        self.beat_anchor = candidate;
        self.t_anchor_sec = t_now_sec;
        self.bpm = new_bpm.clamp(20.0, 300.0);
    }

    /// Smoothly converges BPM and beat phase via a rate-bounded Phase-Locked Loop (PLL)
    /// so fast audio callbacks never rewind `beat_at` or accelerate `beat_at` above 1.35x.
    pub fn nudge_external_pll(
        &mut self,
        target_bpm: f32,
        target_phase: f64,
        confidence: f32,
        max_step_beats: f64,
        t_now_sec: f64,
    ) {
        self.nudge_external_pll_ex(
            target_bpm,
            target_phase,
            confidence,
            max_step_beats,
            false,
            t_now_sec,
        );
    }

    /// Kick-assisted variant of `nudge_external_pll`: accelerates forward convergence when a
    /// strong low-band kick transient confirms beat timing while still preventing backward rewinds.
    pub fn nudge_external_pll_ex(
        &mut self,
        target_bpm: f32,
        target_phase: f64,
        confidence: f32,
        max_step_beats: f64,
        kick_assist: bool,
        t_now_sec: f64,
    ) {
        if target_bpm.is_nan() || target_phase.is_nan() || confidence.is_nan() || confidence <= 0.0
        {
            return;
        }
        let conf = confidence.clamp(0.0, 1.0);
        let cur_beat = self.beat_at(t_now_sec);
        let cur_musical = self.musical_beat_at(t_now_sec);
        let dt_sec = (t_now_sec - self.t_anchor_sec).max(0.0);
        // dt-invariant exponential BPM tracking so convergence speed (~0.35-0.65s) is consistent
        // across small (5ms) and large (42ms) audio callback buffers.
        let clamped_target_bpm = target_bpm.clamp(40.0, 240.0);
        let tau_bpm = (0.35 - 0.20 * (conf as f64)).clamp(0.14, 0.40);
        let eff_dt = dt_sec.clamp(0.005, 0.25);
        let bpm_alpha = (1.0 - (-eff_dt / tau_bpm).exp()).clamp(0.03, 0.65) as f32;
        self.bpm = (self.bpm + bpm_alpha * (clamped_target_bpm - self.bpm)).clamp(20.0, 300.0);

        let dt_beats = dt_sec * ((self.bpm as f64) / 60.0);
        let err =
            (target_phase.rem_euclid(1.0) - cur_beat.rem_euclid(1.0) + 0.5).rem_euclid(1.0) - 0.5;
        let phase_gain = if kick_assist { 0.55 } else { 0.25 };
        let max_neg = max_step_beats.abs().min((dt_beats * 0.35).max(0.0));
        let max_pos = if kick_assist {
            max_step_beats.abs().min((dt_beats * 0.65).max(0.0))
        } else {
            max_neg
        };
        let step = (err * phase_gain * (conf as f64)).clamp(-max_neg, max_pos);
        self.beat_anchor = cur_beat + step;
        self.musical_beat_anchor = cur_musical;
        self.t_anchor_sec = t_now_sec;
    }
}

fn default_active_scene_priority() -> i32 {
    crate::show::xml::DEFAULT_SCENE_PRIORITY
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
pub struct ActiveSceneInstance {
    pub scene_id: String,
    pub bank: Option<String>,
    #[serde(default = "default_active_scene_priority")]
    pub priority: i32,
    pub trigger_t_sec: f64,
    pub trigger_beat: f64,
    pub trigger_order: u64,
    pub fade_in_sec: f32,
    pub fade_out_sec: f32,
    pub release_t_sec: Option<f64>,
    pub release_start_alpha: f32,
}

impl ActiveSceneInstance {
    pub fn alpha_at(&self, t_now_sec: f64) -> f32 {
        if t_now_sec < self.trigger_t_sec {
            return 0.0;
        }
        let dt_in = (t_now_sec - self.trigger_t_sec).max(0.0) as f32;
        let in_alpha = if self.fade_in_sec <= 1e-6 {
            1.0
        } else {
            (dt_in / self.fade_in_sec).clamp(0.0, 1.0)
        };

        if let Some(rel_t) = self.release_t_sec {
            let dt_out = (t_now_sec - rel_t).max(0.0) as f32;
            let out_factor = if self.fade_out_sec <= 1e-6 {
                0.0
            } else {
                (1.0 - (dt_out / self.fade_out_sec)).clamp(0.0, 1.0)
            };
            (self.release_start_alpha * out_factor).clamp(0.0, 1.0)
        } else {
            in_alpha
        }
    }

    pub fn is_finished(&self, t_now_sec: f64) -> bool {
        match self.release_t_sec {
            Some(rel_t) => t_now_sec >= rel_t && self.alpha_at(t_now_sec) <= 1e-6,
            None => false,
        }
    }
}

pub fn integrate_tempo_map_beats(
    tempo_map: &[TempoPointDef],
    default_bpm: f32,
    t_start_sec: f64,
    t_end_sec: f64,
) -> f64 {
    if t_end_sec <= t_start_sec {
        return 0.0;
    }
    let fallback_bpm = (default_bpm.clamp(20.0, 300.0)) as f64;
    if tempo_map.is_empty() {
        return (t_end_sec - t_start_sec) * fallback_bpm / 60.0;
    }

    let mut points: Vec<&TempoPointDef> = tempo_map.iter().collect();
    points.sort_by(|a, b| a.at_sec.total_cmp(&b.at_sec));

    let bpm_at = |t: f64| -> f64 {
        let mut active = fallback_bpm;
        for pt in &points {
            if pt.at_sec <= t {
                active = (pt.bpm.clamp(20.0, 300.0)) as f64;
            } else {
                break;
            }
        }
        active
    };

    let mut cur = t_start_sec;
    let mut beats = 0.0f64;
    for pt in &points {
        if pt.at_sec > cur && pt.at_sec < t_end_sec {
            beats += (pt.at_sec - cur) * bpm_at(cur) / 60.0;
            cur = pt.at_sec;
        }
    }
    if t_end_sec > cur {
        beats += (t_end_sec - cur) * bpm_at(cur) / 60.0;
    }
    beats
}

pub fn effective_transition_sec(prev: &ClipDef, next: &ClipDef) -> f64 {
    if next.transition_in_sec <= 1e-4
        || prev.audio_file.is_some()
        || next.audio_file.is_some()
        || prev.duration_sec <= 1e-4
        || next.duration_sec <= 1e-4
    {
        return 0.0;
    }
    let prev_end = prev.start_sec + prev.duration_sec;
    if (next.start_sec - prev_end).abs() > 0.005 {
        return 0.0;
    }
    (next.transition_in_sec as f64)
        .min(prev.duration_sec)
        .min(next.duration_sec)
}

pub(super) fn clip_alpha_with_overrides(
    clip: &ClipDef,
    t_timeline_sec: f64,
    skip_fade_in: bool,
    skip_fade_out: bool,
    allow_extended_bounds: bool,
) -> f32 {
    if clip.duration_sec <= 0.0 {
        return 0.0;
    }
    let clip_end = clip.start_sec + clip.duration_sec;
    if !allow_extended_bounds && (t_timeline_sec < clip.start_sec || t_timeline_sec >= clip_end) {
        return 0.0;
    }
    let dt_in = (t_timeline_sec - clip.start_sec).max(0.0) as f32;
    let dt_rem = (clip_end - t_timeline_sec).max(0.0) as f32;
    let smoothstep = |u: f32| -> f32 {
        let t = u.clamp(0.0, 1.0);
        t * t * (3.0 - 2.0 * t)
    };
    let in_alpha = if skip_fade_in || clip.fade_in_sec <= 1e-6 {
        1.0
    } else {
        smoothstep(dt_in / clip.fade_in_sec)
    };
    let out_alpha = if skip_fade_out || clip.fade_out_sec <= 1e-6 {
        1.0
    } else {
        smoothstep(dt_rem / clip.fade_out_sec)
    };
    in_alpha.min(out_alpha)
}

pub fn clip_alpha_at(clip: &ClipDef, t_timeline_sec: f64) -> f32 {
    clip_alpha_with_overrides(clip, t_timeline_sec, false, false, false)
}

pub(super) fn blend_trait_states(
    fx_a: &[FixtureTraitState],
    cell_a: &[CellTraitState],
    fx_b: &[FixtureTraitState],
    cell_b: &[CellTraitState],
    cell_to_fixture: &[usize],
    w: f32,
    out_fx: &mut [FixtureTraitState],
    out_cell: &mut [CellTraitState],
) {
    let w = w.clamp(0.0, 1.0);
    let inv = 1.0 - w;
    for i in 0..out_fx.len() {
        let a = &fx_a[i];
        let b = &fx_b[i];
        let a_md = if a.master_dimmer_touched {
            a.master_dimmer
        } else if a.any_cell_dimmer_touched {
            1.0
        } else {
            0.0
        };
        let b_md = if b.master_dimmer_touched {
            b.master_dimmer
        } else if b.any_cell_dimmer_touched {
            1.0
        } else {
            0.0
        };
        let md_touched = a.master_dimmer_touched || b.master_dimmer_touched;
        out_fx[i].master_dimmer = if md_touched {
            (a_md * inv + b_md * w).clamp(0.0, 1.0)
        } else {
            0.0
        };
        out_fx[i].master_dimmer_touched = md_touched;
        out_fx[i].any_cell_touched = a.any_cell_touched || b.any_cell_touched;
        out_fx[i].any_cell_dimmer_touched = a.any_cell_dimmer_touched || b.any_cell_dimmer_touched;
        if w < 0.5 {
            out_fx[i].shutter = a.shutter;
            out_fx[i].shutter_touched = a.shutter_touched;
            out_fx[i].gobo_slot = a.gobo_slot;
            out_fx[i].gobo_slot_touched = a.gobo_slot_touched;
        } else {
            out_fx[i].shutter = b.shutter;
            out_fx[i].shutter_touched = b.shutter_touched;
            out_fx[i].gobo_slot = b.gobo_slot;
            out_fx[i].gobo_slot_touched = b.gobo_slot_touched;
        }
        out_fx[i].pan = (a.pan * inv + b.pan * w).clamp(0.0, 1.0);
        out_fx[i].pan_touched = a.pan_touched || b.pan_touched;
        out_fx[i].tilt = (a.tilt * inv + b.tilt * w).clamp(0.0, 1.0);
        out_fx[i].tilt_touched = a.tilt_touched || b.tilt_touched;
        out_fx[i].zoom = (a.zoom * inv + b.zoom * w).clamp(0.0, 1.0);
        out_fx[i].zoom_touched = a.zoom_touched || b.zoom_touched;
        out_fx[i].focus = (a.focus * inv + b.focus * w).clamp(0.0, 1.0);
        out_fx[i].focus_touched = a.focus_touched || b.focus_touched;
        out_fx[i].iris = (a.iris * inv + b.iris * w).clamp(0.0, 1.0);
        out_fx[i].iris_touched = a.iris_touched || b.iris_touched;
        out_fx[i].gobo_rotation = (a.gobo_rotation * inv + b.gobo_rotation * w).clamp(-1.0, 1.0);
        out_fx[i].gobo_rotation_touched = a.gobo_rotation_touched || b.gobo_rotation_touched;
        out_fx[i].prism = (a.prism * inv + b.prism * w).clamp(0.0, 1.0);
        out_fx[i].prism_touched = a.prism_touched || b.prism_touched;
        out_fx[i].prism_rotation = (a.prism_rotation * inv + b.prism_rotation * w).clamp(-1.0, 1.0);
        out_fx[i].prism_rotation_touched = a.prism_rotation_touched || b.prism_rotation_touched;
        out_fx[i].frost = (a.frost * inv + b.frost * w).clamp(0.0, 1.0);
        out_fx[i].frost_touched = a.frost_touched || b.frost_touched;
    }
    for j in 0..out_cell.len() {
        let a = &cell_a[j];
        let b = &cell_b[j];
        let fx_idx = cell_to_fixture.get(j).copied().unwrap_or(0);
        let a_fx = &fx_a[fx_idx];
        let b_fx = &fx_b[fx_idx];
        let a_dim = if a.dimmer_touched {
            a.dimmer
        } else if a_fx.master_dimmer_touched
            && !a_fx.any_cell_dimmer_touched
            && a_fx.master_dimmer > 0.0
        {
            1.0
        } else {
            0.0
        };
        let b_dim = if b.dimmer_touched {
            b.dimmer
        } else if b_fx.master_dimmer_touched
            && !b_fx.any_cell_dimmer_touched
            && b_fx.master_dimmer > 0.0
        {
            1.0
        } else {
            0.0
        };
        let dim_touched = a.dimmer_touched || b.dimmer_touched;
        out_cell[j].dimmer = if dim_touched {
            (a_dim * inv + b_dim * w).clamp(0.0, 1.0)
        } else {
            0.0
        };
        out_cell[j].dimmer_touched = dim_touched;
        out_cell[j].color = [
            (a.color[0] * inv + b.color[0] * w).clamp(0.0, 1.0),
            (a.color[1] * inv + b.color[1] * w).clamp(0.0, 1.0),
            (a.color[2] * inv + b.color[2] * w).clamp(0.0, 1.0),
        ];
        out_cell[j].color_touched = a.color_touched || b.color_touched;
    }
}
