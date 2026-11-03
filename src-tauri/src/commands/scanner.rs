use std::path::Path;
use crate::models::ScanFolderResult;
use crate::services::scanner;

#[tauri::command]
pub fn scan_folder(folder_path: String) -> ScanFolderResult {
    let p = Path::new(&folder_path);
    scanner::scan_folder_for_game(p)
}
