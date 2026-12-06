use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const API_VERSION: &str = "1.0.0";
pub const EVENT_SCHEMA_VERSION: &str = "1.0";
pub const ERROR_SCHEMA_VERSION: &str = "1.0";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ApiErrorBody {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ApiErrorEnvelope {
    pub schema_version: String,
    pub error: ApiErrorBody,
}

#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: String,
    pub message: String,
    pub details: Option<Value>,
}

impl ApiError {
    pub fn bad_request(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: code.into(),
            message: message.into(),
            details: None,
        }
    }

    pub fn validation(message: impl Into<String>, details: Option<Value>) -> Self {
        Self {
            status: StatusCode::UNPROCESSABLE_ENTITY,
            code: "validation_error".to_string(),
            message: message.into(),
            details,
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            code: "not_found".to_string(),
            message: message.into(),
            details: None,
        }
    }

    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            code: "unauthorized".to_string(),
            message: message.into(),
            details: None,
        }
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            code: "conflict".to_string(),
            message: message.into(),
            details: None,
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            code: "internal_error".to_string(),
            message: message.into(),
            details: None,
        }
    }

    pub fn from_engine_err(err: String) -> Self {
        let lower = err.to_ascii_lowercase();
        if lower.contains("not found") {
            Self::not_found(err)
        } else if lower.contains("collision") || lower.contains("duplicate") {
            Self::conflict(err)
        } else {
            Self::validation(err, None)
        }
    }

    pub fn to_envelope(&self) -> ApiErrorEnvelope {
        ApiErrorEnvelope {
            schema_version: ERROR_SCHEMA_VERSION.to_string(),
            error: ApiErrorBody {
                code: self.code.clone(),
                message: self.message.clone(),
                details: self.details.clone(),
            },
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(self.to_envelope())).into_response()
    }
}

/// Versioned broadcast events streamed to connected WebSocket clients.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum ApiEvent {
    ShowUpdated {
        schema_version: String,
        revision: u64,
        reason: String,
    },
    RuntimeUpdated {
        schema_version: String,
        reason: String,
    },
    FixturesUpdated {
        schema_version: String,
        fixture_library_revision: u64,
        reason: String,
    },
}

impl ApiEvent {
    pub fn show_updated(revision: u64, reason: impl Into<String>) -> Self {
        Self::ShowUpdated {
            schema_version: EVENT_SCHEMA_VERSION.to_string(),
            revision,
            reason: reason.into(),
        }
    }

    pub fn runtime_updated(reason: impl Into<String>) -> Self {
        Self::RuntimeUpdated {
            schema_version: EVENT_SCHEMA_VERSION.to_string(),
            reason: reason.into(),
        }
    }

    pub fn fixtures_updated(fixture_library_revision: u64, reason: impl Into<String>) -> Self {
        Self::FixturesUpdated {
            schema_version: EVENT_SCHEMA_VERSION.to_string(),
            fixture_library_revision,
            reason: reason.into(),
        }
    }

    pub fn topic(&self) -> &'static str {
        match self {
            Self::ShowUpdated { .. } => "show",
            Self::RuntimeUpdated { .. } => "runtime",
            Self::FixturesUpdated { .. } => "fixtures",
        }
    }
}

/// Versioned JSON Schema (Draft 2020-12) for structured API error responses.
pub fn error_payload_json_schema() -> Value {
    json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "https://taktlight.local/schemas/error-v1.0.json",
        "title": "TaktLight API Error Envelope",
        "description": "Structured error payload returned by all TaktLight HTTP endpoints and WebSocket error frames.",
        "type": "object",
        "required": ["schema_version", "error"],
        "additionalProperties": false,
        "properties": {
            "schema_version": {
                "type": "string",
                "const": ERROR_SCHEMA_VERSION
            },
            "error": {
                "type": "object",
                "required": ["code", "message"],
                "additionalProperties": false,
                "properties": {
                    "code": {
                        "type": "string",
                        "enum": [
                            "bad_request",
                            "validation_error",
                            "not_found",
                            "unauthorized",
                            "conflict",
                            "internal_error"
                        ]
                    },
                    "message": {
                        "type": "string",
                        "description": "Human-readable diagnostic message suitable for logs, scripts, and AI agents."
                    },
                    "details": {
                        "description": "Optional machine-readable context such as invalid fields, ranges, or OFL schema issues."
                    }
                }
            }
        }
    })
}

/// Versioned JSON Schema (Draft 2020-12) for TaktLight WebSocket server and client messages.
pub fn ws_events_json_schema() -> Value {
    json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "https://taktlight.local/schemas/ws-events-v1.0.json",
        "title": "TaktLight WebSocket Protocol Schema",
        "description": "Versioned JSON Schema for bidirectional WebSocket frames on /api/v1/ws.",
        "type": "object",
        "$defs": {
            "ServerMessage": {
                "oneOf": [
                    {
                        "type": "object",
                        "required": ["event", "schema_version", "api_version", "show_revision", "runtime"],
                        "properties": {
                            "event": { "const": "hello" },
                            "schema_version": { "const": EVENT_SCHEMA_VERSION },
                            "api_version": { "type": "string" },
                            "show_revision": { "type": "integer", "minimum": 0 },
                            "runtime": { "type": "object" }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["event", "schema_version", "revision", "reason"],
                        "properties": {
                            "event": { "const": "show_updated" },
                            "schema_version": { "const": EVENT_SCHEMA_VERSION },
                            "revision": { "type": "integer", "minimum": 0 },
                            "reason": { "type": "string" }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["event", "schema_version", "reason", "runtime"],
                        "properties": {
                            "event": { "const": "runtime_updated" },
                            "schema_version": { "const": EVENT_SCHEMA_VERSION },
                            "reason": { "type": "string" },
                            "runtime": { "type": "object" }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["event", "schema_version", "fixture_library_revision", "reason"],
                        "properties": {
                            "event": { "const": "fixtures_updated" },
                            "schema_version": { "const": EVENT_SCHEMA_VERSION },
                            "fixture_library_revision": { "type": "integer", "minimum": 0 },
                            "reason": { "type": "string" }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["event", "schema_version"],
                        "properties": {
                            "event": { "const": "pong" },
                            "schema_version": { "const": EVENT_SCHEMA_VERSION }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["event", "schema_version", "error"],
                        "properties": {
                            "event": { "const": "error" },
                            "schema_version": { "const": ERROR_SCHEMA_VERSION },
                            "error": { "$ref": "error-v1.0.json#/properties/error" }
                        }
                    }
                ]
            },
            "ClientCommand": {
                "oneOf": [
                    {
                        "type": "object",
                        "required": ["type"],
                        "properties": { "type": { "const": "ping" } }
                    },
                    {
                        "type": "object",
                        "required": ["type", "topics"],
                        "properties": {
                            "type": { "const": "subscribe" },
                            "topics": {
                                "type": "array",
                                "items": { "type": "string", "enum": ["show", "runtime", "fixtures"] }
                            }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["type", "active"],
                        "properties": {
                            "type": { "const": "set_blackout" },
                            "active": { "type": "boolean" }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["type", "value"],
                        "properties": {
                            "type": { "const": "set_grand_master" },
                            "value": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["type", "scene_id"],
                        "properties": {
                            "type": { "const": "trigger_scene" },
                            "scene_id": { "type": "string", "minLength": 1 }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["type", "scene_id"],
                        "properties": {
                            "type": { "const": "release_scene" },
                            "scene_id": { "type": "string", "minLength": 1 }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["type"],
                        "properties": { "type": { "const": "release_all_scenes" } }
                    },
                    {
                        "type": "object",
                        "required": ["type", "bpm"],
                        "properties": {
                            "type": { "const": "set_live_bpm" },
                            "bpm": { "type": "number", "minimum": 20.0, "maximum": 300.0 }
                        }
                    },
                    {
                        "type": "object",
                        "required": ["type"],
                        "properties": { "type": { "const": "tap_tempo" } }
                    },
                    {
                        "type": "object",
                        "required": ["type"],
                        "properties": { "type": { "const": "sync_tap" } }
                    },
                    {
                        "type": "object",
                        "required": ["type", "active"],
                        "properties": {
                            "type": { "const": "set_flash_strobe" },
                            "active": { "type": "boolean" }
                        }
                    }
                ]
            }
        },
        "oneOf": [
            { "$ref": "#/$defs/ServerMessage" },
            { "$ref": "#/$defs/ClientCommand" }
        ]
    })
}
