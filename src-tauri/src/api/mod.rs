pub mod calibration_routes;
pub mod external_control_routes;
pub mod live_console_routes;
pub mod mcp;
pub mod mcp_live_console;
pub mod mcp_moving_heads;
pub mod openapi;
pub mod remote;
pub mod routes;
pub mod schemas;
pub mod ws;

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use axum::http::HeaderMap;
use serde::{Deserialize, Serialize};
use tokio::sync::oneshot;

use crate::live_io::DEFAULT_LOCAL_API_PORT;
use crate::AppState;

use self::routes::build_api_router;
use self::schemas::ApiError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalApiConfigDto {
    pub enabled: bool,
    pub port: u16,
    #[serde(default)]
    pub bearer_token: Option<String>,
    #[serde(default)]
    pub clear_bearer_token: bool,
    #[serde(default)]
    pub allow_lan_bind: bool,
}

impl Default for LocalApiConfigDto {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_LOCAL_API_PORT,
            bearer_token: None,
            clear_bearer_token: false,
            allow_lan_bind: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalApiStatusDto {
    pub enabled: bool,
    pub running: bool,
    pub bind_address: String,
    pub allow_lan_bind: bool,
    pub port: u16,
    pub base_url: String,
    pub remote_url: String,
    pub lan_ipv4: Option<String>,
    pub ws_url: String,
    pub openapi_url: String,
    pub docs_url: String,
    pub mcp_url: String,
    pub auth_required: bool,
    pub ws_clients: usize,
    pub last_error: Option<String>,
}

impl Default for LocalApiStatusDto {
    fn default() -> Self {
        Self::stopped(DEFAULT_LOCAL_API_PORT, false, None)
    }
}

fn detect_primary_lan_ipv4() -> Option<String> {
    taktlight_engine::protocol::nic::enumerate_ipv4_interfaces()
        .into_iter()
        .map(|i| i.ipv4)
        .find(|ip| !ip.is_loopback() && !ip.is_link_local())
        .map(|ip| ip.to_string())
}

impl LocalApiStatusDto {
    pub fn stopped(port: u16, auth_required: bool, last_error: Option<String>) -> Self {
        let base_url = format!("http://127.0.0.1:{port}");
        let lan_ipv4 = detect_primary_lan_ipv4();
        Self {
            enabled: false,
            running: false,
            bind_address: "127.0.0.1".to_string(),
            allow_lan_bind: false,
            port,
            remote_url: format!("{base_url}/remote"),
            lan_ipv4,
            ws_url: format!("ws://127.0.0.1:{port}/api/v1/ws"),
            openapi_url: format!("{base_url}/openapi.json"),
            docs_url: format!("{base_url}/docs"),
            mcp_url: format!("{base_url}/mcp"),
            base_url,
            auth_required,
            ws_clients: 0,
            last_error,
        }
    }
}

#[derive(Clone)]
pub struct ApiRouterState {
    pub app: AppState,
    pub port: u16,
    pub bearer_token: Option<String>,
    pub ws_clients: Arc<AtomicUsize>,
}

impl ApiRouterState {
    pub fn check_auth(
        &self,
        headers: &HeaderMap,
        query_token: Option<&str>,
    ) -> Result<(), ApiError> {
        let Some(ref expected) = self.bearer_token else {
            return Ok(());
        };
        if expected.is_empty() {
            return Ok(());
        }
        if let Some(auth_hdr) = headers.get(axum::http::header::AUTHORIZATION) {
            if let Ok(val) = auth_hdr.to_str() {
                if let Some(tok) = val
                    .strip_prefix("Bearer ")
                    .or_else(|| val.strip_prefix("bearer "))
                {
                    if tok.trim() == expected {
                        return Ok(());
                    }
                }
            }
        }
        if let Some(q) = query_token {
            if q.trim() == expected {
                return Ok(());
            }
        }
        Err(ApiError::unauthorized(
            "Missing or invalid Bearer token. Supply 'Authorization: Bearer <token>'.",
        ))
    }
}

struct RunningApiServer {
    bound_port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
    thread_handle: Option<JoinHandle<()>>,
}

/// Manages the opt-in localhost (`127.0.0.1`) Axum HTTP/WebSocket API server.
/// Disabled by default for venue network safety; runs on a dedicated lightweight
/// Tokio runtime thread so it never blocks the 44 Hz real-time DMX engine thread.
pub struct LocalApiManager {
    config: LocalApiConfigDto,
    ws_clients: Arc<AtomicUsize>,
    running: Option<RunningApiServer>,
    last_error: Option<String>,
}

impl Default for LocalApiManager {
    fn default() -> Self {
        Self::new(LocalApiConfigDto::default())
    }
}

impl LocalApiManager {
    pub fn new(config: LocalApiConfigDto) -> Self {
        Self {
            config,
            ws_clients: Arc::new(AtomicUsize::new(0)),
            running: None,
            last_error: None,
        }
    }

    pub fn config(&self) -> LocalApiConfigDto {
        self.config.clone()
    }

    pub fn status(&self) -> LocalApiStatusDto {
        let port = self
            .running
            .as_ref()
            .map(|r| r.bound_port)
            .unwrap_or(self.config.port);
        let auth_required = self
            .config
            .bearer_token
            .as_deref()
            .is_some_and(|t| !t.trim().is_empty());
        let lan_ipv4 = detect_primary_lan_ipv4();
        let bind_address = if self.config.allow_lan_bind {
            "0.0.0.0".to_string()
        } else {
            "127.0.0.1".to_string()
        };
        let base_url = format!("http://127.0.0.1:{port}");
        let remote_host = if self.config.allow_lan_bind {
            lan_ipv4.as_deref().unwrap_or("127.0.0.1")
        } else {
            "127.0.0.1"
        };
        let remote_url = format!("http://{remote_host}:{port}/remote");
        LocalApiStatusDto {
            enabled: self.config.enabled,
            running: self.running.is_some(),
            bind_address,
            allow_lan_bind: self.config.allow_lan_bind,
            port,
            remote_url,
            lan_ipv4,
            ws_url: format!("ws://127.0.0.1:{port}/api/v1/ws"),
            openapi_url: format!("{base_url}/openapi.json"),
            docs_url: format!("{base_url}/docs"),
            mcp_url: format!("{base_url}/mcp"),
            base_url,
            auth_required,
            ws_clients: self.ws_clients.load(Ordering::Acquire),
            last_error: self.last_error.clone(),
        }
    }

    pub fn stop(&mut self) {
        if let Some(mut srv) = self.running.take() {
            if let Some(tx) = srv.shutdown_tx.take() {
                let _ = tx.send(());
            }
            if let Some(handle) = srv.thread_handle.take() {
                let _ = handle.join();
            }
        }
        self.ws_clients.store(0, Ordering::Release);
    }

    pub fn configure(
        &mut self,
        app: AppState,
        mut next_cfg: LocalApiConfigDto,
    ) -> Result<LocalApiStatusDto, String> {
        let trimmed_token = next_cfg
            .bearer_token
            .take()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        next_cfg.bearer_token = if next_cfg.clear_bearer_token {
            None
        } else if trimmed_token.is_some() {
            trimmed_token
        } else {
            self.config.bearer_token.clone()
        };
        next_cfg.clear_bearer_token = false;

        if next_cfg.port != 0 && next_cfg.port < 1024 {
            let err = format!(
                "Invalid local API port {}: choose an unprivileged port in 1024..=65535 (or 0 for ephemeral).",
                next_cfg.port
            );
            self.last_error = Some(err.clone());
            return Err(err);
        }

        if next_cfg.enabled && next_cfg.allow_lan_bind {
            let has_token = next_cfg
                .bearer_token
                .as_deref()
                .is_some_and(|t| t.trim().len() >= 4);
            if !has_token {
                let err = "LAN Remote Access (0.0.0.0) requires a Bearer token or PIN (at least 4 characters) for venue network safety.".to_string();
                self.last_error = Some(err.clone());
                return Err(err);
            }
        }

        self.stop();
        self.config = next_cfg.clone();
        self.last_error = None;

        if !next_cfg.enabled {
            return Ok(self.status());
        }

        // Bind strictly to 127.0.0.1 unless opt-in LAN remote access with auth is explicitly enabled
        let bind_ip = if next_cfg.allow_lan_bind {
            Ipv4Addr::UNSPECIFIED
        } else {
            Ipv4Addr::LOCALHOST
        };
        let bind_addr = SocketAddr::from((bind_ip, next_cfg.port));
        let std_listener = std::net::TcpListener::bind(bind_addr).map_err(|e| {
            let msg = format!("Failed to bind local API to {bind_addr}: {e}");
            self.last_error = Some(msg.clone());
            self.config.enabled = false;
            msg
        })?;
        std_listener
            .set_nonblocking(true)
            .map_err(|e| format!("Failed to configure non-blocking listener: {e}"))?;
        let bound_port = std_listener
            .local_addr()
            .map(|a| a.port())
            .unwrap_or(next_cfg.port);

        let router_state = ApiRouterState {
            app,
            port: bound_port,
            bearer_token: next_cfg.bearer_token.clone(),
            ws_clients: Arc::clone(&self.ws_clients),
        };
        let router = build_api_router(router_state);
        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

        let thread_handle = std::thread::Builder::new()
            .name(format!("taktlight-api-{bound_port}"))
            .spawn(move || {
                let rt = match tokio::runtime::Builder::new_multi_thread()
                    .worker_threads(2)
                    .enable_all()
                    .build()
                {
                    Ok(rt) => rt,
                    Err(err) => {
                        crate::logging::log_error(&format!(
                            "Failed to build local API runtime: {err}"
                        ));
                        return;
                    }
                };
                rt.block_on(async move {
                    let listener = match tokio::net::TcpListener::from_std(std_listener) {
                        Ok(l) => l,
                        Err(err) => {
                            crate::logging::log_error(&format!(
                                "Failed to convert std TcpListener: {err}"
                            ));
                            return;
                        }
                    };
                    let _ = axum::serve(listener, router)
                        .with_graceful_shutdown(async move {
                            let _ = shutdown_rx.await;
                        })
                        .await;
                });
            })
            .map_err(|e| {
                let msg = format!("Failed to spawn local API thread: {e}");
                self.last_error = Some(msg.clone());
                self.config.enabled = false;
                msg
            })?;

        self.running = Some(RunningApiServer {
            bound_port,
            shutdown_tx: Some(shutdown_tx),
            thread_handle: Some(thread_handle),
        });
        Ok(self.status())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Method, Request, StatusCode};
    use futures_util::{SinkExt, StreamExt};
    use serde_json::{json, Value};
    use tower::ServiceExt;

    fn build_test_router(token: Option<&str>) -> (AppState, axum::Router) {
        let app = AppState::new(false);
        let ctx = ApiRouterState {
            app: app.clone(),
            port: 8765,
            bearer_token: token.map(String::from),
            ws_clients: Arc::new(AtomicUsize::new(0)),
        };
        (app, build_api_router(ctx))
    }

    async fn send_json(
        router: &axum::Router,
        method: Method,
        uri: &str,
        body: Option<Value>,
        bearer: Option<&str>,
    ) -> (StatusCode, Value) {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(tok) = bearer {
            builder = builder.header("Authorization", format!("Bearer {tok}"));
        }
        let req = if let Some(b) = body {
            builder
                .header("Content-Type", "application/json")
                .body(Body::from(b.to_string()))
                .unwrap()
        } else {
            builder.body(Body::empty()).unwrap()
        };
        let resp = router.clone().oneshot(req).await.unwrap();
        let status = resp.status();
        let bytes = axum::body::to_bytes(resp.into_body(), 2 * 1024 * 1024)
            .await
            .unwrap();
        let val = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
        (status, val)
    }

    #[test]
    fn local_api_is_disabled_by_default_and_strictly_localhost() {
        let app = AppState::new(false);
        let status = app.local_api_status();
        assert!(!status.enabled);
        assert!(!status.running);
        assert_eq!(status.bind_address, "127.0.0.1");
        assert!(status.base_url.starts_with("http://127.0.0.1:"));

        // Privileged ports rejected
        let err = app
            .configure_local_api(LocalApiConfigDto {
                enabled: true,
                port: 80,
                bearer_token: None,
                clear_bearer_token: false,
                allow_lan_bind: false,
            })
            .unwrap_err();
        assert!(err.contains("1024..=65535"));

        // Opt-in LAN bind without PIN/token is rejected for venue network safety
        let lan_err = app
            .configure_local_api(LocalApiConfigDto {
                enabled: true,
                port: 0,
                bearer_token: None,
                clear_bearer_token: false,
                allow_lan_bind: true,
            })
            .unwrap_err();
        assert!(lan_err.contains("Bearer token or PIN"));
    }

    #[tokio::test]
    async fn serves_openapi_3_1_schemas_and_offline_explorer() {
        let (_app, router) = build_test_router(None);

        let (st, spec) = send_json(&router, Method::GET, "/openapi.json", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(spec["openapi"], "3.1.0");
        assert!(spec["paths"]["/api/v1/runtime/grand-master"].is_object());
        assert!(spec["paths"]["/api/v1/show/patch"].is_object());
        assert!(spec["paths"]["/api/v1/show/bundle/export"].is_object());

        let (st, ws_schema) = send_json(
            &router,
            Method::GET,
            "/api/v1/schemas/ws-events.json",
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(ws_schema["$defs"]["ServerMessage"].is_object());
        assert!(ws_schema["$defs"]["ClientCommand"].is_object());

        let (st, err_schema) = send_json(
            &router,
            Method::GET,
            "/api/v1/schemas/error.json",
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(err_schema["properties"]["schema_version"]["const"], "1.0");

        let (st, html_val) = send_json(&router, Method::GET, "/docs", None, None).await;
        assert_eq!(st, StatusCode::OK);
        let html = html_val.as_str().unwrap();
        assert!(html.contains("TAKTLIGHT LOCAL API EXPLORER"));
        assert!(
            !html.contains("http://cdn")
                && !html.contains("https://cdn")
                && !html.contains("unpkg.com")
        );
    }

    #[tokio::test]
    async fn enforces_optional_bearer_token_and_structured_error_envelope() {
        let (_app, router) = build_test_router(Some("secret-token-42"));

        // Health stays accessible for discovery
        let (st, _) = send_json(&router, Method::GET, "/api/v1/health", None, None).await;
        assert_eq!(st, StatusCode::OK);

        // Protected endpoint rejects missing token with structured error
        let (st, body) = send_json(&router, Method::GET, "/api/v1/show", None, None).await;
        assert_eq!(st, StatusCode::UNAUTHORIZED);
        assert_eq!(body["schema_version"], "1.0");
        assert_eq!(body["error"]["code"], "unauthorized");

        // Accepts valid Bearer token
        let (st, _) = send_json(
            &router,
            Method::GET,
            "/api/v1/show",
            None,
            Some("secret-token-42"),
        )
        .await;
        assert_eq!(st, StatusCode::OK);

        // DELETE /mcp enforces auth and returns 204 No Content when authorized
        let (st, _) = send_json(&router, Method::DELETE, "/mcp", None, None).await;
        assert_eq!(st, StatusCode::UNAUTHORIZED);
        let (st, _) = send_json(
            &router,
            Method::DELETE,
            "/mcp",
            None,
            Some("secret-token-42"),
        )
        .await;
        assert_eq!(st, StatusCode::NO_CONTENT);
    }

    #[tokio::test]
    async fn live_runtime_endpoints_mutate_runtime_without_pushing_undo_or_recompiling_plan() {
        let (app, router) = build_test_router(None);
        let initial_plan_ptr = Arc::as_ptr(&app.plan.load());
        let initial_rev = app.undo_history.lock().revision();

        let (st, snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/grand-master",
            Some(json!({ "value": 0.65 })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!((snap["grand_master"].as_f64().unwrap() - 0.65).abs() < 1e-4);

        // Out-of-range rejected cleanly
        let (st, err) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/grand-master",
            Some(json!({ "value": 1.5 })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(err["error"]["code"], "validation_error");

        let (st, snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/blackout",
            Some(json!({ "active": true })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(snap["blackout"], true);

        let (st, snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/tempo/bpm",
            Some(json!({ "bpm": 132.0 })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!((snap["live_bpm"].as_f64().unwrap() - 132.0).abs() < 1e-3);

        let (st, snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/speed",
            Some(json!({ "multiplier": 2.0, "frozen": true })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!((snap["speed_multiplier"].as_f64().unwrap() - 2.0).abs() < 1e-3);
        assert_eq!(snap["speed_frozen"], true);

        assert_eq!(Arc::as_ptr(&app.plan.load()), initial_plan_ptr);
        assert_eq!(app.undo_history.lock().revision(), initial_rev);
        assert!(!app.undo_history.lock().can_undo());
    }

    #[tokio::test]
    async fn show_authoring_endpoints_mutate_via_undoable_command_pipeline_and_beat_snap_clips() {
        let (app, router) = build_test_router(None);

        // 1. Patch 4 RLCV3 fixtures in a 2D row layout
        let (st, snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/show/patch",
            Some(json!({
                "profile_id": "standard/rlcv3.json",
                "mode_name": "8 Segments (RGB + Dimmer)",
                "name_prefix": "Tube",
                "count": 4,
                "universe": 1,
                "address": 1,
                "rollover_split": false,
                "role": "pixel_bar",
                "grid_layout": { "kind": "row", "start_x": 0.1, "end_x": 0.9, "start_y": 0.3 }
            })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(snap["show"]["patch"].as_array().unwrap().len(), 4);
        assert!(snap["can_undo"].as_bool().unwrap());

        // 2. Create a coordinated color palette
        let (st, _) = send_json(
            &router,
            Method::PUT,
            "/api/v1/show/palettes/color",
            Some(json!({
                "id": "pal_api_neon",
                "name": "API Neon",
                "hex_start": "#FF5500",
                "hex_end": "#2255AA",
                "colors": ["#FF5500", "#8833AA", "#2255AA"]
            })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);

        // 3. Create timeline & place beat-snapped clip
        let (st, _) = send_json(
            &router,
            Method::PUT,
            "/api/v1/show/timelines",
            Some(json!({
                "id": "tl_api",
                "name": "API Timeline",
                "duration_sec": 32.0,
                "grid_offset_sec": 0.0,
                "tempo_map": [{ "at_sec": 0.0, "bpm": 120.0 }],
                "tracks": []
            })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);

        // At 120 BPM, 1 beat = 0.5s; 1.12s snaps to 1.0s
        let (st, tl_snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/show/timelines/tl_api/clips",
            Some(json!({
                "track_id": "trk_fx",
                "track_name": "FX",
                "track_type": "effect",
                "snap_to": "beat",
                "clips": [{
                    "start_sec": 1.12,
                    "duration_sec": 4.0,
                    "fade_in_sec": 0.2,
                    "fade_out_sec": 0.2
                }]
            })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let placed_start = tl_snap["show"]["timelines"][0]["tracks"][0]["clips"][0]["start_sec"]
            .as_f64()
            .unwrap();
        assert!((placed_start - 1.0).abs() < 1e-6);

        // 4. Undo removes the placed clip cleanly
        let (st, undone) = send_json(&router, Method::POST, "/api/v1/show/undo", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert!(undone["show"]["timelines"][0]["tracks"]
            .as_array()
            .unwrap()
            .is_empty());
        assert!(app.undo_history.lock().can_redo());
    }

    #[tokio::test]
    async fn live_localhost_tcp_server_streams_websocket_events_and_accepts_commands() {
        let app = AppState::new(false);
        let status = app
            .configure_local_api(LocalApiConfigDto {
                enabled: true,
                port: 0, // ephemeral localhost port for parallel test safety
                bearer_token: None,
                clear_bearer_token: false,
                allow_lan_bind: false,
            })
            .unwrap();
        assert!(status.running);
        assert_eq!(status.bind_address, "127.0.0.1");

        let (mut ws, _) = tokio_tungstenite::connect_async(&status.ws_url)
            .await
            .expect("connect to local WS API");

        // 1. Receive initial hello
        let first_txt = ws.next().await.unwrap().unwrap().into_text().unwrap();
        let hello: Value = serde_json::from_str(&first_txt).unwrap();
        assert_eq!(hello["event"], "hello");
        assert_eq!(hello["schema_version"], "1.0");

        // 2. Send ping -> receive pong
        ws.send(tokio_tungstenite::tungstenite::Message::Text(
            r#"{"type":"ping"}"#.to_string(),
        ))
        .await
        .unwrap();
        let pong_txt = ws.next().await.unwrap().unwrap().into_text().unwrap();
        let pong: Value = serde_json::from_str(&pong_txt).unwrap();
        assert_eq!(pong["event"], "pong");

        // 3. Send live Grand Master command over WS -> receive runtime_updated broadcast
        ws.send(tokio_tungstenite::tungstenite::Message::Text(
            r#"{"type":"set_grand_master","value":0.42}"#.to_string(),
        ))
        .await
        .unwrap();
        let rt_txt = ws.next().await.unwrap().unwrap().into_text().unwrap();
        let rt_ev: Value = serde_json::from_str(&rt_txt).unwrap();
        assert_eq!(rt_ev["event"], "runtime_updated");
        assert!((rt_ev["runtime"]["grand_master"].as_f64().unwrap() - 0.42).abs() < 1e-4);

        // 4. Clean RFC 6455 close handshake returns a Close frame before closing
        ws.close(None).await.unwrap();
        let close_reply = ws.next().await.unwrap().unwrap();
        assert!(close_reply.is_close());
        drop(ws);
        let stopped = app
            .configure_local_api(LocalApiConfigDto {
                enabled: false,
                port: status.port,
                bearer_token: None,
                clear_bearer_token: false,
                allow_lan_bind: false,
            })
            .unwrap();
        assert!(!stopped.running);
    }

    #[tokio::test]
    async fn patch_fixture_endpoint_applies_multi_field_update_atomically_in_one_undo_step() {
        let (_app, router) = build_test_router(None);

        let (st, patched) = send_json(
            &router,
            Method::POST,
            "/api/v1/show/patch",
            Some(json!({
                "profile_id": "standard/rlcv3.json",
                "mode_name": "8 Segments (RGB + Dimmer)",
                "name_prefix": "Tube",
                "count": 1,
                "universe": 1,
                "address": 1,
                "rollover_split": false,
                "grid_start_x": 0.2,
                "grid_start_y": 0.3,
                "grid_step_x": 0.1,
                "grid_step_y": 0.0
            })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let fx_before = patched["show"]["patch"][0].clone();
        let fx_id = fx_before["id"].as_str().unwrap().to_string();

        // Send a single PATCH modifying universe/address, grid_pos, calibration, and role together
        let (st, after_patch) = send_json(
            &router,
            Method::PATCH,
            &format!("/api/v1/show/patch/{fx_id}"),
            Some(json!({
                "universe": 2,
                "address": 17,
                "rollover_split": false,
                "grid_pos": { "x": 0.8, "y": 0.7, "rotation": 45.0, "scale_x": 0.2, "scale_y": 0.1 },
                "calibration": { "gamma": 1.8, "min_dimmer_dmx": 5, "max_dimmer_dmx": 240, "white_mode": "add", "white_gain": 0.8 },
                "role": "wash"
            })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(after_patch["show"]["patch"][0]["universe"], 2);
        assert_eq!(after_patch["show"]["patch"][0]["address"], 17);

        // One single POST /api/v1/show/undo must revert ALL 4 fields at once
        let (st, after_undo) =
            send_json(&router, Method::POST, "/api/v1/show/undo", None, None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(
            after_undo["show"]["patch"][0], fx_before,
            "single HTTP PATCH must be reverted completely by a single undo step"
        );
    }

    #[tokio::test]
    async fn drop8_hazer_safety_lanes_and_midi_banking_presets_api_contract() {
        let (_app, router) = build_test_router(None);

        // 1. List and apply MIDI controller preset (mk1 + mk2 + Launchpad + X-Touch Mini)
        let (st, presets) = send_json(
            &router,
            Method::GET,
            "/api/v1/show/midi/presets",
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(presets.as_array().unwrap().len(), 4);

        let (st, applied_mk1) = send_json(
            &router,
            Method::POST,
            "/api/v1/show/midi/presets",
            Some(json!({ "preset_id": "akai_apc_mini_mk1", "replace_existing": true })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(!applied_mk1["show"]["midi_mappings"]
            .as_array()
            .unwrap()
            .is_empty());

        let (st, applied) = send_json(
            &router,
            Method::POST,
            "/api/v1/show/midi/presets",
            Some(json!({ "preset_id": "akai_apc_mini_mk2", "replace_existing": true })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(!applied["show"]["midi_mappings"]
            .as_array()
            .unwrap()
            .is_empty());

        // 2. Switch MIDI bank and toggle soft-takeover
        let (st, bank_snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/midi/bank",
            Some(json!({ "bank": 2 })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(bank_snap["midi_status"]["active_bank"], 2);

        let (st, st_snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/midi/soft-takeover",
            Some(json!({ "enabled": false })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(st_snap["midi_status"]["soft_takeover_enabled"], false);

        // 3. Author a hazer safety lane, verify disarmed burst fails, arm, burst, disarm-all
        let (st, hz_show) = send_json(
            &router,
            Method::PUT,
            "/api/v1/show/hazers",
            Some(json!({
                "id": "hz_main",
                "name": "Stage Hazer",
                "universe": 1,
                "output_channel": 500,
                "fan_channel": 501,
                "max_output_dmx": 220,
                "max_burst_sec": 6.0,
                "cooldown_sec": 0.0
            })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(hz_show["show"]["hazer_lanes"].as_array().unwrap().len(), 1);

        // Burst while disarmed must be rejected
        let (st, _) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/hazers/hz_main/burst",
            Some(json!({ "duration_sec": 3.0 })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);

        // Arm -> Burst succeeds
        let (st, armed_snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/hazers/hz_main/arm",
            Some(json!({ "armed": true })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(armed_snap["hazer_runtime"]["hz_main"]["armed"], true);

        let (st, burst_snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/hazers/hz_main/burst",
            Some(json!({ "duration_sec": 3.0, "level": 0.9 })),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(burst_snap["hazer_runtime"]["hz_main"]["burst_active"], true);

        // Emergency disarm-all clears arming and active burst
        let (st, estop_snap) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/hazers/disarm-all",
            None,
            None,
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(estop_snap["hazer_runtime"]["hz_main"]["armed"], false);
        assert_eq!(
            estop_snap["hazer_runtime"]["hz_main"]["burst_active"],
            false
        );
    }

    #[tokio::test]
    async fn usb_dmx_rest_openapi_and_mcp_contract() {
        let (_app, router) = build_test_router(Some("secret-usb"));

        // Auth enforced on GET /api/v1/runtime/usb-dmx
        let (st_unauth, _) =
            send_json(&router, Method::GET, "/api/v1/runtime/usb-dmx", None, None).await;
        assert_eq!(st_unauth, StatusCode::UNAUTHORIZED);

        // Authenticated GET + POST preference update
        let (st, usb_get) = send_json(
            &router,
            Method::GET,
            "/api/v1/runtime/usb-dmx",
            None,
            Some("secret-usb"),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(usb_get["devices"].is_array());
        assert!(usb_get["bindings"].is_array());

        let (st, usb_post) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/usb-dmx",
            Some(json!({ "scan": true, "preferred_serial": "EN555555" })),
            Some("secret-usb"),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(usb_post["preferred_serial"], "EN555555");

        // Configure USB-DMX universe via REST PUT /api/v1/show/universes
        let (st, uni_res) = send_json(
            &router,
            Method::PUT,
            "/api/v1/show/universes",
            Some(json!({
                "id": 3,
                "protocol": {
                    "protocol": "usb_dmx",
                    "profile": "enttec_pro",
                    "device_serial": "EN555555",
                    "port_name": "COM4",
                    "port_index": 2
                }
            })),
            Some("secret-usb"),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert!(uni_res["show"]["network_outputs"]["universes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|u| u["id"] == 3 && u["protocol"]["protocol"] == "usb_dmx"));

        // Invalid port_index rejected with 422
        let (st_bad, _) = send_json(
            &router,
            Method::PUT,
            "/api/v1/show/universes",
            Some(json!({
                "id": 3,
                "protocol": {
                    "protocol": "usb_dmx",
                    "profile": "enttec_pro",
                    "port_index": 3
                }
            })),
            Some("secret-usb"),
        )
        .await;
        assert_eq!(st_bad, StatusCode::UNPROCESSABLE_ENTITY);

        // OpenAPI 3.1 includes /api/v1/runtime/usb-dmx
        let (st_spec, spec) = send_json(&router, Method::GET, "/openapi.json", None, None).await;
        assert_eq!(st_spec, StatusCode::OK);
        assert!(spec["paths"]["/api/v1/runtime/usb-dmx"].is_object());

        // MCP configure_universe (usb_dmx) and list_usb_dmx_devices
        let (st_mcp1, mcp_cfg) = send_json(
            &router,
            Method::POST,
            "/mcp",
            Some(json!({
                "jsonrpc": "2.0",
                "id": 10,
                "method": "tools/call",
                "params": {
                    "name": "configure_universe",
                    "arguments": {
                        "id": 4,
                        "protocol": "usb_dmx",
                        "profile": "open_dmx",
                        "port_name": "/dev/ttyUSB0",
                        "port_index": 1
                    }
                }
            })),
            Some("secret-usb"),
        )
        .await;
        assert_eq!(st_mcp1, StatusCode::OK);
        assert_ne!(mcp_cfg["result"]["isError"], true);

        let (st_mcp2, mcp_list) = send_json(
            &router,
            Method::POST,
            "/mcp",
            Some(json!({
                "jsonrpc": "2.0",
                "id": 11,
                "method": "tools/call",
                "params": {
                    "name": "list_usb_dmx_devices",
                    "arguments": {}
                }
            })),
            Some("secret-usb"),
        )
        .await;
        assert_eq!(st_mcp2, StatusCode::OK);
        assert_ne!(mcp_list["result"]["isError"], true);
    }

    #[test]
    fn repro_bug3a_set_output_enabled_returns_fresh_usb_bindings_snapshot() {
        use std::io;
        use std::sync::Arc;
        use std::time::Duration;
        use taktlight_engine::protocol::usb_dmx::{
            SerialPortBackend, SerialPortConfig, SerialPortHandle, UsbDmxConnectionState,
            UsbDmxDeviceInfo, UsbDmxManager, UsbDmxPreference, UsbDmxProfile,
        };

        struct DummyHandle;
        impl SerialPortHandle for DummyHandle {
            fn write_all(&mut self, _buf: &[u8]) -> io::Result<()> {
                Ok(())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
            fn read(&mut self, _buf: &mut [u8]) -> io::Result<usize> {
                Err(io::Error::new(io::ErrorKind::TimedOut, "timeout"))
            }
            fn set_break(&mut self) -> io::Result<()> {
                Ok(())
            }
            fn clear_break(&mut self) -> io::Result<()> {
                Ok(())
            }
            fn set_timeout(&mut self, _timeout: Duration) -> io::Result<()> {
                Ok(())
            }
        }

        struct SlowScanBackend;
        impl SerialPortBackend for SlowScanBackend {
            fn enumerate_ports(&self) -> Result<Vec<UsbDmxDeviceInfo>, String> {
                std::thread::sleep(Duration::from_millis(15));
                Ok(vec![UsbDmxDeviceInfo {
                    port_name: "COM7".to_string(),
                    vid: Some(0x0403),
                    pid: Some(0x6001),
                    serial_number: Some("EN700001".to_string()),
                    manufacturer: Some("ENTTEC".to_string()),
                    product: Some("DMX USB PRO".to_string()),
                    is_known_dmx_usb: true,
                    suggested_profile: UsbDmxProfile::EnttecPro,
                }])
            }
            fn open_port(
                &self,
                _port_name: &str,
                _config: SerialPortConfig,
            ) -> io::Result<Box<dyn SerialPortHandle>> {
                Ok(Box::new(DummyHandle))
            }
        }

        let mgr = UsbDmxManager::spawn_with_backend(
            Arc::new(SlowScanBackend),
            Duration::from_secs(2),
            false,
            UsbDmxPreference::default(),
        );
        let router = mgr.handle();

        // Build AppState and test immediate state coherence when toggling output_enabled
        router.update_routes(vec![
            taktlight_engine::protocol::usb_dmx::UsbDmxUniverseRoute {
                universe_id: 1,
                profile: UsbDmxProfile::EnttecPro,
                device_serial: Some("EN700001".to_string()),
                port_name: None,
                port_index: 1,
            },
        ]);
        let _ = router.trigger_scan_sync();
        assert_eq!(
            router.telemetry_snapshot().bindings[0].state,
            UsbDmxConnectionState::Paused
        );

        // Immediately after set_output_enabled(true), telemetry_snapshot() (used by AppState::snapshot())
        // must reflect Connected rather than returning a stale Paused binding to IPC/REST/WS callers.
        router.set_output_enabled(true);
        let immediate_snap = router.telemetry_snapshot();
        mgr.shutdown();

        assert_eq!(
            immediate_snap.bindings[0].state,
            UsbDmxConnectionState::Connected,
            "telemetry_snapshot() immediately after set_output_enabled(true) returned stale Paused binding"
        );
    }

    #[test]
    fn repro_bug3b_ipc_configure_universe_rejects_invalid_id_and_open_dmx_port2() {
        use taktlight_engine::protocol::usb_dmx::UsbDmxProfile;
        use taktlight_engine::state::plan::{ProtocolKind, UniverseConfig};

        let (app, _router) = build_test_router(None);

        let bad_ipc = app.configure_universe(UniverseConfig::new(
            1,
            ProtocolKind::UsbDmx {
                profile: UsbDmxProfile::OpenDmx,
                device_serial: None,
                port_name: Some("COM4".to_string()),
                port_index: 2,
            },
        ));
        assert!(
            bad_ipc.is_err(),
            "AppState::configure_universe accepted invalid OpenDmx port_index=2"
        );
    }

    #[tokio::test]
    async fn repro_bug3c_rest_usb_dmx_post_null_clears_preference() {
        let (_app, router) = build_test_router(None);

        let (st1, _) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/usb-dmx",
            Some(json!({ "preferred_serial": "EN555555", "preferred_port": "COM4" })),
            None,
        )
        .await;
        assert_eq!(st1, StatusCode::OK);

        let (st2, cleared) = send_json(
            &router,
            Method::POST,
            "/api/v1/runtime/usb-dmx",
            Some(json!({ "preferred_serial": null, "preferred_port": null })),
            None,
        )
        .await;
        assert_eq!(st2, StatusCode::OK);
        assert!(
            cleared["preferred_serial"].is_null(),
            "POST /api/v1/runtime/usb-dmx with preferred_serial: null failed to clear preference: {cleared}"
        );
    }

    #[tokio::test]
    async fn repro_bug3d_mcp_rejects_invalid_usb_profile_and_supports_preference_parity() {
        let (_app, router) = build_test_router(None);

        let (_, mcp_bad_prof) = send_json(
            &router,
            Method::POST,
            "/mcp",
            Some(json!({
                "jsonrpc": "2.0",
                "id": 99,
                "method": "tools/call",
                "params": {
                    "name": "configure_universe",
                    "arguments": {
                        "id": 2,
                        "protocol": "usb_dmx",
                        "profile": "nonexistent_driver"
                    }
                }
            })),
            None,
        )
        .await;
        assert_eq!(
            mcp_bad_prof["result"]["isError"], true,
            "MCP configure_universe silently accepted bogus profile: {mcp_bad_prof}"
        );

        let (_, mcp_set_pref) = send_json(
            &router,
            Method::POST,
            "/mcp",
            Some(json!({
                "jsonrpc": "2.0",
                "id": 100,
                "method": "tools/call",
                "params": {
                    "name": "set_preferred_usb_dmx_device",
                    "arguments": {
                        "preferred_serial": "EN777888",
                        "preferred_port": "COM8"
                    }
                }
            })),
            None,
        )
        .await;
        assert_ne!(mcp_set_pref["result"]["isError"], true);
        assert_eq!(
            mcp_set_pref["result"]["structuredContent"]["preferred_serial"],
            "EN777888"
        );
    }

    #[tokio::test]
    async fn analyze_timeline_endpoint_falls_back_to_clip_audio_file_via_symphonia() {
        let (app, router) = build_test_router(None);
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let wav_path = std::env::temp_dir().join(format!("taktlight_api_sym_{unique}.wav"));
        let chunks =
            taktlight_engine::audio::generate_synthetic_drum_track_chunks(44_100, 120.0, 3.0, 0.05);
        let samples: Vec<i16> = chunks
            .iter()
            .flatten()
            .map(|s| (s * 32767.0) as i16)
            .collect();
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
        std::fs::write(&wav_path, &wav).unwrap();

        {
            let mut show = app.show_state.write();
            show.timelines
                .push(taktlight_engine::show::xml::TimelineDef {
                    id: "tl_sym".into(),
                    name: "Symphonia Clip TL".into(),
                    duration_sec: 3.0,
                    tracks: vec![taktlight_engine::show::xml::TrackDef {
                        id: "trk_music".into(),
                        name: "Music".into(),
                        target_group: None,
                        track_type: taktlight_engine::show::xml::TrackType::Music,
                        height_px: None,
                        clips: vec![taktlight_engine::show::xml::ClipDef {
                            ref_scene: None,
                            ref_block: None,
                            palette_override: None,
                            start_sec: 0.0,
                            duration_sec: 3.0,
                            fade_in_sec: 0.0,
                            fade_out_sec: 0.0,
                            transition_in_sec: 0.0,
                            inline_fx: vec![],
                            audio_file: Some(wav_path.to_string_lossy().to_string()),
                            time_stretch: false,
                            source_duration_sec: Some(3.0),
                            automation_curves: vec![],
                        }],
                    }],
                    ..Default::default()
                });
        }

        let (status, body) = send_json(
            &router,
            Method::POST,
            "/api/v1/show/timelines/tl_sym/analyze",
            Some(json!({})),
            None,
        )
        .await;
        let _ = std::fs::remove_file(&wav_path);
        assert_eq!(status, StatusCode::OK, "unexpected response: {body}");
        assert_eq!(body["sample_rate"], 44_100);
        assert!(body["duration_sec"].as_f64().unwrap() > 2.8);
    }

    #[tokio::test]
    async fn serves_offline_touch_remote_and_external_control_rest_endpoints() {
        let (_app, router) = build_test_router(Some("pin-9876"));

        // Touch Remote HTML shell is accessible so phone/tablet can display PIN entry screen
        let resp = router
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/remote")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let html = String::from_utf8_lossy(&bytes);
        assert!(html.contains("TaktLight Touch Remote"));
        assert!(!html.contains("https://cdn."));
        assert!(!html.contains("fonts.googleapis.com"));

        // External control endpoints strictly enforce Bearer token
        let (unauth_st, _) = send_json(
            &router,
            Method::GET,
            "/api/v1/runtime/external-control/status",
            None,
            None,
        )
        .await;
        assert_eq!(unauth_st, StatusCode::UNAUTHORIZED);

        let (ok_st, ext) = send_json(
            &router,
            Method::GET,
            "/api/v1/runtime/external-control/status",
            None,
            Some("pin-9876"),
        )
        .await;
        assert_eq!(ok_st, StatusCode::OK);
        assert_eq!(ext["status"]["osc"]["enabled"], false);
        assert_eq!(ext["status"]["dmx_input"]["enabled"], false);
        assert_eq!(ext["status"]["streamdeck"]["enabled"], false);
    }
}
