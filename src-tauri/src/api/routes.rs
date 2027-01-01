use std::path::PathBuf;
use std::sync::atomic::Ordering;

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Html;
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use taktlight_engine::audio::autopilot::{AutoPilotNextKind, EnergyAutoPilotConfig};
use taktlight_engine::audio::{AudioAnalysisResult, TransientBand, TransientMarker};
use taktlight_engine::fx::scene::TapSyncMode;
use taktlight_engine::midi::{MidiControllerPresetId, MidiControllerPresetInfo};
use taktlight_engine::ofl::catalog::{CatalogSearchQuery, CatalogSearchResult};
use taktlight_engine::ofl::creator::{
    list_creator_templates, CompiledCreatorFixture, CreatorTemplateInfo, FixtureCreatorSpec,
};
use taktlight_engine::ofl::library::{FixtureDetail, FixtureSummary};
use taktlight_engine::show::beat_grid::{beat_at_time, time_at_beat};
use taktlight_engine::show::patch::{
    auto_patch_batch, FixtureCalibration, FixtureInstance, FixtureRole, ModeSwitchStrategy,
    StageBounds,
};
use taktlight_engine::show::spatial::GridPos;
use taktlight_engine::show::undo::ShowCommand;
use taktlight_engine::show::xml::{
    BeamPaletteDef, ClipDef, ColorPaletteDef, DimmerPaletteDef, FixtureGroupDef, FxBlockDef,
    HazerLaneDef, PositionPaletteDef, SceneDef, TimelineDef, TrackDef, TrackType,
};
use taktlight_engine::state::plan::{ProtocolKind, UniverseConfig};
use taktlight_engine::state::runtime::LiveBeamOverride;

use crate::{
    normalize_display_path, AppState, BundleExportResponseDto, BundleImportResponseDto,
    EngineSnapshotDto, FixtureValidationResult, ImportedFixtureDto, ShowSnapshotDto,
};

use super::mcp::{mcp_configs_handler, mcp_delete_handler, mcp_http_handler};
use super::openapi::openapi_3_1_spec;
use super::schemas::{error_payload_json_schema, ws_events_json_schema, ApiError, API_VERSION};
use super::ws::ws_handler;
use super::ApiRouterState;

const EXPLORER_HTML: &str = include_str!("explorer.html");

pub fn build_api_router(ctx: ApiRouterState) -> Router {
    let router = Router::new()
        // System, OpenAPI 3.1, Schemas, Offline Interactive Explorer
        .route("/api/v1/health", get(health_handler))
        .route("/openapi.json", get(openapi_handler))
        .route("/api/v1/openapi.json", get(openapi_handler))
        .route("/docs", get(explorer_handler))
        .route("/api/v1/docs", get(explorer_handler))
        .route("/api/v1/schemas/ws-events.json", get(ws_schema_handler))
        .route("/api/v1/schemas/error.json", get(error_schema_handler))
        // WebSocket stream
        .route("/api/v1/ws", get(ws_handler))
        // Live Runtime control surface
        .route("/api/v1/runtime/snapshot", get(runtime_snapshot_handler))
        .route("/api/v1/runtime/blackout", post(runtime_blackout_handler))
        .route(
            "/api/v1/runtime/grand-master",
            post(runtime_grand_master_handler),
        )
        .route("/api/v1/runtime/output", post(runtime_output_handler))
        .route(
            "/api/v1/runtime/usb-dmx",
            get(runtime_usb_dmx_get_handler).post(runtime_usb_dmx_post_handler),
        )
        .route(
            "/api/v1/runtime/scenes/:scene_id/trigger",
            post(runtime_trigger_scene_handler),
        )
        .route(
            "/api/v1/runtime/scenes/:scene_id/release",
            post(runtime_release_scene_handler),
        )
        .route(
            "/api/v1/runtime/scenes/release-all",
            post(runtime_release_all_scenes_handler),
        )
        .route("/api/v1/runtime/tempo/bpm", post(runtime_set_bpm_handler))
        .route("/api/v1/runtime/tempo/tap", post(runtime_tap_tempo_handler))
        .route(
            "/api/v1/runtime/tempo/sync-tap",
            post(runtime_sync_tap_handler),
        )
        .route("/api/v1/runtime/tempo/mode", post(runtime_tap_mode_handler))
        .route("/api/v1/runtime/speed", post(runtime_speed_handler))
        .route(
            "/api/v1/runtime/flash-strobe",
            post(runtime_flash_strobe_handler),
        )
        .route(
            "/api/v1/runtime/groups/:group_id/dimmer",
            post(runtime_group_dimmer_handler),
        )
        .route(
            "/api/v1/runtime/park",
            post(runtime_park_handler).delete(runtime_clear_park_handler),
        )
        .route(
            "/api/v1/runtime/timeline/transport",
            post(runtime_timeline_transport_handler),
        )
        .route("/api/v1/runtime/autopilot", post(runtime_autopilot_handler))
        .route(
            "/api/v1/runtime/autopilot/next",
            post(runtime_autopilot_next_handler),
        )
        .route(
            "/api/v1/runtime/autopilot/promote",
            post(runtime_autopilot_promote_handler),
        )
        .route("/api/v1/runtime/live-fade", post(runtime_live_fade_handler))
        .route(
            "/api/v1/runtime/quick-color",
            post(runtime_quick_color_handler),
        )
        .route("/api/v1/runtime/midi/bank", post(runtime_midi_bank_handler))
        .route(
            "/api/v1/runtime/midi/soft-takeover",
            post(runtime_midi_soft_takeover_handler),
        )
        .route(
            "/api/v1/runtime/hazers/:id/arm",
            post(runtime_hazer_arm_handler),
        )
        .route(
            "/api/v1/runtime/hazers/:id/levels",
            post(runtime_hazer_levels_handler),
        )
        .route(
            "/api/v1/runtime/hazers/:id/burst",
            post(runtime_hazer_burst_handler),
        )
        .route(
            "/api/v1/runtime/hazers/:id/stop-burst",
            post(runtime_hazer_stop_burst_handler),
        )
        .route(
            "/api/v1/runtime/hazers/disarm-all",
            post(runtime_hazer_disarm_all_handler),
        )
        // Moving Heads Live Runtime (XY Pad Position, Beam Override, Art-Net RDM)
        .route(
            "/api/v1/runtime/position",
            post(runtime_set_position_handler).delete(runtime_clear_position_handler),
        )
        .route(
            "/api/v1/runtime/beam",
            post(runtime_set_beam_handler).delete(runtime_clear_beam_handler),
        )
        .route(
            "/api/v1/runtime/calibration-preview",
            axum::routing::put(
                crate::api::calibration_routes::runtime_set_calibration_preview_handler,
            )
            .delete(crate::api::calibration_routes::runtime_clear_calibration_preview_handler),
        )
        .route(
            "/api/v1/runtime/rdm/discover",
            post(runtime_rdm_discover_handler),
        )
        .route(
            "/api/v1/runtime/rdm/devices",
            get(runtime_rdm_list_devices_handler),
        )
        .route(
            "/api/v1/runtime/rdm/devices/:uid/address",
            post(runtime_rdm_set_address_handler),
        )
        .route(
            "/api/v1/runtime/rdm/devices/:uid/personality",
            post(runtime_rdm_set_personality_handler),
        )
        .route(
            "/api/v1/runtime/rdm/devices/:uid/identify",
            post(runtime_rdm_set_identify_handler),
        )
        // Show Authoring control surface (validated, undoable ShowCommand pipeline)
        .route("/api/v1/show", get(show_snapshot_handler))
        .route("/api/v1/show/undo", post(show_undo_handler))
        .route("/api/v1/show/redo", post(show_redo_handler))
        .route("/api/v1/show/xml", get(show_xml_handler))
        .route(
            "/api/v1/show/universes",
            get(list_universes_handler).put(configure_universe_handler),
        )
        .route(
            "/api/v1/show/patch",
            get(list_patch_handler).post(patch_fixtures_handler),
        )
        .route(
            "/api/v1/show/patch/:fixture_id",
            patch(update_fixture_handler).delete(unpatch_fixture_handler),
        )
        .route(
            "/api/v1/show/patch/:fixture_id/mode",
            post(change_fixture_mode_handler),
        )
        .route(
            "/api/v1/show/patch/:fixture_id/stage-bounds",
            axum::routing::put(update_fixture_stage_bounds_handler),
        )
        .route(
            "/api/v1/show/groups",
            get(list_groups_handler).put(upsert_group_handler),
        )
        .route("/api/v1/show/groups/:id", delete(delete_group_handler))
        .route(
            "/api/v1/show/palettes/color",
            get(list_color_palettes_handler).put(upsert_color_palette_handler),
        )
        .route(
            "/api/v1/show/palettes/color/:id",
            delete(delete_color_palette_handler),
        )
        .route(
            "/api/v1/show/palettes/dimmer",
            get(list_dimmer_palettes_handler).put(upsert_dimmer_palette_handler),
        )
        .route(
            "/api/v1/show/palettes/dimmer/:id",
            delete(delete_dimmer_palette_handler),
        )
        .route(
            "/api/v1/show/palettes/position",
            get(list_position_palettes_handler).put(upsert_position_palette_handler),
        )
        .route(
            "/api/v1/show/palettes/position/:id",
            delete(delete_position_palette_handler),
        )
        .route(
            "/api/v1/show/palettes/beam",
            get(list_beam_palettes_handler).put(upsert_beam_palette_handler),
        )
        .route(
            "/api/v1/show/palettes/beam/:id",
            delete(delete_beam_palette_handler),
        )
        .route(
            "/api/v1/show/fx",
            get(list_fx_handler).put(upsert_fx_handler),
        )
        .route("/api/v1/show/fx/:id", delete(delete_fx_handler))
        .route(
            "/api/v1/show/scenes",
            get(list_scenes_handler).put(upsert_scene_handler),
        )
        .route("/api/v1/show/scenes/:id", delete(delete_scene_handler))
        .route(
            "/api/v1/show/timelines",
            get(list_timelines_handler).put(upsert_timeline_handler),
        )
        .route(
            "/api/v1/show/timelines/:id",
            delete(delete_timeline_handler),
        )
        .route(
            "/api/v1/show/timelines/:id/clips",
            post(place_timeline_clips_handler),
        )
        .route(
            "/api/v1/show/timelines/:id/analyze",
            post(analyze_timeline_audio_handler),
        )
        // OFL Fixtures & Unified Offline Fixture Database (Drop 10.5)
        .route(
            "/api/v1/fixtures",
            get(list_fixtures_handler).post(save_fixture_handler),
        )
        .route(
            "/api/v1/fixtures/search",
            get(search_fixture_database_handler),
        )
        .route("/api/v1/fixtures/validate", post(validate_fixture_handler))
        .route("/api/v1/fixtures/clone", post(clone_fixture_handler))
        .route("/api/v1/fixtures/import", post(import_fixture_handler))
        .route(
            "/api/v1/fixtures/creator/templates",
            get(list_creator_templates_handler),
        )
        .route(
            "/api/v1/fixtures/creator/compile",
            post(compile_fixture_creator_handler),
        )
        .route(
            "/api/v1/fixtures/creator/parse",
            post(parse_fixture_creator_handler),
        )
        .route(
            "/api/v1/fixtures/*id",
            get(get_fixture_detail_handler).delete(delete_fixture_handler),
        )
        // Portable .takt.zip Show Bundles
        .route("/api/v1/show/bundle/export", post(export_bundle_handler))
        .route("/api/v1/show/bundle/import", post(import_bundle_handler))
        // MIDI Controller Presets & Hazer/Fogger Safety Lanes
        .route(
            "/api/v1/show/midi/presets",
            get(list_midi_presets_handler).post(apply_midi_preset_handler),
        )
        .route(
            "/api/v1/show/hazers",
            get(list_hazer_lanes_handler).put(upsert_hazer_lane_handler),
        )
        .route("/api/v1/show/hazers/:id", delete(delete_hazer_lane_handler))
        // MCP Streamable HTTP & Client Config Snippets
        .route("/mcp", post(mcp_http_handler).delete(mcp_delete_handler))
        .route("/api/v1/mcp/configs", get(mcp_configs_handler));
    super::live_console_routes::attach_live_console_routes(router).with_state(ctx)
}

// ---------- System & Documentation ----------

async fn health_handler(State(ctx): State<ApiRouterState>) -> Json<Value> {
    let status = ctx.app.local_api_status();
    Json(json!({
        "status": "ok",
        "version": env!("CARGO_PKG_VERSION"),
        "api_version": API_VERSION,
        "bind_address": status.bind_address,
        "port": status.port,
        "auth_required": status.auth_required,
        "ws_clients": ctx.ws_clients.load(Ordering::Acquire),
        "show_revision": ctx.app.undo_history.lock().revision(),
        "output_enabled": ctx.app.output_enabled.load(Ordering::Acquire),
    }))
}

async fn openapi_handler(State(ctx): State<ApiRouterState>) -> Json<Value> {
    let base_url = format!("http://127.0.0.1:{}", ctx.port);
    Json(openapi_3_1_spec(&base_url))
}

async fn explorer_handler() -> Html<&'static str> {
    Html(EXPLORER_HTML)
}

async fn ws_schema_handler() -> Json<Value> {
    Json(ws_events_json_schema())
}

async fn error_schema_handler() -> Json<Value> {
    Json(error_payload_json_schema())
}

// ---------- Live Runtime ----------

async fn runtime_snapshot_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.snapshot()))
}

#[derive(Deserialize)]
struct BlackoutReq {
    active: bool,
}

async fn runtime_blackout_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<BlackoutReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_blackout(req.active)))
}

#[derive(Deserialize)]
struct GrandMasterReq {
    value: f32,
}

async fn runtime_grand_master_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<GrandMasterReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if !req.value.is_finite() || !(0.0..=1.0).contains(&req.value) {
        return Err(ApiError::validation(
            format!(
                "Grand Master value {} is out of range [0.0, 1.0]",
                req.value
            ),
            Some(json!({ "field": "value", "min": 0.0, "max": 1.0 })),
        ));
    }
    Ok(Json(ctx.app.set_grand_master(req.value)))
}

#[derive(Deserialize)]
struct OutputReq {
    enabled: bool,
}

async fn runtime_output_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<OutputReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_output_enabled(req.enabled)))
}

async fn runtime_trigger_scene_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(scene_id): Path<String>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .trigger_scene(&scene_id, None)
        .map_err(ApiError::from_engine_err)?;
    Ok(Json(snap))
}

async fn runtime_release_scene_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(scene_id): Path<String>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.release_scene(&scene_id, None)))
}

async fn runtime_release_all_scenes_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.release_all_scenes(None)))
}

#[derive(Deserialize)]
struct BpmReq {
    bpm: f32,
}

async fn runtime_set_bpm_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<BpmReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if !req.bpm.is_finite() || !(20.0..=300.0).contains(&req.bpm) {
        return Err(ApiError::validation(
            format!("BPM {} is out of range [20.0, 300.0]", req.bpm),
            Some(json!({ "field": "bpm", "min": 20.0, "max": 300.0 })),
        ));
    }
    Ok(Json(ctx.app.set_live_bpm(req.bpm, None)))
}

async fn runtime_tap_tempo_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.tap_tempo(None)))
}

async fn runtime_sync_tap_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.sync_tap(None)))
}

#[derive(Deserialize)]
struct TapModeReq {
    mode: TapSyncMode,
}

async fn runtime_tap_mode_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<TapModeReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_tap_sync_mode(req.mode)))
}

#[derive(Deserialize)]
struct SpeedReq {
    multiplier: Option<f32>,
    frozen: Option<bool>,
}

async fn runtime_speed_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<SpeedReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if req.multiplier.is_none() && req.frozen.is_none() {
        return Err(ApiError::validation(
            "Provide at least one of 'multiplier' or 'frozen'",
            None,
        ));
    }
    if let Some(m) = req.multiplier {
        if !m.is_finite() || !(0.05..=8.0).contains(&m) {
            return Err(ApiError::validation(
                format!("Speed multiplier {m} is out of range [0.05, 8.0]"),
                Some(json!({ "field": "multiplier", "min": 0.05, "max": 8.0 })),
            ));
        }
        ctx.app.set_speed_multiplier(m, None);
    }
    if let Some(f) = req.frozen {
        ctx.app.set_speed_frozen(f, None);
    }
    Ok(Json(ctx.app.snapshot()))
}

#[derive(Deserialize)]
struct FlashStrobeReq {
    active: bool,
}

async fn runtime_flash_strobe_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<FlashStrobeReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_flash_strobe(req.active)))
}

#[derive(Deserialize)]
struct GroupDimmerReq {
    value: Option<f32>,
}

async fn runtime_group_dimmer_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(group_id): Path<String>,
    Json(req): Json<GroupDimmerReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if let Some(v) = req.value {
        if !v.is_finite() || !(0.0..=1.0).contains(&v) {
            return Err(ApiError::validation(
                format!("Group dimmer value {v} is out of range [0.0, 1.0]"),
                Some(json!({ "field": "value", "min": 0.0, "max": 1.0 })),
            ));
        }
    }
    Ok(Json(ctx.app.set_group_dimmer_override(group_id, req.value)))
}

#[derive(Deserialize)]
struct ParkReq {
    universe: u16,
    channel: u16,
    value: Option<u8>,
}

async fn runtime_park_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<ParkReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if req.universe == 0 || !(1..=512).contains(&req.channel) {
        return Err(ApiError::validation(
            "Invalid DMX park address: universe must be >= 1 and channel in 1..=512",
            Some(json!({ "universe": req.universe, "channel": req.channel })),
        ));
    }
    let snap = ctx
        .app
        .set_channel_park(req.universe, req.channel, req.value)
        .map_err(ApiError::from_engine_err)?;
    Ok(Json(snap))
}

#[derive(Default, Deserialize)]
struct ClearParkQuery {
    universe: Option<u16>,
}

async fn runtime_clear_park_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Query(q): Query<ClearParkQuery>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.clear_all_parked_channels(q.universe)))
}

#[derive(Deserialize)]
struct TimelineTransportReq {
    timeline_id: Option<String>,
    playing: bool,
    playhead_sec: Option<f64>,
}

async fn runtime_timeline_transport_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<TimelineTransportReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if let Some(sec) = req.playhead_sec {
        if !sec.is_finite() || sec < 0.0 {
            return Err(ApiError::validation(
                "playhead_sec must be finite and >= 0.0",
                None,
            ));
        }
    }
    Ok(Json(ctx.app.set_timeline_transport(
        req.timeline_id,
        req.playing,
        req.playhead_sec,
        None,
    )))
}

async fn runtime_autopilot_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(cfg): Json<EnergyAutoPilotConfig>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .configure_energy_autopilot(cfg, None)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

#[derive(Deserialize)]
struct AutoPilotNextReq {
    kind: AutoPilotNextKind,
}

async fn runtime_autopilot_next_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<AutoPilotNextReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .trigger_autopilot_next(req.kind, None)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

#[derive(Deserialize)]
struct AutoPilotPromoteReq {
    scene_id: String,
}

async fn runtime_autopilot_promote_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<AutoPilotPromoteReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .promote_autopilot_scene(&req.scene_id, None)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

#[derive(Deserialize)]
struct LiveFadeReq {
    fade_sec: Option<f32>,
}

async fn runtime_live_fade_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<LiveFadeReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_live_fade_override(req.fade_sec)))
}

#[derive(Deserialize)]
struct QuickColorReq {
    hex: Option<String>,
}

async fn runtime_quick_color_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<QuickColorReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_quick_color_override(req.hex)))
}

// ---------- Show Authoring ----------

async fn show_snapshot_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_snapshot()))
}

async fn show_undo_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app.undo().map(Json).map_err(ApiError::from_engine_err)
}

async fn show_redo_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app.redo().map(Json).map_err(ApiError::from_engine_err)
}

async fn show_xml_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let xml = ctx
        .app
        .export_show_xml_with_embedded()
        .map_err(ApiError::internal)?;
    Ok(Json(json!({ "xml": xml })))
}

async fn list_universes_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<UniverseConfig>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(
        ctx.app.show_state.read().network_outputs.universes.clone(),
    ))
}

async fn runtime_usb_dmx_get_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let devices = ctx.app.list_usb_dmx_devices();
    let snap = ctx.app.snapshot();
    Ok(Json(json!({
        "devices": devices,
        "bindings": snap.usb_dmx_bindings,
        "last_error": snap.last_usb_dmx_error,
        "preferred_serial": snap.preferred_usb_dmx_serial,
        "preferred_port": snap.preferred_usb_dmx_port,
    })))
}

fn extract_optional_nullable_string(
    obj: &serde_json::Map<String, Value>,
    field: &str,
) -> Result<Option<Option<String>>, ApiError> {
    match obj.get(field) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(s)) => Ok(Some(Some(s.clone()))),
        Some(_) => Err(ApiError::validation(
            format!("Field '{field}' must be a string or null"),
            Some(json!({ "field": field })),
        )),
    }
}

async fn runtime_usb_dmx_post_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let Some(obj) = body.as_object() else {
        return Err(ApiError::bad_request(
            "invalid_body",
            "Expected JSON object body for POST /api/v1/runtime/usb-dmx",
        ));
    };
    let scan = obj.get("scan").and_then(Value::as_bool).unwrap_or(false);
    let clear_preference = obj
        .get("clear_preference")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let serial_field = extract_optional_nullable_string(obj, "preferred_serial")?;
    let port_field = extract_optional_nullable_string(obj, "preferred_port")?;

    if clear_preference {
        let _ = ctx.app.set_preferred_usb_dmx_device(None, None);
    } else if serial_field.is_some() || port_field.is_some() {
        let next_serial = serial_field.flatten();
        let next_port = port_field.flatten();
        let _ = ctx.app.set_preferred_usb_dmx_device(next_serial, next_port);
    }
    let devices = if scan {
        ctx.app.list_usb_dmx_devices()
    } else {
        ctx.app.snapshot().usb_dmx_devices
    };
    let snap = ctx.app.snapshot();
    Ok(Json(json!({
        "devices": devices,
        "bindings": snap.usb_dmx_bindings,
        "last_error": snap.last_usb_dmx_error,
        "preferred_serial": snap.preferred_usb_dmx_serial,
        "preferred_port": snap.preferred_usb_dmx_port,
    })))
}

async fn configure_universe_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(cfg): Json<UniverseConfig>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if !(1..=64).contains(&cfg.id) {
        return Err(ApiError::validation(
            format!("Universe id {} out of range [1, 64]", cfg.id),
            Some(json!({ "field": "id", "min": 1, "max": 64 })),
        ));
    }
    if let ProtocolKind::UsbDmx {
        profile,
        port_index,
        ..
    } = &cfg.protocol
    {
        if !(1..=2).contains(port_index) {
            return Err(ApiError::validation(
                format!("USB-DMX port_index {} out of range [1, 2]", port_index),
                Some(json!({ "field": "port_index", "min": 1, "max": 2 })),
            ));
        }
        if *profile == taktlight_engine::protocol::usb_dmx::UsbDmxProfile::OpenDmx
            && *port_index != 1
        {
            return Err(ApiError::validation(
                "Open DMX interfaces only support port_index 1",
                Some(json!({ "field": "port_index", "min": 1, "max": 1 })),
            ));
        }
    }
    ctx.app
        .configure_universe(cfg)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn list_patch_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<FixtureInstance>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().patch.clone()))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GridLayoutKind {
    Auto,
    Row,
    Grid,
    Arc,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PatchGridLayoutSpec {
    pub kind: GridLayoutKind,
    #[serde(default)]
    pub start_x: Option<f32>,
    #[serde(default)]
    pub end_x: Option<f32>,
    #[serde(default)]
    pub start_y: Option<f32>,
    #[serde(default)]
    pub end_y: Option<f32>,
    #[serde(default)]
    pub cols: Option<u16>,
    #[serde(default)]
    pub rotation_deg: Option<f32>,
    #[serde(default)]
    pub scale_x: Option<f32>,
    #[serde(default)]
    pub scale_y: Option<f32>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PatchFixturesRequest {
    pub profile_id: String,
    pub mode_name: String,
    pub name_prefix: String,
    pub count: u16,
    pub universe: u16,
    pub address: u16,
    #[serde(default)]
    pub rollover_split: bool,
    #[serde(default)]
    pub role: Option<FixtureRole>,
    #[serde(default)]
    pub grid_layout: Option<PatchGridLayoutSpec>,
}

/// Shared validated helper used by both HTTP `POST /api/v1/show/patch` and MCP `patch_fixture_grid`.
pub fn patch_fixtures_with_optional_layout(
    app: &AppState,
    req: &PatchFixturesRequest,
) -> Result<ShowSnapshotDto, ApiError> {
    if !(1..=64).contains(&req.count) {
        return Err(ApiError::validation(
            format!("count {} out of range [1, 64]", req.count),
            Some(json!({ "field": "count", "min": 1, "max": 64 })),
        ));
    }
    if !(1..=64).contains(&req.universe) {
        return Err(ApiError::validation(
            format!("universe {} out of range [1, 64]", req.universe),
            Some(json!({ "field": "universe", "min": 1, "max": 64 })),
        ));
    }
    if !(1..=512).contains(&req.address) {
        return Err(ApiError::validation(
            format!("address {} out of range [1, 512]", req.address),
            Some(json!({ "field": "address", "min": 1, "max": 512 })),
        ));
    }
    if req.name_prefix.trim().is_empty() {
        return Err(ApiError::validation("name_prefix must not be empty", None));
    }

    let channel_count = {
        let lib = app.fixture_library.read();
        let detail = lib.resolve_entry(&req.profile_id).ok_or_else(|| {
            ApiError::not_found(format!(
                "OFL profile '{}' not found in fixture library or offline catalog",
                req.profile_id
            ))
        })?;
        let mode = detail
            .expanded_modes
            .iter()
            .find(|m| m.name == req.mode_name)
            .ok_or_else(|| {
                let valid_modes: Vec<&str> = detail
                    .expanded_modes
                    .iter()
                    .map(|m| m.name.as_str())
                    .collect();
                ApiError::validation(
                    format!(
                        "Mode '{}' not found on profile '{}'",
                        req.mode_name, req.profile_id
                    ),
                    Some(json!({ "available_modes": valid_modes })),
                )
            })?;
        mode.channel_count as u16
    };

    let existing_show = app.show_state.read().clone();
    let existing_count = existing_show.patch.len();
    let mut batch = Vec::with_capacity(req.count as usize);

    for idx in 0..req.count {
        let id = app.allocate_fixture_id();
        let name = if req.count == 1 {
            req.name_prefix.trim().to_string()
        } else {
            format!("{} {}", req.name_prefix.trim(), idx + 1)
        };
        let grid_pos = compute_grid_pos(idx, req.count, existing_count, req.grid_layout.as_ref());
        batch.push((
            id,
            req.profile_id.clone(),
            req.mode_name.clone(),
            name,
            channel_count,
            grid_pos,
            FixtureCalibration::default(),
        ));
    }

    let (mut added, auto_created, outcomes) = auto_patch_batch(
        &existing_show.patch,
        &existing_show.network_outputs.universes,
        batch,
        req.universe,
        req.address,
        req.rollover_split,
    )
    .map_err(|e| ApiError::from_engine_err(e.to_string()))?;

    if let Some(role) = req.role {
        for inst in &mut added {
            inst.role = Some(role);
        }
    }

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

    app.execute_show_command(
        ShowCommand::PatchFixtures {
            added,
            auto_created_universes: auto_created,
        },
        toast,
        cross_warning,
    )
    .map_err(ApiError::from_engine_err)
}

fn compute_grid_pos(
    idx: u16,
    count: u16,
    existing_count: usize,
    layout: Option<&PatchGridLayoutSpec>,
) -> GridPos {
    let default_scale_x = layout
        .and_then(|l| l.scale_x)
        .unwrap_or(0.22)
        .clamp(0.02, 1.0);
    let default_scale_y = layout
        .and_then(|l| l.scale_y)
        .unwrap_or(0.05)
        .clamp(0.02, 1.0);
    let rotation = layout.and_then(|l| l.rotation_deg).unwrap_or(0.0);

    let Some(spec) = layout else {
        let grid_y = (0.15 + ((existing_count + idx as usize) % 6) as f32 * 0.14).min(0.88);
        let grid_x = (0.25 + (((existing_count + idx as usize) / 6) % 3) as f32 * 0.25).min(0.85);
        return GridPos {
            x: grid_x,
            y: grid_y,
            rotation,
            scale_x: 0.30,
            scale_y: 0.05,
        };
    };

    let sx = spec.start_x.unwrap_or(0.15);
    let ex = spec.end_x.unwrap_or(0.85);
    let sy = spec.start_y.unwrap_or(0.25);
    let ey = spec.end_y.unwrap_or(0.75);
    let t = if count <= 1 {
        0.5
    } else {
        (idx as f32) / ((count - 1) as f32)
    };

    match spec.kind {
        GridLayoutKind::Auto => {
            let grid_y = (0.15 + ((existing_count + idx as usize) % 6) as f32 * 0.14).min(0.88);
            let grid_x =
                (0.25 + (((existing_count + idx as usize) / 6) % 3) as f32 * 0.25).min(0.85);
            GridPos {
                x: grid_x,
                y: grid_y,
                rotation,
                scale_x: default_scale_x,
                scale_y: default_scale_y,
            }
        }
        GridLayoutKind::Row => GridPos {
            x: sx + (ex - sx) * t,
            y: sy,
            rotation,
            scale_x: default_scale_x,
            scale_y: default_scale_y,
        },
        GridLayoutKind::Grid => {
            let cols = spec
                .cols
                .unwrap_or_else(|| (count as f32).sqrt().ceil() as u16)
                .max(1);
            let rows = count.div_ceil(cols).max(1);
            let col = idx % cols;
            let row = idx / cols;
            let tx = if cols <= 1 {
                0.5
            } else {
                (col as f32) / ((cols - 1) as f32)
            };
            let ty = if rows <= 1 {
                0.5
            } else {
                (row as f32) / ((rows - 1) as f32)
            };
            GridPos {
                x: sx + (ex - sx) * tx,
                y: sy + (ey - sy) * ty,
                rotation,
                scale_x: default_scale_x,
                scale_y: default_scale_y,
            }
        }
        GridLayoutKind::Arc => {
            let cx = (sx + ex) * 0.5;
            let rx = ((ex - sx).abs() * 0.5).max(0.05);
            let ry = ((ey - sy).abs() * 0.5).max(0.05);
            let angle = std::f32::consts::PI * (1.0 - t); // left -> top -> right semicircle
            GridPos {
                x: cx + rx * angle.cos(),
                y: ey - ry * angle.sin(),
                rotation,
                scale_x: default_scale_x,
                scale_y: default_scale_y,
            }
        }
    }
}

async fn patch_fixtures_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<PatchFixturesRequest>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    patch_fixtures_with_optional_layout(&ctx.app, &req).map(Json)
}

#[derive(Deserialize)]
struct UpdateFixturePatchReq {
    universe: Option<u16>,
    address: Option<u16>,
    #[serde(default)]
    rollover_split: bool,
    grid_pos: Option<GridPos>,
    calibration: Option<FixtureCalibration>,
    role: Option<Option<FixtureRole>>,
    stage_bounds: Option<StageBounds>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    mode_conflict_strategy: Option<ModeSwitchStrategy>,
}

#[derive(Deserialize)]
struct ChangeFixtureModeReq {
    mode: String,
    #[serde(default)]
    strategy: Option<ModeSwitchStrategy>,
    #[serde(default)]
    rollover_split: Option<bool>,
}

async fn change_fixture_mode_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(fixture_id): Path<String>,
    Json(req): Json<ChangeFixtureModeReq>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let rollover = req
        .rollover_split
        .unwrap_or_else(|| ctx.app.rollover_enabled.load(Ordering::Acquire));
    ctx.app
        .change_fixture_mode(
            &fixture_id,
            &req.mode,
            req.strategy.unwrap_or(ModeSwitchStrategy::Strict),
            rollover,
        )
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn update_fixture_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(fixture_id): Path<String>,
    Json(req): Json<UpdateFixturePatchReq>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if req.universe.is_some() ^ req.address.is_some() {
        return Err(ApiError::validation(
            "Both 'universe' and 'address' must be supplied together to move a fixture patch",
            None,
        ));
    }

    let mut snap = ctx
        .app
        .update_fixture_patch_atomic(
            &fixture_id,
            req.universe,
            req.address,
            req.rollover_split,
            req.grid_pos,
            req.calibration,
            req.role,
            req.name,
        )
        .map_err(ApiError::from_engine_err)?;
    if let Some(mode) = req.mode {
        snap = ctx
            .app
            .change_fixture_mode(
                &fixture_id,
                &mode,
                req.mode_conflict_strategy
                    .unwrap_or(ModeSwitchStrategy::Strict),
                req.rollover_split,
            )
            .map_err(ApiError::from_engine_err)?;
    }
    if let Some(sb) = req.stage_bounds {
        snap = ctx
            .app
            .update_fixture_stage_bounds(&fixture_id, sb, None)
            .map_err(ApiError::from_engine_err)?;
    }
    Ok(Json(snap))
}

async fn update_fixture_stage_bounds_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(fixture_id): Path<String>,
    Json(stage_bounds): Json<StageBounds>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .update_fixture_stage_bounds(&fixture_id, stage_bounds, None)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn unpatch_fixture_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(fixture_id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .unpatch_fixture(&fixture_id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn list_groups_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<FixtureGroupDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().groups.clone()))
}

async fn upsert_group_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(group): Json<FixtureGroupDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .upsert_group(group)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn delete_group_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_group(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn list_color_palettes_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<ColorPaletteDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().color_palettes.clone()))
}

async fn upsert_color_palette_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(palette): Json<ColorPaletteDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    validate_color_palette(&palette)?;
    ctx.app
        .upsert_color_palette(palette)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

pub fn validate_hex_color(hex: &str) -> bool {
    let s = hex.trim();
    let bytes = s.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

pub fn validate_color_palette(palette: &ColorPaletteDef) -> Result<(), ApiError> {
    if palette.id.trim().is_empty() || palette.name.trim().is_empty() {
        return Err(ApiError::validation(
            "Color palette 'id' and 'name' must be non-empty",
            None,
        ));
    }
    if !validate_hex_color(&palette.hex_start) || !validate_hex_color(&palette.hex_end) {
        return Err(ApiError::validation(
            "hex_start and hex_end must be valid 6-digit hex colors (#RRGGBB)",
            Some(json!({ "hex_start": palette.hex_start, "hex_end": palette.hex_end })),
        ));
    }
    for (i, c) in palette.colors.iter().enumerate() {
        if !validate_hex_color(c) {
            return Err(ApiError::validation(
                format!("colors[{i}] ('{c}') is not a valid #RRGGBB hex color"),
                Some(json!({ "index": i, "value": c })),
            ));
        }
    }
    Ok(())
}

async fn delete_color_palette_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_color_palette(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn list_dimmer_palettes_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<DimmerPaletteDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().dimmer_palettes.clone()))
}

async fn upsert_dimmer_palette_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(palette): Json<DimmerPaletteDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if !(0.0..=1.0).contains(&palette.value_start) || !(0.0..=1.0).contains(&palette.value_end) {
        return Err(ApiError::validation(
            "Dimmer palette values must be in range [0.0, 1.0]",
            Some(json!({
                "value_start": palette.value_start,
                "value_end": palette.value_end
            })),
        ));
    }
    ctx.app
        .upsert_dimmer_palette(palette)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn delete_dimmer_palette_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_dimmer_palette(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn list_position_palettes_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<PositionPaletteDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().position_palettes.clone()))
}

async fn upsert_position_palette_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(palette): Json<PositionPaletteDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if !(0.0..=1.0).contains(&palette.pan) || !(0.0..=1.0).contains(&palette.tilt) {
        return Err(ApiError::validation(
            "Position palette pan and tilt must be in range [0.0, 1.0]",
            Some(json!({ "pan": palette.pan, "tilt": palette.tilt })),
        ));
    }
    ctx.app
        .upsert_position_palette(palette)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn delete_position_palette_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_position_palette(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn list_beam_palettes_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<BeamPaletteDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().beam_palettes.clone()))
}

async fn upsert_beam_palette_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(palette): Json<BeamPaletteDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .upsert_beam_palette(palette)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn delete_beam_palette_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_beam_palette(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn list_fx_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<FxBlockDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().fx_library.clone()))
}

async fn upsert_fx_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(block): Json<FxBlockDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .upsert_fx_block(block)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn delete_fx_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_fx_block(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn list_scenes_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<SceneDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().scenes.clone()))
}

async fn upsert_scene_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(scene): Json<SceneDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .upsert_scene(scene)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn delete_scene_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_scene(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

// ---------- Timelines & Clip Snapping ----------

async fn list_timelines_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<TimelineDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().timelines.clone()))
}

async fn upsert_timeline_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(timeline): Json<TimelineDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .upsert_timeline(timeline, None)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn delete_timeline_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_timeline(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClipSnapMode {
    #[default]
    None,
    Beat,
    Bar,
    Kick,
    Snare,
    AnyTransient,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PlaceTimelineClipsRequest {
    pub track_id: String,
    #[serde(default)]
    pub track_name: Option<String>,
    #[serde(default)]
    pub track_type: Option<TrackType>,
    #[serde(default)]
    pub target_group: Option<String>,
    #[serde(default)]
    pub snap_to: ClipSnapMode,
    #[serde(default)]
    pub transients: Vec<TransientMarker>,
    #[serde(default)]
    pub replace_track_clips: bool,
    pub clips: Vec<ClipDef>,
}

fn snap_time_to_mode(
    t_sec: f64,
    mode: ClipSnapMode,
    tl: &TimelineDef,
    fallback_bpm: f32,
    transients: &[TransientMarker],
) -> f64 {
    let t = t_sec.max(0.0);
    match mode {
        ClipSnapMode::None => t,
        ClipSnapMode::Beat => {
            let beat = beat_at_time(&tl.tempo_map, fallback_bpm, tl.grid_offset_sec, t).round();
            time_at_beat(
                &tl.tempo_map,
                fallback_bpm,
                tl.grid_offset_sec,
                beat.max(0.0),
            )
            .max(0.0)
        }
        ClipSnapMode::Bar => {
            let beat = beat_at_time(&tl.tempo_map, fallback_bpm, tl.grid_offset_sec, t);
            let bar_beat = (beat / 4.0).round() * 4.0;
            time_at_beat(
                &tl.tempo_map,
                fallback_bpm,
                tl.grid_offset_sec,
                bar_beat.max(0.0),
            )
            .max(0.0)
        }
        ClipSnapMode::Kick | ClipSnapMode::Snare | ClipSnapMode::AnyTransient => {
            let desired = match mode {
                ClipSnapMode::Kick => Some(TransientBand::Kick),
                ClipSnapMode::Snare => Some(TransientBand::Snare),
                _ => None,
            };
            transients
                .iter()
                .filter(|m| desired.is_none_or(|b| m.band == b))
                .min_by(|a, b| (a.time_sec - t).abs().total_cmp(&(b.time_sec - t).abs()))
                .map(|m| m.time_sec.max(0.0))
                .unwrap_or(t)
        }
    }
}

/// Shared validated helper used by both HTTP `POST /api/v1/show/timelines/:id/clips`
/// and MCP `place_timeline_clips`.
pub fn place_timeline_clips_on_state(
    app: &AppState,
    timeline_id: &str,
    req: &PlaceTimelineClipsRequest,
) -> Result<ShowSnapshotDto, ApiError> {
    if req.track_id.trim().is_empty() {
        return Err(ApiError::validation("track_id must not be empty", None));
    }
    if req.clips.is_empty() {
        return Err(ApiError::validation("clips array must not be empty", None));
    }
    for (idx, clip) in req.clips.iter().enumerate() {
        if !clip.start_sec.is_finite() || clip.start_sec < 0.0 {
            return Err(ApiError::validation(
                format!("clips[{idx}].start_sec must be finite and >= 0.0"),
                None,
            ));
        }
        if !clip.duration_sec.is_finite() || clip.duration_sec <= 0.0 {
            return Err(ApiError::validation(
                format!("clips[{idx}].duration_sec must be finite and > 0.0"),
                None,
            ));
        }
    }

    let (mut timeline, fallback_bpm) = {
        let show = app.show_state.read();
        let tl = show
            .timelines
            .iter()
            .find(|t| t.id == timeline_id)
            .cloned()
            .ok_or_else(|| ApiError::not_found(format!("timeline '{timeline_id}' not found")))?;
        (tl, show.bpm)
    };

    let mut snapped_clips = Vec::with_capacity(req.clips.len());
    for mut clip in req.clips.clone() {
        clip.start_sec = snap_time_to_mode(
            clip.start_sec,
            req.snap_to,
            &timeline,
            fallback_bpm,
            &req.transients,
        );
        let end_sec = clip.start_sec + clip.duration_sec;
        if end_sec > timeline.duration_sec {
            timeline.duration_sec = end_sec;
        }
        snapped_clips.push(clip);
    }

    if let Some(track) = timeline.tracks.iter_mut().find(|t| t.id == req.track_id) {
        if let Some(ref name) = req.track_name {
            track.name = name.clone();
        }
        if let Some(tt) = req.track_type {
            track.track_type = tt;
        }
        if req.target_group.is_some() {
            track.target_group = req.target_group.clone();
        }
        if req.replace_track_clips {
            track.clips.clear();
        }
        track.clips.extend(snapped_clips);
        track
            .clips
            .sort_by(|a, b| a.start_sec.total_cmp(&b.start_sec));
    } else {
        snapped_clips.sort_by(|a, b| a.start_sec.total_cmp(&b.start_sec));
        timeline.tracks.push(TrackDef {
            id: req.track_id.clone(),
            name: req
                .track_name
                .clone()
                .unwrap_or_else(|| req.track_id.clone()),
            track_type: req.track_type.unwrap_or(TrackType::Effect),
            target_group: req.target_group.clone(),
            height_px: None,
            clips: snapped_clips,
        });
    }

    app.upsert_timeline(timeline, None)
        .map_err(ApiError::from_engine_err)
}

async fn place_timeline_clips_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(timeline_id): Path<String>,
    Json(req): Json<PlaceTimelineClipsRequest>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    place_timeline_clips_on_state(&ctx.app, &timeline_id, &req).map(Json)
}

#[derive(Deserialize)]
struct AnalyzeAudioReq {
    #[serde(default)]
    wav_path: Option<String>,
    #[serde(default)]
    synthetic_bpm: Option<f32>,
    #[serde(default)]
    synthetic_duration_sec: Option<f64>,
    #[serde(default = "default_sensitivity")]
    transient_sensitivity: f32,
}

fn default_sensitivity() -> f32 {
    0.65
}

async fn analyze_timeline_audio_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(timeline_id): Path<String>,
    Json(req): Json<AnalyzeAudioReq>,
) -> Result<Json<AudioAnalysisResult>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let wav_path = req.wav_path.or_else(|| {
        ctx.app
            .show_state
            .read()
            .timelines
            .iter()
            .find(|t| t.id == timeline_id)
            .and_then(|t| {
                t.audio_track
                    .as_ref()
                    .and_then(|a| a.abs_fallback.clone().or_else(|| Some(a.file.clone())))
                    .or_else(|| {
                        t.tracks
                            .iter()
                            .flat_map(|tr| tr.clips.iter())
                            .find_map(|c| c.audio_file.clone())
                    })
            })
    });
    ctx.app
        .analyze_audio(
            wav_path,
            req.synthetic_bpm,
            req.synthetic_duration_sec,
            req.transient_sensitivity.clamp(0.0, 1.0),
        )
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

// ---------- OFL Fixtures ----------

async fn list_fixtures_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<FixtureSummary>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.fixture_library.read().list_summaries()))
}

async fn get_fixture_detail_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<FixtureDetail>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let normalized = id.trim_start_matches('/');
    ctx.app
        .get_fixture_profile(normalized)
        .map(Json)
        .map_err(|_| ApiError::not_found(format!("OFL fixture '{normalized}' not found")))
}

#[derive(Deserialize, Default)]
struct FixtureSearchQueryParams {
    q: Option<String>,
    query: Option<String>,
    source: Option<String>,
    category: Option<String>,
    min_channels: Option<usize>,
    max_channels: Option<usize>,
    limit: Option<usize>,
    offset: Option<usize>,
}

async fn search_fixture_database_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Query(params): Query<FixtureSearchQueryParams>,
) -> Result<Json<CatalogSearchResult>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let query = CatalogSearchQuery {
        query: params.q.or(params.query),
        source: params.source,
        category: params.category,
        min_channels: params.min_channels,
        max_channels: params.max_channels,
        favorites_only: false,
        favorite_ids: vec![],
        only_ids: None,
        limit: params.limit,
        offset: params.offset,
    };
    Ok(Json(ctx.app.search_fixture_database(&query)))
}

#[derive(Deserialize)]
struct CloneFixtureReq {
    source_id: String,
    slug: Option<String>,
    new_name: Option<String>,
}

async fn clone_fixture_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<CloneFixtureReq>,
) -> Result<(StatusCode, Json<FixtureDetail>), ApiError> {
    ctx.check_auth(&headers, None)?;
    let detail = ctx
        .app
        .clone_fixture_from_database(&req.source_id, req.slug.as_deref(), req.new_name.as_deref())
        .map_err(ApiError::from_engine_err)?;
    Ok((StatusCode::CREATED, Json(detail)))
}

pub(crate) fn decode_base64_standard(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            break;
        }
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("invalid base64 character in fixture import payload".to_string()),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

#[derive(Deserialize)]
struct ImportFixtureReq {
    path: Option<String>,
    file_name: Option<String>,
    content_text: Option<String>,
    content_base64: Option<String>,
    slug: Option<String>,
}

async fn import_fixture_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<ImportFixtureReq>,
) -> Result<(StatusCode, Json<ImportedFixtureDto>), ApiError> {
    ctx.check_auth(&headers, None)?;
    if let Some(p) = req.path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let dto = ctx
            .app
            .import_fixture_path(&PathBuf::from(p), req.slug.as_deref())
            .map_err(ApiError::from_engine_err)?;
        return Ok((StatusCode::CREATED, Json(dto)));
    }
    let file_name = req.file_name.as_deref().unwrap_or("fixture.json");
    let bytes = if let Some(b64) = req.content_base64.as_deref() {
        decode_base64_standard(b64).map_err(|e| ApiError::validation(e, None))?
    } else if let Some(txt) = req.content_text.as_deref() {
        txt.as_bytes().to_vec()
    } else {
        return Err(ApiError::validation(
            "Provide either 'path', 'content_text', or 'content_base64' to import a fixture",
            None,
        ));
    };
    let dto = ctx
        .app
        .import_fixture_bytes(file_name, &bytes, req.slug.as_deref())
        .map_err(ApiError::from_engine_err)?;
    Ok((StatusCode::CREATED, Json(dto)))
}

async fn list_creator_templates_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<CreatorTemplateInfo>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(list_creator_templates()))
}

async fn compile_fixture_creator_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(spec): Json<FixtureCreatorSpec>,
) -> Result<Json<CompiledCreatorFixture>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(AppState::compile_fixture_creator_spec(&spec)))
}

#[derive(Deserialize)]
struct ParseFixtureCreatorReq {
    id_or_json: String,
}

async fn parse_fixture_creator_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<ParseFixtureCreatorReq>,
) -> Result<Json<FixtureCreatorSpec>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .parse_fixture_creator_spec(&req.id_or_json)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

#[derive(Deserialize)]
struct ValidateFixtureReq {
    raw_json: String,
}

async fn validate_fixture_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<ValidateFixtureReq>,
) -> Result<Json<FixtureValidationResult>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(AppState::validate_fixture(&req.raw_json)))
}

#[derive(Deserialize)]
struct SaveFixtureReq {
    slug: String,
    raw_json: String,
}

async fn save_fixture_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<SaveFixtureReq>,
) -> Result<(StatusCode, Json<FixtureDetail>), ApiError> {
    ctx.check_auth(&headers, None)?;
    let detail = ctx
        .app
        .save_fixture(&req.slug, &req.raw_json)
        .map_err(|issues| {
            ApiError::validation(
                "OFL fixture validation failed",
                Some(serde_json::to_value(issues).unwrap_or(Value::Null)),
            )
        })?;
    Ok((StatusCode::CREATED, Json(detail)))
}

#[derive(Serialize)]
struct DeleteFixtureResp {
    deleted: String,
}

async fn delete_fixture_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<DeleteFixtureResp>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let normalized = id.trim_start_matches('/').to_string();
    ctx.app
        .delete_user_fixture(&normalized)
        .map_err(ApiError::from_engine_err)?;
    Ok(Json(DeleteFixtureResp {
        deleted: normalized,
    }))
}

// ---------- Portable .takt.zip Bundles ----------

#[derive(Deserialize)]
struct BundlePathReq {
    path: String,
}

async fn export_bundle_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<BundlePathReq>,
) -> Result<Json<BundleExportResponseDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if req.path.trim().is_empty() {
        return Err(ApiError::validation("path must not be empty", None));
    }
    let target = PathBuf::from(req.path.trim());
    let report = ctx
        .app
        .export_show_bundle_to_path(&target)
        .map_err(ApiError::from_engine_err)?;
    Ok(Json(BundleExportResponseDto {
        path: normalize_display_path(&target),
        report,
    }))
}

async fn import_bundle_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<BundlePathReq>,
) -> Result<Json<BundleImportResponseDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if req.path.trim().is_empty() {
        return Err(ApiError::validation("path must not be empty", None));
    }
    let target = PathBuf::from(req.path.trim());
    ctx.app
        .import_show_bundle_from_path(&target, None)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

// ---------- MIDI Banking, Soft-Takeover & Presets (Drop 8) ----------

#[derive(Deserialize)]
struct MidiBankReq {
    bank: u8,
}

async fn runtime_midi_bank_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<MidiBankReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if req.bank >= 8 {
        return Err(ApiError::validation("bank must be in 0..=7", None));
    }
    Ok(Json(ctx.app.set_midi_bank(req.bank)))
}

#[derive(Deserialize)]
struct MidiSoftTakeoverReq {
    enabled: bool,
}

async fn runtime_midi_soft_takeover_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<MidiSoftTakeoverReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_midi_soft_takeover(req.enabled)))
}

async fn list_midi_presets_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<MidiControllerPresetInfo>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.list_midi_presets()))
}

#[derive(Deserialize)]
struct ApplyMidiPresetReq {
    preset_id: MidiControllerPresetId,
    #[serde(default = "default_true")]
    replace_existing: bool,
}

fn default_true() -> bool {
    true
}

async fn apply_midi_preset_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<ApplyMidiPresetReq>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .apply_midi_preset(req.preset_id, req.replace_existing)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

// ---------- Hazer / Fogger Safety Lanes (Drop 8) ----------

async fn list_hazer_lanes_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<HazerLaneDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.show_state.read().hazer_lanes.clone()))
}

async fn upsert_hazer_lane_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(lane): Json<HazerLaneDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .upsert_hazer_lane(lane)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn delete_hazer_lane_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .delete_hazer_lane(&id)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

#[derive(Deserialize)]
struct HazerArmReq {
    armed: bool,
}

async fn runtime_hazer_arm_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<HazerArmReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_hazer_armed(&id, req.armed)))
}

#[derive(Deserialize)]
struct HazerLevelsReq {
    output_level: Option<f32>,
    fan_level: Option<f32>,
}

async fn runtime_hazer_levels_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<HazerLevelsReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_hazer_levels(
        &id,
        req.output_level,
        req.fan_level,
    )))
}

#[derive(Deserialize)]
struct HazerBurstReq {
    duration_sec: Option<f32>,
    level: Option<f32>,
}

async fn runtime_hazer_burst_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<HazerBurstReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .trigger_hazer_burst(&id, req.duration_sec, req.level)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn runtime_hazer_stop_burst_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.stop_hazer_burst(&id)))
}

async fn runtime_hazer_disarm_all_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.disarm_all_hazers()))
}

#[derive(Deserialize)]
struct LivePositionReq {
    #[serde(default = "default_target_all")]
    target: String,
    pan: f32,
    tilt: f32,
}

fn default_target_all() -> String {
    "all".to_string()
}

#[derive(Deserialize)]
struct ClearTargetQuery {
    target: Option<String>,
}

async fn runtime_set_position_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<LivePositionReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if !(0.0..=1.0).contains(&req.pan) || !(0.0..=1.0).contains(&req.tilt) {
        return Err(ApiError::validation(
            "pan and tilt must be in range [0.0, 1.0]",
            Some(json!({ "pan": req.pan, "tilt": req.tilt })),
        ));
    }
    Ok(Json(
        ctx.app
            .set_live_position_override(req.target, req.pan, req.tilt),
    ))
}

async fn runtime_clear_position_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Query(q): Query<ClearTargetQuery>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.clear_live_position_override(q.target)))
}

#[derive(Deserialize)]
struct LiveBeamReq {
    #[serde(default = "default_target_all")]
    target: String,
    #[serde(flatten)]
    beam: LiveBeamOverride,
}

async fn runtime_set_beam_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<LiveBeamReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_live_beam_override(req.target, req.beam)))
}

async fn runtime_clear_beam_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Query(q): Query<ClearTargetQuery>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.clear_live_beam_override(q.target)))
}

#[derive(Deserialize, Default)]
struct RdmDiscoverReq {
    net: Option<u8>,
    addresses: Option<Vec<u8>>,
    target_ip: Option<String>,
}

async fn runtime_rdm_discover_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    req: Option<Json<RdmDiscoverReq>>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let body = req.map(|Json(v)| v).unwrap_or_default();
    ctx.app
        .rdm_discover(body.net, body.addresses, body.target_ip)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

async fn runtime_rdm_list_devices_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx.app.snapshot();
    Ok(Json(json!({
        "devices": snap.discovered_rdm_devices
    })))
}

#[derive(Deserialize)]
struct RdmAddressReq {
    dmx_address: u16,
}

async fn runtime_rdm_set_address_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(uid): Path<String>,
    Json(req): Json<RdmAddressReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .rdm_set_dmx_address(&uid, req.dmx_address)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

#[derive(Deserialize)]
struct RdmPersonalityReq {
    personality: u8,
}

async fn runtime_rdm_set_personality_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(uid): Path<String>,
    Json(req): Json<RdmPersonalityReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .rdm_set_personality(&uid, req.personality)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}

#[derive(Deserialize)]
struct RdmIdentifyReq {
    identify: bool,
}

async fn runtime_rdm_set_identify_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(uid): Path<String>,
    Json(req): Json<RdmIdentifyReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    ctx.app
        .rdm_set_identify(&uid, req.identify)
        .map(Json)
        .map_err(ApiError::from_engine_err)
}
