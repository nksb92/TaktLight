use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use quick_xml::de::from_str as xml_from_str;
use sha2::{Digest, Sha256};

use crate::audio::autopilot::{EnergyProfileDef, EnergyTierRuleDef};
use crate::audio::energy::EnergyTier;
use crate::midi::{MidiBindingDef, MidiMessageKind, MidiTarget, MAX_MIDI_BANKS};
use crate::protocol::usb_dmx::UsbDmxProfile;
use crate::state::plan::{ArtNetOutputMode, ProtocolKind, SacnOutputMode, UniverseConfig};

use super::super::auto_timeline_def::{
    AutoScope, AutoTimelineSettingsDef, AutoTrackMode, AutoZoneDef, SectionKind, SectionVocabulary,
};
use super::super::patch::{
    validate_patch_no_collisions, FixtureCalibration, FixtureInstance, FixtureRole, StageBounds,
    WhiteMode,
};
use super::super::spatial::{GridPos, OrderRule};
use super::super::ShowError;
use super::fx_codec::{fx_from_xml, parse_csv_strings};
use super::migrate::{
    extract_root_version, migrate_legacy_priority, migrate_v0_9_to_v1_0, parse_version_tuple,
};
use super::schema_fx::*;
use super::schema_show::*;
use super::types::*;

pub fn deserialize_show_xml(raw_xml: &str) -> Result<ShowState, ShowError> {
    let raw_version = extract_root_version(raw_xml)
        .ok_or_else(|| ShowError::Xml("missing mandatory root version attribute".to_string()))?;
    let ver_tuple = parse_version_tuple(&raw_version);
    let current_tuple = parse_version_tuple(CURRENT_SHOW_SCHEMA_VERSION);

    let read_only_newer = ver_tuple > current_tuple;
    let migrated_xml = if ver_tuple < (1, 0) {
        migrate_v0_9_to_v1_0(raw_xml)
    } else {
        raw_xml.to_string()
    };

    let parsed: TaktLightShowXml =
        xml_from_str(&migrated_xml).map_err(|e| ShowError::Xml(e.to_string()))?;

    let mut universes = Vec::with_capacity(parsed.network_outputs.universes.len());
    for u in parsed.network_outputs.universes {
        let protocol = match u.protocol.as_str() {
            "artnet" => {
                let mode = match u.mode.as_str() {
                    "unicast" => {
                        let ip_str = u.target_ip.as_deref().ok_or_else(|| {
                            ShowError::Xml(format!(
                                "ArtNet unicast universe {} missing target_ip",
                                u.id
                            ))
                        })?;
                        let target_ip: Ipv4Addr = ip_str
                            .parse()
                            .map_err(|_| ShowError::Xml(format!("invalid IPv4 '{ip_str}'")))?;
                        ArtNetOutputMode::Unicast { target_ip }
                    }
                    _ => ArtNetOutputMode::Broadcast,
                };
                ProtocolKind::ArtNet {
                    mode,
                    net: u.net.unwrap_or(0),
                    subnet: u.subnet.unwrap_or(0),
                    uni: u.uni.unwrap_or(0),
                }
            }
            "sacn" => {
                let mode = match u.mode.as_str() {
                    "unicast" => {
                        let ip_str = u.target_ip.as_deref().ok_or_else(|| {
                            ShowError::Xml(format!(
                                "sACN unicast universe {} missing target_ip",
                                u.id
                            ))
                        })?;
                        let target_ip: Ipv4Addr = ip_str
                            .parse()
                            .map_err(|_| ShowError::Xml(format!("invalid IPv4 '{ip_str}'")))?;
                        SacnOutputMode::Unicast { target_ip }
                    }
                    _ => SacnOutputMode::Multicast,
                };
                ProtocolKind::Sacn {
                    mode,
                    sacn_universe: u.sacn_universe.unwrap_or(u.id),
                    priority: u.priority.unwrap_or(100),
                }
            }
            "usb_dmx" => {
                let profile = match u.mode.as_str() {
                    "enttec_pro" | "" => UsbDmxProfile::EnttecPro,
                    "open_dmx" => UsbDmxProfile::OpenDmx,
                    other => {
                        return Err(ShowError::Xml(format!(
                            "unsupported usb_dmx mode '{other}' on universe {}",
                            u.id
                        )))
                    }
                };
                let port_index = match u.usb_output {
                    None | Some(1) => 1,
                    Some(2) if profile == UsbDmxProfile::EnttecPro => 2,
                    Some(2) => {
                        return Err(ShowError::Xml(format!(
                            "Open DMX universe {} only supports single output port 1",
                            u.id
                        )))
                    }
                    Some(other) => {
                        return Err(ShowError::Xml(format!(
                            "invalid usb_output '{}' on universe {} (expected 1 or 2)",
                            other, u.id
                        )))
                    }
                };
                ProtocolKind::UsbDmx {
                    profile,
                    device_serial: u.usb_serial.filter(|s| !s.trim().is_empty()),
                    port_name: u.usb_port.filter(|s| !s.trim().is_empty()),
                    port_index,
                }
            }
            other => {
                return Err(ShowError::Xml(format!(
                    "unsupported universe protocol '{other}'"
                )))
            }
        };
        universes.push(UniverseConfig::new(u.id, protocol));
    }

    let mut color_palettes = Vec::new();
    let mut dimmer_palettes = Vec::new();
    let mut position_palettes = Vec::new();
    let mut beam_palettes = Vec::new();
    for item in parsed.palettes.items {
        match item {
            PaletteItemXml::ColorPalette {
                id,
                name,
                hex_start,
                hex_end,
                colors,
            } => color_palettes.push(ColorPaletteDef {
                id,
                name,
                hex_start,
                hex_end,
                colors: parse_csv_strings(colors),
            }),
            PaletteItemXml::DimmerPalette {
                id,
                name,
                value_start,
                value_end,
            } => dimmer_palettes.push(DimmerPaletteDef {
                id,
                name,
                value_start,
                value_end,
            }),
            PaletteItemXml::PositionPalette {
                id,
                name,
                pan,
                tilt,
                pan_fan,
                tilt_fan,
                fixture_overrides,
            } => {
                let mut ov_map = BTreeMap::new();
                for ov in fixture_overrides {
                    let fid = ov.fixture_id.trim();
                    if !fid.is_empty() && ov.pan.is_finite() && ov.tilt.is_finite() {
                        ov_map.insert(
                            fid.to_string(),
                            PositionFixtureOverride {
                                pan: ov.pan.clamp(0.0, 1.0),
                                tilt: ov.tilt.clamp(0.0, 1.0),
                            },
                        );
                    }
                }
                position_palettes.push(PositionPaletteDef {
                    id,
                    name,
                    pan: pan.clamp(0.0, 1.0),
                    tilt: tilt.clamp(0.0, 1.0),
                    pan_fan: pan_fan
                        .filter(|v| v.is_finite())
                        .map(|v| v.clamp(-1.0, 1.0))
                        .unwrap_or(0.0),
                    tilt_fan: tilt_fan
                        .filter(|v| v.is_finite())
                        .map(|v| v.clamp(-1.0, 1.0))
                        .unwrap_or(0.0),
                    fixture_overrides: ov_map,
                });
            }
            PaletteItemXml::BeamPalette {
                id,
                name,
                zoom,
                focus,
                iris,
                gobo_slot,
                gobo_rotation,
                prism,
                prism_rotation,
                frost,
            } => beam_palettes.push(BeamPaletteDef {
                id,
                name,
                zoom: zoom.map(|v| v.clamp(0.0, 1.0)),
                focus: focus.map(|v| v.clamp(0.0, 1.0)),
                iris: iris.map(|v| v.clamp(0.0, 1.0)),
                gobo_slot,
                gobo_rotation: gobo_rotation.map(|v| v.clamp(-1.0, 1.0)),
                prism: prism.map(|v| v.clamp(0.0, 1.0)),
                prism_rotation: prism_rotation.map(|v| v.clamp(-1.0, 1.0)),
                frost: frost.map(|v| v.clamp(0.0, 1.0)),
            }),
        }
    }

    let palette_ids: HashSet<String> = color_palettes
        .iter()
        .map(|p| p.id.clone())
        .chain(dimmer_palettes.iter().map(|p| p.id.clone()))
        .chain(position_palettes.iter().map(|p| p.id.clone()))
        .chain(beam_palettes.iter().map(|p| p.id.clone()))
        .collect();

    let mut patch = Vec::with_capacity(parsed.patch.fixtures.len());
    for fx in parsed.patch.fixtures {
        let white_mode = match fx.calibration.white_mode.as_str() {
            "add" => WhiteMode::Add,
            "off" => WhiteMode::Off,
            _ => WhiteMode::Replace,
        };
        patch.push(FixtureInstance {
            id: fx.id,
            profile: fx.profile,
            mode: fx.mode,
            name: fx.name,
            universe: fx.universe,
            address: fx.address,
            channel_count: fx.channel_count.unwrap_or(1),
            grid_pos: GridPos {
                x: fx.grid_pos.x,
                y: fx.grid_pos.y,
                rotation: fx.grid_pos.rotation,
                scale_x: fx.grid_pos.scale_x,
                scale_y: fx.grid_pos.scale_y,
            },
            calibration: FixtureCalibration {
                gamma: fx.calibration.gamma,
                min_dimmer_dmx: fx.calibration.min_dimmer_dmx,
                max_dimmer_dmx: fx.calibration.max_dimmer_dmx,
                white_mode,
                white_gain: fx.calibration.white_gain,
            },
            role: fx.role.as_deref().and_then(FixtureRole::from_str_opt),
            stage_bounds: StageBounds {
                pan_invert: fx.stage_bounds.pan_invert,
                tilt_invert: fx.stage_bounds.tilt_invert,
                pan_tilt_swap: fx.stage_bounds.pan_tilt_swap,
                pan_min: fx.stage_bounds.pan_min,
                pan_max: fx.stage_bounds.pan_max,
                tilt_min: fx.stage_bounds.tilt_min,
                tilt_max: fx.stage_bounds.tilt_max,
            }
            .sanitized(),
        });
    }
    validate_patch_no_collisions(&patch)?;

    let mut groups = Vec::with_capacity(parsed.groups.groups.len());
    for g in parsed.groups.groups {
        groups.push(FixtureGroupDef {
            id: g.id,
            name: g.name,
            order: OrderRule::from_str(&g.order)?,
            targets: g.targets.into_iter().map(|t| t.target_ref).collect(),
        });
    }

    let mut fx_library = Vec::with_capacity(parsed.fx_library.blocks.len());
    let mut block_map: HashMap<String, Option<String>> = HashMap::new();
    for b in parsed.fx_library.blocks {
        let mut elements = Vec::with_capacity(b.elements.len());
        for el in b.elements {
            let conv = fx_from_xml(el)?;
            validate_fx_palette_ref(&conv, &palette_ids)?;
            elements.push(conv);
        }
        block_map.insert(b.id.clone(), b.target_group.clone());
        fx_library.push(FxBlockDef {
            id: b.id,
            name: b.name,
            target_group: b.target_group,
            duration_beats: b.duration_beats,
            duration_sec: b.duration_sec,
            loop_block: b.loop_block,
            elements,
        });
    }

    let mut scenes = Vec::with_capacity(parsed.scenes.scenes.len());
    for s in parsed.scenes.scenes {
        let refs: Vec<String> = s.block_refs.into_iter().map(|r| r.ref_id).collect();
        for ref_id in &refs {
            let block_target = block_map.get(ref_id).ok_or_else(|| {
                ShowError::Xml(format!(
                    "scene '{}' references unknown FxBlock '{}'",
                    s.id, ref_id
                ))
            })?;
            if s.target_group.is_none() && block_target.is_none() {
                return Err(ShowError::MissingTargetGroup(ref_id.clone()));
            }
        }
        let duration_unit = match s
            .duration_unit
            .as_deref()
            .map(str::trim)
            .map(|u| u.to_ascii_lowercase())
            .as_deref()
        {
            Some("seconds") | Some("sec") | Some("s") => DurationUnit::Seconds,
            _ => DurationUnit::Beats,
        };
        let priority = if ver_tuple < (1, 7) {
            migrate_legacy_priority(s.priority)
        } else {
            clamp_priority(s.priority)
        };
        scenes.push(SceneDef {
            id: s.id,
            name: s.name,
            bank: s.bank,
            target_group: s.target_group,
            priority,
            fade_in_sec: s.fade_in_sec,
            fade_out_sec: s.fade_out_sec,
            duration_value: s.duration_value.max(0.05),
            duration_unit,
            block_refs: refs,
            timeline_ref: s.timeline_ref,
            flash_mode: s.flash_mode,
        });
    }

    let mut timelines = Vec::with_capacity(parsed.timelines.timelines.len());
    for tl in parsed.timelines.timelines {
        let mut tracks = Vec::with_capacity(tl.tracks.len());
        for tr in tl.tracks {
            let mut clips = Vec::with_capacity(tr.clips.len());
            for c in tr.clips {
                if let Some(ref_id) = &c.ref_block {
                    let block_target = block_map.get(ref_id).ok_or_else(|| {
                        ShowError::Xml(format!(
                            "clip in track '{}' references unknown FxBlock '{}'",
                            tr.id, ref_id
                        ))
                    })?;
                    if tr.target_group.is_none() && block_target.is_none() {
                        return Err(ShowError::MissingTargetGroup(ref_id.clone()));
                    }
                }
                let mut inline_fx = Vec::new();
                let mut automation_curves = Vec::new();
                for el in c.elements {
                    match el {
                        FxElementXml::AutomationCurve { target, keyframes } => {
                            let parsed_target = match target.trim().to_ascii_lowercase().as_str() {
                                "dimmer" | "opacity" => AutomationTarget::Dimmer,
                                _ => AutomationTarget::Speed,
                            };
                            let mut parsed_kfs: Vec<AutomationKeyframeDef> = keyframes
                                .into_iter()
                                .map(|kf| {
                                    let interp = match kf
                                        .interpolation
                                        .as_deref()
                                        .map(str::trim)
                                        .map(|s| s.to_ascii_lowercase())
                                        .as_deref()
                                    {
                                        Some("ease_in") => KeyframeInterpolation::EaseIn,
                                        Some("ease_out") => KeyframeInterpolation::EaseOut,
                                        Some("ease_in_out") => KeyframeInterpolation::EaseInOut,
                                        Some("bezier") => KeyframeInterpolation::Bezier,
                                        _ => KeyframeInterpolation::Linear,
                                    };
                                    let out_handle = match (kf.out_x, kf.out_y) {
                                        (Some(x), Some(y)) => Some([x, y]),
                                        _ => None,
                                    };
                                    let in_handle = match (kf.in_x, kf.in_y) {
                                        (Some(x), Some(y)) => Some([x, y]),
                                        _ => None,
                                    };
                                    AutomationKeyframeDef {
                                        time_sec: kf.time_sec.max(0.0),
                                        value: kf.value,
                                        interpolation: interp,
                                        out_handle,
                                        in_handle,
                                    }
                                })
                                .collect();
                            parsed_kfs.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
                            if !parsed_kfs.is_empty() {
                                automation_curves.push(AutomationCurveDef {
                                    target: parsed_target,
                                    keyframes: parsed_kfs,
                                });
                            }
                        }
                        other => {
                            let conv = fx_from_xml(other)?;
                            validate_fx_palette_ref(&conv, &palette_ids)?;
                            inline_fx.push(conv);
                        }
                    }
                }
                if c.ref_scene.is_none()
                    && c.ref_block.is_none()
                    && tr.target_group.is_none()
                    && !inline_fx.is_empty()
                {
                    return Err(ShowError::MissingTargetGroup(tr.id.clone()));
                }
                clips.push(ClipDef {
                    ref_scene: c.ref_scene,
                    ref_block: c.ref_block,
                    palette_override: c.palette_override,
                    start_sec: c.start_sec,
                    duration_sec: c.duration_sec,
                    fade_in_sec: c.fade_in_sec,
                    fade_out_sec: c.fade_out_sec,
                    transition_in_sec: c.transition_in_sec.max(0.0),
                    inline_fx,
                    audio_file: c.audio_file,
                    time_stretch: c.time_stretch,
                    source_duration_sec: c.source_duration_sec,
                    automation_curves,
                });
            }
            let inferred_type = match tr.track_type.as_deref() {
                Some("music") => TrackType::Music,
                Some("effect") => TrackType::Effect,
                Some("color") => TrackType::Color,
                Some("untyped") => TrackType::Untyped,
                _ => {
                    if clips.iter().any(|c| c.audio_file.is_some()) {
                        TrackType::Music
                    } else if !clips.is_empty() {
                        TrackType::Effect
                    } else {
                        TrackType::Untyped
                    }
                }
            };
            tracks.push(TrackDef {
                id: tr.id,
                name: tr.name,
                track_type: inferred_type,
                target_group: tr.target_group,
                height_px: tr.height_px.map(|h| h.clamp(56, 196)),
                clips,
            });
        }

        timelines.push(TimelineDef {
            id: tl.id,
            name: tl.name,
            duration_sec: tl.duration_sec,
            grid_offset_sec: tl.grid_offset_sec,
            tempo_map: tl
                .tempo_map
                .tempos
                .into_iter()
                .map(|t| TempoPointDef {
                    at_sec: t.at_sec,
                    bpm: t.bpm,
                })
                .collect(),
            audio_track: tl.audio_track.map(|a| AudioTrackDef {
                file: a.file,
                abs_fallback: a.abs_fallback,
                sha256: a.sha256,
                offset_sec: a.offset_sec,
                transient_sensitivity: a.transient_sensitivity,
            }),
            loop_timeline: tl.loop_timeline,
            loop_region_enabled: tl.loop_region_enabled,
            loop_in_sec: tl.loop_in_sec,
            loop_out_sec: tl.loop_out_sec,
            markers: {
                let mut ms: Vec<TimelineMarkerDef> = tl
                    .markers
                    .markers
                    .into_iter()
                    .map(|m| TimelineMarkerDef {
                        id: m.id,
                        time_sec: m.time_sec.max(0.0),
                        label: m.label,
                        color: m.color,
                    })
                    .collect();
                ms.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
                ms
            },
            auto_zones: tl
                .auto_timeline
                .as_ref()
                .map(|at| {
                    at.zones
                        .iter()
                        .map(|z| AutoZoneDef {
                            id: z.id.clone(),
                            start_sec: z.start_sec.max(0.0),
                            end_sec: z.end_sec.max(z.start_sec.max(0.0)),
                            section: SectionKind::parse_lossy(&z.section),
                            detected_tier: EnergyTier::parse_lossy(&z.detected_tier),
                            tier_override: z
                                .tier_override
                                .as_deref()
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(EnergyTier::parse_lossy),
                            user_edited: z.user_edited,
                        })
                        .collect()
                })
                .unwrap_or_default(),
            auto_settings: tl.auto_timeline.map(|at| {
                let defaults = AutoTimelineSettingsDef::default();
                let excluded_tiers: Vec<EnergyTier> = at
                    .excluded_tiers
                    .as_deref()
                    .map(|raw| {
                        raw.split(',')
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(EnergyTier::parse_lossy)
                            .collect()
                    })
                    .unwrap_or_default();
                AutoTimelineSettingsDef {
                    profile_id: at.profile_id,
                    seed: at.seed.unwrap_or(defaults.seed),
                    excluded_tiers,
                    scope: at
                        .scope
                        .as_deref()
                        .map(AutoScope::parse_lossy)
                        .unwrap_or(defaults.scope),
                    track_mode: at
                        .track_mode
                        .as_deref()
                        .map(AutoTrackMode::parse_lossy)
                        .unwrap_or(defaults.track_mode),
                    beats_per_bar: at.beats_per_bar.unwrap_or(defaults.beats_per_bar),
                    phrase_bars: at.phrase_bars.unwrap_or(defaults.phrase_bars),
                    color_underlay: at.color_underlay.unwrap_or(defaults.color_underlay),
                    role_split: at.role_split.unwrap_or(defaults.role_split),
                    generate_markers: at.markers.unwrap_or(defaults.generate_markers),
                    automation_curves: at.curves.unwrap_or(defaults.automation_curves),
                    accents_enabled: at.accents.unwrap_or(defaults.accents_enabled),
                    accent_density: at.accent_density.unwrap_or(defaults.accent_density),
                    snare_accents: at.snare_accents.unwrap_or(defaults.snare_accents),
                    drop_hits: at.drop_hits.unwrap_or(defaults.drop_hits),
                    vocabulary: at
                        .vocabulary
                        .as_deref()
                        .map(SectionVocabulary::parse_lossy)
                        .unwrap_or(defaults.vocabulary),
                }
                .sanitized()
            }),
            tracks,
        });
    }

    let mut bank_colors = BTreeMap::new();
    for entry in parsed.bank_colors.entries {
        let bank = entry.bank.trim();
        let color = entry.color.trim();
        if !bank.is_empty() && !color.is_empty() {
            bank_colors.insert(bank.to_string(), color.to_string());
        }
    }

    let mut bank_energy_tiers = BTreeMap::new();
    for entry in parsed.bank_energy_tiers.entries {
        let bank = entry.bank.trim();
        let tier_raw = entry.tier.trim();
        if !bank.is_empty() && !tier_raw.is_empty() {
            bank_energy_tiers.insert(bank.to_string(), EnergyTier::parse_lossy(tier_raw));
        }
    }

    let mut autopilot_color_banks = Vec::new();
    for entry in parsed.autopilot_color_banks.entries {
        let name = entry.name.trim();
        if !name.is_empty() && !autopilot_color_banks.iter().any(|b| b == name) {
            autopilot_color_banks.push(name.to_string());
        }
    }

    let mut key_bindings = BTreeMap::new();
    for entry in parsed.key_bindings.entries {
        let target = entry.target.trim();
        let key = entry.key.trim();
        if !target.is_empty() && !key.is_empty() {
            key_bindings.insert(target.to_string(), key.to_string());
        }
    }

    let mut group_mixer_strips = BTreeMap::new();
    for entry in parsed.group_mixer_strips.entries {
        let group = entry.group.trim();
        if !group.is_empty() {
            group_mixer_strips.insert(
                group.to_string(),
                GroupMixerStripDef {
                    dimmer: entry.dimmer.clamp(0.0, 1.0),
                    hue_shift_deg: entry.hue_shift_deg,
                    saturation: entry.saturation.clamp(0.0, 2.0),
                    strobe_enabled: entry.strobe_enabled,
                    strobe_hz: entry.strobe_hz.clamp(0.5, 25.0),
                    mode: entry.mode,
                },
            );
        }
    }

    let mut embedded_fixtures = BTreeMap::new();
    for entry in parsed.embedded_fixtures.entries {
        let id = entry.id.trim();
        let raw_json = entry.raw_json.trim();
        if !id.is_empty() && !raw_json.is_empty() {
            embedded_fixtures.insert(id.to_string(), raw_json.to_string());
        }
    }

    let mut midi_mappings = Vec::new();
    for entry in parsed.midi_mappings.entries {
        let kind = match entry.kind.trim().to_ascii_lowercase().as_str() {
            "control_change" | "cc" => MidiMessageKind::ControlChange,
            _ => MidiMessageKind::Note,
        };
        let target = match entry.target_type.trim().to_ascii_lowercase().as_str() {
            "grand_master" => Some(MidiTarget::GrandMaster),
            "blackout" => Some(MidiTarget::Blackout),
            "tap_tempo" => Some(MidiTarget::TapTempo),
            "flash_strobe" => Some(MidiTarget::FlashStrobe),
            "speed_multiplier" => Some(MidiTarget::SpeedMultiplier {
                multiplier: entry.multiplier.unwrap_or(1.0).clamp(0.0, 8.0),
            }),
            "speed_freeze" => Some(MidiTarget::SpeedFreeze),
            "group_dimmer" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|group_id| MidiTarget::GroupDimmer { group_id }),
            "scene_trigger" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|scene_id| MidiTarget::SceneTrigger { scene_id }),
            "autopilot_toggle" => Some(MidiTarget::AutoPilotToggle),
            "autopilot_lock_tier" => Some(MidiTarget::AutoPilotLockTier),
            "autopilot_next_scene" => Some(MidiTarget::AutoPilotNextScene),
            "autopilot_next_color" => Some(MidiTarget::AutoPilotNextColor),
            "midi_bank_prev" => Some(MidiTarget::MidiBankPrev),
            "midi_bank_next" => Some(MidiTarget::MidiBankNext),
            "midi_bank_select" => entry
                .target_ref
                .as_deref()
                .and_then(|s| s.trim().parse::<u8>().ok())
                .map(|bank| MidiTarget::MidiBankSelect {
                    bank: bank.min(MAX_MIDI_BANKS - 1),
                }),
            "hazer_arm" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|lane_id| MidiTarget::HazerArm { lane_id }),
            "hazer_burst" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|lane_id| MidiTarget::HazerBurst { lane_id }),
            "hazer_level" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|lane_id| MidiTarget::HazerLevel { lane_id }),
            "live_fader" => entry
                .target_ref
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(|fader_id| MidiTarget::LiveFader { fader_id }),
            "cue_go" => Some(MidiTarget::CueGo),
            "cue_back" => Some(MidiTarget::CueBack),
            _ => None,
        };
        if let Some(target) = target {
            midi_mappings.push(MidiBindingDef {
                id: if entry.id.trim().is_empty() {
                    format!("midi_{}", midi_mappings.len() + 1)
                } else {
                    entry.id.trim().to_string()
                },
                channel: entry.channel,
                kind,
                number: entry.number & 0x7F,
                target,
                bank: entry.bank.map(|bk| bk.min(MAX_MIDI_BANKS - 1)),
                feedback_enabled: entry.feedback_enabled,
                feedback_on_value: entry.feedback_on_value & 0x7F,
                feedback_off_value: entry.feedback_off_value & 0x7F,
                feedback_idle_value: entry.feedback_idle_value.map(|v| v & 0x7F),
                feedback_channel: entry.feedback_channel.map(|ch| ch & 0x0F),
            });
        }
    }

    let split_csv = |opt: Option<String>| -> Vec<String> {
        opt.unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect()
    };
    let mut energy_profiles = Vec::new();
    for entry in parsed.energy_profiles.entries {
        let id = if entry.id.trim().is_empty() {
            format!("ep_{}", energy_profiles.len() + 1)
        } else {
            entry.id.trim().to_string()
        };
        let name = if entry.name.trim().is_empty() {
            format!("Profile {}", energy_profiles.len() + 1)
        } else {
            entry.name.trim().to_string()
        };
        let mut prof = EnergyProfileDef::new_default(id, name);
        if let Some(tb) = entry.target_bank.filter(|s| !s.trim().is_empty()) {
            prof.target_bank = tb;
        }
        if let Some(v) = entry.silence_threshold {
            prof.silence_threshold = v;
        }
        if let Some(v) = entry.low_to_med_threshold {
            prof.low_to_med_threshold = v;
        }
        if let Some(v) = entry.med_to_high_threshold {
            prof.med_to_high_threshold = v;
        }
        if let Some(v) = entry.hysteresis {
            prof.hysteresis = v;
        }
        if let Some(v) = entry.attack_sec {
            prof.attack_sec = v;
        }
        if let Some(v) = entry.release_sec {
            prof.release_sec = v;
        }
        if let Some(v) = entry.agc_window_sec {
            prof.agc_window_sec = v;
        }
        if let Some(v) = entry.palette_fade_sec {
            prof.palette_fade_sec = v;
        }
        if let Some(v) = entry.fallback_bpm {
            prof.fallback_bpm = v;
        }
        if let Some(v) = entry.style_adaptation {
            prof.style_adaptation = v.clamp(0.0, 1.0);
        }
        prof.preserve_color_scene_ids = split_csv(entry.preserve_color_scene_ids);
        for t in entry.tiers {
            let tier = EnergyTier::parse_lossy(&t.name);
            let rule = EnergyTierRuleDef {
                scene_ids: split_csv(t.scene_ids),
                palette_ids: split_csv(t.palette_ids),
                keep_baked_scene_colors: t.keep_baked_scene_colors,
                effect_rotate_beats: t.effect_rotate_beats.max(0.0),
                color_rotate_beats: t.color_rotate_beats.max(0.0),
                effect_rotate_auto: t.effect_rotate_auto,
                color_rotate_auto: t.color_rotate_auto,
                speed_multiplier: t.speed_multiplier,
                transition_fade_sec: t.transition_fade_sec,
                kick_flash_enabled: t.kick_flash_enabled,
                kick_flash_divider: t.kick_flash_divider.unwrap_or(4).clamp(1, 32),
                dimmer_ceiling: t.dimmer_ceiling,
            };
            match tier {
                EnergyTier::Silence => prof.silence = rule,
                EnergyTier::Low => prof.low = rule,
                EnergyTier::Medium => prof.medium = rule,
                EnergyTier::High => prof.high = rule,
            }
        }
        energy_profiles.push(prof);
    }

    Ok(ShowState {
        version: if read_only_newer {
            raw_version
        } else {
            CURRENT_SHOW_SCHEMA_VERSION.to_string()
        },
        name: parsed.name,
        bpm: parsed.bpm,
        read_only_newer_version: read_only_newer,
        network_outputs: NetworkOutputsConfig {
            frame_rate_hz: parsed.network_outputs.frame_rate_hz,
            adapter: parsed.network_outputs.adapter,
            subnet: parsed.network_outputs.subnet,
            offline_fallback: parsed.network_outputs.offline_fallback,
            artsync: parsed.network_outputs.artsync,
            universes,
        },
        color_palettes,
        dimmer_palettes,
        position_palettes,
        beam_palettes,
        patch,
        groups,
        fx_library,
        scenes,
        timelines,
        bank_colors,
        bank_energy_tiers,
        autopilot_color_banks,
        key_bindings,
        group_mixer_strips,
        embedded_fixtures,
        midi_mappings,
        energy_profiles,
        hazer_lanes: parsed
            .hazer_lanes
            .entries
            .into_iter()
            .filter(|h| h.universe >= 1 && (1..=512).contains(&h.output_channel))
            .map(|h| HazerLaneDef {
                id: h.id.trim().to_string(),
                name: h.name.trim().to_string(),
                universe: h.universe,
                output_channel: h.output_channel,
                fan_channel: h.fan_channel.filter(|c| (1..=512).contains(c)),
                max_output_dmx: h.max_output_dmx,
                max_burst_sec: h.max_burst_sec.clamp(1.0, 60.0),
                cooldown_sec: h.cooldown_sec.clamp(0.0, 120.0),
                fixture_id: h
                    .fixture_id
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty()),
            })
            .collect(),
        live_faders: parsed
            .live_faders
            .entries
            .into_iter()
            .filter_map(|f| {
                let id = f.id.trim().to_string();
                let name = f.name.trim().to_string();
                if id.is_empty() || name.is_empty() {
                    return None;
                }
                let source = match f.kind.trim().to_ascii_lowercase().as_str() {
                    "raw_dmx" => {
                        let channels: Vec<DmxChannelRef> = f
                            .channels
                            .unwrap_or_default()
                            .split(',')
                            .filter_map(|tok| {
                                let t = tok.trim().trim_start_matches(['U', 'u']);
                                let (u_str, c_str) = t.split_once(':')?;
                                let c_clean = c_str
                                    .trim()
                                    .trim_start_matches("CH")
                                    .trim_start_matches("ch");
                                let universe = u_str.trim().parse::<u16>().ok()?;
                                let channel = c_clean.parse::<u16>().ok()?;
                                (universe >= 1 && (1..=512).contains(&channel))
                                    .then_some(DmxChannelRef { universe, channel })
                            })
                            .collect();
                        if channels.is_empty() {
                            return None;
                        }
                        let merge_mode = match f
                            .merge_mode
                            .as_deref()
                            .map(str::trim)
                            .map(str::to_ascii_lowercase)
                            .as_deref()
                        {
                            Some("ltp") => RawDmxMergeMode::Ltp,
                            _ => RawDmxMergeMode::Htp,
                        };
                        LiveFaderSource::RawDmx {
                            channels,
                            merge_mode,
                        }
                    }
                    "scene_intensity" => {
                        let scene_id = f.scene_id?.trim().to_string();
                        if scene_id.is_empty() {
                            return None;
                        }
                        LiveFaderSource::SceneIntensity { scene_id }
                    }
                    "group_dimmer" => {
                        let group_id = f.group_id?.trim().to_string();
                        if group_id.is_empty() {
                            return None;
                        }
                        LiveFaderSource::GroupDimmer { group_id }
                    }
                    _ => return None,
                };
                Some(LiveFaderDef {
                    id,
                    name,
                    source,
                    priority: clamp_priority(f.priority),
                    color: f
                        .color
                        .map(|c| c.trim().to_string())
                        .filter(|c| !c.is_empty()),
                })
            })
            .collect(),
        color_lists: parsed
            .live_color_mix
            .as_ref()
            .map(|cm| {
                cm.color_lists
                    .iter()
                    .filter_map(|list| {
                        let id = list.id.trim().to_string();
                        let name = list.name.trim().to_string();
                        if id.is_empty() || name.is_empty() {
                            return None;
                        }
                        let swatches = list
                            .swatches
                            .iter()
                            .filter_map(|sw| {
                                let hex = sw.hex.trim().to_uppercase();
                                if hex.is_empty() {
                                    return None;
                                }
                                let sname = if sw.name.trim().is_empty() {
                                    hex.clone()
                                } else {
                                    sw.name.trim().to_string()
                                };
                                Some(LiveColorSwatchDef { name: sname, hex })
                            })
                            .collect();
                        Some(LiveColorListDef { id, name, swatches })
                    })
                    .collect()
            })
            .unwrap_or_default(),
        live_main_color: parsed
            .live_color_mix
            .as_ref()
            .and_then(|cm| cm.main_color.as_deref())
            .map(|s| s.trim().to_uppercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(default_live_main_color),
        live_accent_color: parsed
            .live_color_mix
            .as_ref()
            .and_then(|cm| cm.accent_color.as_deref())
            .map(|s| s.trim().to_uppercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(default_live_accent_color),
        active_color_list_id: parsed
            .live_color_mix
            .as_ref()
            .and_then(|cm| cm.active_list_id.as_deref())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        live_tabs: parsed
            .live_tabs
            .entries
            .into_iter()
            .filter_map(|t| {
                let id = t.id.trim().to_string();
                let name = t.name.trim().to_string();
                if id.is_empty() || name.is_empty() {
                    return None;
                }
                let sections = t
                    .sections
                    .into_iter()
                    .filter_map(|s| {
                        let sid = s.id.trim().to_string();
                        let sname = s.name.trim().to_string();
                        if sid.is_empty() || sname.is_empty() {
                            return None;
                        }
                        Some(LiveTabSectionDef {
                            id: sid,
                            name: sname,
                            color: s
                                .color
                                .map(|c| c.trim().to_string())
                                .filter(|c| !c.is_empty()),
                        })
                    })
                    .collect();
                let items = t
                    .items
                    .into_iter()
                    .filter_map(|it| {
                        let iid = it.id.trim().to_string();
                        if iid.is_empty() {
                            return None;
                        }
                        let kind = match it
                            .kind
                            .as_deref()
                            .map(|s| s.trim().to_ascii_lowercase())
                            .as_deref()
                        {
                            Some("label") => LiveTabItemKind::Label,
                            Some("fader") => LiveTabItemKind::Fader,
                            _ => LiveTabItemKind::Scene,
                        };
                        let scene_id = it.scene_id.trim().to_string();
                        let fader_id = it
                            .fader_id
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty());
                        match kind {
                            LiveTabItemKind::Scene if scene_id.is_empty() => return None,
                            LiveTabItemKind::Fader if fader_id.is_none() => return None,
                            _ => {}
                        }
                        let trigger_mode = match it
                            .trigger_mode
                            .as_deref()
                            .map(|s| s.trim().to_ascii_lowercase())
                            .as_deref()
                        {
                            Some("latch") => LiveTabTriggerMode::Latch,
                            Some("flash") => LiveTabTriggerMode::Flash,
                            _ => LiveTabTriggerMode::Inherit,
                        };
                        let font_size = it
                            .font_size
                            .as_deref()
                            .map(|s| s.trim().to_ascii_lowercase())
                            .and_then(|s| match s.as_str() {
                                "sm" => Some(LiveLabelFontSize::Sm),
                                "md" => Some(LiveLabelFontSize::Md),
                                "lg" => Some(LiveLabelFontSize::Lg),
                                _ => None,
                            });
                        let align = it
                            .align
                            .as_deref()
                            .map(|s| s.trim().to_ascii_lowercase())
                            .and_then(|s| match s.as_str() {
                                "left" => Some(LiveLabelAlign::Left),
                                "center" => Some(LiveLabelAlign::Center),
                                "right" => Some(LiveLabelAlign::Right),
                                _ => None,
                            });
                        Some(LiveTabItemDef {
                            id: iid,
                            kind,
                            scene_id,
                            fader_id,
                            label: it
                                .label
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty()),
                            color: it
                                .color
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty()),
                            bg_color: it
                                .bg_color
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty()),
                            font_size,
                            align,
                            trigger_mode,
                            hotkey: it
                                .hotkey
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty()),
                            section_id: it
                                .section_id
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty()),
                            col: it.col,
                            row: it.row,
                            col_span: it.col_span.filter(|&v| v > 0),
                            row_span: it.row_span.filter(|&v| v > 0),
                        })
                    })
                    .collect();
                Some(LiveTabDef {
                    id,
                    name,
                    color: t
                        .color
                        .map(|c| c.trim().to_string())
                        .filter(|c| !c.is_empty()),
                    auto_append_scenes: t.auto_append_scenes,
                    sections,
                    items,
                })
            })
            .collect(),
    })
}

fn validate_fx_palette_ref(
    el: &FxElementDef,
    palette_ids: &HashSet<String>,
) -> Result<(), ShowError> {
    let pref = match el {
        FxElementDef::StaticTrait { palette_ref, .. }
        | FxElementDef::Curve1D { palette_ref, .. }
        | FxElementDef::StepChase { palette_ref, .. }
        | FxElementDef::SpatialShader2D { palette_ref, .. }
        | FxElementDef::Motion2D { palette_ref, .. }
        | FxElementDef::AudioMeter { palette_ref, .. } => palette_ref.as_deref(),
        FxElementDef::SceneSequence { .. } | FxElementDef::Strobe { .. } => None,
        FxElementDef::StepPhaser { steps, .. } => {
            for step in steps {
                if let Some(id) = step.position_palette_ref.as_deref() {
                    if !palette_ids.contains(id) {
                        return Err(ShowError::Xml(format!(
                            "StepPhaser step references unknown position palette '{id}'"
                        )));
                    }
                }
            }
            None
        }
        FxElementDef::SceneStack {
            inline_overrides, ..
        } => {
            for sub in inline_overrides {
                validate_fx_palette_ref(sub, palette_ids)?;
            }
            None
        }
    };
    if let Some(id) = pref {
        if !palette_ids.contains(id) {
            return Err(ShowError::Xml(format!(
                "FX element references unknown palette '{id}'"
            )));
        }
    }
    Ok(())
}

// =========================================================================
// Audio Relinking & SHA-256 Verification
// =========================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AudioRelinkStatus {
    Matched(PathBuf),
    HashMismatch {
        path: PathBuf,
        expected: String,
        actual: String,
    },
    Missing,
}

pub fn compute_file_sha256_hex(path: &Path) -> Result<String, ShowError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

pub fn resolve_audio_track_path(show_dir: &Path, track: &AudioTrackDef) -> AudioRelinkStatus {
    let rel = show_dir.join(&track.file);
    let candidate = if rel.exists() {
        Some(rel)
    } else if let Some(abs) = &track.abs_fallback {
        let abs_path = PathBuf::from(abs);
        if abs_path.exists() {
            Some(abs_path)
        } else {
            None
        }
    } else {
        None
    };

    let Some(path) = candidate else {
        return AudioRelinkStatus::Missing;
    };

    if let Some(expected) = &track.sha256 {
        if let Ok(actual) = compute_file_sha256_hex(&path) {
            if &actual != expected {
                return AudioRelinkStatus::HashMismatch {
                    path,
                    expected: expected.clone(),
                    actual,
                };
            }
        }
    }

    AudioRelinkStatus::Matched(path)
}
