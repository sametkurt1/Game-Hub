pub mod commands;
pub mod models;
pub mod services;
pub mod state;

use std::fs;
use std::sync::Arc;
use tauri::http::{header, Response, StatusCode};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};

use crate::services::memory;
use crate::services::telemetry::TelemetryService;
use crate::state::AppState;

fn show_and_resume_window(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.telemetry.set_window_visible(true);
    }
    if let Some(window) = app.get_webview_window("main") {
        memory::resume_webview(&window);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn hide_and_suspend_window(app: &tauri::AppHandle, hide_to_tray: bool) {
    let low_ram = app
        .try_state::<AppState>()
        .map(|s| {
            s.telemetry.set_window_visible(false);
            s.db.get_settings().low_ram_mode.unwrap_or(true)
        })
        .unwrap_or(true);

    if let Some(window) = app.get_webview_window("main") {
        if hide_to_tray {
            let _ = window.hide();
        }
        if low_ram {
            memory::suspend_webview(&window);
        }
    }
}

pub fn run() {
    run_with_start_time(std::time::Instant::now());
}

pub fn run_with_start_time(t_start: std::time::Instant) {
    // Enforce single running instance BEFORE initializing AppState or WebView2 (<1ms exit on 2nd launch).
    // `_single_instance_guard` stays alive on this stack frame until the application exits.
    #[cfg(windows)]
    let (_single_instance_guard, show_event) =
        match crate::services::win_util::win_impl::SingleInstanceGuard::acquire_or_notify() {
            Some(mut guard) => {
                let ev = guard.take_show_event();
                (guard, ev)
            }
            None => return,
        };

    let t_state_start = std::time::Instant::now();
    let state = AppState::new();
    #[cfg(debug_assertions)]
    eprintln!(
        "[STARTUP-PROFILE] AppState ready in {:?} (total since main={:?})",
        t_state_start.elapsed(),
        t_start.elapsed()
    );
    let _ = t_start;
    let _ = t_state_start;

    let covers_dir = state.db.covers_dir();
    let _ = fs::create_dir_all(&covers_dir);
    let telemetry_arc = Arc::clone(&state.telemetry);
    let initial_low_ram = state.db.get_settings().low_ram_mode.unwrap_or(true);

    let t_builder_start = std::time::Instant::now();
    let _ = t_builder_start;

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
            if request.method() != tauri::http::Method::GET
                && request.method() != tauri::http::Method::HEAD
            {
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
                    .unwrap_or_else(|_| {
                        error_response(StatusCode::INTERNAL_SERVER_ERROR, b"Failed to build response")
                    }),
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

            // 1. Set dark window background & configure WebView2 for LOW memory usage target
            if let Some(main_window) = app.get_webview_window("main") {
                let _ = main_window
                    .set_background_color(Some(tauri::window::Color(12, 14, 20, 255)));
                memory::configure_webview_low_memory(&main_window);
            }

            // 1b. Listen for 2nd launch wake signals and bring existing window to front on main thread
            #[cfg(windows)]
            {
                let wake_handle = app.handle().clone();
                crate::services::win_util::win_impl::SingleInstanceGuard::spawn_show_listener(
                    show_event,
                    move || {
                        let h = wake_handle.clone();
                        let _ = wake_handle.run_on_main_thread(move || {
                            show_and_resume_window(&h);
                        });
                    },
                );
            }

            // 2. Schedule a single post-startup working-set trim once the initial frame settles
            if initial_low_ram {
                let _ = std::thread::Builder::new()
                    .name("startup-trim".into())
                    .stack_size(64 * 1024)
                    .spawn(|| {
                        std::thread::sleep(std::time::Duration::from_millis(3500));
                        let _ = memory::trim_working_set();
                    });
            }

            // 3. Setup System Tray (show/hide, middle-click instant RAM clean, quit)
            let show_item = MenuItemBuilder::with_id("show", "Game Hub'ı Göster").build(app)?;
            let clean_item = MenuItemBuilder::with_id("clean_ram", "⚡ RAM'i Temizle").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Çıkış").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .items(&[&show_item, &clean_item, &quit_item])
                .build()?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("Game Hub — Orta Tık: RAM Temizle")
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id().as_ref() {
                    "show" => show_and_resume_window(app_handle),
                    "clean_ram" => {
                        let handle = app_handle.clone();
                        let _ = std::thread::Builder::new()
                            .name("tray-ram-clean".into())
                            .stack_size(128 * 1024)
                            .spawn(move || {
                                let pids = handle
                                    .try_state::<AppState>()
                                    .map(|s| s.process.get_active_pids())
                                    .unwrap_or_default();
                                let res = memory::clean_ram_complete(&pids);
                                if let Some(st) = handle.try_state::<AppState>() {
                                    st.telemetry.invalidate_cache();
                                    let metrics = st.telemetry.get_metrics();
                                    let _ = handle.emit("system:metrics-updated", &metrics);
                                }
                                let _ = handle.emit(
                                    "system:ram-cleaned",
                                    serde_json::json!({ "message": res.message }),
                                );
                            });
                    }
                    "quit" => {
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        match button {
                            MouseButton::Left => show_and_resume_window(app_handle),
                            MouseButton::Middle => {
                                let handle = app_handle.clone();
                                let _ = std::thread::Builder::new()
                                    .name("tray-mid-clean".into())
                                    .stack_size(128 * 1024)
                                    .spawn(move || {
                                        let pids = handle
                                            .try_state::<AppState>()
                                            .map(|s| s.process.get_active_pids())
                                            .unwrap_or_default();
                                        let res = memory::clean_ram_complete(&pids);
                                        if let Some(st) = handle.try_state::<AppState>() {
                                            st.telemetry.invalidate_cache();
                                            let metrics = st.telemetry.get_metrics();
                                            let _ = handle.emit("system:metrics-updated", &metrics);
                                        }
                                        let _ = handle.emit(
                                            "system:ram-cleaned",
                                            serde_json::json!({ "message": res.message }),
                                        );
                                    });
                            }
                            _ => {}
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app);

            // 4. Start event-driven telemetry worker (0 CPU when unsubscribed or hidden)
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
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let run_in_tray = window
                        .app_handle()
                        .try_state::<AppState>()
                        .map(|s| s.db.get_settings().run_in_tray)
                        .unwrap_or(true);

                    if run_in_tray {
                        api.prevent_close();
                        hide_and_suspend_window(window.app_handle(), true);
                    }
                }
                WindowEvent::Resized(_) => {
                    if window.is_minimized().unwrap_or(false) {
                        hide_and_suspend_window(window.app_handle(), false);
                    } else if window.is_visible().unwrap_or(false) && memory::is_webview_suspended()
                    {
                        show_and_resume_window(window.app_handle());
                    }
                }
                WindowEvent::Focused(true) => {
                    if memory::is_webview_suspended() && window.is_visible().unwrap_or(false) {
                        show_and_resume_window(window.app_handle());
                    }
                }
                _ => {}
            }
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

    #[cfg(windows)]
    drop(_single_instance_guard);
}
