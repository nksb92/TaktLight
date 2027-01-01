use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::audio::autopilot::{
    build_procedural_autopilot_assets_for_roles, palette_mood_weight, resolve_auto_rotate_beats,
    role_rotation_scale, EnergyProfileDef, ShuffleBag,
};
use crate::audio::energy::EnergyTier;
use crate::audio::track_energy::TrackEnergyAnalysis;
use crate::audio::TransientBand;
use crate::fx::automation::{clamp_target_value, eval_unit_cubic_bezier, preset_bezier_handles};
use crate::show::auto_timeline_def::{
    AutoScope, AutoTimelineSettingsDef, AutoTrackMode, AutoZoneDef, SectionKind,
};
use crate::show::beat_grid::{beat_at_time, build_bar_grid, time_at_beat};
use crate::show::patch::FixtureRole;
use crate::show::undo::ShowCommand;
use crate::show::xml::{
    AutomationCurveDef, AutomationKeyframeDef, AutomationTarget, ClipDef, ColorPaletteDef,
    FxBlockDef, FxElementDef, KeyframeInterpolation, SceneDef, ShowState, TimelineMarkerDef,
    TrackDef, TrackType,
};
use crate::show::ShowError;
use crate::state::plan::CompiledFixture;

pub struct AutoTimelineInput<'a> {
    pub show: &'a ShowState,
    pub timeline_id: &'a str,
    pub analysis: &'a TrackEnergyAnalysis,
    pub audio_clip_start_sec: f64,
    pub profile: &'a EnergyProfileDef,
    pub compiled_fixtures: &'a [CompiledFixture],
    pub cell_count: usize,
}

pub struct AutoTimelineOutput {
    pub commands: Vec<ShowCommand>,
    pub report: AutoTimelineReport,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct AutoTimelineReport {
    pub zones_used: usize,
    pub clips_created: usize,
    pub tracks_created: Vec<String>,
    pub tracks_updated: Vec<String>,
    pub materialized_scene_ids: Vec<String>,
    pub warnings: Vec<String>,
}

const DEFAULT_RNG_SEED: u64 = 0x9E37_79B9_7F4A_7C15;

fn fnv1a_64(s: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn track_rng_seed(seed: u64, track_id: &str) -> u64 {
    let mixed = seed ^ fnv1a_64(track_id);
    if mixed == 0 {
        DEFAULT_RNG_SEED
    } else {
        mixed
    }
}

fn role_pool_for_tier(
    pools: &crate::audio::autopilot::RoleTierScenePools,
    tier: EnergyTier,
) -> &[String] {
    match tier {
        EnergyTier::Silence => &pools.silence,
        EnergyTier::Low => &pools.low,
        EnergyTier::Medium => &pools.medium,
        EnergyTier::High => &pools.high,
    }
}

fn role_slug(role: FixtureRole) -> &'static str {
    match role {
        FixtureRole::Wash => "wash",
        FixtureRole::PixelBar => "pixelbar",
        FixtureRole::Blinder => "blinder",
        FixtureRole::Strobe => "strobe",
    }
}

fn role_display_name(role: FixtureRole) -> &'static str {
    match role {
        FixtureRole::Wash => "Wash",
        FixtureRole::PixelBar => "PixelBar",
        FixtureRole::Blinder => "Blinder",
        FixtureRole::Strobe => "Strobe",
    }
}

fn is_base_auto_track_id(id: &str) -> bool {
    matches!(
        id,
        "auto_color"
            | "auto_color_wash"
            | "auto_color_pixelbar"
            | "auto_color_blinder"
            | "auto_color_strobe"
            | "auto_fx"
            | "auto_fx_wash"
            | "auto_fx_pixelbar"
            | "auto_fx_blinder"
            | "auto_fx_strobe"
            | "auto_accents"
    )
}

fn remap_tier(tier: EnergyTier, excluded: &[EnergyTier]) -> Result<EnergyTier, ShowError> {
    if !excluded.contains(&tier) {
        return Ok(tier);
    }
    let tier_rank = |t: EnergyTier| -> i32 {
        match t {
            EnergyTier::Silence => 0,
            EnergyTier::Low => 1,
            EnergyTier::Medium => 2,
            EnergyTier::High => 3,
        }
    };
    let target = tier_rank(tier);
    let mut best: Option<(i32, i32, EnergyTier)> = None;
    for candidate in EnergyTier::ALL {
        if excluded.contains(&candidate) {
            continue;
        }
        let r = tier_rank(candidate);
        let dist = (r - target).abs();
        let better = match best {
            None => true,
            Some((bd, br, _)) => dist < bd || (dist == bd && r > br),
        };
        if better {
            best = Some((dist, r, candidate));
        }
    }
    best.map(|(_, _, t)| t).ok_or_else(|| {
        ShowError::AutoTimeline(
            "All four energy tiers are excluded; leave at least one enabled".into(),
        )
    })
}

fn trim_clips_outside_scope(clips: &[ClipDef], scope_start: f64, scope_end: f64) -> Vec<ClipDef> {
    let mut out = Vec::new();
    for clip in clips {
        let start = clip.start_sec;
        let end = clip.start_sec + clip.duration_sec;
        if end <= scope_start + 1e-6 || start >= scope_end - 1e-6 {
            out.push(clip.clone());
            continue;
        }
        // Fully inside scope -> remove
        if start >= scope_start - 1e-6 && end <= scope_end + 1e-6 {
            continue;
        }
        // Full enclosure: split into left outside and right outside
        if start < scope_start - 1e-6 && end > scope_end + 1e-6 {
            let left_dur = (scope_start - start).max(0.0);
            if left_dur > 1e-4 {
                let mut left = clip.clone();
                left.duration_sec = left_dur;
                left.fade_in_sec = left.fade_in_sec.min((left_dur * 0.5) as f32);
                left.fade_out_sec = left.fade_out_sec.min((left_dur * 0.5) as f32);
                for curve in &mut left.automation_curves {
                    curve.keyframes.retain(|kf| kf.time_sec <= left_dur + 1e-6);
                }
                left.automation_curves.retain(|c| !c.keyframes.is_empty());
                out.push(left);
            }
            let right_dur = (end - scope_end).max(0.0);
            if right_dur > 1e-4 {
                let shift = scope_end - start;
                let mut right = clip.clone();
                right.start_sec = scope_end;
                right.duration_sec = right_dur;
                right.fade_in_sec = right.fade_in_sec.min((right_dur * 0.5) as f32);
                right.fade_out_sec = right.fade_out_sec.min((right_dur * 0.5) as f32);
                for curve in &mut right.automation_curves {
                    for kf in &mut curve.keyframes {
                        kf.time_sec -= shift;
                    }
                    curve.keyframes.retain(|kf| kf.time_sec >= -1e-6);
                    for kf in &mut curve.keyframes {
                        kf.time_sec = kf.time_sec.max(0.0);
                    }
                }
                right.automation_curves.retain(|c| !c.keyframes.is_empty());
                out.push(right);
            }
            continue;
        }
        // Left straddle: keep [start, scope_start]
        if start < scope_start - 1e-6 && end > scope_start + 1e-6 {
            let new_dur = (scope_start - start).max(0.0);
            if new_dur > 1e-4 {
                let mut left = clip.clone();
                left.duration_sec = new_dur;
                left.fade_in_sec = left.fade_in_sec.min((new_dur * 0.5) as f32);
                left.fade_out_sec = left.fade_out_sec.min((new_dur * 0.5) as f32);
                for curve in &mut left.automation_curves {
                    curve.keyframes.retain(|kf| kf.time_sec <= new_dur + 1e-6);
                }
                left.automation_curves.retain(|c| !c.keyframes.is_empty());
                out.push(left);
            }
            continue;
        }
        // Right straddle: keep [scope_end, end]
        if start < scope_end - 1e-6 && end > scope_end + 1e-6 {
            let new_dur = (end - scope_end).max(0.0);
            if new_dur > 1e-4 {
                let shift = scope_end - start;
                let mut right = clip.clone();
                right.start_sec = scope_end;
                right.duration_sec = new_dur;
                right.fade_in_sec = right.fade_in_sec.min((new_dur * 0.5) as f32);
                right.fade_out_sec = right.fade_out_sec.min((new_dur * 0.5) as f32);
                for curve in &mut right.automation_curves {
                    for kf in &mut curve.keyframes {
                        kf.time_sec -= shift;
                    }
                    curve.keyframes.retain(|kf| kf.time_sec >= -1e-6);
                    for kf in &mut curve.keyframes {
                        kf.time_sec = kf.time_sec.max(0.0);
                    }
                }
                right.automation_curves.retain(|c| !c.keyframes.is_empty());
                out.push(right);
            }
        }
    }
    out
}

fn apply_resolve_crossfades(clips: &mut Vec<ClipDef>) {
    enforce_non_overlapping(clips);
    for i in 0..clips.len().saturating_sub(1) {
        let cur_end = clips[i].start_sec + clips[i].duration_sec;
        let next_start = clips[i + 1].start_sec;
        if (next_start - cur_end).abs() <= 1e-3 {
            // DaVinci Resolve-style centered transition on the seam between abutting clips:
            // clips never overlap on the track; transition_in_sec on the incoming clip
            // drives a symmetric smooth crossfade straddling the cut.
            let max_xfade = clips[i].duration_sec.min(clips[i + 1].duration_sec);
            let xfade = (clips[i + 1].fade_in_sec as f64).clamp(0.0, max_xfade);
            if xfade > 1e-4 {
                clips[i + 1].transition_in_sec = xfade as f32;
                clips[i].fade_out_sec = 0.0;
                clips[i + 1].fade_in_sec = 0.0;
            } else {
                clips[i].fade_out_sec = 0.0;
                clips[i + 1].transition_in_sec = 0.0;
            }
        } else {
            clips[i + 1].transition_in_sec = 0.0;
        }
    }
    if let Some(first) = clips.first_mut() {
        first.transition_in_sec = 0.0;
    }
}

fn enforce_non_overlapping(clips: &mut Vec<ClipDef>) {
    clips.sort_by(|a, b| a.start_sec.total_cmp(&b.start_sec));
    let mut i = 0usize;
    while i + 1 < clips.len() {
        let next_start = clips[i + 1].start_sec;
        let cur_end = clips[i].start_sec + clips[i].duration_sec;
        if cur_end > next_start + 1e-6 {
            let new_dur = (next_start - clips[i].start_sec).max(0.0);
            if new_dur < 1e-4 {
                clips.remove(i);
                continue;
            }
            clips[i].duration_sec = new_dur;
            let max_fade = (new_dur * 0.25) as f32;
            clips[i].fade_in_sec = clips[i].fade_in_sec.min(max_fade);
            clips[i].fade_out_sec = clips[i].fade_out_sec.min(max_fade);
        }
        i += 1;
    }
}

#[derive(Debug, Clone)]
struct ClippedZone {
    zone: AutoZoneDef,
    remapped_tier: EnergyTier,
    start_sec: f64,
    end_sec: f64,
}

fn build_zone_segments(
    tempo_map: &[crate::show::xml::TempoPointDef],
    show_bpm: f32,
    grid_offset_sec: f64,
    beats_per_bar: u8,
    zone_start_sec: f64,
    zone_end_sec: f64,
    rotate_beats: f64,
) -> Vec<(f64, f64)> {
    if zone_end_sec <= zone_start_sec + 1e-4 {
        return Vec::new();
    }
    if rotate_beats <= 0.0 {
        return vec![(zone_start_sec, zone_end_sec)];
    }
    let bpb = beats_per_bar.clamp(2, 8) as f64;
    let seg_bars = (rotate_beats / bpb).round().max(1.0);
    let seg_beats = seg_bars * bpb;

    let start_beat = beat_at_time(tempo_map, show_bpm, grid_offset_sec, zone_start_sec);
    let mut segs = Vec::new();
    let mut cur_t = zone_start_sec;
    let mut cur_beat = start_beat;
    while cur_t < zone_end_sec - 1e-4 {
        let next_beat = cur_beat + seg_beats;
        let next_t =
            time_at_beat(tempo_map, show_bpm, grid_offset_sec, next_beat).min(zone_end_sec);
        if next_t <= cur_t + 1e-4 {
            break;
        }
        // If remainder after next_t is tiny (< half a bar), absorb it into this segment
        let remaining_beats =
            beat_at_time(tempo_map, show_bpm, grid_offset_sec, zone_end_sec) - next_beat;
        if remaining_beats > 0.0 && remaining_beats < bpb * 0.5 {
            segs.push((cur_t, zone_end_sec));
            break;
        }
        segs.push((cur_t, next_t));
        cur_t = next_t;
        cur_beat = next_beat;
    }
    if segs.is_empty() {
        segs.push((zone_start_sec, zone_end_sec));
    }
    segs
}

fn eval_ease_in(u: f64) -> f64 {
    let (p1, p2) = preset_bezier_handles(KeyframeInterpolation::EaseIn);
    eval_unit_cubic_bezier(u.clamp(0.0, 1.0), p1, p2)
}

fn eval_ease_out(u: f64) -> f64 {
    let (p1, p2) = preset_bezier_handles(KeyframeInterpolation::EaseOut);
    eval_unit_cubic_bezier(u.clamp(0.0, 1.0), p1, p2)
}

fn build_clip_automation_curves(
    section: SectionKind,
    zone_start: f64,
    zone_end: f64,
    clip_start: f64,
    clip_dur: f64,
    phrase_dur_sec: f64,
    eight_bar_dur_sec: f64,
    speed_multiplier: Option<f32>,
    dimmer_ceiling: Option<f32>,
) -> Vec<AutomationCurveDef> {
    let zone_len = (zone_end - zone_start).max(1e-4);
    let sample_times = [0.0, clip_dur * 0.5, clip_dur];

    let speed_at = |t_abs: f64| -> Option<f32> {
        let u = ((t_abs - zone_start) / zone_len).clamp(0.0, 1.0);
        let base = match section {
            SectionKind::Build => Some((1.0 + 1.0 * eval_ease_in(u)) as f32),
            SectionKind::PreChorus => Some((1.0 + 0.5 * eval_ease_in(u)) as f32),
            SectionKind::Fill => Some((1.25 + 0.75 * eval_ease_in(u)) as f32),
            SectionKind::Drop | SectionKind::Chorus | SectionKind::Solo => {
                Some(speed_multiplier.unwrap_or(1.0))
            }
            SectionKind::Breakdown => {
                let p_len = phrase_dur_sec.min(zone_len).max(1e-4);
                let dt = (t_abs - zone_start).max(0.0);
                if dt < p_len {
                    Some((1.0 - 0.5 * eval_ease_out(dt / p_len)) as f32)
                } else {
                    Some(0.5)
                }
            }
            SectionKind::Bridge => {
                let p_len = phrase_dur_sec.min(zone_len).max(1e-4);
                let dt = (t_abs - zone_start).max(0.0);
                if dt < p_len {
                    Some((1.0 - 0.25 * eval_ease_out(dt / p_len)) as f32)
                } else {
                    Some(0.75)
                }
            }
            SectionKind::Intro | SectionKind::Verse | SectionKind::Outro => speed_multiplier,
        };
        base.map(|v| {
            let scaled = if matches!(
                section,
                SectionKind::Drop
                    | SectionKind::Chorus
                    | SectionKind::Solo
                    | SectionKind::Intro
                    | SectionKind::Verse
                    | SectionKind::Outro
            ) {
                v
            } else {
                v * speed_multiplier.unwrap_or(1.0)
            };
            clamp_target_value(AutomationTarget::Speed, scaled)
        })
    };

    let dimmer_at = |t_abs: f64| -> Option<f32> {
        let u = ((t_abs - zone_start) / zone_len).clamp(0.0, 1.0);
        let base = match section {
            SectionKind::Build => Some((0.6 + 0.4 * eval_ease_in(u)) as f32),
            SectionKind::PreChorus => Some((0.75 + 0.25 * eval_ease_in(u)) as f32),
            SectionKind::Fill => Some((0.7 + 0.3 * eval_ease_in(u)) as f32),
            SectionKind::Outro => {
                let fade_len = eight_bar_dur_sec.min(zone_len).max(1e-4);
                let fade_start = zone_end - fade_len;
                if t_abs <= fade_start {
                    Some(1.0)
                } else {
                    let fu = ((t_abs - fade_start) / fade_len).clamp(0.0, 1.0);
                    Some((1.0 - eval_ease_out(fu)) as f32)
                }
            }
            SectionKind::Intro
            | SectionKind::Verse
            | SectionKind::Chorus
            | SectionKind::Drop
            | SectionKind::Breakdown
            | SectionKind::Bridge
            | SectionKind::Solo => None,
        };
        let combined = match (base, dimmer_ceiling) {
            (Some(v), Some(c)) => Some(v.min(c)),
            (Some(v), None) => Some(v),
            (None, Some(c)) => Some(c),
            (None, None) => None,
        };
        combined.map(|v| clamp_target_value(AutomationTarget::Dimmer, v))
    };

    let mut curves = Vec::new();

    // Speed curve
    let speed_vals: Vec<Option<f32>> = sample_times
        .iter()
        .map(|&tl| speed_at(clip_start + tl))
        .collect();
    if speed_vals.iter().all(Option::is_some) {
        let vals: Vec<f32> = speed_vals.into_iter().map(Option::unwrap).collect();
        if vals.iter().any(|&v| (v - 1.0).abs() > 0.01) {
            curves.push(AutomationCurveDef {
                target: AutomationTarget::Speed,
                keyframes: sample_times
                    .iter()
                    .zip(vals.into_iter())
                    .map(|(&time_sec, value)| AutomationKeyframeDef {
                        time_sec,
                        value,
                        interpolation: KeyframeInterpolation::Linear,
                        out_handle: None,
                        in_handle: None,
                    })
                    .collect(),
            });
        }
    }

    // Dimmer curve
    let dimmer_vals: Vec<Option<f32>> = sample_times
        .iter()
        .map(|&tl| dimmer_at(clip_start + tl))
        .collect();
    if dimmer_vals.iter().all(Option::is_some) {
        let vals: Vec<f32> = dimmer_vals.into_iter().map(Option::unwrap).collect();
        if vals.iter().any(|&v| (v - 1.0).abs() > 0.01) {
            curves.push(AutomationCurveDef {
                target: AutomationTarget::Dimmer,
                keyframes: sample_times
                    .iter()
                    .zip(vals.into_iter())
                    .map(|(&time_sec, value)| AutomationKeyframeDef {
                        time_sec,
                        value,
                        interpolation: KeyframeInterpolation::Linear,
                        out_handle: None,
                        in_handle: None,
                    })
                    .collect(),
            });
        }
    }

    curves
}

fn rewrite_auto_id(id: &str) -> String {
    if let Some(rest) = id.strip_prefix("__auto_") {
        format!("at_{rest}")
    } else {
        id.to_string()
    }
}

fn rewrite_element_palette_refs(el: &mut FxElementDef, pal_map: &HashMap<String, String>) {
    let remap = |opt: &mut Option<String>| {
        if let Some(cur) = opt.as_deref() {
            if let Some(new_id) = pal_map.get(cur) {
                *opt = Some(new_id.clone());
            }
        }
    };
    match el {
        FxElementDef::StaticTrait { palette_ref, .. }
        | FxElementDef::Curve1D { palette_ref, .. }
        | FxElementDef::StepChase { palette_ref, .. }
        | FxElementDef::SpatialShader2D { palette_ref, .. }
        | FxElementDef::Motion2D { palette_ref, .. }
        | FxElementDef::AudioMeter { palette_ref, .. } => remap(palette_ref),
        FxElementDef::SceneSequence { .. }
        | FxElementDef::Strobe { .. }
        | FxElementDef::StepPhaser { .. } => {}
        FxElementDef::SceneStack {
            inline_overrides, ..
        } => {
            for sub in inline_overrides {
                rewrite_element_palette_refs(sub, pal_map);
            }
        }
    }
}

fn collect_element_palette_refs(el: &FxElementDef, out: &mut Vec<String>) {
    match el {
        FxElementDef::StaticTrait { palette_ref, .. }
        | FxElementDef::Curve1D { palette_ref, .. }
        | FxElementDef::StepChase { palette_ref, .. }
        | FxElementDef::SpatialShader2D { palette_ref, .. }
        | FxElementDef::Motion2D { palette_ref, .. }
        | FxElementDef::AudioMeter { palette_ref, .. } => {
            if let Some(id) = palette_ref {
                out.push(id.clone());
            }
        }
        FxElementDef::SceneSequence { .. }
        | FxElementDef::Strobe { .. }
        | FxElementDef::StepPhaser { .. } => {}
        FxElementDef::SceneStack {
            inline_overrides, ..
        } => {
            for sub in inline_overrides {
                collect_element_palette_refs(sub, out);
            }
        }
    }
}

pub fn generate_auto_timeline(input: &AutoTimelineInput) -> Result<AutoTimelineOutput, ShowError> {
    let old_timeline = input
        .show
        .timelines
        .iter()
        .find(|t| t.id == input.timeline_id)
        .ok_or_else(|| {
            ShowError::AutoTimeline(format!("Timeline '{}' not found", input.timeline_id))
        })?;

    if old_timeline.auto_zones.is_empty() {
        return Err(ShowError::AutoTimeline("Detect zones first".into()));
    }

    let settings: AutoTimelineSettingsDef = old_timeline
        .auto_settings
        .as_ref()
        .map(AutoTimelineSettingsDef::sanitized)
        .unwrap_or_default();

    // Validate tier exclusion (must leave at least one)
    let mut active_tiers_count = 0usize;
    for t in EnergyTier::ALL {
        if !settings.excluded_tiers.contains(&t) {
            active_tiers_count += 1;
        }
    }
    if active_tiers_count == 0 {
        return Err(ShowError::AutoTimeline(
            "All four energy tiers are excluded".into(),
        ));
    }

    // 7.3 Scope
    let bar_grid = build_bar_grid(old_timeline, input.show.bpm, settings.beats_per_bar);
    let approx_bar_sec = bar_grid
        .bar_starts_sec
        .windows(2)
        .next()
        .map(|w| (w[1] - w[0]).max(0.25))
        .unwrap_or_else(|| {
            (settings.beats_per_bar as f64) * 60.0 / (input.show.bpm.clamp(20.0, 300.0) as f64)
        });

    let (scope_start, scope_end) = match settings.scope {
        AutoScope::Full => (0.0, old_timeline.duration_sec.max(0.0)),
        AutoScope::LoopRegion => {
            let lin = old_timeline
                .loop_in_sec
                .ok_or_else(|| ShowError::AutoTimeline("Loop region is not set".into()))?;
            let lout = old_timeline
                .loop_out_sec
                .ok_or_else(|| ShowError::AutoTimeline("Loop region is not set".into()))?;
            if lout - lin < approx_bar_sec - 1e-3 {
                return Err(ShowError::AutoTimeline(
                    "Loop region must be at least one bar long".into(),
                ));
            }
            (lin.max(0.0), lout.min(old_timeline.duration_sec))
        }
    };

    // Clip zones to scope and remap excluded tiers
    let mut clipped_zones: Vec<ClippedZone> = Vec::new();
    for z in &old_timeline.auto_zones {
        let s = z.start_sec.max(scope_start);
        let e = z.end_sec.min(scope_end);
        if e <= s + 1e-4 {
            continue;
        }
        let remapped = remap_tier(z.effective_tier(), &settings.excluded_tiers)?;
        clipped_zones.push(ClippedZone {
            zone: z.clone(),
            remapped_tier: remapped,
            start_sec: s,
            end_sec: e,
        });
    }

    if clipped_zones.is_empty() {
        return Err(ShowError::AutoTimeline(
            "No zones overlap the selected scope".into(),
        ));
    }

    let used_tiers: HashSet<EnergyTier> = clipped_zones.iter().map(|z| z.remapped_tier).collect();
    let mut report = AutoTimelineReport {
        zones_used: clipped_zones.len(),
        ..Default::default()
    };

    // Determine Take suffix for NewTracks mode
    let take_num: Option<usize> = match settings.track_mode {
        AutoTrackMode::ReplaceGenerated => None,
        AutoTrackMode::NewTracks => {
            let existing_ids: HashSet<&str> =
                old_timeline.tracks.iter().map(|t| t.id.as_str()).collect();
            let mut n = 2usize;
            loop {
                let suffix = format!("_t{n}");
                let collides = existing_ids.iter().any(|id| id.ends_with(&suffix));
                if !collides {
                    break Some(n);
                }
                n += 1;
            }
        }
    };
    let make_track_id = |base: &str| -> String {
        if let Some(n) = take_num {
            format!("{base}_t{n}")
        } else {
            base.to_string()
        }
    };
    let make_track_name = |base: &str| -> String {
        if let Some(n) = take_num {
            format!("{base} (Take {n})")
        } else {
            base.to_string()
        }
    };

    // 7.5 Determine which generated tracks exist
    // Timeline Super-Scenes (`timeline_ref`) must never be nested into generated tracks.
    let super_scene_ids: HashSet<&str> = input
        .show
        .scenes
        .iter()
        .filter(|s| s.timeline_ref.is_some())
        .map(|s| s.id.as_str())
        .collect();
    let mut merged_color_pool: Vec<String> = Vec::new();
    if settings.color_underlay {
        for id in &input.profile.color_scene_ids {
            if !merged_color_pool.contains(id) {
                merged_color_pool.push(id.clone());
            }
        }
        if !settings.role_split {
            for pool in input.profile.role_color_scene_ids.values() {
                for id in pool {
                    if !merged_color_pool.contains(id) {
                        merged_color_pool.push(id.clone());
                    }
                }
            }
        }
    }

    merged_color_pool.retain(|id| !super_scene_ids.contains(id.as_str()));
    let emit_generic_color = settings.color_underlay && !merged_color_pool.is_empty();
    let mut role_color_roles: Vec<FixtureRole> = Vec::new();
    if settings.color_underlay && settings.role_split {
        for role in FixtureRole::ALL {
            if input
                .profile
                .role_color_scene_ids
                .get(&role)
                .map(|p| !p.is_empty())
                .unwrap_or(false)
            {
                role_color_roles.push(role);
            }
        }
    }

    let emit_generic_fx = used_tiers
        .iter()
        .any(|&t| !input.profile.rule_for(t).scene_ids.is_empty());

    let mut role_fx_roles: Vec<FixtureRole> = Vec::new();
    if settings.role_split {
        for role in FixtureRole::ALL {
            let has_any = used_tiers.iter().any(|&t| {
                input
                    .profile
                    .role_pools
                    .get(&role)
                    .map(|m| !role_pool_for_tier(m, t).is_empty())
                    .unwrap_or(false)
            });
            if has_any {
                role_fx_roles.push(role);
            }
        }
    }

    // Build Color track clips first (so FX tracks can match active color scene palettes)
    let mut generated_tracks: Vec<(String, String, TrackType, Option<String>, Vec<ClipDef>)> =
        Vec::new();
    let mut generic_color_clips: Vec<ClipDef> = Vec::new();
    let mut role_color_clips_map: BTreeMap<FixtureRole, Vec<ClipDef>> = BTreeMap::new();

    let generate_color_clips_for_pool = |track_id: &str, pool: &[String]| -> Vec<ClipDef> {
        let mut clips = Vec::new();
        let mut rng = track_rng_seed(settings.seed, track_id);
        let mut bag = ShuffleBag::new();

        for (z_idx, cz) in clipped_zones.iter().enumerate() {
            if cz.remapped_tier == EnergyTier::Silence {
                continue;
            }
            let rule = input.profile.rule_for(cz.remapped_tier);
            let col_rotate_beats = if rule.color_rotate_auto {
                let zone_seed = rng ^ ((z_idx as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
                resolve_auto_rotate_beats(
                    cz.remapped_tier,
                    input.show.bpm,
                    0.0,
                    0.5,
                    true,
                    zone_seed,
                )
            } else {
                rule.color_rotate_beats as f64
            };
            let segs = build_zone_segments(
                &old_timeline.tempo_map,
                input.show.bpm,
                old_timeline.grid_offset_sec,
                settings.beats_per_bar,
                cz.start_sec,
                cz.end_sec,
                col_rotate_beats,
            );
            let boundary_in_fade = rule.transition_fade_sec.unwrap_or(0.8);
            let next_zone_fade = clipped_zones
                .get(z_idx + 1)
                .map(|nz| {
                    input
                        .profile
                        .rule_for(nz.remapped_tier)
                        .transition_fade_sec
                        .unwrap_or(0.8)
                })
                .unwrap_or(boundary_in_fade);
            let inner_fade = (boundary_in_fade * 0.5).min(0.5);

            for (s_idx, &(seg_start, seg_end)) in segs.iter().enumerate() {
                let Some(scene_id) = bag.next_item(pool, &mut rng) else {
                    continue;
                };
                let dur = (seg_end - seg_start).max(0.0);
                if dur <= 1e-4 {
                    continue;
                }
                let max_fade = (dur * 0.25) as f32;
                let fade_in = if s_idx == 0 {
                    boundary_in_fade
                } else {
                    inner_fade
                }
                .min(max_fade);
                let fade_out = if s_idx + 1 == segs.len() {
                    next_zone_fade
                } else {
                    inner_fade
                }
                .min(max_fade);

                clips.push(ClipDef {
                    ref_scene: Some(scene_id),
                    ref_block: None,
                    palette_override: None,
                    start_sec: seg_start,
                    duration_sec: dur,
                    fade_in_sec: fade_in,
                    fade_out_sec: fade_out,
                    transition_in_sec: 0.0,
                    inline_fx: Vec::new(),
                    audio_file: None,
                    time_stretch: false,
                    source_duration_sec: None,
                    automation_curves: Vec::new(),
                });
            }
        }
        apply_resolve_crossfades(&mut clips);
        clips
    };

    if emit_generic_color {
        let tid = make_track_id("auto_color");
        generic_color_clips = generate_color_clips_for_pool(&tid, &merged_color_pool);
        generated_tracks.push((
            tid,
            make_track_name("Auto Color"),
            TrackType::Color,
            None,
            generic_color_clips.clone(),
        ));
    }
    for &role in &role_color_roles {
        let base_id = format!("auto_color_{}", role_slug(role));
        let tid = make_track_id(&base_id);
        let pool: Vec<String> = input.profile.role_color_scene_ids[&role]
            .iter()
            .filter(|id| !super_scene_ids.contains(id.as_str()))
            .cloned()
            .collect();
        let clips = generate_color_clips_for_pool(&tid, &pool);
        role_color_clips_map.insert(role, clips.clone());
        generated_tracks.push((
            tid,
            make_track_name(&format!("Auto Color {}", role_display_name(role))),
            TrackType::Color,
            Some(role.implicit_group_id().to_string()),
            clips,
        ));
    }

    // Helper to look up active color scene's palette at a given timeline time
    let find_active_color_palette = |role: Option<FixtureRole>, t_sec: f64| -> Option<String> {
        let check_clips = |clips: &[ClipDef]| -> Option<String> {
            clips
                .iter()
                .find(|c| {
                    t_sec >= c.start_sec - 1e-4 && t_sec < c.start_sec + c.duration_sec - 1e-4
                })
                .and_then(|c| c.ref_scene.as_deref())
                .and_then(|sid| input.profile.color_scene_palettes.get(sid))
                .cloned()
        };
        if let Some(r) = role {
            if let Some(rc) = role_color_clips_map.get(&r) {
                if let Some(p) = check_clips(rc) {
                    return Some(p);
                }
            }
        }
        check_clips(&generic_color_clips)
    };

    let all_show_palette_ids: Vec<String> = input
        .show
        .color_palettes
        .iter()
        .map(|p| p.id.clone())
        .collect();
    let phrase_dur_sec = (settings.phrase_bars as f64) * approx_bar_sec;
    let eight_bar_dur_sec = 8.0 * approx_bar_sec;

    let generate_fx_clips = |track_id: &str, role: Option<FixtureRole>| -> Vec<ClipDef> {
        let mut clips = Vec::new();
        let mut rng = track_rng_seed(settings.seed, track_id);
        let mut pal_rng = track_rng_seed(settings.seed.wrapping_add(1337), track_id);
        let mut scene_bags: HashMap<EnergyTier, ShuffleBag> = HashMap::new();
        let mut pal_bags: HashMap<EnergyTier, ShuffleBag> = HashMap::new();
        let mut current_pal: Option<String> = None;
        let mut clips_since_pal_rot: usize = 0;

        for (z_idx, cz) in clipped_zones.iter().enumerate() {
            let tier = cz.remapped_tier;
            let rule = input.profile.rule_for(tier);
            let raw_pool: &[String] = if let Some(r) = role {
                input
                    .profile
                    .role_pools
                    .get(&r)
                    .map(|m| role_pool_for_tier(m, tier))
                    .unwrap_or(&[])
            } else {
                rule.scene_ids.as_slice()
            };

            let mut filtered_pool: Vec<String> =
                if matches!(tier, EnergyTier::Silence | EnergyTier::Low) {
                    raw_pool
                        .iter()
                        .filter(|id| !input.profile.strobe_or_step_scene_ids.contains(*id))
                        .cloned()
                        .collect()
                } else {
                    raw_pool.to_vec()
                };
            filtered_pool.retain(|id| !super_scene_ids.contains(id.as_str()));
            if filtered_pool.is_empty() {
                continue;
            }

            let scale = role.map(role_rotation_scale).unwrap_or(1.0);
            let zone_seed = rng ^ ((z_idx as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
            let base_eff_beats = if rule.effect_rotate_auto {
                resolve_auto_rotate_beats(tier, input.show.bpm, 0.0, 0.5, false, zone_seed)
            } else {
                rule.effect_rotate_beats as f64
            };
            let base_col_beats = if rule.color_rotate_auto {
                resolve_auto_rotate_beats(
                    tier,
                    input.show.bpm,
                    0.0,
                    0.5,
                    true,
                    zone_seed ^ 0xC010_C010_C010_C010,
                )
            } else {
                rule.color_rotate_beats as f64
            };
            let rotate_beats = if base_eff_beats <= 0.0 {
                0.0
            } else {
                base_eff_beats * scale
            };
            let segs = build_zone_segments(
                &old_timeline.tempo_map,
                input.show.bpm,
                old_timeline.grid_offset_sec,
                settings.beats_per_bar,
                cz.start_sec,
                cz.end_sec,
                rotate_beats,
            );

            let boundary_in_fade = rule.transition_fade_sec.unwrap_or(0.8);
            let next_zone_fade = clipped_zones
                .get(z_idx + 1)
                .map(|nz| {
                    input
                        .profile
                        .rule_for(nz.remapped_tier)
                        .transition_fade_sec
                        .unwrap_or(0.8)
                })
                .unwrap_or(boundary_in_fade);
            let inner_fade = (boundary_in_fade * 0.5).min(0.5);

            let pal_rot_every = if base_eff_beats > 0.0 && base_col_beats > 0.0 {
                (base_col_beats / base_eff_beats).round().max(1.0) as usize
            } else {
                1
            };

            let pal_pool: &[String] = if !rule.palette_ids.is_empty() {
                &rule.palette_ids
            } else {
                &all_show_palette_ids
            };

            let bag = scene_bags.entry(tier).or_insert_with(ShuffleBag::new);
            let pbag = pal_bags.entry(tier).or_insert_with(ShuffleBag::new);

            for (s_idx, &(seg_start, seg_end)) in segs.iter().enumerate() {
                let Some(scene_id) = bag.next_item(&filtered_pool, &mut rng) else {
                    continue;
                };
                let dur = (seg_end - seg_start).max(0.0);
                if dur <= 1e-4 {
                    continue;
                }
                let max_fade = (dur * 0.25) as f32;
                let fade_in = if s_idx == 0 {
                    boundary_in_fade
                } else {
                    inner_fade
                }
                .min(max_fade);
                let fade_out = if s_idx + 1 == segs.len() {
                    next_zone_fade
                } else {
                    inner_fade
                }
                .min(max_fade);

                let palette_override = if rule.keep_baked_scene_colors {
                    None
                } else if let Some(col_pal) = find_active_color_palette(role, seg_start) {
                    Some(col_pal)
                } else if !pal_pool.is_empty() {
                    if current_pal.is_none() || clips_since_pal_rot >= pal_rot_every {
                        current_pal = pbag.next_weighted_item(pal_pool, &mut pal_rng, |pid| {
                            input
                                .profile
                                .palette_mood_scores
                                .get(pid)
                                .map(|sc| palette_mood_weight(tier, sc))
                                .unwrap_or(1.0)
                        });
                        clips_since_pal_rot = 0;
                    }
                    clips_since_pal_rot += 1;
                    current_pal.clone()
                } else {
                    None
                };

                let automation_curves = if settings.automation_curves {
                    build_clip_automation_curves(
                        cz.zone.section,
                        cz.start_sec,
                        cz.end_sec,
                        seg_start,
                        dur,
                        phrase_dur_sec,
                        eight_bar_dur_sec,
                        rule.speed_multiplier,
                        rule.dimmer_ceiling,
                    )
                } else {
                    Vec::new()
                };

                clips.push(ClipDef {
                    ref_scene: Some(scene_id),
                    ref_block: None,
                    palette_override,
                    start_sec: seg_start,
                    duration_sec: dur,
                    fade_in_sec: fade_in,
                    fade_out_sec: fade_out,
                    transition_in_sec: 0.0,
                    inline_fx: Vec::new(),
                    audio_file: None,
                    time_stretch: false,
                    source_duration_sec: None,
                    automation_curves,
                });
            }
        }
        apply_resolve_crossfades(&mut clips);
        clips
    };

    if emit_generic_fx {
        let tid = make_track_id("auto_fx");
        let clips = generate_fx_clips(&tid, None);
        generated_tracks.push((
            tid,
            make_track_name("Auto FX"),
            TrackType::Effect,
            None,
            clips,
        ));
    }

    let mut strobe_track_idx: Option<usize> = None;
    for &role in &role_fx_roles {
        let base_id = format!("auto_fx_{}", role_slug(role));
        let tid = make_track_id(&base_id);
        let clips = generate_fx_clips(&tid, Some(role));
        if role == FixtureRole::Strobe {
            strobe_track_idx = Some(generated_tracks.len());
        }
        generated_tracks.push((
            tid,
            make_track_name(&format!("Auto FX {}", role_display_name(role))),
            TrackType::Effect,
            Some(role.implicit_group_id().to_string()),
            clips,
        ));
    }

    // 7.9 Transient accents and drop hits
    let mut accent_clips: Vec<ClipDef> = Vec::new();
    let beat_sec_at = |t: f64| -> f64 {
        let b = beat_at_time(
            &old_timeline.tempo_map,
            input.show.bpm,
            old_timeline.grid_offset_sec,
            t,
        );
        let t_next = time_at_beat(
            &old_timeline.tempo_map,
            input.show.bpm,
            old_timeline.grid_offset_sec,
            b + 1.0,
        );
        (t_next - t).max(0.2)
    };
    let snap_to_beat_if_close = |t: f64| -> f64 {
        let b = beat_at_time(
            &old_timeline.tempo_map,
            input.show.bpm,
            old_timeline.grid_offset_sec,
            t,
        );
        let nearest = time_at_beat(
            &old_timeline.tempo_map,
            input.show.bpm,
            old_timeline.grid_offset_sec,
            b.round(),
        );
        if (nearest - t).abs() <= 0.060 {
            nearest
        } else {
            t
        }
    };
    let make_inline_flash = |start_sec: f64, duration_sec: f64, fade_out_sec: f32| ClipDef {
        ref_scene: None,
        ref_block: None,
        palette_override: None,
        start_sec,
        duration_sec,
        fade_in_sec: 0.0,
        fade_out_sec,
        transition_in_sec: 0.0,
        inline_fx: vec![FxElementDef::StaticTrait {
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
        }],
        audio_file: None,
        time_stretch: false,
        source_duration_sec: None,
        automation_curves: Vec::new(),
    };

    let build_accents_for_band = |band: TransientBand, high_only: bool| -> Vec<ClipDef> {
        let mut candidates: Vec<(f64, f32)> = input
            .analysis
            .transients
            .iter()
            .filter(|tr| tr.band == band)
            .filter_map(|tr| {
                let tl_t = tr.time_sec + input.audio_clip_start_sec;
                if tl_t < scope_start || tl_t >= scope_end {
                    return None;
                }
                let cz = clipped_zones
                    .iter()
                    .find(|z| tl_t >= z.start_sec && tl_t < z.end_sec)?;
                let ok_tier = if high_only {
                    cz.remapped_tier == EnergyTier::High
                } else {
                    matches!(cz.remapped_tier, EnergyTier::Medium | EnergyTier::High)
                };
                ok_tier.then_some((tl_t, tr.strength))
            })
            .collect();

        if candidates.is_empty() || settings.accent_density <= 0.0 {
            return Vec::new();
        }

        let mut strengths: Vec<f32> = candidates.iter().map(|c| c.1).collect();
        strengths.sort_by(|a, b| a.total_cmp(b));
        let q = (1.0 - settings.accent_density).clamp(0.0, 1.0);
        let idx = ((q * ((strengths.len() - 1) as f32)).floor() as usize).min(strengths.len() - 1);
        let threshold = strengths[idx];

        candidates.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut out = Vec::new();
        let mut last_t = f64::NEG_INFINITY;
        for (raw_t, strength) in candidates {
            if strength < threshold {
                continue;
            }
            let t = snap_to_beat_if_close(raw_t).clamp(scope_start, scope_end);
            let b_sec = beat_sec_at(t);
            let min_spacing = if settings.accent_density <= 0.5 {
                b_sec
            } else {
                b_sec * 0.5
            }
            .max(0.1);
            if t - last_t < min_spacing - 1e-6 {
                continue;
            }
            let dur = (b_sec * 0.25).min(0.25).min((scope_end - t).max(0.0));
            if dur <= 1e-4 {
                continue;
            }
            out.push(make_inline_flash(t, dur, (0.7 * dur) as f32));
            last_t = t;
        }
        out
    };

    if settings.accents_enabled {
        accent_clips.extend(build_accents_for_band(TransientBand::Kick, false));
        if settings.snare_accents {
            if let Some(st_idx) = strobe_track_idx {
                let snare_clips = build_accents_for_band(TransientBand::Snare, true);
                generated_tracks[st_idx].4.extend(snare_clips);
                enforce_non_overlapping(&mut generated_tracks[st_idx].4);
            } else {
                report
                    .warnings
                    .push("Snare accents skipped: no Strobe role track available".to_string());
            }
        }
    }

    if settings.drop_hits {
        let strobe_high_scene = input
            .profile
            .role_pools
            .get(&FixtureRole::Strobe)
            .and_then(|m| m.high.first())
            .cloned();

        for w in clipped_zones.windows(2) {
            let is_abutting = (w[1].start_sec - w[0].end_sec).abs() <= 1e-3;
            let is_riser_to_payoff = matches!(
                w[0].zone.section,
                SectionKind::Build | SectionKind::PreChorus | SectionKind::Fill
            ) && matches!(
                w[1].zone.section,
                SectionKind::Drop | SectionKind::Chorus | SectionKind::Solo
            );
            if is_abutting && is_riser_to_payoff {
                let drop_t = w[1].start_sec;
                if drop_t < scope_start - 1e-6 || drop_t >= scope_end - 1e-4 {
                    continue;
                }
                let b_sec = beat_sec_at(drop_t);
                let dur = b_sec.min((scope_end - drop_t).max(0.0));
                if dur <= 1e-4 {
                    continue;
                }
                // Remove overlapping accent clips at that spot
                accent_clips.retain(|c| {
                    let c_end = c.start_sec + c.duration_sec;
                    c_end <= drop_t + 1e-4 || c.start_sec >= drop_t + dur - 1e-4
                });

                if let (Some(st_idx), Some(ref sc_id)) = (strobe_track_idx, &strobe_high_scene) {
                    generated_tracks[st_idx].4.push(ClipDef {
                        ref_scene: Some(sc_id.clone()),
                        ref_block: None,
                        palette_override: None,
                        start_sec: drop_t,
                        duration_sec: dur,
                        fade_in_sec: 0.0,
                        fade_out_sec: dur as f32,
                        transition_in_sec: 0.0,
                        inline_fx: Vec::new(),
                        audio_file: None,
                        time_stretch: false,
                        source_duration_sec: None,
                        automation_curves: Vec::new(),
                    });
                    enforce_non_overlapping(&mut generated_tracks[st_idx].4);
                } else {
                    accent_clips.push(make_inline_flash(drop_t, dur, dur as f32));
                }
            }
        }
    }

    if !accent_clips.is_empty() {
        enforce_non_overlapping(&mut accent_clips);
        let has_blinder = input
            .show
            .patch
            .iter()
            .any(|f| f.role == Some(FixtureRole::Blinder));
        let has_strobe = input
            .show
            .patch
            .iter()
            .any(|f| f.role == Some(FixtureRole::Strobe));
        let target_group = if has_blinder {
            FixtureRole::Blinder.implicit_group_id().to_string()
        } else if has_strobe {
            FixtureRole::Strobe.implicit_group_id().to_string()
        } else {
            "all".to_string()
        };
        generated_tracks.push((
            make_track_id("auto_accents"),
            make_track_name("Auto Accents"),
            TrackType::Effect,
            Some(target_group),
            accent_clips,
        ));
    }

    // 7.10 Tier 3 starter materialization
    let existing_scene_ids: HashSet<&str> =
        input.show.scenes.iter().map(|s| s.id.as_str()).collect();
    let existing_block_ids: HashSet<&str> = input
        .show
        .fx_library
        .iter()
        .map(|b| b.id.as_str())
        .collect();
    let existing_pal_ids: HashSet<&str> = input
        .show
        .color_palettes
        .iter()
        .map(|p| p.id.as_str())
        .collect();

    let mut missing_scene_ids: Vec<String> = Vec::new();
    for (_, _, _, _, clips) in &generated_tracks {
        for c in clips {
            if let Some(ref sid) = c.ref_scene {
                if !existing_scene_ids.contains(sid.as_str()) && !missing_scene_ids.contains(sid) {
                    missing_scene_ids.push(sid.clone());
                }
            }
        }
    }

    let mut mat_palette_cmds: Vec<ShowCommand> = Vec::new();
    let mut mat_block_cmds: Vec<ShowCommand> = Vec::new();
    let mut mat_scene_cmds: Vec<ShowCommand> = Vec::new();

    if !missing_scene_ids.is_empty() {
        let existing_pal_vec: Vec<String> = input
            .show
            .color_palettes
            .iter()
            .map(|p| p.id.clone())
            .collect();
        let (proc_blocks, proc_scenes, proc_pals) = build_procedural_autopilot_assets_for_roles(
            input.compiled_fixtures,
            input.cell_count,
            &existing_pal_vec,
        );

        let proc_scene_map: HashMap<&str, &SceneDef> =
            proc_scenes.iter().map(|s| (s.id.as_str(), s)).collect();
        let proc_block_map: HashMap<&str, &FxBlockDef> =
            proc_blocks.iter().map(|b| (b.id.as_str(), b)).collect();
        let proc_pal_map: HashMap<&str, &ColorPaletteDef> =
            proc_pals.iter().map(|p| (p.id.as_str(), p)).collect();

        let mut scene_id_map: HashMap<String, String> = HashMap::new();
        let mut block_id_map: HashMap<String, String> = HashMap::new();
        let mut pal_id_map: HashMap<String, String> = HashMap::new();
        let mut needed_block_ids: Vec<String> = Vec::new();
        let mut needed_pal_ids: Vec<String> = Vec::new();

        for orig_sid in &missing_scene_ids {
            if let Some(sc) = proc_scene_map.get(orig_sid.as_str()) {
                let new_sid = rewrite_auto_id(orig_sid);
                scene_id_map.insert(orig_sid.clone(), new_sid);
                for bid in &sc.block_refs {
                    if !needed_block_ids.contains(bid) {
                        needed_block_ids.push(bid.clone());
                    }
                    if let Some(blk) = proc_block_map.get(bid.as_str()) {
                        for el in &blk.elements {
                            let mut refs = Vec::new();
                            collect_element_palette_refs(el, &mut refs);
                            for pid in refs {
                                if pid.starts_with("__auto_pal_") && !needed_pal_ids.contains(&pid)
                                {
                                    needed_pal_ids.push(pid);
                                }
                            }
                        }
                    }
                }
            }
        }
        // Also check clip palette_overrides for __auto_pal_*
        for (_, _, _, _, clips) in &generated_tracks {
            for c in clips {
                if let Some(ref pid) = c.palette_override {
                    if pid.starts_with("__auto_pal_") && !needed_pal_ids.contains(pid) {
                        needed_pal_ids.push(pid.clone());
                    }
                }
            }
        }

        for orig_pid in &needed_pal_ids {
            let new_pid = rewrite_auto_id(orig_pid);
            pal_id_map.insert(orig_pid.clone(), new_pid.clone());
            if !existing_pal_ids.contains(new_pid.as_str()) {
                if let Some(pal) = proc_pal_map.get(orig_pid.as_str()) {
                    let mut cloned = (*pal).clone();
                    cloned.id = new_pid;
                    mat_palette_cmds.push(ShowCommand::UpsertColorPalette {
                        before: None,
                        after: cloned,
                    });
                }
            }
        }

        for orig_bid in &needed_block_ids {
            let new_bid = rewrite_auto_id(orig_bid);
            block_id_map.insert(orig_bid.clone(), new_bid.clone());
            if !existing_block_ids.contains(new_bid.as_str()) {
                if let Some(blk) = proc_block_map.get(orig_bid.as_str()) {
                    let mut cloned = (*blk).clone();
                    cloned.id = new_bid;
                    for el in &mut cloned.elements {
                        rewrite_element_palette_refs(el, &pal_id_map);
                    }
                    mat_block_cmds.push(ShowCommand::UpsertFxBlock {
                        before: None,
                        after: cloned,
                        coalesce_key: None,
                    });
                }
            }
        }

        for orig_sid in &missing_scene_ids {
            let Some(new_sid) = scene_id_map.get(orig_sid) else {
                continue;
            };
            if !existing_scene_ids.contains(new_sid.as_str()) {
                if let Some(sc) = proc_scene_map.get(orig_sid.as_str()) {
                    let mut cloned = (*sc).clone();
                    cloned.id = new_sid.clone();
                    cloned.bank = Some("Auto Timeline".to_string());
                    cloned.block_refs = cloned
                        .block_refs
                        .iter()
                        .map(|bid| {
                            block_id_map
                                .get(bid)
                                .cloned()
                                .unwrap_or_else(|| bid.clone())
                        })
                        .collect();
                    mat_scene_cmds.push(ShowCommand::UpsertScene {
                        before: None,
                        after: cloned,
                    });
                    report.materialized_scene_ids.push(new_sid.clone());
                }
            }
        }

        // Rewrite clip ref_scene and palette_override
        for (_, _, _, _, clips) in &mut generated_tracks {
            for c in clips {
                if let Some(ref sid) = c.ref_scene {
                    if let Some(new_sid) = scene_id_map.get(sid) {
                        c.ref_scene = Some(new_sid.clone());
                    }
                }
                if let Some(ref pid) = c.palette_override {
                    if let Some(new_pid) = pal_id_map.get(pid) {
                        c.palette_override = Some(new_pid.clone());
                    }
                }
            }
        }

        if !report.materialized_scene_ids.is_empty() {
            report.warnings.push(
                "Materialized starter scenes now count as authored scenes and will be classified as Tier 2 by Live Auto-Pilot."
                    .to_string(),
            );
        }
    }

    // Count created clips
    report.clips_created = generated_tracks.iter().map(|t| t.4.len()).sum();

    // Merge generated tracks into timeline
    let mut new_timeline = old_timeline.clone();
    new_timeline.auto_settings = Some(settings.clone());

    let mut trailing_empty: Option<TrackDef> = None;
    if let Some(last) = new_timeline.tracks.last() {
        if last.track_type == TrackType::Untyped
            && last.clips.is_empty()
            && !is_base_auto_track_id(&last.id)
        {
            trailing_empty = new_timeline.tracks.pop();
        }
    }

    let mut new_tracks_to_insert: Vec<TrackDef> = Vec::new();
    match settings.track_mode {
        AutoTrackMode::ReplaceGenerated => {
            // Trim/clear existing base-id tracks inside scope even if no new clips are generated for them
            let mut gen_map: HashMap<String, (String, TrackType, Option<String>, Vec<ClipDef>)> =
                HashMap::new();
            let gen_order: Vec<String> = generated_tracks.iter().map(|t| t.0.clone()).collect();
            for (id, name, ttype, tg, clips) in generated_tracks {
                gen_map.insert(id, (name, ttype, tg, clips));
            }

            let mut existing_updated: HashSet<String> = HashSet::new();
            for tr in &mut new_timeline.tracks {
                if is_base_auto_track_id(&tr.id) {
                    let mut kept = trim_clips_outside_scope(&tr.clips, scope_start, scope_end);
                    if let Some((_, ttype, tg, new_clips)) = gen_map.remove(&tr.id) {
                        tr.track_type = ttype;
                        if tg.is_some() {
                            tr.target_group = tg;
                        }
                        kept.extend(new_clips);
                        if tr.id.starts_with("auto_accents") {
                            enforce_non_overlapping(&mut kept);
                        } else {
                            apply_resolve_crossfades(&mut kept);
                        }
                        report.tracks_updated.push(tr.id.clone());
                        existing_updated.insert(tr.id.clone());
                    }
                    tr.clips = kept;
                }
            }
            for id in gen_order {
                if existing_updated.contains(&id) {
                    continue;
                }
                if let Some((name, track_type, target_group, clips)) = gen_map.remove(&id) {
                    report.tracks_created.push(id.clone());
                    new_tracks_to_insert.push(TrackDef {
                        id,
                        name,
                        track_type,
                        target_group,
                        height_px: None,
                        clips,
                    });
                }
            }
        }
        AutoTrackMode::NewTracks => {
            for (id, name, track_type, target_group, clips) in generated_tracks {
                report.tracks_created.push(id.clone());
                new_tracks_to_insert.push(TrackDef {
                    id,
                    name,
                    track_type,
                    target_group,
                    height_px: None,
                    clips,
                });
            }
        }
    }

    if !new_tracks_to_insert.is_empty() {
        let insert_pos = new_timeline
            .tracks
            .iter()
            .rposition(|t| t.track_type == TrackType::Music)
            .map(|i| i + 1)
            .unwrap_or(0);
        new_timeline
            .tracks
            .splice(insert_pos..insert_pos, new_tracks_to_insert);
    }

    if let Some(empty_tr) = trailing_empty {
        new_timeline.tracks.push(empty_tr);
    }

    // 7.11 Markers
    if settings.generate_markers {
        new_timeline.markers.retain(|m| {
            !(m.id.starts_with("auto_mk_")
                && m.time_sec >= scope_start - 1e-6
                && m.time_sec < scope_end - 1e-6)
        });
        for cz in &clipped_zones {
            new_timeline.markers.push(TimelineMarkerDef {
                id: format!("auto_mk_{}", cz.zone.id),
                time_sec: cz.start_sec,
                label: cz.zone.section.label().to_string(),
                color: cz.zone.section.color_hex().to_string(),
            });
        }
        new_timeline
            .markers
            .sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
    }

    // Command emission order: palettes, blocks, scenes, then UpsertTimeline
    let mut commands = Vec::with_capacity(
        mat_palette_cmds.len() + mat_block_cmds.len() + mat_scene_cmds.len() + 1,
    );
    commands.extend(mat_palette_cmds);
    commands.extend(mat_block_cmds);
    commands.extend(mat_scene_cmds);
    commands.push(ShowCommand::UpsertTimeline {
        before: Some(old_timeline.clone()),
        after: new_timeline,
        coalesce_key: None,
    });

    Ok(AutoTimelineOutput { commands, report })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::autopilot::resolve_show_autopilot_profile_with_show;
    use crate::audio::track_energy::ENERGY_FRAME_HOP_SEC;
    use crate::audio::TransientMarker;
    use crate::ofl::library::FixtureLibrary;
    use crate::show::compiler::compile_render_plan;
    use crate::show::patch::{FixtureCalibration, FixtureInstance};
    use crate::show::spatial::{GridPos, OrderRule};
    use crate::show::undo::UndoHistory;
    use crate::show::xml::{DurationUnit, FixtureGroupDef, TempoPointDef, TimelineDef};

    fn build_fixture_show(
        with_roles: bool,
        authored_scenes: bool,
    ) -> (ShowState, Vec<CompiledFixture>, usize) {
        let lib = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.bpm = 120.0;
        show.color_palettes = vec![
            ColorPaletteDef {
                id: "pal_warm".into(),
                name: "Warm".into(),
                hex_start: "#FF6600".into(),
                hex_end: "#FFCC33".into(),
                colors: vec!["#FF6600".into(), "#FFCC33".into()],
            },
            ColorPaletteDef {
                id: "pal_cyber".into(),
                name: "Cyber".into(),
                hex_start: "#FF00AA".into(),
                hex_end: "#00EEFF".into(),
                colors: vec!["#FF00AA".into(), "#00EEFF".into()],
            },
        ];
        show.patch = vec![
            FixtureInstance {
                id: "fx_wash".into(),
                profile: "user/test_tube_8seg.json".into(),
                mode: "34ch Pixel Mode".into(),
                name: "Wash 1".into(),
                universe: 1,
                address: 1,
                channel_count: 34,
                grid_pos: GridPos {
                    x: 0.2,
                    y: 0.5,
                    rotation: 0.0,
                    scale_x: 0.3,
                    scale_y: 0.05,
                },
                calibration: FixtureCalibration::default(),
                role: with_roles.then_some(FixtureRole::Wash),
                stage_bounds: Default::default(),
            },
            FixtureInstance {
                id: "fx_bar".into(),
                profile: "user/test_tube_8seg.json".into(),
                mode: "34ch Pixel Mode".into(),
                name: "Bar 1".into(),
                universe: 1,
                address: 35,
                channel_count: 34,
                grid_pos: GridPos {
                    x: 0.5,
                    y: 0.5,
                    rotation: 0.0,
                    scale_x: 0.3,
                    scale_y: 0.05,
                },
                calibration: FixtureCalibration::default(),
                role: with_roles.then_some(FixtureRole::PixelBar),
                stage_bounds: Default::default(),
            },
            FixtureInstance {
                id: "fx_strobe".into(),
                profile: "user/test_tube_8seg.json".into(),
                mode: "34ch Pixel Mode".into(),
                name: "Strobe 1".into(),
                universe: 1,
                address: 69,
                channel_count: 34,
                grid_pos: GridPos {
                    x: 0.8,
                    y: 0.5,
                    rotation: 0.0,
                    scale_x: 0.3,
                    scale_y: 0.05,
                },
                calibration: FixtureCalibration::default(),
                role: with_roles.then_some(FixtureRole::Strobe),
                stage_bounds: Default::default(),
            },
        ];
        show.groups = vec![FixtureGroupDef {
            id: "grp_all".into(),
            name: "All".into(),
            order: OrderRule::Linear,
            targets: vec![
                "fx_wash:0..7".into(),
                "fx_bar:0..7".into(),
                "fx_strobe:0..7".into(),
            ],
        }];

        if authored_scenes {
            let add_scene =
                |show: &mut ShowState, id: &str, bank: &str, tg: &str, is_color: bool| {
                    let blk_id = format!("{id}_blk");
                    show.fx_library.push(FxBlockDef {
                        id: blk_id.clone(),
                        name: id.into(),
                        target_group: Some(tg.into()),
                        duration_beats: 4.0,
                        duration_sec: None,
                        loop_block: true,
                        elements: if is_color {
                            vec![FxElementDef::StaticTrait {
                                trait_name: "color".into(),
                                op: "ltp".into(),
                                value_start: None,
                                value_end: None,
                                hex_start: None,
                                hex_end: None,
                                shutter_mode: None,
                                target_group: None,
                                palette_ref: Some("pal_warm".into()),
                                order: None,
                            }]
                        } else {
                            vec![FxElementDef::StaticTrait {
                                trait_name: "dimmer".into(),
                                op: "htp".into(),
                                value_start: Some(0.9),
                                value_end: Some(0.9),
                                hex_start: None,
                                hex_end: None,
                                shutter_mode: None,
                                target_group: None,
                                palette_ref: None,
                                order: None,
                            }]
                        },
                    });
                    show.scenes.push(SceneDef {
                        id: id.into(),
                        name: id.into(),
                        bank: Some(bank.into()),
                        target_group: Some(tg.into()),
                        priority: 10,
                        fade_in_sec: 0.2,
                        fade_out_sec: 0.2,
                        duration_value: 4.0,
                        duration_unit: DurationUnit::Beats,
                        block_refs: vec![blk_id],
                        timeline_ref: None,
                        flash_mode: false,
                    });
                };
            add_scene(&mut show, "sc_col_1", "Colors", "grp_all", true);
            add_scene(&mut show, "sc_col_2", "Colors", "grp_all", true);
            add_scene(&mut show, "sc_low_1", "LowFX", "grp_all", false);
            add_scene(&mut show, "sc_low_2", "LowFX", "grp_all", false);
            add_scene(&mut show, "sc_med_1", "MedFX", "grp_all", false);
            add_scene(&mut show, "sc_med_2", "MedFX", "grp_all", false);
            add_scene(&mut show, "sc_high_1", "HighFX", "grp_all", false);
            add_scene(&mut show, "sc_high_2", "HighFX", "grp_all", false);
            show.autopilot_color_banks = vec!["Colors".into()];
            show.bank_energy_tiers
                .insert("LowFX".into(), EnergyTier::Low);
            show.bank_energy_tiers
                .insert("MedFX".into(), EnergyTier::Medium);
            show.bank_energy_tiers
                .insert("HighFX".into(), EnergyTier::High);
        }

        // 48 seconds = 24 bars at 120 BPM (2s per bar)
        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "Main".into(),
            duration_sec: 48.0,
            grid_offset_sec: 0.0,
            tempo_map: vec![TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            }],
            audio_track: None,
            loop_timeline: false,
            loop_region_enabled: false,
            loop_in_sec: None,
            loop_out_sec: None,
            markers: vec![TimelineMarkerDef {
                id: "manual_mk_1".into(),
                time_sec: 4.0,
                label: "Manual".into(),
                color: "#FFFFFF".into(),
            }],
            auto_zones: vec![
                AutoZoneDef {
                    id: "z_1".into(),
                    start_sec: 0.0,
                    end_sec: 8.0,
                    section: SectionKind::Intro,
                    detected_tier: EnergyTier::Silence,
                    tier_override: None,
                    user_edited: false,
                },
                AutoZoneDef {
                    id: "z_2".into(),
                    start_sec: 8.0,
                    end_sec: 16.0,
                    section: SectionKind::Build,
                    detected_tier: EnergyTier::Medium,
                    tier_override: None,
                    user_edited: false,
                },
                AutoZoneDef {
                    id: "z_3".into(),
                    start_sec: 16.0,
                    end_sec: 32.0,
                    section: SectionKind::Drop,
                    detected_tier: EnergyTier::High,
                    tier_override: None,
                    user_edited: false,
                },
                AutoZoneDef {
                    id: "z_4".into(),
                    start_sec: 32.0,
                    end_sec: 48.0,
                    section: SectionKind::Outro,
                    detected_tier: EnergyTier::Low,
                    tier_override: None,
                    user_edited: false,
                },
            ],
            auto_settings: Some(AutoTimelineSettingsDef::default()),
            tracks: vec![
                TrackDef {
                    id: "trk_music".into(),
                    name: "Music".into(),
                    track_type: TrackType::Music,
                    target_group: None,
                    height_px: None,
                    clips: vec![ClipDef {
                        audio_file: Some("song.wav".into()),
                        start_sec: 0.0,
                        duration_sec: 48.0,
                        ..ClipDef::default()
                    }],
                },
                TrackDef {
                    id: "trk_manual".into(),
                    name: "Manual FX".into(),
                    track_type: TrackType::Effect,
                    target_group: Some("grp_all".into()),
                    height_px: None,
                    clips: vec![ClipDef {
                        ref_block: show.fx_library.first().map(|b| b.id.clone()),
                        start_sec: 2.0,
                        duration_sec: 4.0,
                        ..ClipDef::default()
                    }],
                },
            ],
        });

        let plan = compile_render_plan(1, &show, &lib).unwrap();
        let cell_count = plan.cell_count as usize;
        (show, plan.fixtures, cell_count)
    }

    fn build_synthetic_analysis(duration_sec: f64) -> TrackEnergyAnalysis {
        let mut transients = Vec::new();
        let mut t = 0.0;
        while t < duration_sec {
            transients.push(TransientMarker {
                time_sec: t,
                band: TransientBand::Kick,
                strength: 0.8 + 0.2 * ((t * 3.0).sin().abs() as f32),
            });
            transients.push(TransientMarker {
                time_sec: t + 0.5,
                band: TransientBand::Snare,
                strength: 0.7,
            });
            t += 1.0;
        }
        let n = (duration_sec / ENERGY_FRAME_HOP_SEC).ceil() as usize;
        TrackEnergyAnalysis {
            cache_key: "syn_test".into(),
            sample_rate: 44100,
            duration_sec,
            frame_hop_sec: ENERGY_FRAME_HOP_SEC,
            energy: vec![0.5; n],
            rms_dbfs: vec![-12.0; n],
            estimated_bpm: 120.0,
            grid_offset_sec: 0.0,
            downbeat_confidence: 0.9,
            phrase_offset_bars: 0,
            transients,
            waveform_peaks: Vec::new(),
        }
    }

    fn run_gen(
        show: &ShowState,
        fixtures: &[CompiledFixture],
        cell_count: usize,
    ) -> AutoTimelineOutput {
        let profile = resolve_show_autopilot_profile_with_show(
            &show.energy_profiles,
            &show.scenes,
            &show.fx_library,
            &show.color_palettes,
            &show.bank_energy_tiers,
            &show.autopilot_color_banks,
            &show.patch,
            &show.groups,
            cell_count,
        );
        let analysis = build_synthetic_analysis(48.0);
        generate_auto_timeline(&AutoTimelineInput {
            show,
            timeline_id: "tl_1",
            analysis: &analysis,
            audio_clip_start_sec: 0.0,
            profile: &profile,
            compiled_fixtures: fixtures,
            cell_count,
        })
        .unwrap()
    }

    fn apply_output(show: &ShowState, out: AutoTimelineOutput) -> ShowState {
        let mut next = show.clone();
        let batch = ShowCommand::Batch {
            label: "Auto Timeline".into(),
            commands: out.commands,
        };
        batch.apply(&mut next).unwrap();
        next
    }

    #[test]
    fn same_seed_produces_identical_output_and_different_seed_changes_scene_order() {
        let (mut show, fixtures, cells) = build_fixture_show(false, true);
        show.timelines[0].auto_settings.as_mut().unwrap().seed = 42;
        let out1 = run_gen(&show, &fixtures, cells);
        let out2 = run_gen(&show, &fixtures, cells);
        assert_eq!(out1.commands, out2.commands);

        show.timelines[0].auto_settings.as_mut().unwrap().seed = 99999;
        let out3 = run_gen(&show, &fixtures, cells);
        let s1 = apply_output(&show, out1);
        let s3 = apply_output(&show, out3);
        let clips1: Vec<Option<String>> = s1.timelines[0]
            .tracks
            .iter()
            .filter(|t| t.id.starts_with("auto_"))
            .flat_map(|t| t.clips.iter().map(|c| c.ref_scene.clone()))
            .collect();
        let clips3: Vec<Option<String>> = s3.timelines[0]
            .tracks
            .iter()
            .filter(|t| t.id.starts_with("auto_"))
            .flat_map(|t| t.clips.iter().map(|c| c.ref_scene.clone()))
            .collect();
        assert!(!clips1.is_empty());
        assert!(!clips3.is_empty());
        // With 2-scene pools and Auto rotation lengths, different seeds produce different timelines
        let mut diff = clips1 != clips3;
        if !diff {
            for seed in 100..120u64 {
                show.timelines[0].auto_settings.as_mut().unwrap().seed = seed;
                let s_alt = apply_output(&show, run_gen(&show, &fixtures, cells));
                let clips_alt: Vec<Option<String>> = s_alt.timelines[0]
                    .tracks
                    .iter()
                    .filter(|t| t.id.starts_with("auto_"))
                    .flat_map(|t| t.clips.iter().map(|c| c.ref_scene.clone()))
                    .collect();
                if clips_alt != clips1 {
                    diff = true;
                    break;
                }
            }
        }
        assert!(diff, "different seeds must change scene order");
    }

    #[test]
    fn generates_color_underlay_and_fx_tracks_with_ref_scene_clips() {
        let (show, fixtures, cells) = build_fixture_show(false, true);
        let out = run_gen(&show, &fixtures, cells);
        let next = apply_output(&show, out);
        let color_tr = next.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_color")
            .expect("auto_color track");
        assert_eq!(color_tr.track_type, TrackType::Color);
        assert!(color_tr.clips.iter().all(|c| c.ref_scene.is_some()));

        let fx_tr = next.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_fx")
            .expect("auto_fx track");
        assert_eq!(fx_tr.track_type, TrackType::Effect);
        assert!(fx_tr.clips.iter().all(|c| c.ref_scene.is_some()));
    }

    #[test]
    fn role_split_creates_per_role_tracks_targeting_implicit_role_groups() {
        let (show, fixtures, cells) = build_fixture_show(true, false);
        let out = run_gen(&show, &fixtures, cells);
        let next = apply_output(&show, out);
        let wash_tr = next.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_fx_wash")
            .expect("auto_fx_wash");
        assert_eq!(wash_tr.target_group.as_deref(), Some("__role_wash"));
        let bar_tr = next.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_fx_pixelbar")
            .expect("auto_fx_pixelbar");
        assert_eq!(bar_tr.target_group.as_deref(), Some("__role_pixelbar"));
    }

    #[test]
    fn excluded_silence_maps_quiet_zone_to_low() {
        let (mut show, fixtures, cells) = build_fixture_show(false, true);
        show.timelines[0]
            .auto_settings
            .as_mut()
            .unwrap()
            .excluded_tiers = vec![EnergyTier::Silence];
        let out = run_gen(&show, &fixtures, cells);
        let next = apply_output(&show, out);
        let color_tr = next.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_color")
            .unwrap();
        // Zone 1 (0..8s) was Silence -> remapped to Low -> now gets a color clip at t=0!
        assert!(color_tr.clips.iter().any(|c| c.start_sec < 1.0));
    }

    #[test]
    fn loop_region_scope_only_touches_clips_inside_loop() {
        let (show, fixtures, cells) = build_fixture_show(false, true);
        // First generate full track
        let full = apply_output(&show, run_gen(&show, &fixtures, cells));
        let orig_fx_outside: Vec<ClipDef> = full.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_fx")
            .unwrap()
            .clips
            .iter()
            .filter(|c| c.start_sec + c.duration_sec <= 16.0 + 1e-4)
            .cloned()
            .collect();

        // Now regenerate only inside loop [16, 32] with a different seed
        let mut looped = full.clone();
        looped.timelines[0].loop_region_enabled = true;
        looped.timelines[0].loop_in_sec = Some(16.0);
        looped.timelines[0].loop_out_sec = Some(32.0);
        {
            let s = looped.timelines[0].auto_settings.as_mut().unwrap();
            s.scope = AutoScope::LoopRegion;
            s.seed = 777;
        }
        let after = apply_output(&looped, run_gen(&looped, &fixtures, cells));
        let new_fx_outside: Vec<ClipDef> = after.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_fx")
            .unwrap()
            .clips
            .iter()
            .filter(|c| c.start_sec + c.duration_sec <= 16.0 + 1e-4)
            .cloned()
            .collect();
        assert_eq!(orig_fx_outside, new_fx_outside);
        // Manual markers untouched
        assert!(after.timelines[0]
            .markers
            .iter()
            .any(|m| m.id == "manual_mk_1"));
    }

    #[test]
    fn replace_generated_never_touches_manual_tracks_and_new_tracks_appends_take_suffix() {
        let (show, fixtures, cells) = build_fixture_show(false, true);
        let manual_before = show.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "trk_manual")
            .unwrap()
            .clone();

        let s1 = apply_output(&show, run_gen(&show, &fixtures, cells));
        let manual_after = s1.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "trk_manual")
            .unwrap();
        assert_eq!(*manual_after, manual_before);

        // Switch to NewTracks mode
        let mut s1_new = s1.clone();
        s1_new.timelines[0]
            .auto_settings
            .as_mut()
            .unwrap()
            .track_mode = AutoTrackMode::NewTracks;
        let s2 = apply_output(&s1_new, run_gen(&s1_new, &fixtures, cells));
        assert!(s2.timelines[0].tracks.iter().any(|t| t.id == "auto_fx"));
        assert!(s2.timelines[0].tracks.iter().any(|t| t.id == "auto_fx_t2"));
        assert!(s2.timelines[0]
            .tracks
            .iter()
            .any(|t| t.name.contains("(Take 2)")));
    }

    #[test]
    fn build_outro_and_dimmer_ceiling_curves_are_generated() {
        let (mut show, fixtures, cells) = build_fixture_show(false, true);
        let mut ep = crate::audio::autopilot::EnergyProfileDef::new_default("ep_1", "Default");
        ep.high.dimmer_ceiling = Some(0.8);
        show.energy_profiles.push(ep);

        let out = run_gen(&show, &fixtures, cells);
        let next = apply_output(&show, out);
        let fx_tr = next.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_fx")
            .unwrap();

        // Build zone (8..16s) has rising Speed and Dimmer curves
        let build_clip = fx_tr
            .clips
            .iter()
            .find(|c| c.start_sec >= 8.0 - 1e-4 && c.start_sec < 16.0 - 1e-4)
            .expect("build clip");
        let spd = build_clip
            .automation_curves
            .iter()
            .find(|c| c.target == AutomationTarget::Speed)
            .expect("build speed curve");
        assert!(spd.keyframes.last().unwrap().value > spd.keyframes.first().unwrap().value);
        let dim = build_clip
            .automation_curves
            .iter()
            .find(|c| c.target == AutomationTarget::Dimmer)
            .expect("build dimmer curve");
        assert!(dim.keyframes.last().unwrap().value > dim.keyframes.first().unwrap().value);

        // Drop zone (16..32s) has dimmer capped at 0.8
        let drop_clip = fx_tr
            .clips
            .iter()
            .find(|c| c.start_sec >= 16.0 - 1e-4 && c.start_sec < 32.0 - 1e-4)
            .expect("drop clip");
        let drop_dim = drop_clip
            .automation_curves
            .iter()
            .find(|c| c.target == AutomationTarget::Dimmer)
            .expect("drop dimmer ceiling curve");
        assert!(drop_dim.keyframes.iter().all(|kf| kf.value <= 0.801));

        // Outro zone (32..48s) fades dimmer to 0.0 at end
        let outro_last = fx_tr
            .clips
            .iter()
            .filter(|c| c.start_sec >= 32.0 - 1e-4)
            .last()
            .expect("outro clip");
        let outro_dim = outro_last
            .automation_curves
            .iter()
            .find(|c| c.target == AutomationTarget::Dimmer)
            .expect("outro dimmer curve");
        assert!(outro_dim.keyframes.last().unwrap().value <= 0.05);
    }

    #[test]
    fn accent_clips_respect_density_min_spacing_and_drop_hit_placement() {
        let (mut show, fixtures, cells) = build_fixture_show(false, true);
        {
            let s = show.timelines[0].auto_settings.as_mut().unwrap();
            s.accents_enabled = true;
            s.accent_density = 0.8;
            s.drop_hits = true;
        }
        let out = run_gen(&show, &fixtures, cells);
        let next = apply_output(&show, out);
        let acc = next.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id == "auto_accents")
            .expect("auto_accents");
        assert!(!acc.clips.is_empty());
        for w in acc.clips.windows(2) {
            assert!(
                w[1].start_sec - w[0].start_sec >= 0.1 - 1e-6,
                "accents closer than 0.1s"
            );
        }
        // Drop hit placed on Build -> Drop boundary (16.0s)
        assert!(
            acc.clips.iter().any(|c| (c.start_sec - 16.0).abs() < 1e-3),
            "expected drop hit at 16.0s"
        );
    }

    #[test]
    fn tier3_materializes_only_used_procedural_scenes_compiles_and_is_single_undo_step() {
        let lib = FixtureLibrary::load_with_test_fixtures();
        let (show, fixtures, cells) = build_fixture_show(true, false);
        assert!(show.scenes.is_empty());

        let out = run_gen(&show, &fixtures, cells);
        assert!(!out.report.materialized_scene_ids.is_empty());
        assert!(out
            .report
            .materialized_scene_ids
            .iter()
            .all(|id| id.starts_with("at_")));

        let original = show.clone();
        let mut working = show.clone();
        let mut history = UndoHistory::default();
        history
            .execute(
                &mut working,
                ShowCommand::Batch {
                    label: "Auto Timeline".into(),
                    commands: out.commands,
                },
            )
            .unwrap();
        assert_eq!(history.undo_len(), 1);
        assert!(!working.scenes.is_empty());
        assert!(working.scenes.iter().all(|s| s.id.starts_with("at_")));
        assert!(working
            .scenes
            .iter()
            .all(|s| s.bank.as_deref() == Some("Auto Timeline")));

        // Verify clips never overlap on ANY track and abutting clips use non-overlapping Resolve transitions
        for tr in &working.timelines[0].tracks {
            for w in tr.clips.windows(2) {
                assert!(
                    w[0].start_sec + w[0].duration_sec <= w[1].start_sec + 1e-4,
                    "overlap on track {}: {} > {}",
                    tr.id,
                    w[0].start_sec + w[0].duration_sec,
                    w[1].start_sec
                );
                if !tr.id.starts_with("auto_accents")
                    && (w[1].start_sec - (w[0].start_sec + w[0].duration_sec)).abs() <= 1e-3
                    && w[1].transition_in_sec > 1e-4
                {
                    assert_eq!(w[0].fade_out_sec, 0.0);
                    assert_eq!(w[1].fade_in_sec, 0.0);
                }
            }
        }

        // Verify generated show compiles cleanly
        let plan = compile_render_plan(2, &working, &lib);
        assert!(
            plan.is_ok(),
            "generated show failed to compile: {:?}",
            plan.err()
        );

        // Single undo restores original ShowState exactly
        history.undo(&mut working).unwrap();
        assert_eq!(working, original);
    }

    #[test]
    fn new_section_kinds_generate_expected_curves_and_abutting_drop_hits_only() {
        // Verify PreChorus, Fill, and Bridge produce expected speed/dimmer curves
        let pre_curves = build_clip_automation_curves(
            SectionKind::PreChorus,
            0.0,
            8.0,
            0.0,
            8.0,
            4.0,
            16.0,
            None,
            None,
        );
        let pre_spd = pre_curves
            .iter()
            .find(|c| c.target == AutomationTarget::Speed)
            .expect("PreChorus speed curve");
        assert!((pre_spd.keyframes.first().unwrap().value - 1.0).abs() < 0.02);
        assert!((pre_spd.keyframes.last().unwrap().value - 1.5).abs() < 0.02);

        let fill_curves = build_clip_automation_curves(
            SectionKind::Fill,
            0.0,
            4.0,
            0.0,
            4.0,
            4.0,
            16.0,
            None,
            None,
        );
        let fill_spd = fill_curves
            .iter()
            .find(|c| c.target == AutomationTarget::Speed)
            .expect("Fill speed curve");
        assert!((fill_spd.keyframes.first().unwrap().value - 1.25).abs() < 0.02);
        assert!((fill_spd.keyframes.last().unwrap().value - 2.0).abs() < 0.02);

        let bridge_curves = build_clip_automation_curves(
            SectionKind::Bridge,
            0.0,
            8.0,
            0.0,
            8.0,
            4.0,
            16.0,
            None,
            None,
        );
        let bridge_spd = bridge_curves
            .iter()
            .find(|c| c.target == AutomationTarget::Speed)
            .expect("Bridge speed curve");
        assert!((bridge_spd.keyframes.last().unwrap().value - 0.75).abs() < 0.02);

        // Verify abutting PreChorus -> Chorus triggers drop-hit, while non-abutting Fill [gap] Drop does not
        let (mut show, fixtures, cells) = build_fixture_show(false, true);
        show.timelines[0].auto_zones = vec![
            AutoZoneDef {
                id: "z_pre".into(),
                start_sec: 0.0,
                end_sec: 8.0,
                section: SectionKind::PreChorus,
                detected_tier: EnergyTier::Medium,
                tier_override: None,
                user_edited: true,
            },
            AutoZoneDef {
                id: "z_cho".into(),
                start_sec: 8.0,
                end_sec: 16.0,
                section: SectionKind::Chorus,
                detected_tier: EnergyTier::High,
                tier_override: None,
                user_edited: true,
            },
            AutoZoneDef {
                id: "z_fill".into(),
                start_sec: 20.0,
                end_sec: 24.0,
                section: SectionKind::Fill,
                detected_tier: EnergyTier::Medium,
                tier_override: None,
                user_edited: true,
            },
            // Gap of 4s between z_fill (ends 24.0) and z_drop (starts 28.0)
            AutoZoneDef {
                id: "z_drop".into(),
                start_sec: 28.0,
                end_sec: 36.0,
                section: SectionKind::Drop,
                detected_tier: EnergyTier::High,
                tier_override: None,
                user_edited: true,
            },
        ];
        show.timelines[0].auto_settings = Some(AutoTimelineSettingsDef {
            accents_enabled: false,
            drop_hits: true,
            ..AutoTimelineSettingsDef::default()
        });
        let out = run_gen(&show, &fixtures, cells);
        let next = apply_output(&show, out);
        let accent_track = next.timelines[0]
            .tracks
            .iter()
            .find(|t| t.id.starts_with("auto_accents"))
            .expect("drop-hit accent track");
        assert!(
            accent_track
                .clips
                .iter()
                .any(|c| (c.start_sec - 8.0).abs() < 1e-3),
            "expected drop-hit at abutting PreChorus->Chorus (8.0s)"
        );
        assert!(
            !accent_track
                .clips
                .iter()
                .any(|c| (c.start_sec - 28.0).abs() < 1e-3),
            "must NOT emit drop-hit across non-abutting Fill->Drop gap at 28.0s"
        );
    }

    #[test]
    fn excludes_timeline_super_scenes_from_auto_timeline_pools() {
        let (mut show, fixtures, cells) = build_fixture_show(false, true);
        show.timelines[0].auto_zones = vec![AutoZoneDef {
            id: "z_high".into(),
            start_sec: 0.0,
            end_sec: 16.0,
            section: SectionKind::Chorus,
            detected_tier: EnergyTier::High,
            tier_override: None,
            user_edited: true,
        }];
        show.scenes.push(SceneDef {
            id: "sc_super_tl".into(),
            name: "My Song Timeline".into(),
            bank: Some("Bank 1".into()),
            priority: 10,
            block_refs: vec![],
            timeline_ref: Some("tl_main".into()),
            target_group: None,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 0.0,
            duration_unit: crate::show::xml::DurationUnit::Beats,
            flash_mode: false,
        });
        show.bank_energy_tiers
            .insert("Bank 1".into(), EnergyTier::High);
        let out = run_gen(&show, &fixtures, cells);
        let next = apply_output(&show, out);
        for tr in &next.timelines[0].tracks {
            for clip in &tr.clips {
                assert_ne!(
                    clip.ref_scene.as_deref(),
                    Some("sc_super_tl"),
                    "Timeline Super-Scene must never be placed in auto-generated tracks"
                );
            }
        }
    }
}
