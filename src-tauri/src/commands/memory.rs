use tauri::{AppHandle, Emitter, State};
use crate::models::{CleanRamResult, TrimMemoryResult};
use crate::services::memory;
use crate::state::AppState;

#[tauri::command]
pub fn trim_memory(state: State<'_, AppState>) -> TrimMemoryResult {
    let res = memory::trim_working_set();
    state.telemetry.invalidate_cache();
    res
}

#[tauri::command]
pub async fn clean_ram_complete(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CleanRamResult, String> {
    let running_pids = state.process.get_active_pids();
    let res = tokio::task::spawn_blocking(move || memory::clean_ram_complete(&running_pids))
        .await
        .map_err(|e| format!("RAM temizleme iptal edildi: {}", e))?;

    // Immediately bust telemetry cache and push live post-clean RAM numbers to the UI
    state.telemetry.invalidate_cache();
    let fresh_metrics = state.telemetry.get_metrics();
    let _ = app.emit("system:metrics-updated", &fresh_metrics);

    Ok(res)
}
