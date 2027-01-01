use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;

use taktlight_engine::show::xml::LiveFaderDef;

use crate::api::schemas::ApiError;
use crate::api::ApiRouterState;
use crate::state::{EngineSnapshotDto, ShowSnapshotDto};

pub(crate) fn attach_live_console_routes(router: Router<ApiRouterState>) -> Router<ApiRouterState> {
    router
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
