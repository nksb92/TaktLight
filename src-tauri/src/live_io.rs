use std::path::Path;

use serde::{Deserialize, Serialize};
use taktlight_engine::sync::ExternalSyncSource;

/// Per-machine hardware I/O preferences stored in `%APPDATA%/TaktLight/live_io_config.json`
/// so hardware device selections do not dirty portable `.takt.xml` show files.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct LocalLiveIoConfig {
    pub midi_input_port: Option<String>,
    pub midi_output_port: Option<String>,
    pub audio_device_name: Option<String>,
    #[serde(default)]
    pub audio_loopback: bool,
    #[serde(default)]
    pub external_sync_source: ExternalSyncSource,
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
