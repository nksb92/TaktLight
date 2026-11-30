use taktlight_engine::show::xml::{deserialize_show_xml, serialize_show_xml, FxElementDef, SequencePlaybackMode};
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
    let demo_xml = include_str!("../../../examples/live_control_demo.takt.xml");
    let show = deserialize_show_xml(demo_xml).expect("parse examples/live_control_demo.takt.xml");
    assert_eq!(show.patch.len(), 4);
    assert_eq!(show.groups.len(), 5);
    assert_eq!(show.scenes.len(), 17);
    assert_eq!(show.midi_mappings.len(), 15);

    let lib = taktlight_engine::ofl::library::FixtureLibrary::load(None);
    let plan = taktlight_engine::show::compiler::compile_render_plan(1, &show, &lib)
        .expect("compile live_control_demo.takt.xml");
    assert_eq!(plan.fixtures.len(), 4);
    assert_eq!(plan.cell_count, 16);

    // Verify Beat Step Chase modulates dimmer on top of Tubes 100% and respects Color bank switches
    use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
    use taktlight_engine::state::runtime::RuntimeControl;

    let mut rt = RuntimeControl::new();
    rt.set_live_bpm(120.0, 0.0);
    let sc_dim = show.scenes.iter().find(|s| s.id == "sc_dim_full").unwrap();
    let sc_warm = show.scenes.iter().find(|s| s.id == "sc_col_warm").unwrap();
    let sc_ocean = show.scenes.iter().find(|s| s.id == "sc_col_ocean").unwrap();
    let sc_chase = show.scenes.iter().find(|s| s.id == "sc_step_chase").unwrap();

    rt.trigger_scene(sc_dim, 0.0);
    rt.trigger_scene(sc_warm, 0.0);
    rt.trigger_scene(sc_chase, 0.0);

    let mut qs = QuantizerState::default();
    let f1 = Engine::evaluate_frame(&plan, &ClockInput { t_sec: 1.0, frame_index: 1 }, &rt, &mut qs);
    let f2 = Engine::evaluate_frame(&plan, &ClockInput { t_sec: 1.5, frame_index: 2 }, &rt, &mut qs);
    assert_ne!(f1.universes[0].dmx, f2.universes[0].dmx, "chase must animate over time");

    // Switch color bank from Warm Tungsten to Ocean Ice while Beat Step Chase is running
    rt.trigger_scene(sc_ocean, 1.5);
    let f_ocean = Engine::evaluate_frame(&plan, &ClockInput { t_sec: 2.5, frame_index: 3 }, &rt, &mut qs);
    // Ocean Ice has strong blue on active cells
    let max_blue = (0..16).map(|c| f_ocean.universes[0].dmx[c * 4 + 2]).max().unwrap_or(0);
    assert!(max_blue > 200, "expected strong blue from Ocean Ice under chase, got {max_blue}");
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
    let sc_chase = show.scenes.iter().find(|s| s.id == "sc_step_chase").unwrap();

    let mut rt = RuntimeControl::new();
    rt.set_live_bpm(120.0, 0.0);
    rt.trigger_scene(sc_dim, 0.0);
    rt.trigger_scene(sc_ocean, 0.0);
    rt.trigger_scene(sc_chase, 0.0);

    let mut qs = QuantizerState::default();
    let base_frame = Engine::evaluate_frame(
        &plan,
        &ClockInput { t_sec: 1.0, frame_index: 1 },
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
        &ClockInput { t_sec: 1.0, frame_index: 2 },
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

    // Enable fx_speed_mod_depth with high RMS/bass energy: chase phase must advance ahead of base_frame
    rt.set_audio_reactive_runtime(AudioReactiveRuntime {
        enabled: true,
        fx_speed_mod_depth: 1.0,
        rms_level: 1.0,
        bass_energy: 1.0,
        ..Default::default()
    });
    let mod_frame = Engine::evaluate_frame(
        &plan,
        &ClockInput { t_sec: 1.0, frame_index: 3 },
        &rt,
        &mut qs,
    );
    assert_ne!(
        base_frame.universes[0].dmx, mod_frame.universes[0].dmx,
        "fx_speed_mod_depth must modulate live FX phase"
    );
}
