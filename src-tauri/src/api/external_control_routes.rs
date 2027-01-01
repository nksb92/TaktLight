use axum::extract::State;
use axum::http::HeaderMap;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};

use taktlight_engine::protocol::dmx_input::DmxInputConfig;
use taktlight_engine::protocol::streamdeck::StreamDeckConfig;
use taktlight_engine::sync::osc::OscConfig;

use super::schemas::ApiError;
use super::ApiRouterState;

pub(crate) fn attach_external_control_routes(
    router: Router<ApiRouterState>,
) -> Router<ApiRouterState> {
    router
        .route("/remote", get(super::remote::touch_remote_handler))
        .route("/remote/", get(super::remote::touch_remote_handler))
        .route(
            "/api/v1/runtime/external-control/status",
            get(ext_status_handler),
        )
        .route(
            "/api/v1/runtime/external-control/osc",
            post(ext_configure_osc_handler),
        )
        .route(
            "/api/v1/runtime/external-control/dmx-input",
            post(ext_configure_dmx_input_handler),
        )
        .route(
            "/api/v1/runtime/external-control/streamdeck",
            post(ext_configure_streamdeck_handler),
        )
}

async fn ext_status_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(Json(json!({
        "status": ctx.app.external_control_status(),
        "configs": ctx.app.external_control_configs(),
    })))
}

async fn ext_configure_osc_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(cfg): Json<OscConfig>,
) -> Result<Json<Value>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let status = ctx
        .app
        .configure_osc(cfg)
        .map_err(|e| ApiError::bad_request("invalid_osc_config", e))?;
    Ok(Json(json!(status)))
}

async fn ext_configure_dmx_input_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(cfg): Json<DmxInputConfig>,
) -> Result<Json<Value>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let status = ctx
        .app
        .configure_dmx_input(cfg)
        .map_err(|e| ApiError::bad_request("invalid_dmx_input_config", e))?;
    Ok(Json(json!(status)))
}

async fn ext_configure_streamdeck_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(cfg): Json<StreamDeckConfig>,
) -> Result<Json<Value>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let status = ctx.app.configure_streamdeck(cfg);
    Ok(Json(json!(status)))
}
