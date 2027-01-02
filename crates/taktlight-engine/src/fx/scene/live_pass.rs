use std::collections::HashMap;

use crate::engine::evaluator::ClockInput;
use crate::mixer::color::{
    CompiledBeamPalette, CompiledColorPalette, CompiledDimmerPalette, CompiledPositionPalette,
};
use crate::mixer::traits::{resolve_target_cells_and_fixtures, CellTraitState, FixtureTraitState};
use crate::show::xml::{clamp_priority, FxBlockDef, FxElementDef, SceneDef};
use crate::state::plan::{CompiledLiveFaderSource, RenderPlan};
use crate::state::runtime::RuntimeControl;

use super::block::fold_fx_block_into_states;
use super::clock::ActiveSceneInstance;
use super::helpers::{blend_linear_rgb, ResolvedPaletteOverride};

pub(super) struct EvalLookups<'a> {
    pub fixture_index_by_id: &'a HashMap<&'a str, usize>,
    pub cell_to_fixture: &'a [usize],
    pub color_map: &'a HashMap<&'a str, &'a CompiledColorPalette>,
    pub dimmer_map: &'a HashMap<&'a str, &'a CompiledDimmerPalette>,
    pub position_map: &'a HashMap<&'a str, &'a CompiledPositionPalette>,
    pub beam_map: &'a HashMap<&'a str, &'a CompiledBeamPalette>,
    pub block_map: &'a HashMap<&'a str, &'a FxBlockDef>,
    pub scene_map: &'a HashMap<&'a str, &'a SceneDef>,
    pub min_x: f32,
    pub span_x: f32,
    pub min_y: f32,
    pub span_y: f32,
}

pub(super) enum LiveEntry<'a> {
    Scene {
        inst: &'a ActiveSceneInstance,
        def: &'a SceneDef,
        alpha: f32,
    },
    SceneFader {
        def: &'a SceneDef,
        level: f32,
        trigger_order: u64,
        activation_t_sec: f64,
        activation_beat: f64,
    },
}

impl<'a> LiveEntry<'a> {
    pub(super) fn sort_key(&self) -> (i32, u64) {
        match self {
            LiveEntry::Scene { inst, def, .. } => {
                let is_ap_color = RuntimeControl::is_autopilot_color_bank(inst.bank.as_deref());
                let eff_prio = if is_ap_color {
                    i32::MIN / 2
                } else {
                    clamp_priority(def.priority)
                };
                (eff_prio, inst.trigger_order)
            }
            LiveEntry::SceneFader {
                def, trigger_order, ..
            } => (clamp_priority(def.priority), *trigger_order),
        }
    }

    pub(super) fn is_override_tier(&self, runtime: &RuntimeControl) -> bool {
        match self {
            LiveEntry::Scene { inst, def, .. } => {
                let is_ap = RuntimeControl::is_autopilot_color_bank(inst.bank.as_deref())
                    || runtime.is_autopilot_fx_bank(inst.bank.as_deref())
                    || inst.bank.as_deref()
                        == Some(crate::audio::autopilot::DEFAULT_AUTOPILOT_BANK);
                !is_ap
                    && clamp_priority(def.priority) >= crate::show::xml::OVERRIDE_PRIORITY_THRESHOLD
            }
            LiveEntry::SceneFader { def, .. } => {
                clamp_priority(def.priority) >= crate::show::xml::OVERRIDE_PRIORITY_THRESHOLD
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn eval_scene_blocks(
    plan: &RenderPlan,
    runtime: &RuntimeControl,
    def: &SceneDef,
    alpha: f32,
    t_local: f64,
    b_local: f64,
    resolved_palette_ov: Option<&ResolvedPaletteOverride<'_>>,
    lookups: &EvalLookups<'_>,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
) {
    for block_ref in &def.block_refs {
        let Some(block) = lookups.block_map.get(block_ref.as_str()).copied() else {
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
            lookups.block_map,
            lookups.scene_map,
            lookups.fixture_index_by_id,
            lookups.cell_to_fixture,
            lookups.color_map,
            lookups.dimmer_map,
            lookups.position_map,
            lookups.beam_map,
            resolved_palette_ov,
            fixture_states,
            cell_states,
            0,
        );
    }
}

/// Scales only dimmer traits (`master_dimmer`, `cell.dimmer`) in a scratch evaluation buffer,
/// keeping Pan/Tilt/Color Wheel/Gobo/Zoom/Focus untouched so Scene Faders act as pure Intensity Faders.
fn scale_scratch_dimmers(
    scratch_fx: &mut [FixtureTraitState],
    scratch_cells: &mut [CellTraitState],
    cell_to_fixture: &[usize],
    fader_level: f32,
) {
    let lvl = fader_level.clamp(0.0, 1.0);
    for fs in scratch_fx.iter_mut() {
        if fs.master_dimmer_touched {
            fs.master_dimmer = (fs.master_dimmer * lvl).clamp(0.0, 1.0);
        }
    }
    for (cell_idx, cs) in scratch_cells.iter_mut().enumerate() {
        if cs.dimmer_touched {
            cs.dimmer = (cs.dimmer * lvl).clamp(0.0, 1.0);
        } else if cs.color_touched {
            let fx_has_md = cell_to_fixture
                .get(cell_idx)
                .and_then(|&fx_idx| scratch_fx.get(fx_idx))
                .is_some_and(|fs| fs.master_dimmer_touched);
            if !fx_has_md {
                cs.dimmer = lvl;
                cs.dimmer_touched = true;
                if let Some(&fx_idx) = cell_to_fixture.get(cell_idx) {
                    if let Some(fs) = scratch_fx.get_mut(fx_idx) {
                        fs.any_cell_touched = true;
                        fs.any_cell_dimmer_touched = true;
                    }
                }
            }
        }
    }
}

/// Merges a scratch Scene Fader buffer into Pass 1 state (HTP on dimmers, LTP on all other touched traits).
fn merge_scene_fader_pass1(
    scratch_fx: &[FixtureTraitState],
    scratch_cells: &[CellTraitState],
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
) {
    for (dst, src) in fixture_states.iter_mut().zip(scratch_fx.iter()) {
        if src.master_dimmer_touched {
            dst.master_dimmer = if dst.master_dimmer_touched {
                dst.master_dimmer.max(src.master_dimmer)
            } else {
                src.master_dimmer
            };
            dst.master_dimmer_touched = true;
        }
        if src.any_cell_touched {
            dst.any_cell_touched = true;
        }
        if src.any_cell_dimmer_touched {
            dst.any_cell_dimmer_touched = true;
        }
        if src.shutter_touched {
            dst.shutter = src.shutter;
            dst.shutter_touched = true;
        }
        if src.pan_touched {
            dst.pan = src.pan;
            dst.pan_touched = true;
        }
        if src.tilt_touched {
            dst.tilt = src.tilt;
            dst.tilt_touched = true;
        }
        if src.zoom_touched {
            dst.zoom = src.zoom;
            dst.zoom_touched = true;
        }
        if src.focus_touched {
            dst.focus = src.focus;
            dst.focus_touched = true;
        }
        if src.iris_touched {
            dst.iris = src.iris;
            dst.iris_touched = true;
        }
        if src.gobo_slot_touched {
            dst.gobo_slot = src.gobo_slot;
            dst.gobo_slot_touched = true;
        }
        if src.gobo_rotation_touched {
            dst.gobo_rotation = src.gobo_rotation;
            dst.gobo_rotation_touched = true;
        }
        if src.prism_touched {
            dst.prism = src.prism;
            dst.prism_touched = true;
        }
        if src.prism_rotation_touched {
            dst.prism_rotation = src.prism_rotation;
            dst.prism_rotation_touched = true;
        }
        if src.frost_touched {
            dst.frost = src.frost;
            dst.frost_touched = true;
        }
    }
    for (dst, src) in cell_states.iter_mut().zip(scratch_cells.iter()) {
        if src.dimmer_touched {
            dst.dimmer = if dst.dimmer_touched {
                dst.dimmer.max(src.dimmer)
            } else {
                src.dimmer
            };
            dst.dimmer_touched = true;
        }
        if src.color_touched {
            dst.color = src.color;
            dst.color_touched = true;
        }
    }
}

/// Applies a Pass 2 (Priority 8..=10) override scratch buffer on top of existing state with
/// smooth `alpha` crossfade (`alpha = 1.0` for full LTP override; `alpha < 1.0` during fade-in/out
/// seamlessly reveals underlying Pass 1 looks).
fn apply_override_scratch_ltp(
    scratch_fx: &[FixtureTraitState],
    scratch_cells: &[CellTraitState],
    cell_to_fixture: &[usize],
    alpha: f32,
    is_fader: bool,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
) {
    let w = alpha.clamp(0.0, 1.0);
    let inv = 1.0 - w;
    for (dst, src) in fixture_states.iter_mut().zip(scratch_fx.iter()) {
        let touched_any = src.master_dimmer_touched || src.any_cell_dimmer_touched;
        if src.master_dimmer_touched {
            let base = if dst.master_dimmer_touched {
                dst.master_dimmer
            } else if dst.any_cell_dimmer_touched {
                1.0
            } else {
                0.0
            };
            dst.master_dimmer = if is_fader {
                src.master_dimmer
            } else {
                (base * inv + src.master_dimmer * w).clamp(0.0, 1.0)
            };
            dst.master_dimmer_touched = true;
        } else if src.any_cell_dimmer_touched && dst.master_dimmer_touched {
            // Override scene drives cell dimmers directly; lift Pass-1 fixture master dimmer
            // (e.g. if a Group Dimmer pulled it down) so the Pass-2 override shines through.
            dst.master_dimmer = (dst.master_dimmer * inv + 1.0 * w).clamp(0.0, 1.0);
        }
        if src.any_cell_touched {
            dst.any_cell_touched = true;
        }
        if src.any_cell_dimmer_touched {
            dst.any_cell_dimmer_touched = true;
        }
        if src.shutter_touched && (is_fader || w >= 0.5 || !dst.shutter_touched) {
            dst.shutter = src.shutter;
            dst.shutter_touched = true;
        }
        if src.pan_touched {
            dst.pan = if is_fader || !dst.pan_touched {
                src.pan
            } else {
                (dst.pan * inv + src.pan * w).clamp(0.0, 1.0)
            };
            dst.pan_touched = true;
        }
        if src.tilt_touched {
            dst.tilt = if is_fader || !dst.tilt_touched {
                src.tilt
            } else {
                (dst.tilt * inv + src.tilt * w).clamp(0.0, 1.0)
            };
            dst.tilt_touched = true;
        }
        if src.zoom_touched {
            dst.zoom = if is_fader || !dst.zoom_touched {
                src.zoom
            } else {
                (dst.zoom * inv + src.zoom * w).clamp(0.0, 1.0)
            };
            dst.zoom_touched = true;
        }
        if src.focus_touched {
            dst.focus = if is_fader || !dst.focus_touched {
                src.focus
            } else {
                (dst.focus * inv + src.focus * w).clamp(0.0, 1.0)
            };
            dst.focus_touched = true;
        }
        if src.iris_touched {
            dst.iris = if is_fader || !dst.iris_touched {
                src.iris
            } else {
                (dst.iris * inv + src.iris * w).clamp(0.0, 1.0)
            };
            dst.iris_touched = true;
        }
        if src.gobo_slot_touched && (is_fader || w >= 0.5 || !dst.gobo_slot_touched) {
            dst.gobo_slot = src.gobo_slot;
            dst.gobo_slot_touched = true;
        }
        if src.gobo_rotation_touched {
            dst.gobo_rotation = if is_fader || !dst.gobo_rotation_touched {
                src.gobo_rotation
            } else {
                (dst.gobo_rotation * inv + src.gobo_rotation * w).clamp(-1.0, 1.0)
            };
            dst.gobo_rotation_touched = true;
        }
        if src.prism_touched {
            dst.prism = if is_fader || !dst.prism_touched {
                src.prism
            } else {
                (dst.prism * inv + src.prism * w).clamp(0.0, 1.0)
            };
            dst.prism_touched = true;
        }
        if src.prism_rotation_touched {
            dst.prism_rotation = if is_fader || !dst.prism_rotation_touched {
                src.prism_rotation
            } else {
                (dst.prism_rotation * inv + src.prism_rotation * w).clamp(-1.0, 1.0)
            };
            dst.prism_rotation_touched = true;
        }
        if src.frost_touched {
            dst.frost = if is_fader || !dst.frost_touched {
                src.frost
            } else {
                (dst.frost * inv + src.frost * w).clamp(0.0, 1.0)
            };
            dst.frost_touched = true;
        }
        let _ = touched_any;
    }

    for (cell_idx, (dst, src)) in cell_states.iter_mut().zip(scratch_cells.iter()).enumerate() {
        let fx_idx = cell_to_fixture.get(cell_idx).copied().unwrap_or(0);
        let src_fx = &scratch_fx[fx_idx];
        if src.dimmer_touched {
            let base = if dst.dimmer_touched { dst.dimmer } else { 0.0 };
            dst.dimmer = if is_fader {
                src.dimmer
            } else {
                (base * inv + src.dimmer * w).clamp(0.0, 1.0)
            };
            dst.dimmer_touched = true;
        } else if src_fx.master_dimmer_touched && dst.dimmer_touched {
            // Pass-2 fixture master dimmer override: restore cell dimmer to 1.0 on fade-in if Pass-1 dimmed it down
            dst.dimmer = if is_fader {
                1.0
            } else {
                (dst.dimmer * inv + 1.0 * w).clamp(0.0, 1.0)
            };
        }
        if src.color_touched {
            dst.color = if is_fader || !dst.color_touched {
                src.color
            } else {
                [
                    (dst.color[0] * inv + src.color[0] * w).clamp(0.0, 1.0),
                    (dst.color[1] * inv + src.color[1] * w).clamp(0.0, 1.0),
                    (dst.color[2] * inv + src.color[2] * w).clamp(0.0, 1.0),
                ]
            };
            dst.color_touched = true;
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn evaluate_live_entries(
    entries: &[LiveEntry<'_>],
    override_pass: bool,
    plan: &RenderPlan,
    clock: &ClockInput,
    runtime: &RuntimeControl,
    lookups: &EvalLookups<'_>,
    has_active_autopilot_fx: bool,
    b_now: f64,
    audio_fx_speed_scale: f64,
    dt_beats_audio: Option<f64>,
    mut quantizer_state: Option<&mut crate::mixer::quantizer::QuantizerState>,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
) {
    let cell_count = cell_states.len();
    for entry in entries {
        if entry.is_override_tier(runtime) != override_pass {
            continue;
        }
        match *entry {
            LiveEntry::Scene { inst, def, alpha } => {
                let t_local = (clock.t_sec - inst.trigger_t_sec).max(0.0);
                let b_local = if let (Some(dt_b), Some(qs)) =
                    (dt_beats_audio, quantizer_state.as_deref_mut())
                {
                    let e = qs
                        .audio_speed_scene_beats
                        .entry(inst.scene_id.clone())
                        .or_insert_with(|| (b_now - inst.trigger_beat).max(0.0));
                    *e += dt_b * audio_fx_speed_scale;
                    *e
                } else {
                    (b_now - inst.trigger_beat).max(0.0) * audio_fx_speed_scale
                };

                if override_pass {
                    let mut scratch_fx = vec![FixtureTraitState::default(); plan.fixtures.len()];
                    let mut scratch_cells = vec![CellTraitState::default(); cell_count];
                    eval_scene_blocks(
                        plan,
                        runtime,
                        def,
                        1.0,
                        t_local,
                        b_local,
                        None,
                        lookups,
                        &mut scratch_fx,
                        &mut scratch_cells,
                    );
                    apply_override_scratch_ltp(
                        &scratch_fx,
                        &scratch_cells,
                        lookups.cell_to_fixture,
                        alpha,
                        false,
                        fixture_states,
                        cell_states,
                    );
                    continue;
                }

                let is_autopilot_color =
                    RuntimeControl::is_autopilot_color_bank(inst.bank.as_deref());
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
                            .and_then(|id| lookups.color_map.get(id).copied());
                        let active = ov
                            .active_palette_id
                            .as_deref()
                            .and_then(|id| lookups.color_map.get(id).copied());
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

                let scene_dimmer_ceiling =
                    runtime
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

                let strip_color_dimmer = is_autopilot_color && has_active_autopilot_fx;
                let saved_fx_dimmers: Vec<(f32, bool, bool)> = if strip_color_dimmer {
                    fixture_states
                        .iter()
                        .map(|fs| {
                            (
                                fs.master_dimmer,
                                fs.master_dimmer_touched,
                                fs.any_cell_dimmer_touched,
                            )
                        })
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

                eval_scene_blocks(
                    plan,
                    runtime,
                    def,
                    alpha,
                    t_local,
                    b_local,
                    resolved_palette_ov.as_ref(),
                    lookups,
                    fixture_states,
                    cell_states,
                );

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

                if is_autopilot_scene {
                    let total_cells = cell_states.len();
                    if let Some(ov) = resolved_palette_ov.as_ref() {
                        let denom = (total_cells.saturating_sub(1)).max(1) as f32;
                        for (cell_idx, cs) in cell_states.iter_mut().enumerate() {
                            if cs.dimmer_touched && !cs.color_touched {
                                let w = if let Some(cell) = plan.cells.get(cell_idx) {
                                    if lookups.span_x > 1e-4 {
                                        ((cell.canvas_xy[0] - lookups.min_x) / lookups.span_x)
                                            .clamp(0.0, 1.0)
                                    } else if lookups.span_y > 1e-4 {
                                        ((cell.canvas_xy[1] - lookups.min_y) / lookups.span_y)
                                            .clamp(0.0, 1.0)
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
                                if let Some(&fx_idx) = lookups.cell_to_fixture.get(cell_idx) {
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
                            if let Some(&fx_idx) = lookups.cell_to_fixture.get(cell_idx) {
                                fixture_states[fx_idx].any_cell_touched = true;
                                fixture_states[fx_idx].any_cell_dimmer_touched = true;
                            }
                        }
                    }
                }

                if let Some(cap) = scene_dimmer_ceiling {
                    if cap < 0.999 {
                        for fs in fixture_states.iter_mut() {
                            if fs.master_dimmer_touched {
                                fs.master_dimmer = fs.master_dimmer.min(cap);
                            }
                        }
                        for cs in cell_states.iter_mut() {
                            if cs.dimmer_touched {
                                cs.dimmer = cs.dimmer.min(cap);
                            }
                        }
                    }
                }
            }
            LiveEntry::SceneFader {
                def,
                level,
                trigger_order: _,
                activation_t_sec,
                activation_beat,
            } => {
                let t_local = (clock.t_sec - activation_t_sec).max(0.0);
                let b_local = (b_now - activation_beat).max(0.0) * audio_fx_speed_scale;
                let mut scratch_fx = vec![FixtureTraitState::default(); plan.fixtures.len()];
                let mut scratch_cells = vec![CellTraitState::default(); cell_count];
                eval_scene_blocks(
                    plan,
                    runtime,
                    def,
                    1.0,
                    t_local,
                    b_local,
                    None,
                    lookups,
                    &mut scratch_fx,
                    &mut scratch_cells,
                );
                scale_scratch_dimmers(
                    &mut scratch_fx,
                    &mut scratch_cells,
                    lookups.cell_to_fixture,
                    level,
                );
                if override_pass {
                    apply_override_scratch_ltp(
                        &scratch_fx,
                        &scratch_cells,
                        lookups.cell_to_fixture,
                        1.0,
                        true,
                        fixture_states,
                        cell_states,
                    );
                } else {
                    merge_scene_fader_pass1(
                        &scratch_fx,
                        &scratch_cells,
                        fixture_states,
                        cell_states,
                    );
                }
            }
        }
    }
}

pub(super) fn apply_group_dimmer_faders(
    plan: &RenderPlan,
    runtime: &RuntimeControl,
    override_pass: bool,
    lookups: &EvalLookups<'_>,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
) {
    let cell_count = cell_states.len();
    for fader in &plan.live_faders {
        let is_override =
            clamp_priority(fader.priority) >= crate::show::xml::OVERRIDE_PRIORITY_THRESHOLD;
        if is_override != override_pass {
            continue;
        }
        let CompiledLiveFaderSource::GroupDimmer { ref group_id } = fader.source else {
            continue;
        };
        let Some(&raw_level) = runtime.live_fader_values.get(&fader.id) else {
            continue;
        };
        let clamped = raw_level.clamp(0.0, 1.0);
        if (clamped - 1.0).abs() < 1e-4 {
            continue;
        }
        let (cells, fixtures) = resolve_target_cells_and_fixtures(
            group_id,
            None,
            &plan.fixtures,
            lookups.fixture_index_by_id,
            lookups.cell_to_fixture,
            &plan.groups,
            cell_count,
        );
        for (fx_idx, _) in fixtures {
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

/// Evaluates active Manual Cue List (`GO` mode) steps with smooth multi-step crossfades.
/// Uses global `b_now` so shared child scenes keep continuous phase across consecutive cues.
#[allow(clippy::too_many_arguments)]
pub(super) fn evaluate_cue_list_steps(
    override_pass: bool,
    plan: &RenderPlan,
    clock: &ClockInput,
    runtime: &RuntimeControl,
    lookups: &EvalLookups<'_>,
    b_now: f64,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
) {
    if runtime.cue_list.active_steps.is_empty() {
        return;
    }
    let loaded_priority = runtime
        .cue_list
        .loaded_scene_id
        .as_deref()
        .and_then(|sid| lookups.scene_map.get(sid).copied())
        .map(|s| clamp_priority(s.priority))
        .unwrap_or(crate::show::xml::DEFAULT_SCENE_PRIORITY);
    let is_override = loaded_priority >= crate::show::xml::OVERRIDE_PRIORITY_THRESHOLD;
    if is_override != override_pass {
        return;
    }

    let mut steps: Vec<&crate::state::cue_list::ActiveCueStep> =
        runtime.cue_list.active_steps.iter().collect();
    steps.sort_by_key(|s| s.trigger_order);

    let fx_len = fixture_states.len();
    let cell_len = cell_states.len();
    for step in steps {
        let alpha = step.alpha_at(clock.t_sec);
        if alpha <= 1e-4 {
            continue;
        }
        let Some(def) = lookups.scene_map.get(step.scene_id.as_str()).copied() else {
            continue;
        };
        let t_local = (clock.t_sec - step.activation_t_sec).max(0.0);
        // Preserve global `b_now` on shared child scenes so moving head / chase phases never snap to 0
        if override_pass {
            let mut scratch_fx = vec![FixtureTraitState::default(); fx_len];
            let mut scratch_cells = vec![CellTraitState::default(); cell_len];
            eval_scene_blocks(
                plan,
                runtime,
                def,
                1.0,
                t_local,
                b_now,
                None,
                lookups,
                &mut scratch_fx,
                &mut scratch_cells,
            );
            apply_override_scratch_ltp(
                &scratch_fx,
                &scratch_cells,
                lookups.cell_to_fixture,
                alpha,
                false,
                fixture_states,
                cell_states,
            );
        } else {
            eval_scene_blocks(
                plan,
                runtime,
                def,
                alpha,
                t_local,
                b_now,
                None,
                lookups,
                fixture_states,
                cell_states,
            );
        }
    }
}

/// Applies Live `Color Mix` (`Group x Color Matrix`) overrides sorted by `trigger_order` (LTP)
/// with smooth fade-in and fade-out alpha crossfading. Skips fixtures without RGB/CMY/color-wheel
/// traits so warm-white blinders and dimmer-only fixtures are never blacked out by color tints.
pub(super) fn apply_color_mix_overrides(
    plan: &RenderPlan,
    clock: &ClockInput,
    runtime: &RuntimeControl,
    lookups: &EvalLookups<'_>,
    cell_states: &mut [CellTraitState],
) {
    let cell_count = cell_states.len();
    let main_hex = runtime.effective_main_color_hex(&plan.live_main_color);
    let accent_hex = runtime.effective_accent_color_hex(&plan.live_accent_color);

    // Legacy quick_color_override_hex compatibility (also respects has_color_mixing_or_wheel)
    if let Some(hex) = runtime.quick_color_override_hex.as_deref() {
        if let Some(rgb) =
            crate::mixer::color::parse_hex_or_var_to_linear_rgb(hex, main_hex, accent_hex)
        {
            for (cell_idx, cs) in cell_states.iter_mut().enumerate() {
                let supports_color = lookups
                    .cell_to_fixture
                    .get(cell_idx)
                    .and_then(|&fx_idx| plan.fixtures.get(fx_idx))
                    .is_some_and(|fx| fx.has_color_mixing_or_wheel);
                if supports_color && (cs.dimmer_touched || cs.color_touched) {
                    cs.color = rgb;
                    cs.color_touched = true;
                }
            }
        }
    }

    if runtime.color_mix_overrides.is_empty() {
        return;
    }

    let mut ordered: Vec<&crate::state::cue_list::ColorMixOverride> =
        runtime.color_mix_overrides.iter().collect();
    ordered.sort_by_key(|ov| ov.trigger_order);

    for ov in ordered {
        let alpha = ov.alpha_at(clock.t_sec);
        if alpha <= 1e-4 {
            continue;
        }
        let Some(rgb) =
            crate::mixer::color::parse_hex_or_var_to_linear_rgb(&ov.hex, main_hex, accent_hex)
        else {
            continue;
        };
        let (cells, _fixtures) = resolve_target_cells_and_fixtures(
            &ov.target_group,
            None,
            &plan.fixtures,
            lookups.fixture_index_by_id,
            lookups.cell_to_fixture,
            &plan.groups,
            cell_count,
        );
        for (cell_idx, _w) in cells {
            let supports_color = lookups
                .cell_to_fixture
                .get(cell_idx)
                .and_then(|&fx_idx| plan.fixtures.get(fx_idx))
                .is_some_and(|fx| fx.has_color_mixing_or_wheel);
            if !supports_color {
                continue;
            }
            if let Some(cs) = cell_states.get_mut(cell_idx) {
                if cs.dimmer_touched || cs.color_touched {
                    cs.color = blend_linear_rgb(cs.color, rgb, alpha);
                    cs.color_touched = true;
                }
            }
        }
    }
}
