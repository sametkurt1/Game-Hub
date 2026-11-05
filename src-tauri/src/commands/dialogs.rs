use crate::models::{DialogFolderResult, DialogSelectResult};
use crate::services::scanner;

#[tauri::command]
pub fn select_exe_file() -> DialogSelectResult {
    let file = rfd::FileDialog::new()
        .set_title("Oyun Başlatıcı (.exe) Dosyasını Seçin")
        .add_filter("Çalıştırılabilir Dosyalar (*.exe)", &["exe"])
        .pick_file();

    match file {
        Some(path) => {
            let suggested_name = scanner::guess_game_name_from_exe(&path);
            DialogSelectResult {
                canceled: false,
                file_path: Some(path.to_string_lossy().to_string()),
                suggested_name: Some(suggested_name),
            }
        }
        None => DialogSelectResult {
            canceled: true,
            file_path: None,
            suggested_name: None,
        },
    }
}

#[tauri::command]
pub fn select_cover_image() -> DialogSelectResult {
    let file = rfd::FileDialog::new()
        .set_title("Kapak Görseli Seçin")
        .add_filter(
            "Görsel Dosyaları (*.jpg, *.jpeg, *.png, *.webp)",
            &["jpg", "jpeg", "png", "webp"],
        )
        .pick_file();

    match file {
        Some(path) => DialogSelectResult {
            canceled: false,
            file_path: Some(path.to_string_lossy().to_string()),
            suggested_name: None,
        },
        None => DialogSelectResult {
            canceled: true,
            file_path: None,
            suggested_name: None,
        },
    }
}

#[tauri::command]
pub async fn select_game_folder() -> DialogFolderResult {
    let folder = rfd::FileDialog::new()
        .set_title("Oyun Klasörünü Seçin (Otomatik .exe Bulucu)")
        .pick_folder();

    match folder {
        Some(path) => {
            let scan_result = tokio::task::spawn_blocking(move || {
                scanner::scan_folder_for_game(&path)
            })
            .await
            .unwrap_or_else(|_| crate::models::ScanFolderResult {
                folder_path: String::new(),
                suggested_name: String::new(),
                best_exe: None,
                candidates: Vec::new(),
            });

            DialogFolderResult {
                canceled: false,
                folder_path: Some(scan_result.folder_path.clone()),
                scan_result: Some(scan_result),
            }
        }
        None => DialogFolderResult {
            canceled: true,
            folder_path: None,
            scan_result: None,
        },
    }
}
