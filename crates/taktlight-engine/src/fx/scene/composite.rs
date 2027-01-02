use std::collections::HashMap;

use crate::mixer::color::{
    CompiledBeamPalette, CompiledColorPalette, CompiledDimmerPalette, CompiledPositionPalette,
};
use crate::mixer::traits::{
    resolve_target_cells_and_fixtures, CellTraitDelta, CellTraitState, FixtureTraitDelta,
    FixtureTraitState, MergeOp,
};
use crate::show::xml::{
    DurationUnit, FxBlockDef, FxElementDef, SceneDef, SceneSequenceStepDef, SceneStackEntryDef,
    SequencePlaybackMode,
};
use crate::state::plan::RenderPlan;
use crate::state::runtime::RuntimeControl;

use super::block::fold_fx_block_into_states;
use super::helpers::{
    build_seeded_random_order, merge_scratch_ltp_into_states, seq_seeded_hash,
    ResolvedPaletteOverride, MAX_SCENE_SEQUENCE_DEPTH,
};

#[allow(clippy::too_many_arguments)]
pub(super) fn fold_scene_sequence_into_states(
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
        SequencePlaybackMode::ManualGo => {
            // Standalone preview / timeline fallback: hold step 0 cleanly.
            // Live manual GO/BACK/Jump execution is handled by `CueListRuntime`.
            (0, None, t_clamped)
        }
    };

    let honor_step_targets = effective_target_group.trim().is_empty()
        || effective_target_group.eq_ignore_ascii_case("all");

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
            let pick_idx = (seq_seeded_hash(parent_block_id, post_cycle.wrapping_add(101))
                as usize)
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
                eval_step(active_idx, 1.0, step_local_t, &mut cur_fx, &mut cur_cells);
                for i in 0..fixture_states.len() {
                    let p = &prev_fx[i];
                    let c = &cur_fx[i];
                    if p.master_dimmer_touched || c.master_dimmer_touched {
                        let pv = if p.master_dimmer_touched {
                            p.master_dimmer
                        } else {
                            0.0
                        };
                        let cv = if c.master_dimmer_touched {
                            c.master_dimmer
                        } else {
                            0.0
                        };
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
                    let mut beam_delta = FixtureTraitDelta::default();
                    let mut any_beam = false;
                    if p.zoom_touched || c.zoom_touched {
                        let pv = if p.zoom_touched { p.zoom } else { c.zoom };
                        let cv = if c.zoom_touched { c.zoom } else { p.zoom };
                        beam_delta.zoom = Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight));
                        any_beam = true;
                    }
                    if p.focus_touched || c.focus_touched {
                        let pv = if p.focus_touched { p.focus } else { c.focus };
                        let cv = if c.focus_touched { c.focus } else { p.focus };
                        beam_delta.focus = Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight));
                        any_beam = true;
                    }
                    if p.iris_touched || c.iris_touched {
                        let pv = if p.iris_touched { p.iris } else { c.iris };
                        let cv = if c.iris_touched { c.iris } else { p.iris };
                        beam_delta.iris = Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight));
                        any_beam = true;
                    }
                    if p.gobo_rotation_touched || c.gobo_rotation_touched {
                        let pv = if p.gobo_rotation_touched {
                            p.gobo_rotation
                        } else {
                            c.gobo_rotation
                        };
                        let cv = if c.gobo_rotation_touched {
                            c.gobo_rotation
                        } else {
                            p.gobo_rotation
                        };
                        beam_delta.gobo_rotation =
                            Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight));
                        any_beam = true;
                    }
                    if p.prism_touched || c.prism_touched {
                        let pv = if p.prism_touched { p.prism } else { c.prism };
                        let cv = if c.prism_touched { c.prism } else { p.prism };
                        beam_delta.prism = Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight));
                        any_beam = true;
                    }
                    if p.prism_rotation_touched || c.prism_rotation_touched {
                        let pv = if p.prism_rotation_touched {
                            p.prism_rotation
                        } else {
                            c.prism_rotation
                        };
                        let cv = if c.prism_rotation_touched {
                            c.prism_rotation
                        } else {
                            p.prism_rotation
                        };
                        beam_delta.prism_rotation =
                            Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight));
                        any_beam = true;
                    }
                    if p.frost_touched || c.frost_touched {
                        let pv = if p.frost_touched { p.frost } else { c.frost };
                        let cv = if c.frost_touched { c.frost } else { p.frost };
                        beam_delta.frost = Some((MergeOp::Ltp, pv * prev_weight + cv * cur_weight));
                        any_beam = true;
                    }
                    if p.shutter_touched || c.shutter_touched {
                        let chosen = match (p.shutter_touched, c.shutter_touched) {
                            (true, true) => {
                                if cur_weight >= 0.5 {
                                    Some(c.shutter)
                                } else {
                                    Some(p.shutter)
                                }
                            }
                            (true, false) if prev_weight > 0.5 => Some(p.shutter),
                            (false, true) if cur_weight >= 0.5 => Some(c.shutter),
                            _ => None,
                        };
                        if let Some(sh) = chosen {
                            beam_delta.shutter = Some(sh);
                            any_beam = true;
                        }
                    }
                    if p.gobo_slot_touched || c.gobo_slot_touched {
                        let chosen = match (p.gobo_slot_touched, c.gobo_slot_touched) {
                            (true, true) => {
                                if cur_weight >= 0.5 {
                                    Some(c.gobo_slot)
                                } else {
                                    Some(p.gobo_slot)
                                }
                            }
                            (true, false) if prev_weight > 0.5 => Some(p.gobo_slot),
                            (false, true) if cur_weight >= 0.5 => Some(c.gobo_slot),
                            _ => None,
                        };
                        if let Some(slot) = chosen {
                            beam_delta.gobo_slot = Some(slot);
                            any_beam = true;
                        }
                    }
                    if any_beam {
                        fixture_states[i].apply_fixture_delta(&beam_delta, scene_alpha);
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

#[allow(clippy::too_many_arguments)]
pub(super) fn fold_scene_stack_into_states(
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
                let parent_is_specific = !effective_target_group.is_empty()
                    && !effective_target_group.eq_ignore_ascii_case("all");
                let child_tg = child_scene
                    .target_group
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        child_blk
                            .target_group
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                    });
                let tg = match child_tg {
                    Some(t) if !(parent_is_specific && t.eq_ignore_ascii_case("all")) => t,
                    _ => effective_target_group,
                };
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
                for (fx_idx, u) in fixtures {
                    if let Some(fs) = stack_fx.get_mut(fx_idx) {
                        if fs.master_dimmer_touched {
                            let scale = if trait_name == "master_dimmer" {
                                (v0 + u * (v1 - v0)).clamp(0.0, 1.0)
                            } else {
                                fx_scale
                            };
                            fs.master_dimmer = (fs.master_dimmer * scale).clamp(0.0, 1.0);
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
