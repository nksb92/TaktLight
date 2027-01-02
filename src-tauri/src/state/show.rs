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
    pub fn undo(&self) -> Result<ShowSnapshotDto, String> {
        let mut show = self.show_state.write();
        let mut history = self.undo_history.lock();
        let Some(revision) = history.undo(&mut show).map_err(|e| e.to_string())? else {
            drop(history);
            drop(show);
            return Ok(self.build_show_snapshot(None, false));
        };
        let lib = self.fixture_library.read();
        let compiled = compile_render_plan(revision, &show, &lib).map_err(|e| e.to_string())?;
        let cell_count = compiled.cell_count as usize;
        self.store_compiled_plan(compiled);
        self.energy_profiles_cache
            .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
        let is_dirty = history.is_dirty();
        drop(lib);
        drop(history);
        drop(show);
        if !is_dirty {
            self.autosave_manager.lock().reset_clean(Instant::now());
        }
        self.sync_midi_bindings_cache();
        self.sync_running_autopilot_with_profile();
        let _ = self
            .api_events_tx
            .send(ApiEvent::show_updated(revision, "undo"));
        Ok(self.build_show_snapshot(Some("Undid last change".to_string()), false))
    }

    pub fn redo(&self) -> Result<ShowSnapshotDto, String> {
        let mut show = self.show_state.write();
        let mut history = self.undo_history.lock();
        let Some(revision) = history.redo(&mut show).map_err(|e| e.to_string())? else {
            drop(history);
            drop(show);
            return Ok(self.build_show_snapshot(None, false));
        };
        let lib = self.fixture_library.read();
        let compiled = compile_render_plan(revision, &show, &lib).map_err(|e| e.to_string())?;
        let cell_count = compiled.cell_count as usize;
        self.store_compiled_plan(compiled);
        self.energy_profiles_cache
            .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
        let is_dirty = history.is_dirty();
        drop(lib);
        drop(history);
        drop(show);
        if !is_dirty {
            self.autosave_manager.lock().reset_clean(Instant::now());
        }
        self.sync_midi_bindings_cache();
        self.sync_running_autopilot_with_profile();
        let _ = self
            .api_events_tx
            .send(ApiEvent::show_updated(revision, "redo"));
        Ok(self.build_show_snapshot(Some("Redid change".to_string()), false))
    }

    /// Replaces the entire show state as a fresh project baseline (clearing undo/redo
    /// history so Ctrl+Z can never unload an opened/imported project back into the
    /// previous empty or unrelated show).
    pub(crate) fn replace_show_clearing_history(
        &self,
        next_show: ShowState,
        toast: Option<String>,
        cross_protocol_warning: bool,
    ) -> Result<ShowSnapshotDto, String> {
        let mut show = self.show_state.write();
        let mut history = self.undo_history.lock();
        let revision = history.clear_and_advance();
        let lib = self.fixture_library.read();
        let compiled =
            compile_render_plan(revision, &next_show, &lib).map_err(|e| e.to_string())?;
        let cell_count = compiled.cell_count as usize;
        *show = next_show;
        self.store_compiled_plan(compiled);
        self.energy_profiles_cache
            .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
        drop(lib);
        drop(history);
        drop(show);
        self.autosave_manager.lock().reset_clean(Instant::now());
        let _ = self
            .api_events_tx
            .send(ApiEvent::show_updated(revision, "show_loaded"));
        Ok(self.build_show_snapshot(toast, cross_protocol_warning))
    }

    pub fn export_show_bundle_to_path(
        &self,
        dest_path: &std::path::Path,
    ) -> Result<BundleExportReport, String> {
        let show = self.show_state.read().clone();
        let lib = self.fixture_library.read();
        let project_dir = self
            .current_project_path
            .lock()
            .as_ref()
            .and_then(|p| p.parent().map(PathBuf::from));
        export_show_bundle_to_path(dest_path, &show, &lib, project_dir.as_deref())
            .map_err(|e| e.to_string())
    }

    pub fn import_show_bundle_from_path(
        &self,
        bundle_path: &std::path::Path,
        extract_dir_override: Option<&std::path::Path>,
    ) -> Result<BundleImportResponseDto, String> {
        let default_extract_dir = {
            let stem = bundle_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("bundle")
                .trim_end_matches(".takt");
            let clean_stem: String = stem
                .chars()
                .map(|c| {
                    if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();
            let base_folder = if clean_stem.is_empty() {
                "imported_bundle".to_string()
            } else {
                clean_stem
            };
            let hash_suffix = taktlight_engine::show::xml::compute_file_sha256_hex(bundle_path)
                .ok()
                .map(|full| full.chars().take(8).collect::<String>())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "00000000".to_string());
            let folder_name = format!("{base_folder}_{hash_suffix}");
            if let Some(app_data) = resolve_app_data_dir() {
                app_data.join("bundles").join(folder_name)
            } else {
                bundle_path
                    .parent()
                    .unwrap_or_else(|| std::path::Path::new("."))
                    .join(format!("{folder_name}_assets"))
            }
        };
        let extract_dir = extract_dir_override.unwrap_or(default_extract_dir.as_path());

        let imported = {
            let mut lib = self.fixture_library.write();
            import_show_bundle_from_path(bundle_path, &mut lib, Some(extract_dir))
                .map_err(|e| e.to_string())?
        };
        if !imported.summary.fixtures_imported.is_empty() {
            let rev = self.fixture_library_revision.fetch_add(1, Ordering::AcqRel) + 1;
            let _ = self
                .api_events_tx
                .send(ApiEvent::fixtures_updated(rev, "bundle_imported"));
        }

        let mut parsed = imported.show;
        let mut missing_count: usize = 0;
        {
            let lib = self.fixture_library.read();
            for fx in &mut parsed.patch {
                if let Some(detail) = lib.resolve_entry(&fx.profile) {
                    if let Some(mode) = detail.expanded_modes.iter().find(|m| m.name == fx.mode) {
                        fx.channel_count = mode.channel_count as u16;
                        continue;
                    }
                }
                if fx.channel_count == 0 {
                    fx.channel_count = 1;
                }
                missing_count += 1;
            }
        }
        validate_patch_no_collisions(&parsed.patch).map_err(|e| e.to_string())?;

        let toast = if missing_count > 0 {
            format!(
                "Imported .takt.zip bundle ({} SHA-256 verified, {missing_count} fixture(s) missing OFL profiles)",
                imported.summary.verified_sha256_count
            )
        } else {
            format!(
                "Imported .takt.zip bundle ({} SHA-256 verified, {} fixture(s), {} audio file(s))",
                imported.summary.verified_sha256_count,
                imported.summary.fixtures_imported.len(),
                imported.summary.audio_extracted.len()
            )
        };
        let before = self.show_state.read().clone();
        let snapshot = self.execute_show_command(
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(parsed),
            },
            Some(toast),
            false,
        )?;
        self.autopilot.lock().reset_for_new_show();
        self.sync_midi_bindings_cache();
        self.update_runtime(|rt| {
            rt.active_scenes.clear();
            rt.palette_override = None;
            rt.autopilot_managed_bank = None;
            rt.autopilot_role_banks.clear();
            rt.autopilot_dimmer_ceiling = None;
            rt.live_position_overrides.clear();
            rt.live_beam_overrides.clear();
            rt.calibration_preview = None;
            rt.aim_highlight = None;
        });
        *self.current_project_path.lock() = None;

        Ok(BundleImportResponseDto {
            snapshot,
            summary: imported.summary,
        })
    }

    pub fn import_show_xml(&self, xml_str: &str) -> Result<ShowSnapshotDto, String> {
        let mut parsed = deserialize_show_xml(xml_str).map_err(|e| e.to_string())?;
        // Auto-install any embedded OFL profiles that are not already resolvable natively
        if !parsed.embedded_fixtures.is_empty() {
            let mut lib = self.fixture_library.write();
            for (profile_id, raw_json) in &parsed.embedded_fixtures {
                if lib.resolve_entry(profile_id).is_none() {
                    if let Err(err) = lib.import_fixture_with_id(profile_id, raw_json) {
                        logging::log_warn(&format!(
                            "Failed to restore embedded fixture '{profile_id}': {err}"
                        ));
                    }
                }
            }
        }
        let mut missing_count: usize = 0;
        {
            let lib = self.fixture_library.read();
            for fx in &mut parsed.patch {
                if let Some(detail) = lib.resolve_entry(&fx.profile) {
                    if let Some(mode) = detail.expanded_modes.iter().find(|m| m.name == fx.mode) {
                        fx.channel_count = mode.channel_count as u16;
                        continue;
                    }
                }
                if fx.channel_count == 0 {
                    fx.channel_count = 1;
                }
                missing_count += 1;
            }
        }
        validate_patch_no_collisions(&parsed.patch).map_err(|e| e.to_string())?;
        let toast = if missing_count > 0 {
            format!("Imported show with {missing_count} fixture(s) missing OFL profiles")
        } else {
            "Imported .takt.xml show".to_string()
        };
        let res = self.replace_show_clearing_history(parsed, Some(toast), false)?;
        self.autopilot.lock().reset_for_new_show();
        self.sync_midi_bindings_cache();
        self.update_runtime(|rt| {
            rt.active_scenes.clear();
            rt.palette_override = None;
            rt.autopilot_managed_bank = None;
            rt.autopilot_role_banks.clear();
            rt.autopilot_dimmer_ceiling = None;
            rt.live_position_overrides.clear();
            rt.live_beam_overrides.clear();
            rt.calibration_preview = None;
            rt.aim_highlight = None;
        });
        Ok(res)
    }

    pub fn upsert_color_palette(
        &self,
        palette: ColorPaletteDef,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .color_palettes
            .iter()
            .find(|p| p.id == palette.id)
            .cloned();
        let label = palette.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertColorPalette {
                before,
                after: palette,
            },
            Some(format!("Saved color palette {label}")),
            false,
        )
    }

    pub fn delete_color_palette(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let removed = before
            .color_palettes
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| format!("color palette '{id}' not found"))?;
        let label = removed.name.clone();
        let mut after = before.clone();
        after.color_palettes.retain(|p| p.id != id);
        taktlight_engine::show::undo::unlink_palette_references(&mut after, id);
        let refs_changed = after.fx_library != before.fx_library
            || after.timelines != before.timelines
            || after.energy_profiles != before.energy_profiles;
        let cmd = if refs_changed {
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            }
        } else {
            ShowCommand::DeleteColorPalette { removed }
        };
        let res =
            self.execute_show_command(cmd, Some(format!("Deleted color palette {label}")), false)?;
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    pub fn upsert_dimmer_palette(
        &self,
        palette: DimmerPaletteDef,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .dimmer_palettes
            .iter()
            .find(|p| p.id == palette.id)
            .cloned();
        let label = palette.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertDimmerPalette {
                before,
                after: palette,
            },
            Some(format!("Saved dimmer palette {label}")),
            false,
        )
    }

    pub fn delete_dimmer_palette(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let removed = before
            .dimmer_palettes
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| format!("dimmer palette '{id}' not found"))?;
        let label = removed.name.clone();
        let mut after = before.clone();
        after.dimmer_palettes.retain(|p| p.id != id);
        taktlight_engine::show::undo::unlink_palette_references(&mut after, id);
        let refs_changed =
            after.fx_library != before.fx_library || after.timelines != before.timelines;
        let cmd = if refs_changed {
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            }
        } else {
            ShowCommand::DeleteDimmerPalette { removed }
        };
        self.execute_show_command(cmd, Some(format!("Deleted dimmer palette {label}")), false)
    }

    pub fn upsert_position_palette(
        &self,
        mut palette: PositionPaletteDef,
    ) -> Result<ShowSnapshotDto, String> {
        palette.id = palette.id.trim().to_string();
        palette.name = palette.name.trim().to_string();
        if palette.id.is_empty() || palette.name.is_empty() {
            return Err("position palette id and name must be non-empty".to_string());
        }
        palette.pan = if palette.pan.is_finite() {
            palette.pan.clamp(0.0, 1.0)
        } else {
            0.5
        };
        palette.tilt = if palette.tilt.is_finite() {
            palette.tilt.clamp(0.0, 1.0)
        } else {
            0.5
        };
        palette.pan_fan = if palette.pan_fan.is_finite() {
            palette.pan_fan.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        palette.tilt_fan = if palette.tilt_fan.is_finite() {
            palette.tilt_fan.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        palette.fixture_overrides = palette
            .fixture_overrides
            .into_iter()
            .filter(|(fid, ov)| !fid.trim().is_empty() && ov.pan.is_finite() && ov.tilt.is_finite())
            .map(|(fid, ov)| {
                (
                    fid.trim().to_string(),
                    taktlight_engine::show::xml::PositionFixtureOverride {
                        pan: ov.pan.clamp(0.0, 1.0),
                        tilt: ov.tilt.clamp(0.0, 1.0),
                    },
                )
            })
            .collect();
        let before = self
            .show_state
            .read()
            .position_palettes
            .iter()
            .find(|p| p.id == palette.id)
            .cloned();
        let label = palette.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertPositionPalette {
                before,
                after: palette,
            },
            Some(format!("Saved position palette {label}")),
            false,
        )
    }

    pub fn delete_position_palette(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .position_palettes
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| format!("position palette '{id}' not found"))?;
        let label = removed.name.clone();
        self.execute_show_command(
            ShowCommand::DeletePositionPalette { removed },
            Some(format!("Deleted position palette {label}")),
            false,
        )
    }

    pub fn upsert_beam_palette(
        &self,
        mut palette: BeamPaletteDef,
    ) -> Result<ShowSnapshotDto, String> {
        palette.id = palette.id.trim().to_string();
        palette.name = palette.name.trim().to_string();
        if palette.id.is_empty() || palette.name.is_empty() {
            return Err("beam palette id and name must be non-empty".to_string());
        }
        palette.zoom = palette
            .zoom
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        palette.focus = palette
            .focus
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        palette.iris = palette
            .iris
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        palette.gobo_rotation = palette
            .gobo_rotation
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(-1.0, 1.0));
        palette.prism = palette
            .prism
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        palette.prism_rotation = palette
            .prism_rotation
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(-1.0, 1.0));
        palette.frost = palette
            .frost
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 1.0));
        let before = self
            .show_state
            .read()
            .beam_palettes
            .iter()
            .find(|p| p.id == palette.id)
            .cloned();
        let label = palette.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertBeamPalette {
                before,
                after: palette,
            },
            Some(format!("Saved beam palette {label}")),
            false,
        )
    }

    pub fn delete_beam_palette(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .beam_palettes
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| format!("beam palette '{id}' not found"))?;
        let label = removed.name.clone();
        self.execute_show_command(
            ShowCommand::DeleteBeamPalette { removed },
            Some(format!("Deleted beam palette {label}")),
            false,
        )
    }

    pub fn rdm_discover(
        &self,
        net: Option<u8>,
        addresses: Option<Vec<u8>>,
        target_ip: Option<String>,
    ) -> Result<EngineSnapshotDto, String> {
        let parsed_ip = match target_ip
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(s) => Some(
                s.parse::<std::net::Ipv4Addr>()
                    .map_err(|_| format!("invalid target_ip '{s}'"))?,
            ),
            None => None,
        };
        let addrs = addresses.unwrap_or_else(|| {
            let plan = self.plan.load();
            let mut list: Vec<u8> = plan
                .universes
                .iter()
                .filter_map(|u| match u.protocol {
                    taktlight_engine::state::plan::ProtocolKind::ArtNet { subnet, uni, .. } => {
                        Some(((subnet & 0x0F) << 4) | (uni & 0x0F))
                    }
                    _ => None,
                })
                .collect();
            if list.is_empty() {
                list.push(0);
            }
            list.sort_unstable();
            list.dedup();
            list
        });
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            handle.rdm_discover(net.unwrap_or(0) & 0x7F, addrs, parsed_ip)?;
        }
        Ok(self.snapshot())
    }

    pub fn rdm_set_dmx_address(
        &self,
        uid_str: &str,
        dmx_address: u16,
    ) -> Result<EngineSnapshotDto, String> {
        let uid: RdmUid = uid_str.parse()?;
        if !(1..=512).contains(&dmx_address) {
            return Err(format!(
                "invalid DMX address {dmx_address}: expected 1..=512"
            ));
        }
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            handle.rdm_set_dmx_address(uid, dmx_address)?;
        }
        {
            let mut tel = self.telemetry.write();
            if let Some(dev) = tel
                .discovered_rdm_devices
                .iter_mut()
                .find(|d| d.uid == uid.to_string())
            {
                dev.dmx_start_address = Some(dmx_address);
            }
        }
        Ok(self.snapshot())
    }

    pub fn rdm_set_personality(
        &self,
        uid_str: &str,
        personality: u8,
    ) -> Result<EngineSnapshotDto, String> {
        let uid: RdmUid = uid_str.parse()?;
        if personality == 0 {
            return Err("invalid RDM personality 0: expected >= 1".to_string());
        }
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            handle.rdm_set_personality(uid, personality)?;
        }
        {
            let mut tel = self.telemetry.write();
            if let Some(dev) = tel
                .discovered_rdm_devices
                .iter_mut()
                .find(|d| d.uid == uid.to_string())
            {
                dev.current_personality = Some(personality);
            }
        }
        Ok(self.snapshot())
    }

    pub fn rdm_set_identify(
        &self,
        uid_str: &str,
        identify: bool,
    ) -> Result<EngineSnapshotDto, String> {
        let uid: RdmUid = uid_str.parse()?;
        if let Some(handle) = self.engine_handle.lock().as_ref() {
            handle.rdm_set_identify(uid, identify)?;
        }
        {
            let mut tel = self.telemetry.write();
            if let Some(dev) = tel
                .discovered_rdm_devices
                .iter_mut()
                .find(|d| d.uid == uid.to_string())
            {
                dev.identify_active = identify;
            }
        }
        Ok(self.snapshot())
    }

    pub fn upsert_group(&self, group: FixtureGroupDef) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .groups
            .iter()
            .find(|g| g.id == group.id)
            .cloned();
        let label = group.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertGroup {
                before,
                after: group,
            },
            Some(format!("Saved group {label}")),
            false,
        )
    }

    pub fn delete_group(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .groups
            .iter()
            .find(|g| g.id == id)
            .cloned()
            .ok_or_else(|| format!("group '{id}' not found"))?;
        let label = removed.name.clone();
        let mut res = self.execute_show_command(
            ShowCommand::DeleteGroup { removed },
            Some(format!("Deleted group {label}")),
            false,
        )?;
        {
            let mut show = self.show_state.write();
            show.group_mixer_strips.remove(id);
        }
        res.show.group_mixer_strips.remove(id);
        self.update_runtime(|rt| {
            rt.group_dimmer_overrides.remove(id);
        });
        Ok(res)
    }

    pub fn upsert_fx_block(&self, block: FxBlockDef) -> Result<ShowSnapshotDto, String> {
        self.upsert_fx_block_with_coalesce(block, None)
    }

    pub fn upsert_fx_block_with_coalesce(
        &self,
        block: FxBlockDef,
        coalesce_key: Option<String>,
    ) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .fx_library
            .iter()
            .find(|b| b.id == block.id)
            .cloned();
        let label = block.name.clone();
        self.execute_show_command(
            ShowCommand::UpsertFxBlock {
                before,
                after: block,
                coalesce_key,
            },
            Some(format!("Saved FX block {label}")),
            false,
        )
    }

    pub fn delete_fx_block(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let before = self.show_state.read().clone();
        let removed = before
            .fx_library
            .iter()
            .find(|b| b.id == id)
            .cloned()
            .ok_or_else(|| format!("fx block '{id}' not found"))?;
        let label = removed.name.clone();
        let mut after = before.clone();
        after.fx_library.retain(|b| b.id != id);
        taktlight_engine::show::undo::unlink_fx_block_references(&mut after, id);
        let refs_changed = after.scenes != before.scenes || after.timelines != before.timelines;
        let cmd = if refs_changed {
            ShowCommand::ReplaceShowState {
                before: Box::new(before),
                after: Box::new(after),
            }
        } else {
            ShowCommand::DeleteFxBlock { removed }
        };
        self.execute_show_command(cmd, Some(format!("Deleted FX block {label}")), false)
    }

    pub fn upsert_scene(&self, scene: SceneDef) -> Result<ShowSnapshotDto, String> {
        let before = self
            .show_state
            .read()
            .scenes
            .iter()
            .find(|s| s.id == scene.id)
            .cloned();
        let label = scene.name.clone();
        let res = self.execute_show_command(
            ShowCommand::UpsertScene {
                before,
                after: scene,
            },
            Some(format!("Saved scene {label}")),
            false,
        )?;
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    pub fn delete_scene(&self, id: &str) -> Result<ShowSnapshotDto, String> {
        let removed = self
            .show_state
            .read()
            .scenes
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| format!("scene '{id}' not found"))?;
        let label = removed.name.clone();
        let removed_timeline_ref = removed.timeline_ref.clone();
        let res = self.execute_show_command(
            ShowCommand::DeleteScene { removed },
            Some(format!("Deleted scene {label}")),
            false,
        )?;
        let mut stopped_timeline = false;
        self.update_runtime(|rt| {
            rt.active_scenes.retain(|s| s.scene_id != id);
            if let Some(tl_id) = removed_timeline_ref.as_deref() {
                if rt.active_timeline_id.as_deref() == Some(tl_id) {
                    rt.timeline_playing = false;
                    rt.active_timeline_id = None;
                    stopped_timeline = true;
                }
            }
        });
        if stopped_timeline {
            self.audio_clock.publish(None);
        }
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    pub fn rename_scene_bank(
        &self,
        old_name: &str,
        new_name: &str,
    ) -> Result<ShowSnapshotDto, String> {
        let from = old_name.trim();
        let to = new_name.trim();
        if from.is_empty() || to.is_empty() || from == to {
            return Ok(self.build_show_snapshot(None, false));
        }
        let affected_scene_ids: Vec<String> = self
            .show_state
            .read()
            .scenes
            .iter()
            .filter(|s| s.bank.as_deref().map(str::trim) == Some(from))
            .map(|s| s.id.clone())
            .collect();
        if affected_scene_ids.is_empty() {
            let mut show = self.show_state.write();
            if let Some(color) = show.bank_colors.remove(from) {
                if !show.bank_colors.contains_key(to) {
                    show.bank_colors.insert(to.to_string(), color);
                }
            }
            if let Some(tier) = show.bank_energy_tiers.remove(from) {
                if !show.bank_energy_tiers.contains_key(to) {
                    show.bank_energy_tiers.insert(to.to_string(), tier);
                }
            }
            let mut seen_to = false;
            let mut next_color_banks = Vec::with_capacity(show.autopilot_color_banks.len());
            for b in &show.autopilot_color_banks {
                let mapped = if b == from { to } else { b.as_str() };
                if mapped == to {
                    if seen_to {
                        continue;
                    }
                    seen_to = true;
                }
                next_color_banks.push(mapped.to_string());
            }
            show.autopilot_color_banks = next_color_banks;
            let cell_count = self.plan.load().cell_count as usize;
            self.energy_profiles_cache
                .store(Arc::new(build_cached_energy_profiles(&show, cell_count)));
            drop(show);
            self.sync_running_autopilot_with_profile();
            return Ok(self.build_show_snapshot(None, false));
        }
        let rename_cmd = {
            let show = self.show_state.read();
            ShowCommand::rename_scene_bank(&show, from, to, affected_scene_ids)
        };
        let res = self.execute_show_command(
            rename_cmd,
            Some(format!("Renamed bank {from} to {to}")),
            false,
        )?;
        self.sync_running_autopilot_with_profile();
        Ok(res)
    }

    pub fn set_bank_color(&self, bank_name: &str, color: Option<String>) -> ShowSnapshotDto {
        let target = bank_name.trim();
        if target.is_empty() {
            return self.build_show_snapshot(None, false);
        }
        let after = color
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .map(str::to_string);
        let before = self.show_state.read().bank_colors.get(target).cloned();
        if before == after {
            return self.build_show_snapshot(None, false);
        }
        self.execute_show_command(
            ShowCommand::SetBankColor {
                bank_name: target.to_string(),
                before,
                after,
            },
            None,
            false,
        )
        .unwrap_or_else(|_| self.build_show_snapshot(None, false))
    }

    pub fn set_bank_energy_tier(
        &self,
        bank_name: &str,
        tier: Option<EnergyTier>,
    ) -> ShowSnapshotDto {
        self.set_bank_autopilot_role(bank_name, tier.map(|t| t.as_str().to_string()))
    }

    pub fn set_bank_autopilot_role(
        &self,
        bank_name: &str,
        role: Option<String>,
    ) -> ShowSnapshotDto {
        let target = bank_name.trim();
        if target.is_empty() {
            return self.build_show_snapshot(None, false);
        }
        let (before_tier, before_is_color) = {
            let show = self.show_state.read();
            (
                show.bank_energy_tiers.get(target).copied(),
                show.autopilot_color_banks.iter().any(|b| b == target),
            )
        };
        let (after_tier, after_is_color) = match role
            .as_deref()
            .map(str::trim)
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("color") => (None, true),
            Some("silence" | "low" | "medium" | "med" | "high") => (
                Some(EnergyTier::parse_lossy(
                    role.as_deref().unwrap_or("silence"),
                )),
                false,
            ),
            _ => (None, false),
        };
        if before_tier == after_tier && before_is_color == after_is_color {
            return self.build_show_snapshot(None, false);
        }
        let snap = self
            .execute_show_command(
                ShowCommand::SetBankAutoPilotRole {
                    bank_name: target.to_string(),
                    before_tier,
                    before_is_color,
                    after_tier,
                    after_is_color,
                },
                None,
                false,
            )
            .unwrap_or_else(|_| self.build_show_snapshot(None, false));
        self.sync_running_autopilot_with_profile();
        snap
    }

    pub fn set_key_binding(&self, target_id: &str, key: Option<String>) -> ShowSnapshotDto {
        let target = target_id.trim();
        if !target.is_empty() {
            let mut show = self.show_state.write();
            match key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
                Some(clean) => {
                    show.key_bindings
                        .insert(target.to_string(), clean.to_string());
                }
                None => {
                    show.key_bindings.remove(target);
                }
            }
        }
        self.build_show_snapshot(None, false)
    }

    pub fn set_group_mixer_strip(
        &self,
        group_id: &str,
        strip: Option<GroupMixerStripDef>,
    ) -> ShowSnapshotDto {
        let target = group_id.trim();
        if !target.is_empty() {
            let mut show = self.show_state.write();
            match strip {
                Some(def) => {
                    show.group_mixer_strips.insert(target.to_string(), def);
                }
                None => {
                    show.group_mixer_strips.remove(target);
                }
            }
        }
        self.build_show_snapshot(None, false)
    }
}
