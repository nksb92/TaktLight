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
    pub fn delete_user_fixture(&self, id: &str) -> Result<(), String> {
        let mut lib = self.fixture_library.write();
        lib.delete_user_fixture(id)?;
        drop(lib);
        let rev = self.fixture_library_revision.fetch_add(1, Ordering::AcqRel) + 1;
        let _ = self
            .api_events_tx
            .send(ApiEvent::fixtures_updated(rev, "fixture_deleted"));
        Ok(())
    }

    pub fn delete_user_fixture_checked(&self, id: &str, force: bool) -> Result<(), String> {
        if !force {
            let patched_count = self
                .show_state
                .read()
                .patch
                .iter()
                .filter(|f| f.profile == id)
                .count();
            if patched_count > 0 {
                return Err(format!(
                    "fixture '{id}' is currently patched {patched_count} time(s) in the active show; pass force=true to delete anyway"
                ));
            }
        }
        self.delete_user_fixture(id)
    }

    pub fn search_fixture_database(&self, query: &CatalogSearchQuery) -> CatalogSearchResult {
        let lib = self.fixture_library.read();
        search_unified_catalog(&lib, query)
    }

    pub fn get_fixture_profile(&self, id: &str) -> Result<FixtureDetail, String> {
        if let Some(detail) = self.fixture_library.read().resolve_entry(id) {
            return Ok((*detail).clone());
        }
        get_catalog_fixture_detail(id)
    }

    pub fn clone_fixture_from_database(
        &self,
        source_id: &str,
        slug_override: Option<&str>,
        new_name: Option<&str>,
    ) -> Result<FixtureDetail, String> {
        let mut raw_json = if let Some(entry) = self.fixture_library.read().resolve_entry(source_id)
        {
            entry.raw_json.clone()
        } else {
            get_catalog_fixture_json(source_id)?
        };

        let mut parsed_val: serde_json::Value = serde_json::from_str(&raw_json)
            .map_err(|e| format!("source fixture JSON is invalid: {e}"))?;
        let current_name = parsed_val
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Cloned Fixture")
            .to_string();

        if let Some(renamed) = new_name.map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(obj) = parsed_val.as_object_mut() {
                obj.insert(
                    "name".to_string(),
                    serde_json::Value::String(renamed.to_string()),
                );
                if obj.get("shortName").is_some() {
                    obj.insert(
                        "shortName".to_string(),
                        serde_json::Value::String(renamed.chars().take(24).collect()),
                    );
                }
            }
            raw_json = serde_json::to_string_pretty(&parsed_val)
                .map_err(|e| format!("failed to serialize cloned fixture: {e}"))?;
        }

        let target_name = new_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&current_name);
        let base_slug = slug_override
            .and_then(sanitize_fixture_slug)
            .or_else(|| sanitize_fixture_slug(target_name))
            .unwrap_or_else(|| "cloned_fixture".to_string());

        // Avoid accidentally overwriting an existing user fixture if no explicit slug_override was given
        let final_slug = if slug_override.is_some() {
            base_slug
        } else {
            let lib = self.fixture_library.read();
            let candidate_id = format!("user/{base_slug}.json");
            if lib.get_entry(&candidate_id).is_none()
                || source_id.starts_with("ofl/")
                || source_id.starts_with("qlcplus/")
            {
                base_slug
            } else {
                let mut n = 2usize;
                loop {
                    let next = format!("{base_slug}_{n}");
                    if lib.get_entry(&format!("user/{next}.json")).is_none() {
                        break next;
                    }
                    n += 1;
                }
            }
        };

        self.save_fixture(&final_slug, &raw_json).map_err(|issues| {
            let msgs: Vec<String> = issues.iter().map(|i| i.message.clone()).collect();
            format!("cloned fixture validation failed: {}", msgs.join("; "))
        })
    }

    pub fn import_fixture_bytes(
        &self,
        file_name: &str,
        bytes: &[u8],
        slug_override: Option<&str>,
    ) -> Result<ImportedFixtureDto, String> {
        const MAX_IMPORT_BYTES: usize = 20 * 1024 * 1024;
        if bytes.len() > MAX_IMPORT_BYTES {
            return Err("fixture import file exceeds 20 MiB safety limit".to_string());
        }
        let cand = import_fixture_file_bytes(file_name, bytes)?;
        let slug = slug_override
            .and_then(sanitize_fixture_slug)
            .unwrap_or(cand.suggested_slug);
        let detail = self.save_fixture(&slug, &cand.raw_json).map_err(|issues| {
            let msgs: Vec<String> = issues.iter().map(|i| i.message.clone()).collect();
            format!("imported fixture failed validation: {}", msgs.join("; "))
        })?;
        Ok(ImportedFixtureDto {
            detail,
            source_format: cand.source_format,
        })
    }

    pub fn import_fixture_path(
        &self,
        path: &Path,
        slug_override: Option<&str>,
    ) -> Result<ImportedFixtureDto, String> {
        let meta = std::fs::metadata(path)
            .map_err(|e| format!("could not inspect '{}': {e}", path.display()))?;
        if meta.len() > 20 * 1024 * 1024 {
            return Err("fixture import file exceeds 20 MiB safety limit".to_string());
        }
        let bytes =
            std::fs::read(path).map_err(|e| format!("could not read '{}': {e}", path.display()))?;
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("fixture.json");
        self.import_fixture_bytes(file_name, &bytes, slug_override)
    }

    pub fn parse_fixture_creator_spec(
        &self,
        id_or_json: &str,
    ) -> Result<FixtureCreatorSpec, String> {
        let trimmed = id_or_json.trim();
        if trimmed.starts_with('{') {
            return parse_ofl_json_to_creator_spec(trimmed);
        }
        let detail = self.get_fixture_profile(trimmed)?;
        parse_ofl_json_to_creator_spec(&detail.raw_json)
    }

    pub fn compile_fixture_creator_spec(spec: &FixtureCreatorSpec) -> CompiledCreatorFixture {
        compile_creator_spec(spec)
    }

    pub fn save_fixture_creator_spec(
        &self,
        slug: &str,
        spec: &FixtureCreatorSpec,
    ) -> Result<FixtureDetail, Vec<SchemaValidationIssue>> {
        let compiled = compile_creator_spec(spec);
        if !compiled.valid {
            return Err(compiled.issues);
        }
        self.save_fixture(slug, &compiled.raw_json)
    }

    pub fn validate_fixture(raw_json: &str) -> FixtureValidationResult {
        match validate_and_parse_ofl(raw_json) {
            Ok((_def, expanded_modes)) => {
                let pixel_count = expanded_modes
                    .iter()
                    .map(|m| m.cells.len() as u16)
                    .max()
                    .unwrap_or(1);
                FixtureValidationResult {
                    valid: true,
                    issues: Vec::new(),
                    expanded_modes,
                    pixel_count,
                }
            }
            Err(issues) => FixtureValidationResult {
                valid: false,
                issues,
                expanded_modes: Vec::new(),
                pixel_count: 0,
            },
        }
    }

    pub fn save_fixture(
        &self,
        slug: &str,
        raw_json: &str,
    ) -> Result<FixtureDetail, Vec<SchemaValidationIssue>> {
        let mut lib = self.fixture_library.write();
        let res = lib
            .save_user_fixture(slug, raw_json)
            .map_err(|err| match err {
                SaveFixtureError::Validation(issues) => issues,
                other => vec![SchemaValidationIssue {
                    instance_path: "/".to_string(),
                    schema_path: "".to_string(),
                    message: other.to_string(),
                }],
            });
        drop(lib);
        if res.is_ok() {
            let rev = self.fixture_library_revision.fetch_add(1, Ordering::AcqRel) + 1;
            let _ = self
                .api_events_tx
                .send(ApiEvent::fixtures_updated(rev, "fixture_saved"));
        }
        res
    }

    pub fn import_missing_fixture_json(
        &self,
        profile_id: &str,
        raw_json: &str,
    ) -> Result<ShowSnapshotDto, String> {
        let detail = {
            let mut lib = self.fixture_library.write();
            lib.import_fixture_with_id(profile_id, raw_json)
                .map_err(|e| e.to_string())?
        };
        let mut show = self.show_state.write();
        let mut candidate_patch = show.patch.clone();
        for fx in &mut candidate_patch {
            if fx.profile == detail.summary.id {
                if let Some(mode) = detail.expanded_modes.iter().find(|m| m.name == fx.mode) {
                    fx.channel_count = mode.channel_count as u16;
                }
            }
        }
        validate_patch_no_collisions(&candidate_patch).map_err(|e| e.to_string())?;
        show.patch = candidate_patch;
        let lib = self.fixture_library.read();
        let rev = self.undo_history.lock().revision();
        let compiled = compile_render_plan(rev, &show, &lib).map_err(|e| e.to_string())?;
        self.store_compiled_plan(compiled);
        drop(lib);
        drop(show);
        Ok(self.build_show_snapshot(
            Some(format!(
                "Imported missing fixture profile {}",
                detail.summary.name
            )),
            false,
        ))
    }

    pub fn remap_missing_fixture(
        &self,
        old_profile: &str,
        old_mode: &str,
        new_profile: &str,
        new_mode: &str,
    ) -> Result<ShowSnapshotDto, String> {
        let new_channel_count = {
            let lib = self.fixture_library.read();
            let detail = lib
                .resolve_entry(new_profile)
                .ok_or_else(|| format!("profile '{new_profile}' not found"))?;
            let mode = detail
                .expanded_modes
                .iter()
                .find(|m| m.name == new_mode)
                .ok_or_else(|| format!("mode '{new_mode}' not found in '{new_profile}'"))?;
            mode.channel_count as u16
        };
        let before = Box::new(self.show_state.read().clone());
        let mut after = before.clone();
        let mut remapped = 0usize;
        for fx in &mut after.patch {
            if fx.profile == old_profile && fx.mode == old_mode {
                fx.profile = new_profile.to_string();
                fx.mode = new_mode.to_string();
                fx.channel_count = new_channel_count;
                remapped += 1;
            }
        }
        if remapped == 0 {
            return Err("No patched fixtures matched the missing profile and mode".to_string());
        }
        validate_patch_no_collisions(&after.patch).map_err(|e| e.to_string())?;
        self.execute_show_command(
            ShowCommand::ReplaceShowState { before, after },
            Some(format!(
                "Remapped {remapped} fixture(s) to {new_profile} ({new_mode})"
            )),
            false,
        )
    }
}
