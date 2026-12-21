use tauri::State;
use crate::models::{CleanRamResult, TrimMemoryResult};
use crate::services::memory;
use crate::state::AppState;

#[tauri::command]
pub fn trim_memory() -> TrimMemoryResult {
    memory::trim_working_set()
}

#[tauri::command]
pub async fn clean_ram_complete(state: State<'_, AppState>) -> Result<CleanRamResult, String> {
    let running_pids = state.process.get_active_pids();
    tokio::task::spawn_blocking(move || memory::clean_ram_complete(&running_pids))
        .await
        .map_err(|e| format!("RAM temizleme iptal edildi: {}", e))
}
