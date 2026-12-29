use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::audio::autopilot::EnergyProfileDef;
use crate::audio::energy::EnergyTier;
use crate::state::plan::UniverseConfig;

use super::patch::{
    validate_patch_no_collisions, FixtureCalibration, FixtureInstance, FixtureRole, StageBounds,
};
use super::spatial::GridPos;
use super::xml::{
    serialize_show_xml, BeamPaletteDef, ColorPaletteDef, DimmerPaletteDef, FixtureGroupDef,
    FxBlockDef, FxElementDef, HazerLaneDef, PositionPaletteDef, SceneDef, ShowState, TimelineDef,
};
use super::ShowError;

pub const DEFAULT_MAX_UNDO_ENTRIES: usize = 500;
pub const AUTOSAVE_REVISION_INTERVAL: u64 = 20;
pub const AUTOSAVE_TIME_INTERVAL: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, PartialEq)]
pub enum ShowCommand {
    PatchFixtures {
        added: Vec<FixtureInstance>,
        auto_created_universes: Vec<UniverseConfig>,
    },
    UnpatchFixture {
        removed: FixtureInstance,
    },
    MoveFixturePatch {
        fixture_id: String,
        before_universe: u16,
        before_address: u16,
        after_universe: u16,
        after_address: u16,
        auto_created_universes: Vec<UniverseConfig>,
    },
    ChangeFixtureMode {
        fixture_id: String,
        before_mode: String,
        before_channel_count: u16,
        before_universe: u16,
        before_address: u16,
        after_mode: String,
        after_channel_count: u16,
        after_universe: u16,
        after_address: u16,
        shifted_fixtures: Vec<(String, u16, u16, u16, u16)>,
        auto_created_universes: Vec<UniverseConfig>,
    },
    UpdateFixtureGridPos {
        fixture_id: String,
        before: GridPos,
        after: GridPos,
        coalesce_key: Option<String>,
    },
    UpdateFixtureCalibration {
        fixture_id: String,
        before: FixtureCalibration,
        after: FixtureCalibration,
        coalesce_key: Option<String>,
    },
    UpdateFixtureStageBounds {
        fixture_id: String,
        before: StageBounds,
        after: StageBounds,
        coalesce_key: Option<String>,
    },
    UpdateFixtureRoles {
        changes: Vec<(String, Option<FixtureRole>, Option<FixtureRole>)>,
    },
    RenameFixture {
        fixture_id: String,
        before: String,
        after: String,
    },
    ConfigureUniverse {
        before: Option<UniverseConfig>,
        after: UniverseConfig,
    },
    UpsertGroup {
        before: Option<FixtureGroupDef>,
        after: FixtureGroupDef,
    },
    DeleteGroup {
        removed: FixtureGroupDef,
    },
    UpsertColorPalette {
        before: Option<ColorPaletteDef>,
        after: ColorPaletteDef,
    },
    DeleteColorPalette {
        removed: ColorPaletteDef,
    },
    UpsertDimmerPalette {
        before: Option<DimmerPaletteDef>,
        after: DimmerPaletteDef,
    },
    DeleteDimmerPalette {
        removed: DimmerPaletteDef,
    },
    UpsertPositionPalette {
        before: Option<PositionPaletteDef>,
        after: PositionPaletteDef,
    },
    DeletePositionPalette {
        removed: PositionPaletteDef,
    },
    UpsertBeamPalette {
        before: Option<BeamPaletteDef>,
        after: BeamPaletteDef,
    },
    DeleteBeamPalette {
        removed: BeamPaletteDef,
    },
    UpsertFxBlock {
        before: Option<FxBlockDef>,
        after: FxBlockDef,
        coalesce_key: Option<String>,
    },
    DeleteFxBlock {
        removed: FxBlockDef,
    },
    UpsertScene {
        before: Option<SceneDef>,
        after: SceneDef,
    },
    DeleteScene {
        removed: SceneDef,
    },
    RenameSceneBank {
        old_name: String,
        new_name: String,
        affected_scene_ids: Vec<String>,
        before_old_color: Option<String>,
        before_new_color: Option<String>,
        before_old_tier: Option<EnergyTier>,
        before_new_tier: Option<EnergyTier>,
        before_autopilot_color_banks: Vec<String>,
    },
    SetBankColor {
        bank_name: String,
        before: Option<String>,
        after: Option<String>,
    },
    SetBankAutoPilotRole {
        bank_name: String,
        before_tier: Option<EnergyTier>,
        before_is_color: bool,
        after_tier: Option<EnergyTier>,
        after_is_color: bool,
    },
    UpsertTimeline {
        before: Option<TimelineDef>,
        after: TimelineDef,
        coalesce_key: Option<String>,
    },
    DeleteTimeline {
        removed: TimelineDef,
    },
    UpsertEnergyProfile {
        before: Option<EnergyProfileDef>,
        after: EnergyProfileDef,
    },
    DeleteEnergyProfile {
        removed: EnergyProfileDef,
    },
    UpsertHazerLane {
        before: Option<HazerLaneDef>,
        after: HazerLaneDef,
    },
    DeleteHazerLane {
        removed: HazerLaneDef,
    },
    ReplaceShowState {
        before: Box<ShowState>,
        after: Box<ShowState>,
    },
    Batch {
        label: String,
        commands: Vec<ShowCommand>,
    },
}

/// Clears dangling `palette_ref`, `palette_override`, and energy-profile palette IDs
/// referencing `palette_id` so saved `.takt.xml` files never fail deserialization.
pub fn unlink_palette_references(state: &mut ShowState, palette_id: &str) {
    fn clear_el(el: &mut FxElementDef, palette_id: &str) {
        if let FxElementDef::SceneStack {
            inline_overrides, ..
        } = el
        {
            for sub in inline_overrides {
                clear_el(sub, palette_id);
            }
            return;
        }
        let pref = match el {
            FxElementDef::StaticTrait { palette_ref, .. }
            | FxElementDef::Curve1D { palette_ref, .. }
            | FxElementDef::StepChase { palette_ref, .. }
            | FxElementDef::SpatialShader2D { palette_ref, .. }
            | FxElementDef::Motion2D { palette_ref, .. }
            | FxElementDef::AudioMeter { palette_ref, .. } => Some(palette_ref),
            FxElementDef::SceneSequence { .. }
            | FxElementDef::Strobe { .. }
            | FxElementDef::StepPhaser { .. }
            | FxElementDef::SceneStack { .. } => None,
        };
        if let Some(slot) = pref {
            if slot.as_deref() == Some(palette_id) {
                *slot = None;
            }
        }
    }
    for block in &mut state.fx_library {
        for el in &mut block.elements {
            clear_el(el, palette_id);
        }
    }
    for tl in &mut state.timelines {
        for tr in &mut tl.tracks {
            for clip in &mut tr.clips {
                if clip.palette_override.as_deref() == Some(palette_id) {
                    clip.palette_override = None;
                }
                for el in &mut clip.inline_fx {
                    clear_el(el, palette_id);
                }
            }
        }
    }
    for prof in &mut state.energy_profiles {
        for rule in [
            &mut prof.silence,
            &mut prof.low,
            &mut prof.medium,
            &mut prof.high,
        ] {
            rule.palette_ids.retain(|id| id != palette_id);
        }
    }
}

/// Clears dangling `scenes[].block_refs` and `timelines[].tracks[].clips[].ref_block`
/// referencing `block_id` so saved `.takt.xml` files never fail deserialization.
pub fn unlink_fx_block_references(state: &mut ShowState, block_id: &str) {
    for scene in &mut state.scenes {
        scene.block_refs.retain(|r| r != block_id);
    }
    for tl in &mut state.timelines {
        for tr in &mut tl.tracks {
            for clip in &mut tr.clips {
                if clip.ref_block.as_deref() == Some(block_id) {
                    clip.ref_block = None;
                }
            }
        }
    }
}

impl ShowCommand {
    pub fn coalesce_key(&self) -> Option<&str> {
        match self {
            Self::UpdateFixtureGridPos { coalesce_key, .. }
            | Self::UpdateFixtureCalibration { coalesce_key, .. }
            | Self::UpdateFixtureStageBounds { coalesce_key, .. }
            | Self::UpsertFxBlock { coalesce_key, .. }
            | Self::UpsertTimeline { coalesce_key, .. } => coalesce_key.as_deref(),
            _ => None,
        }
    }

    pub fn rename_scene_bank(
        state: &ShowState,
        old_name: impl Into<String>,
        new_name: impl Into<String>,
        affected_scene_ids: Vec<String>,
    ) -> Self {
        let old_name = old_name.into();
        let new_name = new_name.into();
        let before_old_color = state.bank_colors.get(&old_name).cloned();
        let before_new_color = state.bank_colors.get(&new_name).cloned();
        let before_old_tier = state.bank_energy_tiers.get(&old_name).copied();
        let before_new_tier = state.bank_energy_tiers.get(&new_name).copied();
        let before_autopilot_color_banks = state.autopilot_color_banks.clone();
        Self::RenameSceneBank {
            old_name,
            new_name,
            affected_scene_ids,
            before_old_color,
            before_new_color,
            before_old_tier,
            before_new_tier,
            before_autopilot_color_banks,
        }
    }

    pub fn try_merge(&mut self, newer: ShowCommand) -> bool {
        let Some(k1) = self.coalesce_key() else {
            return false;
        };
        let Some(k2) = newer.coalesce_key() else {
            return false;
        };
        if k1 != k2 {
            return false;
        }

        match (self, newer) {
            (
                Self::UpdateFixtureGridPos {
                    fixture_id: id1,
                    after: a1,
                    ..
                },
                Self::UpdateFixtureGridPos {
                    fixture_id: id2,
                    after: a2,
                    ..
                },
            ) if *id1 == id2 => {
                *a1 = a2;
                true
            }
            (
                Self::UpdateFixtureCalibration {
                    fixture_id: id1,
                    after: a1,
                    ..
                },
                Self::UpdateFixtureCalibration {
                    fixture_id: id2,
                    after: a2,
                    ..
                },
            ) if *id1 == id2 => {
                *a1 = a2;
                true
            }
            (
                Self::UpdateFixtureStageBounds {
                    fixture_id: id1,
                    after: a1,
                    ..
                },
                Self::UpdateFixtureStageBounds {
                    fixture_id: id2,
                    after: a2,
                    ..
                },
            ) if *id1 == id2 => {
                *a1 = a2;
                true
            }
            (
                Self::UpsertFxBlock { after: a1, .. },
                Self::UpsertFxBlock { after: a2, .. },
            ) if a1.id == a2.id => {
                *a1 = a2;
                true
            }
            (
                Self::UpsertTimeline { after: a1, .. },
                Self::UpsertTimeline { after: a2, .. },
            ) if a1.id == a2.id => {
                *a1 = a2;
                true
            }
            _ => false,
        }
    }

    pub fn apply(&self, state: &mut ShowState) -> Result<(), ShowError> {
        match self {
            Self::PatchFixtures {
                added,
                auto_created_universes,
            } => {
                for u in auto_created_universes {
                    if !state.network_outputs.universes.iter().any(|e| e.id == u.id) {
                        state.network_outputs.universes.push(u.clone());
                    }
                }
                state.network_outputs.universes.sort_by_key(|u| u.id);

                for inst in added {
                    if state.patch.iter().any(|f| f.id == inst.id) {
                        return Err(ShowError::DuplicateFixtureId(inst.id.clone()));
                    }
                    state.patch.push(inst.clone());
                }
                validate_patch_no_collisions(&state.patch)?;
                Ok(())
            }
            Self::UnpatchFixture { removed } => {
                let before_len = state.patch.len();
                state.patch.retain(|f| f.id != removed.id);
                if state.patch.len() == before_len {
                    return Err(ShowError::FixtureNotFound(removed.id.clone()));
                }
                Ok(())
            }
            Self::MoveFixturePatch {
                fixture_id,
                after_universe,
                after_address,
                auto_created_universes,
                ..
            } => {
                for u in auto_created_universes {
                    if !state.network_outputs.universes.iter().any(|e| e.id == u.id) {
                        state.network_outputs.universes.push(u.clone());
                    }
                }
                state.network_outputs.universes.sort_by_key(|u| u.id);

                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.universe = *after_universe;
                fx.address = *after_address;
                validate_patch_no_collisions(&state.patch)?;
                Ok(())
            }
            Self::ChangeFixtureMode {
                fixture_id,
                after_mode,
                after_channel_count,
                after_universe,
                after_address,
                shifted_fixtures,
                auto_created_universes,
                ..
            } => {
                for u in auto_created_universes {
                    if !state.network_outputs.universes.iter().any(|e| e.id == u.id) {
                        state.network_outputs.universes.push(u.clone());
                    }
                }
                state.network_outputs.universes.sort_by_key(|u| u.id);

                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.mode = after_mode.clone();
                fx.channel_count = *after_channel_count;
                fx.universe = *after_universe;
                fx.address = *after_address;

                for (other_id, _, _, new_u, new_a) in shifted_fixtures {
                    let other = state
                        .patch
                        .iter_mut()
                        .find(|f| f.id == *other_id)
                        .ok_or_else(|| ShowError::FixtureNotFound(other_id.clone()))?;
                    other.universe = *new_u;
                    other.address = *new_a;
                }

                validate_patch_no_collisions(&state.patch)?;
                Ok(())
            }
            Self::UpdateFixtureGridPos {
                fixture_id, after, ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.grid_pos = *after;
                Ok(())
            }
            Self::UpdateFixtureCalibration {
                fixture_id, after, ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.calibration = *after;
                Ok(())
            }
            Self::UpdateFixtureStageBounds {
                fixture_id, after, ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.stage_bounds = after.sanitized();
                Ok(())
            }
            Self::UpdateFixtureRoles { changes } => {
                for (fixture_id, _, after) in changes {
                    let fx = state
                        .patch
                        .iter_mut()
                        .find(|f| f.id == *fixture_id)
                        .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                    fx.role = *after;
                }
                Ok(())
            }
            Self::RenameFixture {
                fixture_id, after, ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.name = after.clone();
                Ok(())
            }
            Self::ConfigureUniverse { after, .. } => {
                if let Some(existing) = state
                    .network_outputs
                    .universes
                    .iter_mut()
                    .find(|u| u.id == after.id)
                {
                    *existing = after.clone();
                } else {
                    state.network_outputs.universes.push(after.clone());
                    state.network_outputs.universes.sort_by_key(|u| u.id);
                }
                Ok(())
            }
            Self::UpsertGroup { after, .. } => {
                if let Some(existing) = state.groups.iter_mut().find(|g| g.id == after.id) {
                    *existing = after.clone();
                } else {
                    state.groups.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteGroup { removed } => {
                state.groups.retain(|g| g.id != removed.id);
                Ok(())
            }
            Self::UpsertColorPalette { after, .. } => {
                if let Some(existing) = state.color_palettes.iter_mut().find(|p| p.id == after.id) {
                    *existing = after.clone();
                } else {
                    state.color_palettes.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteColorPalette { removed } => {
                state.color_palettes.retain(|p| p.id != removed.id);
                unlink_palette_references(state, &removed.id);
                Ok(())
            }
            Self::UpsertDimmerPalette { after, .. } => {
                if let Some(existing) = state.dimmer_palettes.iter_mut().find(|p| p.id == after.id) {
                    *existing = after.clone();
                } else {
                    state.dimmer_palettes.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteDimmerPalette { removed } => {
                state.dimmer_palettes.retain(|p| p.id != removed.id);
                unlink_palette_references(state, &removed.id);
                Ok(())
            }
            Self::UpsertPositionPalette { after, .. } => {
                if let Some(existing) = state
                    .position_palettes
                    .iter_mut()
                    .find(|p| p.id == after.id)
                {
                    *existing = after.clone();
                } else {
                    state.position_palettes.push(after.clone());
                }
                Ok(())
            }
            Self::DeletePositionPalette { removed } => {
                state.position_palettes.retain(|p| p.id != removed.id);
                unlink_palette_references(state, &removed.id);
                Ok(())
            }
            Self::UpsertBeamPalette { after, .. } => {
                if let Some(existing) = state.beam_palettes.iter_mut().find(|p| p.id == after.id) {
                    *existing = after.clone();
                } else {
                    state.beam_palettes.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteBeamPalette { removed } => {
                state.beam_palettes.retain(|p| p.id != removed.id);
                unlink_palette_references(state, &removed.id);
                Ok(())
            }
            Self::UpsertFxBlock { after, .. } => {
                if let Some(existing) = state.fx_library.iter_mut().find(|b| b.id == after.id) {
                    *existing = after.clone();
                } else {
                    state.fx_library.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteFxBlock { removed } => {
                state.fx_library.retain(|b| b.id != removed.id);
                unlink_fx_block_references(state, &removed.id);
                Ok(())
            }
            Self::UpsertScene { after, .. } => {
                if let Some(existing) = state.scenes.iter_mut().find(|s| s.id == after.id) {
                    *existing = after.clone();
                } else {
                    state.scenes.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteScene { removed } => {
                state.scenes.retain(|s| s.id != removed.id);
                Ok(())
            }
            Self::UpsertTimeline { after, .. } => {
                if let Some(existing) = state.timelines.iter_mut().find(|t| t.id == after.id) {
                    *existing = after.clone();
                } else {
                    state.timelines.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteTimeline { removed } => {
                state.timelines.retain(|t| t.id != removed.id);
                Ok(())
            }
            Self::UpsertEnergyProfile { after, .. } => {
                if let Some(existing) = state
                    .energy_profiles
                    .iter_mut()
                    .find(|p| p.id == after.id)
                {
                    *existing = after.clone();
                } else {
                    state.energy_profiles.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteEnergyProfile { removed } => {
                state.energy_profiles.retain(|p| p.id != removed.id);
                Ok(())
            }
            Self::UpsertHazerLane { after, .. } => {
                if let Some(existing) = state.hazer_lanes.iter_mut().find(|h| h.id == after.id) {
                    *existing = after.clone();
                } else {
                    state.hazer_lanes.push(after.clone());
                }
                Ok(())
            }
            Self::DeleteHazerLane { removed } => {
                state.hazer_lanes.retain(|h| h.id != removed.id);
                Ok(())
            }
            Self::RenameSceneBank {
                old_name,
                new_name,
                affected_scene_ids,
                ..
            } => {
                for sc in &mut state.scenes {
                    if affected_scene_ids.iter().any(|id| id == &sc.id) {
                        sc.bank = Some(new_name.clone());
                    }
                }
                if let Some(color) = state.bank_colors.remove(old_name) {
                    if !state.bank_colors.contains_key(new_name) {
                        state.bank_colors.insert(new_name.clone(), color);
                    }
                }
                if let Some(tier) = state.bank_energy_tiers.remove(old_name) {
                    if !state.bank_energy_tiers.contains_key(new_name) {
                        state.bank_energy_tiers.insert(new_name.clone(), tier);
                    }
                }
                let mut seen_new = false;
                let mut next_color_banks = Vec::with_capacity(state.autopilot_color_banks.len());
                for b in &state.autopilot_color_banks {
                    let mapped = if b == old_name { new_name } else { b };
                    if mapped == new_name {
                        if seen_new {
                            continue;
                        }
                        seen_new = true;
                    }
                    next_color_banks.push(mapped.clone());
                }
                state.autopilot_color_banks = next_color_banks;
                Ok(())
            }
            Self::SetBankColor {
                bank_name, after, ..
            } => {
                match after {
                    Some(c) => {
                        state.bank_colors.insert(bank_name.clone(), c.clone());
                    }
                    None => {
                        state.bank_colors.remove(bank_name);
                    }
                }
                Ok(())
            }
            Self::SetBankAutoPilotRole {
                bank_name,
                after_tier,
                after_is_color,
                ..
            } => {
                state.bank_energy_tiers.remove(bank_name);
                state.autopilot_color_banks.retain(|b| b != bank_name);
                if *after_is_color {
                    state.autopilot_color_banks.push(bank_name.clone());
                } else if let Some(tier) = *after_tier {
                    state.bank_energy_tiers.insert(bank_name.clone(), tier);
                }
                Ok(())
            }
            Self::ReplaceShowState { after, .. } => {
                *state = (**after).clone();
                Ok(())
            }
            Self::Batch { commands, .. } => {
                for (i, cmd) in commands.iter().enumerate() {
                    if let Err(err) = cmd.apply(state) {
                        for prev in commands[..i].iter().rev() {
                            let _ = prev.revert(state);
                        }
                        return Err(err);
                    }
                }
                Ok(())
            }
        }
    }

    pub fn revert(&self, state: &mut ShowState) -> Result<(), ShowError> {
        match self {
            Self::PatchFixtures {
                added,
                auto_created_universes,
            } => {
                for inst in added {
                    state.patch.retain(|f| f.id != inst.id);
                }
                for u in auto_created_universes {
                    state.network_outputs.universes.retain(|e| e.id != u.id);
                }
                Ok(())
            }
            Self::UnpatchFixture { removed } => {
                state.patch.push(removed.clone());
                validate_patch_no_collisions(&state.patch)?;
                Ok(())
            }
            Self::MoveFixturePatch {
                fixture_id,
                before_universe,
                before_address,
                auto_created_universes,
                ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.universe = *before_universe;
                fx.address = *before_address;
                for u in auto_created_universes {
                    state.network_outputs.universes.retain(|e| e.id != u.id);
                }
                validate_patch_no_collisions(&state.patch)?;
                Ok(())
            }
            Self::ChangeFixtureMode {
                fixture_id,
                before_mode,
                before_channel_count,
                before_universe,
                before_address,
                shifted_fixtures,
                auto_created_universes,
                ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.mode = before_mode.clone();
                fx.channel_count = *before_channel_count;
                fx.universe = *before_universe;
                fx.address = *before_address;

                for (other_id, prev_u, prev_a, _, _) in shifted_fixtures.iter().rev() {
                    let other = state
                        .patch
                        .iter_mut()
                        .find(|f| f.id == *other_id)
                        .ok_or_else(|| ShowError::FixtureNotFound(other_id.clone()))?;
                    other.universe = *prev_u;
                    other.address = *prev_a;
                }

                for u in auto_created_universes {
                    state.network_outputs.universes.retain(|e| e.id != u.id);
                }
                validate_patch_no_collisions(&state.patch)?;
                Ok(())
            }
            Self::UpdateFixtureGridPos {
                fixture_id, before, ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.grid_pos = *before;
                Ok(())
            }
            Self::UpdateFixtureCalibration {
                fixture_id, before, ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.calibration = *before;
                Ok(())
            }
            Self::UpdateFixtureStageBounds {
                fixture_id, before, ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.stage_bounds = before.sanitized();
                Ok(())
            }
            Self::UpdateFixtureRoles { changes } => {
                for (fixture_id, before, _) in changes.iter().rev() {
                    let fx = state
                        .patch
                        .iter_mut()
                        .find(|f| f.id == *fixture_id)
                        .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                    fx.role = *before;
                }
                Ok(())
            }
            Self::RenameFixture {
                fixture_id, before, ..
            } => {
                let fx = state
                    .patch
                    .iter_mut()
                    .find(|f| f.id == *fixture_id)
                    .ok_or_else(|| ShowError::FixtureNotFound(fixture_id.clone()))?;
                fx.name = before.clone();
                Ok(())
            }
            Self::ConfigureUniverse { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) = state
                        .network_outputs
                        .universes
                        .iter_mut()
                        .find(|u| u.id == prev.id)
                    {
                        *existing = prev.clone();
                    }
                } else {
                    state.network_outputs.universes.retain(|u| u.id != after.id);
                }
                Ok(())
            }
            Self::UpsertGroup { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) = state.groups.iter_mut().find(|g| g.id == prev.id) {
                        *existing = prev.clone();
                    }
                } else {
                    state.groups.retain(|g| g.id != after.id);
                }
                Ok(())
            }
            Self::DeleteGroup { removed } => {
                state.groups.push(removed.clone());
                Ok(())
            }
            Self::UpsertColorPalette { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) = state.color_palettes.iter_mut().find(|p| p.id == prev.id)
                    {
                        *existing = prev.clone();
                    }
                } else {
                    state.color_palettes.retain(|p| p.id != after.id);
                }
                Ok(())
            }
            Self::DeleteColorPalette { removed } => {
                state.color_palettes.push(removed.clone());
                Ok(())
            }
            Self::UpsertDimmerPalette { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) =
                        state.dimmer_palettes.iter_mut().find(|p| p.id == prev.id)
                    {
                        *existing = prev.clone();
                    }
                } else {
                    state.dimmer_palettes.retain(|p| p.id != after.id);
                }
                Ok(())
            }
            Self::DeleteDimmerPalette { removed } => {
                state.dimmer_palettes.push(removed.clone());
                Ok(())
            }
            Self::UpsertPositionPalette { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) = state
                        .position_palettes
                        .iter_mut()
                        .find(|p| p.id == prev.id)
                    {
                        *existing = prev.clone();
                    }
                } else {
                    state.position_palettes.retain(|p| p.id != after.id);
                }
                Ok(())
            }
            Self::DeletePositionPalette { removed } => {
                state.position_palettes.push(removed.clone());
                Ok(())
            }
            Self::UpsertBeamPalette { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) = state.beam_palettes.iter_mut().find(|p| p.id == prev.id)
                    {
                        *existing = prev.clone();
                    }
                } else {
                    state.beam_palettes.retain(|p| p.id != after.id);
                }
                Ok(())
            }
            Self::DeleteBeamPalette { removed } => {
                state.beam_palettes.push(removed.clone());
                Ok(())
            }
            Self::UpsertFxBlock { before, after, .. } => {
                if let Some(prev) = before {
                    if let Some(existing) = state.fx_library.iter_mut().find(|b| b.id == prev.id) {
                        *existing = prev.clone();
                    }
                } else {
                    state.fx_library.retain(|b| b.id != after.id);
                }
                Ok(())
            }
            Self::DeleteFxBlock { removed } => {
                state.fx_library.push(removed.clone());
                Ok(())
            }
            Self::UpsertScene { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) = state.scenes.iter_mut().find(|s| s.id == prev.id) {
                        *existing = prev.clone();
                    }
                } else {
                    state.scenes.retain(|s| s.id != after.id);
                }
                Ok(())
            }
            Self::DeleteScene { removed } => {
                state.scenes.push(removed.clone());
                Ok(())
            }
            Self::RenameSceneBank {
                old_name,
                new_name,
                affected_scene_ids,
                before_old_color,
                before_new_color,
                before_old_tier,
                before_new_tier,
                before_autopilot_color_banks,
            } => {
                for sc in &mut state.scenes {
                    if affected_scene_ids.iter().any(|id| id == &sc.id) {
                        sc.bank = Some(old_name.clone());
                    }
                }
                match before_old_color {
                    Some(c) => {
                        state.bank_colors.insert(old_name.clone(), c.clone());
                    }
                    None => {
                        state.bank_colors.remove(old_name);
                    }
                }
                match before_new_color {
                    Some(c) => {
                        state.bank_colors.insert(new_name.clone(), c.clone());
                    }
                    None => {
                        state.bank_colors.remove(new_name);
                    }
                }
                match before_old_tier {
                    Some(t) => {
                        state.bank_energy_tiers.insert(old_name.clone(), *t);
                    }
                    None => {
                        state.bank_energy_tiers.remove(old_name);
                    }
                }
                match before_new_tier {
                    Some(t) => {
                        state.bank_energy_tiers.insert(new_name.clone(), *t);
                    }
                    None => {
                        state.bank_energy_tiers.remove(new_name);
                    }
                }
                state.autopilot_color_banks = before_autopilot_color_banks.clone();
                Ok(())
            }
            Self::SetBankColor {
                bank_name, before, ..
            } => {
                match before {
                    Some(c) => {
                        state.bank_colors.insert(bank_name.clone(), c.clone());
                    }
                    None => {
                        state.bank_colors.remove(bank_name);
                    }
                }
                Ok(())
            }
            Self::SetBankAutoPilotRole {
                bank_name,
                before_tier,
                before_is_color,
                ..
            } => {
                state.bank_energy_tiers.remove(bank_name);
                state.autopilot_color_banks.retain(|b| b != bank_name);
                if *before_is_color {
                    state.autopilot_color_banks.push(bank_name.clone());
                } else if let Some(tier) = *before_tier {
                    state.bank_energy_tiers.insert(bank_name.clone(), tier);
                }
                Ok(())
            }
            Self::UpsertTimeline { before, after, .. } => {
                if let Some(prev) = before {
                    if let Some(existing) = state.timelines.iter_mut().find(|t| t.id == prev.id) {
                        *existing = prev.clone();
                    }
                } else {
                    state.timelines.retain(|t| t.id != after.id);
                }
                Ok(())
            }
            Self::DeleteTimeline { removed } => {
                state.timelines.push(removed.clone());
                Ok(())
            }
            Self::UpsertEnergyProfile { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) = state
                        .energy_profiles
                        .iter_mut()
                        .find(|p| p.id == prev.id)
                    {
                        *existing = prev.clone();
                    }
                } else {
                    state.energy_profiles.retain(|p| p.id != after.id);
                }
                Ok(())
            }
            Self::DeleteEnergyProfile { removed } => {
                state.energy_profiles.push(removed.clone());
                Ok(())
            }
            Self::UpsertHazerLane { before, after } => {
                if let Some(prev) = before {
                    if let Some(existing) = state.hazer_lanes.iter_mut().find(|h| h.id == prev.id) {
                        *existing = prev.clone();
                    }
                } else {
                    state.hazer_lanes.retain(|h| h.id != after.id);
                }
                Ok(())
            }
            Self::DeleteHazerLane { removed } => {
                state.hazer_lanes.push(removed.clone());
                Ok(())
            }
            Self::ReplaceShowState { before, .. } => {
                *state = (**before).clone();
                Ok(())
            }
            Self::Batch { commands, .. } => {
                for cmd in commands.iter().rev() {
                    cmd.revert(state)?;
                }
                Ok(())
            }
        }
    }
}

#[derive(Debug)]
pub struct UndoHistory {
    revision: u64,
    next_state_id: u64,
    current_state_id: u64,
    saved_state_id: Option<u64>,
    max_entries: usize,
    undo_stack: VecDeque<(ShowCommand, u64)>,
    redo_stack: Vec<(ShowCommand, u64)>,
}

impl Default for UndoHistory {
    fn default() -> Self {
        Self::new(DEFAULT_MAX_UNDO_ENTRIES)
    }
}

impl UndoHistory {
    pub fn new(max_entries: usize) -> Self {
        Self {
            revision: 1,
            next_state_id: 2,
            current_state_id: 1,
            saved_state_id: Some(1),
            max_entries: max_entries.max(1),
            undo_stack: VecDeque::new(),
            redo_stack: Vec::new(),
        }
    }

    fn alloc_state_id(&mut self) -> u64 {
        let id = self.next_state_id;
        self.next_state_id += 1;
        id
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn is_dirty(&self) -> bool {
        self.saved_state_id != Some(self.current_state_id)
    }

    pub fn mark_clean(&mut self) {
        self.saved_state_id = Some(self.current_state_id);
    }

    pub fn mark_dirty(&mut self) {
        self.saved_state_id = None;
    }

    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    pub fn undo_len(&self) -> usize {
        self.undo_stack.len()
    }

    /// Clears undo and redo history (e.g. when opening/importing a project file)
    /// while monotonically advancing `revision` so downstream render plans and UI
    /// state always detect the newly loaded show.
    pub fn clear_and_advance(&mut self) -> u64 {
        self.undo_stack.clear();
        self.redo_stack.clear();
        self.revision += 1;
        let fresh_id = self.alloc_state_id();
        self.current_state_id = fresh_id;
        self.saved_state_id = Some(fresh_id);
        self.revision
    }

    pub fn execute(
        &mut self,
        state: &mut ShowState,
        cmd: ShowCommand,
    ) -> Result<u64, ShowError> {
        let mut next_state = state.clone();
        cmd.apply(&mut next_state)?;
        *state = next_state;

        self.redo_stack.clear();
        self.revision += 1;
        let prev_state_id = self.current_state_id;
        let next_state_id = self.alloc_state_id();
        self.current_state_id = next_state_id;

        if self.saved_state_id != Some(prev_state_id) {
            if let Some((top, _)) = self.undo_stack.back_mut() {
                if top.try_merge(cmd.clone()) {
                    return Ok(self.revision);
                }
            }
        }

        if self.undo_stack.len() >= self.max_entries {
            self.undo_stack.pop_front();
        }
        self.undo_stack.push_back((cmd, prev_state_id));
        Ok(self.revision)
    }

    pub fn undo(&mut self, state: &mut ShowState) -> Result<Option<u64>, ShowError> {
        let Some((cmd, prev_state_id)) = self.undo_stack.pop_back() else {
            return Ok(None);
        };
        let mut next_state = state.clone();
        if let Err(err) = cmd.revert(&mut next_state) {
            self.undo_stack.push_back((cmd, prev_state_id));
            return Err(err);
        }
        *state = next_state;
        let undone_state_id = self.current_state_id;
        self.current_state_id = prev_state_id;
        self.redo_stack.push((cmd, undone_state_id));
        self.revision += 1;
        Ok(Some(self.revision))
    }

    pub fn redo(&mut self, state: &mut ShowState) -> Result<Option<u64>, ShowError> {
        let Some((cmd, redone_state_id)) = self.redo_stack.pop() else {
            return Ok(None);
        };
        let mut next_state = state.clone();
        if let Err(err) = cmd.apply(&mut next_state) {
            self.redo_stack.push((cmd, redone_state_id));
            return Err(err);
        }
        *state = next_state;
        let prev_state_id = self.current_state_id;
        self.current_state_id = redone_state_id;
        self.undo_stack.push_back((cmd, prev_state_id));
        self.revision += 1;
        Ok(Some(self.revision))
    }
}

#[derive(Debug)]
pub struct AutosaveManager {
    dirty_revisions: u64,
    last_autosave: Instant,
}

impl Default for AutosaveManager {
    fn default() -> Self {
        Self::new(Instant::now())
    }
}

impl AutosaveManager {
    pub fn new(now: Instant) -> Self {
        Self {
            dirty_revisions: 0,
            last_autosave: now,
        }
    }

    pub fn record_dirty_revision(&mut self) {
        self.dirty_revisions += 1;
    }

    pub fn reset_clean(&mut self, now: Instant) {
        self.dirty_revisions = 0;
        self.last_autosave = now;
    }

    pub fn autosave_path(show_path: &Path) -> PathBuf {
        let mut os_str = show_path.as_os_str().to_os_string();
        os_str.push(".autosave");
        PathBuf::from(os_str)
    }

    pub fn should_autosave(&self, now: Instant) -> bool {
        self.dirty_revisions >= AUTOSAVE_REVISION_INTERVAL
            || (self.dirty_revisions > 0 && now.duration_since(self.last_autosave) >= AUTOSAVE_TIME_INTERVAL)
    }

    pub fn write_autosave(
        &mut self,
        show_path: &Path,
        show: &ShowState,
        now: Instant,
    ) -> Result<PathBuf, ShowError> {
        let xml = serialize_show_xml(show)?;
        let path = Self::autosave_path(show_path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&path, xml)?;
        self.reset_clean(now);
        Ok(path)
    }

    pub fn has_newer_autosave(show_path: &Path) -> bool {
        let auto = Self::autosave_path(show_path);
        let Ok(auto_meta) = fs::metadata(&auto) else {
            return false;
        };
        let Ok(auto_time) = auto_meta.modified() else {
            return false;
        };
        let Ok(show_meta) = fs::metadata(show_path) else {
            return true;
        };
        let Ok(show_time) = show_meta.modified() else {
            return true;
        };
        auto_time > show_time
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::plan::{ArtNetOutputMode, ProtocolKind};

    fn sample_fixture(id: &str, address: u16) -> FixtureInstance {
        FixtureInstance {
            id: id.to_string(),
            profile: "user/test_tube_8seg.json".to_string(),
            mode: "34ch Pixel Mode".to_string(),
            name: "Tube".to_string(),
            universe: 1,
            address,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: StageBounds::default(),
        }
    }

    #[test]
    fn commands_apply_revert_and_redo_symmetrically() {
        let mut show = ShowState::default();
        let mut history = UndoHistory::default();

        let fx = sample_fixture("fx_1", 1);
        let u3 = UniverseConfig::new(
            3,
            ProtocolKind::ArtNet {
                mode: ArtNetOutputMode::Broadcast,
                net: 0,
                subnet: 0,
                uni: 2,
            },
        );

        let rev2 = history
            .execute(
                &mut show,
                ShowCommand::PatchFixtures {
                    added: vec![fx.clone()],
                    auto_created_universes: vec![u3.clone()],
                },
            )
            .unwrap();
        assert_eq!(rev2, 2);
        assert_eq!(show.patch.len(), 1);
        assert_eq!(show.network_outputs.universes.len(), 3);

        // Move fixture
        history
            .execute(
                &mut show,
                ShowCommand::MoveFixturePatch {
                    fixture_id: "fx_1".into(),
                    before_universe: 1,
                    before_address: 1,
                    after_universe: 2,
                    after_address: 10,
                    auto_created_universes: vec![],
                },
            )
            .unwrap();
        assert_eq!(show.patch[0].universe, 2);
        assert_eq!(show.patch[0].address, 10);

        // Undo move
        history.undo(&mut show).unwrap();
        assert_eq!(show.patch[0].universe, 1);
        assert_eq!(show.patch[0].address, 1);

        // Undo patch
        history.undo(&mut show).unwrap();
        assert!(show.patch.is_empty());
        assert_eq!(show.network_outputs.universes.len(), 2);

        // Redo patch
        history.redo(&mut show).unwrap();
        assert_eq!(show.patch.len(), 1);
    }

    #[test]
    fn coalesces_continuous_gestures_with_matching_coalesce_key() {
        let mut show = ShowState::default();
        let mut history = UndoHistory::default();

        history
            .execute(
                &mut show,
                ShowCommand::PatchFixtures {
                    added: vec![sample_fixture("fx_1", 1)],
                    auto_created_universes: vec![],
                },
            )
            .unwrap();

        let initial_pos = show.patch[0].grid_pos;
        for step in 1..=5 {
            let before_pos = show.patch[0].grid_pos;
            let mut next = initial_pos;
            next.x = 0.1 * (step as f32);
            history
                .execute(
                    &mut show,
                    ShowCommand::UpdateFixtureGridPos {
                        fixture_id: "fx_1".into(),
                        before: before_pos,
                        after: next,
                        coalesce_key: Some("drag_fx_1".into()),
                    },
                )
                .unwrap();
        }

        // All 5 drag updates merged into 1 undo entry (plus the initial patch = 2 total)
        assert_eq!(history.undo_len(), 2);
        assert!((show.patch[0].grid_pos.x - 0.5).abs() < 1e-6);

        history.undo(&mut show).unwrap();
        assert!((show.patch[0].grid_pos.x - initial_pos.x).abs() < 1e-6);
    }

    #[test]
    fn autosave_triggers_after_20_revisions_or_60_seconds_and_detects_newer_file() {
        let dir = std::env::temp_dir().join(format!("taktlight_autosave_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let show_path = dir.join("studio.takt.xml");
        let show = ShowState::default();
        fs::write(&show_path, serialize_show_xml(&show).unwrap()).unwrap();

        let t0 = Instant::now();
        let mut mgr = AutosaveManager::new(t0);
        for _ in 0..19 {
            mgr.record_dirty_revision();
        }
        assert!(!mgr.should_autosave(t0 + Duration::from_secs(10)));
        assert!(mgr.should_autosave(t0 + Duration::from_secs(60)));

        mgr.record_dirty_revision(); // 20th revision
        assert!(mgr.should_autosave(t0 + Duration::from_secs(10)));

        std::thread::sleep(Duration::from_millis(25));
        let saved_path = mgr.write_autosave(&show_path, &show, t0).unwrap();
        assert!(saved_path.exists());
        assert!(AutosaveManager::has_newer_autosave(&show_path));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn all_show_command_variants_apply_undo_redo_and_coalesce() {
        use crate::show::patch::WhiteMode;
        use crate::show::spatial::OrderRule;
        use crate::show::xml::DurationUnit;

        let mut show = ShowState::default();
        let mut history = UndoHistory::default();

        // Empty undo/redo are no-ops
        assert!(!history.can_undo());
        assert!(!history.can_redo());
        assert!(history.undo(&mut show).unwrap().is_none());
        assert!(history.redo(&mut show).unwrap().is_none());

        // Patch -> Calibration (coalesced) -> Unpatch
        let fx = sample_fixture("fx_all", 1);
        history
            .execute(
                &mut show,
                ShowCommand::PatchFixtures {
                    added: vec![fx.clone()],
                    auto_created_universes: vec![],
                },
            )
            .unwrap();

        let cal0 = show.patch[0].calibration.clone();
        let mut cal1 = cal0.clone();
        cal1.gamma = 2.4;
        cal1.white_mode = WhiteMode::Add;
        let mut cal2 = cal1.clone();
        cal2.gamma = 2.8;
        history
            .execute(
                &mut show,
                ShowCommand::UpdateFixtureCalibration {
                    fixture_id: "fx_all".into(),
                    before: cal0.clone(),
                    after: cal1.clone(),
                    coalesce_key: Some("cal_fx_all".into()),
                },
            )
            .unwrap();
        history
            .execute(
                &mut show,
                ShowCommand::UpdateFixtureCalibration {
                    fixture_id: "fx_all".into(),
                    before: cal1,
                    after: cal2.clone(),
                    coalesce_key: Some("cal_fx_all".into()),
                },
            )
            .unwrap();
        assert_eq!(history.undo_len(), 2);
        assert!((show.patch[0].calibration.gamma - 2.8).abs() < 1e-5);
        history.undo(&mut show).unwrap();
        assert!((show.patch[0].calibration.gamma - cal0.gamma).abs() < 1e-5);
        history.redo(&mut show).unwrap();
        assert!((show.patch[0].calibration.gamma - 2.8).abs() < 1e-5);

        let removed_fx = show.patch[0].clone();
        history
            .execute(&mut show, ShowCommand::UnpatchFixture { removed: removed_fx })
            .unwrap();
        assert!(show.patch.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.patch.len(), 1);

        // ConfigureUniverse (insert + update + undo)
        let u5 = UniverseConfig::new(
            5,
            ProtocolKind::ArtNet {
                mode: ArtNetOutputMode::Broadcast,
                net: 0,
                subnet: 0,
                uni: 4,
            },
        );
        history
            .execute(
                &mut show,
                ShowCommand::ConfigureUniverse {
                    before: None,
                    after: u5.clone(),
                },
            )
            .unwrap();
        assert!(show.network_outputs.universes.iter().any(|u| u.id == 5));
        history.undo(&mut show).unwrap();
        assert!(!show.network_outputs.universes.iter().any(|u| u.id == 5));

        // ConfigureUniverse with USB-DMX (insert + undo + redo)
        let u6 = UniverseConfig::new(
            6,
            ProtocolKind::UsbDmx {
                profile: crate::protocol::usb_dmx::UsbDmxProfile::EnttecPro,
                device_serial: Some("EN123456".into()),
                port_name: Some("COM4".into()),
                port_index: 2,
            },
        );
        history
            .execute(
                &mut show,
                ShowCommand::ConfigureUniverse {
                    before: None,
                    after: u6.clone(),
                },
            )
            .unwrap();
        assert_eq!(
            show.network_outputs.universes.iter().find(|u| u.id == 6),
            Some(&u6)
        );
        history.undo(&mut show).unwrap();
        assert!(!show.network_outputs.universes.iter().any(|u| u.id == 6));
        history.redo(&mut show).unwrap();
        assert_eq!(
            show.network_outputs.universes.iter().find(|u| u.id == 6),
            Some(&u6)
        );
        history.undo(&mut show).unwrap();

        // Group upsert + update + delete + undo
        let grp = FixtureGroupDef {
            id: "grp_1".into(),
            name: "Front".into(),
            order: OrderRule::Linear,
            targets: vec!["fx_all:0..7".into()],
        };
        let mut grp2 = grp.clone();
        grp2.name = "Front Updated".into();
        history
            .execute(
                &mut show,
                ShowCommand::UpsertGroup {
                    before: None,
                    after: grp.clone(),
                },
            )
            .unwrap();
        history
            .execute(
                &mut show,
                ShowCommand::UpsertGroup {
                    before: Some(grp.clone()),
                    after: grp2.clone(),
                },
            )
            .unwrap();
        assert_eq!(show.groups[0].name, "Front Updated");
        history
            .execute(&mut show, ShowCommand::DeleteGroup { removed: grp2 })
            .unwrap();
        assert!(show.groups.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.groups.len(), 1);
        history.undo(&mut show).unwrap();
        assert_eq!(show.groups[0].name, "Front");
        history.undo(&mut show).unwrap();
        assert!(show.groups.is_empty());

        // ColorPalette & DimmerPalette upsert + delete + undo
        let cp = ColorPaletteDef {
            id: "cp_1".into(),
            name: "Fire".into(),
            hex_start: "#FF0000".into(),
            hex_end: "#FFAA00".into(),
            colors: vec!["#FF0000".into(), "#FFAA00".into()],
        };
        history
            .execute(
                &mut show,
                ShowCommand::UpsertColorPalette {
                    before: None,
                    after: cp.clone(),
                },
            )
            .unwrap();
        history
            .execute(&mut show, ShowCommand::DeleteColorPalette { removed: cp })
            .unwrap();
        assert!(show.color_palettes.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.color_palettes.len(), 1);

        let dp = DimmerPaletteDef {
            id: "dp_1".into(),
            name: "Half".into(),
            value_start: 0.5,
            value_end: 0.5,
        };
        history
            .execute(
                &mut show,
                ShowCommand::UpsertDimmerPalette {
                    before: None,
                    after: dp.clone(),
                },
            )
            .unwrap();
        history
            .execute(&mut show, ShowCommand::DeleteDimmerPalette { removed: dp })
            .unwrap();
        assert!(show.dimmer_palettes.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.dimmer_palettes.len(), 1);

        // FxBlock upsert + delete + undo
        let blk = FxBlockDef {
            id: "blk_1".into(),
            name: "Pulse".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: vec![],
        };
        history
            .execute(
                &mut show,
                ShowCommand::UpsertFxBlock {
                    before: None,
                    after: blk.clone(),
                    coalesce_key: None,
                },
            )
            .unwrap();
        history
            .execute(&mut show, ShowCommand::DeleteFxBlock { removed: blk })
            .unwrap();
        assert!(show.fx_library.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.fx_library.len(), 1);

        // Scene upsert + RenameSceneBank + DeleteScene + undo
        let scn = SceneDef {
            id: "sc_1".into(),
            name: "Intro".into(),
            bank: Some("Bank 1".into()),
            target_group: None,
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec!["blk_1".into()],
            timeline_ref: None,
            flash_mode: false,
        };
        history
            .execute(
                &mut show,
                ShowCommand::UpsertScene {
                    before: None,
                    after: scn.clone(),
                },
            )
            .unwrap();
        let rename_cmd = ShowCommand::rename_scene_bank(
            &show,
            "Bank 1",
            "Main Bank",
            vec!["sc_1".into()],
        );
        history.execute(&mut show, rename_cmd).unwrap();
        assert_eq!(show.scenes[0].bank.as_deref(), Some("Main Bank"));
        history.undo(&mut show).unwrap();
        assert_eq!(show.scenes[0].bank.as_deref(), Some("Bank 1"));
        history
            .execute(&mut show, ShowCommand::DeleteScene { removed: scn })
            .unwrap();
        assert!(show.scenes.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.scenes.len(), 1);

        // Timeline upsert (coalesced) + delete + undo
        let tl1 = TimelineDef {
            id: "tl_1".into(),
            name: "Song".into(),
            duration_sec: 16.0,
            grid_offset_sec: 0.0,
            tempo_map: vec![],
            audio_track: None,
            loop_timeline: false,
            tracks: vec![],
            ..Default::default()
        };
        let mut tl2 = tl1.clone();
        tl2.duration_sec = 24.0;
        history
            .execute(
                &mut show,
                ShowCommand::UpsertTimeline {
                    before: None,
                    after: tl1.clone(),
                    coalesce_key: Some("tl_edit".into()),
                },
            )
            .unwrap();
        let len_before = history.undo_len();
        history
            .execute(
                &mut show,
                ShowCommand::UpsertTimeline {
                    before: Some(tl1),
                    after: tl2.clone(),
                    coalesce_key: Some("tl_edit".into()),
                },
            )
            .unwrap();
        assert_eq!(history.undo_len(), len_before);
        assert!((show.timelines[0].duration_sec - 24.0).abs() < 1e-5);
        history
            .execute(&mut show, ShowCommand::DeleteTimeline { removed: tl2 })
            .unwrap();
        assert!(show.timelines.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.timelines.len(), 1);

        // ReplaceShowState + undo
        let before_show = show.clone();
        let mut replaced = ShowState::default();
        replaced.name = "Imported Show".into();
        history
            .execute(
                &mut show,
                ShowCommand::ReplaceShowState {
                    before: Box::new(before_show),
                    after: Box::new(replaced),
                },
            )
            .unwrap();
        assert_eq!(show.name, "Imported Show");
        history.undo(&mut show).unwrap();
        assert_ne!(show.name, "Imported Show");
    }

    #[test]
    fn update_fixture_roles_applies_undoes_and_redoes_batch_changes() {
        let mut show = ShowState::default();
        show.patch.push(sample_fixture("fx_1", 1));
        show.patch.push(sample_fixture("fx_2", 40));
        let mut history = UndoHistory::default();

        history
            .execute(
                &mut show,
                ShowCommand::UpdateFixtureRoles {
                    changes: vec![
                        ("fx_1".into(), None, Some(FixtureRole::PixelBar)),
                        ("fx_2".into(), None, Some(FixtureRole::Blinder)),
                    ],
                },
            )
            .unwrap();
        assert_eq!(show.patch[0].role, Some(FixtureRole::PixelBar));
        assert_eq!(show.patch[1].role, Some(FixtureRole::Blinder));

        history.undo(&mut show).unwrap();
        assert_eq!(show.patch[0].role, None);
        assert_eq!(show.patch[1].role, None);

        history.redo(&mut show).unwrap();
        assert_eq!(show.patch[0].role, Some(FixtureRole::PixelBar));
        assert_eq!(show.patch[1].role, Some(FixtureRole::Blinder));
    }

    #[test]
    fn coalesces_continuous_fx_block_gizmo_drags_into_single_undo_step() {
        let mut show = ShowState::default();
        let initial = FxBlockDef {
            id: "blk_shader".into(),
            name: "Shader".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: Vec::new(),
        };
        show.fx_library.push(initial.clone());
        let mut history = UndoHistory::default();

        for step in 1..=10 {
            let mut next = initial.clone();
            next.duration_beats = 4.0 + step as f32;
            let before = show.fx_library.first().cloned();
            history
                .execute(
                    &mut show,
                    ShowCommand::UpsertFxBlock {
                        before,
                        after: next,
                        coalesce_key: Some("gizmo:blk_shader:shader_scale:1".into()),
                    },
                )
                .unwrap();
        }
        assert_eq!(show.fx_library[0].duration_beats, 14.0);
        assert!(history.undo(&mut show).unwrap().is_some());
        assert_eq!(show.fx_library[0].duration_beats, 4.0);
        assert!(!history.can_undo());
    }

    #[test]
    fn batch_applies_in_order_and_reverts_in_reverse() {
        let mut show = ShowState::default();
        let pal = ColorPaletteDef {
            id: "pal_b1".into(),
            name: "Batch Pal".into(),
            hex_start: "#FF0000".into(),
            hex_end: "#0000FF".into(),
            colors: vec!["#FF0000".into(), "#0000FF".into()],
        };
        let blk = FxBlockDef {
            id: "blk_b1".into(),
            name: "Batch Blk".into(),
            target_group: Some("all".into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements: Vec::new(),
        };
        let mut blk_v2 = blk.clone();
        blk_v2.duration_beats = 8.0;

        let batch = ShowCommand::Batch {
            label: "Auto Timeline".into(),
            commands: vec![
                ShowCommand::UpsertColorPalette {
                    before: None,
                    after: pal.clone(),
                },
                ShowCommand::UpsertFxBlock {
                    before: None,
                    after: blk.clone(),
                    coalesce_key: None,
                },
                ShowCommand::UpsertFxBlock {
                    before: Some(blk.clone()),
                    after: blk_v2.clone(),
                    coalesce_key: None,
                },
            ],
        };

        let original = show.clone();
        batch.apply(&mut show).unwrap();
        assert_eq!(show.color_palettes.len(), 1);
        assert_eq!(show.fx_library.len(), 1);
        assert_eq!(show.fx_library[0].duration_beats, 8.0);

        batch.revert(&mut show).unwrap();
        assert_eq!(show, original);
    }

    #[test]
    fn batch_failure_rolls_back_partial_application() {
        let mut show = ShowState::default();
        let original = show.clone();
        let pal = ColorPaletteDef {
            id: "pal_rollback".into(),
            name: "Rollback Pal".into(),
            hex_start: "#FF5500".into(),
            hex_end: "#2255AA".into(),
            colors: vec!["#FF5500".into(), "#2255AA".into()],
        };

        let batch = ShowCommand::Batch {
            label: "Failing Batch".into(),
            commands: vec![
                ShowCommand::UpsertColorPalette {
                    before: None,
                    after: pal,
                },
                ShowCommand::UpdateFixtureGridPos {
                    fixture_id: "non_existent_fixture".into(),
                    before: GridPos {
                        x: 0.0,
                        y: 0.0,
                        rotation: 0.0,
                        scale_x: 1.0,
                        scale_y: 1.0,
                    },
                    after: GridPos {
                        x: 0.5,
                        y: 0.5,
                        rotation: 0.0,
                        scale_x: 1.0,
                        scale_y: 1.0,
                    },
                    coalesce_key: None,
                },
            ],
        };

        let err = batch.apply(&mut show);
        assert!(err.is_err());
        assert_eq!(show, original);
    }

    #[test]
    fn batch_counts_as_single_undo_entry() {
        let mut show = ShowState::default();
        let original = show.clone();
        let mut history = UndoHistory::default();

        let pal = ColorPaletteDef {
            id: "pal_u1".into(),
            name: "Undo Pal".into(),
            hex_start: "#FF5500".into(),
            hex_end: "#2255AA".into(),
            colors: vec!["#FF5500".into(), "#2255AA".into()],
        };
        let scene = SceneDef {
            id: "sc_u1".into(),
            name: "Undo Scene".into(),
            bank: Some("Auto Timeline".into()),
            target_group: Some("all".into()),
            priority: 100,
            fade_in_sec: 0.5,
            fade_out_sec: 0.5,
            duration_value: 4.0,
            duration_unit: super::super::xml::DurationUnit::Beats,
            block_refs: Vec::new(),
            timeline_ref: None,
            flash_mode: false,
        };

        let batch = ShowCommand::Batch {
            label: "Auto Timeline".into(),
            commands: vec![
                ShowCommand::UpsertColorPalette {
                    before: None,
                    after: pal,
                },
                ShowCommand::UpsertScene {
                    before: None,
                    after: scene,
                },
            ],
        };

        assert_eq!(batch.coalesce_key(), None);
        history.execute(&mut show, batch).unwrap();
        assert_eq!(history.undo_len(), 1);
        assert_eq!(show.color_palettes.len(), 1);
        assert_eq!(show.scenes.len(), 1);

        let after_apply = show.clone();
        history.undo(&mut show).unwrap();
        assert_eq!(show, original);
        assert_eq!(history.undo_len(), 0);
        assert!(history.can_redo());

        history.redo(&mut show).unwrap();
        assert_eq!(show, after_apply);
        assert_eq!(history.undo_len(), 1);
    }

    #[test]
    fn coalesce_does_not_cross_mark_clean_saved_state() {
        let mut show = ShowState::default();
        let mut history = UndoHistory::default();

        // Seed fixture
        show.patch.push(sample_fixture("fx_drag", 1));
        history.mark_clean();

        // Drag step 1: A -> B, then save (mark_clean)
        let pos_a = show.patch[0].grid_pos;
        let mut pos_b = pos_a;
        pos_b.x = 0.25;
        history
            .execute(
                &mut show,
                ShowCommand::UpdateFixtureGridPos {
                    fixture_id: "fx_drag".into(),
                    before: pos_a,
                    after: pos_b,
                    coalesce_key: Some("drag".into()),
                },
            )
            .unwrap();
        let state_b = show.clone();
        history.mark_clean();
        assert!(!history.is_dirty());

        // Drag step 2 with same coalesce key: B -> C
        let mut pos_c = pos_b;
        pos_c.x = 0.75;
        history
            .execute(
                &mut show,
                ShowCommand::UpdateFixtureGridPos {
                    fixture_id: "fx_drag".into(),
                    before: pos_b,
                    after: pos_c,
                    coalesce_key: Some("drag".into()),
                },
            )
            .unwrap();
        assert!(history.is_dirty());

        // Undoing once must return to saved state B and clear dirty flag
        history.undo(&mut show).unwrap();
        assert_eq!(show, state_b);
        assert!(
            !history.is_dirty(),
            "undoing back to the saved state must mark history clean"
        );
    }

    #[test]
    fn rename_scene_bank_collision_preserves_metadata_and_reverts_cleanly() {
        let mut show = ShowState::default();
        show.scenes.push(SceneDef {
            id: "sc_a".into(),
            name: "Scene A".into(),
            bank: Some("BankA".into()),
            target_group: None,
            priority: 100,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: super::super::xml::DurationUnit::Beats,
            block_refs: Vec::new(),
            timeline_ref: None,
            flash_mode: false,
        });
        show.scenes.push(SceneDef {
            id: "sc_b".into(),
            name: "Scene B".into(),
            bank: Some("BankB".into()),
            target_group: None,
            priority: 100,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: super::super::xml::DurationUnit::Beats,
            block_refs: Vec::new(),
            timeline_ref: None,
            flash_mode: false,
        });
        // BankB has color, tier, and autopilot color-bank entry; BankA has its own color & autopilot entry
        show.bank_colors.insert("BankA".into(), "#AA0000".into());
        show.bank_colors.insert("BankB".into(), "#00BB00".into());
        show.bank_energy_tiers
            .insert("BankB".into(), EnergyTier::High);
        show.autopilot_color_banks = vec!["BankA".into(), "BankB".into()];

        let original = show.clone();
        let cmd = ShowCommand::rename_scene_bank(&show, "BankA", "BankB", vec!["sc_a".into()]);

        cmd.apply(&mut show).unwrap();
        // Destination BankB must not have duplicate autopilot entries and should keep its metadata
        assert_eq!(
            show.autopilot_color_banks
                .iter()
                .filter(|b| b.as_str() == "BankB")
                .count(),
            1,
            "autopilot_color_banks must not contain duplicate BankB entries after collision rename"
        );
        assert_eq!(
            show.bank_colors.get("BankB").map(String::as_str),
            Some("#00BB00"),
            "existing destination bank color should be preserved on collision"
        );

        cmd.revert(&mut show).unwrap();
        assert_eq!(
            show, original,
            "reverting RenameSceneBank on collision must restore exact ShowState"
        );
    }

    #[test]
    fn hazer_lane_upsert_and_delete_undo_redo_symmetric() {
        let mut show = ShowState::default();
        let mut history = UndoHistory::default();
        let lane = HazerLaneDef {
            id: "hz_1".into(),
            name: "Stage Hazer".into(),
            universe: 1,
            output_channel: 500,
            fan_channel: Some(501),
            max_output_dmx: 220,
            max_burst_sec: 8.0,
            cooldown_sec: 3.0,
            fixture_id: None,
        };
        history
            .execute(
                &mut show,
                ShowCommand::UpsertHazerLane {
                    before: None,
                    after: lane.clone(),
                },
            )
            .unwrap();
        assert_eq!(show.hazer_lanes.len(), 1);
        history.undo(&mut show).unwrap();
        assert!(show.hazer_lanes.is_empty());
        history.redo(&mut show).unwrap();
        assert_eq!(show.hazer_lanes, vec![lane.clone()]);

        history
            .execute(&mut show, ShowCommand::DeleteHazerLane { removed: lane.clone() })
            .unwrap();
        assert!(show.hazer_lanes.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.hazer_lanes, vec![lane]);
    }

    #[test]
    fn position_beam_palettes_and_stage_bounds_undo_redo_and_coalesce() {
        let mut show = ShowState::default();
        show.patch.push(sample_fixture("mh_1", 1));
        let mut history = UndoHistory::default();

        // Position palette upsert & delete
        let pos = PositionPaletteDef {
            id: "pos_center".into(),
            name: "Center Stage".into(),
            pan: 0.5,
            tilt: 0.4,
        };
        history
            .execute(
                &mut show,
                ShowCommand::UpsertPositionPalette {
                    before: None,
                    after: pos.clone(),
                },
            )
            .unwrap();
        assert_eq!(show.position_palettes, vec![pos.clone()]);
        history.undo(&mut show).unwrap();
        assert!(show.position_palettes.is_empty());
        history.redo(&mut show).unwrap();
        assert_eq!(show.position_palettes, vec![pos.clone()]);

        // Beam palette upsert & delete
        let beam = BeamPaletteDef {
            id: "beam_wide".into(),
            name: "Wide Wash".into(),
            zoom: Some(0.9),
            frost: Some(0.75),
            ..BeamPaletteDef::default()
        };
        history
            .execute(
                &mut show,
                ShowCommand::UpsertBeamPalette {
                    before: None,
                    after: beam.clone(),
                },
            )
            .unwrap();
        assert_eq!(show.beam_palettes, vec![beam.clone()]);
        history
            .execute(
                &mut show,
                ShowCommand::DeleteBeamPalette {
                    removed: beam.clone(),
                },
            )
            .unwrap();
        assert!(show.beam_palettes.is_empty());
        history.undo(&mut show).unwrap();
        assert_eq!(show.beam_palettes, vec![beam]);

        // StageBounds coalesced drag
        let sb1 = StageBounds {
            pan_min: 0.1,
            pan_max: 0.9,
            ..StageBounds::default()
        };
        let sb2 = StageBounds {
            pan_min: 0.2,
            pan_max: 0.8,
            pan_invert: true,
            ..StageBounds::default()
        };
        history
            .execute(
                &mut show,
                ShowCommand::UpdateFixtureStageBounds {
                    fixture_id: "mh_1".into(),
                    before: StageBounds::default(),
                    after: sb1,
                    coalesce_key: Some("sb_mh_1".into()),
                },
            )
            .unwrap();
        let depth_after_first = history.undo_len();
        history
            .execute(
                &mut show,
                ShowCommand::UpdateFixtureStageBounds {
                    fixture_id: "mh_1".into(),
                    before: sb1,
                    after: sb2,
                    coalesce_key: Some("sb_mh_1".into()),
                },
            )
            .unwrap();
        assert_eq!(history.undo_len(), depth_after_first);
        assert_eq!(show.patch[0].stage_bounds, sb2);
        history.undo(&mut show).unwrap();
        assert!(show.patch[0].stage_bounds.is_default());
    }

    #[test]
    fn rename_fixture_command_is_reversible_via_undo_redo() {
        let mut show = ShowState::default();
        show.patch.push(FixtureInstance {
            id: "fx_1".into(),
            profile: "standard/rlcv3.json".into(),
            mode: "4ch".into(),
            name: "Bar 1".into(),
            universe: 1,
            address: 1,
            channel_count: 4,
            role: None,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            stage_bounds: StageBounds::default(),
        });
        let mut history = UndoHistory::default();
        history
            .execute(
                &mut show,
                ShowCommand::RenameFixture {
                    fixture_id: "fx_1".into(),
                    before: "Bar 1".into(),
                    after: "Stage Left Bar".into(),
                },
            )
            .unwrap();
        assert_eq!(show.patch[0].name, "Stage Left Bar");
        history.undo(&mut show).unwrap();
        assert_eq!(show.patch[0].name, "Bar 1");
        history.redo(&mut show).unwrap();
        assert_eq!(show.patch[0].name, "Stage Left Bar");
    }

    #[test]
    fn change_fixture_mode_with_shifted_neighbors_is_atomically_reversible() {
        let mut show = ShowState::default();
        show.patch.push(FixtureInstance {
            id: "fx_1".into(),
            profile: "standard/rlcv3.json".into(),
            mode: "4ch".into(),
            name: "Bar 1".into(),
            universe: 1,
            address: 1,
            channel_count: 4,
            role: None,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            stage_bounds: StageBounds::default(),
        });
        show.patch.push(FixtureInstance {
            id: "fx_2".into(),
            profile: "standard/rlcv3.json".into(),
            mode: "4ch".into(),
            name: "Bar 2".into(),
            universe: 1,
            address: 5,
            channel_count: 4,
            role: None,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            stage_bounds: StageBounds::default(),
        });
        let snapshot_before = show.clone();
        let mut history = UndoHistory::default();
        history
            .execute(
                &mut show,
                ShowCommand::ChangeFixtureMode {
                    fixture_id: "fx_1".into(),
                    before_mode: "4ch".into(),
                    before_channel_count: 4,
                    before_universe: 1,
                    before_address: 1,
                    after_mode: "12ch".into(),
                    after_channel_count: 12,
                    after_universe: 1,
                    after_address: 1,
                    shifted_fixtures: vec![("fx_2".into(), 1, 5, 1, 13)],
                    auto_created_universes: vec![],
                },
            )
            .unwrap();
        assert_eq!(show.patch[0].mode, "12ch");
        assert_eq!(show.patch[0].channel_count, 12);
        assert_eq!(show.patch[1].address, 13);

        history.undo(&mut show).unwrap();
        assert_eq!(show, snapshot_before);

        history.redo(&mut show).unwrap();
        assert_eq!(show.patch[0].mode, "12ch");
        assert_eq!(show.patch[1].address, 13);
    }
}
