#![allow(unused_imports)]
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;
use parking_lot::{Mutex, RwLock};
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody, Response as IpcResponse};
use tauri::{Emitter, Manager, RunEvent, State};
use tokio::sync::watch;

use crate::api::mcp::{build_mcp_client_configs, McpClientConfigsBundleDto};
use crate::api::schemas::ApiEvent;
use crate::api::{LocalApiConfigDto, LocalApiManager, LocalApiStatusDto};
use crate::live_io::{load_local_live_io_config, save_local_live_io_config, LocalLiveIoConfig};
use taktlight_engine::audio::autopilot::{
    resolve_show_autopilot_profile_with_show, AutoPilotDecision, AutoPilotNextKind,
    EnergyAutoPilotConfig, EnergyAutoPilotController, EnergyAutoPilotStatus, EnergyProfileDef,
};
use taktlight_engine::audio::energy::EnergyTier;
use taktlight_engine::audio::live::{
    list_audio_input_devices, AudioInputDeviceInfo, LiveAudioCapture, LiveAudioConfig,
    LiveAudioMetrics, TEMPO_LOCK_CONFIDENCE,
};
use taktlight_engine::audio::{
    analyze_audio_bytes_symphonia, analyze_streaming_chunks, compute_sha256_hex,
    decode_mono_pcm_symphonia, generate_synthetic_drum_track_chunks, AudioAnalysisCache,
    AudioAnalysisResult, AudioCallbackSnapshot, InterpolatedAudioClock,
};
use taktlight_engine::engine::runner::{
    spawn_engine_loop, EngineConfig, EngineRunnerHandle, EngineTelemetrySnapshot,
};
use taktlight_engine::frame::flow::FrameCreditGate;
use taktlight_engine::fx::scene::{ActiveSceneInstance, TapSyncMode};
use taktlight_engine::midi::{
    build_midi_controller_preset, format_midi_event_label, list_midi_controller_presets,
    list_midi_ports, match_midi_bindings_in_bank, MidiAction, MidiBindingDef,
    MidiControllerPresetId, MidiControllerPresetInfo, MidiDeviceManager, MidiDeviceStatus,
    MidiEvent, MidiFeedbackSnapshot, MidiMessageKind, MidiSoftTakeoverTracker, MidiTarget,
    MAX_MIDI_BANKS,
};
use taktlight_engine::mixer::traits::SmartControlLayer;
use taktlight_engine::ofl::catalog::{
    get_catalog_fixture_detail, get_catalog_fixture_json, import_fixture_file_bytes,
    search_unified_catalog, CatalogSearchQuery, CatalogSearchResult,
};
use taktlight_engine::ofl::creator::{
    compile_creator_spec, creator_template_spec, list_creator_templates,
    parse_ofl_json_to_creator_spec, CompiledCreatorFixture, CreatorTemplateInfo,
    FixtureCreatorSpec,
};
use taktlight_engine::ofl::expander::{ChannelRole, ExpandedFixtureMode};
use taktlight_engine::ofl::library::{
    sanitize_fixture_slug, validate_and_parse_ofl, FixtureDetail, FixtureLibrary, FixtureSummary,
    SaveFixtureError,
};
use taktlight_engine::ofl::validator::SchemaValidationIssue;
use taktlight_engine::protocol::artnet::TrackedArtNetNode;
use taktlight_engine::protocol::nic::{
    enumerate_ipv4_interfaces, AdapterSelection, NetworkInterfaceInfo,
};
use taktlight_engine::protocol::rdm::{RdmDeviceInfo, RdmUid};
use taktlight_engine::protocol::usb_dmx::{
    OsSerialPortBackend, SerialPortBackend, UsbDmxBindingStatus, UsbDmxDeviceInfo, UsbDmxManager,
    UsbDmxPreference, UsbDmxRouterHandle,
};
use taktlight_engine::show::bundle::{
    export_show_bundle_to_path, import_show_bundle_from_path, BundleExportReport,
    BundleImportSummary,
};
use taktlight_engine::show::compiler::compile_render_plan;
use taktlight_engine::show::patch::{
    auto_patch_batch, find_placement, plan_mode_switch, suggest_fixture_role,
    validate_patch_no_collisions, FixtureCalibration, FixtureRole, ModeSwitchOutcome,
    ModeSwitchStrategy, StageBounds,
};
use taktlight_engine::show::spatial::GridPos;
use taktlight_engine::show::undo::{AutosaveManager, ShowCommand, UndoHistory};
use taktlight_engine::show::xml::{
    deserialize_show_xml, serialize_show_xml, BeamPaletteDef, ColorPaletteDef, DimmerPaletteDef,
    DurationUnit, FixtureGroupDef, FxBlockDef, GroupMixerStripDef, HazerLaneDef,
    PositionPaletteDef, SceneDef, ShowState, TimelineDef,
};
use taktlight_engine::state::plan::{CompiledCell, RenderPlan, UniverseConfig};
use taktlight_engine::state::runtime::{
    AudioReactiveRuntime, LiveBeamOverride, LivePositionOverride, PaletteOverrideRuntime,
    RuntimeControl,
};
use taktlight_engine::sync::link::AbletonLinkService;
use taktlight_engine::sync::{ExternalSyncSource, ExternalSyncStatus, MidiClockTracker};
use taktlight_engine::telemetry::jitter::JitterStats;

use super::*;

impl AppState {
    pub fn unpatch_fixture(&self, fixture_id: &str) -> Result<ShowSnapshotDto, String> {
        let (removed, group_updates) = {
            let show = self.show_state.read();
            let removed = show
                .patch
                .iter()
                .find(|f| f.id == fixture_id)
                .cloned()
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?;
            let group_updates: Vec<ShowCommand> = show
                .groups
                .iter()
                .filter(|g| g.targets.iter().any(|t| t == fixture_id))
                .map(|g| {
                    let mut updated = g.clone();
                    updated.targets.retain(|t| t != fixture_id);
                    ShowCommand::UpsertGroup {
                        before: Some(g.clone()),
                        after: updated,
                    }
                })
                .collect();
            (removed, group_updates)
        };
        let name = removed.name.clone();
        let cmd = if group_updates.is_empty() {
            ShowCommand::UnpatchFixture { removed }
        } else {
            let mut commands = Vec::with_capacity(1 + group_updates.len());
            commands.push(ShowCommand::UnpatchFixture { removed });
            commands.extend(group_updates);
            ShowCommand::Batch {
                label: format!("Removed {name} from patch"),
                commands,
            }
        };
        let res =
            self.execute_show_command(cmd, Some(format!("Removed {name} from patch")), false)?;
        self.update_runtime(|rt| {
            if rt.identified_fixture_id.as_deref() == Some(fixture_id) {
                rt.identified_fixture_id = None;
            }
        });
        Ok(res)
    }

    pub fn batch_update_fixture_grid_pos(
        &self,
        updates: Vec<(String, GridPos)>,
    ) -> Result<ShowSnapshotDto, String> {
        if updates.is_empty() {
            return Ok(self.show_snapshot());
        }
        let cmds: Vec<ShowCommand> = {
            let show = self.show_state.read();
            let mut out = Vec::with_capacity(updates.len());
            for (fixture_id, after) in updates {
                if let Some(fx) = show.patch.iter().find(|f| f.id == fixture_id) {
                    out.push(ShowCommand::UpdateFixtureGridPos {
                        fixture_id,
                        before: fx.grid_pos,
                        after,
                        coalesce_key: None,
                    });
                }
            }
            out
        };
        if cmds.is_empty() {
            return Ok(self.show_snapshot());
        }
        self.execute_show_command(
            ShowCommand::Batch {
                label: "Quick Arrange 2D".to_string(),
                commands: cmds,
            },
            Some("Arranged fixtures on 2D stage".to_string()),
            false,
        )
    }

    pub fn update_fixture_grid_pos(
        &self,
        fixture_id: &str,
        grid_pos: GridPos,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.grid_pos)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        self.execute_show_command(
            ShowCommand::UpdateFixtureGridPos {
                fixture_id: fixture_id.to_string(),
                before,
                after: grid_pos,
                coalesce_key,
            },
            None,
            false,
        )
    }

    pub fn update_fixture_calibration(
        &self,
        fixture_id: &str,
        calibration: FixtureCalibration,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.calibration)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        self.execute_show_command(
            ShowCommand::UpdateFixtureCalibration {
                fixture_id: fixture_id.to_string(),
                before,
                after: calibration,
                coalesce_key,
            },
            None,
            false,
        )
    }

    pub fn update_fixture_stage_bounds(
        &self,
        fixture_id: &str,
        stage_bounds: StageBounds,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.stage_bounds)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        let sanitized = stage_bounds.sanitized();
        self.execute_show_command(
            ShowCommand::UpdateFixtureStageBounds {
                fixture_id: fixture_id.to_string(),
                before,
                after: sanitized,
                coalesce_key,
            },
            None,
            false,
        )
    }

    pub fn update_fixture_role(
        &self,
        fixture_id: &str,
        role: Option<FixtureRole>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.role)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        if before == role {
            return Ok(self.build_show_snapshot(None, false));
        }
        let toast = match role {
            Some(r) => format!("Set Auto-Pilot category to {}", r.as_str()),
            None => "Cleared Auto-Pilot category (Global)".to_string(),
        };
        self.execute_show_command(
            ShowCommand::UpdateFixtureRoles {
                changes: vec![(fixture_id.to_string(), before, role)],
            },
            Some(toast),
            false,
        )
    }

    pub fn rename_fixture(&self, fixture_id: &str, name: &str) -> Result<ShowSnapshotDto, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("fixture name must not be empty".to_string());
        }
        let before = {
            let show = self.show_state.read();
            show.patch
                .iter()
                .find(|f| f.id == fixture_id)
                .map(|f| f.name.clone())
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
        };
        if before == trimmed {
            return Ok(self.show_snapshot());
        }
        self.execute_show_command(
            ShowCommand::RenameFixture {
                fixture_id: fixture_id.to_string(),
                before,
                after: trimmed.to_string(),
            },
            Some(format!("Renamed fixture to {trimmed}")),
            false,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_fixture_patch_atomic(
        &self,
        fixture_id: &str,
        universe: Option<u16>,
        address: Option<u16>,
        rollover_split: bool,
        grid_pos: Option<GridPos>,
        calibration: Option<FixtureCalibration>,
        role: Option<Option<FixtureRole>>,
        name: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let (commands, toast) = {
            let show = self.show_state.read();
            let fx = show
                .patch
                .iter()
                .find(|f| f.id == fixture_id)
                .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?;
            let mut cmds = Vec::new();
            let mut toast = None;

            if let (Some(u), Some(a)) = (universe, address) {
                let outcome = find_placement(
                    &show.patch,
                    &show.network_outputs.universes,
                    &fx.name,
                    u,
                    a,
                    fx.channel_count,
                    rollover_split,
                    Some(fixture_id),
                )
                .map_err(|e| e.to_string())?;
                toast = Some(if outcome.moved_from_requested || outcome.was_split {
                    outcome.toast_message
                } else {
                    format!(
                        "{} moved to U{}.{:03}",
                        fx.name, outcome.universe, outcome.address
                    )
                });
                cmds.push(ShowCommand::MoveFixturePatch {
                    fixture_id: fixture_id.to_string(),
                    before_universe: fx.universe,
                    before_address: fx.address,
                    after_universe: outcome.universe,
                    after_address: outcome.address,
                    auto_created_universes: outcome.auto_create_universes,
                });
            }

            if let Some(pos) = grid_pos {
                cmds.push(ShowCommand::UpdateFixtureGridPos {
                    fixture_id: fixture_id.to_string(),
                    before: fx.grid_pos,
                    after: pos,
                    coalesce_key: None,
                });
            }

            if let Some(cal) = calibration {
                cmds.push(ShowCommand::UpdateFixtureCalibration {
                    fixture_id: fixture_id.to_string(),
                    before: fx.calibration,
                    after: cal,
                    coalesce_key: None,
                });
            }

            if let Some(role_opt) = role {
                if fx.role != role_opt {
                    cmds.push(ShowCommand::UpdateFixtureRoles {
                        changes: vec![(fixture_id.to_string(), fx.role, role_opt)],
                    });
                }
            }

            if let Some(next_name) = name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                if fx.name != next_name {
                    cmds.push(ShowCommand::RenameFixture {
                        fixture_id: fixture_id.to_string(),
                        before: fx.name.clone(),
                        after: next_name.to_string(),
                    });
                }
            }

            (cmds, toast)
        };

        if commands.is_empty() {
            return Ok(self.show_snapshot());
        }
        let cmd = if commands.len() == 1 {
            commands.into_iter().next().unwrap()
        } else {
            ShowCommand::Batch {
                label: format!("Updated fixture {fixture_id}"),
                commands,
            }
        };
        self.execute_show_command(cmd, toast, false)
    }

    pub fn patch_fixtures(
        &self,
        profile_id: &str,
        mode_name: &str,
        name_prefix: &str,
        count: u16,
        universe: u16,
        address: u16,
        rollover_split: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let count = count.clamp(1, 64);
        let (channel_count, pixel_count) = {
            let lib = self.fixture_library.read();
            let detail = lib
                .resolve_entry(profile_id)
                .ok_or_else(|| format!("profile '{profile_id}' not found"))?;
            let mode = detail
                .expanded_modes
                .iter()
                .find(|m| m.name == mode_name)
                .ok_or_else(|| format!("mode '{mode_name}' not found"))?;
            (mode.channel_count as u16, detail.summary.pixel_count.max(1))
        };

        let existing_show = self.show_state.read().clone();
        let mut batch = Vec::with_capacity(count as usize);
        let existing_count = existing_show.patch.len();
        let is_multicell = pixel_count > 1;
        for idx in 0..count {
            let seq = self.next_fixture_seq.fetch_add(1, Ordering::AcqRel);
            let id = format!("fx_{seq:03}");
            let name = if count == 1 {
                name_prefix.trim().to_string()
            } else {
                format!("{} {}", name_prefix.trim(), idx + 1)
            };
            let slot = existing_count + (idx as usize);
            let (grid_x, grid_y, scale_x) = if is_multicell {
                // Multi-cell bars/matrices: 2 wide non-overlapping columns (spacing 0.48 > scale_x 0.28)
                let row = slot % 6;
                let col = (slot / 6) % 2;
                (
                    (0.24 + (col as f32) * 0.50).min(0.82),
                    (0.14 + (row as f32) * 0.14).min(0.88),
                    0.28_f32,
                )
            } else {
                (
                    (0.22 + ((slot / 6) % 3) as f32 * 0.28).min(0.86),
                    (0.15 + (slot % 6) as f32 * 0.14).min(0.88),
                    0.30_f32,
                )
            };
            batch.push((
                id,
                profile_id.to_string(),
                mode_name.to_string(),
                name,
                channel_count,
                GridPos {
                    x: grid_x,
                    y: grid_y,
                    rotation: 0.0,
                    scale_x,
                    scale_y: 0.05,
                },
                FixtureCalibration::default(),
            ));
        }

        let (added, auto_created, outcomes) = auto_patch_batch(
            &existing_show.patch,
            &existing_show.network_outputs.universes,
            batch,
            universe,
            address,
            rollover_split,
        )
        .map_err(|e| e.to_string())?;

        let cross_warning = outcomes.iter().any(|o| o.cross_protocol_warning);
        let toast = if outcomes.len() == 1 {
            Some(outcomes[0].toast_message.clone())
        } else if let Some(first) = outcomes.first() {
            Some(format!(
                "Patched {} fixtures starting at U{}.{:03}",
                outcomes.len(),
                first.universe,
                first.address
            ))
        } else {
            None
        };

        self.execute_show_command(
            ShowCommand::PatchFixtures {
                added,
                auto_created_universes: auto_created,
            },
            toast,
            cross_warning,
        )
    }

    pub fn move_fixture_patch(
        &self,
        fixture_id: &str,
        universe: u16,
        address: u16,
        rollover_split: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let show = self.show_state.read().clone();
        let fx = show
            .patch
            .iter()
            .find(|f| f.id == fixture_id)
            .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?;

        let outcome = find_placement(
            &show.patch,
            &show.network_outputs.universes,
            &fx.name,
            universe,
            address,
            fx.channel_count,
            rollover_split,
            Some(fixture_id),
        )
        .map_err(|e| e.to_string())?;

        let before_universe = fx.universe;
        let before_address = fx.address;
        let toast = if outcome.moved_from_requested || outcome.was_split {
            Some(outcome.toast_message)
        } else {
            Some(format!(
                "{} moved to U{}.{:03}",
                fx.name, outcome.universe, outcome.address
            ))
        };

        self.execute_show_command(
            ShowCommand::MoveFixturePatch {
                fixture_id: fixture_id.to_string(),
                before_universe,
                before_address,
                after_universe: outcome.universe,
                after_address: outcome.address,
                auto_created_universes: outcome.auto_create_universes,
            },
            toast,
            outcome.cross_protocol_warning,
        )
    }

    pub fn change_fixture_mode(
        &self,
        fixture_id: &str,
        new_mode: &str,
        strategy: ModeSwitchStrategy,
        rollover_split: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let show = self.show_state.read().clone();
        let fx = show
            .patch
            .iter()
            .find(|f| f.id == fixture_id)
            .ok_or_else(|| format!("fixture '{fixture_id}' not found"))?
            .clone();

        let new_channel_count = {
            let lib = self.fixture_library.read();
            let detail = lib
                .resolve_entry(&fx.profile)
                .ok_or_else(|| format!("profile '{}' not found", fx.profile))?;
            let mode = detail
                .expanded_modes
                .iter()
                .find(|m| m.name == new_mode)
                .ok_or_else(|| format!("mode '{new_mode}' not found on '{}'", fx.profile))?;
            mode.channel_count as u16
        };

        if fx.mode == new_mode && fx.channel_count == new_channel_count {
            return Ok(self.build_show_snapshot(None, false));
        }

        let outcome = plan_mode_switch(
            &show.patch,
            &show.network_outputs.universes,
            fixture_id,
            new_channel_count,
            strategy,
            rollover_split,
        )
        .map_err(|e| e.to_string())?;

        match outcome {
            ModeSwitchOutcome::Conflict(conflict) => {
                if conflict.overflows_universe_boundary && conflict.colliding_fixtures.is_empty() {
                    Err(format!(
                        "Mode '{new_mode}' ({new_channel_count}ch) overflows Universe {} channel 512 at address {:03}; use 'move_to_next_free' or enable Rollover Split",
                        fx.universe, fx.address
                    ))
                } else {
                    let names: Vec<String> = conflict
                        .colliding_fixtures
                        .iter()
                        .map(|c| format!("{} (U{}.{:03})", c.name, c.universe, c.address))
                        .collect();
                    let extra = if conflict.overflows_universe_boundary {
                        " and overflows channel 512"
                    } else {
                        ""
                    };
                    Err(format!(
                        "Mode '{new_mode}' ({new_channel_count}ch) collides with {}{extra}; choose 'shift_following' or 'move_to_next_free'",
                        names.join(", ")
                    ))
                }
            }
            ModeSwitchOutcome::Ready(plan) => {
                let toast = if !plan.shifted_fixtures.is_empty() {
                    format!(
                        "Switched {} to {} ({}ch) and shifted {} following fixture(s)",
                        fx.name,
                        new_mode,
                        new_channel_count,
                        plan.shifted_fixtures.len()
                    )
                } else if plan.target_universe != fx.universe || plan.target_address != fx.address {
                    format!(
                        "Switched {} to {} ({}ch) and moved to U{}.{:03}",
                        fx.name,
                        new_mode,
                        new_channel_count,
                        plan.target_universe,
                        plan.target_address
                    )
                } else {
                    format!(
                        "Switched {} to {} ({}ch)",
                        fx.name, new_mode, new_channel_count
                    )
                };

                self.execute_show_command(
                    ShowCommand::ChangeFixtureMode {
                        fixture_id: fixture_id.to_string(),
                        before_mode: fx.mode,
                        before_channel_count: fx.channel_count,
                        before_universe: fx.universe,
                        before_address: fx.address,
                        after_mode: new_mode.to_string(),
                        after_channel_count: new_channel_count,
                        after_universe: plan.target_universe,
                        after_address: plan.target_address,
                        shifted_fixtures: plan.shifted_fixtures,
                        auto_created_universes: plan.auto_create_universes,
                    },
                    Some(toast),
                    plan.cross_protocol_warning,
                )
            }
        }
    }

    pub fn batch_unpatch_fixtures(
        &self,
        fixture_ids: &[String],
    ) -> Result<ShowSnapshotDto, String> {
        let cmds: Vec<ShowCommand> = {
            let show = self.show_state.read();
            let id_set: std::collections::HashSet<&str> =
                fixture_ids.iter().map(String::as_str).collect();
            show.patch
                .iter()
                .filter(|f| id_set.contains(f.id.as_str()))
                .cloned()
                .map(|removed| ShowCommand::UnpatchFixture { removed })
                .collect()
        };
        if cmds.is_empty() {
            return Ok(self.build_show_snapshot(None, false));
        }
        let count = cmds.len();
        self.execute_show_command(
            ShowCommand::Batch {
                label: format!("Unpatch {count} fixture(s)"),
                commands: cmds,
            },
            Some(format!("Unpatched {count} fixture(s)")),
            false,
        )
    }

    pub fn batch_update_fixture_roles(
        &self,
        fixture_ids: &[String],
        role: Option<FixtureRole>,
    ) -> Result<ShowSnapshotDto, String> {
        let changes: Vec<(String, Option<FixtureRole>, Option<FixtureRole>)> = {
            let show = self.show_state.read();
            let id_set: std::collections::HashSet<&str> =
                fixture_ids.iter().map(String::as_str).collect();
            show.patch
                .iter()
                .filter(|f| id_set.contains(f.id.as_str()) && f.role != role)
                .map(|f| (f.id.clone(), f.role, role))
                .collect()
        };
        if changes.is_empty() {
            return Ok(self.build_show_snapshot(None, false));
        }
        let count = changes.len();
        let label = match role {
            Some(r) => format!(
                "Set Auto-Pilot category to {} on {count} fixture(s)",
                r.as_str()
            ),
            None => format!("Cleared Auto-Pilot category on {count} fixture(s)"),
        };
        self.execute_show_command(
            ShowCommand::UpdateFixtureRoles { changes },
            Some(label),
            false,
        )
    }

    pub fn batch_update_fixture_calibration(
        &self,
        fixture_ids: &[String],
        calibration: FixtureCalibration,
    ) -> Result<ShowSnapshotDto, String> {
        let cmds: Vec<ShowCommand> = {
            let show = self.show_state.read();
            let id_set: std::collections::HashSet<&str> =
                fixture_ids.iter().map(String::as_str).collect();
            show.patch
                .iter()
                .filter(|f| id_set.contains(f.id.as_str()))
                .map(|f| ShowCommand::UpdateFixtureCalibration {
                    fixture_id: f.id.clone(),
                    before: f.calibration,
                    after: calibration,
                    coalesce_key: None,
                })
                .collect()
        };
        if cmds.is_empty() {
            return Ok(self.build_show_snapshot(None, false));
        }
        let count = cmds.len();
        self.execute_show_command(
            ShowCommand::Batch {
                label: format!("Update calibration on {count} fixture(s)"),
                commands: cmds,
            },
            Some(format!("Updated calibration on {count} fixture(s)")),
            false,
        )
    }

    pub fn resolve_split_fixtures(&self) -> Result<ShowSnapshotDto, String> {
        let before_show = self.show_state.read().clone();
        let mut after_show = before_show.clone();
        let mut moved_count = 0usize;

        for idx in 0..after_show.patch.len() {
            let fx = after_show.patch[idx].clone();
            if fx.address + fx.channel_count.saturating_sub(1) <= 512 {
                continue;
            }
            let outcome = find_placement(
                &after_show.patch,
                &after_show.network_outputs.universes,
                &fx.name,
                fx.universe,
                fx.address,
                fx.channel_count,
                false,
                Some(&fx.id),
            )
            .map_err(|e| e.to_string())?;

            for auto_u in outcome.auto_create_universes {
                if !after_show
                    .network_outputs
                    .universes
                    .iter()
                    .any(|u| u.id == auto_u.id)
                {
                    after_show.network_outputs.universes.push(auto_u);
                }
            }
            after_show.network_outputs.universes.sort_by_key(|u| u.id);
            after_show.patch[idx].universe = outcome.universe;
            after_show.patch[idx].address = outcome.address;
            moved_count += 1;
        }

        if moved_count == 0 {
            return Ok(self.build_show_snapshot(None, false));
        }

        self.execute_show_command(
            ShowCommand::ReplaceShowState {
                before: Box::new(before_show),
                after: Box::new(after_show),
            },
            Some(format!(
                "Moved {moved_count} split fixture(s) to valid addresses"
            )),
            false,
        )
    }

    pub fn configure_universe(&self, config: UniverseConfig) -> Result<ShowSnapshotDto, String> {
        if !(1..=64).contains(&config.id) {
            return Err(format!("Universe id {} out of range [1, 64]", config.id));
        }
        if let taktlight_engine::state::plan::ProtocolKind::UsbDmx {
            profile,
            port_index,
            ..
        } = &config.protocol
        {
            if !(1..=2).contains(port_index) {
                return Err(format!(
                    "USB-DMX port_index {} out of range [1, 2]",
                    port_index
                ));
            }
            if *profile == taktlight_engine::protocol::usb_dmx::UsbDmxProfile::OpenDmx
                && *port_index != 1
            {
                return Err("Open DMX interfaces only support port_index 1".to_string());
            }
        }
        let before = self
            .show_state
            .read()
            .network_outputs
            .universes
            .iter()
            .find(|u| u.id == config.id)
            .cloned();
        let uni_id = config.id;
        self.execute_show_command(
            ShowCommand::ConfigureUniverse {
                before,
                after: config,
            },
            Some(format!("Configured Universe {uni_id}")),
            false,
        )
    }
}
