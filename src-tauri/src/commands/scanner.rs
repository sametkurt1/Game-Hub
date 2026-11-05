use std::path::PathBuf;
use crate::models::ScanFolderResult;
use crate::services::scanner;

#[tauri::command]
pub async fn scan_folder(folder_path: String) -> Result<ScanFolderResult, String> {
    tokio::task::spawn_blocking(move || {
        let p = PathBuf::from(folder_path);
        scanner::scan_folder_for_game(&p)
    })
    .await
    .map_err(|e| format!("Tarama işlemi iptal edildi: {}", e))
}
