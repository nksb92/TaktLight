use serde_json::{json, Value};

use taktlight_engine::protocol::dmx_input::DmxInputConfig;
use taktlight_engine::protocol::streamdeck::StreamDeckConfig;
use taktlight_engine::show::xml::{LiveColorListDef, LiveFaderDef, LiveTabDef};
use taktlight_engine::sync::osc::OscConfig;

use crate::AppState;

pub(crate) fn extra_mcp_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "upsert_live_fader",
            "description": "Create or update a Live Fader (raw_dmx, scene_intensity, or group_dimmer) with unified Priority 0..=10 (default 5; 8..=10 Pass 2 override).",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name", "source"],
                "properties": {
                    "id": { "type": "string" },
                    "name": { "type": "string" },
                    "source": {
                        "type": "object",
                        "description": "Tagged enum: {kind:'raw_dmx', channels:[{universe,channel}], merge_mode:'htp'|'ltp'} | {kind:'scene_intensity', scene_id} | {kind:'group_dimmer', group_id}"
                    },
                    "priority": { "type": "integer", "minimum": 0, "maximum": 10, "default": 5 },
                    "color": { "type": "string" }
                }
            }
        }),
        json!({
            "name": "delete_live_fader",
            "description": "Delete a Live Fader from the show (undoable) and clear its runtime level.",
            "inputSchema": {
                "type": "object",
                "required": ["fader_id"],
                "properties": {
                    "fader_id": { "type": "string" }
                }
            }
        }),
        json!({
            "name": "set_live_fader",
            "description": "Set a Live Fader runtime level (0.0..=1.0). For Raw DMX and Scene Intensity faders, 0.0 releases the fader.",
            "inputSchema": {
                "type": "object",
                "required": ["fader_id", "value"],
                "properties": {
                    "fader_id": { "type": "string" },
                    "value": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
                }
            }
        }),
        json!({
            "name": "set_color_mix_var",
            "description": "Set live MAIN or ACCENT FX color variable (resolved by var:main and var:accent in scenes/FX).",
            "inputSchema": {
                "type": "object",
                "required": ["slot", "hex"],
                "properties": {
                    "slot": { "type": "string", "enum": ["main", "accent"] },
                    "hex": { "type": "string" }
                }
            }
        }),
        json!({
            "name": "set_color_mix_override",
            "description": "Set an LTP Color Mix override on 'all' or a fixture group (smoothly faded; protects WW/dimmer-only fixtures).",
            "inputSchema": {
                "type": "object",
                "required": ["target_group", "hex"],
                "properties": {
                    "target_group": { "type": "string" },
                    "hex": { "type": "string" },
                    "fade_sec": { "type": "number", "minimum": 0.0 }
                }
            }
        }),
        json!({
            "name": "release_color_mix_override",
            "description": "Smoothly release a Color Mix override for a target group (or omit target_group to release all).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "target_group": { "type": "string" },
                    "fade_sec": { "type": "number", "minimum": 0.0 }
                }
            }
        }),
        json!({
            "name": "upsert_color_list",
            "description": "Create or update a named Live Color Mix swatch list.",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name", "swatches"],
                "properties": {
                    "id": { "type": "string" },
                    "name": { "type": "string" },
                    "swatches": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "required": ["name", "hex"],
                            "properties": { "name": { "type": "string" }, "hex": { "type": "string" } }
                        }
                    }
                }
            }
        }),
        json!({
            "name": "delete_color_list",
            "description": "Delete a user Live Color Mix swatch list.",
            "inputSchema": {
                "type": "object",
                "required": ["list_id"],
                "properties": { "list_id": { "type": "string" } }
            }
        }),
        json!({
            "name": "cue_list_load",
            "description": "Load a Manual Cue List scene into the Live Cue List player (or null to unload).",
            "inputSchema": {
                "type": "object",
                "properties": { "scene_id": { "type": ["string", "null"] } }
            }
        }),
        json!({
            "name": "cue_list_go",
            "description": "Trigger GO to smoothly crossfade to the next cue in the loaded Manual Cue List.",
            "inputSchema": {
                "type": "object",
                "properties": { "fade_sec": { "type": "number", "minimum": 0.0 } }
            }
        }),
        json!({
            "name": "cue_list_back",
            "description": "Step BACK to the previous cue in the loaded Manual Cue List.",
            "inputSchema": {
                "type": "object",
                "properties": { "fade_sec": { "type": "number", "minimum": 0.0 } }
            }
        }),
        json!({
            "name": "cue_list_jump",
            "description": "Jump directly to a specific cue index in the loaded Manual Cue List.",
            "inputSchema": {
                "type": "object",
                "required": ["step_index"],
                "properties": {
                    "step_index": { "type": "integer", "minimum": 0 },
                    "fade_sec": { "type": "number", "minimum": 0.0 }
                }
            }
        }),
        json!({
            "name": "cue_list_stop",
            "description": "Smoothly stop all active steps in the loaded Manual Cue List.",
            "inputSchema": {
                "type": "object",
                "properties": { "fade_sec": { "type": "number", "minimum": 0.0 } }
            }
        }),
        json!({
            "name": "upsert_live_tab",
            "description": "Create or update a Live Grid Page with 2D-positioned Scene, Label, and Fader tiles.",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name"],
                "properties": {
                    "id": { "type": "string" },
                    "name": { "type": "string" },
                    "color": { "type": "string" },
                    "auto_append_scenes": { "type": "boolean", "default": false },
                    "sections": { "type": "array" },
                    "items": {
                        "type": "array",
                        "description": "Grid tiles: {id, kind:'scene'|'label'|'fader', scene_id?, fader_id?, label?, color?, bg_color?, font_size?:'sm'|'md'|'lg', align?:'left'|'center'|'right', trigger_mode?:'inherit'|'latch'|'flash', hotkey?, col?, row?, col_span?, row_span?}"
                    }
                }
            }
        }),
        json!({
            "name": "delete_live_tab",
            "description": "Delete a Custom Live Tab (undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["tab_id"],
                "properties": { "tab_id": { "type": "string" } }
            }
        }),
        json!({
            "name": "get_external_control_status",
            "description": "Get live status and configuration for OSC In/Out, Art-Net/sACN DMX Input merge, and Elgato Stream Deck USB.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "configure_osc",
            "description": "Enable/configure native UDP OSC In/Out bridge.",
            "inputSchema": {
                "type": "object",
                "required": ["enabled", "listen_port", "feedback_enabled", "feedback_host", "feedback_port"],
                "properties": {
                    "enabled": { "type": "boolean" },
                    "listen_port": { "type": "integer" },
                    "feedback_enabled": { "type": "boolean" },
                    "feedback_host": { "type": "string" },
                    "feedback_port": { "type": "integer" }
                }
            }
        }),
        json!({
            "name": "configure_dmx_input",
            "description": "Enable/configure Art-Net & sACN DMX Input with HTP/LTP merge and channel triggers.",
            "inputSchema": {
                "type": "object",
                "required": ["enabled"],
                "properties": {
                    "enabled": { "type": "boolean" },
                    "listen_artnet": { "type": "boolean" },
                    "artnet_port": { "type": "integer" },
                    "listen_sacn": { "type": "boolean" },
                    "sacn_port": { "type": "integer" },
                    "universe_routes": { "type": "array" },
                    "triggers": { "type": "array" }
                }
            }
        }),
        json!({
            "name": "configure_streamdeck",
            "description": "Enable/configure direct Elgato Stream Deck USB driver (brightness, active_page, preferred_serial).",
            "inputSchema": {
                "type": "object",
                "required": ["enabled", "brightness", "active_page"],
                "properties": {
                    "enabled": { "type": "boolean" },
                    "brightness": { "type": "integer", "minimum": 0, "maximum": 100 },
                    "active_page": { "type": "integer", "minimum": 0 },
                    "preferred_serial": { "type": "string" }
                }
            }
        }),
    ]
}

pub(crate) fn try_dispatch_extra_mcp_tool(
    app: &AppState,
    name: &str,
    args: Value,
) -> Option<Value> {
    let ok = |payload: Value| {
        json!({
            "content": [{ "type": "text", "text": serde_json::to_string_pretty(&payload).unwrap_or_default() }],
            "isError": false
        })
    };
    let err = |msg: String| {
        json!({
            "content": [{ "type": "text", "text": msg }],
            "isError": true
        })
    };
    match name {
        "upsert_live_fader" => Some(match serde_json::from_value::<LiveFaderDef>(args) {
            Ok(fader) => match app.upsert_live_fader(fader) {
                Ok(snap) => ok(json!({
                    "revision": snap.revision,
                    "live_faders": snap.show.live_faders
                })),
                Err(e) => err(e),
            },
            Err(e) => err(format!("Invalid live fader payload: {e}")),
        }),
        "delete_live_fader" => {
            let fader_id = args.get("fader_id").and_then(Value::as_str).unwrap_or("");
            Some(match app.delete_live_fader(fader_id) {
                Ok(snap) => ok(json!({
                    "revision": snap.revision,
                    "live_faders": snap.show.live_faders
                })),
                Err(e) => err(e),
            })
        }
        "set_live_fader" => {
            let fader_id = args.get("fader_id").and_then(Value::as_str).unwrap_or("");
            let value = args
                .get("value")
                .and_then(Value::as_f64)
                .map(|v| v as f32)
                .unwrap_or(-1.0);
            if !(0.0..=1.0).contains(&value) {
                return Some(err("value must be in range [0.0, 1.0]".to_string()));
            }
            Some(
                match app.set_live_fader(fader_id.to_string(), value, None) {
                    Ok(snap) => ok(json!({
                        "live_fader_values": snap.live_fader_values
                    })),
                    Err(e) => err(e),
                },
            )
        }
        "set_color_mix_var" => {
            let slot = args.get("slot").and_then(Value::as_str).unwrap_or("main");
            let hex = args.get("hex").and_then(Value::as_str).unwrap_or("");
            Some(match app.set_live_color_var(slot, hex.to_string()) {
                Ok(snap) => ok(json!({
                    "live_main_color": snap.live_main_color,
                    "live_accent_color": snap.live_accent_color
                })),
                Err(e) => err(e),
            })
        }
        "set_color_mix_override" => {
            let target_group = args
                .get("target_group")
                .and_then(Value::as_str)
                .unwrap_or("all");
            let hex = args.get("hex").and_then(Value::as_str).unwrap_or("");
            let fade_sec = args
                .get("fade_sec")
                .and_then(Value::as_f64)
                .map(|v| v as f32);
            Some(
                match app.set_color_mix_override(
                    target_group.to_string(),
                    hex.to_string(),
                    fade_sec,
                ) {
                    Ok(snap) => ok(json!({ "color_mix_overrides": snap.color_mix_overrides })),
                    Err(e) => err(e),
                },
            )
        }
        "release_color_mix_override" => {
            let target_group = args.get("target_group").and_then(Value::as_str);
            let fade_sec = args
                .get("fade_sec")
                .and_then(Value::as_f64)
                .map(|v| v as f32);
            let snap = match target_group {
                Some(grp) if !grp.trim().is_empty() => {
                    app.release_color_mix_override(grp.to_string(), fade_sec)
                }
                _ => app.clear_color_mix_overrides(fade_sec),
            };
            Some(ok(
                json!({ "color_mix_overrides": snap.color_mix_overrides }),
            ))
        }
        "upsert_color_list" => Some(match serde_json::from_value::<LiveColorListDef>(args) {
            Ok(list) => match app.upsert_color_list(list) {
                Ok(snap) => ok(json!({
                    "revision": snap.revision,
                    "color_lists": snap.show.color_lists
                })),
                Err(e) => err(e),
            },
            Err(e) => err(format!("Invalid color list payload: {e}")),
        }),
        "delete_color_list" => {
            let list_id = args.get("list_id").and_then(Value::as_str).unwrap_or("");
            Some(match app.delete_color_list(list_id) {
                Ok(snap) => ok(json!({
                    "revision": snap.revision,
                    "color_lists": snap.show.color_lists
                })),
                Err(e) => err(e),
            })
        }
        "cue_list_load" => {
            let scene_id = args
                .get("scene_id")
                .and_then(Value::as_str)
                .map(str::to_string);
            let snap = app.cue_list_load(scene_id);
            Some(ok(json!({ "cue_list": snap.cue_list })))
        }
        "cue_list_go" => {
            let fade_sec = args
                .get("fade_sec")
                .and_then(Value::as_f64)
                .map(|v| v as f32);
            Some(match app.cue_list_go(fade_sec) {
                Ok(snap) => ok(json!({ "cue_list": snap.cue_list })),
                Err(e) => err(e),
            })
        }
        "cue_list_back" => {
            let fade_sec = args
                .get("fade_sec")
                .and_then(Value::as_f64)
                .map(|v| v as f32);
            Some(match app.cue_list_back(fade_sec) {
                Ok(snap) => ok(json!({ "cue_list": snap.cue_list })),
                Err(e) => err(e),
            })
        }
        "cue_list_jump" => {
            let step_index = args
                .get("step_index")
                .and_then(Value::as_u64)
                .map(|v| v as usize)
                .unwrap_or(0);
            let fade_sec = args
                .get("fade_sec")
                .and_then(Value::as_f64)
                .map(|v| v as f32);
            Some(match app.cue_list_jump(step_index, fade_sec) {
                Ok(snap) => ok(json!({ "cue_list": snap.cue_list })),
                Err(e) => err(e),
            })
        }
        "cue_list_stop" => {
            let fade_sec = args
                .get("fade_sec")
                .and_then(Value::as_f64)
                .map(|v| v as f32);
            let snap = app.cue_list_stop(fade_sec);
            Some(ok(json!({ "cue_list": snap.cue_list })))
        }
        "upsert_live_tab" => Some(match serde_json::from_value::<LiveTabDef>(args) {
            Ok(tab) => match app.upsert_live_tab(tab) {
                Ok(snap) => ok(json!({
                    "revision": snap.revision,
                    "live_tabs": snap.show.live_tabs
                })),
                Err(e) => err(e),
            },
            Err(e) => err(format!("Invalid live tab payload: {e}")),
        }),
        "delete_live_tab" => {
            let tab_id = args.get("tab_id").and_then(Value::as_str).unwrap_or("");
            Some(match app.delete_live_tab(tab_id) {
                Ok(snap) => ok(json!({
                    "revision": snap.revision,
                    "live_tabs": snap.show.live_tabs
                })),
                Err(e) => err(e),
            })
        }
        "get_external_control_status" => Some(ok(json!({
            "status": app.external_control_status(),
            "configs": app.external_control_configs(),
        }))),
        "configure_osc" => Some(match serde_json::from_value::<OscConfig>(args) {
            Ok(cfg) => match app.configure_osc(cfg) {
                Ok(st) => ok(json!(st)),
                Err(e) => err(e),
            },
            Err(e) => err(format!("Invalid OSC config: {e}")),
        }),
        "configure_dmx_input" => Some(match serde_json::from_value::<DmxInputConfig>(args) {
            Ok(cfg) => match app.configure_dmx_input(cfg) {
                Ok(st) => ok(json!(st)),
                Err(e) => err(e),
            },
            Err(e) => err(format!("Invalid DMX input config: {e}")),
        }),
        "configure_streamdeck" => Some(match serde_json::from_value::<StreamDeckConfig>(args) {
            Ok(cfg) => ok(json!(app.configure_streamdeck(cfg))),
            Err(e) => err(format!("Invalid Stream Deck config: {e}")),
        }),
        _ => None,
    }
}
