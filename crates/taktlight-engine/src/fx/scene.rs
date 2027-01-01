use std::collections::HashMap;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::engine::evaluator::ClockInput;
use crate::mixer::color::{
    linear_rgb_to_oklab, oklab_to_linear_rgb, parse_hex_to_linear_rgb, sample_hex_stops_linear,
    sample_value_stops, CompiledBeamPalette, CompiledColorPalette, CompiledDimmerPalette,
    CompiledPositionPalette,
};
use crate::mixer::traits::{
    fold_layers_into_states, resolve_target_cells_and_fixtures, CellTraitDelta, CellTraitState,
    FixtureTraitDelta, FixtureTraitState, MergeOp, ShutterState,
};
use crate::show::patch::FixtureRole;
use crate::show::spatial::{hash_u32, OrderRule};
use crate::show::xml::{
    AutomationTarget, ClipDef, ClipSourceKind, DurationUnit, FxBlockDef, FxElementDef, SceneDef,
    SceneSequenceStepDef, SceneStackEntryDef, SequencePlaybackMode, TempoPointDef, TrackType,
};
use crate::state::plan::RenderPlan;
use crate::state::runtime::RuntimeControl;

use super::automation::{evaluate_automation_curve, CompiledClipPhaseLut};
use super::evaluators::{
    evaluate_curve_1d_phase, evaluate_motion_2d_phase, evaluate_spatial_shader_2d_phase_with_bounds,
    evaluate_step_chase_phase_ex, evaluate_step_chase_random_phase, evaluate_step_phaser_position,
    evaluate_strobe_software_on, resolve_gizmo_half_extents, sample_spectrum_band_max_pool,
    synthesize_24_bands_from_3_band, MotionShape2D, Shader2DKind, Waveform1D,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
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
        if target_bpm.is_nan()
            || target_phase.is_nan()
            || confidence.is_nan()
            || confidence <= 0.0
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
        let err = (target_phase.rem_euclid(1.0) - cur_beat.rem_euclid(1.0) + 0.5).rem_euclid(1.0)
            - 0.5;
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ActiveSceneInstance {
    pub scene_id: String,
    pub bank: Option<String>,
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

#[derive(Clone, Copy)]
struct ResolvedPaletteOverride<'a> {
    prev: Option<&'a CompiledColorPalette>,
    active: Option<&'a CompiledColorPalette>,
    blend: f32,
}

fn blend_linear_rgb(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    let k = t.clamp(0.0, 1.0);
    [
        a[0] + k * (b[0] - a[0]),
        a[1] + k * (b[1] - a[1]),
        a[2] + k * (b[2] - a[2]),
    ]
}

fn sample_color_palette_linear(
    color_map: &HashMap<&str, &CompiledColorPalette>,
    palette_ref: Option<&str>,
    w: f32,
    palette_override: Option<&ResolvedPaletteOverride<'_>>,
) -> [f32; 3] {
    let clamped = w.clamp(0.0, 1.0);
    let base_rgb = if let Some(pal) = palette_ref.and_then(|id| color_map.get(id).copied()) {
        pal.sample_linear_rgb(clamped)
    } else {
        [clamped, clamped, clamped]
    };
    if let Some(ov) = palette_override {
        let prev_rgb = ov
            .prev
            .map(|p| p.sample_linear_rgb(clamped))
            .unwrap_or(base_rgb);
        let next_rgb = ov
            .active
            .map(|p| p.sample_linear_rgb(clamped))
            .unwrap_or(base_rgb);
        return blend_linear_rgb(prev_rgb, next_rgb, ov.blend);
    }
    base_rgb
}

fn sample_color_element_linear(
    color_map: &HashMap<&str, &CompiledColorPalette>,
    palette_ref: Option<&str>,
    inline_colors: &[String],
    w: f32,
    gradient: f32,
    grayscale: bool,
    cyclic: bool,
    palette_override: Option<&ResolvedPaletteOverride<'_>>,
) -> [f32; 3] {
    let base_rgb = if !inline_colors.is_empty() {
        sample_hex_stops_linear(inline_colors, w, gradient, grayscale, cyclic)
    } else if let Some(pal) = palette_ref.and_then(|id| color_map.get(id).copied()) {
        pal.sample_linear_rgb_ex(w, gradient, grayscale, cyclic)
    } else {
        let clamped = if cyclic {
            w.rem_euclid(1.0)
        } else {
            w.clamp(0.0, 1.0)
        };
        [clamped, clamped, clamped]
    };
    if let Some(ov) = palette_override {
        if !grayscale && (palette_ref.is_some() || inline_colors.is_empty()) {
            let prev_rgb = ov
                .prev
                .map(|p| p.sample_linear_rgb_ex(w, gradient, grayscale, cyclic))
                .unwrap_or(base_rgb);
            let next_rgb = ov
                .active
                .map(|p| p.sample_linear_rgb_ex(w, gradient, grayscale, cyclic))
                .unwrap_or(base_rgb);
            return blend_linear_rgb(prev_rgb, next_rgb, ov.blend);
        }
    }
    base_rgb
}

fn apply_scalar_trait_to_cell(
    trait_name: &str,
    op: MergeOp,
    cell_idx: usize,
    val: f32,
    alpha: f32,
    cell_to_fixture: &[usize],
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
) {
    let t = trait_name.trim().to_ascii_lowercase();
    match t.as_str() {
        "red" => {
            cell_states[cell_idx].color[0] =
                op.apply_scalar(cell_states[cell_idx].color[0], val, alpha);
            cell_states[cell_idx].color_touched = true;
            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                fixture_states[fx_idx].any_cell_touched = true;
            }
        }
        "green" => {
            cell_states[cell_idx].color[1] =
                op.apply_scalar(cell_states[cell_idx].color[1], val, alpha);
            cell_states[cell_idx].color_touched = true;
            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                fixture_states[fx_idx].any_cell_touched = true;
            }
        }
        "blue" => {
            cell_states[cell_idx].color[2] =
                op.apply_scalar(cell_states[cell_idx].color[2], val, alpha);
            cell_states[cell_idx].color_touched = true;
            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                fixture_states[fx_idx].any_cell_touched = true;
            }
        }
        "white" => {
            let delta = CellTraitDelta {
                dimmer: None,
                color: Some((op, [val, val, val])),
            };
            if cell_states[cell_idx].apply_cell_delta(&delta, alpha) {
                if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                    fixture_states[fx_idx].any_cell_touched = true;
                }
            }
        }
        "strobe" => {
            if alpha > 0.1 {
                if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                    fixture_states[fx_idx].shutter = if val > 0.05 {
                        ShutterState::StrobeHz(1.0 + val.clamp(0.0, 1.0) * 19.0)
                    } else {
                        ShutterState::Open
                    };
                    fixture_states[fx_idx].shutter_touched = true;
                }
            }
        }
        "pan" | "tilt" | "zoom" | "focus" | "iris" | "frost" | "prism" | "gobo" | "gobo_slot"
        | "gobo_rotation" | "prism_rotation" => {
            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                let mut delta = FixtureTraitDelta::default();
                match t.as_str() {
                    "pan" => delta.pan = Some((op, val)),
                    "tilt" => delta.tilt = Some((op, val)),
                    "zoom" => delta.zoom = Some((op, val)),
                    "focus" => delta.focus = Some((op, val)),
                    "iris" => delta.iris = Some((op, val)),
                    "frost" => delta.frost = Some((op, val)),
                    "prism" => delta.prism = Some((op, val)),
                    "gobo" | "gobo_slot" => delta.gobo_slot = Some(val.max(0.0).round() as u16),
                    "gobo_rotation" => delta.gobo_rotation = Some((op, val)),
                    "prism_rotation" => delta.prism_rotation = Some((op, val)),
                    _ => {}
                }
                fixture_states[fx_idx].apply_fixture_delta(&delta, alpha);
            }
        }
        _ => {
            let delta = CellTraitDelta {
                dimmer: Some((op, val)),
                color: None,
            };
            if cell_states[cell_idx].apply_cell_delta(&delta, alpha) {
                if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                    fixture_states[fx_idx].any_cell_touched = true;
                    fixture_states[fx_idx].any_cell_dimmer_touched = true;
                }
            }
        }
    }
}

fn resolve_element_base_phase(
    b_block: f64,
    t_local: f64,
    cycle_cycles: f64,
    legacy_beats: Option<f32>,
    speed_hz: Option<f32>,
    rate_cycles: Option<f32>,
) -> f64 {
    if let Some(hz) = speed_hz {
        if hz > 0.0 {
            return t_local * (hz as f64);
        }
    }
    if let Some(rb) = legacy_beats {
        if rb > 0.0 {
            return b_block / (rb as f64);
        }
    }
    if let Some(rc) = rate_cycles {
        if rc <= 0.0 {
            return 0.0;
        }
        return cycle_cycles * (rc as f64);
    }
    cycle_cycles
}

const MAX_SCENE_SEQUENCE_DEPTH: u8 = 4;

pub fn compute_scene_sequence_duration_sec(steps: &[SceneSequenceStepDef], bpm: f32) -> f64 {
    let sec_per_beat = 60.0 / (bpm.max(1.0) as f64);
    steps
        .iter()
        .map(|st| match st.duration_unit {
            DurationUnit::Seconds => (st.duration_value as f64).max(0.05),
            DurationUnit::Beats => (st.duration_value as f64).max(0.05) * sec_per_beat,
        })
        .sum()
}

fn compute_block_natural_duration_sec(block: &FxBlockDef, show_bpm: f32) -> f64 {
    if let Some(FxElementDef::SceneSequence { steps, .. }) = block
        .elements
        .iter()
        .find(|el| matches!(el, FxElementDef::SceneSequence { .. }))
    {
        let seq_dur = compute_scene_sequence_duration_sec(steps, show_bpm);
        if seq_dur > 0.05 {
            return seq_dur;
        }
    }
    block
        .duration_sec
        .map(|s| (s as f64).max(0.05))
        .unwrap_or_else(|| {
            (block.duration_beats.max(0.25) as f64) * (60.0 / show_bpm.max(1.0) as f64)
        })
}

fn seq_seeded_hash(seed_str: &str, salt: u64) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325 ^ salt.wrapping_mul(0x9e3779b97f4a7c15);
    for b in seed_str.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h ^= h >> 33;
    h = h.wrapping_mul(0xff51afd7ed558ccd);
    h ^= h >> 33;
    h
}

fn build_seeded_random_order(n: usize, seed_str: &str, cycle: u64) -> Vec<usize> {
    let mut order: Vec<usize> = (0..n).collect();
    if n <= 1 {
        return order;
    }
    let mut state = seq_seeded_hash(seed_str, cycle.wrapping_add(1));
    for i in (1..n).rev() {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let j = ((state >> 33) as usize) % (i + 1);
        order.swap(i, j);
    }
    order
}

#[allow(clippy::too_many_arguments)]
fn fold_scene_sequence_into_states(
    plan: &RenderPlan,
    runtime: &RuntimeControl,
    parent_block_id: &str,
    steps: &[SceneSequenceStepDef],
    playback_mode: SequencePlaybackMode,
    random_next_scene: bool,
    effective_target_group: &str,
    scene_alpha: f32,
    t_local: f64,
    b_local: f64,
    block_map: &HashMap<&str, &FxBlockDef>,
    scene_map: &HashMap<&str, &SceneDef>,
    fixture_index_by_id: &HashMap<&str, usize>,
    cell_to_fixture: &[usize],
    color_map: &HashMap<&str, &CompiledColorPalette>,
    dimmer_map: &HashMap<&str, &CompiledDimmerPalette>,
    position_map: &HashMap<&str, &CompiledPositionPalette>,
    beam_map: &HashMap<&str, &CompiledBeamPalette>,
    palette_override: Option<&ResolvedPaletteOverride<'_>>,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
    depth: u8,
) {
    if depth >= MAX_SCENE_SEQUENCE_DEPTH || steps.is_empty() || scene_alpha <= 0.0 {
        return;
    }

    let sec_per_beat = if t_local > 1e-6 && b_local > 1e-6 {
        (t_local / b_local).clamp(0.05, 10.0)
    } else {
        60.0 / (plan.show_bpm.max(1.0) as f64)
    };

    let step_durs: Vec<f64> = steps
        .iter()
        .map(|st| match st.duration_unit {
            DurationUnit::Seconds => (st.duration_value as f64).max(0.05),
            DurationUnit::Beats => (st.duration_value as f64).max(0.05) * sec_per_beat,
        })
        .collect();

    let n = steps.len();
    let total_linear_dur: f64 = step_durs.iter().sum();
    if total_linear_dur <= 1e-9 {
        return;
    }

    let t_clamped = t_local.max(0.0);
    let (active_idx, prev_idx, step_local_t): (usize, Option<usize>, f64) = match playback_mode {
        SequencePlaybackMode::Loop => {
            let t_mod = t_clamped.rem_euclid(total_linear_dur);
            let mut acc = 0.0;
            let mut found_idx = n - 1;
            let mut local_t = 0.0;
            for (i, &dur) in step_durs.iter().enumerate() {
                if t_mod < acc + dur || i == n - 1 {
                    found_idx = i;
                    local_t = (t_mod - acc).max(0.0);
                    break;
                }
                acc += dur;
            }
            let prev = if n > 1 && (found_idx > 0 || t_clamped >= step_durs[0]) {
                Some((found_idx + n - 1) % n)
            } else {
                None
            };
            (found_idx, prev, local_t)
        }
        SequencePlaybackMode::OneShot => {
            if t_clamped >= total_linear_dur {
                (n - 1, None, step_durs[n - 1])
            } else {
                let mut acc = 0.0;
                let mut found_idx = n - 1;
                let mut local_t = 0.0;
                for (i, &dur) in step_durs.iter().enumerate() {
                    if t_clamped < acc + dur || i == n - 1 {
                        found_idx = i;
                        local_t = (t_clamped - acc).max(0.0);
                        break;
                    }
                    acc += dur;
                }
                let prev = if found_idx > 0 {
                    Some(found_idx - 1)
                } else {
                    None
                };
                (found_idx, prev, local_t)
            }
        }
        SequencePlaybackMode::Bounce => {
            if n == 1 {
                (0, None, t_clamped.rem_euclid(step_durs[0]))
            } else {
                let mut order: Vec<usize> = Vec::with_capacity(2 * n - 2);
                for i in 0..n {
                    order.push(i);
                }
                for i in (1..n - 1).rev() {
                    order.push(i);
                }
                let cycle_dur: f64 = order.iter().map(|&idx| step_durs[idx]).sum();
                let t_mod = t_clamped.rem_euclid(cycle_dur);
                let mut acc = 0.0;
                let mut found_pos = order.len() - 1;
                let mut local_t = 0.0;
                for (pos, &step_idx) in order.iter().enumerate() {
                    let dur = step_durs[step_idx];
                    if t_mod < acc + dur || pos == order.len() - 1 {
                        found_pos = pos;
                        local_t = (t_mod - acc).max(0.0);
                        break;
                    }
                    acc += dur;
                }
                let found_idx = order[found_pos];
                let prev = if found_pos > 0 || t_clamped >= step_durs[order[0]] {
                    Some(order[(found_pos + order.len() - 1) % order.len()])
                } else {
                    None
                };
                (found_idx, prev, local_t)
            }
        }
        SequencePlaybackMode::Random => {
            if n == 1 {
                (0, None, t_clamped.rem_euclid(step_durs[0]))
            } else {
                let cycle = (t_clamped / total_linear_dur).floor().max(0.0) as u64;
                let order = build_seeded_random_order(n, parent_block_id, cycle);
                let t_mod = t_clamped.rem_euclid(total_linear_dur);
                let mut acc = 0.0;
                let mut found_pos = n - 1;
                let mut local_t = 0.0;
                for (pos, &step_idx) in order.iter().enumerate() {
                    let dur = step_durs[step_idx];
                    if t_mod < acc + dur || pos == n - 1 {
                        found_pos = pos;
                        local_t = (t_mod - acc).max(0.0);
                        break;
                    }
                    acc += dur;
                }
                let found_idx = order[found_pos];
                let prev = if found_pos > 0 {
                    Some(order[found_pos - 1])
                } else if cycle > 0 {
                    let prev_order = build_seeded_random_order(n, parent_block_id, cycle - 1);
                    prev_order.last().copied()
                } else {
                    None
                };
                (found_idx, prev, local_t)
            }
        }
    };

    let honor_step_targets =
        effective_target_group.trim().is_empty() || effective_target_group.eq_ignore_ascii_case("all");

    let eval_scene_ref = |step_scene: &SceneDef,
                          weight_alpha: f32,
                          local_t_sec: f64,
                          fixture_states: &mut [FixtureTraitState],
                          cell_states: &mut [CellTraitState]| {
        if weight_alpha <= 1e-6 || step_scene.timeline_ref.is_some() {
            return;
        }
        let step_b_local = local_t_sec / sec_per_beat;
        let scene_target = step_scene
            .target_group
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        for block_ref in &step_scene.block_refs {
            if !parent_block_id.is_empty() && block_ref == parent_block_id {
                continue;
            }
            let Some(step_block) = block_map.get(block_ref.as_str()).copied() else {
                continue;
            };
            let target_group = if honor_step_targets {
                scene_target
                    .or_else(|| {
                        step_block
                            .target_group
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                    })
                    .unwrap_or(effective_target_group)
            } else {
                effective_target_group
            };
            fold_fx_block_into_states(
                plan,
                runtime,
                step_block,
                target_group,
                Some((step_scene.duration_value, step_scene.duration_unit)),
                weight_alpha,
                local_t_sec,
                step_b_local,
                block_map,
                scene_map,
                fixture_index_by_id,
                cell_to_fixture,
                color_map,
                dimmer_map,
                position_map,
                beam_map,
                palette_override,
                fixture_states,
                cell_states,
                depth + 1,
            );
        }
    };

    // Optional deterministic Random Next-Scene Jump upon sequence completion (OneShot past total_linear_dur)
    if random_next_scene
        && playback_mode == SequencePlaybackMode::OneShot
        && t_clamped >= total_linear_dur
    {
        let parent_bank = plan
            .scenes
            .iter()
            .find(|s| s.block_refs.iter().any(|b| b == parent_block_id))
            .and_then(|s| s.bank.as_deref());
        let mut candidates: Vec<&SceneDef> = plan
            .scenes
            .iter()
            .filter(|s| {
                s.timeline_ref.is_none()
                    && !s.block_refs.iter().any(|b| b == parent_block_id)
                    && parent_bank
                        .map(|bk| s.bank.as_deref() == Some(bk))
                        .unwrap_or(true)
            })
            .collect();
        if candidates.is_empty() {
            candidates = plan
                .scenes
                .iter()
                .filter(|s| {
                    s.timeline_ref.is_none() && !s.block_refs.iter().any(|b| b == parent_block_id)
                })
                .collect();
        }
        if !candidates.is_empty() {
            let over_t = (t_clamped - total_linear_dur).max(0.0);
            let post_cycle = (over_t / total_linear_dur).floor().max(0.0) as u64;
            let pick_idx =
                (seq_seeded_hash(parent_block_id, post_cycle.wrapping_add(101)) as usize)
                    % candidates.len();
            eval_scene_ref(
                candidates[pick_idx],
                scene_alpha,
                over_t.rem_euclid(total_linear_dur),
                fixture_states,
                cell_states,
            );
            return;
        }
    }

    let eval_step = |step_idx: usize,
                         weight_alpha: f32,
                         local_t_sec: f64,
                         fixture_states: &mut [FixtureTraitState],
                         cell_states: &mut [CellTraitState]| {
        if weight_alpha <= 1e-6 {
            return;
        }
        let Some(step_scene) = scene_map.get(steps[step_idx].scene_id.as_str()).copied() else {
            return;
        };
        eval_scene_ref(
            step_scene,
            weight_alpha,
            local_t_sec,
            fixture_states,
            cell_states,
        );
    };

    let fade_sec = (steps[active_idx].fade_sec as f64)
        .max(0.0)
        .min(step_durs[active_idx]);
    if fade_sec > 1e-6 && step_local_t < fade_sec {
        if let Some(prev_i) = prev_idx {
            if prev_i != active_idx {
                let cur_weight = (step_local_t / fade_sec).clamp(0.0, 1.0) as f32;
                let prev_weight = 1.0 - cur_weight;
                // Evaluate both steps into isolated buffers at full alpha and linearly crossfade
                // so HTP two-step transitions do not dip to 50% brightness at midpoint.
                let mut prev_fx = vec![FixtureTraitState::default(); fixture_states.len()];
                let mut prev_cells = vec![CellTraitState::default(); cell_states.len()];
                eval_step(
                    prev_i,
                    1.0,
                    step_durs[prev_i] + step_local_t,
                    &mut prev_fx,
                    &mut prev_cells,
                );
                let mut cur_fx = vec![FixtureTraitState::default(); fixture_states.len()];
                let mut cur_cells = vec![CellTraitState::default(); cell_states.len()];
                eval_step(
                    active_idx,
                    1.0,
                    step_local_t,
                    &mut cur_fx,
                    &mut cur_cells,
                );
                for i in 0..fixture_states.len() {
                    let p = &prev_fx[i];
                    let c = &cur_fx[i];
                    if p.master_dimmer_touched || c.master_dimmer_touched {
                        let pv = if p.master_dimmer_touched { p.master_dimmer } else { 0.0 };
                        let cv = if c.master_dimmer_touched { c.master_dimmer } else { 0.0 };
                        let blended = pv * prev_weight + cv * cur_weight;
                        let delta = FixtureTraitDelta {
                            master_dimmer: Some((MergeOp::Htp, blended)),
                            ..FixtureTraitDelta::default()
                        };
                        fixture_states[i].apply_fixture_delta(&delta, scene_alpha);
                    }
                    if p.pan_touched || c.pan_touched {
                        let pv = if p.pan_touched { p.pan } else { c.pan };
                        let cv = if c.pan_touched { c.pan } else { p.pan };
                        let delta = FixtureTraitDelta {
                            pan: Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight)),
                            ..FixtureTraitDelta::default()
                        };
                        fixture_states[i].apply_fixture_delta(&delta, scene_alpha);
                    }
                    if p.tilt_touched || c.tilt_touched {
                        let pv = if p.tilt_touched { p.tilt } else { c.tilt };
                        let cv = if c.tilt_touched { c.tilt } else { p.tilt };
                        let delta = FixtureTraitDelta {
                            tilt: Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight)),
                            ..FixtureTraitDelta::default()
                        };
                        fixture_states[i].apply_fixture_delta(&delta, scene_alpha);
                    }
                    if p.any_cell_touched || c.any_cell_touched {
                        fixture_states[i].any_cell_touched = true;
                    }
                    if p.any_cell_dimmer_touched || c.any_cell_dimmer_touched {
                        fixture_states[i].any_cell_dimmer_touched = true;
                    }
                }
                for i in 0..cell_states.len() {
                    let p = &prev_cells[i];
                    let c = &cur_cells[i];
                    let dim_opt = if p.dimmer_touched || c.dimmer_touched {
                        let pv = if p.dimmer_touched { p.dimmer } else { 0.0 };
                        let cv = if c.dimmer_touched { c.dimmer } else { 0.0 };
                        Some((MergeOp::Htp, pv * prev_weight + cv * cur_weight))
                    } else {
                        None
                    };
                    let col_opt = if p.color_touched || c.color_touched {
                        let pc = if p.color_touched { p.color } else { [0.0; 3] };
                        let cc = if c.color_touched { c.color } else { [0.0; 3] };
                        Some((
                            MergeOp::Ltp,
                            [
                                pc[0] * prev_weight + cc[0] * cur_weight,
                                pc[1] * prev_weight + cc[1] * cur_weight,
                                pc[2] * prev_weight + cc[2] * cur_weight,
                            ],
                        ))
                    } else {
                        None
                    };
                    if dim_opt.is_some() || col_opt.is_some() {
                        let delta = CellTraitDelta {
                            dimmer: dim_opt,
                            color: col_opt,
                        };
                        if cell_states[i].apply_cell_delta(&delta, scene_alpha) {
                            if let Some(&fx_idx) = cell_to_fixture.get(i) {
                                fixture_states[fx_idx].any_cell_touched = true;
                                if dim_opt.is_some() {
                                    fixture_states[fx_idx].any_cell_dimmer_touched = true;
                                }
                            }
                        }
                    }
                }
                return;
            }
        }
    }

    eval_step(
        active_idx,
        scene_alpha,
        step_local_t,
        fixture_states,
        cell_states,
    );
}

/// Blends an isolated child/stack scratch buffer onto a destination state buffer with strict LTP
/// per touched trait category (`dimmer`, `color`, `shutter`, `position`, `beam`).
fn merge_scratch_ltp_into_states(
    src_fx: &[FixtureTraitState],
    src_cells: &[CellTraitState],
    dst_fx: &mut [FixtureTraitState],
    dst_cells: &mut [CellTraitState],
    weight: f32,
) {
    let w = weight.clamp(0.0, 1.0);
    if w <= 1e-6 {
        return;
    }
    let lerp_opt = |dst_val: &mut f32, dst_touched: &mut bool, src_val: f32, src_touched: bool| {
        if !src_touched {
            return;
        }
        if *dst_touched {
            *dst_val += (src_val - *dst_val) * w;
        } else {
            *dst_val = src_val;
            *dst_touched = true;
        }
    };
    for (s, d) in src_fx.iter().zip(dst_fx.iter_mut()) {
        if s.master_dimmer_touched {
            if d.master_dimmer_touched {
                d.master_dimmer += (s.master_dimmer - d.master_dimmer) * w;
            } else {
                d.master_dimmer = s.master_dimmer * w;
                d.master_dimmer_touched = true;
            }
        }
        if s.shutter_touched && w > 0.01 {
            d.shutter = s.shutter;
            d.shutter_touched = true;
        }
        lerp_opt(&mut d.pan, &mut d.pan_touched, s.pan, s.pan_touched);
        lerp_opt(&mut d.tilt, &mut d.tilt_touched, s.tilt, s.tilt_touched);
        lerp_opt(&mut d.zoom, &mut d.zoom_touched, s.zoom, s.zoom_touched);
        lerp_opt(&mut d.focus, &mut d.focus_touched, s.focus, s.focus_touched);
        lerp_opt(&mut d.iris, &mut d.iris_touched, s.iris, s.iris_touched);
        if s.gobo_slot_touched && w > 0.01 {
            d.gobo_slot = s.gobo_slot;
            d.gobo_slot_touched = true;
        }
        lerp_opt(
            &mut d.gobo_rotation,
            &mut d.gobo_rotation_touched,
            s.gobo_rotation,
            s.gobo_rotation_touched,
        );
        lerp_opt(&mut d.prism, &mut d.prism_touched, s.prism, s.prism_touched);
        lerp_opt(
            &mut d.prism_rotation,
            &mut d.prism_rotation_touched,
            s.prism_rotation,
            s.prism_rotation_touched,
        );
        lerp_opt(&mut d.frost, &mut d.frost_touched, s.frost, s.frost_touched);
        if s.any_cell_touched {
            d.any_cell_touched = true;
        }
        if s.any_cell_dimmer_touched {
            d.any_cell_dimmer_touched = true;
        }
    }
    for (s, d) in src_cells.iter().zip(dst_cells.iter_mut()) {
        if s.dimmer_touched {
            if d.dimmer_touched {
                d.dimmer += (s.dimmer - d.dimmer) * w;
            } else {
                d.dimmer = s.dimmer * w;
                d.dimmer_touched = true;
            }
        }
        if s.color_touched {
            if d.color_touched {
                d.color[0] += (s.color[0] - d.color[0]) * w;
                d.color[1] += (s.color[1] - d.color[1]) * w;
                d.color[2] += (s.color[2] - d.color[2]) * w;
            } else {
                d.color = s.color;
                d.color_touched = true;
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn fold_scene_stack_into_states(
    plan: &RenderPlan,
    runtime: &RuntimeControl,
    parent_block_id: &str,
    entries: &[SceneStackEntryDef],
    inline_overrides: &[FxElementDef],
    effective_target_group: &str,
    scene_alpha: f32,
    t_local: f64,
    b_local: f64,
    block_map: &HashMap<&str, &FxBlockDef>,
    scene_map: &HashMap<&str, &SceneDef>,
    fixture_index_by_id: &HashMap<&str, usize>,
    cell_to_fixture: &[usize],
    color_map: &HashMap<&str, &CompiledColorPalette>,
    dimmer_map: &HashMap<&str, &CompiledDimmerPalette>,
    position_map: &HashMap<&str, &CompiledPositionPalette>,
    beam_map: &HashMap<&str, &CompiledBeamPalette>,
    palette_override: Option<&ResolvedPaletteOverride<'_>>,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
    depth: u8,
) {
    if depth >= MAX_SCENE_SEQUENCE_DEPTH || scene_alpha <= 0.0 {
        return;
    }
    let fx_count = plan.fixtures.len();
    let cell_count = plan.cell_count as usize;
    let mut stack_fx = vec![FixtureTraitState::default(); fx_count];
    let mut stack_cells = vec![CellTraitState::default(); cell_count];

    // Evaluate non-muted child scenes in parallel into isolated entry scratch buffers at alpha=1.0,
    // merging top-to-bottom so bottom overrides top (LTP per touched trait category).
    for entry in entries {
        if entry.muted || entry.weight <= 1e-6 {
            continue;
        }
        let Some(child_scene) = scene_map.get(entry.scene_id.as_str()).copied() else {
            continue;
        };
        if child_scene.timeline_ref.is_some() {
            continue;
        }
        let mut entry_fx = vec![FixtureTraitState::default(); fx_count];
        let mut entry_cells = vec![CellTraitState::default(); cell_count];
        let child_dur = Some((child_scene.duration_value, child_scene.duration_unit));
        for bref in &child_scene.block_refs {
            if bref == parent_block_id {
                continue;
            }
            if let Some(child_blk) = block_map.get(bref.as_str()).copied() {
                let tg = child_scene
                    .target_group
                    .as_deref()
                    .or(child_blk.target_group.as_deref())
                    .unwrap_or(effective_target_group);
                fold_fx_block_into_states(
                    plan,
                    runtime,
                    child_blk,
                    tg,
                    child_dur,
                    1.0,
                    t_local,
                    b_local,
                    block_map,
                    scene_map,
                    fixture_index_by_id,
                    cell_to_fixture,
                    color_map,
                    dimmer_map,
                    position_map,
                    beam_map,
                    palette_override,
                    &mut entry_fx,
                    &mut entry_cells,
                    depth + 1,
                );
            }
        }
        merge_scratch_ltp_into_states(
            &entry_fx,
            &entry_cells,
            &mut stack_fx,
            &mut stack_cells,
            entry.weight,
        );
    }

    // Evaluate inline_overrides last directly onto the accumulated stack buffer so `scale`
    // overrides (such as Group Dimmer overrides) scale the stack in-place rather than multiplying
    // a zero-initialized scratch buffer to 0.0 and LTP-blacking out the look (#96).
    for ov_elem in inline_overrides {
        if let FxElementDef::StaticTrait {
            trait_name,
            op,
            target_group,
            value_start,
            value_end,
            order,
            ..
        } = ov_elem
        {
            if op.eq_ignore_ascii_case("scale")
                && (trait_name == "dimmer" || trait_name == "master_dimmer")
            {
                let ov_target = target_group
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(effective_target_group);
                let (cells, fixtures) = resolve_target_cells_and_fixtures(
                    ov_target,
                    *order,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                let v0 = value_start.unwrap_or(1.0);
                let v1 = value_end.unwrap_or(v0);
                let fx_scale = v0.clamp(0.0, 1.0);
                for fx_idx in fixtures {
                    if let Some(fs) = stack_fx.get_mut(fx_idx) {
                        if fs.master_dimmer_touched {
                            fs.master_dimmer = (fs.master_dimmer * fx_scale).clamp(0.0, 1.0);
                        }
                    }
                }
                if trait_name == "dimmer" {
                    for (cell_idx, u) in cells {
                        if let Some(cs) = stack_cells.get_mut(cell_idx) {
                            if cs.dimmer_touched {
                                let cell_scale = (v0 + u * (v1 - v0)).clamp(0.0, 1.0);
                                cs.dimmer = (cs.dimmer * cell_scale).clamp(0.0, 1.0);
                            }
                        }
                    }
                }
                continue;
            }
        }
        let ov_block = FxBlockDef {
            id: format!("{parent_block_id}__inline_overrides"),
            name: "Inline Overrides".to_string(),
            target_group: Some(effective_target_group.to_string()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![ov_elem.clone()],
        };
        fold_fx_block_into_states(
            plan,
            runtime,
            &ov_block,
            effective_target_group,
            None,
            1.0,
            t_local,
            b_local,
            block_map,
            scene_map,
            fixture_index_by_id,
            cell_to_fixture,
            color_map,
            dimmer_map,
            position_map,
            beam_map,
            palette_override,
            &mut stack_fx,
            &mut stack_cells,
            depth + 1,
        );
    }

    // Blend finished stack buffer ONCE onto outer state using stack_alpha (scene_alpha)
    merge_scratch_ltp_into_states(
        &stack_fx,
        &stack_cells,
        fixture_states,
        cell_states,
        scene_alpha,
    );
}

#[allow(clippy::too_many_arguments)]
fn fold_fx_block_into_states(
    plan: &RenderPlan,
    runtime: &RuntimeControl,
    block: &FxBlockDef,
    effective_target_group: &str,
    scene_duration: Option<(f32, DurationUnit)>,
    scene_alpha: f32,
    t_local: f64,
    b_local: f64,
    block_map: &HashMap<&str, &FxBlockDef>,
    scene_map: &HashMap<&str, &SceneDef>,
    fixture_index_by_id: &HashMap<&str, usize>,
    cell_to_fixture: &[usize],
    color_map: &HashMap<&str, &CompiledColorPalette>,
    dimmer_map: &HashMap<&str, &CompiledDimmerPalette>,
    position_map: &HashMap<&str, &CompiledPositionPalette>,
    beam_map: &HashMap<&str, &CompiledBeamPalette>,
    palette_override: Option<&ResolvedPaletteOverride<'_>>,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
    depth: u8,
) {
    let cell_count = plan.cell_count as usize;
    let dur_beats = match scene_duration {
        Some((val, DurationUnit::Beats)) => (val as f64).max(0.05),
        _ => (block.duration_beats as f64).max(0.05),
    };
    let b_block = if block.loop_block {
        b_local.rem_euclid(dur_beats)
    } else {
        b_local.min(dur_beats)
    };
    let cycle_cycles = match scene_duration {
        Some((val, DurationUnit::Seconds)) => {
            let dur_sec = (val as f64).max(0.05);
            if block.loop_block {
                t_local / dur_sec
            } else {
                (t_local / dur_sec).min(1.0)
            }
        }
        _ => {
            if let Some(sec) = block.duration_sec {
                let dur_sec = (sec as f64).max(0.05);
                if block.loop_block {
                    t_local / dur_sec
                } else {
                    (t_local / dur_sec).min(1.0)
                }
            } else if block.loop_block {
                b_local / dur_beats
            } else {
                (b_local / dur_beats).min(1.0)
            }
        }
    };

    for elem in &block.elements {
        match elem {
            FxElementDef::StaticTrait {
                trait_name,
                op,
                target_group,
                palette_ref,
                value_start,
                value_end,
                hex_start,
                hex_end,
                shutter_mode,
                order,
            } => {
                let parsed_op = MergeOp::from_str(op).unwrap_or(MergeOp::Htp);
                let elem_target = target_group
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(effective_target_group);
                let (target_cells, target_fixtures) = resolve_target_cells_and_fixtures(
                    elem_target,
                    *order,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                if trait_name == "master_dimmer" {
                    let delta = FixtureTraitDelta {
                        master_dimmer: Some((parsed_op, value_start.unwrap_or(1.0))),
                        ..FixtureTraitDelta::default()
                    };
                    for fx_idx in target_fixtures {
                        fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                    }
                } else if trait_name == "shutter" {
                    if scene_alpha > 0.01 {
                        let hz = value_start.unwrap_or(8.0).clamp(0.5, 25.0);
                        let state = match shutter_mode.as_deref().unwrap_or("open") {
                            "closed" => ShutterState::Closed,
                            "strobe_hz" => ShutterState::StrobeHz(hz),
                            "random_strobe" => ShutterState::RandomStrobe(hz),
                            _ => ShutterState::Open,
                        };
                        let delta = FixtureTraitDelta {
                            shutter: Some(state),
                            ..FixtureTraitDelta::default()
                        };
                        for fx_idx in target_fixtures {
                            fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                        }
                    }
                } else if trait_name == "position" {
                    let (pan, tilt) = palette_ref
                        .as_deref()
                        .and_then(|id| position_map.get(id).copied())
                        .map(|p| (p.pan, p.tilt))
                        .unwrap_or((value_start.unwrap_or(0.5), value_end.unwrap_or(0.5)));
                    let delta = FixtureTraitDelta {
                        pan: Some((parsed_op, pan)),
                        tilt: Some((parsed_op, tilt)),
                        ..FixtureTraitDelta::default()
                    };
                    for fx_idx in target_fixtures {
                        fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                    }
                } else if trait_name == "beam" {
                    if let Some(bp) = palette_ref
                        .as_deref()
                        .and_then(|id| beam_map.get(id).copied())
                    {
                        let delta = FixtureTraitDelta {
                            zoom: bp.zoom.map(|v| (parsed_op, v)),
                            focus: bp.focus.map(|v| (parsed_op, v)),
                            iris: bp.iris.map(|v| (parsed_op, v)),
                            gobo_slot: bp.gobo_slot,
                            gobo_rotation: bp.gobo_rotation.map(|v| (parsed_op, v)),
                            prism: bp.prism.map(|v| (parsed_op, v)),
                            prism_rotation: bp.prism_rotation.map(|v| (parsed_op, v)),
                            frost: bp.frost.map(|v| (parsed_op, v)),
                            ..FixtureTraitDelta::default()
                        };
                        for fx_idx in target_fixtures {
                            fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                        }
                    }
                } else if matches!(
                    trait_name.as_str(),
                    "pan"
                        | "tilt"
                        | "zoom"
                        | "focus"
                        | "iris"
                        | "frost"
                        | "prism"
                        | "gobo"
                        | "gobo_slot"
                        | "gobo_rotation"
                        | "prism_rotation"
                ) {
                    let v0 = value_start.unwrap_or(0.5);
                    let v1 = value_end.unwrap_or(v0);
                    let total = target_fixtures.len();
                    for (pos, fx_idx) in target_fixtures.into_iter().enumerate() {
                        let u = if total > 1 {
                            (pos as f32) / ((total - 1) as f32)
                        } else {
                            0.0
                        };
                        let val = v0 + u * (v1 - v0);
                        let mut delta = FixtureTraitDelta::default();
                        match trait_name.as_str() {
                            "pan" => delta.pan = Some((parsed_op, val)),
                            "tilt" => delta.tilt = Some((parsed_op, val)),
                            "zoom" => delta.zoom = Some((parsed_op, val)),
                            "focus" => delta.focus = Some((parsed_op, val)),
                            "iris" => delta.iris = Some((parsed_op, val)),
                            "frost" => delta.frost = Some((parsed_op, val)),
                            "prism" => delta.prism = Some((parsed_op, val)),
                            "gobo" | "gobo_slot" => {
                                delta.gobo_slot = Some(val.max(0.0).round() as u16)
                            }
                            "gobo_rotation" => delta.gobo_rotation = Some((parsed_op, val)),
                            "prism_rotation" => delta.prism_rotation = Some((parsed_op, val)),
                            _ => {}
                        }
                        fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                    }
                } else if trait_name == "color" {
                    let v0 = value_start.unwrap_or(0.0);
                    let v1 = value_end.unwrap_or(1.0);
                    let inline_start = hex_start
                        .as_deref()
                        .and_then(parse_hex_to_linear_rgb);
                    let inline_end = hex_end
                        .as_deref()
                        .and_then(parse_hex_to_linear_rgb)
                        .or(inline_start);
                    for (cell_idx, u) in target_cells {
                        let w = v0 + u * (v1 - v0);
                        let base_rgb = if palette_ref.is_some() {
                            sample_color_palette_linear(color_map, palette_ref.as_deref(), w, None)
                        } else if let (Some(c0), Some(c1)) = (inline_start, inline_end) {
                            let lab0 = linear_rgb_to_oklab(c0);
                            let lab1 = linear_rgb_to_oklab(c1);
                            let t = w.clamp(0.0, 1.0);
                            oklab_to_linear_rgb([
                                lab0[0] + t * (lab1[0] - lab0[0]),
                                lab0[1] + t * (lab1[1] - lab0[1]),
                                lab0[2] + t * (lab1[2] - lab0[2]),
                            ])
                        } else {
                            sample_color_palette_linear(color_map, None, w, None)
                        };
                        let rgb = if let Some(ov) = palette_override {
                            if palette_ref.is_some() || inline_start.is_none() {
                                let clamped = w.clamp(0.0, 1.0);
                                let prev_rgb = ov
                                    .prev
                                    .map(|p| p.sample_linear_rgb(clamped))
                                    .unwrap_or(base_rgb);
                                let next_rgb = ov
                                    .active
                                    .map(|p| p.sample_linear_rgb(clamped))
                                    .unwrap_or(base_rgb);
                                blend_linear_rgb(prev_rgb, next_rgb, ov.blend)
                            } else {
                                base_rgb
                            }
                        } else {
                            base_rgb
                        };
                        let delta = CellTraitDelta {
                            dimmer: None,
                            color: Some((parsed_op, rgb)),
                        };
                        if cell_states[cell_idx].apply_cell_delta(&delta, scene_alpha) {
                            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                                fixture_states[fx_idx].any_cell_touched = true;
                            }
                        }
                    }
                } else {
                    let dim_pal = palette_ref
                        .as_deref()
                        .and_then(|id| dimmer_map.get(id).copied());
                    let v0 = value_start.unwrap_or(1.0);
                    let v1 = value_end.unwrap_or(v0);
                    for (cell_idx, u) in target_cells {
                        let val = match dim_pal {
                            Some(p) => p.sample_dimmer(u),
                            None => v0 + u * (v1 - v0),
                        };
                        apply_scalar_trait_to_cell(
                            trait_name,
                            parsed_op,
                            cell_idx,
                            val,
                            scene_alpha,
                            cell_to_fixture,
                            fixture_states,
                            cell_states,
                        );
                    }
                }
            }
            FxElementDef::Curve1D {
                trait_name,
                op,
                waveform,
                amplitude,
                offset,
                rate_beats,
                speed_hz,
                rate_cycles,
                phase_deg,
                phase_spread_deg,
                duty,
                grayscale,
                color_width,
                gradient,
                angle_deg,
                fx_kind_tag,
                inline_colors,
                value_stops,
                palette_ref,
                order,
            } => {
                let parsed_op = MergeOp::from_str(op).unwrap_or(MergeOp::Add);
                let parsed_wf = Waveform1D::from_str(waveform).unwrap_or(Waveform1D::Sine);
                let base_phase = resolve_element_base_phase(
                    b_block,
                    t_local,
                    cycle_cycles,
                    *rate_beats,
                    *speed_hz,
                    *rate_cycles,
                );
                let (target_cells, target_fixtures) = resolve_target_cells_and_fixtures(
                    effective_target_group,
                    *order,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                if trait_name == "master_dimmer" {
                    let is_bipolar = parsed_op == MergeOp::Add;
                    let total = target_fixtures.len();
                    for (pos, fx_idx) in target_fixtures.into_iter().enumerate() {
                        let u = if total > 1 {
                            (pos as f32) / ((total - 1) as f32)
                        } else {
                            0.0
                        };
                        let val = evaluate_curve_1d_phase(
                            parsed_wf,
                            base_phase,
                            u,
                            *phase_deg,
                            *phase_spread_deg,
                            *duty,
                            *amplitude,
                            *offset,
                            is_bipolar,
                        );
                        let delta = FixtureTraitDelta {
                            master_dimmer: Some((parsed_op, val)),
                            ..FixtureTraitDelta::default()
                        };
                        fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                    }
                } else if matches!(
                    trait_name.as_str(),
                    "pan"
                        | "tilt"
                        | "zoom"
                        | "focus"
                        | "iris"
                        | "frost"
                        | "prism"
                        | "gobo_rotation"
                        | "prism_rotation"
                ) {
                    let is_bipolar = parsed_op == MergeOp::Add
                        || matches!(trait_name.as_str(), "gobo_rotation" | "prism_rotation");
                    let total = target_fixtures.len();
                    for (pos, fx_idx) in target_fixtures.into_iter().enumerate() {
                        let u = if total > 1 {
                            (pos as f32) / ((total - 1) as f32)
                        } else {
                            0.0
                        };
                        let val = evaluate_curve_1d_phase(
                            parsed_wf,
                            base_phase,
                            u,
                            *phase_deg,
                            *phase_spread_deg,
                            *duty,
                            *amplitude,
                            *offset,
                            is_bipolar,
                        );
                        let mut delta = FixtureTraitDelta::default();
                        match trait_name.as_str() {
                            "pan" => delta.pan = Some((parsed_op, val)),
                            "tilt" => delta.tilt = Some((parsed_op, val)),
                            "zoom" => delta.zoom = Some((parsed_op, val)),
                            "focus" => delta.focus = Some((parsed_op, val)),
                            "iris" => delta.iris = Some((parsed_op, val)),
                            "frost" => delta.frost = Some((parsed_op, val)),
                            "prism" => delta.prism = Some((parsed_op, val)),
                            "gobo_rotation" => delta.gobo_rotation = Some((parsed_op, val)),
                            "prism_rotation" => delta.prism_rotation = Some((parsed_op, val)),
                            _ => {}
                        }
                        fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                    }
                } else if trait_name == "color" {
                    let is_color_fx = fx_kind_tag.as_deref() == Some("color_fx");
                    let cw = color_width.clamp(0.1, 4.0);
                    let dir_sign = if angle_deg.rem_euclid(360.0) >= 180.0 {
                        -1.0f64
                    } else {
                        1.0f64
                    };
                    for (cell_idx, u) in target_cells {
                        let rgb = if is_color_fx {
                            let phi = (base_phase * dir_sign
                                + (*phase_deg as f64) / 360.0
                                + (u as f64)
                                    * ((*phase_spread_deg as f64) / 360.0)
                                    / (cw as f64))
                                .rem_euclid(1.0) as f32;
                            sample_color_element_linear(
                                color_map,
                                palette_ref.as_deref(),
                                inline_colors,
                                phi,
                                *gradient,
                                *grayscale,
                                true,
                                palette_override,
                            )
                        } else {
                            let w = evaluate_curve_1d_phase(
                                parsed_wf,
                                base_phase,
                                u,
                                *phase_deg,
                                *phase_spread_deg,
                                *duty,
                                *amplitude,
                                *offset,
                                false,
                            );
                            sample_color_element_linear(
                                color_map,
                                palette_ref.as_deref(),
                                inline_colors,
                                w,
                                *gradient,
                                *grayscale,
                                false,
                                palette_override,
                            )
                        };
                        let delta = CellTraitDelta {
                            dimmer: None,
                            color: Some((parsed_op, rgb)),
                        };
                        if cell_states[cell_idx].apply_cell_delta(&delta, scene_alpha) {
                            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                                fixture_states[fx_idx].any_cell_touched = true;
                            }
                        }
                    }
                } else {
                    let is_bipolar = parsed_op == MergeOp::Add;
                    let is_value_fx =
                        fx_kind_tag.as_deref() == Some("value_fx") && !value_stops.is_empty();
                    for (cell_idx, u) in target_cells {
                        let val = if is_value_fx {
                            let phi = (base_phase
                                + (*phase_deg as f64) / 360.0
                                + (u as f64) * ((*phase_spread_deg as f64) / 360.0))
                                .rem_euclid(1.0) as f32;
                            *offset
                                + *amplitude * sample_value_stops(value_stops, phi, *gradient, true)
                        } else {
                            evaluate_curve_1d_phase(
                                parsed_wf,
                                base_phase,
                                u,
                                *phase_deg,
                                *phase_spread_deg,
                                *duty,
                                *amplitude,
                                *offset,
                                is_bipolar,
                            )
                        };
                        apply_scalar_trait_to_cell(
                            trait_name,
                            parsed_op,
                            cell_idx,
                            val,
                            scene_alpha,
                            cell_to_fixture,
                            fixture_states,
                            cell_states,
                        );
                    }
                }
            }
            FxElementDef::StepChase {
                trait_name,
                op,
                step_beats,
                speed_hz,
                rate_cycles,
                one_way,
                pixels_on,
                active_ratio,
                fade,
                amplitude,
                palette_ref,
                chase_color_hex,
                bg_color_hex,
                chase_colors,
                color_mode,
                lead_fade,
                tail_fade,
                order,
            } => {
                let parsed_op = MergeOp::from_str(op).unwrap_or(MergeOp::Htp);
                let base_phase = resolve_element_base_phase(
                    b_block,
                    t_local,
                    cycle_cycles,
                    *step_beats,
                    *speed_hz,
                    *rate_cycles,
                );
                let is_random_order = matches!(order, Some(OrderRule::Random));
                let (target_cells, target_fixtures) = resolve_target_cells_and_fixtures(
                    effective_target_group,
                    *order,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                if trait_name == "master_dimmer" {
                    let total = target_fixtures.len();
                    for (pos, fx_idx) in target_fixtures.into_iter().enumerate() {
                        let val = if is_random_order {
                            evaluate_step_chase_random_phase(
                                base_phase,
                                pos,
                                total.max(1),
                                *active_ratio,
                                *pixels_on,
                                *fade,
                                *lead_fade,
                                *tail_fade,
                                *amplitude,
                            )
                            .0
                        } else {
                            let u = if total > 1 {
                                (pos as f32) / ((total - 1) as f32)
                            } else {
                                0.0
                            };
                            evaluate_step_chase_phase_ex(
                                base_phase,
                                u,
                                total.max(1),
                                *active_ratio,
                                *pixels_on,
                                *one_way,
                                *fade,
                                *lead_fade,
                                *tail_fade,
                                *amplitude,
                            )
                        };
                        let delta = FixtureTraitDelta {
                            master_dimmer: Some((parsed_op, val)),
                            ..FixtureTraitDelta::default()
                        };
                        fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                    }
                } else {
                    let total = target_cells.len();
                    let parsed_chase_list: Vec<[f32; 3]> = chase_colors
                        .iter()
                        .filter_map(|hex| crate::mixer::color::parse_hex_to_linear_rgb(hex))
                        .collect();
                    let use_multi_color = trait_name == "color" && !parsed_chase_list.is_empty();
                    let use_trait_color_mode = trait_name == "color"
                        && (use_multi_color
                            || chase_color_hex.is_some()
                            || bg_color_hex.is_some());
                    let chase_rgb = chase_color_hex
                        .as_deref()
                        .and_then(crate::mixer::color::parse_hex_to_linear_rgb)
                        .unwrap_or([1.0, 1.0, 1.0]);
                    let bg_rgb = bg_color_hex
                        .as_deref()
                        .and_then(crate::mixer::color::parse_hex_to_linear_rgb)
                        .unwrap_or([0.0, 0.0, 0.0]);
                    let step_idx_linear = (base_phase * (total.max(1) as f64)).floor() as i64;
                    let cmode = color_mode.as_deref().unwrap_or("cycle");
                    for (pos, (cell_idx, u)) in target_cells.into_iter().enumerate() {
                        let (val, step_idx) = if is_random_order {
                            evaluate_step_chase_random_phase(
                                base_phase,
                                pos,
                                total.max(1),
                                *active_ratio,
                                *pixels_on,
                                *fade,
                                *lead_fade,
                                *tail_fade,
                                *amplitude,
                            )
                        } else {
                            (
                                evaluate_step_chase_phase_ex(
                                    base_phase,
                                    u,
                                    total,
                                    *active_ratio,
                                    *pixels_on,
                                    *one_way,
                                    *fade,
                                    *lead_fade,
                                    *tail_fade,
                                    *amplitude,
                                ),
                                step_idx_linear,
                            )
                        };
                        if trait_name == "color" {
                            let (rgb, dim_opt) = if use_trait_color_mode {
                                let fg = if palette_override.is_some() {
                                    sample_color_palette_linear(
                                        color_map,
                                        palette_ref.as_deref(),
                                        u,
                                        palette_override,
                                    )
                                } else if use_multi_color {
                                    let len = parsed_chase_list.len();
                                    let c_idx = match cmode {
                                        "random_step" => {
                                            (hash_u32((step_idx as u32).wrapping_add(0x1337))
                                                as usize)
                                                % len
                                        }
                                        "random_fixture" => {
                                            (hash_u32(
                                                (step_idx as u32).wrapping_mul(0x9e37_79b1)
                                                    ^ ((pos as u32).wrapping_add(0x42)),
                                            ) as usize)
                                                % len
                                        }
                                        _ => step_idx.rem_euclid(len as i64) as usize,
                                    };
                                    parsed_chase_list[c_idx]
                                } else {
                                    chase_rgb
                                };
                                let t = val.clamp(0.0, 1.0);
                                let mixed = [
                                    bg_rgb[0] + (fg[0] - bg_rgb[0]) * t,
                                    bg_rgb[1] + (fg[1] - bg_rgb[1]) * t,
                                    bg_rgb[2] + (fg[2] - bg_rgb[2]) * t,
                                ];
                                let dim_level = if bg_color_hex.is_some() { 1.0 } else { t };
                                (mixed, Some((MergeOp::Htp, dim_level)))
                            } else {
                                (
                                    sample_color_palette_linear(
                                        color_map,
                                        palette_ref.as_deref(),
                                        val,
                                        palette_override,
                                    ),
                                    None,
                                )
                            };
                            let delta = CellTraitDelta {
                                dimmer: dim_opt,
                                color: Some((parsed_op, rgb)),
                            };
                            if cell_states[cell_idx].apply_cell_delta(&delta, scene_alpha) {
                                if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                                    fixture_states[fx_idx].any_cell_touched = true;
                                }
                            }
                        } else {
                            apply_scalar_trait_to_cell(
                                trait_name,
                                parsed_op,
                                cell_idx,
                                val,
                                scene_alpha,
                                cell_to_fixture,
                                fixture_states,
                                cell_states,
                            );
                        }
                    }
                }
            }
            FxElementDef::SpatialShader2D {
                trait_name,
                op,
                shader,
                palette_ref,
                rate_beats,
                speed_hz,
                rate_cycles,
                phase_offset,
                spatial_freq,
                color_width,
                gradient,
                grayscale,
                transform,
                inline_colors,
                value_stops,
                direction_deg,
                center_x,
                center_y,
                box_half_x,
                box_half_y,
            } => {
                let parsed_op = MergeOp::from_str(op).unwrap_or(MergeOp::Ltp);
                let parsed_shader = Shader2DKind::from_str(shader).unwrap_or(Shader2DKind::LinearSweep);
                let base_phase = resolve_element_base_phase(
                    b_block,
                    t_local,
                    cycle_cycles,
                    *rate_beats,
                    *speed_hz,
                    *rate_cycles,
                ) + (phase_offset.unwrap_or(0.0) as f64);
                let (target_cells, _) = resolve_target_cells_and_fixtures(
                    effective_target_group,
                    None,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                let (box_half_x, box_half_y) =
                    resolve_gizmo_half_extents(*spatial_freq, *box_half_x, *box_half_y);
                let mut touched_master_fx: std::collections::HashSet<usize> =
                    std::collections::HashSet::new();
                for (cell_idx, _) in target_cells {
                    let canvas_xy = plan
                        .cells
                        .get(cell_idx)
                        .map(|c| c.canvas_xy)
                        .unwrap_or([0.5, 0.5]);
                    if (canvas_xy[0] - *center_x).abs() > box_half_x + 1e-6
                        || (canvas_xy[1] - *center_y).abs() > box_half_y + 1e-6
                    {
                        continue;
                    }
                    let s = evaluate_spatial_shader_2d_phase_with_bounds(
                        parsed_shader,
                        canvas_xy,
                        base_phase,
                        *spatial_freq,
                        *color_width,
                        *direction_deg,
                        *center_x,
                        *center_y,
                        transform.as_deref(),
                        Some(box_half_x),
                        Some(box_half_y),
                    );
                    if trait_name == "color" {
                        let rgb = sample_color_element_linear(
                            color_map,
                            palette_ref.as_deref(),
                            inline_colors,
                            s,
                            *gradient,
                            *grayscale,
                            true,
                            palette_override,
                        );
                        let delta = CellTraitDelta {
                            dimmer: None,
                            color: Some((parsed_op, rgb)),
                        };
                        if cell_states[cell_idx].apply_cell_delta(&delta, scene_alpha) {
                            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                                fixture_states[fx_idx].any_cell_touched = true;
                            }
                        }
                    } else {
                        let val = if !value_stops.is_empty() {
                            sample_value_stops(value_stops, s, *gradient, true)
                        } else if *gradient < 0.01 {
                            (s * 4.0).floor() / 4.0
                        } else {
                            s
                        };
                        if trait_name == "master_dimmer" {
                            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                                if touched_master_fx.insert(fx_idx) {
                                    let delta = FixtureTraitDelta {
                                        master_dimmer: Some((parsed_op, val)),
                                        ..FixtureTraitDelta::default()
                                    };
                                    fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                                    fixture_states[fx_idx].any_cell_touched = true;
                                }
                            }
                        } else {
                            apply_scalar_trait_to_cell(
                                trait_name,
                                parsed_op,
                                cell_idx,
                                val,
                                scene_alpha,
                                cell_to_fixture,
                                fixture_states,
                                cell_states,
                            );
                        }
                    }
                }
            }
            FxElementDef::SceneSequence {
                playback_mode,
                steps,
                random_next_scene,
            } => {
                fold_scene_sequence_into_states(
                    plan,
                    runtime,
                    &block.id,
                    steps,
                    *playback_mode,
                    *random_next_scene,
                    effective_target_group,
                    scene_alpha,
                    t_local,
                    b_local,
                    block_map,
                    scene_map,
                    fixture_index_by_id,
                    cell_to_fixture,
                    color_map,
                    dimmer_map,
                    position_map,
                    beam_map,
                    palette_override,
                    fixture_states,
                    cell_states,
                    depth,
                );
            }
            FxElementDef::Motion2D {
                op,
                shape,
                center_pan,
                center_tilt,
                pan_amplitude,
                tilt_amplitude,
                rate_beats,
                speed_hz,
                rate_cycles,
                phase_deg,
                phase_spread_deg,
                lissajous_ratio_x,
                lissajous_ratio_y,
                lissajous_phase_deg,
                palette_ref,
                order,
            } => {
                let parsed_op = MergeOp::from_str(op).unwrap_or(MergeOp::Ltp);
                let parsed_shape = MotionShape2D::from_str(shape).unwrap_or(MotionShape2D::Circle);
                let base_phase = resolve_element_base_phase(
                    b_block,
                    t_local,
                    cycle_cycles,
                    *rate_beats,
                    *speed_hz,
                    *rate_cycles,
                );
                let (_, target_fixtures) = resolve_target_cells_and_fixtures(
                    effective_target_group,
                    *order,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                let (c_pan, c_tilt) = palette_ref
                    .as_deref()
                    .and_then(|id| position_map.get(id).copied())
                    .map(|p| (p.pan, p.tilt))
                    .unwrap_or((*center_pan, *center_tilt));
                let total = target_fixtures.len();
                for (pos, fx_idx) in target_fixtures.into_iter().enumerate() {
                    let u = if total > 1 {
                        (pos as f32) / ((total - 1) as f32)
                    } else {
                        0.0
                    };
                    let (pan, tilt) = evaluate_motion_2d_phase(
                        parsed_shape,
                        base_phase,
                        u,
                        *phase_deg,
                        *phase_spread_deg,
                        c_pan,
                        c_tilt,
                        *pan_amplitude,
                        *tilt_amplitude,
                        *lissajous_ratio_x,
                        *lissajous_ratio_y,
                        *lissajous_phase_deg,
                    );
                    let delta = FixtureTraitDelta {
                        pan: Some((parsed_op, pan)),
                        tilt: Some((parsed_op, tilt)),
                        ..FixtureTraitDelta::default()
                    };
                    fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                }
            }
            FxElementDef::Strobe {
                op,
                mode,
                hardware_shutter,
                rate_hz,
                rate_beats,
                duty,
                amplitude,
                flash_color_hex,
                order,
            } => {
                let parsed_op = MergeOp::from_str(op).unwrap_or(MergeOp::Ltp);
                let async_random = mode.eq_ignore_ascii_case("async_random");
                let flash_rgb = flash_color_hex
                    .as_deref()
                    .and_then(parse_hex_to_linear_rgb);
                let (target_cells, target_fixtures) = resolve_target_cells_and_fixtures(
                    effective_target_group,
                    *order,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                if *hardware_shutter {
                    if scene_alpha > 0.01 {
                        let hz = rate_hz.unwrap_or(8.0).clamp(0.5, 25.0);
                        let state = if async_random {
                            ShutterState::RandomStrobe(hz)
                        } else {
                            ShutterState::StrobeHz(hz)
                        };
                        let delta = FixtureTraitDelta {
                            shutter: Some(state),
                            master_dimmer: Some((MergeOp::Htp, amplitude.clamp(0.0, 1.0))),
                            ..FixtureTraitDelta::default()
                        };
                        for fx_idx in target_fixtures {
                            fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                        }
                        if let Some(rgb) = flash_rgb {
                            let c_delta = CellTraitDelta {
                                dimmer: None,
                                color: Some((parsed_op, rgb)),
                            };
                            for (cell_idx, _) in target_cells {
                                if cell_states[cell_idx].apply_cell_delta(&c_delta, scene_alpha) {
                                    if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                                        fixture_states[fx_idx].any_cell_touched = true;
                                    }
                                }
                            }
                        }
                    }
                } else {
                    // Software Phase-Synced Strobe (default): snaps > 11 Hz to clean 44 Hz divisors
                    let amp = amplitude.clamp(0.0, 1.0);
                    let mut fx_pos_map: HashMap<usize, usize> =
                        HashMap::with_capacity(target_fixtures.len());
                    for (pos, &fx_idx) in target_fixtures.iter().enumerate() {
                        fx_pos_map.insert(fx_idx, pos);
                    }
                    for (pos, &fx_idx) in target_fixtures.iter().enumerate() {
                        let is_on = evaluate_strobe_software_on(
                            t_local,
                            b_block,
                            *rate_hz,
                            *rate_beats,
                            *duty,
                            async_random,
                            pos,
                        );
                        let delta = FixtureTraitDelta {
                            master_dimmer: Some((parsed_op, if is_on { amp } else { 0.0 })),
                            ..FixtureTraitDelta::default()
                        };
                        fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                    }
                    for (cell_idx, _) in target_cells {
                        let fx_idx = cell_to_fixture.get(cell_idx).copied().unwrap_or(0);
                        let pos = fx_pos_map.get(&fx_idx).copied().unwrap_or(0);
                        let is_on = evaluate_strobe_software_on(
                            t_local,
                            b_block,
                            *rate_hz,
                            *rate_beats,
                            *duty,
                            async_random,
                            pos,
                        );
                        let delta = CellTraitDelta {
                            dimmer: Some((parsed_op, if is_on { amp } else { 0.0 })),
                            color: if is_on {
                                flash_rgb.map(|rgb| (parsed_op, rgb))
                            } else {
                                None
                            },
                        };
                        if cell_states[cell_idx].apply_cell_delta(&delta, scene_alpha) {
                            if let Some(&fx_i) = cell_to_fixture.get(cell_idx) {
                                fixture_states[fx_i].any_cell_touched = true;
                            }
                        }
                    }
                }
            }
            FxElementDef::AudioMeter {
                op,
                source,
                color_mode,
                color_hex,
                palette_ref,
                sensitivity,
                peak_hold,
                studio_preview,
                order,
            } => {
                let parsed_op = MergeOp::from_str(op).unwrap_or(MergeOp::Ltp);
                let sens = sensitivity.clamp(0.1, 4.0);
                let (target_cells, _) = resolve_target_cells_and_fixtures(
                    effective_target_group,
                    *order,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                let total = target_cells.len().max(1);

                // Resolve audio source: Live capture -> Timeline AudioAnalysisCache -> Studio synthetic preview -> silence
                let (rms, bass, mid, high, bands) = if runtime.audio_reactive.enabled {
                    (
                        runtime.audio_reactive.rms_level,
                        runtime.audio_reactive.bass_energy,
                        runtime.audio_reactive.mid_energy,
                        runtime.audio_reactive.high_energy,
                        runtime.audio_reactive.spectrum_bands,
                    )
                } else if runtime.timeline_playing {
                    if let Some([low, mid_v, high_v]) = runtime.audio_reactive.timeline_band_sample {
                        let rms_est = (low * 0.45 + mid_v * 0.35 + high_v * 0.20).clamp(0.0, 1.0);
                        (
                            rms_est,
                            low.clamp(0.0, 1.0),
                            mid_v.clamp(0.0, 1.0),
                            high_v.clamp(0.0, 1.0),
                            synthesize_24_bands_from_3_band(low, mid_v, high_v),
                        )
                    } else {
                        // Fallback from Timeline AutoZone energy tier + beat pulse when no cache sample is streamed
                        let zone_scale = runtime
                            .active_timeline_id
                            .as_deref()
                            .and_then(|id| plan.timelines.iter().find(|t| t.id == id))
                            .and_then(|t| {
                                t.auto_zones.iter().find(|z| {
                                    runtime.timeline_playhead_sec >= z.start_sec
                                        && runtime.timeline_playhead_sec <= z.end_sec
                                })
                            })
                            .map(|z| match z.effective_tier() {
                                crate::audio::energy::EnergyTier::Silence => 0.05f32,
                                crate::audio::energy::EnergyTier::Low => 0.35,
                                crate::audio::energy::EnergyTier::Medium => 0.65,
                                crate::audio::energy::EnergyTier::High => 0.95,
                            })
                            .unwrap_or(0.5);
                        let beat_frac = b_block.rem_euclid(1.0) as f32;
                        let low = ((-beat_frac * 5.0).exp() * zone_scale).clamp(0.0, 1.0);
                        let mid_v = (0.5 * zone_scale).clamp(0.0, 1.0);
                        let high_v = (0.35 * zone_scale).clamp(0.0, 1.0);
                        let rms_est = (low * 0.45 + mid_v * 0.35 + high_v * 0.20).clamp(0.0, 1.0);
                        (
                            rms_est,
                            low,
                            mid_v,
                            high_v,
                            synthesize_24_bands_from_3_band(low, mid_v, high_v),
                        )
                    }
                } else if *studio_preview {
                    // Deterministic synthetic beat preview strictly when opt-in studio_preview is enabled
                    let beat_frac = b_block.rem_euclid(1.0) as f32;
                    let bar_beat = (b_block.floor().rem_euclid(4.0)) as u32;
                    let kick = (-beat_frac * 5.0).exp();
                    let snare = if bar_beat == 1 || bar_beat == 3 {
                        (-beat_frac * 7.0).exp() * 0.85
                    } else {
                        0.15
                    };
                    let synth_mid = 0.25 + 0.5 * (0.5 + 0.5 * (b_block * 1.5).sin() as f32);
                    let synth_rms = (kick * 0.5 + synth_mid * 0.3 + snare * 0.2).clamp(0.0, 1.0);
                    (
                        synth_rms,
                        kick,
                        synth_mid,
                        snare,
                        synthesize_24_bands_from_3_band(kick, synth_mid, snare),
                    )
                } else {
                    (0.0, 0.0, 0.0, 0.0, [0.0; 24])
                };

                let single_rgb = color_hex
                    .as_deref()
                    .and_then(parse_hex_to_linear_rgb)
                    .unwrap_or([0.0, 1.0, 0.35]);
                let classic_vu_rgb = |pos: f32| -> [f32; 3] {
                    if pos >= 0.85 {
                        [1.0, 0.02, 0.02] // Red clip zone
                    } else if pos >= 0.60 {
                        [1.0, 0.72, 0.0] // Amber/Yellow mid-high zone
                    } else {
                        [0.0, 0.88, 0.14] // Green nominal zone
                    }
                };

                let is_spectrum = source.eq_ignore_ascii_case("spectrum");
                let vu_level = match source.to_ascii_lowercase().as_str() {
                    "rms" | "full" => (rms * sens).clamp(0.0, 1.0),
                    "mid" => (mid * sens).clamp(0.0, 1.0),
                    "high" => (high * sens).clamp(0.0, 1.0),
                    _ => (bass * sens).clamp(0.0, 1.0),
                };
                let peak_u = if *peak_hold && vu_level > 0.05 {
                    Some((vu_level + 0.08).min(1.0))
                } else {
                    None
                };
                let cell_step = 1.0 / (total as f32);

                for (cell_idx, u) in target_cells {
                    let (dim_val, color_pos, is_peak_dot) = if is_spectrum {
                        let b_val =
                            (sample_spectrum_band_max_pool(&bands, u, total) * sens).clamp(0.0, 1.0);
                        (b_val, b_val, false)
                    } else {
                        let bar = if u <= vu_level {
                            1.0
                        } else if u < vu_level + cell_step {
                            ((vu_level + cell_step - u) / cell_step).clamp(0.0, 1.0)
                        } else {
                            0.0
                        };
                        let is_peak = peak_u.is_some_and(|pu| (u - pu).abs() <= cell_step * 0.55);
                        (if is_peak { bar.max(1.0) } else { bar }, u, is_peak)
                    };

                    let rgb = if is_peak_dot {
                        [1.0, 1.0, 1.0]
                    } else if color_mode.eq_ignore_ascii_case("single_color") {
                        single_rgb
                    } else if color_mode.eq_ignore_ascii_case("palette") {
                        sample_color_palette_linear(
                            color_map,
                            palette_ref.as_deref(),
                            color_pos,
                            palette_override,
                        )
                    } else {
                        classic_vu_rgb(color_pos)
                    };

                    let delta = CellTraitDelta {
                        dimmer: Some((parsed_op, dim_val)),
                        color: Some((parsed_op, rgb)),
                    };
                    if cell_states[cell_idx].apply_cell_delta(&delta, scene_alpha) {
                        if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                            fixture_states[fx_idx].any_cell_touched = true;
                        }
                    }
                }
            }
            FxElementDef::StepPhaser {
                op,
                rate_beats,
                speed_hz,
                rate_cycles,
                phase_deg,
                phase_spread_deg,
                order,
                steps,
            } => {
                if steps.is_empty() {
                    continue;
                }
                let parsed_op = MergeOp::from_str(op).unwrap_or(MergeOp::Ltp);
                let base_phase = resolve_element_base_phase(
                    b_block,
                    t_local,
                    cycle_cycles,
                    *rate_beats,
                    *speed_hz,
                    *rate_cycles,
                );
                let (target_cells, target_fixtures) = resolve_target_cells_and_fixtures(
                    effective_target_group,
                    *order,
                    &plan.fixtures,
                    fixture_index_by_id,
                    cell_to_fixture,
                    &plan.groups,
                    cell_count,
                );
                let wht: Vec<(f32, f32, &str)> = steps
                    .iter()
                    .map(|s| (s.width, s.hold, s.transition.as_str()))
                    .collect();

                let resolve_step_color = |c_str: &str| -> Option<[f32; 3]> {
                    let trimmed = c_str.trim();
                    if trimmed.eq_ignore_ascii_case("var:main") {
                        let hex = runtime
                            .quick_color_override_hex
                            .as_deref()
                            .unwrap_or("#FF5500");
                        parse_hex_to_linear_rgb(hex)
                    } else if trimmed.eq_ignore_ascii_case("var:accent") {
                        parse_hex_to_linear_rgb("#00AAFF")
                    } else {
                        parse_hex_to_linear_rgb(trimmed)
                    }
                };
                let resolve_step_pos = |st: &crate::show::xml::StepPhaserStepDef| -> Option<(f32, f32)> {
                    if let Some(pref) = st.position_palette_ref.as_deref() {
                        if let Some(p) = position_map.get(pref).copied() {
                            return Some((p.pan, p.tilt));
                        }
                    }
                    match (st.pan, st.tilt) {
                        (Some(p), Some(t)) => Some((p, t)),
                        (Some(p), None) => Some((p, 0.5)),
                        (None, Some(t)) => Some((0.5, t)),
                        (None, None) => None,
                    }
                };

                // Fixture-level attributes (Pan/Tilt, Zoom, Focus, Shutter)
                let total_fx = target_fixtures.len();
                for (pos, fx_idx) in target_fixtures.into_iter().enumerate() {
                    let u = if total_fx > 1 {
                        (pos as f32) / ((total_fx - 1) as f32)
                    } else {
                        0.0
                    };
                    let Some((i, j, blend)) = evaluate_step_phaser_position(
                        base_phase,
                        u,
                        *phase_deg,
                        *phase_spread_deg,
                        &wht,
                    ) else {
                        continue;
                    };
                    let st_a = &steps[i];
                    let st_b = &steps[j];
                    let mut delta = FixtureTraitDelta::default();
                    let mut any_fx_attr = false;

                    if let Some((pa, ta)) = resolve_step_pos(st_a) {
                        let (pb, tb) = resolve_step_pos(st_b).unwrap_or((pa, ta));
                        delta.pan = Some((parsed_op, pa + (pb - pa) * blend));
                        delta.tilt = Some((parsed_op, ta + (tb - ta) * blend));
                        any_fx_attr = true;
                    }
                    if let Some(za) = st_a.zoom {
                        let zb = st_b.zoom.unwrap_or(za);
                        delta.zoom = Some((parsed_op, za + (zb - za) * blend));
                        any_fx_attr = true;
                    }
                    if let Some(fa) = st_a.focus {
                        let fb = st_b.focus.unwrap_or(fa);
                        delta.focus = Some((parsed_op, fa + (fb - fa) * blend));
                        any_fx_attr = true;
                    }
                    if let Some(sm) = st_a.shutter_mode.as_deref() {
                        if scene_alpha > 0.01 {
                            let hz = st_a.shutter_hz.unwrap_or(8.0).clamp(0.5, 25.0);
                            delta.shutter = Some(match sm {
                                "closed" => ShutterState::Closed,
                                "strobe_hz" => ShutterState::StrobeHz(hz),
                                "random_strobe" => ShutterState::RandomStrobe(hz),
                                _ => ShutterState::Open,
                            });
                            any_fx_attr = true;
                        }
                    }
                    if any_fx_attr {
                        fixture_states[fx_idx].apply_fixture_delta(&delta, scene_alpha);
                    }
                }

                // Cell-level attributes (Dimmer, Color) — only apply touched attributes!
                for (cell_idx, u) in target_cells {
                    let Some((i, j, blend)) = evaluate_step_phaser_position(
                        base_phase,
                        u,
                        *phase_deg,
                        *phase_spread_deg,
                        &wht,
                    ) else {
                        continue;
                    };
                    let st_a = &steps[i];
                    let st_b = &steps[j];
                    let dimmer = st_a.dimmer.map(|da| {
                        let db = st_b.dimmer.unwrap_or(da);
                        (parsed_op, (da + (db - da) * blend).clamp(0.0, 1.0))
                    });
                    let color = st_a.color.as_deref().and_then(resolve_step_color).map(|ca| {
                        let cb = st_b
                            .color
                            .as_deref()
                            .and_then(resolve_step_color)
                            .unwrap_or(ca);
                        (
                            parsed_op,
                            [
                                ca[0] + (cb[0] - ca[0]) * blend,
                                ca[1] + (cb[1] - ca[1]) * blend,
                                ca[2] + (cb[2] - ca[2]) * blend,
                            ],
                        )
                    });
                    if dimmer.is_some() || color.is_some() {
                        let delta = CellTraitDelta { dimmer, color };
                        if cell_states[cell_idx].apply_cell_delta(&delta, scene_alpha) {
                            if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                                fixture_states[fx_idx].any_cell_touched = true;
                            }
                        }
                    }
                }
            }
            FxElementDef::SceneStack {
                entries,
                inline_overrides,
            } => {
                fold_scene_stack_into_states(
                    plan,
                    runtime,
                    &block.id,
                    entries,
                    inline_overrides,
                    effective_target_group,
                    scene_alpha,
                    t_local,
                    b_local,
                    block_map,
                    scene_map,
                    fixture_index_by_id,
                    cell_to_fixture,
                    color_map,
                    dimmer_map,
                    position_map,
                    beam_map,
                    palette_override,
                    fixture_states,
                    cell_states,
                    depth,
                );
            }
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

fn clip_alpha_with_overrides(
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

fn blend_trait_states(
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

pub fn evaluate_scenes_and_live_layers(
    plan: &RenderPlan,
    clock: &ClockInput,
    runtime: &RuntimeControl,
) -> (Vec<FixtureTraitState>, Vec<CellTraitState>) {
    evaluate_scenes_and_live_layers_with_audio_clock(plan, clock, runtime, None)
}

pub fn evaluate_scenes_and_live_layers_with_audio_clock(
    plan: &RenderPlan,
    clock: &ClockInput,
    runtime: &RuntimeControl,
    audio_clock_playhead_sec: Option<f64>,
) -> (Vec<FixtureTraitState>, Vec<CellTraitState>) {
    evaluate_scenes_and_live_layers_with_state(
        plan,
        clock,
        runtime,
        audio_clock_playhead_sec,
        None,
    )
}

pub fn evaluate_scenes_and_live_layers_with_state(
    plan: &RenderPlan,
    clock: &ClockInput,
    runtime: &RuntimeControl,
    audio_clock_playhead_sec: Option<f64>,
    mut quantizer_state: Option<&mut crate::mixer::quantizer::QuantizerState>,
) -> (Vec<FixtureTraitState>, Vec<CellTraitState>) {
    let cell_count = plan.cell_count as usize;
    let mut fixture_states = vec![FixtureTraitState::default(); plan.fixtures.len()];
    let mut cell_states = vec![CellTraitState::default(); cell_count];

    let mut cell_to_fixture = vec![0usize; cell_count];
    let mut fixture_index_by_id: HashMap<&str, usize> = HashMap::with_capacity(plan.fixtures.len());
    for (fx_idx, fx) in plan.fixtures.iter().enumerate() {
        fixture_index_by_id.insert(fx.id.as_str(), fx_idx);
        let end = (fx.cell_start + fx.cell_count as usize).min(cell_count);
        for slot in &mut cell_to_fixture[fx.cell_start.min(cell_count)..end] {
            *slot = fx_idx;
        }
    }

    let color_map: HashMap<&str, &CompiledColorPalette> = plan
        .color_palettes
        .iter()
        .map(|p| (p.id.as_str(), p))
        .collect();
    let dimmer_map: HashMap<&str, &CompiledDimmerPalette> = plan
        .dimmer_palettes
        .iter()
        .map(|p| (p.id.as_str(), p))
        .collect();
    let position_map: HashMap<&str, &CompiledPositionPalette> = plan
        .position_palettes
        .iter()
        .map(|p| (p.id.as_str(), p))
        .collect();
    let beam_map: HashMap<&str, &CompiledBeamPalette> = plan
        .beam_palettes
        .iter()
        .map(|p| (p.id.as_str(), p))
        .collect();
    let block_map: HashMap<&str, &FxBlockDef> =
        plan.fx_blocks.iter().map(|b| (b.id.as_str(), b)).collect();
    let scene_map: HashMap<&str, &SceneDef> =
        plan.scenes.iter().map(|s| (s.id.as_str(), s)).collect();

    // 1. Timeline layer (bottom of stack): tracks evaluated in document order (later track on top)
    let resolved_timeline_playhead = if runtime.timeline_playing {
        audio_clock_playhead_sec.or_else(|| runtime.effective_timeline_playhead_sec(clock.t_sec))
    } else {
        runtime.effective_timeline_playhead_sec(clock.t_sec)
    };
    if let (Some(tl_id), Some(t_tl)) = (
        runtime.active_timeline_id.as_deref(),
        resolved_timeline_playhead,
    ) {
        if let Some((tl_idx, timeline)) = plan
            .timelines
            .iter()
            .enumerate()
            .find(|(_, t)| t.id == tl_id)
        {
            let compute_scene_natural_duration_sec = |scene: &SceneDef, show_bpm: f32| -> f64 {
                match scene.duration_unit {
                    DurationUnit::Seconds => (scene.duration_value as f64).max(0.01),
                    DurationUnit::Beats => {
                        (scene.duration_value as f64).max(0.25)
                            * (60.0 / (show_bpm as f64).max(1.0))
                    }
                }
            };

            let max_fx_alpha: f32 = timeline
                .tracks
                .iter()
                .filter(|track| !matches!(track.track_type, TrackType::Color | TrackType::Music))
                .map(|track| {
                    let mut track_max = 0.0f32;
                    for (idx, clip) in track.clips.iter().enumerate() {
                        if !matches!(
                            clip.source_kind(),
                            ClipSourceKind::Scene(_)
                                | ClipSourceKind::Block(_)
                                | ClipSourceKind::Inline
                        ) {
                            continue;
                        }
                        let has_left_xfade = idx > 0
                            && effective_transition_sec(&track.clips[idx - 1], clip) > 1e-4;
                        let has_right_xfade = idx + 1 < track.clips.len()
                            && effective_transition_sec(clip, &track.clips[idx + 1]) > 1e-4;
                        let a = clip_alpha_with_overrides(
                            clip,
                            t_tl,
                            has_left_xfade,
                            has_right_xfade,
                            false,
                        );
                        track_max = track_max.max(a);
                        if idx + 1 < track.clips.len() {
                            let d = effective_transition_sec(clip, &track.clips[idx + 1]);
                            if d > 1e-4 {
                                let cut = track.clips[idx + 1].start_sec;
                                let half = d * 0.5;
                                if t_tl >= cut - half && t_tl < cut + half {
                                    track_max = 1.0;
                                }
                            }
                        }
                    }
                    track_max
                })
                .fold(0.0f32, f32::max);
            let has_active_fx_clip = max_fx_alpha > 0.0;

            let pre_fx_dimmers: Vec<(f32, bool, bool)> = if has_active_fx_clip {
                fixture_states
                    .iter()
                    .map(|fs| (fs.master_dimmer, fs.master_dimmer_touched, fs.any_cell_dimmer_touched))
                    .collect()
            } else {
                Vec::new()
            };
            let pre_cell_dimmers: Vec<(f32, bool)> = if has_active_fx_clip {
                cell_states
                    .iter()
                    .map(|cs| (cs.dimmer, cs.dimmer_touched))
                    .collect()
            } else {
                Vec::new()
            };

            let eval_single_clip = |tr_idx: usize,
                                        track_target: Option<&str>,
                                        clip_idx: usize,
                                        clip: &ClipDef,
                                        base_alpha: f32,
                                        fixture_states: &mut [FixtureTraitState],
                                        cell_states: &mut [CellTraitState]| {
                if base_alpha <= 0.0 {
                    return;
                }
                let t_local_signed = t_tl - clip.start_sec;
                let t_local_clamped = t_local_signed.max(0.0);

                // Apply Dimmer / Opacity automation curve multiplier (composes with fade_in/fade_out)
                let dimmer_mult = clip
                    .automation_curves
                    .iter()
                    .find(|c| c.target == AutomationTarget::Dimmer && !c.keyframes.is_empty())
                    .map(|c| evaluate_automation_curve(c, t_local_clamped, 1.0).clamp(0.0, 1.0))
                    .unwrap_or(1.0);
                let clip_alpha = (base_alpha * dimmer_mult).clamp(0.0, 1.0);
                if clip_alpha <= 0.0 {
                    return;
                }

                let clip_palette_ov = clip
                    .palette_override
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .and_then(|id| color_map.get(id).copied())
                    .map(|pal| ResolvedPaletteOverride {
                        prev: None,
                        active: Some(pal),
                        blend: 1.0,
                    });

                // Resolve integrated phase from precomputed Speed LUT (or on-the-fly fallback if RenderPlan was built directly in tests)
                let precomputed_lut = plan
                    .clip_phase_luts
                    .get(tl_idx)
                    .and_then(|t| t.get(tr_idx))
                    .and_then(|c| c.get(clip_idx))
                    .and_then(|o| o.as_ref());

                let (t_local, b_local) = if t_local_signed >= 0.0 {
                    if let Some(lut) = precomputed_lut {
                        (
                            lut.sample_time(t_local_clamped),
                            lut.sample_beats(t_local_clamped),
                        )
                    } else if let Some(speed_curve) = clip
                        .automation_curves
                        .iter()
                        .find(|c| c.target == AutomationTarget::Speed && !c.keyframes.is_empty())
                    {
                        let fallback_lut = CompiledClipPhaseLut::build(
                            speed_curve,
                            clip.start_sec,
                            clip.duration_sec,
                            &timeline.tempo_map,
                            plan.show_bpm,
                        );
                        (
                            fallback_lut.sample_time(t_local_clamped),
                            fallback_lut.sample_beats(t_local_clamped),
                        )
                    } else {
                        (
                            t_local_clamped,
                            integrate_tempo_map_beats(
                                &timeline.tempo_map,
                                plan.show_bpm,
                                clip.start_sec,
                                t_tl,
                            ),
                        )
                    }
                } else {
                    // Pre-roll handle during the left half of a centered crossfade: run smoothly into phase 0 at cut
                    let neg_beats = -integrate_tempo_map_beats(
                        &timeline.tempo_map,
                        plan.show_bpm,
                        t_tl.max(0.0),
                        clip.start_sec,
                    );
                    (t_local_signed, neg_beats)
                };

                match clip.source_kind() {
                    ClipSourceKind::Scene(scene_id) => {
                        let Some(scene) = scene_map.get(scene_id).copied() else {
                            return;
                        };
                        let scene_target = scene
                            .target_group
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty());
                        let phase_scale = if clip.time_stretch && clip.duration_sec > 1e-6 {
                            let nat_sec = clip.source_duration_sec.unwrap_or_else(|| {
                                compute_scene_natural_duration_sec(scene, plan.show_bpm)
                            });
                            (nat_sec / clip.duration_sec).max(0.01)
                        } else {
                            1.0
                        };
                        for block_ref in &scene.block_refs {
                            let Some(block) = block_map.get(block_ref.as_str()).copied() else {
                                continue;
                            };
                            let is_composite = block.elements.iter().any(|e| {
                                matches!(
                                    e,
                                    FxElementDef::SceneStack { .. }
                                        | FxElementDef::SceneSequence { .. }
                                )
                            });
                            let Some(target_group) = track_target
                                .or(scene_target)
                                .or_else(|| {
                                    block
                                        .target_group
                                        .as_deref()
                                        .map(str::trim)
                                        .filter(|s| !s.is_empty())
                                })
                                .or(if is_composite { Some("all") } else { None })
                            else {
                                continue;
                            };
                            fold_fx_block_into_states(
                                plan,
                                runtime,
                                block,
                                target_group,
                                Some((scene.duration_value, scene.duration_unit)),
                                clip_alpha,
                                t_local * phase_scale,
                                b_local * phase_scale,
                                &block_map,
                                &scene_map,
                                &fixture_index_by_id,
                                &cell_to_fixture,
                                &color_map,
                                &dimmer_map,
                                &position_map,
                                &beam_map,
                                clip_palette_ov.as_ref(),
                                fixture_states,
                                cell_states,
                                0,
                            );
                        }
                    }
                    ClipSourceKind::Block(block_ref) => {
                        let Some(block) = block_map.get(block_ref).copied() else {
                            return;
                        };
                        let is_composite = block.elements.iter().any(|e| {
                            matches!(
                                e,
                                FxElementDef::SceneStack { .. }
                                    | FxElementDef::SceneSequence { .. }
                            )
                        });
                        let Some(target_group) = track_target
                            .or_else(|| {
                                block
                                    .target_group
                                    .as_deref()
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                            })
                            .or(if is_composite { Some("all") } else { None })
                        else {
                            return;
                        };
                        let phase_scale = if clip.time_stretch && clip.duration_sec > 1e-6 {
                            let nat_sec = clip.source_duration_sec.unwrap_or_else(|| {
                                compute_block_natural_duration_sec(block, plan.show_bpm)
                            });
                            (nat_sec / clip.duration_sec).max(0.01)
                        } else {
                            1.0
                        };
                        fold_fx_block_into_states(
                            plan,
                            runtime,
                            block,
                            target_group,
                            None,
                            clip_alpha,
                            t_local * phase_scale,
                            b_local * phase_scale,
                            &block_map,
                            &scene_map,
                            &fixture_index_by_id,
                            &cell_to_fixture,
                            &color_map,
                            &dimmer_map,
                            &position_map,
                            &beam_map,
                            clip_palette_ov.as_ref(),
                            fixture_states,
                            cell_states,
                            0,
                        );
                    }
                    ClipSourceKind::Inline => {
                        let target_group = track_target.unwrap_or("all");
                        let clip_beats = integrate_tempo_map_beats(
                            &timeline.tempo_map,
                            plan.show_bpm,
                            clip.start_sec,
                            clip.start_sec + clip.duration_sec,
                        )
                        .max(0.25) as f32;
                        let inline_block = FxBlockDef {
                            id: String::new(),
                            name: String::new(),
                            target_group: Some(target_group.to_string()),
                            duration_beats: clip_beats,
                            duration_sec: None,
                            loop_block: true,
                            elements: clip.inline_fx.clone(),
                        };
                        fold_fx_block_into_states(
                            plan,
                            runtime,
                            &inline_block,
                            target_group,
                            None,
                            clip_alpha,
                            t_local,
                            b_local,
                            &block_map,
                            &scene_map,
                            &fixture_index_by_id,
                            &cell_to_fixture,
                            &color_map,
                            &dimmer_map,
                            &position_map,
                            &beam_map,
                            clip_palette_ov.as_ref(),
                            fixture_states,
                            cell_states,
                            0,
                        );
                    }
                    ClipSourceKind::Audio(_) | ClipSourceKind::Empty => {}
                }
            };

            let eval_track = |tr_idx: usize,
                                  track: &crate::show::xml::TrackDef,
                                  fixture_states: &mut [FixtureTraitState],
                                  cell_states: &mut [CellTraitState]| {
                let track_target = track
                    .target_group
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let mut clip_idx = 0usize;
                while clip_idx < track.clips.len() {
                    let clip = &track.clips[clip_idx];
                    // Check for active DaVinci Resolve-style centered crossfade with next abutting clip
                    if clip_idx + 1 < track.clips.len() {
                        let next_clip = &track.clips[clip_idx + 1];
                        let d = effective_transition_sec(clip, next_clip);
                        if d > 1e-4 {
                            let cut = next_clip.start_sec;
                            let half = d * 0.5;
                            if t_tl >= cut - half && t_tl < cut + half {
                                let u = ((t_tl - (cut - half)) / d).clamp(0.0, 1.0) as f32;
                                let w = u * u * (3.0 - 2.0 * u);
                                let has_left_xfade_a = clip_idx > 0
                                    && effective_transition_sec(&track.clips[clip_idx - 1], clip)
                                        > 1e-4;
                                let has_right_xfade_b = clip_idx + 2 < track.clips.len()
                                    && effective_transition_sec(
                                        next_clip,
                                        &track.clips[clip_idx + 2],
                                    ) > 1e-4;
                                let alpha_a = clip_alpha_with_overrides(
                                    clip,
                                    t_tl,
                                    has_left_xfade_a,
                                    true,
                                    true,
                                );
                                let alpha_b = clip_alpha_with_overrides(
                                    next_clip,
                                    t_tl,
                                    true,
                                    has_right_xfade_b,
                                    true,
                                );
                                let mut fx_a = fixture_states.to_vec();
                                let mut cell_a = cell_states.to_vec();
                                eval_single_clip(
                                    tr_idx,
                                    track_target,
                                    clip_idx,
                                    clip,
                                    alpha_a,
                                    &mut fx_a,
                                    &mut cell_a,
                                );
                                let mut fx_b = fixture_states.to_vec();
                                let mut cell_b = cell_states.to_vec();
                                eval_single_clip(
                                    tr_idx,
                                    track_target,
                                    clip_idx + 1,
                                    next_clip,
                                    alpha_b,
                                    &mut fx_b,
                                    &mut cell_b,
                                );
                                blend_trait_states(
                                    &fx_a,
                                    &cell_a,
                                    &fx_b,
                                    &cell_b,
                                    &cell_to_fixture,
                                    w,
                                    fixture_states,
                                    cell_states,
                                );
                                clip_idx += 2;
                                continue;
                            }
                        }
                    }

                    let has_left_xfade = clip_idx > 0
                        && effective_transition_sec(&track.clips[clip_idx - 1], clip) > 1e-4;
                    let has_right_xfade = clip_idx + 1 < track.clips.len()
                        && effective_transition_sec(clip, &track.clips[clip_idx + 1]) > 1e-4;
                    let base_alpha = clip_alpha_with_overrides(
                        clip,
                        t_tl,
                        has_left_xfade,
                        has_right_xfade,
                        false,
                    );
                    eval_single_clip(
                        tr_idx,
                        track_target,
                        clip_idx,
                        clip,
                        base_alpha,
                        fixture_states,
                        cell_states,
                    );
                    clip_idx += 1;
                }
            };

            // Pass A: Color underlay tracks (always evaluated below FX tracks)
            for (tr_idx, track) in timeline.tracks.iter().enumerate() {
                if track.track_type == TrackType::Color {
                    eval_track(tr_idx, track, &mut fixture_states, &mut cell_states);
                }
            }

            let color_fx_dimmers: Vec<(f32, bool, bool)> = if has_active_fx_clip {
                let keep_weight = (1.0 - max_fx_alpha).clamp(0.0, 1.0);
                let captured: Vec<(f32, bool, bool)> = fixture_states
                    .iter()
                    .map(|fs| (fs.master_dimmer, fs.master_dimmer_touched, fs.any_cell_dimmer_touched))
                    .collect();
                for (fs, (md, mdt, acdt)) in fixture_states.iter_mut().zip(pre_fx_dimmers) {
                    fs.master_dimmer = md + (fs.master_dimmer - md) * keep_weight;
                    fs.master_dimmer_touched = mdt;
                    fs.any_cell_dimmer_touched = acdt;
                }
                captured
            } else {
                Vec::new()
            };
            let color_cell_dimmers: Vec<(f32, bool)> = if has_active_fx_clip {
                let keep_weight = (1.0 - max_fx_alpha).clamp(0.0, 1.0);
                let captured: Vec<(f32, bool)> = cell_states
                    .iter()
                    .map(|cs| (cs.dimmer, cs.dimmer_touched))
                    .collect();
                for (cs, (dim, dt)) in cell_states.iter_mut().zip(pre_cell_dimmers) {
                    cs.dimmer = dim + (cs.dimmer - dim) * keep_weight;
                    cs.dimmer_touched = dt;
                }
                captured
            } else {
                Vec::new()
            };

            // Pass B: All non-Color tracks
            for (tr_idx, track) in timeline.tracks.iter().enumerate() {
                if track.track_type != TrackType::Color {
                    eval_track(tr_idx, track, &mut fixture_states, &mut cell_states);
                }
            }

            // Fallback restoration: restore Color underlay dimmers for fixtures/cells untouched by Pass B
            if has_active_fx_clip {
                for (fs, (color_md, color_mdt, _)) in
                    fixture_states.iter_mut().zip(color_fx_dimmers.into_iter())
                {
                    if !fs.master_dimmer_touched && !fs.any_cell_dimmer_touched && color_mdt {
                        fs.master_dimmer = color_md;
                        fs.master_dimmer_touched = true;
                    }
                }
                for (cell_idx, (cs, (color_dim, color_dt))) in cell_states
                    .iter_mut()
                    .zip(color_cell_dimmers.into_iter())
                    .enumerate()
                {
                    if !cs.dimmer_touched && color_dt {
                        cs.dimmer = color_dim;
                        cs.dimmer_touched = true;
                        if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                            if let Some(fs) = fixture_states.get_mut(fx_idx) {
                                fs.any_cell_dimmer_touched = true;
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Live Scene layers on top of Timeline: sorted bottom-to-top, with `__autopilot_color__`
    // always underneath `__autopilot__` FX scenes so base color beds never overwrite FX dimmers or 2D shaders.
    let mut active_with_def: Vec<(&ActiveSceneInstance, &SceneDef, f32)> = runtime
        .active_scenes
        .iter()
        .filter_map(|inst| {
            let def = scene_map.get(inst.scene_id.as_str()).copied()?;
            let alpha = inst.alpha_at(clock.t_sec);
            (alpha > 0.0).then_some((inst, def, alpha))
        })
        .collect();
    active_with_def.sort_by_key(|(inst, def, _)| {
        let is_ap_color = RuntimeControl::is_autopilot_color_bank(inst.bank.as_deref());
        let eff_prio = if is_ap_color {
            i32::MIN / 2
        } else {
            def.priority
        };
        (eff_prio, inst.trigger_order)
    });

    let has_active_autopilot_fx = active_with_def.iter().any(|(inst, _, alpha)| {
        *alpha > 0.0 && runtime.is_autopilot_fx_bank(inst.bank.as_deref())
    });

    let (min_x, span_x, min_y, span_y) = if plan.cells.is_empty() {
        (0.0f32, 0.0f32, 0.0f32, 0.0f32)
    } else {
        let mut lo_x = f32::INFINITY;
        let mut hi_x = f32::NEG_INFINITY;
        let mut lo_y = f32::INFINITY;
        let mut hi_y = f32::NEG_INFINITY;
        for cell in &plan.cells {
            lo_x = lo_x.min(cell.canvas_xy[0]);
            hi_x = hi_x.max(cell.canvas_xy[0]);
            lo_y = lo_y.min(cell.canvas_xy[1]);
            hi_y = hi_y.max(cell.canvas_xy[1]);
        }
        (
            lo_x,
            (hi_x - lo_x).max(0.0),
            lo_y,
            (hi_y - lo_y).max(0.0),
        )
    };

    let b_now = runtime.beat_clock.beat_at(clock.t_sec);
    let audio_fx_speed_scale = if runtime.audio_reactive.enabled
        && runtime.audio_reactive.fx_speed_mod_depth.is_finite()
        && runtime.audio_reactive.fx_speed_mod_depth > 1e-4
    {
        let rms = if runtime.audio_reactive.rms_level.is_finite() {
            runtime.audio_reactive.rms_level.clamp(0.0, 1.0)
        } else {
            0.0
        };
        let bass = if runtime.audio_reactive.bass_energy.is_finite() {
            runtime.audio_reactive.bass_energy.clamp(0.0, 1.0)
        } else {
            0.0
        };
        let energy = (rms * 0.5 + bass * 0.5).clamp(0.0, 1.0);
        1.0 + (runtime.audio_reactive.fx_speed_mod_depth.clamp(0.0, 1.0) as f64)
            * (energy as f64)
            * 1.5
    } else {
        1.0
    };
    let dt_beats_audio = if let Some(ref mut qs) = quantizer_state {
        let dt = qs
            .audio_speed_last_b
            .map(|prev_b| (b_now - prev_b).clamp(0.0, 4.0))
            .unwrap_or(0.0);
        qs.audio_speed_last_b = Some(b_now);
        // Prune scenes no longer active
        qs.audio_speed_scene_beats
            .retain(|sid, _| active_with_def.iter().any(|(inst, _, _)| inst.scene_id == *sid));
        Some(dt)
    } else {
        None
    };

    for (inst, def, alpha) in active_with_def {
        let t_local = (clock.t_sec - inst.trigger_t_sec).max(0.0);
        let b_local = if let (Some(dt_b), Some(qs)) = (dt_beats_audio, quantizer_state.as_deref_mut()) {
            let entry = qs
                .audio_speed_scene_beats
                .entry(inst.scene_id.clone())
                .or_insert_with(|| (b_now - inst.trigger_beat).max(0.0));
            *entry += dt_b * audio_fx_speed_scale;
            *entry
        } else {
            (b_now - inst.trigger_beat).max(0.0) * audio_fx_speed_scale
        };
        let is_autopilot_color = RuntimeControl::is_autopilot_color_bank(inst.bank.as_deref());

        let resolved_palette_ov: Option<ResolvedPaletteOverride<'_>> =
            runtime.palette_override.as_ref().and_then(|ov| {
                let bank_match = ov.target_bank.as_deref().is_some_and(|b| {
                    inst.bank.as_deref() == Some(b)
                        || (runtime.is_autopilot_fx_bank(Some(b))
                            && runtime.is_autopilot_fx_bank(inst.bank.as_deref()))
                });
                let scene_match = ov
                    .target_scene_id
                    .as_deref()
                    .is_some_and(|sid| sid == inst.scene_id);
                if !bank_match && !scene_match {
                    return None;
                }
                let prev = ov
                    .prev_palette_id
                    .as_deref()
                    .and_then(|id| color_map.get(id).copied());
                let active = ov
                    .active_palette_id
                    .as_deref()
                    .and_then(|id| color_map.get(id).copied());
                if prev.is_none() && active.is_none() {
                    return None;
                }
                let blend = if ov.fade_duration_sec <= 1e-4 {
                    1.0
                } else {
                    ((clock.t_sec - ov.fade_start_t_sec) / (ov.fade_duration_sec as f64))
                        .clamp(0.0, 1.0) as f32
                };
                if active.is_none() && blend >= 1.0 {
                    return None;
                }
                Some(ResolvedPaletteOverride {
                    prev,
                    active,
                    blend,
                })
            });

        let is_autopilot_scene = !is_autopilot_color
            && (runtime.is_autopilot_fx_bank(inst.bank.as_deref())
                || resolved_palette_ov.is_some());

        let scene_dimmer_ceiling = runtime
            .autopilot_dimmer_ceiling
            .as_ref()
            .and_then(|(bank, cap)| {
                if inst.bank.as_deref() == Some(bank.as_str())
                    || runtime.is_autopilot_fx_bank(inst.bank.as_deref())
                    || is_autopilot_color
                {
                    Some(cap.clamp(0.0, 1.0))
                } else {
                    None
                }
            });

        // Strip dimmer traits from `__autopilot_color__` when an FX scene is active so
        // static 100% dimmers on Studio Color scenes never clamp underlying FX dimmer chases.
        let strip_color_dimmer = is_autopilot_color && has_active_autopilot_fx;
        let saved_fx_dimmers: Vec<(f32, bool, bool)> = if strip_color_dimmer {
            fixture_states
                .iter()
                .map(|fs| (fs.master_dimmer, fs.master_dimmer_touched, fs.any_cell_dimmer_touched))
                .collect()
        } else {
            Vec::new()
        };
        let saved_cell_dimmers: Vec<(f32, bool)> = if strip_color_dimmer {
            cell_states
                .iter()
                .map(|cs| (cs.dimmer, cs.dimmer_touched))
                .collect()
        } else {
            Vec::new()
        };

        for block_ref in &def.block_refs {
            let Some(block) = block_map.get(block_ref.as_str()).copied() else {
                continue;
            };
            let is_composite = block.elements.iter().any(|e| {
                matches!(
                    e,
                    FxElementDef::SceneStack { .. } | FxElementDef::SceneSequence { .. }
                )
            });
            let Some(target_group) = def
                .target_group
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    block
                        .target_group
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })
                .or(if is_composite { Some("all") } else { None })
            else {
                continue;
            };
            fold_fx_block_into_states(
                plan,
                runtime,
                block,
                target_group,
                Some((def.duration_value, def.duration_unit)),
                alpha,
                t_local,
                b_local,
                &block_map,
                &scene_map,
                &fixture_index_by_id,
                &cell_to_fixture,
                &color_map,
                &dimmer_map,
                &position_map,
                &beam_map,
                resolved_palette_ov.as_ref(),
                &mut fixture_states,
                &mut cell_states,
                0,
            );
        }

        if strip_color_dimmer {
            for (fs, (md, mdt, acdt)) in fixture_states.iter_mut().zip(saved_fx_dimmers) {
                fs.master_dimmer = md;
                fs.master_dimmer_touched = mdt;
                fs.any_cell_dimmer_touched = acdt;
            }
            for (cs, (dim, dt)) in cell_states.iter_mut().zip(saved_cell_dimmers) {
                cs.dimmer = dim;
                cs.dimmer_touched = dt;
            }
        }

        // For Auto-Pilot managed scenes, bridge single-trait scenes seamlessly:
        // 1) Dimmer-only scenes (e.g. Beat Step Chase) receive the active tier ColorPalette gradient.
        // 2) Color-only scenes (e.g. 2D Plasma Wave) receive base dimmer so 1-click Auto-Pilot outputs light.
        if is_autopilot_scene {
            let total_cells = cell_states.len();
            if let Some(ov) = resolved_palette_ov.as_ref() {
                let denom = (total_cells.saturating_sub(1)).max(1) as f32;
                for (cell_idx, cs) in cell_states.iter_mut().enumerate() {
                    if cs.dimmer_touched && !cs.color_touched {
                        let w = if let Some(cell) = plan.cells.get(cell_idx) {
                            if span_x > 1e-4 {
                                ((cell.canvas_xy[0] - min_x) / span_x).clamp(0.0, 1.0)
                            } else if span_y > 1e-4 {
                                ((cell.canvas_xy[1] - min_y) / span_y).clamp(0.0, 1.0)
                            } else {
                                (cell_idx as f32) / denom
                            }
                        } else {
                            (cell_idx as f32) / denom
                        };
                        let prev_rgb = ov
                            .prev
                            .map(|p| p.sample_linear_rgb(w))
                            .unwrap_or([1.0, 1.0, 1.0]);
                        let next_rgb = ov
                            .active
                            .map(|p| p.sample_linear_rgb(w))
                            .unwrap_or([1.0, 1.0, 1.0]);
                        let rgb = blend_linear_rgb(prev_rgb, next_rgb, ov.blend);
                        cs.color = rgb;
                        cs.color_touched = true;
                        if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                            fixture_states[fx_idx].any_cell_touched = true;
                        }
                    }
                }
            }
            let base_dim = (alpha * scene_dimmer_ceiling.unwrap_or(1.0)).clamp(0.0, 1.0);
            for (cell_idx, cs) in cell_states.iter_mut().enumerate() {
                if cs.color_touched && !cs.dimmer_touched {
                    cs.dimmer = cs.dimmer.max(base_dim);
                    cs.dimmer_touched = true;
                    if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                        fixture_states[fx_idx].any_cell_touched = true;
                        fixture_states[fx_idx].any_cell_dimmer_touched = true;
                    }
                }
            }
        }

        if let Some(cap) = scene_dimmer_ceiling {
            if cap < 0.999 {
                for fs in &mut fixture_states {
                    if fs.master_dimmer_touched {
                        fs.master_dimmer = fs.master_dimmer.min(cap);
                    }
                }
                for cs in &mut cell_states {
                    if cs.dimmer_touched {
                        cs.dimmer = cs.dimmer.min(cap);
                    }
                }
            }
        }
    }

    // Live SmartControlLayer stack evaluates on top of scenes
    fold_layers_into_states(
        &plan.fixtures,
        &plan.groups,
        &plan.color_palettes,
        &plan.dimmer_palettes,
        cell_count,
        &runtime.live_layers,
        &mut fixture_states,
        &mut cell_states,
    );

    // Live XY Pad Position Overrides (ephemeral RuntimeControl, LTP over scenes/motion FX)
    if !runtime.live_position_overrides.is_empty() {
        for (target, ov) in &runtime.live_position_overrides {
            let (_, fixtures) = resolve_target_cells_and_fixtures(
                target,
                None,
                &plan.fixtures,
                &fixture_index_by_id,
                &cell_to_fixture,
                &plan.groups,
                cell_count,
            );
            let delta = FixtureTraitDelta {
                pan: Some((MergeOp::Ltp, ov.pan.clamp(0.0, 1.0))),
                tilt: Some((MergeOp::Ltp, ov.tilt.clamp(0.0, 1.0))),
                ..FixtureTraitDelta::default()
            };
            for fx_idx in fixtures {
                if let Some(fs) = fixture_states.get_mut(fx_idx) {
                    fs.apply_fixture_delta(&delta, 1.0);
                }
            }
        }
    }

    // Live Beam/Optical Overrides (ephemeral RuntimeControl, LTP over scenes)
    if !runtime.live_beam_overrides.is_empty() {
        for (target, ov) in &runtime.live_beam_overrides {
            let (_, fixtures) = resolve_target_cells_and_fixtures(
                target,
                None,
                &plan.fixtures,
                &fixture_index_by_id,
                &cell_to_fixture,
                &plan.groups,
                cell_count,
            );
            let delta = FixtureTraitDelta {
                zoom: ov.zoom.map(|v| (MergeOp::Ltp, v.clamp(0.0, 1.0))),
                focus: ov.focus.map(|v| (MergeOp::Ltp, v.clamp(0.0, 1.0))),
                iris: ov.iris.map(|v| (MergeOp::Ltp, v.clamp(0.0, 1.0))),
                gobo_slot: ov.gobo_slot,
                gobo_rotation: ov.gobo_rotation.map(|v| (MergeOp::Ltp, v.clamp(-1.0, 1.0))),
                prism: ov.prism.map(|v| (MergeOp::Ltp, v.clamp(0.0, 1.0))),
                prism_rotation: ov.prism_rotation.map(|v| (MergeOp::Ltp, v.clamp(-1.0, 1.0))),
                frost: ov.frost.map(|v| (MergeOp::Ltp, v.clamp(0.0, 1.0))),
                ..FixtureTraitDelta::default()
            };
            for fx_idx in fixtures {
                if let Some(fs) = fixture_states.get_mut(fx_idx) {
                    fs.apply_fixture_delta(&delta, 1.0);
                }
            }
        }
    }

    // Live Quick-Color Bar Override (RuntimeControl): tints active cells in linear sRGB
    // without disturbing dimmer envelopes or procedural FX motion.
    if let Some(hex) = runtime.quick_color_override_hex.as_deref() {
        if let Some(rgb) = crate::mixer::color::parse_hex_to_linear_rgb(hex) {
            for cs in &mut cell_states {
                if cs.dimmer_touched || cs.color_touched {
                    cs.color = rgb;
                    cs.color_touched = true;
                }
            }
        }
    }

    // Live Group Dimmer Overrides (MIDI / Busking faders): scale group fixtures/cells in-place
    if !runtime.group_dimmer_overrides.is_empty() {
        for (group_id, &scale) in &runtime.group_dimmer_overrides {
            let clamped = scale.clamp(0.0, 1.0);
            let (cells, fixtures) = resolve_target_cells_and_fixtures(
                group_id,
                None,
                &plan.fixtures,
                &fixture_index_by_id,
                &cell_to_fixture,
                &plan.groups,
                cell_count,
            );
            for fx_idx in fixtures {
                if let Some(fs) = fixture_states.get_mut(fx_idx) {
                    if fs.master_dimmer_touched {
                        fs.master_dimmer = (fs.master_dimmer * clamped).clamp(0.0, 1.0);
                    }
                }
            }
            for (cell_idx, _w) in cells {
                if let Some(cs) = cell_states.get_mut(cell_idx) {
                    if cs.dimmer_touched {
                        cs.dimmer = (cs.dimmer * clamped).clamp(0.0, 1.0);
                    }
                }
            }
        }
    }

    // Live Audio-Reactive modulation (dimmer level modulation + kick-triggered flash)
    if runtime.audio_reactive.enabled {
        let depth = if runtime.audio_reactive.dimmer_mod_depth.is_finite() {
            runtime.audio_reactive.dimmer_mod_depth.clamp(0.0, 1.0)
        } else {
            0.0
        };
        if depth > 1e-4 {
            let env = if runtime.audio_reactive.rms_level.is_finite() {
                runtime.audio_reactive.rms_level.clamp(0.0, 1.0)
            } else {
                0.0
            };
            let scale = (1.0 - depth) + depth * env;
            for fs in &mut fixture_states {
                if fs.master_dimmer_touched {
                    fs.master_dimmer = (fs.master_dimmer * scale).clamp(0.0, 1.0);
                }
            }
            for cs in &mut cell_states {
                if cs.dimmer_touched {
                    cs.dimmer = (cs.dimmer * scale).clamp(0.0, 1.0);
                }
            }
        }

        // Kick Flash: additive overlay accent that preserves the active FX pattern and colors
        // instead of washing out all cells to flat 100% white. When dedicated Blinder/Strobe
        // fixtures are active under Auto-Pilot, route full punch there and soften on Wash fixtures.
        if runtime.audio_reactive.kick_flash_enabled
            && runtime.audio_reactive.kick_pulse.is_finite()
            && runtime.audio_reactive.kick_pulse > 0.01
        {
            let base_pulse = runtime.audio_reactive.kick_pulse.clamp(0.0, 1.0);
            let has_punch_role = runtime.has_any_autopilot_fx_bank()
                && plan
                    .fixtures
                    .iter()
                    .any(|f| matches!(f.role, Some(FixtureRole::Blinder | FixtureRole::Strobe)));
            let role_pulse_scale = |role: Option<FixtureRole>| -> f32 {
                if !has_punch_role {
                    return 1.0;
                }
                match role {
                    Some(FixtureRole::Blinder | FixtureRole::Strobe) => 1.0,
                    Some(FixtureRole::PixelBar) | None => 0.45,
                    Some(FixtureRole::Wash) => 0.20,
                }
            };
            for (fx_idx, fs) in fixture_states.iter_mut().enumerate() {
                let role = plan.fixtures.get(fx_idx).and_then(|f| f.role);
                let pulse = (base_pulse * role_pulse_scale(role)).clamp(0.0, 1.0);
                if fs.master_dimmer_touched {
                    fs.master_dimmer = (fs.master_dimmer + pulse * 0.65).clamp(0.0, 1.0);
                } else if fs.any_cell_dimmer_touched {
                    // Active cell-level FX implies a 1.0 fixture master baseline;
                    // preserve full Master Dimmer instead of pulling it down to pulse * 0.65.
                    fs.master_dimmer = 1.0;
                    fs.master_dimmer_touched = true;
                } else if pulse > 0.01 {
                    fs.master_dimmer = (pulse * 0.65).clamp(0.0, 1.0);
                    fs.master_dimmer_touched = true;
                }
            }
            for (cell_idx, cs) in cell_states.iter_mut().enumerate() {
                let role = cell_to_fixture
                    .get(cell_idx)
                    .and_then(|&fx_idx| plan.fixtures.get(fx_idx))
                    .and_then(|f| f.role);
                let pulse = (base_pulse * role_pulse_scale(role)).clamp(0.0, 1.0);
                if pulse <= 0.01 {
                    continue;
                }
                if cs.dimmer_touched || cs.color_touched {
                    // Overlay boost on running FX: brighten active cells and add a subtle white punch
                    // while preserving the underlying hue and chase contrast.
                    let base_d = cs.dimmer.clamp(0.0, 1.0);
                    cs.dimmer = (base_d + pulse * (0.25 + 0.75 * base_d)).clamp(0.0, 1.0);
                    cs.dimmer_touched = true;
                    let tint = pulse * 0.35;
                    for c in &mut cs.color {
                        *c = (*c + tint * (1.0 - *c)).clamp(0.0, 1.0);
                    }
                    cs.color_touched = true;
                } else {
                    // When no FX is running (e.g. idle Blinder/Strobe), pulse a clean accent
                    let accent = pulse * 0.75;
                    cs.dimmer = accent;
                    cs.dimmer_touched = true;
                    cs.color = if role == Some(FixtureRole::Blinder) {
                        [1.0, 0.85, 0.58]
                    } else {
                        [1.0, 1.0, 1.0]
                    };
                    cs.color_touched = true;
                }
            }
        }
    }

    // Live Busking Flash / Strobe button override (HTP full white strobe)
    if runtime.flash_strobe_active {
        for fs in &mut fixture_states {
            fs.master_dimmer = 1.0;
            fs.master_dimmer_touched = true;
            fs.shutter = ShutterState::StrobeHz(12.0);
            fs.shutter_touched = true;
        }
        for cs in &mut cell_states {
            cs.dimmer = 1.0;
            cs.dimmer_touched = true;
            cs.color = [1.0, 1.0, 1.0];
            cs.color_touched = true;
        }
    }

    for fx_state in &mut fixture_states {
        fx_state.finalize_fixture_state(runtime.grand_master, runtime.blackout);
    }
    for (cell_idx, cell_state) in cell_states.iter_mut().enumerate() {
        let fx_state = cell_to_fixture
            .get(cell_idx)
            .and_then(|&fx_idx| fixture_states.get(fx_idx));
        match fx_state {
            Some(fs) => {
                cell_state.finalize_cell_state_with_fixture(fs, runtime.grand_master, runtime.blackout)
            }
            None => cell_state.finalize_cell_state(runtime.grand_master, runtime.blackout),
        }
    }

    (fixture_states, cell_states)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene(id: &str, bank: Option<&str>, priority: i32, fade_in: f32, fade_out: f32) -> SceneDef {
        SceneDef {
            id: id.to_string(),
            name: id.to_string(),
            bank: bank.map(str::to_string),
            target_group: Some("grp_1".to_string()),
            priority,
            fade_in_sec: fade_in,
            fade_out_sec: fade_out,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_1".to_string()],
            timeline_ref: None,
            flash_mode: false,
        }
    }

    #[test]
    fn scene_bank_auto_releases_previous_scene_in_same_bank_while_keeping_overlay_scenes() {
        let mut rt = RuntimeControl::new();
        let sc_a = scene("sc_a", Some("main"), 10, 0.0, 1.0);
        let sc_b = scene("sc_b", Some("main"), 10, 0.5, 1.0);
        let sc_overlay = scene("sc_overlay", None, 20, 0.0, 0.5);

        rt.trigger_scene(&sc_a, 1.0);
        rt.trigger_scene(&sc_overlay, 1.5);
        assert_eq!(rt.active_scenes.len(), 2);

        // Triggering sc_b in bank "main" releases sc_a at t=2.0 while sc_overlay remains active
        rt.trigger_scene(&sc_b, 2.0);
        assert_eq!(rt.active_scenes.len(), 3);

        let a_inst = rt.active_scenes.iter().find(|s| s.scene_id == "sc_a").unwrap();
        let b_inst = rt.active_scenes.iter().find(|s| s.scene_id == "sc_b").unwrap();
        let ov_inst = rt
            .active_scenes
            .iter()
            .find(|s| s.scene_id == "sc_overlay")
            .unwrap();

        assert_eq!(a_inst.release_t_sec, Some(2.0));
        assert!((a_inst.alpha_at(2.5) - 0.5).abs() < 1e-5);
        assert!(a_inst.is_finished(3.1));
        assert!(ov_inst.release_t_sec.is_none());
        assert_eq!(ov_inst.alpha_at(2.5), 1.0);
        assert!((b_inst.alpha_at(2.25) - 0.5).abs() < 1e-5);
    }

    #[test]
    fn tap_tempo_and_live_bpm_changes_preserve_phase_continuity_without_jump() {
        let mut rt = RuntimeControl::new();
        assert_eq!(rt.beat_clock.bpm, 120.0);

        // At 120 BPM, 2.5 seconds = 5.0 beats
        let beat_before = rt.beat_clock.beat_at(2.5);
        assert!((beat_before - 5.0).abs() < 1e-6);

        // Tap tempo: 0.4s intervals -> 150 BPM
        rt.tap_tempo(2.1);
        let bpm = rt.tap_tempo(2.5);
        assert!((bpm - 150.0).abs() < 1e-3);

        // Right at tap time t=2.5s, beat position must still be 5.0 (zero jump)
        let beat_at_switch = rt.beat_clock.beat_at(2.5);
        assert!((beat_at_switch - 5.0).abs() < 1e-6);

        // 0.4s later at 150 BPM = +1.0 beat -> 6.0
        assert!((rt.beat_clock.beat_at(2.9) - 6.0).abs() < 1e-5);
    }

    #[test]
    fn scene_fade_in_and_mid_fade_release_envelope_is_continuous() {
        let mut rt = RuntimeControl::new();
        let sc = scene("sc_fade", None, 10, 1.0, 2.0);
        rt.trigger_scene(&sc, 10.0);

        // Halfway through 1.0s fade-in: alpha = 0.5
        assert!((rt.active_scenes[0].alpha_at(10.5) - 0.5).abs() < 1e-5);

        // Release mid fade-in at t=10.5s: starts fade-out smoothly from 0.5 (not jumping to 1.0!)
        rt.release_scene("sc_fade", 10.5);
        assert!((rt.active_scenes[0].alpha_at(10.5) - 0.5).abs() < 1e-5);
        assert!((rt.active_scenes[0].alpha_at(11.5) - 0.25).abs() < 1e-5);
        assert!((rt.active_scenes[0].alpha_at(12.5) - 0.0).abs() < 1e-5);
    }

    #[test]
    fn tempo_map_integrates_piecewise_bpm_changes_and_clip_fades_are_exact() {
        let tempo_map = vec![
            TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            },
            TempoPointDef {
                at_sec: 2.0,
                bpm: 150.0,
            },
        ];

        // 0..2s at 120 BPM = 4.0 beats; 2..4s at 150 BPM = 5.0 beats -> total 9.0 beats
        let beats = integrate_tempo_map_beats(&tempo_map, 120.0, 0.0, 4.0);
        assert!((beats - 9.0).abs() < 1e-9);

        // Clip window [1.0, 5.0) with 1.0s fade-in and 1.0s fade-out
        let clip = ClipDef {
            ref_block: Some("blk_1".to_string()),
            start_sec: 1.0,
            duration_sec: 4.0,
            fade_in_sec: 1.0,
            fade_out_sec: 1.0,
            inline_fx: Vec::new(),
            ..Default::default()
        };
        assert_eq!(clip_alpha_at(&clip, 0.9), 0.0);
        assert_eq!(clip_alpha_at(&clip, 1.0), 0.0);
        assert!((clip_alpha_at(&clip, 1.5) - 0.5).abs() < 1e-5);
        assert_eq!(clip_alpha_at(&clip, 2.5), 1.0);
        assert!((clip_alpha_at(&clip, 4.5) - 0.5).abs() < 1e-5);
        assert_eq!(clip_alpha_at(&clip, 5.0), 0.0);
    }

    fn build_two_fixture_sequence_show(
        mode: SequencePlaybackMode,
        fade_sec: f32,
        track_target: Option<&str>,
        time_stretch: bool,
        clip_duration_sec: f64,
    ) -> (RenderPlan, SceneDef) {
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::{GridPos, OrderRule};
        use crate::show::xml::{FixtureGroupDef, ShowState, TimelineDef, TrackDef, TrackType};

        let lib = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.bpm = 120.0;

        for (i, id) in ["fx_1", "fx_2"].iter().enumerate() {
            show.patch.push(FixtureInstance {
                id: (*id).into(),
                profile: "user/test_tube_8seg.json".into(),
                mode: "34ch Pixel Mode".into(),
                name: format!("Tube {}", i + 1),
                universe: 1,
                address: (1 + i * 40) as u16,
                channel_count: 34,
                grid_pos: GridPos {
                    x: 0.25 + (i as f32) * 0.5,
                    y: 0.5,
                    rotation: 0.0,
                    scale_x: 0.3,
                    scale_y: 0.05,
                },
                calibration: FixtureCalibration::default(),
                role: None,
                stage_bounds: Default::default(),
            });
        }

        show.groups.push(FixtureGroupDef {
            id: "grp_a".into(),
            name: "Group A".into(),
            order: OrderRule::Linear,
            targets: vec!["fx_1".into()],
        });
        show.groups.push(FixtureGroupDef {
            id: "grp_b".into(),
            name: "Group B".into(),
            order: OrderRule::Linear,
            targets: vec!["fx_2".into()],
        });

        let make_solid = |id: &str, grp: &str, dim: f32| FxBlockDef {
            id: id.into(),
            name: id.into(),
            target_group: Some(grp.into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(dim),
                value_end: Some(dim),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            }],
        };

        show.fx_library.push(make_solid("blk_1", "grp_a", 0.2));
        show.fx_library.push(make_solid("blk_2", "grp_b", 0.6));
        show.fx_library.push(make_solid("blk_3", "grp_a", 1.0));
        show.fx_library.push(FxBlockDef {
            id: "blk_seq".into(),
            name: "Seq".into(),
            target_group: Some("all".into()),
            duration_beats: 6.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::SceneSequence {
                playback_mode: mode,
                random_next_scene: false,
                steps: vec![
                    SceneSequenceStepDef {
                        scene_id: "sc_1".into(),
                        duration_value: 2.0, // 1.0s at 120 BPM
                        duration_unit: DurationUnit::Beats,
                        fade_sec,
                    },
                    SceneSequenceStepDef {
                        scene_id: "sc_2".into(),
                        duration_value: 1.0, // 1.0s
                        duration_unit: DurationUnit::Seconds,
                        fade_sec,
                    },
                    SceneSequenceStepDef {
                        scene_id: "sc_3".into(),
                        duration_value: 1.0, // 1.0s
                        duration_unit: DurationUnit::Seconds,
                        fade_sec,
                    },
                ],
            }],
        });

        let make_sc = |id: &str, grp: &str, blk: &str| SceneDef {
            id: id.into(),
            name: id.into(),
            bank: Some("Bank 1".into()),
            target_group: Some(grp.into()),
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec![blk.into()],
            timeline_ref: None,
            flash_mode: false,
        };
        show.scenes.push(make_sc("sc_1", "grp_a", "blk_1"));
        show.scenes.push(make_sc("sc_2", "grp_b", "blk_2"));
        show.scenes.push(make_sc("sc_3", "grp_a", "blk_3"));
        let sc_seq = make_sc("sc_seq", "all", "blk_seq");
        show.scenes.push(sc_seq.clone());

        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "TL".into(),
            duration_sec: 20.0,
            grid_offset_sec: 0.0,
            tempo_map: vec![TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            }],
            audio_track: None,
            loop_timeline: false,
            tracks: vec![TrackDef {
                id: "trk_1".into(),
                name: "Track 1".into(),
                track_type: TrackType::Effect,
                target_group: track_target.map(str::to_string),
                height_px: None,
                clips: vec![ClipDef {
                    ref_block: Some("blk_seq".into()),
                    start_sec: 0.0,
                    duration_sec: clip_duration_sec,
                    fade_in_sec: 0.0,
                    fade_out_sec: 0.0,
                    inline_fx: Vec::new(),
                    audio_file: None,
                    time_stretch,
                    source_duration_sec: Some(3.0),
                    ..Default::default()
                }],
            }],
            ..Default::default()
        });

        let plan = compile_render_plan(1, &show, &lib).expect("compile plan");
        (plan, sc_seq)
    }

    #[test]
    fn scene_sequence_evaluates_steps_crossfade_modes_and_cycle_guard() {
        // 1. Loop mode with 0.5s crossfade: steps are 1s (grp_a=0.2), 1s (grp_b=0.6), 1s (grp_a=1.0)
        let (plan, sc_seq) =
            build_two_fixture_sequence_show(SequencePlaybackMode::Loop, 0.5, Some("all"), false, 6.0);
        let mut rt = RuntimeControl::new();
        rt.trigger_scene(&sc_seq, 0.0);

        // t=0.5s -> Step 0 active (grp_a = 0.2, grp_b = 0.0)
        let (_, cells_0) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 0.5, frame_index: 0 },
            &rt,
        );
        assert!((cells_0[0].dimmer - 0.2).abs() < 1e-4);
        assert!((cells_0[8].dimmer - 0.0).abs() < 1e-4);

        // t=1.25s -> Halfway through 0.5s crossfade from Step 0 (grp_a=0.2) to Step 1 (grp_b=0.6)
        let (_, cells_xfade) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 1.25, frame_index: 0 },
            &rt,
        );
        assert!((cells_xfade[0].dimmer - 0.1).abs() < 1e-4);
        assert!((cells_xfade[8].dimmer - 0.3).abs() < 1e-4);

        // t=3.6s -> Loop wrapped back to Step 0 (grp_a=0.2)
        let (_, cells_wrap) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 3.6, frame_index: 0 },
            &rt,
        );
        assert!((cells_wrap[0].dimmer - 0.2).abs() < 1e-4);

        // 2. OneShot holds on last step (Step 2: grp_a=1.0) after total duration (3.0s)
        let (plan_os, sc_os) =
            build_two_fixture_sequence_show(SequencePlaybackMode::OneShot, 0.0, Some("all"), false, 6.0);
        let mut rt_os = RuntimeControl::new();
        rt_os.trigger_scene(&sc_os, 0.0);
        let (_, cells_os) = evaluate_scenes_and_live_layers(
            &plan_os,
            &ClockInput { t_sec: 5.0, frame_index: 0 },
            &rt_os,
        );
        assert!((cells_os[0].dimmer - 1.0).abs() < 1e-4);

        // 3. Bounce mode: order [0, 1, 2, 1] -> at t=3.5s should be on Step 1 (grp_b=0.6)
        let (plan_b, sc_b) =
            build_two_fixture_sequence_show(SequencePlaybackMode::Bounce, 0.0, Some("all"), false, 6.0);
        let mut rt_b = RuntimeControl::new();
        rt_b.trigger_scene(&sc_b, 0.0);
        let (_, cells_b) = evaluate_scenes_and_live_layers(
            &plan_b,
            &ClockInput { t_sec: 3.5, frame_index: 0 },
            &rt_b,
        );
        assert!((cells_b[8].dimmer - 0.6).abs() < 1e-4);

        // 4. Recursion cycle guard: self-referencing sequence must terminate without stack overflow
        let mut cyclic_plan = plan.clone();
        if let Some(blk) = cyclic_plan.fx_blocks.iter_mut().find(|b| b.id == "blk_seq") {
            blk.elements = vec![FxElementDef::SceneSequence {
                playback_mode: SequencePlaybackMode::Loop,
                random_next_scene: false,
                steps: vec![SceneSequenceStepDef {
                    scene_id: "sc_seq".into(),
                    duration_value: 1.0,
                    duration_unit: DurationUnit::Seconds,
                    fade_sec: 0.0,
                }],
            }];
        }
        let (_, cells_cyc) = evaluate_scenes_and_live_layers(
            &cyclic_plan,
            &ClockInput { t_sec: 0.5, frame_index: 0 },
            &rt,
        );
        assert_eq!(cells_cyc[0].dimmer, 0.0);
    }

    #[test]
    fn scene_sequence_on_timeline_supports_time_stretch_and_step_target_precedence() {
        // Natural duration = 3.0s, stretched to 6.0s -> plays at 0.5x speed (each 1s step lasts 2s)
        let (plan, _) =
            build_two_fixture_sequence_show(SequencePlaybackMode::Loop, 0.0, Some("all"), true, 6.0);
        let mut rt = RuntimeControl::new();
        rt.active_timeline_id = Some("tl_1".into());
        rt.timeline_playing = false;

        // At t=1.5s (scaled t=0.75s) -> still Step 0 (grp_a=0.2, grp_b=0.0)
        rt.timeline_playhead_sec = 1.5;
        let (_, c1) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 0.0, frame_index: 0 },
            &rt,
        );
        assert!((c1[0].dimmer - 0.2).abs() < 1e-4);
        assert!((c1[8].dimmer - 0.0).abs() < 1e-4);

        // At t=3.0s (scaled t=1.5s) -> Step 1 (grp_b=0.6, grp_a=0.0) honoring step's own target_group
        rt.timeline_playhead_sec = 3.0;
        let (_, c2) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 0.0, frame_index: 0 },
            &rt,
        );
        assert!((c2[0].dimmer - 0.0).abs() < 1e-4);
        assert!((c2[8].dimmer - 0.6).abs() < 1e-4);

        // When track explicitly sets target_group="grp_a", Step 1's output is redirected to grp_a
        let (plan_override, _) = build_two_fixture_sequence_show(
            SequencePlaybackMode::Loop,
            0.0,
            Some("grp_a"),
            false,
            6.0,
        );
        rt.timeline_playhead_sec = 1.5;
        let (_, c3) = evaluate_scenes_and_live_layers(
            &plan_override,
            &ClockInput { t_sec: 0.0, frame_index: 0 },
            &rt,
        );
        assert!((c3[0].dimmer - 0.6).abs() < 1e-4);
        assert!((c3[8].dimmer - 0.0).abs() < 1e-4);
    }

    #[test]
    fn step_chase_trait_space_color_and_sequence_random_modes_evaluate_deterministically() {
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::{GridPos, OrderRule};
        use crate::show::xml::{FxElementDef, ShowState};

        // 1. StepChase Trait-Space Color + Background Color
        let mut show = ShowState::default();
        let lib = FixtureLibrary::load_with_test_fixtures();
        show.patch.push(FixtureInstance {
            id: "bar_1".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Bar 1".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos {
                x: 0.5,
                y: 0.5,
                rotation: 0.0,
                scale_x: 0.3,
                scale_y: 0.05,
            },
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_color_chase".into(),
            name: "Color Chase".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::StepChase {
                trait_name: "color".into(),
                op: "replace".into(),
                step_beats: Some(1.0),
                speed_hz: None,
                rate_cycles: Some(1.0),
                one_way: true,
                pixels_on: Some(1),
                active_ratio: None,
                fade: 0.0,
                amplitude: 1.0,
                palette_ref: None,
                chase_color_hex: Some("#00FF00".into()),
                bg_color_hex: Some("#0000FF".into()),
                chase_colors: Vec::new(),
                color_mode: None,
                lead_fade: None,
                tail_fade: None,
                order: Some(OrderRule::Linear),
            }],
        });
        show.scenes.push(SceneDef {
            id: "sc_chase".into(),
            name: "Chase".into(),
            bank: Some("Bank 1".into()),
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            priority: 10,
            target_group: Some("all".into()),
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_color_chase".into()],
            timeline_ref: None,
            flash_mode: false,
        });
        let plan = compile_render_plan(1, &show, &lib).expect("compile");
        let mut rt = RuntimeControl::new();
        rt.trigger_scene(&show.scenes[0], 0.0);
        let (_, cells) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 0.0, frame_index: 0 },
            &rt,
        );
        // Active cell 0 gets green chase color (#00FF00), background cell 4 gets blue (#0000FF)
        assert!(cells[0].color[1] > 0.9 && cells[0].color[2] < 0.05);
        assert!(cells[0].dimmer > 0.9);
        assert!(cells[4].color[2] > 0.9 && cells[4].color[1] < 0.05);
        assert!(cells[4].dimmer > 0.9);

        // 2. SceneSequence Random playback mode is deterministic across evaluations
        let (plan_rand, sc_rand) =
            build_two_fixture_sequence_show(SequencePlaybackMode::Random, 0.0, Some("all"), false, 6.0);
        let mut rt_rand = RuntimeControl::new();
        rt_rand.trigger_scene(&sc_rand, 0.0);
        let (_, c_a) = evaluate_scenes_and_live_layers(
            &plan_rand,
            &ClockInput { t_sec: 0.25, frame_index: 0 },
            &rt_rand,
        );
        let (_, c_b) = evaluate_scenes_and_live_layers(
            &plan_rand,
            &ClockInput { t_sec: 0.25, frame_index: 0 },
            &rt_rand,
        );
        assert!((c_a[0].dimmer - c_b[0].dimmer).abs() < 1e-6);
        assert!((c_a[8].dimmer - c_b[8].dimmer).abs() < 1e-6);
        assert!(c_a[0].dimmer > 0.0 || c_a[8].dimmer > 0.0);

        // 3. SceneSequence OneShot + random_next_scene jumps deterministically after total_linear_dur
        let (mut plan_next, sc_next) =
            build_two_fixture_sequence_show(SequencePlaybackMode::OneShot, 0.0, Some("all"), false, 6.0);
        if let Some(blk) = plan_next.fx_blocks.iter_mut().find(|b| b.id == "blk_seq") {
            if let Some(FxElementDef::SceneSequence { random_next_scene, .. }) = blk.elements.first_mut() {
                *random_next_scene = true;
            }
        }
        let mut rt_next = RuntimeControl::new();
        rt_next.trigger_scene(&sc_next, 0.0);
        let (_, c_after) = evaluate_scenes_and_live_layers(
            &plan_next,
            &ClockInput { t_sec: 4.5, frame_index: 0 },
            &rt_next,
        );
        assert!(c_after[0].dimmer > 0.0 || c_after[8].dimmer > 0.0);
    }

    #[test]
    fn runtime_palette_override_crossfades_managed_scene_without_affecting_overlays() {
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::FixtureInstance;
        use crate::show::xml::{ColorPaletteDef, FixtureGroupDef, ShowState};
        use crate::state::runtime::PaletteOverrideRuntime;

        let lib = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.color_palettes = vec![
            ColorPaletteDef {
                id: "pal_red".into(),
                name: "Red".into(),
                hex_start: "#FF0000".into(),
                hex_end: "#FF0000".into(),
                colors: vec!["#FF0000".into(), "#FF0000".into()],
            },
            ColorPaletteDef {
                id: "pal_blue".into(),
                name: "Blue".into(),
                hex_start: "#0000FF".into(),
                hex_end: "#0000FF".into(),
                colors: vec!["#0000FF".into(), "#0000FF".into()],
            },
        ];
        show.patch.push(FixtureInstance {
            id: "fx_1".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube 1".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: crate::show::spatial::GridPos::default(),
            calibration: crate::show::patch::FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.groups.push(FixtureGroupDef {
            id: "grp_all".into(),
            name: "All".into(),
            order: crate::show::spatial::OrderRule::Linear,
            targets: vec!["fx_1:0..7".into()],
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_col".into(),
            name: "Color Block".into(),
            target_group: Some("grp_all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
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
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: Some("pal_red".into()),
                    value_start: Some(0.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
            ],
        });
        let mut sc = scene("sc_auto", Some("__autopilot__"), 10, 0.0, 0.0);
        sc.target_group = Some("grp_all".into());
        sc.block_refs = vec!["blk_col".into()];
        show.scenes.push(sc.clone());

        let plan = compile_render_plan(1, &show, &lib).expect("compile plan");
        let mut rt = RuntimeControl::new();
        rt.trigger_scene_in_bank_with_fade(&sc, Some("__autopilot__"), Some(0.0), 0.0);
        rt.palette_override = Some(PaletteOverrideRuntime {
            target_bank: Some("__autopilot__".into()),
            target_scene_id: Some("sc_auto".into()),
            prev_palette_id: Some("pal_red".into()),
            active_palette_id: Some("pal_blue".into()),
            fade_start_t_sec: 1.0,
            fade_duration_sec: 1.0,
        });

        // Midpoint of crossfade (t = 1.5s): 50% Red + 50% Blue in linear RGB
        let (_, c_mid) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 1.5, frame_index: 1 },
            &rt,
        );
        assert!((c_mid[0].color[0] - 0.5).abs() < 0.05);
        assert!((c_mid[0].color[2] - 0.5).abs() < 0.05);

        // End of crossfade (t = 2.0s): pure Blue
        let (_, c_end) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 2.0, frame_index: 2 },
            &rt,
        );
        assert!(c_end[0].color[0] < 0.02);
        assert!(c_end[0].color[2] > 0.98);

        // Regression: Kick Flash on High tier must NOT pull fixture Master Dimmer down from 1.0
        rt.audio_reactive.enabled = true;
        rt.audio_reactive.kick_flash_enabled = true;
        rt.audio_reactive.kick_pulse = 0.15;
        let (fx_flash, c_flash) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 2.0, frame_index: 3 },
            &rt,
        );
        assert!(
            (fx_flash[0].master_dimmer - 1.0).abs() < 1e-4,
            "Kick Flash must preserve full 1.0 fixture master_dimmer on active cell FX, got {}",
            fx_flash[0].master_dimmer
        );
        assert!(c_flash[0].dimmer >= 0.99);
    }

    #[test]
    fn autopilot_color_layer_isolation_inline_protection_ceiling_and_pll_clock() {
        use crate::audio::autopilot::{DEFAULT_AUTOPILOT_BANK, DEFAULT_AUTOPILOT_COLOR_BANK};
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::{GridPos, OrderRule};
        use crate::show::xml::{ColorPaletteDef, FixtureGroupDef, ShowState};
        use crate::state::runtime::PaletteOverrideRuntime;

        // Build 2 fixtures on a horizontal line so canvas_xy[0] varies across fixtures
        let mut show = ShowState::default();
        let lib = FixtureLibrary::load_with_test_fixtures();
        show.color_palettes = vec![
            ColorPaletteDef {
                id: "pal_red".into(),
                name: "Red".into(),
                hex_start: "#FF0000".into(),
                hex_end: "#FF0000".into(),
                colors: vec!["#FF0000".into()],
            },
            ColorPaletteDef {
                id: "pal_blue_cyan".into(),
                name: "BlueCyan".into(),
                hex_start: "#0000FF".into(),
                hex_end: "#00FF00".into(),
                colors: vec!["#0000FF".into(), "#00FF00".into()],
            },
        ];
        show.patch.push(FixtureInstance {
            id: "fx_1".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Fx1".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos { x: 0.2, y: 0.5, ..GridPos::default() },
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.patch.push(FixtureInstance {
            id: "fx_2".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Fx2".into(),
            universe: 1,
            address: 35,
            channel_count: 34,
            grid_pos: GridPos { x: 0.8, y: 0.5, ..GridPos::default() },
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.groups.push(FixtureGroupDef {
            id: "grp_all".into(),
            name: "All".into(),
            targets: vec!["fx_1:0".into(), "fx_2:0".into()],
            order: OrderRule::Linear,
        });

        // 1) Color bank scene with StaticTrait(dimmer=1.0, HTP) + StaticTrait(color=Red, LTP)
        show.fx_library.push(FxBlockDef {
            id: "blk_color_bed".into(),
            name: "Color Bed".into(),
            target_group: Some("grp_all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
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
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: Some("pal_red".into()),
                    value_start: Some(0.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
            ],
        });
        // 2) FX dimmer chase scene with 0.2 dimmer modulation + dimmer-only palette gradient
        show.fx_library.push(FxBlockDef {
            id: "blk_fx_dim".into(),
            name: "FX Dim".into(),
            target_group: Some("grp_all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "htp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(0.20),
                value_end: Some(0.20),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            }],
        });
        // 3) Inline explicit #FFFFFF blinder block must NOT be overwritten by palette_override
        show.fx_library.push(FxBlockDef {
            id: "blk_white_blinder".into(),
            name: "White Blinder".into(),
            target_group: Some("grp_all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::SpatialShader2D {
                trait_name: "color".into(),
                op: "ltp".into(),
                shader: "linear_sweep".into(),
                palette_ref: None,
                rate_beats: Some(4.0),
                speed_hz: None,
                rate_cycles: None,
                phase_offset: None,
                spatial_freq: 1.0,
                color_width: 1.0,
                gradient: 1.0,
                grayscale: false,
                transform: None,
                inline_colors: vec!["#FFFFFF".into(), "#FFFFFF".into()],
                value_stops: Vec::new(),
                direction_deg: 0.0,
                center_x: 0.5,
                center_y: 0.5,
                box_half_x: Some(2.0),
                box_half_y: Some(2.0),
            }],
        });

        let mut sc_col = scene("sc_col", Some(DEFAULT_AUTOPILOT_COLOR_BANK), 100, 0.0, 0.0);
        sc_col.target_group = Some("grp_all".into());
        sc_col.block_refs = vec!["blk_color_bed".into()];
        let mut sc_fx = scene("sc_fx", Some(DEFAULT_AUTOPILOT_BANK), 10, 0.0, 0.0);
        sc_fx.target_group = Some("grp_all".into());
        sc_fx.block_refs = vec!["blk_fx_dim".into()];
        let mut sc_white = scene("sc_white", Some(DEFAULT_AUTOPILOT_BANK), 10, 0.0, 0.0);
        sc_white.target_group = Some("grp_all".into());
        sc_white.block_refs = vec!["blk_white_blinder".into()];
        show.scenes.extend([sc_col.clone(), sc_fx.clone(), sc_white.clone()]);

        let plan = compile_render_plan(1, &show, &lib).expect("compile plan");
        let mut rt = RuntimeControl::new();
        rt.autopilot_managed_bank = Some(DEFAULT_AUTOPILOT_BANK.into());
        rt.autopilot_dimmer_ceiling = Some((DEFAULT_AUTOPILOT_BANK.into(), 0.5));
        // Trigger FX BEFORE Color so Color would normally win trigger_order tie-break!
        rt.trigger_scene_in_bank_with_fade(&sc_fx, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 0.0);
        rt.trigger_scene_in_bank_with_fade(&sc_col, Some(DEFAULT_AUTOPILOT_COLOR_BANK), Some(0.0), 1.0);
        rt.palette_override = Some(PaletteOverrideRuntime {
            target_bank: Some(DEFAULT_AUTOPILOT_BANK.into()),
            target_scene_id: Some("sc_fx".into()),
            prev_palette_id: None,
            active_palette_id: Some("pal_blue_cyan".into()),
            fade_start_t_sec: 0.0,
            fade_duration_sec: 0.0,
        });

        let (_, cells) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 1.0, frame_index: 1 },
            &rt,
        );
        // `__autopilot_color__` dimmer=1.0 is stripped while FX is active -> FX dimmer=0.20 preserved
        // while `__autopilot_color__` supplies its base red color underneath!
        assert!(
            (cells[0].dimmer - 0.20).abs() < 0.03,
            "Color scene StaticTrait(dimmer=1.0) must not clobber FX 0.20 dimmer, got {}",
            cells[0].dimmer
        );
        assert!(cells[0].color[0] > 0.15 && cells[0].color[2] < 0.02);

        // Dimmer-only FX scene without a Color bank receives normalized canvas_xy[0] gradient (Blue -> Green)
        rt.active_scenes.clear();
        rt.trigger_scene_in_bank_with_fade(&sc_fx, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 0.0);
        let (_, cells_grad) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 1.0, frame_index: 1 },
            &rt,
        );
        assert!(
            cells_grad[0].color[2] > 0.15 && cells_grad[8].color[1] > 0.15,
            "expected Blue on fx_1 and Green on fx_2 across normalized canvas_xy[0], got c0={:?} c8={:?}",
            cells_grad[0].color,
            cells_grad[8].color
        );

        // Color scene alone with ceiling 0.50 -> dimmer capped at 0.50 on __autopilot_color__
        rt.active_scenes.clear();
        rt.trigger_scene_in_bank_with_fade(&sc_col, Some(DEFAULT_AUTOPILOT_COLOR_BANK), Some(0.0), 2.0);
        let (_, cells_col_only) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 2.0, frame_index: 2 },
            &rt,
        );
        assert!(
            cells_col_only[0].dimmer <= 0.51,
            "autopilot_dimmer_ceiling must cap __autopilot_color__ too, got {}",
            cells_col_only[0].dimmer
        );

        // Explicit inline #FFFFFF blinder scene must stay white despite palette_override
        rt.active_scenes.clear();
        rt.autopilot_dimmer_ceiling = None;
        rt.trigger_scene_in_bank_with_fade(&sc_white, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 3.0);
        rt.palette_override = Some(PaletteOverrideRuntime {
            target_bank: Some(DEFAULT_AUTOPILOT_BANK.into()),
            target_scene_id: Some("sc_white".into()),
            prev_palette_id: None,
            active_palette_id: Some("pal_red".into()),
            fade_start_t_sec: 0.0,
            fade_duration_sec: 0.0,
        });
        let (_, cells_white) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput { t_sec: 3.0, frame_index: 3 },
            &rt,
        );
        assert!(
            cells_white[0].color[1] > 0.95 && cells_white[0].color[2] > 0.95,
            "inline #FFFFFF blinder must not be overridden to red: {:?}",
            cells_white[0].color
        );

        // PLL beat clock converges smoothly toward target BPM and phase with bounded step
        let mut clock = BeatClockAnchor::default(); // 120 BPM, phase 0 at t=0
        clock.nudge_external_pll(128.0, 0.25, 0.9, 0.05, 1.0);
        assert!(clock.bpm > 120.0 && clock.bpm < 128.0, "expected smooth BPM convergence, got {}", clock.bpm);
        let phase_after_one = clock.beat_at(1.0).rem_euclid(1.0);
        assert!(
            phase_after_one > 0.0 && phase_after_one <= 0.06,
            "PLL step must be bounded, got phase {phase_after_one}"
        );
    }

    #[test]
    fn musical_beat_ignores_speed_multiplier_and_pll_stays_monotonic() {
        let mut clock = BeatClockAnchor::new(120.0); // 2 beats/sec
        assert!((clock.musical_beat_at(2.0) - 4.0).abs() < 1e-6);

        // Speed multipliers (0.5x, 2x, 0x) & frozen must NOT skew musical_beat_at
        clock.set_speed_multiplier_phase_continuous(0.5, 2.0);
        assert!((clock.musical_beat_at(4.0) - 8.0).abs() < 1e-6);
        clock.set_frozen_phase_continuous(true, 4.0);
        assert!((clock.musical_beat_at(6.0) - 12.0).abs() < 1e-6);
        clock.set_frozen_phase_continuous(false, 6.0);
        clock.set_speed_multiplier_phase_continuous(4.0, 6.0);
        assert!((clock.musical_beat_at(8.0) - 16.0).abs() < 1e-6);

        // Repeated 10ms PLL nudges with opposing phase error stay monotonic forward
        clock.set_speed_multiplier_phase_continuous(1.0, 8.0);
        let mut prev_beat = clock.beat_at(8.0);
        let mut prev_musical = clock.musical_beat_at(8.0);
        for i in 1..=50 {
            let t = 8.0 + (i as f64) * 0.01;
            clock.nudge_external_pll(124.0, 0.75, 0.95, 0.06, t);
            let b = clock.beat_at(t);
            let m = clock.musical_beat_at(t);
            assert!(b > prev_beat, "PLL beat_at moved backward at step {i}: {b} <= {prev_beat}");
            assert!(
                (b - prev_beat) <= 0.06,
                "PLL 10ms beat step raced too fast: {}",
                b - prev_beat
            );
            assert!(m > prev_musical);
            prev_beat = b;
            prev_musical = m;
        }
    }

    #[test]
    fn pll_bpm_convergence_is_dt_invariant_across_audio_buffer_rates() {
        let mut fast_cb = BeatClockAnchor::new(120.0); // 10ms callbacks
        let mut slow_cb = BeatClockAnchor::new(120.0); // 40ms callbacks
        for i in 1..=60 {
            let t = (i as f64) * 0.01;
            fast_cb.nudge_external_pll_ex(146.0, 0.0, 0.70, 0.08, false, t);
        }
        for i in 1..=15 {
            let t = (i as f64) * 0.04;
            slow_cb.nudge_external_pll_ex(146.0, 0.0, 0.70, 0.08, false, t);
        }
        assert!(
            (fast_cb.bpm - 146.0).abs() < 2.5,
            "10ms PLL should converge near 146 BPM within 0.6s, got {}",
            fast_cb.bpm
        );
        assert!(
            (slow_cb.bpm - 146.0).abs() < 2.5,
            "40ms PLL should converge near 146 BPM within 0.6s, got {}",
            slow_cb.bpm
        );
        assert!(
            (fast_cb.bpm - slow_cb.bpm).abs() < 1.5,
            "PLL BPM convergence should be dt-invariant across callback rates (10ms={}, 40ms={})",
            fast_cb.bpm,
            slow_cb.bpm
        );
    }

    #[test]
    fn resolve_style_centered_crossfade_blends_abutting_clips_without_overlap_or_midpoint_dip() {
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{
            deserialize_show_xml, serialize_show_xml, FxBlockDef, FxElementDef, ShowState,
            TempoPointDef, TimelineDef, TrackDef, TrackType,
        };

        let lib = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.bpm = 120.0;
        show.patch.push(FixtureInstance {
            id: "fx_1".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube 1".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos {
                x: 0.5,
                y: 0.5,
                rotation: 0.0,
                scale_x: 0.3,
                scale_y: 0.05,
            },
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_red".into(),
            name: "Red Full".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    value_start: Some(1.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    value_start: None,
                    value_end: None,
                    hex_start: Some("#FF0000".into()),
                    hex_end: Some("#FF0000".into()),
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: None,
                    order: None,
                },
            ],
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_blue".into(),
            name: "Blue Full".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    value_start: Some(1.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    value_start: None,
                    value_end: None,
                    hex_start: Some("#0000FF".into()),
                    hex_end: Some("#0000FF".into()),
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: None,
                    order: None,
                },
            ],
        });
        show.timelines.push(TimelineDef {
            id: "tl_xfade".into(),
            name: "Crossfade TL".into(),
            duration_sec: 12.0,
            grid_offset_sec: 0.0,
            tempo_map: vec![TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            }],
            audio_track: None,
            loop_timeline: false,
            tracks: vec![TrackDef {
                id: "trk_1".into(),
                name: "FX".into(),
                track_type: TrackType::Effect,
                target_group: Some("all".into()),
                height_px: None,
                clips: vec![
                    ClipDef {
                        ref_block: Some("blk_red".into()),
                        start_sec: 0.0,
                        duration_sec: 4.0,
                        ..Default::default()
                    },
                    ClipDef {
                        ref_block: Some("blk_blue".into()),
                        start_sec: 4.0,
                        duration_sec: 4.0,
                        transition_in_sec: 2.0,
                        ..Default::default()
                    },
                ],
            }],
            ..Default::default()
        });

        // Verify XML round-trip preserves transition_in_sec without overlapping clips
        let xml = serialize_show_xml(&show).expect("serialize xml");
        assert!(xml.contains("transition_in_sec=\"2\""));
        let reparsed = deserialize_show_xml(&xml).expect("parse xml");
        assert!(
            (reparsed.timelines[0].tracks[0].clips[1].transition_in_sec - 2.0).abs() < 1e-4
        );

        let plan = compile_render_plan(1, &reparsed, &lib).expect("compile");
        let eval_at = |t_sec: f64| {
            let mut rt = RuntimeControl::new();
            rt.set_timeline_transport(Some("tl_xfade".into()), false, Some(t_sec), 0.0);
            let clock = ClockInput {
                t_sec,
                frame_index: 0,
            };
            evaluate_scenes_and_live_layers(&plan, &clock, &rt)
        };

        // t = 2.5s (before centered transition [3.0..5.0]): pure Red at 100% dimmer
        let (_, c_before) = eval_at(2.5);
        assert!((c_before[0].dimmer - 1.0).abs() < 1e-3);
        assert!(c_before[0].color[0] > 0.95 && c_before[0].color[2] < 0.05);

        // t = 4.0s (exact cut point, midpoint of [3.0..5.0]): 50/50 Red+Blue AND 100% dimmer (zero dip!)
        let (_, c_mid) = eval_at(4.0);
        assert!(
            (c_mid[0].dimmer - 1.0).abs() < 1e-3,
            "dimmer must hold at 1.0 across equal-brightness crossfade, got {}",
            c_mid[0].dimmer
        );
        assert!((c_mid[0].color[0] - 0.5).abs() < 0.05);
        assert!((c_mid[0].color[2] - 0.5).abs() < 0.05);

        // t = 5.5s (after centered transition [3.0..5.0]): pure Blue at 100% dimmer
        let (_, c_after) = eval_at(5.5);
        assert!((c_after[0].dimmer - 1.0).abs() < 1e-3);
        assert!(c_after[0].color[2] > 0.95 && c_after[0].color[0] < 0.05);
    }

    #[test]
    fn spatial_shader_2d_mirror_x_uses_custom_box_half_x() {
        // Build a minimal 2-cell RenderPlan with cells symmetric around the positive quarter-extent
        // of a custom box_half_x = 0.8 centered at 0.5: quarter-extent = 0.5 + 0.5 * 0.8 = 0.9.
        // Cells at x = 0.8 and x = 1.0 are equidistant (0.1) from x = 0.9.
        let mut plan = RenderPlan::default();
        plan.cell_count = 2;
        plan.cells.push(crate::state::plan::CompiledCell {
            fixture_index: 0,
            fixture_id: "fx_1".into(),
            cell_index: 0,
            pixel_key: "1".into(),
            canvas_xy: [0.8, 0.5],
        });
        plan.cells.push(crate::state::plan::CompiledCell {
            fixture_index: 0,
            fixture_id: "fx_1".into(),
            cell_index: 1,
            pixel_key: "2".into(),
            canvas_xy: [1.0, 0.5],
        });
        plan.fixtures.push(crate::state::plan::CompiledFixture {
            id: "fx_1".into(),
            name: "F1".into(),
            profile: "test".into(),
            mode: "test".into(),
            calibration: crate::show::patch::FixtureCalibration::default(),
            role: None,
            cell_start: 0,
            cell_count: 2,
            channels: Vec::new(),
            has_hardware_shutter: false,
            fixture_has_master_intensity: false,
            has_fixture_white: false,
            has_pan_tilt: false,
            has_cmy_mixing: false,
            has_optical_traits: false,
            stage_bounds: Default::default(),
            cell_has_dedicated_intensity: Vec::new(),
            cell_has_white: Vec::new(),
        });
        plan.fx_blocks.push(FxBlockDef {
            id: "fx_mirror".into(),
            name: "Mirror Box".into(),
            target_group: None,
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::SpatialShader2D {
                trait_name: "dimmer".into(),
                shader: "radial_wave".into(),
                op: "ltp".into(),
                palette_ref: None,
                inline_colors: Vec::new(),
                rate_cycles: Some(1.0),
                rate_beats: Some(4.0),
                speed_hz: None,
                spatial_freq: 1.0,
                color_width: 1.0,
                direction_deg: 0.0,
                center_x: 0.5,
                center_y: 0.5,
                box_half_x: Some(0.8),
                box_half_y: Some(0.5),
                transform: Some("mirror_x".into()),
                phase_offset: Some(0.1),
                gradient: 1.0,
                grayscale: false,
                value_stops: Vec::new(),
            }],
        });
        let scene = SceneDef {
            id: "sc_mirror".into(),
            name: "Mirror Scene".into(),
            bank: None,
            target_group: Some("all".into()),
            priority: 100,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["fx_mirror".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        plan.scenes.push(scene.clone());

        let mut rt = RuntimeControl::new();
        rt.trigger_scene(&scene, 0.0);
        let (_, cells) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
        );
        assert!(cells[0].dimmer_touched && cells[1].dimmer_touched);
        assert!(
            cells[0].dimmer > 0.01 && cells[1].dimmer > 0.01,
            "expected non-zero shader dimmer: cell[0]={}, cell[1]={}",
            cells[0].dimmer,
            cells[1].dimmer
        );
        assert!(
            (cells[0].dimmer - cells[1].dimmer).abs() < 1e-4,
            "mirror_x with custom box_half_x=0.8 must be symmetric around x=0.9: cell[0]={} vs cell[1]={}",
            cells[0].dimmer,
            cells[1].dimmer
        );
    }

    #[test]
    fn beat_clock_anchor_does_not_desync_visual_and_musical_beats_on_backward_timestamp() {
        let mut clock = BeatClockAnchor::new(120.0); // 2 beats/sec
        clock.set_bpm_phase_continuous(120.0, 10.0);
        assert!((clock.beat_at(10.0) - 20.0).abs() < 1e-9);
        assert!((clock.musical_beat_at(10.0) - 20.0).abs() < 1e-9);

        // Out-of-order / slightly earlier timestamp (e.g., negative latency offset or jitter)
        clock.set_bpm_phase_continuous(120.0, 9.95);
        assert!(
            (clock.beat_at(10.0) - clock.musical_beat_at(10.0)).abs() < 1e-9,
            "visual beat ({}) and musical beat ({}) permanently desynchronized after t_sec < t_anchor_sec",
            clock.beat_at(10.0),
            clock.musical_beat_at(10.0)
        );
    }

    #[test]
    fn autopilot_speed_multiplier_composes_without_overwriting_operator_speed_master() {
        let mut clock = BeatClockAnchor::new(128.0);
        clock.set_speed_multiplier_phase_continuous(2.0, 1.0);
        assert!((clock.effective_bpm() - 256.0).abs() < 1e-6);

        // Auto-Pilot applies 0.5x half-time: effective BPM is 128, operator speed_multiplier stays 2.0
        let b_before = clock.beat_at(2.0);
        clock.set_autopilot_speed_multiplier_phase_continuous(0.5, 2.0);
        assert!((clock.speed_multiplier - 2.0).abs() < 1e-6);
        assert!((clock.autopilot_speed_multiplier - 0.5).abs() < 1e-6);
        assert!((clock.effective_bpm() - 128.0).abs() < 1e-6);
        assert!((clock.beat_at(2.0) - b_before).abs() < 1e-9);

        // Restoring Auto-Pilot multiplier to 1.0 returns effective BPM to 256 without touching operator 2.0x
        clock.set_autopilot_speed_multiplier_phase_continuous(1.0, 3.0);
        assert!((clock.speed_multiplier - 2.0).abs() < 1e-6);
        assert!((clock.effective_bpm() - 256.0).abs() < 1e-6);
    }

    #[test]
    fn scene_stack_inline_scale_override_scales_targeted_group_without_blackout() {
        let mut plan = RenderPlan::default();
        plan.cell_count = 2;
        for i in 0..2 {
            let fid = format!("fx_{}", i + 1);
            plan.cells.push(crate::state::plan::CompiledCell {
                fixture_index: i,
                fixture_id: fid.clone(),
                cell_index: 0,
                pixel_key: "1".into(),
                canvas_xy: [0.25 + 0.5 * i as f32, 0.5],
            });
            plan.fixtures.push(crate::state::plan::CompiledFixture {
                id: fid,
                name: format!("Wash {}", i + 1),
                profile: "test".into(),
                mode: "test".into(),
                calibration: crate::show::patch::FixtureCalibration::default(),
                role: None,
                cell_start: i,
                cell_count: 1,
                channels: Vec::new(),
                has_hardware_shutter: false,
                fixture_has_master_intensity: true,
                has_fixture_white: false,
                has_pan_tilt: false,
                has_cmy_mixing: false,
                has_optical_traits: false,
                stage_bounds: Default::default(),
                cell_has_dedicated_intensity: vec![true],
                cell_has_white: vec![false],
            });
        }
        plan.groups.push(crate::state::plan::CompiledGroup {
            id: "grp_a".into(),
            name: "Group A".into(),
            order: OrderRule::Linear,
            cells: vec![(0, 0.0)],
        });
        plan.fx_blocks.push(FxBlockDef {
            id: "blk_base".into(),
            name: "Base Wash".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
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
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: None,
                    value_start: Some(0.0),
                    value_end: Some(1.0),
                    hex_start: Some("#FF0000".into()),
                    hex_end: Some("#FF0000".into()),
                    shutter_mode: None,
                    order: None,
                },
            ],
        });
        let base_scene = SceneDef {
            id: "sc_base".into(),
            name: "Base".into(),
            bank: Some("Bank 1".into()),
            target_group: Some("all".into()),
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_base".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        plan.scenes.push(base_scene);

        plan.fx_blocks.push(FxBlockDef {
            id: "blk_stack".into(),
            name: "Saved Look".into(),
            target_group: None,
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::SceneStack {
                entries: vec![SceneStackEntryDef {
                    scene_id: "sc_base".into(),
                    muted: false,
                    weight: 1.0,
                }],
                inline_overrides: vec![FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "scale".into(),
                    target_group: Some("grp_a".into()),
                    palette_ref: None,
                    value_start: Some(0.4),
                    value_end: Some(0.4),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                }],
            }],
        });
        let stack_scene = SceneDef {
            id: "sc_stack".into(),
            name: "Saved Stack".into(),
            bank: Some("Bank 1".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_stack".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        plan.scenes.push(stack_scene.clone());

        let mut rt = RuntimeControl::new();
        rt.trigger_scene(&stack_scene, 0.0);
        let (_, cells) = evaluate_scenes_and_live_layers(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
        );
        assert!(
            (cells[0].dimmer - 0.4).abs() < 1e-4,
            "grp_a cell must scale to 0.4 instead of blacking out, got {}",
            cells[0].dimmer
        );
        assert!(
            (cells[1].dimmer - 1.0).abs() < 1e-4,
            "non-grp_a cell must stay at 1.0, got {}",
            cells[1].dimmer
        );
        assert!(cells[0].color[0] > 0.9 && cells[1].color[0] > 0.9);
    }
}
