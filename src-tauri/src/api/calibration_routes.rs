use std::collections::BTreeMap;

use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::Json;
use serde::Deserialize;
use serde_json::json;

use taktlight_engine::show::xml::PositionFixtureOverride;
use taktlight_engine::state::runtime::{
    AimHighlightRuntime, CalibrationPreviewRuntime, LiveBeamOverride,
};

use crate::api::schemas::ApiError;
use crate::api::ApiRouterState;
use crate::state::EngineSnapshotDto;

fn default_target_all() -> String {
    "all".to_string()
}

fn default_true_flag() -> bool {
    true
}

#[derive(Deserialize)]
pub(crate) struct ClearTargetQuery {
    pub target: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct LivePositionReq {
    #[serde(default = "default_target_all")]
    pub target: String,
    pub pan: f32,
    pub tilt: f32,
    #[serde(default)]
    pub pan_fan: f32,
    #[serde(default)]
    pub tilt_fan: f32,
    #[serde(default)]
    pub fixture_overrides: BTreeMap<String, PositionFixtureOverride>,
}

pub(crate) async fn runtime_set_position_handler(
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
    if !(-1.0..=1.0).contains(&req.pan_fan) || !(-1.0..=1.0).contains(&req.tilt_fan) {
        return Err(ApiError::validation(
            "pan_fan and tilt_fan must be in range [-1.0, 1.0]",
            Some(json!({ "pan_fan": req.pan_fan, "tilt_fan": req.tilt_fan })),
        ));
    }
    Ok(Json(ctx.app.set_live_position_override_ex(
        req.target,
        req.pan,
        req.tilt,
        req.pan_fan,
        req.tilt_fan,
        req.fixture_overrides,
    )))
}

pub(crate) async fn runtime_clear_position_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Query(q): Query<ClearTargetQuery>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.clear_live_position_override(q.target)))
}

#[derive(Deserialize)]
pub(crate) struct LiveBeamReq {
    #[serde(default = "default_target_all")]
    pub target: String,
    #[serde(flatten)]
    pub beam: LiveBeamOverride,
}

pub(crate) async fn runtime_set_beam_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<LiveBeamReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_live_beam_override(req.target, req.beam)))
}

pub(crate) async fn runtime_clear_beam_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Query(q): Query<ClearTargetQuery>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.clear_live_beam_override(q.target)))
}

#[derive(Deserialize)]
pub(crate) struct AimHighlightReq {
    pub focused_fixture_id: String,
    #[serde(default)]
    pub group_fixture_ids: Vec<String>,
    #[serde(default = "default_true_flag")]
    pub dim_others: bool,
}

pub(crate) async fn runtime_set_aim_highlight_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<AimHighlightReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if req.focused_fixture_id.trim().is_empty() {
        return Err(ApiError::validation(
            "focused_fixture_id must be non-empty",
            None,
        ));
    }
    Ok(Json(ctx.app.set_aim_highlight(Some(AimHighlightRuntime {
        focused_fixture_id: req.focused_fixture_id,
        group_fixture_ids: req.group_fixture_ids,
        dim_others: req.dim_others,
    }))))
}

pub(crate) async fn runtime_clear_aim_highlight_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_aim_highlight(None)))
}

#[derive(Deserialize)]
pub(crate) struct CalibrationPreviewReq {
    pub fixture_ids: Vec<String>,
    pub pan: f32,
    pub tilt: f32,
    #[serde(default)]
    pub mirrored_pan_fixture_ids: Vec<String>,
}

pub(crate) async fn runtime_set_calibration_preview_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<CalibrationPreviewReq>,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    if req.fixture_ids.is_empty() {
        return Err(ApiError::validation(
            "fixture_ids must contain at least one fixture id",
            None,
        ));
    }
    if !(0.0..=1.0).contains(&req.pan) || !(0.0..=1.0).contains(&req.tilt) {
        return Err(ApiError::validation(
            "pan and tilt must be in range [0.0, 1.0]",
            Some(json!({ "pan": req.pan, "tilt": req.tilt })),
        ));
    }
    Ok(Json(ctx.app.set_calibration_preview(Some(
        CalibrationPreviewRuntime {
            fixture_ids: req.fixture_ids,
            pan: req.pan,
            tilt: req.tilt,
            mirrored_pan_fixture_ids: req.mirrored_pan_fixture_ids,
        },
    ))))
}

pub(crate) async fn runtime_clear_calibration_preview_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<EngineSnapshotDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(ctx.app.set_calibration_preview(None)))
}

pub(crate) fn moving_head_openapi_paths() -> Vec<(String, serde_json::Value)> {
    let ok_json = |desc: &str| {
        json!({
            "200": { "description": desc },
            "400": { "$ref": "#/components/responses/ApiError" },
            "401": { "$ref": "#/components/responses/ApiError" }
        })
    };
    let json_body = |schema: serde_json::Value, example: serde_json::Value| {
        json!({
            "required": true,
            "content": {
                "application/json": { "schema": schema, "example": example }
            }
        })
    };
    vec![
        (
            "/api/v1/runtime/position".into(),
            json!({
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setLivePositionOverride",
                    "summary": "Set live XY Pad Pan/Tilt override (with optional pan_fan, tilt_fan, and fixture_overrides)",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["pan", "tilt"] }),
                        json!({ "target": "all", "pan": 0.5, "tilt": 0.4, "pan_fan": 0.25 })
                    ),
                    "responses": ok_json("EngineSnapshotDto")
                },
                "delete": {
                    "tags": ["Live Runtime"],
                    "operationId": "clearLivePositionOverride",
                    "summary": "Clear live XY Pad position override",
                    "responses": ok_json("EngineSnapshotDto")
                }
            }),
        ),
        (
            "/api/v1/runtime/beam".into(),
            json!({
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setLiveBeamOverride",
                    "summary": "Set live optical beam override (zoom, focus, iris, gobo, prism, frost)",
                    "requestBody": json_body(
                        json!({ "type": "object" }),
                        json!({ "target": "all", "zoom": 0.3, "prism": 1.0, "frost": 0.0 })
                    ),
                    "responses": ok_json("EngineSnapshotDto")
                },
                "delete": {
                    "tags": ["Live Runtime"],
                    "operationId": "clearLiveBeamOverride",
                    "summary": "Clear live beam override",
                    "responses": ok_json("EngineSnapshotDto")
                }
            }),
        ),
        (
            "/api/v1/runtime/calibration-preview".into(),
            json!({
                "put": {
                    "tags": ["Live Runtime"],
                    "operationId": "setCalibrationPreview",
                    "summary": "Drive open white + raw physical Pan/Tilt jog for Moving Head StageBounds calibration",
                    "responses": ok_json("EngineSnapshotDto")
                },
                "delete": {
                    "tags": ["Live Runtime"],
                    "operationId": "clearCalibrationPreview",
                    "summary": "Exit Moving Head calibration preview and restore normal show output",
                    "responses": ok_json("EngineSnapshotDto")
                }
            }),
        ),
        (
            "/api/v1/runtime/aim-highlight".into(),
            json!({
                "put": {
                    "tags": ["Live Runtime"],
                    "operationId": "setAimHighlight",
                    "summary": "Non-destructively output open white on a focused Moving Head (respecting StageBounds) while aiming",
                    "requestBody": json_body(
                        json!({
                            "type": "object",
                            "required": ["focused_fixture_id"],
                            "properties": {
                                "focused_fixture_id": { "type": "string" },
                                "group_fixture_ids": { "type": "array", "items": { "type": "string" } },
                                "dim_others": { "type": "boolean", "default": true }
                            }
                        }),
                        json!({ "focused_fixture_id": "mh_1", "group_fixture_ids": ["mh_1", "mh_2"], "dim_others": true })
                    ),
                    "responses": ok_json("EngineSnapshotDto")
                },
                "delete": {
                    "tags": ["Live Runtime"],
                    "operationId": "clearAimHighlight",
                    "summary": "Clear Moving Head aiming highlight override and restore normal show output",
                    "responses": ok_json("EngineSnapshotDto")
                }
            }),
        ),
        (
            "/api/v1/runtime/rdm/discover".into(),
            json!({
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "rdmDiscover",
                    "summary": "Trigger Art-Net RDM ArtTodRequest discovery across configured universes",
                    "responses": ok_json("EngineSnapshotDto")
                }
            }),
        ),
        (
            "/api/v1/runtime/rdm/devices".into(),
            json!({
                "get": {
                    "tags": ["Live Runtime"],
                    "operationId": "rdmListDevices",
                    "summary": "List discovered Art-Net RDM responder devices",
                    "responses": ok_json("RdmDeviceInfo list")
                }
            }),
        ),
        (
            "/api/v1/runtime/rdm/devices/{uid}/address".into(),
            json!({
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "rdmSetDmxAddress",
                    "summary": "Set remote DMX start address (1..=512) via ArtRdm",
                    "parameters": [{ "name": "uid", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["dmx_address"] }),
                        json!({ "dmx_address": 17 })
                    ),
                    "responses": ok_json("EngineSnapshotDto")
                }
            }),
        ),
        (
            "/api/v1/runtime/rdm/devices/{uid}/personality".into(),
            json!({
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "rdmSetPersonality",
                    "summary": "Set remote DMX operating personality (1-based) via ArtRdm",
                    "parameters": [{ "name": "uid", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["personality"] }),
                        json!({ "personality": 2 })
                    ),
                    "responses": ok_json("EngineSnapshotDto")
                }
            }),
        ),
        (
            "/api/v1/runtime/rdm/devices/{uid}/identify".into(),
            json!({
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "rdmSetIdentify",
                    "summary": "Toggle RDM Identify indicator on a remote fixture",
                    "parameters": [{ "name": "uid", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["identify"] }),
                        json!({ "identify": true })
                    ),
                    "responses": ok_json("EngineSnapshotDto")
                }
            }),
        ),
    ]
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
    async fn calibration_preview_rest_put_and_delete_round_trip() {
        let app = AppState::new(false);
        let router = build_api_router(ApiRouterState {
            app,
            port: 0,
            bearer_token: None,
            ws_clients: std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0)),
        });

        let put_req = Request::builder()
            .method("PUT")
            .uri("/api/v1/runtime/calibration-preview")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "fixture_ids": ["fx_1", "fx_2"],
                    "pan": 0.25,
                    "tilt": 0.75,
                    "mirrored_pan_fixture_ids": ["fx_2"]
                })
                .to_string(),
            ))
            .unwrap();
        let put_res = router.clone().oneshot(put_req).await.unwrap();
        assert_eq!(put_res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(put_res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(parsed["calibration_preview"]["fixture_ids"][0], "fx_1");
        assert_eq!(
            parsed["calibration_preview"]["mirrored_pan_fixture_ids"][0],
            "fx_2"
        );

        let del_req = Request::builder()
            .method("DELETE")
            .uri("/api/v1/runtime/calibration-preview")
            .body(Body::empty())
            .unwrap();
        let del_res = router.oneshot(del_req).await.unwrap();
        assert_eq!(del_res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(del_res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!(parsed.get("calibration_preview").is_none());
    }

    #[tokio::test]
    async fn aim_highlight_and_fanned_live_position_rest_round_trip() {
        let app = AppState::new(false);
        let router = build_api_router(ApiRouterState {
            app,
            port: 0,
            bearer_token: None,
            ws_clients: std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0)),
        });

        let put_hl = Request::builder()
            .method("PUT")
            .uri("/api/v1/runtime/aim-highlight")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "focused_fixture_id": "mh_2",
                    "group_fixture_ids": ["mh_1", "mh_2", "mh_3"],
                    "dim_others": true
                })
                .to_string(),
            ))
            .unwrap();
        let res_hl = router.clone().oneshot(put_hl).await.unwrap();
        assert_eq!(res_hl.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res_hl.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(parsed["aim_highlight"]["focused_fixture_id"], "mh_2");

        let post_pos = Request::builder()
            .method("POST")
            .uri("/api/v1/runtime/position")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "target": "grp_mh",
                    "pan": 0.5,
                    "tilt": 0.4,
                    "pan_fan": 0.5,
                    "tilt_fan": -0.25,
                    "fixture_overrides": { "mh_2": { "pan": 0.2, "tilt": 0.8 } }
                })
                .to_string(),
            ))
            .unwrap();
        let res_pos = router.clone().oneshot(post_pos).await.unwrap();
        assert_eq!(res_pos.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res_pos.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(parsed["live_position_overrides"]["grp_mh"]["pan_fan"], 0.5);
        assert_eq!(
            parsed["live_position_overrides"]["grp_mh"]["fixture_overrides"]["mh_2"]["pan"],
            0.2
        );

        let del_hl = Request::builder()
            .method("DELETE")
            .uri("/api/v1/runtime/aim-highlight")
            .body(Body::empty())
            .unwrap();
        let res_del = router.oneshot(del_hl).await.unwrap();
        assert_eq!(res_del.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res_del.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!(parsed.get("aim_highlight").is_none());
    }
}
