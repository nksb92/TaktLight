use std::collections::HashMap;
use std::str::FromStr;

use crate::mixer::color::{
    is_live_color_var, linear_rgb_to_oklab, oklab_to_linear_rgb, parse_hex_or_var_to_linear_rgb,
    sample_value_stops, CompiledBeamPalette, CompiledColorPalette, CompiledDimmerPalette,
    CompiledPositionPalette,
};
use crate::mixer::traits::{
    resolve_target_cells_and_fixtures, CellTraitDelta, CellTraitState, FixtureTraitDelta,
    FixtureTraitState, MergeOp, ShutterState,
};
use crate::show::spatial::{hash_u32, OrderRule};
use crate::show::xml::{DurationUnit, FxBlockDef, FxElementDef, SceneDef};
use crate::state::plan::RenderPlan;
use crate::state::runtime::RuntimeControl;

use super::super::evaluators::{
    evaluate_curve_1d_phase, evaluate_spatial_shader_2d_phase_with_bounds,
    evaluate_step_chase_phase_ex, evaluate_step_chase_random_phase, resolve_gizmo_half_extents,
    Shader2DKind, Waveform1D,
};
use super::block_fx::fold_extended_fx_element;
use super::composite::{fold_scene_sequence_into_states, fold_scene_stack_into_states};
use super::helpers::{
    apply_scalar_trait_to_cell, blend_linear_rgb, resolve_element_base_phase,
    sample_color_element_linear, sample_color_palette_linear, ResolvedPaletteOverride,
};

#[allow(clippy::too_many_arguments)]
pub(super) fn fold_fx_block_into_states(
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
    let main_hex = runtime.effective_main_color_hex(&plan.live_main_color);
    let accent_hex = runtime.effective_accent_color_hex(&plan.live_accent_color);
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
                    let inline_uses_vars = hex_start.as_deref().is_some_and(is_live_color_var)
                        || hex_end.as_deref().is_some_and(is_live_color_var);
                    let inline_start = hex_start
                        .as_deref()
                        .and_then(|h| parse_hex_or_var_to_linear_rgb(h, main_hex, accent_hex));
                    let inline_end = hex_end
                        .as_deref()
                        .and_then(|h| parse_hex_or_var_to_linear_rgb(h, main_hex, accent_hex))
                        .or(inline_start);
                    for (cell_idx, u) in target_cells {
                        let w = v0 + u * (v1 - v0);
                        let base_rgb = if palette_ref.is_some() {
                            sample_color_palette_linear(
                                color_map,
                                palette_ref.as_deref(),
                                w,
                                None,
                                main_hex,
                                accent_hex,
                            )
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
                            sample_color_palette_linear(
                                color_map, None, w, None, main_hex, accent_hex,
                            )
                        };
                        let pal_uses_vars = palette_ref
                            .as_deref()
                            .and_then(|id| color_map.get(id))
                            .is_some_and(|p| p.uses_live_color_vars);
                        let rgb = if let Some(ov) = palette_override {
                            if !inline_uses_vars
                                && !pal_uses_vars
                                && (palette_ref.is_some() || inline_start.is_none())
                            {
                                let clamped = w.clamp(0.0, 1.0);
                                let prev_rgb = ov
                                    .prev
                                    .map(|p| {
                                        p.sample_linear_rgb_with_vars(
                                            clamped, 1.0, false, false, main_hex, accent_hex,
                                        )
                                    })
                                    .unwrap_or(base_rgb);
                                let next_rgb = ov
                                    .active
                                    .map(|p| {
                                        p.sample_linear_rgb_with_vars(
                                            clamped, 1.0, false, false, main_hex, accent_hex,
                                        )
                                    })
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
                                + (u as f64) * ((*phase_spread_deg as f64) / 360.0) / (cw as f64))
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
                                main_hex,
                                accent_hex,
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
                                main_hex,
                                accent_hex,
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
                        .filter_map(|hex| parse_hex_or_var_to_linear_rgb(hex, main_hex, accent_hex))
                        .collect();
                    let chase_uses_vars = chase_colors.iter().any(|h| is_live_color_var(h))
                        || chase_color_hex.as_deref().is_some_and(is_live_color_var)
                        || bg_color_hex.as_deref().is_some_and(is_live_color_var);
                    let use_multi_color = trait_name == "color" && !parsed_chase_list.is_empty();
                    let use_trait_color_mode = trait_name == "color"
                        && (use_multi_color || chase_color_hex.is_some() || bg_color_hex.is_some());
                    let chase_rgb = chase_color_hex
                        .as_deref()
                        .and_then(|h| parse_hex_or_var_to_linear_rgb(h, main_hex, accent_hex))
                        .unwrap_or([1.0, 1.0, 1.0]);
                    let bg_rgb = bg_color_hex
                        .as_deref()
                        .and_then(|h| parse_hex_or_var_to_linear_rgb(h, main_hex, accent_hex))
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
                                let fg = if palette_override.is_some() && !chase_uses_vars {
                                    sample_color_palette_linear(
                                        color_map,
                                        palette_ref.as_deref(),
                                        u,
                                        palette_override,
                                        main_hex,
                                        accent_hex,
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
                                        main_hex,
                                        accent_hex,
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
                                    if dim_opt.is_some() {
                                        fixture_states[fx_idx].any_cell_dimmer_touched = true;
                                    }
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
                let parsed_shader =
                    Shader2DKind::from_str(shader).unwrap_or(Shader2DKind::LinearSweep);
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
                            main_hex,
                            accent_hex,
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
                clear_color_mix_on_go: _,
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
            FxElementDef::Motion2D { .. }
            | FxElementDef::Strobe { .. }
            | FxElementDef::AudioMeter { .. }
            | FxElementDef::StepPhaser { .. } => {
                fold_extended_fx_element(
                    plan,
                    runtime,
                    elem,
                    effective_target_group,
                    scene_alpha,
                    t_local,
                    b_block,
                    cycle_cycles,
                    cell_count,
                    fixture_index_by_id,
                    cell_to_fixture,
                    color_map,
                    position_map,
                    beam_map,
                    palette_override,
                    fixture_states,
                    cell_states,
                );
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
