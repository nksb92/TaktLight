use std::fs;
use std::path::PathBuf;

use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
use taktlight_engine::ofl::library::FixtureLibrary;
use taktlight_engine::show::compiler::compile_render_plan;
use taktlight_engine::show::xml::{deserialize_show_xml, serialize_show_xml};
use taktlight_engine::state::runtime::RuntimeControl;

fn examples_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join("examples")
}

#[test]
fn all_curated_starter_shows_parse_compile_and_evaluate_dmx() {
    let curated_files = [
        "starter_wash_rig.takt.xml",
        "pixel_bar_fx_showcase.takt.xml",
        "autopilot_club_rig.takt.xml",
        "timeline_automation_demo.takt.xml",
        "moving_head_club_rig.takt.xml",
    ];
    let library = FixtureLibrary::load(None);

    for filename in curated_files {
        let path = examples_dir().join(filename);
        let raw_xml = fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("failed to read starter show {}: {e}", path.display()));

        let show = deserialize_show_xml(&raw_xml)
            .unwrap_or_else(|e| panic!("failed to parse starter show {filename}: {e}"));
        assert!(
            !show.read_only_newer_version,
            "starter show {filename} should match current schema version"
        );
        assert!(
            !show.patch.is_empty(),
            "starter show {filename} must patch at least one fixture"
        );
        assert!(
            !show.scenes.is_empty(),
            "starter show {filename} must include scenes"
        );

        // Verify zero missing fixtures against the built-in standard library
        for fixture in &show.patch {
            assert!(
                library.get_entry(&fixture.profile).is_some(),
                "starter show {filename} references missing profile '{}'",
                fixture.profile
            );
        }

        // Verify XML round-trip
        let roundtrip_xml = serialize_show_xml(&show)
            .unwrap_or_else(|e| panic!("failed to serialize starter show {filename}: {e}"));
        let reparsed = deserialize_show_xml(&roundtrip_xml)
            .unwrap_or_else(|e| panic!("failed to re-parse starter show {filename}: {e}"));
        assert_eq!(show.patch.len(), reparsed.patch.len());
        assert_eq!(show.scenes.len(), reparsed.scenes.len());
        assert_eq!(show.timelines.len(), reparsed.timelines.len());

        // Compile RenderPlan
        let plan = compile_render_plan(1, &show, &library)
            .unwrap_or_else(|e| panic!("failed to compile starter show {filename}: {e}"));

        // Trigger the first two scenes (e.g., dimmer + color / FX) and confirm non-zero DMX output
        let mut runtime = RuntimeControl::default();
        for scene in show.scenes.iter().take(2) {
            runtime.trigger_scene(scene, 0.0);
        }
        // Also ensure at least one color scene is active if the first two were dimmers
        if let Some(color_scene) = show.scenes.iter().find(|s| {
            s.bank
                .as_deref()
                .is_some_and(|b| b.to_ascii_lowercase().contains("color") || b.contains("2D"))
        }) {
            runtime.trigger_scene(color_scene, 0.0);
        }

        let mut q_state = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 1.5,
                frame_index: 66,
            },
            &runtime,
            &mut q_state,
        );
        assert!(
            !frame.universes.is_empty(),
            "starter show {filename} must output at least one DMX universe"
        );
        assert!(
            frame.universes[0].dmx.iter().any(|&v| v > 0),
            "starter show {filename} produced all-zero DMX frame when scenes triggered"
        );
    }
}

#[test]
fn timeline_automation_demo_evaluates_curves_loops_and_markers() {
    let path = examples_dir().join("timeline_automation_demo.takt.xml");
    let raw_xml = fs::read_to_string(&path).expect("read timeline_automation_demo.takt.xml");
    let show = deserialize_show_xml(&raw_xml).expect("parse timeline_automation_demo.takt.xml");
    let library = FixtureLibrary::load(None);
    let plan = compile_render_plan(1, &show, &library).expect("compile timeline_automation_demo");

    let tl = show
        .timelines
        .first()
        .expect("timeline_automation_demo must define a timeline");
    assert!(tl.loop_region_enabled);
    assert_eq!(tl.loop_in_sec, Some(7.5));
    assert_eq!(tl.loop_out_sec, Some(22.5));
    assert_eq!(tl.markers.len(), 4);

    let mut runtime = RuntimeControl::default();
    runtime.active_timeline_id = Some(tl.id.clone());
    runtime.timeline_playing = false;

    let mut q_state = QuantizerState::default();
    for (idx, t_sec) in [2.0_f64, 11.0_f64, 17.0_f64, 25.0_f64]
        .into_iter()
        .enumerate()
    {
        runtime.timeline_playhead_sec = t_sec;
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec,
                frame_index: (idx as u64 + 1) * 44,
            },
            &runtime,
            &mut q_state,
        );
        assert!(
            frame.universes[0].dmx.iter().any(|&v| v > 0),
            "timeline_automation_demo produced all-zero DMX at t={t_sec}s"
        );
    }
}

#[test]
fn autopilot_club_rig_has_profiles_and_bank_tier_tags() {
    let path = examples_dir().join("autopilot_club_rig.takt.xml");
    let raw_xml = fs::read_to_string(&path).expect("read autopilot_club_rig.takt.xml");
    let show = deserialize_show_xml(&raw_xml).expect("parse autopilot_club_rig.takt.xml");

    assert_eq!(show.energy_profiles.len(), 2);
    assert!(show.bank_energy_tiers.len() >= 4);
    assert!(!show.autopilot_color_banks.is_empty());
}
