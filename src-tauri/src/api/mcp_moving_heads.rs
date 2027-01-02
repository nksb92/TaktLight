use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::{json, Value};

use taktlight_engine::show::patch::StageBounds;
use taktlight_engine::show::xml::{BeamPaletteDef, PositionFixtureOverride, PositionPaletteDef};
use taktlight_engine::state::runtime::{AimHighlightRuntime, LiveBeamOverride};

use crate::AppState;

pub(crate) fn moving_head_mcp_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "upsert_position_palette",
            "description": "Create or update a named moving-head PositionPalette preset (normalized 0.0..=1.0 Pan/Tilt, optional -1.0..=1.0 pan_fan/tilt_fan and per-fixture overrides, undoable).",
            "inputSchema": {
                "type": "object",
                "required": ["id", "name", "pan", "tilt"],
                "properties": {
                    "id": { "type": "string", "minLength": 1 },
                    "name": { "type": "string", "minLength": 1 },
                    "pan": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "tilt": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "pan_fan": { "type": "number", "minimum": -1.0, "maximum": 1.0, "default": 0.0 },
                    "tilt_fan": { "type": "number", "minimum": -1.0, "maximum": 1.0, "default": 0.0 },
                    "fixture_overrides": {
                        "type": "object",
                        "additionalProperties": {
                            "type": "object",
                            "required": ["pan", "tilt"],
                            "properties": {
                                "pan": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                                "tilt": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
                            }
                        }
                    }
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
            "description": "Apply or clear ephemeral live RuntimeControl Pan/Tilt XY Pad position (including pan_fan/tilt_fan/fixture_overrides) and/or Beam/Optical overrides (zero undo, zero RenderPlan recompile).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "target": { "type": "string", "default": "all", "description": "'all', group ID, or fixture ID." },
                    "clear_position": { "type": "boolean", "default": false },
                    "clear_beam": { "type": "boolean", "default": false },
                    "pan": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "tilt": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                    "pan_fan": { "type": "number", "minimum": -1.0, "maximum": 1.0, "default": 0.0 },
                    "tilt_fan": { "type": "number", "minimum": -1.0, "maximum": 1.0, "default": 0.0 },
                    "fixture_overrides": {
                        "type": "object",
                        "additionalProperties": {
                            "type": "object",
                            "required": ["pan", "tilt"],
                            "properties": {
                                "pan": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
                                "tilt": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
                            }
                        }
                    },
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
            "name": "set_aim_highlight",
            "description": "Enable or clear non-destructive Moving Head aiming highlight (open white beam on focused_fixture_id while preserving StageBounds and scene/palette state).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "clear": { "type": "boolean", "default": false },
                    "focused_fixture_id": { "type": "string" },
                    "group_fixture_ids": { "type": "array", "items": { "type": "string" } },
                    "dim_others": { "type": "boolean", "default": true }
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
    ]
}

pub(crate) fn try_dispatch_moving_head_mcp_tool(
    app: &AppState,
    name: &str,
    args: Value,
) -> Option<Value> {
    let ok = |payload: Value| {
        let text = serde_json::to_string_pretty(&payload).unwrap_or_default();
        json!({
            "content": [{ "type": "text", "text": text }],
            "structuredContent": payload,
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
        "upsert_position_palette" => {
            Some(match serde_json::from_value::<PositionPaletteDef>(args) {
                Ok(pal) => match app.upsert_position_palette(pal) {
                    Ok(snap) => ok(json!({
                        "revision": snap.revision,
                        "position_palettes": snap.show.position_palettes
                    })),
                    Err(e) => err(e),
                },
                Err(e) => err(format!("Invalid position palette payload: {e}")),
            })
        }
        "upsert_beam_palette" => Some(match serde_json::from_value::<BeamPaletteDef>(args) {
            Ok(pal) => match app.upsert_beam_palette(pal) {
                Ok(snap) => ok(json!({
                    "revision": snap.revision,
                    "beam_palettes": snap.show.beam_palettes
                })),
                Err(e) => err(e),
            },
            Err(e) => err(format!("Invalid beam palette payload: {e}")),
        }),
        "update_fixture_stage_bounds" => {
            #[derive(Deserialize)]
            struct Args {
                fixture_id: String,
                #[serde(flatten)]
                stage_bounds: StageBounds,
            }
            Some(match serde_json::from_value::<Args>(args) {
                Ok(a) => match app.update_fixture_stage_bounds(&a.fixture_id, a.stage_bounds, None)
                {
                    Ok(snap) => ok(json!({
                        "revision": snap.revision,
                        "fixture_id": a.fixture_id,
                        "stage_bounds": a.stage_bounds.sanitized()
                    })),
                    Err(e) => err(e),
                },
                Err(e) => err(format!("Invalid stage_bounds arguments: {e}")),
            })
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
                let pan_fan = args.get("pan_fan").and_then(Value::as_f64).unwrap_or(0.0) as f32;
                let tilt_fan = args.get("tilt_fan").and_then(Value::as_f64).unwrap_or(0.0) as f32;
                let fixture_overrides: BTreeMap<String, PositionFixtureOverride> = args
                    .get("fixture_overrides")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                app.set_live_position_override_ex(
                    target.clone(),
                    pan as f32,
                    tilt as f32,
                    pan_fan,
                    tilt_fan,
                    fixture_overrides,
                );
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
            Some(ok(json!({
                "live_position_overrides": snap.live_position_overrides,
                "live_beam_overrides": snap.live_beam_overrides
            })))
        }
        "set_aim_highlight" => {
            let clear = args.get("clear").and_then(Value::as_bool).unwrap_or(false);
            if clear {
                let snap = app.set_aim_highlight(None);
                return Some(ok(json!({ "aim_highlight": snap.aim_highlight })));
            }
            let focused = args
                .get("focused_fixture_id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if focused.is_empty() {
                return Some(err(
                    "focused_fixture_id is required when clear is false".to_string()
                ));
            }
            let group_fixture_ids: Vec<String> = args
                .get("group_fixture_ids")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default();
            let dim_others = args
                .get("dim_others")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let snap = app.set_aim_highlight(Some(AimHighlightRuntime {
                focused_fixture_id: focused,
                group_fixture_ids,
                dim_others,
            }));
            Some(ok(json!({ "aim_highlight": snap.aim_highlight })))
        }
        "rdm_manage" => {
            let action = args.get("action").and_then(Value::as_str).unwrap_or("");
            Some(match action {
                "discover" => {
                    let net = args.get("net").and_then(Value::as_u64).map(|v| v as u8);
                    let target_ip = args
                        .get("target_ip")
                        .and_then(Value::as_str)
                        .map(String::from);
                    match app.rdm_discover(net, None, target_ip) {
                        Ok(snap) => ok(json!({ "devices": snap.discovered_rdm_devices })),
                        Err(e) => err(e),
                    }
                }
                "list" => {
                    let snap = app.snapshot();
                    ok(json!({ "devices": snap.discovered_rdm_devices }))
                }
                "set_address" => {
                    let uid = args.get("uid").and_then(Value::as_str).unwrap_or("");
                    let addr = args.get("dmx_address").and_then(Value::as_u64).unwrap_or(0) as u16;
                    match app.rdm_set_dmx_address(uid, addr) {
                        Ok(snap) => ok(json!({ "devices": snap.discovered_rdm_devices })),
                        Err(e) => err(e),
                    }
                }
                "set_personality" => {
                    let uid = args.get("uid").and_then(Value::as_str).unwrap_or("");
                    let pers = args.get("personality").and_then(Value::as_u64).unwrap_or(0) as u8;
                    match app.rdm_set_personality(uid, pers) {
                        Ok(snap) => ok(json!({ "devices": snap.discovered_rdm_devices })),
                        Err(e) => err(e),
                    }
                }
                "identify" => {
                    let uid = args.get("uid").and_then(Value::as_str).unwrap_or("");
                    let identify = args
                        .get("identify")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    match app.rdm_set_identify(uid, identify) {
                        Ok(snap) => ok(json!({ "devices": snap.discovered_rdm_devices })),
                        Err(e) => err(e),
                    }
                }
                other => err(format!("Unsupported rdm_manage action '{other}'")),
            })
        }
        _ => None,
    }
}
