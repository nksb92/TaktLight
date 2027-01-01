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

use crate::commands::audio::*;
use crate::commands::show::{pop_dialog_queue_file, DebugDialogOverride};
use crate::commands::window::{parse_file_uri_to_path, validate_allowed_docs_url};
use crate::state::*;

    #[test]
    fn app_state_updates_runtime_controls_without_pushing_undo_or_recompiling_plan() {
        let state = AppState::new(false);
        let initial_plan_ptr = Arc::as_ptr(&state.plan.load());
        let initial_rev = state.undo_history.lock().revision();

        state
            .update_runtime(|rt| rt.set_park(1, 12, Some(220)))
            .unwrap();
        state.update_runtime(|rt| rt.set_blackout(true));
        state.update_runtime(|rt| rt.set_grand_master(0.75));

        assert_eq!(Arc::as_ptr(&state.plan.load()), initial_plan_ptr);
        assert_eq!(state.undo_history.lock().revision(), initial_rev);
        assert!(!state.undo_history.lock().can_undo());

        let snap = state.snapshot();
        assert!(snap.blackout);
        assert!((snap.grand_master - 0.75).abs() < 1e-6);
        assert_eq!(
            snap.parked_channels,
            vec![ParkedChannelDto {
                universe: 1,
                channel: 12,
                value: 220
            }]
        );
        assert_eq!(snap.universes.len(), 2);

        state.update_runtime(|rt| rt.clear_parked(None));
        assert!(state.snapshot().parked_channels.is_empty());
    }

    const TEST_TUBE_8SEG_JSON: &str = r#"{
  "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
  "name": "Test 8-Segment RGBW Tube",
  "shortName": "Test-8Px",
  "categories": ["Pixel Bar", "Color Changer"],
  "meta": {
    "authors": ["Test Suite"],
    "createDate": "2026-11-17",
    "lastModifyDate": "2026-11-18"
  },
  "matrix": {
    "pixelCount": [8, 1, 1],
    "pixelGroups": { "All": "all" }
  },
  "availableChannels": {
    "Master Dimmer": { "defaultValue": 0, "capability": { "type": "Intensity" } },
    "Strobe": {
      "defaultValue": 0,
      "capabilities": [
        { "dmxRange": [0, 7], "type": "ShutterStrobe", "shutterEffect": "Closed" },
        { "dmxRange": [8, 15], "type": "ShutterStrobe", "shutterEffect": "Open" },
        { "dmxRange": [16, 200], "type": "ShutterStrobe", "shutterEffect": "Strobe", "speedStart": "1Hz", "speedEnd": "20Hz" },
        { "dmxRange": [201, 255], "type": "ShutterStrobe", "shutterEffect": "Strobe", "randomTiming": true, "speedStart": "1Hz", "speedEnd": "20Hz" }
      ]
    },
    "Red": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Red" } },
    "Green": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Green" } },
    "Blue": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Blue" } },
    "White": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "White" } }
  },
  "templateChannels": {
    "Red $pixelKey": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Red" } },
    "Green $pixelKey": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Green" } },
    "Blue $pixelKey": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Blue" } },
    "White $pixelKey": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "White" } }
  },
  "modes": [
    {
      "name": "34ch Pixel Mode",
      "shortName": "34ch",
      "channels": [
        "Master Dimmer",
        "Strobe",
        {
          "insert": "matrixChannels",
          "repeatFor": "eachPixelABC",
          "channelOrder": "perPixel",
          "templateChannels": ["Red $pixelKey", "Green $pixelKey", "Blue $pixelKey", "White $pixelKey"]
        }
      ]
    },
    {
      "name": "6ch Basic Mode",
      "shortName": "6ch",
      "channels": ["Master Dimmer", "Strobe", "Red", "Green", "Blue", "White"]
    }
  ]
}"#;

    fn new_test_state_with_tube() -> AppState {
        let state = AppState::new(false);
        state
            .save_fixture("test_tube_8seg", TEST_TUBE_8SEG_JSON)
            .expect("register test 8-segment tube fixture");
        state
    }

    #[test]
    fn resolve_default_fixtures_dir_uses_writable_app_data_location() {
        let dir = resolve_default_fixtures_dir().expect("resolved fixtures dir");
        assert!(dir.is_absolute(), "fixtures dir must be absolute: {dir:?}");
        assert_eq!(dir.file_name().and_then(|s| s.to_str()), Some("fixtures"));

        let recent = resolve_default_recent_projects_file().expect("resolved recent projects file");
        assert_eq!(
            dir.parent(),
            recent.parent(),
            "fixtures and recent projects must share the same TaktLight app-data root"
        );
    }

    #[test]
    fn app_state_lists_validates_saves_and_deletes_ofl_fixtures() {
        let temp_dir = std::env::temp_dir().join(format!(
            "taktlight_tauri_ofl_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&temp_dir);

        let state = AppState::new_with_fixtures_dir(false, Some(temp_dir.clone()));
        assert!(temp_dir.join("user").exists());
        let summaries = state.fixture_library.read().list_summaries();
        assert_eq!(summaries.len(), 6);
        assert_eq!(summaries[0].id, "standard/rlcv3.json");

        let validation = AppState::validate_fixture(TEST_TUBE_8SEG_JSON);
        assert!(validation.valid);
        assert_eq!(validation.pixel_count, 8);
        assert_eq!(validation.expanded_modes[0].channel_count, 34);

        let bad_validation = AppState::validate_fixture("{\"name\": \"\"}");
        assert!(!bad_validation.valid);
        assert!(!bad_validation.issues.is_empty());

        let saved = state
            .save_fixture("my_custom_tube", TEST_TUBE_8SEG_JSON)
            .expect("valid user fixture saved");
        assert_eq!(saved.summary.id, "user/my_custom_tube.json");

        assert_eq!(state.fixture_library.read().list_summaries().len(), 7);
        state
            .fixture_library
            .write()
            .delete_user_fixture("user/my_custom_tube.json")
            .unwrap();
        assert_eq!(state.fixture_library.read().list_summaries().len(), 6);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn batch_update_fixture_grid_pos_moves_multiple_fixtures_in_single_undo_step() {
        let state = new_test_state_with_tube();
        let snap = state
            .patch_fixtures(
                "standard/generic_rgb_3ch.json",
                "3ch RGB",
                "RGB",
                2,
                1,
                1,
                false,
            )
            .expect("patch 2 RGB fixtures");
        assert_eq!(snap.show.patch.len(), 2);
        let id1 = snap.show.patch[0].id.clone();
        let id2 = snap.show.patch[1].id.clone();
        let orig_x1 = snap.show.patch[0].grid_pos.x;
        let orig_x2 = snap.show.patch[1].grid_pos.x;

        let moved = state
            .batch_update_fixture_grid_pos(vec![
                (id1.clone(), GridPos { x: 0.3, y: 0.5, rotation: 45.0, scale_x: 1.0, scale_y: 1.0 }),
                (id2.clone(), GridPos { x: 0.7, y: 0.5, rotation: 90.0, scale_x: 1.0, scale_y: 1.0 }),
            ])
            .expect("batch move");
        assert!((moved.show.patch[0].grid_pos.x - 0.3).abs() < 1e-5);
        assert!((moved.show.patch[1].grid_pos.x - 0.7).abs() < 1e-5);
        assert!((moved.show.patch[1].grid_pos.rotation - 90.0).abs() < 1e-5);

        // Single undo restores both fixtures atomically
        let undone = state.undo().expect("undo batch move");
        assert!((undone.show.patch[0].grid_pos.x - orig_x1).abs() < 1e-5);
        assert!((undone.show.patch[1].grid_pos.x - orig_x2).abs() < 1e-5);
    }

    #[test]
    fn app_state_patches_moves_undoes_and_recompiles_render_plan() {
        let state = new_test_state_with_tube();
        state.show_state.write().network_outputs.universes[1] = UniverseConfig::new(
            2,
            taktlight_engine::state::plan::ProtocolKind::Sacn {
                mode: taktlight_engine::state::plan::SacnOutputMode::Multicast,
                sacn_universe: 2,
                priority: 100,
            },
        );
        let snap = state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "Tube Left",
                1,
                1,
                505,
                true,
            )
            .unwrap();

        assert_eq!(snap.show.patch.len(), 1);
        assert_eq!(snap.compiled_cells.len(), 8);
        assert!(snap.cross_protocol_warning);
        assert_eq!(
            snap.toast.as_deref(),
            Some("Tube Left split: U1.505 to U1.512 + U2.001 to U2.026")
        );
        assert_eq!(state.plan.load().cell_count, 8);

        let undone = state.undo().unwrap();
        assert!(undone.show.patch.is_empty());
        assert_eq!(state.plan.load().cell_count, 0);

        let redone = state.redo().unwrap();
        assert_eq!(redone.show.patch.len(), 1);
        assert_eq!(state.plan.load().cell_count, 8);
    }

    #[test]
    fn app_state_manages_palettes_groups_and_live_layers() {
        use taktlight_engine::engine::evaluator::{ClockInput, Engine, QuantizerState};
        use taktlight_engine::mixer::traits::{MergeOp, SmartLayerTrait};
        use taktlight_engine::show::spatial::OrderRule;

        let state = new_test_state_with_tube();
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "Tube 1",
                1,
                1,
                1,
                true,
            )
            .unwrap();

        let color_snap = state
            .upsert_color_palette(ColorPaletteDef {
                id: "pal_white".into(),
                name: "Studio White".into(),
                hex_start: "#FFFFFF".into(),
                hex_end: "#FFFFFF".into(),
                colors: Vec::new(),
            })
            .unwrap();
        assert_eq!(color_snap.show.color_palettes.len(), 1);
        assert_eq!(state.plan.load().color_palettes.len(), 1);

        let dim_snap = state
            .upsert_dimmer_palette(DimmerPaletteDef {
                id: "dim_full".into(),
                name: "Full".into(),
                value_start: 1.0,
                value_end: 1.0,
            })
            .unwrap();
        assert_eq!(dim_snap.show.dimmer_palettes.len(), 1);

        let grp_snap = state
            .upsert_group(FixtureGroupDef {
                id: "grp_all".into(),
                name: "All Cells".into(),
                order: OrderRule::Mirror,
                targets: vec!["fx_001:0..7".into()],
            })
            .unwrap();
        assert_eq!(grp_snap.show.groups.len(), 1);
        assert_eq!(state.plan.load().groups[0].cells.len(), 8);

        let rev_before_live = state.undo_history.lock().revision();
        let plan_ptr_before_live = Arc::as_ptr(&state.plan.load());
        state.update_runtime(|rt| {
            rt.set_live_layers(vec![
                SmartControlLayer {
                    id: "live_dim".into(),
                    name: "Live Dimmer".into(),
                    enabled: true,
                    priority: 1,
                    trigger_order: 1,
                    alpha: 1.0,
                    target: "grp_all".into(),
                    order_override: None,
                    trait_spec: SmartLayerTrait::Dimmer {
                        op: MergeOp::Htp,
                        palette_ref: Some("dim_full".into()),
                        value_start: 0.0,
                        value_end: 0.0,
                    },
                },
                SmartControlLayer {
                    id: "live_col".into(),
                    name: "Live Color".into(),
                    enabled: true,
                    priority: 1,
                    trigger_order: 2,
                    alpha: 1.0,
                    target: "grp_all".into(),
                    order_override: None,
                    trait_spec: SmartLayerTrait::Color {
                        op: MergeOp::Ltp,
                        palette_ref: Some("pal_white".into()),
                        hex_start: "#000000".into(),
                        hex_end: "#000000".into(),
                    },
                },
            ])
        });
        assert_eq!(state.undo_history.lock().revision(), rev_before_live);
        assert_eq!(Arc::as_ptr(&state.plan.load()), plan_ptr_before_live);
        assert_eq!(state.snapshot().live_layers.len(), 2);

        let plan = state.plan.load();
        let rt = state.runtime.load();
        let mut q = QuantizerState::default();
        let frame = Engine::evaluate_frame(
            &plan,
            &ClockInput {
                t_sec: 0.0,
                frame_index: 0,
            },
            &rt,
            &mut q,
        );
        // Master Dimmer untouched fallback = 255, Cell 1 White = 255
        assert_eq!(frame.universes[0].dmx[0], 255);
        assert_eq!(frame.universes[0].dmx[5], 255);

        let deleted = state.delete_color_palette("pal_white").unwrap();
        assert!(deleted.show.color_palettes.is_empty());
        let undone_del = state.undo().unwrap();
        assert_eq!(undone_del.show.color_palettes.len(), 1);
    }

    #[test]
    fn app_state_triggers_scenes_with_bank_exclusivity_and_tap_tempo() {
        use taktlight_engine::show::spatial::OrderRule;
        use taktlight_engine::show::xml::FxElementDef;

        let state = new_test_state_with_tube();
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "Tube FX",
                1,
                1,
                1,
                true,
            )
            .unwrap();
        state
            .upsert_group(FixtureGroupDef {
                id: "grp_fx".into(),
                name: "FX Group".into(),
                order: OrderRule::CenterOut,
                targets: vec!["fx_001:0..7".into()],
            })
            .unwrap();
        state
            .upsert_fx_block(FxBlockDef {
                id: "blk_wave".into(),
                name: "Wave".into(),
                target_group: Some("grp_fx".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::Curve1D {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    waveform: "sine".into(),
                    amplitude: 1.0,
                    offset: 0.0,
                    rate_beats: Some(2.0),
                    speed_hz: None,
                    rate_cycles: None,
                    phase_deg: 0.0,
                    phase_spread_deg: 360.0,
                    duty: None,
                    grayscale: false,
                    color_width: 1.0,
                    gradient: 1.0,
                    angle_deg: 0.0,
                    fx_kind_tag: None,
                    inline_colors: Vec::new(),
                    value_stops: Vec::new(),
                    palette_ref: None,
                    order: None,
                }],
            })
            .unwrap();

        state
            .upsert_scene(SceneDef {
                id: "sc_1".into(),
                name: "Scene 1".into(),
                bank: Some("main".into()),
                target_group: None,
                priority: 10,
                fade_in_sec: 0.0,
                fade_out_sec: 1.0,
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec!["blk_wave".into()],
                timeline_ref: None,
                flash_mode: false,
            })
            .unwrap();
        state
            .upsert_scene(SceneDef {
                id: "sc_2".into(),
                name: "Scene 2".into(),
                bank: Some("main".into()),
                target_group: None,
                priority: 10,
                fade_in_sec: 0.0,
                fade_out_sec: 1.0,
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec!["blk_wave".into()],
                timeline_ref: None,
                flash_mode: false,
            })
            .unwrap();

        let s1 = state.trigger_scene("sc_1", Some(1.0)).unwrap();
        assert_eq!(s1.active_scenes.len(), 1);

        let s2 = state.trigger_scene("sc_2", Some(2.0)).unwrap();
        assert_eq!(s2.active_scenes.len(), 2);
        let releasing_1 = s2.active_scenes.iter().find(|s| s.scene_id == "sc_1").unwrap();
        assert_eq!(releasing_1.release_t_sec, Some(2.0));

        state.tap_tempo(Some(5.0));
        let tapped = state.tap_tempo(Some(5.5));
        assert!((tapped.live_bpm - 120.0).abs() < 1e-3);
        let set_bpm_snap = state.set_live_bpm(140.0, Some(6.0));
        assert!((set_bpm_snap.live_bpm - 140.0).abs() < 1e-3);

        let rel_all = state.release_all_scenes(Some(7.0));
        assert!(rel_all.active_scenes.iter().all(|s| s.release_t_sec.is_some()));
    }

    #[test]
    fn app_state_manages_timelines_transport_and_audio_analysis() {
        use taktlight_engine::show::xml::{ClipDef, FxElementDef, TempoPointDef, TrackDef};

        let state = AppState::new(false);
        state
            .upsert_timeline(
                TimelineDef {
                    id: "tl_test".into(),
                    name: "Test Show".into(),
                    duration_sec: 16.0,
                    grid_offset_sec: 0.12,
                    tempo_map: vec![TempoPointDef {
                        at_sec: 0.0,
                        bpm: 128.0,
                    }],
                    audio_track: None,
                    loop_timeline: false,
                    tracks: vec![TrackDef {
                        id: "trk_1".into(),
                        name: "Track 1".into(),
                        target_group: Some("all".into()),
                        clips: vec![ClipDef {
                            ref_block: None,
                            start_sec: 0.5,
                            duration_sec: 4.0,
                            fade_in_sec: 0.25,
                            fade_out_sec: 0.25,
                            inline_fx: vec![FxElementDef::StaticTrait {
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
                            }],
                            ..Default::default()
                        }],
                        ..Default::default()
                    }],
                    ..Default::default()
                },
                None,
            )
            .unwrap();

        let snap = state.set_timeline_transport(Some("tl_test".into()), true, Some(1.0), Some(10.0));
        assert_eq!(snap.active_timeline_id.as_deref(), Some("tl_test"));
        assert!(snap.timeline_playing);

        let lat = state.set_latency_offset_ms(-12.5);
        assert!((lat.latency_offset_ms - (-12.5)).abs() < 1e-6);

        let a1 = state
            .analyze_audio(None, Some(128.0), Some(8.0), 0.65)
            .unwrap();
        assert!((a1.estimated_bpm - 128.0).abs() <= 1.5);
        let a2 = state
            .analyze_audio(None, Some(128.0), Some(8.0), 0.65)
            .unwrap();
        assert_eq!(a1, a2);
        assert_eq!(state.audio_cache.lock().cache_hits, 1);

        let pcm: Vec<f32> = taktlight_engine::audio::generate_synthetic_sectioned_track_chunks(
            44_100,
            128.0,
            &[(4.0, 0.2, false), (4.0, 1.0, true)],
        )
        .into_iter()
        .flatten()
        .collect();
        let te1 = state.analyze_track_energy(pcm.clone(), 44_100, 0.65).unwrap();
        let te2 = state.analyze_track_energy(pcm, 44_100, 0.65).unwrap();
        assert_eq!(te1, te2);
        assert_eq!(state.audio_cache.lock().track_energy_cache_hits, 1);

        state.undo().unwrap();
        assert!(state.show_state.read().timelines.is_empty());
    }

    #[test]
    fn seed_default_studio_show_populates_single_bank_and_scene() {
        let state = AppState::new(false);
        assert!(!state.snapshot().output_enabled);
        state.seed_default_studio_show();
        let snap = state.build_show_snapshot(None, false);
        assert_eq!(snap.show.scenes.len(), 1);
        assert_eq!(snap.show.scenes[0].name, "New Scene");
        assert_eq!(snap.show.scenes[0].bank.as_deref(), Some("Bank 1"));
        assert_eq!(snap.show.scenes[0].fade_in_sec, 0.0);
        assert_eq!(snap.show.scenes[0].fade_out_sec, 0.0);
        assert!(snap.show.scenes[0].block_refs.is_empty());
        assert!(snap.show.fx_library.is_empty());
        assert_eq!(snap.show.color_palettes.len(), 12);
        assert!(!snap.can_undo);
    }

    #[test]
    fn file_uri_to_path_decodes_escapes_and_rejects_foreign_schemes() {
        assert_eq!(
            file_uri_to_path("file:///home/u/My%20Music/a%C3%A9.mp3").unwrap(),
            PathBuf::from("/home/u/My Music/aé.mp3")
        );
        assert_eq!(
            file_uri_to_path("file://localhost/tmp/x.wav\r\n").unwrap(),
            PathBuf::from("/tmp/x.wav")
        );
        assert!(file_uri_to_path("http://example.com/a.mp3").is_err());
        assert!(file_uri_to_path("file://otherhost/a.mp3").is_err());
        assert!(file_uri_to_path("file:///a%ZZ.mp3").is_err());
        assert!(resolve_audio_file_uri_command("file:///definitely/missing.mp3".into()).is_err());
    }

    #[test]
    fn audio_file_check_and_folder_relink_commands_resolve_and_report_missing() {
        let dir = std::env::temp_dir().join(format!(
            "taktlight_audio_cmd_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let sub = dir.join("stems");
        std::fs::create_dir_all(&sub).unwrap();
        let track_path = sub.join("Intro.WAV");
        std::fs::write(&track_path, b"RIFFtestbytes").unwrap();

        // Direct read succeeds for existing file and fails for missing file
        let ok = read_audio_file_bytes_command(track_path.to_string_lossy().to_string()).unwrap();
        assert_eq!(ok.file_name, "Intro.WAV");
        assert_eq!(ok.bytes, b"RIFFtestbytes");
        assert!(!ok.resolved_path.starts_with(r"\\?\"));
        assert!(read_audio_file_bytes_command(
            dir.join("does_not_exist.wav").to_string_lossy().to_string()
        )
        .is_err());

        // Folder scan matches case-insensitively across nested subfolders
        let matches = resolve_audio_in_folder_command(
            dir.to_string_lossy().to_string(),
            vec![
                "C:\\Old\\intro.wav".to_string(),
                "C:\\Old\\missing.mp3".to_string(),
            ],
        )
        .unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].requested, "C:\\Old\\intro.wav");
        assert_eq!(matches[0].file_name, "Intro.WAV");
        assert!(!matches[0].resolved_path.starts_with(r"\\?\"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn app_state_xml_export_import_roundtrip_and_malformed_rejection() {
        let state = new_test_state_with_tube();
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "Tube XML",
                1,
                1,
                1,
                true,
            )
            .unwrap();
        let xml = serialize_show_xml(&state.show_state.read()).expect("export XML");
        assert!(xml.contains("Tube XML"));

        let fresh = new_test_state_with_tube();
        let imported = fresh.import_show_xml(&xml).expect("import exported XML");
        assert_eq!(imported.show.patch.len(), 1);
        assert_eq!(imported.show.patch[0].name, "Tube XML");
        assert_eq!(fresh.plan.load().cell_count, 8);

        assert!(fresh.import_show_xml("<TaktLightShow><broken").is_err());
        assert!(fresh.import_show_xml("<WrongRoot />").is_err());
    }

    #[test]
    fn app_state_resolves_splits_configures_universes_manages_bank_colors_and_deletions() {
        use taktlight_engine::state::plan::{ProtocolKind, SacnOutputMode};

        let state = new_test_state_with_tube();
        state.seed_default_studio_show();

        // Patch a split fixture straddling U1.505 -> U2 and resolve splits
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "SplitTube",
                1,
                1,
                505,
                true,
            )
            .unwrap();
        let resolved = state.resolve_split_fixtures().unwrap();
        assert!(resolved
            .show
            .patch
            .iter()
            .all(|f| f.address + f.channel_count - 1 <= 512));

        // Configure universe 2 as sACN
        let u2 = UniverseConfig::new(
            2,
            ProtocolKind::Sacn {
                mode: SacnOutputMode::Multicast,
                sacn_universe: 2,
                priority: 120,
            },
        );
        let cfg_snap = state.configure_universe(u2).unwrap();
        assert!(matches!(
            cfg_snap.show.network_outputs.universes.iter().find(|u| u.id == 2).unwrap().protocol,
            ProtocolKind::Sacn { priority: 120, .. }
        ));

        // Bank color set & clear
        let colored = state.set_bank_color("Bank 1", Some("#FF5500".into()));
        assert_eq!(
            colored.show.bank_colors.get("Bank 1").map(|s| s.as_str()),
            Some("#FF5500")
        );
        let cleared = state.set_bank_color("Bank 1", None);
        assert!(!cleared.show.bank_colors.contains_key("Bank 1"));

        // Delete scene, fx_block, palette, group, and timeline cleanly
        let first_scene_id = state.show_state.read().scenes[0].id.clone();
        state.delete_scene(&first_scene_id).unwrap();
        assert!(state.show_state.read().scenes.is_empty());
        state.undo().unwrap();
        assert_eq!(state.show_state.read().scenes.len(), 1);

        let first_cp_id = state.show_state.read().color_palettes[0].id.clone();
        state.delete_color_palette(&first_cp_id).unwrap();
        state.undo().unwrap();

        state
            .upsert_group(FixtureGroupDef {
                id: "grp_del".into(),
                name: "Temp".into(),
                order: taktlight_engine::show::spatial::OrderRule::Linear,
                targets: vec![],
            })
            .unwrap();
        state.delete_group("grp_del").unwrap();
        assert!(state.show_state.read().groups.is_empty());

        state
            .upsert_fx_block(FxBlockDef {
                id: "blk_del".into(),
                name: "Temp".into(),
                target_group: Some("all".into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![],
            })
            .unwrap();
        state.delete_fx_block("blk_del").unwrap();
        assert!(state.show_state.read().fx_library.is_empty());

        state
            .upsert_timeline(
                TimelineDef {
                    id: "tl_del".into(),
                    name: "Temp TL".into(),
                    duration_sec: 8.0,
                    grid_offset_sec: 0.0,
                    tempo_map: vec![],
                    audio_track: None,
                    loop_timeline: false,
                    tracks: vec![],
                    ..Default::default()
                },
                None,
            )
            .unwrap();
        state.delete_timeline("tl_del").unwrap();
        assert!(state.show_state.read().timelines.is_empty());
    }

    #[test]
    fn new_project_and_recent_projects_manage_lifecycle_and_dedup() {
        let dir = std::env::temp_dir().join(format!(
            "taktlight_project_lifecycle_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let state = new_test_state_with_tube();
        *state.recent_projects_file.lock() = Some(dir.join("recent.txt"));
        state.seed_default_studio_show();
        state
            .patch_fixtures(
                "user/test_tube_8seg.json",
                "34ch Pixel Mode",
                "LifecycleTube",
                1,
                1,
                1,
                true,
            )
            .unwrap();

        let p1 = dir.join("alpha.takt.xml");
        let p2 = dir.join("beta.takt.xml");
        let xml = serialize_show_xml(&state.show_state.read()).unwrap();
        std::fs::write(&p1, &xml).unwrap();
        std::fs::write(&p2, &xml).unwrap();

        // Open p1 then p2 then p1 again -> deduplicated, p1 first
        state.open_project_path(&p1).unwrap();
        state.open_project_path(&p2).unwrap();
        state.open_project_path(&p1).unwrap();

        let recent = state.get_recent_projects();
        assert_eq!(recent.len(), 2);
        assert_eq!(recent[0], p1.to_string_lossy().to_string());
        assert_eq!(recent[1], p2.to_string_lossy().to_string());

        // Missing path returns a clear error
        assert!(state.open_project_path(&dir.join("does_not_exist.takt.xml")).is_err());

        // new_project resets patch, undo, current_project_path, and keeps 1 default scene
        let reset_snap = state.new_project();
        assert!(reset_snap.show.patch.is_empty());
        assert_eq!(reset_snap.show.scenes.len(), 1);
        assert!(!reset_snap.can_undo);
        assert!(state.current_project_path.lock().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn autosave_audio_clock_locate_and_bindings_persist_cleanly() {
        let dir = std::env::temp_dir().join(format!(
            "taktlight_enhancements_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let state = AppState::new(false);
        state.seed_default_studio_show();
        let show_path = dir.join("live.takt.xml");
        let initial_xml = serialize_show_xml(&state.show_state.read()).unwrap();
        std::fs::write(&show_path, &initial_xml).unwrap();
        *state.current_project_path.lock() = Some(show_path.clone());

        // Key bindings & group mixer strips round-trip through XML
        state.set_key_binding("sc_new_1", Some("F1".into()));
        state.set_group_mixer_strip(
            "all",
            Some(GroupMixerStripDef {
                dimmer: 0.75,
                hue_shift_deg: 30.0,
                saturation: 1.2,
                strobe_enabled: false,
                strobe_hz: 8.0,
                mode: "normal".into(),
            }),
        );
        let xml = serialize_show_xml(&state.show_state.read()).unwrap();
        let roundtrip = deserialize_show_xml(&xml).unwrap();
        assert_eq!(roundtrip.key_bindings.get("sc_new_1").map(String::as_str), Some("F1"));
        assert!((roundtrip.group_mixer_strips["all"].dimmer - 0.75).abs() < 1e-5);

        // Autosave triggers silently after 20 dirty revisions (must NOT show recovery banner mid-session!)
        let mut last_snap = None;
        for i in 0..20 {
            last_snap = Some(
                state
                    .upsert_dimmer_palette(DimmerPaletteDef {
                        id: format!("dim_auto_{i}"),
                        name: format!("Auto {i}"),
                        value_start: 0.5,
                        value_end: 0.5,
                    })
                    .unwrap(),
            );
        }
        assert!(
            !last_snap.unwrap().has_autosave_recovery,
            "mid-session autosave must not trigger recovery banner while actively editing"
        );
        // On reopen / restart, recovery IS detected and restores unsaved changes
        let reopened = state.open_project_path(&show_path).unwrap();
        assert!(reopened.has_autosave_recovery);
        assert!(state.has_autosave_recovery());
        let recovered = state.recover_autosave().unwrap();
        assert!(!recovered.has_autosave_recovery);
        assert!(recovered
            .show
            .dimmer_palettes
            .iter()
            .any(|p| p.id == "dim_auto_19"));

        // Disabling autosave prevents writing sidecars
        assert!(!state.set_autosave_enabled(false));
        for i in 0..25 {
            let _ = state.upsert_dimmer_palette(DimmerPaletteDef {
                id: format!("dim_off_{i}"),
                name: format!("Off {i}"),
                value_start: 0.4,
                value_end: 0.4,
            });
        }
        assert!(!AutosaveManager::autosave_path(&show_path).exists());
        assert!(state.set_autosave_enabled(true));

        // Locate / Identify sets runtime field and surfaces in EngineSnapshotDto
        let loc_snap = state.set_identified_fixture(Some("fx_001".into()));
        assert_eq!(loc_snap.identified_fixture_id.as_deref(), Some("fx_001"));
        let clear_snap = state.set_identified_fixture(None);
        assert!(clear_snap.identified_fixture_id.is_none());

        // Audio clock publishes and clears snapshots
        state.publish_audio_clock_snapshot(Some(48_000), Some(48_000), Some(20.0), true);
        assert!(state.audio_clock.latest_snapshot().is_some());
        state.publish_audio_clock_snapshot(None, None, None, false);
        assert!(state.audio_clock.latest_snapshot().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn embedded_fixtures_roundtrip_and_missing_fixture_recovery() {
        let custom_json = r#"{
          "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
          "name": "Portable RGB Bar",
          "shortName": "PortBar",
          "categories": ["Color Changer"],
          "meta": { "authors": ["AGE"], "createDate": "2026-11-29", "lastModifyDate": "2026-11-29" },
          "availableChannels": {
            "Red": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Red" } },
            "Green": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Green" } },
            "Blue": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Blue" } }
          },
          "modes": [
            { "name": "3ch RGB", "shortName": "3ch", "channels": ["Red", "Green", "Blue"] }
          ]
        }"#;

        // 1. Export show with embedded custom fixture -> fresh AppState auto-restores it
        let src = AppState::new_with_fixtures_dir(false, None);
        let saved = src.save_fixture("portable_bar", custom_json).unwrap();
        assert_eq!(saved.summary.id, "user/portable_bar.json");
        src.patch_fixtures("user/portable_bar.json", "3ch RGB", "Bar", 1, 1, 1, true)
            .unwrap();
        let exported_xml = src.export_show_xml_with_embedded().unwrap();
        assert!(exported_xml.contains("<EmbeddedFixtures>"));
        assert!(exported_xml.contains("user/portable_bar.json"));

        let dst = AppState::new_with_fixtures_dir(false, None);
        assert!(dst.fixture_library.read().get_entry("user/portable_bar.json").is_none());
        let imported = dst.import_show_xml(&exported_xml).unwrap();
        assert!(imported.missing_fixtures.is_empty());
        assert!(dst.fixture_library.read().get_entry("user/portable_bar.json").is_some());
        assert_eq!(imported.compiled_cells.len(), 1);

        // 2. Legacy XML without <EmbeddedFixtures> loads cleanly and reports missing_fixtures
        let legacy_xml = serialize_show_xml(&src.show_state.read()).unwrap();
        assert!(!legacy_xml.contains("<EmbeddedFixtures>"));
        let dst2 = AppState::new_with_fixtures_dir(false, None);
        let snap_missing = dst2.import_show_xml(&legacy_xml).unwrap();
        assert_eq!(snap_missing.missing_fixtures.len(), 1);
        assert_eq!(snap_missing.missing_fixtures[0].profile, "user/portable_bar.json");
        assert_eq!(snap_missing.missing_fixtures[0].reason, "missing_profile");

        // 3. Recovery via remap to standard/rlcv3.json clears missing_fixtures and compiles cells
        let remapped = dst2
            .remap_missing_fixture(
                "user/portable_bar.json",
                "3ch RGB",
                "standard/rlcv3.json",
                "1 Segment (RGB Only)",
            )
            .unwrap();
        assert!(remapped.missing_fixtures.is_empty());
        assert_eq!(remapped.show.patch[0].profile, "standard/rlcv3.json");
        assert_eq!(remapped.compiled_cells.len(), 1);
    }

    #[test]
    fn drop2_live_control_sync_tap_speed_master_midi_learn_and_sync_clock() {
        let state = AppState::new_with_fixtures_dir(false, None);
        let initial_rev = state.plan.load().revision;

        // 1. Switchable Sync Tap preserves BPM while re-zeroing beat phase
        state.set_live_bpm(128.0, Some(0.0));
        let mode_snap = state.set_tap_sync_mode(TapSyncMode::SyncTap);
        assert_eq!(mode_snap.tap_sync_mode, TapSyncMode::SyncTap);
        let synced = state.tap_tempo(Some(0.6));
        assert!((synced.live_bpm - 128.0).abs() < 1e-4);

        // 2. Speed Master multipliers and Freeze do not recompile RenderPlan
        let s2x = state.set_speed_multiplier(2.0, Some(1.0));
        assert!((s2x.speed_multiplier - 2.0).abs() < 1e-6);
        assert!(!s2x.speed_frozen);
        let sfrz = state.set_speed_frozen(true, Some(1.5));
        assert!(sfrz.speed_frozen);
        assert_eq!(state.plan.load().revision, initial_rev);

        // 3. MIDI Learn captures incoming CC and binds to Grand Master, then dispatches live
        state.set_midi_learn_target(Some(MidiTarget::GrandMaster));
        let learned_snap = state.process_midi_event(
            MidiEvent::ControlChange {
                channel: 0,
                controller: 7,
                value: 100,
            },
            Some(2.0),
        );
        assert!(!learned_snap.midi_status.learn_active);
        assert_eq!(state.show_state.read().midi_mappings.len(), 1);

        let driven = state.process_midi_event(
            MidiEvent::ControlChange {
                channel: 0,
                controller: 7,
                value: 64,
            },
            Some(2.1),
        );
        assert!((driven.grand_master - (64.0 / 127.0)).abs() < 1e-3);

        // 4. External MIDI Clock locks BPM from 24 PPQN pulses
        state
            .set_external_sync_source(ExternalSyncSource::MidiClock)
            .unwrap();
        state.process_midi_event(MidiEvent::ClockStart, Some(10.0));
        let dt = 1.0 / 56.0; // 140 BPM = 140/60 * 24 = 56 pulses/sec
        let mut last = state.snapshot();
        for i in 0..26 {
            last = state.process_midi_event(MidiEvent::ClockTick, Some(10.0 + (i as f64) * dt));
        }
        assert!((last.live_bpm - 140.0).abs() < 1.0);
        assert_eq!(last.external_sync.source, ExternalSyncSource::MidiClock);
    }

    #[test]
    fn zero_config_procedural_autopilot_bank_undo_io_restore_and_project_reset() {
        let state = AppState::new_with_fixtures_dir(false, None);

        // 1. Patch one RGB fixture with zero user scenes & trigger procedural Auto-Pilot
        state
            .patch_fixtures(
                "standard/rlcv3.json",
                "1 Segment (RGB Only)",
                "Wash",
                1,
                1,
                1,
                true,
            )
            .unwrap();
        let snap_ap = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: Some(EnergyTier::High),
                    resume_if_paused: true,
                },
                Some(1.0),
            )
            .unwrap();
        assert!(snap_ap.autopilot_status.enabled);
        assert!(snap_ap.autopilot_status.current_scene_id.is_some());
        // Compiled RenderPlan receives internal `__auto_*` fallback without polluting ShowState
        assert!(state
            .show_state
            .read()
            .scenes
            .iter()
            .all(|s| !s.id.starts_with("__auto_")));

        let plan = state.plan.load();
        let rt = state.runtime.load();
        let mut qs = taktlight_engine::engine::evaluator::QuantizerState::default();
        let frame = taktlight_engine::engine::evaluator::Engine::evaluate_frame(
            &plan,
            &taktlight_engine::engine::evaluator::ClockInput {
                t_sec: 1.5,
                frame_index: 1,
            },
            &rt,
            &mut qs,
        );
        let sum_dmx: u32 = frame.universes[0].dmx.iter().take(6).map(|&b| b as u32).sum();
        assert!(sum_dmx > 0, "procedural Auto-Pilot must output non-zero DMX on patched fixtures");

        // 2. Bank role and bank color edits flow through UndoHistory (dirty/revision/undo/redo)
        let before_rev = state.undo_history.lock().revision();
        let after_role = state.set_bank_autopilot_role("Bank 1", Some("high".into()));
        assert_eq!(
            after_role.show.bank_energy_tiers.get("Bank 1").copied(),
            Some(EnergyTier::High)
        );
        assert!(after_role.revision > before_rev);
        assert!(after_role.can_undo);

        let after_color = state.set_bank_color("Bank 1", Some("#FF5500".into()));
        assert_eq!(
            after_color.show.bank_colors.get("Bank 1").map(String::as_str),
            Some("#FF5500")
        );

        let undone_color = state.undo().unwrap();
        assert!(!undone_color.show.bank_colors.contains_key("Bank 1"));
        let undone_role = state.undo().unwrap();
        assert!(!undone_role.show.bank_energy_tiers.contains_key("Bank 1"));
        let redone_role = state.redo().unwrap();
        assert_eq!(
            redone_role.show.bank_energy_tiers.get("Bank 1").copied(),
            Some(EnergyTier::High)
        );

        // 3. LocalLiveIoConfig round-trip & restore into LiveAudioCapture (including audio trims)
        let tmp_dir = std::env::temp_dir().join("taktlight_live_io_test");
        let _ = std::fs::create_dir_all(&tmp_dir);
        let io_path = tmp_dir.join("live_io.json");
        let saved_io = crate::live_io::LocalLiveIoConfig {
            audio_device_name: Some("Focusrite USB".into()),
            audio_loopback: true,
            audio_auto_gain: false,
            audio_gain: 1.75,
            audio_sensitivity: 0.42,
            audio_reaction_speed: 0.80,
            audio_beat_sync_enabled: true,
            ..Default::default()
        };
        crate::live_io::save_local_live_io_config(&io_path, &saved_io);
        let loaded_io = crate::live_io::load_local_live_io_config(&io_path);
        assert_eq!(loaded_io.audio_device_name.as_deref(), Some("Focusrite USB"));
        assert!(loaded_io.audio_loopback);
        assert!(!loaded_io.audio_auto_gain);
        assert!((loaded_io.audio_gain - 1.75).abs() < 1e-5);
        assert!((loaded_io.audio_sensitivity - 0.42).abs() < 1e-5);
        assert!((loaded_io.audio_reaction_speed - 0.80).abs() < 1e-5);
        assert!(loaded_io.audio_beat_sync_enabled);
        {
            let cap = state.live_audio_capture.lock();
            cap.update_config_only(LiveAudioConfig {
                device_name: loaded_io.audio_device_name.clone(),
                loopback: loaded_io.audio_loopback,
                auto_gain: loaded_io.audio_auto_gain,
                gain: loaded_io.audio_gain,
                sensitivity: loaded_io.audio_sensitivity,
                reaction_speed: loaded_io.audio_reaction_speed,
                beat_sync_enabled: loaded_io.audio_beat_sync_enabled,
                ..LiveAudioConfig::default()
            });
            let restored = cap.config();
            assert_eq!(restored.device_name.as_deref(), Some("Focusrite USB"));
            assert!(restored.loopback);
            assert!(!restored.auto_gain);
            assert!((restored.gain - 1.75).abs() < 1e-5);
            assert!((restored.sensitivity - 0.42).abs() < 1e-5);
            assert!((restored.reaction_speed - 0.80).abs() < 1e-5);
            assert!(restored.beat_sync_enabled);
        }
        let _ = std::fs::remove_dir_all(&tmp_dir);

        // Re-seed auto_gain=true cleanly before testing one-click activation
        state.live_audio_capture.lock().update_config_only(LiveAudioConfig::default());

        // 4. One-click enable without forced_tier auto-enables live audio + beat sync + auto_gain
        let one_click = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: None,
                    resume_if_paused: true,
                },
                Some(2.0),
            )
            .unwrap();
        assert!(one_click.autopilot_status.enabled);
        assert!(one_click.live_audio_config.enabled);
        assert!(one_click.live_audio_config.beat_sync_enabled);
        assert!(one_click.live_audio_config.auto_gain);

        // 4b. Turning Auto-Pilot off, disabling Beat Sync while live audio stays on, then
        // re-enabling Auto-Pilot automatically re-enables Beat Sync without manual toggle.
        let _ = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: false,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: None,
                    resume_if_paused: true,
                },
                Some(2.2),
            )
            .unwrap();
        let mut no_sync_cfg = state.live_audio_capture.lock().config();
        no_sync_cfg.beat_sync_enabled = false;
        if state.live_audio_capture.lock().active_device().is_some() {
            let _ = state.configure_live_audio(no_sync_cfg);
        } else {
            state.live_audio_capture.lock().update_config_only(no_sync_cfg);
        }
        assert!(!state.live_audio_capture.lock().config().beat_sync_enabled);

        let re_enabled = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: None,
                    resume_if_paused: true,
                },
                Some(2.4),
            )
            .unwrap();
        assert!(re_enabled.live_audio_config.beat_sync_enabled);

        // Respect explicit manual Beat Sync OFF while Auto-Pilot is already active (e.g. Lock Tier)
        let mut manual_off = state.live_audio_capture.lock().config();
        manual_off.beat_sync_enabled = false;
        if state.live_audio_capture.lock().active_device().is_some() {
            let _ = state.configure_live_audio(manual_off);
        } else {
            state.live_audio_capture.lock().update_config_only(manual_off);
        }
        let locked_snap = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: true,
                    forced_tier: None,
                    resume_if_paused: false,
                },
                Some(2.6),
            )
            .unwrap();
        assert!(!locked_snap.live_audio_config.beat_sync_enabled);

        // Stop any hardware audio stream opened on test machine before finishing
        state.live_audio_capture.lock().stop();

        // 5. new_project and import_show_xml cleanly reset active Auto-Pilot state
        let reset_snap = state.new_project();
        assert!(reset_snap.show.scenes.iter().any(|s| s.id == "sc_new_1"));
        assert!(!state.autopilot.lock().is_enabled());
        assert!(state.snapshot().autopilot_status.current_scene_id.is_none());

        state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: Some(EnergyTier::Medium),
                    resume_if_paused: true,
                },
                Some(3.0),
            )
            .unwrap();
        assert!(state.autopilot.lock().is_enabled());
        let empty_xml = taktlight_engine::show::xml::serialize_show_xml(&ShowState::default()).unwrap();
        let _ = state.import_show_xml(&empty_xml).unwrap();
        assert!(!state.autopilot.lock().is_enabled());
        assert!(state.snapshot().autopilot_status.current_scene_id.is_none());

        // 6. EnergyTierRuleDef JSON serializes None modifiers as explicit null, and
        // upsert_energy_profile persists rotation + tier modifiers across XML export/import.
        let mut prof = EnergyProfileDef::new_default("ep_custom", "Club Save");
        prof.high.effect_rotate_beats = 48.0;
        prof.high.color_rotate_beats = 96.0;
        prof.high.speed_multiplier = Some(2.0);
        prof.high.transition_fade_sec = Some(0.5);
        prof.high.kick_flash_enabled = Some(true);
        prof.high.kick_flash_divider = 8;
        prof.high.dimmer_ceiling = Some(0.75);
        let json_val = serde_json::to_value(&prof).unwrap();
        assert!(json_val["medium"]["speed_multiplier"].is_null());
        assert!(json_val["medium"]["dimmer_ceiling"].is_null());

        let saved_snap = state.upsert_energy_profile(prof).unwrap();
        assert_eq!(saved_snap.show.energy_profiles.len(), 1);
        let xml_saved = state.export_show_xml_with_embedded().unwrap();
        let dst = AppState::new_with_fixtures_dir(false, None);
        let reimported = dst.import_show_xml(&xml_saved).unwrap();
        let round_prof = &reimported.show.energy_profiles[0];
        assert!((round_prof.high.effect_rotate_beats - 48.0).abs() < 1e-4);
        assert!((round_prof.high.color_rotate_beats - 96.0).abs() < 1e-4);
        assert_eq!(round_prof.high.speed_multiplier, Some(2.0));
        assert_eq!(round_prof.high.transition_fade_sec, Some(0.5));
        assert_eq!(round_prof.high.kick_flash_enabled, Some(true));
        assert_eq!(round_prof.high.kick_flash_divider, 8);
        assert_eq!(round_prof.high.dimmer_ceiling, Some(0.75));
    }

    #[test]
    fn audit_regressions_midi_cache_autopilot_overrides_release_all_and_arttimecode() {
        let state = AppState::new_with_fixtures_dir(false, None);
        state.seed_default_studio_show();

        // 1. Hardware MIDI Learn path updates show_state, undo_history, and midi_bindings_cache
        state.set_midi_learn_target(Some(MidiTarget::Blackout));
        let learn_snap = state.process_midi_event(
            MidiEvent::NoteOn {
                channel: 0,
                note: 48,
                velocity: 127,
            },
            Some(0.5),
        );
        assert!(!learn_snap.midi_status.learn_active);
        assert_eq!(state.midi_bindings_cache.load().len(), 1);
        assert_eq!(state.show_state.read().midi_mappings.len(), 1);

        // Export XML with <MidiMappings>, import into a fresh AppState -> cache is immediately hydrated
        let xml_with_midi = state.export_show_xml_with_embedded().unwrap();
        let state2 = AppState::new_with_fixtures_dir(false, None);
        let _ = state2.import_show_xml(&xml_with_midi).unwrap();
        assert_eq!(
            state2.midi_bindings_cache.load().len(),
            1,
            "import_show_xml must hydrate midi_bindings_cache"
        );
        // Undo & Redo keep midi_bindings_cache synchronized
        let _ = state.undo().unwrap();
        assert_eq!(state.midi_bindings_cache.load().len(), 0);
        let _ = state.redo().unwrap();
        assert_eq!(state.midi_bindings_cache.load().len(), 1);
        // new_project clears midi_bindings_cache
        let _ = state.new_project();
        assert_eq!(state.midi_bindings_cache.load().len(), 0);

        // 2. Disabling Auto-Pilot clears rt.palette_override immediately (never stuck with prev_palette_id)
        let _ = state
            .patch_fixtures(
                "standard/rlcv3.json",
                "1 Segment (RGB Only)",
                "Tube",
                1,
                1,
                1,
                true,
            )
            .unwrap();
        let _ = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: Some(EnergyTier::High),
                    resume_if_paused: true,
                },
                Some(1.0),
            )
            .unwrap();
        assert!(state.runtime.load().palette_override.is_some());
        let _ = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: false,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: None,
                    resume_if_paused: false,
                },
                Some(2.0),
            )
            .unwrap();
        assert!(
            state.runtime.load().palette_override.is_none(),
            "palette_override must be cleared on Auto-Pilot disable"
        );

        // 3. release_all_scenes pauses running Auto-Pilot & clears overrides so UI and stage agree
        let _ = state
            .configure_energy_autopilot(
                EnergyAutoPilotConfig {
                    enabled: true,
                    profile_id: None,
                    tier_locked: false,
                    forced_tier: Some(EnergyTier::Medium),
                    resume_if_paused: true,
                },
                Some(3.0),
            )
            .unwrap();
        let after_stop = state.release_all_scenes(Some(3.5));
        assert!(after_stop.autopilot_status.paused_by_manual);
        assert!(after_stop.autopilot_status.current_scene_id.is_none());
        assert!(state.runtime.load().palette_override.is_none());

        // 4. ArtTimeCode sync mode drives snapshot().timeline_playhead_sec from fresh SMPTE packets
        let _ = state
            .set_external_sync_source(ExternalSyncSource::ArtTimeCode)
            .unwrap();
        let now_t = state.app_epoch.elapsed().as_secs_f64();
        {
            let mut tel = state.telemetry.write();
            tel.last_arttimecode = Some(taktlight_engine::protocol::artnet::ArtTimeCodePacket {
                stream_id: 0,
                frames: 0,
                seconds: 12,
                minutes: 1,
                hours: 0,
                tc_type: taktlight_engine::protocol::artnet::ArtTimeCodeType::Smpte30,
            });
            tel.last_arttimecode_sec = Some(now_t);
        }
        let tc_snap = state.snapshot();
        assert!(tc_snap.external_sync.locked);
        assert!(
            (tc_snap.timeline_playhead_sec - 72.0).abs() < 0.25,
            "expected timeline_playhead_sec ~72.0s, got {}",
            tc_snap.timeline_playhead_sec
        );
    }

    #[test]
    fn generate_auto_timeline_command_is_one_undo_step_and_recompiles_plan() {
        let state = AppState::new(false);
        // Patch one fixture so procedural starter scenes can be generated
        let (first_id, first_mode) = {
            let lib = state.fixture_library.read();
            let first = lib.list_summaries().into_iter().next().expect("fixture");
            (first.id, first.modes[0].name.clone())
        };
        let _ = state
            .patch_fixtures(&first_id, &first_mode, "Tube", 1, 1, 1, true)
            .unwrap();
        let pcm: Vec<f32> = taktlight_engine::audio::generate_synthetic_sectioned_track_chunks(
            44_100,
            120.0,
            &[(8.0, 0.2, false), (8.0, 1.0, true), (8.0, 0.2, false)],
        )
        .into_iter()
        .flatten()
        .collect();
        let analysis = state.analyze_track_energy(pcm, 44_100, 0.65).unwrap();

        let tl = TimelineDef {
            id: "tl_auto".into(),
            name: "Auto Song".into(),
            duration_sec: analysis.duration_sec,
            grid_offset_sec: 0.0,
            tempo_map: vec![taktlight_engine::show::xml::TempoPointDef {
                at_sec: 0.0,
                bpm: 120.0,
            }],
            tracks: vec![taktlight_engine::show::xml::TrackDef {
                id: "trk_music".into(),
                name: "Music".into(),
                track_type: taktlight_engine::show::xml::TrackType::Music,
                target_group: None,
                height_px: None,
                clips: vec![taktlight_engine::show::xml::ClipDef {
                    audio_file: Some("song.wav".into()),
                    start_sec: 0.0,
                    duration_sec: analysis.duration_sec,
                    ..Default::default()
                }],
            }],
            ..Default::default()
        };
        let _ = state.upsert_timeline(tl.clone(), None).unwrap();
        let zones = state
            .detect_auto_zones("tl_auto", &analysis.cache_key, 0.0, None, 4, 8, None)
            .unwrap();
        assert!(!zones.is_empty());

        let mut tl_with_zones = tl;
        tl_with_zones.auto_zones = zones;
        let _ = state.upsert_timeline(tl_with_zones, None).unwrap();

        let rev_before = state.plan.load().revision;
        let res = state
            .generate_auto_timeline("tl_auto", &analysis.cache_key, 0.0)
            .unwrap();
        assert!(res.report.clips_created > 0);
        assert!(state.plan.load().revision > rev_before);
        let tracks_after = state.show_state.read().timelines[0].tracks.len();
        assert!(tracks_after > 1);

        // Single undo restores pre-generation state
        let _ = state.undo().unwrap();
        assert_eq!(state.show_state.read().timelines[0].tracks.len(), 1);
    }

    #[test]
    fn generate_without_analysis_returns_error_and_does_not_touch_history() {
        let state = AppState::new(false);
        let rev_before = state.plan.load().revision;
        let err = state.generate_auto_timeline("tl_missing", "no_such_key", 0.0);
        assert!(err.is_err());
        assert_eq!(state.plan.load().revision, rev_before);
        assert!(!state.undo_history.lock().can_undo());
    }

    #[test]
    fn app_state_exports_and_imports_portable_takt_zip_bundle_with_undo() {
        let temp_dir = std::env::temp_dir().join(format!(
            "taktlight_app_bundle_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let audio_path = temp_dir.join("set_opener.wav");
        std::fs::write(&audio_path, b"RIFF0000WAVEfmt data1234").unwrap();

        let custom_ofl = r#"{
          "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
          "name": "Bundle Test Par",
          "shortName": "BPar",
          "categories": ["Color Changer"],
          "meta": { "authors": ["Test"], "createDate": "2026-12-06", "lastModifyDate": "2026-12-06" },
          "availableChannels": {
            "Dimmer": { "defaultValue": 0, "capability": { "type": "Intensity" } },
            "Red": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Red" } },
            "Green": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Green" } },
            "Blue": { "defaultValue": 0, "capability": { "type": "ColorIntensity", "color": "Blue" } }
          },
          "modes": [
            { "name": "4ch RGBD", "shortName": "4ch", "channels": ["Dimmer", "Red", "Green", "Blue"] }
          ]
        }"#;

        let src_state = AppState::new_with_fixtures_dir(false, None);
        let saved = src_state.save_fixture("bundle_test_par", custom_ofl).unwrap();
        let _ = src_state
            .patch_fixtures(&saved.summary.id, "4ch RGBD", "Par", 2, 1, 1, false)
            .unwrap();
        let _ = src_state
            .upsert_timeline(
                TimelineDef {
                    id: "tl_b".into(),
                    name: "Opener".into(),
                    duration_sec: 45.0,
                    audio_track: Some(taktlight_engine::show::xml::AudioTrackDef {
                        file: audio_path.to_string_lossy().into_owned(),
                        abs_fallback: None,
                        sha256: None,
                        offset_sec: 0.0,
                        transient_sensitivity: 0.65,
                    }),
                    ..Default::default()
                },
                None,
            )
            .unwrap();

        let bundle_path = temp_dir.join("tour_show.takt.zip");
        let export_report = src_state.export_show_bundle_to_path(&bundle_path).unwrap();
        assert_eq!(export_report.fixtures_bundled, 1);
        assert_eq!(export_report.audio_files_bundled, 1);
        assert!(bundle_path.is_file());

        // Import into a clean AppState
        let dst_state = AppState::new_with_fixtures_dir(false, None);
        let extract_dir = temp_dir.join("extracted");
        let imported = dst_state
            .import_show_bundle_from_path(&bundle_path, Some(&extract_dir))
            .unwrap();
        assert_eq!(imported.snapshot.show.patch.len(), 2);
        assert_eq!(imported.summary.fixtures_imported, vec!["user/bundle_test_par.json"]);
        assert_eq!(imported.summary.audio_extracted.len(), 1);
        assert!(dst_state
            .fixture_library
            .read()
            .get_entry("user/bundle_test_par.json")
            .is_some());

        // Importing a bundle establishes a fresh project baseline (undo must NOT unload it)
        assert!(!imported.snapshot.can_undo);
        let after_undo = dst_state.undo().unwrap();
        assert_eq!(after_undo.show.patch.len(), 2);
        assert!(after_undo.toast.is_none());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn opening_project_clears_undo_history_so_ctrl_z_never_unloads_show() {
        let src = AppState::new_with_fixtures_dir(false, None);
        let _ = src.upsert_dimmer_palette(DimmerPaletteDef {
            id: "dp_saved".into(),
            name: "Saved 80%".into(),
            value_start: 0.8,
            value_end: 0.8,
        });
        let xml = src.export_show_xml_with_embedded().unwrap();

        let temp_path = std::env::temp_dir().join(format!(
            "taktlight_undo_guard_{}.takt.xml",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::write(&temp_path, &xml).unwrap();

        let dst = AppState::new_with_fixtures_dir(false, None);
        let opened = dst.open_project_path(&temp_path).unwrap();
        assert!(!opened.can_undo);
        assert!(!opened.can_redo);
        assert!(!opened.is_dirty);
        assert_eq!(opened.show.dimmer_palettes.len(), 1);

        // Make an edit, revert it manually, then press Undo repeatedly:
        // must stop at the opened project baseline, clear is_dirty, and never unload the project.
        let edited = dst
            .upsert_dimmer_palette(DimmerPaletteDef {
                id: "dp_temp".into(),
                name: "Temp".into(),
                value_start: 0.2,
                value_end: 0.2,
            })
            .unwrap();
        assert!(edited.is_dirty);
        let _ = dst.delete_dimmer_palette("dp_temp");
        for _ in 0..5 {
            let _ = dst.undo().unwrap();
        }
        let final_snap = dst.show_snapshot();
        assert!(!final_snap.can_undo);
        assert!(!final_snap.is_dirty);
        assert_eq!(final_snap.show.dimmer_palettes.len(), 1);
        assert_eq!(final_snap.show.dimmer_palettes[0].id, "dp_saved");

        // Redoing marks dirty again; saving marks clean; undoing then redoing returns to clean
        let redone = dst.redo().unwrap();
        assert!(redone.is_dirty);
        dst.on_project_saved(&temp_path);
        assert!(!dst.show_snapshot().is_dirty);
        let undone_after_save = dst.undo().unwrap();
        assert!(undone_after_save.is_dirty);
        let redone_to_saved = dst.redo().unwrap();
        assert!(!redone_to_saved.is_dirty);

        let _ = std::fs::remove_file(&temp_path);
    }

    #[test]
    fn linux_packaging_and_ci_workflows_are_configured() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let repo_root = manifest_dir
            .parent()
            .expect("src-tauri should have repo root parent");

        let tauri_conf_raw = std::fs::read_to_string(manifest_dir.join("tauri.conf.json"))
            .expect("tauri.conf.json should be readable");
        let tauri_conf: serde_json::Value =
            serde_json::from_str(&tauri_conf_raw).expect("tauri.conf.json should be valid JSON");

        assert_eq!(tauri_conf["bundle"]["category"], "Music");
        assert_eq!(tauri_conf["bundle"]["linux"]["deb"]["section"], "sound");
        assert!(tauri_conf["bundle"]["linux"]["appimage"].is_object());
        let icons = tauri_conf["bundle"]["icon"]
            .as_array()
            .expect("bundle.icon should be an array");
        assert!(
            icons
                .iter()
                .any(|v| v.as_str() == Some("icons/128x128.png")),
            "Linux desktop packaging requires PNG icons"
        );

        let ci_yml = std::fs::read_to_string(repo_root.join(".github/workflows/ci.yml"))
            .expect("ci.yml should be readable");
        assert!(ci_yml.contains("ubuntu-latest"));
        assert!(ci_yml.contains("libwebkit2gtk-4.1-dev"));
        assert!(ci_yml.contains("libasound2-dev"));
        assert!(ci_yml.contains("libayatana-appindicator3-dev"));

        let release_yml = std::fs::read_to_string(repo_root.join(".github/workflows/release.yml"))
            .expect("release.yml should be readable");
        assert!(release_yml.contains("build-linux:"));
        assert!(release_yml.contains("ubuntu-latest"));
        assert!(release_yml.contains("--bundles deb,appimage"));
        assert!(release_yml.contains("SHA256SUMS-linux.txt"));
        assert!(release_yml.contains("publish-release:"));

        let linux_script = std::fs::read_to_string(repo_root.join("scripts/build-linux-release.sh"))
            .expect("scripts/build-linux-release.sh should be readable");
        assert!(linux_script.contains("--bundles deb,appimage"));
    }

    #[test]
    fn unpatch_fixture_and_delete_group_prune_stale_runtime_and_show_references() {
        let state = AppState::new(false);
        let patched = state
            .patch_fixtures(
                "standard/rlcv3.json",
                "8 Segments (RGB + Dimmer)",
                "Tube",
                1,
                1,
                1,
                false,
            )
            .expect("patch fixture");
        let fx_id = patched.show.patch[0].id.clone();

        // Add group targeting the fixture, set mixer strip & runtime dimmer override, and identify the fixture
        state
            .upsert_group(FixtureGroupDef {
                id: "grp_stage".into(),
                name: "Stage".into(),
                targets: vec![fx_id.clone()],
                order: Default::default(),
            })
            .expect("upsert group");
        state.set_group_mixer_strip(
            "grp_stage",
            Some(GroupMixerStripDef {
                dimmer: 0.6,
                ..Default::default()
            }),
        );
        state.set_group_dimmer_override("grp_stage".into(), Some(0.4));
        state.set_identified_fixture(Some(fx_id.clone()));

        // 1. Unpatch fixture must clear identified_fixture_id AND prune fixture from groups[*].targets
        let after_unpatch = state.unpatch_fixture(&fx_id).expect("unpatch fixture");
        assert!(
            state.snapshot().identified_fixture_id.is_none(),
            "unpatching identified fixture must clear rt.identified_fixture_id"
        );
        let grp = after_unpatch
            .show
            .groups
            .iter()
            .find(|g| g.id == "grp_stage")
            .expect("group still exists");
        assert!(
            !grp.targets.contains(&fx_id),
            "unpatching fixture must remove its ID from show.groups[*].targets"
        );

        // Undo unpatch restores both fixture and its group target membership
        let after_undo_unpatch = state.undo().expect("undo unpatch");
        assert_eq!(after_undo_unpatch.show.patch.len(), 1);
        let grp_restored = after_undo_unpatch
            .show
            .groups
            .iter()
            .find(|g| g.id == "grp_stage")
            .unwrap();
        assert!(grp_restored.targets.contains(&fx_id));

        // 2. Delete group must clear rt.group_dimmer_overrides AND show.group_mixer_strips
        let after_del_grp = state.delete_group("grp_stage").expect("delete group");
        assert!(
            !state
                .snapshot()
                .group_dimmer_overrides
                .contains_key("grp_stage"),
            "deleting group must clear stale rt.group_dimmer_overrides entry"
        );
        assert!(
            !after_del_grp
                .show
                .group_mixer_strips
                .contains_key("grp_stage"),
            "deleting group must remove orphaned show.group_mixer_strips entry"
        );
    }

    #[test]
    fn validate_allowed_docs_url_enforces_origin_and_character_safety() {
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/guide/quickstart/"
        )
        .is_ok());
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/howto/api-and-mcp/#mcp-server-setup"
        )
        .is_ok());
        assert!(validate_allowed_docs_url(
            "https://github.com/nksb92/TaktLight/tree/main/examples"
        )
        .is_ok());
        assert!(validate_allowed_docs_url("http://127.0.0.1:8765/docs").is_ok());

        // Reject arbitrary origins, protocols, traversal, and shell metacharacters
        assert!(validate_allowed_docs_url("").is_err());
        assert!(validate_allowed_docs_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_allowed_docs_url("javascript:alert(1)").is_err());
        assert!(validate_allowed_docs_url("https://example.com/phishing").is_err());
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/guide/../secret"
        )
        .is_err());
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/guide/quickstart/&calc"
        )
        .is_err());
        assert!(validate_allowed_docs_url(
            "https://nksb92.github.io/TaktLight/guide/quickstart/ --evil"
        )
        .is_err());
        assert!(validate_allowed_docs_url("http://127.0.0.1:8765@evil.com/phish").is_err());
        assert!(validate_allowed_docs_url("http://127.0.0.1:notaport/docs").is_err());
        assert!(validate_allowed_docs_url("http://127.0.0.1:0/docs").is_err());
        assert!(validate_allowed_docs_url("http://127.0.0.1:8765\\..\\secret").is_err());
    }

    #[test]
    fn pop_dialog_queue_file_consumes_fifo_paths_and_cancel_tokens() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let queue_path = std::env::temp_dir().join(format!("taktlight_dialog_queue_test_{unique}.txt"));

        // Missing file returns None without panicking
        assert_eq!(pop_dialog_queue_file(&queue_path), None);

        std::fs::write(
            &queue_path,
            "\n  examples/starter_wash_rig.takt.xml  \n__CANCEL__\nC:/tmp/exported.takt.zip\n\n",
        )
        .unwrap();

        assert_eq!(
            pop_dialog_queue_file(&queue_path),
            Some(DebugDialogOverride::Path(PathBuf::from(
                "examples/starter_wash_rig.takt.xml"
            )))
        );
        assert_eq!(
            pop_dialog_queue_file(&queue_path),
            Some(DebugDialogOverride::Cancel)
        );
        assert_eq!(
            pop_dialog_queue_file(&queue_path),
            Some(DebugDialogOverride::Path(PathBuf::from(
                "C:/tmp/exported.takt.zip"
            )))
        );
        // Queue is now empty, so subsequent calls fall back cleanly to None (real rfd dialog)
        assert_eq!(pop_dialog_queue_file(&queue_path), None);

        let _ = std::fs::remove_file(&queue_path);
    }

    #[test]
    fn phase1_autosave_tick_symphonia_file_energy_and_multicell_layout() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("taktlight_phase1_test_{unique}"));
        std::fs::create_dir_all(&dir).unwrap();

        let state = AppState::new(false);
        state.seed_default_studio_show();
        let show_path = dir.join("phase1.takt.xml");
        let xml = serialize_show_xml(&state.show_state.read()).unwrap();
        std::fs::write(&show_path, &xml).unwrap();
        *state.current_project_path.lock() = Some(show_path.clone());

        // 1) autosave_tick does not write when clean, and writes when dirty + threshold elapsed
        state.autosave_manager.lock().reset_clean(Instant::now());
        assert!(!state.autosave_tick());
        {
            let mut mgr = state.autosave_manager.lock();
            for _ in 0..20 {
                mgr.record_dirty_revision();
            }
        }
        assert!(state.autosave_tick());
        assert!(AutosaveManager::autosave_path(&show_path).exists());

        // 2) analyze_track_energy_from_file decodes a WAV file on disk via symphonia
        let chunks = generate_synthetic_drum_track_chunks(44_100, 124.0, 4.0, 0.05);
        let samples: Vec<i16> = chunks.iter().flatten().map(|s| (s * 32767.0) as i16).collect();
        let data_len = (samples.len() * 2) as u32;
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data_len).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&44_100u32.to_le_bytes());
        wav.extend_from_slice(&(44_100u32 * 2).to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_len.to_le_bytes());
        for s in &samples {
            wav.extend_from_slice(&s.to_le_bytes());
        }
        let wav_path = dir.join("beat.wav");
        std::fs::write(&wav_path, &wav).unwrap();
        let energy = state
            .analyze_track_energy_from_file(wav_path.to_str().unwrap(), 0.65)
            .unwrap();
        assert!(energy.duration_sec > 3.5);
        assert!(!energy.energy.is_empty());

        // 3) Multi-cell fixture auto-layout places columns >= scale_x apart (no horizontal overlap)
        let profile_id = state.fixture_library.read().list_summaries()[0].id.clone();
        let mode_name = state.fixture_library.read().list_summaries()[0].modes[0]
            .name
            .clone();
        let snap = state
            .patch_fixtures(&profile_id, &mode_name, "Bar", 8, 2, 1, false)
            .unwrap();
        let bars: Vec<_> = snap
            .show
            .patch
            .iter()
            .filter(|f| f.name.starts_with("Bar "))
            .collect();
        assert_eq!(bars.len(), 8);
        for i in 0..bars.len() {
            for j in (i + 1)..bars.len() {
                let dx = (bars[i].grid_pos.x - bars[j].grid_pos.x).abs();
                let dy = (bars[i].grid_pos.y - bars[j].grid_pos.y).abs();
                let min_x_sep = (bars[i].grid_pos.scale_x + bars[j].grid_pos.scale_x) * 0.5;
                assert!(
                    dy >= 0.10 || dx >= min_x_sep,
                    "bars {} and {} overlap: dx={dx:.3}, dy={dy:.3}, min_x_sep={min_x_sep:.3}",
                    bars[i].name,
                    bars[j].name
                );
            }
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drop11_rollover_defaults_false_file_uri_parses_and_flash_scene_releases_on_note_off() {
        // 1) DMX Universe Rollover Split defaults to false (#79)
        let state = AppState::new(false);
        assert!(!state.show_snapshot().rollover_enabled);

        // 2) Linux/Windows file:// URI decoding (#74)
        assert_eq!(
            parse_file_uri_to_path("file:///home/dj/My%20Track%20%231.mp3").as_deref(),
            Some("/home/dj/My Track #1.mp3")
        );
        assert_eq!(
            parse_file_uri_to_path("file://localhost/C:/Music/Set%201.wav").as_deref(),
            Some("C:/Music/Set 1.wav")
        );
        assert_eq!(parse_file_uri_to_path("https://example.com/a.mp3"), None);

        // 3) Momentary Flash SceneTrigger releases on MIDI NoteOff, while Toggle scene stays active (#77)
        let show = state.show_state.read().clone();
        let mut after = show.clone();
        after.scenes.push(SceneDef {
            id: "sc_flash_midi".into(),
            name: "Flash Hit".into(),
            bank: Some("FX".into()),
            priority: 20,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: Vec::new(),
            timeline_ref: None,
            target_group: Some("all".into()),
            flash_mode: true,
        });
        after.scenes.push(SceneDef {
            id: "sc_toggle_midi".into(),
            name: "Toggle Look".into(),
            bank: Some("FX".into()),
            priority: 10,
            fade_in_sec: 0.0,
            fade_out_sec: 0.0,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: Vec::new(),
            timeline_ref: None,
            target_group: Some("all".into()),
            flash_mode: false,
        });
        after.midi_mappings.push(MidiBindingDef {
            id: "b_flash".into(),
            channel: 0,
            kind: MidiMessageKind::Note,
            number: 10,
            target: MidiTarget::SceneTrigger {
                scene_id: "sc_flash_midi".into(),
            },
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 5,
            feedback_off_value: 0,
            feedback_idle_value: Some(1),
            feedback_channel: Some(6),
        });
        after.midi_mappings.push(MidiBindingDef {
            id: "b_toggle".into(),
            channel: 0,
            kind: MidiMessageKind::Note,
            number: 11,
            target: MidiTarget::SceneTrigger {
                scene_id: "sc_toggle_midi".into(),
            },
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 5,
            feedback_off_value: 0,
            feedback_idle_value: Some(1),
            feedback_channel: Some(6),
        });
        state
            .execute_show_command(
                ShowCommand::ReplaceShowState {
                    before: Box::new(show),
                    after: Box::new(after),
                },
                None,
                false,
            )
            .unwrap();
        state.sync_midi_bindings_cache();

        // Press Flash pad -> active
        state.process_midi_event(
            MidiEvent::NoteOn { channel: 0, note: 10, velocity: 127 },
            Some(1.0),
        );
        assert!(state
            .runtime
            .load()
            .active_scenes
            .iter()
            .any(|s| s.scene_id == "sc_flash_midi" && s.release_t_sec.is_none()));

        // Release Flash pad -> released!
        state.process_midi_event(
            MidiEvent::NoteOff { channel: 0, note: 10, velocity: 0 },
            Some(1.2),
        );
        assert!(state
            .runtime
            .load()
            .active_scenes
            .iter()
            .all(|s| s.scene_id != "sc_flash_midi" || s.release_t_sec.is_some()));

        // Press Toggle pad -> active; Release Toggle pad -> STILL active!
        state.process_midi_event(
            MidiEvent::NoteOn { channel: 0, note: 11, velocity: 127 },
            Some(2.0),
        );
        state.process_midi_event(
            MidiEvent::NoteOff { channel: 0, note: 11, velocity: 0 },
            Some(2.1),
        );
        assert!(state
            .runtime
            .load()
            .active_scenes
            .iter()
            .any(|s| s.scene_id == "sc_toggle_midi" && s.release_t_sec.is_none()));
    }
