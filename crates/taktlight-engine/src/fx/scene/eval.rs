use std::collections::HashMap;

use crate::engine::evaluator::ClockInput;
use crate::mixer::color::{
    CompiledBeamPalette, CompiledColorPalette, CompiledDimmerPalette, CompiledPositionPalette,
};
use crate::mixer::traits::{
    fold_layers_into_states, resolve_target_cells_and_fixtures, CellTraitState, FixtureTraitDelta,
    FixtureTraitState, MergeOp, ShutterState,
};
use crate::show::patch::FixtureRole;
use crate::show::xml::{
    AutomationTarget, ClipDef, ClipSourceKind, DurationUnit, FxBlockDef, FxElementDef, SceneDef,
    TrackType,
};
use crate::state::plan::RenderPlan;
use crate::state::runtime::RuntimeControl;

use super::super::automation::{evaluate_automation_curve, CompiledClipPhaseLut};
use super::block::fold_fx_block_into_states;
use super::clock::{
    blend_trait_states, clip_alpha_with_overrides, effective_transition_sec,
    integrate_tempo_map_beats, ActiveSceneInstance,
};
use super::helpers::{
    blend_linear_rgb, compute_block_natural_duration_sec, ResolvedPaletteOverride,
};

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
    evaluate_scenes_and_live_layers_with_state(plan, clock, runtime, audio_clock_playhead_sec, None)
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
                        let has_left_xfade =
                            idx > 0 && effective_transition_sec(&track.clips[idx - 1], clip) > 1e-4;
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
            let pre_cell_dimmers: Vec<(f32, bool)> = if has_active_fx_clip {
                cell_states
                    .iter()
                    .map(|cs| (cs.dimmer, cs.dimmer_touched))
                    .collect()
            } else {
                Vec::new()
            };

            let eval_single_clip =
                |tr_idx: usize,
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
                        } else if let Some(speed_curve) = clip.automation_curves.iter().find(|c| {
                            c.target == AutomationTarget::Speed && !c.keyframes.is_empty()
                        }) {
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
                    .map(|fs| {
                        (
                            fs.master_dimmer,
                            fs.master_dimmer_touched,
                            fs.any_cell_dimmer_touched,
                        )
                    })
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

    let has_active_autopilot_fx = active_with_def
        .iter()
        .any(|(inst, _, alpha)| *alpha > 0.0 && runtime.is_autopilot_fx_bank(inst.bank.as_deref()));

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
        (lo_x, (hi_x - lo_x).max(0.0), lo_y, (hi_y - lo_y).max(0.0))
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
        qs.audio_speed_scene_beats.retain(|sid, _| {
            active_with_def
                .iter()
                .any(|(inst, _, _)| inst.scene_id == *sid)
        });
        Some(dt)
    } else {
        None
    };

    for (inst, def, alpha) in active_with_def {
        let t_local = (clock.t_sec - inst.trigger_t_sec).max(0.0);
        let b_local =
            if let (Some(dt_b), Some(qs)) = (dt_beats_audio, quantizer_state.as_deref_mut()) {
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

        // Strip dimmer traits from `__autopilot_color__` when an FX scene is active so
        // static 100% dimmers on Studio Color scenes never clamp underlying FX dimmer chases.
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
                prism_rotation: ov
                    .prism_rotation
                    .map(|v| (MergeOp::Ltp, v.clamp(-1.0, 1.0))),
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
            Some(fs) => cell_state.finalize_cell_state_with_fixture(
                fs,
                runtime.grand_master,
                runtime.blackout,
            ),
            None => cell_state.finalize_cell_state(runtime.grand_master, runtime.blackout),
        }
    }

    (fixture_states, cell_states)
}
