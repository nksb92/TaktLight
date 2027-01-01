use taktlight_engine::show::xml::{
    deserialize_show_xml, serialize_show_xml, FxElementDef, SequencePlaybackMode,
};
use taktlight_engine::state::plan::ProtocolKind;

/// Canonical XML formatted by frontend `serializeShowXmlLocally` in `useTaktStore.ts`.
const CANONICAL_JS_XML: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="1.0" name="JS Exported Show" bpm="124">
  <NetworkOutputs frame_rate_hz="44" adapter="auto" offline_fallback="true" artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0" />
    <Universe id="2" protocol="sacn" mode="unicast" target_ip="10.0.0.9" sacn_universe="2" priority="110" />
  </NetworkOutputs>
  <Palettes>
    <ColorPalette id="pal_neon" name="Neon" hex_start="#FF00AA" hex_end="#00E5FF" colors="#FF00AA,#8800FF,#00E5FF" />
    <DimmerPalette id="dim_75" name="75%" value_start="0.75" value_end="0.75" />
  </Palettes>
  <Patch>
    <FixtureInstance id="fx_001" profile="age/rlcv3_8_segment_tube.json" mode="34ch Pixel Mode" name="Tube 1" universe="1" address="1" channel_count="34">
      <GridPos x="0.3" y="0.4" rotation="45" scale_x="0.25" scale_y="0.05" />
      <Calibration gamma="2.2" min_dimmer_dmx="0" max_dimmer_dmx="255" white_mode="replace" white_gain="1" />
    </FixtureInstance>
  </Patch>
  <Groups>
    <Group id="grp_1" name="Stage" order="mirror">
      <Target ref="fx_001:0..7" />
    </Group>
  </Groups>
  <FxLibrary>
    <FxBlock id="blk_seq" name="Chaser Seq" target_group="grp_1" duration_beats="6" loop_block="true">
      <SceneSequence playback_mode="bounce">
        <Step scene_id="sc_1" duration_value="2" duration_unit="beats" fade_sec="0.2" />
        <Step scene_id="sc_2" duration_value="1" duration_unit="seconds" fade_sec="0" />
      </SceneSequence>
    </FxBlock>
  </FxLibrary>
  <Scenes>
    <Scene id="sc_1" name="Opening" bank="Bank 1" priority="10" fade_in_sec="0.5" fade_out_sec="0.5" duration_value="4" duration_unit="beats">
      <BlockRef ref="blk_seq" />
    </Scene>
  </Scenes>
  <Timelines>
    <Timeline id="tl_1" name="Show Song" duration_sec="10" grid_offset_sec="0.05" loop_timeline="true">
      <TempoMap>
        <Point at_sec="0" bpm="124" />
      </TempoMap>
      <Track id="trk_1" name="FX" track_type="effect" target_group="grp_1">
        <Clip ref_block="blk_seq" start_sec="0" duration_sec="4" fade_in_sec="0.1" fade_out_sec="0.1" />
      </Track>
      <Track id="trk_2" name="Music" track_type="music">
        <Clip audio_file="song.wav" start_sec="0" duration_sec="10" fade_in_sec="0" fade_out_sec="0" />
      </Track>
    </Timeline>
  </Timelines>
</TaktLightShow>
"##;

#[test]
fn rust_deserializes_canonical_js_show_xml_and_roundtrips() {
    let show = deserialize_show_xml(CANONICAL_JS_XML).expect("parse JS-formatted .takt.xml");
    assert_eq!(show.name, "JS Exported Show");
    assert!((show.bpm - 124.0).abs() < 1e-4);
    assert_eq!(show.network_outputs.universes.len(), 2);
    assert!(matches!(
        show.network_outputs.universes[1].protocol,
        ProtocolKind::Sacn {
            sacn_universe: 2,
            priority: 110,
            ..
        }
    ));
    assert_eq!(show.color_palettes[0].colors.len(), 3);
    assert_eq!(show.patch.len(), 1);
    assert_eq!(show.groups.len(), 1);
    assert_eq!(show.fx_library.len(), 1);
    match &show.fx_library[0].elements[0] {
        FxElementDef::SceneSequence {
            playback_mode,
            steps,
            ..
        } => {
            assert_eq!(*playback_mode, SequencePlaybackMode::Bounce);
            assert_eq!(steps.len(), 2);
        }
        other => panic!("expected SceneSequence, got {other:?}"),
    }
    assert_eq!(show.timelines.len(), 1);
    assert!(show.timelines[0].loop_timeline);
    assert_eq!(show.timelines[0].tracks.len(), 2);
    assert_eq!(
        show.timelines[0].tracks[1].clips[0].audio_file.as_deref(),
        Some("song.wav")
    );

    // Round-trip back through Rust serializer and deserializer
    let reserialized = serialize_show_xml(&show).expect("reserialize show");
    let reparsed = deserialize_show_xml(&reserialized).expect("reparse show");
    assert_eq!(reparsed.name, show.name);
    assert_eq!(reparsed.timelines.len(), 1);
    assert_eq!(reparsed.fx_library.len(), 1);
}

#[test]
fn rust_rejects_malformed_and_wrong_root_xml() {
    assert!(deserialize_show_xml("<TaktLightShow><unclosed").is_err());
    assert!(deserialize_show_xml("<NotTaktLight />").is_err());
}

#[test]
fn example_live_control_demo_show_parses_and_compiles_cleanly() {
    use taktlight_engine::show::patch::FixtureRole;
    let demo_xml = include_str!("../../../examples/live_control_demo.takt.xml");
    let show = deserialize_show_xml(demo_xml).expect("parse examples/live_control_demo.takt.xml");
    assert_eq!(show.patch.len(), 8);
    assert_eq!(show.groups.len(), 8);
    assert_eq!(show.scenes.len(), 50);
    assert_eq!(show.midi_mappings.len(), 16);
    assert_eq!(
        show.patch
            .iter()
            .filter(|f| f.role == Some(FixtureRole::PixelBar))
            .count(),
        4
    );
    assert_eq!(
        show.patch
            .iter()
            .filter(|f| f.role == Some(FixtureRole::Wash))
            .count(),
        4
    );

    let lib = taktlight_engine::ofl::library::FixtureLibrary::load(None);
    let plan = taktlight_engine::show::compiler::compile_render_plan(1, &show, &lib)
        .expect("compile live_control_demo.takt.xml");
    assert_eq!(plan.fixtures.len(), 8);
    assert_eq!(plan.cell_count, 100);

    // Every timeline track in the demo show must be non-overlapping and use Resolve-style transitions
    let mut demo_xfade_count = 0usize;
    for tl in &show.timelines {
        for tr in &tl.tracks {
            for w in tr.clips.windows(2) {
                let end0 = w[0].start_sec + w[0].duration_sec;
                assert!(
                    end0 <= w[1].start_sec + 1e-3,
                    "overlapping clips in demo timeline {} track {}: {} > {}",
                    tl.id,
                    tr.id,
                    end0,
                    w[1].start_sec
                );
                if w[1].transition_in_sec > 1e-4 {
                    demo_xfade_count += 1;
                    assert_eq!(w[0].fade_out_sec, 0.0);
                    assert_eq!(w[1].fade_in_sec, 0.0);
                }
            }
        }
    }
    assert_eq!(demo_xfade_count, 117);

    // Verify Beat Step Chase modulates dimmer on top of Tubes 100% and respects Color bank switches
    use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
    use taktlight_engine::state::runtime::RuntimeControl;

    let mut rt = RuntimeControl::new();
    rt.set_live_bpm(120.0, 0.0);
    let sc_dim = show.scenes.iter().find(|s| s.id == "sc_dim_full").unwrap();
    let sc_warm = show.scenes.iter().find(|s| s.id == "sc_col_warm").unwrap();
    let sc_ocean = show.scenes.iter().find(|s| s.id == "sc_col_ocean").unwrap();
    let sc_chase = show
        .scenes
        .iter()
        .find(|s| s.id == "sc_step_chase")
        .unwrap();

    rt.trigger_scene(sc_dim, 0.0);
    rt.trigger_scene(sc_warm, 0.0);
    rt.trigger_scene(sc_chase, 0.0);

    let mut qs = QuantizerState::default();
    let f1 = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 1.0,
            frame_index: 1,
        },
        &rt,
        &mut qs,
    );
    let f2 = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 1.5,
            frame_index: 2,
        },
        &rt,
        &mut qs,
    );
    assert_ne!(
        f1.universes[0].dmx, f2.universes[0].dmx,
        "chase must animate over time"
    );

    // Switch color bank from Warm Tungsten to Ocean Ice while Beat Step Chase is running
    rt.trigger_scene(sc_ocean, 1.5);
    let f_ocean = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 2.5,
            frame_index: 3,
        },
        &rt,
        &mut qs,
    );
    // Ocean Ice has strong blue on active cells across the 4 tubes (24 segments RGB + Master Dimmer per tube = 73ch)
    let max_blue = (0..4)
        .flat_map(|tube| (0..24).map(move |c| (tube, c)))
        .map(|(tube, c)| f_ocean.universes[0].dmx[tube * 73 + c * 3 + 2])
        .max()
        .unwrap_or(0);
    assert!(
        max_blue > 200,
        "expected strong blue from Ocean Ice under chase, got {max_blue}"
    );

    // Layer independent Spot Colors + Spot FX concurrently with Tubes without clobbering Tubes
    let sc_spot_fire = show
        .scenes
        .iter()
        .find(|s| s.id == "sc_spot_col_fire")
        .unwrap();
    let sc_spot_chase = show
        .scenes
        .iter()
        .find(|s| s.id == "sc_spot_chase")
        .unwrap();
    rt.trigger_scene(sc_spot_fire, 2.5);
    rt.trigger_scene(sc_spot_chase, 2.5);
    let f_spots_a = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 3.0,
            frame_index: 4,
        },
        &rt,
        &mut qs,
    );
    let f_spots_b = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 3.5,
            frame_index: 5,
        },
        &rt,
        &mut qs,
    );
    // Spots occupy U1.293..308 (0-based indices 292..308; 4ch RGB + Master Dimmer each)
    let spot_max_red = (0..4)
        .map(|s| f_spots_a.universes[0].dmx[292 + s * 4])
        .max()
        .unwrap_or(0);
    let spot_max_dim = (0..4)
        .map(|s| f_spots_a.universes[0].dmx[292 + s * 4 + 3])
        .max()
        .unwrap_or(0);
    assert!(
        spot_max_red > 200,
        "expected strong red from Fire palette on Spots, got {spot_max_red}"
    );
    assert!(
        spot_max_dim > 200,
        "expected active dimmer from Spot 4-Step Chase, got {spot_max_dim}"
    );
    assert_ne!(
        &f_spots_a.universes[0].dmx[292..308],
        &f_spots_b.universes[0].dmx[292..308],
        "Spot 4-Step Chase must animate over time"
    );
    // Tubes must still output strong Ocean Ice blue concurrently
    let tubes_blue_still = (0..4)
        .flat_map(|tube| (0..24).map(move |c| (tube, c)))
        .map(|(tube, c)| f_spots_a.universes[0].dmx[tube * 73 + c * 3 + 2])
        .max()
        .unwrap_or(0);
    assert!(
        tubes_blue_still > 200,
        "Tubes Ocean Ice blue must remain active alongside Spots"
    );
}

#[test]
fn kick_flash_overlays_without_washing_out_fx_and_fx_speed_mod_accelerates_phase() {
    use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
    use taktlight_engine::state::runtime::{AudioReactiveRuntime, RuntimeControl};

    let demo_xml = include_str!("../../../examples/live_control_demo.takt.xml");
    let show = deserialize_show_xml(demo_xml).expect("parse demo show");
    let lib = taktlight_engine::ofl::library::FixtureLibrary::load(None);
    let plan = taktlight_engine::show::compiler::compile_render_plan(1, &show, &lib)
        .expect("compile demo show");

    let sc_dim = show.scenes.iter().find(|s| s.id == "sc_dim_full").unwrap();
    let sc_ocean = show.scenes.iter().find(|s| s.id == "sc_col_ocean").unwrap();
    let sc_chase = show
        .scenes
        .iter()
        .find(|s| s.id == "sc_step_chase")
        .unwrap();

    let mut rt = RuntimeControl::new();
    rt.set_live_bpm(120.0, 0.0);
    rt.trigger_scene(sc_dim, 0.0);
    rt.trigger_scene(sc_ocean, 0.0);
    rt.trigger_scene(sc_chase, 0.0);

    let mut qs = QuantizerState::default();
    let base_frame = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 1.0,
            frame_index: 1,
        },
        &rt,
        &mut qs,
    );

    // Enable Kick Flash at full pulse: must preserve blue dominance over red (not flat 255/255/255 white)
    rt.set_audio_reactive_runtime(AudioReactiveRuntime {
        enabled: true,
        kick_flash_enabled: true,
        kick_pulse: 1.0,
        ..Default::default()
    });
    let flash_frame = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 1.0,
            frame_index: 2,
        },
        &rt,
        &mut qs,
    );
    let mut found_blue_dominant_cell = false;
    let mut found_contrast_between_cells = false;
    let mut min_dim = 255u8;
    let mut max_dim = 0u8;
    for c in 0..16 {
        let r = flash_frame.universes[0].dmx[c * 4];
        let b = flash_frame.universes[0].dmx[c * 4 + 2];
        let d = flash_frame.universes[0].dmx[c * 4 + 3];
        if b > r.saturating_add(40) {
            found_blue_dominant_cell = true;
        }
        min_dim = min_dim.min(d);
        max_dim = max_dim.max(d);
    }
    if max_dim > min_dim.saturating_add(40) {
        found_contrast_between_cells = true;
    }
    assert!(
        found_blue_dominant_cell,
        "Kick Flash overlay should preserve Ocean Ice blue hue rather than overwriting to flat white"
    );
    assert!(
        found_contrast_between_cells,
        "Kick Flash overlay should preserve chase contrast (min_dim={min_dim}, max_dim={max_dim})"
    );

    // Enable fx_speed_mod_depth with high RMS/bass energy:
    // At the exact same timestamp (dt=0), integrated phase must NOT teleport;
    // advancing forward in time must accelerate phase ahead of an unmodulated run.
    let mut qs_base = qs.clone();
    let base_next = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 1.05,
            frame_index: 3,
        },
        &rt,
        &mut qs_base,
    );
    rt.set_audio_reactive_runtime(AudioReactiveRuntime {
        enabled: true,
        fx_speed_mod_depth: 1.0,
        rms_level: 1.0,
        bass_energy: 1.0,
        ..Default::default()
    });
    let mod_same_t = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 1.0,
            frame_index: 3,
        },
        &rt,
        &mut qs,
    );
    assert_eq!(
        base_frame.universes[0].dmx, mod_same_t.universes[0].dmx,
        "fx_speed_mod_depth must integrate smoothly without teleporting at dt=0"
    );
    let mod_next = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 1.05,
            frame_index: 4,
        },
        &rt,
        &mut qs,
    );
    assert_ne!(
        base_next.universes[0].dmx, mod_next.universes[0].dmx,
        "fx_speed_mod_depth must accelerate live FX phase as time advances"
    );
}

#[test]
fn example_demo_energy_autopilot_profiles_parse_and_drive_both_dimmer_and_color_only_scenes() {
    use taktlight_engine::audio::autopilot::DEFAULT_AUTOPILOT_BANK;
    use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
    use taktlight_engine::state::runtime::{PaletteOverrideRuntime, RuntimeControl};

    let demo_xml = include_str!("../../../examples/live_control_demo.takt.xml");
    let show = deserialize_show_xml(demo_xml).expect("parse examples/live_control_demo.takt.xml");
    assert_eq!(show.energy_profiles.len(), 1);
    assert_eq!(show.energy_profiles[0].id, "ep_default");
    assert_eq!(show.bank_energy_tiers.len(), 4);
    assert_eq!(
        show.autopilot_color_banks,
        vec!["Colors".to_string(), "Spot Colors".to_string()]
    );
    let resolved = taktlight_engine::audio::autopilot::resolve_show_autopilot_profile(
        &show.energy_profiles,
        &show.scenes,
        &show.fx_library,
        &show.bank_energy_tiers,
        &show.autopilot_color_banks,
    );
    assert_eq!(resolved.silence.scene_ids.len(), 4);
    assert_eq!(resolved.low.scene_ids.len(), 6);
    assert_eq!(resolved.medium.scene_ids.len(), 6);
    assert_eq!(resolved.high.scene_ids.len(), 7);
    assert_eq!(resolved.color_scene_ids.len(), 18);
    assert_eq!(
        resolved
            .color_scene_palettes
            .get("sc_col_fire")
            .map(String::as_str),
        Some("pal_fire")
    );
    assert_eq!(
        resolved
            .color_scene_palettes
            .get("sc_col_aurora")
            .map(String::as_str),
        Some("pal_aurora")
    );

    let lib = taktlight_engine::ofl::library::FixtureLibrary::load(None);
    let plan = taktlight_engine::show::compiler::compile_render_plan(1, &show, &lib)
        .expect("compile demo show");

    // 1. Dimmer-only scene (sc_step_chase) in Auto-Pilot with Fire palette override lights up with red/orange DMX
    let sc_chase = show
        .scenes
        .iter()
        .find(|s| s.id == "sc_step_chase")
        .unwrap();
    let mut rt = RuntimeControl::new();
    rt.set_live_bpm(128.0, 0.0);
    rt.autopilot_managed_bank = Some(DEFAULT_AUTOPILOT_BANK.into());
    rt.trigger_scene_in_bank_with_fade(sc_chase, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 0.0);
    rt.palette_override = Some(PaletteOverrideRuntime {
        target_bank: Some(DEFAULT_AUTOPILOT_BANK.into()),
        target_scene_id: Some(sc_chase.id.clone()),
        prev_palette_id: None,
        active_palette_id: Some("pal_fire".into()),
        fade_start_t_sec: 0.0,
        fade_duration_sec: 0.0,
    });
    let mut qs = QuantizerState::default();
    let f_chase = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 0.5,
            frame_index: 1,
        },
        &rt,
        &mut qs,
    );
    assert!(
        f_chase.universes[0].dmx.iter().any(|&v| v > 100),
        "dimmer-only Auto-Pilot scene with palette override must emit visible DMX output"
    );

    // 2. Color-only scene (sc_plasma_2d) in Auto-Pilot without manual dimmer scene emits visible DMX output
    let sc_plasma = show.scenes.iter().find(|s| s.id == "sc_plasma_2d").unwrap();
    let mut rt2 = RuntimeControl::new();
    rt2.set_live_bpm(128.0, 0.0);
    rt2.autopilot_managed_bank = Some(DEFAULT_AUTOPILOT_BANK.into());
    rt2.trigger_scene_in_bank_with_fade(sc_plasma, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 0.0);
    let f_plasma = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 0.5,
            frame_index: 2,
        },
        &rt2,
        &mut qs,
    );
    assert!(
        f_plasma.universes[0].dmx.iter().any(|&v| v > 50),
        "color-only Auto-Pilot scene must supply base dimmer and emit visible DMX output"
    );

    // 3. All 7 dedicated High FX scenes produce bright, cohesive animated output with consistent energy
    let mut high_avg_luma = Vec::new();
    for sid in [
        "sc_hi_drop_wave",
        "sc_hi_burst_chase",
        "sc_hi_fast_pinwheel",
        "sc_hi_laser_sweep",
        "sc_saw_drop",
        "sc_hi_plasma_surge",
        "sc_hi_shatter_pulse",
    ] {
        let sc = show
            .scenes
            .iter()
            .find(|s| s.id == sid)
            .expect("high scene exists");
        let mut rth = RuntimeControl::new();
        rth.set_live_bpm(128.0, 0.0);
        rth.autopilot_managed_bank = Some(DEFAULT_AUTOPILOT_BANK.into());
        rth.trigger_scene_in_bank_with_fade(sc, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 0.0);
        rth.palette_override = Some(PaletteOverrideRuntime {
            target_bank: Some(DEFAULT_AUTOPILOT_BANK.into()),
            target_scene_id: Some(sc.id.clone()),
            prev_palette_id: None,
            active_palette_id: Some("pal_fire".into()),
            fade_start_t_sec: 0.0,
            fade_duration_sec: 0.0,
        });
        let fa = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.25,
                frame_index: 10,
            },
            &rth,
            &mut qs,
        );
        let fb = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.50,
                frame_index: 11,
            },
            &rth,
            &mut qs,
        );
        assert_ne!(
            fa.universes[0].dmx, fb.universes[0].dmx,
            "{sid} must animate cleanly"
        );
        assert_eq!(
            fa.universes[0].dmx[72], 255,
            "{sid} must keep full fixture master dimmer"
        );
        let mut peak_rgb = 0u8;
        let mut sum_rgb = 0u64;
        let mut count_rgb = 0u64;
        for k in 0..32 {
            let t = 0.03125 * (k as f64) * (60.0 / 128.0) * 4.0;
            let f = Engine::evaluate_frame(
                &plan,
                &ClockInput {
                    t_sec: t,
                    frame_index: 20 + k as u64,
                },
                &rth,
                &mut qs,
            );
            for tube in 0..4 {
                let base = tube * 73;
                for &v in &f.universes[0].dmx[base..base + 72] {
                    peak_rgb = peak_rgb.max(v);
                    sum_rgb += v as u64;
                    count_rgb += 1;
                }
            }
        }
        assert!(
            peak_rgb > 200,
            "{sid} must hit bright peak output across cycle (got {peak_rgb})"
        );
        high_avg_luma.push((sid, (sum_rgb as f64) / (count_rgb as f64)));
    }
    let min_avg = high_avg_luma
        .iter()
        .map(|(_, a)| *a)
        .fold(f64::INFINITY, f64::min);
    let max_avg = high_avg_luma
        .iter()
        .map(|(_, a)| *a)
        .fold(0.0_f64, f64::max);
    assert!(
        max_avg / min_avg.max(1.0) < 1.65,
        "High FX scenes should have cohesive average energy (got {high_avg_luma:?})"
    );
}

#[test]
fn demo_show_autopilot_drives_both_tube_and_spot_role_lanes_concurrently() {
    use taktlight_engine::audio::autopilot::{
        resolve_show_autopilot_profile_with_show, EnergyAutoPilotConfig, EnergyAutoPilotController,
        DEFAULT_AUTOPILOT_COLOR_BANK,
    };
    use taktlight_engine::audio::energy::EnergyTier;
    use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
    use taktlight_engine::show::patch::FixtureRole;
    use taktlight_engine::state::runtime::{PaletteOverrideRuntime, RuntimeControl};

    let demo_xml = include_str!("../../../examples/live_control_demo.takt.xml");
    let show = deserialize_show_xml(demo_xml).expect("parse examples/live_control_demo.takt.xml");
    let lib = taktlight_engine::ofl::library::FixtureLibrary::load(None);
    let plan = taktlight_engine::show::compiler::compile_render_plan(1, &show, &lib)
        .expect("compile demo show");

    let resolved = resolve_show_autopilot_profile_with_show(
        &show.energy_profiles,
        &show.scenes,
        &show.fx_library,
        &show.color_palettes,
        &show.bank_energy_tiers,
        &show.autopilot_color_banks,
        &show.patch,
        &show.groups,
        plan.cell_count as usize,
    );
    assert!(
        resolved.role_pools.contains_key(&FixtureRole::PixelBar),
        "Tube scenes must route into PixelBar role lane"
    );
    assert!(
        resolved.role_pools.contains_key(&FixtureRole::Wash),
        "Spot scenes must route into Wash role lane"
    );
    assert_eq!(resolved.role_pools[&FixtureRole::PixelBar].high.len(), 7);
    assert!(
        !resolved.role_pools[&FixtureRole::Wash].low.is_empty()
            && !resolved.role_pools[&FixtureRole::Wash].medium.is_empty()
            && !resolved.role_pools[&FixtureRole::Wash].high.is_empty(),
        "Wash role lane must be populated across Low/Medium/High"
    );
    assert_eq!(
        resolved
            .role_color_scene_ids
            .get(&FixtureRole::PixelBar)
            .map(Vec::len),
        Some(12),
        "Tube Colors bank must partition into PixelBar color lane"
    );
    assert_eq!(
        resolved
            .role_color_scene_ids
            .get(&FixtureRole::Wash)
            .map(Vec::len),
        Some(6),
        "Spot Colors bank must partition into Wash color lane"
    );
    assert!(
        resolved.color_scene_ids.is_empty(),
        "All demo color scenes target a single fixture role"
    );

    let valid_scenes: Vec<String> = plan.scenes.iter().map(|s| s.id.clone()).collect();
    let valid_pals: Vec<String> = plan.color_palettes.iter().map(|p| p.id.clone()).collect();
    let mut ctrl = EnergyAutoPilotController::new(99);
    let dec = ctrl.configure(
        EnergyAutoPilotConfig {
            enabled: true,
            profile_id: Some(resolved.id.clone()),
            tier_locked: false,
            forced_tier: Some(EnergyTier::Medium),
            resume_if_paused: true,
        },
        1.0,
        false,
        Some(&resolved),
        &valid_scenes,
        &valid_pals,
        0.0,
    );

    let status = ctrl.status(Some(&resolved));
    assert!(status
        .active_role_scenes
        .contains_key(&FixtureRole::PixelBar));
    assert!(status.active_role_scenes.contains_key(&FixtureRole::Wash));
    assert!(
        status
            .active_role_color_scenes
            .contains_key(&FixtureRole::PixelBar),
        "PixelBar role color lane must be active"
    );
    assert!(
        status
            .active_role_color_scenes
            .contains_key(&FixtureRole::Wash),
        "Wash role color lane must be active (Spot Colors)"
    );
    assert!(
        status.active_role_color_scenes[&FixtureRole::Wash].starts_with("sc_spot_col_"),
        "Wash color lane must select from Spot Colors (got {})",
        status.active_role_color_scenes[&FixtureRole::Wash]
    );

    // Cycle Next Color across several steps and verify matching palettes stay synchronized
    let mut matched_palette_syncs = 0usize;
    let mut spot_colors_seen = std::collections::BTreeSet::new();
    spot_colors_seen.insert(status.active_role_color_scenes[&FixtureRole::Wash].clone());
    for step in 1..=12 {
        let next_dec = ctrl.trigger_next(
            taktlight_engine::audio::autopilot::AutoPilotNextKind::Color,
            &resolved,
            &valid_scenes,
            &valid_pals,
            step as f64 * 16.0,
        );
        let st = ctrl.status(Some(&resolved));
        let tube_col = st
            .active_role_color_scenes
            .get(&FixtureRole::PixelBar)
            .unwrap();
        let spot_col = st.active_role_color_scenes.get(&FixtureRole::Wash).unwrap();
        spot_colors_seen.insert(spot_col.clone());
        assert!(
            next_dec
                .role_color_actions
                .iter()
                .any(|a| a.role == FixtureRole::Wash && a.trigger_color_scene_id.is_some()),
            "Next Color must emit a Wash role color action"
        );
        if let Some(tube_pal) = resolved.color_scene_palettes.get(tube_col) {
            let spot_has_matching = resolved.role_color_scene_ids[&FixtureRole::Wash]
                .iter()
                .any(|sid| resolved.color_scene_palettes.get(sid) == Some(tube_pal));
            if spot_has_matching {
                assert_eq!(
                    resolved.color_scene_palettes.get(spot_col),
                    Some(tube_pal),
                    "Spot Color lane must match Tube palette {tube_pal} when available (got {spot_col})"
                );
                matched_palette_syncs += 1;
            }
        }
    }
    assert!(
        spot_colors_seen.len() >= 3,
        "Spot Color lane should rotate across multiple Spot Colors scenes (saw {spot_colors_seen:?})"
    );
    assert!(
        matched_palette_syncs >= 1,
        "Expected at least one matched palette sync between Colors and Spot Colors"
    );

    let mut rt = RuntimeControl::new();
    rt.set_live_bpm(128.0, 0.0);
    rt.autopilot_managed_bank = Some(dec.managed_bank.clone());
    if let Some(ref cid) = dec.trigger_color_scene_id {
        let csc = plan.scenes.iter().find(|s| s.id == *cid).unwrap();
        rt.trigger_scene_in_bank_with_fade_ex(
            csc,
            Some(DEFAULT_AUTOPILOT_COLOR_BANK),
            Some(0.0),
            false,
            0.0,
        );
    }
    for action in &dec.role_color_actions {
        if let Some(ref cid) = action.trigger_color_scene_id {
            let csc = plan.scenes.iter().find(|s| s.id == *cid).unwrap();
            rt.trigger_scene_in_bank_with_fade_ex(
                csc,
                Some(&action.color_bank),
                Some(0.0),
                false,
                0.0,
            );
        }
    }
    for action in &dec.role_lane_actions {
        if let Some(ref sid) = action.trigger_scene_id {
            let sc = plan.scenes.iter().find(|s| s.id == *sid).unwrap();
            rt.trigger_scene_in_bank_with_fade_ex(
                sc,
                Some(&action.managed_bank),
                Some(0.0),
                false,
                0.0,
            );
            rt.autopilot_role_banks.push(action.managed_bank.clone());
        }
    }
    if dec.palette_override_changed {
        rt.palette_override = Some(PaletteOverrideRuntime {
            target_bank: Some(dec.managed_bank.clone()),
            target_scene_id: None,
            prev_palette_id: dec.prev_palette_id.clone(),
            active_palette_id: dec.active_palette_id.clone(),
            fade_start_t_sec: 0.0,
            fade_duration_sec: 0.0,
        });
    }

    let mut qs = QuantizerState::default();
    let f1 = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 0.5,
            frame_index: 1,
        },
        &rt,
        &mut qs,
    );
    let f2 = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 1.0,
            frame_index: 2,
        },
        &rt,
        &mut qs,
    );

    let tubes_energy: u32 = f1.universes[0].dmx[0..292].iter().map(|&v| v as u32).sum();
    let spots_energy: u32 = f1.universes[0].dmx[292..308]
        .iter()
        .map(|&v| v as u32)
        .sum();
    assert!(
        tubes_energy > 500,
        "Tubes must emit bright DMX under Auto-Pilot (got {tubes_energy})"
    );
    assert!(
        spots_energy > 200,
        "Spots must emit bright color-synced DMX under Auto-Pilot (got {spots_energy})"
    );
    // Verify Spots are actually colored (not monochrome neutral white unless Crisp White was picked)
    let initial_spot_col = status.active_role_color_scenes[&FixtureRole::Wash].as_str();
    if initial_spot_col != "sc_spot_col_white" {
        let spot_has_chroma = (0..4).any(|i| {
            let base = 292 + i * 4;
            let r = f1.universes[0].dmx[base];
            let g = f1.universes[0].dmx[base + 1];
            let b = f1.universes[0].dmx[base + 2];
            r.max(g).max(b).saturating_sub(r.min(g).min(b)) > 20
        });
        assert!(
            spot_has_chroma,
            "Spots must emit chromatic RGB from Spot Colors scene {initial_spot_col} (dmx={:?})",
            &f1.universes[0].dmx[292..308]
        );
    }
    assert_ne!(
        &f1.universes[0].dmx[292..308],
        &f2.universes[0].dmx[292..308],
        "Spots must animate under Auto-Pilot"
    );
}

#[test]
fn rust_parses_v1_3_auto_timeline_fixture_parity() {
    use taktlight_engine::audio::energy::EnergyTier;
    use taktlight_engine::show::xml::{ClipSourceKind, TrackType};
    use taktlight_engine::show::{AutoScope, AutoTrackMode, SectionKind};

    let xml = r##"<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="1.3" name="V13 Parity" bpm="128">
  <NetworkOutputs frame_rate_hz="44" adapter="auto" offline_fallback="true" artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0" />
  </NetworkOutputs>
  <Palettes>
    <ColorPalette id="pal_sunset" name="Sunset" hex_start="#FF2200" hex_end="#2200FF" colors="#FF2200,#2200FF" />
  </Palettes>
  <Patch>
    <FixtureInstance id="fx_001" profile="age/rlcv3_8_segment_tube.json" mode="34ch Pixel Mode" name="Tube 1" universe="1" address="1" channel_count="34">
      <GridPos x="0.25" y="0.5" rotation="0" scale_x="0.3" scale_y="0.05" />
      <Calibration gamma="2.2" min_dimmer_dmx="0" max_dimmer_dmx="255" white_mode="replace" white_gain="1" />
    </FixtureInstance>
  </Patch>
  <Groups>
    <Group id="grp_1" name="Front" order="linear">
      <Target ref="fx_001:0..7" />
    </Group>
  </Groups>
  <FxLibrary>
    <FxBlock id="blk_1" name="Wash" target_group="grp_1" duration_beats="4" loop_block="true">
      <StaticTrait trait="color" op="ltp" palette_ref="pal_sunset" />
    </FxBlock>
  </FxLibrary>
  <Scenes>
    <Scene id="sc_1" name="Red Bed" bank="Color" priority="10" fade_in_sec="0.2" fade_out_sec="0.2" duration_value="4" duration_unit="beats">
      <BlockRef ref="blk_1" />
    </Scene>
  </Scenes>
  <Timelines>
    <Timeline id="tl_1" name="Song" duration_sec="60" grid_offset_sec="0.12">
      <TempoMap>
        <Tempo at_sec="0" bpm="128" />
      </TempoMap>
      <AutoTimeline seed="42" profile_id="ep_default" excluded_tiers="silence" scope="full" track_mode="replace_generated" beats_per_bar="4" phrase_bars="8" color_underlay="true" role_split="true" markers="true" curves="true" accents="false" accent_density="0.5" snare_accents="false" drop_hits="true">
        <Zone id="z_1" start_sec="0" end_sec="15.12" section="intro" detected_tier="low" />
        <Zone id="z_2" start_sec="15.12" end_sec="30.12" section="build" detected_tier="medium" tier_override="high" user_edited="true" />
      </AutoTimeline>
      <Track id="auto_color" name="Auto Color" track_type="color">
        <Clip ref_scene="sc_1" palette_override="pal_sunset" start_sec="0" duration_sec="7.5" fade_in_sec="0.2" fade_out_sec="0.2" />
      </Track>
    </Timeline>
  </Timelines>
</TaktLightShow>"##;

    let show = deserialize_show_xml(xml).expect("parse v1.3 parity");
    let tl = &show.timelines[0];
    assert_eq!(tl.auto_zones.len(), 2);
    assert_eq!(tl.auto_zones[0].section, SectionKind::Intro);
    assert_eq!(tl.auto_zones[0].detected_tier, EnergyTier::Low);
    assert_eq!(tl.auto_zones[1].section, SectionKind::Build);
    assert_eq!(tl.auto_zones[1].tier_override, Some(EnergyTier::High));
    assert!(tl.auto_zones[1].user_edited);
    let settings = tl.auto_settings.as_ref().expect("settings");
    assert_eq!(settings.seed, 42);
    assert_eq!(settings.profile_id.as_deref(), Some("ep_default"));
    assert_eq!(settings.excluded_tiers, vec![EnergyTier::Silence]);
    assert_eq!(settings.scope, AutoScope::Full);
    assert_eq!(settings.track_mode, AutoTrackMode::ReplaceGenerated);
    assert_eq!(tl.tracks[0].track_type, TrackType::Color);
    assert_eq!(
        tl.tracks[0].clips[0].source_kind(),
        ClipSourceKind::Scene("sc_1")
    );
    assert_eq!(
        tl.tracks[0].clips[0].palette_override.as_deref(),
        Some("pal_sunset")
    );
}
