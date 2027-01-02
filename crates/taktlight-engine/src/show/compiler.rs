use std::collections::HashMap;
use std::str::FromStr;

use crate::fx::automation::CompiledClipPhaseLut;
use crate::mixer::color::{
    CompiledBeamPalette, CompiledColorPalette, CompiledDimmerPalette, CompiledPositionPalette,
};
use crate::mixer::quantizer::resolve_slot_oklab;
use crate::ofl::expander::ChannelRole;
use crate::ofl::library::FixtureLibrary;
use crate::state::plan::{
    CompiledCell, CompiledChannelSlot, CompiledFixture, CompiledGroup, CompiledHazerLane,
    CompiledLiveFader, CompiledLiveFaderSource, CompiledRawDmxChannel, RenderPlan,
};

use super::spatial::compute_order_u;
use super::targets::TargetRef;
use super::xml::{AutomationTarget, ShowState};
use super::ShowError;

pub fn compile_render_plan(
    revision: u64,
    show: &ShowState,
    library: &FixtureLibrary,
) -> Result<RenderPlan, ShowError> {
    let universes = show.network_outputs.universes.clone();
    let universe_index_map: HashMap<u16, usize> = universes
        .iter()
        .enumerate()
        .map(|(idx, u)| (u.id, idx))
        .collect();

    let mut base_dmx = vec![[0u8; 512]; universes.len()];
    let mut compiled_fixtures = Vec::with_capacity(show.patch.len());
    let mut compiled_cells = Vec::new();
    let mut fixture_cell_ranges: HashMap<String, (usize, u16)> = HashMap::new();

    for inst in &show.patch {
        let Some(detail) = library.resolve_entry(&inst.profile) else {
            continue;
        };
        let Some(expanded_mode) = detail.expanded_modes.iter().find(|m| m.name == inst.mode) else {
            continue;
        };
        let fx_idx = compiled_fixtures.len();

        let cell_start = compiled_cells.len();
        let cell_count = expanded_mode.cells.len() as u16;
        for cell in &expanded_mode.cells {
            compiled_cells.push(CompiledCell {
                fixture_index: fx_idx,
                fixture_id: inst.id.clone(),
                cell_index: cell.cell_index,
                pixel_key: cell.pixel_key.clone(),
                canvas_xy: inst.grid_pos.transform_cell_uv(cell.local_uv),
            });
        }
        fixture_cell_ranges.insert(inst.id.clone(), (cell_start, cell_count));

        let mut compiled_channels = Vec::with_capacity(expanded_mode.channels.len());
        for ch in &expanded_mode.channels {
            let linear_addr = inst.address + (ch.dmx_offset as u16);
            let (universe_id, dmx_address) = if linear_addr <= 512 {
                (inst.universe, linear_addr)
            } else {
                (inst.universe + 1, linear_addr - 512)
            };
            let universe_index = universe_index_map.get(&universe_id).copied();

            if let Some(u_idx) = universe_index {
                if ch.default_value > 0 && (1..=512).contains(&dmx_address) {
                    base_dmx[u_idx][(dmx_address - 1) as usize] = ch.default_value;
                }
            }

            let wheel_slot_oklabs = match &ch.role {
                ChannelRole::WheelSlot { slots, .. } => {
                    slots.iter().map(resolve_slot_oklab).collect()
                }
                _ => Vec::new(),
            };

            compiled_channels.push(CompiledChannelSlot {
                universe_id,
                universe_index,
                dmx_address,
                name: ch.name.clone(),
                default_value: ch.default_value,
                target: ch.target.clone(),
                role: ch.role.clone(),
                fine_channel_offset: ch.fine_channel_offset,
                wheel_slot_oklabs,
            });
        }

        let mut compiled_fx = CompiledFixture {
            id: inst.id.clone(),
            name: inst.name.clone(),
            profile: inst.profile.clone(),
            mode: inst.mode.clone(),
            calibration: inst.calibration,
            stage_bounds: inst.stage_bounds.sanitized(),
            role: inst.role,
            cell_start,
            cell_count,
            channels: compiled_channels,
            has_hardware_shutter: false,
            fixture_has_master_intensity: false,
            has_fixture_white: false,
            has_pan_tilt: false,
            has_cmy_mixing: false,
            has_color_mixing_or_wheel: false,
            has_optical_traits: false,
            cell_has_dedicated_intensity: Vec::new(),
            cell_has_white: Vec::new(),
        };
        compiled_fx.compute_precomputed_flags();
        compiled_fixtures.push(compiled_fx);
    }

    let fixture_index_by_id: HashMap<&str, usize> = compiled_fixtures
        .iter()
        .enumerate()
        .map(|(idx, fx)| (fx.id.as_str(), idx))
        .collect();

    let compile_group_fixtures =
        |raw_cells: &[usize], order: super::spatial::OrderRule| -> Vec<(usize, f32)> {
            let mut raw_fx: Vec<usize> = Vec::new();
            for &c_idx in raw_cells {
                if let Some(cell) = compiled_cells.get(c_idx) {
                    if !raw_fx.contains(&cell.fixture_index) {
                        raw_fx.push(cell.fixture_index);
                    }
                }
            }
            let total_fx = raw_fx.len();
            raw_fx
                .into_iter()
                .enumerate()
                .map(|(i, fx_idx)| (fx_idx, compute_order_u(order, i, total_fx)))
                .collect()
        };

    let mut compiled_groups = Vec::with_capacity(show.groups.len());
    for grp in &show.groups {
        let mut raw_cell_indices: Vec<usize> = Vec::new();
        let mut raw_fixture_indices: Vec<usize> = Vec::new();
        for target_str in &grp.targets {
            let parsed = TargetRef::from_str(target_str)?;
            if let Some(&(cell_start, cell_count)) = fixture_cell_ranges.get(parsed.fixture_id()) {
                let expanded = parsed.expand_cell_indices(cell_count);
                if !expanded.is_empty() {
                    if let Some(&fx_idx) = fixture_index_by_id.get(parsed.fixture_id()) {
                        if !raw_fixture_indices.contains(&fx_idx) {
                            raw_fixture_indices.push(fx_idx);
                        }
                    }
                }
                for local_idx in expanded {
                    raw_cell_indices.push(cell_start + (local_idx as usize));
                }
            }
        }
        let total = raw_cell_indices.len();
        let cells: Vec<(usize, f32)> = raw_cell_indices
            .into_iter()
            .enumerate()
            .map(|(i, global_cell_idx)| (global_cell_idx, compute_order_u(grp.order, i, total)))
            .collect();
        let total_fx = raw_fixture_indices.len();
        let fixtures: Vec<(usize, f32)> = raw_fixture_indices
            .into_iter()
            .enumerate()
            .map(|(i, fx_idx)| (fx_idx, compute_order_u(grp.order, i, total_fx)))
            .collect();

        compiled_groups.push(CompiledGroup {
            id: grp.id.clone(),
            name: grp.name.clone(),
            order: grp.order,
            cells,
            fixtures,
        });
    }

    // Synthesize non-persisted implicit role groups when any patched fixture has an assigned Auto-Pilot role.
    if compiled_fixtures.iter().any(|f| f.role.is_some()) {
        use super::patch::FixtureRole;
        use super::spatial::OrderRule;
        let mut by_role: std::collections::BTreeMap<FixtureRole, Vec<usize>> =
            std::collections::BTreeMap::new();
        let mut generic_cells: Vec<usize> = Vec::new();
        for fx in &compiled_fixtures {
            let start = fx.cell_start;
            let end = (fx.cell_start + fx.cell_count as usize).min(compiled_cells.len());
            match fx.role {
                Some(role) => by_role.entry(role).or_default().extend(start..end),
                None => generic_cells.extend(start..end),
            }
        }
        for (role, raw_cells) in by_role {
            let gid = role.implicit_group_id();
            if raw_cells.is_empty() || compiled_groups.iter().any(|g| g.id == gid) {
                continue;
            }
            let fixtures = compile_group_fixtures(&raw_cells, OrderRule::Linear);
            let total = raw_cells.len();
            let cells: Vec<(usize, f32)> = raw_cells
                .into_iter()
                .enumerate()
                .map(|(i, idx)| (idx, compute_order_u(OrderRule::Linear, i, total)))
                .collect();
            compiled_groups.push(CompiledGroup {
                id: gid.to_string(),
                name: format!("Auto-Pilot Role ({})", role.as_str()),
                order: OrderRule::Linear,
                cells,
                fixtures,
            });
        }
        if !generic_cells.is_empty()
            && !compiled_groups
                .iter()
                .any(|g| g.id == crate::audio::autopilot::IMPLICIT_GENERIC_ROLE_GROUP)
        {
            let fixtures = compile_group_fixtures(&generic_cells, OrderRule::Linear);
            let total = generic_cells.len();
            let cells: Vec<(usize, f32)> = generic_cells
                .into_iter()
                .enumerate()
                .map(|(i, idx)| (idx, compute_order_u(OrderRule::Linear, i, total)))
                .collect();
            compiled_groups.push(CompiledGroup {
                id: crate::audio::autopilot::IMPLICIT_GENERIC_ROLE_GROUP.to_string(),
                name: "Auto-Pilot Role (generic)".to_string(),
                order: OrderRule::Linear,
                cells,
                fixtures,
            });
        }
    }

    let mut color_palettes: Vec<CompiledColorPalette> = show
        .color_palettes
        .iter()
        .map(CompiledColorPalette::from_def)
        .collect();
    let dimmer_palettes: Vec<CompiledDimmerPalette> = show
        .dimmer_palettes
        .iter()
        .map(CompiledDimmerPalette::from_def)
        .collect();
    let compiled_fixture_ids: Vec<&str> = compiled_fixtures.iter().map(|f| f.id.as_str()).collect();
    let position_palettes: Vec<CompiledPositionPalette> = show
        .position_palettes
        .iter()
        .map(|def| CompiledPositionPalette::from_def_with_fixture_ids(def, &compiled_fixture_ids))
        .collect();
    let beam_palettes: Vec<CompiledBeamPalette> = show
        .beam_palettes
        .iter()
        .map(CompiledBeamPalette::from_def)
        .collect();

    let is_container_only_elements = |elements: &[crate::show::xml::FxElementDef]| -> bool {
        !elements.is_empty()
            && elements.iter().all(|el| {
                matches!(
                    el,
                    crate::show::xml::FxElementDef::SceneStack { .. }
                        | crate::show::xml::FxElementDef::SceneSequence { .. }
                )
            })
    };

    // Validate target precedence across referenced scene FX blocks
    for scene in &show.scenes {
        for block_id in &scene.block_refs {
            let Some(block) = show.fx_library.iter().find(|b| &b.id == block_id) else {
                continue;
            };
            if is_container_only_elements(&block.elements) {
                continue;
            }
            let has_target = scene
                .target_group
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    block
                        .target_group
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })
                .is_some();
            if !has_target {
                return Err(ShowError::MissingTargetGroup(block.id.clone()));
            }
        }
    }

    // Validate target precedence across Timeline tracks and clips
    for tl in &show.timelines {
        for track in &tl.tracks {
            let track_has_target = track
                .target_group
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .is_some();
            for clip in &track.clips {
                if let Some(ref scene_id) = clip.ref_scene {
                    let Some(scene) = show.scenes.iter().find(|s| &s.id == scene_id) else {
                        continue;
                    };
                    let scene_has_target = scene
                        .target_group
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .is_some();
                    for block_id in &scene.block_refs {
                        let Some(block) = show.fx_library.iter().find(|b| &b.id == block_id) else {
                            continue;
                        };
                        if is_container_only_elements(&block.elements) {
                            continue;
                        }
                        let block_has_target = block
                            .target_group
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .is_some();
                        if !track_has_target && !scene_has_target && !block_has_target {
                            return Err(ShowError::MissingTargetGroup(block.id.clone()));
                        }
                    }
                } else if let Some(ref block_id) = clip.ref_block {
                    let Some(block) = show.fx_library.iter().find(|b| &b.id == block_id) else {
                        continue;
                    };
                    if is_container_only_elements(&block.elements) {
                        continue;
                    }
                    let block_has_target = block
                        .target_group
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .is_some();
                    if !track_has_target && !block_has_target {
                        return Err(ShowError::MissingTargetGroup(block.id.clone()));
                    }
                } else if !clip.inline_fx.is_empty()
                    && !track_has_target
                    && !is_container_only_elements(&clip.inline_fx)
                {
                    return Err(ShowError::MissingTargetGroup(track.id.clone()));
                }
            }
        }
    }

    // Precompute deterministic cumulative phase LUTs for clips with Speed automation curves
    let clip_phase_luts: Vec<Vec<Vec<Option<CompiledClipPhaseLut>>>> = show
        .timelines
        .iter()
        .map(|tl| {
            tl.tracks
                .iter()
                .map(|tr| {
                    tr.clips
                        .iter()
                        .map(|clip| {
                            clip.automation_curves
                                .iter()
                                .find(|c| {
                                    c.target == AutomationTarget::Speed && !c.keyframes.is_empty()
                                })
                                .map(|speed_curve| {
                                    CompiledClipPhaseLut::build(
                                        speed_curve,
                                        clip.start_sec,
                                        clip.duration_sec,
                                        &tl.tempo_map,
                                        show.bpm,
                                    )
                                })
                        })
                        .collect()
                })
                .collect()
        })
        .collect();

    let mut fx_blocks = show.fx_library.clone();
    let mut scenes = show.scenes.clone();
    if !compiled_fixtures.is_empty() {
        let existing_pal_ids: Vec<String> = color_palettes.iter().map(|p| p.id.clone()).collect();
        let (auto_blocks, auto_scenes, fallback_pals) =
            crate::audio::autopilot::build_procedural_autopilot_assets_for_roles(
                &compiled_fixtures,
                compiled_cells.len(),
                &existing_pal_ids,
            );
        for blk in auto_blocks {
            if !fx_blocks.iter().any(|b| b.id == blk.id) {
                fx_blocks.push(blk);
            }
        }
        for sc in auto_scenes {
            if !scenes.iter().any(|s| s.id == sc.id) {
                scenes.push(sc);
            }
        }
        for pal in fallback_pals {
            if !color_palettes.iter().any(|p| p.id == pal.id) {
                color_palettes.push(CompiledColorPalette::from_def(&pal));
            }
        }
    }

    let compiled_hazer_lanes: Vec<CompiledHazerLane> = show
        .hazer_lanes
        .iter()
        .map(|h| CompiledHazerLane {
            id: h.id.clone(),
            name: h.name.clone(),
            universe_id: h.universe,
            universe_index: universe_index_map.get(&h.universe).copied(),
            output_channel: h.output_channel.clamp(1, 512),
            fan_channel: h.fan_channel.map(|c| c.clamp(1, 512)),
            max_output_dmx: h.max_output_dmx,
            max_burst_sec: h.max_burst_sec.clamp(1.0, 60.0),
            cooldown_sec: h.cooldown_sec.clamp(0.0, 120.0),
        })
        .collect();

    let compiled_live_faders: Vec<CompiledLiveFader> = show
        .live_faders
        .iter()
        .map(|f| {
            let source = match &f.source {
                crate::show::xml::LiveFaderSource::RawDmx {
                    channels,
                    merge_mode,
                } => CompiledLiveFaderSource::RawDmx {
                    channels: channels
                        .iter()
                        .filter(|c| c.universe >= 1 && (1..=512).contains(&c.channel))
                        .map(|c| CompiledRawDmxChannel {
                            universe_id: c.universe,
                            universe_index: universe_index_map.get(&c.universe).copied(),
                            channel: c.channel,
                        })
                        .collect(),
                    merge_mode: *merge_mode,
                },
                crate::show::xml::LiveFaderSource::SceneIntensity { scene_id } => {
                    CompiledLiveFaderSource::SceneIntensity {
                        scene_id: scene_id.clone(),
                    }
                }
                crate::show::xml::LiveFaderSource::GroupDimmer { group_id } => {
                    CompiledLiveFaderSource::GroupDimmer {
                        group_id: group_id.clone(),
                    }
                }
            };
            CompiledLiveFader {
                id: f.id.clone(),
                name: f.name.clone(),
                source,
                priority: crate::show::xml::clamp_priority(f.priority),
            }
        })
        .collect();

    Ok(RenderPlan {
        revision,
        universes,
        artsync_enabled: show.network_outputs.artsync,
        cell_count: compiled_cells.len() as u32,
        base_dmx,
        fixtures: compiled_fixtures,
        cells: compiled_cells,
        groups: compiled_groups,
        color_palettes,
        dimmer_palettes,
        position_palettes,
        beam_palettes,
        static_layers: Vec::new(),
        show_bpm: show.bpm,
        fx_blocks,
        scenes,
        timelines: show.timelines.clone(),
        clip_phase_luts,
        hazer_lanes: compiled_hazer_lanes,
        live_faders: compiled_live_faders,
        live_main_color: show.live_main_color.clone(),
        live_accent_color: show.live_accent_color.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::show::patch::{FixtureCalibration, FixtureInstance};
    use crate::show::spatial::{GridPos, OrderRule};
    use crate::show::xml::FixtureGroupDef;

    #[test]
    fn compiles_split_fixture_with_per_channel_universe_address_and_group_ordering() {
        let lib = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.patch.push(FixtureInstance {
            id: "fx_201".into(),
            profile: "user/test_tube_8seg.json".into(),
            mode: "34ch Pixel Mode".into(),
            name: "Tube Left".into(),
            universe: 1,
            address: 505, // 8 channels in U1 (505..512), 26 channels in U2 (1..26)
            channel_count: 34,
            grid_pos: GridPos {
                x: 0.5,
                y: 0.5,
                rotation: 0.0,
                scale_x: 0.4,
                scale_y: 0.04,
            },
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.groups.push(FixtureGroupDef {
            id: "grp_rev".into(),
            name: "Flipped Tube".into(),
            order: OrderRule::Linear,
            targets: vec!["fx_201:7..0".into()],
        });

        let plan = compile_render_plan(42, &show, &lib).unwrap();
        assert_eq!(plan.revision, 42);
        assert_eq!(plan.cell_count, 8);
        assert_eq!(plan.fixtures.len(), 1);

        let fx = &plan.fixtures[0];
        assert_eq!(fx.channels.len(), 34);
        // Channel 0 (Master Dimmer) -> U1.505
        assert_eq!(fx.channels[0].universe_id, 1);
        assert_eq!(fx.channels[0].dmx_address, 505);
        // Channel 7 (Blue 2) -> U1.512
        assert_eq!(fx.channels[7].universe_id, 1);
        assert_eq!(fx.channels[7].dmx_address, 512);
        // Channel 8 (White 2) -> U2.001
        assert_eq!(fx.channels[8].universe_id, 2);
        assert_eq!(fx.channels[8].dmx_address, 1);
        // Channel 33 (White 8) -> U2.026
        assert_eq!(fx.channels[33].universe_id, 2);
        assert_eq!(fx.channels[33].dmx_address, 26);

        // Group reversed descending range 7..0 -> cell 7 gets u=0.0, cell 0 gets u=1.0
        assert_eq!(plan.groups[0].cells[0].0, 7);
        assert!((plan.groups[0].cells[0].1 - 0.0).abs() < 1e-6);
        assert_eq!(plan.groups[0].cells[7].0, 0);
        assert!((plan.groups[0].cells[7].1 - 1.0).abs() < 1e-6);
    }

    #[test]
    fn compile_rejects_ref_scene_clip_without_any_target_group() {
        use crate::show::xml::{
            ClipDef, DurationUnit, FxBlockDef, SceneDef, TimelineDef, TrackDef, TrackType,
        };

        let lib = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.fx_library.push(FxBlockDef {
            id: "blk_no_target".into(),
            name: "No Target".into(),
            target_group: None,
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![],
        });
        show.scenes.push(SceneDef {
            id: "sc_no_target".into(),
            name: "No Target Scene".into(),
            bank: None,
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_no_target".into()],
            timeline_ref: None,
            flash_mode: false,
        });
        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "Timeline".into(),
            duration_sec: 10.0,
            tracks: vec![TrackDef {
                id: "tr_1".into(),
                name: "FX".into(),
                track_type: TrackType::Effect,
                target_group: None,
                height_px: None,
                clips: vec![ClipDef {
                    ref_scene: Some("sc_no_target".into()),
                    start_sec: 0.0,
                    duration_sec: 4.0,
                    ..ClipDef::default()
                }],
            }],
            ..TimelineDef::default()
        });

        let err = compile_render_plan(1, &show, &lib).unwrap_err();
        assert!(matches!(err, ShowError::MissingTargetGroup(ref id) if id == "blk_no_target"));
    }

    #[test]
    fn compile_allows_targetless_scene_stack_and_sequence_containers_in_scenes_and_timelines() {
        use crate::show::xml::{
            ClipDef, DurationUnit, FxBlockDef, FxElementDef, SceneDef, SceneSequenceStepDef,
            SceneStackEntryDef, SequencePlaybackMode, TimelineDef, TrackDef, TrackType,
        };

        let lib = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.fx_library.push(FxBlockDef {
            id: "blk_leaf".into(),
            name: "Leaf".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![],
        });
        show.scenes.push(SceneDef {
            id: "sc_leaf".into(),
            name: "Leaf".into(),
            bank: Some("Bank 1".into()),
            target_group: Some("all".into()),
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_leaf".into()],
            timeline_ref: None,
            flash_mode: false,
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_stack".into(),
            name: "Targetless Stack".into(),
            target_group: None,
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::SceneStack {
                entries: vec![SceneStackEntryDef {
                    scene_id: "sc_leaf".into(),
                    muted: false,
                    weight: 1.0,
                }],
                inline_overrides: vec![],
            }],
        });
        show.scenes.push(SceneDef {
            id: "sc_stack".into(),
            name: "Targetless Stack Scene".into(),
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
        });
        show.fx_library.push(FxBlockDef {
            id: "blk_seq".into(),
            name: "Targetless Seq".into(),
            target_group: None,
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![FxElementDef::SceneSequence {
                steps: vec![SceneSequenceStepDef {
                    scene_id: "sc_leaf".into(),
                    duration_value: 4.0,
                    duration_unit: DurationUnit::Beats,
                    fade_sec: 0.0,
                    note: String::new(),
                }],
                playback_mode: SequencePlaybackMode::Loop,
                random_next_scene: false,
                clear_color_mix_on_go: false,
            }],
        });
        show.scenes.push(SceneDef {
            id: "sc_seq".into(),
            name: "Targetless Seq Scene".into(),
            bank: Some("Bank 1".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_seq".into()],
            timeline_ref: None,
            flash_mode: false,
        });
        show.timelines.push(TimelineDef {
            id: "tl_1".into(),
            name: "Timeline".into(),
            duration_sec: 16.0,
            tracks: vec![TrackDef {
                id: "tr_1".into(),
                name: "FX".into(),
                track_type: TrackType::Effect,
                target_group: None,
                height_px: None,
                clips: vec![
                    ClipDef {
                        ref_scene: Some("sc_stack".into()),
                        start_sec: 0.0,
                        duration_sec: 4.0,
                        ..ClipDef::default()
                    },
                    ClipDef {
                        ref_block: Some("blk_seq".into()),
                        start_sec: 4.0,
                        duration_sec: 4.0,
                        ..ClipDef::default()
                    },
                ],
            }],
            ..TimelineDef::default()
        });

        compile_render_plan(1, &show, &lib)
            .expect("targetless SceneStack and SceneSequence containers must compile cleanly");
    }
}
