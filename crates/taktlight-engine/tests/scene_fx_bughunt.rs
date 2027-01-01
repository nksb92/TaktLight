use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
use taktlight_engine::fx::scene::evaluate_scenes_and_live_layers;
use taktlight_engine::mixer::traits::ShutterState;
use taktlight_engine::ofl::library::FixtureLibrary;
use taktlight_engine::show::compiler::compile_render_plan;
use taktlight_engine::show::patch::{FixtureCalibration, FixtureInstance, StageBounds};
use taktlight_engine::show::spatial::GridPos;
use taktlight_engine::show::undo::{ShowCommand, UndoHistory};
use taktlight_engine::show::xml::{
    DurationUnit, FixtureGroupDef, FxBlockDef, FxElementDef, PositionPaletteDef, SceneDef,
    SceneSequenceStepDef, SceneStackEntryDef, SequencePlaybackMode, ShowState, StepPhaserStepDef,
};
use taktlight_engine::state::plan::{ArtNetOutputMode, ProtocolKind, UniverseConfig};
use taktlight_engine::state::runtime::RuntimeControl;

fn load_rlcv3() -> (FixtureLibrary, String, u16) {
    let lib = FixtureLibrary::load(None);
    let rlcv3 = lib.resolve_entry("standard/rlcv3.json").unwrap();
    let chosen = rlcv3
        .expanded_modes
        .iter()
        .find(|m| {
            m.cells.len() > 1
                && m.channels.iter().any(|c| {
                    matches!(
                        c.target,
                        taktlight_engine::ofl::expander::ChannelTarget::Fixture
                    ) && matches!(
                        c.role,
                        taktlight_engine::ofl::expander::ChannelRole::Intensity
                    )
                })
        })
        .unwrap_or(&rlcv3.expanded_modes[0]);
    (lib, chosen.name.clone(), chosen.channel_count as u16)
}

fn base_show(mode: &str, channel_count: u16) -> ShowState {
    let mut show = ShowState::default();
    show.network_outputs.universes = vec![UniverseConfig::new(
        1,
        ProtocolKind::ArtNet {
            mode: ArtNetOutputMode::Broadcast,
            net: 0,
            subnet: 0,
            uni: 0,
        },
    )];
    show.patch.push(FixtureInstance {
        id: "fx_1".to_string(),
        profile: "standard/rlcv3.json".to_string(),
        mode: mode.to_string(),
        name: "Fixture 1".to_string(),
        universe: 1,
        address: 1,
        channel_count,
        grid_pos: GridPos::default(),
        calibration: FixtureCalibration::default(),
        role: None,
        stage_bounds: StageBounds::default(),
    });
    show
}

#[test]
fn bug1_audio_meter_step_phaser_and_color_step_chase_open_hardware_master_dimmer() {
    let (lib, rlcv3_mode, rlcv3_ch) = load_rlcv3();
    let mut show = base_show(&rlcv3_mode, rlcv3_ch);

    show.fx_library.push(FxBlockDef {
        id: "blk_audio".to_string(),
        name: "Audio Meter".to_string(),
        target_group: Some("all".to_string()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::AudioMeter {
            op: "ltp".to_string(),
            source: "bass".to_string(),
            color_mode: "single_color".to_string(),
            color_hex: Some("#FF0000".to_string()),
            palette_ref: None,
            sensitivity: 1.0,
            peak_hold: true,
            studio_preview: true,
            order: None,
        }],
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_phaser".to_string(),
        name: "Step Phaser".to_string(),
        target_group: Some("all".to_string()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::StepPhaser {
            op: "ltp".to_string(),
            rate_beats: Some(4.0),
            speed_hz: None,
            rate_cycles: None,
            phase_deg: 0.0,
            phase_spread_deg: 0.0,
            order: None,
            steps: vec![
                StepPhaserStepDef {
                    width: 1.0,
                    hold: 0.0,
                    transition: "snap".to_string(),
                    dimmer: Some(1.0),
                    color: Some("#FF0000".to_string()),
                    pan: None,
                    tilt: None,
                    position_palette_ref: None,
                    zoom: None,
                    focus: None,
                    shutter_mode: None,
                    shutter_hz: None,
                },
                StepPhaserStepDef {
                    width: 1.0,
                    hold: 0.0,
                    transition: "snap".to_string(),
                    dimmer: Some(0.5),
                    color: Some("#0000FF".to_string()),
                    pan: None,
                    tilt: None,
                    position_palette_ref: None,
                    zoom: None,
                    focus: None,
                    shutter_mode: None,
                    shutter_hz: None,
                },
            ],
        }],
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_color_chase".to_string(),
        name: "Color Chase".to_string(),
        target_group: Some("all".to_string()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::StepChase {
            trait_name: "color".to_string(),
            op: "ltp".to_string(),
            step_beats: None,
            speed_hz: None,
            rate_cycles: Some(1.0),
            one_way: true,
            pixels_on: Some(4),
            active_ratio: None,
            fade: 0.0,
            amplitude: 1.0,
            palette_ref: None,
            chase_color_hex: Some("#FF0000".to_string()),
            bg_color_hex: None,
            chase_colors: vec![],
            color_mode: None,
            lead_fade: None,
            tail_fade: None,
            order: None,
        }],
    });

    for (sc_id, blk_id) in [
        ("sc_audio", "blk_audio"),
        ("sc_phaser", "blk_phaser"),
        ("sc_chase", "blk_color_chase"),
    ] {
        show.scenes.push(SceneDef {
            id: sc_id.to_string(),
            name: sc_id.to_string(),
            bank: Some("Bank 1".to_string()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec![blk_id.to_string()],
            timeline_ref: None,
            flash_mode: false,
        });
    }

    let plan = compile_render_plan(1, &show, &lib).unwrap();
    let master_ch_addr = plan.fixtures[0]
        .channels
        .iter()
        .find(|c| {
            matches!(
                c.target,
                taktlight_engine::ofl::expander::ChannelTarget::Fixture
            ) && matches!(
                c.role,
                taktlight_engine::ofl::expander::ChannelRole::Intensity
            )
        })
        .unwrap()
        .dmx_address as usize;

    let mut failures = Vec::new();
    for sc_id in ["sc_audio", "sc_phaser", "sc_chase"] {
        let mut rt = RuntimeControl::default();
        let sc = show.scenes.iter().find(|s| s.id == sc_id).unwrap();
        rt.trigger_scene(sc, 0.0);
        let mut qs = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.05,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        let master_dmx = frame.universes[0].dmx[master_ch_addr - 1];
        if master_dmx == 0 {
            failures.push(format!("{sc_id}=0"));
        }
    }
    assert!(
        failures.is_empty(),
        "Hardware Master Dimmer stayed at DMX 0 (blacked out) for: {}",
        failures.join(", ")
    );
}

#[test]
fn bug4_scene_sequence_crossfade_preserves_beam_and_shutter_traits() {
    let (lib, rlcv3_mode, rlcv3_ch) = load_rlcv3();
    let mut show = base_show(&rlcv3_mode, rlcv3_ch);

    for blk_id in ["blk_step1", "blk_step2"] {
        show.fx_library.push(FxBlockDef {
            id: blk_id.to_string(),
            name: blk_id.to_string(),
            target_group: Some("all".to_string()),
            duration_beats: 2.0,
            duration_sec: Some(1.0),
            loop_block: true,
            elements: vec![
                FxElementDef::StaticTrait {
                    trait_name: "zoom".to_string(),
                    op: "ltp".to_string(),
                    target_group: None,
                    palette_ref: None,
                    value_start: Some(0.9),
                    value_end: Some(0.9),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "gobo_slot".to_string(),
                    op: "ltp".to_string(),
                    target_group: None,
                    palette_ref: None,
                    value_start: Some(3.0),
                    value_end: Some(3.0),
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: None,
                    order: None,
                },
                FxElementDef::StaticTrait {
                    trait_name: "shutter".to_string(),
                    op: "ltp".to_string(),
                    target_group: None,
                    palette_ref: None,
                    value_start: None,
                    value_end: None,
                    hex_start: None,
                    hex_end: None,
                    shutter_mode: Some("closed".to_string()),
                    order: None,
                },
            ],
        });
    }
    for (sc_id, blk_id) in [("sc_s1", "blk_step1"), ("sc_s2", "blk_step2")] {
        show.scenes.push(SceneDef {
            id: sc_id.to_string(),
            name: sc_id.to_string(),
            bank: Some("Bank 1".to_string()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 1.0,
            duration_unit: DurationUnit::Seconds,
            block_refs: vec![blk_id.to_string()],
            timeline_ref: None,
            flash_mode: false,
        });
    }
    show.fx_library.push(FxBlockDef {
        id: "blk_seq".to_string(),
        name: "Seq".to_string(),
        target_group: Some("all".to_string()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SceneSequence {
            playback_mode: SequencePlaybackMode::Loop,
            random_next_scene: false,
            clear_color_mix_on_go: false,
            steps: vec![
                SceneSequenceStepDef {
                    scene_id: "sc_s1".to_string(),
                    duration_value: 1.0,
                    duration_unit: DurationUnit::Seconds,
                    fade_sec: 0.5,
                    note: String::new(),
                },
                SceneSequenceStepDef {
                    scene_id: "sc_s2".to_string(),
                    duration_value: 1.0,
                    duration_unit: DurationUnit::Seconds,
                    fade_sec: 0.5,
                    note: String::new(),
                },
            ],
        }],
    });
    let seq_scene = SceneDef {
        id: "sc_seq".to_string(),
        name: "Seq".to_string(),
        bank: Some("Bank 1".to_string()),
        target_group: None,
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 2.0,
        duration_unit: DurationUnit::Seconds,
        block_refs: vec!["blk_seq".to_string()],
        timeline_ref: None,
        flash_mode: false,
    };
    show.scenes.push(seq_scene.clone());

    let plan = compile_render_plan(1, &show, &lib).unwrap();
    let mut rt = RuntimeControl::default();
    rt.trigger_scene(&seq_scene, 0.0);

    let (steady_fx, _) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 0.6,
            frame_index: 10,
        },
        &rt,
    );
    let (fade_fx, _) = evaluate_scenes_and_live_layers(
        &plan,
        &ClockInput {
            t_sec: 1.25,
            frame_index: 40,
        },
        &rt,
    );
    assert!(steady_fx[0].zoom_touched);
    assert_eq!(steady_fx[0].gobo_slot, 3);
    assert_eq!(steady_fx[0].shutter, ShutterState::Closed);

    assert_eq!(
        (
            fade_fx[0].zoom_touched,
            fade_fx[0].gobo_slot,
            fade_fx[0].shutter
        ),
        (true, 3, ShutterState::Closed),
        "SceneSequence crossfade dropped beam/shutter traits: got zoom_touched={}, gobo_slot={}, shutter={:?}",
        fade_fx[0].zoom_touched,
        fade_fx[0].gobo_slot,
        fade_fx[0].shutter
    );
}

#[test]
fn bug5_scene_stack_honors_parent_target_group_when_child_block_defaults_to_all() {
    let (lib, rlcv3_mode, rlcv3_ch) = load_rlcv3();
    let mut show = base_show(&rlcv3_mode, rlcv3_ch);
    let fx2_addr = rlcv3_ch + 10;
    show.patch.push(FixtureInstance {
        id: "fx_2".to_string(),
        profile: "standard/rlcv3.json".to_string(),
        mode: rlcv3_mode.clone(),
        name: "Fixture 2".to_string(),
        universe: 1,
        address: fx2_addr,
        channel_count: rlcv3_ch,
        grid_pos: GridPos::default(),
        calibration: FixtureCalibration::default(),
        role: None,
        stage_bounds: StageBounds::default(),
    });
    show.groups.push(FixtureGroupDef {
        id: "grp_only_fx1".to_string(),
        name: "Only FX 1".to_string(),
        order: taktlight_engine::show::spatial::OrderRule::Linear,
        targets: vec!["fx_1".to_string()],
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_child".to_string(),
        name: "Child".to_string(),
        target_group: Some("all".to_string()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![
            FxElementDef::StaticTrait {
                trait_name: "dimmer".to_string(),
                op: "htp".to_string(),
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
                trait_name: "color".to_string(),
                op: "ltp".to_string(),
                target_group: None,
                palette_ref: None,
                value_start: Some(0.0),
                value_end: Some(1.0),
                hex_start: Some("#FF0000".to_string()),
                hex_end: Some("#FF0000".to_string()),
                shutter_mode: None,
                order: None,
            },
        ],
    });
    show.scenes.push(SceneDef {
        id: "sc_child".to_string(),
        name: "Child".to_string(),
        bank: Some("Bank 1".to_string()),
        target_group: None,
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_child".to_string()],
        timeline_ref: None,
        flash_mode: false,
    });
    show.fx_library.push(FxBlockDef {
        id: "blk_stack".to_string(),
        name: "Stack".to_string(),
        target_group: Some("grp_only_fx1".to_string()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::SceneStack {
            entries: vec![SceneStackEntryDef {
                scene_id: "sc_child".to_string(),
                muted: false,
                weight: 1.0,
            }],
            inline_overrides: vec![],
        }],
    });
    let stack_scene = SceneDef {
        id: "sc_stack".to_string(),
        name: "Stack".to_string(),
        bank: Some("Bank 1".to_string()),
        target_group: Some("grp_only_fx1".to_string()),
        priority: 10,
        fade_in_sec: 0.0,
        fade_out_sec: 0.0,
        duration_value: 4.0,
        duration_unit: DurationUnit::Beats,
        block_refs: vec!["blk_stack".to_string()],
        timeline_ref: None,
        flash_mode: false,
    };
    show.scenes.push(stack_scene.clone());

    let plan = compile_render_plan(1, &show, &lib).unwrap();
    let fx1_master_addr = plan.fixtures[0]
        .channels
        .iter()
        .find(|c| {
            matches!(
                c.target,
                taktlight_engine::ofl::expander::ChannelTarget::Fixture
            ) && matches!(
                c.role,
                taktlight_engine::ofl::expander::ChannelRole::Intensity
            )
        })
        .unwrap()
        .dmx_address as usize;
    let fx2_master_addr = plan.fixtures[1]
        .channels
        .iter()
        .find(|c| {
            matches!(
                c.target,
                taktlight_engine::ofl::expander::ChannelTarget::Fixture
            ) && matches!(
                c.role,
                taktlight_engine::ofl::expander::ChannelRole::Intensity
            )
        })
        .unwrap()
        .dmx_address as usize;

    let mut rt = RuntimeControl::default();
    rt.trigger_scene(&stack_scene, 0.0);
    let mut qs = QuantizerState::default();
    let frame = Engine::evaluate_frame(
        &plan,
        &ClockInput {
            t_sec: 0.1,
            frame_index: 1,
        },
        &rt,
        &mut qs,
    );
    let fx1_master = frame.universes[0].dmx[fx1_master_addr - 1];
    let fx2_master = frame.universes[0].dmx[fx2_master_addr - 1];
    assert_eq!(fx1_master, 255);
    assert_eq!(
        fx2_master, 0,
        "SceneStack scoped to grp_only_fx1 leaked onto fx_2 (got master DMX {fx2_master})!"
    );
}

#[test]
fn bug6a_delete_position_palette_unlinks_step_phaser_position_palette_ref() {
    let mut show = ShowState::default();
    let pos_pal = PositionPaletteDef {
        id: "pos_stage_center".to_string(),
        name: "Stage Center".to_string(),
        pan: 0.4,
        tilt: 0.6,
    };
    show.position_palettes.push(pos_pal.clone());
    show.fx_library.push(FxBlockDef {
        id: "blk_phaser".to_string(),
        name: "Phaser".to_string(),
        target_group: Some("all".to_string()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::StepPhaser {
            op: "ltp".to_string(),
            rate_beats: Some(4.0),
            speed_hz: None,
            rate_cycles: None,
            phase_deg: 0.0,
            phase_spread_deg: 0.0,
            order: None,
            steps: vec![StepPhaserStepDef {
                width: 1.0,
                hold: 0.0,
                transition: "smooth".to_string(),
                dimmer: Some(1.0),
                color: None,
                pan: None,
                tilt: None,
                position_palette_ref: Some("pos_stage_center".to_string()),
                zoom: None,
                focus: None,
                shutter_mode: None,
                shutter_hz: None,
            }],
        }],
    });

    let mut history = UndoHistory::default();
    history
        .execute(
            &mut show,
            ShowCommand::DeletePositionPalette { removed: pos_pal },
        )
        .unwrap();

    if let FxElementDef::StepPhaser { steps, .. } = &show.fx_library[0].elements[0] {
        assert_eq!(
            steps[0].position_palette_ref, None,
            "DeletePositionPalette left dangling StepPhaserStepDef::position_palette_ref!"
        );
    }
}

#[test]
fn bug6b_delete_position_palette_undo_restores_unlinked_motion2d_palette_ref() {
    let mut show = ShowState::default();
    let pos_pal = PositionPaletteDef {
        id: "pos_stage_center".to_string(),
        name: "Stage Center".to_string(),
        pan: 0.4,
        tilt: 0.6,
    };
    show.position_palettes.push(pos_pal.clone());
    show.fx_library.push(FxBlockDef {
        id: "blk_motion".to_string(),
        name: "Motion".to_string(),
        target_group: Some("all".to_string()),
        duration_beats: 4.0,
        duration_sec: None,
        loop_block: true,
        elements: vec![FxElementDef::Motion2D {
            op: "ltp".to_string(),
            shape: "circle".to_string(),
            center_pan: 0.5,
            center_tilt: 0.5,
            pan_amplitude: 0.2,
            tilt_amplitude: 0.2,
            rate_beats: Some(4.0),
            speed_hz: None,
            rate_cycles: None,
            phase_deg: 0.0,
            phase_spread_deg: 90.0,
            lissajous_ratio_x: 2.0,
            lissajous_ratio_y: 3.0,
            lissajous_phase_deg: 90.0,
            palette_ref: Some("pos_stage_center".to_string()),
            order: None,
        }],
    });

    let snapshot_before = show.clone();
    let mut history = UndoHistory::default();
    history
        .execute(
            &mut show,
            ShowCommand::DeletePositionPalette { removed: pos_pal },
        )
        .unwrap();
    history.undo(&mut show).unwrap();

    assert_eq!(
        show.fx_library, snapshot_before.fx_library,
        "Undo of DeletePositionPalette failed to restore Motion2D palette_ref!"
    );
}
