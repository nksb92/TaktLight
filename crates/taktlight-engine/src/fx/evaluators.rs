use std::f32::consts::TAU;
use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::show::spatial::hash_u32;
use crate::show::ShowError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Waveform1D {
    #[default]
    Sine,
    Triangle,
    Saw,
    ReverseSaw,
    ExpDecay,
    Square,
    Pulse,
}

impl fmt::Display for Waveform1D {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Sine => write!(f, "sine"),
            Self::Triangle => write!(f, "triangle"),
            Self::Saw => write!(f, "saw"),
            Self::ReverseSaw => write!(f, "reverse_saw"),
            Self::ExpDecay => write!(f, "exp_decay"),
            Self::Square => write!(f, "square"),
            Self::Pulse => write!(f, "pulse"),
        }
    }
}

impl FromStr for Waveform1D {
    type Err = ShowError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "sine" => Ok(Self::Sine),
            "triangle" => Ok(Self::Triangle),
            "saw" => Ok(Self::Saw),
            "reverse_saw" => Ok(Self::ReverseSaw),
            "exp_decay" => Ok(Self::ExpDecay),
            "square" => Ok(Self::Square),
            "pulse" => Ok(Self::Pulse),
            other => Err(ShowError::Xml(format!("invalid 1D waveform '{other}'"))),
        }
    }
}

impl Waveform1D {
    /// Impulse waveforms (`ReverseSaw`, `ExpDecay`) stay strictly unipolar `[0..1]` even under
    /// `op == Add` so dimmer/accent kicks never dip negative.
    #[inline]
    pub fn is_impulse(self) -> bool {
        matches!(self, Self::ReverseSaw | Self::ExpDecay)
    }

    pub fn eval_unipolar(self, phi: f32, duty: Option<f32>) -> f32 {
        let p = phi.rem_euclid(1.0);
        match self {
            Self::Sine => (0.5 + 0.5 * (TAU * p).sin()).clamp(0.0, 1.0),
            Self::Triangle => (1.0 - (2.0 * p - 1.0).abs()).clamp(0.0, 1.0),
            Self::Saw => p.clamp(0.0, 1.0),
            Self::ReverseSaw => (1.0 - p).clamp(0.0, 1.0),
            Self::ExpDecay => {
                // Reuse `duty` (0.05..=0.95, default 0.30) for decay steepness; normalized so
                // p = 0.0 -> 1.0 and p = 1.0 -> exact 0.0.
                let d = duty.unwrap_or(0.30).clamp(0.05, 0.95);
                let k = (2.5 / d).clamp(1.0, 25.0);
                let e_end = (-k).exp();
                let denom = (1.0 - e_end).max(1e-6);
                (((-k * p).exp() - e_end) / denom).clamp(0.0, 1.0)
            }
            Self::Square => {
                if p < 0.5 {
                    1.0
                } else {
                    0.0
                }
            }
            Self::Pulse => {
                let d = duty.unwrap_or(0.20).clamp(0.01, 0.99);
                if p < d {
                    1.0
                } else {
                    0.0
                }
            }
        }
    }
}

#[inline]
fn temporal_phase_f64(
    b_block: f64,
    t_local: f64,
    period_beats: Option<f32>,
    speed_hz: Option<f32>,
) -> f64 {
    if let Some(hz) = speed_hz {
        if hz > 0.0 {
            return t_local * (hz as f64);
        }
    }
    b_block / (period_beats.unwrap_or(1.0).max(1e-4) as f64)
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_curve_1d_phase(
    waveform: Waveform1D,
    base_phase_cycles: f64,
    u_i: f32,
    phase_deg: f32,
    phase_spread_deg: f32,
    duty: Option<f32>,
    amplitude: f32,
    offset: f32,
    is_bipolar_add_dimmer: bool,
) -> f32 {
    let phi = (base_phase_cycles
        + (phase_deg as f64) / 360.0
        + (u_i as f64) * ((phase_spread_deg as f64) / 360.0))
        .rem_euclid(1.0) as f32;
    let w_uni = waveform.eval_unipolar(phi, duty);
    let w = if is_bipolar_add_dimmer && !waveform.is_impulse() {
        2.0 * w_uni - 1.0
    } else {
        w_uni
    };
    offset + amplitude * w
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_curve_1d_scalar(
    waveform: Waveform1D,
    b_block: f64,
    t_local: f64,
    u_i: f32,
    rate_beats: Option<f32>,
    speed_hz: Option<f32>,
    phase_spread_deg: f32,
    duty: Option<f32>,
    amplitude: f32,
    offset: f32,
    is_bipolar_add_dimmer: bool,
) -> f32 {
    let base_phase = temporal_phase_f64(b_block, t_local, rate_beats, speed_hz);
    evaluate_curve_1d_phase(
        waveform,
        base_phase,
        u_i,
        0.0,
        phase_spread_deg,
        duty,
        amplitude,
        offset,
        is_bipolar_add_dimmer,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_step_chase_phase(
    base_phase_cycles: f64,
    u_i: f32,
    cell_count: usize,
    active_ratio: Option<f32>,
    pixels_on: Option<u16>,
    one_way: bool,
    fade: f32,
    amplitude: f32,
) -> f32 {
    evaluate_step_chase_phase_ex(
        base_phase_cycles,
        u_i,
        cell_count,
        active_ratio,
        pixels_on,
        one_way,
        fade,
        None,
        None,
        amplitude,
    )
}

/// Extended `StepChase` phase evaluator supporting asymmetric `lead_fade` / `tail_fade` comet
/// trails via signed ring distance while preserving exact backward compatibility when both are `None`.
#[allow(clippy::too_many_arguments)]
pub fn evaluate_step_chase_phase_ex(
    base_phase_cycles: f64,
    u_i: f32,
    cell_count: usize,
    active_ratio: Option<f32>,
    pixels_on: Option<u16>,
    one_way: bool,
    fade: f32,
    lead_fade: Option<f32>,
    tail_fade: Option<f32>,
    amplitude: f32,
) -> f32 {
    let p = base_phase_cycles.rem_euclid(1.0) as f32;
    let signed_d = if one_way {
        let phi_chase = p;
        // Positive = ahead of head (leading edge), negative = behind head (trailing tail)
        (u_i - phi_chase + 0.5).rem_euclid(1.0) - 0.5
    } else {
        let forward = p < 0.5;
        let phi_chase = if forward { p * 2.0 } else { (1.0 - p) * 2.0 };
        if forward {
            u_i - phi_chase
        } else {
            phi_chase - u_i
        }
    };

    let ratio = if let Some(px) = pixels_on {
        if cell_count > 0 {
            ((px.max(1) as f32) / (cell_count as f32)).clamp(1e-4, 1.0)
        } else {
            1.0
        }
    } else {
        active_ratio
            .unwrap_or(1.0 / (cell_count.max(1) as f32))
            .clamp(1e-4, 1.0)
    };
    let half_w = 0.5 * ratio;
    let abs_d = signed_d.abs();

    if lead_fade.is_none() && tail_fade.is_none() {
        let ramp_w = fade.clamp(0.0, 1.0) * half_w;
        let flat_half = half_w - ramp_w;
        let window = if abs_d <= flat_half + 1e-6 {
            1.0
        } else if abs_d < half_w && ramp_w > 1e-6 {
            ((half_w - abs_d) / ramp_w).clamp(0.0, 1.0)
        } else {
            0.0
        };
        return window * amplitude;
    }

    let window = if signed_d >= 0.0 {
        let lf = lead_fade.unwrap_or(fade).clamp(0.0, 1.0);
        let ramp_w = lf * half_w;
        let flat_half = half_w - ramp_w;
        if abs_d <= flat_half + 1e-6 {
            1.0
        } else if abs_d < half_w && ramp_w > 1e-6 {
            ((half_w - abs_d) / ramp_w).clamp(0.0, 1.0)
        } else {
            0.0
        }
    } else {
        let tf = tail_fade.unwrap_or(fade).clamp(0.0, 1.0);
        // Trailing comet tail extends up to `half_w + tf * 0.5` behind the head (clamped <= 0.5)
        let tail_reach = (half_w + tf * 0.5).min(0.5);
        let ramp_w = (tail_reach - half_w * (1.0 - tf)).max(0.0);
        let flat_half = (tail_reach - ramp_w).max(0.0);
        if abs_d <= flat_half + 1e-6 {
            1.0
        } else if abs_d < tail_reach && ramp_w > 1e-6 {
            ((tail_reach - abs_d) / ramp_w).clamp(0.0, 1.0)
        } else {
            0.0
        }
    };
    window * amplitude
}

/// Deterministic random-order `StepChase` evaluator with 1-step lookback for smooth lingering
/// sparkles. Matches TypeScript (`Math.imul`) bit-for-bit.
#[allow(clippy::too_many_arguments)]
pub fn evaluate_step_chase_random_phase(
    base_phase_cycles: f64,
    cell_pos: usize,
    cell_count: usize,
    active_ratio: Option<f32>,
    pixels_on: Option<u16>,
    fade: f32,
    lead_fade: Option<f32>,
    tail_fade: Option<f32>,
    amplitude: f32,
) -> (f32, i64) {
    let total = cell_count.max(1);
    let step_float = base_phase_cycles * (total as f64);
    let step_idx = step_float.floor() as i64;
    let step_frac = (step_float - (step_idx as f64)) as f32;

    let k = if let Some(px) = pixels_on {
        (px.max(1) as usize).min(total)
    } else {
        let r = active_ratio
            .unwrap_or(1.0 / (total as f32))
            .clamp(1e-4, 1.0);
        ((r * (total as f32)).round() as usize).clamp(1, total)
    };

    let is_active_in_step = |step_s: i64, idx: usize| -> bool {
        if k >= total {
            return true;
        }
        let s_u32 = step_s as u32;
        if k == 1 {
            return (hash_u32(s_u32.wrapping_mul(0x9e37_79b1)) as usize) % total == idx;
        }
        let my_score = hash_u32(s_u32.wrapping_mul(0x9e37_79b1) ^ ((idx as u32).wrapping_add(1)));
        let mut smaller = 0usize;
        for j in 0..total {
            if j == idx {
                continue;
            }
            let sc = hash_u32(s_u32.wrapping_mul(0x9e37_79b1) ^ ((j as u32).wrapping_add(1)));
            if sc < my_score || (sc == my_score && j < idx) {
                smaller += 1;
                if smaller >= k {
                    return false;
                }
            }
        }
        true
    };

    let cur_on = is_active_in_step(step_idx, cell_pos);
    let prev_on = is_active_in_step(step_idx - 1, cell_pos);

    let lf = lead_fade.unwrap_or(fade).clamp(0.0, 1.0);
    let tf = tail_fade.unwrap_or(fade).clamp(0.0, 1.0);

    let cur_val = if cur_on {
        if lf > 1e-4 && !prev_on {
            (step_frac / lf).clamp(0.0, 1.0)
        } else {
            1.0
        }
    } else {
        0.0
    };

    let prev_val = if prev_on && !cur_on {
        if tf > 1e-4 {
            (1.0 - step_frac / tf).clamp(0.0, 1.0)
        } else {
            0.0
        }
    } else {
        0.0
    };

    (cur_val.max(prev_val) * amplitude, step_idx)
}

/// Snaps software strobe frequencies `> 11.0 Hz` to clean integer frame divisors of the 44 Hz
/// engine loop (`14.6667 Hz` = 3 frames, `22.0 Hz` = 2 frames). Frequencies `<= 11.0 Hz` pass
/// through unchanged (clamped to `>= 0.25 Hz`).
#[inline]
pub fn snap_software_strobe_hz(hz: f32) -> f32 {
    if !hz.is_finite() {
        return 8.0;
    }
    let clamped = hz.clamp(0.25, 22.0);
    if clamped <= 11.0 {
        clamped
    } else {
        let period_frames = (44.0 / clamped).round().clamp(2.0, 4.0);
        44.0 / period_frames
    }
}

/// Evaluates whether a dedicated software `Strobe` FX is currently in its flash-ON window for
/// fixture index `fx_pos`. Supports `"sync"` and `"async_random"` modes.
pub fn evaluate_strobe_software_on(
    t_local: f64,
    b_block: f64,
    rate_hz: Option<f32>,
    rate_beats: Option<f32>,
    duty: f32,
    async_random: bool,
    fx_pos: usize,
) -> bool {
    let eff_duty = duty.clamp(0.05, 0.95);
    let phase = if let Some(hz) = rate_hz {
        let snapped = snap_software_strobe_hz(hz);
        if snapped > 11.0 {
            let period_frames = (44.0 / snapped).round().clamp(2.0, 4.0) as i64;
            let frame_idx = (t_local * 44.0).floor() as i64;
            if async_random {
                let cycle = frame_idx.div_euclid(period_frames);
                let h = hash_u32(
                    (cycle as u32).wrapping_mul(0x9e37_79b1) ^ ((fx_pos as u32).wrapping_add(7)),
                );
                let offset = (h as i64).rem_euclid(period_frames);
                let on_frames =
                    ((eff_duty * period_frames as f32).round() as i64).clamp(1, period_frames - 1);
                let local_f = (frame_idx + offset).rem_euclid(period_frames);
                return local_f < on_frames && ((h >> 8) & 1) == 0;
            }
            let on_frames =
                ((eff_duty * period_frames as f32).round() as i64).clamp(1, period_frames - 1);
            return frame_idx.rem_euclid(period_frames) < on_frames;
        }
        t_local * (snapped as f64)
    } else {
        b_block / (rate_beats.unwrap_or(0.5).max(0.0625) as f64)
    };

    if async_random {
        // Offset each fixture's strobe cycle deterministically and fire with 50%+ density
        let seed_phase = (hash_u32((fx_pos as u32).wrapping_add(1).wrapping_mul(0x45d9_f3b))
            as f64)
            / (u32::MAX as f64);
        let shifted = phase + seed_phase;
        let cycle = shifted.floor() as i64;
        let frac = (shifted - (cycle as f64)) as f32;
        let fire_hash =
            hash_u32((cycle as u32).wrapping_mul(0x9e37_79b1) ^ ((fx_pos as u32).wrapping_add(19)));
        let fires = (fire_hash % 100) < 65;
        fires && frac < eff_duty
    } else {
        (phase.rem_euclid(1.0) as f32) < eff_duty
    }
}

/// Interpolates 3-band timeline peaks (`low`, `mid`, `high`) smoothly into 24 log-spaced bands
/// for `AudioMeter` Spectrum mode when timeline audio plays without live mic/loopback capture.
pub fn synthesize_24_bands_from_3_band(low: f32, mid: f32, high: f32) -> [f32; 24] {
    let mut out = [0.0f32; 24];
    for (i, slot) in out.iter_mut().enumerate() {
        let x = i as f32;
        let w_low = (-(x - 3.0).powi(2) / 18.0).exp();
        let w_mid = (-(x - 11.5).powi(2) / 22.0).exp();
        let w_high = (-(x - 19.5).powi(2) / 18.0).exp();
        let w_sum = (w_low + w_mid + w_high).max(1e-5);
        *slot = ((low * w_low + mid * w_mid + high * w_high) / w_sum).clamp(0.0, 1.0);
    }
    out
}

/// Max-Pools adjacent FFT bins from `bands[24]` for cell `u` when `cell_count < 24` so narrow
/// frequency peaks are never missed on short bars.
pub fn sample_spectrum_band_max_pool(bands: &[f32; 24], u: f32, cell_count: usize) -> f32 {
    let n = cell_count.max(1);
    let u_clamped = u.clamp(0.0, 1.0);
    if n >= 24 {
        let idx = ((u_clamped * 23.0).round() as usize).min(23);
        return bands[idx].clamp(0.0, 1.0);
    }
    let bin_span = 24.0 / (n as f32);
    let center_cell = (u_clamped * ((n - 1) as f32)).round() as usize;
    let start = ((center_cell as f32) * bin_span).floor() as usize;
    let end = ((((center_cell + 1) as f32) * bin_span).ceil() as usize)
        .max(start + 1)
        .min(24);
    let mut peak = 0.0f32;
    for b in bands.iter().take(end).skip(start.min(23)) {
        peak = peak.max(*b);
    }
    peak.clamp(0.0, 1.0)
}

/// Evaluates a `StepPhaser` phase coordinate into `(step_idx, next_idx, blend)` using per-step
/// relative `width`, `hold` flat region, and `transition` (`snap` | `linear` | `smooth`).
pub fn evaluate_step_phaser_position(
    base_phase_cycles: f64,
    u_i: f32,
    phase_deg: f32,
    phase_spread_deg: f32,
    widths_holds_transitions: &[(f32, f32, &str)],
) -> Option<(usize, usize, f32)> {
    let n = widths_holds_transitions.len();
    if n == 0 {
        return None;
    }
    if n == 1 {
        return Some((0, 0, 0.0));
    }
    let total_w: f32 = widths_holds_transitions
        .iter()
        .map(|(w, _, _)| w.max(0.05))
        .sum();
    let phi = (base_phase_cycles
        + (phase_deg as f64) / 360.0
        + (u_i as f64) * ((phase_spread_deg as f64) / 360.0))
        .rem_euclid(1.0) as f32;
    let target_w = phi * total_w;
    let mut acc = 0.0f32;
    let mut idx = n - 1;
    let mut local_f = 0.0f32;
    for (i, (w, _, _)) in widths_holds_transitions.iter().enumerate() {
        let sw = w.max(0.05);
        if target_w < acc + sw || i == n - 1 {
            idx = i;
            local_f = ((target_w - acc) / sw).clamp(0.0, 1.0);
            break;
        }
        acc += sw;
    }
    let next_idx = (idx + 1) % n;
    let (_, hold, trans) = widths_holds_transitions[idx];
    let h = hold.clamp(0.0, 0.95);
    let blend = if trans.eq_ignore_ascii_case("snap") || local_f <= h {
        0.0
    } else {
        let raw = ((local_f - h) / (1.0 - h).max(1e-4)).clamp(0.0, 1.0);
        if trans.eq_ignore_ascii_case("linear") {
            raw
        } else {
            // Smooth sine ease-in-out
            (0.5 - 0.5 * (std::f32::consts::PI * raw).cos()).clamp(0.0, 1.0)
        }
    };
    Some((idx, next_idx, blend))
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_step_chase_scalar(
    b_block: f64,
    t_local: f64,
    u_i: f32,
    cell_count: usize,
    step_beats: Option<f32>,
    speed_hz: Option<f32>,
    active_ratio: Option<f32>,
    fade: f32,
    amplitude: f32,
) -> f32 {
    let base_phase = temporal_phase_f64(b_block, t_local, step_beats, speed_hz);
    evaluate_step_chase_phase(
        base_phase,
        u_i,
        cell_count,
        active_ratio,
        None,
        true,
        fade,
        amplitude,
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Shader2DKind {
    #[default]
    LinearSweep,
    RadialWave,
    Pinwheel,
    Plasma,
}

impl fmt::Display for Shader2DKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::LinearSweep => write!(f, "linear_sweep"),
            Self::RadialWave => write!(f, "radial_wave"),
            Self::Pinwheel => write!(f, "pinwheel"),
            Self::Plasma => write!(f, "plasma"),
        }
    }
}

impl FromStr for Shader2DKind {
    type Err = ShowError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "linear_sweep" => Ok(Self::LinearSweep),
            "radial_wave" => Ok(Self::RadialWave),
            "pinwheel" => Ok(Self::Pinwheel),
            "plasma" => Ok(Self::Plasma),
            other => Err(ShowError::Xml(format!("invalid 2D shader '{other}'"))),
        }
    }
}

/// Convert `spatial_freq` to the normalized gizmo half-extent (`0.08..=2.0`).
pub fn spatial_freq_to_box_half_norm(spatial_freq: f32) -> f32 {
    let pattern_scale = (1.0f32 / spatial_freq.max(0.05)).clamp(0.25, 10.0);
    (0.2 * pattern_scale).clamp(0.08, 2.0)
}

/// Resolve independent `(box_half_x, box_half_y)` gizmo bounds, falling back to `spatial_freq`.
/// Only enforces a lower bound (`0.05`) and finite-value guard so wide rigs exceeding 4.0 units
/// can stretch the 2D shader gizmo without hitting a hard upper cap.
pub fn resolve_gizmo_half_extents(
    spatial_freq: f32,
    box_half_x: Option<f32>,
    box_half_y: Option<f32>,
) -> (f32, f32) {
    let fallback = spatial_freq_to_box_half_norm(spatial_freq);
    let sanitize = |v: Option<f32>| -> f32 {
        match v {
            Some(x) if x.is_finite() => x.max(0.05),
            _ => fallback.max(0.05),
        }
    };
    (sanitize(box_half_x), sanitize(box_half_y))
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_spatial_shader_2d_phase(
    shader: Shader2DKind,
    norm_xy: [f32; 2],
    base_phase_cycles: f64,
    spatial_freq: f32,
    color_width: f32,
    direction_deg: f32,
    center_x: f32,
    center_y: f32,
    transform: Option<&str>,
) -> f32 {
    evaluate_spatial_shader_2d_phase_with_bounds(
        shader,
        norm_xy,
        base_phase_cycles,
        spatial_freq,
        color_width,
        direction_deg,
        center_x,
        center_y,
        transform,
        None,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_spatial_shader_2d_phase_with_bounds(
    shader: Shader2DKind,
    norm_xy: [f32; 2],
    base_phase_cycles: f64,
    spatial_freq: f32,
    color_width: f32,
    direction_deg: f32,
    center_x: f32,
    center_y: f32,
    transform: Option<&str>,
    box_half_x: Option<f32>,
    box_half_y: Option<f32>,
) -> f32 {
    let (resolved_hx, resolved_hy) =
        resolve_gizmo_half_extents(spatial_freq, box_half_x, box_half_y);
    let mut dx = norm_xy[0] - center_x;
    let mut dy = norm_xy[1] - center_y;
    match transform {
        Some("mirror_x") => dx = dx.abs() - 0.5 * resolved_hx,
        Some("mirror_y") => dy = dy.abs() - 0.5 * resolved_hy,
        Some("invert") => {
            dx = -dx;
            dy = -dy;
        }
        _ => {}
    }
    let phi = base_phase_cycles.rem_euclid(1.0) as f32;
    let k = spatial_freq / color_width.clamp(0.1, 4.0);
    let theta = direction_deg.to_radians();

    let s = match shader {
        Shader2DKind::LinearSweep => {
            (k * (dx * theta.cos() + dy * theta.sin()) - phi).rem_euclid(1.0)
        }
        Shader2DKind::RadialWave => {
            let base = 0.5 + 0.5 * (TAU * (k * (dx * dx + dy * dy).sqrt() - phi)).sin();
            if transform == Some("invert") {
                1.0 - base
            } else {
                base
            }
        }
        Shader2DKind::Pinwheel => ((dy.atan2(dx) / TAU) * k.round().max(1.0) - phi).rem_euclid(1.0),
        Shader2DKind::Plasma => {
            0.5 + 0.25 * ((TAU * (k * dx + phi)).sin() + (TAU * (k * dy - phi)).sin())
        }
    };
    s.clamp(0.0, 1.0)
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_spatial_shader_2d(
    shader: Shader2DKind,
    canvas_xy: [f32; 2],
    b_block: f64,
    t_local: f64,
    rate_beats: Option<f32>,
    speed_hz: Option<f32>,
    spatial_freq: f32,
    direction_deg: f32,
    center_x: f32,
    center_y: f32,
) -> f32 {
    let base_phase = temporal_phase_f64(b_block, t_local, rate_beats, speed_hz);
    evaluate_spatial_shader_2d_phase(
        shader,
        canvas_xy,
        base_phase,
        spatial_freq,
        1.0,
        direction_deg,
        center_x,
        center_y,
        None,
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MotionShape2D {
    #[default]
    Circle,
    Figure8,
    Lissajous,
}

impl fmt::Display for MotionShape2D {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Circle => write!(f, "circle"),
            Self::Figure8 => write!(f, "figure8"),
            Self::Lissajous => write!(f, "lissajous"),
        }
    }
}

impl FromStr for MotionShape2D {
    type Err = ShowError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "circle" => Ok(Self::Circle),
            "figure8" | "figure_8" | "figure-8" | "eight" => Ok(Self::Figure8),
            "lissajous" => Ok(Self::Lissajous),
            other => Err(ShowError::Xml(format!("invalid 2D motion shape '{other}'"))),
        }
    }
}

/// Evaluates a 2D Pan/Tilt motion oscillator (`Circle`, `Figure8`, `Lissajous`) with `f64`
/// phase accumulation before modulo `1.0` wrapping and per-fixture `phase_spread_deg` fanout.
#[allow(clippy::too_many_arguments)]
pub fn evaluate_motion_2d_phase(
    shape: MotionShape2D,
    base_phase_cycles: f64,
    u_i: f32,
    phase_deg: f32,
    phase_spread_deg: f32,
    center_pan: f32,
    center_tilt: f32,
    pan_amplitude: f32,
    tilt_amplitude: f32,
    lissajous_ratio_x: f32,
    lissajous_ratio_y: f32,
    lissajous_phase_deg: f32,
) -> (f32, f32) {
    let phi = (base_phase_cycles
        + (phase_deg as f64) / 360.0
        + (u_i as f64) * ((phase_spread_deg as f64) / 360.0))
        .rem_euclid(1.0) as f32;
    let angle = TAU * phi;

    let (dx, dy) = match shape {
        MotionShape2D::Circle => (angle.cos(), angle.sin()),
        MotionShape2D::Figure8 => (angle.sin(), (2.0 * angle).sin()),
        MotionShape2D::Lissajous => {
            let rx = lissajous_ratio_x.clamp(1.0, 8.0);
            let ry = lissajous_ratio_y.clamp(1.0, 8.0);
            let delta = lissajous_phase_deg.to_radians();
            ((rx * angle + delta).sin(), (ry * angle).sin())
        }
    };

    let pan = (center_pan + pan_amplitude.clamp(0.0, 0.5) * dx).clamp(0.0, 1.0);
    let tilt = (center_tilt + tilt_amplitude.clamp(0.0, 0.5) * dy).clamp(0.0, 1.0);
    (pan, tilt)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_1d_waveforms_match_exact_phases_and_bipolar_conversion() {
        // Sine: 0 -> 0.5, 0.25 -> 1.0, 0.5 -> 0.5, 0.75 -> 0.0
        assert!((Waveform1D::Sine.eval_unipolar(0.0, None) - 0.5).abs() < 1e-5);
        assert!((Waveform1D::Sine.eval_unipolar(0.25, None) - 1.0).abs() < 1e-5);
        assert!((Waveform1D::Sine.eval_unipolar(0.5, None) - 0.5).abs() < 1e-5);
        assert!((Waveform1D::Sine.eval_unipolar(0.75, None) - 0.0).abs() < 1e-5);

        // Triangle: 0 -> 0.0, 0.25 -> 0.5, 0.5 -> 1.0, 0.75 -> 0.5
        assert!((Waveform1D::Triangle.eval_unipolar(0.0, None) - 0.0).abs() < 1e-5);
        assert!((Waveform1D::Triangle.eval_unipolar(0.25, None) - 0.5).abs() < 1e-5);
        assert!((Waveform1D::Triangle.eval_unipolar(0.5, None) - 1.0).abs() < 1e-5);
        assert!((Waveform1D::Triangle.eval_unipolar(0.75, None) - 0.5).abs() < 1e-5);

        // Saw
        assert!((Waveform1D::Saw.eval_unipolar(0.0, None) - 0.0).abs() < 1e-5);
        assert!((Waveform1D::Saw.eval_unipolar(0.75, None) - 0.75).abs() < 1e-5);

        // Square & Pulse (duty 0.20)
        assert_eq!(Waveform1D::Square.eval_unipolar(0.49, None), 1.0);
        assert_eq!(Waveform1D::Square.eval_unipolar(0.50, None), 0.0);
        assert_eq!(Waveform1D::Pulse.eval_unipolar(0.19, Some(0.2)), 1.0);
        assert_eq!(Waveform1D::Pulse.eval_unipolar(0.20, Some(0.2)), 0.0);

        // Bipolar conversion: Sine at 0.25 -> 1.0 -> +1.0, at 0.75 -> 0.0 -> -1.0
        let bi_peak = evaluate_curve_1d_scalar(
            Waveform1D::Sine,
            0.25,
            0.0,
            0.0,
            Some(1.0),
            None,
            0.0,
            None,
            0.4,
            0.0,
            true,
        );
        let bi_trough = evaluate_curve_1d_scalar(
            Waveform1D::Sine,
            0.75,
            0.0,
            0.0,
            Some(1.0),
            None,
            0.0,
            None,
            0.4,
            0.0,
            true,
        );
        assert!((bi_peak - 0.4).abs() < 1e-5);
        assert!((bi_trough + 0.4).abs() < 1e-5);
    }

    #[test]
    fn curve_1d_maintains_f64_phase_precision_after_24_hours_and_distributes_phase_spread() {
        // After 24h (86400s) at 1 Hz, phase stays sharp without f32 catastrophic cancellation
        let v_at_quarter_after_24h = evaluate_curve_1d_scalar(
            Waveform1D::Sine,
            0.0,
            86_400.25,
            0.0,
            None,
            Some(1.0),
            0.0,
            None,
            1.0,
            0.0,
            false,
        );
        assert!(
            (v_at_quarter_after_24h - 1.0).abs() < 1e-4,
            "expected sine peak after 24h, got {v_at_quarter_after_24h}"
        );

        // 180 deg phase spread shifts u_i = 0.5 by +0.25 cycle: sine(0 + 0.25) = 1.0
        let v_spread = evaluate_curve_1d_scalar(
            Waveform1D::Sine,
            0.0,
            0.0,
            0.5,
            Some(1.0),
            None,
            180.0,
            None,
            1.0,
            0.0,
            false,
        );
        assert!((v_spread - 1.0).abs() < 1e-5);
    }

    #[test]
    fn step_chase_trapezoid_window_evaluates_flat_top_and_fade_ramps() {
        // phi_chase = 0.5, active_ratio = 0.4 (half_w = 0.2), fade = 0.5 (ramp_w = 0.1, flat_half = 0.1)
        let center =
            evaluate_step_chase_scalar(0.5, 0.0, 0.5, 8, Some(1.0), None, Some(0.4), 0.5, 1.0);
        let flat_edge =
            evaluate_step_chase_scalar(0.5, 0.0, 0.6, 8, Some(1.0), None, Some(0.4), 0.5, 1.0);
        let mid_ramp =
            evaluate_step_chase_scalar(0.5, 0.0, 0.65, 8, Some(1.0), None, Some(0.4), 0.5, 1.0);
        let outside =
            evaluate_step_chase_scalar(0.5, 0.0, 0.75, 8, Some(1.0), None, Some(0.4), 0.5, 1.0);

        assert!((center - 1.0).abs() < 1e-5);
        assert!((flat_edge - 1.0).abs() < 1e-5);
        assert!((mid_ramp - 0.5).abs() < 1e-5);
        assert!(outside.abs() < 1e-5);

        // Circular wrap-around at phi_chase = 0.0 and u_i = 0.95 -> distance 0.05 (inside flat_half 0.1)
        let wrapped =
            evaluate_step_chase_scalar(0.0, 0.0, 0.95, 8, Some(1.0), None, Some(0.4), 0.5, 0.8);
        assert!((wrapped - 0.8).abs() < 1e-5);
    }

    #[test]
    fn spatial_shader_2d_evaluates_all_four_closed_form_shaders_in_unit_interval() {
        for kind in [
            Shader2DKind::LinearSweep,
            Shader2DKind::RadialWave,
            Shader2DKind::Pinwheel,
            Shader2DKind::Plasma,
        ] {
            for xy in [[0.0, 0.0], [0.5, 0.5], [0.85, 0.25], [1.0, 1.0]] {
                let s = evaluate_spatial_shader_2d(
                    kind,
                    xy,
                    0.75,
                    0.3,
                    Some(2.0),
                    None,
                    1.5,
                    45.0,
                    0.5,
                    0.5,
                );
                assert!(
                    (0.0..=1.0).contains(&s),
                    "shader {kind} returned out-of-range {s} at {xy:?}"
                );
            }
        }
    }

    #[test]
    fn motion_2d_evaluates_circle_figure8_lissajous_with_spread_and_24h_precision() {
        // Circle at phase 0.0 -> (center_pan + amp, center_tilt)
        let (p0, t0) = evaluate_motion_2d_phase(
            MotionShape2D::Circle,
            0.0,
            0.0,
            0.0,
            180.0,
            0.5,
            0.5,
            0.25,
            0.25,
            1.0,
            2.0,
            90.0,
        );
        assert!((p0 - 0.75).abs() < 1e-5 && (t0 - 0.5).abs() < 1e-5);

        // Spread 180deg at u=1.0 -> opposite side of circle (0.25, 0.5)
        let (p_opp, t_opp) = evaluate_motion_2d_phase(
            MotionShape2D::Circle,
            0.0,
            1.0,
            0.0,
            180.0,
            0.5,
            0.5,
            0.25,
            0.25,
            1.0,
            2.0,
            90.0,
        );
        assert!((p_opp - 0.25).abs() < 1e-5 && (t_opp - 0.5).abs() < 1e-5);

        // 24-hour f64 phase precision check
        let (p_24h, t_24h) = evaluate_motion_2d_phase(
            MotionShape2D::Circle,
            86_400.25,
            0.0,
            0.0,
            0.0,
            0.5,
            0.5,
            0.25,
            0.25,
            1.0,
            2.0,
            90.0,
        );
        assert!((p_24h - 0.5).abs() < 1e-4 && (t_24h - 0.75).abs() < 1e-4);

        // Figure-8 and Lissajous stay bounded in [0, 1]
        for shape in [MotionShape2D::Figure8, MotionShape2D::Lissajous] {
            for step in 0..16 {
                let (p, t) = evaluate_motion_2d_phase(
                    shape,
                    step as f64 / 16.0,
                    0.5,
                    0.0,
                    90.0,
                    0.5,
                    0.5,
                    0.4,
                    0.4,
                    3.0,
                    2.0,
                    90.0,
                );
                assert!((0.0..=1.0).contains(&p) && (0.0..=1.0).contains(&t));
            }
        }
    }

    #[test]
    fn resolve_gizmo_half_extents_allows_wide_rigs_above_2_0_and_guards_non_finite() {
        let (hx, hy) = resolve_gizmo_half_extents(1.0, Some(5.25), Some(3.75));
        assert!((hx - 5.25).abs() < 1e-6);
        assert!((hy - 3.75).abs() < 1e-6);

        let (min_x, min_y) = resolve_gizmo_half_extents(1.0, Some(0.01), Some(-2.0));
        assert!((min_x - 0.05).abs() < 1e-6);
        assert!((min_y - 0.05).abs() < 1e-6);

        let fallback = spatial_freq_to_box_half_norm(1.0);
        let (nan_x, inf_y) = resolve_gizmo_half_extents(1.0, Some(f32::NAN), Some(f32::INFINITY));
        assert!((nan_x - fallback).abs() < 1e-6);
        assert!((inf_y - fallback).abs() < 1e-6);
    }

    #[test]
    fn impulse_waveforms_reverse_saw_and_exp_decay_stay_unipolar_on_add() {
        // ReverseSaw: 1.0 at p=0.0, 0.5 at p=0.5, approaches 0.0 near p=1.0
        assert!((Waveform1D::ReverseSaw.eval_unipolar(0.0, None) - 1.0).abs() < 1e-6);
        assert!((Waveform1D::ReverseSaw.eval_unipolar(0.5, None) - 0.5).abs() < 1e-6);
        assert!(Waveform1D::ReverseSaw.eval_unipolar(0.999, None) < 0.01);

        // ExpDecay: 1.0 at p=0.0, strictly decreasing, exact 0.0 at p=0.999999..1.0
        let e0 = Waveform1D::ExpDecay.eval_unipolar(0.0, Some(0.25));
        let e_mid = Waveform1D::ExpDecay.eval_unipolar(0.5, Some(0.25));
        let e_end = Waveform1D::ExpDecay.eval_unipolar(0.999999, Some(0.25));
        assert!((e0 - 1.0).abs() < 1e-6);
        assert!(e_mid > 0.0 && e_mid < 0.1);
        assert!(e_end < 1e-4);

        // Even when is_bipolar_add_dimmer = true (op == Add), impulse waveforms stay [0..+amp]
        for wf in [Waveform1D::ReverseSaw, Waveform1D::ExpDecay] {
            for step in 0..16 {
                let val = evaluate_curve_1d_phase(
                    wf,
                    step as f64 / 16.0,
                    0.0,
                    0.0,
                    0.0,
                    Some(0.3),
                    0.8,
                    0.0,
                    true,
                );
                assert!(
                    val >= 0.0 && val <= 0.8001,
                    "{wf} went out of [0..0.8]: {val}"
                );
            }
        }
    }

    #[test]
    fn step_chase_asymmetric_comet_and_random_order_lookback() {
        // Hard leading edge (lead_fade = 0.0), long trailing comet tail (tail_fade = 0.8)
        // Head at phi = 0.5: ahead (u = 0.65) is 0, behind (u = 0.35) has lingering tail > 0
        let ahead = evaluate_step_chase_phase_ex(
            0.5,
            0.65,
            10,
            None,
            Some(1),
            true,
            0.0,
            Some(0.0),
            Some(0.8),
            1.0,
        );
        let behind = evaluate_step_chase_phase_ex(
            0.5,
            0.35,
            10,
            None,
            Some(1),
            true,
            0.0,
            Some(0.0),
            Some(0.8),
            1.0,
        );
        assert_eq!(ahead, 0.0);
        assert!(
            behind > 0.2,
            "comet tail behind head should glow, got {behind}"
        );

        // Random order selects exactly k=2 cells per step deterministically and supports 1-step lookback
        let mut active_step0 = 0usize;
        for i in 0..8 {
            let (v, s) = evaluate_step_chase_random_phase(
                0.05 / 8.0,
                i,
                8,
                None,
                Some(2),
                0.0,
                Some(0.0),
                Some(0.0),
                1.0,
            );
            assert_eq!(s, 0);
            if v > 0.5 {
                active_step0 += 1;
            }
        }
        assert_eq!(active_step0, 2);
    }

    #[test]
    fn software_strobe_snaps_high_hz_to_44hz_divisors_and_supports_async_random() {
        assert!((snap_software_strobe_hz(8.0) - 8.0).abs() < 1e-6);
        assert!((snap_software_strobe_hz(11.0) - 11.0).abs() < 1e-6);
        // 15 Hz snaps to 3-frame divisor (44/3 = 14.6667 Hz)
        assert!((snap_software_strobe_hz(15.0) - (44.0 / 3.0)).abs() < 1e-4);
        // 22 Hz snaps to 2-frame Nyquist divisor (22.0 Hz)
        assert!((snap_software_strobe_hz(22.0) - 22.0).abs() < 1e-4);

        // Sync 22 Hz alternates ON / OFF every 44 Hz frame
        let f0 = evaluate_strobe_software_on(0.0, 0.0, Some(22.0), None, 0.5, false, 0);
        let f1 =
            evaluate_strobe_software_on(1.0 / 44.0 + 1e-4, 0.0, Some(22.0), None, 0.5, false, 0);
        assert_ne!(f0, f1);

        // Async random produces fixture-dependent deterministic firing
        let mut any_diff = false;
        for step in 0..20 {
            let t = step as f64 * 0.07;
            let a = evaluate_strobe_software_on(t, 0.0, Some(6.0), None, 0.35, true, 0);
            let b = evaluate_strobe_software_on(t, 0.0, Some(6.0), None, 0.35, true, 1);
            if a != b {
                any_diff = true;
                break;
            }
        }
        assert!(
            any_diff,
            "async_random strobe should differentiate fixtures"
        );
    }

    #[test]
    fn audio_meter_3band_synthesis_and_max_pool_preserve_narrow_peaks() {
        let bands = synthesize_24_bands_from_3_band(1.0, 0.2, 0.0);
        assert!(bands[3] > 0.85);
        assert!(bands[20] < 0.25);

        // Max-pool picks up a narrow single-bin spike even on a 4-cell bar
        let mut spike = [0.0f32; 24];
        spike[2] = 0.95;
        let pooled = sample_spectrum_band_max_pool(&spike, 0.0, 4);
        assert!((pooled - 0.95).abs() < 1e-5);
    }

    #[test]
    fn step_phaser_position_respects_width_hold_and_transitions() {
        let steps = [(1.0f32, 0.5f32, "linear"), (1.0f32, 0.0f32, "snap")];
        // At phi = 0.125 (25% into step 0, which has hold=0.5): blend == 0.0
        let (i0, j0, b0) = evaluate_step_phaser_position(0.125, 0.0, 0.0, 0.0, &steps).unwrap();
        assert_eq!((i0, j0), (0, 1));
        assert_eq!(b0, 0.0);

        // At phi = 0.375 (75% into step 0, halfway past hold=0.5): blend == 0.5
        let (i1, j1, b1) = evaluate_step_phaser_position(0.375, 0.0, 0.0, 0.0, &steps).unwrap();
        assert_eq!((i1, j1), (0, 1));
        assert!((b1 - 0.5).abs() < 1e-5);

        // Step 1 uses "snap", so even at phi = 0.90 blend stays 0.0
        let (i2, j2, b2) = evaluate_step_phaser_position(0.90, 0.0, 0.0, 0.0, &steps).unwrap();
        assert_eq!((i2, j2), (1, 0));
        assert_eq!(b2, 0.0);
    }
}
