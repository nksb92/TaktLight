use std::collections::HashMap;
use std::str::FromStr;

use crate::mixer::color::{
    parse_hex_to_linear_rgb, CompiledBeamPalette, CompiledColorPalette, CompiledPositionPalette,
};
use crate::mixer::traits::{
    resolve_target_cells_and_fixtures, CellTraitDelta, CellTraitState, FixtureTraitDelta,
    FixtureTraitState, MergeOp, ShutterState,
};
use crate::show::xml::FxElementDef;
use crate::state::plan::RenderPlan;
use crate::state::runtime::RuntimeControl;

use super::super::evaluators::{
    evaluate_motion_2d_phase, evaluate_step_phaser_position, evaluate_strobe_software_on,
    sample_spectrum_band_max_pool, synthesize_24_bands_from_3_band, MotionShape2D,
};
use super::helpers::{
    resolve_element_base_phase, sample_color_palette_linear, ResolvedPaletteOverride,
};

#[allow(clippy::too_many_arguments)]
pub(super) fn fold_extended_fx_element(
    plan: &RenderPlan,
    runtime: &RuntimeControl,
    elem: &FxElementDef,
    effective_target_group: &str,
    scene_alpha: f32,
    t_local: f64,
    b_block: f64,
    cycle_cycles: f64,
    cell_count: usize,
    fixture_index_by_id: &HashMap<&str, usize>,
    cell_to_fixture: &[usize],
    color_map: &HashMap<&str, &CompiledColorPalette>,
    position_map: &HashMap<&str, &CompiledPositionPalette>,
    _beam_map: &HashMap<&str, &CompiledBeamPalette>,
    palette_override: Option<&ResolvedPaletteOverride<'_>>,
    fixture_states: &mut [FixtureTraitState],
    cell_states: &mut [CellTraitState],
) {
    match elem {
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
                    return;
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
        _ => {}
    }
}
