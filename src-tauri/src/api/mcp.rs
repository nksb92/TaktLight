use std::path::PathBuf;

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use taktlight_engine::ofl::catalog::CatalogSearchQuery;
use taktlight_engine::ofl::creator::FixtureCreatorSpec;
use taktlight_engine::protocol::usb_dmx::UsbDmxProfile;
use taktlight_engine::show::patch::{FixtureRole, ModeSwitchStrategy, StageBounds};
use taktlight_engine::show::spatial::OrderRule;
use taktlight_engine::show::xml::{
    BeamPaletteDef, ClipDef, ColorPaletteDef, DimmerPaletteDef, FixtureGroupDef, FxBlockDef,
    PositionPaletteDef, SceneDef, TimelineDef, TrackType,
};
use taktlight_engine::state::plan::{
    ArtNetOutputMode, ProtocolKind, SacnOutputMode, UniverseConfig,
};
use taktlight_engine::state::runtime::LiveBeamOverride;

use crate::{normalize_display_path, AppState};

use super::routes::{
    patch_fixtures_with_optional_layout, place_timeline_clips_on_state, validate_color_palette,
    validate_hex_color, ClipSnapMode, GridLayoutKind, PatchFixturesRequest, PatchGridLayoutSpec,
    PlaceTimelineClipsRequest,
};
use super::schemas::ApiError;
use super::ApiRouterState;

pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct McpClientConfigSnippet {
    pub id: String,
    pub client_name: String,
    pub transport: String,
    pub config_path_hint: String,
    pub snippet_json: String,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct McpClientConfigsBundleDto {
    pub protocol_version: String,
    pub mcp_http_url: String,
    pub tool_count: usize,
    pub resource_count: usize,
    pub snippets: Vec<McpClientConfigSnippet>,
}

/// Generates ready-to-paste MCP client configuration snippets for Claude Desktop,
/// Cursor, Antigravity, and generic stdio / Streamable HTTP MCP hosts.
pub fn build_mcp_client_configs(port: u16, auth_required: bool) -> McpClientConfigsBundleDto {
    let base_url = format!("http://127.0.0.1:{port}");
    let mcp_url = format!("{base_url}/mcp");

    let mut stdio_env = serde_json::Map::new();
    stdio_env.insert("TAKTLIGHT_API_URL".to_string(), json!(base_url));
    if auth_required {
        stdio_env.insert(
            "TAKTLIGHT_API_TOKEN".to_string(),
            json!("<YOUR_TAKTLIGHT_BEARER_TOKEN>"),
        );
    }

    let mut http_headers = serde_json::Map::new();
    if auth_required {
        http_headers.insert(
            "Authorization".to_string(),
            json!("Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>"),
        );
    }

    let claude_desktop = json!({
        "mcpServers": {
            "taktlight": {
                "command": "taktlight-mcp",
                "args": [],
                "env": Value::Object(stdio_env.clone())
            }
        }
    });

    let mut cursor_entry = serde_json::Map::new();
    cursor_entry.insert("url".to_string(), json!(mcp_url));
    if !http_headers.is_empty() {
        cursor_entry.insert("headers".to_string(), Value::Object(http_headers.clone()));
    }
    let cursor = json!({
        "mcpServers": {
            "taktlight": Value::Object(cursor_entry)
        }
    });

    let mut agy_entry = serde_json::Map::new();
    agy_entry.insert("serverUrl".to_string(), json!(mcp_url));
    if !http_headers.is_empty() {
        agy_entry.insert("headers".to_string(), Value::Object(http_headers.clone()));
    }
    let antigravity = json!({
        "mcpServers": {
            "taktlight": Value::Object(agy_entry)
        }
    });

    let generic = json!({
        "streamable_http": {
            "url": mcp_url,
            "method": "POST",
            "headers": if auth_required {
                json!({
                    "Content-Type": "application/json",
                    "Authorization": "Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>"
                })
            } else {
                json!({ "Content-Type": "application/json" })
            }
        },
        "stdio": {
            "command": "taktlight-mcp",
            "args": ["--url", base_url],
            "env": Value::Object(stdio_env)
        }
    });

    let snippets = vec![
        McpClientConfigSnippet {
            id: "claude_desktop".to_string(),
            client_name: "Claude Desktop".to_string(),
            transport: "stdio (taktlight-mcp)".to_string(),
            config_path_hint: "%APPDATA%/Claude/claude_desktop_config.json".to_string(),
            snippet_json: serde_json::to_string_pretty(&claude_desktop).unwrap_or_default(),
            notes: "Requires taktlight-mcp on PATH (or replace command with full path to taktlight-mcp.exe) and TaktLight Local API enabled.".to_string(),
        },
        McpClientConfigSnippet {
            id: "cursor".to_string(),
            client_name: "Cursor".to_string(),
            transport: "Streamable HTTP".to_string(),
            config_path_hint: ".cursor/mcp.json".to_string(),
            snippet_json: serde_json::to_string_pretty(&cursor).unwrap_or_default(),
            notes: "Connects directly to TaktLight's built-in localhost /mcp endpoint with zero wrapper binary.".to_string(),
        },
        McpClientConfigSnippet {
            id: "antigravity".to_string(),
            client_name: "Antigravity".to_string(),
            transport: "Streamable HTTP".to_string(),
            config_path_hint: "~/.gemini/antigravity/mcp_config.json".to_string(),
            snippet_json: serde_json::to_string_pretty(&antigravity).unwrap_or_default(),
            notes: "Connects directly to TaktLight's built-in localhost /mcp endpoint.".to_string(),
        },
        McpClientConfigSnippet {
            id: "generic".to_string(),
            client_name: "Generic stdio / HTTP".to_string(),
            transport: "stdio or Streamable HTTP".to_string(),
            config_path_hint: "Any MCP 2025-03-26 / 2024-11-05 host".to_string(),
            snippet_json: serde_json::to_string_pretty(&generic).unwrap_or_default(),
            notes: "Use Streamable HTTP for modern hosts or taktlight-mcp for stdio-only hosts.".to_string(),
        },
    ];

    McpClientConfigsBundleDto {
        protocol_version: MCP_PROTOCOL_VERSION.to_string(),
        mcp_http_url: mcp_url,
        tool_count: mcp_tool_definitions().len(),
        resource_count: mcp_resource_definitions().len(),
        snippets,
    }
}

pub async fn mcp_configs_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<Json<McpClientConfigsBundleDto>, ApiError> {
    ctx.check_auth(&headers, None)?;
    let auth_required = ctx
        .bearer_token
        .as_deref()
        .is_some_and(|t| !t.trim().is_empty());
    Ok(Json(build_mcp_client_configs(ctx.port, auth_required)))
}

#[derive(Debug, Deserialize)]
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    #[serde(default)]
    pub id: Option<Value>,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

fn rpc_ok(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn rpc_err(id: Value, code: i64, message: impl Into<String>, data: Option<Value>) -> Value {
    let mut err = json!({
        "code": code,
        "message": message.into(),
    });
    if let Some(d) = data {
        err["data"] = d;
    }
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": err,
    })
}

fn tool_ok(payload: Value) -> Value {
    let text = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "structuredContent": payload,
        "isError": false
    })
}

fn tool_err(message: impl Into<String>, details: Option<Value>) -> Value {
    let msg = message.into();
    let payload = match details {
        Some(d) => json!({ "error": msg, "details": d }),
        None => json!({ "error": msg }),
    };
    json!({
        "content": [{
            "type": "text",
            "text": serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string())
        }],
        "isError": true
    })
}

/// Axum Streamable HTTP handler for `POST /mcp`.
pub async fn mcp_http_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
    Json(req): Json<JsonRpcRequest>,
) -> Result<impl IntoResponse, ApiError> {
    ctx.check_auth(&headers, None)?;
    match handle_mcp_jsonrpc(&ctx.app, req) {
        Some(resp) => Ok((StatusCode::OK, Json(resp)).into_response()),
        None => Ok(StatusCode::ACCEPTED.into_response()),
    }
}

/// Axum Streamable HTTP session-teardown handler for `DELETE /mcp`.
pub async fn mcp_delete_handler(
    State(ctx): State<ApiRouterState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    ctx.check_auth(&headers, None)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Pure JSON-RPC 2.0 MCP dispatcher (shared between HTTP `/mcp` and tests).
pub fn handle_mcp_jsonrpc(app: &AppState, req: JsonRpcRequest) -> Option<Value> {
    if req.jsonrpc != "2.0" {
        let id = req.id.unwrap_or(Value::Null);
        return Some(rpc_err(
            id,
            -32600,
            "Invalid Request: jsonrpc must be '2.0'",
            None,
        ));
    }

    // Notifications (no id) such as notifications/initialized return no response body
    if req.id.is_none() {
        return None;
    }
    let id = req.id.unwrap_or(Value::Null);

    let resp = match req.method.as_str() {
        "initialize" => rpc_ok(
            id,
            json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {
                    "tools": { "listChanged": false },
                    "resources": { "subscribe": false, "listChanged": false }
                },
                "serverInfo": {
                    "name": "taktlight-mcp",
                    "version": env!("CARGO_PKG_VERSION")
                },
                "instructions": "TaktLight DMX512 lighting controller MCP server. Inspect current show state with taktlight:// resources before authoring. All show mutations go through TaktLight's validated, undoable ShowCommand pipeline."
            }),
        ),
        "ping" => rpc_ok(id, json!({})),
        "resources/list" => rpc_ok(id, json!({ "resources": mcp_resource_definitions() })),
        "resources/read" => {
            let uri = req.params.get("uri").and_then(Value::as_str).unwrap_or("");
            match read_mcp_resource(app, uri) {
                Ok(content) => rpc_ok(id, json!({ "contents": [content] })),
                Err((code, msg)) => rpc_err(id, code, msg, None),
            }
        }
        "tools/list" => rpc_ok(id, json!({ "tools": mcp_tool_definitions() })),
        "tools/call" => {
            let name = req.params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = req
                .params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            if name.is_empty() {
                rpc_err(
                    id,
                    -32602,
                    "tools/call requires a non-empty 'name' field",
                    None,
                )
            } else {
                rpc_ok(id, execute_mcp_tool(app, name, args))
            }
        }
        other => rpc_err(id, -32601, format!("Method not found: '{other}'"), None),
    };

    Some(resp)
}

pub fn mcp_resource_definitions() -> Vec<Value> {
    vec![
        json!({
            "uri": "taktlight://show/summary",
            "name": "Show Summary",
            "description": "High-level show metadata, revision, BPM, universe count, fixture count, and IDs of palettes, groups, scenes, and timelines.",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "taktlight://show/patch",
            "name": "Fixture Patch & Universes",
            "description": "All patched FixtureInstance entries (DMX universe/address, 2D grid coordinates, calibration, Auto-Pilot role), configured universes, and missing fixture diagnostics.",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "taktlight://show/palettes",
            "name": "Color, Dimmer, Position & Beam Palettes",
            "description": "All named ColorPaletteDef, DimmerPaletteDef, PositionPaletteDef, and BeamPaletteDef presets in the active show.",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "taktlight://show/groups",
            "name": "Fixture Groups",
            "description": "All named FixtureGroupDef spatial groupings and ordering rules.",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "taktlight://show/scenes",
            "name": "Scenes & FX Library",
            "description": "All SceneDef entries, bank metadata, and reusable FxBlockDef library entries.",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "taktlight://show/timelines",
            "name": "Timelines & Clips",
            "description": "All TimelineDef entries including tempo maps, audio tracks, tracks, clips, section markers, and A/B loop regions.",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "taktlight://runtime/state",
            "name": "Live Runtime State",
            "description": "Live EngineSnapshotDto including Grand Master, Blackout, BPM, beat phase, active scenes, speed multiplier, timeline playhead, and output status.",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "taktlight://fixtures/library",
            "name": "OFL Fixture Library",
            "description": "Available Open Fixture Library (OFL) fixture summaries with valid profile IDs, mode names, channel counts, and pixel counts.",
            "mimeType": "application/json"
        }),
    ]
}

fn read_mcp_resource(app: &AppState, uri: &str) -> Result<Value, (i64, String)> {
    let data = match uri {
        "taktlight://show/summary" => {
            let snap = app.show_snapshot();
            json!({
                "name": snap.show.name,
                "revision": snap.revision,
                "bpm": snap.show.bpm,
                "can_undo": snap.can_undo,
                "can_redo": snap.can_redo,
                "universes": snap.show.network_outputs.universes.len(),
                "patched_fixtures": snap.show.patch.len(),
                "groups": snap.show.groups.iter().map(|g| json!({ "id": g.id, "name": g.name })).collect::<Vec<_>>(),
                "color_palettes": snap.show.color_palettes.iter().map(|p| json!({ "id": p.id, "name": p.name })).collect::<Vec<_>>(),
                "dimmer_palettes": snap.show.dimmer_palettes.iter().map(|p| json!({ "id": p.id, "name": p.name })).collect::<Vec<_>>(),
                "fx_blocks": snap.show.fx_library.iter().map(|b| json!({ "id": b.id, "name": b.name })).collect::<Vec<_>>(),
                "scenes": snap.show.scenes.iter().map(|s| json!({ "id": s.id, "name": s.name, "bank": s.bank })).collect::<Vec<_>>(),
                "timelines": snap.show.timelines.iter().map(|t| json!({ "id": t.id, "name": t.name, "duration_sec": t.duration_sec })).collect::<Vec<_>>(),
            })
        }
        "taktlight://show/patch" => {
            let snap = app.show_snapshot();
            json!({
                "revision": snap.revision,
                "universes": snap.show.network_outputs.universes,
                "patch": snap.show.patch,
                "missing_fixtures": snap.missing_fixtures,
            })
        }
        "taktlight://show/palettes" => {
            let show = app.show_state.read();
            json!({
                "color_palettes": show.color_palettes,
                "dimmer_palettes": show.dimmer_palettes,
                "position_palettes": show.position_palettes,
                "beam_palettes": show.beam_palettes,
            })
        }
        "taktlight://show/groups" => {
            let show = app.show_state.read();
            json!({ "groups": show.groups })
        }
        "taktlight://show/scenes" => {
            let show = app.show_state.read();
            json!({
                "scenes": show.scenes,
                "fx_library": show.fx_library,
                "bank_colors": show.bank_colors,
            })
        }
        "taktlight://show/timelines" => {
            let show = app.show_state.read();
            json!({ "timelines": show.timelines })
        }
        "taktlight://runtime/state" => serde_json::to_value(app.snapshot()).unwrap_or(Value::Null),
        "taktlight://fixtures/library" => {
            let summaries = app.fixture_library.read().list_summaries();
            json!({ "fixtures": summaries })
        }
        _ => {
            let defs = mcp_resource_definitions();
            let valid: Vec<&str> = defs
                .iter()
                .filter_map(|r| r.get("uri").and_then(Value::as_str))
                .collect();
            return Err((
                -32602,
                format!(
                    "Unknown resource URI '{uri}'. Valid URIs: {}",
                    valid.join(", ")
                ),
            ));
        }
    };

    Ok(json!({
        "uri": uri,
        "mimeType": "application/json",
        "text": serde_json::to_string_pretty(&data).unwrap_or_else(|_| data.to_string())
    }))
}

pub fn mcp_tool_definitions() -> Vec<Value> {
    let mut tools = vec![
        json!({
            "name": "configure_universe",
            "description": "Create or update an Art-Net v4, sACN, or USB-DMX (ENTTEC Pro / Open DMX) universe configuration in ShowState (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["id", "protocol"],
                "properties": {
                    "id": { "type": "integer", "minimum": 1, "maximum": 64, "description": "1-based TaktLight universe number (1..64)." },
                    "protocol": { "type": "string", "enum": ["artnet", "art_net", "sacn", "usb_dmx"] },
                    "artnet_mode": { "type": "string", "enum": ["broadcast", "unicast"], "default": "broadcast" },
                    "artnet_net": { "type": "integer", "minimum": 0, "maximum": 127, "default": 0 },
                    "artnet_subnet": { "type": "integer", "minimum": 0, "maximum": 15, "default": 0 },
                    "artnet_universe": { "type": "integer", "minimum": 0, "maximum": 15, "default": 0 },
                    "sacn_mode": { "type": "string", "enum": ["multicast", "unicast"], "default": "multicast" },
                    "sacn_universe": { "type": "integer", "minimum": 1, "maximum": 63999, "description": "1-based sACN E1.31 universe (defaults to id)." },
                    "sacn_priority": { "type": "integer", "minimum": 0, "maximum": 200, "default": 100 },
                    "target_ip": { "type": ["string", "null"], "description": "IPv4 target address for unicast mode." },
                    "profile": { "type": "string", "enum": ["enttec_pro", "open_dmx"], "default": "enttec_pro", "description": "USB-DMX interface driver profile." },
                    "device_serial": { "type": ["string", "null"], "description": "Optional FTDI/ENTTEC USB serial number for portable binding." },
                    "port_name": { "type": ["string", "null"], "description": "Optional OS serial port hint (e.g. COM4 or /dev/ttyUSB0)." },
                    "port_index": { "type": "integer", "minimum": 1, "maximum": 2, "default": 1, "description": "Output port index (1, or 2 for ENTTEC Pro Mk2)." }
                }
            }
        }),
        json!({
            "name": "list_usb_dmx_devices",
            "description": "Scan and list discovered USB-DMX adapters (ENTTEC DMX USB Pro, Open DMX / FTDI), active universe bindings, and machine-local preferred device.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        }),
        json!({
            "name": "set_preferred_usb_dmx_device",
            "description": "Set or clear the machine-local preferred USB-DMX adapter used by Auto-routed USB-DMX universes.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "preferred_serial": { "type": ["string", "null"], "description": "Preferred USB serial number (or null to clear)." },
                    "preferred_port": { "type": ["string", "null"], "description": "Preferred OS serial port fallback (or null to clear)." },
                    "clear_preference": { "type": "boolean", "default": false, "description": "If true, clears both preferred_serial and preferred_port." }
                }
            }
        }),
        json!({
            "name": "patch_fixture_grid",
            "description": "Batch-patch 1 to 64 fixtures with collision-checked DMX auto-addressing and optional 2D stage grid placement (row, grid, arc, or auto) in a single undoable step. Read taktlight://fixtures/library first to obtain valid profile_id and mode_name values.",
            "inputSchema": {
                "type": "object",
                "required": ["profile_id", "mode_name", "name_prefix", "count", "universe", "address"],
                "properties": {
                    "profile_id": { "type": "string", "description": "Fixture profile ID (e.g. 'standard/rlcv3.json', 'user/my_par.json', or native offline catalog IDs 'ofl/...' / 'qlcplus/...')." },
                    "mode_name": { "type": "string", "description": "Exact mode name from the OFL profile." },
                    "name_prefix": { "type": "string", "minLength": 1, "description": "Display name prefix (numbered automatically when count > 1)." },
                    "count": { "type": "integer", "minimum": 1, "maximum": 64 },
                    "universe": { "type": "integer", "minimum": 1, "maximum": 64 },
                    "address": { "type": "integer", "minimum": 1, "maximum": 512, "description": "Starting 1-based DMX address." },
                    "rollover_split": { "type": "boolean", "default": false },
                    "role": { "type": ["string", "null"], "enum": ["wash", "pixel_bar", "blinder", "strobe", null] },
                    "layout": { "type": "string", "enum": ["auto", "row", "grid", "arc"], "default": "row" },
                    "start_x": { "type": "number", "minimum": -2.0, "maximum": 3.0, "default": 0.15 },
                    "end_x": { "type": "number", "minimum": -2.0, "maximum": 3.0, "default": 0.85 },
                    "start_y": { "type": "number", "minimum": -2.0, "maximum": 3.0, "default": 0.25 },
                    "end_y": { "type": "number", "minimum": -2.0, "maximum": 3.0, "default": 0.75 },
                    "cols": { "type": "integer", "minimum": 1, "maximum": 64 },
                    "rotation_deg": { "type": "number", "minimum": -360.0, "maximum": 360.0, "default": 0.0 }
                }
            }
        }),
        json!({
            "name": "move_fixture_patch",
            "description": "Re-address an existing patched fixture to a new DMX universe and start channel (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["fixture_id", "universe", "address"],
                "properties": {
                    "fixture_id": { "type": "string" },
                    "universe": { "type": "integer", "minimum": 1, "maximum": 64 },
                    "address": { "type": "integer", "minimum": 1, "maximum": 512 },
                    "rollover_split": { "type": "boolean", "default": false }
                }
            }
        }),
        json!({
            "name": "change_fixture_mode",
            "description": "Switch a patched fixture's DMX mode in place (undoable). Use strategy='strict' to fail on overlap, 'shift_following' to shift colliding neighbors forward, or 'move_to_next_free' to move this fixture to the next fitting free slot.",
            "inputSchema": {
                "type": "object",
                "required": ["fixture_id", "mode"],
                "properties": {
                    "fixture_id": { "type": "string" },
                    "mode": { "type": "string", "minLength": 1 },
                    "strategy": {
                        "type": "string",
                        "enum": ["strict", "shift_following", "move_to_next_free"],
                        "default": "strict"
                    },
                    "rollover_split": { "type": "boolean" }
                }
            }
        }),
        json!({
            "name": "rename_fixture",
            "description": "Rename an existing patched fixture instance with a custom stage nickname (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["fixture_id", "name"],
                "properties": {
                    "fixture_id": { "type": "string" },
                    "name": { "type": "string", "minLength": 1 }
                }
            }
        }),
        json!({
            "name": "unpatch_fixture",
            "description": "Remove a patched fixture from ShowState by ID (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["fixture_id"],
                "properties": {
                    "fixture_id": { "type": "string", "minLength": 1 }
                }
            }
        }),
        json!({
            "name": "upsert_fixture_group",
            "description": "Create or update a named fixture/cell group with spatial ordering rule (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name", "targets"],
                "properties": {
                    "id": { "type": "string", "minLength": 1 },
                    "name": { "type": "string", "minLength": 1 },
                    "order": { "type": "string", "enum": ["linear", "reverse", "center_out", "mirror", "odd_even"], "default": "linear" },
                    "targets": { "type": "array", "minItems": 1, "items": { "type": "string" }, "description": "Fixture IDs or cell ranges like 'fx_001' or 'fx_001:0..7'." }
                }
            }
        }),
        json!({
            "name": "create_color_palette",
            "description": "Create or update a multi-stop OKLAB ColorPaletteDef (undoable). Supply explicit hex 'colors' (#RRGGBB) or generate a coordinated palette from 'base_hex' + 'harmony'.",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name"],
                "properties": {
                    "id": { "type": "string", "minLength": 1 },
                    "name": { "type": "string", "minLength": 1 },
                    "colors": { "type": "array", "minItems": 2, "maxItems": 16, "items": { "type": "string", "pattern": "^#[0-9A-Fa-f]{6}$" } },
                    "base_hex": { "type": "string", "pattern": "^#[0-9A-Fa-f]{6}$", "description": "Base #RRGGBB color used when 'colors' is omitted." },
                    "harmony": { "type": "string", "enum": ["analogous", "complementary", "triadic", "monochrome"], "default": "analogous" }
                }
            }
        }),
        json!({
            "name": "create_dimmer_palette",
            "description": "Create or update a named DimmerPaletteDef with normalized start/end intensity in [0.0, 1.0] (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name", "value_start", "value_end"],
                "properties": {
                    "id": { "type": "string", "minLength": 1 },
                    "name": { "type": "string", "minLength": 1 },
                    "value_start": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "value_end": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
                }
            }
        }),
        json!({
            "name": "upsert_fx_block",
            "description": "Create or update a reusable procedural FxBlockDef (static_trait, curve_1d, step_chase, spatial_shader_2d, or scene_sequence) in ShowState (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["block"],
                "properties": {
                    "block": { "type": "object", "description": "Complete FxBlockDef object matching ShowState.fx_library." }
                }
            }
        }),
        json!({
            "name": "upsert_scene",
            "description": "Create or update a SceneDef referencing FX blocks or a timeline (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["scene"],
                "properties": {
                    "scene": { "type": "object", "description": "Complete SceneDef object matching ShowState.scenes." }
                }
            }
        }),
        json!({
            "name": "analyze_timeline_audio",
            "description": "Run TaktLight's offline dual-band spectral-flux audio analyzer on a WAV file or synthetic beat track to detect BPM, beat-grid offset, and kick/snare transient markers.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "wav_path": { "type": ["string", "null"], "description": "Optional path to a local WAV audio file." },
                    "synthetic_bpm": { "type": ["number", "null"], "minimum": 40.0, "maximum": 240.0 },
                    "synthetic_duration_sec": { "type": ["number", "null"], "minimum": 1.0, "maximum": 3600.0 },
                    "transient_sensitivity": { "type": "number", "minimum": 0.0, "maximum": 1.0, "default": 0.65 }
                }
            }
        }),
        json!({
            "name": "upsert_timeline",
            "description": "Create or update a TimelineDef including tempo map, section markers, loop brackets, auto_zones (11 section kinds: intro, verse, pre_chorus, chorus, build, fill, drop, breakdown, bridge, solo, outro), auto_settings (vocabulary: electronic | song), and tracks (optional height_px 56..196) (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["timeline"],
                "properties": {
                    "timeline": { "type": "object", "description": "Complete TimelineDef object matching ShowState.timelines." }
                }
            }
        }),
        json!({
            "name": "place_timeline_clips",
            "description": "Populate one or more clips on a timeline track with optional alignment to beats, bars, or detected kick/snare transient markers (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["timeline_id", "track_id", "clips"],
                "properties": {
                    "timeline_id": { "type": "string", "minLength": 1 },
                    "track_id": { "type": "string", "minLength": 1 },
                    "track_name": { "type": "string" },
                    "track_type": { "type": "string", "enum": ["effect", "color", "music", "untyped"], "default": "effect" },
                    "target_group": { "type": ["string", "null"] },
                    "snap_to": { "type": "string", "enum": ["none", "beat", "bar", "kick", "snare", "any_transient"], "default": "beat" },
                    "replace_track_clips": { "type": "boolean", "default": false },
                    "transients": { "type": "array", "items": { "type": "object" }, "description": "Optional TransientMarker array from analyze_timeline_audio when snapping to kick/snare." },
                    "clips": {
                        "type": "array",
                        "minItems": 1,
                        "items": {
                            "type": "object",
                            "required": ["start_sec", "duration_sec"],
                            "properties": {
                                "ref_scene": { "type": ["string", "null"] },
                                "ref_block": { "type": ["string", "null"] },
                                "palette_override": { "type": ["string", "null"] },
                                "start_sec": { "type": "number", "minimum": 0.0 },
                                "duration_sec": { "type": "number", "exclusiveMinimum": 0.0 },
                                "fade_in_sec": { "type": "number", "minimum": 0.0, "default": 0.0 },
                                "fade_out_sec": { "type": "number", "minimum": 0.0, "default": 0.0 },
                                "transition_in_sec": { "type": "number", "minimum": 0.0, "default": 0.0, "description": "Centered crossfade transition duration (seconds) between the immediately preceding abutting clip and this clip." }
                            }
                        }
                    }
                }
            }
        }),
        json!({
            "name": "validate_ofl_fixture",
            "description": "Validate a custom Open Fixture Library (OFL) .json string offline against the embedded OFL JSON Schema and return expanded modes, pixel count, and actionable schema diagnostics.",
            "inputSchema": {
                "type": "object",
                "required": ["raw_json"],
                "properties": {
                    "raw_json": { "type": "string", "minLength": 2 }
                }
            }
        }),
        json!({
            "name": "save_ofl_fixture",
            "description": "Validate and persist a custom user Open Fixture Library (OFL) .json fixture profile under 'user/<slug>.json' so it can be patched immediately.",
            "inputSchema": {
                "type": "object",
                "required": ["slug", "raw_json"],
                "properties": {
                    "slug": { "type": "string", "minLength": 1, "description": "Alphanumeric fixture slug (e.g. 'studio_rgbw_bar')." },
                    "raw_json": { "type": "string", "minLength": 2 }
                }
            }
        }),
        json!({
            "name": "search_fixture_database",
            "description": "Search TaktLight's unified offline fixture database (Project Standard/User + bundled Open Fixture Library + bundled QLC+ library) by name, manufacturer, category, source, or DMX channel count.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Free-text search across manufacturer, model name, and category." },
                    "source": { "type": "string", "enum": ["all", "project", "ofl", "qlcplus"], "default": "all" },
                    "category": { "type": "string", "description": "Optional category filter (e.g. 'Moving Head', 'Color Changer', 'Pixel Bar')." },
                    "min_channels": { "type": "integer", "minimum": 1 },
                    "max_channels": { "type": "integer", "minimum": 1 },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 200, "default": 40 },
                    "offset": { "type": "integer", "minimum": 0, "default": 0 }
                }
            }
        }),
        json!({
            "name": "get_fixture_profile",
            "description": "Retrieve the complete OFL JSON definition and Rust-expanded DMX mode/channel maps for any project fixture ('standard/*', 'user/*') or bundled offline database fixture ('ofl/*', 'qlcplus/*').",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "minLength": 1, "description": "Fixture profile ID (e.g. 'standard/rlcv3.json', 'user/my_par.json', or 'ofl/...')." }
                }
            }
        }),
        json!({
            "name": "validate_fixture_profile",
            "description": "Validate either a raw OFL JSON string ('raw_json') or a structured Rust FixtureCreatorSpec ('creator_spec') against embedded offline OFL JSON schemas and return expanded modes and diagnostics.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "raw_json": { "type": "string", "minLength": 2 },
                    "creator_spec": { "type": "object", "description": "Structured FixtureCreatorSpec matching TaktLight's Rust fixture creator." }
                }
            }
        }),
        json!({
            "name": "create_or_update_fixture",
            "description": "Create or update a custom fixture profile under 'user/<slug>.json' from either raw OFL JSON ('raw_json') or a structured Rust FixtureCreatorSpec ('creator_spec'). Bumps fixture_library_revision for immediate UI sync.",
            "inputSchema": {
                "type": "object",
                "required": ["slug"],
                "properties": {
                    "slug": { "type": "string", "minLength": 1, "description": "Fixture slug (e.g. 'chauvet_intimidator_spot_260')." },
                    "raw_json": { "type": "string", "minLength": 2 },
                    "creator_spec": { "type": "object", "description": "Structured FixtureCreatorSpec compiled and validated in Rust." }
                }
            }
        }),
        json!({
            "name": "clone_fixture_from_database",
            "description": "Clone any bundled offline OFL, QLC+, or standard fixture into the local 'user/' project library (copy-on-edit) with an optional custom slug and display name.",
            "inputSchema": {
                "type": "object",
                "required": ["source_id"],
                "properties": {
                    "source_id": { "type": "string", "minLength": 1, "description": "Catalog or library ID returned by search_fixture_database." },
                    "slug": { "type": "string", "description": "Optional destination slug under user/." },
                    "new_name": { "type": "string", "description": "Optional custom display name." }
                }
            }
        }),
        json!({
            "name": "import_fixture_file",
            "description": "Import and convert a .json (OFL), .qxf (QLC+), or .gdtf (GDTF) fixture file into the local 'user/' library from a local file path or inline text/base64 payload.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Local filesystem path to a .json, .qxf, or .gdtf file." },
                    "file_name": { "type": "string", "description": "Filename hint when supplying inline content_text or content_base64 (e.g. 'spot.qxf')." },
                    "content_text": { "type": "string", "description": "Raw UTF-8 text of a .json or .qxf fixture file." },
                    "content_base64": { "type": "string", "description": "Base64-encoded bytes (required for binary .gdtf ZIP archives when not using path)." },
                    "slug": { "type": "string", "description": "Optional destination slug under user/." }
                }
            }
        }),
        json!({
            "name": "delete_fixture",
            "description": "Delete a custom user fixture profile ('user/*.json'). Refuses deletion if patched in the active show unless force=true.",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "minLength": 1, "description": "User fixture profile ID (e.g. 'user/my_par.json')." },
                    "force": { "type": "boolean", "default": false, "description": "Allow deleting even when referenced by patched fixtures in the current show." }
                }
            }
        }),
        json!({
            "name": "control_runtime",
            "description": "Mutate live RuntimeControl without pushing undo entries or interrupting the 44 Hz DMX engine (Grand Master, Blackout, trigger/release scenes, BPM, Tap/Sync Tap, speed multiplier/freeze, or timeline transport).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "blackout": { "type": "boolean" },
                    "grand_master": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "trigger_scene_id": { "type": "string" },
                    "release_scene_id": { "type": "string" },
                    "release_all_scenes": { "type": "boolean" },
                    "bpm": { "type": "number", "minimum": 20.0, "maximum": 300.0 },
                    "tap_tempo": { "type": "boolean" },
                    "sync_tap": { "type": "boolean" },
                    "speed_multiplier": { "type": "number", "minimum": 0.05, "maximum": 8.0 },
                    "speed_frozen": { "type": "boolean" },
                    "live_fade_override_sec": { "type": ["number", "null"], "minimum": 0.0, "maximum": 30.0 },
                    "quick_color_override_hex": { "type": ["string", "null"] },
                    "autopilot_next": { "type": "string", "enum": ["scene", "prev_scene", "color", "both"] },
                    "autopilot_promote_scene_id": { "type": "string" },
                    "timeline_id": { "type": ["string", "null"] },
                    "timeline_playing": { "type": "boolean" },
                    "timeline_playhead_sec": { "type": "number", "minimum": 0.0 }
                }
            }
        }),
        json!({
            "name": "undo_show",
            "description": "Undo the most recent ShowCommand mutation on ShowState.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "redo_show",
            "description": "Redo the most recently undone ShowCommand mutation on ShowState.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "export_show_bundle",
            "description": "Export the current show, referenced custom OFL .json fixture profiles, and linked audio files to a SHA-256 verified portable .takt.zip archive.",
            "inputSchema": {
                "type": "object",
                "required": ["path"],
                "properties": {
                    "path": { "type": "string", "minLength": 1, "description": "Destination .takt.zip file path." }
                }
            }
        }),
        json!({
            "name": "upsert_hazer_lane",
            "description": "Create or update an atmospheric Hazer / Fogger safety lane (explicit arming interlock, max-burst cutoff timer, and immunity from Blackout, Grand Master, and Auto-Pilot).",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name", "universe", "output_channel"],
                "properties": {
                    "id": { "type": "string", "minLength": 1 },
                    "name": { "type": "string", "minLength": 1 },
                    "universe": { "type": "integer", "minimum": 1 },
                    "output_channel": { "type": "integer", "minimum": 1, "maximum": 512 },
                    "fan_channel": { "type": ["integer", "null"], "minimum": 1, "maximum": 512 },
                    "max_output_dmx": { "type": "integer", "minimum": 1, "maximum": 255 },
                    "max_burst_sec": { "type": "number", "minimum": 1.0, "maximum": 60.0 },
                    "cooldown_sec": { "type": "number", "minimum": 0.0, "maximum": 120.0 }
                }
            }
        }),
        json!({
            "name": "apply_midi_preset",
            "description": "Apply a built-in hardware USB-MIDI controller preset (akai_apc_mini_mk1, akai_apc_mini_mk2, novation_launchpad, or behringer_xtouch_mini) wired to the show's current scenes, groups, and hazer lanes.",
            "inputSchema": {
                "type": "object",
                "required": ["preset_id"],
                "properties": {
                    "preset_id": {
                        "type": "string",
                        "enum": ["akai_apc_mini_mk1", "akai_apc_mini_mk2", "novation_launchpad", "behringer_xtouch_mini"]
                    },
                    "replace_existing": { "type": "boolean" }
                }
            }
        }),
        json!({
            "name": "upsert_position_palette",
            "description": "Create or update a named moving-head PositionPalette preset (normalized 0.0..=1.0 Pan/Tilt, undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name", "pan", "tilt"],
                "properties": {
                    "id": { "type": "string", "minLength": 1 },
                    "name": { "type": "string", "minLength": 1 },
                    "pan": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "tilt": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
                }
            }
        }),
        json!({
            "name": "upsert_beam_palette",
            "description": "Create or update a named moving-head BeamPalette preset (zoom, focus, iris, gobo_slot, gobo_rotation, prism, prism_rotation, frost, undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name"],
                "properties": {
                    "id": { "type": "string", "minLength": 1 },
                    "name": { "type": "string", "minLength": 1 },
                    "zoom": { "type": ["number", "null"], "minimum": 0.0, "maximum": 1.0 },
                    "focus": { "type": ["number", "null"], "minimum": 0.0, "maximum": 1.0 },
                    "iris": { "type": ["number", "null"], "minimum": 0.0, "maximum": 1.0 },
                    "gobo_slot": { "type": ["integer", "null"], "minimum": 0, "maximum": 64 },
                    "gobo_rotation": { "type": ["number", "null"], "minimum": -1.0, "maximum": 1.0 },
                    "prism": { "type": ["number", "null"], "minimum": 0.0, "maximum": 1.0 },
                    "prism_rotation": { "type": ["number", "null"], "minimum": -1.0, "maximum": 1.0 },
                    "frost": { "type": ["number", "null"], "minimum": 0.0, "maximum": 1.0 }
                }
            }
        }),
        json!({
            "name": "update_fixture_stage_bounds",
            "description": "Configure per-fixture Pan/Tilt invert, Pan/Tilt swap, and physical safe StageBounds min/max limits (0.0..=1.0, undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["fixture_id"],
                "properties": {
                    "fixture_id": { "type": "string", "minLength": 1 },
                    "pan_invert": { "type": "boolean", "default": false },
                    "tilt_invert": { "type": "boolean", "default": false },
                    "pan_tilt_swap": { "type": "boolean", "default": false },
                    "pan_min": { "type": "number", "minimum": 0.0, "maximum": 1.0, "default": 0.0 },
                    "pan_max": { "type": "number", "minimum": 0.0, "maximum": 1.0, "default": 1.0 },
                    "tilt_min": { "type": "number", "minimum": 0.0, "maximum": 1.0, "default": 0.0 },
                    "tilt_max": { "type": "number", "minimum": 0.0, "maximum": 1.0, "default": 1.0 }
                }
            }
        }),
        json!({
            "name": "set_live_position_and_beam",
            "description": "Apply or clear ephemeral live RuntimeControl Pan/Tilt XY Pad position and/or Beam/Optical overrides (zero undo, zero RenderPlan recompile).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "target": { "type": "string", "default": "all", "description": "'all', group ID, or fixture ID." },
                    "clear_position": { "type": "boolean", "default": false },
                    "clear_beam": { "type": "boolean", "default": false },
                    "pan": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "tilt": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "zoom": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "focus": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "iris": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "gobo_slot": { "type": "integer", "minimum": 0, "maximum": 64 },
                    "gobo_rotation": { "type": "number", "minimum": -1.0, "maximum": 1.0 },
                    "prism": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "prism_rotation": { "type": "number", "minimum": -1.0, "maximum": 1.0 },
                    "frost": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
                }
            }
        }),
        json!({
            "name": "rdm_manage",
            "description": "Discover Art-Net RDM fixtures (ArtTodRequest) or remotely configure DMX start address, operating personality, or Identify mode via ArtRdm.",
            "inputSchema": {
                "type": "object",
                "required": ["action"],
                "properties": {
                    "action": { "type": "string", "enum": ["discover", "list", "set_address", "set_personality", "identify"] },
                    "net": { "type": "integer", "minimum": 0, "maximum": 127 },
                    "target_ip": { "type": "string" },
                    "uid": { "type": "string", "description": "RDM responder UID formatted as MMMM:DDDDDDDD." },
                    "dmx_address": { "type": "integer", "minimum": 1, "maximum": 512 },
                    "personality": { "type": "integer", "minimum": 1, "maximum": 255 },
                    "identify": { "type": "boolean" }
                }
            }
        }),
    ];
    tools.extend(super::mcp_live_console::extra_mcp_tool_definitions());
    tools
}

fn generate_harmonious_hex_colors(base_hex: &str, harmony: &str) -> Result<Vec<String>, String> {
    if !validate_hex_color(base_hex) {
        return Err(format!(
            "Invalid base_hex '{base_hex}': expected #RRGGBB format"
        ));
    }
    let hex = base_hex.trim().trim_start_matches('#');
    let r = u8::from_str_radix(&hex[0..2], 16).unwrap_or(255) as f32 / 255.0;
    let g = u8::from_str_radix(&hex[2..4], 16).unwrap_or(85) as f32 / 255.0;
    let b = u8::from_str_radix(&hex[4..6], 16).unwrap_or(0) as f32 / 255.0;

    let (h, s, l) = rgb_to_hsl(r, g, b);
    let specs: Vec<(f32, f32, f32)> = match harmony {
        "complementary" => vec![(h, s, l), ((h + 180.0) % 360.0, s, l)],
        "triadic" => vec![
            (h, s, l),
            ((h + 120.0) % 360.0, s, l),
            ((h + 240.0) % 360.0, s, l),
        ],
        "monochrome" => vec![
            (h, s, (l * 0.45).clamp(0.12, 0.85)),
            (h, s, l),
            (
                h,
                (s * 0.7).clamp(0.1, 1.0),
                (l + (1.0 - l) * 0.45).clamp(0.2, 0.92),
            ),
        ],
        _ => vec![
            ((h + 330.0) % 360.0, s, l),
            (h, s, l),
            ((h + 30.0) % 360.0, s, l),
        ],
    };

    Ok(specs
        .into_iter()
        .map(|(hh, ss, ll)| {
            let (rr, gg, bb) = hsl_to_rgb(hh, ss, ll);
            format!(
                "#{:02X}{:02X}{:02X}",
                (rr.clamp(0.0, 1.0) * 255.0).round() as u8,
                (gg.clamp(0.0, 1.0) * 255.0).round() as u8,
                (bb.clamp(0.0, 1.0) * 255.0).round() as u8
            )
        })
        .collect())
}

fn rgb_to_hsl(r: f32, g: f32, b: f32) -> (f32, f32, f32) {
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) * 0.5;
    let d = max - min;
    if d < 1e-6 {
        return (0.0, 0.0, l);
    }
    let s = d / (1.0 - (2.0 * l - 1.0).abs()).max(1e-6);
    let mut h = if (max - r).abs() < 1e-6 {
        60.0 * (((g - b) / d) % 6.0)
    } else if (max - g).abs() < 1e-6 {
        60.0 * (((b - r) / d) + 2.0)
    } else {
        60.0 * (((r - g) / d) + 4.0)
    };
    if h < 0.0 {
        h += 360.0;
    }
    (h, s.clamp(0.0, 1.0), l.clamp(0.0, 1.0))
}

fn hsl_to_rgb(h: f32, s: f32, l: f32) -> (f32, f32, f32) {
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let x = c * (1.0 - (((h / 60.0) % 2.0) - 1.0).abs());
    let m = l - c * 0.5;
    let (r1, g1, b1) = match h {
        h if h < 60.0 => (c, x, 0.0),
        h if h < 120.0 => (x, c, 0.0),
        h if h < 180.0 => (0.0, c, x),
        h if h < 240.0 => (0.0, x, c),
        h if h < 300.0 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    (r1 + m, g1 + m, b1 + m)
}

fn execute_mcp_tool(app: &AppState, name: &str, args: Value) -> Value {
    match name {
        "configure_universe" => {
            let cfg: UniverseConfig = if args.get("protocol").and_then(Value::as_str).is_some() {
                let id = match args.get("id").and_then(Value::as_u64) {
                    Some(v) if (1..=64).contains(&v) => v as u16,
                    _ => {
                        return tool_err(
                            "Invalid configure_universe arguments: id must be 1..=64",
                            Some(json!({ "field": "id", "min": 1, "max": 64 })),
                        )
                    }
                };
                let proto_str = args
                    .get("protocol")
                    .and_then(Value::as_str)
                    .unwrap_or("artnet");
                let protocol = match proto_str {
                    "artnet" | "art_net" => {
                        let mode_str = args
                            .get("artnet_mode")
                            .and_then(Value::as_str)
                            .unwrap_or("broadcast");
                        let mode = if mode_str == "unicast" {
                            let ip_str =
                                args.get("target_ip").and_then(Value::as_str).unwrap_or("");
                            match ip_str.parse() {
                                Ok(target_ip) => ArtNetOutputMode::Unicast { target_ip },
                                Err(_) => {
                                    return tool_err(
                                        format!("Invalid target_ip '{ip_str}' for Art-Net unicast"),
                                        None,
                                    )
                                }
                            }
                        } else {
                            ArtNetOutputMode::Broadcast
                        };
                        ProtocolKind::ArtNet {
                            mode,
                            net: args.get("artnet_net").and_then(Value::as_u64).unwrap_or(0) as u8,
                            subnet: args
                                .get("artnet_subnet")
                                .and_then(Value::as_u64)
                                .unwrap_or(0) as u8,
                            uni: args
                                .get("artnet_universe")
                                .and_then(Value::as_u64)
                                .unwrap_or(0) as u8,
                        }
                    }
                    "sacn" => {
                        let mode_str = args
                            .get("sacn_mode")
                            .and_then(Value::as_str)
                            .unwrap_or("multicast");
                        let mode = if mode_str == "unicast" {
                            let ip_str =
                                args.get("target_ip").and_then(Value::as_str).unwrap_or("");
                            match ip_str.parse() {
                                Ok(target_ip) => SacnOutputMode::Unicast { target_ip },
                                Err(_) => {
                                    return tool_err(
                                        format!("Invalid target_ip '{ip_str}' for sACN unicast"),
                                        None,
                                    )
                                }
                            }
                        } else {
                            SacnOutputMode::Multicast
                        };
                        ProtocolKind::Sacn {
                            mode,
                            sacn_universe: args
                                .get("sacn_universe")
                                .and_then(Value::as_u64)
                                .unwrap_or(id as u64)
                                as u16,
                            priority: args
                                .get("sacn_priority")
                                .and_then(Value::as_u64)
                                .unwrap_or(100) as u8,
                        }
                    }
                    "usb_dmx" => {
                        let profile = match args
                            .get("profile")
                            .and_then(Value::as_str)
                            .unwrap_or("enttec_pro")
                        {
                            "enttec_pro" => UsbDmxProfile::EnttecPro,
                            "open_dmx" => UsbDmxProfile::OpenDmx,
                            other => {
                                return tool_err(
                                    format!(
                                        "Unsupported USB-DMX profile '{other}' (expected 'enttec_pro' or 'open_dmx')"
                                    ),
                                    Some(json!({ "field": "profile" })),
                                )
                            }
                        };
                        let port_index =
                            args.get("port_index").and_then(Value::as_u64).unwrap_or(1) as u8;
                        if !(1..=2).contains(&port_index) {
                            return tool_err(
                                format!("USB-DMX port_index {port_index} out of range [1, 2]"),
                                Some(json!({ "field": "port_index", "min": 1, "max": 2 })),
                            );
                        }
                        if profile == UsbDmxProfile::OpenDmx && port_index != 1 {
                            return tool_err(
                                "Open DMX interfaces only support port_index 1",
                                Some(json!({ "field": "port_index", "min": 1, "max": 1 })),
                            );
                        }
                        ProtocolKind::UsbDmx {
                            profile,
                            device_serial: args
                                .get("device_serial")
                                .and_then(Value::as_str)
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty()),
                            port_name: args
                                .get("port_name")
                                .and_then(Value::as_str)
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty()),
                            port_index,
                        }
                    }
                    other => {
                        return tool_err(
                            format!("Unsupported protocol '{other}'"),
                            Some(json!({ "field": "protocol" })),
                        )
                    }
                };
                UniverseConfig::new(id, protocol)
            } else {
                match serde_json::from_value(args) {
                    Ok(c) => c,
                    Err(e) => {
                        return tool_err(format!("Invalid configure_universe arguments: {e}"), None)
                    }
                }
            };
            if !(1..=64).contains(&cfg.id) {
                return tool_err(
                    format!("Universe id {} out of range [1, 64]", cfg.id),
                    Some(json!({ "field": "id", "min": 1, "max": 64 })),
                );
            }
            if let ProtocolKind::UsbDmx {
                profile,
                port_index,
                ..
            } = &cfg.protocol
            {
                if !(1..=2).contains(port_index) {
                    return tool_err(
                        format!("USB-DMX port_index {} out of range [1, 2]", port_index),
                        Some(json!({ "field": "port_index", "min": 1, "max": 2 })),
                    );
                }
                if *profile == UsbDmxProfile::OpenDmx && *port_index != 1 {
                    return tool_err(
                        "Open DMX interfaces only support port_index 1",
                        Some(json!({ "field": "port_index", "min": 1, "max": 1 })),
                    );
                }
            }
            match app.configure_universe(cfg) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "universes": snap.show.network_outputs.universes
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "list_usb_dmx_devices" => {
            let devices = app.list_usb_dmx_devices();
            let snap = app.snapshot();
            tool_ok(json!({
                "devices": devices,
                "bindings": snap.usb_dmx_bindings,
                "last_error": snap.last_usb_dmx_error,
                "preferred_serial": snap.preferred_usb_dmx_serial,
                "preferred_port": snap.preferred_usb_dmx_port
            }))
        }
        "set_preferred_usb_dmx_device" => {
            let clear = args
                .get("clear_preference")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let serial = if clear {
                None
            } else {
                args.get("preferred_serial")
                    .or_else(|| args.get("serial"))
                    .and_then(Value::as_str)
                    .map(String::from)
            };
            let port = if clear {
                None
            } else {
                args.get("preferred_port")
                    .or_else(|| args.get("port"))
                    .and_then(Value::as_str)
                    .map(String::from)
            };
            let snap = app.set_preferred_usb_dmx_device(serial, port);
            tool_ok(json!({
                "bindings": snap.usb_dmx_bindings,
                "preferred_serial": snap.preferred_usb_dmx_serial,
                "preferred_port": snap.preferred_usb_dmx_port
            }))
        }
        "patch_fixture_grid" => {
            #[derive(Deserialize)]
            struct Args {
                profile_id: String,
                mode_name: String,
                name_prefix: String,
                count: u16,
                universe: u16,
                address: u16,
                #[serde(default)]
                rollover_split: bool,
                #[serde(default)]
                role: Option<FixtureRole>,
                #[serde(default)]
                layout: Option<GridLayoutKind>,
                #[serde(default)]
                start_x: Option<f32>,
                #[serde(default)]
                end_x: Option<f32>,
                #[serde(default)]
                start_y: Option<f32>,
                #[serde(default)]
                end_y: Option<f32>,
                #[serde(default)]
                cols: Option<u16>,
                #[serde(default)]
                rotation_deg: Option<f32>,
            }
            let parsed: Args = match serde_json::from_value(args) {
                Ok(a) => a,
                Err(e) => {
                    return tool_err(format!("Invalid patch_fixture_grid arguments: {e}"), None)
                }
            };
            let req = PatchFixturesRequest {
                profile_id: parsed.profile_id,
                mode_name: parsed.mode_name,
                name_prefix: parsed.name_prefix,
                count: parsed.count,
                universe: parsed.universe,
                address: parsed.address,
                rollover_split: parsed.rollover_split,
                role: parsed.role,
                grid_layout: Some(PatchGridLayoutSpec {
                    kind: parsed.layout.unwrap_or(GridLayoutKind::Row),
                    start_x: parsed.start_x,
                    end_x: parsed.end_x,
                    start_y: parsed.start_y,
                    end_y: parsed.end_y,
                    cols: parsed.cols,
                    rotation_deg: parsed.rotation_deg,
                    scale_x: None,
                    scale_y: None,
                }),
            };
            match patch_fixtures_with_optional_layout(app, &req) {
                Ok(snap) => {
                    let added_slice = snap
                        .show
                        .patch
                        .iter()
                        .rev()
                        .take(req.count as usize)
                        .cloned()
                        .collect::<Vec<_>>();
                    tool_ok(json!({
                        "revision": snap.revision,
                        "toast": snap.toast,
                        "total_patched": snap.show.patch.len(),
                        "patched_fixtures": added_slice
                    }))
                }
                Err(err) => tool_err(err.message, err.details),
            }
        }
        "move_fixture_patch" => {
            #[derive(Deserialize)]
            struct Args {
                fixture_id: String,
                universe: u16,
                address: u16,
                #[serde(default)]
                rollover_split: bool,
            }
            let a: Args = match serde_json::from_value(args) {
                Ok(v) => v,
                Err(e) => {
                    return tool_err(format!("Invalid move_fixture_patch arguments: {e}"), None)
                }
            };
            match app.move_fixture_patch(&a.fixture_id, a.universe, a.address, a.rollover_split) {
                Ok(snap) => tool_ok(json!({ "revision": snap.revision, "toast": snap.toast })),
                Err(e) => tool_err(e, None),
            }
        }
        "change_fixture_mode" => {
            #[derive(Deserialize)]
            struct Args {
                fixture_id: String,
                mode: String,
                #[serde(default)]
                strategy: Option<ModeSwitchStrategy>,
                #[serde(default)]
                rollover_split: Option<bool>,
            }
            let a: Args = match serde_json::from_value(args) {
                Ok(v) => v,
                Err(e) => {
                    return tool_err(format!("Invalid change_fixture_mode arguments: {e}"), None)
                }
            };
            let rollover = a.rollover_split.unwrap_or_else(|| {
                app.rollover_enabled
                    .load(std::sync::atomic::Ordering::Acquire)
            });
            match app.change_fixture_mode(
                &a.fixture_id,
                &a.mode,
                a.strategy.unwrap_or(ModeSwitchStrategy::Strict),
                rollover,
            ) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "toast": snap.toast,
                    "patch": snap.show.patch
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "rename_fixture" => {
            let Some(fixture_id) = args.get("fixture_id").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'fixture_id'", None);
            };
            let Some(name) = args.get("name").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'name'", None);
            };
            match app.rename_fixture(fixture_id, name) {
                Ok(snap) => tool_ok(json!({ "revision": snap.revision, "toast": snap.toast })),
                Err(e) => tool_err(e, None),
            }
        }
        "unpatch_fixture" => {
            let Some(fixture_id) = args.get("fixture_id").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'fixture_id'", None);
            };
            match app.unpatch_fixture(fixture_id) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "remaining_fixtures": snap.show.patch.len()
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "upsert_fixture_group" => {
            #[derive(Deserialize)]
            struct Args {
                id: String,
                name: String,
                #[serde(default)]
                order: OrderRule,
                targets: Vec<String>,
            }
            let a: Args = match serde_json::from_value(args) {
                Ok(v) => v,
                Err(e) => {
                    return tool_err(format!("Invalid upsert_fixture_group arguments: {e}"), None)
                }
            };
            if a.targets.is_empty() {
                return tool_err(
                    "Group 'targets' must contain at least one fixture or cell range",
                    None,
                );
            }
            match app.upsert_group(FixtureGroupDef {
                id: a.id.clone(),
                name: a.name,
                order: a.order,
                targets: a.targets,
            }) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "group_id": a.id,
                    "total_groups": snap.show.groups.len()
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "create_color_palette" => {
            #[derive(Deserialize)]
            struct Args {
                id: String,
                name: String,
                #[serde(default)]
                colors: Option<Vec<String>>,
                #[serde(default)]
                base_hex: Option<String>,
                #[serde(default)]
                harmony: Option<String>,
            }
            let a: Args = match serde_json::from_value(args) {
                Ok(v) => v,
                Err(e) => {
                    return tool_err(format!("Invalid create_color_palette arguments: {e}"), None)
                }
            };
            let colors = if let Some(list) = a.colors {
                if list.len() < 2 || list.len() > 16 {
                    return tool_err("colors array must contain between 2 and 16 hex stops", None);
                }
                list
            } else if let Some(base) = a.base_hex {
                match generate_harmonious_hex_colors(
                    &base,
                    a.harmony.as_deref().unwrap_or("analogous"),
                ) {
                    Ok(c) => c,
                    Err(e) => return tool_err(e, None),
                }
            } else {
                return tool_err(
                    "Provide either 'colors' (2..16 #RRGGBB stops) or 'base_hex' (with optional 'harmony')",
                    None,
                );
            };
            let palette = ColorPaletteDef {
                id: a.id.clone(),
                name: a.name,
                hex_start: colors[0].clone(),
                hex_end: colors[colors.len() - 1].clone(),
                colors,
            };
            if let Err(err) = validate_color_palette(&palette) {
                return tool_err(err.message, err.details);
            }
            match app.upsert_color_palette(palette.clone()) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "palette": palette
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "create_dimmer_palette" => {
            let palette: DimmerPaletteDef = match serde_json::from_value(args) {
                Ok(p) => p,
                Err(e) => {
                    return tool_err(
                        format!("Invalid create_dimmer_palette arguments: {e}"),
                        None,
                    )
                }
            };
            if !(0.0..=1.0).contains(&palette.value_start)
                || !(0.0..=1.0).contains(&palette.value_end)
            {
                return tool_err(
                    "value_start and value_end must be within [0.0, 1.0]",
                    Some(json!({ "min": 0.0, "max": 1.0 })),
                );
            }
            match app.upsert_dimmer_palette(palette.clone()) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "palette": palette
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "upsert_fx_block" => {
            let block_val = args.get("block").cloned().unwrap_or(args);
            let block: FxBlockDef = match serde_json::from_value(block_val) {
                Ok(b) => b,
                Err(e) => return tool_err(format!("Invalid FxBlockDef: {e}"), None),
            };
            let id = block.id.clone();
            match app.upsert_fx_block(block) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "fx_block_id": id
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "upsert_scene" => {
            let scene_val = args.get("scene").cloned().unwrap_or(args);
            let scene: SceneDef = match serde_json::from_value(scene_val) {
                Ok(s) => s,
                Err(e) => return tool_err(format!("Invalid SceneDef: {e}"), None),
            };
            let id = scene.id.clone();
            match app.upsert_scene(scene) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "scene_id": id
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "analyze_timeline_audio" => {
            #[derive(Deserialize)]
            struct Args {
                #[serde(default)]
                wav_path: Option<String>,
                #[serde(default)]
                synthetic_bpm: Option<f32>,
                #[serde(default)]
                synthetic_duration_sec: Option<f64>,
                #[serde(default = "default_mcp_sens")]
                transient_sensitivity: f32,
            }
            fn default_mcp_sens() -> f32 {
                0.65
            }
            let a: Args = match serde_json::from_value(args) {
                Ok(v) => v,
                Err(e) => {
                    return tool_err(
                        format!("Invalid analyze_timeline_audio arguments: {e}"),
                        None,
                    )
                }
            };
            match app.analyze_audio(
                a.wav_path,
                a.synthetic_bpm,
                a.synthetic_duration_sec,
                a.transient_sensitivity.clamp(0.0, 1.0),
            ) {
                Ok(res) => tool_ok(json!({
                    "estimated_bpm": res.estimated_bpm,
                    "duration_sec": res.duration_sec,
                    "grid_offset_sec": res.grid_offset_sec,
                    "sha256": res.sha256,
                    "transient_count": res.transients.len(),
                    "transients": res.transients,
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "upsert_timeline" => {
            let tl_val = args.get("timeline").cloned().unwrap_or(args);
            let tl: TimelineDef = match serde_json::from_value(tl_val) {
                Ok(t) => t,
                Err(e) => return tool_err(format!("Invalid TimelineDef: {e}"), None),
            };
            let id = tl.id.clone();
            match app.upsert_timeline(tl, None) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "timeline_id": id
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "place_timeline_clips" => {
            #[derive(Deserialize)]
            struct Args {
                timeline_id: String,
                track_id: String,
                #[serde(default)]
                track_name: Option<String>,
                #[serde(default)]
                track_type: Option<TrackType>,
                #[serde(default)]
                target_group: Option<String>,
                #[serde(default)]
                snap_to: ClipSnapMode,
                #[serde(default)]
                replace_track_clips: bool,
                #[serde(default)]
                transients: Vec<taktlight_engine::audio::TransientMarker>,
                clips: Vec<ClipDef>,
            }
            let a: Args = match serde_json::from_value(args) {
                Ok(v) => v,
                Err(e) => {
                    return tool_err(format!("Invalid place_timeline_clips arguments: {e}"), None)
                }
            };
            let req = PlaceTimelineClipsRequest {
                track_id: a.track_id.clone(),
                track_name: a.track_name,
                track_type: a.track_type,
                target_group: a.target_group,
                snap_to: a.snap_to,
                transients: a.transients,
                replace_track_clips: a.replace_track_clips,
                clips: a.clips,
            };
            match place_timeline_clips_on_state(app, &a.timeline_id, &req) {
                Ok(snap) => {
                    let clip_count = snap
                        .show
                        .timelines
                        .iter()
                        .find(|t| t.id == a.timeline_id)
                        .and_then(|t| t.tracks.iter().find(|tr| tr.id == a.track_id))
                        .map(|tr| tr.clips.len())
                        .unwrap_or(0);
                    tool_ok(json!({
                        "revision": snap.revision,
                        "timeline_id": a.timeline_id,
                        "track_id": a.track_id,
                        "track_clip_count": clip_count
                    }))
                }
                Err(err) => tool_err(err.message, err.details),
            }
        }
        "validate_ofl_fixture" => {
            let Some(raw_json) = args.get("raw_json").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'raw_json'", None);
            };
            let res = AppState::validate_fixture(raw_json);
            tool_ok(serde_json::to_value(res).unwrap_or(Value::Null))
        }
        "save_ofl_fixture" => {
            let Some(slug) = args.get("slug").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'slug'", None);
            };
            let Some(raw_json) = args.get("raw_json").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'raw_json'", None);
            };
            match app.save_fixture(slug, raw_json) {
                Ok(detail) => tool_ok(json!({
                    "profile_id": detail.summary.id,
                    "name": detail.summary.name,
                    "pixel_count": detail.summary.pixel_count,
                    "modes": detail.summary.modes
                })),
                Err(issues) => tool_err(
                    "OFL fixture validation failed; fix the listed schema issues and retry.",
                    Some(serde_json::to_value(issues).unwrap_or(Value::Null)),
                ),
            }
        }
        "search_fixture_database" => {
            let query: CatalogSearchQuery = match serde_json::from_value(args) {
                Ok(q) => q,
                Err(e) => {
                    return tool_err(
                        format!("Invalid search_fixture_database arguments: {e}"),
                        None,
                    )
                }
            };
            let res = app.search_fixture_database(&query);
            tool_ok(serde_json::to_value(res).unwrap_or(Value::Null))
        }
        "get_fixture_profile" => {
            let Some(id) = args.get("id").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'id'", None);
            };
            match app.get_fixture_profile(id) {
                Ok(detail) => tool_ok(serde_json::to_value(detail).unwrap_or(Value::Null)),
                Err(e) => tool_err(e, None),
            }
        }
        "validate_fixture_profile" => {
            if let Some(raw_json) = args.get("raw_json").and_then(Value::as_str) {
                let res = AppState::validate_fixture(raw_json);
                return tool_ok(serde_json::to_value(res).unwrap_or(Value::Null));
            }
            if let Some(spec_val) = args.get("creator_spec") {
                let spec: FixtureCreatorSpec = match serde_json::from_value(spec_val.clone()) {
                    Ok(s) => s,
                    Err(e) => return tool_err(format!("Invalid creator_spec: {e}"), None),
                };
                let compiled = AppState::compile_fixture_creator_spec(&spec);
                return tool_ok(serde_json::to_value(compiled).unwrap_or(Value::Null));
            }
            tool_err("Provide either 'raw_json' or 'creator_spec'", None)
        }
        "create_or_update_fixture" => {
            let Some(slug) = args.get("slug").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'slug'", None);
            };
            let res = if let Some(raw_json) = args.get("raw_json").and_then(Value::as_str) {
                app.save_fixture(slug, raw_json)
            } else if let Some(spec_val) = args.get("creator_spec") {
                let spec: FixtureCreatorSpec = match serde_json::from_value(spec_val.clone()) {
                    Ok(s) => s,
                    Err(e) => return tool_err(format!("Invalid creator_spec: {e}"), None),
                };
                app.save_fixture_creator_spec(slug, &spec)
            } else {
                return tool_err("Provide either 'raw_json' or 'creator_spec'", None);
            };
            match res {
                Ok(detail) => tool_ok(json!({
                    "profile_id": detail.summary.id,
                    "name": detail.summary.name,
                    "pixel_count": detail.summary.pixel_count,
                    "modes": detail.summary.modes
                })),
                Err(issues) => tool_err(
                    "Fixture profile validation failed; fix the listed issues and retry.",
                    Some(serde_json::to_value(issues).unwrap_or(Value::Null)),
                ),
            }
        }
        "clone_fixture_from_database" => {
            let Some(source_id) = args.get("source_id").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'source_id'", None);
            };
            let slug = args.get("slug").and_then(Value::as_str);
            let new_name = args.get("new_name").and_then(Value::as_str);
            match app.clone_fixture_from_database(source_id, slug, new_name) {
                Ok(detail) => tool_ok(json!({
                    "profile_id": detail.summary.id,
                    "name": detail.summary.name,
                    "pixel_count": detail.summary.pixel_count,
                    "modes": detail.summary.modes
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "import_fixture_file" => {
            let slug = args.get("slug").and_then(Value::as_str);
            if let Some(p) = args
                .get("path")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                return match app.import_fixture_path(&PathBuf::from(p), slug) {
                    Ok(dto) => tool_ok(json!({
                        "profile_id": dto.detail.summary.id,
                        "name": dto.detail.summary.name,
                        "source_format": dto.source_format,
                        "pixel_count": dto.detail.summary.pixel_count,
                        "modes": dto.detail.summary.modes
                    })),
                    Err(e) => tool_err(e, None),
                };
            }
            let file_name = args
                .get("file_name")
                .and_then(Value::as_str)
                .unwrap_or("fixture.json");
            let bytes = if let Some(b64) = args.get("content_base64").and_then(Value::as_str) {
                match super::routes::decode_base64_standard(b64) {
                    Ok(b) => b,
                    Err(e) => return tool_err(e, None),
                }
            } else if let Some(txt) = args.get("content_text").and_then(Value::as_str) {
                txt.as_bytes().to_vec()
            } else {
                return tool_err("Provide 'path', 'content_text', or 'content_base64'", None);
            };
            match app.import_fixture_bytes(file_name, &bytes, slug) {
                Ok(dto) => tool_ok(json!({
                    "profile_id": dto.detail.summary.id,
                    "name": dto.detail.summary.name,
                    "source_format": dto.source_format,
                    "pixel_count": dto.detail.summary.pixel_count,
                    "modes": dto.detail.summary.modes
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "delete_fixture" => {
            let Some(id) = args.get("id").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'id'", None);
            };
            let force = args.get("force").and_then(Value::as_bool).unwrap_or(false);
            match app.delete_user_fixture_checked(id, force) {
                Ok(()) => tool_ok(json!({ "deleted": id })),
                Err(e) => tool_err(e, None),
            }
        }
        "control_runtime" => {
            #[derive(Deserialize)]
            struct Args {
                blackout: Option<bool>,
                grand_master: Option<f32>,
                trigger_scene_id: Option<String>,
                release_scene_id: Option<String>,
                release_all_scenes: Option<bool>,
                bpm: Option<f32>,
                tap_tempo: Option<bool>,
                sync_tap: Option<bool>,
                speed_multiplier: Option<f32>,
                speed_frozen: Option<bool>,
                autopilot_next: Option<taktlight_engine::audio::autopilot::AutoPilotNextKind>,
                autopilot_promote_scene_id: Option<String>,
                timeline_id: Option<Option<String>>,
                timeline_playing: Option<bool>,
                timeline_playhead_sec: Option<f64>,
            }
            let has_live_fade = args.get("live_fade_override_sec").is_some();
            let live_fade_val = args
                .get("live_fade_override_sec")
                .and_then(|v| v.as_f64())
                .map(|v| v as f32);
            let has_quick_color = args.get("quick_color_override_hex").is_some();
            let quick_color_val = args
                .get("quick_color_override_hex")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let a: Args = match serde_json::from_value(args) {
                Ok(v) => v,
                Err(e) => return tool_err(format!("Invalid control_runtime arguments: {e}"), None),
            };
            if let Some(gm) = a.grand_master {
                if !gm.is_finite() || !(0.0..=1.0).contains(&gm) {
                    return tool_err("grand_master must be in [0.0, 1.0]", None);
                }
                app.set_grand_master(gm);
            }
            if let Some(bo) = a.blackout {
                app.set_blackout(bo);
            }
            if a.release_all_scenes == Some(true) {
                app.release_all_scenes(None);
            }
            if let Some(ref sid) = a.release_scene_id {
                app.release_scene(sid, None);
            }
            if let Some(ref sid) = a.trigger_scene_id {
                if let Err(e) = app.trigger_scene(sid, None) {
                    return tool_err(e, None);
                }
            }
            if let Some(bpm) = a.bpm {
                if !bpm.is_finite() || !(20.0..=300.0).contains(&bpm) {
                    return tool_err("bpm must be in [20.0, 300.0]", None);
                }
                app.set_live_bpm(bpm, None);
            }
            if a.tap_tempo == Some(true) {
                app.tap_tempo(None);
            }
            if a.sync_tap == Some(true) {
                app.sync_tap(None);
            }
            if let Some(mult) = a.speed_multiplier {
                if !mult.is_finite() || !(0.05..=8.0).contains(&mult) {
                    return tool_err("speed_multiplier must be in [0.05, 8.0]", None);
                }
                app.set_speed_multiplier(mult, None);
            }
            if let Some(frz) = a.speed_frozen {
                app.set_speed_frozen(frz, None);
            }
            if has_live_fade {
                app.set_live_fade_override(live_fade_val);
            }
            if has_quick_color {
                app.set_quick_color_override(quick_color_val);
            }
            if let Some(kind) = a.autopilot_next {
                if let Err(e) = app.trigger_autopilot_next(kind, None) {
                    return tool_err(e, None);
                }
            }
            if let Some(ref sid) = a.autopilot_promote_scene_id {
                if let Err(e) = app.promote_autopilot_scene(sid, None) {
                    return tool_err(e, None);
                }
            }
            if let Some(playing) = a.timeline_playing {
                let tl_id = a
                    .timeline_id
                    .unwrap_or_else(|| app.snapshot().active_timeline_id);
                app.set_timeline_transport(tl_id, playing, a.timeline_playhead_sec, None);
            }
            tool_ok(serde_json::to_value(app.snapshot()).unwrap_or(Value::Null))
        }
        "undo_show" => match app.undo() {
            Ok(snap) => tool_ok(json!({
                "revision": snap.revision,
                "can_undo": snap.can_undo,
                "can_redo": snap.can_redo
            })),
            Err(e) => tool_err(e, None),
        },
        "redo_show" => match app.redo() {
            Ok(snap) => tool_ok(json!({
                "revision": snap.revision,
                "can_undo": snap.can_undo,
                "can_redo": snap.can_redo
            })),
            Err(e) => tool_err(e, None),
        },
        "export_show_bundle" => {
            let Some(path_str) = args.get("path").and_then(Value::as_str) else {
                return tool_err("Missing required string parameter 'path'", None);
            };
            let dest = PathBuf::from(path_str.trim());
            match app.export_show_bundle_to_path(&dest) {
                Ok(report) => tool_ok(json!({
                    "path": normalize_display_path(&dest),
                    "report": report
                })),
                Err(e) => tool_err(e, None),
            }
        }
        "upsert_hazer_lane" => {
            match serde_json::from_value::<taktlight_engine::show::xml::HazerLaneDef>(args) {
                Ok(lane) => match app.upsert_hazer_lane(lane) {
                    Ok(snap) => tool_ok(json!({
                        "revision": snap.revision,
                        "hazer_lanes": snap.show.hazer_lanes
                    })),
                    Err(e) => tool_err(e, None),
                },
                Err(e) => tool_err(format!("Invalid hazer lane payload: {e}"), None),
            }
        }
        "apply_midi_preset" => {
            #[derive(Deserialize)]
            struct Args {
                preset_id: taktlight_engine::midi::MidiControllerPresetId,
                replace_existing: Option<bool>,
            }
            match serde_json::from_value::<Args>(args) {
                Ok(a) => {
                    match app.apply_midi_preset(a.preset_id, a.replace_existing.unwrap_or(true)) {
                        Ok(snap) => tool_ok(json!({
                            "revision": snap.revision,
                            "mapping_count": snap.show.midi_mappings.len()
                        })),
                        Err(e) => tool_err(e, None),
                    }
                }
                Err(e) => tool_err(format!("Invalid preset arguments: {e}"), None),
            }
        }
        "upsert_position_palette" => match serde_json::from_value::<PositionPaletteDef>(args) {
            Ok(pal) => match app.upsert_position_palette(pal) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "position_palettes": snap.show.position_palettes
                })),
                Err(e) => tool_err(e, None),
            },
            Err(e) => tool_err(format!("Invalid position palette payload: {e}"), None),
        },
        "upsert_beam_palette" => match serde_json::from_value::<BeamPaletteDef>(args) {
            Ok(pal) => match app.upsert_beam_palette(pal) {
                Ok(snap) => tool_ok(json!({
                    "revision": snap.revision,
                    "beam_palettes": snap.show.beam_palettes
                })),
                Err(e) => tool_err(e, None),
            },
            Err(e) => tool_err(format!("Invalid beam palette payload: {e}"), None),
        },
        "update_fixture_stage_bounds" => {
            #[derive(Deserialize)]
            struct Args {
                fixture_id: String,
                #[serde(flatten)]
                stage_bounds: StageBounds,
            }
            match serde_json::from_value::<Args>(args) {
                Ok(a) => match app.update_fixture_stage_bounds(&a.fixture_id, a.stage_bounds, None)
                {
                    Ok(snap) => tool_ok(json!({
                        "revision": snap.revision,
                        "fixture_id": a.fixture_id,
                        "stage_bounds": a.stage_bounds.sanitized()
                    })),
                    Err(e) => tool_err(e, None),
                },
                Err(e) => tool_err(format!("Invalid stage_bounds arguments: {e}"), None),
            }
        }
        "set_live_position_and_beam" => {
            let target = args
                .get("target")
                .and_then(Value::as_str)
                .unwrap_or("all")
                .to_string();
            let clear_pos = args
                .get("clear_position")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let clear_beam = args
                .get("clear_beam")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if clear_pos {
                app.clear_live_position_override(Some(target.clone()));
            } else if let (Some(pan), Some(tilt)) = (
                args.get("pan").and_then(Value::as_f64),
                args.get("tilt").and_then(Value::as_f64),
            ) {
                app.set_live_position_override(target.clone(), pan as f32, tilt as f32);
            }
            if clear_beam {
                app.clear_live_beam_override(Some(target.clone()));
            } else {
                let beam = LiveBeamOverride {
                    zoom: args.get("zoom").and_then(Value::as_f64).map(|v| v as f32),
                    focus: args.get("focus").and_then(Value::as_f64).map(|v| v as f32),
                    iris: args.get("iris").and_then(Value::as_f64).map(|v| v as f32),
                    gobo_slot: args
                        .get("gobo_slot")
                        .and_then(Value::as_u64)
                        .map(|v| v as u16),
                    gobo_rotation: args
                        .get("gobo_rotation")
                        .and_then(Value::as_f64)
                        .map(|v| v as f32),
                    prism: args.get("prism").and_then(Value::as_f64).map(|v| v as f32),
                    prism_rotation: args
                        .get("prism_rotation")
                        .and_then(Value::as_f64)
                        .map(|v| v as f32),
                    frost: args.get("frost").and_then(Value::as_f64).map(|v| v as f32),
                };
                if beam != LiveBeamOverride::default() {
                    app.set_live_beam_override(target.clone(), beam);
                }
            }
            let snap = app.snapshot();
            tool_ok(json!({
                "live_position_overrides": snap.live_position_overrides,
                "live_beam_overrides": snap.live_beam_overrides
            }))
        }
        "rdm_manage" => {
            let action = args.get("action").and_then(Value::as_str).unwrap_or("");
            match action {
                "discover" => {
                    let net = args.get("net").and_then(Value::as_u64).map(|v| v as u8);
                    let target_ip = args
                        .get("target_ip")
                        .and_then(Value::as_str)
                        .map(String::from);
                    match app.rdm_discover(net, None, target_ip) {
                        Ok(snap) => tool_ok(json!({ "devices": snap.discovered_rdm_devices })),
                        Err(e) => tool_err(e, None),
                    }
                }
                "list" => {
                    let snap = app.snapshot();
                    tool_ok(json!({ "devices": snap.discovered_rdm_devices }))
                }
                "set_address" => {
                    let uid = args.get("uid").and_then(Value::as_str).unwrap_or("");
                    let addr = args.get("dmx_address").and_then(Value::as_u64).unwrap_or(0) as u16;
                    match app.rdm_set_dmx_address(uid, addr) {
                        Ok(snap) => tool_ok(json!({ "devices": snap.discovered_rdm_devices })),
                        Err(e) => tool_err(e, None),
                    }
                }
                "set_personality" => {
                    let uid = args.get("uid").and_then(Value::as_str).unwrap_or("");
                    let pers = args.get("personality").and_then(Value::as_u64).unwrap_or(0) as u8;
                    match app.rdm_set_personality(uid, pers) {
                        Ok(snap) => tool_ok(json!({ "devices": snap.discovered_rdm_devices })),
                        Err(e) => tool_err(e, None),
                    }
                }
                "identify" => {
                    let uid = args.get("uid").and_then(Value::as_str).unwrap_or("");
                    let identify = args
                        .get("identify")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    match app.rdm_set_identify(uid, identify) {
                        Ok(snap) => tool_ok(json!({ "devices": snap.discovered_rdm_devices })),
                        Err(e) => tool_err(e, None),
                    }
                }
                other => tool_err(format!("Unsupported rdm_manage action '{other}'"), None),
            }
        }
        other => {
            if let Some(res) =
                super::mcp_live_console::try_dispatch_extra_mcp_tool(app, other, args)
            {
                res
            } else {
                tool_err(format!("Unknown MCP tool '{other}'"), None)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call_rpc(app: &AppState, method: &str, params: Value) -> Value {
        handle_mcp_jsonrpc(
            app,
            JsonRpcRequest {
                jsonrpc: "2.0".to_string(),
                id: Some(json!(1)),
                method: method.to_string(),
                params,
            },
        )
        .expect("JSON-RPC response")
    }

    #[test]
    fn mcp_initialize_lists_tools_resources_and_client_configs() {
        let app = AppState::new(false);

        let init = call_rpc(&app, "initialize", json!({}));
        assert_eq!(init["result"]["protocolVersion"], MCP_PROTOCOL_VERSION);
        assert_eq!(init["result"]["serverInfo"]["name"], "taktlight-mcp");

        let tools = call_rpc(&app, "tools/list", json!({}));
        let tool_arr = tools["result"]["tools"].as_array().unwrap();
        assert!(tool_arr.len() >= 15);
        for t in tool_arr {
            assert!(t["name"].as_str().is_some());
            assert!(t["description"].as_str().is_some());
            assert!(t["inputSchema"].is_object());
        }

        let resources = call_rpc(&app, "resources/list", json!({}));
        let res_arr = resources["result"]["resources"].as_array().unwrap();
        assert_eq!(res_arr.len(), 8);

        let configs = build_mcp_client_configs(8765, true);
        assert_eq!(configs.snippets.len(), 4);
        assert!(configs.snippets.iter().any(|s| s.id == "claude_desktop"));
        assert!(configs.snippets.iter().any(|s| s.id == "cursor"));
        assert!(configs.snippets.iter().any(|s| s.id == "antigravity"));
        assert!(configs.snippets.iter().any(|s| s.id == "generic"));
    }

    #[test]
    fn mcp_end_to_end_ai_authoring_workflow_patch_palette_ofl_and_transient_clips() {
        let app = AppState::new(false);

        // 1. Author and validate a custom OFL profile
        let custom_ofl = r#"{
          "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
          "name": "MCP Mini Wash",
          "shortName": "MCPWash",
          "categories": ["Color Changer"],
          "meta": { "authors": ["AI"], "createDate": "2026-12-06", "lastModifyDate": "2026-12-06" },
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
        let saved = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "save_ofl_fixture",
                "arguments": { "slug": "mcp_mini_wash", "raw_json": custom_ofl }
            }),
        );
        assert_eq!(saved["result"]["isError"], false);
        assert_eq!(
            saved["result"]["structuredContent"]["profile_id"],
            "user/mcp_mini_wash.json"
        );

        // 2. Patch a 4-fixture 2x2 grid
        let patched = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "patch_fixture_grid",
                "arguments": {
                    "profile_id": "user/mcp_mini_wash.json",
                    "mode_name": "4ch RGBD",
                    "name_prefix": "Wash",
                    "count": 4,
                    "universe": 1,
                    "address": 1,
                    "layout": "grid",
                    "cols": 2,
                    "role": "wash"
                }
            }),
        );
        assert_eq!(patched["result"]["isError"], false);
        assert_eq!(patched["result"]["structuredContent"]["total_patched"], 4);

        // 3. Generate a coordinated triadic color palette from base_hex
        let pal = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "create_color_palette",
                "arguments": {
                    "id": "pal_ai_triad",
                    "name": "AI Triad",
                    "base_hex": "#FF5500",
                    "harmony": "triadic"
                }
            }),
        );
        assert_eq!(pal["result"]["isError"], false);
        assert_eq!(
            pal["result"]["structuredContent"]["palette"]["colors"]
                .as_array()
                .unwrap()
                .len(),
            3
        );

        // 4. Analyze synthetic 128 BPM track & place transient-snapped clips
        let analysis = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "analyze_timeline_audio",
                "arguments": {
                    "synthetic_bpm": 128.0,
                    "synthetic_duration_sec": 8.0,
                    "transient_sensitivity": 0.65
                }
            }),
        );
        assert_eq!(analysis["result"]["isError"], false);
        let transients = analysis["result"]["structuredContent"]["transients"].clone();

        let _ = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "upsert_timeline",
                "arguments": {
                    "timeline": {
                        "id": "tl_mcp",
                        "name": "MCP Song",
                        "duration_sec": 8.0,
                        "grid_offset_sec": 0.0,
                        "tempo_map": [{ "at_sec": 0.0, "bpm": 128.0 }],
                        "tracks": []
                    }
                }
            }),
        );

        let placed = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "place_timeline_clips",
                "arguments": {
                    "timeline_id": "tl_mcp",
                    "track_id": "trk_kicks",
                    "track_name": "Kick Hits",
                    "snap_to": "kick",
                    "transients": transients,
                    "clips": [
                        { "start_sec": 0.5, "duration_sec": 0.25 },
                        { "start_sec": 2.0, "duration_sec": 0.25 }
                    ]
                }
            }),
        );
        assert_eq!(placed["result"]["isError"], false);
        assert_eq!(placed["result"]["structuredContent"]["track_clip_count"], 2);

        // 5. Inspect read-only resource
        let patch_res = call_rpc(
            &app,
            "resources/read",
            json!({ "uri": "taktlight://show/patch" }),
        );
        let text = patch_res["result"]["contents"][0]["text"].as_str().unwrap();
        let parsed: Value = serde_json::from_str(text).unwrap();
        assert_eq!(parsed["patch"].as_array().unwrap().len(), 4);

        // 6. Actionable validation error on bad parameter range
        let bad = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "control_runtime",
                "arguments": { "grand_master": 4.2 }
            }),
        );
        assert_eq!(bad["result"]["isError"], true);
    }

    #[test]
    fn mcp_moving_heads_palettes_stage_bounds_live_overrides_and_rdm_contract() {
        let app = AppState::new(false);

        // 1. Patch a fixture so we can configure StageBounds
        let mode_name = app
            .fixture_library
            .read()
            .get_entry("standard/rlcv3.json")
            .unwrap()
            .expanded_modes[0]
            .name
            .clone();
        let patched = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "patch_fixture_grid",
                "arguments": {
                    "profile_id": "standard/rlcv3.json",
                    "mode_name": mode_name,
                    "name_prefix": "Spot",
                    "count": 1,
                    "universe": 1,
                    "address": 1
                }
            }),
        );
        assert_eq!(patched["result"]["isError"], false);
        let fx_id = app.show_state.read().patch[0].id.clone();

        // 2. Upsert PositionPalette & BeamPalette
        let pos = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "upsert_position_palette",
                "arguments": { "id": "pos_stage", "name": "Center Stage", "pan": 0.5, "tilt": 0.35 }
            }),
        );
        assert_eq!(pos["result"]["isError"], false);

        let beam = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "upsert_beam_palette",
                "arguments": { "id": "beam_spot", "name": "Sharp Spot", "zoom": 0.2, "focus": 0.7, "gobo_slot": 2, "prism": 1.0, "frost": 0.0 }
            }),
        );
        assert_eq!(beam["result"]["isError"], false);

        // 3. Verify taktlight://show/palettes resource includes both new palette collections
        let pal_res = call_rpc(
            &app,
            "resources/read",
            json!({ "uri": "taktlight://show/palettes" }),
        );
        let pal_json: Value =
            serde_json::from_str(pal_res["result"]["contents"][0]["text"].as_str().unwrap())
                .unwrap();
        assert_eq!(pal_json["position_palettes"].as_array().unwrap().len(), 1);
        assert_eq!(pal_json["beam_palettes"].as_array().unwrap().len(), 1);

        // 4. Update StageBounds
        let sb = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "update_fixture_stage_bounds",
                "arguments": {
                    "fixture_id": fx_id,
                    "pan_invert": true,
                    "pan_min": 0.15,
                    "pan_max": 0.85,
                    "tilt_min": 0.1,
                    "tilt_max": 0.7
                }
            }),
        );
        assert_eq!(sb["result"]["isError"], false);

        // 5. Live XY Pad & Beam overrides (ephemeral RuntimeControl)
        let live = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "set_live_position_and_beam",
                "arguments": { "target": "all", "pan": 0.65, "tilt": 0.4, "zoom": 0.3, "frost": 0.5 }
            }),
        );
        assert_eq!(live["result"]["isError"], false);
        assert!(live["result"]["structuredContent"]["live_position_overrides"]["all"].is_object());
        assert!(live["result"]["structuredContent"]["live_beam_overrides"]["all"].is_object());

        // 6. Art-Net RDM discover / list / validation
        let rdm_disc = call_rpc(
            &app,
            "tools/call",
            json!({ "name": "rdm_manage", "arguments": { "action": "discover", "net": 0 } }),
        );
        assert_eq!(rdm_disc["result"]["isError"], false);
        let rdm_bad = call_rpc(
            &app,
            "tools/call",
            json!({ "name": "rdm_manage", "arguments": { "action": "set_address", "uid": "bad", "dmx_address": 1 } }),
        );
        assert_eq!(rdm_bad["result"]["isError"], true);
    }

    #[test]
    fn mcp_drop_10_5_fixture_database_creator_import_and_delete_workflow() {
        let app = AppState::new(false);

        // 1. Search unified offline fixture database
        let search = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "search_fixture_database",
                "arguments": { "query": "Stairville", "limit": 10 }
            }),
        );
        assert_eq!(search["result"]["isError"], false);
        let items = search["result"]["structuredContent"]["items"]
            .as_array()
            .unwrap();
        assert!(!items.is_empty(), "expected bundled Stairville fixtures");
        let first_id = items[0]["id"].as_str().unwrap().to_string();

        // 2. Get full expanded fixture profile directly from offline database
        let profile = call_rpc(
            &app,
            "tools/call",
            json!({ "name": "get_fixture_profile", "arguments": { "id": first_id } }),
        );
        assert_eq!(profile["result"]["isError"], false);
        assert!(!profile["result"]["structuredContent"]["expanded_modes"]
            .as_array()
            .unwrap()
            .is_empty());

        // 3. Clone from offline database into user/
        let cloned = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "clone_fixture_from_database",
                "arguments": { "source_id": first_id, "slug": "cloned_stairville", "new_name": "Rig Stairville" }
            }),
        );
        assert_eq!(cloned["result"]["isError"], false);
        assert_eq!(
            cloned["result"]["structuredContent"]["profile_id"],
            "user/cloned_stairville.json"
        );

        // 4. Create via structured Rust creator_spec
        let spec = taktlight_engine::ofl::creator::creator_template_spec("rgb_par");
        let val = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "validate_fixture_profile",
                "arguments": { "creator_spec": spec }
            }),
        );
        assert_eq!(val["result"]["isError"], false);
        assert_eq!(val["result"]["structuredContent"]["valid"], true);

        let created = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "create_or_update_fixture",
                "arguments": { "slug": "mcp_creator_par", "creator_spec": spec }
            }),
        );
        assert_eq!(created["result"]["isError"], false);
        assert_eq!(
            created["result"]["structuredContent"]["profile_id"],
            "user/mcp_creator_par.json"
        );

        // 5. Import QLC+ .qxf file inline
        let qxf_xml = r#"<FixtureDefinition><Manufacturer>Showtec</Manufacturer><Model>Compact Par 7</Model><Type>Color Changer</Type><Channel Name="Dimmer" Preset="IntensityMasterDimmer"/><Channel Name="Red" Preset="IntensityRed"/><Mode Name="2ch"><Channel Number="0">Dimmer</Channel><Channel Number="1">Red</Channel></Mode></FixtureDefinition>"#;
        let imported = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "import_fixture_file",
                "arguments": { "file_name": "showtec.qxf", "content_text": qxf_xml, "slug": "imported_showtec" }
            }),
        );
        assert_eq!(imported["result"]["isError"], false);
        assert_eq!(
            imported["result"]["structuredContent"]["source_format"],
            "qxf"
        );

        // 6. Delete user fixture cleanly
        let deleted = call_rpc(
            &app,
            "tools/call",
            json!({ "name": "delete_fixture", "arguments": { "id": "user/imported_showtec.json" } }),
        );
        assert_eq!(deleted["result"]["isError"], false);
    }

    #[test]
    fn mcp_patches_native_catalog_fixture_directly_and_switches_dmx_mode_with_shift() {
        let app = AppState::new_with_fixtures_dir(false, None);
        // 1. Search for an offline OFL entry with >= 2 modes of different channel counts
        let search = call_rpc(
            &app,
            "tools/call",
            json!({
                "name": "search_fixture_database",
                "arguments": { "source": "ofl", "limit": 20 }
            }),
        );
        assert_eq!(search["result"]["isError"], false);
        let items = search["result"]["structuredContent"]["items"]
            .as_array()
            .expect("items array");
        if let Some(ofl_item) = items.first() {
            let ofl_id = ofl_item["id"].as_str().unwrap();
            let ofl_mode = ofl_item["modes"][0]["name"].as_str().unwrap();
            let before_user_count = app.fixture_library.read().list_summaries().len();
            let patched = call_rpc(
                &app,
                "tools/call",
                json!({
                    "name": "patch_fixture_grid",
                    "arguments": {
                        "profile_id": ofl_id,
                        "mode_name": ofl_mode,
                        "name_prefix": "NativeOFL",
                        "count": 1,
                        "universe": 1,
                        "address": 1
                    }
                }),
            );
            assert_eq!(patched["result"]["isError"], false);
            assert_eq!(
                app.fixture_library.read().list_summaries().len(),
                before_user_count,
                "patching native ofl/* catalog fixture must not clone into user library"
            );
        }

        // 2. Patch 2 RLCV3 bars back-to-back in 1-segment mode, then widen the first with shift_following
        let app2 = AppState::new_with_fixtures_dir(false, None);
        let rlcv3 = app2
            .get_fixture_profile("standard/rlcv3.json")
            .expect("rlcv3");
        let small_mode = rlcv3
            .expanded_modes
            .iter()
            .min_by_key(|m| m.channel_count)
            .unwrap()
            .clone();
        let big_mode = rlcv3
            .expanded_modes
            .iter()
            .max_by_key(|m| m.channel_count)
            .unwrap()
            .clone();
        assert!(big_mode.channel_count > small_mode.channel_count);

        let p = call_rpc(
            &app2,
            "tools/call",
            json!({
                "name": "patch_fixture_grid",
                "arguments": {
                    "profile_id": "standard/rlcv3.json",
                    "mode_name": small_mode.name,
                    "name_prefix": "Bar",
                    "count": 2,
                    "universe": 1,
                    "address": 1
                }
            }),
        );
        assert_eq!(p["result"]["isError"], false);
        let fx1_id = p["result"]["structuredContent"]["patched_fixtures"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["address"].as_u64() == Some(1))
            .expect("fixture at address 1")["id"]
            .as_str()
            .unwrap()
            .to_string();

        // Strict must detect collision with Bar 2
        let strict_res = call_rpc(
            &app2,
            "tools/call",
            json!({
                "name": "change_fixture_mode",
                "arguments": {
                    "fixture_id": fx1_id,
                    "mode": big_mode.name,
                    "strategy": "strict"
                }
            }),
        );
        assert_eq!(strict_res["result"]["isError"], true);

        // Shift following must succeed and move Bar 2 cleanly past Bar 1
        let shift_res = call_rpc(
            &app2,
            "tools/call",
            json!({
                "name": "change_fixture_mode",
                "arguments": {
                    "fixture_id": fx1_id,
                    "mode": big_mode.name,
                    "strategy": "shift_following"
                }
            }),
        );
        assert_eq!(shift_res["result"]["isError"], false);
        let snap = app2.show_snapshot();
        assert_eq!(snap.show.patch[0].mode, big_mode.name);
        assert_eq!(snap.show.patch[0].address, 1);
        assert_eq!(
            snap.show.patch[1].address,
            (big_mode.channel_count as u16) + 1
        );

        // Single undo restores both Bar 1 mode and Bar 2 address atomically
        let undone = app2.undo().unwrap();
        assert_eq!(undone.show.patch[0].mode, small_mode.name);
        assert_eq!(
            undone.show.patch[1].address,
            (small_mode.channel_count as u16) + 1
        );
    }
}
