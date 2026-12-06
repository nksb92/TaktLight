use std::collections::HashSet;
use std::sync::atomic::Ordering;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;

use super::schemas::{ApiError, ApiEvent, API_VERSION, ERROR_SCHEMA_VERSION, EVENT_SCHEMA_VERSION};
use super::ApiRouterState;

#[derive(Debug, Default, Deserialize)]
pub struct WsAuthQuery {
    pub token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum WsClientCommand {
    Ping,
    Subscribe {
        topics: Vec<String>,
    },
    SetBlackout {
        active: bool,
    },
    SetGrandMaster {
        value: f32,
    },
    TriggerScene {
        scene_id: String,
    },
    ReleaseScene {
        scene_id: String,
    },
    ReleaseAllScenes,
    SetLiveBpm {
        bpm: f32,
    },
    TapTempo,
    SyncTap,
    SetSpeedMultiplier {
        multiplier: f32,
    },
    SetSpeedFrozen {
        frozen: bool,
    },
    SetFlashStrobe {
        active: bool,
    },
    SetTimelineTransport {
        timeline_id: Option<String>,
        playing: bool,
        playhead_sec: Option<f64>,
    },
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Query(query): Query<WsAuthQuery>,
) -> Result<impl IntoResponse, ApiError> {
    ctx.check_auth(&headers, query.token.as_deref())?;
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, ctx)))
}

async fn handle_socket(socket: WebSocket, ctx: ApiRouterState) {
    ctx.ws_clients.fetch_add(1, Ordering::AcqRel);
    let (mut sender, mut receiver) = socket.split();
    let mut events_rx = ctx.app.api_events_tx.subscribe();
    let mut topics: HashSet<String> = ["show", "runtime", "fixtures"]
        .into_iter()
        .map(String::from)
        .collect();

    // Send initial hello frame with current show revision and runtime snapshot
    let hello = json!({
        "event": "hello",
        "schema_version": EVENT_SCHEMA_VERSION,
        "api_version": API_VERSION,
        "show_revision": ctx.app.undo_history.lock().revision(),
        "runtime": ctx.app.snapshot(),
    });
    if sender
        .send(Message::Text(hello.to_string()))
        .await
        .is_err()
    {
        ctx.ws_clients.fetch_sub(1, Ordering::AcqRel);
        return;
    }

    loop {
        tokio::select! {
            recv = events_rx.recv() => {
                match recv {
                    Ok(ev) => {
                        if !topics.contains(ev.topic()) {
                            continue;
                        }
                        let payload = match ev {
                            ApiEvent::ShowUpdated { schema_version, revision, reason } => json!({
                                "event": "show_updated",
                                "schema_version": schema_version,
                                "revision": revision,
                                "reason": reason,
                            }),
                            ApiEvent::RuntimeUpdated { schema_version, reason } => json!({
                                "event": "runtime_updated",
                                "schema_version": schema_version,
                                "reason": reason,
                                "runtime": ctx.app.snapshot(),
                            }),
                            ApiEvent::FixturesUpdated { schema_version, fixture_library_revision, reason } => json!({
                                "event": "fixtures_updated",
                                "schema_version": schema_version,
                                "fixture_library_revision": fixture_library_revision,
                                "reason": reason,
                            }),
                        };
                        if sender.send(Message::Text(payload.to_string())).await.is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            msg = receiver.next() => {
                match msg {
                    Some(Ok(Message::Text(txt))) => {
                        let reply = handle_client_text(&ctx, &mut topics, &txt);
                        if let Some(frame) = reply {
                            if sender.send(Message::Text(frame.to_string())).await.is_err() {
                                break;
                            }
                        }
                    }
                    Some(Ok(Message::Ping(data))) => {
                        if sender.send(Message::Pong(data)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(frame))) => {
                        let _ = sender.send(Message::Close(frame)).await;
                        let _ = sender.close().await;
                        break;
                    }
                    None => break,
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }

    ctx.ws_clients.fetch_sub(1, Ordering::AcqRel);
}

fn ws_error(code: &str, message: impl Into<String>) -> serde_json::Value {
    json!({
        "event": "error",
        "schema_version": ERROR_SCHEMA_VERSION,
        "error": {
            "code": code,
            "message": message.into(),
        }
    })
}

fn handle_client_text(
    ctx: &ApiRouterState,
    topics: &mut HashSet<String>,
    txt: &str,
) -> Option<serde_json::Value> {
    let cmd: WsClientCommand = match serde_json::from_str(txt) {
        Ok(c) => c,
        Err(err) => {
            return Some(ws_error(
                "bad_request",
                format!("Invalid WebSocket command JSON: {err}"),
            ));
        }
    };

    match cmd {
        WsClientCommand::Ping => Some(json!({
            "event": "pong",
            "schema_version": EVENT_SCHEMA_VERSION,
        })),
        WsClientCommand::Subscribe { topics: next } => {
            topics.clear();
            for t in next {
                if matches!(t.as_str(), "show" | "runtime" | "fixtures") {
                    topics.insert(t);
                }
            }
            Some(json!({
                "event": "subscribed",
                "schema_version": EVENT_SCHEMA_VERSION,
                "topics": topics.iter().cloned().collect::<Vec<_>>(),
            }))
        }
        WsClientCommand::SetBlackout { active } => {
            ctx.app.set_blackout(active);
            None
        }
        WsClientCommand::SetGrandMaster { value } => {
            if !value.is_finite() || !(0.0..=1.0).contains(&value) {
                return Some(ws_error(
                    "validation_error",
                    format!("grand_master value {value} out of range [0.0, 1.0]"),
                ));
            }
            ctx.app.set_grand_master(value);
            None
        }
        WsClientCommand::TriggerScene { scene_id } => {
            if let Err(err) = ctx.app.trigger_scene(&scene_id, None) {
                return Some(ws_error("not_found", err));
            }
            None
        }
        WsClientCommand::ReleaseScene { scene_id } => {
            ctx.app.release_scene(&scene_id, None);
            None
        }
        WsClientCommand::ReleaseAllScenes => {
            ctx.app.release_all_scenes(None);
            None
        }
        WsClientCommand::SetLiveBpm { bpm } => {
            if !bpm.is_finite() || !(20.0..=300.0).contains(&bpm) {
                return Some(ws_error(
                    "validation_error",
                    format!("bpm {bpm} out of range [20.0, 300.0]"),
                ));
            }
            ctx.app.set_live_bpm(bpm, None);
            None
        }
        WsClientCommand::TapTempo => {
            ctx.app.tap_tempo(None);
            None
        }
        WsClientCommand::SyncTap => {
            ctx.app.sync_tap(None);
            None
        }
        WsClientCommand::SetSpeedMultiplier { multiplier } => {
            if !multiplier.is_finite() || !(0.05..=8.0).contains(&multiplier) {
                return Some(ws_error(
                    "validation_error",
                    format!("multiplier {multiplier} out of range [0.05, 8.0]"),
                ));
            }
            ctx.app.set_speed_multiplier(multiplier, None);
            None
        }
        WsClientCommand::SetSpeedFrozen { frozen } => {
            ctx.app.set_speed_frozen(frozen, None);
            None
        }
        WsClientCommand::SetFlashStrobe { active } => {
            ctx.app.set_flash_strobe(active);
            None
        }
        WsClientCommand::SetTimelineTransport {
            timeline_id,
            playing,
            playhead_sec,
        } => {
            ctx.app
                .set_timeline_transport(timeline_id, playing, playhead_sec, None);
            None
        }
    }
}
