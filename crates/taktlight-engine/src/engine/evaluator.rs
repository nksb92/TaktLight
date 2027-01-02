use crate::fx::scene::evaluate_scenes_and_live_layers_with_state;
use crate::mixer::color::{linear_rgb_to_srgb_u8, oklab_to_linear_rgb};
pub use crate::mixer::quantizer::QuantizerState;
use crate::mixer::quantizer::{quantize_fixture_to_dmx, resolve_slot_oklab, software_strobe_gate};
use crate::mixer::traits::ShutterState;
use crate::ofl::expander::{ChannelRole, ChannelTarget};
use crate::ofl::model::{OflColor, OflShutterEffect};
use crate::state::plan::RenderPlan;
use crate::state::runtime::RuntimeControl;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClockInput {
    pub t_sec: f64,
    pub frame_index: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvaluatedUniverse {
    pub universe_id: u16,
    pub dmx: [u8; 512],
}

#[derive(Debug, Clone, PartialEq)]
pub struct EvaluatedFrame {
    pub revision: u64,
    pub t_sec: f64,
    pub universes: Vec<EvaluatedUniverse>,
    pub cell_preview_rgbd: Vec<u8>,
}

pub struct Engine;

#[inline]
fn dmx_to_perceptual_u8(val: u8, gamma: f32) -> u8 {
    if val == 0 {
        return 0;
    }
    let inv_g = 1.0 / gamma.max(0.1);
    (((val as f32) / 255.0).powf(inv_g) * 255.0)
        .round()
        .clamp(0.0, 255.0) as u8
}

impl Engine {
    pub fn evaluate_frame(
        plan: &RenderPlan,
        clock: &ClockInput,
        runtime: &RuntimeControl,
        quantizer_state: &mut QuantizerState,
    ) -> EvaluatedFrame {
        Self::evaluate_frame_with_audio_clock(plan, clock, runtime, quantizer_state, None)
    }

    pub fn evaluate_frame_with_audio_clock(
        plan: &RenderPlan,
        clock: &ClockInput,
        runtime: &RuntimeControl,
        quantizer_state: &mut QuantizerState,
        audio_clock_playhead_sec: Option<f64>,
    ) -> EvaluatedFrame {
        quantizer_state.prepare_for_time(clock.t_sec);

        let master_scale = if runtime.blackout {
            0.0
        } else {
            runtime.grand_master.clamp(0.0, 1.0)
        };

        let mut universes = Vec::with_capacity(plan.universes.len());
        for (idx, uni_cfg) in plan.universes.iter().enumerate() {
            let mut dmx = [0u8; 512];
            if let Some(base) = plan.base_dmx.get(idx) {
                for (ch_idx, &base_val) in base.iter().enumerate() {
                    if base_val > 0 && master_scale > 0.0 {
                        dmx[ch_idx] =
                            ((base_val as f32) * master_scale).round().clamp(0.0, 255.0) as u8;
                    }
                }
            }

            universes.push(EvaluatedUniverse {
                universe_id: uni_cfg.id,
                dmx,
            });
        }

        // Stages 1 to 4: Timeline + Scenes + Layer Stack -> Trait-Space Mixer -> Hardware Quantizer
        let has_identified = runtime.identified_fixture_id.is_some();
        let has_calibration = runtime.calibration_preview.is_some();
        let has_aim_highlight = runtime.aim_highlight.is_some();
        let has_live_override = runtime.flash_strobe_active
            || !runtime.live_fader_values.is_empty()
            || !runtime.live_position_overrides.is_empty()
            || !runtime.live_beam_overrides.is_empty()
            || plan.fixtures.iter().any(|f| f.has_pan_tilt)
            || (runtime.audio_reactive.enabled
                && runtime.audio_reactive.kick_flash_enabled
                && runtime.audio_reactive.kick_pulse > 0.01);
        if !plan.fixtures.is_empty()
            && (has_identified
                || has_calibration
                || has_aim_highlight
                || has_live_override
                || (runtime.active_timeline_id.is_some() && !plan.timelines.is_empty())
                || !runtime.active_scenes.is_empty()
                || !plan.static_layers.is_empty()
                || !runtime.live_layers.is_empty())
        {
            let (mut fx_states, mut cell_states) = evaluate_scenes_and_live_layers_with_state(
                plan,
                clock,
                runtime,
                audio_clock_playhead_sec,
                Some(quantizer_state),
            );

            // Benchtop Locate / Identify override: force target fixture to 100% open white
            // (or quick_color_override_hex when stepping White/Red/Green/Blue in Rig Check).
            if let Some(ref ident_id) = runtime.identified_fixture_id {
                let ident_color = runtime
                    .quick_color_override_hex
                    .as_deref()
                    .and_then(crate::mixer::color::parse_hex_to_linear_rgb)
                    .unwrap_or([1.0, 1.0, 1.0]);
                for (fx_idx, fixture) in plan.fixtures.iter().enumerate() {
                    if fixture.id == *ident_id {
                        fx_states[fx_idx].master_dimmer = 1.0;
                        fx_states[fx_idx].master_dimmer_touched = true;
                        fx_states[fx_idx].shutter = ShutterState::Open;
                        fx_states[fx_idx].shutter_touched = true;
                        fx_states[fx_idx].pan = 0.5;
                        fx_states[fx_idx].pan_touched = true;
                        fx_states[fx_idx].tilt = 0.5;
                        fx_states[fx_idx].tilt_touched = true;
                        fx_states[fx_idx].zoom = 0.5;
                        fx_states[fx_idx].zoom_touched = true;
                        fx_states[fx_idx].focus = 0.5;
                        fx_states[fx_idx].focus_touched = true;
                        fx_states[fx_idx].iris = 1.0;
                        fx_states[fx_idx].iris_touched = true;
                        fx_states[fx_idx].gobo_slot = 0;
                        fx_states[fx_idx].gobo_slot_touched = true;
                        fx_states[fx_idx].prism = 0.0;
                        fx_states[fx_idx].prism_touched = true;
                        fx_states[fx_idx].frost = 0.0;
                        fx_states[fx_idx].frost_touched = true;
                        let start = fixture.cell_start.min(cell_states.len());
                        let end = (fixture.cell_start + fixture.cell_count as usize)
                            .min(cell_states.len());
                        for cell in &mut cell_states[start..end] {
                            cell.dimmer = 1.0;
                            cell.dimmer_touched = true;
                            cell.color = ident_color;
                            cell.color_touched = true;
                        }
                    }
                }
            }

            // Non-destructive Moving Head Aiming Highlight (#106): force open white beam on the
            // focused moving head while preserving its evaluated Pan/Tilt and StageBounds, and
            // optionally dimming unselected heads in the group to 0%.
            if let Some(ref hl) = runtime.aim_highlight {
                for (fx_idx, fixture) in plan.fixtures.iter().enumerate() {
                    if fixture.id == hl.focused_fixture_id {
                        fx_states[fx_idx].master_dimmer = 1.0;
                        fx_states[fx_idx].master_dimmer_touched = true;
                        fx_states[fx_idx].shutter = ShutterState::Open;
                        fx_states[fx_idx].shutter_touched = true;
                        fx_states[fx_idx].iris = 1.0;
                        fx_states[fx_idx].iris_touched = true;
                        fx_states[fx_idx].gobo_slot = 0;
                        fx_states[fx_idx].gobo_slot_touched = true;
                        fx_states[fx_idx].prism = 0.0;
                        fx_states[fx_idx].prism_touched = true;
                        fx_states[fx_idx].frost = 0.0;
                        fx_states[fx_idx].frost_touched = true;
                        let start = fixture.cell_start.min(cell_states.len());
                        let end = (fixture.cell_start + fixture.cell_count as usize)
                            .min(cell_states.len());
                        for cell in &mut cell_states[start..end] {
                            cell.dimmer = 1.0;
                            cell.dimmer_touched = true;
                            cell.color = [1.0, 1.0, 1.0];
                            cell.color_touched = true;
                        }
                    } else if hl.dim_others
                        && hl.group_fixture_ids.iter().any(|id| id == &fixture.id)
                    {
                        fx_states[fx_idx].master_dimmer = 0.0;
                        fx_states[fx_idx].master_dimmer_touched = true;
                        let start = fixture.cell_start.min(cell_states.len());
                        let end = (fixture.cell_start + fixture.cell_count as usize)
                            .min(cell_states.len());
                        for cell in &mut cell_states[start..end] {
                            cell.dimmer = 0.0;
                            cell.dimmer_touched = true;
                        }
                    }
                }
            }

            // Live Moving Head Calibration Preview (#99): force open white beam + raw physical
            // Pan/Tilt jog coordinates (bypassing StageBounds) so operators can aim beams to stage
            // edges and capture Min/Max, with optional symmetric pan mirroring for opposing fixtures.
            if let Some(ref cal) = runtime.calibration_preview {
                let raw_pan = cal.pan.clamp(0.0, 1.0);
                let raw_tilt = cal.tilt.clamp(0.0, 1.0);
                for (fx_idx, fixture) in plan.fixtures.iter().enumerate() {
                    if cal.fixture_ids.iter().any(|id| id == &fixture.id) {
                        let mirrored = cal
                            .mirrored_pan_fixture_ids
                            .iter()
                            .any(|id| id == &fixture.id);
                        fx_states[fx_idx].master_dimmer = 1.0;
                        fx_states[fx_idx].master_dimmer_touched = true;
                        fx_states[fx_idx].shutter = ShutterState::Open;
                        fx_states[fx_idx].shutter_touched = true;
                        fx_states[fx_idx].pan = if mirrored { 1.0 - raw_pan } else { raw_pan };
                        fx_states[fx_idx].pan_touched = true;
                        fx_states[fx_idx].tilt = raw_tilt;
                        fx_states[fx_idx].tilt_touched = true;
                        fx_states[fx_idx].bypass_stage_bounds = true;
                        fx_states[fx_idx].zoom = 0.5;
                        fx_states[fx_idx].zoom_touched = true;
                        fx_states[fx_idx].focus = 0.5;
                        fx_states[fx_idx].focus_touched = true;
                        fx_states[fx_idx].iris = 1.0;
                        fx_states[fx_idx].iris_touched = true;
                        fx_states[fx_idx].gobo_slot = 0;
                        fx_states[fx_idx].gobo_slot_touched = true;
                        fx_states[fx_idx].prism = 0.0;
                        fx_states[fx_idx].prism_touched = true;
                        fx_states[fx_idx].frost = 0.0;
                        fx_states[fx_idx].frost_touched = true;
                        let start = fixture.cell_start.min(cell_states.len());
                        let end = (fixture.cell_start + fixture.cell_count as usize)
                            .min(cell_states.len());
                        for cell in &mut cell_states[start..end] {
                            cell.dimmer = 1.0;
                            cell.dimmer_touched = true;
                            cell.color = [1.0, 1.0, 1.0];
                            cell.color_touched = true;
                        }
                    }
                }
            }

            for (fx_idx, fixture) in plan.fixtures.iter().enumerate() {
                quantize_fixture_to_dmx(
                    fx_idx,
                    fixture,
                    &fx_states[fx_idx],
                    &cell_states,
                    clock.t_sec,
                    quantizer_state,
                    |slot, val| {
                        if let Some(u_idx) = slot.universe_index {
                            if let Some(u) = universes.get_mut(u_idx) {
                                if (1..=512).contains(&slot.dmx_address) {
                                    u.dmx[(slot.dmx_address - 1) as usize] = val;
                                }
                            }
                        }
                    },
                );
            }
        }

        // Stage 4 Step 6.2: Live Raw DMX Faders (0% = Released/Inactive even in LTP mode).
        // Ordered by (priority, trigger_order); scaled by Grand Master / Blackout; below Hazer & Park.
        if !plan.live_faders.is_empty() && !runtime.live_fader_values.is_empty() {
            let mut active_raw: Vec<(&crate::state::plan::CompiledLiveFader, f32, u64)> = plan
                .live_faders
                .iter()
                .filter_map(|f| {
                    if !matches!(
                        f.source,
                        crate::state::plan::CompiledLiveFaderSource::RawDmx { .. }
                    ) {
                        return None;
                    }
                    let lvl = runtime.live_fader_values.get(&f.id).copied().unwrap_or(0.0);
                    if lvl <= 1e-4 {
                        return None;
                    }
                    let order = runtime
                        .live_fader_trigger_order
                        .get(&f.id)
                        .copied()
                        .unwrap_or(0);
                    Some((f, lvl.clamp(0.0, 1.0), order))
                })
                .collect();
            active_raw.sort_by_key(|(f, _, order)| (f.priority, *order));
            for (fader, lvl, _) in active_raw {
                if let crate::state::plan::CompiledLiveFaderSource::RawDmx {
                    ref channels,
                    merge_mode,
                } = fader.source
                {
                    let byte = ((lvl * 255.0 * master_scale).round().clamp(0.0, 255.0)) as u8;
                    for ch_ref in channels {
                        if let Some(u_idx) = ch_ref.universe_index {
                            if let Some(uni) = universes.get_mut(u_idx) {
                                if (1..=512).contains(&ch_ref.channel) {
                                    let slot = &mut uni.dmx[(ch_ref.channel - 1) as usize];
                                    match merge_mode {
                                        crate::show::xml::RawDmxMergeMode::Htp => {
                                            *slot = (*slot).max(byte);
                                        }
                                        crate::show::xml::RawDmxMergeMode::Ltp => {
                                            *slot = byte;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Stage 4 Step 6.3: External Art-Net / sACN DMX Input Merge (HTP / LTP).
        // Blackout zeroes merged external output; Hazer Safety & Channel Park remain strictly above.
        if !runtime.dmx_input_frames.is_empty() && !runtime.blackout {
            for uni in &mut universes {
                if let Some(in_frame) = runtime.dmx_input_frames.get(&uni.universe_id) {
                    let len = in_frame.dmx.len().min(512);
                    match in_frame.merge_mode {
                        crate::protocol::dmx_input::DmxMergeMode::Htp => {
                            for ch in 0..len {
                                uni.dmx[ch] = uni.dmx[ch].max(in_frame.dmx[ch]);
                            }
                        }
                        crate::protocol::dmx_input::DmxMergeMode::Ltp => {
                            uni.dmx[..len].copy_from_slice(&in_frame.dmx[..len]);
                        }
                    }
                }
            }
        }

        // Stage 4 Step 6.5: Atmospheric Hazer/Fogger Safety Lanes
        // Strictly immune to Blackout, Grand Master, Flash/Strobe, and Energy Auto-Pilot.
        // Requires explicit arming interlock and enforces deterministic max_burst_sec auto-cutoff.
        for lane in &plan.hazer_lanes {
            let Some(u_idx) = lane.universe_index else {
                continue;
            };
            let Some(uni) = universes.get_mut(u_idx) else {
                continue;
            };
            let (out_dmx, fan_dmx) = match runtime.hazer_lanes.get(&lane.id) {
                Some(rt) if rt.armed => {
                    let burst_on = rt.is_burst_active_at(clock.t_sec, lane.max_burst_sec);
                    let eff_out = if burst_on {
                        rt.output_level.max(rt.burst_level)
                    } else {
                        rt.output_level
                    };
                    let out_val = ((eff_out.clamp(0.0, 1.0) * (lane.max_output_dmx as f32))
                        .round()
                        .clamp(0.0, lane.max_output_dmx as f32))
                        as u8;
                    let fan_val = ((rt.fan_level.clamp(0.0, 1.0) * 255.0)
                        .round()
                        .clamp(0.0, 255.0)) as u8;
                    (out_val, fan_val)
                }
                _ => (0, 0),
            };
            if (1..=512).contains(&lane.output_channel) {
                uni.dmx[(lane.output_channel - 1) as usize] = out_dmx;
            }
            if let Some(fan_ch) = lane.fan_channel {
                if (1..=512).contains(&fan_ch) {
                    uni.dmx[(fan_ch - 1) as usize] = fan_dmx;
                }
            }
        }

        // Stage 4 Step 7: Session-only Channel Park overrides everything including Blackout & Identify
        for (idx, uni_cfg) in plan.universes.iter().enumerate() {
            for (&(parked_uni, parked_ch), &parked_val) in &runtime.parked_channels {
                if parked_uni == uni_cfg.id && (1..=512).contains(&parked_ch) {
                    universes[idx].dmx[(parked_ch - 1) as usize] = parked_val;
                }
            }
        }

        // Compute cell preview RGBD bytes from live DMX output (supports Channel Park, Color Wheels & Strobe on 2D grid!)
        let mut cell_preview_rgbd = vec![0u8; (plan.cell_count as usize) * 4];
        for (fx_idx, fx) in plan.fixtures.iter().enumerate() {
            let mut fixture_master: Option<u8> = None;
            let mut fixture_wheel_srgb: Option<[u8; 3]> = None;
            let mut fixture_shutter_open = true;

            for ch in &fx.channels {
                if ch.target != ChannelTarget::Fixture {
                    continue;
                }
                let val = ch
                    .universe_index
                    .and_then(|u_idx| universes.get(u_idx))
                    .filter(|_| (1..=512).contains(&ch.dmx_address))
                    .map(|u| u.dmx[(ch.dmx_address - 1) as usize])
                    .unwrap_or(0);
                match &ch.role {
                    ChannelRole::Intensity => {
                        fixture_master = Some(dmx_to_perceptual_u8(val, fx.calibration.gamma));
                    }
                    ChannelRole::WheelSlot { slots, .. } => {
                        if let Some((slot_idx, slot)) = slots
                            .iter()
                            .enumerate()
                            .find(|(_, s)| val >= s.dmx_range[0] && val <= s.dmx_range[1])
                        {
                            let lab_opt = ch
                                .wheel_slot_oklabs
                                .get(slot_idx)
                                .copied()
                                .flatten()
                                .or_else(|| resolve_slot_oklab(slot));
                            if let Some(lab) = lab_opt {
                                fixture_wheel_srgb =
                                    Some(linear_rgb_to_srgb_u8(oklab_to_linear_rgb(lab)));
                            }
                        }
                    }
                    ChannelRole::ShutterStrobe { capabilities } => {
                        if let Some(cap) = capabilities
                            .iter()
                            .find(|c| val >= c.dmx_range[0] && val <= c.dmx_range[1])
                        {
                            match cap.effect {
                                OflShutterEffect::Open => {
                                    fixture_shutter_open = true;
                                }
                                OflShutterEffect::Closed => {
                                    fixture_shutter_open = false;
                                }
                                _ => {
                                    let d0 = cap.dmx_range[0] as f32;
                                    let d1 = cap.dmx_range[1] as f32;
                                    let f_start = cap.speed_start_hz.unwrap_or(1.0);
                                    let f_end = cap.speed_end_hz.unwrap_or(20.0);
                                    let t = if (d1 - d0).abs() > 1e-6 {
                                        ((val as f32 - d0) / (d1 - d0)).clamp(0.0, 1.0)
                                    } else {
                                        0.5
                                    };
                                    let hz = f_start + t * (f_end - f_start);
                                    let st = if cap.random_timing {
                                        ShutterState::RandomStrobe(hz)
                                    } else {
                                        ShutterState::StrobeHz(hz)
                                    };
                                    let (gate, _) = software_strobe_gate(st, clock.t_sec, fx_idx);
                                    fixture_shutter_open = gate > 0.5;
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }

            for local_cell in 0..fx.cell_count {
                let global_cell = fx.cell_start + (local_cell as usize);
                if global_cell * 4 + 3 >= cell_preview_rgbd.len() {
                    continue;
                }
                let mut r: u16 = 0;
                let mut g: u16 = 0;
                let mut b: u16 = 0;
                let mut w: u16 = 0;
                let mut cell_intensity: Option<u8> = None;
                let mut cell_wheel_srgb: Option<[u8; 3]> = None;

                for ch in &fx.channels {
                    let applies = match &ch.target {
                        ChannelTarget::Cell { cell_index, .. } => *cell_index == local_cell,
                        ChannelTarget::Fixture => false,
                    };
                    if !applies {
                        continue;
                    }
                    let val = ch
                        .universe_index
                        .and_then(|u_idx| universes.get(u_idx))
                        .filter(|_| (1..=512).contains(&ch.dmx_address))
                        .map(|u| u.dmx[(ch.dmx_address - 1) as usize])
                        .unwrap_or(0);
                    match &ch.role {
                        ChannelRole::Intensity => {
                            cell_intensity = Some(dmx_to_perceptual_u8(val, fx.calibration.gamma))
                        }
                        ChannelRole::ColorIntensity { color } => match color {
                            OflColor::Red => r = r.max(val as u16),
                            OflColor::Green => g = g.max(val as u16),
                            OflColor::Blue => b = b.max(val as u16),
                            OflColor::White | OflColor::WarmWhite | OflColor::ColdWhite => {
                                w = w.max(val as u16)
                            }
                            OflColor::Amber => {
                                r = r.max(val as u16);
                                g = g.max((val as u16) * 2 / 3);
                            }
                            OflColor::Cyan => {
                                if fx.has_cmy_mixing {
                                    r = r.max(255u16.saturating_sub(val as u16));
                                } else {
                                    g = g.max(val as u16);
                                    b = b.max(val as u16);
                                }
                            }
                            OflColor::Magenta => {
                                if fx.has_cmy_mixing {
                                    g = g.max(255u16.saturating_sub(val as u16));
                                } else {
                                    r = r.max(val as u16);
                                    b = b.max(val as u16);
                                }
                            }
                            OflColor::Yellow => {
                                if fx.has_cmy_mixing {
                                    b = b.max(255u16.saturating_sub(val as u16));
                                } else {
                                    r = r.max(val as u16);
                                    g = g.max(val as u16);
                                }
                            }
                            OflColor::Lime => {
                                r = r.max((val as u16) / 2);
                                g = g.max(val as u16);
                            }
                            OflColor::Uv | OflColor::Indigo => {
                                r = r.max((val as u16) / 3);
                                b = b.max(val as u16);
                            }
                        },
                        ChannelRole::WheelSlot { slots, .. } => {
                            if let Some((slot_idx, slot)) = slots
                                .iter()
                                .enumerate()
                                .find(|(_, s)| val >= s.dmx_range[0] && val <= s.dmx_range[1])
                            {
                                let lab_opt = ch
                                    .wheel_slot_oklabs
                                    .get(slot_idx)
                                    .copied()
                                    .flatten()
                                    .or_else(|| resolve_slot_oklab(slot));
                                if let Some(lab) = lab_opt {
                                    cell_wheel_srgb =
                                        Some(linear_rgb_to_srgb_u8(oklab_to_linear_rgb(lab)));
                                }
                            }
                        }
                        _ => {}
                    }
                }

                let mut rr = dmx_to_perceptual_u8((r + w).min(255) as u8, fx.calibration.gamma);
                let mut gg = dmx_to_perceptual_u8((g + w).min(255) as u8, fx.calibration.gamma);
                let mut bb = dmx_to_perceptual_u8((b + w).min(255) as u8, fx.calibration.gamma);
                if rr == 0 && gg == 0 && bb == 0 {
                    if let Some([wr, wg, wb]) = cell_wheel_srgb.or(fixture_wheel_srgb) {
                        rr = wr;
                        gg = wg;
                        bb = wb;
                    }
                }

                let mut eff_dim = match (cell_intensity, fixture_master) {
                    (Some(ci), Some(fm)) => (((ci as u16) * (fm as u16)) / 255) as u8,
                    (Some(ci), None) => ci,
                    (None, Some(fm)) => fm,
                    (None, None) => {
                        if rr > 0 || gg > 0 || bb > 0 {
                            255
                        } else {
                            0
                        }
                    }
                };
                if !fixture_shutter_open {
                    eff_dim = 0;
                }
                let base_idx = global_cell * 4;
                cell_preview_rgbd[base_idx] = rr;
                cell_preview_rgbd[base_idx + 1] = gg;
                cell_preview_rgbd[base_idx + 2] = bb;
                cell_preview_rgbd[base_idx + 3] = eff_dim;
            }
        }

        quantizer_state.commit_time(clock.t_sec);

        EvaluatedFrame {
            revision: plan.revision,
            t_sec: clock.t_sec,
            universes,
            cell_preview_rgbd,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::show::patch::WhiteMode;

    #[test]
    fn park_overrides_grand_master_and_blackout() {
        let mut plan = RenderPlan::default_studio_plan();
        plan.base_dmx[0][0] = 200;
        plan.base_dmx[0][1] = 100;
        plan.base_dmx[1][4] = 180;

        let mut runtime = RuntimeControl::new();
        runtime.set_grand_master(0.5);
        runtime.set_park(1, 2, Some(255)).unwrap();

        let clock = ClockInput {
            t_sec: 1.0,
            frame_index: 44,
        };
        let mut q = QuantizerState::default();
        let frame = Engine::evaluate_frame(&plan, &clock, &runtime, &mut q);

        assert_eq!(frame.universes[0].dmx[0], 100);
        assert_eq!(frame.universes[0].dmx[1], 255);
        assert_eq!(frame.universes[1].dmx[4], 90);

        runtime.set_blackout(true);
        let frame_bo = Engine::evaluate_frame(&plan, &clock, &runtime, &mut q);
        assert_eq!(frame_bo.universes[0].dmx[0], 0);
        assert_eq!(frame_bo.universes[0].dmx[1], 255);
        assert_eq!(frame_bo.universes[1].dmx[4], 0);
    }

    #[test]
    fn evaluates_live_layers_with_palettes_rgbw_deadzone_and_park_override() {
        use crate::mixer::traits::{MergeOp, SmartControlLayer, SmartLayerTrait};
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{ColorPaletteDef, DimmerPaletteDef, ShowState};

        let library = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.color_palettes.push(ColorPaletteDef {
            id: "pal_white".into(),
            name: "Pure White".into(),
            hex_start: "#FFFFFF".into(),
            hex_end: "#FFFFFF".into(),
            colors: Vec::new(),
        });
        show.dimmer_palettes.push(DimmerPaletteDef {
            id: "dim_full".into(),
            name: "Full".into(),
            value_start: 1.0,
            value_end: 1.0,
        });
        show.patch.push(FixtureInstance {
            id: "fx_tube".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube 1".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration {
                gamma: 2.2,
                min_dimmer_dmx: 10,
                max_dimmer_dmx: 255,
                white_mode: WhiteMode::Replace,
                white_gain: 1.0,
            },
            role: None,
            stage_bounds: Default::default(),
        });

        let plan = compile_render_plan(1, &show, &library).unwrap();
        let mut runtime = RuntimeControl::new();
        runtime.set_live_layers(vec![
            SmartControlLayer {
                id: "l_dim".into(),
                name: "Full Dimmer".into(),
                enabled: true,
                priority: 1,
                trigger_order: 1,
                alpha: 1.0,
                target: "all".into(),
                order_override: None,
                trait_spec: SmartLayerTrait::Dimmer {
                    op: MergeOp::Htp,
                    palette_ref: Some("dim_full".into()),
                    value_start: 0.0,
                    value_end: 0.0,
                },
            },
            SmartControlLayer {
                id: "l_col".into(),
                name: "White Palette".into(),
                enabled: true,
                priority: 1,
                trigger_order: 2,
                alpha: 1.0,
                target: "fx_tube".into(),
                order_override: None,
                trait_spec: SmartLayerTrait::Color {
                    op: MergeOp::Ltp,
                    palette_ref: Some("pal_white".into()),
                    hex_start: "#000000".into(),
                    hex_end: "#000000".into(),
                },
            },
        ]);

        let clock = ClockInput {
            t_sec: 0.0,
            frame_index: 1,
        };
        let mut q = QuantizerState::default();
        let frame = Engine::evaluate_frame(&plan, &clock, &runtime, &mut q);

        // Ch1 = Master Dimmer (fallback 1.0 -> 255), Ch2 = Strobe Open (default 0)
        // Cell 1 RGBW (Ch3..Ch6): pure white with WhiteMode::Replace -> R=0, G=0, B=0, W=255
        assert_eq!(frame.universes[0].dmx[0], 255);
        assert_eq!(frame.universes[0].dmx[2], 0);
        assert_eq!(frame.universes[0].dmx[3], 0);
        assert_eq!(frame.universes[0].dmx[4], 0);
        assert_eq!(frame.universes[0].dmx[5], 255);

        // Park override still overrides Ch3
        runtime.set_park(1, 3, Some(123)).unwrap();
        let parked = Engine::evaluate_frame(&plan, &clock, &runtime, &mut q);
        assert_eq!(parked.universes[0].dmx[2], 123);
    }

    #[test]
    fn golden_frame_cyberpunk_sine_and_step_chase_scene_across_time_steps() {
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::{GridPos, OrderRule};
        use crate::show::xml::{
            ColorPaletteDef, DimmerPaletteDef, DurationUnit, FixtureGroupDef, FxBlockDef,
            FxElementDef, SceneDef, ShowState,
        };

        let library = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.bpm = 120.0;
        show.color_palettes.push(ColorPaletteDef {
            id: "pal_cyber".into(),
            name: "Cyberpunk Dual".into(),
            hex_start: "#FF5500".into(),
            hex_end: "#2255AA".into(),
            colors: Vec::new(),
        });
        show.dimmer_palettes.push(DimmerPaletteDef {
            id: "dim_half".into(),
            name: "Studio 60%".into(),
            value_start: 0.60,
            value_end: 0.60,
        });
        show.patch.push(FixtureInstance {
            id: "fx_201".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube Left".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration {
                gamma: 2.2,
                min_dimmer_dmx: 4,
                max_dimmer_dmx: 255,
                white_mode: WhiteMode::Replace,
                white_gain: 0.85,
            },
            role: None,
            stage_bounds: Default::default(),
        });
        show.groups.push(FixtureGroupDef {
            id: "grp_tubes_cells".into(),
            name: "All Tube Pixels".into(),
            order: OrderRule::CenterOut,
            targets: vec!["fx_201:0..7".into()],
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_cyber_wave".into(),
            name: "Cyberpunk Sine Wave".into(),
            target_group: Some("grp_tubes_cells".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    target_group: None,
                    palette_ref: Some("dim_half".into()),
                    value_start: None,
                    value_end: None,
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: Some("pal_cyber".into()),
                    value_start: None,
                    value_end: None,
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: Some(OrderRule::Mirror),
                },
                FxElementDef::Curve1D {
                    trait_name: "dimmer".into(),
                    op: "add".into(),
                    waveform: "sine".into(),
                    amplitude: 0.40,
                    offset: 0.0,
                    rate_beats: Some(2.0),
                    speed_hz: None,
                    rate_cycles: None,
                    phase_deg: 0.0,
                    phase_spread_deg: 360.0,
                    duty: Some(0.5),
                    grayscale: false,
                    color_width: 1.0,
                    gradient: 1.0,
                    angle_deg: 0.0,
                    fx_kind_tag: None,
                    inline_colors: Vec::new(),
                    value_stops: Vec::new(),
                    palette_ref: None,
                    order: None,
                },
                FxElementDef::StepChase {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    step_beats: Some(0.5),
                    speed_hz: None,
                    rate_cycles: None,
                    one_way: true,
                    pixels_on: None,
                    active_ratio: Some(0.25),
                    fade: 0.20,
                    amplitude: 1.0,
                    palette_ref: None,
                    chase_color_hex: None,
                    bg_color_hex: None,
                    chase_colors: Vec::new(),
                    color_mode: None,
                    lead_fade: None,
                    tail_fade: None,
                    order: None,
                },
            ],
        });
        let scene = SceneDef {
            id: "sc_cyber_wave".into(),
            name: "Cyberpunk Sine Wave".into(),
            bank: Some("main".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.5,
            fade_out_sec: 1.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_cyber_wave".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        show.scenes.push(scene.clone());

        let plan = compile_render_plan(1, &show, &library).unwrap();
        let mut rt = RuntimeControl::new();
        rt.trigger_scene(&scene, 0.0);

        let mut q = QuantizerState::default();
        let f0 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut q,
        );
        let f25 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.25,
                frame_index: 11,
            },
            &rt,
            &mut q,
        );
        let f50 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.5,
                frame_index: 22,
            },
            &rt,
            &mut q,
        );
        let f100 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 44,
            },
            &rt,
            &mut q,
        );

        // Determinism check: evaluating out-of-order returns byte-identical result
        let f50_repeat = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.5,
                frame_index: 22,
            },
            &rt,
            &mut q,
        );
        assert_eq!(f50.universes[0].dmx, f50_repeat.universes[0].dmx);

        // At t=0.0s (fade_in=0.5 -> alpha=0.0): Master=0, Shutter=Open(11), all cells=0
        assert_eq!(f0.universes[0].dmx[0], 0);
        assert_eq!(f0.universes[0].dmx[1], 11);
        assert_eq!(&f0.universes[0].dmx[2..34], &[0u8; 32]);

        // Fade-in strictly increases energy from t=0.25 to t=0.50
        let sum25: u32 = f25.universes[0].dmx[2..34].iter().map(|&b| b as u32).sum();
        let sum50: u32 = f50.universes[0].dmx[2..34].iter().map(|&b| b as u32).sum();
        assert!(sum25 > 0 && sum50 > sum25);
        assert_eq!(f25.universes[0].dmx[0], 255);
        assert_eq!(f50.universes[0].dmx[0], 255);

        // Pixel 0 (u_mirror=0.0 -> #FF5500 orange) vs Pixel 3 (center -> u_mirror=1.0 -> #2255AA blue)
        assert_ne!(&f50.universes[0].dmx[2..6], &f50.universes[0].dmx[14..18]);

        // Time evolution changes chase/wave state between t=0.5s and t=1.0s
        assert_ne!(&f50.universes[0].dmx[2..34], &f100.universes[0].dmx[2..34]);

        const GOLDEN_F50: [u8; 34] = [
            255, 11, 255, 26, 0, 0, 85, 4, 0, 45, 5, 0, 5, 10, 0, 4, 7, 6, 0, 4, 7, 6, 5, 0, 5, 10,
            85, 4, 0, 45, 255, 26, 0, 0,
        ];
        const GOLDEN_F100: [u8; 34] = [
            255, 11, 255, 26, 0, 0, 7, 4, 0, 5, 8, 0, 6, 28, 0, 5, 41, 27, 0, 5, 41, 27, 8, 0, 6,
            28, 7, 4, 0, 5, 255, 26, 0, 0,
        ];
        assert_eq!(&f50.universes[0].dmx[0..34], &GOLDEN_F50);
        assert_eq!(&f100.universes[0].dmx[0..34], &GOLDEN_F100);
    }

    #[test]
    fn evaluates_multi_track_timeline_with_clip_fades_and_scene_busking_overlay() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{
            ClipDef, ColorPaletteDef, DurationUnit, FxBlockDef, FxElementDef, SceneDef, ShowState,
            TempoPointDef, TimelineDef, TrackDef,
        };

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.color_palettes.push(ColorPaletteDef {
            id: "pal_orange".into(),
            name: "Orange".into(),
            hex_start: "#FF5500".into(),
            hex_end: "#FF5500".into(),
            colors: Vec::new(),
        });
        show.color_palettes.push(ColorPaletteDef {
            id: "pal_blue".into(),
            name: "Blue".into(),
            hex_start: "#0044FF".into(),
            hex_end: "#0044FF".into(),
            colors: Vec::new(),
        });
        show.patch.push(FixtureInstance {
            id: "fx_201".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos {
                x: 0.5,
                y: 0.5,
                rotation: 0.0,
                scale_x: 0.4,
                scale_y: 0.04,
            },
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_orange".into(),
            name: "Orange".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    target_group: None,
                    palette_ref: None,
                    value_start: Some(1.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: Some("pal_orange".into()),
                    value_start: Some(0.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
            ],
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_blue".into(),
            name: "Blue Busk".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    target_group: None,
                    palette_ref: None,
                    value_start: Some(1.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: Some("pal_blue".into()),
                    value_start: Some(0.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
            ],
        });
        show.scenes.push(SceneDef {
            id: "sc_blue".into(),
            name: "Blue".into(),
            bank: Some("busk".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.5,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_blue".into()],
            timeline_ref: None,
            flash_mode: false,
        });
        show.timelines.push(TimelineDef {
            id: "tl_main".into(),
            name: "Main Timeline".into(),
            duration_sec: 30.0,
            grid_offset_sec: 0.0,
            tempo_map: vec![TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            }],
            audio_track: None,
            loop_timeline: false,
            tracks: vec![
                TrackDef {
                    id: "trk_1".into(),
                    name: "Base Orange".into(),
                    target_group: Some("all".into()),
                    clips: vec![ClipDef {
                        ref_block: Some("blk_orange".into()),
                        start_sec: 1.0,
                        duration_sec: 4.0,
                        fade_in_sec: 0.0,
                        fade_out_sec: 0.0,
                        inline_fx: Vec::new(),
                        ..Default::default()
                    }],
                    ..Default::default()
                },
                TrackDef {
                    id: "trk_2".into(),
                    name: "Upper White Inline".into(),
                    target_group: Some("all".into()),
                    clips: vec![ClipDef {
                        ref_block: None,
                        start_sec: 2.0,
                        duration_sec: 2.0,
                        fade_in_sec: 0.0,
                        fade_out_sec: 0.0,
                        inline_fx: vec![
                            FxElementDef::StaticTrait {
                                trait_name: "dimmer".into(),
                                op: "htp".into(),
                                target_group: None,
                                palette_ref: None,
                                value_start: Some(1.0),
                                value_end: Some(1.0),
                                hex_start: None,
                                hex_end: None,
                                shutter_mode: None,
                                order: None,
                            },
                            FxElementDef::StaticTrait {
                                trait_name: "color".into(),
                                op: "ltp".into(),
                                target_group: None,
                                palette_ref: Some("pal_blue".into()),
                                value_start: Some(0.0),
                                value_end: Some(1.0),
                                hex_start: None,
                                hex_end: None,
                                shutter_mode: None,
                                order: None,
                            },
                        ],
                        ..Default::default()
                    }],
                    ..Default::default()
                },
            ],
            ..Default::default()
        });

        let plan = compile_render_plan(2, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.set_timeline_transport(Some("tl_main".into()), false, Some(1.5), 0.0);
        let mut q = QuantizerState::default();

        // At t_tl = 1.5s: only track 1 Orange clip is active (Ch3 Red high, Ch5 Blue = 0)
        let f_track1 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 1,
            },
            &rt,
            &mut q,
        );
        assert!(f_track1.universes[0].dmx[2] > 200);
        assert_eq!(f_track1.universes[0].dmx[4], 0);

        // At t_tl = 2.5s: track 2 sits on top of track 1 (LTP Blue overrides Orange)
        rt.seek_timeline(2.5, 0.0);
        let f_track2 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 2,
            },
            &rt,
            &mut q,
        );
        assert!(f_track2.universes[0].dmx[4] > 200);
        assert_eq!(f_track2.universes[0].dmx[2], 0);

        // Trigger a live busk scene on top of Track 1 at t_tl = 1.5s -> Scene overrides Timeline!
        rt.seek_timeline(1.5, 10.0);
        rt.trigger_scene(&show.scenes[0], 10.0);
        let f_busk = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 10.0,
                frame_index: 3,
            },
            &rt,
            &mut q,
        );
        assert!(f_busk.universes[0].dmx[4] > 200);
    }

    #[test]
    fn single_gamma_preserves_orange_and_blue_dmx_and_srgb_preview_roundtrip() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{
            ColorPaletteDef, DurationUnit, FxBlockDef, FxElementDef, SceneDef, ShowState,
        };

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.color_palettes.push(ColorPaletteDef {
            id: "pal_o".into(),
            name: "Orange".into(),
            hex_start: "#FF5500".into(),
            hex_end: "#FF5500".into(),
            colors: vec!["#FF5500".into(), "#FF5500".into()],
        });
        show.patch.push(FixtureInstance {
            id: "fx_1".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration {
                gamma: 2.2,
                min_dimmer_dmx: 0,
                max_dimmer_dmx: 255,
                white_mode: WhiteMode::Off,
                white_gain: 1.0,
            },
            role: None,
            stage_bounds: Default::default(),
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_o".into(),
            name: "Orange".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    target_group: None,
                    palette_ref: None,
                    value_start: Some(1.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: Some("pal_o".into()),
                    value_start: Some(0.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
            ],
        });
        let sc = SceneDef {
            id: "sc_o".into(),
            name: "Orange".into(),
            bank: Some("Bank 1".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_o".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        show.scenes.push(sc.clone());

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.trigger_scene(&sc, 0.0);
        let mut q = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut q,
        );
        // Single gamma 2.2 on #FF5500 (G=85/255 = 1/3 -> (1/3)^2.2 * 255 ~= 23, NOT 1!)
        assert_eq!(frame.universes[0].dmx[2], 255);
        assert!(frame.universes[0].dmx[3] >= 20 && frame.universes[0].dmx[3] <= 26);
        assert_eq!(frame.universes[0].dmx[4], 0);
        // Inverse-gamma 2D preview reconstructs ~85 for green channel
        assert_eq!(frame.cell_preview_rgbd[0], 255);
        assert!((frame.cell_preview_rgbd[1] as i16 - 85).abs() <= 4);
        assert_eq!(frame.cell_preview_rgbd[2], 0);
        assert_eq!(frame.cell_preview_rgbd[3], 255);
    }

    #[test]
    fn color_only_scene_stays_strictly_dark_until_dimmer_or_master_raised() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{
            ColorPaletteDef, DurationUnit, FxBlockDef, FxElementDef, SceneDef, ShowState,
        };

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.color_palettes.push(ColorPaletteDef {
            id: "pal_red".into(),
            name: "Red".into(),
            hex_start: "#FF0000".into(),
            hex_end: "#FF0000".into(),
            colors: Vec::new(),
        });
        show.patch.push(FixtureInstance {
            id: "fx_1".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_col_only".into(),
            name: "Color Only".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: Some("pal_red".into()),
                value_start: Some(0.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            }],
        });
        let sc_col = SceneDef {
            id: "sc_col".into(),
            name: "Color Only".into(),
            bank: Some("main".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_col_only".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        show.scenes.push(sc_col.clone());

        show.fx_library.push(FxBlockDef {
            id: "blk_master".into(),
            name: "Master Overlay".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::StaticTrait {
                trait_name: "master_dimmer".into(),
                op: "htp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(1.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            }],
        });
        let sc_master = SceneDef {
            id: "sc_master".into(),
            name: "Master Overlay".into(),
            bank: Some("overlay".into()),
            target_group: None,
            priority: 20,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_master".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        show.scenes.push(sc_master.clone());

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.trigger_scene(&sc_col, 0.0);
        let mut q = QuantizerState::default();

        // Color-only scene without any dimmer keeps Master Dimmer = 0 and pixel output = 0
        let f_dark = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut q,
        );
        assert_eq!(f_dark.universes[0].dmx[0], 0);
        assert_eq!(f_dark.universes[0].dmx[2], 0);
        assert_eq!(f_dark.cell_preview_rgbd[3], 0);

        // Triggering Master Dimmer overlay lights up the red color!
        rt.trigger_scene(&sc_master, 0.0);
        let f_lit = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 1,
            },
            &rt,
            &mut q,
        );
        assert_eq!(f_lit.universes[0].dmx[0], 255);
        assert_eq!(f_lit.universes[0].dmx[2], 255);
        assert_eq!(f_lit.cell_preview_rgbd[0], 255);
        assert_eq!(f_lit.cell_preview_rgbd[3], 255);
    }

    #[test]
    fn scene_duration_seconds_vs_beats_controls_fx_cycle_length() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{DurationUnit, FxBlockDef, FxElementDef, SceneDef, ShowState};

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.bpm = 60.0; // 1 beat = 1.0 sec
        show.patch.push(FixtureInstance {
            id: "fx_1".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration {
                gamma: 1.0,
                white_mode: WhiteMode::Off,
                ..FixtureCalibration::default()
            },
            role: None,
            stage_bounds: Default::default(),
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_saw".into(),
            name: "Saw Curve".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: None,
                    value_start: None,
                    value_end: None,
                    hex_start: Some("#FFFFFF".into()),
                    hex_end: Some("#FFFFFF".into()),
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::Curve1D {
                    trait_name: "dimmer".into(),
                    op: "ltp".into(),
                    waveform: "saw".into(),
                    amplitude: 1.0,
                    offset: 0.0,
                    rate_beats: None,
                    speed_hz: None,
                    rate_cycles: Some(1.0),
                    phase_deg: 0.0,
                    phase_spread_deg: 0.0,
                    duty: None,
                    grayscale: false,
                    color_width: 1.0,
                    gradient: 1.0,
                    angle_deg: 0.0,
                    fx_kind_tag: Some("curve_fx".into()),
                    inline_colors: Vec::new(),
                    value_stops: Vec::new(),
                    palette_ref: None,
                    order: None,
                },
            ],
        });
        let sc_sec = SceneDef {
            id: "sc_sec".into(),
            name: "2 Sec Scene".into(),
            bank: Some("main".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 2.0,
            duration_unit: DurationUnit::Seconds,
            block_refs: vec!["blk_saw".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        show.scenes.push(sc_sec.clone());

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.set_live_bpm(60.0, 0.0);
        rt.trigger_scene(&sc_sec, 0.0);
        let mut q = QuantizerState::default();

        // At t=1.0s with duration_value=2.0 Seconds, cycle phase is 0.5 -> saw ~ 128
        let f_half = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 1,
            },
            &rt,
            &mut q,
        );
        assert!((f_half.universes[0].dmx[2] as i16 - 128).abs() <= 2);

        // At t=1.5s -> phase 0.75 -> saw ~ 191 (independent of BPM since unit is Seconds)
        rt.set_live_bpm(180.0, 1.0);
        let f_three_quarter = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.5,
                frame_index: 2,
            },
            &rt,
            &mut q,
        );
        assert!((f_three_quarter.universes[0].dmx[2] as i16 - 191).abs() <= 2);
    }

    #[test]
    fn all_six_fx_scene_types_adapt_parameters_and_produce_plausible_dmx() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::{GridPos, OrderRule};
        use crate::show::xml::{DurationUnit, FxBlockDef, FxElementDef, SceneDef, ShowState};

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let eval_elements = |elements: Vec<FxElementDef>, t_sec: f64| -> EvaluatedFrame {
            let mut show = ShowState::default();
            show.bpm = 120.0;
            show.patch.push(FixtureInstance {
                id: "fx_tube".into(),
                profile: "user/test_tube_8seg.json".into(),
                mode: "34ch Pixel Mode".into(),
                name: "Tube".into(),
                universe: 1,
                address: 1,
                channel_count: 34,
                grid_pos: GridPos {
                    x: 0.5,
                    y: 0.5,
                    rotation: 0.0,
                    scale_x: 0.3,
                    scale_y: 0.05,
                },
                calibration: FixtureCalibration {
                    gamma: 1.0,
                    min_dimmer_dmx: 0,
                    max_dimmer_dmx: 255,
                    white_mode: WhiteMode::Off,
                    white_gain: 1.0,
                },
                role: None,
                stage_bounds: Default::default(),
            });
            show.fx_library.push(FxBlockDef {
                id: "blk_test".into(),
                name: "Test".into(),
                target_group: Some("all".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements,
            });
            let sc = SceneDef {
                id: "sc_test".into(),
                name: "Test".into(),
                bank: Some("Bank 1".into()),
                target_group: None,
                priority: 10,
                fade_in_sec: 0.0,
                fade_out_sec: 0.0,
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec!["blk_test".into()],
                timeline_ref: None,
                flash_mode: false,
            };
            show.scenes.push(sc.clone());
            let plan = compile_render_plan(1, &show, &lib).unwrap();
            let mut rt = RuntimeControl::new();
            rt.trigger_scene(&sc, 0.0);
            let mut q = QuantizerState::default();
            Engine::evaluate_frame(
                &plan,
                &ClockInput {
                    t_sec,
                    frame_index: 1,
                },
                &rt,
                &mut q,
            )
        };

        let static_dim = FxElementDef::StaticTrait {
            trait_name: "dimmer".into(),
            op: "ltp".into(),
            target_group: None,
            palette_ref: None,
            value_start: Some(1.0),
            value_end: Some(1.0),
            hex_start: None,
            hex_end: None,
            shutter_mode: None,
            order: None,
        };
        let static_white = FxElementDef::StaticTrait {
            trait_name: "color".into(),
            op: "ltp".into(),
            target_group: None,
            palette_ref: None,
            value_start: Some(0.0),
            value_end: Some(1.0),
            hex_start: Some("#FFFFFF".into()),
            hex_end: Some("#FFFFFF".into()),
            shutter_mode: None,
            order: None,
        };
        let cell_rgb = |f: &EvaluatedFrame, idx: usize| -> [u8; 3] {
            let b = 2 + idx * 4;
            [
                f.universes[0].dmx[b],
                f.universes[0].dmx[b + 1],
                f.universes[0].dmx[b + 2],
            ]
        };

        // 1. FX-01: color_fx (color spread, time evolution, grayscale, direction reversal)
        let color_fx = FxElementDef::Curve1D {
            trait_name: "color".into(),
            op: "ltp".into(),
            waveform: "saw".into(),
            amplitude: 1.0,
            offset: 0.0,
            rate_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            phase_deg: 0.0,
            phase_spread_deg: 360.0,
            duty: None,
            grayscale: false,
            color_width: 1.0,
            gradient: 1.0,
            angle_deg: 0.0,
            fx_kind_tag: Some("color_fx".into()),
            inline_colors: vec!["#FF0000".into(), "#00FF00".into(), "#0000FF".into()],
            value_stops: Vec::new(),
            palette_ref: None,
            order: Some(OrderRule::Linear),
        };
        let f_cfx0 = eval_elements(vec![static_dim.clone(), color_fx.clone()], 0.0);
        let f_cfx1 = eval_elements(vec![static_dim.clone(), color_fx.clone()], 0.5);
        assert_ne!(cell_rgb(&f_cfx0, 0), cell_rgb(&f_cfx0, 3));
        assert_ne!(
            f_cfx0.universes[0].dmx[2..34],
            f_cfx1.universes[0].dmx[2..34]
        );

        let mut color_fx_gray = color_fx.clone();
        if let FxElementDef::Curve1D {
            ref mut grayscale, ..
        } = color_fx_gray
        {
            *grayscale = true;
        }
        let f_gray = eval_elements(vec![static_dim.clone(), color_fx_gray], 0.25);
        for i in 0..8 {
            let [r, g, b] = cell_rgb(&f_gray, i);
            assert!((r as i16 - g as i16).abs() <= 2);
            assert!((g as i16 - b as i16).abs() <= 2);
            assert!(r > 0);
        }

        // 2. FX-02: color_mappings (all 4 shaders, gizmo bounding box, mirror_x)
        for shader in ["linear_sweep", "radial_wave", "pinwheel", "plasma"] {
            let cmap = FxElementDef::SpatialShader2D {
                trait_name: "color".into(),
                op: "ltp".into(),
                shader: shader.into(),
                palette_ref: None,
                rate_beats: None,
                speed_hz: None,
                rate_cycles: Some(1.0),
                phase_offset: None,
                spatial_freq: 1.0,
                color_width: 1.0,
                gradient: 1.0,
                grayscale: false,
                transform: None,
                inline_colors: vec!["#FF0000".into(), "#00FF00".into(), "#0000FF".into()],
                value_stops: Vec::new(),
                direction_deg: 0.0,
                center_x: 0.5,
                center_y: 0.5,
                box_half_x: None,
                box_half_y: None,
            };
            let f0 = eval_elements(vec![static_dim.clone(), cmap.clone()], 0.0);
            let f1 = eval_elements(vec![static_dim.clone(), cmap], 0.5);
            assert!(f0.universes[0].dmx[2..34].iter().any(|&v| v > 0));
            assert_ne!(f0.universes[0].dmx[2..34], f1.universes[0].dmx[2..34]);
        }
        let cmap_oob = FxElementDef::SpatialShader2D {
            trait_name: "color".into(),
            op: "ltp".into(),
            shader: "linear_sweep".into(),
            palette_ref: None,
            rate_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            phase_offset: None,
            spatial_freq: 1.0,
            color_width: 1.0,
            gradient: 1.0,
            grayscale: false,
            transform: None,
            inline_colors: vec!["#FF0000".into(), "#0000FF".into()],
            value_stops: Vec::new(),
            direction_deg: 0.0,
            center_x: 0.99,
            center_y: 0.99,
            box_half_x: None,
            box_half_y: None,
        };
        let f_oob = eval_elements(vec![static_dim.clone(), cmap_oob], 0.0);
        assert!(f_oob.universes[0].dmx[2..34].iter().all(|&v| v == 0));

        // Wide scale (spatial_freq = 0.25 => pattern_scale = 4.0 => box_half_norm = 0.8) covers cells beyond 0.45 from center
        let cmap_wide = FxElementDef::SpatialShader2D {
            trait_name: "color".into(),
            op: "ltp".into(),
            shader: "linear_sweep".into(),
            palette_ref: None,
            rate_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            phase_offset: None,
            spatial_freq: 0.25,
            color_width: 1.0,
            gradient: 1.0,
            grayscale: false,
            transform: None,
            inline_colors: vec!["#FF0000".into(), "#0000FF".into()],
            value_stops: Vec::new(),
            direction_deg: 0.0,
            center_x: 0.99,
            center_y: 0.5,
            box_half_x: None,
            box_half_y: None,
        };
        let f_wide = eval_elements(vec![static_dim.clone(), cmap_wide], 0.0);
        assert!(f_wide.universes[0].dmx[2..34].iter().any(|&v| v > 0));

        // 3. FX-03: chaser_fx (pixels_on, one_way bounce, fade, reverse order)
        let make_chase =
            |pixels_on: u16, one_way: bool, fade: f32, order: OrderRule| FxElementDef::StepChase {
                trait_name: "dimmer".into(),
                op: "ltp".into(),
                step_beats: None,
                speed_hz: None,
                rate_cycles: Some(1.0),
                one_way,
                pixels_on: Some(pixels_on),
                active_ratio: None,
                fade,
                amplitude: 1.0,
                palette_ref: None,
                chase_color_hex: None,
                bg_color_hex: None,
                chase_colors: Vec::new(),
                color_mode: None,
                lead_fade: None,
                tail_fade: None,
                order: Some(order),
            };
        let f_c1 = eval_elements(
            vec![
                static_white.clone(),
                make_chase(1, true, 0.0, OrderRule::Linear),
            ],
            0.5,
        );
        let f_c3 = eval_elements(
            vec![
                static_white.clone(),
                make_chase(3, true, 0.0, OrderRule::Linear),
            ],
            0.5,
        );
        let lit_c1 = (0..8).filter(|&i| cell_rgb(&f_c1, i)[0] > 0).count();
        let lit_c3 = (0..8).filter(|&i| cell_rgb(&f_c3, i)[0] > 0).count();
        assert!(lit_c1 >= 1 && lit_c3 > lit_c1);

        let f_b_q1 = eval_elements(
            vec![
                static_white.clone(),
                make_chase(2, false, 0.0, OrderRule::Linear),
            ],
            0.5,
        );
        let f_b_q3 = eval_elements(
            vec![
                static_white.clone(),
                make_chase(2, false, 0.0, OrderRule::Linear),
            ],
            1.5,
        );
        assert_eq!(
            f_b_q1.universes[0].dmx[2..34],
            f_b_q3.universes[0].dmx[2..34]
        );

        // 4. FX-04: value_fx (value_stops, phase_spread_deg=0 sync, gradient=0 stepped)
        let make_val = |stops: Vec<f32>, spread: f32, grad: f32| FxElementDef::Curve1D {
            trait_name: "dimmer".into(),
            op: "ltp".into(),
            waveform: "saw".into(),
            amplitude: 1.0,
            offset: 0.0,
            rate_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            phase_deg: 0.0,
            phase_spread_deg: spread,
            duty: None,
            grayscale: false,
            color_width: 1.0,
            gradient: grad,
            angle_deg: 0.0,
            fx_kind_tag: Some("value_fx".into()),
            inline_colors: Vec::new(),
            value_stops: stops,
            palette_ref: None,
            order: Some(OrderRule::Linear),
        };
        let f_vsync = eval_elements(
            vec![
                static_white.clone(),
                make_val(vec![1.0, 0.5, 0.0], 0.0, 1.0),
            ],
            0.0,
        );
        let r0 = cell_rgb(&f_vsync, 0)[0];
        assert!(r0 > 200);
        assert!((0..8).all(|i| cell_rgb(&f_vsync, i)[0] == r0));

        let f_vstep = eval_elements(
            vec![static_white.clone(), make_val(vec![1.0, 0.0], 360.0, 0.0)],
            0.0,
        );
        assert!((0..8).all(|i| {
            let v = cell_rgb(&f_vstep, i)[0];
            v == 0 || v == 255
        }));

        // 5. FX-05: curve_fx (pulse duty adaptation & amplitude/offset range)
        let make_pulse = |duty: f32| FxElementDef::Curve1D {
            trait_name: "dimmer".into(),
            op: "ltp".into(),
            waveform: "pulse".into(),
            amplitude: 1.0,
            offset: 0.0,
            rate_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            phase_deg: 0.0,
            phase_spread_deg: 0.0,
            duty: Some(duty),
            grayscale: false,
            color_width: 1.0,
            gradient: 1.0,
            angle_deg: 0.0,
            fx_kind_tag: Some("curve_fx".into()),
            inline_colors: Vec::new(),
            value_stops: Vec::new(),
            palette_ref: None,
            order: Some(OrderRule::Linear),
        };
        let f_narrow = eval_elements(vec![static_white.clone(), make_pulse(0.25)], 1.0);
        let f_wide = eval_elements(vec![static_white.clone(), make_pulse(0.75)], 1.0);
        assert_eq!(cell_rgb(&f_narrow, 0)[0], 0);
        assert_eq!(cell_rgb(&f_wide, 0)[0], 255);

        // 6. FX-06: mappings (dimmer spatial_shader_2d with value_stops, mirror_x, bounds)
        let make_dim_map =
            |stops: Vec<f32>, transform: Option<&str>, cx: f32| FxElementDef::SpatialShader2D {
                trait_name: "dimmer".into(),
                op: "ltp".into(),
                shader: "linear_sweep".into(),
                palette_ref: None,
                rate_beats: None,
                speed_hz: None,
                rate_cycles: Some(1.0),
                phase_offset: None,
                spatial_freq: 1.0,
                color_width: 1.0,
                gradient: 1.0,
                grayscale: false,
                transform: transform.map(str::to_string),
                inline_colors: Vec::new(),
                value_stops: stops,
                direction_deg: 0.0,
                center_x: cx,
                center_y: 0.5,
                box_half_x: None,
                box_half_y: None,
            };
        let f_mhalf = eval_elements(
            vec![
                static_white.clone(),
                make_dim_map(vec![0.5, 0.5], None, 0.5),
            ],
            0.0,
        );
        for i in 0..8 {
            let v = cell_rgb(&f_mhalf, i)[0];
            assert!((v as i16 - 128).abs() <= 3, "expected ~128, got {v}");
        }
        let f_mnorm = eval_elements(
            vec![
                static_white.clone(),
                make_dim_map(vec![1.0, 0.2, 0.0], None, 0.5),
            ],
            0.0,
        );
        let f_mmirr = eval_elements(
            vec![
                static_white.clone(),
                make_dim_map(vec![1.0, 0.2, 0.0], Some("mirror_x"), 0.5),
            ],
            0.0,
        );
        assert_ne!(cell_rgb(&f_mnorm, 0)[0], cell_rgb(&f_mmirr, 0)[0]);
        assert_eq!(cell_rgb(&f_mmirr, 0)[0], cell_rgb(&f_mmirr, 7)[0]);
        let f_moob = eval_elements(
            vec![static_white, make_dim_map(vec![1.0, 0.0], None, 0.99)],
            0.0,
        );
        assert!(f_moob.universes[0].dmx[2..34].iter().all(|&v| v == 0));

        // 7. Scalar channel traits (red/green/blue) + master_dimmer parity with TS mixer
        let static_master = FxElementDef::StaticTrait {
            trait_name: "master_dimmer".into(),
            op: "ltp".into(),
            target_group: None,
            palette_ref: None,
            value_start: Some(1.0),
            value_end: Some(1.0),
            hex_start: None,
            hex_end: None,
            shutter_mode: None,
            order: None,
        };
        let red_curve = FxElementDef::Curve1D {
            trait_name: "red".into(),
            op: "ltp".into(),
            waveform: "square".into(),
            amplitude: 1.0,
            offset: 0.0,
            rate_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            phase_deg: 0.0,
            phase_spread_deg: 0.0,
            duty: Some(0.5),
            grayscale: false,
            color_width: 1.0,
            gradient: 1.0,
            angle_deg: 0.0,
            fx_kind_tag: Some("curve_fx".into()),
            inline_colors: Vec::new(),
            value_stops: Vec::new(),
            palette_ref: None,
            order: Some(OrderRule::Linear),
        };
        let f_red = eval_elements(vec![static_master.clone(), red_curve], 0.0);
        assert_eq!(cell_rgb(&f_red, 0), [255, 0, 0]);

        let blue_chase = FxElementDef::StepChase {
            trait_name: "blue".into(),
            op: "ltp".into(),
            step_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            one_way: true,
            pixels_on: Some(8),
            active_ratio: None,
            fade: 0.0,
            amplitude: 1.0,
            palette_ref: None,
            chase_color_hex: None,
            bg_color_hex: None,
            chase_colors: Vec::new(),
            color_mode: None,
            lead_fade: None,
            tail_fade: None,
            order: Some(OrderRule::Linear),
        };
        let f_blue = eval_elements(vec![static_master, blue_chase], 0.0);
        assert_eq!(cell_rgb(&f_blue, 0), [0, 0, 255]);

        let master_chase = FxElementDef::StepChase {
            trait_name: "master_dimmer".into(),
            op: "ltp".into(),
            step_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            one_way: true,
            pixels_on: Some(1),
            active_ratio: None,
            fade: 0.0,
            amplitude: 1.0,
            palette_ref: None,
            chase_color_hex: None,
            bg_color_hex: None,
            chase_colors: Vec::new(),
            color_mode: None,
            lead_fade: None,
            tail_fade: None,
            order: Some(OrderRule::Linear),
        };
        let f_mchase = eval_elements(vec![master_chase], 0.0);
        assert_eq!(f_mchase.universes[0].dmx[0], 255);
    }

    #[test]
    fn edge_cases_zero_and_single_cell_split_universe_dangling_refs_and_xml_dmx_invariance() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::{GridPos, OrderRule};
        use crate::show::xml::{DurationUnit, FxBlockDef, FxElementDef, SceneDef, ShowState};

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();

        // 1. 0-fixture show with active FX scene + dangling palette_ref & target_group -> zero panic, zero DMX
        let mut empty_show = ShowState::default();
        empty_show.fx_library.push(FxBlockDef {
            id: "blk_dangling".into(),
            name: "Dangling".into(),
            target_group: Some("grp_missing".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::Curve1D {
                trait_name: "color".into(),
                op: "ltp".into(),
                waveform: "sine".into(),
                amplitude: 1.0,
                offset: 0.0,
                rate_beats: None,
                speed_hz: None,
                rate_cycles: Some(1.0),
                phase_deg: 0.0,
                phase_spread_deg: 360.0,
                duty: None,
                grayscale: false,
                color_width: 1.0,
                gradient: 1.0,
                angle_deg: 0.0,
                fx_kind_tag: Some("color_fx".into()),
                inline_colors: Vec::new(),
                value_stops: Vec::new(),
                palette_ref: Some("pal_nonexistent".into()),
                order: Some(OrderRule::Linear),
            }],
        });
        let sc_empty = SceneDef {
            id: "sc_empty".into(),
            name: "Empty".into(),
            bank: Some("Bank 1".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 10.0,
            fade_out_sec: 10.0,
            duration_value: 2.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_dangling".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        empty_show.scenes.push(sc_empty.clone());
        let plan_empty = compile_render_plan(1, &empty_show, &lib).unwrap();
        let mut rt_empty = RuntimeControl::new();
        rt_empty.trigger_scene(&sc_empty, 0.0);
        let mut q = QuantizerState::default();
        let f_empty = Engine::evaluate_frame(
            &plan_empty,
            &ClockInput {
                t_sec: 0.5,
                frame_index: 1,
            },
            &rt_empty,
            &mut q,
        );
        assert!(f_empty.universes[0].dmx.iter().all(|&v| v == 0));

        // 2. Split 16-segment RLCV4 across U1.490 -> U2 under color_fx + chaser_fx (pixels_on > cell_count)
        let mut split_show = ShowState::default();
        split_show.patch.push(FixtureInstance {
            id: "fx_rlcv4".into(),
            profile: "user/test_tube_16seg.json".into(),
            mode: "66ch Pixel Mode".into(),
            name: "Split RLCV4".into(),
            universe: 1,
            address: 490,
            channel_count: 66,
            grid_pos: GridPos {
                x: 0.5,
                y: 0.5,
                rotation: 0.0,
                scale_x: 0.3,
                scale_y: 0.05,
            },
            calibration: FixtureCalibration {
                gamma: 1.0,
                min_dimmer_dmx: 0,
                max_dimmer_dmx: 255,
                white_mode: WhiteMode::Off,
                white_gain: 1.0,
            },
            role: None,
            stage_bounds: Default::default(),
        });
        split_show.fx_library.push(FxBlockDef {
            id: "blk_split_fx".into(),
            name: "Split FX".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::Curve1D {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    waveform: "saw".into(),
                    amplitude: 1.0,
                    offset: 0.0,
                    rate_beats: None,
                    speed_hz: None,
                    rate_cycles: Some(1.0),
                    phase_deg: 0.0,
                    phase_spread_deg: 360.0,
                    duty: None,
                    grayscale: false,
                    color_width: 1.0,
                    gradient: 1.0,
                    angle_deg: 0.0,
                    fx_kind_tag: Some("color_fx".into()),
                    inline_colors: vec!["#FF0000".into(), "#00FF00".into(), "#0000FF".into()],
                    value_stops: Vec::new(),
                    palette_ref: None,
                    order: Some(OrderRule::Linear),
                },
                FxElementDef::StepChase {
                    trait_name: "dimmer".into(),
                    op: "ltp".into(),
                    step_beats: None,
                    speed_hz: None,
                    rate_cycles: Some(1.0),
                    one_way: false,
                    pixels_on: Some(99), // > cell_count (16) must clamp cleanly to all on
                    active_ratio: None,
                    fade: 0.25,
                    amplitude: 1.0,
                    palette_ref: None,
                    chase_color_hex: None,
                    bg_color_hex: None,
                    chase_colors: Vec::new(),
                    color_mode: None,
                    lead_fade: None,
                    tail_fade: None,
                    order: Some(OrderRule::Linear),
                },
            ],
        });
        let sc_split = SceneDef {
            id: "sc_split".into(),
            name: "Split Scene".into(),
            bank: Some("Bank 1".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_split_fx".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        split_show.scenes.push(sc_split.clone());

        let plan_before = compile_render_plan(1, &split_show, &lib).unwrap();
        let mut rt_split = RuntimeControl::new();
        rt_split.trigger_scene(&sc_split, 0.0);
        let f_before = Engine::evaluate_frame(
            &plan_before,
            &ClockInput {
                t_sec: 0.35,
                frame_index: 15,
            },
            &rt_split,
            &mut q,
        );
        // Both Universe 1 (head at ch 490..512) and Universe 2 (tail at ch 1..43) must have non-zero DMX
        assert!(f_before.universes[0].dmx[489..512].iter().any(|&v| v > 0));
        assert!(f_before.universes[1].dmx[0..43].iter().any(|&v| v > 0));

        // 3. Full XML export -> import round-trip produces byte-identical DMX output
        let xml = crate::show::xml::serialize_show_xml(&split_show).unwrap();
        let reloaded = crate::show::xml::deserialize_show_xml(&xml).unwrap();
        let plan_after = compile_render_plan(2, &reloaded, &lib).unwrap();
        let f_after = Engine::evaluate_frame(
            &plan_after,
            &ClockInput {
                t_sec: 0.35,
                frame_index: 15,
            },
            &rt_split,
            &mut q,
        );
        assert_eq!(f_before.universes[0].dmx, f_after.universes[0].dmx);
        assert_eq!(f_before.universes[1].dmx, f_after.universes[1].dmx);
    }

    #[test]
    fn static_spatial_shader_2d_freezes_over_time_and_respects_phase_offset() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{DurationUnit, FxBlockDef, FxElementDef, SceneDef, ShowState};

        let mut show = ShowState::default();
        show.bpm = 120.0;
        show.patch.push(FixtureInstance {
            id: "fx_tube".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos {
                x: 0.5,
                y: 0.5,
                rotation: 0.0,
                scale_x: 0.3,
                scale_y: 0.05,
            },
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut q = QuantizerState::default();

        let mut eval_elements = |elements: Vec<FxElementDef>, t_sec: f64| -> EvaluatedFrame {
            let mut s = show.clone();
            s.fx_library.push(FxBlockDef {
                id: "blk_static_map".into(),
                name: "Static Map".into(),
                target_group: Some("all".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements,
            });
            let sc = SceneDef {
                id: "sc_static_map".into(),
                name: "Static Map".into(),
                bank: Some("Bank 1".into()),
                target_group: None,
                priority: 10,
                fade_in_sec: 0.0,
                fade_out_sec: 0.0,
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec!["blk_static_map".into()],
                timeline_ref: None,
                flash_mode: false,
            };
            s.scenes.push(sc.clone());
            let plan = compile_render_plan(1, &s, &lib).unwrap();
            let mut rt = RuntimeControl::new();
            rt.trigger_scene(&sc, 0.0);
            Engine::evaluate_frame(
                &plan,
                &ClockInput {
                    t_sec,
                    frame_index: (t_sec * 44.0) as u64,
                },
                &rt,
                &mut q,
            )
        };

        let static_dim = FxElementDef::StaticTrait {
            trait_name: "dimmer".into(),
            op: "ltp".into(),
            target_group: None,
            palette_ref: None,
            value_start: Some(1.0),
            value_end: Some(1.0),
            hex_start: None,
            hex_end: None,
            shutter_mode: None,
            order: None,
        };
        let static_white = FxElementDef::StaticTrait {
            trait_name: "color".into(),
            op: "ltp".into(),
            target_group: None,
            palette_ref: None,
            value_start: None,
            value_end: None,
            hex_start: Some("#FFFFFF".into()),
            hex_end: Some("#FFFFFF".into()),
            shutter_mode: None,
            order: None,
        };

        // 1. Color mapping with rate_cycles = 0 freezes across time
        let make_color_map = |phase_offset: Option<f32>| FxElementDef::SpatialShader2D {
            trait_name: "color".into(),
            op: "ltp".into(),
            shader: "linear_sweep".into(),
            palette_ref: None,
            rate_beats: None,
            speed_hz: None,
            rate_cycles: Some(0.0),
            phase_offset,
            spatial_freq: 1.0,
            color_width: 1.0,
            gradient: 1.0,
            grayscale: false,
            transform: None,
            inline_colors: vec!["#FF0000".into(), "#00FF00".into(), "#0000FF".into()],
            value_stops: Vec::new(),
            direction_deg: 0.0,
            center_x: 0.5,
            center_y: 0.5,
            box_half_x: None,
            box_half_y: None,
        };
        let c0 = eval_elements(vec![static_dim.clone(), make_color_map(None)], 0.0);
        let c1 = eval_elements(vec![static_dim.clone(), make_color_map(None)], 0.5);
        let c2 = eval_elements(vec![static_dim.clone(), make_color_map(None)], 1.25);
        assert_eq!(c0.universes[0].dmx[2..34], c1.universes[0].dmx[2..34]);
        assert_eq!(c0.universes[0].dmx[2..34], c2.universes[0].dmx[2..34]);
        // Must still have spatial variation across cells
        assert_ne!(c0.universes[0].dmx[2..6], c0.universes[0].dmx[30..34]);

        // phase_offset shifts the static color pattern
        let c_shifted = eval_elements(vec![static_dim, make_color_map(Some(0.5))], 0.0);
        assert_ne!(
            c0.universes[0].dmx[2..34],
            c_shifted.universes[0].dmx[2..34]
        );

        // 2. Dimmer mapping with rate_cycles = 0 freezes across time and shifts with phase_offset
        let make_dim_map = |phase_offset: Option<f32>| FxElementDef::SpatialShader2D {
            trait_name: "dimmer".into(),
            op: "ltp".into(),
            shader: "linear_sweep".into(),
            palette_ref: None,
            rate_beats: None,
            speed_hz: None,
            rate_cycles: Some(0.0),
            phase_offset,
            spatial_freq: 1.0,
            color_width: 1.0,
            gradient: 1.0,
            grayscale: false,
            transform: None,
            inline_colors: Vec::new(),
            value_stops: vec![1.0, 0.0],
            direction_deg: 0.0,
            center_x: 0.5,
            center_y: 0.5,
            box_half_x: None,
            box_half_y: None,
        };
        let d0 = eval_elements(vec![static_white.clone(), make_dim_map(None)], 0.0);
        let d1 = eval_elements(vec![static_white.clone(), make_dim_map(None)], 0.75);
        assert_eq!(d0.universes[0].dmx[2..34], d1.universes[0].dmx[2..34]);

        let d_shifted = eval_elements(vec![static_white, make_dim_map(Some(0.5))], 0.0);
        assert_ne!(
            d0.universes[0].dmx[2..34],
            d_shifted.universes[0].dmx[2..34]
        );
    }

    #[test]
    fn identified_fixture_forces_open_white_and_preview_reflects_wheel_and_strobe() {
        use crate::ofl::expander::{ResolvedWheelSlot, StrobeRange};
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::ShowState;
        use crate::state::plan::{CompiledChannelSlot, CompiledFixture};

        // 1. Identify/Locate forces a patched fixture to full white even with no active scenes
        let library = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.patch.push(FixtureInstance {
            id: "fx_locate".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Locate Tube".into(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        let plan = compile_render_plan(1, &show, &library).unwrap();
        let mut rt = RuntimeControl::new();
        rt.set_identified_fixture(Some("fx_locate".into()));
        let mut q = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 1,
            },
            &rt,
            &mut q,
        );
        assert_eq!(frame.universes[0].dmx[0], 255); // Master dimmer 100%
        assert_eq!(frame.universes[0].dmx[1], 11); // Shutter open
        assert!(frame.universes[0].dmx[5] > 200 || frame.universes[0].dmx[2] > 200);

        // 2. 2D preview resolves WheelSlot color and ShutterStrobe closed/strobe gating
        let mut wheel_plan = RenderPlan::default_studio_plan();
        let mut fx = CompiledFixture {
            id: "fx_wheel".into(),
            name: "Wheel Spot".into(),
            profile: "test".into(),
            mode: "3ch".into(),
            calibration: FixtureCalibration {
                gamma: 1.0,
                min_dimmer_dmx: 0,
                max_dimmer_dmx: 255,
                white_mode: WhiteMode::Off,
                white_gain: 1.0,
            },
            role: None,
            cell_start: 0,
            cell_count: 1,
            channels: vec![
                CompiledChannelSlot {
                    universe_id: 1,
                    universe_index: Some(0),
                    dmx_address: 1,
                    name: "Dimmer".into(),
                    default_value: 255,
                    target: ChannelTarget::Fixture,
                    role: ChannelRole::Intensity,
                    fine_channel_offset: None,
                    wheel_slot_oklabs: Vec::new(),
                },
                CompiledChannelSlot {
                    universe_id: 1,
                    universe_index: Some(0),
                    dmx_address: 2,
                    name: "Color Wheel".into(),
                    default_value: 25,
                    target: ChannelTarget::Fixture,
                    role: ChannelRole::WheelSlot {
                        wheel_name: Some("Color".into()),
                        slots: vec![
                            ResolvedWheelSlot {
                                slot_number: 1,
                                dmx_range: [0, 19],
                                name: Some("Open".into()),
                                colors_hex: vec!["#FFFFFF".into()],
                            },
                            ResolvedWheelSlot {
                                slot_number: 2,
                                dmx_range: [20, 39],
                                name: Some("Red".into()),
                                colors_hex: vec!["#FF0000".into()],
                            },
                        ],
                    },
                    fine_channel_offset: None,
                    wheel_slot_oklabs: Vec::new(),
                },
                CompiledChannelSlot {
                    universe_id: 1,
                    universe_index: Some(0),
                    dmx_address: 3,
                    name: "Shutter".into(),
                    default_value: 10,
                    target: ChannelTarget::Fixture,
                    role: ChannelRole::ShutterStrobe {
                        capabilities: vec![
                            StrobeRange {
                                dmx_range: [0, 7],
                                effect: OflShutterEffect::Closed,
                                random_timing: false,
                                speed_start_hz: None,
                                speed_end_hz: None,
                            },
                            StrobeRange {
                                dmx_range: [8, 15],
                                effect: OflShutterEffect::Open,
                                random_timing: false,
                                speed_start_hz: None,
                                speed_end_hz: None,
                            },
                        ],
                    },
                    fine_channel_offset: None,
                    wheel_slot_oklabs: Vec::new(),
                },
            ],
            has_hardware_shutter: false,
            fixture_has_master_intensity: false,
            has_fixture_white: false,
            has_pan_tilt: false,
            has_cmy_mixing: false,
            has_color_mixing_or_wheel: false,
            has_optical_traits: false,
            stage_bounds: Default::default(),
            cell_has_dedicated_intensity: Vec::new(),
            cell_has_white: Vec::new(),
        };
        fx.compute_precomputed_flags();
        wheel_plan.fixtures = vec![fx];
        wheel_plan.cell_count = 1;
        wheel_plan.base_dmx[0][0] = 255;
        wheel_plan.base_dmx[0][1] = 25; // Red wheel slot
        wheel_plan.base_dmx[0][2] = 10; // Shutter open

        let rt_open = RuntimeControl::new();
        let f_open = Engine::evaluate_frame(
            &wheel_plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 1,
            },
            &rt_open,
            &mut q,
        );
        assert!(f_open.cell_preview_rgbd[0] > 240); // R
        assert!(f_open.cell_preview_rgbd[1] < 10); // G
        assert!(f_open.cell_preview_rgbd[2] < 10); // B
        assert_eq!(f_open.cell_preview_rgbd[3], 255); // Dimmer open

        // Closing shutter zeroes preview dimmer
        wheel_plan.base_dmx[0][2] = 3; // Closed
        let f_closed = Engine::evaluate_frame(
            &wheel_plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 2,
            },
            &rt_open,
            &mut q,
        );
        assert_eq!(f_closed.cell_preview_rgbd[3], 0);
    }

    #[test]
    fn timeline_clip_speed_and_dimmer_automation_modulates_dmx_and_color_mappings() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{
            AutomationCurveDef, AutomationKeyframeDef, AutomationTarget, ClipDef, FxBlockDef,
            FxElementDef, KeyframeInterpolation, ShowState, TempoPointDef, TimelineDef, TrackDef,
        };

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let make_show = |speed_val: Option<f32>, dimmer_val: Option<f32>| {
            let mut show = ShowState::default();
            show.bpm = 120.0;
            show.patch.push(FixtureInstance {
                id: "fx_1".into(),
                profile: "user/test_tube_8seg.json".into(),
                mode: "34ch Pixel Mode".into(),
                name: "Tube 1".into(),
                universe: 1,
                address: 1,
                channel_count: 34,
                grid_pos: GridPos {
                    x: 0.5,
                    y: 0.5,
                    rotation: 0.0,
                    scale_x: 0.4,
                    scale_y: 0.04,
                },
                calibration: FixtureCalibration::default(),
                role: None,
                stage_bounds: Default::default(),
            });
            show.fx_library.push(FxBlockDef {
                id: "blk_color_map".into(),
                name: "Color Mapping Sweep".into(),
                target_group: Some("all".into()),
                duration_beats: 8.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "htp".into(),
                        target_group: None,
                        palette_ref: None,
                        value_start: Some(1.0),
                        value_end: Some(1.0),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        order: None,
                    },
                    FxElementDef::SpatialShader2D {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        shader: "linear_sweep".into(),
                        palette_ref: None,
                        rate_beats: Some(4.0),
                        speed_hz: None,
                        rate_cycles: None,
                        phase_offset: None,
                        spatial_freq: 1.0,
                        color_width: 1.0,
                        gradient: 1.0,
                        grayscale: false,
                        transform: None,
                        inline_colors: vec!["#FF0000".into(), "#0000FF".into()],
                        value_stops: Vec::new(),
                        direction_deg: 0.0,
                        center_x: 0.5,
                        center_y: 0.5,
                        box_half_x: None,
                        box_half_y: None,
                    },
                ],
            });

            let mut curves = Vec::new();
            if let Some(sv) = speed_val {
                curves.push(AutomationCurveDef {
                    target: AutomationTarget::Speed,
                    keyframes: vec![
                        AutomationKeyframeDef {
                            time_sec: 0.0,
                            value: sv,
                            interpolation: KeyframeInterpolation::Linear,
                            out_handle: None,
                            in_handle: None,
                        },
                        AutomationKeyframeDef {
                            time_sec: 4.0,
                            value: sv,
                            interpolation: KeyframeInterpolation::Linear,
                            out_handle: None,
                            in_handle: None,
                        },
                    ],
                });
            }
            if let Some(dv) = dimmer_val {
                curves.push(AutomationCurveDef {
                    target: AutomationTarget::Dimmer,
                    keyframes: vec![
                        AutomationKeyframeDef {
                            time_sec: 0.0,
                            value: dv,
                            interpolation: KeyframeInterpolation::Linear,
                            out_handle: None,
                            in_handle: None,
                        },
                        AutomationKeyframeDef {
                            time_sec: 4.0,
                            value: dv,
                            interpolation: KeyframeInterpolation::Linear,
                            out_handle: None,
                            in_handle: None,
                        },
                    ],
                });
            }

            show.timelines.push(TimelineDef {
                id: "tl_auto".into(),
                name: "Auto TL".into(),
                duration_sec: 8.0,
                grid_offset_sec: 0.0,
                tempo_map: vec![TempoPointDef {
                    at_sec: 0.0,
                    bpm: 120.0,
                }],
                tracks: vec![TrackDef {
                    id: "trk_1".into(),
                    name: "Color Track".into(),
                    target_group: Some("all".into()),
                    clips: vec![ClipDef {
                        ref_block: Some("blk_color_map".into()),
                        start_sec: 0.0,
                        duration_sec: 4.0,
                        automation_curves: curves,
                        ..Default::default()
                    }],
                    ..Default::default()
                }],
                ..Default::default()
            });
            compile_render_plan(1, &show, &lib).expect("compile plan")
        };

        let plan_1x = make_show(None, None);
        let plan_2x = make_show(Some(2.0), None);
        let plan_dim_half = make_show(None, Some(0.5));
        let plan_dim_zero = make_show(None, Some(0.0));

        // Verify phase LUT was precompiled for 2x speed clip
        assert!(plan_2x.clip_phase_luts[0][0][0].is_some());
        assert!(plan_1x.clip_phase_luts[0][0][0].is_none());

        let mut rt = RuntimeControl::new();
        let mut q = QuantizerState::default();

        // 2x speed at t=0.5s must match 1x speed at t=1.0s for SpatialShader2D Color Mapping!
        rt.set_timeline_transport(Some("tl_auto".into()), false, Some(1.0), 0.0);
        let f_1x_at_1s = Engine::evaluate_frame(
            &plan_1x,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 1,
            },
            &rt,
            &mut q,
        );

        rt.set_timeline_transport(Some("tl_auto".into()), false, Some(0.5), 0.0);
        let f_2x_at_half_s = Engine::evaluate_frame(
            &plan_2x,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 2,
            },
            &rt,
            &mut q,
        );
        // Compare cell 0 RGB channels (indices 2, 3, 4 in 34ch mode after master+strobe)
        for ch in 2..6 {
            let diff = (f_1x_at_1s.universes[0].dmx[ch] as i16
                - f_2x_at_half_s.universes[0].dmx[ch] as i16)
                .abs();
            assert!(
                diff <= 2,
                "Color Mapping SpatialShader2D channel {ch} mismatch: 1x@1s={} vs 2x@0.5s={}",
                f_1x_at_1s.universes[0].dmx[ch],
                f_2x_at_half_s.universes[0].dmx[ch]
            );
        }

        // Dimmer automation curve attenuates output cleanly
        let f_half = Engine::evaluate_frame(
            &plan_dim_half,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 3,
            },
            &rt,
            &mut q,
        );
        let f_zero = Engine::evaluate_frame(
            &plan_dim_zero,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 4,
            },
            &rt,
            &mut q,
        );
        // Master dimmer + RGBW pixel channels are lower at 0.5 and 0 at 0.0 (excluding shutter default on ch1)
        let sum_rgbw = |frame: &EvaluatedFrame| -> u32 {
            frame.universes[0].dmx[2..34]
                .iter()
                .map(|&v| v as u32)
                .sum()
        };
        let sum_full = sum_rgbw(&f_1x_at_1s);
        let sum_half = sum_rgbw(&f_half);
        let sum_zero = sum_rgbw(&f_zero);
        assert!(
            sum_half > 0 && sum_half < sum_full,
            "half={sum_half}, full={sum_full}"
        );
        assert_eq!(f_zero.universes[0].dmx[0], 0);
        assert_eq!(sum_zero, 0);
    }

    #[test]
    fn multi_role_autopilot_isolates_fixture_categories_and_preserves_legacy_fallback() {
        use crate::audio::autopilot::{
            resolve_show_autopilot_profile_with_roles, EnergyAutoPilotConfig,
            EnergyAutoPilotController,
        };
        use crate::audio::energy::EnergyTier;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance, FixtureRole};
        use crate::show::spatial::GridPos;
        use crate::show::xml::ShowState;
        use crate::state::runtime::PaletteOverrideRuntime;
        use std::collections::BTreeMap;

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let make_fx = |id: &str, addr: u16, role: Option<FixtureRole>| FixtureInstance {
            id: id.into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: id.into(),
            universe: 1,
            address: addr,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration {
                gamma: 1.0,
                white_mode: WhiteMode::Off,
                ..FixtureCalibration::default()
            },
            role,
            stage_bounds: Default::default(),
        };

        // 1) Legacy fallback: all role=None compiles global "__auto_*" scenes targeting "all"
        let mut legacy_show = ShowState::default();
        legacy_show.patch.push(make_fx("fx_a", 1, None));
        let legacy_plan = compile_render_plan(1, &legacy_show, &lib).unwrap();
        assert!(legacy_plan.groups.is_empty());
        assert!(legacy_plan
            .scenes
            .iter()
            .any(|s| s.id == "__auto_low_drift" && s.target_group.as_deref() == Some("all")));

        // 2) Mixed categorized rig: Wash + PixelBar + Blinder + Strobe
        let mut show = ShowState::default();
        show.patch
            .push(make_fx("fx_wash", 1, Some(FixtureRole::Wash)));
        show.patch
            .push(make_fx("fx_pixel", 35, Some(FixtureRole::PixelBar)));
        show.patch
            .push(make_fx("fx_blinder", 69, Some(FixtureRole::Blinder)));
        show.patch
            .push(make_fx("fx_strobe", 103, Some(FixtureRole::Strobe)));

        let plan = compile_render_plan(2, &show, &lib).unwrap();
        let roles: Vec<Option<FixtureRole>> = show.patch.iter().map(|f| f.role).collect();
        let prof = resolve_show_autopilot_profile_with_roles(
            &[],
            &[],
            &[],
            &[],
            &BTreeMap::new(),
            &[],
            plan.cell_count as usize,
            &roles,
        );
        let valid_scenes: Vec<String> = plan.scenes.iter().map(|s| s.id.clone()).collect();
        let valid_pals: Vec<String> = plan.color_palettes.iter().map(|p| p.id.clone()).collect();

        let mut ctrl = EnergyAutoPilotController::new(7);
        let mut rt = RuntimeControl::new();
        let mut q = QuantizerState::default();

        // Low tier -> Wash + PixelBar emit DMX, Blinder + Strobe stay dark (0)
        let low_dec = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(prof.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::Low),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&prof),
            &valid_scenes,
            &valid_pals,
            0.0,
        );
        rt.autopilot_managed_bank = Some(low_dec.managed_bank.clone());
        for a in &low_dec.role_lane_actions {
            if let Some(ref sid) = a.trigger_scene_id {
                let sc = plan.scenes.iter().find(|s| s.id == *sid).unwrap();
                rt.trigger_scene_in_bank_with_fade_ex(
                    sc,
                    Some(&a.managed_bank),
                    Some(0.0),
                    false,
                    0.0,
                );
                rt.autopilot_role_banks.push(a.managed_bank.clone());
            }
        }
        let f_low = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 44,
            },
            &rt,
            &mut q,
        );
        let sum_slice = |dmx: &[u8; 512], start_addr: usize| -> u32 {
            // Skip master(0) & shutter(1), sum RGBW pixel bytes
            dmx[(start_addr + 1)..(start_addr + 33)]
                .iter()
                .map(|&v| v as u32)
                .sum()
        };
        assert!(
            sum_slice(&f_low.universes[0].dmx, 1) > 0,
            "Wash should output light in Low"
        );
        assert!(
            sum_slice(&f_low.universes[0].dmx, 35) > 0,
            "PixelBar should output light in Low"
        );
        assert_eq!(
            sum_slice(&f_low.universes[0].dmx, 69),
            0,
            "Blinder must stay dark in Low"
        );
        assert_eq!(
            sum_slice(&f_low.universes[0].dmx, 103),
            0,
            "Strobe must stay dark in Low"
        );

        // High tier -> Blinder & Strobe activate with inline warm/white color preserved under palette_override
        let high_dec = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(prof.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&prof),
            &valid_scenes,
            &valid_pals,
            4.0,
        );
        for a in &high_dec.role_lane_actions {
            if let Some(ref sid) = a.trigger_scene_id {
                let sc = plan.scenes.iter().find(|s| s.id == *sid).unwrap();
                rt.trigger_scene_in_bank_with_fade_ex(
                    sc,
                    Some(&a.managed_bank),
                    Some(0.0),
                    false,
                    2.0,
                );
                if !rt.autopilot_role_banks.contains(&a.managed_bank) {
                    rt.autopilot_role_banks.push(a.managed_bank.clone());
                }
            }
        }
        rt.palette_override = Some(PaletteOverrideRuntime {
            target_bank: Some(high_dec.managed_bank.clone()),
            target_scene_id: None,
            prev_palette_id: None,
            active_palette_id: Some("__auto_pal_ocean".into()),
            fade_start_t_sec: 2.0,
            fade_duration_sec: 0.0,
        });
        let f_high = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 2.01,
                frame_index: 88,
            },
            &rt,
            &mut q,
        );
        // Blinder cell 0 RGB (ch 71..73 -> indices 70,71,72): warm white has strong Red channel
        // even though palette_override is Deep Ocean (#002B66..#00EEFF which has R=0)!
        let blinder_r = f_high.universes[0].dmx[70];
        let strobe_r = f_high.universes[0].dmx[104];
        assert!(
            blinder_r > 100,
            "Blinder must keep warm white R>100 despite ocean palette, got {blinder_r}"
        );
        assert!(
            strobe_r > 100,
            "Strobe must keep crisp white R>100 despite ocean palette, got {strobe_r}"
        );
    }

    fn build_two_tube_timeline_show() -> crate::show::xml::ShowState {
        use crate::show::patch::{FixtureCalibration, FixtureInstance, FixtureRole};
        use crate::show::spatial::{GridPos, OrderRule};
        use crate::show::xml::{ColorPaletteDef, FixtureGroupDef, ShowState};

        let mut show = ShowState::default();
        show.bpm = 120.0;
        show.color_palettes = vec![
            ColorPaletteDef {
                id: "pal_red".into(),
                name: "Red".into(),
                hex_start: "#FF0000".into(),
                hex_end: "#FF0000".into(),
                colors: vec!["#FF0000".into(), "#FF0000".into()],
            },
            ColorPaletteDef {
                id: "pal_blue".into(),
                name: "Blue".into(),
                hex_start: "#0000FF".into(),
                hex_end: "#0000FF".into(),
                colors: vec!["#0000FF".into(), "#0000FF".into()],
            },
        ];
        show.patch = vec![
            FixtureInstance {
                id: "fx_1".into(),
                profile: "user/test_tube_8seg.json".into(),
                mode: "34ch Pixel Mode".into(),
                name: "Tube 1".into(),
                universe: 1,
                address: 1,
                channel_count: 34,
                grid_pos: GridPos {
                    x: 0.25,
                    y: 0.5,
                    rotation: 0.0,
                    scale_x: 0.4,
                    scale_y: 0.05,
                },
                calibration: FixtureCalibration::default(),
                role: Some(FixtureRole::Wash),
                stage_bounds: Default::default(),
            },
            FixtureInstance {
                id: "fx_2".into(),
                profile: "user/test_tube_8seg.json".into(),
                mode: "34ch Pixel Mode".into(),
                name: "Tube 2".into(),
                universe: 1,
                address: 35,
                channel_count: 34,
                grid_pos: GridPos {
                    x: 0.75,
                    y: 0.5,
                    rotation: 0.0,
                    scale_x: 0.4,
                    scale_y: 0.05,
                },
                calibration: FixtureCalibration::default(),
                role: Some(FixtureRole::PixelBar),
                stage_bounds: Default::default(),
            },
        ];
        show.groups = vec![
            FixtureGroupDef {
                id: "grp_1".into(),
                name: "Tube 1".into(),
                order: OrderRule::Linear,
                targets: vec!["fx_1:0..7".into()],
            },
            FixtureGroupDef {
                id: "grp_2".into(),
                name: "Tube 2".into(),
                order: OrderRule::Linear,
                targets: vec!["fx_2:0..7".into()],
            },
        ];
        show
    }

    #[test]
    fn timeline_ref_scene_clip_folds_all_scene_blocks_with_track_scene_block_target_precedence() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::xml::{
            ClipDef, DurationUnit, FxBlockDef, FxElementDef, SceneDef, TimelineDef, TrackDef,
            TrackType,
        };
        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = build_two_tube_timeline_show();
        show.fx_library = vec![
            FxBlockDef {
                id: "blk_dim".into(),
                name: "Dim".into(),
                target_group: Some("grp_2".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "ltp".into(),
                    value_start: Some(1.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: None,
                    order: None,
                }],
            },
            FxBlockDef {
                id: "blk_red".into(),
                name: "Red".into(),
                target_group: None,
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    value_start: None,
                    value_end: None,
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: Some("pal_red".into()),
                    order: None,
                }],
            },
        ];
        show.scenes.push(SceneDef {
            id: "sc_dual".into(),
            name: "Dual".into(),
            bank: Some("FX".into()),
            target_group: Some("grp_1".into()),
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_dim".into(), "blk_red".into()],
            timeline_ref: None,
            flash_mode: false,
        });
        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "Test".into(),
            duration_sec: 10.0,
            grid_offset_sec: 0.0,
            tempo_map: vec![],
            audio_track: None,
            loop_timeline: false,
            loop_region_enabled: false,
            loop_in_sec: None,
            loop_out_sec: None,
            markers: vec![],
            auto_zones: vec![],
            auto_settings: None,
            tracks: vec![TrackDef {
                id: "tr_1".into(),
                name: "FX".into(),
                track_type: TrackType::Effect,
                target_group: None, // Scene target grp_1 beats block target grp_2
                height_px: None,
                clips: vec![ClipDef {
                    ref_scene: Some("sc_dual".into()),
                    start_sec: 0.0,
                    duration_sec: 4.0,
                    ..ClipDef::default()
                }],
            }],
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.active_timeline_id = Some("tl_1".into());
        rt.timeline_playhead_sec = 1.0;
        let mut qs = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        // Tube 1 cell 0 Red (ch 3 -> index 2) lit, Tube 2 (index 36) dark because scene target grp_1 wins over block target grp_2
        assert!(frame.universes[0].dmx[2] > 200);
        assert_eq!(frame.universes[0].dmx[36], 0);

        // Now set track target_group = grp_2 -> track target beats scene target
        show.timelines[0].tracks[0].target_group = Some("grp_2".into());
        let plan2 = compile_render_plan(2, &show, &lib).unwrap();
        let frame2 = Engine::evaluate_frame(
            &plan2,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 2,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(frame2.universes[0].dmx[2], 0);
        assert!(frame2.universes[0].dmx[36] > 200);
    }

    #[test]
    fn timeline_clip_palette_override_reskins_palette_ref_but_not_inline_hex() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::xml::{
            ClipDef, FxBlockDef, FxElementDef, TimelineDef, TrackDef, TrackType,
        };
        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = build_two_tube_timeline_show();
        show.fx_library = vec![
            FxBlockDef {
                id: "blk_pal".into(),
                name: "Pal".into(),
                target_group: Some("grp_1".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "ltp".into(),
                        value_start: Some(1.0),
                        value_end: Some(1.0),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: None,
                        order: None,
                    },
                    FxElementDef::StaticTrait {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        value_start: None,
                        value_end: None,
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: Some("pal_red".into()),
                        order: None,
                    },
                ],
            },
            FxBlockDef {
                id: "blk_hex".into(),
                name: "Hex".into(),
                target_group: Some("grp_2".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "ltp".into(),
                        value_start: Some(1.0),
                        value_end: Some(1.0),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: None,
                        order: None,
                    },
                    FxElementDef::StaticTrait {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        value_start: None,
                        value_end: None,
                        hex_start: Some("#FF0000".into()),
                        hex_end: Some("#FF0000".into()),
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: None,
                        order: None,
                    },
                ],
            },
        ];
        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "PalTest".into(),
            duration_sec: 10.0,
            tracks: vec![
                TrackDef {
                    id: "tr_1".into(),
                    name: "PalRef".into(),
                    track_type: TrackType::Effect,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_pal".into()),
                        palette_override: Some("pal_blue".into()),
                        start_sec: 0.0,
                        duration_sec: 4.0,
                        ..ClipDef::default()
                    }],
                },
                TrackDef {
                    id: "tr_2".into(),
                    name: "InlineHex".into(),
                    track_type: TrackType::Effect,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_hex".into()),
                        palette_override: Some("pal_blue".into()),
                        start_sec: 0.0,
                        duration_sec: 4.0,
                        ..ClipDef::default()
                    }],
                },
            ],
            ..TimelineDef::default()
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.active_timeline_id = Some("tl_1".into());
        rt.timeline_playhead_sec = 1.0;
        let mut qs = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        // Tube 1 (palette_ref) reskinned to Blue (R=0, B>200)
        assert_eq!(frame.universes[0].dmx[2], 0);
        assert!(frame.universes[0].dmx[4] > 200);
        // Tube 2 (inline hex #FF0000) stays Red (R>200, B=0)
        assert!(frame.universes[0].dmx[36] > 200);
        assert_eq!(frame.universes[0].dmx[38], 0);
    }

    #[test]
    fn timeline_color_track_dimmer_is_stripped_only_while_fx_clip_active() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::xml::{
            ClipDef, FxBlockDef, FxElementDef, TimelineDef, TrackDef, TrackType,
        };
        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = build_two_tube_timeline_show();
        show.fx_library = vec![
            FxBlockDef {
                id: "blk_col_bed".into(),
                name: "Red Bed 100%".into(),
                target_group: Some("all".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "htp".into(),
                        value_start: Some(1.0),
                        value_end: Some(1.0),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: None,
                        order: None,
                    },
                    FxElementDef::StaticTrait {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        value_start: None,
                        value_end: None,
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: Some("pal_red".into()),
                        order: None,
                    },
                ],
            },
            FxBlockDef {
                id: "blk_dim_low".into(),
                name: "Dim 20%".into(),
                target_group: Some("all".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    value_start: Some(0.2),
                    value_end: Some(0.2),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: None,
                    order: None,
                }],
            },
        ];
        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "StripTest".into(),
            duration_sec: 10.0,
            tracks: vec![
                TrackDef {
                    id: "auto_color".into(),
                    name: "Color".into(),
                    track_type: TrackType::Color,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_col_bed".into()),
                        start_sec: 0.0,
                        duration_sec: 8.0,
                        ..ClipDef::default()
                    }],
                },
                TrackDef {
                    id: "auto_fx".into(),
                    name: "FX".into(),
                    track_type: TrackType::Effect,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_dim_low".into()),
                        start_sec: 4.0,
                        duration_sec: 4.0,
                        ..ClipDef::default()
                    }],
                },
            ],
            ..TimelineDef::default()
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.active_timeline_id = Some("tl_1".into());
        let mut qs = QuantizerState::default();

        // At t=1.0 (no FX clip active): Color bed dimmer 100% is preserved -> Red ~ 255
        rt.timeline_playhead_sec = 1.0;
        let f_no_fx = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        assert!(
            f_no_fx.universes[0].dmx[2] > 230,
            "expected full red without FX, got {}",
            f_no_fx.universes[0].dmx[2]
        );

        // At t=5.0 (FX clip active with HTP dimmer 0.2): Color bed 1.0 dimmer is stripped -> NOT clamped to 255!
        rt.timeline_playhead_sec = 5.0;
        let f_with_fx = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 5.0,
                frame_index: 2,
            },
            &rt,
            &mut qs,
        );
        assert!(
            f_with_fx.universes[0].dmx[2] > 0 && f_with_fx.universes[0].dmx[2] < 160,
            "expected unclamped dimmed red under FX, got {}",
            f_with_fx.universes[0].dmx[2]
        );
    }

    #[test]
    fn timeline_color_track_dimmer_preserved_for_color_only_fx_and_untouched_fixtures() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::xml::{
            ClipDef, FxBlockDef, FxElementDef, TimelineDef, TrackDef, TrackType,
        };
        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = build_two_tube_timeline_show();
        show.fx_library = vec![
            FxBlockDef {
                id: "blk_col_bed".into(),
                name: "Red Bed 100%".into(),
                target_group: Some("all".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "htp".into(),
                        value_start: Some(1.0),
                        value_end: Some(1.0),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: None,
                        order: None,
                    },
                    FxElementDef::StaticTrait {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        value_start: None,
                        value_end: None,
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: Some("pal_red".into()),
                        order: None,
                    },
                ],
            },
            FxBlockDef {
                id: "blk_blue_only".into(),
                name: "Color Only Blue".into(),
                target_group: Some("grp_1".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    value_start: None,
                    value_end: None,
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: Some("pal_blue".into()),
                    order: None,
                }],
            },
            FxBlockDef {
                id: "blk_partial_dim".into(),
                name: "Partial Dim grp_2".into(),
                target_group: Some("grp_2".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    value_start: Some(0.2),
                    value_end: Some(0.2),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: None,
                    order: None,
                }],
            },
        ];
        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "FallbackTest".into(),
            duration_sec: 10.0,
            tracks: vec![
                TrackDef {
                    id: "auto_color".into(),
                    name: "Color".into(),
                    track_type: TrackType::Color,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_col_bed".into()),
                        start_sec: 0.0,
                        duration_sec: 8.0,
                        ..ClipDef::default()
                    }],
                },
                TrackDef {
                    id: "auto_fx_1".into(),
                    name: "FX Color Only".into(),
                    track_type: TrackType::Effect,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_blue_only".into()),
                        start_sec: 0.0,
                        duration_sec: 8.0,
                        ..ClipDef::default()
                    }],
                },
                TrackDef {
                    id: "auto_fx_2".into(),
                    name: "FX Partial Dim".into(),
                    track_type: TrackType::Effect,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_partial_dim".into()),
                        start_sec: 0.0,
                        duration_sec: 8.0,
                        ..ClipDef::default()
                    }],
                },
            ],
            ..TimelineDef::default()
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.active_timeline_id = Some("tl_1".into());
        rt.timeline_playhead_sec = 1.0;
        let mut qs = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        // Tube 1: color-only FX (blue) did not touch dimmer -> Pass A dimmer (1.0) restored -> Blue ~ 255
        assert!(
            frame.universes[0].dmx[4] > 230,
            "Tube 1 should stay lit blue, got {}",
            frame.universes[0].dmx[4]
        );
        // Tube 2: partial dimmer FX (0.2) touched dimmer -> Pass A dimmer stayed stripped -> Red dimmed
        assert!(
            frame.universes[0].dmx[36] > 0 && frame.universes[0].dmx[36] < 160,
            "Tube 2 should use FX dimmer 0.2, got {}",
            frame.universes[0].dmx[36]
        );
    }

    #[test]
    fn timeline_color_track_is_evaluated_below_fx_even_when_listed_last() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::xml::{
            ClipDef, FxBlockDef, FxElementDef, TimelineDef, TrackDef, TrackType,
        };
        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = build_two_tube_timeline_show();
        show.fx_library = vec![
            FxBlockDef {
                id: "blk_fx_blue".into(),
                name: "FX Blue".into(),
                target_group: Some("grp_1".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "ltp".into(),
                        value_start: Some(1.0),
                        value_end: Some(1.0),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: None,
                        order: None,
                    },
                    FxElementDef::StaticTrait {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        value_start: None,
                        value_end: None,
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: Some("pal_blue".into()),
                        order: None,
                    },
                ],
            },
            FxBlockDef {
                id: "blk_col_red".into(),
                name: "Color Red".into(),
                target_group: Some("grp_1".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    value_start: None,
                    value_end: None,
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    target_group: None,
                    palette_ref: Some("pal_red".into()),
                    order: None,
                }],
            },
        ];
        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "OrderTest".into(),
            duration_sec: 10.0,
            tracks: vec![
                // FX track listed FIRST
                TrackDef {
                    id: "tr_fx".into(),
                    name: "FX".into(),
                    track_type: TrackType::Effect,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_fx_blue".into()),
                        start_sec: 0.0,
                        duration_sec: 4.0,
                        ..ClipDef::default()
                    }],
                },
                // Color track listed LAST — must still evaluate underneath FX!
                TrackDef {
                    id: "tr_color".into(),
                    name: "Color".into(),
                    track_type: TrackType::Color,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: Some("blk_col_red".into()),
                        start_sec: 0.0,
                        duration_sec: 4.0,
                        ..ClipDef::default()
                    }],
                },
            ],
            ..TimelineDef::default()
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.active_timeline_id = Some("tl_1".into());
        rt.timeline_playhead_sec = 1.0;
        let mut qs = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        // FX Blue wins over Color Red even though Color track is listed last
        assert_eq!(frame.universes[0].dmx[2], 0);
        assert!(frame.universes[0].dmx[4] > 200);
    }

    #[test]
    fn overlapping_same_track_crossfade_clips_blend_without_dipping_to_black() {
        use crate::show::compiler::compile_render_plan;
        use crate::show::xml::{
            ClipDef, FxBlockDef, FxElementDef, TimelineDef, TrackDef, TrackType,
        };

        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = build_two_tube_timeline_show();
        show.fx_library = vec![
            FxBlockDef {
                id: "blk_red".into(),
                name: "Red".into(),
                target_group: Some("grp_1".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "ltp".into(),
                        value_start: Some(1.0),
                        value_end: Some(1.0),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: None,
                        order: None,
                    },
                    FxElementDef::StaticTrait {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        value_start: None,
                        value_end: None,
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: Some("pal_red".into()),
                        order: None,
                    },
                ],
            },
            FxBlockDef {
                id: "blk_blue".into(),
                name: "Blue".into(),
                target_group: Some("grp_1".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![
                    FxElementDef::StaticTrait {
                        trait_name: "dimmer".into(),
                        op: "ltp".into(),
                        value_start: Some(1.0),
                        value_end: Some(1.0),
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: None,
                        order: None,
                    },
                    FxElementDef::StaticTrait {
                        trait_name: "color".into(),
                        op: "ltp".into(),
                        value_start: None,
                        value_end: None,
                        hex_start: None,
                        hex_end: None,
                        shutter_mode: None,
                        target_group: None,
                        palette_ref: Some("pal_blue".into()),
                        order: None,
                    },
                ],
            },
        ];
        show.timelines.push(TimelineDef {
            id: "tl_xfade".into(),
            name: "Xfade".into(),
            duration_sec: 10.0,
            tracks: vec![TrackDef {
                id: "auto_color".into(),
                name: "Color".into(),
                track_type: TrackType::Color,
                target_group: None,
                height_px: None,
                clips: vec![
                    ClipDef {
                        ref_block: Some("blk_red".into()),
                        start_sec: 0.0,
                        duration_sec: 4.5, // extended by 0.5s incoming fade_in
                        fade_in_sec: 0.0,
                        fade_out_sec: 0.0,
                        ..ClipDef::default()
                    },
                    ClipDef {
                        ref_block: Some("blk_blue".into()),
                        start_sec: 4.0,
                        duration_sec: 4.0,
                        fade_in_sec: 0.5,
                        fade_out_sec: 0.0,
                        ..ClipDef::default()
                    },
                ],
            }],
            ..TimelineDef::default()
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.active_timeline_id = Some("tl_xfade".into());
        let mut qs = QuantizerState::default();

        // At exact boundary t=4.0: still full Red (no blackout!)
        rt.timeline_playhead_sec = 4.0;
        let f_start = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 4.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        assert!(
            f_start.universes[0].dmx[2] > 230,
            "expected full red at boundary, got {}",
            f_start.universes[0].dmx[2]
        );

        // At midpoint t=4.25: both Red and Blue lit (smooth blend, zero blackout)
        rt.timeline_playhead_sec = 4.25;
        let f_mid = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 4.25,
                frame_index: 2,
            },
            &rt,
            &mut qs,
        );
        assert!(
            f_mid.universes[0].dmx[2] > 100,
            "expected red component at midpoint, got {}",
            f_mid.universes[0].dmx[2]
        );
        assert!(
            f_mid.universes[0].dmx[4] > 100,
            "expected blue component at midpoint, got {}",
            f_mid.universes[0].dmx[4]
        );

        // After overlap t=4.6: full Blue
        rt.timeline_playhead_sec = 4.6;
        let f_end = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 4.6,
                frame_index: 3,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(f_end.universes[0].dmx[2], 0);
        assert!(f_end.universes[0].dmx[4] > 230);
    }

    #[test]
    fn evaluate_frame_handles_out_of_range_dmx_address_without_panic() {
        let mut plan = RenderPlan::default();
        plan.cell_count = 1;
        plan.cells.push(crate::state::plan::CompiledCell {
            fixture_index: 0,
            fixture_id: "fx_oob".into(),
            cell_index: 0,
            pixel_key: "1".into(),
            canvas_xy: [0.5, 0.5],
        });
        let mut fx = crate::state::plan::CompiledFixture {
            id: "fx_oob".into(),
            name: "OOB".into(),
            profile: "test".into(),
            mode: "test".into(),
            calibration: crate::show::patch::FixtureCalibration::default(),
            role: None,
            cell_start: 0,
            cell_count: 1,
            channels: vec![
                crate::state::plan::CompiledChannelSlot {
                    universe_id: 1,
                    universe_index: Some(0),
                    dmx_address: 0, // Underflow hazard: 0 - 1
                    name: "Master".into(),
                    default_value: 0,
                    target: ChannelTarget::Fixture,
                    role: ChannelRole::Intensity,
                    fine_channel_offset: None,
                    wheel_slot_oklabs: Vec::new(),
                },
                crate::state::plan::CompiledChannelSlot {
                    universe_id: 1,
                    universe_index: Some(0),
                    dmx_address: 513, // Out-of-bounds hazard: index 512
                    name: "Red".into(),
                    default_value: 0,
                    target: ChannelTarget::Cell {
                        cell_index: 0,
                        pixel_key: "1".into(),
                    },
                    role: ChannelRole::ColorIntensity {
                        color: OflColor::Red,
                    },
                    fine_channel_offset: None,
                    wheel_slot_oklabs: Vec::new(),
                },
            ],
            has_hardware_shutter: false,
            fixture_has_master_intensity: false,
            has_fixture_white: false,
            has_pan_tilt: false,
            has_cmy_mixing: false,
            has_color_mixing_or_wheel: false,
            has_optical_traits: false,
            stage_bounds: Default::default(),
            cell_has_dedicated_intensity: Vec::new(),
            cell_has_white: Vec::new(),
        };
        fx.compute_precomputed_flags();
        plan.fixtures.push(fx);

        let rt = RuntimeControl::new();
        let mut qs = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(frame.cell_preview_rgbd, vec![0, 0, 0, 0]);
    }

    #[test]
    fn hazer_safety_lane_enforces_arming_blackout_immunity_and_max_burst_cutoff() {
        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = crate::show::xml::ShowState::default();
        show.hazer_lanes.push(crate::show::xml::HazerLaneDef {
            id: "hz_1".into(),
            name: "Main Hazer".into(),
            universe: 1,
            output_channel: 500,
            fan_channel: Some(501),
            max_output_dmx: 200,
            max_burst_sec: 4.0,
            cooldown_sec: 2.0,
            fixture_id: None,
        });
        let plan = crate::show::compiler::compile_render_plan(1, &show, &lib).unwrap();
        let mut qs = QuantizerState::default();

        // 1. Disarmed: must output 0 even if output_level is 1.0
        let mut rt = RuntimeControl::new();
        rt.set_hazer_levels("hz_1", Some(1.0), Some(0.8));
        assert!(rt
            .trigger_hazer_burst("hz_1", 3.0, 4.0, 2.0, 1.0, 10.0)
            .is_err());
        let f0 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 10.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(f0.universes[0].dmx[499], 0);
        assert_eq!(f0.universes[0].dmx[500], 0);

        // 2. Armed + Blackout + GM=0: hazer MUST remain immune and respect max_output_dmx
        rt.set_blackout(true);
        rt.set_grand_master(0.0);
        rt.set_hazer_armed("hz_1", true, 10.0);
        rt.set_hazer_levels("hz_1", Some(0.5), Some(0.5));
        let f1 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 10.5,
                frame_index: 2,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(f1.universes[0].dmx[499], 100); // 0.5 * 200
        assert_eq!(f1.universes[0].dmx[500], 128); // 0.5 * 255

        // 3. Burst clamped to max_burst_sec (requested 15s -> clamped to 4s)
        rt.set_hazer_levels("hz_1", Some(0.0), Some(0.5));
        rt.trigger_hazer_burst("hz_1", 15.0, 4.0, 2.0, 1.0, 20.0)
            .expect("burst while armed");
        let f_during = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 23.5,
                frame_index: 3,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(f_during.universes[0].dmx[499], 200); // capped at max_output_dmx

        // After 4.0s (at t=24.1s), burst auto-cuts off deterministically
        let f_after = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 24.1,
                frame_index: 4,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(f_after.universes[0].dmx[499], 0);

        // 4. Channel Park still overrides hazer channel for bench safety
        rt.set_park(1, 500, Some(77)).unwrap();
        let f_park = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 24.2,
                frame_index: 5,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(f_park.universes[0].dmx[499], 77);
    }

    #[test]
    fn moving_head_e2e_motion_fx_palettes_live_xy_override_and_stage_bounds() {
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance, StageBounds, WhiteMode};
        use crate::show::spatial::GridPos;
        use crate::show::xml::{
            BeamPaletteDef, DurationUnit, FxBlockDef, FxElementDef, PositionPaletteDef, SceneDef,
            ShowState,
        };
        use crate::state::runtime::LiveBeamOverride;

        let mh_json = r#"{
          "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
          "name": "Test Moving Spot",
          "categories": ["Moving Head"],
          "meta": { "authors": ["Test"], "createDate": "2026-12-25", "lastModifyDate": "2026-12-25" },
          "availableChannels": {
            "Pan": { "defaultValue": 128, "fineChannelAliases": ["Pan fine"], "capability": { "type": "Pan" } },
            "Tilt": { "defaultValue": 128, "fineChannelAliases": ["Tilt fine"], "capability": { "type": "Tilt" } },
            "Dimmer": { "defaultValue": 0, "capability": { "type": "Intensity" } },
            "Cyan": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Cyan" } },
            "Magenta": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Magenta" } },
            "Yellow": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Yellow" } },
            "Zoom": { "defaultValue": 128, "capability": { "type": "Zoom" } },
            "Frost": { "defaultValue": 0, "capability": { "type": "Frost" } }
          },
          "modes": [
            { "name": "10ch Spot", "channels": ["Pan", "Pan fine", "Tilt", "Tilt fine", "Dimmer", "Cyan", "Magenta", "Yellow", "Zoom", "Frost"] }
          ]
        }"#;

        let mut lib = FixtureLibrary::load(None);
        lib.save_user_fixture("test_moving_spot", mh_json).unwrap();

        let mut show = ShowState::default();
        show.bpm = 120.0;
        show.position_palettes.push(PositionPaletteDef {
            id: "pos_center".into(),
            name: "Center".into(),
            pan: 0.5,
            tilt: 0.5,
            ..PositionPaletteDef::default()
        });
        show.beam_palettes.push(BeamPaletteDef {
            id: "beam_wash".into(),
            name: "Soft Wash".into(),
            zoom: Some(0.8),
            frost: Some(0.6),
            ..BeamPaletteDef::default()
        });
        show.patch.push(FixtureInstance {
            id: "mh_1".into(),
            profile: "user/test_moving_spot.json".into(),
            mode: "10ch Spot".into(),
            name: "Spot 1".into(),
            universe: 1,
            address: 1,
            channel_count: 10,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration {
                gamma: 1.0,
                white_mode: WhiteMode::Off,
                ..FixtureCalibration::default()
            },
            role: None,
            stage_bounds: StageBounds {
                pan_min: 0.2,
                pan_max: 0.8,
                tilt_min: 0.1,
                tilt_max: 0.9,
                ..StageBounds::default()
            },
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_motion".into(),
            name: "Circle Sweep".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    target_group: None,
                    palette_ref: None,
                    value_start: Some(1.0),
                    value_end: Some(1.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "beam".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: Some("beam_wash".into()),
                    value_start: None,
                    value_end: None,
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::Motion2D {
                    op: "ltp".into(),
                    shape: "circle".into(),
                    center_pan: 0.5,
                    center_tilt: 0.5,
                    pan_amplitude: 0.25,
                    tilt_amplitude: 0.25,
                    rate_beats: Some(4.0),
                    speed_hz: None,
                    rate_cycles: None,
                    phase_deg: 0.0,
                    phase_spread_deg: 0.0,
                    lissajous_ratio_x: 1.0,
                    lissajous_ratio_y: 2.0,
                    lissajous_phase_deg: 90.0,
                    palette_ref: Some("pos_center".into()),
                    order: None,
                },
            ],
        });
        show.scenes.push(SceneDef {
            id: "sc_mh".into(),
            name: "MH Circle".into(),
            bank: Some("Motion".into()),
            target_group: Some("all".into()),
            priority: 0,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_motion".into()],
            timeline_ref: None,
            flash_mode: false,
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut rt = RuntimeControl::new();
        rt.trigger_scene(&show.scenes[0], 0.0);
        let mut qs = QuantizerState::default();

        // At t=0: Circle phase=0 -> logical (pan=0.75, tilt=0.5)
        // Bounded: pan = 0.2 + 0.75 * 0.6 = 0.65 -> 16-bit 42598 (166, 102)
        // Bounded: tilt = 0.1 + 0.5 * 0.8 = 0.50 -> 16-bit 32768 (128, 0)
        let f0 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(f0.universes[0].dmx[0], 166);
        assert_eq!(f0.universes[0].dmx[1], 102);
        assert_eq!(f0.universes[0].dmx[2], 128);
        assert_eq!(f0.universes[0].dmx[3], 0);
        assert_eq!(f0.universes[0].dmx[4], 255); // Dimmer 100%
        assert_eq!(f0.universes[0].dmx[5], 0); // Untouched CMY -> open white (0, 0, 0)
        assert_eq!(f0.universes[0].dmx[6], 0);
        assert_eq!(f0.universes[0].dmx[7], 0);
        assert_eq!(f0.universes[0].dmx[8], 204); // Zoom 0.8 from BeamPalette
        assert_eq!(f0.universes[0].dmx[9], 153); // Frost 0.6 from BeamPalette

        // Live XY Pad & Beam override take LTP precedence over active Motion2D scene
        rt.set_live_position_override("all".into(), 0.0, 1.0);
        rt.set_live_beam_override(
            "all".into(),
            LiveBeamOverride {
                zoom: Some(0.25),
                ..LiveBeamOverride::default()
            },
        );
        let f1 = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.5,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        // Logical pan=0.0 -> bounded 0.2 -> round(0.2*65535)=13107 -> (51, 51)
        // Logical tilt=1.0 -> bounded 0.9 -> round(0.9*65535)=58982 -> (230, 102)
        assert_eq!((f1.universes[0].dmx[0], f1.universes[0].dmx[1]), (51, 51));
        assert_eq!((f1.universes[0].dmx[2], f1.universes[0].dmx[3]), (230, 102));
        assert_eq!(f1.universes[0].dmx[8], 64); // Zoom overridden to 0.25
    }

    #[test]
    fn locate_identify_respects_quick_color_override_for_rig_check_rgb_stepping() {
        let lib = crate::ofl::library::FixtureLibrary::load_with_test_fixtures();
        let mut show = crate::show::xml::ShowState::default();
        show.patch.push(crate::show::patch::FixtureInstance {
            id: "fx_rgb_1".into(),
            name: "RGB Par 1".into(),
            profile: "standard/generic_rgb_3ch.json".into(),
            mode: "3ch RGB".into(),
            universe: 1,
            address: 1,
            channel_count: 3,
            grid_pos: Default::default(),
            calibration: Default::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        let plan = crate::show::compiler::compile_render_plan(1, &show, &lib).unwrap();
        let mut qs = QuantizerState::default();
        let mut rt = RuntimeControl::new();
        rt.set_identified_fixture(Some("fx_rgb_1".into()));

        // Default Locate -> 100% White (255, 255, 255)
        let f_white = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(&f_white.universes[0].dmx[0..3], &[255, 255, 255]);

        // Rig Check Red -> (255, 0, 0)
        rt.set_quick_color_override(Some("#FF0000".into()));
        let f_red = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.05,
                frame_index: 2,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(&f_red.universes[0].dmx[0..3], &[255, 0, 0]);

        // Rig Check Green -> (0, 255, 0)
        rt.set_quick_color_override(Some("#00FF00".into()));
        let f_green = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.1,
                frame_index: 3,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(&f_green.universes[0].dmx[0..3], &[0, 255, 0]);

        // Rig Check Blue -> (0, 0, 255)
        rt.set_quick_color_override(Some("#0000FF".into()));
        let f_blue = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.15,
                frame_index: 4,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(&f_blue.universes[0].dmx[0..3], &[0, 0, 255]);
    }

    #[test]
    fn calibration_preview_drives_raw_physical_pan_tilt_bypassing_stage_bounds_and_restores() {
        use crate::ofl::library::FixtureLibrary;
        use crate::show::compiler::compile_render_plan;
        use crate::show::patch::{FixtureCalibration, FixtureInstance, StageBounds};
        use crate::show::spatial::GridPos;
        use crate::show::xml::ShowState;
        use crate::state::runtime::CalibrationPreviewRuntime;

        let ofl_json = r#"{
            "name": "Test Spot 16bit",
            "categories": ["Moving Head"],
            "meta": {
                "authors": ["Test"],
                "createDate": "2026-01-01",
                "lastModifyDate": "2026-01-01"
            },
            "availableChannels": {
                "Pan": { "fineChannelAliases": ["Pan fine"], "capability": { "type": "Pan", "angleStart": "0deg", "angleEnd": "540deg" } },
                "Tilt": { "fineChannelAliases": ["Tilt fine"], "capability": { "type": "Tilt", "angleStart": "0deg", "angleEnd": "270deg" } },
                "Dimmer": { "capability": { "type": "Intensity" } },
                "Red": { "capability": { "type": "ColorIntensity", "color": "Red" } },
                "Green": { "capability": { "type": "ColorIntensity", "color": "Green" } },
                "Blue": { "capability": { "type": "ColorIntensity", "color": "Blue" } }
            },
            "modes": [
                { "name": "8ch", "channels": ["Pan", "Pan fine", "Tilt", "Tilt fine", "Dimmer", "Red", "Green", "Blue"] }
            ]
        }"#;
        let mut lib = FixtureLibrary::load_with_test_fixtures();
        lib.save_user_fixture("test_cal_spot", ofl_json).unwrap();

        let mut show = ShowState::default();
        show.patch.push(FixtureInstance {
            id: "mh_left".into(),
            name: "Left Spot".into(),
            profile: "user/test_cal_spot.json".into(),
            mode: "8ch".into(),
            universe: 1,
            address: 1,
            channel_count: 8,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: StageBounds {
                pan_min: 0.3,
                pan_max: 0.7,
                tilt_min: 0.25,
                tilt_max: 0.75,
                ..StageBounds::default()
            },
        });
        show.patch.push(FixtureInstance {
            id: "mh_right".into(),
            name: "Right Spot".into(),
            profile: "user/test_cal_spot.json".into(),
            mode: "8ch".into(),
            universe: 1,
            address: 9,
            channel_count: 8,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: StageBounds {
                pan_min: 0.3,
                pan_max: 0.7,
                tilt_min: 0.25,
                tilt_max: 0.75,
                pan_invert: true,
                ..StageBounds::default()
            },
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let mut qs = QuantizerState::default();
        let mut rt = RuntimeControl::new();

        // Enter calibration mode at pan=0.10 (below pan_min 0.30) and tilt=0.90 (above tilt_max 0.75)
        rt.set_calibration_preview(Some(CalibrationPreviewRuntime {
            fixture_ids: vec!["mh_left".into(), "mh_right".into()],
            pan: 0.10,
            tilt: 0.90,
            mirrored_pan_fixture_ids: vec!["mh_right".into()],
        }));

        let f_cal = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.0,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        // mh_left: raw pan 0.10 (~25-26 coarse), raw tilt 0.90 (~229-230 coarse), dimmer=255, RGB=255
        let left_pan = f_cal.universes[0].dmx[0];
        let left_tilt = f_cal.universes[0].dmx[2];
        assert!(
            (24..=27).contains(&left_pan),
            "expected raw pan ~25, got {left_pan}"
        );
        assert!(
            (228..=231).contains(&left_tilt),
            "expected raw tilt ~230, got {left_tilt}"
        );
        assert_eq!(&f_cal.universes[0].dmx[4..8], &[255, 255, 255, 255]);

        // mh_right (mirrored): raw pan 1.0 - 0.10 = 0.90 (~229-230 coarse), raw tilt 0.90, white full
        let right_pan = f_cal.universes[0].dmx[8];
        let right_tilt = f_cal.universes[0].dmx[10];
        assert!(
            (228..=231).contains(&right_pan),
            "expected mirrored pan ~230, got {right_pan}"
        );
        assert!(
            (228..=231).contains(&right_tilt),
            "expected raw tilt ~230, got {right_tilt}"
        );
        assert_eq!(&f_cal.universes[0].dmx[12..16], &[255, 255, 255, 255]);

        // Exit calibration mode -> immediately restores default dimmer=0 and StageBounds center (0.5 -> ~127-128)
        rt.set_calibration_preview(None);
        let f_normal = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.05,
                frame_index: 2,
            },
            &rt,
            &mut qs,
        );
        assert_eq!(f_normal.universes[0].dmx[4], 0);
        assert_eq!(f_normal.universes[0].dmx[12], 0);
        assert!((126..=129).contains(&f_normal.universes[0].dmx[0]));
    }
}
