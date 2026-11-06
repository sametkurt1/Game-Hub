use std::process::Command;
use tauri::State;
use crate::models::AppSettings;
use crate::state::AppState;

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppSettings {
    state.db.get_settings()
}

#[tauri::command]
pub fn update_settings(
    settings: serde_json::Value,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    state.db.update_settings(settings).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_data_folder(state: State<'_, AppState>) {
    let dir = state.db.data_dir();
    #[cfg(windows)]
    {
        let _ = Command::new("explorer.exe").arg(dir).spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("xdg-open").arg(dir).spawn();
    }
}
