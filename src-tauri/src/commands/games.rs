use chrono::Utc;
use serde::Deserialize;
use std::path::Path;
use std::process::Command;
use tauri::{AppHandle, Manager, State};

use crate::models::{Game, GameMetadata, LaunchGameResult};
use crate::services::memory;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddGamePayload {
    pub name: String,
    pub exe_path: String,
    pub cover_path: Option<String>,
    pub metadata: Option<GameMetadata>,
}

#[tauri::command]
pub fn get_games(state: State<'_, AppState>) -> Vec<Game> {
    let mut games = state.db.get_games();
    for game in &mut games {
        game.is_running = Some(state.process.is_game_running(&game.id));
    }
    games
}

#[tauri::command]
pub async fn add_game(
    payload: AddGamePayload,
    state: State<'_, AppState>,
) -> Result<Game, String> {
    let id = format!(
        "game_{}_{}",
        chrono::Utc::now().timestamp_millis(),
        &uuid_short()
    );

    let mut final_cover = payload.cover_path.clone();
    let mut final_metadata = payload.metadata;
    let settings = state.db.get_settings();

    if let Some(ref cover) = payload.cover_path {
        if cover.starts_with("http://") || cover.starts_with("https://") {
            if let Some(downloaded) = state.metadata.download_cover(&id, cover).await {
                final_cover = Some(downloaded);
            }
        } else {
            let p = Path::new(cover);
            if p.exists() {
                if let Some(copied) = state.metadata.copy_custom_cover(&id, p) {
                    final_cover = Some(copied);
                }
            }
        }
    } else if settings.auto_download_covers && !payload.name.trim().is_empty() {
        if let Some(auto_meta) = state.metadata.search_game_metadata(&payload.name).await {
            if let Some(ref cover_url) = auto_meta.cover_url {
                if let Some(downloaded) = state.metadata.download_cover(&id, cover_url).await {
                    final_cover = Some(downloaded);
                }
            }
            if final_metadata.is_none() && settings.auto_fetch_metadata {
                final_metadata = Some(GameMetadata {
                    developer: auto_meta.developer,
                    publisher: auto_meta.publisher,
                    release_date: auto_meta.release_date,
                    genres: auto_meta.genres,
                    summary: auto_meta.summary,
                    steam_app_id: auto_meta.steam_app_id,
                });
            }
        }
    }

    let new_game = Game {
        id,
        name: payload.name.trim().to_string(),
        exe_path: payload.exe_path,
        cover_path: final_cover,
        favorite: false,
        date_added: Utc::now().to_rfc3339(),
        last_played: None,
        play_time: 0,
        metadata: final_metadata,
        is_available: Some(true),
        is_running: Some(false),
    };

    state.db.add_game(new_game).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_game(
    id: String,
    updates: serde_json::Value,
    state: State<'_, AppState>,
) -> Result<Game, String> {
    state.db.update_game(&id, updates).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_game(id: String, state: State<'_, AppState>) -> Result<bool, String> {
    let cover_to_cleanup = state.db.get_game(&id).and_then(|g| g.cover_path);
    let deleted = state.db.delete_game(&id).map_err(|e| e.to_string())?;
    if deleted {
        if let Some(cover) = cover_to_cleanup {
            let still_used = state
                .db
                .get_games()
                .iter()
                .any(|g| g.cover_path.as_deref() == Some(cover.as_str()));
            if !still_used {
                state.metadata.remove_local_cover(&cover);
            }
        }
    }
    Ok(deleted)
}

#[tauri::command]
pub fn toggle_favorite(id: String, state: State<'_, AppState>) -> Result<Game, String> {
    state.db.toggle_favorite(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn launch_game(
    id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> LaunchGameResult {
    let res = state.process.launch_game(&id, app.clone());
    if res.success {
        let settings = state.db.get_settings();
        let hide_to_tray = settings.hide_to_tray_on_game_launch.unwrap_or(false);
        let minimize = settings.minimize_on_game_launch.unwrap_or(true);
        let low_ram = settings.low_ram_mode.unwrap_or(true);

        if let Some(window) = app.get_webview_window("main") {
            if hide_to_tray {
                state.telemetry.set_window_visible(false);
                let _ = window.hide();
                if low_ram {
                    memory::suspend_webview(&window);
                }
            } else if minimize {
                state.telemetry.set_window_visible(false);
                let _ = window.minimize();
                if low_ram {
                    memory::suspend_webview(&window);
                }
            } else if low_ram {
                let _ = memory::trim_working_set();
            }
        } else if low_ram {
            let _ = memory::trim_working_set();
        }
    }
    res
}

#[tauri::command]
pub fn open_game_folder(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let game = state
        .db
        .get_game(&id)
        .ok_or_else(|| "Oyun bulunamadı.".to_string())?;

    let p = Path::new(&game.exe_path);
    let folder = p.parent().unwrap_or(p);

    if !folder.exists() {
        return Err(format!("Klasör bulunamadı:\n{}", folder.display()));
    }

    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(folder)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(not(windows))]
    {
        Command::new("xdg-open")
            .arg(folder)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
pub fn show_exe_in_folder(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let game = state
        .db
        .get_game(&id)
        .ok_or_else(|| "Oyun bulunamadı.".to_string())?;

    let p = Path::new(&game.exe_path);
    if !p.exists() {
        return Err(format!("Dosya bulunamadı:\n{}", game.exe_path));
    }

    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(format!("/select,{}", game.exe_path))
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(not(windows))]
    {
        if let Some(parent) = p.parent() {
            Command::new("xdg-open")
                .arg(parent)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}

#[tauri::command]
pub fn verify_game_exe(id: String, state: State<'_, AppState>) -> bool {
    let game = match state.db.get_game(&id) {
        Some(g) => g,
        None => return false,
    };

    let exists = Path::new(&game.exe_path).exists();
    if let Err(e) = state.db.update_game(
        &id,
        serde_json::json!({
            "isAvailable": exists
        }),
    ) {
        eprintln!("[Games] Failed to update isAvailable for game {}: {}", id, e);
    }

    exists
}

fn uuid_short() -> String {
    use std::time::SystemTime;
    let seed = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .subsec_nanos();
    format!("{:05x}", seed % 0xFFFFF)
}
