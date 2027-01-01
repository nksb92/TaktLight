use proptest::prelude::*;
use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
use taktlight_engine::mixer::quantizer::{extract_rgbw, quantize_value_u16, quantize_value_u8};
use taktlight_engine::mixer::traits::MergeOp;
use taktlight_engine::ofl::library::{validate_and_parse_ofl, FixtureLibrary};
use taktlight_engine::show::compiler::compile_render_plan;
use taktlight_engine::show::patch::{FixtureCalibration, WhiteMode};
use taktlight_engine::show::xml::{
    deserialize_show_xml, serialize_show_xml, ColorPaletteDef, DimmerPaletteDef, ShowState,
};
use taktlight_engine::state::runtime::RuntimeControl;

fn arb_merge_op() -> impl Strategy<Value = MergeOp> {
    prop_oneof![
        Just(MergeOp::Htp),
        Just(MergeOp::Ltp),
        Just(MergeOp::Add),
        Just(MergeOp::Scale),
    ]
}

fn arb_white_mode() -> impl Strategy<Value = WhiteMode> {
    prop_oneof![
        Just(WhiteMode::Off),
        Just(WhiteMode::Add),
        Just(WhiteMode::Replace),
    ]
}

proptest! {
    #[test]
    fn prop_mixer_merge_ops_always_stay_in_unit_interval(
        initial in -2.0f32..3.0f32,
        ops in prop::collection::vec((arb_merge_op(), -2.0f32..3.0f32, -1.0f32..2.0f32), 1..16),
    ) {
        let mut scalar = initial.clamp(0.0, 1.0);
        let mut color = [scalar, scalar, scalar];
        for (op, val, alpha) in ops {
            scalar = op.apply_scalar(scalar, val, alpha);
            prop_assert!(scalar.is_finite() && (0.0..=1.0).contains(&scalar));

            color = op.apply_color(color, [val, val * 0.5, 1.0 - val], alpha);
            for ch in color {
                prop_assert!(ch.is_finite() && (0.0..=1.0).contains(&ch));
            }
        }
    }

    #[test]
    fn prop_quantizer_monotonic_and_exact_zero(
        v1 in 0.0f32..=1.0f32,
        v2 in 0.0f32..=1.0f32,
        gamma in 0.2f32..4.0f32,
        min_dmx in 0u8..=120u8,
        span in 0u8..=135u8,
        apply_deadzone in any::<bool>(),
    ) {
        let max_dmx = min_dmx.saturating_add(span);
        let (lo, hi) = if v1 <= v2 { (v1, v2) } else { (v2, v1) };

        // Exact zero invariant (must bypass min_dimmer_dmx deadzone)
        prop_assert_eq!(quantize_value_u8(0.0, gamma, min_dmx, max_dmx, apply_deadzone), 0);
        prop_assert_eq!(quantize_value_u16(0.0, gamma, min_dmx, max_dmx, apply_deadzone), 0);

        // Monotonicity for u8
        let q_lo = quantize_value_u8(lo, gamma, min_dmx, max_dmx, apply_deadzone);
        let q_hi = quantize_value_u8(hi, gamma, min_dmx, max_dmx, apply_deadzone);
        prop_assert!(q_lo <= q_hi, "u8 not monotonic: lo={lo}->{q_lo}, hi={hi}->{q_hi}");

        // Monotonicity for u16
        let u16_lo = quantize_value_u16(lo, gamma, min_dmx, max_dmx, apply_deadzone);
        let u16_hi = quantize_value_u16(hi, gamma, min_dmx, max_dmx, apply_deadzone);
        prop_assert!(u16_lo <= u16_hi, "u16 not monotonic: lo={lo}->{u16_lo}, hi={hi}->{u16_hi}");
    }

    #[test]
    fn prop_extract_rgbw_bounded(
        r in -0.5f32..1.5f32,
        g in -0.5f32..1.5f32,
        b in -0.5f32..1.5f32,
        mode in arb_white_mode(),
        white_gain in 0.0f32..2.5f32,
        gamma in 0.2f32..4.0f32,
    ) {
        let (ro, go, bo, wo) = extract_rgbw(r, g, b, mode, white_gain, gamma);
        for ch in [ro, go, bo, wo] {
            prop_assert!(ch.is_finite() && (0.0..=1.0).contains(&ch));
        }
    }

    #[test]
    fn prop_show_xml_roundtrip_is_lossless(
        bpm in 40.0f32..240.0f32,
        dim_start in 0.0f32..=1.0f32,
        dim_end in 0.0f32..=1.0f32,
        r in 0u8..=255u8,
        g in 0u8..=255u8,
        b in 0u8..=255u8,
        gamma in 0.5f32..3.5f32,
        min_dmx in 0u8..=64u8,
    ) {
        let mut show = ShowState::default();
        show.name = "PropTest Show".to_string();
        show.bpm = (bpm * 100.0).round() / 100.0;
        let hex = format!("#{r:02X}{g:02X}{b:02X}");
        show.color_palettes.push(ColorPaletteDef {
            id: "pal_prop".to_string(),
            name: "Generated".to_string(),
            hex_start: hex.clone(),
            hex_end: "#FFFFFF".to_string(),
            colors: vec![hex, "#FFFFFF".to_string()],
        });
        show.dimmer_palettes.push(DimmerPaletteDef {
            id: "dim_prop".to_string(),
            name: "Generated Dim".to_string(),
            value_start: (dim_start * 1000.0).round() / 1000.0,
            value_end: (dim_end * 1000.0).round() / 1000.0,
        });
        if let Some(fx) = show.patch.first_mut() {
            fx.calibration = FixtureCalibration {
                gamma: (gamma * 100.0).round() / 100.0,
                min_dimmer_dmx: min_dmx,
                max_dimmer_dmx: 255,
                white_mode: WhiteMode::Replace,
                white_gain: 1.0,
            };
        }

        let xml = serialize_show_xml(&show).expect("serialize show");
        let parsed = deserialize_show_xml(&xml).expect("deserialize show");

        prop_assert_eq!(parsed.name, show.name);
        prop_assert!((parsed.bpm - show.bpm).abs() < 1e-3);
        prop_assert_eq!(parsed.color_palettes.len(), show.color_palettes.len());
        prop_assert_eq!(&parsed.color_palettes[0].colors, &show.color_palettes[0].colors);
        prop_assert_eq!(parsed.dimmer_palettes.len(), show.dimmer_palettes.len());
        prop_assert!((parsed.dimmer_palettes[0].value_start - show.dimmer_palettes[0].value_start).abs() < 1e-3);
        prop_assert!((parsed.dimmer_palettes[0].value_end - show.dimmer_palettes[0].value_end).abs() < 1e-3);
    }
}

#[test]
fn golden_frame_reference_show_deterministic_dmx() {
    let reference_xml = r##"<?xml version="1.0" encoding="UTF-8"?>
<TaktLightShow version="1.3" name="Golden Reference Show" bpm="120">
  <NetworkOutputs frame_rate_hz="44" adapter="auto" offline_fallback="true" artsync="true">
    <Universe id="1" protocol="artnet" mode="broadcast" net="0" subnet="0" uni="0" />
  </NetworkOutputs>
  <Palettes>
    <ColorPalette id="pal_fire" name="Fire" hex_start="#FF2200" hex_end="#00CCFF" colors="#FF2200,#FFAA00,#00CCFF" />
  </Palettes>
  <Patch>
    <FixtureInstance id="fx_tube" profile="standard/rlcv3.json" mode="4 Segments (RGB + Dimmer)" name="Golden Tube" universe="1" address="1" channel_count="13">
      <GridPos x="0.5" y="0.5" rotation="0" scale_x="0.4" scale_y="0.05" />
      <Calibration gamma="2.2" min_dimmer_dmx="0" max_dimmer_dmx="255" white_mode="off" white_gain="1" />
    </FixtureInstance>
  </Patch>
  <Groups>
    <Group id="grp_tube" name="Tube Group" order="linear">
      <Target ref="fx_tube" />
    </Group>
  </Groups>
  <FxLibrary>
    <FxBlock id="blk_wave" name="Sine Color Wave" target_group="grp_tube" duration_beats="4" loop_block="true">
      <StaticTrait trait="color" op="ltp" palette_ref="pal_fire" />
      <Curve1D trait="dimmer" op="htp" waveform="sine" amplitude="0.5" offset="0.5" rate_beats="2" phase_spread_deg="180" />
    </FxBlock>
  </FxLibrary>
  <Scenes>
    <Scene id="sc_golden" name="Golden Scene" bank="Bank 1" priority="10" fade_in_sec="0" fade_out_sec="0">
      <BlockRef ref="blk_wave" />
    </Scene>
  </Scenes>
</TaktLightShow>
"##;

    let show = deserialize_show_xml(reference_xml).expect("parse reference show");
    let library = FixtureLibrary::load(None);
    let plan = compile_render_plan(1, &show, &library).expect("compile render plan");

    let mut runtime = RuntimeControl::default();
    runtime.trigger_scene(&show.scenes[0], 0.0);

    let mut q_state = QuantizerState::default();
    let sample_times = [0.0_f64, 0.25, 0.5, 1.0];
    let mut frames_snapshot: Vec<(f64, Vec<u8>)> = Vec::new();

    for (idx, &t) in sample_times.iter().enumerate() {
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: t,
                frame_index: idx as u64,
            },
            &runtime,
            &mut q_state,
        );
        let slice = frame.universes[0].dmx[0..13].to_vec();
        assert!(
            slice.iter().any(|&v| v > 0),
            "expected non-zero DMX output at t={t}"
        );
        frames_snapshot.push((t, slice));
    }

    // Verify path-independent evaluation after non-contiguous backward jump
    let jumped = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 0.25,
            frame_index: 99,
        },
        &runtime,
        &mut q_state,
    );
    assert_eq!(jumped.universes[0].dmx[0..13], frames_snapshot[1].1[..]);

    insta::assert_debug_snapshot!("golden_reference_show_dmx", frames_snapshot);
}

#[test]
fn ofl_synthetic_conformance_archetypes() {
    let library = FixtureLibrary::load(None);
    let rlcv3 = library
        .get_entry("standard/rlcv3.json")
        .expect("built-in RLCV3 profile must load");
    assert!(!rlcv3.expanded_modes.is_empty());

    let archetypes: [(&str, &str, usize); 4] = [
        (
            "rgbw_par",
            r#"{
              "name": "Synthetic RGBW Par",
              "categories": ["Color Changer"],
              "meta": { "authors": ["TaktLight Test"], "createDate": "2026-01-01", "lastModifyDate": "2026-01-01" },
              "availableChannels": {
                "Dimmer": { "capability": { "type": "Intensity" } },
                "Red": { "capability": { "type": "ColorIntensity", "color": "Red" } },
                "Green": { "capability": { "type": "ColorIntensity", "color": "Green" } },
                "Blue": { "capability": { "type": "ColorIntensity", "color": "Blue" } },
                "White": { "capability": { "type": "ColorIntensity", "color": "White" } }
              },
              "modes": [{ "name": "5ch", "channels": ["Dimmer", "Red", "Green", "Blue", "White"] }]
            }"#,
            5,
        ),
        (
            "dimmer_16bit_strobe",
            r#"{
              "name": "Synthetic 16-bit Strobe",
              "categories": ["Dimmer", "Strobe"],
              "meta": { "authors": ["TaktLight Test"], "createDate": "2026-01-01", "lastModifyDate": "2026-01-01" },
              "availableChannels": {
                "Dimmer": {
                  "fineChannelAliases": ["Dimmer Fine"],
                  "capability": { "type": "Intensity" }
                },
                "Shutter": {
                  "capabilities": [
                    { "dmxRange": [0, 15], "type": "ShutterStrobe", "shutterEffect": "Closed" },
                    { "dmxRange": [16, 127], "type": "ShutterStrobe", "shutterEffect": "Strobe", "speedStart": "1Hz", "speedEnd": "20Hz" },
                    { "dmxRange": [128, 220], "type": "ShutterStrobe", "shutterEffect": "Strobe", "randomTiming": true, "speedStart": "1Hz", "speedEnd": "15Hz" },
                    { "dmxRange": [221, 255], "type": "ShutterStrobe", "shutterEffect": "Open" }
                  ]
                }
              },
              "modes": [{ "name": "3ch", "channels": ["Dimmer", "Dimmer Fine", "Shutter"] }]
            }"#,
            3,
        ),
        (
            "color_wheel_spot",
            r##"{
              "name": "Synthetic Color Wheel Spot",
              "categories": ["Spot"],
              "meta": { "authors": ["TaktLight Test"], "createDate": "2026-01-01", "lastModifyDate": "2026-01-01" },
              "wheels": {
                "Color Wheel": {
                  "slots": [
                    { "type": "Open" },
                    { "type": "Color", "name": "Red", "colors": ["#ff0000"] },
                    { "type": "Color", "name": "Blue", "colors": ["#0000ff"] }
                  ]
                }
              },
              "availableChannels": {
                "Dimmer": { "capability": { "type": "Intensity" } },
                "Color": {
                  "capabilities": [
                    { "dmxRange": [0, 84], "type": "WheelSlot", "wheel": "Color Wheel", "slotNumber": 1 },
                    { "dmxRange": [85, 169], "type": "WheelSlot", "wheel": "Color Wheel", "slotNumber": 2 },
                    { "dmxRange": [170, 255], "type": "WheelSlot", "wheel": "Color Wheel", "slotNumber": 3 }
                  ]
                }
              },
              "modes": [{ "name": "2ch", "channels": ["Dimmer", "Color"] }]
            }"##,
            2,
        ),
        (
            "matrix_2x2_bar",
            r#"{
              "name": "Synthetic 2x2 Matrix",
              "categories": ["Pixel Bar"],
              "meta": { "authors": ["TaktLight Test"], "createDate": "2026-01-01", "lastModifyDate": "2026-01-01" },
              "matrix": { "pixelCount": [2, 2, 1] },
              "templateChannels": {
                "Red $pixelKey": { "capability": { "type": "ColorIntensity", "color": "Red" } },
                "Green $pixelKey": { "capability": { "type": "ColorIntensity", "color": "Green" } },
                "Blue $pixelKey": { "capability": { "type": "ColorIntensity", "color": "Blue" } }
              },
              "modes": [{
                "name": "12ch Matrix",
                "channels": [{
                  "insert": "matrixChannels",
                  "repeatFor": "eachPixelABC",
                  "channelOrder": "perPixel",
                  "templateChannels": ["Red $pixelKey", "Green $pixelKey", "Blue $pixelKey"]
                }]
              }]
            }"#,
            12,
        ),
    ];

    for (label, json, expected_channels) in archetypes {
        let (_def, modes) = validate_and_parse_ofl(json).unwrap_or_else(|issues| {
            panic!("archetype '{label}' failed OFL validation: {issues:?}")
        });
        assert_eq!(
            modes[0].channel_count, expected_channels,
            "unexpected channel count for '{label}'"
        );
    }
}
