use std::collections::HashMap;

use crate::ofl::expander::{
    ChannelRole, ChannelTarget, PrismRange, ResolvedWheelSlot, RotationDirection, RotationRange,
    StrobeRange,
};
use crate::ofl::model::{OflColor, OflShutterEffect};
use crate::show::patch::{FixtureCalibration, WhiteMode};
use crate::state::plan::{CompiledChannelSlot, CompiledFixture};

use super::color::{
    extract_extended_emitters, linear_channel_to_srgb, linear_rgb_to_oklab, oklab_distance,
    parse_hex_to_oklab, resolve_named_css_color_to_oklab, rgb_to_cmy,
};
use super::traits::{CellTraitState, FixtureTraitState, ShutterState};

pub const SOFTWARE_STROBE_MAX_HZ: f32 = 11.0;
pub const WHEEL_HYSTERESIS_OKLAB: f32 = 0.03;

#[derive(Debug, Default, Clone)]
pub struct QuantizerState {
    pub prev_t_sec: Option<f64>,
    pub wheel_slot_cache: HashMap<(usize, usize), usize>,
    /// Last monotonic beat position observed for live audio speed-mod phase integration.
    pub audio_speed_last_b: Option<f64>,
    /// Per-scene integrated beat accumulator (`scene_id -> integrated_beats`) so fluctuating
    /// `audio_reactive.fx_speed_mod_depth` advances smoothly without phase teleportation.
    pub audio_speed_scene_beats: HashMap<String, f64>,
}

impl QuantizerState {
    pub fn prepare_for_time(&mut self, t_sec: f64) {
        let is_jump = self
            .prev_t_sec
            .map_or(true, |prev| (t_sec - prev).abs() > 0.1);
        if is_jump {
            self.wheel_slot_cache.clear();
            self.audio_speed_last_b = None;
            self.audio_speed_scene_beats.clear();
        }
    }

    pub fn commit_time(&mut self, t_sec: f64) {
        self.prev_t_sec = Some(t_sec);
    }
}

pub fn extract_rgbw(
    r: f32,
    g: f32,
    b: f32,
    white_mode: WhiteMode,
    white_gain: f32,
    gamma: f32,
) -> (f32, f32, f32, f32) {
    let r = r.clamp(0.0, 1.0);
    let g = g.clamp(0.0, 1.0);
    let b = b.clamp(0.0, 1.0);
    let w_raw = r.min(g).min(b);
    let gain = white_gain.clamp(0.0, 2.0);

    match white_mode {
        WhiteMode::Off => (r, g, b, 0.0),
        WhiteMode::Add => (r, g, b, (w_raw * gain).clamp(0.0, 1.0)),
        WhiteMode::Replace => {
            if w_raw <= 1e-6 {
                return (r, g, b, 0.0);
            }
            let r0 = (r - w_raw).max(0.0);
            let g0 = (g - w_raw).max(0.0);
            let b0 = (b - w_raw).max(0.0);
            let m = r.max(g).max(b);
            if m - w_raw <= 1e-6 {
                return (0.0, 0.0, 0.0, (w_raw * gain).clamp(0.0, 1.0));
            }
            let g_exp = gamma.max(0.1);
            let denom = (m - w_raw).powf(g_exp) + w_raw.powf(g_exp);
            let k = if denom > 1e-9 {
                (m.powf(g_exp) / denom).powf(1.0 / g_exp)
            } else {
                1.0
            };
            (
                (r0 * k).clamp(0.0, 1.0),
                (g0 * k).clamp(0.0, 1.0),
                (b0 * k).clamp(0.0, 1.0),
                (w_raw * k * gain).clamp(0.0, 1.0),
            )
        }
    }
}

pub fn quantize_value_u8(v: f32, gamma: f32, min_dmx: u8, max_dmx: u8, apply_deadzone: bool) -> u8 {
    if !v.is_finite() {
        return 0;
    }
    let v = v.clamp(0.0, 1.0);
    if v <= 0.0 {
        return 0;
    }
    let safe_gamma = if gamma.is_finite() {
        gamma.max(0.1)
    } else {
        1.0
    };
    let v_gamma = v.powf(safe_gamma);
    if apply_deadzone {
        let min_f = min_dmx as f32;
        let max_f = max_dmx.max(min_dmx) as f32;
        (min_f + v_gamma * (max_f - min_f))
            .round()
            .clamp(0.0, 255.0) as u8
    } else {
        (v_gamma * 255.0).round().clamp(0.0, 255.0) as u8
    }
}

pub fn quantize_value_u16(
    v: f32,
    gamma: f32,
    min_dmx: u8,
    max_dmx: u8,
    apply_deadzone: bool,
) -> u16 {
    if !v.is_finite() {
        return 0;
    }
    let v = v.clamp(0.0, 1.0);
    if v <= 0.0 {
        return 0;
    }
    let safe_gamma = if gamma.is_finite() {
        gamma.max(0.1)
    } else {
        1.0
    };
    let v_gamma = v.powf(safe_gamma);
    if apply_deadzone {
        let min_16 = (min_dmx as f32) * 257.0;
        let max_16 = (max_dmx.max(min_dmx) as f32) * 257.0;
        (min_16 + v_gamma * (max_16 - min_16))
            .round()
            .clamp(0.0, 65535.0) as u16
    } else {
        (v_gamma * 65535.0).round().clamp(0.0, 65535.0) as u16
    }
}

pub fn resolve_slot_oklab(slot: &ResolvedWheelSlot) -> Option<[f32; 3]> {
    for hex in &slot.colors_hex {
        if let Some(lab) = parse_hex_to_oklab(hex) {
            return Some(lab);
        }
    }
    slot.name
        .as_deref()
        .and_then(resolve_named_css_color_to_oklab)
}

pub fn select_color_wheel_dmx(
    target_linear_rgb: [f32; 3],
    slots: &[ResolvedWheelSlot],
    fixture_idx: usize,
    ch_idx: usize,
    state: &mut QuantizerState,
) -> u8 {
    select_color_wheel_dmx_precomputed(target_linear_rgb, slots, &[], fixture_idx, ch_idx, state)
}

pub fn select_color_wheel_dmx_precomputed(
    target_linear_rgb: [f32; 3],
    slots: &[ResolvedWheelSlot],
    precomputed_oklabs: &[Option<[f32; 3]>],
    fixture_idx: usize,
    ch_idx: usize,
    state: &mut QuantizerState,
) -> u8 {
    let target_oklab = linear_rgb_to_oklab(target_linear_rgb);
    let cached_idx_opt = state.wheel_slot_cache.get(&(fixture_idx, ch_idx)).copied();
    let use_precomputed = precomputed_oklabs.len() == slots.len();

    let mut best: Option<(usize, f32)> = None;
    let mut cached_dist: Option<f32> = None;

    for (idx, slot) in slots.iter().enumerate() {
        let lab_opt = if use_precomputed {
            precomputed_oklabs[idx]
        } else {
            resolve_slot_oklab(slot)
        };
        if let Some(lab) = lab_opt {
            let dist = oklab_distance(target_oklab, lab);
            if Some(idx) == cached_idx_opt {
                cached_dist = Some(dist);
            }
            if best.map_or(true, |(_, bd)| dist < bd) {
                best = Some((idx, dist));
            }
        }
    }

    let Some((best_idx, best_dist)) = best else {
        return slots
            .first()
            .map(|s| ((s.dmx_range[0] as u16 + s.dmx_range[1] as u16) / 2) as u8)
            .unwrap_or(0);
    };

    let chosen_idx = match (cached_idx_opt, cached_dist) {
        (Some(cached_idx), Some(cur_dist)) => {
            if best_dist + WHEEL_HYSTERESIS_OKLAB < cur_dist {
                best_idx
            } else {
                cached_idx
            }
        }
        _ => best_idx,
    };

    state
        .wheel_slot_cache
        .insert((fixture_idx, ch_idx), chosen_idx);

    let range = slots[chosen_idx].dmx_range;
    ((range[0] as u16 + range[1] as u16) / 2) as u8
}

pub fn map_hardware_shutter_dmx(
    shutter: ShutterState,
    capabilities: &[StrobeRange],
    default_value: u8,
) -> u8 {
    match shutter {
        ShutterState::Open => capabilities
            .iter()
            .find(|c| c.effect == OflShutterEffect::Open)
            .map(|c| ((c.dmx_range[0] as u16 + c.dmx_range[1] as u16) / 2) as u8)
            .unwrap_or(default_value),
        ShutterState::Closed => capabilities
            .iter()
            .find(|c| c.effect == OflShutterEffect::Closed)
            .map(|c| ((c.dmx_range[0] as u16 + c.dmx_range[1] as u16) / 2) as u8)
            .unwrap_or(0),
        ShutterState::StrobeHz(hz) | ShutterState::RandomStrobe(hz) => {
            let is_random = matches!(shutter, ShutterState::RandomStrobe(_));
            let is_strobe_effect = |eff: OflShutterEffect| {
                !matches!(eff, OflShutterEffect::Open | OflShutterEffect::Closed)
            };
            let cap = capabilities
                .iter()
                .find(|c| is_strobe_effect(c.effect) && c.random_timing == is_random)
                .or_else(|| capabilities.iter().find(|c| is_strobe_effect(c.effect)));

            let Some(cap) = cap else {
                return default_value;
            };

            let d0 = cap.dmx_range[0] as f32;
            let d1 = cap.dmx_range[1] as f32;
            let f_start = cap.speed_start_hz.unwrap_or(1.0);
            let f_end = cap.speed_end_hz.unwrap_or(20.0);
            if (f_end - f_start).abs() < 1e-6 {
                return ((d0 + d1) * 0.5).round().clamp(0.0, 255.0) as u8;
            }
            let min_f = f_start.min(f_end);
            let max_f = f_start.max(f_end);
            let clamped_hz = hz.clamp(min_f, max_f);
            let t = ((clamped_hz - f_start) / (f_end - f_start)).clamp(0.0, 1.0);
            (d0 + t * (d1 - d0)).round().clamp(0.0, 255.0) as u8
        }
    }
}

#[inline]
fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

pub fn software_strobe_gate(shutter: ShutterState, t_sec: f64, fixture_idx: usize) -> (f32, bool) {
    match shutter {
        ShutterState::Open => (1.0, false),
        ShutterState::Closed => (0.0, false),
        ShutterState::StrobeHz(hz) => {
            let clamped = hz > SOFTWARE_STROBE_MAX_HZ;
            let hz_eff = hz.clamp(0.1, SOFTWARE_STROBE_MAX_HZ) as f64;
            let phase = (t_sec * hz_eff).rem_euclid(1.0);
            (if phase < 0.5 { 1.0 } else { 0.0 }, clamped)
        }
        ShutterState::RandomStrobe(hz) => {
            let clamped = hz > SOFTWARE_STROBE_MAX_HZ;
            let hz_eff = hz.clamp(0.1, SOFTWARE_STROBE_MAX_HZ) as f64;
            let tick = (t_sec * hz_eff * 2.0).floor() as i64 as u64;
            let hash = splitmix64(0x5441_4B54u64 ^ (fixture_idx as u64).rotate_left(17) ^ tick);
            (if (hash & 1) == 0 { 1.0 } else { 0.0 }, clamped)
        }
    }
}

fn color_component_for_ofl(
    color: OflColor,
    rw: f32,
    gw: f32,
    bw: f32,
    ww: f32,
    orig_rgb: [f32; 3],
    cmy_mode: bool,
) -> f32 {
    if cmy_mode {
        let (c, m, y) = rgb_to_cmy(orig_rgb[0], orig_rgb[1], orig_rgb[2]);
        return match color {
            OflColor::Cyan => c,
            OflColor::Magenta => m,
            OflColor::Yellow => y,
            _ => 0.0,
        };
    }
    let (amber, lime, uv) = extract_extended_emitters(orig_rgb[0], orig_rgb[1], orig_rgb[2]);
    match color {
        OflColor::Red => rw,
        OflColor::Green => gw,
        OflColor::Blue => bw,
        OflColor::White | OflColor::WarmWhite | OflColor::ColdWhite => ww,
        OflColor::Amber => amber,
        OflColor::Yellow => orig_rgb[0].min(orig_rgb[1]),
        OflColor::Cyan => orig_rgb[1].min(orig_rgb[2]),
        OflColor::Magenta => orig_rgb[0].min(orig_rgb[2]),
        OflColor::Lime => lime,
        OflColor::Indigo | OflColor::Uv => uv,
    }
}

/// Linearly quantizes mechanical/optical traits (`Pan`, `Tilt`, `Zoom`, `Focus`, `Iris`, `Frost`)
/// without fixture dimmer gamma or dimmer deadzone clamping, supporting 16-bit coarse/fine pairs.
fn write_linear_slot<F>(slot_idx: usize, fixture: &CompiledFixture, val: f32, write_channel: &mut F)
where
    F: FnMut(&CompiledChannelSlot, u8),
{
    let v = if val.is_finite() {
        val.clamp(0.0, 1.0)
    } else {
        0.0
    };
    let slot = &fixture.channels[slot_idx];
    if let Some(fine_off) = slot.fine_channel_offset {
        if let Some(fine_slot) = fixture.channels.get(fine_off) {
            let v16 = (v * 65535.0).round().clamp(0.0, 65535.0) as u16;
            write_channel(slot, (v16 >> 8) as u8);
            write_channel(fine_slot, (v16 & 0xFF) as u8);
            return;
        }
    }
    let v8 = (v * 255.0).round().clamp(0.0, 255.0) as u8;
    write_channel(slot, v8);
}

pub fn select_gobo_wheel_dmx(gobo_slot: u16, slots: &[ResolvedWheelSlot], default_val: u8) -> u8 {
    if slots.is_empty() {
        return default_val;
    }
    // Slot 0 means Open (first slot, or slot_number == 1); 1-based slot numbers also accepted directly
    let chosen = if gobo_slot == 0 {
        slots.first()
    } else {
        slots
            .iter()
            .find(|s| s.slot_number == gobo_slot)
            .or_else(|| slots.get((gobo_slot as usize).saturating_sub(1)))
            .or_else(|| slots.last())
    };
    match chosen {
        Some(s) => ((s.dmx_range[0] as u16 + s.dmx_range[1] as u16) / 2) as u8,
        None => default_val,
    }
}

pub fn map_rotation_dmx(speed: f32, ranges: &[RotationRange], default_val: u8) -> u8 {
    let s = if speed.is_finite() {
        speed.clamp(-1.0, 1.0)
    } else {
        0.0
    };
    if ranges.is_empty() {
        // Generic centered fallback: -1.0 -> 0, 0.0 -> 128, +1.0 -> 255
        return (((s + 1.0) * 0.5) * 255.0).round().clamp(0.0, 255.0) as u8;
    }
    if s.abs() <= 0.02 {
        if let Some(stop) = ranges
            .iter()
            .find(|r| r.direction == RotationDirection::Stop)
        {
            return ((stop.dmx_range[0] as u16 + stop.dmx_range[1] as u16) / 2) as u8;
        }
        return default_val;
    }
    let wanted = if s > 0.0 {
        RotationDirection::Cw
    } else {
        RotationDirection::Ccw
    };
    let mag = s.abs();
    if let Some(range) = ranges.iter().find(|r| r.direction == wanted) {
        let d0 = range.dmx_range[0] as f32;
        let d1 = range.dmx_range[1] as f32;
        let t = if range.inverted_speed { 1.0 - mag } else { mag };
        return (d0 + t * (d1 - d0)).round().clamp(0.0, 255.0) as u8;
    }
    if let Some(range) = ranges.iter().find(|r| r.direction == RotationDirection::Cw) {
        let d0 = range.dmx_range[0] as f32;
        let d1 = range.dmx_range[1] as f32;
        let t = if range.inverted_speed { 1.0 - mag } else { mag };
        return (d0 + t * (d1 - d0)).round().clamp(0.0, 255.0) as u8;
    }
    (((s + 1.0) * 0.5) * 255.0).round().clamp(0.0, 255.0) as u8
}

pub fn map_prism_dmx(prism: f32, ranges: &[PrismRange], default_val: u8) -> u8 {
    let p = if prism.is_finite() {
        prism.clamp(0.0, 1.0)
    } else {
        0.0
    };
    if ranges.is_empty() {
        return (p * 255.0).round().clamp(0.0, 255.0) as u8;
    }
    if p <= 0.05 {
        if let Some(off) = ranges.iter().find(|r| !r.active) {
            return ((off.dmx_range[0] as u16 + off.dmx_range[1] as u16) / 2) as u8;
        }
        return 0;
    }
    let active_ranges: Vec<&PrismRange> = ranges.iter().filter(|r| r.active).collect();
    if active_ranges.is_empty() {
        return default_val;
    }
    let idx = ((p * (active_ranges.len() as f32)).floor() as usize).min(active_ranges.len() - 1);
    let r = active_ranges[idx];
    if active_ranges.len() == 1 {
        let d0 = r.dmx_range[0] as f32;
        let d1 = r.dmx_range[1] as f32;
        return (d0 + p * (d1 - d0)).round().clamp(0.0, 255.0) as u8;
    }
    ((r.dmx_range[0] as u16 + r.dmx_range[1] as u16) / 2) as u8
}

/// Warm/Cold White levels for bi-color fixtures without RGB channels: peak brightness
/// scaled by the red/blue balance (a correlated-color-temperature proxy). Neutral white
/// drives both emitters fully; warm tints favor Warm White, cool tints favor Cold White.
fn bicolor_white_component(color: OflColor, rgb: [f32; 3]) -> f32 {
    let peak = rgb[0].max(rgb[1]).max(rgb[2]).clamp(0.0, 1.0);
    if peak <= 1e-6 {
        return 0.0;
    }
    let rb = rgb[0] + rgb[2];
    let warm_t = if rb <= 1e-6 { 0.5 } else { rgb[0] / rb };
    // A neutral white (warm_t = 0.5) keeps the full peak on both emitters.
    let scale = peak;
    match color {
        OflColor::WarmWhite => (scale * (2.0 * warm_t).clamp(0.0, 1.0)).clamp(0.0, 1.0),
        _ => (scale * (2.0 * (1.0 - warm_t)).clamp(0.0, 1.0)).clamp(0.0, 1.0),
    }
}
fn write_scalar_slot<F>(
    slot_idx: usize,
    fixture: &CompiledFixture,
    val: f32,
    apply_deadzone: bool,
    cal: FixtureCalibration,
    write_channel: &mut F,
) where
    F: FnMut(&CompiledChannelSlot, u8),
{
    let slot = &fixture.channels[slot_idx];
    if let Some(fine_off) = slot.fine_channel_offset {
        if let Some(fine_slot) = fixture.channels.get(fine_off) {
            let v16 = quantize_value_u16(
                val,
                cal.gamma,
                cal.min_dimmer_dmx,
                cal.max_dimmer_dmx,
                apply_deadzone,
            );
            write_channel(slot, (v16 >> 8) as u8);
            write_channel(fine_slot, (v16 & 0xFF) as u8);
            return;
        }
    }
    let v8 = quantize_value_u8(
        val,
        cal.gamma,
        cal.min_dimmer_dmx,
        cal.max_dimmer_dmx,
        apply_deadzone,
    );
    write_channel(slot, v8);
}

pub fn quantize_fixture_to_dmx<F>(
    fixture_idx: usize,
    fixture: &CompiledFixture,
    fx_state: &FixtureTraitState,
    cell_states: &[CellTraitState],
    t_sec: f64,
    quantizer_state: &mut QuantizerState,
    mut write_channel: F,
) -> bool
where
    F: FnMut(&CompiledChannelSlot, u8),
{
    let cal = fixture.calibration;
    let use_precomputed = fixture.cell_has_dedicated_intensity.len()
        == (fixture.cell_count as usize)
        && fixture.cell_has_white.len() == (fixture.cell_count as usize);

    let has_hardware_shutter = if use_precomputed {
        fixture.has_hardware_shutter
    } else {
        fixture
            .channels
            .iter()
            .any(|c| matches!(c.role, ChannelRole::ShutterStrobe { .. }))
    };
    let (strobe_gate, strobe_clamped) = if has_hardware_shutter {
        (1.0, false)
    } else {
        software_strobe_gate(fx_state.shutter, t_sec, fixture_idx)
    };

    let fixture_has_master_intensity = if use_precomputed {
        fixture.fixture_has_master_intensity
    } else {
        fixture
            .channels
            .iter()
            .any(|c| c.target == ChannelTarget::Fixture && c.role == ChannelRole::Intensity)
    };

    let cell_slice_start = fixture.cell_start.min(cell_states.len());
    let cell_slice_end = (fixture.cell_start + fixture.cell_count as usize).min(cell_states.len());
    let local_cells = &cell_states[cell_slice_start..cell_slice_end];

    let has_fixture_white = if use_precomputed {
        fixture.has_fixture_white
    } else {
        fixture.channels.iter().any(|c| {
            matches!(
                c.role,
                ChannelRole::ColorIntensity {
                    color: OflColor::White | OflColor::WarmWhite | OflColor::ColdWhite
                }
            )
        })
    };

    let cell_has_intensity_at = |idx: usize| -> bool {
        if use_precomputed {
            fixture
                .cell_has_dedicated_intensity
                .get(idx)
                .copied()
                .unwrap_or(false)
        } else {
            fixture.channels.iter().any(|c| {
                matches!(c.target, ChannelTarget::Cell { cell_index, .. } if (cell_index as usize) == idx)
                    && c.role == ChannelRole::Intensity
            })
        }
    };
    let cell_has_white_at = |idx: usize| -> bool {
        if use_precomputed {
            fixture.cell_has_white.get(idx).copied().unwrap_or(false)
        } else {
            fixture.channels.iter().any(|c| {
                matches!(c.target, ChannelTarget::Cell { cell_index, .. } if (cell_index as usize) == idx)
                    && matches!(
                        c.role,
                        ChannelRole::ColorIntensity {
                            color: OflColor::White | OflColor::WarmWhite | OflColor::ColdWhite
                        }
                    )
            })
        }
    };

    let (bounded_pan, bounded_tilt) = if fx_state.bypass_stage_bounds {
        (fx_state.pan.clamp(0.0, 1.0), fx_state.tilt.clamp(0.0, 1.0))
    } else {
        fixture.stage_bounds.apply(fx_state.pan, fx_state.tilt)
    };

    let bicolor_white_only = {
        let mut warm = false;
        let mut cold = false;
        let mut rgb = false;
        for c in &fixture.channels {
            if let ChannelRole::ColorIntensity { color } = &c.role {
                match color {
                    OflColor::WarmWhite => warm = true,
                    OflColor::ColdWhite => cold = true,
                    OflColor::Red | OflColor::Green | OflColor::Blue => rgb = true,
                    _ => {}
                }
            }
        }
        warm && cold && !rgb
    };

    for (ch_idx, ch) in fixture.channels.iter().enumerate() {
        match &ch.role {
            ChannelRole::FineAlias { .. } => {
                // Written alongside parent coarse channel
            }
            ChannelRole::Unmapped { .. } => {
                write_channel(ch, ch.default_value);
            }
            ChannelRole::Pan => {
                if fx_state.pan_touched || !fixture.stage_bounds.is_default() {
                    write_linear_slot(ch_idx, fixture, bounded_pan, &mut write_channel);
                } else {
                    write_linear_slot(ch_idx, fixture, bounded_pan, &mut write_channel);
                }
            }
            ChannelRole::Tilt => {
                write_linear_slot(ch_idx, fixture, bounded_tilt, &mut write_channel);
            }
            ChannelRole::Zoom => {
                if fx_state.zoom_touched {
                    write_linear_slot(ch_idx, fixture, fx_state.zoom, &mut write_channel);
                } else {
                    write_channel(ch, ch.default_value);
                }
            }
            ChannelRole::Focus => {
                if fx_state.focus_touched {
                    write_linear_slot(ch_idx, fixture, fx_state.focus, &mut write_channel);
                } else {
                    write_channel(ch, ch.default_value);
                }
            }
            ChannelRole::Iris => {
                if fx_state.iris_touched {
                    write_linear_slot(ch_idx, fixture, fx_state.iris, &mut write_channel);
                } else {
                    write_channel(ch, ch.default_value);
                }
            }
            ChannelRole::Frost => {
                if fx_state.frost_touched {
                    write_linear_slot(ch_idx, fixture, fx_state.frost, &mut write_channel);
                } else {
                    write_channel(ch, ch.default_value);
                }
            }
            ChannelRole::GoboWheel { slots, .. } => {
                if fx_state.gobo_slot_touched {
                    let dmx = select_gobo_wheel_dmx(fx_state.gobo_slot, slots, ch.default_value);
                    write_channel(ch, dmx);
                } else {
                    write_channel(ch, ch.default_value);
                }
            }
            ChannelRole::GoboRotation { ranges } => {
                if fx_state.gobo_rotation_touched {
                    let dmx = map_rotation_dmx(fx_state.gobo_rotation, ranges, ch.default_value);
                    write_channel(ch, dmx);
                } else {
                    write_channel(ch, ch.default_value);
                }
            }
            ChannelRole::Prism { ranges } => {
                if fx_state.prism_touched {
                    let dmx = map_prism_dmx(fx_state.prism, ranges, ch.default_value);
                    write_channel(ch, dmx);
                } else {
                    write_channel(ch, ch.default_value);
                }
            }
            ChannelRole::PrismRotation { ranges } => {
                if fx_state.prism_rotation_touched {
                    let dmx = map_rotation_dmx(fx_state.prism_rotation, ranges, ch.default_value);
                    write_channel(ch, dmx);
                } else {
                    write_channel(ch, ch.default_value);
                }
            }
            ChannelRole::ShutterStrobe { capabilities } => {
                let dmx =
                    map_hardware_shutter_dmx(fx_state.shutter, capabilities, ch.default_value);
                write_channel(ch, dmx);
            }
            ChannelRole::WheelSlot { slots, .. } => {
                let target_rgb = match ch.target {
                    ChannelTarget::Cell { cell_index, .. } => local_cells
                        .get(cell_index as usize)
                        .map(|c| c.color)
                        .unwrap_or([0.0, 0.0, 0.0]),
                    ChannelTarget::Fixture => local_cells
                        .first()
                        .map(|c| c.color)
                        .unwrap_or([0.0, 0.0, 0.0]),
                };
                let dmx = select_color_wheel_dmx_precomputed(
                    target_rgb,
                    slots,
                    &ch.wheel_slot_oklabs,
                    fixture_idx,
                    ch_idx,
                    quantizer_state,
                );
                write_channel(ch, dmx);
            }
            ChannelRole::Intensity => match ch.target {
                ChannelTarget::Fixture => {
                    let val = if fixture.cell_count <= 1 {
                        let cell_dim = local_cells.first().map(|c| c.dimmer).unwrap_or(1.0);
                        (cell_dim * fx_state.master_dimmer * strobe_gate).clamp(0.0, 1.0)
                    } else {
                        (fx_state.master_dimmer * strobe_gate).clamp(0.0, 1.0)
                    };
                    write_scalar_slot(ch_idx, fixture, val, true, cal, &mut write_channel);
                }
                ChannelTarget::Cell { cell_index, .. } => {
                    let cell_dim = local_cells
                        .get(cell_index as usize)
                        .map(|c| c.dimmer)
                        .unwrap_or(0.0);
                    let val = (cell_dim * strobe_gate).clamp(0.0, 1.0);
                    write_scalar_slot(ch_idx, fixture, val, true, cal, &mut write_channel);
                }
            },
            ChannelRole::ColorIntensity { color } => {
                let (cell_dim, cell_color, cell_color_touched, has_int, has_white) = match ch.target
                {
                    ChannelTarget::Cell { cell_index, .. } => {
                        let idx = cell_index as usize;
                        let st = local_cells.get(idx).cloned().unwrap_or_default();
                        let dedicated = cell_has_intensity_at(idx)
                            || (fixture.cell_count == 1 && fixture_has_master_intensity);
                        let white = cell_has_white_at(idx)
                            || (fixture.cell_count == 1 && has_fixture_white);
                        (st.dimmer, st.color, st.color_touched, dedicated, white)
                    }
                    ChannelTarget::Fixture => {
                        let st = local_cells.first().cloned().unwrap_or_default();
                        let dedicated = fixture_has_master_intensity || cell_has_intensity_at(0);
                        let white = has_fixture_white || cell_has_white_at(0);
                        (st.dimmer, st.color, st.color_touched, dedicated, white)
                    }
                };

                let is_cmy_channel = fixture.has_cmy_mixing
                    && matches!(color, OflColor::Cyan | OflColor::Magenta | OflColor::Yellow);

                let perceptual_rgb = if is_cmy_channel && !cell_color_touched {
                    // Untouched color on a CMY fixture defaults to open white (C=0, M=0, Y=0)
                    [1.0, 1.0, 1.0]
                } else {
                    [
                        linear_channel_to_srgb(cell_color[0]),
                        linear_channel_to_srgb(cell_color[1]),
                        linear_channel_to_srgb(cell_color[2]),
                    ]
                };

                // Virtual Dimmer: when no hardware dimmer exists on the fixture/cell, fold both
                // cell dimmer and master dimmer (if untouched, master_dimmer == 1.0 or 0.0).
                let virtual_dim = if has_int {
                    1.0
                } else {
                    let master_factor =
                        if !fixture_has_master_intensity && fx_state.master_dimmer_touched {
                            fx_state.master_dimmer
                        } else {
                            1.0
                        };
                    (cell_dim * master_factor * strobe_gate).clamp(0.0, 1.0)
                };

                if is_cmy_channel {
                    let effective_rgb = if has_int {
                        perceptual_rgb
                    } else {
                        [
                            perceptual_rgb[0] * virtual_dim,
                            perceptual_rgb[1] * virtual_dim,
                            perceptual_rgb[2] * virtual_dim,
                        ]
                    };
                    let component = color_component_for_ofl(
                        *color,
                        effective_rgb[0],
                        effective_rgb[1],
                        effective_rgb[2],
                        0.0,
                        effective_rgb,
                        true,
                    );
                    // Subtractive CMY flags are optical filters (linear, no dimmer deadzone)
                    write_linear_slot(ch_idx, fixture, component, &mut write_channel);
                    continue;
                }

                let (rw, gw, bw, ww) = if has_white {
                    extract_rgbw(
                        perceptual_rgb[0],
                        perceptual_rgb[1],
                        perceptual_rgb[2],
                        cal.white_mode,
                        cal.white_gain,
                        cal.gamma,
                    )
                } else {
                    (perceptual_rgb[0], perceptual_rgb[1], perceptual_rgb[2], 0.0)
                };

                let component = if bicolor_white_only
                    && matches!(color, OflColor::WarmWhite | OflColor::ColdWhite)
                {
                    bicolor_white_component(*color, perceptual_rgb)
                } else {
                    color_component_for_ofl(*color, rw, gw, bw, ww, perceptual_rgb, false)
                };
                if has_int {
                    write_scalar_slot(ch_idx, fixture, component, false, cal, &mut write_channel);
                } else {
                    let scaled = (component * virtual_dim).clamp(0.0, 1.0);
                    write_scalar_slot(ch_idx, fixture, scaled, true, cal, &mut write_channel);
                }
            }
        }
    }

    strobe_clamped
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ofl::expander::StrobeRange;

    #[test]
    fn bicolor_white_tracks_color_temperature_and_brightness() {
        let neutral = [0.8, 0.8, 0.8];
        assert!((bicolor_white_component(OflColor::WarmWhite, neutral) - 0.8).abs() < 1e-5);
        assert!((bicolor_white_component(OflColor::ColdWhite, neutral) - 0.8).abs() < 1e-5);
        let warm = [1.0, 0.6, 0.1];
        assert!(
            bicolor_white_component(OflColor::WarmWhite, warm)
                > bicolor_white_component(OflColor::ColdWhite, warm)
        );
        let cool = [0.1, 0.6, 1.0];
        assert!(
            bicolor_white_component(OflColor::ColdWhite, cool)
                > bicolor_white_component(OflColor::WarmWhite, cool)
        );
        assert_eq!(bicolor_white_component(OflColor::WarmWhite, [0.0; 3]), 0.0);
    }

    fn make_slot(
        dmx_offset: usize,
        name: &str,
        target: ChannelTarget,
        role: ChannelRole,
    ) -> CompiledChannelSlot {
        CompiledChannelSlot {
            universe_id: 1,
            universe_index: Some(0),
            dmx_address: (dmx_offset + 1) as u16,
            name: name.to_string(),
            default_value: 0,
            target,
            role,
            fine_channel_offset: None,
            wheel_slot_oklabs: Vec::new(),
        }
    }

    #[test]
    fn virtual_dimmer_vs_dedicated_intensity_and_single_vs_multicell_master_routing() {
        // 1) Multi-cell fixture with Master Dimmer ONLY -> Virtual Dimmer scales cell colors
        let mut multi_fixture = CompiledFixture {
            id: "fx_multi".into(),
            name: "Multi Tube".into(),
            profile: "test".into(),
            mode: "multi".into(),
            calibration: FixtureCalibration {
                gamma: 1.0,
                min_dimmer_dmx: 0,
                max_dimmer_dmx: 255,
                white_mode: WhiteMode::Off,
                white_gain: 1.0,
            },
            role: None,
            cell_start: 0,
            cell_count: 2,
            channels: vec![
                make_slot(
                    0,
                    "Master Dimmer",
                    ChannelTarget::Fixture,
                    ChannelRole::Intensity,
                ),
                make_slot(
                    1,
                    "Red 1",
                    ChannelTarget::Cell {
                        cell_index: 0,
                        pixel_key: "1".into(),
                    },
                    ChannelRole::ColorIntensity {
                        color: OflColor::Red,
                    },
                ),
                make_slot(
                    2,
                    "Red 2",
                    ChannelTarget::Cell {
                        cell_index: 1,
                        pixel_key: "2".into(),
                    },
                    ChannelRole::ColorIntensity {
                        color: OflColor::Red,
                    },
                ),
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
        multi_fixture.compute_precomputed_flags();
        let mut q = QuantizerState::default();
        let mut multi_dmx = [0u8; 3];
        quantize_fixture_to_dmx(
            0,
            &multi_fixture,
            &FixtureTraitState {
                master_dimmer: 1.0,
                master_dimmer_touched: false,
                any_cell_touched: true,
                any_cell_dimmer_touched: true,
                shutter: ShutterState::Open,
                shutter_touched: false,
                ..FixtureTraitState::default()
            },
            &[
                CellTraitState {
                    dimmer: 0.5,
                    dimmer_touched: true,
                    color: [1.0, 0.0, 0.0],
                    color_touched: true,
                },
                CellTraitState {
                    dimmer: 1.0,
                    dimmer_touched: true,
                    color: [1.0, 0.0, 0.0],
                    color_touched: true,
                },
            ],
            0.0,
            &mut q,
            |slot, val| multi_dmx[(slot.dmx_address - 1) as usize] = val,
        );
        assert_eq!(multi_dmx[0], 255);
        assert_eq!(multi_dmx[1], 128);
        assert_eq!(multi_dmx[2], 255);

        // 2) Single-cell fixture with Master Dimmer -> Master gets cell[0].dimmer * master_dimmer, Red stays unscaled
        let mut single_fixture = CompiledFixture {
            id: "fx_single".into(),
            name: "Single Par".into(),
            profile: "test".into(),
            mode: "single".into(),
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
                make_slot(
                    0,
                    "Master Dimmer",
                    ChannelTarget::Fixture,
                    ChannelRole::Intensity,
                ),
                make_slot(
                    1,
                    "Red",
                    ChannelTarget::Cell {
                        cell_index: 0,
                        pixel_key: "1".into(),
                    },
                    ChannelRole::ColorIntensity {
                        color: OflColor::Red,
                    },
                ),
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
        single_fixture.compute_precomputed_flags();
        let mut single_dmx = [0u8; 2];
        quantize_fixture_to_dmx(
            0,
            &single_fixture,
            &FixtureTraitState {
                master_dimmer: 0.5,
                master_dimmer_touched: true,
                any_cell_touched: true,
                any_cell_dimmer_touched: true,
                shutter: ShutterState::Open,
                shutter_touched: false,
                ..FixtureTraitState::default()
            },
            &[CellTraitState {
                dimmer: 0.5,
                dimmer_touched: true,
                color: [1.0, 0.0, 0.0],
                color_touched: true,
            }],
            0.0,
            &mut q,
            |slot, val| single_dmx[(slot.dmx_address - 1) as usize] = val,
        );
        assert_eq!(single_dmx[0], 64); // 0.25 * 255
        assert_eq!(single_dmx[1], 255); // unscaled color
    }

    #[test]
    fn deadzone_applies_min_dimmer_dmx_and_zero_input_outputs_exact_zero() {
        assert_eq!(quantize_value_u8(0.0, 2.2, 12, 240, true), 0);
        let low = quantize_value_u8(0.01, 2.2, 12, 240, true);
        assert!(low >= 12);
        assert_eq!(quantize_value_u8(1.0, 2.2, 12, 240, true), 240);
    }

    #[test]
    fn rgbw_replace_add_and_off_modes_with_gamma_luminance_compensation() {
        // Off keeps white at 0
        let (r_off, g_off, b_off, w_off) = extract_rgbw(0.8, 0.4, 0.4, WhiteMode::Off, 1.0, 2.2);
        assert_eq!(w_off, 0.0);
        assert!((r_off - 0.8).abs() < 1e-6);
        assert!((g_off - 0.4).abs() < 1e-6);
        assert!((b_off - 0.4).abs() < 1e-6);

        // Add preserves RGB and sets W = min * gain
        let (r_add, _, _, w_add) = extract_rgbw(0.8, 0.4, 0.4, WhiteMode::Add, 0.5, 2.2);
        assert!((r_add - 0.8).abs() < 1e-6);
        assert!((w_add - 0.2).abs() < 1e-6);

        // Replace extracts common white with gamma compensation: r^g + w^g == max^g
        let (r_rep, g_rep, b_rep, w_rep) =
            extract_rgbw(0.8, 0.4, 0.4, WhiteMode::Replace, 1.0, 2.2);
        assert!(g_rep <= 1e-6 && b_rep <= 1e-6);
        let post_gamma_sum = r_rep.powf(2.2) + w_rep.powf(2.2);
        assert!(
            (post_gamma_sum - 0.8_f32.powf(2.2)).abs() < 1e-4,
            "expected post-gamma luminance compensation: sum={post_gamma_sum}"
        );
    }

    #[test]
    fn color_wheel_matches_oklab_with_sequential_hysteresis_and_resets_on_time_jump() {
        let slots = vec![
            ResolvedWheelSlot {
                slot_number: 1,
                dmx_range: [0, 9],
                name: Some("Open White".into()),
                colors_hex: vec!["#FFFFFF".into()],
            },
            ResolvedWheelSlot {
                slot_number: 2,
                dmx_range: [10, 19],
                name: Some("Warm Orange".into()),
                colors_hex: vec!["#FF6600".into()],
            },
            ResolvedWheelSlot {
                slot_number: 3,
                dmx_range: [20, 29],
                name: Some("Amber Gold".into()),
                colors_hex: vec!["#FF7200".into()],
            },
            ResolvedWheelSlot {
                slot_number: 4,
                dmx_range: [30, 39],
                name: Some("Gobo Spin".into()),
                colors_hex: Vec::new(),
            },
        ];

        let mut q = QuantizerState::default();
        q.prepare_for_time(0.0);
        // Slightly closer to #FF6600 -> selects slot 2 (midpoint 14)
        let orange = parse_hex_to_oklab("#FF6800").unwrap();
        let dmx1 = select_color_wheel_dmx(
            super::super::color::oklab_to_linear_rgb(orange),
            &slots,
            0,
            0,
            &mut q,
        );
        assert_eq!(dmx1, 14);
        q.commit_time(0.0);

        // Sequential frame (+0.023s): slightly closer to #FF7200, but distance gain < 0.03 -> hysteresis holds slot 2!
        q.prepare_for_time(0.023);
        let amber_edge = parse_hex_to_oklab("#FF6D00").unwrap();
        let dmx2 = select_color_wheel_dmx(
            super::super::color::oklab_to_linear_rgb(amber_edge),
            &slots,
            0,
            0,
            &mut q,
        );
        assert_eq!(dmx2, 14);
        q.commit_time(0.023);

        // Time jump (> 0.1s): hysteresis bypassed, selects closest slot (#FF7200 -> midpoint 24)
        q.prepare_for_time(5.0);
        let close_to_slot3 = parse_hex_to_oklab("#FF7100").unwrap();
        let dmx3 = select_color_wheel_dmx(
            super::super::color::oklab_to_linear_rgb(close_to_slot3),
            &slots,
            0,
            0,
            &mut q,
        );
        assert_eq!(dmx3, 24);
    }

    #[test]
    fn hardware_shutter_interpolates_hz_and_software_strobe_caps_at_11hz_deterministically() {
        let caps = vec![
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
            StrobeRange {
                dmx_range: [16, 200],
                effect: OflShutterEffect::Strobe,
                random_timing: false,
                speed_start_hz: Some(1.0),
                speed_end_hz: Some(20.0),
            },
            StrobeRange {
                dmx_range: [201, 255],
                effect: OflShutterEffect::Strobe,
                random_timing: true,
                speed_start_hz: Some(1.0),
                speed_end_hz: Some(20.0),
            },
        ];

        assert_eq!(map_hardware_shutter_dmx(ShutterState::Closed, &caps, 0), 3);
        assert_eq!(map_hardware_shutter_dmx(ShutterState::Open, &caps, 0), 11);
        let d_mid = map_hardware_shutter_dmx(ShutterState::StrobeHz(10.5), &caps, 0);
        assert!((d_mid as i16 - 108).abs() <= 1);
        assert_eq!(
            map_hardware_shutter_dmx(ShutterState::RandomStrobe(20.0), &caps, 0),
            255
        );

        // Software strobe caps > 11Hz and is deterministic across calls
        let (gate_on, clamped) = software_strobe_gate(ShutterState::StrobeHz(20.0), 0.01, 0);
        assert!(clamped);
        assert_eq!(gate_on, 1.0);
        let (gate_off, _) = software_strobe_gate(ShutterState::StrobeHz(20.0), 0.06, 0);
        assert_eq!(gate_off, 0.0);

        let (r1, c1) = software_strobe_gate(ShutterState::RandomStrobe(15.0), 1.25, 2);
        let (r2, c2) = software_strobe_gate(ShutterState::RandomStrobe(15.0), 1.25, 2);
        assert!(c1 && c2);
        assert_eq!(r1, r2);
    }

    #[test]
    fn sixteen_bit_channels_split_coarse_and_fine_bytes_accurately() {
        let mut q = QuantizerState::default();
        let mut fixture = CompiledFixture {
            id: "fx_16".into(),
            name: "16bit Dimmer".into(),
            profile: "test".into(),
            mode: "16bit".into(),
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
                    default_value: 0,
                    target: ChannelTarget::Cell {
                        cell_index: 0,
                        pixel_key: "1".into(),
                    },
                    role: ChannelRole::Intensity,
                    fine_channel_offset: Some(1),
                    wheel_slot_oklabs: Vec::new(),
                },
                CompiledChannelSlot {
                    universe_id: 1,
                    universe_index: Some(0),
                    dmx_address: 2,
                    name: "Dimmer fine".into(),
                    default_value: 0,
                    target: ChannelTarget::Cell {
                        cell_index: 0,
                        pixel_key: "1".into(),
                    },
                    role: ChannelRole::FineAlias {
                        parent_channel_name: "Dimmer".into(),
                        parent_offset: 0,
                        resolution_byte_index: 1,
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
        fixture.compute_precomputed_flags();

        let mut dmx = [0u8; 2];
        quantize_fixture_to_dmx(
            0,
            &fixture,
            &FixtureTraitState {
                master_dimmer: 1.0,
                master_dimmer_touched: false,
                any_cell_touched: true,
                any_cell_dimmer_touched: true,
                shutter: ShutterState::Open,
                shutter_touched: false,
                ..FixtureTraitState::default()
            },
            &[CellTraitState {
                dimmer: 0.5,
                dimmer_touched: true,
                color: [0.0, 0.0, 0.0],
                color_touched: false,
            }],
            0.0,
            &mut q,
            |slot, val| dmx[(slot.dmx_address - 1) as usize] = val,
        );
        // round(0.5 * 65535) = 32768 = 0x8000 -> coarse 128, fine 0
        assert_eq!(dmx, [128, 0]);
    }

    #[test]
    fn quantize_value_u16_guards_non_finite_value_and_gamma_matching_u8() {
        // Non-finite v must return 0 (even with deadzone min_dmx > 0)
        assert_eq!(quantize_value_u16(f32::NAN, 2.2, 10, 255, true), 0);
        assert_eq!(quantize_value_u16(f32::INFINITY, 2.2, 10, 255, true), 0);
        assert_eq!(quantize_value_u16(f32::NEG_INFINITY, 2.2, 10, 255, true), 0);

        // Non-finite gamma must fall back to linear gamma = 1.0 (matching quantize_value_u8)
        let u8_inf_g = quantize_value_u8(0.5, f32::INFINITY, 10, 255, true);
        let u16_inf_g = quantize_value_u16(0.5, f32::INFINITY, 10, 255, true);
        assert_eq!(
            (u16_inf_g >> 8) as u8,
            u8_inf_g,
            "quantize_value_u16 with gamma=INF should fall back to gamma=1.0 like quantize_value_u8"
        );

        let u8_nan_g = quantize_value_u8(0.5, f32::NAN, 10, 255, true);
        let u16_nan_g = quantize_value_u16(0.5, f32::NAN, 10, 255, true);
        assert_eq!(
            (u16_nan_g >> 8) as u8,
            u8_nan_g,
            "quantize_value_u16 with gamma=NAN should fall back to gamma=1.0 like quantize_value_u8"
        );
    }

    #[test]
    fn moving_head_16bit_pan_tilt_stage_bounds_beam_optics_and_cmy_quantize_accurately() {
        use crate::show::patch::StageBounds;

        let mut fixture = CompiledFixture {
            id: "mh_1".into(),
            name: "Pro Spot CMY".into(),
            profile: "test".into(),
            mode: "14ch".into(),
            calibration: FixtureCalibration {
                gamma: 2.2, // Mechanical pan/tilt/optics must NOT apply dimmer gamma!
                min_dimmer_dmx: 10,
                max_dimmer_dmx: 245,
                white_mode: WhiteMode::Off,
                white_gain: 1.0,
            },
            stage_bounds: StageBounds {
                pan_invert: true,
                tilt_invert: false,
                pan_tilt_swap: false,
                pan_min: 0.25,
                pan_max: 0.75,
                tilt_min: 0.0,
                tilt_max: 1.0,
            },
            role: None,
            cell_start: 0,
            cell_count: 1,
            channels: vec![
                CompiledChannelSlot {
                    fine_channel_offset: Some(1),
                    ..make_slot(0, "Pan", ChannelTarget::Fixture, ChannelRole::Pan)
                },
                make_slot(
                    1,
                    "Pan fine",
                    ChannelTarget::Fixture,
                    ChannelRole::FineAlias {
                        parent_channel_name: "Pan".into(),
                        parent_offset: 0,
                        resolution_byte_index: 1,
                    },
                ),
                CompiledChannelSlot {
                    fine_channel_offset: Some(3),
                    ..make_slot(2, "Tilt", ChannelTarget::Fixture, ChannelRole::Tilt)
                },
                make_slot(
                    3,
                    "Tilt fine",
                    ChannelTarget::Fixture,
                    ChannelRole::FineAlias {
                        parent_channel_name: "Tilt".into(),
                        parent_offset: 2,
                        resolution_byte_index: 1,
                    },
                ),
                make_slot(4, "Dimmer", ChannelTarget::Fixture, ChannelRole::Intensity),
                make_slot(
                    5,
                    "Cyan",
                    ChannelTarget::Cell {
                        cell_index: 0,
                        pixel_key: "1".into(),
                    },
                    ChannelRole::ColorIntensity {
                        color: OflColor::Cyan,
                    },
                ),
                make_slot(
                    6,
                    "Magenta",
                    ChannelTarget::Cell {
                        cell_index: 0,
                        pixel_key: "1".into(),
                    },
                    ChannelRole::ColorIntensity {
                        color: OflColor::Magenta,
                    },
                ),
                make_slot(
                    7,
                    "Yellow",
                    ChannelTarget::Cell {
                        cell_index: 0,
                        pixel_key: "1".into(),
                    },
                    ChannelRole::ColorIntensity {
                        color: OflColor::Yellow,
                    },
                ),
                make_slot(8, "Zoom", ChannelTarget::Fixture, ChannelRole::Zoom),
                make_slot(9, "Focus", ChannelTarget::Fixture, ChannelRole::Focus),
                make_slot(10, "Iris", ChannelTarget::Fixture, ChannelRole::Iris),
                make_slot(
                    11,
                    "Gobo",
                    ChannelTarget::Fixture,
                    ChannelRole::GoboWheel {
                        wheel_name: Some("Gobo 1".into()),
                        slots: vec![
                            ResolvedWheelSlot {
                                slot_number: 1,
                                dmx_range: [0, 84],
                                name: Some("Open".into()),
                                colors_hex: Vec::new(),
                            },
                            ResolvedWheelSlot {
                                slot_number: 2,
                                dmx_range: [85, 169],
                                name: Some("Star".into()),
                                colors_hex: Vec::new(),
                            },
                        ],
                    },
                ),
                make_slot(
                    12,
                    "Prism",
                    ChannelTarget::Fixture,
                    ChannelRole::Prism {
                        ranges: vec![
                            PrismRange {
                                dmx_range: [0, 127],
                                active: false,
                                name: None,
                            },
                            PrismRange {
                                dmx_range: [128, 255],
                                active: true,
                                name: Some("3-Facet".into()),
                            },
                        ],
                    },
                ),
                make_slot(13, "Frost", ChannelTarget::Fixture, ChannelRole::Frost),
            ],
            has_hardware_shutter: false,
            fixture_has_master_intensity: false,
            has_fixture_white: false,
            has_pan_tilt: false,
            has_cmy_mixing: false,
            has_color_mixing_or_wheel: false,
            has_optical_traits: false,
            cell_has_dedicated_intensity: Vec::new(),
            cell_has_white: Vec::new(),
        };
        fixture.compute_precomputed_flags();
        assert!(fixture.has_pan_tilt);
        assert!(fixture.has_cmy_mixing);
        assert!(fixture.has_optical_traits);

        let mut q = QuantizerState::default();
        let mut dmx = [0u8; 14];
        quantize_fixture_to_dmx(
            0,
            &fixture,
            &FixtureTraitState {
                master_dimmer: 1.0,
                master_dimmer_touched: true,
                any_cell_touched: true,
                any_cell_dimmer_touched: true,
                pan: 0.0, // inverted -> 1.0 -> mapped into [0.25..0.75] -> 0.75 -> 49151 = 0xBFFF -> [191, 255]
                pan_touched: true,
                tilt: 0.5, // linear 0.5 -> 32768 = 0x8000 -> [128, 0]
                tilt_touched: true,
                zoom: 0.5,
                zoom_touched: true,
                focus: 0.25,
                focus_touched: true,
                iris: 1.0,
                iris_touched: true,
                gobo_slot: 2,
                gobo_slot_touched: true,
                prism: 1.0,
                prism_touched: true,
                frost: 0.5,
                frost_touched: true,
                ..FixtureTraitState::default()
            },
            &[CellTraitState {
                dimmer: 1.0,
                dimmer_touched: true,
                color: [1.0, 0.0, 0.0], // Pure red -> C=0, M=255, Y=255
                color_touched: true,
            }],
            0.0,
            &mut q,
            |slot, val| dmx[(slot.dmx_address - 1) as usize] = val,
        );

        assert_eq!((dmx[0], dmx[1]), (191, 255)); // Pan 16-bit bounded + inverted
        assert_eq!((dmx[2], dmx[3]), (128, 0)); // Tilt 16-bit exact midpoint (linear, no gamma!)
        assert_eq!(dmx[4], 245); // Dimmer respects max_dimmer_dmx
        assert_eq!((dmx[5], dmx[6], dmx[7]), (0, 255, 255)); // Subtractive CMY for pure Red
        assert_eq!(dmx[8], 128); // Zoom 50%
        assert_eq!(dmx[9], 64); // Focus 25%
        assert_eq!(dmx[10], 255); // Iris 100%
        assert_eq!(dmx[11], 127); // Gobo slot 2 midpoint of [85, 169]
        assert_eq!(dmx[12], 255); // Prism active at 1.0
        assert_eq!(dmx[13], 128); // Frost 50%
    }

    #[test]
    fn extended_rgbawuvl_and_virtual_dimmer_scale_without_hardware_intensity() {
        let mut fixture = CompiledFixture {
            id: "fx_rgbauvl".into(),
            name: "RGBAUVL Wash (No Dimmer)".into(),
            profile: "test".into(),
            mode: "6ch".into(),
            calibration: FixtureCalibration {
                gamma: 1.0,
                min_dimmer_dmx: 10,
                max_dimmer_dmx: 255,
                white_mode: WhiteMode::Off,
                white_gain: 1.0,
            },
            stage_bounds: Default::default(),
            role: None,
            cell_start: 0,
            cell_count: 1,
            channels: vec![
                make_slot(
                    0,
                    "Red",
                    ChannelTarget::Fixture,
                    ChannelRole::ColorIntensity {
                        color: OflColor::Red,
                    },
                ),
                make_slot(
                    1,
                    "Green",
                    ChannelTarget::Fixture,
                    ChannelRole::ColorIntensity {
                        color: OflColor::Green,
                    },
                ),
                make_slot(
                    2,
                    "Blue",
                    ChannelTarget::Fixture,
                    ChannelRole::ColorIntensity {
                        color: OflColor::Blue,
                    },
                ),
                make_slot(
                    3,
                    "Amber",
                    ChannelTarget::Fixture,
                    ChannelRole::ColorIntensity {
                        color: OflColor::Amber,
                    },
                ),
                make_slot(
                    4,
                    "Lime",
                    ChannelTarget::Fixture,
                    ChannelRole::ColorIntensity {
                        color: OflColor::Lime,
                    },
                ),
                make_slot(
                    5,
                    "UV",
                    ChannelTarget::Fixture,
                    ChannelRole::ColorIntensity {
                        color: OflColor::Uv,
                    },
                ),
            ],
            has_hardware_shutter: false,
            fixture_has_master_intensity: false,
            has_fixture_white: false,
            has_pan_tilt: false,
            has_cmy_mixing: false,
            has_color_mixing_or_wheel: false,
            has_optical_traits: false,
            cell_has_dedicated_intensity: Vec::new(),
            cell_has_white: Vec::new(),
        };
        fixture.compute_precomputed_flags();

        let mut q = QuantizerState::default();
        let mut dmx_amber = [0u8; 6];
        // Warm amber-orange with Virtual Dimmer at 0.5 via master_dimmer
        quantize_fixture_to_dmx(
            0,
            &fixture,
            &FixtureTraitState {
                master_dimmer: 0.5,
                master_dimmer_touched: true,
                any_cell_touched: true,
                any_cell_dimmer_touched: false,
                ..FixtureTraitState::default()
            },
            &[CellTraitState {
                dimmer: 1.0,
                dimmer_touched: false,
                color: [1.0, 0.35, 0.0],
                color_touched: true,
            }],
            0.0,
            &mut q,
            |slot, val| dmx_amber[(slot.dmx_address - 1) as usize] = val,
        );
        assert!(
            dmx_amber[0] > 110 && dmx_amber[0] < 150,
            "Red virtual dimmed ~50%: {:?}",
            dmx_amber
        );
        assert!(
            dmx_amber[3] > 90,
            "Amber channel extracted for warm orange: {:?}",
            dmx_amber
        );
        assert_eq!(dmx_amber[5], 0, "UV must be 0 for warm orange");

        // Zero dimmer MUST output exact DMX 0 across all channels (bypassing min_dimmer_dmx=10)
        let mut dmx_zero = [99u8; 6];
        quantize_fixture_to_dmx(
            0,
            &fixture,
            &FixtureTraitState {
                master_dimmer: 0.0,
                master_dimmer_touched: true,
                any_cell_touched: true,
                any_cell_dimmer_touched: false,
                ..FixtureTraitState::default()
            },
            &[CellTraitState {
                dimmer: 0.0,
                dimmer_touched: true,
                color: [1.0, 0.5, 1.0],
                color_touched: true,
            }],
            0.0,
            &mut q,
            |slot, val| dmx_zero[(slot.dmx_address - 1) as usize] = val,
        );
        assert_eq!(dmx_zero, [0, 0, 0, 0, 0, 0]);
    }
}
