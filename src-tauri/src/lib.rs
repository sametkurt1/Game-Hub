pub mod commands;
pub mod models;
pub mod services;
pub mod state;

use std::fs;
use std::sync::Arc;
use tauri::http::{header, Response, StatusCode};
use tauri::Manager;

use crate::services::telemetry::TelemetryService;
use crate::state::AppState;

pub fn run() {
    let state = AppState::new();
    let data_dir = state.db.data_dir();
    let telemetry_arc = Arc::clone(&state.telemetry);

    tauri::Builder::default()
        .manage(state)
        .register_uri_scheme_protocol("gamehub-cover", move |_app, request| {
            let uri_path = request.uri().path();
            let decoded = urlencoding::decode(uri_path).unwrap_or_else(|_| uri_path.into());
            let clean_subpath = decoded.trim_start_matches('/');

            // Look up in data directory (e.g. "covers/game_123.jpg")
            let file_path = data_dir.join(clean_subpath);

            if file_path.exists() && file_path.is_file() {
                if let Ok(bytes) = fs::read(&file_path) {
                    let ext = file_path
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("jpg")
                        .to_lowercase();

                    let mime = match ext.as_str() {
                        "png" => "image/png",
                        "webp" => "image/webp",
                        "gif" => "image/gif",
                        _ => "image/jpeg",
                    };

                    return Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .body(bytes);
                }
            }

            Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header(header::CONTENT_TYPE, "text/plain")
                .body(b"Image Not Found".to_vec())
        })
        .setup(move |app| {
            let app_handle = app.handle().clone();
            TelemetryService::start_background_loop(telemetry_arc, app_handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Games
            commands::games::get_games,
            commands::games::add_game,
            commands::games::update_game,
            commands::games::delete_game,
            commands::games::toggle_favorite,
            commands::games::launch_game,
            commands::games::open_game_folder,
            commands::games::show_exe_in_folder,
            commands::games::verify_game_exe,
            // Scanner
            commands::scanner::scan_folder,
            // Dialogs
            commands::dialogs::select_exe_file,
            commands::dialogs::select_cover_image,
            commands::dialogs::select_game_folder,
            // Metadata
            commands::metadata::search_metadata,
            commands::metadata::download_cover_for_game,
            commands::metadata::set_custom_cover_for_game,
            // Settings & System
            commands::settings::get_settings,
            commands::settings::update_settings,
            commands::settings::open_data_folder,
            // Memory & RAM Cleaner
            commands::memory::trim_memory,
            commands::memory::clean_ram_complete,
            // Telemetry
            commands::telemetry::get_system_metrics,
            commands::telemetry::subscribe_telemetry,
            commands::telemetry::unsubscribe_telemetry,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
