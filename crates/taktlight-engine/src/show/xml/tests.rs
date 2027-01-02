use super::*;
use crate::audio::autopilot::EnergyProfileDef;
use crate::audio::energy::EnergyTier;
use crate::midi::{MidiBindingDef, MidiMessageKind, MidiTarget, MIDI_CHANNEL_OMNI};
use crate::protocol::usb_dmx::UsbDmxProfile;
use crate::show::auto_timeline_def::{
    AutoScope, AutoTimelineSettingsDef, AutoTrackMode, AutoZoneDef, SectionKind, SectionVocabulary,
};
use crate::show::patch::{FixtureCalibration, FixtureInstance, FixtureRole, StageBounds};
use crate::show::spatial::{GridPos, OrderRule};
use crate::show::ShowError;
use crate::state::plan::{ProtocolKind, UniverseConfig};
use std::fs;

const ARCHITECTURE_REFERENCE_XML: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="1.0" name="Studio Lightshow" bpm="128.0">
  <NetworkOutputs frame_rate_hz="44" adapter="auto" offline_fallback="true" artsync="true">
    <Universe id="1" protocol="artnet" mode="unicast" target_ip="192.168.1.50" net="0" subnet="0" uni="0" />
    <Universe id="2" protocol="sacn" mode="multicast" sacn_universe="2" priority="100" />
    <Universe id="3" protocol="sacn" mode="unicast" target_ip="192.168.1.60" sacn_universe="3" priority="100" />
  </NetworkOutputs>

  <Palettes>
    <ColorPalette id="pal_cyber" name="Cyberpunk Dual" hex_start="#FF5500" hex_end="#2255AA" />
    <ColorPalette id="pal_warm" name="Warm Tungsten" hex_start="#FFAA44" hex_end="#FF8822" />
    <DimmerPalette id="dim_half" name="Studio 60%" value_start="0.60" value_end="0.60" />
  </Palettes>

  <Patch>
    <FixtureInstance id="fx_201" profile="age/rlcv3_8_segment_tube.json" mode="34ch Pixel Mode" name="Tube Left" universe="1" address="1">
      <GridPos x="0.25" y="0.20" rotation="90.0" scale_x="0.30" scale_y="0.04" />
      <Calibration gamma="2.2" min_dimmer_dmx="4" max_dimmer_dmx="255" white_mode="replace" white_gain="0.85" />
    </FixtureInstance>
  </Patch>

  <Groups>
    <Group id="grp_tubes_cells" name="All Tube Pixels" order="center_out">
      <Target ref="fx_201:0..7" />
    </Group>
  </Groups>

  <FxLibrary>
    <FxBlock id="blk_cyber_wave" name="Cyberpunk Sine Wave" target_group="grp_tubes_cells" duration_beats="4.0" loop="true">
      <StaticTrait trait="dimmer" op="htp" palette_ref="dim_half" />
      <StaticTrait trait="color" op="ltp" palette_ref="pal_cyber" order="mirror" />
      <Curve1D trait="dimmer" op="add" waveform="sine" amplitude="0.40" offset="0.0" rate_beats="2.0" phase_spread_deg="360.0" duty="0.50" />
      <StepChase trait="dimmer" op="htp" step_beats="0.5" active_ratio="0.25" fade="0.20" amplitude="1.0" />
    </FxBlock>
  </FxLibrary>

  <Scenes>
    <Scene id="sc_cyber_wave" name="Cyberpunk Sine Wave" bank="main" priority="10" fade_in_sec="0.5" fade_out_sec="1.0">
      <BlockRef ref="blk_cyber_wave" />
    </Scene>
  </Scenes>

  <Timelines>
    <Timeline id="tl_intro" name="Intro Timecode Track" duration_sec="95.4" grid_offset_sec="0.120">
      <TempoMap>
        <Tempo at_sec="0.0" bpm="128.0" />
      </TempoMap>
      <AudioTrack file="audio/intro_mix.wav" abs_fallback="C:/Audio/Studio/intro_mix.wav" sha256="9f2c" offset_sec="0.0" transient_sensitivity="0.65" />
      <Track id="trk_1" name="Tube Base &amp; Pulse" target_group="grp_tubes_cells">
        <Clip ref_block="blk_cyber_wave" start_sec="4.500" duration_sec="15.000" fade_in_sec="1.200" fade_out_sec="0.500" />
      </Track>
      <Track id="trk_2" name="Matrix Sweep" target_group="grp_tubes_cells">
        <Clip start_sec="12.000" duration_sec="8.000" fade_in_sec="0.0" fade_out_sec="1.0">
          <SpatialShader2D trait="color" op="ltp" shader="radial_wave" palette_ref="pal_cyber" rate_beats="2.0" spatial_freq="1.5" direction_deg="45.0" center_x="0.5" center_y="0.5" />
        </Clip>
      </Track>
    </Timeline>
  </Timelines>
</TaktLightShow>"##;

#[test]
fn round_trips_reference_takt_xml_show_file() {
    let show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("valid XML");
    assert_eq!(show.name, "Studio Lightshow");
    assert_eq!(show.bpm, 128.0);
    assert_eq!(show.network_outputs.universes.len(), 3);
    assert_eq!(show.color_palettes.len(), 2);
    assert_eq!(show.dimmer_palettes.len(), 1);
    assert_eq!(show.patch.len(), 1);
    assert_eq!(show.groups[0].order, OrderRule::CenterOut);
    assert_eq!(show.fx_library[0].elements.len(), 4);
    assert_eq!(show.scenes[0].block_refs, vec!["blk_cyber_wave"]);
    assert_eq!(show.timelines[0].tracks.len(), 2);

    let xml_out = serialize_show_xml(&show).expect("serialize");
    let show2 = deserialize_show_xml(&xml_out).expect("re-deserialize");
    assert_eq!(show2.name, show.name);
    assert_eq!(show2.patch, show.patch);
    assert_eq!(show2.fx_library, show.fx_library);
    assert_eq!(show2.timelines, show.timelines);
}

#[test]
fn migrates_legacy_v0_9_and_opens_newer_v2_0_read_only() {
    let legacy = ARCHITECTURE_REFERENCE_XML
        .replace("version=\"1.0\"", "version=\"0.9\"")
        .replace("offline_fallback=\"true\" ", "");
    let migrated = deserialize_show_xml(&legacy).unwrap();
    assert_eq!(migrated.version, CURRENT_SHOW_SCHEMA_VERSION);
    assert!(!migrated.read_only_newer_version);
    assert!(migrated.network_outputs.offline_fallback);

    let newer = ARCHITECTURE_REFERENCE_XML.replace("version=\"1.0\"", "version=\"2.0\"");
    let ro = deserialize_show_xml(&newer).unwrap();
    assert!(ro.read_only_newer_version);
    assert!(matches!(
        serialize_show_xml(&ro),
        Err(ShowError::ReadOnlyNewerSchema(_))
    ));
}

#[test]
fn rejects_missing_target_group_and_bad_palette_refs() {
    let missing_target = ARCHITECTURE_REFERENCE_XML
        .replace(
            "target_group=\"grp_tubes_cells\" duration_beats",
            "duration_beats",
        )
        .replace(
            "<Track id=\"trk_1\" name=\"Tube Base &amp; Pulse\" target_group=\"grp_tubes_cells\">",
            "<Track id=\"trk_1\" name=\"Tube Base &amp; Pulse\">",
        );
    assert!(matches!(
        deserialize_show_xml(&missing_target),
        Err(ShowError::MissingTargetGroup(_))
    ));

    let bad_palette = ARCHITECTURE_REFERENCE_XML
        .replace("palette_ref=\"pal_cyber\"", "palette_ref=\"pal_missing\"");
    assert!(deserialize_show_xml(&bad_palette).is_err());
}

#[test]
fn relinks_audio_by_relative_fallback_and_sha256_check() {
    let dir = std::env::temp_dir().join(format!("taktlight_audio_relink_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let audio_dir = dir.join("audio");
    fs::create_dir_all(&audio_dir).unwrap();

    let rel_file = audio_dir.join("mix.wav");
    fs::write(&rel_file, b"RIFF_MOCK_AUDIO_BYTES").unwrap();
    let valid_hash = compute_file_sha256_hex(&rel_file).unwrap();

    let track = AudioTrackDef {
        file: "audio/mix.wav".to_string(),
        abs_fallback: None,
        sha256: Some(valid_hash.clone()),
        offset_sec: 0.0,
        transient_sensitivity: 0.65,
    };
    assert_eq!(
        resolve_audio_track_path(&dir, &track),
        AudioRelinkStatus::Matched(rel_file.clone())
    );

    let wrong_hash = AudioTrackDef {
        sha256: Some("deadbeef".to_string()),
        ..track.clone()
    };
    assert!(matches!(
        resolve_audio_track_path(&dir, &wrong_hash),
        AudioRelinkStatus::HashMismatch { .. }
    ));

    fs::remove_file(&rel_file).unwrap();
    assert_eq!(
        resolve_audio_track_path(&dir, &track),
        AudioRelinkStatus::Missing
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn round_trips_multistop_palettes_duration_units_and_daslight_fx_attrs() {
    let mut show = ShowState::default();
    show.color_palettes.push(ColorPaletteDef {
        id: "pal_rainbow".into(),
        name: "Rainbow".into(),
        hex_start: "#FF0000".into(),
        hex_end: "#AA00FF".into(),
        colors: vec![
            "#FF0000".into(),
            "#00FF00".into(),
            "#0044FF".into(),
            "#AA00FF".into(),
        ],
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_fx".into(),
        name: "Daslight FX".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: Some(2.5),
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
                rate_cycles: Some(2.0),
                phase_deg: 45.0,
                phase_spread_deg: 360.0,
                duty: None,
                grayscale: true,
                color_width: 0.75,
                gradient: 0.5,
                angle_deg: 180.0,
                fx_kind_tag: Some("color_fx".into()),
                inline_colors: vec!["#FF0000".into(), "#00FF00".into(), "#0000FF".into()],
                value_stops: Vec::new(),
                palette_ref: Some("pal_rainbow".into()),
                order: Some(OrderRule::Linear),
            },
            FxElementDef::StepChase {
                trait_name: "dimmer".into(),
                op: "ltp".into(),
                step_beats: None,
                speed_hz: None,
                rate_cycles: Some(1.5),
                one_way: false,
                pixels_on: Some(2),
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
                order: None,
            },
            FxElementDef::SpatialShader2D {
                trait_name: "dimmer".into(),
                op: "ltp".into(),
                shader: "radial_wave".into(),
                palette_ref: None,
                rate_beats: None,
                speed_hz: None,
                rate_cycles: Some(1.0),
                phase_offset: None,
                spatial_freq: 1.0,
                color_width: 1.25,
                gradient: 0.25,
                grayscale: false,
                transform: Some("mirror_x".into()),
                inline_colors: Vec::new(),
                value_stops: vec![0.0, 1.0, 0.25],
                direction_deg: 90.0,
                center_x: 0.5,
                center_y: 0.5,
                box_half_x: None,
                box_half_y: None,
            },
        ],
    });
    show.scenes.push(SceneDef {
        id: "sc_dur".into(),
        name: "Timed Scene".into(),
        bank: Some("Bank 1".into()),
        target_group: None,
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 2.5,
        duration_unit: DurationUnit::Seconds,
        block_refs: vec!["blk_fx".into()],
        timeline_ref: None,
        flash_mode: true,
    });

    let xml_out = serialize_show_xml(&show).expect("serialize");
    let parsed = deserialize_show_xml(&xml_out).expect("deserialize");
    assert_eq!(parsed.color_palettes[0].colors.len(), 4);
    assert_eq!(parsed.scenes[0].duration_value, 2.5);
    assert_eq!(parsed.scenes[0].duration_unit, DurationUnit::Seconds);
    assert!(parsed.scenes[0].flash_mode);
    assert_eq!(parsed.fx_library[0].duration_sec, Some(2.5));
    assert_eq!(parsed.fx_library[0].elements, show.fx_library[0].elements);
}

#[test]
fn round_trips_scene_sequence_xml_steps_and_playback_mode() {
    let mut show = ShowState::default();
    show.fx_library.push(FxBlockDef {
        id: "blk_a".into(),
        name: "Look A".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::StaticTrait {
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
        }],
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_seq".into(),
        name: "Main Sequence".into(),
        target_group: Some("all".into()),
        duration_beats: 8.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SceneSequence {
            playback_mode: SequencePlaybackMode::Bounce,
            random_next_scene: false,
            clear_color_mix_on_go: false,
            steps: vec![
                SceneSequenceStepDef {
                    scene_id: "sc_a".into(),
                    duration_value: 2.0,
                    duration_unit: DurationUnit::Beats,
                    fade_sec: 0.25,
                    note: String::new(),
                },
                SceneSequenceStepDef {
                    scene_id: "sc_b".into(),
                    duration_value: 1.5,
                    duration_unit: DurationUnit::Seconds,
                    fade_sec: 0.5,
                    note: String::new(),
                },
            ],
        }],
    });
    show.scenes.push(SceneDef {
        id: "sc_a".into(),
        name: "Scene A".into(),
        bank: Some("Bank 1".into()),
        target_group: Some("all".into()),
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_a".into()],
        timeline_ref: None,
        flash_mode: false,
    });
    show.scenes.push(SceneDef {
        id: "sc_seq".into(),
        name: "Sequence Scene".into(),
        bank: Some("Bank 1".into()),
        target_group: Some("all".into()),
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 8.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_seq".into()],
        timeline_ref: None,
        flash_mode: false,
    });

    let xml_out = serialize_show_xml(&show).expect("serialize");
    assert!(xml_out.contains("<SceneSequence"));
    assert!(xml_out.contains("playback_mode=\"bounce\""));
    assert!(xml_out.contains("<Step "));

    let parsed = deserialize_show_xml(&xml_out).expect("deserialize");
    let seq_blk = parsed
        .fx_library
        .iter()
        .find(|b| b.id == "blk_seq")
        .expect("blk_seq present");
    assert_eq!(seq_blk.elements, show.fx_library[1].elements);
}

#[test]
fn round_trips_v1_1_clip_automation_loop_regions_and_markers() {
    let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse v1.0");
    assert_eq!(show.version, CURRENT_SHOW_SCHEMA_VERSION);
    assert!(!show.read_only_newer_version);

    let tl = &mut show.timelines[0];
    tl.loop_region_enabled = true;
    tl.loop_in_sec = Some(8.0);
    tl.loop_out_sec = Some(16.0);
    tl.markers = vec![
        TimelineMarkerDef {
            id: "m_1".into(),
            time_sec: 0.0,
            label: "Intro".into(),
            color: "#38bdf8".into(),
        },
        TimelineMarkerDef {
            id: "m_2".into(),
            time_sec: 8.0,
            label: "Drop".into(),
            color: "#ef4444".into(),
        },
    ];
    tl.tracks[0].clips[0].automation_curves = vec![
        AutomationCurveDef {
            target: AutomationTarget::Speed,
            keyframes: vec![
                AutomationKeyframeDef {
                    time_sec: 0.0,
                    value: 1.0,
                    interpolation: KeyframeInterpolation::Bezier,
                    out_handle: Some([0.4, 0.0]),
                    in_handle: None,
                },
                AutomationKeyframeDef {
                    time_sec: 4.0,
                    value: 3.5,
                    interpolation: KeyframeInterpolation::Linear,
                    out_handle: None,
                    in_handle: Some([0.6, 1.0]),
                },
            ],
        },
        AutomationCurveDef {
            target: AutomationTarget::Dimmer,
            keyframes: vec![
                AutomationKeyframeDef {
                    time_sec: 0.0,
                    value: 0.25,
                    interpolation: KeyframeInterpolation::EaseInOut,
                    out_handle: None,
                    in_handle: None,
                },
                AutomationKeyframeDef {
                    time_sec: 4.0,
                    value: 1.0,
                    interpolation: KeyframeInterpolation::Linear,
                    out_handle: None,
                    in_handle: None,
                },
            ],
        },
    ];

    let xml_out = serialize_show_xml(&show).expect("serialize v1.2");
    assert!(xml_out.contains(&format!("version=\"{}\"", CURRENT_SHOW_SCHEMA_VERSION)));
    assert!(xml_out.contains("loop_region_enabled=\"true\""));
    assert!(xml_out.contains("<Markers>"));
    assert!(xml_out.contains("<AutomationCurve"));
    assert!(xml_out.contains("<Keyframe"));

    let parsed = deserialize_show_xml(&xml_out).expect("deserialize v1.1");
    assert_eq!(parsed.timelines[0].loop_region_enabled, true);
    assert_eq!(parsed.timelines[0].loop_in_sec, Some(8.0));
    assert_eq!(parsed.timelines[0].loop_out_sec, Some(16.0));
    assert_eq!(parsed.timelines[0].markers, show.timelines[0].markers);
    assert_eq!(
        parsed.timelines[0].tracks[0].clips[0].automation_curves,
        show.timelines[0].tracks[0].clips[0].automation_curves
    );
}

#[test]
fn round_trips_v1_2_midi_mappings() {
    let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse v1.0");
    show.midi_mappings = vec![
        MidiBindingDef {
            id: "m_gm".into(),
            channel: 0,
            kind: MidiMessageKind::ControlChange,
            number: 7,
            target: MidiTarget::GrandMaster,
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 127,
            feedback_off_value: 0,
            feedback_idle_value: None,
            feedback_channel: None,
        },
        MidiBindingDef {
            id: "m_scene".into(),
            channel: MIDI_CHANNEL_OMNI,
            kind: MidiMessageKind::Note,
            number: 36,
            target: MidiTarget::SceneTrigger {
                scene_id: "sc_intro".into(),
            },
            bank: Some(1),
            feedback_enabled: false,
            feedback_on_value: 64,
            feedback_off_value: 2,
            feedback_idle_value: Some(1),
            feedback_channel: Some(6),
        },
        MidiBindingDef {
            id: "m_spd".into(),
            channel: 1,
            kind: MidiMessageKind::Note,
            number: 42,
            target: MidiTarget::SpeedMultiplier { multiplier: 2.0 },
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 127,
            feedback_off_value: 0,
            feedback_idle_value: None,
            feedback_channel: None,
        },
        MidiBindingDef {
            id: "m_bank_next".into(),
            channel: 0,
            kind: MidiMessageKind::Note,
            number: 101,
            target: MidiTarget::MidiBankNext,
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 127,
            feedback_off_value: 0,
            feedback_idle_value: None,
            feedback_channel: None,
        },
        MidiBindingDef {
            id: "m_hz_burst".into(),
            channel: 0,
            kind: MidiMessageKind::Note,
            number: 119,
            target: MidiTarget::HazerBurst {
                lane_id: "hz_main".into(),
            },
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 127,
            feedback_off_value: 0,
            feedback_idle_value: None,
            feedback_channel: None,
        },
    ];
    show.hazer_lanes = vec![HazerLaneDef {
        id: "hz_main".into(),
        name: "Main Stage Hazer".into(),
        universe: 1,
        output_channel: 500,
        fan_channel: Some(501),
        max_output_dmx: 220,
        max_burst_sec: 12.0,
        cooldown_sec: 5.0,
        fixture_id: None,
    }];

    let xml_out = serialize_show_xml(&show).expect("serialize v1.2");
    assert!(xml_out.contains("<MidiMappings>"));
    assert!(xml_out.contains("<HazerLanes>"));
    let parsed = deserialize_show_xml(&xml_out).expect("deserialize v1.2");
    assert_eq!(parsed.midi_mappings, show.midi_mappings);
    assert_eq!(parsed.hazer_lanes, show.hazer_lanes);
}

#[test]
fn round_trips_energy_profiles_in_show_xml() {
    let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse v1.0");
    let mut profile = EnergyProfileDef::new_default("ep_club", "Club Set");
    profile.low.scene_ids = vec!["sc_cyber_wave".into()];
    profile.low.palette_ids = vec!["pal_warm".into()];
    profile.high.scene_ids = vec!["sc_cyber_wave".into()];
    profile.high.palette_ids = vec!["pal_cyber".into()];
    profile.high.speed_multiplier = Some(2.0);
    profile.high.kick_flash_enabled = Some(true);
    profile.high.dimmer_ceiling = Some(0.95);
    profile.preserve_color_scene_ids = vec!["sc_cyber_wave".into()];
    show.energy_profiles = vec![profile.clone()];

    let xml_out = serialize_show_xml(&show).expect("serialize energy profiles");
    assert!(xml_out.contains("<EnergyProfiles>"));
    let parsed = deserialize_show_xml(&xml_out).expect("deserialize energy profiles");
    assert_eq!(parsed.energy_profiles, vec![profile]);
}

#[test]
fn round_trips_fixture_roles_and_defaults_legacy_xml_to_none() {
    let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse legacy xml");
    assert!(
        show.patch.iter().all(|f| f.role.is_none()),
        "legacy fixtures without @role must default to None"
    );
    if let Some(first) = show.patch.first_mut() {
        first.role = Some(FixtureRole::PixelBar);
    }
    let xml_out = serialize_show_xml(&show).expect("serialize fixture role");
    assert!(xml_out.contains("role=\"pixel_bar\""));
    let parsed = deserialize_show_xml(&xml_out).expect("deserialize fixture role");
    assert_eq!(parsed.patch[0].role, Some(FixtureRole::PixelBar));
}

#[test]
fn round_trips_v1_3_auto_zones_settings_color_tracks_and_scene_clips() {
    let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse base");
    show.timelines[0].auto_settings = Some(AutoTimelineSettingsDef {
        profile_id: Some("ep_default".into()),
        seed: 42,
        excluded_tiers: vec![EnergyTier::Silence],
        scope: AutoScope::LoopRegion,
        track_mode: AutoTrackMode::NewTracks,
        beats_per_bar: 4,
        phrase_bars: 8,
        color_underlay: true,
        role_split: false,
        generate_markers: true,
        automation_curves: true,
        accents_enabled: true,
        accent_density: 0.75,
        snare_accents: true,
        drop_hits: false,
        vocabulary: SectionVocabulary::Electronic,
    });
    show.timelines[0].auto_zones = vec![
        AutoZoneDef {
            id: "z_1".into(),
            start_sec: 0.0,
            end_sec: 15.12,
            section: SectionKind::Intro,
            detected_tier: EnergyTier::Low,
            tier_override: None,
            user_edited: false,
        },
        AutoZoneDef {
            id: "z_2".into(),
            start_sec: 15.12,
            end_sec: 30.12,
            section: SectionKind::Build,
            detected_tier: EnergyTier::Medium,
            tier_override: Some(EnergyTier::High),
            user_edited: true,
        },
    ];
    show.timelines[0].tracks.push(TrackDef {
        id: "auto_color".into(),
        name: "Auto Color".into(),
        track_type: TrackType::Color,
        target_group: None,
        height_px: None,
        clips: vec![ClipDef {
            ref_scene: Some("sc_cyber_wave".into()),
            ref_block: None,
            palette_override: Some("pal_cyber".into()),
            start_sec: 0.0,
            duration_sec: 7.5,
            fade_in_sec: 0.2,
            fade_out_sec: 0.2,
            transition_in_sec: 0.0,
            inline_fx: Vec::new(),
            audio_file: None,
            time_stretch: false,
            source_duration_sec: None,
            automation_curves: Vec::new(),
        }],
    });

    let xml_out = serialize_show_xml(&show).expect("serialize v1.3+");
    assert!(xml_out.contains(&format!("version=\"{}\"", CURRENT_SHOW_SCHEMA_VERSION)));
    assert!(xml_out.contains("<AutoTimeline"));
    assert!(xml_out.contains("track_type=\"color\""));
    assert!(xml_out.contains("ref_scene=\"sc_cyber_wave\""));
    assert!(xml_out.contains("palette_override=\"pal_cyber\""));

    let parsed = deserialize_show_xml(&xml_out).expect("deserialize v1.3");
    assert_eq!(
        parsed.timelines[0].auto_settings,
        show.timelines[0].auto_settings
    );
    assert_eq!(parsed.timelines[0].auto_zones, show.timelines[0].auto_zones);
    let color_trk = parsed.timelines[0]
        .tracks
        .iter()
        .find(|t| t.id == "auto_color")
        .expect("color track");
    assert_eq!(color_trk.track_type, TrackType::Color);
    assert_eq!(
        color_trk.clips[0].source_kind(),
        ClipSourceKind::Scene("sc_cyber_wave")
    );
    assert_eq!(
        color_trk.clips[0].palette_override.as_deref(),
        Some("pal_cyber")
    );
}

#[test]
fn loads_v1_2_show_without_auto_timeline_fields() {
    let v12_xml = ARCHITECTURE_REFERENCE_XML.replace("version=\"1.0\"", "version=\"1.2\"");
    let parsed = deserialize_show_xml(&v12_xml).expect("deserialize v1.2");
    assert!(!parsed.read_only_newer_version);
    assert!(parsed.timelines[0].auto_zones.is_empty());
    assert!(parsed.timelines[0].auto_settings.is_none());
    assert!(parsed.timelines[0].tracks[0].clips[0].ref_scene.is_none());
    assert!(parsed.timelines[0].tracks[0].clips[0]
        .palette_override
        .is_none());
}

#[test]
fn round_trips_energy_profile_auto_rotate_flags_and_preserves_legacy_false_default() {
    let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse reference");
    let mut prof = EnergyProfileDef::new_default("ep_auto_xml", "Auto XML");
    prof.low.effect_rotate_auto = true;
    prof.low.color_rotate_auto = false;
    prof.low.color_rotate_beats = 48.0;
    prof.high.effect_rotate_auto = true;
    prof.high.color_rotate_auto = true;
    show.energy_profiles = vec![prof];

    let xml_out = serialize_show_xml(&show).expect("serialize auto rotate");
    assert!(xml_out.contains("effect_rotate_auto=\"true\""));
    assert!(xml_out.contains("color_rotate_auto=\"true\""));

    let parsed = deserialize_show_xml(&xml_out).expect("deserialize auto rotate");
    let rp = &parsed.energy_profiles[0];
    assert!(rp.low.effect_rotate_auto);
    assert!(!rp.low.color_rotate_auto);
    assert!((rp.low.color_rotate_beats - 48.0).abs() < 1e-4);
    assert!(rp.high.effect_rotate_auto);
    assert!(rp.high.color_rotate_auto);
    assert!(!rp.silence.effect_rotate_auto);
    assert!(!rp.silence.color_rotate_auto);

    // Legacy XML without *_rotate_auto attributes must deserialize them as false
    let legacy_xml = xml_out
        .replace(" effect_rotate_auto=\"true\"", "")
        .replace(" color_rotate_auto=\"true\"", "");
    let parsed_legacy = deserialize_show_xml(&legacy_xml).expect("deserialize legacy");
    let lp = &parsed_legacy.energy_profiles[0];
    assert!(!lp.low.effect_rotate_auto);
    assert!(!lp.high.effect_rotate_auto);
    assert!(!lp.high.color_rotate_auto);
}

#[test]
fn round_trips_all_11_section_kinds_vocabulary_and_track_height_px() {
    let mut show = deserialize_show_xml(ARCHITECTURE_REFERENCE_XML).expect("parse base");
    show.timelines[0].auto_settings = Some(AutoTimelineSettingsDef {
        vocabulary: SectionVocabulary::Song,
        ..AutoTimelineSettingsDef::default()
    });
    show.timelines[0].auto_zones = SectionKind::ALL
        .iter()
        .enumerate()
        .map(|(idx, &section)| AutoZoneDef {
            id: format!("z_{}", idx + 1),
            start_sec: (idx * 2) as f64,
            end_sec: ((idx + 1) * 2) as f64,
            section,
            detected_tier: EnergyTier::Medium,
            tier_override: None,
            user_edited: true,
        })
        .collect();
    show.timelines[0].tracks[0].height_px = Some(120);

    let xml_out = serialize_show_xml(&show).expect("serialize");
    assert!(xml_out.contains("vocabulary=\"song\""));
    assert!(xml_out.contains("height_px=\"120\""));
    for &sec in &SectionKind::ALL {
        assert!(
            xml_out.contains(&format!("section=\"{}\"", sec.as_str())),
            "missing section {}",
            sec.as_str()
        );
    }

    let parsed = deserialize_show_xml(&xml_out).expect("deserialize");
    assert_eq!(
        parsed.timelines[0]
            .auto_settings
            .as_ref()
            .unwrap()
            .vocabulary,
        SectionVocabulary::Song
    );
    let parsed_sections: Vec<SectionKind> = parsed.timelines[0]
        .auto_zones
        .iter()
        .map(|z| z.section)
        .collect();
    assert_eq!(parsed_sections, SectionKind::ALL.to_vec());
    assert_eq!(parsed.timelines[0].tracks[0].height_px, Some(120));

    // Electronic vocabulary omits @vocabulary attribute by default
    let mut show_elec = show.clone();
    show_elec.timelines[0]
        .auto_settings
        .as_mut()
        .unwrap()
        .vocabulary = SectionVocabulary::Electronic;
    show_elec.timelines[0].tracks[0].height_px = Some(500); // clamped to 196
    let xml_elec = serialize_show_xml(&show_elec).expect("serialize elec");
    assert!(!xml_elec.contains("vocabulary="));
    assert!(xml_elec.contains("height_px=\"196\""));

    // Legacy XML without @height_px loads as None
    let legacy = xml_elec.replace(" height_px=\"196\"", "");
    let parsed_legacy = deserialize_show_xml(&legacy).expect("deserialize legacy");
    assert_eq!(parsed_legacy.timelines[0].tracks[0].height_px, None);
}

#[test]
fn usb_dmx_v1_4_xml_roundtrip_and_v1_3_backward_compatibility() {
    let mut show = ShowState::default();
    show.network_outputs.universes = vec![
        UniverseConfig::new(
            1,
            ProtocolKind::UsbDmx {
                profile: UsbDmxProfile::EnttecPro,
                device_serial: Some("EN123456".to_string()),
                port_name: Some("COM4".to_string()),
                port_index: 1,
            },
        ),
        UniverseConfig::new(
            2,
            ProtocolKind::UsbDmx {
                profile: UsbDmxProfile::EnttecPro,
                device_serial: Some("EN123456".to_string()),
                port_name: Some("COM4".to_string()),
                port_index: 2,
            },
        ),
        UniverseConfig::new(
            3,
            ProtocolKind::UsbDmx {
                profile: UsbDmxProfile::OpenDmx,
                device_serial: None,
                port_name: Some("/dev/ttyUSB0".to_string()),
                port_index: 1,
            },
        ),
    ];

    let xml_out = serialize_show_xml(&show).expect("serialize usb_dmx");
    assert!(xml_out.contains(&format!("version=\"{CURRENT_SHOW_SCHEMA_VERSION}\"")));
    assert!(xml_out.contains("protocol=\"usb_dmx\""));
    assert!(xml_out.contains("mode=\"enttec_pro\""));
    assert!(xml_out.contains("mode=\"open_dmx\""));
    assert!(xml_out.contains("usb_serial=\"EN123456\""));
    assert!(xml_out.contains("usb_output=\"2\""));
    assert!(!xml_out.contains("usb_output=\"1\""));

    let parsed = deserialize_show_xml(&xml_out).expect("deserialize usb_dmx");
    assert_eq!(
        parsed.network_outputs.universes,
        show.network_outputs.universes
    );

    // Existing v1.3 XML without USB-DMX attributes loads cleanly
    let legacy_v13 = r#"<TaktLightShow version="1.3" name="Legacy Show" bpm="120">
  <NetworkOutputs artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0"/>
  </NetworkOutputs>
  <Patch/>
  <Palettes/>
  <Groups/>
  <FxLibrary/>
  <Scenes/>
  <Timelines/>
</TaktLightShow>"#;
    let parsed_v13 = deserialize_show_xml(legacy_v13).expect("deserialize legacy v1.3");
    assert_eq!(parsed_v13.network_outputs.universes.len(), 1);
    assert!(matches!(
        parsed_v13.network_outputs.universes[0].protocol,
        ProtocolKind::ArtNet { .. }
    ));
}

#[test]
fn moving_heads_v1_5_xml_roundtrip_and_v1_4_backward_compatibility() {
    let mut show = ShowState::default();
    show.position_palettes.push(PositionPaletteDef {
        id: "pos_dj".into(),
        name: "DJ Booth".into(),
        pan: 0.42,
        tilt: 0.68,
        ..PositionPaletteDef::default()
    });
    show.beam_palettes.push(BeamPaletteDef {
        id: "beam_narrow".into(),
        name: "Tight Star Prism".into(),
        zoom: Some(0.15),
        focus: Some(0.62),
        iris: Some(0.4),
        gobo_slot: Some(2),
        gobo_rotation: Some(0.35),
        prism: Some(1.0),
        prism_rotation: Some(-0.5),
        frost: Some(0.0),
    });
    show.patch.push(FixtureInstance {
        id: "mh_1".into(),
        profile: "user/pro_spot.json".into(),
        mode: "17ch Extended".into(),
        name: "Spot Left".into(),
        universe: 1,
        address: 1,
        channel_count: 17,
        grid_pos: GridPos::default(),
        calibration: FixtureCalibration::default(),
        role: None,
        stage_bounds: StageBounds {
            pan_invert: true,
            tilt_invert: false,
            pan_tilt_swap: true,
            pan_min: 0.15,
            pan_max: 0.85,
            tilt_min: 0.10,
            tilt_max: 0.70,
        },
    });
    show.fx_library.push(FxBlockDef {
        id: "fx_fig8".into(),
        name: "Crowd Figure-8".into(),
        target_group: Some("all".into()),
        duration_beats: 8.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::Motion2D {
            op: "ltp".into(),
            shape: "figure8".into(),
            center_pan: 0.5,
            center_tilt: 0.45,
            pan_amplitude: 0.3,
            tilt_amplitude: 0.2,
            rate_beats: Some(8.0),
            speed_hz: None,
            rate_cycles: None,
            phase_deg: 0.0,
            phase_spread_deg: 90.0,
            lissajous_ratio_x: 1.0,
            lissajous_ratio_y: 2.0,
            lissajous_phase_deg: 90.0,
            palette_ref: Some("pos_dj".into()),
            order: Some(OrderRule::Linear),
        }],
    });

    let xml_out = serialize_show_xml(&show).expect("serialize v1.5 moving head show");
    assert!(xml_out.contains(&format!("version=\"{CURRENT_SHOW_SCHEMA_VERSION}\"")));
    assert!(xml_out.contains("<PositionPalette"));
    assert!(xml_out.contains("<BeamPalette"));
    assert!(xml_out.contains("<StageBounds"));
    assert!(xml_out.contains("<Motion2D"));

    let parsed = deserialize_show_xml(&xml_out).expect("deserialize v1.5 moving head show");
    assert_eq!(parsed.position_palettes, show.position_palettes);
    assert_eq!(parsed.beam_palettes, show.beam_palettes);
    assert_eq!(parsed.patch[0].stage_bounds, show.patch[0].stage_bounds);
    assert_eq!(parsed.fx_library, show.fx_library);

    // Existing v1.4 XML loads cleanly with empty palettes and default StageBounds
    let legacy_v14 = r#"<TaktLightShow version="1.4" name="V1.4 Rig" bpm="128">
  <NetworkOutputs artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0"/>
  </NetworkOutputs>
  <Patch>
    <FixtureInstance id="fx_1" profile="standard/rlcv3.json" mode="6ch" name="Tube" universe="1" address="1" channel_count="6"/>
  </Patch>
  <Palettes/>
  <Groups/>
  <FxLibrary/>
  <Scenes/>
  <Timelines/>
</TaktLightShow>"#;
    let parsed_v14 = deserialize_show_xml(legacy_v14).expect("deserialize v1.4");
    assert!(parsed_v14.position_palettes.is_empty());
    assert!(parsed_v14.beam_palettes.is_empty());
    assert!(parsed_v14.patch[0].stage_bounds.is_default());
}

#[test]
fn phase3_step_chase_colors_and_sequence_random_roundtrip_xml() {
    let mut show = ShowState::default();
    show.fx_library.push(FxBlockDef {
        id: "blk_p3".into(),
        name: "Phase 3 FX".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StepChase {
                trait_name: "color".into(),
                op: "replace".into(),
                step_beats: Some(1.0),
                speed_hz: None,
                rate_cycles: Some(1.0),
                one_way: true,
                pixels_on: Some(2),
                active_ratio: None,
                fade: 0.2,
                amplitude: 1.0,
                palette_ref: None,
                chase_color_hex: Some("#00FFAA".into()),
                bg_color_hex: Some("#110033".into()),
                chase_colors: Vec::new(),
                color_mode: None,
                lead_fade: None,
                tail_fade: None,
                order: Some(OrderRule::Linear),
            },
            FxElementDef::SceneSequence {
                playback_mode: SequencePlaybackMode::Random,
                random_next_scene: true,
                clear_color_mix_on_go: false,
                steps: vec![SceneSequenceStepDef {
                    scene_id: "sc_a".into(),
                    duration_value: 2.0,
                    duration_unit: DurationUnit::Beats,
                    fade_sec: 0.5,
                    note: String::new(),
                }],
            },
        ],
    });
    let xml = serialize_show_xml(&show).expect("serialize phase3");
    assert!(xml.contains("chase_color=\"#00FFAA\""));
    assert!(xml.contains("bg_color=\"#110033\""));
    assert!(xml.contains("playback_mode=\"random\""));
    assert!(xml.contains("random_next_scene=\"true\""));

    let parsed = deserialize_show_xml(&xml).expect("deserialize phase3");
    let blk = parsed
        .fx_library
        .iter()
        .find(|b| b.id == "blk_p3")
        .expect("blk_p3");
    assert_eq!(blk.elements.len(), 2);
    match &blk.elements[0] {
        FxElementDef::StepChase {
            chase_color_hex,
            bg_color_hex,
            ..
        } => {
            assert_eq!(chase_color_hex.as_deref(), Some("#00FFAA"));
            assert_eq!(bg_color_hex.as_deref(), Some("#110033"));
        }
        other => panic!("expected StepChase, got {other:?}"),
    }
    match &blk.elements[1] {
        FxElementDef::SceneSequence {
            playback_mode,
            random_next_scene,
            ..
        } => {
            assert_eq!(*playback_mode, SequencePlaybackMode::Random);
            assert!(*random_next_scene);
        }
        other => panic!("expected SceneSequence, got {other:?}"),
    }
}

#[test]
fn drop11_5_phase1_xml_v1_6_roundtrip_and_v1_5_compat() {
    let mut show = ShowState::default();
    assert_eq!(show.version, CURRENT_SHOW_SCHEMA_VERSION);
    show.fx_library.push(FxBlockDef {
        id: "blk_d115_p1".into(),
        name: "Club FX".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "shutter".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(10.0),
                value_end: None,
                hex_start: None,
                hex_end: None,
                shutter_mode: Some("strobe_hz".into()),
                order: None,
            },
            FxElementDef::StepChase {
                trait_name: "color".into(),
                op: "ltp".into(),
                step_beats: Some(1.0),
                speed_hz: None,
                rate_cycles: Some(1.0),
                one_way: true,
                pixels_on: Some(2),
                active_ratio: None,
                fade: 0.2,
                amplitude: 1.0,
                palette_ref: None,
                chase_color_hex: None,
                bg_color_hex: Some("#000022".into()),
                chase_colors: vec!["#FF0000".into(), "#00FF00".into(), "#0088FF".into()],
                color_mode: Some("random_fixture".into()),
                lead_fade: Some(0.05),
                tail_fade: Some(0.75),
                order: Some(OrderRule::Random),
            },
            FxElementDef::Strobe {
                op: "ltp".into(),
                mode: "async_random".into(),
                hardware_shutter: false,
                rate_hz: Some(15.0),
                rate_beats: None,
                duty: 0.25,
                amplitude: 0.9,
                flash_color_hex: Some("#FFFFFF".into()),
                order: Some(OrderRule::Linear),
            },
        ],
    });

    let xml = serialize_show_xml(&show).expect("serialize v1.6");
    assert!(xml.contains(&format!("version=\"{CURRENT_SHOW_SCHEMA_VERSION}\"")));
    assert!(xml.contains("shutter_mode=\"strobe_hz\""));
    assert!(xml.contains("chase_colors=\"#FF0000,#00FF00,#0088FF\""));
    assert!(xml.contains("color_mode=\"random_fixture\""));
    assert!(xml.contains("lead_fade=\"0.05\""));
    assert!(xml.contains("tail_fade=\"0.75\""));
    assert!(xml.contains("order=\"random\""));
    assert!(xml.contains("<Strobe "));

    let parsed = deserialize_show_xml(&xml).expect("deserialize v1.6");
    let blk = parsed
        .fx_library
        .iter()
        .find(|b| b.id == "blk_d115_p1")
        .expect("blk_d115_p1");
    assert_eq!(blk.elements.len(), 3);
    match &blk.elements[0] {
        FxElementDef::StaticTrait { shutter_mode, .. } => {
            assert_eq!(shutter_mode.as_deref(), Some("strobe_hz"));
        }
        other => panic!("expected StaticTrait, got {other:?}"),
    }
    match &blk.elements[1] {
        FxElementDef::StepChase {
            chase_colors,
            color_mode,
            lead_fade,
            tail_fade,
            order,
            ..
        } => {
            assert_eq!(chase_colors, &vec!["#FF0000", "#00FF00", "#0088FF"]);
            assert_eq!(color_mode.as_deref(), Some("random_fixture"));
            assert_eq!(*lead_fade, Some(0.05));
            assert_eq!(*tail_fade, Some(0.75));
            assert_eq!(*order, Some(OrderRule::Random));
        }
        other => panic!("expected StepChase, got {other:?}"),
    }
    match &blk.elements[2] {
        FxElementDef::Strobe {
            mode,
            hardware_shutter,
            rate_hz,
            flash_color_hex,
            ..
        } => {
            assert_eq!(mode, "async_random");
            assert!(!hardware_shutter);
            assert_eq!(*rate_hz, Some(15.0));
            assert_eq!(flash_color_hex.as_deref(), Some("#FFFFFF"));
        }
        other => panic!("expected Strobe, got {other:?}"),
    }
}

#[test]
fn drop11_5_phase2_audio_meter_and_step_phaser_xml_roundtrip() {
    let mut show = ShowState::default();
    show.fx_library.push(FxBlockDef {
        id: "blk_d115_p2".into(),
        name: "Audio & Phaser".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::AudioMeter {
                op: "ltp".into(),
                source: "spectrum".into(),
                color_mode: "classic_vu".into(),
                color_hex: None,
                palette_ref: None,
                sensitivity: 1.5,
                peak_hold: true,
                studio_preview: true,
                order: Some(OrderRule::Mirror),
            },
            FxElementDef::StepPhaser {
                op: "ltp".into(),
                rate_beats: Some(4.0),
                speed_hz: None,
                rate_cycles: None,
                phase_deg: 0.0,
                phase_spread_deg: 180.0,
                order: Some(OrderRule::CenterOut),
                steps: vec![
                    StepPhaserStepDef {
                        width: 1.0,
                        hold: 0.25,
                        transition: "smooth".into(),
                        dimmer: Some(1.0),
                        color: Some("var:main".into()),
                        pan: Some(0.25),
                        tilt: Some(0.5),
                        position_palette_ref: None,
                        zoom: Some(0.2),
                        focus: None,
                        shutter_mode: None,
                        shutter_hz: None,
                    },
                    StepPhaserStepDef {
                        width: 2.0,
                        hold: 0.0,
                        transition: "snap".into(),
                        dimmer: Some(0.2),
                        color: Some("var:accent".into()),
                        pan: Some(0.75),
                        tilt: Some(0.5),
                        position_palette_ref: None,
                        zoom: Some(0.8),
                        focus: None,
                        shutter_mode: Some("strobe_hz".into()),
                        shutter_hz: Some(12.0),
                    },
                ],
            },
        ],
    });

    let xml = serialize_show_xml(&show).expect("serialize p2");
    assert!(xml.contains("<AudioMeter "));
    assert!(xml.contains("source=\"spectrum\""));
    assert!(xml.contains("<StepPhaser "));
    assert!(xml.contains("color=\"var:main\""));
    assert!(xml.contains("color=\"var:accent\""));

    let parsed = deserialize_show_xml(&xml).expect("deserialize p2");
    let blk = parsed
        .fx_library
        .iter()
        .find(|b| b.id == "blk_d115_p2")
        .expect("blk_d115_p2");
    assert_eq!(blk.elements.len(), 2);
    match &blk.elements[0] {
        FxElementDef::AudioMeter {
            source,
            sensitivity,
            peak_hold,
            studio_preview,
            order,
            ..
        } => {
            assert_eq!(source, "spectrum");
            assert!((*sensitivity - 1.5).abs() < 1e-5);
            assert!(*peak_hold);
            assert!(*studio_preview);
            assert_eq!(*order, Some(OrderRule::Mirror));
        }
        other => panic!("expected AudioMeter, got {other:?}"),
    }
    match &blk.elements[1] {
        FxElementDef::StepPhaser {
            phase_spread_deg,
            steps,
            ..
        } => {
            assert!((*phase_spread_deg - 180.0).abs() < 1e-5);
            assert_eq!(steps.len(), 2);
            assert_eq!(steps[0].color.as_deref(), Some("var:main"));
            assert_eq!(steps[1].shutter_mode.as_deref(), Some("strobe_hz"));
        }
        other => panic!("expected StepPhaser, got {other:?}"),
    }
}

#[test]
fn drop11_5_phase3_scene_stack_xml_roundtrip() {
    let mut show = ShowState::default();
    show.fx_library.push(FxBlockDef {
        id: "blk_stack".into(),
        name: "Chorus Stack".into(),
        target_group: None,
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SceneStack {
            entries: vec![
                SceneStackEntryDef {
                    scene_id: "sc_wash".into(),
                    muted: false,
                    weight: 1.0,
                },
                SceneStackEntryDef {
                    scene_id: "sc_chase".into(),
                    muted: true,
                    weight: 0.6,
                },
            ],
            inline_overrides: vec![
                FxElementDef::StaticTrait {
                    trait_name: "color".into(),
                    op: "ltp".into(),
                    target_group: None,
                    palette_ref: None,
                    value_start: None,
                    value_end: None,
                    hex_start: Some("#00FFCC".into()),
                    hex_end: Some("#00FFCC".into()),
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "dimmer".into(),
                    op: "scale".into(),
                    target_group: Some("grp_wash".into()),
                    palette_ref: None,
                    value_start: Some(0.5),
                    value_end: Some(0.5),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
            ],
        }],
    });

    let xml = serialize_show_xml(&show).expect("serialize stack");
    assert!(xml.contains("<SceneStack>"));
    assert!(xml.contains("scene_id=\"sc_wash\""));
    assert!(xml.contains("muted=\"true\""));
    assert!(xml.contains("<InlineOverrides>"));
    assert!(xml.contains("target_group=\"grp_wash\""));

    let parsed = deserialize_show_xml(&xml).expect("deserialize stack");
    let blk = parsed
        .fx_library
        .iter()
        .find(|b| b.id == "blk_stack")
        .expect("blk_stack");
    match &blk.elements[0] {
        FxElementDef::SceneStack {
            entries,
            inline_overrides,
        } => {
            assert_eq!(entries.len(), 2);
            assert_eq!(entries[0].scene_id, "sc_wash");
            assert!(!entries[0].muted);
            assert!(entries[1].muted);
            assert!((entries[1].weight - 0.6).abs() < 1e-5);
            assert_eq!(inline_overrides.len(), 2);
            match &inline_overrides[1] {
                FxElementDef::StaticTrait { target_group, .. } => {
                    assert_eq!(target_group.as_deref(), Some("grp_wash"));
                }
                other => panic!("expected StaticTrait, got {other:?}"),
            }
        }
        other => panic!("expected SceneStack, got {other:?}"),
    }
}

#[test]
fn drop12_phase1_v1_7_live_faders_midi_targets_and_priority_migration() {
    let legacy_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="1.6" name="Legacy Priority" bpm="120">
  <NetworkOutputs frame_rate_hz="44" adapter="auto" offline_fallback="true" artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0"/>
  </NetworkOutputs>
  <Scenes>
    <Scene id="sc_zero" name="Zero Default" priority="0" fade_in_sec="0" fade_out_sec="0"/>
    <Scene id="sc_high" name="Legacy 25" priority="25" fade_in_sec="0" fade_out_sec="0"/>
    <Scene id="sc_mid" name="Legacy 7" priority="7" fade_in_sec="0" fade_out_sec="0"/>
  </Scenes>
</TaktLightShow>"#;
    let migrated = deserialize_show_xml(legacy_xml).expect("migrate legacy v1.6");
    assert_eq!(migrated.version, CURRENT_SHOW_SCHEMA_VERSION);
    assert_eq!(migrated.scenes[0].priority, 5);
    assert_eq!(migrated.scenes[1].priority, 7);
    assert_eq!(migrated.scenes[2].priority, 4);

    let mut show = ShowState::default();
    show.scenes.push(SceneDef {
        id: "sc_0".into(),
        name: "Explicit Zero".into(),
        bank: Some("Bank 1".into()),
        target_group: None,
        priority: 0,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec![],
        timeline_ref: None,
        flash_mode: false,
    });
    show.live_faders = vec![
        LiveFaderDef {
            id: "fdr_raw".into(),
            name: "Mirrorball".into(),
            source: LiveFaderSource::RawDmx {
                channels: vec![
                    DmxChannelRef {
                        universe: 1,
                        channel: 5,
                    },
                    DmxChannelRef {
                        universe: 1,
                        channel: 12,
                    },
                ],
                merge_mode: RawDmxMergeMode::Ltp,
            },
            priority: 9,
            color: Some("#FF5500".into()),
        },
        LiveFaderDef {
            id: "fdr_scene".into(),
            name: "Front Wash".into(),
            source: LiveFaderSource::SceneIntensity {
                scene_id: "sc_0".into(),
            },
            priority: 5,
            color: None,
        },
        LiveFaderDef {
            id: "fdr_grp".into(),
            name: "Back Bars".into(),
            source: LiveFaderSource::GroupDimmer {
                group_id: "grp_back".into(),
            },
            priority: 5,
            color: None,
        },
    ];
    show.midi_mappings.push(crate::midi::MidiBindingDef {
        id: "m_fdr".into(),
        channel: 0,
        kind: crate::midi::MidiMessageKind::ControlChange,
        number: 48,
        target: crate::midi::MidiTarget::LiveFader {
            fader_id: "fdr_raw".into(),
        },
        bank: Some(0),
        feedback_enabled: true,
        feedback_on_value: 127,
        feedback_off_value: 0,
        feedback_idle_value: None,
        feedback_channel: None,
    });
    show.midi_mappings.push(crate::midi::MidiBindingDef {
        id: "m_go".into(),
        channel: 0,
        kind: crate::midi::MidiMessageKind::Note,
        number: 60,
        target: crate::midi::MidiTarget::CueGo,
        bank: None,
        feedback_enabled: true,
        feedback_on_value: 127,
        feedback_off_value: 0,
        feedback_idle_value: None,
        feedback_channel: None,
    });

    let xml = serialize_show_xml(&show).expect("serialize v1.7");
    assert!(xml.contains("<LiveFaders>"));
    assert!(xml.contains("kind=\"raw_dmx\""));
    assert!(xml.contains("channels=\"1:5,1:12\""));
    assert!(xml.contains("target_type=\"live_fader\""));
    assert!(xml.contains("target_type=\"cue_go\""));

    let parsed = deserialize_show_xml(&xml).expect("deserialize v1.7");
    // v1.7 preserves explicit priority 0 without remapping to 5
    assert_eq!(parsed.scenes[0].priority, 0);
    assert_eq!(parsed.live_faders, show.live_faders);
    assert_eq!(parsed.midi_mappings.len(), 2);
}

#[test]
fn drop12_phase2_v1_7_color_mix_lists_and_manual_go_cue_list_xml_roundtrip() {
    let mut show = ShowState::default();
    show.live_main_color = "#FF2288".into();
    show.live_accent_color = "#22FFAA".into();
    show.active_color_list_id = Some("cl_custom".into());
    show.color_lists.push(LiveColorListDef {
        id: "cl_custom".into(),
        name: "Festival Set".into(),
        swatches: vec![
            LiveColorSwatchDef {
                name: "Neon Pink".into(),
                hex: "#FF2288".into(),
            },
            LiveColorSwatchDef {
                name: "Mint".into(),
                hex: "#22FFAA".into(),
            },
        ],
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_cues".into(),
        name: "Main Cue List".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SceneSequence {
            playback_mode: SequencePlaybackMode::ManualGo,
            random_next_scene: false,
            clear_color_mix_on_go: true,
            steps: vec![SceneSequenceStepDef {
                scene_id: "sc_intro".into(),
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                fade_sec: 1.5,
                note: "Intro Walk-in".into(),
            }],
        }],
    });

    let xml = serialize_show_xml(&show).expect("serialize phase2");
    assert!(xml.contains("<LiveColorMix"));
    assert!(xml.contains("main_color=\"#FF2288\""));
    assert!(xml.contains("playback_mode=\"manual_go\""));
    assert!(xml.contains("clear_color_mix_on_go=\"true\""));
    assert!(xml.contains("note=\"Intro Walk-in\""));

    let parsed = deserialize_show_xml(&xml).expect("deserialize phase2");
    assert_eq!(parsed.live_main_color, "#FF2288");
    assert_eq!(parsed.live_accent_color, "#22FFAA");
    assert_eq!(parsed.active_color_list_id.as_deref(), Some("cl_custom"));
    assert_eq!(parsed.color_lists, show.color_lists);
    match &parsed.fx_library[0].elements[0] {
        FxElementDef::SceneSequence {
            playback_mode,
            clear_color_mix_on_go,
            steps,
            ..
        } => {
            assert_eq!(*playback_mode, SequencePlaybackMode::ManualGo);
            assert!(*clear_color_mix_on_go);
            assert_eq!(steps[0].note, "Intro Walk-in");
        }
        other => panic!("expected SceneSequence, got {other:?}"),
    }
}

#[test]
fn drop12_phase3_v1_7_custom_live_tabs_xml_roundtrip_and_scene_delete_unlink() {
    let mut show = ShowState::default();
    show.scenes.push(SceneDef {
        id: "sc_a".into(),
        name: "Scene A".into(),
        bank: Some("Main".into()),
        target_group: None,
        priority: 5,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec![],
        timeline_ref: None,
        flash_mode: false,
    });
    show.live_tabs.push(LiveTabDef {
        id: "tab_dj".into(),
        name: "DJ Busk".into(),
        color: Some("#FF5500".into()),
        auto_append_scenes: true,
        sections: vec![LiveTabSectionDef {
            id: "sec_drops".into(),
            name: "Drops".into(),
            color: Some("#2255AA".into()),
        }],
        items: vec![
            LiveTabItemDef {
                id: "item_1".into(),
                kind: LiveTabItemKind::Scene,
                scene_id: "sc_a".into(),
                fader_id: None,
                label: Some("Big Drop".into()),
                color: Some("#CC0000".into()),
                bg_color: None,
                font_size: None,
                align: None,
                trigger_mode: LiveTabTriggerMode::Flash,
                hotkey: Some("Q".into()),
                section_id: Some("sec_drops".into()),
                col: Some(0),
                row: Some(1),
                col_span: Some(2),
                row_span: Some(2),
            },
            LiveTabItemDef {
                id: "lbl_1".into(),
                kind: LiveTabItemKind::Label,
                scene_id: String::new(),
                fader_id: None,
                label: Some("DROPS".into()),
                color: Some("#FF5500".into()),
                bg_color: Some("#1A2030".into()),
                font_size: Some(LiveLabelFontSize::Lg),
                align: Some(LiveLabelAlign::Center),
                trigger_mode: LiveTabTriggerMode::Inherit,
                hotkey: None,
                section_id: None,
                col: Some(0),
                row: Some(0),
                col_span: Some(4),
                row_span: Some(1),
            },
            LiveTabItemDef {
                id: "fdr_tile_1".into(),
                kind: LiveTabItemKind::Fader,
                scene_id: String::new(),
                fader_id: Some("fdr_1".into()),
                label: None,
                color: None,
                bg_color: None,
                font_size: None,
                align: None,
                trigger_mode: LiveTabTriggerMode::Inherit,
                hotkey: None,
                section_id: None,
                col: Some(4),
                row: Some(0),
                col_span: Some(1),
                row_span: Some(4),
            },
        ],
    });
    show.live_faders.push(LiveFaderDef {
        id: "fdr_1".into(),
        name: "Haze".into(),
        source: LiveFaderSource::RawDmx {
            channels: vec![DmxChannelRef {
                universe: 1,
                channel: 10,
            }],
            merge_mode: RawDmxMergeMode::Htp,
        },
        priority: 5,
        color: None,
    });

    let xml = serialize_show_xml(&show).expect("serialize live_tabs");
    assert!(xml.contains("<LiveTabs>"));
    assert!(xml.contains("auto_append_scenes=\"true\""));
    assert!(xml.contains("trigger_mode=\"flash\""));
    assert!(xml.contains("kind=\"label\""));
    assert!(xml.contains("kind=\"fader\""));
    assert!(xml.contains("fader_id=\"fdr_1\""));
    assert!(xml.contains("hotkey=\"Q\""));

    let mut parsed = deserialize_show_xml(&xml).expect("deserialize live_tabs");
    assert_eq!(parsed.live_tabs, show.live_tabs);

    // Atomic DeleteScene cleanup removes referencing scene item (preserving label & unrelated fader) and undo restores it
    let mut hist = crate::show::undo::UndoHistory::default();
    hist.execute(
        &mut parsed,
        crate::show::undo::ShowCommand::DeleteScene {
            removed: show.scenes[0].clone(),
        },
    )
    .expect("delete scene");
    assert_eq!(parsed.live_tabs[0].items.len(), 2);
    assert!(parsed.live_tabs[0]
        .items
        .iter()
        .all(|it| it.kind != LiveTabItemKind::Scene));
    hist.undo(&mut parsed).expect("undo delete scene");
    assert_eq!(parsed.live_tabs[0].items.len(), 3);

    // Atomic DeleteLiveFader cleanup removes referencing fader tile and undo restores both
    hist.execute(
        &mut parsed,
        crate::show::undo::ShowCommand::DeleteLiveFader {
            removed: show.live_faders[0].clone(),
        },
    )
    .expect("delete fader");
    assert_eq!(parsed.live_tabs[0].items.len(), 2);
    hist.undo(&mut parsed).expect("undo delete fader");
    assert_eq!(parsed.live_tabs[0].items.len(), 3);
    assert_eq!(parsed.live_faders.len(), 1);

    // Creating a new scene auto-appends a 2x2 tile onto pages with auto_append_scenes=true, and undo reverts it cleanly
    let new_scene = SceneDef {
        id: "sc_new".into(),
        name: "Strobe Hit".into(),
        bank: Some("FX".into()),
        target_group: None,
        priority: 8,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec![],
        timeline_ref: None,
        flash_mode: true,
    };
    hist.execute(
        &mut parsed,
        crate::show::undo::ShowCommand::UpsertScene {
            before: None,
            after: new_scene.clone(),
        },
    )
    .expect("upsert new scene");
    let appended = parsed.live_tabs[0]
        .items
        .iter()
        .find(|it| it.kind == LiveTabItemKind::Scene && it.scene_id == "sc_new")
        .expect("auto-appended tile");
    assert_eq!(appended.col_span, Some(3));
    assert_eq!(appended.row_span, Some(2));
    // Must not collide with label (0,0,4,1), scene (0,1,2,2), or fader (4,0,1,4)
    assert!(appended.col.unwrap() >= 2 || appended.row.unwrap() >= 3);

    hist.undo(&mut parsed).expect("undo upsert new scene");
    assert!(parsed.live_tabs[0]
        .items
        .iter()
        .all(|it| it.scene_id != "sc_new"));
    hist.redo(&mut parsed).expect("redo upsert new scene");
    assert!(parsed.live_tabs[0]
        .items
        .iter()
        .any(|it| it.scene_id == "sc_new"));
}
