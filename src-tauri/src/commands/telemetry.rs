use tauri::State;
use crate::models::SystemMetrics;
use crate::state::AppState;

#[tauri::command]
pub fn get_system_metrics(state: State<'_, AppState>) -> SystemMetrics {
    state.telemetry.get_metrics()
}

#[tauri::command]
pub fn subscribe_telemetry(state: State<'_, AppState>) {
    state.telemetry.subscribe();
}

#[tauri::command]
pub fn unsubscribe_telemetry(state: State<'_, AppState>) {
    state.telemetry.unsubscribe();
}
