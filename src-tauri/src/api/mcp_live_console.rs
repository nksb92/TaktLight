use serde_json::{json, Value};

use taktlight_engine::show::xml::LiveFaderDef;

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
        _ => None,
    }
}
