#![recursion_limit = "512"]

pub mod api;
mod commands;
mod live_io;
mod logging;
mod state;

use std::sync::atomic::Ordering;

use tauri::{Emitter, Manager, RunEvent};

pub(crate) use commands::audio::normalize_display_path;
pub use commands::window::validate_allowed_docs_url;
#[cfg(target_os = "linux")]
use commands::window::{parse_file_uri_to_path, NativeFileDropPayload};
pub use state::*;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(app_data) = resolve_app_data_dir() {
        logging::init_logging(app_data.join("logs"));
    }
    let app_state = AppState::new(true);
    app_state.seed_default_studio_show();

    let app = tauri::Builder::default()
        .manage(app_state)
        .setup(|app| {
            // Only fall back to Tauri's app_config_dir when resolve_app_data_dir() could not resolve one,
            // keeping fixtures/, recent_projects.txt, and untitled autosaves unified in one folder.
            if let Some(state) = app.try_state::<AppState>() {
                let needs_fallback = state.recent_projects_file.lock().is_none();
                if needs_fallback {
                    if let Ok(config_dir) = app.path().app_config_dir() {
                        let recent_file = config_dir.join("recent_projects.txt");
                        let loaded = load_recent_projects_from_file(&recent_file);
                        if !loaded.is_empty() {
                            *state.recent_projects.lock() = loaded;
                        }
                        *state.recent_projects_file.lock() = Some(recent_file);
                        *state.fallback_autosave_path.lock() =
                            Some(config_dir.join("untitled.takt.xml"));
                    }
                }
            }
            if let Some(state) = app.try_state::<AppState>() {
                let mut rx = state.api_events_tx.subscribe();
                let ev_handle = app.handle().clone();
                std::thread::Builder::new()
                    .name("taktlight-api-event-bridge".into())
                    .spawn(move || loop {
                        match rx.blocking_recv() {
                            Ok(ev) => {
                                let _ = ev_handle.emit("taktlight:api-event", &ev);
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                                let _ = ev_handle.emit(
                                    "taktlight:api-event",
                                    &api::schemas::ApiEvent::runtime_updated("lagged"),
                                );
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                        }
                    })
                    .ok();
            }
            let autosave_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("taktlight-autosave".into())
                .spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    if let Some(state) = autosave_handle.try_state::<AppState>() {
                        state.autosave_tick();
                    }
                })
                .ok();
            #[cfg(target_os = "linux")]
            if let Some(main_win) = app.get_webview_window("main") {
                let drop_handle = app.handle().clone();
                let _ = main_win.with_webview(move |webview| {
                    use gtk::prelude::WidgetExt;
                    let widget = webview.inner();
                    widget.connect_drag_data_received(move |_w, _ctx, x, y, data, _info, _time| {
                        let paths: Vec<String> = data
                            .uris()
                            .into_iter()
                            .filter_map(|uri| parse_file_uri_to_path(uri.as_str()))
                            .collect();
                        if !paths.is_empty() {
                            let _ = drop_handle.emit(
                                "taktlight://native-file-drop",
                                NativeFileDropPayload {
                                    paths,
                                    x: x as f64,
                                    y: y as f64,
                                },
                            );
                        }
                    });
                });
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(6));
                if let Some(splash) = handle.get_webview_window("splashscreen") {
                    let _ = splash.close();
                }
                if let Some(main) = handle.get_webview_window("main") {
                    let _ = main.show();
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::dmx::subscribe_frames,
            commands::dmx::ack_frame,
            commands::dmx::set_channel_park,
            commands::dmx::clear_all_parked_channels,
            commands::dmx::set_blackout,
            commands::dmx::set_grand_master,
            commands::dmx::get_engine_snapshot,
            commands::dmx::set_network_adapter,
            commands::dmx::set_output_enabled_command,
            commands::dmx::configure_universe_command,
            commands::dmx::list_usb_dmx_devices,
            commands::dmx::set_preferred_usb_dmx_device,
            commands::show::rename_scene_bank_command,
            commands::fixtures::list_fixtures,
            commands::fixtures::get_fixture_detail,
            commands::fixtures::search_fixture_database_command,
            commands::fixtures::clone_fixture_from_database_command,
            commands::fixtures::import_fixture_file_command,
            commands::fixtures::import_fixture_from_path_command,
            commands::fixtures::list_creator_templates_command,
            commands::fixtures::get_creator_template_spec_command,
            commands::fixtures::parse_fixture_creator_spec_command,
            commands::fixtures::compile_fixture_creator_spec_command,
            commands::fixtures::save_fixture_creator_spec_command,
            commands::fixtures::validate_fixture_json,
            commands::fixtures::save_user_fixture,
            commands::fixtures::delete_user_fixture,
            commands::show::get_show_snapshot,
            commands::patch::patch_fixtures_command,
            commands::patch::move_fixture_patch_command,
            commands::patch::change_fixture_mode_command,
            commands::patch::unpatch_fixture_command,
            commands::patch::batch_unpatch_fixtures_command,
            commands::patch::batch_update_fixture_roles_command,
            commands::patch::batch_update_fixture_calibration_command,
            commands::patch::rename_fixture_command,
            commands::patch::batch_update_fixture_grid_pos_command,
            commands::patch::update_fixture_grid_pos_command,
            commands::patch::update_fixture_calibration_command,
            commands::patch::update_fixture_stage_bounds_command,
            commands::patch::update_fixture_role_command,
            commands::patch::auto_detect_fixture_roles_command,
            commands::patch::set_rollover_enabled_command,
            commands::patch::mark_universe_reviewed_command,
            commands::show::undo_command,
            commands::show::redo_command,
            commands::show::export_show_xml_command,
            commands::show::export_show_bundle_command,
            commands::show::import_show_bundle_command,
            commands::show::export_show_bundle_path_command,
            commands::show::import_show_bundle_path_command,
            commands::show::import_show_xml_command,
            commands::fixtures::import_missing_fixture_json_command,
            commands::fixtures::remap_missing_fixture_command,
            commands::show::open_project_file_command,
            commands::show::open_project_path_command,
            commands::show::new_project_command,
            commands::show::get_recent_projects_command,
            commands::show::save_project_file_command,
            commands::show::save_project_as_command,
            commands::show::set_bank_color_command,
            commands::show::set_bank_energy_tier_command,
            commands::show::set_bank_autopilot_role_command,
            commands::show::upsert_color_palette_command,
            commands::show::delete_color_palette_command,
            commands::show::upsert_dimmer_palette_command,
            commands::show::delete_dimmer_palette_command,
            commands::show::upsert_position_palette_command,
            commands::show::delete_position_palette_command,
            commands::show::upsert_beam_palette_command,
            commands::show::delete_beam_palette_command,
            commands::live::set_live_position_override_command,
            commands::live::clear_live_position_override_command,
            commands::live::set_live_beam_override_command,
            commands::live::clear_live_beam_override_command,
            commands::live::set_calibration_preview_command,
            commands::live::set_aim_highlight_command,
            commands::dmx::rdm_discover_command,
            commands::dmx::rdm_set_dmx_address_command,
            commands::dmx::rdm_set_personality_command,
            commands::dmx::rdm_set_identify_command,
            commands::show::upsert_group_command,
            commands::show::delete_group_command,
            commands::live::set_live_layers_command,
            commands::show::upsert_fx_block_command,
            commands::show::delete_fx_block_command,
            commands::show::upsert_scene_command,
            commands::show::delete_scene_command,
            commands::live::trigger_scene_command,
            commands::live::release_scene_command,
            commands::live::release_all_scenes_command,
            commands::live::set_live_bpm_command,
            commands::live::tap_tempo_command,
            commands::live::set_tap_sync_mode_command,
            commands::live::sync_tap_command,
            commands::live::set_speed_multiplier_command,
            commands::live::set_speed_frozen_command,
            commands::live::set_flash_strobe_command,
            commands::live::set_group_dimmer_override_command,
            commands::midi::list_midi_ports_command,
            commands::midi::connect_midi_input_command,
            commands::midi::connect_midi_output_command,
            commands::midi::set_midi_learn_target_command,
            commands::midi::upsert_midi_binding_command,
            commands::midi::delete_midi_binding_command,
            commands::midi::simulate_midi_event_command,
            commands::midi::list_midi_presets_command,
            commands::midi::apply_midi_preset_command,
            commands::midi::set_midi_bank_command,
            commands::midi::set_midi_soft_takeover_command,
            commands::live::upsert_hazer_lane_command,
            commands::live::delete_hazer_lane_command,
            commands::live::set_hazer_armed_command,
            commands::live::set_hazer_levels_command,
            commands::live::trigger_hazer_burst_command,
            commands::live::stop_hazer_burst_command,
            commands::live::disarm_all_hazers_command,
            commands::audio::list_audio_input_devices_command,
            commands::audio::configure_live_audio_command,
            commands::audio::upsert_energy_profile_command,
            commands::audio::delete_energy_profile_command,
            commands::audio::configure_energy_autopilot_command,
            commands::audio::trigger_autopilot_next_command,
            commands::audio::promote_autopilot_scene_command,
            commands::live::set_live_fade_override_command,
            commands::live::set_quick_color_override_command,
            commands::live::set_live_fader_command,
            commands::live::upsert_live_fader_command,
            commands::live::delete_live_fader_command,
            commands::live::reorder_live_faders_command,
            commands::live::set_live_color_var_command,
            commands::live::set_color_mix_override_command,
            commands::live::release_color_mix_override_command,
            commands::live::clear_color_mix_overrides_command,
            commands::live::upsert_color_list_command,
            commands::live::delete_color_list_command,
            commands::live::set_active_color_list_command,
            commands::live::cue_list_load_command,
            commands::live::cue_list_go_command,
            commands::live::cue_list_back_command,
            commands::live::cue_list_jump_command,
            commands::live::cue_list_stop_command,
            commands::live::upsert_live_tab_command,
            commands::live::delete_live_tab_command,
            commands::live::reorder_live_tabs_command,
            commands::external_control::get_external_control_status_command,
            commands::external_control::get_external_control_configs_command,
            commands::external_control::configure_osc_command,
            commands::external_control::configure_dmx_input_command,
            commands::external_control::configure_streamdeck_command,
            commands::window::open_popout_window_command,
            commands::window::close_popout_window_command,
            commands::window::list_popout_windows_command,
            commands::audio::set_external_sync_source_command,
            commands::audio::upsert_timeline_command,
            commands::audio::delete_timeline_command,
            commands::audio::set_timeline_transport_command,
            commands::audio::set_latency_offset_ms_command,
            commands::audio::analyze_audio_command,
            commands::audio::analyze_track_energy_command,
            commands::audio::analyze_track_energy_file_command,
            commands::audio::detect_auto_zones_command,
            commands::audio::generate_auto_timeline_command,
            commands::patch::resolve_split_fixtures_command,
            commands::audio::pick_audio_file_command,
            commands::audio::pick_audio_folder_command,
            commands::audio::read_audio_file_bytes_command,
            commands::audio::read_audio_file_raw_command,
            commands::audio::resolve_audio_file_uri_command,
            commands::audio::resolve_audio_in_folder_command,
            commands::live::set_identified_fixture_command,
            commands::live::publish_audio_clock_snapshot_command,
            commands::show::set_autosave_enabled_command,
            commands::show::check_autosave_recovery_command,
            commands::show::recover_autosave_command,
            commands::show::discard_autosave_command,
            commands::show::set_key_binding_command,
            commands::show::set_group_mixer_strip_command,
            commands::show::get_local_api_status_command,
            commands::show::configure_local_api_command,
            commands::show::get_mcp_client_configs_command,
            commands::window::log_frontend_error,
            commands::window::close_splashscreen,
            commands::window::open_docs_url,
        ])
        .build(tauri::generate_context!())
        .expect("error while building TaktLight application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.api_server.lock().stop();
                state.autopilot_tick_stop.store(true, Ordering::SeqCst);
                if let Some(th) = state.autopilot_tick_handle.lock().take() {
                    let _ = th.join();
                }
                state.live_audio_capture.lock().stop();
                state.midi_manager.lock().disconnect_output();
                state.midi_manager.lock().disconnect_input();
                if let Some(handle) = state.engine_handle.lock().take() {
                    handle.shutdown();
                }
                if let Some(usb_mgr) = state.usb_dmx_manager.lock().take() {
                    usb_mgr.shutdown();
                }
            }
        }
    });
}

#[cfg(test)]
mod tests;
