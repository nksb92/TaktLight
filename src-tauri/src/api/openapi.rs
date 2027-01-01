use serde_json::{json, Value};

use super::schemas::{
    error_payload_json_schema, ws_events_json_schema, API_VERSION, ERROR_SCHEMA_VERSION,
    EVENT_SCHEMA_VERSION,
};

fn json_body(schema: Value, example: Value) -> Value {
    json!({
        "required": true,
        "content": {
            "application/json": {
                "schema": schema,
                "example": example
            }
        }
    })
}

fn ok_json(description: &str) -> Value {
    json!({
        "200": {
            "description": description,
            "content": { "application/json": { "schema": { "type": "object" } } }
        },
        "400": { "$ref": "#/components/responses/ApiError" },
        "401": { "$ref": "#/components/responses/ApiError" },
        "422": { "$ref": "#/components/responses/ApiError" }
    })
}

/// Generates a complete OpenAPI 3.1.0 specification for the opt-in TaktLight Local API.
pub fn openapi_3_1_spec(server_base_url: &str) -> Value {
    let mut spec = json!({
        "openapi": "3.1.0",
        "jsonSchemaDialect": "https://json-schema.org/draft/2020-12/schema",
        "info": {
            "title": "TaktLight Local Automation API",
            "version": API_VERSION,
            "summary": "Opt-in localhost (127.0.0.1) HTTP & WebSocket API for live lighting control and undoable show authoring.",
            "description": "Provides two control surfaces over localhost: (1) Live Runtime endpoints that mutate RuntimeControl without dirtying .takt.xml or interrupting the 44 Hz Rust DMX loop, and (2) Show Authoring endpoints routed through the same validated, undoable ShowCommand pipeline as the TaktLight UI.",
            "license": { "name": "MIT" }
        },
        "servers": [
            {
                "url": server_base_url,
                "description": "Local TaktLight instance (strictly bound to 127.0.0.1)"
            }
        ],
        "security": [
            {},
            { "bearerAuth": [] }
        ],
        "x-websocket": {
            "endpoint": "/api/v1/ws",
            "schema_url": "/api/v1/schemas/ws-events.json",
            "event_schema_version": EVENT_SCHEMA_VERSION,
            "error_schema_version": ERROR_SCHEMA_VERSION
        },
        "tags": [
            { "name": "System", "description": "Health, OpenAPI specification, schemas, and interactive explorer." },
            { "name": "Live Runtime", "description": "Non-undoable live busking, scenes, Grand Master, blackout, tempo/sync tap, and timeline transport." },
            { "name": "Show Authoring", "description": "Validated, undoable ShowState mutations (patch, universes, groups, palettes, FX, scenes, undo/redo)." },
            { "name": "Timelines", "description": "Timeline CRUD, offline audio analysis, and clip placement." },
            { "name": "OFL Fixtures", "description": "Open Fixture Library inspection, JSON Schema validation, and custom user profile authoring." },
            { "name": "Bundles", "description": "Portable .takt.zip show archive export and SHA-256 verified import." },
            { "name": "MCP", "description": "Model Context Protocol (JSON-RPC 2.0 Streamable HTTP) server and host configuration snippets." }
        ],
        "paths": {
            "/api/v1/health": {
                "get": {
                    "tags": ["System"],
                    "operationId": "getHealth",
                    "summary": "Server health and runtime summary",
                    "description": "Returns API version, bind address, connected WebSocket client count, and current show revision.",
                    "responses": ok_json("Health status")
                }
            },
            "/openapi.json": {
                "get": {
                    "tags": ["System"],
                    "operationId": "getOpenApiSpec",
                    "summary": "OpenAPI 3.1.0 specification JSON",
                    "description": "Returns this self-documenting OpenAPI 3.1.0 document.",
                    "responses": ok_json("OpenAPI 3.1.0 document")
                }
            },
            "/api/v1/schemas/ws-events.json": {
                "get": {
                    "tags": ["System"],
                    "operationId": "getWsEventsSchema",
                    "summary": "Versioned JSON Schema for WebSocket events",
                    "description": "Draft 2020-12 JSON Schema covering server events and client commands on /api/v1/ws.",
                    "responses": ok_json("JSON Schema for WebSocket protocol")
                }
            },
            "/api/v1/schemas/error.json": {
                "get": {
                    "tags": ["System"],
                    "operationId": "getErrorPayloadSchema",
                    "summary": "Versioned JSON Schema for API error responses",
                    "description": "Draft 2020-12 JSON Schema for structured error payloads.",
                    "responses": ok_json("JSON Schema for API error envelope")
                }
            },
            "/api/v1/runtime/snapshot": {
                "get": {
                    "tags": ["Live Runtime"],
                    "operationId": "getRuntimeSnapshot",
                    "summary": "Get live runtime & engine telemetry snapshot",
                    "description": "Returns Grand Master, Blackout, active scenes, BPM, beat phase, speed multiplier, timeline transport, Auto-Pilot state, and jitter telemetry.",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/blackout": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setBlackout",
                    "summary": "Toggle live blackout",
                    "description": "Sets global DMX blackout state via RuntimeControl.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["active"], "properties": { "active": { "type": "boolean" } } }),
                        json!({ "active": true })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/grand-master": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setGrandMaster",
                    "summary": "Set Grand Master intensity (0.0 to 1.0)",
                    "description": "Updates the global Grand Master dimmer multiplier without recompiling RenderPlan.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["value"], "properties": { "value": { "type": "number", "minimum": 0.0, "maximum": 1.0 } } }),
                        json!({ "value": 0.85 })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/output": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setOutputEnabled",
                    "summary": "Enable or disable DMX output",
                    "description": "Enables or pauses Art-Net, sACN, and USB-DMX output on the 44 Hz engine.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["enabled"], "properties": { "enabled": { "type": "boolean" } } }),
                        json!({ "enabled": true })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/usb-dmx": {
                "get": {
                    "tags": ["Live Runtime"],
                    "operationId": "getUsbDmxStatus",
                    "summary": "List discovered USB-DMX adapters and active universe bindings",
                    "description": "Triggers a USB serial scan and returns discovered ENTTEC Pro / Open DMX devices, active universe bindings, and the machine-local preferred dongle.",
                    "responses": ok_json("USB-DMX hardware and binding status")
                },
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "updateUsbDmxPreference",
                    "summary": "Rescan USB-DMX adapters or update preferred fallback device",
                    "description": "Updates machine-local preferred USB-DMX serial/port (for Auto mode) and optionally triggers an immediate hot-plug scan.",
                    "requestBody": json_body(
                        json!({
                            "type": "object",
                            "properties": {
                                "scan": { "type": "boolean", "default": false },
                                "preferred_serial": { "type": ["string", "null"] },
                                "preferred_port": { "type": ["string", "null"] },
                                "clear_preference": { "type": "boolean", "default": false }
                            }
                        }),
                        json!({ "scan": true, "preferred_serial": "EN123456" })
                    ),
                    "responses": ok_json("Updated USB-DMX hardware and binding status")
                }
            },
            "/api/v1/runtime/scenes/{scene_id}/trigger": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "triggerScene",
                    "summary": "Trigger a scene live",
                    "description": "Triggers a compiled scene by ID respecting bank exclusivity and fade-in.",
                    "parameters": [
                        { "name": "scene_id", "in": "path", "required": true, "schema": { "type": "string" } }
                    ],
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/scenes/{scene_id}/release": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "releaseScene",
                    "summary": "Release a live scene",
                    "description": "Releases an active scene by ID with its configured fade-out.",
                    "parameters": [
                        { "name": "scene_id", "in": "path", "required": true, "schema": { "type": "string" } }
                    ],
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/scenes/release-all": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "releaseAllScenes",
                    "summary": "Release all active scenes",
                    "description": "Releases every active scene and clears Auto-Pilot managed banks.",
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/tempo/bpm": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setLiveBpm",
                    "summary": "Set live BPM (20.0 to 300.0)",
                    "description": "Sets the phase-continuous live beat clock BPM.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["bpm"], "properties": { "bpm": { "type": "number", "minimum": 20.0, "maximum": 300.0 } } }),
                        json!({ "bpm": 128.0 })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/tempo/tap": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "tapTempo",
                    "summary": "Trigger Tempo Tap",
                    "description": "Records a tap beat to compute live BPM and align beat phase.",
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/tempo/sync-tap": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "syncTap",
                    "summary": "Trigger Sync Tap (phase align only)",
                    "description": "Re-aligns the beat phase anchor immediately without modifying the locked BPM.",
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/tempo/mode": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setTapSyncMode",
                    "summary": "Switch Tempo Tap / Sync Tap mode",
                    "description": "Sets tap_sync_mode to tempo_tap or sync_tap.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["mode"], "properties": { "mode": { "type": "string", "enum": ["tempo_tap", "sync_tap"] } } }),
                        json!({ "mode": "sync_tap" })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/speed": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setSpeedMaster",
                    "summary": "Set global FX speed multiplier or freeze",
                    "description": "Applies a live busking speed multiplier (0.05 to 8.0) and/or freeze state.",
                    "requestBody": json_body(
                        json!({ "type": "object", "properties": { "multiplier": { "type": "number", "minimum": 0.05, "maximum": 8.0 }, "frozen": { "type": "boolean" } } }),
                        json!({ "multiplier": 2.0, "frozen": false })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/flash-strobe": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setFlashStrobe",
                    "summary": "Toggle momentary live flash/strobe override",
                    "description": "Engages or releases the global Flash/Strobe busking override.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["active"], "properties": { "active": { "type": "boolean" } } }),
                        json!({ "active": true })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/groups/{group_id}/dimmer": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setGroupDimmerOverride",
                    "summary": "Set or clear live group dimmer override",
                    "description": "Sets a live dimmer multiplier (0.0 to 1.0) for a fixture group, or null to clear.",
                    "parameters": [
                        { "name": "group_id", "in": "path", "required": true, "schema": { "type": "string" } }
                    ],
                    "requestBody": json_body(
                        json!({ "type": "object", "properties": { "value": { "type": ["number", "null"], "minimum": 0.0, "maximum": 1.0 } } }),
                        json!({ "value": 0.75 })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/park": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setChannelPark",
                    "summary": "Park or unpark a DMX channel",
                    "description": "Sets a session-only DMX channel park override (value 0..255 or null to release).",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["universe", "channel"], "properties": { "universe": { "type": "integer", "minimum": 1 }, "channel": { "type": "integer", "minimum": 1, "maximum": 512 }, "value": { "type": ["integer", "null"], "minimum": 0, "maximum": 255 } } }),
                        json!({ "universe": 1, "channel": 1, "value": 255 })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                },
                "delete": {
                    "tags": ["Live Runtime"],
                    "operationId": "clearParkedChannels",
                    "summary": "Clear all parked DMX channels",
                    "description": "Releases parked channels globally or for a single universe query param.",
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/timeline/transport": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setTimelineTransport",
                    "summary": "Control live timeline playback transport",
                    "description": "Selects an active timeline, starts/pauses playback, and optionally seeks the playhead.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["playing"], "properties": { "timeline_id": { "type": ["string", "null"] }, "playing": { "type": "boolean" }, "playhead_sec": { "type": ["number", "null"], "minimum": 0.0 } } }),
                        json!({ "timeline_id": "tl_1", "playing": true, "playhead_sec": 0.0 })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/autopilot": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "configureAutoPilot",
                    "summary": "Configure Energy Auto-Pilot live",
                    "description": "Enables/disables Energy Auto-Pilot, selects an energy profile, or locks/forces an energy tier.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["enabled"], "properties": { "enabled": { "type": "boolean" }, "profile_id": { "type": ["string", "null"] }, "tier_locked": { "type": "boolean" }, "forced_tier": { "type": ["string", "null"], "enum": ["silence", "low", "medium", "high", null] }, "resume_if_paused": { "type": "boolean" } } }),
                        json!({ "enabled": true, "profile_id": null, "tier_locked": false, "forced_tier": null, "resume_if_paused": true })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/autopilot/next": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "triggerAutoPilotNext",
                    "summary": "Advance or rewind Energy Auto-Pilot scene/color",
                    "description": "Advances or rewinds the Energy Auto-Pilot shuffle bag immediately.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["kind"], "properties": { "kind": { "type": "string", "enum": ["scene", "prev_scene", "color", "both"] } } }),
                        json!({ "kind": "scene" })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/autopilot/promote": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "promoteAutoPilotScene",
                    "summary": "Promote a queued scene to play immediately in Energy Auto-Pilot",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["scene_id"], "properties": { "scene_id": { "type": "string" } } }),
                        json!({ "scene_id": "sc_1" })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/live-fade": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setLiveFadeOverride",
                    "summary": "Set or clear global Live Fade-Time Override (Snap 0s, 0.5s, 2s, 4s)",
                    "requestBody": json_body(
                        json!({ "type": "object", "properties": { "fade_sec": { "type": ["number", "null"], "minimum": 0.0, "maximum": 30.0 } } }),
                        json!({ "fade_sec": 0.5 })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/quick-color": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setQuickColorOverride",
                    "summary": "Set or clear global Live Quick-Color Bar override (#RRGGBB or null)",
                    "requestBody": json_body(
                        json!({ "type": "object", "properties": { "hex": { "type": ["string", "null"] } } }),
                        json!({ "hex": "#FF5500" })
                    ),
                    "responses": ok_json("Updated EngineSnapshotDto")
                }
            },
            "/api/v1/show": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "getShowSnapshot",
                    "summary": "Get full ShowState snapshot and revision",
                    "description": "Returns the complete authoritative ShowState, revision, undo/redo availability, compiled cells, and missing fixture diagnostics.",
                    "responses": ok_json("ShowSnapshotDto")
                }
            },
            "/api/v1/show/undo": {
                "post": {
                    "tags": ["Show Authoring"],
                    "operationId": "undoShow",
                    "summary": "Undo last ShowCommand",
                    "description": "Reverts the most recent authored ShowState command and recompiles RenderPlan.",
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/redo": {
                "post": {
                    "tags": ["Show Authoring"],
                    "operationId": "redoShow",
                    "summary": "Redo last undone ShowCommand",
                    "description": "Re-applies the most recently undone ShowCommand and recompiles RenderPlan.",
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/xml": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "exportShowXml",
                    "summary": "Export show as .takt.xml",
                    "description": "Serializes the current ShowState with embedded custom OFL profiles.",
                    "responses": ok_json("XML string wrapper")
                }
            },
            "/api/v1/show/universes": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listUniverses",
                    "summary": "List configured DMX universes",
                    "responses": ok_json("Array of UniverseConfig")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "configureUniverse",
                    "summary": "Create or update a DMX universe",
                    "description": "Configures Art-Net, sACN, or USB-DMX (ENTTEC Pro / Open DMX) output parameters for a universe via ShowCommand::ConfigureUniverse.",
                    "requestBody": json_body(
                        json!({
                            "type": "object",
                            "required": ["id", "protocol"],
                            "properties": {
                                "id": { "type": "integer", "minimum": 1, "maximum": 64 },
                                "protocol": {
                                    "oneOf": [
                                        {
                                            "type": "object",
                                            "required": ["protocol", "mode", "net", "subnet", "uni"],
                                            "properties": {
                                                "protocol": { "const": "art_net" },
                                                "mode": { "type": "object" },
                                                "net": { "type": "integer", "minimum": 0, "maximum": 127 },
                                                "subnet": { "type": "integer", "minimum": 0, "maximum": 15 },
                                                "uni": { "type": "integer", "minimum": 0, "maximum": 15 }
                                            }
                                        },
                                        {
                                            "type": "object",
                                            "required": ["protocol", "mode", "sacn_universe", "priority"],
                                            "properties": {
                                                "protocol": { "const": "sacn" },
                                                "mode": { "type": "object" },
                                                "sacn_universe": { "type": "integer", "minimum": 1, "maximum": 63999 },
                                                "priority": { "type": "integer", "minimum": 0, "maximum": 200 }
                                            }
                                        },
                                        {
                                            "type": "object",
                                            "required": ["protocol"],
                                            "properties": {
                                                "protocol": { "const": "usb_dmx" },
                                                "profile": { "type": "string", "enum": ["enttec_pro", "open_dmx"], "default": "enttec_pro" },
                                                "device_serial": { "type": ["string", "null"] },
                                                "port_name": { "type": ["string", "null"] },
                                                "port_index": { "type": "integer", "minimum": 1, "maximum": 2, "default": 1 }
                                            }
                                        }
                                    ]
                                },
                                "review_output": { "type": "boolean", "default": false }
                            }
                        }),
                        json!({ "id": 1, "protocol": { "protocol": "usb_dmx", "profile": "enttec_pro", "device_serial": "EN123456", "port_index": 1 }, "review_output": false })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/patch": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listPatchedFixtures",
                    "summary": "List patched fixtures",
                    "responses": ok_json("Patched FixtureInstance array")
                },
                "post": {
                    "tags": ["Show Authoring"],
                    "operationId": "patchFixtures",
                    "summary": "Batch-patch fixtures with optional 2D grid layout",
                    "description": "Patches 1..64 fixtures via ShowCommand::PatchFixtures with collision validation and optional grid coordinates.",
                    "requestBody": json_body(
                        json!({
                            "type": "object",
                            "required": ["profile_id", "mode_name", "name_prefix", "count", "universe", "address"],
                            "properties": {
                                "profile_id": { "type": "string" },
                                "mode_name": { "type": "string" },
                                "name_prefix": { "type": "string" },
                                "count": { "type": "integer", "minimum": 1, "maximum": 64 },
                                "universe": { "type": "integer", "minimum": 1, "maximum": 64 },
                                "address": { "type": "integer", "minimum": 1, "maximum": 512 },
                                "rollover_split": { "type": "boolean" }
                            }
                        }),
                        json!({
                            "profile_id": "standard/rlcv3.json",
                            "mode_name": "8 Segments (RGB + Dimmer)",
                            "name_prefix": "Stage Tube",
                            "count": 4,
                            "universe": 1,
                            "address": 1,
                            "rollover_split": false
                        })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/patch/{fixture_id}": {
                "patch": {
                    "tags": ["Show Authoring"],
                    "operationId": "updatePatchedFixture",
                    "summary": "Update patched fixture name, mode, address, 2D grid position, calibration, or role",
                    "parameters": [
                        { "name": "fixture_id", "in": "path", "required": true, "schema": { "type": "string" } }
                    ],
                    "requestBody": json_body(
                        json!({ "type": "object" }),
                        json!({ "name": "SL Uplight 1", "mode": "6ch Basic Mode", "mode_conflict_strategy": "strict", "universe": 1, "address": 100, "grid_pos": { "x": 0.5, "y": 0.4, "rotation": 0.0, "scale_x": 0.3, "scale_y": 0.05 }, "role": "pixel_bar" })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                },
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "unpatchFixture",
                    "summary": "Unpatch a fixture",
                    "parameters": [
                        { "name": "fixture_id", "in": "path", "required": true, "schema": { "type": "string" } }
                    ],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/patch/{fixture_id}/mode": {
                "post": {
                    "tags": ["Show Authoring"],
                    "operationId": "changeFixtureMode",
                    "summary": "Switch a patched fixture's DMX mode in place (with optional neighbor shift or move to next free spot)",
                    "parameters": [
                        { "name": "fixture_id", "in": "path", "required": true, "schema": { "type": "string" } }
                    ],
                    "requestBody": json_body(
                        json!({
                            "type": "object",
                            "required": ["mode"],
                            "properties": {
                                "mode": { "type": "string" },
                                "strategy": { "type": "string", "enum": ["strict", "shift_following", "move_to_next_free"] },
                                "rollover_split": { "type": "boolean" }
                            }
                        }),
                        json!({ "mode": "16ch Extended", "strategy": "shift_following", "rollover_split": false })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/groups": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listGroups",
                    "summary": "List fixture groups",
                    "responses": ok_json("FixtureGroupDef array")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "upsertGroup",
                    "summary": "Create or update a fixture/cell group",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["id", "name", "targets"] }),
                        json!({ "id": "grp_front", "name": "Front Wash", "order": "linear", "targets": ["fx_001", "fx_002"] })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/groups/{id}": {
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "deleteGroup",
                    "summary": "Delete a fixture group",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/palettes/color": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listColorPalettes",
                    "summary": "List color palettes",
                    "responses": ok_json("ColorPaletteDef array")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "upsertColorPalette",
                    "summary": "Create or update a color palette",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["id", "name", "hex_start", "hex_end"] }),
                        json!({ "id": "pal_cyber", "name": "Cyber Ember", "hex_start": "#FF5500", "hex_end": "#2255AA", "colors": ["#FF5500", "#8833AA", "#2255AA"] })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/palettes/color/{id}": {
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "deleteColorPalette",
                    "summary": "Delete a color palette",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/palettes/dimmer": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listDimmerPalettes",
                    "summary": "List dimmer palettes",
                    "responses": ok_json("DimmerPaletteDef array")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "upsertDimmerPalette",
                    "summary": "Create or update a dimmer palette",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["id", "name", "value_start", "value_end"] }),
                        json!({ "id": "dim_ramp", "name": "Soft Ramp", "value_start": 0.2, "value_end": 1.0 })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/palettes/dimmer/{id}": {
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "deleteDimmerPalette",
                    "summary": "Delete a dimmer palette",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/palettes/position": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listPositionPalettes",
                    "summary": "List moving-head position palettes",
                    "responses": ok_json("PositionPaletteDef array")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "upsertPositionPalette",
                    "summary": "Create or update a position palette (normalized pan/tilt)",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["id", "name", "pan", "tilt"] }),
                        json!({ "id": "pos_dj", "name": "DJ Booth", "pan": 0.5, "tilt": 0.4 })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/palettes/position/{id}": {
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "deletePositionPalette",
                    "summary": "Delete a position palette",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/palettes/beam": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listBeamPalettes",
                    "summary": "List moving-head beam/optical palettes",
                    "responses": ok_json("BeamPaletteDef array")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "upsertBeamPalette",
                    "summary": "Create or update a beam palette (zoom, focus, iris, gobo, prism, frost)",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["id", "name"] }),
                        json!({ "id": "beam_narrow", "name": "Narrow Star", "zoom": 0.15, "focus": 0.6, "gobo_slot": 2, "prism": 1.0, "frost": 0.0 })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/palettes/beam/{id}": {
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "deleteBeamPalette",
                    "summary": "Delete a beam palette",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/patch/{fixture_id}/stage-bounds": {
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "updateFixtureStageBounds",
                    "summary": "Update per-fixture Pan/Tilt invert, swap, and min/max StageBounds",
                    "parameters": [{ "name": "fixture_id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "requestBody": json_body(
                        json!({ "type": "object" }),
                        json!({ "pan_invert": false, "tilt_invert": false, "pan_tilt_swap": false, "pan_min": 0.15, "pan_max": 0.85, "tilt_min": 0.1, "tilt_max": 0.8 })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/fx": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listFxBlocks",
                    "summary": "List FX library blocks",
                    "responses": ok_json("FxBlockDef array")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "upsertFxBlock",
                    "summary": "Create or update an FX block",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["id", "name", "elements"] }),
                        json!({ "id": "fx_wave_1", "name": "Pulse Wave", "target_group": "grp_front", "duration_beats": 4.0, "loop_block": true, "elements": [] })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/fx/{id}": {
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "deleteFxBlock",
                    "summary": "Delete an FX block",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/scenes": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listScenes",
                    "summary": "List scenes",
                    "responses": ok_json("SceneDef array")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "upsertScene",
                    "summary": "Create or update a scene",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["id", "name"] }),
                        json!({ "id": "scn_chorus", "name": "Chorus Wash", "bank": "Main", "target_group": "grp_front", "priority": 10, "fade_in_sec": 0.5, "fade_out_sec": 0.5, "duration_value": 4.0, "duration_unit": "beats", "block_refs": ["fx_wave_1"], "timeline_ref": null })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/scenes/{id}": {
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "deleteScene",
                    "summary": "Delete a scene",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/timelines": {
                "get": {
                    "tags": ["Timelines"],
                    "operationId": "listTimelines",
                    "summary": "List timelines",
                    "responses": ok_json("TimelineDef array")
                },
                "put": {
                    "tags": ["Timelines"],
                    "operationId": "upsertTimeline",
                    "summary": "Create or update a timeline (supports 11 auto_zones SectionKind values, electronic/song vocabulary, and optional Track height_px 56..196)",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["id", "name", "duration_sec"] }),
                        json!({ "id": "tl_opener", "name": "Set Opener", "duration_sec": 120.0, "grid_offset_sec": 0.0, "tempo_map": [{ "at_sec": 0.0, "bpm": 128.0 }], "auto_settings": { "vocabulary": "electronic" }, "tracks": [{ "id": "trk_1", "name": "Music", "track_type": "music", "height_px": 84, "clips": [] }] })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/timelines/{id}": {
                "delete": {
                    "tags": ["Timelines"],
                    "operationId": "deleteTimeline",
                    "summary": "Delete a timeline",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/timelines/{id}/clips": {
                "post": {
                    "tags": ["Timelines"],
                    "operationId": "placeTimelineClips",
                    "summary": "Place timeline clips with optional beat or transient snapping",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["track_id", "clips"] }),
                        json!({ "track_id": "trk_fx", "track_name": "Main FX", "track_type": "effect", "target_group": "grp_front", "snap_to": "beat", "clips": [{ "ref_scene": "scn_chorus", "start_sec": 0.0, "duration_sec": 8.0, "fade_in_sec": 0.25, "fade_out_sec": 0.25 }] })
                    ),
                    "responses": ok_json("Updated ShowSnapshotDto")
                }
            },
            "/api/v1/show/timelines/{id}/analyze": {
                "post": {
                    "tags": ["Timelines"],
                    "operationId": "analyzeTimelineAudio",
                    "summary": "Run offline audio BPM and transient detection",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "requestBody": json_body(
                        json!({ "type": "object" }),
                        json!({ "wav_path": null, "synthetic_bpm": 128.0, "synthetic_duration_sec": 16.0, "transient_sensitivity": 0.65 })
                    ),
                    "responses": ok_json("AudioAnalysisResult")
                }
            },
            "/api/v1/fixtures": {
                "get": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "listFixtures",
                    "summary": "List available OFL fixture profiles",
                    "responses": ok_json("FixtureSummary array")
                },
                "post": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "saveUserFixture",
                    "summary": "Validate and save a custom user OFL .json fixture profile",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["slug", "raw_json"] }),
                        json!({ "slug": "custom_par", "raw_json": "{}" })
                    ),
                    "responses": ok_json("Saved FixtureDetail")
                }
            },
            "/api/v1/fixtures/search": {
                "get": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "searchFixtureDatabase",
                    "summary": "Search the unified offline fixture database (Project + OFL + QLC+)",
                    "parameters": [
                        { "name": "q", "in": "query", "schema": { "type": "string" } },
                        { "name": "source", "in": "query", "schema": { "type": "string", "enum": ["all", "project", "ofl", "qlcplus"] } },
                        { "name": "category", "in": "query", "schema": { "type": "string" } },
                        { "name": "min_channels", "in": "query", "schema": { "type": "integer", "minimum": 1 } },
                        { "name": "max_channels", "in": "query", "schema": { "type": "integer", "minimum": 1 } },
                        { "name": "limit", "in": "query", "schema": { "type": "integer", "minimum": 1, "maximum": 200 } },
                        { "name": "offset", "in": "query", "schema": { "type": "integer", "minimum": 0 } }
                    ],
                    "responses": ok_json("CatalogSearchResult")
                }
            },
            "/api/v1/fixtures/validate": {
                "post": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "validateOflFixture",
                    "summary": "Validate a custom OFL .json definition against the embedded OFL schema",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["raw_json"] }),
                        json!({ "raw_json": "{}" })
                    ),
                    "responses": ok_json("FixtureValidationResult")
                }
            },
            "/api/v1/fixtures/clone": {
                "post": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "cloneFixtureFromDatabase",
                    "summary": "Clone a bundled OFL, QLC+, or standard fixture into user/ for patching or editing",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["source_id"] }),
                        json!({ "source_id": "ofl/chauvet_dj/slimpar_pro_h_usb", "slug": "my_slimpar", "new_name": "My SlimPAR" })
                    ),
                    "responses": ok_json("Cloned FixtureDetail")
                }
            },
            "/api/v1/fixtures/import": {
                "post": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "importFixtureFile",
                    "summary": "Import a local .json (OFL), .qxf (QLC+), or .gdtf (GDTF) fixture file into user/",
                    "requestBody": json_body(
                        json!({ "type": "object" }),
                        json!({ "path": "C:/Fixtures/moving_head.gdtf", "slug": "moving_head" })
                    ),
                    "responses": ok_json("ImportedFixtureDto")
                }
            },
            "/api/v1/fixtures/creator/templates": {
                "get": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "listCreatorTemplates",
                    "summary": "List quick-start templates for the Rust-backed OFL Fixture Creator",
                    "responses": ok_json("CreatorTemplateInfo[]")
                }
            },
            "/api/v1/fixtures/creator/compile": {
                "post": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "compileFixtureCreatorSpec",
                    "summary": "Compile, validate, and expand a structured FixtureCreatorSpec in Rust",
                    "responses": ok_json("CompiledCreatorFixture")
                }
            },
            "/api/v1/fixtures/creator/parse": {
                "post": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "parseFixtureCreatorSpec",
                    "summary": "Parse an existing OFL fixture ID or JSON string into an editable FixtureCreatorSpec",
                    "responses": ok_json("FixtureCreatorSpec")
                }
            },
            "/api/v1/fixtures/{id}": {
                "get": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "getFixtureDetail",
                    "summary": "Get full OFL fixture profile and expanded modes",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("FixtureDetail")
                },
                "delete": {
                    "tags": ["OFL Fixtures"],
                    "operationId": "deleteUserFixture",
                    "summary": "Delete a custom user OFL fixture profile",
                    "parameters": [{ "name": "id", "in": "path", "required": true, "schema": { "type": "string" } }],
                    "responses": ok_json("Deletion confirmation")
                }
            },
            "/api/v1/show/bundle/export": {
                "post": {
                    "tags": ["Bundles"],
                    "operationId": "exportShowBundle",
                    "summary": "Export a SHA-256 verified portable .takt.zip show bundle",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["path"] }),
                        json!({ "path": "C:/Shows/tour_rig.takt.zip" })
                    ),
                    "responses": ok_json("BundleExportResponseDto")
                }
            },
            "/api/v1/show/bundle/import": {
                "post": {
                    "tags": ["Bundles"],
                    "operationId": "importShowBundle",
                    "summary": "Verify SHA-256 digests and import a portable .takt.zip show bundle",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["path"] }),
                        json!({ "path": "C:/Shows/tour_rig.takt.zip" })
                    ),
                    "responses": ok_json("BundleImportResponseDto")
                }
            },
            "/mcp": {
                "post": {
                    "tags": ["MCP"],
                    "operationId": "mcpJsonRpc",
                    "summary": "MCP Streamable HTTP JSON-RPC 2.0 endpoint",
                    "description": "Accepts MCP initialize, tools/list, tools/call, resources/list, resources/read, and ping requests.",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["jsonrpc", "method"] }),
                        json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} })
                    ),
                    "responses": ok_json("JSON-RPC 2.0 MCP response")
                },
                "delete": {
                    "tags": ["MCP"],
                    "operationId": "mcpCloseSession",
                    "summary": "Close MCP Streamable HTTP session",
                    "description": "Returns 204 No Content for Streamable HTTP clients terminating an MCP session.",
                    "responses": {
                        "204": { "description": "Session closed" },
                        "401": { "$ref": "#/components/responses/ApiError" }
                    }
                }
            },
            "/api/v1/mcp/configs": {
                "get": {
                    "tags": ["MCP"],
                    "operationId": "getMcpClientConfigs",
                    "summary": "Get copy-paste MCP client configuration snippets",
                    "description": "Returns ready-to-paste client configs for Claude Desktop, Cursor, Antigravity, and generic stdio/HTTP MCP hosts.",
                    "responses": ok_json("McpClientConfigsBundleDto")
                }
            },
            "/api/v1/runtime/midi/bank": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setMidiBank",
                    "summary": "Switch active MIDI controller bank (0..7)",
                    "description": "Switches the active MIDI bank page and resets soft-takeover fader latches so DMX levels do not jump.",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/midi/soft-takeover": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setMidiSoftTakeover",
                    "summary": "Toggle MIDI fader pickup / soft-takeover",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/show/midi/presets": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listMidiPresets",
                    "summary": "List built-in USB-MIDI controller presets",
                    "responses": ok_json("MidiControllerPresetInfo[]")
                },
                "post": {
                    "tags": ["Show Authoring"],
                    "operationId": "applyMidiPreset",
                    "summary": "Apply a hardware MIDI controller preset to the current show",
                    "responses": ok_json("ShowSnapshotDto")
                }
            },
            "/api/v1/show/hazers": {
                "get": {
                    "tags": ["Show Authoring"],
                    "operationId": "listHazerLanes",
                    "summary": "List atmospheric hazer / fogger safety lanes",
                    "responses": ok_json("HazerLaneDef[]")
                },
                "put": {
                    "tags": ["Show Authoring"],
                    "operationId": "upsertHazerLane",
                    "summary": "Create or update a hazer / fogger safety lane",
                    "responses": ok_json("ShowSnapshotDto")
                }
            },
            "/api/v1/show/hazers/{id}": {
                "delete": {
                    "tags": ["Show Authoring"],
                    "operationId": "deleteHazerLane",
                    "summary": "Delete a hazer / fogger safety lane",
                    "responses": ok_json("ShowSnapshotDto")
                }
            },
            "/api/v1/runtime/hazers/{id}/arm": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setHazerArmed",
                    "summary": "Arm or disarm a hazer / fogger safety lane interlock",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/hazers/{id}/levels": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setHazerLevels",
                    "summary": "Set armed hazer output and fan levels (immune to Blackout & GM)",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/hazers/{id}/burst": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "triggerHazerBurst",
                    "summary": "Trigger a max_burst_sec bounded atmospheric burst on an armed lane",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/hazers/{id}/stop-burst": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "stopHazerBurst",
                    "summary": "Stop an active atmospheric burst immediately",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/hazers/disarm-all": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "disarmAllHazers",
                    "summary": "Emergency E-Stop disarming all hazer / fogger safety lanes",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/position": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "setLivePositionOverride",
                    "summary": "Set live XY Pad Pan/Tilt override for a fixture, group, or 'all'",
                    "requestBody": json_body(
                        json!({ "type": "object", "required": ["pan", "tilt"] }),
                        json!({ "target": "all", "pan": 0.5, "tilt": 0.4 })
                    ),
                    "responses": ok_json("EngineSnapshotDto")
                },
                "delete": {
                    "tags": ["Live Runtime"],
                    "operationId": "clearLivePositionOverride",
                    "summary": "Clear live XY Pad position override",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/beam": {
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
            },
            "/api/v1/runtime/calibration-preview": {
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
            },
            "/api/v1/runtime/rdm/discover": {
                "post": {
                    "tags": ["Live Runtime"],
                    "operationId": "rdmDiscover",
                    "summary": "Trigger Art-Net RDM ArtTodRequest discovery across configured universes",
                    "responses": ok_json("EngineSnapshotDto")
                }
            },
            "/api/v1/runtime/rdm/devices": {
                "get": {
                    "tags": ["Live Runtime"],
                    "operationId": "rdmListDevices",
                    "summary": "List discovered Art-Net RDM responder devices",
                    "responses": ok_json("RdmDeviceInfo list")
                }
            },
            "/api/v1/runtime/rdm/devices/{uid}/address": {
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
            },
            "/api/v1/runtime/rdm/devices/{uid}/personality": {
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
            },
            "/api/v1/runtime/rdm/devices/{uid}/identify": {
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
            }
        },
        "components": {
            "securitySchemes": {
                "bearerAuth": {
                    "type": "http",
                    "scheme": "bearer",
                    "description": "Optional localhost Bearer token when configured in TaktLight Automation & API settings."
                }
            },
            "schemas": {
                "ApiErrorEnvelope": error_payload_json_schema(),
                "WebSocketProtocol": ws_events_json_schema()
            },
            "responses": {
                "ApiError": {
                    "description": "Structured API error payload",
                    "content": {
                        "application/json": {
                            "schema": { "$ref": "#/components/schemas/ApiErrorEnvelope" }
                        }
                    }
                }
            }
        }
    });
    if let Some(paths) = spec.get_mut("paths").and_then(|v| v.as_object_mut()) {
        for (k, v) in super::live_console_routes::live_console_openapi_paths() {
            paths.insert(k, v);
        }
    }
    spec
}
