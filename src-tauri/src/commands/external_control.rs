use tauri::State;

use taktlight_engine::protocol::dmx_input::DmxInputConfig;
use taktlight_engine::protocol::streamdeck::StreamDeckConfig;
use taktlight_engine::sync::osc::OscConfig;

use crate::state::external_control::{ExternalControlConfigsDto, ExternalControlStatusDto};
use crate::AppState;

#[tauri::command]
pub(crate) fn get_external_control_status_command(
    state: State<'_, AppState>,
) -> ExternalControlStatusDto {
    state.external_control_status()
}

#[tauri::command]
pub(crate) fn get_external_control_configs_command(
    state: State<'_, AppState>,
) -> ExternalControlConfigsDto {
    state.external_control_configs()
}

#[tauri::command]
pub(crate) fn configure_osc_command(
    config: OscConfig,
    state: State<'_, AppState>,
) -> Result<ExternalControlStatusDto, String> {
    state.configure_osc(config)
}

#[tauri::command]
pub(crate) fn configure_dmx_input_command(
    config: DmxInputConfig,
    state: State<'_, AppState>,
) -> Result<ExternalControlStatusDto, String> {
    state.configure_dmx_input(config)
}

#[tauri::command]
pub(crate) fn configure_streamdeck_command(
    config: StreamDeckConfig,
    state: State<'_, AppState>,
) -> ExternalControlStatusDto {
    state.configure_streamdeck(config)
}
