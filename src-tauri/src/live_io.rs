use std::path::Path;

use serde::{Deserialize, Serialize};
use taktlight_engine::protocol::dmx_input::DmxInputConfig;
use taktlight_engine::protocol::streamdeck::StreamDeckConfig;
use taktlight_engine::sync::osc::OscConfig;
use taktlight_engine::sync::ExternalSyncSource;

fn default_true() -> bool {
    true
}

fn default_gain() -> f32 {
    1.0
}

fn default_sensitivity() -> f32 {
    0.55
}

fn default_reaction_speed() -> f32 {
    0.35
}

pub const DEFAULT_LOCAL_API_PORT: u16 = 8765;

fn default_api_port() -> u16 {
    DEFAULT_LOCAL_API_PORT
}

/// Per-machine hardware I/O preferences stored in `%APPDATA%/TaktLight/live_io_config.json`
/// so hardware device selections and room audio trims do not dirty portable `.takt.xml` show files.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalLiveIoConfig {
    pub midi_input_port: Option<String>,
    pub midi_output_port: Option<String>,
    pub audio_device_name: Option<String>,
    #[serde(default)]
    pub audio_loopback: bool,
    #[serde(default)]
    pub audio_configured: bool,
    #[serde(default = "default_true")]
    pub audio_auto_gain: bool,
    #[serde(default = "default_gain")]
    pub audio_gain: f32,
    #[serde(default = "default_sensitivity")]
    pub audio_sensitivity: f32,
    #[serde(default = "default_reaction_speed")]
    pub audio_reaction_speed: f32,
    #[serde(default)]
    pub audio_beat_sync_enabled: bool,
    #[serde(default)]
    pub audio_phase_offset_ms: f32,
    #[serde(default)]
    pub external_sync_source: ExternalSyncSource,
    /// Opt-in localhost (`127.0.0.1`) HTTP/WebSocket automation API; disabled by default for venue safety.
    #[serde(default)]
    pub api_enabled: bool,
    #[serde(default = "default_api_port")]
    pub api_port: u16,
    #[serde(default)]
    pub api_bearer_token: Option<String>,
    #[serde(default)]
    pub api_allow_lan_bind: bool,
    #[serde(default)]
    pub osc_config: OscConfig,
    #[serde(default)]
    pub dmx_input_config: DmxInputConfig,
    #[serde(default)]
    pub streamdeck_config: StreamDeckConfig,
    #[serde(default)]
    pub preferred_usb_dmx_serial: Option<String>,
    #[serde(default)]
    pub preferred_usb_dmx_port: Option<String>,
}

impl Default for LocalLiveIoConfig {
    fn default() -> Self {
        Self {
            midi_input_port: None,
            midi_output_port: None,
            audio_device_name: None,
            audio_loopback: false,
            audio_configured: false,
            audio_auto_gain: default_true(),
            audio_gain: default_gain(),
            audio_sensitivity: default_sensitivity(),
            audio_reaction_speed: default_reaction_speed(),
            audio_beat_sync_enabled: false,
            audio_phase_offset_ms: 0.0,
            external_sync_source: ExternalSyncSource::default(),
            api_enabled: false,
            api_port: DEFAULT_LOCAL_API_PORT,
            api_bearer_token: None,
            api_allow_lan_bind: false,
            osc_config: OscConfig::default(),
            dmx_input_config: DmxInputConfig::default(),
            streamdeck_config: StreamDeckConfig::default(),
            preferred_usb_dmx_serial: None,
            preferred_usb_dmx_port: None,
        }
    }
}

pub fn load_local_live_io_config(path: &Path) -> LocalLiveIoConfig {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return LocalLiveIoConfig::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_local_live_io_config(path: &Path, cfg: &LocalLiveIoConfig) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(cfg) {
        let _ = std::fs::write(path, json);
    }
}
