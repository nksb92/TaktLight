use quick_xml::se::Serializer;
use serde::Serialize;

use crate::audio::autopilot::EnergyTierRuleDef;
use crate::audio::energy::EnergyTier;
use crate::midi::{MidiMessageKind, MidiTarget, MAX_MIDI_BANKS};
use crate::protocol::usb_dmx::UsbDmxProfile;
use crate::state::plan::{ArtNetOutputMode, ProtocolKind, SacnOutputMode};

use super::super::auto_timeline_def::{AutoTimelineSettingsDef, SectionVocabulary};
use super::super::patch::WhiteMode;
use super::super::ShowError;
use super::fx_codec::fx_to_xml;
use super::schema_fx::*;
use super::schema_show::*;
use super::types::*;

pub fn serialize_show_xml(show: &ShowState) -> Result<String, ShowError> {
    if show.read_only_newer_version {
        return Err(ShowError::ReadOnlyNewerSchema(show.version.clone()));
    }

    let universes_xml: Vec<UniverseXml> = show
        .network_outputs
        .universes
        .iter()
        .map(|u| match &u.protocol {
            ProtocolKind::ArtNet {
                mode,
                net,
                subnet,
                uni,
            } => {
                let (mode_str, target_ip) = match mode {
                    ArtNetOutputMode::Broadcast => ("broadcast".to_string(), None),
                    ArtNetOutputMode::Unicast { target_ip } => {
                        ("unicast".to_string(), Some(target_ip.to_string()))
                    }
                };
                UniverseXml {
                    id: u.id,
                    protocol: "artnet".to_string(),
                    mode: mode_str,
                    target_ip,
                    net: Some(*net),
                    subnet: Some(*subnet),
                    uni: Some(*uni),
                    sacn_universe: None,
                    priority: None,
                    usb_serial: None,
                    usb_port: None,
                    usb_output: None,
                }
            }
            ProtocolKind::Sacn {
                mode,
                sacn_universe,
                priority,
            } => {
                let (mode_str, target_ip) = match mode {
                    SacnOutputMode::Multicast => ("multicast".to_string(), None),
                    SacnOutputMode::Unicast { target_ip } => {
                        ("unicast".to_string(), Some(target_ip.to_string()))
                    }
                };
                UniverseXml {
                    id: u.id,
                    protocol: "sacn".to_string(),
                    mode: mode_str,
                    target_ip,
                    net: None,
                    subnet: None,
                    uni: None,
                    sacn_universe: Some(*sacn_universe),
                    priority: Some(*priority),
                    usb_serial: None,
                    usb_port: None,
                    usb_output: None,
                }
            }
            ProtocolKind::UsbDmx {
                profile,
                device_serial,
                port_name,
                port_index,
            } => {
                let mode_str = match profile {
                    UsbDmxProfile::EnttecPro => "enttec_pro".to_string(),
                    UsbDmxProfile::OpenDmx => "open_dmx".to_string(),
                };
                UniverseXml {
                    id: u.id,
                    protocol: "usb_dmx".to_string(),
                    mode: mode_str,
                    target_ip: None,
                    net: None,
                    subnet: None,
                    uni: None,
                    sacn_universe: None,
                    priority: None,
                    usb_serial: device_serial.clone().filter(|s| !s.trim().is_empty()),
                    usb_port: port_name.clone().filter(|s| !s.trim().is_empty()),
                    usb_output: if *port_index == 2 { Some(2) } else { None },
                }
            }
        })
        .collect();

    let mut palette_items = Vec::new();
    for cp in &show.color_palettes {
        palette_items.push(PaletteItemXml::ColorPalette {
            id: cp.id.clone(),
            name: cp.name.clone(),
            hex_start: cp.hex_start.clone(),
            hex_end: cp.hex_end.clone(),
            colors: if cp.colors.len() >= 2 {
                Some(cp.colors.join(","))
            } else {
                None
            },
        });
    }
    for dp in &show.dimmer_palettes {
        palette_items.push(PaletteItemXml::DimmerPalette {
            id: dp.id.clone(),
            name: dp.name.clone(),
            value_start: dp.value_start,
            value_end: dp.value_end,
        });
    }
    for pp in &show.position_palettes {
        let pan_fan = pp.pan_fan.clamp(-1.0, 1.0);
        let tilt_fan = pp.tilt_fan.clamp(-1.0, 1.0);
        let fixture_overrides = pp
            .fixture_overrides
            .iter()
            .filter(|(fid, _)| !fid.trim().is_empty())
            .map(|(fid, ov)| PositionFixtureOverrideXml {
                fixture_id: fid.trim().to_string(),
                pan: ov.pan.clamp(0.0, 1.0),
                tilt: ov.tilt.clamp(0.0, 1.0),
            })
            .collect();
        palette_items.push(PaletteItemXml::PositionPalette {
            id: pp.id.clone(),
            name: pp.name.clone(),
            pan: pp.pan.clamp(0.0, 1.0),
            tilt: pp.tilt.clamp(0.0, 1.0),
            pan_fan: (pan_fan.abs() > 1e-6).then_some(pan_fan),
            tilt_fan: (tilt_fan.abs() > 1e-6).then_some(tilt_fan),
            fixture_overrides,
        });
    }
    for bp in &show.beam_palettes {
        palette_items.push(PaletteItemXml::BeamPalette {
            id: bp.id.clone(),
            name: bp.name.clone(),
            zoom: bp.zoom.map(|v| v.clamp(0.0, 1.0)),
            focus: bp.focus.map(|v| v.clamp(0.0, 1.0)),
            iris: bp.iris.map(|v| v.clamp(0.0, 1.0)),
            gobo_slot: bp.gobo_slot,
            gobo_rotation: bp.gobo_rotation.map(|v| v.clamp(-1.0, 1.0)),
            prism: bp.prism.map(|v| v.clamp(0.0, 1.0)),
            prism_rotation: bp.prism_rotation.map(|v| v.clamp(-1.0, 1.0)),
            frost: bp.frost.map(|v| v.clamp(0.0, 1.0)),
        });
    }

    let fixtures_xml: Vec<FixtureInstanceXml> = show
        .patch
        .iter()
        .map(|fx| {
            let sb = fx.stage_bounds.sanitized();
            FixtureInstanceXml {
                id: fx.id.clone(),
                profile: fx.profile.clone(),
                mode: fx.mode.clone(),
                name: fx.name.clone(),
                universe: fx.universe,
                address: fx.address,
                channel_count: Some(fx.channel_count),
                role: fx.role.map(|r| r.as_str().to_string()),
                grid_pos: GridPosXml {
                    x: fx.grid_pos.x,
                    y: fx.grid_pos.y,
                    rotation: fx.grid_pos.rotation,
                    scale_x: fx.grid_pos.scale_x,
                    scale_y: fx.grid_pos.scale_y,
                },
                calibration: CalibrationXml {
                    gamma: fx.calibration.gamma,
                    min_dimmer_dmx: fx.calibration.min_dimmer_dmx,
                    max_dimmer_dmx: fx.calibration.max_dimmer_dmx,
                    white_mode: match fx.calibration.white_mode {
                        WhiteMode::Replace => "replace".to_string(),
                        WhiteMode::Add => "add".to_string(),
                        WhiteMode::Off => "off".to_string(),
                    },
                    white_gain: fx.calibration.white_gain,
                },
                stage_bounds: StageBoundsXml {
                    pan_invert: sb.pan_invert,
                    tilt_invert: sb.tilt_invert,
                    pan_tilt_swap: sb.pan_tilt_swap,
                    pan_min: sb.pan_min,
                    pan_max: sb.pan_max,
                    tilt_min: sb.tilt_min,
                    tilt_max: sb.tilt_max,
                },
            }
        })
        .collect();

    let groups_xml: Vec<GroupXml> = show
        .groups
        .iter()
        .map(|g| GroupXml {
            id: g.id.clone(),
            name: g.name.clone(),
            order: g.order.to_string(),
            targets: g
                .targets
                .iter()
                .map(|t| TargetXml {
                    target_ref: t.clone(),
                })
                .collect(),
        })
        .collect();

    let fx_blocks_xml: Vec<FxBlockXml> = show
        .fx_library
        .iter()
        .map(|b| FxBlockXml {
            id: b.id.clone(),
            name: b.name.clone(),
            target_group: b.target_group.clone(),
            duration_beats: b.duration_beats,
            duration_sec: b.duration_sec,
            loop_block: b.loop_block,
            elements: b.elements.iter().map(fx_to_xml).collect(),
        })
        .collect();

    let scenes_xml: Vec<SceneXml> = show
        .scenes
        .iter()
        .map(|s| SceneXml {
            id: s.id.clone(),
            name: s.name.clone(),
            bank: s.bank.clone(),
            target_group: s.target_group.clone(),
            priority: clamp_priority(s.priority),
            fade_in_sec: s.fade_in_sec,
            fade_out_sec: s.fade_out_sec,
            duration_value: s.duration_value,
            duration_unit: Some(match s.duration_unit {
                DurationUnit::Beats => "beats".to_string(),
                DurationUnit::Seconds => "seconds".to_string(),
            }),
            timeline_ref: s.timeline_ref.clone(),
            flash_mode: s.flash_mode,
            block_refs: s
                .block_refs
                .iter()
                .map(|r| BlockRefXml { ref_id: r.clone() })
                .collect(),
        })
        .collect();

    let timelines_xml: Vec<TimelineXml> = show
        .timelines
        .iter()
        .map(|tl| TimelineXml {
            id: tl.id.clone(),
            name: tl.name.clone(),
            duration_sec: tl.duration_sec,
            grid_offset_sec: tl.grid_offset_sec,
            loop_timeline: tl.loop_timeline,
            loop_region_enabled: tl.loop_region_enabled,
            loop_in_sec: tl.loop_in_sec,
            loop_out_sec: tl.loop_out_sec,
            tempo_map: TempoMapXml {
                tempos: tl
                    .tempo_map
                    .iter()
                    .map(|t| TempoXml {
                        at_sec: t.at_sec,
                        bpm: t.bpm,
                    })
                    .collect(),
            },
            audio_track: tl.audio_track.as_ref().map(|a| AudioTrackXml {
                file: a.file.clone(),
                abs_fallback: a.abs_fallback.clone(),
                sha256: a.sha256.clone(),
                offset_sec: a.offset_sec,
                transient_sensitivity: a.transient_sensitivity,
            }),
            auto_timeline: if tl.auto_settings.is_some() || !tl.auto_zones.is_empty() {
                let s = tl
                    .auto_settings
                    .as_ref()
                    .map(AutoTimelineSettingsDef::sanitized)
                    .unwrap_or_default();
                let excluded = if s.excluded_tiers.is_empty() {
                    None
                } else {
                    Some(
                        s.excluded_tiers
                            .iter()
                            .map(|t| t.as_str())
                            .collect::<Vec<_>>()
                            .join(","),
                    )
                };
                Some(AutoTimelineXml {
                    seed: Some(s.seed),
                    profile_id: s.profile_id,
                    excluded_tiers: excluded,
                    scope: Some(s.scope.as_str().to_string()),
                    track_mode: Some(s.track_mode.as_str().to_string()),
                    beats_per_bar: Some(s.beats_per_bar),
                    phrase_bars: Some(s.phrase_bars),
                    color_underlay: Some(s.color_underlay),
                    role_split: Some(s.role_split),
                    markers: Some(s.generate_markers),
                    curves: Some(s.automation_curves),
                    accents: Some(s.accents_enabled),
                    accent_density: Some(s.accent_density),
                    snare_accents: Some(s.snare_accents),
                    drop_hits: Some(s.drop_hits),
                    vocabulary: if s.vocabulary == SectionVocabulary::Electronic {
                        None
                    } else {
                        Some(s.vocabulary.as_str().to_string())
                    },
                    zones: tl
                        .auto_zones
                        .iter()
                        .map(|z| ZoneXml {
                            id: z.id.clone(),
                            start_sec: z.start_sec.max(0.0),
                            end_sec: z.end_sec.max(z.start_sec.max(0.0)),
                            section: z.section.as_str().to_string(),
                            detected_tier: z.detected_tier.as_str().to_string(),
                            tier_override: z.tier_override.map(|t| t.as_str().to_string()),
                            user_edited: z.user_edited,
                        })
                        .collect(),
                })
            } else {
                None
            },
            markers: MarkersXml {
                markers: tl
                    .markers
                    .iter()
                    .map(|m| MarkerXml {
                        id: m.id.clone(),
                        time_sec: m.time_sec.max(0.0),
                        label: m.label.clone(),
                        color: m.color.clone(),
                    })
                    .collect(),
            },
            tracks: tl
                .tracks
                .iter()
                .map(|tr| TrackXml {
                    id: tr.id.clone(),
                    name: tr.name.clone(),
                    track_type: Some(match tr.track_type {
                        TrackType::Untyped => "untyped".to_string(),
                        TrackType::Effect => "effect".to_string(),
                        TrackType::Music => "music".to_string(),
                        TrackType::Color => "color".to_string(),
                    }),
                    target_group: tr.target_group.clone(),
                    height_px: tr.height_px.map(|h| h.clamp(56, 196)),
                    clips: tr
                        .clips
                        .iter()
                        .map(|c| {
                            let mut elements: Vec<FxElementXml> =
                                c.inline_fx.iter().map(fx_to_xml).collect();
                            for curve in &c.automation_curves {
                                if curve.keyframes.is_empty() {
                                    continue;
                                }
                                let target_str = match curve.target {
                                    AutomationTarget::Speed => "speed",
                                    AutomationTarget::Dimmer => "dimmer",
                                };
                                let keyframes = curve
                                    .keyframes
                                    .iter()
                                    .map(|kf| {
                                        let interp_str = match kf.interpolation {
                                            KeyframeInterpolation::Linear => "linear",
                                            KeyframeInterpolation::EaseIn => "ease_in",
                                            KeyframeInterpolation::EaseOut => "ease_out",
                                            KeyframeInterpolation::EaseInOut => "ease_in_out",
                                            KeyframeInterpolation::Bezier => "bezier",
                                        };
                                        AutomationKeyframeXml {
                                            time_sec: kf.time_sec.max(0.0),
                                            value: kf.value,
                                            interpolation: Some(interp_str.to_string()),
                                            out_x: kf.out_handle.map(|h| h[0]),
                                            out_y: kf.out_handle.map(|h| h[1]),
                                            in_x: kf.in_handle.map(|h| h[0]),
                                            in_y: kf.in_handle.map(|h| h[1]),
                                        }
                                    })
                                    .collect();
                                elements.push(FxElementXml::AutomationCurve {
                                    target: target_str.to_string(),
                                    keyframes,
                                });
                            }
                            ClipXml {
                                ref_scene: c.ref_scene.clone(),
                                ref_block: c.ref_block.clone(),
                                palette_override: c.palette_override.clone(),
                                start_sec: c.start_sec,
                                duration_sec: c.duration_sec,
                                fade_in_sec: c.fade_in_sec,
                                fade_out_sec: c.fade_out_sec,
                                transition_in_sec: c.transition_in_sec.max(0.0),
                                audio_file: c.audio_file.clone(),
                                time_stretch: c.time_stretch,
                                source_duration_sec: c.source_duration_sec,
                                elements,
                            }
                        })
                        .collect(),
                })
                .collect(),
        })
        .collect();

    let xml_doc = TaktLightShowXml {
        version: CURRENT_SHOW_SCHEMA_VERSION.to_string(),
        name: show.name.clone(),
        bpm: show.bpm,
        network_outputs: NetworkOutputsXml {
            frame_rate_hz: show.network_outputs.frame_rate_hz,
            adapter: show.network_outputs.adapter.clone(),
            subnet: show.network_outputs.subnet.clone(),
            offline_fallback: show.network_outputs.offline_fallback,
            artsync: show.network_outputs.artsync,
            universes: universes_xml,
        },
        palettes: PalettesXml {
            items: palette_items,
        },
        patch: PatchXml {
            fixtures: fixtures_xml,
        },
        groups: GroupsXml { groups: groups_xml },
        fx_library: FxLibraryXml {
            blocks: fx_blocks_xml,
        },
        scenes: ScenesXml { scenes: scenes_xml },
        timelines: TimelinesXml {
            timelines: timelines_xml,
        },
        bank_colors: BankColorsXml {
            entries: show
                .bank_colors
                .iter()
                .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
                .map(|(bank, color)| BankColorXml {
                    bank: bank.clone(),
                    color: color.clone(),
                })
                .collect(),
        },
        bank_energy_tiers: BankEnergyTiersXml {
            entries: show
                .bank_energy_tiers
                .iter()
                .filter(|(k, _)| !k.trim().is_empty())
                .map(|(bank, tier)| BankEnergyTierXml {
                    bank: bank.clone(),
                    tier: tier.as_str().to_string(),
                })
                .collect(),
        },
        autopilot_color_banks: AutoPilotColorBanksXml {
            entries: show
                .autopilot_color_banks
                .iter()
                .map(|b| b.trim())
                .filter(|b| !b.is_empty())
                .map(|b| AutoPilotColorBankXml {
                    name: b.to_string(),
                })
                .collect(),
        },
        key_bindings: KeyBindingsXml {
            entries: show
                .key_bindings
                .iter()
                .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
                .map(|(target, key)| KeyBindingXml {
                    target: target.clone(),
                    key: key.clone(),
                })
                .collect(),
        },
        group_mixer_strips: GroupMixerStripsXml {
            entries: show
                .group_mixer_strips
                .iter()
                .filter(|(k, _)| !k.trim().is_empty())
                .map(|(group, strip)| GroupMixerStripXml {
                    group: group.clone(),
                    dimmer: strip.dimmer,
                    hue_shift_deg: strip.hue_shift_deg,
                    saturation: strip.saturation,
                    strobe_enabled: strip.strobe_enabled,
                    strobe_hz: strip.strobe_hz,
                    mode: strip.mode.clone(),
                })
                .collect(),
        },
        embedded_fixtures: EmbeddedFixturesXml {
            entries: show
                .embedded_fixtures
                .iter()
                .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
                .map(|(id, raw_json)| EmbeddedFixtureXml {
                    id: id.clone(),
                    raw_json: raw_json.clone(),
                })
                .collect(),
        },
        midi_mappings: MidiMappingsXml {
            entries: show
                .midi_mappings
                .iter()
                .map(|b| {
                    let kind = match b.kind {
                        MidiMessageKind::Note => "note",
                        MidiMessageKind::ControlChange => "control_change",
                    }
                    .to_string();
                    let (target_type, target_ref, multiplier) = match &b.target {
                        MidiTarget::GrandMaster => ("grand_master", None, None),
                        MidiTarget::Blackout => ("blackout", None, None),
                        MidiTarget::TapTempo => ("tap_tempo", None, None),
                        MidiTarget::FlashStrobe => ("flash_strobe", None, None),
                        MidiTarget::SpeedMultiplier { multiplier } => {
                            ("speed_multiplier", None, Some(*multiplier))
                        }
                        MidiTarget::SpeedFreeze => ("speed_freeze", None, None),
                        MidiTarget::GroupDimmer { group_id } => {
                            ("group_dimmer", Some(group_id.clone()), None)
                        }
                        MidiTarget::SceneTrigger { scene_id } => {
                            ("scene_trigger", Some(scene_id.clone()), None)
                        }
                        MidiTarget::AutoPilotToggle => ("autopilot_toggle", None, None),
                        MidiTarget::AutoPilotLockTier => ("autopilot_lock_tier", None, None),
                        MidiTarget::AutoPilotNextScene => ("autopilot_next_scene", None, None),
                        MidiTarget::AutoPilotNextColor => ("autopilot_next_color", None, None),
                        MidiTarget::MidiBankPrev => ("midi_bank_prev", None, None),
                        MidiTarget::MidiBankNext => ("midi_bank_next", None, None),
                        MidiTarget::MidiBankSelect { bank } => {
                            ("midi_bank_select", Some(bank.to_string()), None)
                        }
                        MidiTarget::HazerArm { lane_id } => {
                            ("hazer_arm", Some(lane_id.clone()), None)
                        }
                        MidiTarget::HazerBurst { lane_id } => {
                            ("hazer_burst", Some(lane_id.clone()), None)
                        }
                        MidiTarget::HazerLevel { lane_id } => {
                            ("hazer_level", Some(lane_id.clone()), None)
                        }
                        MidiTarget::LiveFader { fader_id } => {
                            ("live_fader", Some(fader_id.clone()), None)
                        }
                        MidiTarget::CueGo => ("cue_go", None, None),
                        MidiTarget::CueBack => ("cue_back", None, None),
                    };
                    MidiBindingXml {
                        id: b.id.clone(),
                        channel: b.channel,
                        kind,
                        number: b.number & 0x7F,
                        target_type: target_type.to_string(),
                        target_ref,
                        multiplier,
                        bank: b.bank.map(|bk| bk.min(MAX_MIDI_BANKS - 1)),
                        feedback_enabled: b.feedback_enabled,
                        feedback_on_value: b.feedback_on_value & 0x7F,
                        feedback_off_value: b.feedback_off_value & 0x7F,
                        feedback_idle_value: b.feedback_idle_value.map(|v| v & 0x7F),
                        feedback_channel: b.feedback_channel.map(|ch| ch & 0x0F),
                    }
                })
                .collect(),
        },
        energy_profiles: EnergyProfilesXml {
            entries: show
                .energy_profiles
                .iter()
                .map(|p| {
                    let rule_to_xml = |tier: EnergyTier, r: &EnergyTierRuleDef| EnergyTierRuleXml {
                        name: tier.as_str().to_string(),
                        scene_ids: (!r.scene_ids.is_empty()).then(|| r.scene_ids.join(",")),
                        palette_ids: (!r.palette_ids.is_empty()).then(|| r.palette_ids.join(",")),
                        keep_baked_scene_colors: r.keep_baked_scene_colors,
                        effect_rotate_beats: r.effect_rotate_beats,
                        color_rotate_beats: r.color_rotate_beats,
                        effect_rotate_auto: r.effect_rotate_auto,
                        color_rotate_auto: r.color_rotate_auto,
                        speed_multiplier: r.speed_multiplier,
                        transition_fade_sec: r.transition_fade_sec,
                        kick_flash_enabled: r.kick_flash_enabled,
                        kick_flash_divider: Some(r.kick_flash_divider.clamp(1, 32)),
                        dimmer_ceiling: r.dimmer_ceiling,
                    };
                    EnergyProfileXml {
                        id: p.id.clone(),
                        name: p.name.clone(),
                        target_bank: Some(p.target_bank.clone()),
                        silence_threshold: Some(p.silence_threshold),
                        low_to_med_threshold: Some(p.low_to_med_threshold),
                        med_to_high_threshold: Some(p.med_to_high_threshold),
                        hysteresis: Some(p.hysteresis),
                        attack_sec: Some(p.attack_sec),
                        release_sec: Some(p.release_sec),
                        agc_window_sec: Some(p.agc_window_sec),
                        palette_fade_sec: Some(p.palette_fade_sec),
                        fallback_bpm: Some(p.fallback_bpm),
                        style_adaptation: Some(p.style_adaptation),
                        preserve_color_scene_ids: (!p.preserve_color_scene_ids.is_empty())
                            .then(|| p.preserve_color_scene_ids.join(",")),
                        tiers: vec![
                            rule_to_xml(EnergyTier::Silence, &p.silence),
                            rule_to_xml(EnergyTier::Low, &p.low),
                            rule_to_xml(EnergyTier::Medium, &p.medium),
                            rule_to_xml(EnergyTier::High, &p.high),
                        ],
                    }
                })
                .collect(),
        },
        hazer_lanes: HazerLanesXml {
            entries: show
                .hazer_lanes
                .iter()
                .map(|h| HazerLaneXml {
                    id: h.id.clone(),
                    name: h.name.clone(),
                    universe: h.universe,
                    output_channel: h.output_channel,
                    fan_channel: h.fan_channel,
                    max_output_dmx: h.max_output_dmx,
                    max_burst_sec: h.max_burst_sec.clamp(1.0, 60.0),
                    cooldown_sec: h.cooldown_sec.clamp(0.0, 120.0),
                    fixture_id: h.fixture_id.clone(),
                })
                .collect(),
        },
        live_faders: LiveFadersXml {
            entries: show
                .live_faders
                .iter()
                .map(|f| {
                    let (kind, channels, merge_mode, scene_id, group_id) = match &f.source {
                        LiveFaderSource::RawDmx {
                            channels,
                            merge_mode,
                        } => {
                            let ch_str = channels
                                .iter()
                                .map(|c| format!("{}:{}", c.universe, c.channel))
                                .collect::<Vec<_>>()
                                .join(",");
                            let mm = match merge_mode {
                                RawDmxMergeMode::Htp => "htp",
                                RawDmxMergeMode::Ltp => "ltp",
                            };
                            (
                                "raw_dmx".to_string(),
                                Some(ch_str),
                                Some(mm.to_string()),
                                None,
                                None,
                            )
                        }
                        LiveFaderSource::SceneIntensity { scene_id } => (
                            "scene_intensity".to_string(),
                            None,
                            None,
                            Some(scene_id.clone()),
                            None,
                        ),
                        LiveFaderSource::GroupDimmer { group_id } => (
                            "group_dimmer".to_string(),
                            None,
                            None,
                            None,
                            Some(group_id.clone()),
                        ),
                    };
                    LiveFaderXml {
                        id: f.id.clone(),
                        name: f.name.clone(),
                        kind,
                        channels,
                        merge_mode,
                        scene_id,
                        group_id,
                        priority: clamp_priority(f.priority),
                        color: f.color.clone(),
                    }
                })
                .collect(),
        },
        live_color_mix: if show.color_lists.is_empty()
            && show.active_color_list_id.is_none()
            && show
                .live_main_color
                .eq_ignore_ascii_case(&default_live_main_color())
            && show
                .live_accent_color
                .eq_ignore_ascii_case(&default_live_accent_color())
        {
            None
        } else {
            Some(LiveColorMixXml {
                main_color: Some(show.live_main_color.clone()),
                accent_color: Some(show.live_accent_color.clone()),
                active_list_id: show.active_color_list_id.clone(),
                color_lists: show
                    .color_lists
                    .iter()
                    .map(|l| LiveColorListXml {
                        id: l.id.clone(),
                        name: l.name.clone(),
                        swatches: l
                            .swatches
                            .iter()
                            .map(|sw| LiveColorSwatchXml {
                                name: sw.name.clone(),
                                hex: sw.hex.clone(),
                            })
                            .collect(),
                    })
                    .collect(),
            })
        },
        live_tabs: LiveTabsXml {
            entries: show
                .live_tabs
                .iter()
                .map(|t| LiveTabXml {
                    id: t.id.clone(),
                    name: t.name.clone(),
                    color: t.color.clone(),
                    auto_append_scenes: t.auto_append_scenes,
                    sections: t
                        .sections
                        .iter()
                        .map(|s| LiveTabSectionXml {
                            id: s.id.clone(),
                            name: s.name.clone(),
                            color: s.color.clone(),
                        })
                        .collect(),
                    items: t
                        .items
                        .iter()
                        .map(|it| LiveTabItemXml {
                            id: it.id.clone(),
                            kind: match it.kind {
                                LiveTabItemKind::Scene => None,
                                LiveTabItemKind::Label => Some("label".to_string()),
                                LiveTabItemKind::Fader => Some("fader".to_string()),
                            },
                            scene_id: it.scene_id.clone(),
                            fader_id: it.fader_id.clone(),
                            label: it.label.clone(),
                            color: it.color.clone(),
                            bg_color: it.bg_color.clone(),
                            font_size: it.font_size.map(|fs| match fs {
                                LiveLabelFontSize::Sm => "sm".to_string(),
                                LiveLabelFontSize::Md => "md".to_string(),
                                LiveLabelFontSize::Lg => "lg".to_string(),
                            }),
                            align: it.align.map(|al| match al {
                                LiveLabelAlign::Left => "left".to_string(),
                                LiveLabelAlign::Center => "center".to_string(),
                                LiveLabelAlign::Right => "right".to_string(),
                            }),
                            trigger_mode: match it.trigger_mode {
                                LiveTabTriggerMode::Inherit => None,
                                LiveTabTriggerMode::Latch => Some("latch".to_string()),
                                LiveTabTriggerMode::Flash => Some("flash".to_string()),
                            },
                            hotkey: it.hotkey.clone(),
                            section_id: it.section_id.clone(),
                            col: it.col,
                            row: it.row,
                            col_span: it.col_span,
                            row_span: it.row_span,
                        })
                        .collect(),
                })
                .collect(),
        },
    };

    let mut buffer = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    let mut ser = Serializer::with_root(&mut buffer, Some("TaktLightShow"))
        .map_err(|e| ShowError::Xml(e.to_string()))?;
    ser.indent(' ', 2);
    xml_doc
        .serialize(ser)
        .map_err(|e| ShowError::Xml(e.to_string()))?;
    buffer.push('\n');
    Ok(buffer)
}
