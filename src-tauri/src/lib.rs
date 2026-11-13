pub mod commands;
pub mod models;
pub mod services;
pub mod state;

use std::fs;
use std::sync::Arc;
use tauri::http::{header, Response, StatusCode};

use crate::services::telemetry::TelemetryService;
use crate::state::AppState;

pub fn run() {
    run_with_start_time(std::time::Instant::now());
}

pub fn run_with_start_time(t_start: std::time::Instant) {
    let t_state_start = std::time::Instant::now();
    let state = AppState::new();
    #[cfg(debug_assertions)]
    eprintln!(
        "[STARTUP-PROFILE] AppState ready in {:?} (total since main={:?})",
        t_state_start.elapsed(),
        t_start.elapsed()
    );
    let covers_dir = state.db.covers_dir();
    let _ = fs::create_dir_all(&covers_dir);
    let telemetry_arc = Arc::clone(&state.telemetry);

    let t_builder_start = std::time::Instant::now();
    tauri::Builder::default()
        .manage(state)
        .register_uri_scheme_protocol("gamehub-cover", move |_app, request| {
            let error_response = |status: StatusCode, msg: &'static [u8]| -> Response<Vec<u8>> {
                Response::builder()
                    .status(status)
                    .header(header::CONTENT_TYPE, "text/plain")
                    .header("X-Content-Type-Options", "nosniff")
                    .body(msg.to_vec())
                    .unwrap_or_else(|_| Response::new(msg.to_vec()))
            };

            // 1. Only allow GET and HEAD methods
            if request.method() != tauri::http::Method::GET && request.method() != tauri::http::Method::HEAD {
                return error_response(StatusCode::METHOD_NOT_ALLOWED, b"Method Not Allowed");
            }

            // 2. Validate and resolve cover using shared production validator
            let validated = match crate::services::cover_validator::validate_and_resolve_cover(
                request.uri().path(),
                &covers_dir,
            ) {
                Ok(v) => v,
                Err(crate::services::cover_validator::CoverValidationError::BadRequest(msg)) => {
                    return error_response(StatusCode::BAD_REQUEST, msg.as_bytes());
                }
                Err(crate::services::cover_validator::CoverValidationError::Forbidden(msg)) => {
                    return error_response(StatusCode::FORBIDDEN, msg.as_bytes());
                }
                Err(crate::services::cover_validator::CoverValidationError::NotFound(msg)) => {
                    return error_response(StatusCode::NOT_FOUND, msg.as_bytes());
                }
            };

            // 3. Handle HEAD request
            if request.method() == tauri::http::Method::HEAD {
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, validated.mime_type)
                    .header("X-Content-Type-Options", "nosniff")
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
                    .body(Vec::new())
                    .unwrap_or_else(|_| Response::new(Vec::new()));
            }

            // 4. Read regular file bytes and return response
            match fs::read(&validated.canonical_path) {
                Ok(bytes) => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, validated.mime_type)
                    .header("X-Content-Type-Options", "nosniff")
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
                    .body(bytes)
                    .unwrap_or_else(|_| error_response(StatusCode::INTERNAL_SERVER_ERROR, b"Failed to build response")),
                Err(_) => error_response(StatusCode::INTERNAL_SERVER_ERROR, b"Error reading file"),
            }
        })
        .setup(move |app| {
            #[cfg(debug_assertions)]
            eprintln!(
                "[STARTUP-PROFILE] .setup() hook reached in {:?} (total since main={:?})",
                t_builder_start.elapsed(),
                t_start.elapsed()
            );
            let app_handle = app.handle().clone();
            TelemetryService::start_background_loop(telemetry_arc, app_handle);
            #[cfg(debug_assertions)]
            eprintln!(
                "[STARTUP-PROFILE] .setup() completed in {:?} (total since main={:?})",
                t_builder_start.elapsed(),
                t_start.elapsed()
            );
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
