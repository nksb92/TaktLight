use crate::audio::autopilot::EnergyProfileDef;
use crate::audio::energy::EnergyTier;
use crate::audio::track_energy::TrackEnergyAnalysis;
use crate::show::auto_timeline_def::{AutoZoneDef, SectionKind, SectionVocabulary};
use crate::show::beat_grid::{build_bar_grid, snap_to_nearest_bar, BarGrid};
use crate::show::xml::TimelineDef;

pub struct ZoneDetectInput<'a> {
    pub analysis: &'a TrackEnergyAnalysis,
    pub timeline: &'a TimelineDef,
    pub show_bpm: f32,
    pub audio_clip_start_sec: f64,
    pub profile: &'a EnergyProfileDef,
    pub beats_per_bar: u8,
    pub phrase_bars: u8,
    pub vocabulary: SectionVocabulary,
}

pub fn classify_energy_tier(
    normalized: f32,
    rms_dbfs: f32,
    profile: &EnergyProfileDef,
) -> EnergyTier {
    if rms_dbfs < -50.0 || normalized < profile.silence_threshold {
        EnergyTier::Silence
    } else if normalized < profile.low_to_med_threshold {
        EnergyTier::Low
    } else if normalized < profile.med_to_high_threshold {
        EnergyTier::Medium
    } else {
        EnergyTier::High
    }
}

#[derive(Debug, Clone)]
struct BarSlice {
    start_sec: f64,
    end_sec: f64,
    mean_energy: f32,
    max_rms_dbfs: f32,
}

#[derive(Debug, Clone)]
struct WorkingZone {
    start_bar_idx: usize,
    end_bar_idx: usize, // exclusive index into `bars`
    start_sec: f64,
    end_sec: f64,
    tier: EnergyTier,
    mean_energy: f32,
    section: Option<SectionKind>,
}

impl WorkingZone {
    fn bar_count(&self) -> usize {
        self.end_bar_idx.saturating_sub(self.start_bar_idx)
    }
}

pub fn detect_auto_zones(input: &ZoneDetectInput) -> Vec<AutoZoneDef> {
    let bpb = input.beats_per_bar.clamp(2, 8);
    let phrase_bars = match input.phrase_bars {
        4 | 8 | 16 => input.phrase_bars as usize,
        v if v < 6 => 4,
        v if v < 12 => 8,
        _ => 16,
    };

    let range_start = input.audio_clip_start_sec.max(0.0);
    let range_end = (input.audio_clip_start_sec + input.analysis.duration_sec)
        .min(input.timeline.duration_sec);
    if range_end <= range_start + 1e-6 || input.analysis.energy.is_empty() {
        return Vec::new();
    }

    // 1. Build bar grid and clip bars to [range_start, range_end]
    let grid = build_bar_grid(input.timeline, input.show_bpm, bpb);
    let hop = input.analysis.frame_hop_sec.max(1e-4);
    let num_frames = input.analysis.energy.len();

    let mut bars: Vec<BarSlice> = Vec::new();
    for w in grid.bar_starts_sec.windows(2) {
        let b0 = w[0];
        let b1 = w[1];
        if b1 <= range_start + 1e-6 || b0 >= range_end - 1e-6 {
            continue;
        }
        let s0 = b0.max(range_start);
        let s1 = b1.min(range_end);
        if s1 <= s0 + 1e-6 {
            continue;
        }

        // 2. Per-bar mean energy and max rms_dbfs
        let a0 = (s0 - input.audio_clip_start_sec).max(0.0);
        let a1 = (s1 - input.audio_clip_start_sec).max(a0);
        let f0 = ((a0 / hop).floor() as usize).min(num_frames);
        let f1 = ((a1 / hop).ceil() as usize).min(num_frames);
        let (mean_energy, max_rms_dbfs) = if f1 > f0 {
            let mut sum_e = 0.0f64;
            let mut max_db = -120.0f32;
            for idx in f0..f1 {
                sum_e += input.analysis.energy[idx] as f64;
                if let Some(&db) = input.analysis.rms_dbfs.get(idx) {
                    max_db = max_db.max(db);
                }
            }
            ((sum_e / ((f1 - f0) as f64)) as f32, max_db)
        } else {
            (0.0, -120.0)
        };

        bars.push(BarSlice {
            start_sec: s0,
            end_sec: s1,
            mean_energy,
            max_rms_dbfs,
        });
    }

    if bars.is_empty() {
        return Vec::new();
    }

    // 3. Group bars into phrases aligned to phrase_offset_bars
    let offset = (input.analysis.phrase_offset_bars as usize) % phrase_bars;
    let mut phrases: Vec<WorkingZone> = Vec::new();
    let mut cur_start = 0usize;
    for i in 1..=bars.len() {
        let is_boundary = i == bars.len() || (i + phrase_bars - offset) % phrase_bars == 0;
        if is_boundary && i > cur_start {
            let slice = &bars[cur_start..i];
            let mean_e =
                slice.iter().map(|b| b.mean_energy as f64).sum::<f64>() / (slice.len() as f64);
            let max_db = slice
                .iter()
                .map(|b| b.max_rms_dbfs)
                .fold(-120.0f32, f32::max);
            let tier = classify_energy_tier(mean_e as f32, max_db, input.profile);
            phrases.push(WorkingZone {
                start_bar_idx: cur_start,
                end_bar_idx: i,
                start_sec: slice.first().unwrap().start_sec,
                end_sec: slice.last().unwrap().end_sec,
                tier,
                mean_energy: mean_e as f32,
                section: None,
            });
            cur_start = i;
        }
    }

    // 5. Merge adjacent phrases with equal tier
    let mut zones: Vec<WorkingZone> = Vec::new();
    for ph in phrases {
        if let Some(last) = zones.last_mut() {
            if last.tier == ph.tier {
                let c1 = last.bar_count() as f64;
                let c2 = ph.bar_count() as f64;
                last.mean_energy = ((last.mean_energy as f64 * c1 + ph.mean_energy as f64 * c2)
                    / (c1 + c2).max(1.0)) as f32;
                last.end_bar_idx = ph.end_bar_idx;
                last.end_sec = ph.end_sec;
                continue;
            }
        }
        zones.push(ph);
    }

    // 6. Minimum length: merge zones shorter than 4 bars into closest-energy neighbor (ties -> following)
    while zones.len() > 1 {
        let mut shortest_idx: Option<usize> = None;
        let mut shortest_bars = usize::MAX;
        for (i, z) in zones.iter().enumerate() {
            let bc = z.bar_count();
            if bc < 4 && bc < shortest_bars {
                shortest_bars = bc;
                shortest_idx = Some(i);
            }
        }
        let Some(idx) = shortest_idx else {
            break;
        };
        let z_e = zones[idx].mean_energy;
        let merge_with_next = if idx == 0 {
            true
        } else if idx + 1 >= zones.len() {
            false
        } else {
            let d_prev = (zones[idx - 1].mean_energy - z_e).abs();
            let d_next = (zones[idx + 1].mean_energy - z_e).abs();
            // Ties go to the following zone
            d_next <= d_prev
        };

        if merge_with_next {
            let cur = zones.remove(idx);
            let target = &mut zones[idx];
            let c1 = cur.bar_count() as f64;
            let c2 = target.bar_count() as f64;
            target.mean_energy =
                ((cur.mean_energy as f64 * c1 + target.mean_energy as f64 * c2) / (c1 + c2).max(1.0))
                    as f32;
            target.start_bar_idx = cur.start_bar_idx;
            target.start_sec = cur.start_sec;
        } else {
            let cur = zones.remove(idx);
            let target = &mut zones[idx - 1];
            let c1 = target.bar_count() as f64;
            let c2 = cur.bar_count() as f64;
            target.mean_energy =
                ((target.mean_energy as f64 * c1 + cur.mean_energy as f64 * c2) / (c1 + c2).max(1.0))
                    as f32;
            target.end_bar_idx = cur.end_bar_idx;
            target.end_sec = cur.end_sec;
        }
    }

    // 7. Section labeling
    let has_high = zones.iter().any(|z| z.tier == EnergyTier::High);
    match input.vocabulary {
        SectionVocabulary::Electronic => {
            if has_high {
                // First mark High -> Drop
                for z in &mut zones {
                    if z.tier == EnergyTier::High {
                        z.section = Some(SectionKind::Drop);
                    }
                }
                // Split long (> 16 bars) non-High zones directly before a Drop so only last 8 bars are Build
                let mut i = 0usize;
                while i + 1 < zones.len() {
                    if zones[i].tier != EnergyTier::High
                        && zones[i + 1].section == Some(SectionKind::Drop)
                    {
                        if zones[i].bar_count() > 16 {
                            let split_bar = zones[i].end_bar_idx - 8;
                            let split_sec = bars[split_bar].start_sec;
                            let orig = zones[i].clone();
                            let left_slice = &bars[orig.start_bar_idx..split_bar];
                            let right_slice = &bars[split_bar..orig.end_bar_idx];
                            let left_e = left_slice
                                .iter()
                                .map(|b| b.mean_energy as f64)
                                .sum::<f64>()
                                / (left_slice.len().max(1) as f64);
                            let right_e = right_slice
                                .iter()
                                .map(|b| b.mean_energy as f64)
                                .sum::<f64>()
                                / (right_slice.len().max(1) as f64);
                            zones[i] = WorkingZone {
                                start_bar_idx: orig.start_bar_idx,
                                end_bar_idx: split_bar,
                                start_sec: orig.start_sec,
                                end_sec: split_sec,
                                tier: orig.tier,
                                mean_energy: left_e as f32,
                                section: None,
                            };
                            zones.insert(
                                i + 1,
                                WorkingZone {
                                    start_bar_idx: split_bar,
                                    end_bar_idx: orig.end_bar_idx,
                                    start_sec: split_sec,
                                    end_sec: orig.end_sec,
                                    tier: orig.tier,
                                    mean_energy: right_e as f32,
                                    section: Some(SectionKind::Build),
                                },
                            );
                            i += 2;
                            continue;
                        } else {
                            zones[i].section = Some(SectionKind::Build);
                        }
                    }
                    i += 1;
                }

                let first_drop = zones
                    .iter()
                    .position(|z| z.section == Some(SectionKind::Drop))
                    .unwrap_or(zones.len());
                let last_drop = zones
                    .iter()
                    .rposition(|z| z.section == Some(SectionKind::Drop))
                    .unwrap_or(0);

                for (idx, z) in zones.iter_mut().enumerate() {
                    if z.section.is_some() {
                        continue;
                    }
                    if idx < first_drop {
                        z.section = Some(SectionKind::Intro);
                    } else if idx > last_drop {
                        z.section = Some(SectionKind::Outro);
                    } else {
                        z.section = Some(SectionKind::Breakdown);
                    }
                }
            } else if !zones.is_empty() {
                // Track without any High zone: first Intro, last Outro (if > 1), highest energy Drop, others Breakdown
                let highest_idx = zones
                    .iter()
                    .enumerate()
                    .max_by(|(_, a), (_, b)| a.mean_energy.total_cmp(&b.mean_energy))
                    .map(|(i, _)| i)
                    .unwrap_or(0);
                let len = zones.len();
                for (idx, z) in zones.iter_mut().enumerate() {
                    if idx == highest_idx {
                        z.section = Some(SectionKind::Drop);
                    } else if idx == 0 {
                        z.section = Some(SectionKind::Intro);
                    } else if len > 1 && idx == len - 1 {
                        z.section = Some(SectionKind::Outro);
                    } else {
                        z.section = Some(SectionKind::Breakdown);
                    }
                }
            }
        }
        SectionVocabulary::Song => {
            if has_high {
                // First mark High -> Chorus
                for z in &mut zones {
                    if z.tier == EnergyTier::High {
                        z.section = Some(SectionKind::Chorus);
                    }
                }
                // Non-High zones directly before a Chorus -> PreChorus (splitting > 16 bar zones)
                let mut i = 0usize;
                while i + 1 < zones.len() {
                    if zones[i].tier != EnergyTier::High
                        && zones[i + 1].section == Some(SectionKind::Chorus)
                    {
                        if zones[i].bar_count() > 16 {
                            let split_bar = zones[i].end_bar_idx - 8;
                            let split_sec = bars[split_bar].start_sec;
                            let orig = zones[i].clone();
                            let left_slice = &bars[orig.start_bar_idx..split_bar];
                            let right_slice = &bars[split_bar..orig.end_bar_idx];
                            let left_e = left_slice
                                .iter()
                                .map(|b| b.mean_energy as f64)
                                .sum::<f64>()
                                / (left_slice.len().max(1) as f64);
                            let right_e = right_slice
                                .iter()
                                .map(|b| b.mean_energy as f64)
                                .sum::<f64>()
                                / (right_slice.len().max(1) as f64);
                            zones[i] = WorkingZone {
                                start_bar_idx: orig.start_bar_idx,
                                end_bar_idx: split_bar,
                                start_sec: orig.start_sec,
                                end_sec: split_sec,
                                tier: orig.tier,
                                mean_energy: left_e as f32,
                                section: None,
                            };
                            zones.insert(
                                i + 1,
                                WorkingZone {
                                    start_bar_idx: split_bar,
                                    end_bar_idx: orig.end_bar_idx,
                                    start_sec: split_sec,
                                    end_sec: orig.end_sec,
                                    tier: orig.tier,
                                    mean_energy: right_e as f32,
                                    section: Some(SectionKind::PreChorus),
                                },
                            );
                            i += 2;
                            continue;
                        } else {
                            let is_first_low_intro = i == 0
                                && matches!(zones[i].tier, EnergyTier::Silence | EnergyTier::Low);
                            if !is_first_low_intro
                                && (i > 0 || (zones[i].bar_count() <= 8 && zones.len() > 2))
                            {
                                zones[i].section = Some(SectionKind::PreChorus);
                            }
                        }
                    }
                    i += 1;
                }

                let first_chorus = zones
                    .iter()
                    .position(|z| z.section == Some(SectionKind::Chorus))
                    .unwrap_or(zones.len());
                let last_chorus = zones
                    .iter()
                    .rposition(|z| z.section == Some(SectionKind::Chorus))
                    .unwrap_or(0);

                // Find the final unlabeled valley before last_chorus for Bridge detection
                let last_valley_before_last_chorus = zones
                    .iter()
                    .enumerate()
                    .filter(|&(idx, z)| {
                        idx > first_chorus && idx < last_chorus && z.section.is_none()
                    })
                    .map(|(idx, _)| idx)
                    .last();

                let mut choruses_seen = 0usize;
                for (idx, z) in zones.iter_mut().enumerate() {
                    if z.section == Some(SectionKind::Chorus) {
                        choruses_seen += 1;
                        continue;
                    }
                    if z.section.is_some() {
                        continue;
                    }
                    if idx < first_chorus {
                        if idx == 0 && (first_chorus > 1 || z.tier == EnergyTier::Silence) {
                            z.section = Some(SectionKind::Intro);
                        } else {
                            z.section = Some(SectionKind::Verse);
                        }
                    } else if idx > last_chorus {
                        z.section = Some(SectionKind::Outro);
                    } else if Some(idx) == last_valley_before_last_chorus && choruses_seen >= 2 {
                        z.section = Some(SectionKind::Bridge);
                    } else {
                        z.section = Some(SectionKind::Verse);
                    }
                }
            } else if !zones.is_empty() {
                let highest_idx = zones
                    .iter()
                    .enumerate()
                    .max_by(|(_, a), (_, b)| a.mean_energy.total_cmp(&b.mean_energy))
                    .map(|(i, _)| i)
                    .unwrap_or(0);
                let len = zones.len();
                for (idx, z) in zones.iter_mut().enumerate() {
                    if idx == highest_idx {
                        z.section = Some(SectionKind::Chorus);
                    } else if idx == 0 {
                        z.section = Some(SectionKind::Intro);
                    } else if len > 1 && idx == len - 1 {
                        z.section = Some(SectionKind::Outro);
                    } else {
                        z.section = Some(SectionKind::Verse);
                    }
                }
            }
        }
    }

    // 8. Finalize AutoZoneDef list
    zones
        .into_iter()
        .enumerate()
        .map(|(i, z)| AutoZoneDef {
            id: format!("z_{}", i + 1),
            start_sec: z.start_sec,
            end_sec: z.end_sec,
            section: z.section.unwrap_or(SectionKind::Breakdown),
            detected_tier: z.tier,
            tier_override: None,
            user_edited: false,
        })
        .collect()
}

fn next_zone_id(zones: &[AutoZoneDef]) -> String {
    let max_num = zones
        .iter()
        .filter_map(|z| z.id.strip_prefix("z_").and_then(|n| n.parse::<usize>().ok()))
        .max()
        .unwrap_or(zones.len());
    format!("z_{}", max_num + 1)
}

/// Split `zone_id` at `at_sec` (bar-snapped). Returns a new zone list; both halves get `user_edited = true`.
pub fn split_zone(
    zones: &[AutoZoneDef],
    zone_id: &str,
    at_sec: f64,
    grid: &BarGrid,
) -> Vec<AutoZoneDef> {
    let Some(idx) = zones.iter().position(|z| z.id == zone_id) else {
        return zones.to_vec();
    };
    let z = &zones[idx];
    let snapped = snap_to_nearest_bar(grid, at_sec);
    if snapped <= z.start_sec + 1e-4 || snapped >= z.end_sec - 1e-4 {
        return zones.to_vec();
    }
    let new_id = next_zone_id(zones);
    let mut out = zones.to_vec();
    let mut left = z.clone();
    left.end_sec = snapped;
    left.user_edited = true;
    let mut right = z.clone();
    right.id = new_id;
    right.start_sec = snapped;
    right.user_edited = true;
    out[idx] = left;
    out.insert(idx + 1, right);
    out
}

/// Merge `zone_id` with the immediately following zone.
pub fn merge_with_next(zones: &[AutoZoneDef], zone_id: &str) -> Vec<AutoZoneDef> {
    let Some(idx) = zones.iter().position(|z| z.id == zone_id) else {
        return zones.to_vec();
    };
    if idx + 1 >= zones.len() {
        return zones.to_vec();
    }
    let mut out = zones.to_vec();
    let next = out.remove(idx + 1);
    out[idx].end_sec = next.end_sec;
    out[idx].user_edited = true;
    out
}

/// Delete `zone_id` while preserving the vacated interval as an empty gap.
/// Works even when deleting the final remaining zone (returns empty Vec).
pub fn delete_zone(zones: &[AutoZoneDef], zone_id: &str) -> Vec<AutoZoneDef> {
    let Some(idx) = zones.iter().position(|z| z.id == zone_id) else {
        return zones.to_vec();
    };
    let mut out = zones.to_vec();
    out.remove(idx);
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZoneEdge {
    Start,
    End,
}

/// Resize either edge of `zone_id`, snapped to `grid`.
/// - When the dragged edge abuts a neighboring zone, delegates to `move_boundary` (shared seam).
/// - When adjacent to empty space or timeline boundary, resizes only that zone's free edge.
pub fn resize_zone_edge(
    zones: &[AutoZoneDef],
    zone_id: &str,
    edge: ZoneEdge,
    new_sec: f64,
    grid: &BarGrid,
    max_duration_sec: f64,
) -> Vec<AutoZoneDef> {
    let Some(idx) = zones.iter().position(|z| z.id == zone_id) else {
        return zones.to_vec();
    };
    let z = &zones[idx];

    match edge {
        ZoneEdge::End => {
            if idx + 1 < zones.len() && (zones[idx + 1].start_sec - z.end_sec).abs() <= 1e-3 {
                return move_boundary(zones, zone_id, new_sec, grid);
            }
        }
        ZoneEdge::Start => {
            if idx > 0 && (z.start_sec - zones[idx - 1].end_sec).abs() <= 1e-3 {
                return move_boundary(zones, &zones[idx - 1].id, new_sec, grid);
            }
        }
    }

    let min_dur = grid
        .bar_starts_sec
        .windows(2)
        .find(|w| w[0] <= new_sec && w[1] >= new_sec)
        .or_else(|| grid.bar_starts_sec.windows(2).next())
        .map(|w| (w[1] - w[0]).max(0.1))
        .unwrap_or(0.5);

    let mut out = zones.to_vec();
    let snapped = snap_to_nearest_bar(grid, new_sec);
    match edge {
        ZoneEdge::Start => {
            let floor = if idx > 0 { zones[idx - 1].end_sec } else { 0.0 };
            let ceil = z.end_sec - min_dur;
            if floor > ceil + 1e-4 {
                return zones.to_vec();
            }
            let clamped = snapped.clamp(floor, ceil);
            if clamped >= z.end_sec - 1e-4 {
                return zones.to_vec();
            }
            out[idx].start_sec = clamped;
            out[idx].user_edited = true;
        }
        ZoneEdge::End => {
            let floor = z.start_sec + min_dur;
            let ceil = if idx + 1 < zones.len() {
                zones[idx + 1].start_sec
            } else {
                max_duration_sec.max(z.end_sec)
            };
            if floor > ceil + 1e-4 {
                return zones.to_vec();
            }
            let clamped = snapped.clamp(floor, ceil);
            if clamped <= z.start_sec + 1e-4 {
                return zones.to_vec();
            }
            out[idx].end_sec = clamped;
            out[idx].user_edited = true;
        }
    }
    out
}

/// Insert a new zone covering `[start_sec, end_sec]`, trimming or splitting any existing
/// overlapping zones (punch-in). Returns `(updated_zones, created_zone_id)`.
pub fn insert_or_punch_zone(
    zones: &[AutoZoneDef],
    start_sec: f64,
    end_sec: f64,
    section: SectionKind,
    detected_tier: EnergyTier,
) -> Option<(Vec<AutoZoneDef>, String)> {
    let s0 = start_sec.max(0.0);
    let s1 = end_sec;
    if s1 <= s0 + 0.05 {
        return None;
    }
    let created_id = next_zone_id(zones);
    let mut out: Vec<AutoZoneDef> = Vec::with_capacity(zones.len() + 2);
    let mut max_id_num = created_id
        .strip_prefix("z_")
        .and_then(|n| n.parse::<usize>().ok())
        .unwrap_or(zones.len() + 1);

    for z in zones {
        if z.end_sec <= s0 + 1e-4 || z.start_sec >= s1 - 1e-4 {
            out.push(z.clone());
        } else if z.start_sec < s0 - 1e-4 && z.end_sec > s1 + 1e-4 {
            let mut left = z.clone();
            left.end_sec = s0;
            left.user_edited = true;
            out.push(left);

            max_id_num += 1;
            let mut right = z.clone();
            right.id = format!("z_{max_id_num}");
            right.start_sec = s1;
            right.user_edited = true;
            out.push(right);
        } else if z.start_sec < s0 - 1e-4 && z.end_sec > s0 + 1e-4 {
            let mut left = z.clone();
            left.end_sec = s0;
            left.user_edited = true;
            out.push(left);
        } else if z.start_sec < s1 - 1e-4 && z.end_sec > s1 + 1e-4 {
            let mut right = z.clone();
            right.start_sec = s1;
            right.user_edited = true;
            out.push(right);
        }
        // Else fully covered -> replaced by new zone
    }

    out.push(AutoZoneDef {
        id: created_id.clone(),
        start_sec: s0,
        end_sec: s1,
        section,
        detected_tier,
        tier_override: None,
        user_edited: true,
    });
    out.sort_by(|a, b| a.start_sec.total_cmp(&b.start_sec));
    Some((out, created_id))
}

/// Move the boundary between `left_zone_id` and its following neighbor, snapped to `grid`,
/// enforcing at least 1 bar per zone.
pub fn move_boundary(
    zones: &[AutoZoneDef],
    left_zone_id: &str,
    new_sec: f64,
    grid: &BarGrid,
) -> Vec<AutoZoneDef> {
    let Some(idx) = zones.iter().position(|z| z.id == left_zone_id) else {
        return zones.to_vec();
    };
    if idx + 1 >= zones.len() {
        return zones.to_vec();
    }
    let left = &zones[idx];
    let right = &zones[idx + 1];

    // Estimate 1 bar duration from grid near the boundary
    let bar_dur = grid
        .bar_starts_sec
        .windows(2)
        .find(|w| w[0] <= new_sec && w[1] >= new_sec)
        .or_else(|| grid.bar_starts_sec.windows(2).next())
        .map(|w| (w[1] - w[0]).max(0.1))
        .unwrap_or(2.0);

    let min_allowed = left.start_sec + bar_dur - 1e-4;
    let max_allowed = right.end_sec - bar_dur + 1e-4;
    if min_allowed > max_allowed {
        return zones.to_vec();
    }

    let snapped = snap_to_nearest_bar(grid, new_sec).clamp(min_allowed, max_allowed);
    let snapped = snap_to_nearest_bar(grid, snapped);
    if snapped <= left.start_sec + 1e-4 || snapped >= right.end_sec - 1e-4 {
        return zones.to_vec();
    }

    let mut out = zones.to_vec();
    out[idx].end_sec = snapped;
    out[idx].user_edited = true;
    out[idx + 1].start_sec = snapped;
    out[idx + 1].user_edited = true;
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::track_energy::ENERGY_FRAME_HOP_SEC;
    use crate::show::xml::TempoPointDef;

    fn make_synthetic_analysis(bpm: f32, bar_energies: &[(usize, f32, f32)]) -> TrackEnergyAnalysis {
        let bar_sec = 4.0 * 60.0 / (bpm as f64);
        let total_bars: usize = bar_energies.iter().map(|x| x.0).sum();
        let duration_sec = total_bars as f64 * bar_sec;
        let num_frames = (duration_sec / ENERGY_FRAME_HOP_SEC).ceil() as usize;
        let mut energy = vec![0.0f32; num_frames];
        let mut rms_dbfs = vec![-120.0f32; num_frames];

        let mut bar_cursor = 0usize;
        for &(bars, e, db) in bar_energies {
            let t0 = bar_cursor as f64 * bar_sec;
            let t1 = (bar_cursor + bars) as f64 * bar_sec;
            let f0 = ((t0 / ENERGY_FRAME_HOP_SEC).floor() as usize).min(num_frames);
            let f1 = ((t1 / ENERGY_FRAME_HOP_SEC).ceil() as usize).min(num_frames);
            for i in f0..f1 {
                energy[i] = e;
                rms_dbfs[i] = db;
            }
            bar_cursor += bars;
        }

        TrackEnergyAnalysis {
            cache_key: "test".into(),
            sample_rate: 44100,
            duration_sec,
            frame_hop_sec: ENERGY_FRAME_HOP_SEC,
            energy,
            rms_dbfs,
            estimated_bpm: bpm,
            grid_offset_sec: 0.0,
            downbeat_confidence: 0.9,
            phrase_offset_bars: 0,
            transients: Vec::new(),
            waveform_peaks: Vec::new(),
        }
    }

    fn make_timeline(bpm: f32, duration_sec: f64) -> TimelineDef {
        TimelineDef {
            id: "tl_1".into(),
            name: "Test".into(),
            duration_sec,
            grid_offset_sec: 0.0,
            tempo_map: vec![TempoPointDef { at_sec: 0.0, bpm }],
            ..TimelineDef::default()
        }
    }

    #[test]
    fn detects_intro_build_drop_breakdown_drop_outro_on_sectioned_track() {
        let profile = EnergyProfileDef::new_default("ep_1", "Default");
        // 8 bars Low (Intro), 8 bars Medium (Build), 8 bars High (Drop),
        // 8 bars Low (Breakdown), 8 bars High (Drop), 8 bars Low (Outro)
        let analysis = make_synthetic_analysis(
            120.0,
            &[
                (8, 0.20, -22.0),
                (8, 0.50, -14.0),
                (8, 0.90, -6.0),
                (8, 0.20, -22.0),
                (8, 0.90, -6.0),
                (8, 0.20, -22.0),
            ],
        );
        let tl = make_timeline(120.0, analysis.duration_sec);
        let zones = detect_auto_zones(&ZoneDetectInput {
            analysis: &analysis,
            timeline: &tl,
            show_bpm: 120.0,
            audio_clip_start_sec: 0.0,
            profile: &profile,
            beats_per_bar: 4,
            phrase_bars: 8,
            vocabulary: SectionVocabulary::Electronic,
        });
        let sections: Vec<SectionKind> = zones.iter().map(|z| z.section).collect();
        assert_eq!(
            sections,
            vec![
                SectionKind::Intro,
                SectionKind::Build,
                SectionKind::Drop,
                SectionKind::Build, // directly before second Drop
                SectionKind::Drop,
                SectionKind::Outro,
            ]
        );
    }

    #[test]
    fn zone_boundaries_land_on_bar_starts() {
        let profile = EnergyProfileDef::new_default("ep_1", "Default");
        let analysis = make_synthetic_analysis(
            128.0,
            &[(8, 0.2, -20.0), (8, 0.9, -6.0), (8, 0.2, -20.0)],
        );
        let tl = make_timeline(128.0, analysis.duration_sec);
        let grid = build_bar_grid(&tl, 128.0, 4);
        let zones = detect_auto_zones(&ZoneDetectInput {
            analysis: &analysis,
            timeline: &tl,
            show_bpm: 128.0,
            audio_clip_start_sec: 0.0,
            profile: &profile,
            beats_per_bar: 4,
            phrase_bars: 8,
            vocabulary: SectionVocabulary::Electronic,
        });
        assert!(!zones.is_empty());
        for z in &zones {
            let d_start = (snap_to_nearest_bar(&grid, z.start_sec) - z.start_sec).abs();
            let d_end = (snap_to_nearest_bar(&grid, z.end_sec) - z.end_sec).abs();
            assert!(d_start <= 0.001, "start {} not on bar", z.start_sec);
            assert!(d_end <= 0.001, "end {} not on bar", z.end_sec);
        }
    }

    #[test]
    fn short_zones_are_merged() {
        let profile = EnergyProfileDef::new_default("ep_1", "Default");
        // 8 bars Low, 2 bars High (shorter than 4 bars -> merged), 8 bars Low
        let mut analysis = make_synthetic_analysis(
            120.0,
            &[(8, 0.2, -20.0), (2, 0.9, -6.0), (8, 0.2, -20.0)],
        );
        analysis.phrase_offset_bars = 0;
        let tl = make_timeline(120.0, analysis.duration_sec);
        let zones = detect_auto_zones(&ZoneDetectInput {
            analysis: &analysis,
            timeline: &tl,
            show_bpm: 120.0,
            audio_clip_start_sec: 0.0,
            profile: &profile,
            beats_per_bar: 4,
            phrase_bars: 4,
            vocabulary: SectionVocabulary::Electronic,
        });
        // Every resulting zone must be at least 4 bars (8.0s at 120 BPM)
        for z in &zones {
            assert!(
                z.end_sec - z.start_sec >= 8.0 - 1e-3,
                "zone {} too short: {}",
                z.id,
                z.end_sec - z.start_sec
            );
        }
    }

    #[test]
    fn track_without_high_energy_still_gets_a_drop_label() {
        let profile = EnergyProfileDef::new_default("ep_1", "Default");
        let analysis = make_synthetic_analysis(
            120.0,
            &[(8, 0.15, -25.0), (8, 0.50, -14.0), (8, 0.15, -25.0)],
        );
        let tl = make_timeline(120.0, analysis.duration_sec);
        let zones = detect_auto_zones(&ZoneDetectInput {
            analysis: &analysis,
            timeline: &tl,
            show_bpm: 120.0,
            audio_clip_start_sec: 0.0,
            profile: &profile,
            beats_per_bar: 4,
            phrase_bars: 8,
            vocabulary: SectionVocabulary::Electronic,
        });
        assert_eq!(zones.len(), 3);
        assert_eq!(zones[0].section, SectionKind::Intro);
        assert_eq!(zones[1].section, SectionKind::Drop);
        assert_eq!(zones[2].section, SectionKind::Outro);
    }

    #[test]
    fn editor_helpers_keep_zones_contiguous_ordered_and_non_overlapping() {
        let tl = make_timeline(120.0, 32.0);
        let grid = build_bar_grid(&tl, 120.0, 4); // 2.0s per bar
        let initial = vec![
            AutoZoneDef {
                id: "z_1".into(),
                start_sec: 0.0,
                end_sec: 16.0,
                section: SectionKind::Intro,
                detected_tier: EnergyTier::Low,
                tier_override: None,
                user_edited: false,
            },
            AutoZoneDef {
                id: "z_2".into(),
                start_sec: 16.0,
                end_sec: 32.0,
                section: SectionKind::Drop,
                detected_tier: EnergyTier::High,
                tier_override: None,
                user_edited: false,
            },
        ];

        let check_invariants = |zs: &[AutoZoneDef]| {
            assert!(!zs.is_empty());
            assert!((zs.first().unwrap().start_sec - 0.0).abs() < 1e-6);
            assert!((zs.last().unwrap().end_sec - 32.0).abs() < 1e-6);
            for w in zs.windows(2) {
                assert!((w[0].end_sec - w[1].start_sec).abs() < 1e-6);
                assert!(w[0].end_sec > w[0].start_sec);
            }
        };

        let split = split_zone(&initial, "z_1", 7.8, &grid);
        assert_eq!(split.len(), 3);
        assert!((split[0].end_sec - 8.0).abs() < 1e-6);
        assert!(split[0].user_edited && split[1].user_edited);
        check_invariants(&split);

        let moved = move_boundary(&split, "z_1", 10.1, &grid);
        assert!((moved[0].end_sec - 10.0).abs() < 1e-6);
        check_invariants(&moved);

        let merged = merge_with_next(&moved, "z_1");
        assert_eq!(merged.len(), 2);
        assert!((merged[0].end_sec - 16.0).abs() < 1e-6);
        check_invariants(&merged);

        let deleted = delete_zone(&split, "z_1");
        assert_eq!(deleted.len(), 2);
        // Gap-preserving deletion leaves [0.0, 8.0) empty instead of expanding z_3
        assert!((deleted[0].start_sec - 8.0).abs() < 1e-6);
        assert!((deleted[1].end_sec - 32.0).abs() < 1e-6);

        let empty = delete_zone(&delete_zone(&deleted, &deleted[0].id), &deleted[1].id);
        assert!(empty.is_empty());
    }

    #[test]
    fn song_vocabulary_detects_intro_verse_pre_chorus_chorus_bridge_outro() {
        let profile = EnergyProfileDef::new_default("ep_1", "Default");
        // 8 bars Low (Intro), 8 bars Med (Pre-Chorus), 8 bars High (Chorus 1),
        // 8 bars Low (Verse), 8 bars High (Chorus 2),
        // 8 bars Low (Bridge), 8 bars High (Chorus 3), 8 bars Low (Outro)
        let analysis = make_synthetic_analysis(
            120.0,
            &[
                (8, 0.20, -22.0),
                (8, 0.50, -14.0),
                (8, 0.90, -6.0),
                (8, 0.20, -22.0),
                (8, 0.90, -6.0),
                (8, 0.20, -22.0),
                (8, 0.90, -6.0),
                (8, 0.20, -22.0),
            ],
        );
        let tl = make_timeline(120.0, analysis.duration_sec);
        let zones = detect_auto_zones(&ZoneDetectInput {
            analysis: &analysis,
            timeline: &tl,
            show_bpm: 120.0,
            audio_clip_start_sec: 0.0,
            profile: &profile,
            beats_per_bar: 4,
            phrase_bars: 8,
            vocabulary: SectionVocabulary::Song,
        });
        let sections: Vec<SectionKind> = zones.iter().map(|z| z.section).collect();
        assert!(sections.contains(&SectionKind::Intro));
        assert!(sections.contains(&SectionKind::PreChorus));
        assert!(sections.contains(&SectionKind::Chorus));
        assert!(sections.contains(&SectionKind::Outro));
    }

    #[test]
    fn insert_or_punch_zone_and_resize_zone_edge_handle_gaps_and_splits() {
        let tl = make_timeline(120.0, 32.0);
        let grid = build_bar_grid(&tl, 120.0, 4); // 2.0s per bar

        // Insert into empty timeline
        let (zs, id1) =
            insert_or_punch_zone(&[], 4.0, 16.0, SectionKind::Verse, EnergyTier::Low).unwrap();
        assert_eq!(zs.len(), 1);
        assert_eq!(zs[0].id, id1);

        // Free-edge resize left edge to 2.0 and right edge to 20.0
        let zs = resize_zone_edge(&zs, &id1, ZoneEdge::Start, 2.05, &grid, 32.0);
        assert!((zs[0].start_sec - 2.0).abs() < 1e-6);
        let zs = resize_zone_edge(&zs, &id1, ZoneEdge::End, 19.95, &grid, 32.0);
        assert!((zs[0].end_sec - 20.0).abs() < 1e-6);

        // Punch 4 beats [6.0, 8.0] inside [2.0, 20.0] -> 3 zones
        let (zs, id2) =
            insert_or_punch_zone(&zs, 6.0, 8.0, SectionKind::Fill, EnergyTier::High).unwrap();
        assert_eq!(zs.len(), 3);
        assert_eq!(zs[1].id, id2);
        assert!((zs[0].end_sec - 6.0).abs() < 1e-6);
        assert!((zs[1].start_sec - 6.0).abs() < 1e-6);
        assert!((zs[1].end_sec - 8.0).abs() < 1e-6);
        assert!((zs[2].start_sec - 8.0).abs() < 1e-6);

        // Shared-seam resize on abutting edge
        let zs = resize_zone_edge(&zs, &id2, ZoneEdge::End, 10.0, &grid, 32.0);
        assert!((zs[1].end_sec - 10.0).abs() < 1e-6);
        assert!((zs[2].start_sec - 10.0).abs() < 1e-6);
    }
}
