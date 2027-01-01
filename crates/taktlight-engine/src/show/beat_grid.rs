use super::xml::{TempoPointDef, TimelineDef};

/// Returns the sorted tempo points as `(at_sec, clamped_bpm)`.
fn sorted_tempo_points(tempo_map: &[TempoPointDef]) -> Vec<(f64, f64)> {
    let mut pts: Vec<(f64, f64)> = tempo_map
        .iter()
        .map(|p| (p.at_sec, (p.bpm.clamp(20.0, 300.0)) as f64))
        .collect();
    pts.sort_by(|a, b| a.0.total_cmp(&b.0));
    pts
}

fn bpm_at_time(points: &[(f64, f64)], fallback_bpm: f64, t: f64) -> f64 {
    let mut active = fallback_bpm;
    for &(at_sec, bpm) in points {
        if at_sec <= t {
            active = bpm;
        } else {
            break;
        }
    }
    active
}

/// Signed integral of tempo map from `t0` to `t1` in beats.
fn integrate_signed_beats(points: &[(f64, f64)], fallback_bpm: f64, t0: f64, t1: f64) -> f64 {
    if (t1 - t0).abs() <= 1e-15 {
        return 0.0;
    }
    if t1 < t0 {
        return -integrate_signed_beats(points, fallback_bpm, t1, t0);
    }
    if points.is_empty() {
        return (t1 - t0) * fallback_bpm / 60.0;
    }
    let mut cur = t0;
    let mut beats = 0.0f64;
    for &(at_sec, _) in points {
        if at_sec > cur && at_sec < t1 {
            beats += (at_sec - cur) * bpm_at_time(points, fallback_bpm, cur) / 60.0;
            cur = at_sec;
        }
    }
    if t1 > cur {
        beats += (t1 - cur) * bpm_at_time(points, fallback_bpm, cur) / 60.0;
    }
    beats
}

/// Beat count elapsed at timeline second `t_sec` (negative before `grid_offset_sec`).
pub fn beat_at_time(
    tempo_map: &[TempoPointDef],
    show_bpm: f32,
    grid_offset_sec: f64,
    t_sec: f64,
) -> f64 {
    let fallback_bpm = (show_bpm.clamp(20.0, 300.0)) as f64;
    let points = sorted_tempo_points(tempo_map);
    integrate_signed_beats(&points, fallback_bpm, grid_offset_sec, t_sec)
}

/// Inverse of `beat_at_time`: timeline second at which `beats` beats have elapsed since `grid_offset_sec`.
pub fn time_at_beat(
    tempo_map: &[TempoPointDef],
    show_bpm: f32,
    grid_offset_sec: f64,
    beats: f64,
) -> f64 {
    let fallback_bpm = (show_bpm.clamp(20.0, 300.0)) as f64;
    let points = sorted_tempo_points(tempo_map);
    if points.is_empty() {
        return grid_offset_sec + beats * 60.0 / fallback_bpm;
    }
    if beats.abs() <= 1e-15 {
        return grid_offset_sec;
    }

    if beats > 0.0 {
        let mut cur_t = grid_offset_sec;
        let mut remaining = beats;
        for &(at_sec, _) in &points {
            if at_sec <= cur_t {
                continue;
            }
            let bpm = bpm_at_time(&points, fallback_bpm, cur_t);
            let seg_beats = (at_sec - cur_t) * bpm / 60.0;
            if remaining <= seg_beats + 1e-12 {
                return cur_t + remaining * 60.0 / bpm;
            }
            remaining -= seg_beats;
            cur_t = at_sec;
        }
        let bpm = bpm_at_time(&points, fallback_bpm, cur_t);
        cur_t + remaining * 60.0 / bpm
    } else {
        // Walk backwards from grid_offset_sec
        let mut cur_t = grid_offset_sec;
        let mut remaining = -beats;
        for &(at_sec, _) in points.iter().rev() {
            if at_sec >= cur_t {
                continue;
            }
            // On [at_sec, cur_t), tempo is bpm_at_time(at_sec)
            let bpm = bpm_at_time(&points, fallback_bpm, at_sec);
            let seg_beats = (cur_t - at_sec) * bpm / 60.0;
            if remaining <= seg_beats + 1e-12 {
                return cur_t - remaining * 60.0 / bpm;
            }
            remaining -= seg_beats;
            cur_t = at_sec;
        }
        let first_bpm = points
            .first()
            .map(|&(at_sec, bpm)| if cur_t <= at_sec { fallback_bpm } else { bpm })
            .unwrap_or(fallback_bpm);
        cur_t - remaining * 60.0 / first_bpm
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct BarGrid {
    pub bar_starts_sec: Vec<f64>,
    pub beats_per_bar: u8,
}

/// All bar start times covering `[0, duration_sec]`; first bar starts at `grid_offset_sec`
/// (bars before the offset are extrapolated backwards with the first tempo point / fallback BPM).
pub fn build_bar_grid(tl: &TimelineDef, show_bpm: f32, beats_per_bar: u8) -> BarGrid {
    let bpb = beats_per_bar.clamp(2, 8);
    let bpb_f = bpb as f64;
    let duration = tl.duration_sec.max(0.0);
    let offset = tl.grid_offset_sec;

    let min_beat = beat_at_time(&tl.tempo_map, show_bpm, offset, 0.0);
    let max_beat = beat_at_time(&tl.tempo_map, show_bpm, offset, duration);

    let first_bar = (min_beat / bpb_f).floor() as i64;
    let last_bar = (max_beat / bpb_f).ceil() as i64;

    let mut bar_starts_sec = Vec::with_capacity(((last_bar - first_bar).max(0) as usize) + 2);
    for bar_idx in first_bar..=last_bar {
        let t = time_at_beat(&tl.tempo_map, show_bpm, offset, (bar_idx as f64) * bpb_f);
        bar_starts_sec.push(t);
    }
    if bar_starts_sec.is_empty() {
        bar_starts_sec.push(offset);
    }

    BarGrid {
        bar_starts_sec,
        beats_per_bar: bpb,
    }
}

/// All individual beat start times covering `[0, duration_sec]` for beat-level zone editing.
pub fn build_beat_grid(tl: &TimelineDef, show_bpm: f32) -> BarGrid {
    let duration = tl.duration_sec.max(0.0);
    let offset = tl.grid_offset_sec;
    let first_beat = beat_at_time(&tl.tempo_map, show_bpm, offset, 0.0).floor() as i64;
    let last_beat = beat_at_time(&tl.tempo_map, show_bpm, offset, duration).ceil() as i64;
    let mut bar_starts_sec = Vec::with_capacity(((last_beat - first_beat).max(0) as usize) + 2);
    for b in first_beat..=last_beat {
        bar_starts_sec.push(time_at_beat(&tl.tempo_map, show_bpm, offset, b as f64));
    }
    if bar_starts_sec.is_empty() {
        bar_starts_sec.push(offset);
    }
    BarGrid {
        bar_starts_sec,
        beats_per_bar: 1,
    }
}

/// Snaps `t_sec` to the nearest bar start in `grid`.
pub fn snap_to_nearest_bar(grid: &BarGrid, t_sec: f64) -> f64 {
    if grid.bar_starts_sec.is_empty() {
        return t_sec;
    }
    let idx = grid.bar_starts_sec.partition_point(|&b| b < t_sec);
    if idx == 0 {
        return grid.bar_starts_sec[0];
    }
    if idx >= grid.bar_starts_sec.len() {
        return *grid.bar_starts_sec.last().unwrap();
    }
    let prev = grid.bar_starts_sec[idx - 1];
    let next = grid.bar_starts_sec[idx];
    if (t_sec - prev).abs() <= (next - t_sec).abs() {
        prev
    } else {
        next
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_beat_and_time_for_constant_and_multi_point_tempo_maps() {
        // Constant tempo
        for b in [-8.0, -0.5, 0.0, 1.0, 4.0, 16.5, 128.0] {
            let t = time_at_beat(&[], 128.0, 0.12, b);
            let b_back = beat_at_time(&[], 128.0, 0.12, t);
            assert!(
                (b_back - b).abs() < 1e-9,
                "constant round trip failed for {b}: got {b_back}"
            );
        }

        // Three-point tempo map
        let map = vec![
            TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            },
            TempoPointDef {
                at_sec: 10.0,
                bpm: 140.0,
            },
            TempoPointDef {
                at_sec: 25.0,
                bpm: 95.0,
            },
        ];
        for b in [-4.0, 0.0, 5.0, 20.0, 45.0, 90.0] {
            let t = time_at_beat(&map, 120.0, 0.25, b);
            let b_back = beat_at_time(&map, 120.0, 0.25, t);
            assert!(
                (b_back - b).abs() < 1e-9,
                "3-point round trip failed for {b}: t={t}, got {b_back}"
            );
        }
    }

    #[test]
    fn bar_grid_spacing_and_snapping_match_bpm() {
        let tl = TimelineDef {
            id: "tl_1".into(),
            name: "Grid".into(),
            duration_sec: 16.0,
            grid_offset_sec: 0.5,
            tempo_map: vec![TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            }],
            ..TimelineDef::default()
        };
        let grid = build_bar_grid(&tl, 120.0, 4);
        // 4 beats at 120 BPM = 2.0 sec per bar
        assert!(grid.bar_starts_sec.len() >= 9);
        for w in grid.bar_starts_sec.windows(2) {
            assert!((w[1] - w[0] - 2.0).abs() < 1e-9);
        }
        assert!(grid.bar_starts_sec.iter().any(|&t| (t - 0.5).abs() < 1e-9));
        // Snapping picks closer bar
        assert!((snap_to_nearest_bar(&grid, 2.3) - 2.5).abs() < 1e-9);
        assert!((snap_to_nearest_bar(&grid, 3.6) - 4.5).abs() < 1e-9);
        assert!((snap_to_nearest_bar(&grid, 3.4) - 2.5).abs() < 1e-9);
    }
}
