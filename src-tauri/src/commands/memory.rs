use tauri::State;
use crate::models::{CleanRamResult, TrimMemoryResult};
use crate::services::memory;
use crate::state::AppState;

#[tauri::command]
pub fn trim_memory() -> TrimMemoryResult {
    memory::trim_working_set()
}

#[tauri::command]
pub fn clean_ram_complete(state: State<'_, AppState>) -> CleanRamResult {
    let running_pids = state.process.get_active_pids();
    memory::clean_ram_complete(&running_pids)
}
