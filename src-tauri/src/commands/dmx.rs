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

use crate::state::*;

#[tauri::command]
pub(crate) fn subscribe_frames(
    state: State<'_, AppState>,
    channel: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    let my_gen = state.stream_generation.fetch_add(1, Ordering::AcqRel) + 1;
    let stream_gen = Arc::clone(&state.stream_generation);
    let gate = state.credit_gate.clone();
    let mut rx = state.frame_rx.clone();
    gate.grant_credit();

    tauri::async_runtime::spawn(async move {
        while stream_gen.load(Ordering::Acquire) == my_gen {
            let Some(frame_bytes) = gate.wait_for_frame(&mut rx).await else {
                break;
            };
            if stream_gen.load(Ordering::Acquire) != my_gen {
                gate.grant_credit();
                break;
            }
            if channel.send(InvokeResponseBody::Raw(frame_bytes)).is_err() {
                gate.grant_credit();
                break;
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub(crate) fn ack_frame(state: State<'_, AppState>) {
    state.credit_gate.grant_credit();
}

#[tauri::command]
pub(crate) fn set_channel_park(
    state: State<'_, AppState>,
    universe: u16,
    channel: u16,
    value: Option<u8>,
) -> Result<(), String> {
    state
        .update_runtime(|rt| rt.set_park(universe, channel, value))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn clear_all_parked_channels(state: State<'_, AppState>, universe: Option<u16>) {
    state.update_runtime(|rt| rt.clear_parked(universe));
}

#[tauri::command]
pub(crate) fn set_blackout(state: State<'_, AppState>, active: bool) {
    state.update_runtime(|rt| rt.set_blackout(active));
}

#[tauri::command]
pub(crate) fn set_grand_master(state: State<'_, AppState>, value: f32) {
    state.update_runtime(|rt| rt.set_grand_master(value));
}

#[tauri::command]
pub(crate) fn get_engine_snapshot(state: State<'_, AppState>) -> EngineSnapshotDto {
    state.snapshot()
}

#[tauri::command]
pub(crate) fn set_network_adapter(
    state: State<'_, AppState>,
    selection: AdapterSelection,
) -> Result<EngineSnapshotDto, String> {
    {
        let mut guard = state.adapter_selection.write();
        *guard = selection.clone();
    }
    if let Some(handle) = state.engine_handle.lock().as_ref() {
        handle.set_adapter(selection)?;
    }
    let _ = state.cached_ipv4_interfaces(true);
    Ok(state.snapshot())
}

#[tauri::command]
pub(crate) fn set_output_enabled_command(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<EngineSnapshotDto, String> {
    Ok(state.set_output_enabled(enabled))
}

#[tauri::command]
pub(crate) fn configure_universe_command(
    state: State<'_, AppState>,
    config: UniverseConfig,
) -> Result<ShowSnapshotDto, String> {
    state.configure_universe(config)
}

#[tauri::command]
pub(crate) fn list_usb_dmx_devices(state: State<'_, AppState>) -> Vec<UsbDmxDeviceInfo> {
    state.list_usb_dmx_devices()
}

#[tauri::command]
pub(crate) fn set_preferred_usb_dmx_device(
    state: State<'_, AppState>,
    serial: Option<String>,
    port: Option<String>,
) -> EngineSnapshotDto {
    state.set_preferred_usb_dmx_device(serial, port)
}


#[tauri::command]
pub(crate) fn rdm_discover_command(
    state: State<'_, AppState>,
    net: Option<u8>,
    addresses: Option<Vec<u8>>,
    target_ip: Option<String>,
) -> Result<EngineSnapshotDto, String> {
    state.rdm_discover(net, addresses, target_ip)
}

#[tauri::command]
pub(crate) fn rdm_set_dmx_address_command(
    state: State<'_, AppState>,
    uid: String,
    dmx_address: u16,
) -> Result<EngineSnapshotDto, String> {
    state.rdm_set_dmx_address(&uid, dmx_address)
}

#[tauri::command]
pub(crate) fn rdm_set_personality_command(
    state: State<'_, AppState>,
    uid: String,
    personality: u8,
) -> Result<EngineSnapshotDto, String> {
    state.rdm_set_personality(&uid, personality)
}

#[tauri::command]
pub(crate) fn rdm_set_identify_command(
    state: State<'_, AppState>,
    uid: String,
    identify: bool,
) -> Result<EngineSnapshotDto, String> {
    state.rdm_set_identify(&uid, identify)
}

