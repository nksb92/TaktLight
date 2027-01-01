use axum::extract::State;
use axum::http::HeaderMap;
use axum::Json;
use serde::Deserialize;
use serde_json::json;

use taktlight_engine::state::runtime::CalibrationPreviewRuntime;

use crate::api::schemas::ApiError;
use crate::api::ApiRouterState;
use crate::state::EngineSnapshotDto;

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
}
