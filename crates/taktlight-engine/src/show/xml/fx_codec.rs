use std::str::FromStr;

use super::super::spatial::OrderRule;
use super::super::ShowError;
use super::schema_fx::{
    FxElementXml, InlineOverridesXml, SceneSequenceStepXml, SceneStackEntryXml, StepPhaserStepXml,
};
use super::types::{
    DurationUnit, FxElementDef, SceneSequenceStepDef, SceneStackEntryDef, SequencePlaybackMode,
    StepPhaserStepDef,
};

// =========================================================================
// Conversions (XML <-> Domain)
// =========================================================================

pub(super) fn parse_csv_strings(raw: Option<String>) -> Vec<String> {
    raw.map(|s| {
        s.split(',')
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .map(str::to_string)
            .collect()
    })
    .unwrap_or_default()
}

pub(super) fn serialize_csv_strings(items: &[String]) -> Option<String> {
    if items.is_empty() {
        None
    } else {
        Some(items.join(","))
    }
}

pub(super) fn parse_csv_f32(raw: Option<String>) -> Vec<f32> {
    raw.map(|s| {
        s.split(',')
            .filter_map(|p| p.trim().parse::<f32>().ok())
            .collect()
    })
    .unwrap_or_default()
}

pub(super) fn serialize_csv_f32(items: &[f32]) -> Option<String> {
    if items.is_empty() {
        None
    } else {
        let joined: Vec<String> = items.iter().map(|v| format!("{v}")).collect();
        Some(joined.join(","))
    }
}

pub(super) fn fx_from_xml(el: FxElementXml) -> Result<FxElementDef, ShowError> {
    match el {
        FxElementXml::StaticTrait {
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
        } => Ok(FxElementDef::StaticTrait {
            trait_name,
            op,
            target_group,
            palette_ref,
            value_start,
            value_end,
            hex_start,
            hex_end,
            shutter_mode,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::Curve1D {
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
        } => Ok(FxElementDef::Curve1D {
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
            inline_colors: parse_csv_strings(inline_colors),
            value_stops: parse_csv_f32(value_stops),
            palette_ref,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::StepChase {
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
        } => Ok(FxElementDef::StepChase {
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
            chase_colors: parse_csv_strings(chase_colors),
            color_mode,
            lead_fade,
            tail_fade,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::SpatialShader2D {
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
        } => Ok(FxElementDef::SpatialShader2D {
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
            inline_colors: parse_csv_strings(inline_colors),
            value_stops: parse_csv_f32(value_stops),
            direction_deg,
            center_x,
            center_y,
            box_half_x,
            box_half_y,
        }),
        FxElementXml::SceneSequence {
            playback_mode,
            random_next_scene,
            clear_color_mix_on_go,
            steps,
        } => {
            let mode = match playback_mode
                .as_deref()
                .map(str::trim)
                .map(|m| m.to_ascii_lowercase())
                .as_deref()
            {
                Some("one_shot") | Some("oneshot") => SequencePlaybackMode::OneShot,
                Some("bounce") => SequencePlaybackMode::Bounce,
                Some("random") => SequencePlaybackMode::Random,
                Some("manual_go") | Some("manual") | Some("go") => SequencePlaybackMode::ManualGo,
                _ => SequencePlaybackMode::Loop,
            };
            let converted_steps = steps
                .into_iter()
                .map(|st| {
                    let unit = match st
                        .duration_unit
                        .as_deref()
                        .map(str::trim)
                        .map(|u| u.to_ascii_lowercase())
                        .as_deref()
                    {
                        Some("seconds") | Some("sec") | Some("s") => DurationUnit::Seconds,
                        _ => DurationUnit::Beats,
                    };
                    SceneSequenceStepDef {
                        scene_id: st.scene_id,
                        duration_value: st.duration_value.max(0.05),
                        duration_unit: unit,
                        fade_sec: st.fade_sec.max(0.0),
                        note: st.note.unwrap_or_default().trim().to_string(),
                    }
                })
                .collect();
            Ok(FxElementDef::SceneSequence {
                playback_mode: mode,
                steps: converted_steps,
                random_next_scene: random_next_scene.unwrap_or(false),
                clear_color_mix_on_go: clear_color_mix_on_go.unwrap_or(false),
            })
        }
        FxElementXml::Motion2D {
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
        } => Ok(FxElementDef::Motion2D {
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
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::Strobe {
            op,
            mode,
            hardware_shutter,
            rate_hz,
            rate_beats,
            duty,
            amplitude,
            flash_color_hex,
            order,
        } => Ok(FxElementDef::Strobe {
            op,
            mode,
            hardware_shutter,
            rate_hz,
            rate_beats,
            duty,
            amplitude,
            flash_color_hex,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::AudioMeter {
            op,
            source,
            color_mode,
            color_hex,
            palette_ref,
            sensitivity,
            peak_hold,
            studio_preview,
            order,
        } => Ok(FxElementDef::AudioMeter {
            op,
            source,
            color_mode,
            color_hex,
            palette_ref,
            sensitivity,
            peak_hold,
            studio_preview,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
        }),
        FxElementXml::StepPhaser {
            op,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            order,
            steps,
        } => Ok(FxElementDef::StepPhaser {
            op,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            order: order.as_deref().map(OrderRule::from_str).transpose()?,
            steps: steps
                .into_iter()
                .map(|s| StepPhaserStepDef {
                    width: s.width,
                    hold: s.hold,
                    transition: s.transition,
                    dimmer: s.dimmer,
                    color: s.color,
                    pan: s.pan,
                    tilt: s.tilt,
                    position_palette_ref: s.position_palette_ref,
                    zoom: s.zoom,
                    focus: s.focus,
                    shutter_mode: s.shutter_mode,
                    shutter_hz: s.shutter_hz,
                })
                .collect(),
        }),
        FxElementXml::SceneStack {
            entries,
            inline_overrides,
        } => {
            let mut overrides = Vec::new();
            if let Some(ov) = inline_overrides {
                for sub in ov.elements {
                    overrides.push(fx_from_xml(sub)?);
                }
            }
            Ok(FxElementDef::SceneStack {
                entries: entries
                    .into_iter()
                    .map(|e| SceneStackEntryDef {
                        scene_id: e.scene_id,
                        muted: e.muted,
                        weight: e.weight.clamp(0.0, 1.0),
                    })
                    .collect(),
                inline_overrides: overrides,
            })
        }
        FxElementXml::AutomationCurve { .. } => Err(ShowError::Xml(
            "AutomationCurve is only valid inside a Timeline Clip".to_string(),
        )),
    }
}

pub(super) fn fx_to_xml(el: &FxElementDef) -> FxElementXml {
    match el {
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
        } => FxElementXml::StaticTrait {
            trait_name: trait_name.clone(),
            op: op.clone(),
            target_group: target_group.clone(),
            palette_ref: palette_ref.clone(),
            value_start: *value_start,
            value_end: *value_end,
            hex_start: hex_start.clone(),
            hex_end: hex_end.clone(),
            shutter_mode: shutter_mode.clone(),
            order: order.map(|o| o.to_string()),
        },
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
        } => FxElementXml::Curve1D {
            trait_name: trait_name.clone(),
            op: op.clone(),
            waveform: waveform.clone(),
            amplitude: *amplitude,
            offset: *offset,
            rate_beats: *rate_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            phase_deg: *phase_deg,
            phase_spread_deg: *phase_spread_deg,
            duty: *duty,
            grayscale: *grayscale,
            color_width: *color_width,
            gradient: *gradient,
            angle_deg: *angle_deg,
            fx_kind_tag: fx_kind_tag.clone(),
            inline_colors: serialize_csv_strings(inline_colors),
            value_stops: serialize_csv_f32(value_stops),
            palette_ref: palette_ref.clone(),
            order: order.map(|o| o.to_string()),
        },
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
        } => FxElementXml::StepChase {
            trait_name: trait_name.clone(),
            op: op.clone(),
            step_beats: *step_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            one_way: *one_way,
            pixels_on: *pixels_on,
            active_ratio: *active_ratio,
            fade: *fade,
            amplitude: *amplitude,
            palette_ref: palette_ref.clone(),
            chase_color_hex: chase_color_hex.clone(),
            bg_color_hex: bg_color_hex.clone(),
            chase_colors: serialize_csv_strings(chase_colors),
            color_mode: color_mode.clone(),
            lead_fade: *lead_fade,
            tail_fade: *tail_fade,
            order: order.map(|o| o.to_string()),
        },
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
        } => FxElementXml::SpatialShader2D {
            trait_name: trait_name.clone(),
            op: op.clone(),
            shader: shader.clone(),
            palette_ref: palette_ref.clone(),
            rate_beats: *rate_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            phase_offset: *phase_offset,
            spatial_freq: *spatial_freq,
            color_width: *color_width,
            gradient: *gradient,
            grayscale: *grayscale,
            transform: transform.clone(),
            inline_colors: serialize_csv_strings(inline_colors),
            value_stops: serialize_csv_f32(value_stops),
            direction_deg: *direction_deg,
            center_x: *center_x,
            center_y: *center_y,
            box_half_x: *box_half_x,
            box_half_y: *box_half_y,
        },
        FxElementDef::SceneSequence {
            playback_mode,
            steps,
            random_next_scene,
            clear_color_mix_on_go,
        } => FxElementXml::SceneSequence {
            playback_mode: Some(match playback_mode {
                SequencePlaybackMode::Loop => "loop".to_string(),
                SequencePlaybackMode::OneShot => "one_shot".to_string(),
                SequencePlaybackMode::Bounce => "bounce".to_string(),
                SequencePlaybackMode::Random => "random".to_string(),
                SequencePlaybackMode::ManualGo => "manual_go".to_string(),
            }),
            random_next_scene: if *random_next_scene { Some(true) } else { None },
            clear_color_mix_on_go: if *clear_color_mix_on_go {
                Some(true)
            } else {
                None
            },
            steps: steps
                .iter()
                .map(|st| SceneSequenceStepXml {
                    scene_id: st.scene_id.clone(),
                    duration_value: st.duration_value,
                    duration_unit: Some(match st.duration_unit {
                        DurationUnit::Beats => "beats".to_string(),
                        DurationUnit::Seconds => "seconds".to_string(),
                    }),
                    fade_sec: st.fade_sec,
                    note: if st.note.trim().is_empty() {
                        None
                    } else {
                        Some(st.note.trim().to_string())
                    },
                })
                .collect(),
        },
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
        } => FxElementXml::Motion2D {
            op: op.clone(),
            shape: shape.clone(),
            center_pan: *center_pan,
            center_tilt: *center_tilt,
            pan_amplitude: *pan_amplitude,
            tilt_amplitude: *tilt_amplitude,
            rate_beats: *rate_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            phase_deg: *phase_deg,
            phase_spread_deg: *phase_spread_deg,
            lissajous_ratio_x: *lissajous_ratio_x,
            lissajous_ratio_y: *lissajous_ratio_y,
            lissajous_phase_deg: *lissajous_phase_deg,
            palette_ref: palette_ref.clone(),
            order: order.map(|o| o.to_string()),
        },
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
        } => FxElementXml::Strobe {
            op: op.clone(),
            mode: mode.clone(),
            hardware_shutter: *hardware_shutter,
            rate_hz: *rate_hz,
            rate_beats: *rate_beats,
            duty: *duty,
            amplitude: *amplitude,
            flash_color_hex: flash_color_hex.clone(),
            order: order.map(|o| o.to_string()),
        },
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
        } => FxElementXml::AudioMeter {
            op: op.clone(),
            source: source.clone(),
            color_mode: color_mode.clone(),
            color_hex: color_hex.clone(),
            palette_ref: palette_ref.clone(),
            sensitivity: *sensitivity,
            peak_hold: *peak_hold,
            studio_preview: *studio_preview,
            order: order.map(|o| o.to_string()),
        },
        FxElementDef::StepPhaser {
            op,
            rate_beats,
            speed_hz,
            rate_cycles,
            phase_deg,
            phase_spread_deg,
            order,
            steps,
        } => FxElementXml::StepPhaser {
            op: op.clone(),
            rate_beats: *rate_beats,
            speed_hz: *speed_hz,
            rate_cycles: *rate_cycles,
            phase_deg: *phase_deg,
            phase_spread_deg: *phase_spread_deg,
            order: order.map(|o| o.to_string()),
            steps: steps
                .iter()
                .map(|s| StepPhaserStepXml {
                    width: s.width,
                    hold: s.hold,
                    transition: s.transition.clone(),
                    dimmer: s.dimmer,
                    color: s.color.clone(),
                    pan: s.pan,
                    tilt: s.tilt,
                    position_palette_ref: s.position_palette_ref.clone(),
                    zoom: s.zoom,
                    focus: s.focus,
                    shutter_mode: s.shutter_mode.clone(),
                    shutter_hz: s.shutter_hz,
                })
                .collect(),
        },
        FxElementDef::SceneStack {
            entries,
            inline_overrides,
        } => FxElementXml::SceneStack {
            entries: entries
                .iter()
                .map(|e| SceneStackEntryXml {
                    scene_id: e.scene_id.clone(),
                    muted: e.muted,
                    weight: e.weight.clamp(0.0, 1.0),
                })
                .collect(),
            inline_overrides: if inline_overrides.is_empty() {
                None
            } else {
                Some(InlineOverridesXml {
                    elements: inline_overrides.iter().map(fx_to_xml).collect(),
                })
            },
        },
    }
}
