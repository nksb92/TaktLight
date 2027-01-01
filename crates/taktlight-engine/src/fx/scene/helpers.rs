use std::collections::HashMap;

use crate::mixer::color::{
    is_live_color_var, sample_hex_or_var_stops_linear, CompiledColorPalette,
};
use crate::mixer::traits::{
    CellTraitDelta, CellTraitState, FixtureTraitDelta, FixtureTraitState, MergeOp, ShutterState,
};
use crate::show::xml::{DurationUnit, FxBlockDef, FxElementDef, SceneSequenceStepDef};

#[derive(Clone, Copy)]
pub(super) struct ResolvedPaletteOverride<'a> {
    pub(super) prev: Option<&'a CompiledColorPalette>,
    pub(super) active: Option<&'a CompiledColorPalette>,
    pub(super) blend: f32,
}

pub(super) fn blend_linear_rgb(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    let k = t.clamp(0.0, 1.0);
    [
        a[0] + k * (b[0] - a[0]),
        a[1] + k * (b[1] - a[1]),
        a[2] + k * (b[2] - a[2]),
    ]
}

pub(super) fn sample_color_palette_linear(
    color_map: &HashMap<&str, &CompiledColorPalette>,
    palette_ref: Option<&str>,
    w: f32,
    palette_override: Option<&ResolvedPaletteOverride<'_>>,
    main_hex: &str,
    accent_hex: &str,
) -> [f32; 3] {
    let clamped = w.clamp(0.0, 1.0);
    let pal_opt = palette_ref.and_then(|id| color_map.get(id).copied());
    let uses_vars = pal_opt.is_some_and(|p| p.uses_live_color_vars);
    let base_rgb = if let Some(pal) = pal_opt {
        pal.sample_linear_rgb_with_vars(clamped, 1.0, false, false, main_hex, accent_hex)
    } else {
        [clamped, clamped, clamped]
    };
    if !uses_vars {
        if let Some(ov) = palette_override {
            let prev_rgb = ov
                .prev
                .map(|p| {
                    p.sample_linear_rgb_with_vars(clamped, 1.0, false, false, main_hex, accent_hex)
                })
                .unwrap_or(base_rgb);
            let next_rgb = ov
                .active
                .map(|p| {
                    p.sample_linear_rgb_with_vars(clamped, 1.0, false, false, main_hex, accent_hex)
                })
                .unwrap_or(base_rgb);
            return blend_linear_rgb(prev_rgb, next_rgb, ov.blend);
        }
    }
    base_rgb
}

#[allow(clippy::too_many_arguments)]
pub(super) fn sample_color_element_linear(
    color_map: &HashMap<&str, &CompiledColorPalette>,
    palette_ref: Option<&str>,
    inline_colors: &[String],
    w: f32,
    gradient: f32,
    grayscale: bool,
    cyclic: bool,
    palette_override: Option<&ResolvedPaletteOverride<'_>>,
    main_hex: &str,
    accent_hex: &str,
) -> [f32; 3] {
    let pal_opt = palette_ref.and_then(|id| color_map.get(id).copied());
    let inline_uses_vars = inline_colors.iter().any(|h| is_live_color_var(h));
    let pal_uses_vars = inline_colors.is_empty() && pal_opt.is_some_and(|p| p.uses_live_color_vars);
    let base_rgb = if !inline_colors.is_empty() {
        sample_hex_or_var_stops_linear(
            inline_colors,
            w,
            gradient,
            grayscale,
            cyclic,
            main_hex,
            accent_hex,
        )
    } else if let Some(pal) = pal_opt {
        pal.sample_linear_rgb_with_vars(w, gradient, grayscale, cyclic, main_hex, accent_hex)
    } else {
        let clamped = if cyclic {
            w.rem_euclid(1.0)
        } else {
            w.clamp(0.0, 1.0)
        };
        [clamped, clamped, clamped]
    };
    if !inline_uses_vars && !pal_uses_vars {
        if let Some(ov) = palette_override {
            if !grayscale && (palette_ref.is_some() || inline_colors.is_empty()) {
                let prev_rgb = ov
                    .prev
                    .map(|p| {
                        p.sample_linear_rgb_with_vars(
                            w, gradient, grayscale, cyclic, main_hex, accent_hex,
                        )
                    })
                    .unwrap_or(base_rgb);
                let next_rgb = ov
                    .active
                    .map(|p| {
                        p.sample_linear_rgb_with_vars(
                            w, gradient, grayscale, cyclic, main_hex, accent_hex,
                        )
                    })
                    .unwrap_or(base_rgb);
                return blend_linear_rgb(prev_rgb, next_rgb, ov.blend);
            }
        }
    }
    base_rgb
}

pub(super) fn apply_scalar_trait_to_cell(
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

pub(super) fn resolve_element_base_phase(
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

pub(super) const MAX_SCENE_SEQUENCE_DEPTH: u8 = 4;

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

pub(super) fn compute_block_natural_duration_sec(block: &FxBlockDef, show_bpm: f32) -> f64 {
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

pub(super) fn seq_seeded_hash(seed_str: &str, salt: u64) -> u64 {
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

pub(super) fn build_seeded_random_order(n: usize, seed_str: &str, cycle: u64) -> Vec<usize> {
    let mut order: Vec<usize> = (0..n).collect();
    if n <= 1 {
        return order;
    }
    let mut state = seq_seeded_hash(seed_str, cycle.wrapping_add(1));
    for i in (1..n).rev() {
        state = state
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        let j = ((state >> 33) as usize) % (i + 1);
        order.swap(i, j);
    }
    order
}

pub(super) fn merge_scratch_ltp_into_states(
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
