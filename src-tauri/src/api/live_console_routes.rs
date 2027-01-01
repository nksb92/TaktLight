use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;

use taktlight_engine::show::xml::{LiveColorListDef, LiveFaderDef, LiveTabDef};

use crate::api::schemas::ApiError;
use crate::api::ApiRouterState;
use crate::state::{EngineSnapshotDto, ShowSnapshotDto};

pub(crate) fn attach_live_console_routes(router: Router<ApiRouterState>) -> Router<ApiRouterState> {
    let router = router
        .route(
            "/api/v1/show/live-faders",
            get(list_live_faders_handler).put(upsert_live_fader_handler),
        )
        .route(
            "/api/v1/show/live-faders/reorder",
            post(reorder_live_faders_handler),
        )
        .route(
            "/api/v1/show/live-faders/:id",
            delete(delete_live_fader_handler),
        )
        .route(
            "/api/v1/runtime/faders/:id",
            post(runtime_set_live_fader_handler),
        )
        .route(
            "/api/v1/show/color-lists",
            get(list_color_lists_handler).put(upsert_color_list_handler),
        )
        .route(
            "/api/v1/show/color-lists/:id",
            delete(delete_color_list_handler),
        )
        .route(
            "/api/v1/show/color-lists/active",
            post(set_active_color_list_handler),
        )
        .route(
            "/api/v1/runtime/color-mix/var",
            post(runtime_set_color_var_handler),
        )
        .route(
            "/api/v1/runtime/color-mix/override",
            post(runtime_set_color_override_handler),
        )
        .route(
            "/api/v1/runtime/color-mix/release",
            post(runtime_release_color_override_handler),
        )
        .route(
            "/api/v1/runtime/cue-list/load",
            post(runtime_cue_list_load_handler),
        )
        .route(
            "/api/v1/runtime/cue-list/go",
            post(runtime_cue_list_go_handler),
        )
        .route(
            "/api/v1/runtime/cue-list/back",
            post(runtime_cue_list_back_handler),
        )
        .route(
            "/api/v1/runtime/cue-list/jump",
            post(runtime_cue_list_jump_handler),
        )
        .route(
            "/api/v1/runtime/cue-list/stop",
            post(runtime_cue_list_stop_handler),
        )
        .route(
            "/api/v1/show/live-tabs",
            get(list_live_tabs_handler).put(upsert_live_tab_handler),
        )
        .route(
            "/api/v1/show/live-tabs/reorder",
            post(reorder_live_tabs_handler),
        )
        .route(
            "/api/v1/show/live-tabs/:id",
            delete(delete_live_tab_handler),
        );
    super::external_control_routes::attach_external_control_routes(router)
}

async fn list_live_faders_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<LiveFaderDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx.app.build_show_snapshot(None, false);
    Ok(Json(snap.show.live_faders))
}

async fn upsert_live_fader_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(fader): Json<LiveFaderDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .upsert_live_fader(fader)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

async fn delete_live_fader_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .delete_live_fader(&id)
        .map_err(|e| ApiError::not_found(e))?;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct ReorderFadersReq {
    ordered_ids: Vec<String>,
}

async fn reorder_live_faders_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<ReorderFadersReq>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .reorder_live_faders(req.ordered_ids)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct SetLiveFaderReq {
    value: f32,
}

async fn runtime_set_live_fader_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<SetLiveFaderReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if !req.value.is_finite() || !(0.0..=1.0).contains(&req.value) {
        return Err(ApiError::validation(
            "value must be in range [0.0, 1.0]",
            Some(json!({ "value": req.value })),
        ));
    }
    let snap = ctx
        .app
        .set_live_fader(id, req.value, None)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

async fn list_color_lists_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<LiveColorListDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx.app.build_show_snapshot(None, false);
    Ok(Json(snap.show.color_lists))
}

async fn upsert_color_list_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(list): Json<LiveColorListDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .upsert_color_list(list)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

async fn delete_color_list_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .delete_color_list(&id)
        .map_err(|e| ApiError::not_found(e))?;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct SetActiveColorListReq {
    list_id: Option<String>,
}

async fn set_active_color_list_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<SetActiveColorListReq>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .set_active_color_list(req.list_id)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct SetColorVarReq {
    slot: String,
    hex: String,
}

async fn runtime_set_color_var_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<SetColorVarReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .set_live_color_var(&req.slot, req.hex)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct SetColorOverrideReq {
    target_group: String,
    hex: String,
    fade_sec: Option<f32>,
}

async fn runtime_set_color_override_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<SetColorOverrideReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .set_color_mix_override(req.target_group, req.hex, req.fade_sec)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct ReleaseColorOverrideReq {
    target_group: Option<String>,
    fade_sec: Option<f32>,
}

async fn runtime_release_color_override_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<ReleaseColorOverrideReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = match req.target_group {
        Some(grp) if !grp.trim().is_empty() => {
            ctx.app.release_color_mix_override(grp, req.fade_sec)
        }
        _ => ctx.app.clear_color_mix_overrides(req.fade_sec),
    };
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct CueListLoadReq {
    scene_id: Option<String>,
}

async fn runtime_cue_list_load_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<CueListLoadReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.cue_list_load(req.scene_id)))
}

#[derive(Deserialize, Default)]
struct CueFadeReq {
    fade_sec: Option<f32>,
}

async fn runtime_cue_list_go_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    req: Option<Json<CueFadeReq>>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let fade = req.and_then(|Json(r)| r.fade_sec);
    let snap = ctx
        .app
        .cue_list_go(fade)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

async fn runtime_cue_list_back_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    req: Option<Json<CueFadeReq>>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let fade = req.and_then(|Json(r)| r.fade_sec);
    let snap = ctx
        .app
        .cue_list_back(fade)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct CueJumpReq {
    step_index: usize,
    fade_sec: Option<f32>,
}

async fn runtime_cue_list_jump_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<CueJumpReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .cue_list_jump(req.step_index, req.fade_sec)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

async fn runtime_cue_list_stop_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    req: Option<Json<CueFadeReq>>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let fade = req.and_then(|Json(r)| r.fade_sec);
    Ok(Json(ctx.app.cue_list_stop(fade)))
}

async fn list_live_tabs_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Vec<LiveTabDef>>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx.app.build_show_snapshot(None, false);
    Ok(Json(snap.show.live_tabs))
}

async fn upsert_live_tab_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(tab): Json<LiveTabDef>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .upsert_live_tab(tab)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

async fn delete_live_tab_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .delete_live_tab(&id)
        .map_err(|e| ApiError::not_found(e))?;
    Ok(Json(snap))
}

#[derive(Deserialize)]
struct ReorderTabsReq {
    ordered_ids: Vec<String>,
}

async fn reorder_live_tabs_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<ReorderTabsReq>,
) -> Result<Json<ShowSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let snap = ctx
        .app
        .reorder_live_tabs(req.ordered_ids)
        .map_err(|e| ApiError::validation(e, None))?;
    Ok(Json(snap))
}

pub(crate) fn live_console_openapi_paths() -> serde_json::Map<String, serde_json::Value> {
    let ok = |desc: &str| {
        json!({
            "200": { "description": desc },
            "400": { "$ref": "#/components/responses/ApiError" },
            "401": { "$ref": "#/components/responses/ApiError" }
        })
    };
    let mut map = serde_json::Map::new();
    map.insert(
        "/api/v1/show/live-faders".to_string(),
        json!({
            "get": {
                "tags": ["Show Authoring"],
                "operationId": "listLiveFaders",
                "summary": "List configured Live Faders (Raw DMX, Scene Intensity, Group Dimmer)",
                "responses": ok("LiveFaderDef array")
            },
            "put": {
                "tags": ["Show Authoring"],
                "operationId": "upsertLiveFader",
                "summary": "Create or update a Live Fader (priority 0..=10, default 5; 8..=10 Pass 2 override)",
                "responses": ok("Updated ShowSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/show/live-faders/{id}".to_string(),
        json!({
            "delete": {
                "tags": ["Show Authoring"],
                "operationId": "deleteLiveFader",
                "summary": "Delete a Live Fader",
                "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                "responses": ok("Updated ShowSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/show/live-faders/reorder".to_string(),
        json!({
            "post": {
                "tags": ["Show Authoring"],
                "operationId": "reorderLiveFaders",
                "summary": "Reorder Live Faders in the Live Fader Bank",
                "responses": ok("Updated ShowSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/faders/{id}".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "setLiveFader",
                "summary": "Set a Live Fader level (0.0..=1.0; 0.0 releases Raw DMX and Scene Intensity faders)",
                "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/show/color-lists".to_string(),
        json!({
            "get": {
                "tags": ["Show Authoring"],
                "operationId": "listColorLists",
                "summary": "List user-authored Live Color Mix swatch lists",
                "responses": ok("LiveColorListDef array")
            },
            "put": {
                "tags": ["Show Authoring"],
                "operationId": "upsertColorList",
                "summary": "Create or update a Live Color Mix swatch list",
                "responses": ok("Updated ShowSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/show/color-lists/{id}".to_string(),
        json!({
            "delete": {
                "tags": ["Show Authoring"],
                "operationId": "deleteColorList",
                "summary": "Delete a Live Color Mix swatch list",
                "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                "responses": ok("Updated ShowSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/color-mix/var".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "setLiveColorVar",
                "summary": "Set live MAIN or ACCENT color variable hex (resolved by var:main and var:accent in FX)",
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/color-mix/override".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "setColorMixOverride",
                "summary": "Set LTP Color Mix override for ALL or a fixture group (protects WW/dimmer-only fixtures)",
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/color-mix/release".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "releaseColorMixOverride",
                "summary": "Smoothly release one or all Live Color Mix overrides",
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/cue-list/load".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "cueListLoad",
                "summary": "Load a Manual Cue List scene into the Live Cue List player",
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/cue-list/go".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "cueListGo",
                "summary": "Trigger GO to smoothly crossfade to the next cue in the loaded Manual Cue List",
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/cue-list/back".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "cueListBack",
                "summary": "Step BACK to the previous cue in the loaded Manual Cue List",
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/cue-list/jump".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "cueListJump",
                "summary": "Jump directly to a specific cue index with smooth crossfade",
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/runtime/cue-list/stop".to_string(),
        json!({
            "post": {
                "tags": ["Live Runtime"],
                "operationId": "cueListStop",
                "summary": "Smoothly stop all active Manual Cue List steps",
                "responses": ok("EngineSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/show/live-tabs".to_string(),
        json!({
            "get": {
                "tags": ["Show Authoring"],
                "operationId": "listLiveTabs",
                "summary": "List Live Grid Pages",
                "responses": ok("LiveTabDef array")
            },
            "put": {
                "tags": ["Show Authoring"],
                "operationId": "upsertLiveTab",
                "summary": "Create or update a Live Grid Page (2D scene, label, and fader tiles)",
                "responses": ok("Updated ShowSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/show/live-tabs/{id}".to_string(),
        json!({
            "delete": {
                "tags": ["Show Authoring"],
                "operationId": "deleteLiveTab",
                "summary": "Delete a Custom Live Tab",
                "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                "responses": ok("Updated ShowSnapshotDto")
            }
        }),
    );
    map.insert(
        "/api/v1/show/live-tabs/reorder".to_string(),
        json!({
            "post": {
                "tags": ["Show Authoring"],
                "operationId": "reorderLiveTabs",
                "summary": "Reorder Custom Live Tabs",
                "responses": ok("Updated ShowSnapshotDto")
            }
        }),
    );
    map
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::routes::build_api_router;
    use crate::AppState;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use tower::ServiceExt;

    #[tokio::test]
    async fn live_faders_rest_crud_and_runtime_value_roundtrip() {
        let app = AppState::new(false);
        let router = build_api_router(ApiRouterState {
            app,
            port: 0,
            bearer_token: None,
            ws_clients: std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0)),
        });

        let put_req = Request::builder()
            .method("PUT")
            .uri("/api/v1/show/live-faders")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "id": "fdr_mirror",
                    "name": "Mirrorball Motor",
                    "source": {
                        "kind": "raw_dmx",
                        "channels": [{ "universe": 1, "channel": 50 }],
                        "merge_mode": "ltp"
                    },
                    "priority": 9
                })
                .to_string(),
            ))
            .unwrap();
        let put_res = router.clone().oneshot(put_req).await.unwrap();
        assert_eq!(put_res.status(), StatusCode::OK);

        let set_req = Request::builder()
            .method("POST")
            .uri("/api/v1/runtime/faders/fdr_mirror")
            .header("content-type", "application/json")
            .body(Body::from(json!({ "value": 0.75 }).to_string()))
            .unwrap();
        let set_res = router.clone().oneshot(set_req).await.unwrap();
        assert_eq!(set_res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(set_res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let snap: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!((snap["live_fader_values"]["fdr_mirror"].as_f64().unwrap() - 0.75).abs() < 1e-3);

        let del_req = Request::builder()
            .method("DELETE")
            .uri("/api/v1/show/live-faders/fdr_mirror")
            .body(Body::empty())
            .unwrap();
        let del_res = router.oneshot(del_req).await.unwrap();
        assert_eq!(del_res.status(), StatusCode::OK);
    }
}
