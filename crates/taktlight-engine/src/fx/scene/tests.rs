use super::*;
use crate::engine::evaluator::ClockInput;
use crate::show::spatial::OrderRule;
use crate::show::xml::{
    ClipDef, DurationUnit, FxBlockDef, FxElementDef, SceneDef, SceneSequenceStepDef,
    SceneStackEntryDef, SequencePlaybackMode, TempoPointDef,
};
use crate::state::plan::RenderPlan;
use crate::state::runtime::RuntimeControl;

fn scene(id: &str, bank: Option<&str>, priority: i32, fade_in: f32, fade_out: f32) -> SceneDef {
    SceneDef {
        id: id.to_string(),
        name: id.to_string(),
        bank: bank.map(str::to_string),
        target_group: Some("grp_1".to_string()),
        priority,
        fade_in_sec: fade_in,
        fade_out_sec: fade_out,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_1".to_string()],
        timeline_ref: None,
        flash_mode: false,
    }
}

#[test]
fn scene_bank_auto_releases_previous_scene_in_same_bank_while_keeping_overlay_scenes() {
    let mut rt = RuntimeControl::new();
    let sc_a = scene("sc_a", Some("main"), 10, 0.0, 1.0);
    let sc_b = scene("sc_b", Some("main"), 10, 0.5, 1.0);
    let sc_overlay = scene("sc_overlay", None, 20, 0.0, 0.5);

    rt.trigger_scene(&sc_a, 1.0);
    rt.trigger_scene(&sc_overlay, 1.5);
    assert_eq!(rt.active_scenes.len(), 2);

    // Triggering sc_b in bank "main" releases sc_a at t=2.0 while sc_overlay remains active
    rt.trigger_scene(&sc_b, 2.0);
    assert_eq!(rt.active_scenes.len(), 3);

    let a_inst = rt
        .active_scenes
        .iter()
        .find(|s| s.scene_id == "sc_a")
        .unwrap();
    let b_inst = rt
        .active_scenes
        .iter()
        .find(|s| s.scene_id == "sc_b")
        .unwrap();
    let ov_inst = rt
        .active_scenes
        .iter()
        .find(|s| s.scene_id == "sc_overlay")
        .unwrap();

    assert_eq!(a_inst.release_t_sec, Some(2.0));
    assert!((a_inst.alpha_at(2.5) - 0.5).abs() < 1e-5);
    assert!(a_inst.is_finished(3.1));
    assert!(ov_inst.release_t_sec.is_none());
    assert_eq!(ov_inst.alpha_at(2.5), 1.0);
    assert!((b_inst.alpha_at(2.25) - 0.5).abs() < 1e-5);
}

#[test]
fn tap_tempo_and_live_bpm_changes_preserve_phase_continuity_without_jump() {
    let mut rt = RuntimeControl::new();
    assert_eq!(rt.beat_clock.bpm, 120.0);

    // At 120 BPM, 2.5 seconds = 5.0 beats
    let beat_before = rt.beat_clock.beat_at(2.5);
    assert!((beat_before - 5.0).abs() < 1e-6);

    // Tap tempo: 0.4s intervals -> 150 BPM
    rt.tap_tempo(2.1);
    let bpm = rt.tap_tempo(2.5);
    assert!((bpm - 150.0).abs() < 1e-3);

    // Right at tap time t=2.5s, beat position must still be 5.0 (zero jump)
    let beat_at_switch = rt.beat_clock.beat_at(2.5);
    assert!((beat_at_switch - 5.0).abs() < 1e-6);

    // 0.4s later at 150 BPM = +1.0 beat -> 6.0
    assert!((rt.beat_clock.beat_at(2.9) - 6.0).abs() < 1e-5);
}

#[test]
fn scene_fade_in_and_mid_fade_release_envelope_is_continuous() {
    let mut rt = RuntimeControl::new();
    let sc = scene("sc_fade", None, 10, 1.0, 2.0);
    rt.trigger_scene(&sc, 10.0);

    // Halfway through 1.0s fade-in: alpha = 0.5
    assert!((rt.active_scenes[0].alpha_at(10.5) - 0.5).abs() < 1e-5);

    // Release mid fade-in at t=10.5s: starts fade-out smoothly from 0.5 (not jumping to 1.0!)
    rt.release_scene("sc_fade", 10.5);
    assert!((rt.active_scenes[0].alpha_at(10.5) - 0.5).abs() < 1e-5);
    assert!((rt.active_scenes[0].alpha_at(11.5) - 0.25).abs() < 1e-5);
    assert!((rt.active_scenes[0].alpha_at(12.5) - 0.0).abs() < 1e-5);
}

#[test]
fn tempo_map_integrates_piecewise_bpm_changes_and_clip_fades_are_exact() {
    let tempo_map = vec![
        TempoPointDef {
            at_sec: 0.0,
            bpm: 120.0,
        },
        TempoPointDef {
            at_sec: 2.0,
            bpm: 150.0,
        },
    ];

    // 0..2s at 120 BPM = 4.0 beats; 2..4s at 150 BPM = 5.0 beats -> total 9.0 beats
    let beats = integrate_tempo_map_beats(&tempo_map, 120.0, 0.0, 4.0);
    assert!((beats - 9.0).abs() < 1e-9);

    // Clip window [1.0, 5.0) with 1.0s fade-in and 1.0s fade-out
    let clip = ClipDef {
        ref_block: Some("blk_1".to_string()),
        start_sec: 1.0,
        duration_sec: 4.0,
        fade_in_sec: 1.0,
        fade_out_sec: 1.0,
        inline_fx: Vec::new(),
        ..Default::default()
    };
    assert_eq!(clip_alpha_at(&clip, 0.9), 0.0);
    assert_eq!(clip_alpha_at(&clip, 1.0), 0.0);
    assert!((clip_alpha_at(&clip, 1.5) - 0.5).abs() < 1e-5);
    assert_eq!(clip_alpha_at(&clip, 2.5), 1.0);
    assert!((clip_alpha_at(&clip, 4.5) - 0.5).abs() < 1e-5);
    assert_eq!(clip_alpha_at(&clip, 5.0), 0.0);
}

fn build_two_fixture_sequence_show(
    mode: SequencePlaybackMode,
    fade_sec: f32,
    track_target: Option<&str>,
    time_stretch: bool,
    clip_duration_sec: f64,
) -> (RenderPlan, SceneDef) {
    use crate::ofl::library::FixtureLibrary;
    use crate::show::compiler::compile_render_plan;
    use crate::show::patch::{FixtureCalibration, FixtureInstance};
    use crate::show::spatial::{GridPos, OrderRule};
    use crate::show::xml::{FixtureGroupDef, ShowState, TimelineDef, TrackDef, TrackType};

    let lib = FixtureLibrary::load_with_test_fixtures();
    let mut show = ShowState::default();
    show.bpm = 120.0;

    for (i, id) in ["fx_1", "fx_2"].iter().enumerate() {
        show.patch.push(FixtureInstance {
            id: (*id).into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: format!("Tube {}", i + 1),
            universe: 1,
            address: (1 + i * 40) as u16,
            channel_count: 34,
            grid_pos: GridPos {
                x: 0.25 + (i as f32) * 0.5,
                y: 0.5,
                rotation: 0.0,
                scale_x: 0.3,
                scale_y: 0.05,
            },
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
    }

    show.groups.push(FixtureGroupDef {
        id: "grp_a".into(),
        name: "Group A".into(),
        order: OrderRule::Linear,
        targets: vec!["fx_1".into()],
    });
    show.groups.push(FixtureGroupDef {
        id: "grp_b".into(),
        name: "Group B".into(),
        order: OrderRule::Linear,
        targets: vec!["fx_2".into()],
    });

    let make_solid = |id: &str, grp: &str, dim: f32| FxBlockDef {
        id: id.into(),
        name: id.into(),
        target_group: Some(grp.into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::StaticTrait {
            trait_name: "dimmer".into(),
            op: "ltp".into(),
            target_group: None,
            palette_ref: None,
            value_start: Some(dim),
            value_end: Some(dim),
            hex_start: None,
            hex_end: None,
            shutter_mode: None,
            order: None,
        }],
    };

    show.fx_library.push(make_solid("blk_1", "grp_a", 0.2));
    show.fx_library.push(make_solid("blk_2", "grp_b", 0.6));
    show.fx_library.push(make_solid("blk_3", "grp_a", 1.0));
    show.fx_library.push(FxBlockDef {
        id: "blk_seq".into(),
        name: "Seq".into(),
        target_group: Some("all".into()),
        duration_beats: 6.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SceneSequence {
            playback_mode: mode,
            random_next_scene: false,
            clear_color_mix_on_go: false,
            steps: vec![
                SceneSequenceStepDef {
                    scene_id: "sc_1".into(),
                    duration_value: 2.0, // 1.0s at 120 BPM
                    duration_unit: DurationUnit::Beats,
                    fade_sec,
                    note: String::new(),
                },
                SceneSequenceStepDef {
                    scene_id: "sc_2".into(),
                    duration_value: 1.0, // 1.0s
                    duration_unit: DurationUnit::Seconds,
                    fade_sec,
                    note: String::new(),
                },
                SceneSequenceStepDef {
                    scene_id: "sc_3".into(),
                    duration_value: 1.0, // 1.0s
                    duration_unit: DurationUnit::Seconds,
                    fade_sec,
                    note: String::new(),
                },
            ],
        }],
    });

    let make_sc = |id: &str, grp: &str, blk: &str| SceneDef {
        id: id.into(),
        name: id.into(),
        bank: Some("Bank 1".into()),
        target_group: Some(grp.into()),
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec![blk.into()],
        timeline_ref: None,
        flash_mode: false,
    };
    show.scenes.push(make_sc("sc_1", "grp_a", "blk_1"));
    show.scenes.push(make_sc("sc_2", "grp_b", "blk_2"));
    show.scenes.push(make_sc("sc_3", "grp_a", "blk_3"));
    let sc_seq = make_sc("sc_seq", "all", "blk_seq");
    show.scenes.push(sc_seq.clone());

    show.timelines.push(TimelineDef {
        id: "tl_1".into(),
        name: "TL".into(),
        duration_sec: 20.0,
        grid_offset_sec: 0.0,
        tempo_map: vec![TempoPointDef {
            at_sec: 0.0,
            bpm: 120.0,
        }],
        audio_track: None,
        loop_timeline: false,
        tracks: vec![TrackDef {
            id: "trk_1".into(),
            name: "Track 1".into(),
            track_type: TrackType::Effect,
            target_group: track_target.map(str::to_string),
            height_px: None,
            clips: vec![ClipDef {
                ref_block: Some("blk_seq".into()),
                start_sec: 0.0,
                duration_sec: clip_duration_sec,
                fade_in_sec: 0.0,
                fade_out_sec: 0.0,
                inline_fx: Vec::new(),
                audio_file: None,
                time_stretch,
                source_duration_sec: Some(3.0),
                ..Default::default()
            }],
        }],
        ..Default::default()
    });

    let plan = compile_render_plan(1, &show, &lib).expect("compile plan");
    (plan, sc_seq)
}

#[test]
fn scene_sequence_evaluates_steps_crossfade_modes_and_cycle_guard() {
    // 1. Loop mode with 0.5s crossfade: steps are 1s (grp_a=0.2), 1s (grp_b=0.6), 1s (grp_a=1.0)
    let (plan, sc_seq) =
        build_two_fixture_sequence_show(SequencePlaybackMode::Loop, 0.5, Some("all"), false, 6.0);
    let mut rt = RuntimeControl::new();
    rt.trigger_scene(&sc_seq, 0.0);

    // t=0.5s -> Step 0 active (grp_a = 0.2, grp_b = 0.0)
    let (_, cells_0) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 0.5,
            frame_index: 0,
        },
        &rt,
    );
    assert!((cells_0[0].dimmer - 0.2).abs() < 1e-4);
    assert!((cells_0[8].dimmer - 0.0).abs() < 1e-4);

    // t=1.25s -> Halfway through 0.5s crossfade from Step 0 (grp_a=0.2) to Step 1 (grp_b=0.6)
    let (_, cells_xfade) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 1.25,
            frame_index: 0,
        },
        &rt,
    );
    assert!((cells_xfade[0].dimmer - 0.1).abs() < 1e-4);
    assert!((cells_xfade[8].dimmer - 0.3).abs() < 1e-4);

    // t=3.6s -> Loop wrapped back to Step 0 (grp_a=0.2)
    let (_, cells_wrap) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 3.6,
            frame_index: 0,
        },
        &rt,
    );
    assert!((cells_wrap[0].dimmer - 0.2).abs() < 1e-4);

    // 2. OneShot holds on last step (Step 2: grp_a=1.0) after total duration (3.0s)
    let (plan_os, sc_os) = build_two_fixture_sequence_show(
        SequencePlaybackMode::OneShot,
        0.0,
        Some("all"),
        false,
        6.0,
    );
    let mut rt_os = RuntimeControl::new();
    rt_os.trigger_scene(&sc_os, 0.0);
    let (_, cells_os) = evaluate_scenes_and_live_layers(
        &plan_os,
        &ClockInput {
            t_sec: 5.0,
            frame_index: 0,
        },
        &rt_os,
    );
    assert!((cells_os[0].dimmer - 1.0).abs() < 1e-4);

    // 3. Bounce mode: order [0, 1, 2, 1] -> at t=3.5s should be on Step 1 (grp_b=0.6)
    let (plan_b, sc_b) =
        build_two_fixture_sequence_show(SequencePlaybackMode::Bounce, 0.0, Some("all"), false, 6.0);
    let mut rt_b = RuntimeControl::new();
    rt_b.trigger_scene(&sc_b, 0.0);
    let (_, cells_b) = evaluate_scenes_and_live_layers(
        &plan_b,
        &ClockInput {
            t_sec: 3.5,
            frame_index: 0,
        },
        &rt_b,
    );
    assert!((cells_b[8].dimmer - 0.6).abs() < 1e-4);

    // 4. Recursion cycle guard: self-referencing sequence must terminate without stack overflow
    let mut cyclic_plan = plan.clone();
    if let Some(blk) = cyclic_plan.fx_blocks.iter_mut().find(|b| b.id == "blk_seq") {
        blk.elements = vec![FxElementDef::SceneSequence {
            playback_mode: SequencePlaybackMode::Loop,
            random_next_scene: false,
            clear_color_mix_on_go: false,
            steps: vec![SceneSequenceStepDef {
                scene_id: "sc_seq".into(),
                duration_value: 1.0,
                duration_unit: DurationUnit::Seconds,
                fade_sec: 0.0,
                note: String::new(),
            }],
        }];
    }
    let (_, cells_cyc) = evaluate_scenes_and_live_layers(
        &cyclic_plan,
        &ClockInput {
            t_sec: 0.5,
            frame_index: 0,
        },
        &rt,
    );
    assert_eq!(cells_cyc[0].dimmer, 0.0);
}

#[test]
fn scene_sequence_on_timeline_supports_time_stretch_and_step_target_precedence() {
    // Natural duration = 3.0s, stretched to 6.0s -> plays at 0.5x speed (each 1s step lasts 2s)
    let (plan, _) =
        build_two_fixture_sequence_show(SequencePlaybackMode::Loop, 0.0, Some("all"), true, 6.0);
    let mut rt = RuntimeControl::new();
    rt.active_timeline_id = Some("tl_1".into());
    rt.timeline_playing = false;

    // At t=1.5s (scaled t=0.75s) -> still Step 0 (grp_a=0.2, grp_b=0.0)
    rt.timeline_playhead_sec = 1.5;
    let (_, c1) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 0.0,
            frame_index: 0,
        },
        &rt,
    );
    assert!((c1[0].dimmer - 0.2).abs() < 1e-4);
    assert!((c1[8].dimmer - 0.0).abs() < 1e-4);

    // At t=3.0s (scaled t=1.5s) -> Step 1 (grp_b=0.6, grp_a=0.0) honoring step's own target_group
    rt.timeline_playhead_sec = 3.0;
    let (_, c2) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 0.0,
            frame_index: 0,
        },
        &rt,
    );
    assert!((c2[0].dimmer - 0.0).abs() < 1e-4);
    assert!((c2[8].dimmer - 0.6).abs() < 1e-4);

    // When track explicitly sets target_group="grp_a", Step 1's output is redirected to grp_a
    let (plan_override, _) =
        build_two_fixture_sequence_show(SequencePlaybackMode::Loop, 0.0, Some("grp_a"), false, 6.0);
    rt.timeline_playhead_sec = 1.5;
    let (_, c3) = evaluate_scenes_and_live_layers(
        &plan_override,
        &ClockInput {
            t_sec: 0.0,
            frame_index: 0,
        },
        &rt,
    );
    assert!((c3[0].dimmer - 0.6).abs() < 1e-4);
    assert!((c3[8].dimmer - 0.0).abs() < 1e-4);
}

#[test]
fn step_chase_trait_space_color_and_sequence_random_modes_evaluate_deterministically() {
    use crate::ofl::library::FixtureLibrary;
    use crate::show::compiler::compile_render_plan;
    use crate::show::patch::{FixtureCalibration, FixtureInstance};
    use crate::show::spatial::{GridPos, OrderRule};
    use crate::show::xml::{FxElementDef, ShowState};

    // 1. StepChase Trait-Space Color + Background Color
    let mut show = ShowState::default();
    let lib = FixtureLibrary::load_with_test_fixtures();
    show.patch.push(FixtureInstance {
        id: "bar_1".into(),
        profile: "user/test_tube_8seg.json".into(),
        mode: "34ch Pixel Mode".into(),
        name: "Bar 1".into(),
        universe: 1,
        address: 1,
        channel_count: 34,
        grid_pos: GridPos {
            x: 0.5,
            y: 0.5,
            rotation: 0.0,
            scale_x: 0.3,
            scale_y: 0.05,
        },
        calibration: FixtureCalibration::default(),
        role: None,
        stage_bounds: Default::default(),
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_color_chase".into(),
        name: "Color Chase".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::StepChase {
            trait_name: "color".into(),
            op: "replace".into(),
            step_beats: Some(1.0),
            speed_hz: None,
            rate_cycles: Some(1.0),
            one_way: true,
            pixels_on: Some(1),
            active_ratio: None,
            fade: 0.0,
            amplitude: 1.0,
            palette_ref: None,
            chase_color_hex: Some("#00FF00".into()),
            bg_color_hex: Some("#0000FF".into()),
            chase_colors: Vec::new(),
            color_mode: None,
            lead_fade: None,
            tail_fade: None,
            order: Some(OrderRule::Linear),
        }],
    });
    show.scenes.push(SceneDef {
        id: "sc_chase".into(),
        name: "Chase".into(),
        bank: Some("Bank 1".into()),
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        priority: 10,
        target_group: Some("all".into()),
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_color_chase".into()],
        timeline_ref: None,
        flash_mode: false,
    });
    let plan = compile_render_plan(1, &show, &lib).expect("compile");
    let mut rt = RuntimeControl::new();
    rt.trigger_scene(&show.scenes[0], 0.0);
    let (_, cells) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 0.0,
            frame_index: 0,
        },
        &rt,
    );
    // Active cell 0 gets green chase color (#00FF00), background cell 4 gets blue (#0000FF)
    assert!(cells[0].color[1] > 0.9 && cells[0].color[2] < 0.05);
    assert!(cells[0].dimmer > 0.9);
    assert!(cells[4].color[2] > 0.9 && cells[4].color[1] < 0.05);
    assert!(cells[4].dimmer > 0.9);

    // 2. SceneSequence Random playback mode is deterministic across evaluations
    let (plan_rand, sc_rand) =
        build_two_fixture_sequence_show(SequencePlaybackMode::Random, 0.0, Some("all"), false, 6.0);
    let mut rt_rand = RuntimeControl::new();
    rt_rand.trigger_scene(&sc_rand, 0.0);
    let (_, c_a) = evaluate_scenes_and_live_layers(
        &plan_rand,
        &ClockInput {
            t_sec: 0.25,
            frame_index: 0,
        },
        &rt_rand,
    );
    let (_, c_b) = evaluate_scenes_and_live_layers(
        &plan_rand,
        &ClockInput {
            t_sec: 0.25,
            frame_index: 0,
        },
        &rt_rand,
    );
    assert!((c_a[0].dimmer - c_b[0].dimmer).abs() < 1e-6);
    assert!((c_a[8].dimmer - c_b[8].dimmer).abs() < 1e-6);
    assert!(c_a[0].dimmer > 0.0 || c_a[8].dimmer > 0.0);

    // 3. SceneSequence OneShot + random_next_scene jumps deterministically after total_linear_dur
    let (mut plan_next, sc_next) = build_two_fixture_sequence_show(
        SequencePlaybackMode::OneShot,
        0.0,
        Some("all"),
        false,
        6.0,
    );
    if let Some(blk) = plan_next.fx_blocks.iter_mut().find(|b| b.id == "blk_seq") {
        if let Some(FxElementDef::SceneSequence {
            random_next_scene, ..
        }) = blk.elements.first_mut()
        {
            *random_next_scene = true;
        }
    }
    let mut rt_next = RuntimeControl::new();
    rt_next.trigger_scene(&sc_next, 0.0);
    let (_, c_after) = evaluate_scenes_and_live_layers(
        &plan_next,
        &ClockInput {
            t_sec: 4.5,
            frame_index: 0,
        },
        &rt_next,
    );
    assert!(c_after[0].dimmer > 0.0 || c_after[8].dimmer > 0.0);
}

#[test]
fn runtime_palette_override_crossfades_managed_scene_without_affecting_overlays() {
    use crate::ofl::library::FixtureLibrary;
    use crate::show::compiler::compile_render_plan;
    use crate::show::patch::FixtureInstance;
    use crate::show::xml::{ColorPaletteDef, FixtureGroupDef, ShowState};
    use crate::state::runtime::PaletteOverrideRuntime;

    let lib = FixtureLibrary::load_with_test_fixtures();
    let mut show = ShowState::default();
    show.color_palettes = vec![
        ColorPaletteDef {
            id: "pal_red".into(),
            name: "Red".into(),
            hex_start: "#FF0000".into(),
            hex_end: "#FF0000".into(),
            colors: vec!["#FF0000".into(), "#FF0000".into()],
        },
        ColorPaletteDef {
            id: "pal_blue".into(),
            name: "Blue".into(),
            hex_start: "#0000FF".into(),
            hex_end: "#0000FF".into(),
            colors: vec!["#0000FF".into(), "#0000FF".into()],
        },
    ];
    show.patch.push(FixtureInstance {
        id: "fx_1".into(),
        profile: "user/test_tube_8seg.json".into(),
        mode: "34ch Pixel Mode".into(),
        name: "Tube 1".into(),
        universe: 1,
        address: 1,
        channel_count: 34,
        grid_pos: crate::show::spatial::GridPos::default(),
        calibration: crate::show::patch::FixtureCalibration::default(),
        role: None,
        stage_bounds: Default::default(),
    });
    show.groups.push(FixtureGroupDef {
        id: "grp_all".into(),
        name: "All".into(),
        order: crate::show::spatial::OrderRule::Linear,
        targets: vec!["fx_1:0..7".into()],
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_col".into(),
        name: "Color Block".into(),
        target_group: Some("grp_all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "htp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(1.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: Some("pal_red".into()),
                value_start: Some(0.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            },
        ],
    });
    let mut sc = scene("sc_auto", Some("__autopilot__"), 10, 0.0, 0.0);
    sc.target_group = Some("grp_all".into());
    sc.block_refs = vec!["blk_col".into()];
    show.scenes.push(sc.clone());

    let plan = compile_render_plan(1, &show, &lib).expect("compile plan");
    let mut rt = RuntimeControl::new();
    rt.trigger_scene_in_bank_with_fade(&sc, Some("__autopilot__"), Some(0.0), 0.0);
    rt.palette_override = Some(PaletteOverrideRuntime {
        target_bank: Some("__autopilot__".into()),
        target_scene_id: Some("sc_auto".into()),
        prev_palette_id: Some("pal_red".into()),
        active_palette_id: Some("pal_blue".into()),
        fade_start_t_sec: 1.0,
        fade_duration_sec: 1.0,
    });

    // Midpoint of crossfade (t = 1.5s): 50% Red + 50% Blue in linear RGB
    let (_, c_mid) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 1.5,
            frame_index: 1,
        },
        &rt,
    );
    assert!((c_mid[0].color[0] - 0.5).abs() < 0.05);
    assert!((c_mid[0].color[2] - 0.5).abs() < 0.05);

    // End of crossfade (t = 2.0s): pure Blue
    let (_, c_end) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 2.0,
            frame_index: 2,
        },
        &rt,
    );
    assert!(c_end[0].color[0] < 0.02);
    assert!(c_end[0].color[2] > 0.98);

    // Regression: Kick Flash on High tier must NOT pull fixture Master Dimmer down from 1.0
    rt.audio_reactive.enabled = true;
    rt.audio_reactive.kick_flash_enabled = true;
    rt.audio_reactive.kick_pulse = 0.15;
    let (fx_flash, c_flash) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 2.0,
            frame_index: 3,
        },
        &rt,
    );
    assert!(
        (fx_flash[0].master_dimmer - 1.0).abs() < 1e-4,
        "Kick Flash must preserve full 1.0 fixture master_dimmer on active cell FX, got {}",
        fx_flash[0].master_dimmer
    );
    assert!(c_flash[0].dimmer >= 0.99);
}

#[test]
fn autopilot_color_layer_isolation_inline_protection_ceiling_and_pll_clock() {
    use crate::audio::autopilot::{DEFAULT_AUTOPILOT_BANK, DEFAULT_AUTOPILOT_COLOR_BANK};
    use crate::ofl::library::FixtureLibrary;
    use crate::show::compiler::compile_render_plan;
    use crate::show::patch::{FixtureCalibration, FixtureInstance};
    use crate::show::spatial::{GridPos, OrderRule};
    use crate::show::xml::{ColorPaletteDef, FixtureGroupDef, ShowState};
    use crate::state::runtime::PaletteOverrideRuntime;

    // Build 2 fixtures on a horizontal line so canvas_xy[0] varies across fixtures
    let mut show = ShowState::default();
    let lib = FixtureLibrary::load_with_test_fixtures();
    show.color_palettes = vec![
        ColorPaletteDef {
            id: "pal_red".into(),
            name: "Red".into(),
            hex_start: "#FF0000".into(),
            hex_end: "#FF0000".into(),
            colors: vec!["#FF0000".into()],
        },
        ColorPaletteDef {
            id: "pal_blue_cyan".into(),
            name: "BlueCyan".into(),
            hex_start: "#0000FF".into(),
            hex_end: "#00FF00".into(),
            colors: vec!["#0000FF".into(), "#00FF00".into()],
        },
    ];
    show.patch.push(FixtureInstance {
        id: "fx_1".into(),
        profile: "user/test_tube_8seg.json".into(),
        mode: "34ch Pixel Mode".into(),
        name: "Fx1".into(),
        universe: 1,
        address: 1,
        channel_count: 34,
        grid_pos: GridPos {
            x: 0.2,
            y: 0.5,
            ..GridPos::default()
        },
        calibration: FixtureCalibration::default(),
        role: None,
        stage_bounds: Default::default(),
    });
    show.patch.push(FixtureInstance {
        id: "fx_2".into(),
        profile: "user/test_tube_8seg.json".into(),
        mode: "34ch Pixel Mode".into(),
        name: "Fx2".into(),
        universe: 1,
        address: 35,
        channel_count: 34,
        grid_pos: GridPos {
            x: 0.8,
            y: 0.5,
            ..GridPos::default()
        },
        calibration: FixtureCalibration::default(),
        role: None,
        stage_bounds: Default::default(),
    });
    show.groups.push(FixtureGroupDef {
        id: "grp_all".into(),
        name: "All".into(),
        targets: vec!["fx_1:0".into(), "fx_2:0".into()],
        order: OrderRule::Linear,
    });

    // 1) Color bank scene with StaticTrait(dimmer=1.0, HTP) + StaticTrait(color=Red, LTP)
    show.fx_library.push(FxBlockDef {
        id: "blk_color_bed".into(),
        name: "Color Bed".into(),
        target_group: Some("grp_all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "htp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(1.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: Some("pal_red".into()),
                value_start: Some(0.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            },
        ],
    });
    // 2) FX dimmer chase scene with 0.2 dimmer modulation + dimmer-only palette gradient
    show.fx_library.push(FxBlockDef {
        id: "blk_fx_dim".into(),
        name: "FX Dim".into(),
        target_group: Some("grp_all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::StaticTrait {
            trait_name: "dimmer".into(),
            op: "htp".into(),
            target_group: None,
            palette_ref: None,
            value_start: Some(0.20),
            value_end: Some(0.20),
            hex_start: None,
            hex_end: None,
            shutter_mode: None,
            order: None,
        }],
    });
    // 3) Inline explicit #FFFFFF blinder block must NOT be overwritten by palette_override
    show.fx_library.push(FxBlockDef {
        id: "blk_white_blinder".into(),
        name: "White Blinder".into(),
        target_group: Some("grp_all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SpatialShader2D {
            trait_name: "color".into(),
            op: "ltp".into(),
            shader: "linear_sweep".into(),
            palette_ref: None,
            rate_beats: Some(4.0),
            speed_hz: None,
            rate_cycles: None,
            phase_offset: None,
            spatial_freq: 1.0,
            color_width: 1.0,
            gradient: 1.0,
            grayscale: false,
            transform: None,
            inline_colors: vec!["#FFFFFF".into(), "#FFFFFF".into()],
            value_stops: Vec::new(),
            direction_deg: 0.0,
            center_x: 0.5,
            center_y: 0.5,
            box_half_x: Some(2.0),
            box_half_y: Some(2.0),
        }],
    });

    let mut sc_col = scene("sc_col", Some(DEFAULT_AUTOPILOT_COLOR_BANK), 100, 0.0, 0.0);
    sc_col.target_group = Some("grp_all".into());
    sc_col.block_refs = vec!["blk_color_bed".into()];
    let mut sc_fx = scene("sc_fx", Some(DEFAULT_AUTOPILOT_BANK), 10, 0.0, 0.0);
    sc_fx.target_group = Some("grp_all".into());
    sc_fx.block_refs = vec!["blk_fx_dim".into()];
    let mut sc_white = scene("sc_white", Some(DEFAULT_AUTOPILOT_BANK), 10, 0.0, 0.0);
    sc_white.target_group = Some("grp_all".into());
    sc_white.block_refs = vec!["blk_white_blinder".into()];
    show.scenes
        .extend([sc_col.clone(), sc_fx.clone(), sc_white.clone()]);

    let plan = compile_render_plan(1, &show, &lib).expect("compile plan");
    let mut rt = RuntimeControl::new();
    rt.autopilot_managed_bank = Some(DEFAULT_AUTOPILOT_BANK.into());
    rt.autopilot_dimmer_ceiling = Some((DEFAULT_AUTOPILOT_BANK.into(), 0.5));
    // Trigger FX BEFORE Color so Color would normally win trigger_order tie-break!
    rt.trigger_scene_in_bank_with_fade(&sc_fx, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 0.0);
    rt.trigger_scene_in_bank_with_fade(&sc_col, Some(DEFAULT_AUTOPILOT_COLOR_BANK), Some(0.0), 1.0);
    rt.palette_override = Some(PaletteOverrideRuntime {
        target_bank: Some(DEFAULT_AUTOPILOT_BANK.into()),
        target_scene_id: Some("sc_fx".into()),
        prev_palette_id: None,
        active_palette_id: Some("pal_blue_cyan".into()),
        fade_start_t_sec: 0.0,
        fade_duration_sec: 0.0,
    });

    let (_, cells) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 1.0,
            frame_index: 1,
        },
        &rt,
    );
    // `__autopilot_color__` dimmer=1.0 is stripped while FX is active -> FX dimmer=0.20 preserved
    // while `__autopilot_color__` supplies its base red color underneath!
    assert!(
        (cells[0].dimmer - 0.20).abs() < 0.03,
        "Color scene StaticTrait(dimmer=1.0) must not clobber FX 0.20 dimmer, got {}",
        cells[0].dimmer
    );
    assert!(cells[0].color[0] > 0.15 && cells[0].color[2] < 0.02);

    // Dimmer-only FX scene without a Color bank receives normalized canvas_xy[0] gradient (Blue -> Green)
    rt.active_scenes.clear();
    rt.trigger_scene_in_bank_with_fade(&sc_fx, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 0.0);
    let (_, cells_grad) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 1.0,
            frame_index: 1,
        },
        &rt,
    );
    assert!(
            cells_grad[0].color[2] > 0.15 && cells_grad[8].color[1] > 0.15,
            "expected Blue on fx_1 and Green on fx_2 across normalized canvas_xy[0], got c0={:?} c8={:?}",
            cells_grad[0].color,
            cells_grad[8].color
        );

    // Color scene alone with ceiling 0.50 -> dimmer capped at 0.50 on __autopilot_color__
    rt.active_scenes.clear();
    rt.trigger_scene_in_bank_with_fade(&sc_col, Some(DEFAULT_AUTOPILOT_COLOR_BANK), Some(0.0), 2.0);
    let (_, cells_col_only) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 2.0,
            frame_index: 2,
        },
        &rt,
    );
    assert!(
        cells_col_only[0].dimmer <= 0.51,
        "autopilot_dimmer_ceiling must cap __autopilot_color__ too, got {}",
        cells_col_only[0].dimmer
    );

    // Explicit inline #FFFFFF blinder scene must stay white despite palette_override
    rt.active_scenes.clear();
    rt.autopilot_dimmer_ceiling = None;
    rt.trigger_scene_in_bank_with_fade(&sc_white, Some(DEFAULT_AUTOPILOT_BANK), Some(0.0), 3.0);
    rt.palette_override = Some(PaletteOverrideRuntime {
        target_bank: Some(DEFAULT_AUTOPILOT_BANK.into()),
        target_scene_id: Some("sc_white".into()),
        prev_palette_id: None,
        active_palette_id: Some("pal_red".into()),
        fade_start_t_sec: 0.0,
        fade_duration_sec: 0.0,
    });
    let (_, cells_white) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 3.0,
            frame_index: 3,
        },
        &rt,
    );
    assert!(
        cells_white[0].color[1] > 0.95 && cells_white[0].color[2] > 0.95,
        "inline #FFFFFF blinder must not be overridden to red: {:?}",
        cells_white[0].color
    );

    // PLL beat clock converges smoothly toward target BPM and phase with bounded step
    let mut clock = BeatClockAnchor::default(); // 120 BPM, phase 0 at t=0
    clock.nudge_external_pll(128.0, 0.25, 0.9, 0.05, 1.0);
    assert!(
        clock.bpm > 120.0 && clock.bpm < 128.0,
        "expected smooth BPM convergence, got {}",
        clock.bpm
    );
    let phase_after_one = clock.beat_at(1.0).rem_euclid(1.0);
    assert!(
        phase_after_one > 0.0 && phase_after_one <= 0.06,
        "PLL step must be bounded, got phase {phase_after_one}"
    );
}

#[test]
fn musical_beat_ignores_speed_multiplier_and_pll_stays_monotonic() {
    let mut clock = BeatClockAnchor::new(120.0); // 2 beats/sec
    assert!((clock.musical_beat_at(2.0) - 4.0).abs() < 1e-6);

    // Speed multipliers (0.5x, 2x, 0x) & frozen must NOT skew musical_beat_at
    clock.set_speed_multiplier_phase_continuous(0.5, 2.0);
    assert!((clock.musical_beat_at(4.0) - 8.0).abs() < 1e-6);
    clock.set_frozen_phase_continuous(true, 4.0);
    assert!((clock.musical_beat_at(6.0) - 12.0).abs() < 1e-6);
    clock.set_frozen_phase_continuous(false, 6.0);
    clock.set_speed_multiplier_phase_continuous(4.0, 6.0);
    assert!((clock.musical_beat_at(8.0) - 16.0).abs() < 1e-6);

    // Repeated 10ms PLL nudges with opposing phase error stay monotonic forward
    clock.set_speed_multiplier_phase_continuous(1.0, 8.0);
    let mut prev_beat = clock.beat_at(8.0);
    let mut prev_musical = clock.musical_beat_at(8.0);
    for i in 1..=50 {
        let t = 8.0 + (i as f64) * 0.01;
        clock.nudge_external_pll(124.0, 0.75, 0.95, 0.06, t);
        let b = clock.beat_at(t);
        let m = clock.musical_beat_at(t);
        assert!(
            b > prev_beat,
            "PLL beat_at moved backward at step {i}: {b} <= {prev_beat}"
        );
        assert!(
            (b - prev_beat) <= 0.06,
            "PLL 10ms beat step raced too fast: {}",
            b - prev_beat
        );
        assert!(m > prev_musical);
        prev_beat = b;
        prev_musical = m;
    }
}

#[test]
fn pll_bpm_convergence_is_dt_invariant_across_audio_buffer_rates() {
    let mut fast_cb = BeatClockAnchor::new(120.0); // 10ms callbacks
    let mut slow_cb = BeatClockAnchor::new(120.0); // 40ms callbacks
    for i in 1..=60 {
        let t = (i as f64) * 0.01;
        fast_cb.nudge_external_pll_ex(146.0, 0.0, 0.70, 0.08, false, t);
    }
    for i in 1..=15 {
        let t = (i as f64) * 0.04;
        slow_cb.nudge_external_pll_ex(146.0, 0.0, 0.70, 0.08, false, t);
    }
    assert!(
        (fast_cb.bpm - 146.0).abs() < 2.5,
        "10ms PLL should converge near 146 BPM within 0.6s, got {}",
        fast_cb.bpm
    );
    assert!(
        (slow_cb.bpm - 146.0).abs() < 2.5,
        "40ms PLL should converge near 146 BPM within 0.6s, got {}",
        slow_cb.bpm
    );
    assert!(
        (fast_cb.bpm - slow_cb.bpm).abs() < 1.5,
        "PLL BPM convergence should be dt-invariant across callback rates (10ms={}, 40ms={})",
        fast_cb.bpm,
        slow_cb.bpm
    );
}

#[test]
fn resolve_style_centered_crossfade_blends_abutting_clips_without_overlap_or_midpoint_dip() {
    use crate::ofl::library::FixtureLibrary;
    use crate::show::compiler::compile_render_plan;
    use crate::show::patch::{FixtureCalibration, FixtureInstance};
    use crate::show::spatial::GridPos;
    use crate::show::xml::{
        deserialize_show_xml, serialize_show_xml, FxBlockDef, FxElementDef, ShowState,
        TempoPointDef, TimelineDef, TrackDef, TrackType,
    };

    let lib = FixtureLibrary::load_with_test_fixtures();
    let mut show = ShowState::default();
    show.bpm = 120.0;
    show.patch.push(FixtureInstance {
        id: "fx_1".into(),
        profile: "user/test_tube_8seg.json".into(),
        mode: "34ch Pixel Mode".into(),
        name: "Tube 1".into(),
        universe: 1,
        address: 1,
        channel_count: 34,
        grid_pos: GridPos {
            x: 0.5,
            y: 0.5,
            rotation: 0.0,
            scale_x: 0.3,
            scale_y: 0.05,
        },
        calibration: FixtureCalibration::default(),
        role: None,
        stage_bounds: Default::default(),
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_red".into(),
        name: "Red Full".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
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
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                value_start: None,
                value_end: None,
                hex_start: Some("#FF0000".into()),
                hex_end: Some("#FF0000".into()),
                shutter_mode: None,
                target_group: None,
                palette_ref: None,
                order: None,
            },
        ],
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_blue".into(),
        name: "Blue Full".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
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
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                value_start: None,
                value_end: None,
                hex_start: Some("#0000FF".into()),
                hex_end: Some("#0000FF".into()),
                shutter_mode: None,
                target_group: None,
                palette_ref: None,
                order: None,
            },
        ],
    });
    show.timelines.push(TimelineDef {
        id: "tl_xfade".into(),
        name: "Crossfade TL".into(),
        duration_sec: 12.0,
        grid_offset_sec: 0.0,
        tempo_map: vec![TempoPointDef {
            at_sec: 0.0,
            bpm: 120.0,
        }],
        audio_track: None,
        loop_timeline: false,
        tracks: vec![TrackDef {
            id: "trk_1".into(),
            name: "FX".into(),
            track_type: TrackType::Effect,
            target_group: Some("all".into()),
            height_px: None,
            clips: vec![
                ClipDef {
                    ref_block: Some("blk_red".into()),
                    start_sec: 0.0,
                    duration_sec: 4.0,
                    ..Default::default()
                },
                ClipDef {
                    ref_block: Some("blk_blue".into()),
                    start_sec: 4.0,
                    duration_sec: 4.0,
                    transition_in_sec: 2.0,
                    ..Default::default()
                },
            ],
        }],
        ..Default::default()
    });

    // Verify XML round-trip preserves transition_in_sec without overlapping clips
    let xml = serialize_show_xml(&show).expect("serialize xml");
    assert!(xml.contains("transition_in_sec=\"2\""));
    let reparsed = deserialize_show_xml(&xml).expect("parse xml");
    assert!((reparsed.timelines[0].tracks[0].clips[1].transition_in_sec - 2.0).abs() < 1e-4);

    let plan = compile_render_plan(1, &reparsed, &lib).expect("compile");
    let eval_at = |t_sec: f64| {
        let mut rt = RuntimeControl::new();
        rt.set_timeline_transport(Some("tl_xfade".into()), false, Some(t_sec), 0.0);
        let clock = ClockInput {
            t_sec,
            frame_index: 0,
        };
        evaluate_scenes_and_live_layers(&plan, &clock, &rt)
    };

    // t = 2.5s (before centered transition [3.0..5.0]): pure Red at 100% dimmer
    let (_, c_before) = eval_at(2.5);
    assert!((c_before[0].dimmer - 1.0).abs() < 1e-3);
    assert!(c_before[0].color[0] > 0.95 && c_before[0].color[2] < 0.05);

    // t = 4.0s (exact cut point, midpoint of [3.0..5.0]): 50/50 Red+Blue AND 100% dimmer (zero dip!)
    let (_, c_mid) = eval_at(4.0);
    assert!(
        (c_mid[0].dimmer - 1.0).abs() < 1e-3,
        "dimmer must hold at 1.0 across equal-brightness crossfade, got {}",
        c_mid[0].dimmer
    );
    assert!((c_mid[0].color[0] - 0.5).abs() < 0.05);
    assert!((c_mid[0].color[2] - 0.5).abs() < 0.05);

    // t = 5.5s (after centered transition [3.0..5.0]): pure Blue at 100% dimmer
    let (_, c_after) = eval_at(5.5);
    assert!((c_after[0].dimmer - 1.0).abs() < 1e-3);
    assert!(c_after[0].color[2] > 0.95 && c_after[0].color[0] < 0.05);
}

#[test]
fn spatial_shader_2d_mirror_x_uses_custom_box_half_x() {
    // Build a minimal 2-cell RenderPlan with cells symmetric around the positive quarter-extent
    // of a custom box_half_x = 0.8 centered at 0.5: quarter-extent = 0.5 + 0.5 * 0.8 = 0.9.
    // Cells at x = 0.8 and x = 1.0 are equidistant (0.1) from x = 0.9.
    let mut plan = RenderPlan::default();
    plan.cell_count = 2;
    plan.cells.push(crate::state::plan::CompiledCell {
        fixture_index: 0,
        fixture_id: "fx_1".into(),
        cell_index: 0,
        pixel_key: "1".into(),
        canvas_xy: [0.8, 0.5],
    });
    plan.cells.push(crate::state::plan::CompiledCell {
        fixture_index: 0,
        fixture_id: "fx_1".into(),
        cell_index: 1,
        pixel_key: "2".into(),
        canvas_xy: [1.0, 0.5],
    });
    plan.fixtures.push(crate::state::plan::CompiledFixture {
        id: "fx_1".into(),
        name: "F1".into(),
        profile: "test".into(),
        mode: "test".into(),
        calibration: crate::show::patch::FixtureCalibration::default(),
        role: None,
        cell_start: 0,
        cell_count: 2,
        channels: Vec::new(),
        has_hardware_shutter: false,
        fixture_has_master_intensity: false,
        has_fixture_white: false,
        has_pan_tilt: false,
        has_cmy_mixing: false,
        has_color_mixing_or_wheel: true,
        has_optical_traits: false,
        stage_bounds: Default::default(),
        cell_has_dedicated_intensity: Vec::new(),
        cell_has_white: Vec::new(),
    });
    plan.fx_blocks.push(FxBlockDef {
        id: "fx_mirror".into(),
        name: "Mirror Box".into(),
        target_group: None,
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SpatialShader2D {
            trait_name: "dimmer".into(),
            shader: "radial_wave".into(),
            op: "ltp".into(),
            palette_ref: None,
            inline_colors: Vec::new(),
            rate_cycles: Some(1.0),
            rate_beats: Some(4.0),
            speed_hz: None,
            spatial_freq: 1.0,
            color_width: 1.0,
            direction_deg: 0.0,
            center_x: 0.5,
            center_y: 0.5,
            box_half_x: Some(0.8),
            box_half_y: Some(0.5),
            transform: Some("mirror_x".into()),
            phase_offset: Some(0.1),
            gradient: 1.0,
            grayscale: false,
            value_stops: Vec::new(),
        }],
    });
    let scene = SceneDef {
        id: "sc_mirror".into(),
        name: "Mirror Scene".into(),
        bank: None,
        target_group: Some("all".into()),
        priority: 100,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["fx_mirror".into()],
        timeline_ref: None,
        flash_mode: false,
    };
    plan.scenes.push(scene.clone());

    let mut rt = RuntimeControl::new();
    rt.trigger_scene(&scene, 0.0);
    let (_, cells) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 0.0,
            frame_index: 0,
        },
        &rt,
    );
    assert!(cells[0].dimmer_touched && cells[1].dimmer_touched);
    assert!(
        cells[0].dimmer > 0.01 && cells[1].dimmer > 0.01,
        "expected non-zero shader dimmer: cell[0]={}, cell[1]={}",
        cells[0].dimmer,
        cells[1].dimmer
    );
    assert!(
            (cells[0].dimmer - cells[1].dimmer).abs() < 1e-4,
            "mirror_x with custom box_half_x=0.8 must be symmetric around x=0.9: cell[0]={} vs cell[1]={}",
            cells[0].dimmer,
            cells[1].dimmer
        );
}

#[test]
fn beat_clock_anchor_does_not_desync_visual_and_musical_beats_on_backward_timestamp() {
    let mut clock = BeatClockAnchor::new(120.0); // 2 beats/sec
    clock.set_bpm_phase_continuous(120.0, 10.0);
    assert!((clock.beat_at(10.0) - 20.0).abs() < 1e-9);
    assert!((clock.musical_beat_at(10.0) - 20.0).abs() < 1e-9);

    // Out-of-order / slightly earlier timestamp (e.g., negative latency offset or jitter)
    clock.set_bpm_phase_continuous(120.0, 9.95);
    assert!(
            (clock.beat_at(10.0) - clock.musical_beat_at(10.0)).abs() < 1e-9,
            "visual beat ({}) and musical beat ({}) permanently desynchronized after t_sec < t_anchor_sec",
            clock.beat_at(10.0),
            clock.musical_beat_at(10.0)
        );
}

#[test]
fn autopilot_speed_multiplier_composes_without_overwriting_operator_speed_master() {
    let mut clock = BeatClockAnchor::new(128.0);
    clock.set_speed_multiplier_phase_continuous(2.0, 1.0);
    assert!((clock.effective_bpm() - 256.0).abs() < 1e-6);

    // Auto-Pilot applies 0.5x half-time: effective BPM is 128, operator speed_multiplier stays 2.0
    let b_before = clock.beat_at(2.0);
    clock.set_autopilot_speed_multiplier_phase_continuous(0.5, 2.0);
    assert!((clock.speed_multiplier - 2.0).abs() < 1e-6);
    assert!((clock.autopilot_speed_multiplier - 0.5).abs() < 1e-6);
    assert!((clock.effective_bpm() - 128.0).abs() < 1e-6);
    assert!((clock.beat_at(2.0) - b_before).abs() < 1e-9);

    // Restoring Auto-Pilot multiplier to 1.0 returns effective BPM to 256 without touching operator 2.0x
    clock.set_autopilot_speed_multiplier_phase_continuous(1.0, 3.0);
    assert!((clock.speed_multiplier - 2.0).abs() < 1e-6);
    assert!((clock.effective_bpm() - 256.0).abs() < 1e-6);
}

#[test]
fn scene_stack_inline_scale_override_scales_targeted_group_without_blackout() {
    let mut plan = RenderPlan::default();
    plan.cell_count = 2;
    for i in 0..2 {
        let fid = format!("fx_{}", i + 1);
        plan.cells.push(crate::state::plan::CompiledCell {
            fixture_index: i,
            fixture_id: fid.clone(),
            cell_index: 0,
            pixel_key: "1".into(),
            canvas_xy: [0.25 + 0.5 * i as f32, 0.5],
        });
        plan.fixtures.push(crate::state::plan::CompiledFixture {
            id: fid,
            name: format!("Wash {}", i + 1),
            profile: "test".into(),
            mode: "test".into(),
            calibration: crate::show::patch::FixtureCalibration::default(),
            role: None,
            cell_start: i,
            cell_count: 1,
            channels: Vec::new(),
            has_hardware_shutter: false,
            fixture_has_master_intensity: true,
            has_fixture_white: false,
            has_pan_tilt: false,
            has_cmy_mixing: false,
            has_color_mixing_or_wheel: true,
            has_optical_traits: false,
            stage_bounds: Default::default(),
            cell_has_dedicated_intensity: vec![true],
            cell_has_white: vec![false],
        });
    }
    plan.groups.push(crate::state::plan::CompiledGroup {
        id: "grp_a".into(),
        name: "Group A".into(),
        order: OrderRule::Linear,
        cells: vec![(0, 0.0)],
        fixtures: vec![(0, 0.0)],
    });
    plan.fx_blocks.push(FxBlockDef {
        id: "blk_base".into(),
        name: "Base Wash".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "htp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(1.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(0.0),
                value_end: Some(1.0),
                hex_start: Some("#FF0000".into()),
                hex_end: Some("#FF0000".into()),
                shutter_mode: None,
                order: None,
            },
        ],
    });
    let base_scene = SceneDef {
        id: "sc_base".into(),
        name: "Base".into(),
        bank: Some("Bank 1".into()),
        target_group: Some("all".into()),
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_base".into()],
        timeline_ref: None,
        flash_mode: false,
    };
    plan.scenes.push(base_scene);

    plan.fx_blocks.push(FxBlockDef {
        id: "blk_stack".into(),
        name: "Saved Look".into(),
        target_group: None,
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SceneStack {
            entries: vec![SceneStackEntryDef {
                scene_id: "sc_base".into(),
                muted: false,
                weight: 1.0,
            }],
            inline_overrides: vec![FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "scale".into(),
                target_group: Some("grp_a".into()),
                palette_ref: None,
                value_start: Some(0.4),
                value_end: Some(0.4),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            }],
        }],
    });
    let stack_scene = SceneDef {
        id: "sc_stack".into(),
        name: "Saved Stack".into(),
        bank: Some("Bank 1".into()),
        target_group: None,
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_stack".into()],
        timeline_ref: None,
        flash_mode: false,
    };
    plan.scenes.push(stack_scene.clone());

    let mut rt = RuntimeControl::new();
    rt.trigger_scene(&stack_scene, 0.0);
    let (_, cells) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 0.0,
            frame_index: 0,
        },
        &rt,
    );
    assert!(
        (cells[0].dimmer - 0.4).abs() < 1e-4,
        "grp_a cell must scale to 0.4 instead of blacking out, got {}",
        cells[0].dimmer
    );
    assert!(
        (cells[1].dimmer - 1.0).abs() < 1e-4,
        "non-grp_a cell must stay at 1.0, got {}",
        cells[1].dimmer
    );
    assert!(cells[0].color[0] > 0.9 && cells[1].color[0] > 0.9);
}

#[test]
fn drop12_phase1_unified_priority_two_pass_override_and_scene_raw_faders() {
    use crate::ofl::library::FixtureLibrary;
    use crate::show::compiler::compile_render_plan;
    use crate::show::patch::{FixtureCalibration, FixtureInstance};
    use crate::show::spatial::GridPos;
    use crate::show::xml::{FixtureGroupDef, ShowState};
    let lib = FixtureLibrary::load_with_test_fixtures();
    let mut show = ShowState::default();
    show.patch.push(FixtureInstance {
        id: "fx_1".into(),
        profile: "user/test_tube_8seg.json".into(),
        mode: "34ch Pixel Mode".into(),
        name: "Tube 1".into(),
        universe: 1,
        address: 1,
        channel_count: 34,
        grid_pos: GridPos::default(),
        calibration: FixtureCalibration::default(),
        role: None,
        stage_bounds: Default::default(),
    });
    show.groups.push(FixtureGroupDef {
        id: "grp_all".into(),
        name: "All".into(),
        order: OrderRule::Linear,
        targets: vec!["fx_1".into()],
    });
    // Normal Pass-1 scene (priority 5): Red at 100%
    show.fx_library.push(FxBlockDef {
        id: "blk_red".into(),
        name: "Red".into(),
        target_group: Some("grp_all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "htp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(1.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: None,
                value_start: None,
                value_end: None,
                hex_start: Some("#FF0000".into()),
                hex_end: Some("#FF0000".into()),
                shutter_mode: None,
                order: None,
            },
        ],
    });
    // Override Pass-2 scene (priority 8): Warm White at 70% + Pan=0.8
    show.fx_library.push(FxBlockDef {
        id: "blk_speech".into(),
        name: "Speech".into(),
        target_group: Some("grp_all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "htp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(0.7),
                value_end: Some(0.7),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: None,
                value_start: None,
                value_end: None,
                hex_start: Some("#FFFFFF".into()),
                hex_end: Some("#FFFFFF".into()),
                shutter_mode: None,
                order: None,
            },
            FxElementDef::StaticTrait {
                trait_name: "pan".into(),
                op: "ltp".into(),
                target_group: None,
                palette_ref: None,
                value_start: Some(0.8),
                value_end: Some(0.8),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
            },
        ],
    });

    let sc_normal = SceneDef {
        id: "sc_normal".into(),
        name: "Party Red".into(),
        bank: Some("Main".into()),
        target_group: Some("grp_all".into()),
        priority: 5,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_red".into()],
        timeline_ref: None,
        flash_mode: false,
    };
    let sc_override = SceneDef {
        id: "sc_override".into(),
        name: "Speech Override".into(),
        bank: Some("Main".into()),
        target_group: Some("grp_all".into()),
        priority: 8,
        fade_in_sec: 0.0,
        fade_out_sec: 1.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_speech".into()],
        timeline_ref: None,
        flash_mode: false,
    };
    show.scenes.push(sc_normal.clone());
    show.scenes.push(sc_override.clone());
    show.live_faders.push(crate::show::xml::LiveFaderDef {
        id: "fdr_scene".into(),
        name: "Speech Fader".into(),
        source: crate::show::xml::LiveFaderSource::SceneIntensity {
            scene_id: "sc_override".into(),
        },
        priority: 8,
        color: None,
    });
    show.live_faders.push(crate::show::xml::LiveFaderDef {
        id: "fdr_raw".into(),
        name: "Raw Motor".into(),
        source: crate::show::xml::LiveFaderSource::RawDmx {
            channels: vec![crate::show::xml::DmxChannelRef {
                universe: 1,
                channel: 40,
            }],
            merge_mode: crate::show::xml::RawDmxMergeMode::Ltp,
        },
        priority: 9,
        color: None,
    });

    let plan = compile_render_plan(1, &show, &lib).expect("compile");
    let mut rt = RuntimeControl::new();

    // 1. Trigger normal scene, then Pass-2 override in SAME bank -> normal must NOT be released
    rt.trigger_scene(&sc_normal, 0.0);
    rt.trigger_scene(&sc_override, 1.0);
    assert_eq!(
        rt.active_scenes
            .iter()
            .filter(|s| s.release_t_sec.is_none())
            .count(),
        2,
        "Pass-2 scene must overlay without auto-releasing lower-priority same-bank scene"
    );

    // 2. Apply Quick Color Blue + Group Dimmer 0% -> Pass-2 override stays immune (White @ 0.7)
    rt.set_quick_color_override(Some("#0000FF".into()));
    rt.set_group_dimmer_override("grp_all".into(), Some(0.0));
    let (_, cells_ov) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 1.5,
            frame_index: 1,
        },
        &rt,
    );
    assert!((cells_ov[0].dimmer - 0.7).abs() < 0.02);
    assert!(cells_ov[0].color[0] > 0.9 && cells_ov[0].color[1] > 0.9 && cells_ov[0].color[2] > 0.9);

    // 3. Releasing Pass-2 override smoothly falls back to underlying Pass-1 scene
    rt.set_quick_color_override(None);
    rt.set_group_dimmer_override("grp_all".into(), None);
    rt.release_scene("sc_override", 2.0);
    let (_, cells_mid) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 2.5,
            frame_index: 2,
        },
        &rt,
    );
    // Mid-fade between White (0.7) and Red (1.0): green/blue around 0.5, dimmer ~0.85
    assert!((cells_mid[0].dimmer - 0.85).abs() < 0.05);
    assert!(cells_mid[0].color[1] > 0.35 && cells_mid[0].color[1] < 0.65);

    // 4. Scene Intensity Fader scales ONLY dimmer (0.7 * 0.5 = 0.35) while Pan stays at exact 0.8!
    rt.active_scenes.clear();
    rt.set_live_fader("fdr_scene".into(), 0.5, false, 5.0);
    let (fx_fdr, cells_fdr) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 5.1,
            frame_index: 3,
        },
        &rt,
    );
    assert!(
        (fx_fdr[0].pan - 0.8).abs() < 1e-4,
        "Scene fader must NOT interpolate Pan, got {}",
        fx_fdr[0].pan
    );
    assert!((cells_fdr[0].dimmer - 0.35).abs() < 0.02);

    // 5. Raw DMX fader: 0% = Released/Inactive; 50% writes ~128; Blackout zeroes it!
    let mut qs = crate::mixer::quantizer::QuantizerState::default();
    let frame_zero = crate::engine::evaluator::Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 6.0,
            frame_index: 4,
        },
        &rt,
        &mut qs,
    );
    assert_eq!(frame_zero.universes[0].dmx[39], 0);
    rt.set_live_fader("fdr_raw".into(), 0.5, false, 6.0);
    let frame_half = crate::engine::evaluator::Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 6.1,
            frame_index: 5,
        },
        &rt,
        &mut qs,
    );
    assert!((frame_half.universes[0].dmx[39] as i32 - 128).abs() <= 1);
    rt.set_blackout(true);
    let frame_bo = crate::engine::evaluator::Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 6.2,
            frame_index: 6,
        },
        &rt,
        &mut qs,
    );
    assert_eq!(frame_bo.universes[0].dmx[39], 0);
}

#[test]
fn drop12_phase2_color_mix_vars_ltp_matrix_ww_protection_and_manual_cue_list() {
    let mut plan = RenderPlan::default();
    plan.cell_count = 8;
    for fx_i in 0..2 {
        let fid = format!("fx_{}", fx_i + 1);
        for c in 0..4u16 {
            plan.cells.push(crate::state::plan::CompiledCell {
                fixture_index: fx_i,
                fixture_id: fid.clone(),
                cell_index: c,
                pixel_key: format!("{}", c + 1),
                canvas_xy: [0.1 + 0.1 * (fx_i * 4 + c as usize) as f32, 0.5],
            });
        }
        plan.fixtures.push(crate::state::plan::CompiledFixture {
            id: fid,
            name: format!("Fix {}", fx_i + 1),
            profile: "test".into(),
            mode: "test".into(),
            calibration: crate::show::patch::FixtureCalibration::default(),
            role: None,
            cell_start: fx_i * 4,
            cell_count: 4,
            channels: Vec::new(),
            has_hardware_shutter: false,
            fixture_has_master_intensity: true,
            has_fixture_white: false,
            has_pan_tilt: false,
            has_cmy_mixing: false,
            has_color_mixing_or_wheel: fx_i == 0,
            has_optical_traits: false,
            stage_bounds: Default::default(),
            cell_has_dedicated_intensity: vec![true; 4],
            cell_has_white: vec![false; 4],
        });
    }
    plan.groups.push(crate::state::plan::CompiledGroup {
        id: "grp_front".into(),
        name: "Front".into(),
        order: OrderRule::Linear,
        cells: vec![(0, 0.0), (1, 0.33), (2, 0.66), (3, 1.0)],
        fixtures: vec![(0, 0.0)],
    });
    plan.live_main_color = "#FF0000".into();
    plan.live_accent_color = "#0000FF".into();

    // Block using var:main / var:accent
    plan.fx_blocks.push(FxBlockDef {
        id: "blk_var".into(),
        name: "Var Main Block".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "htp".into(),
                palette_ref: None,
                value_start: Some(1.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
                target_group: None,
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                palette_ref: None,
                value_start: Some(0.0),
                value_end: Some(1.0),
                hex_start: Some("var:main".into()),
                hex_end: Some("var:accent".into()),
                shutter_mode: None,
                order: None,
                target_group: None,
            },
        ],
    });
    // Second scene (green) for Cue List step 2
    plan.fx_blocks.push(FxBlockDef {
        id: "blk_green".into(),
        name: "Green".into(),
        target_group: Some("all".into()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "dimmer".into(),
                op: "htp".into(),
                palette_ref: None,
                value_start: Some(1.0),
                value_end: Some(1.0),
                hex_start: None,
                hex_end: None,
                shutter_mode: None,
                order: None,
                target_group: None,
            },
            FxElementDef::StaticTrait {
                trait_name: "color".into(),
                op: "ltp".into(),
                palette_ref: None,
                value_start: Some(0.0),
                value_end: Some(1.0),
                hex_start: Some("#00FF00".into()),
                hex_end: Some("#00FF00".into()),
                shutter_mode: None,
                order: None,
                target_group: None,
            },
        ],
    });
    let sc_var = SceneDef {
        id: "sc_var".into(),
        name: "Var Scene".into(),
        bank: Some("Main".into()),
        target_group: Some("all".into()),
        priority: 5,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_var".into()],
        timeline_ref: None,
        flash_mode: false,
    };
    let sc_green = SceneDef {
        id: "sc_green".into(),
        name: "Green Scene".into(),
        bank: Some("Main".into()),
        target_group: Some("all".into()),
        priority: 5,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_green".into()],
        timeline_ref: None,
        flash_mode: false,
    };
    let steps = vec![
        SceneSequenceStepDef {
            scene_id: "sc_var".into(),
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            fade_sec: 1.0,
            note: "Cue 1".into(),
        },
        SceneSequenceStepDef {
            scene_id: "sc_green".into(),
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            fade_sec: 1.0,
            note: "Cue 2".into(),
        },
    ];
    plan.fx_blocks.push(FxBlockDef {
        id: "blk_cuelist".into(),
        name: "Show Cue List".into(),
        target_group: Some("all".into()),
        duration_beats: 8.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SceneSequence {
            playback_mode: SequencePlaybackMode::ManualGo,
            steps: steps.clone(),
            random_next_scene: false,
            clear_color_mix_on_go: true,
        }],
    });
    let sc_cuelist = SceneDef {
        id: "sc_cuelist".into(),
        name: "Show Cue List".into(),
        bank: Some("Cues".into()),
        target_group: Some("all".into()),
        priority: 5,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 8.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_cuelist".into()],
        timeline_ref: None,
        flash_mode: false,
    };
    plan.scenes.extend([sc_var.clone(), sc_green, sc_cuelist]);

    // 1. Live var:main & var:accent resolution
    let mut rt = RuntimeControl::default();
    rt.trigger_scene(&sc_var, 0.0);
    let (_, cells0) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 1.0,
            frame_index: 1,
        },
        &rt,
    );
    // Cell 0 (u=0) = var:main (#FF0000), Cell 7 (u=1) = var:accent (#0000FF)
    assert!(cells0[0].color[0] > 0.95 && cells0[0].color[2] < 0.05);
    assert!(cells0[7].color[2] > 0.95 && cells0[7].color[0] < 0.05);

    // Changing runtime live_main_color immediately changes cell 0 without recompiling RenderPlan
    rt.set_live_color_var(false, "#00FF00".into());
    let (_, cells1) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 1.1,
            frame_index: 2,
        },
        &rt,
    );
    assert!(cells1[0].color[1] > 0.95 && cells1[0].color[0] < 0.05);

    // 2. LTP Color Mix matrix + WW/dimmer-only fixture protection + smooth Rel [x] fade-out
    rt.set_color_mix_override("all", "#0000FF", 0.0, 2.0);
    rt.set_color_mix_override("grp_front", "#FF0000", 0.0, 2.1);
    let (_, cells_mix) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 2.2,
            frame_index: 3,
        },
        &rt,
    );
    // Front RGB fixture (cells 0..4) overridden by later LTP grp_front -> Red
    assert!(cells_mix[0].color[0] > 0.95 && cells_mix[0].color[2] < 0.05);
    // Fixture 1 (cells 4..8) has_color_mixing_or_wheel = false -> NOT touched by Color Mix!
    assert_eq!(cells_mix[7].color, cells1[7].color);

    // Release grp_front with 1.0s fade -> at t=2.7s (50% fade out), cell 0 blends between Blue (ALL) and Red (releasing grp_front)
    rt.release_color_mix_override("grp_front", 1.0, 2.2);
    let (_, cells_rel) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 2.7,
            frame_index: 4,
        },
        &rt,
    );
    assert!(cells_rel[0].color[0] > 0.35 && cells_rel[0].color[0] < 0.65);
    assert!(cells_rel[0].color[2] > 0.35 && cells_rel[0].color[2] < 0.65);

    // 3. Manual Cue List (GO / BACK / smooth crossfade + Clear Color Mix on GO)
    rt.release_all_scenes(3.0);
    rt.cue_list.load(Some("sc_cuelist".into()), 3.0, 0.0);
    assert_eq!(rt.cue_list.go(&steps, Some(0.0), 3.0), Some(0));
    assert_eq!(rt.cue_list.current_step_index, Some(0));
    // Trigger GO to step 1 (Green) with 1.0s fade at t=4.0s
    assert_eq!(rt.cue_list.go(&steps, Some(1.0), 4.0), Some(1));
    rt.clear_all_color_mix_overrides(0.0, 4.0);
    let (_, cells_mid) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 4.5,
            frame_index: 5,
        },
        &rt,
    );
    // Mid-crossfade into Green scene (cell 7 was Blue in step 0, Green in step 1 -> blended)
    assert!(cells_mid[7].color[1] > 0.25);
    let (_, cells_done) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 5.5,
            frame_index: 6,
        },
        &rt,
    );
    assert!(cells_done[7].color[1] > 0.95);

    // BACK steps cleanly back to step 0
    assert_eq!(rt.cue_list.back(&steps, Some(0.0), 6.0), Some(0));
    assert_eq!(rt.cue_list.current_step_index, Some(0));
    rt.cue_list.stop(7.0, 0.0);
    assert_eq!(rt.cue_list.current_step_index, None);
}
