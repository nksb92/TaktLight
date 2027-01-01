use crate::show::xml::{
    AutomationCurveDef, AutomationTarget, KeyframeInterpolation, TempoPointDef,
};

/// Default cubic Bezier control points (x1, y1, x2, y2) for each easing preset.
pub fn preset_bezier_handles(interp: KeyframeInterpolation) -> ([f32; 2], [f32; 2]) {
    match interp {
        KeyframeInterpolation::Linear => ([1.0 / 3.0, 1.0 / 3.0], [2.0 / 3.0, 2.0 / 3.0]),
        KeyframeInterpolation::EaseIn => ([0.42, 0.0], [1.0, 1.0]),
        KeyframeInterpolation::EaseOut => ([0.0, 0.0], [0.58, 1.0]),
        KeyframeInterpolation::EaseInOut => ([0.42, 0.0], [0.58, 1.0]),
        KeyframeInterpolation::Bezier => ([0.33, 0.33], [0.67, 0.67]),
    }
}

#[inline]
fn cubic_bezier_coord(s: f64, p1: f64, p2: f64) -> f64 {
    let inv = 1.0 - s;
    3.0 * inv * inv * s * p1 + 3.0 * inv * s * s * p2 + s * s * s
}

#[inline]
fn cubic_bezier_deriv(s: f64, p1: f64, p2: f64) -> f64 {
    let inv = 1.0 - s;
    3.0 * inv * inv * p1 + 6.0 * inv * s * (p2 - p1) + 3.0 * s * s * (1.0 - p2)
}

/// Evaluates the Y value of a unit cubic Bezier curve from (0,0) to (1,1) with
/// control points `p1 = [x1, y1]` and `p2 = [x2, y2]` at horizontal parameter `u in [0, 1]`.
pub fn eval_unit_cubic_bezier(u: f64, p1: [f32; 2], p2: [f32; 2]) -> f64 {
    let u = u.clamp(0.0, 1.0);
    if u <= 0.0 {
        return 0.0;
    }
    if u >= 1.0 {
        return 1.0;
    }
    let x1 = (p1[0] as f64).clamp(0.0, 1.0);
    let y1 = (p1[1] as f64).clamp(-1.0, 2.0);
    let x2 = (p2[0] as f64).clamp(0.0, 1.0);
    let y2 = (p2[1] as f64).clamp(-1.0, 2.0);

    // Newton-Raphson with bracketed bisection fallback (guaranteed monotonic since x1, x2 in [0, 1]).
    let mut lo = 0.0_f64;
    let mut hi = 1.0_f64;
    let mut s = u;
    for _ in 0..8 {
        let x = cubic_bezier_coord(s, x1, x2) - u;
        if x.abs() < 1e-7 {
            return cubic_bezier_coord(s, y1, y2);
        }
        if x < 0.0 {
            lo = s;
        } else {
            hi = s;
        }
        let d = cubic_bezier_deriv(s, x1, x2);
        if d.abs() > 1e-7 {
            let next = s - x / d;
            if next > lo && next < hi {
                s = next;
                continue;
            }
        }
        s = 0.5 * (lo + hi);
    }
    for _ in 0..16 {
        let x = cubic_bezier_coord(s, x1, x2) - u;
        if x.abs() < 1e-7 {
            break;
        }
        if x < 0.0 {
            lo = s;
        } else {
            hi = s;
        }
        s = 0.5 * (lo + hi);
    }
    cubic_bezier_coord(s, y1, y2)
}

/// Evaluates an automation curve at clip-local time `t_local_sec`.
/// Keyframes are assumed sorted by `time_sec` (defensive handling if unsorted).
pub fn evaluate_automation_curve(
    curve: &AutomationCurveDef,
    t_local_sec: f64,
    default_val: f32,
) -> f32 {
    let kfs = &curve.keyframes;
    if kfs.is_empty() {
        return default_val;
    }
    if kfs.len() == 1 {
        return clamp_target_value(curve.target, kfs[0].value);
    }

    // Fast path: check if sorted; if not, fall back to sorted indices.
    let is_sorted = kfs.windows(2).all(|w| w[0].time_sec <= w[1].time_sec);
    let (k0, k1) = if is_sorted {
        if t_local_sec <= kfs[0].time_sec {
            return clamp_target_value(curve.target, kfs[0].value);
        }
        let last = kfs.len() - 1;
        if t_local_sec >= kfs[last].time_sec {
            return clamp_target_value(curve.target, kfs[last].value);
        }
        let idx = kfs.partition_point(|k| k.time_sec <= t_local_sec);
        let right = idx.min(last);
        let left = right.saturating_sub(1);
        (&kfs[left], &kfs[right])
    } else {
        let mut sorted: Vec<_> = kfs.iter().collect();
        sorted.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
        if t_local_sec <= sorted[0].time_sec {
            return clamp_target_value(curve.target, sorted[0].value);
        }
        let last = sorted.len() - 1;
        if t_local_sec >= sorted[last].time_sec {
            return clamp_target_value(curve.target, sorted[last].value);
        }
        let idx = sorted.partition_point(|k| k.time_sec <= t_local_sec);
        let right = idx.min(last);
        let left = right.saturating_sub(1);
        (sorted[left], sorted[right])
    };

    let span = k1.time_sec - k0.time_sec;
    if span <= 1e-9 {
        return clamp_target_value(curve.target, k1.value);
    }

    let u = ((t_local_sec - k0.time_sec) / span).clamp(0.0, 1.0);
    let eased = match k0.interpolation {
        KeyframeInterpolation::Linear => u,
        KeyframeInterpolation::EaseIn
        | KeyframeInterpolation::EaseOut
        | KeyframeInterpolation::EaseInOut => {
            let (p1, p2) = preset_bezier_handles(k0.interpolation);
            eval_unit_cubic_bezier(u, p1, p2)
        }
        KeyframeInterpolation::Bezier => {
            let (def_p1, def_p2) = preset_bezier_handles(KeyframeInterpolation::Bezier);
            let p1 = k0.out_handle.unwrap_or(def_p1);
            let p2 = k1.in_handle.unwrap_or(def_p2);
            eval_unit_cubic_bezier(u, p1, p2)
        }
    };

    let raw = (k0.value as f64) + ((k1.value - k0.value) as f64) * eased;
    clamp_target_value(curve.target, raw as f32)
}

#[inline]
pub fn clamp_target_value(target: AutomationTarget, val: f32) -> f32 {
    if !val.is_finite() {
        return 1.0;
    }
    match target {
        AutomationTarget::Speed => val.clamp(0.0, 8.0),
        AutomationTarget::Dimmer => val.clamp(0.0, 1.0),
    }
}

/// Precomputed cumulative integrated phase lookup table for a timeline clip with a Speed curve.
///
/// Guarantees deterministic timeline scrubbing and monotonically non-decreasing phase:
///   $\phi_t(t) = \int_0^t s(\tau)\,d\tau$
///   $\phi_b(t) = \int_0^t s(\tau)\,\frac{\text{bpm}(t_{\text{start}}+\tau)}{60}\,d\tau$
#[derive(Debug, Clone, PartialEq)]
pub struct CompiledClipPhaseLut {
    pub duration_sec: f64,
    pub dt_sec: f64,
    pub cum_time_sec: Vec<f64>,
    pub cum_beats: Vec<f64>,
}

impl CompiledClipPhaseLut {
    /// Builds a cumulative phase LUT for a clip's Speed automation curve.
    /// Samples at ~200 Hz (5 ms step), capped at 60,000 samples for very long clips.
    pub fn build(
        speed_curve: &AutomationCurveDef,
        clip_start_sec: f64,
        clip_duration_sec: f64,
        tempo_map: &[TempoPointDef],
        default_bpm: f32,
    ) -> Self {
        let dur = clip_duration_sec.max(1e-4);
        let desired_steps = (dur * 200.0).ceil() as usize;
        let steps = desired_steps.clamp(2, 60_000);
        let dt = dur / (steps as f64);

        let mut sorted_tempo: Vec<&TempoPointDef> = tempo_map.iter().collect();
        sorted_tempo.sort_by(|a, b| a.at_sec.total_cmp(&b.at_sec));
        let fallback_bpm = (default_bpm.clamp(20.0, 300.0)) as f64;

        let bpm_at = |t_abs: f64| -> f64 {
            let mut active = fallback_bpm;
            for pt in &sorted_tempo {
                if pt.at_sec <= t_abs {
                    active = (pt.bpm.clamp(20.0, 300.0)) as f64;
                } else {
                    break;
                }
            }
            active
        };

        let mut cum_time_sec = Vec::with_capacity(steps + 1);
        let mut cum_beats = Vec::with_capacity(steps + 1);
        cum_time_sec.push(0.0);
        cum_beats.push(0.0);

        let mut acc_t = 0.0_f64;
        let mut acc_b = 0.0_f64;
        let mut prev_s = evaluate_automation_curve(speed_curve, 0.0, 1.0).max(0.0) as f64;
        let mut prev_bps = bpm_at(clip_start_sec) / 60.0;

        for i in 1..=steps {
            let t_local = (i as f64) * dt;
            let cur_s = evaluate_automation_curve(speed_curve, t_local, 1.0).max(0.0) as f64;
            let cur_bps = bpm_at(clip_start_sec + t_local) / 60.0;

            // Trapezoidal rule over [t_{i-1}, t_i]
            acc_t += 0.5 * (prev_s + cur_s) * dt;
            acc_b += 0.5 * (prev_s * prev_bps + cur_s * cur_bps) * dt;

            cum_time_sec.push(acc_t);
            cum_beats.push(acc_b);

            prev_s = cur_s;
            prev_bps = cur_bps;
        }

        Self {
            duration_sec: dur,
            dt_sec: dt,
            cum_time_sec,
            cum_beats,
        }
    }

    #[inline]
    pub fn sample_time(&self, t_local_sec: f64) -> f64 {
        Self::sample_vec(
            &self.cum_time_sec,
            self.dt_sec,
            self.duration_sec,
            t_local_sec,
        )
    }

    #[inline]
    pub fn sample_beats(&self, t_local_sec: f64) -> f64 {
        Self::sample_vec(&self.cum_beats, self.dt_sec, self.duration_sec, t_local_sec)
    }

    #[inline]
    fn sample_vec(table: &[f64], dt: f64, duration_sec: f64, t_local_sec: f64) -> f64 {
        if table.is_empty() {
            return 0.0;
        }
        if t_local_sec <= 0.0 {
            return table[0];
        }
        if t_local_sec >= duration_sec {
            return *table.last().unwrap_or(&0.0);
        }
        let pos = t_local_sec / dt;
        let idx = (pos.floor() as usize).min(table.len() - 1);
        if idx + 1 >= table.len() {
            return table[idx];
        }
        let frac = (pos - (idx as f64)).clamp(0.0, 1.0);
        table[idx] + (table[idx + 1] - table[idx]) * frac
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::show::xml::AutomationKeyframeDef;

    fn make_curve(
        target: AutomationTarget,
        points: &[(f64, f32, KeyframeInterpolation)],
    ) -> AutomationCurveDef {
        AutomationCurveDef {
            target,
            keyframes: points
                .iter()
                .map(|&(time_sec, value, interpolation)| AutomationKeyframeDef {
                    time_sec,
                    value,
                    interpolation,
                    out_handle: None,
                    in_handle: None,
                })
                .collect(),
        }
    }

    #[test]
    fn constant_speed_integrates_linearly() {
        let curve = make_curve(
            AutomationTarget::Speed,
            &[
                (0.0, 2.0, KeyframeInterpolation::Linear),
                (4.0, 2.0, KeyframeInterpolation::Linear),
            ],
        );
        let lut = CompiledClipPhaseLut::build(&curve, 0.0, 4.0, &[], 120.0);
        assert!((lut.sample_time(0.0) - 0.0).abs() < 1e-6);
        assert!((lut.sample_time(2.0) - 4.0).abs() < 1e-4);
        assert!((lut.sample_time(4.0) - 8.0).abs() < 1e-4);
        // At 120 BPM (2 beats/sec), 8 effective seconds = 16 beats
        assert!((lut.sample_beats(4.0) - 16.0).abs() < 1e-3);
    }

    #[test]
    fn linear_speed_ramp_integrates_to_exact_trapezoid_area() {
        // Linear ramp from 1.0x to 3.0x over 4.0s -> area = 0.5 * (1 + 3) * 4 = 8.0
        let curve = make_curve(
            AutomationTarget::Speed,
            &[
                (0.0, 1.0, KeyframeInterpolation::Linear),
                (4.0, 3.0, KeyframeInterpolation::Linear),
            ],
        );
        let lut = CompiledClipPhaseLut::build(&curve, 0.0, 4.0, &[], 120.0);
        assert!((lut.sample_time(2.0) - 3.0).abs() < 1e-3); // 0.5*(1+2)*2 = 3.0
        assert!((lut.sample_time(4.0) - 8.0).abs() < 1e-3);
    }

    #[test]
    fn decelerating_speed_curve_is_strictly_monotonic_no_reverse_phase() {
        let curve = make_curve(
            AutomationTarget::Speed,
            &[
                (0.0, 4.0, KeyframeInterpolation::EaseOut),
                (4.0, 0.25, KeyframeInterpolation::Linear),
            ],
        );
        let lut = CompiledClipPhaseLut::build(&curve, 0.0, 4.0, &[], 120.0);
        let mut prev_t = -1.0;
        let mut prev_b = -1.0;
        for i in 0..=400 {
            let t = (i as f64) * 0.01;
            let st = lut.sample_time(t);
            let sb = lut.sample_beats(t);
            assert!(
                st >= prev_t,
                "phase time reversed at t={t}: {st} < {prev_t}"
            );
            assert!(
                sb >= prev_b,
                "phase beats reversed at t={t}: {sb} < {prev_b}"
            );
            prev_t = st;
            prev_b = sb;
        }
    }

    #[test]
    fn zero_speed_freezes_phase_without_jumping() {
        let curve = make_curve(
            AutomationTarget::Speed,
            &[
                (0.0, 1.0, KeyframeInterpolation::Linear),
                (1.0, 0.0, KeyframeInterpolation::Linear),
                (3.0, 0.0, KeyframeInterpolation::Linear),
                (4.0, 1.0, KeyframeInterpolation::Linear),
            ],
        );
        let lut = CompiledClipPhaseLut::build(&curve, 0.0, 4.0, &[], 120.0);
        let at_1 = lut.sample_time(1.0);
        let at_2 = lut.sample_time(2.0);
        let at_3 = lut.sample_time(3.0);
        assert!((at_1 - 0.5).abs() < 1e-2);
        assert!((at_2 - at_1).abs() < 1e-6);
        assert!((at_3 - at_1).abs() < 1e-6);
        assert!((lut.sample_time(4.0) - 1.0).abs() < 1e-2);
    }

    #[test]
    fn bezier_handles_and_dimmer_clamping_work() {
        let curve = AutomationCurveDef {
            target: AutomationTarget::Dimmer,
            keyframes: vec![
                AutomationKeyframeDef {
                    time_sec: 0.0,
                    value: 0.0,
                    interpolation: KeyframeInterpolation::Bezier,
                    out_handle: Some([0.2, 0.9]),
                    in_handle: None,
                },
                AutomationKeyframeDef {
                    time_sec: 2.0,
                    value: 1.0,
                    interpolation: KeyframeInterpolation::Linear,
                    out_handle: None,
                    in_handle: Some([0.8, 0.1]),
                },
            ],
        };
        assert!((evaluate_automation_curve(&curve, 0.0, 1.0) - 0.0).abs() < 1e-6);
        assert!((evaluate_automation_curve(&curve, 2.0, 1.0) - 1.0).abs() < 1e-6);
        let mid = evaluate_automation_curve(&curve, 1.0, 1.0);
        assert!((0.0..=1.0).contains(&mid));
    }
}
