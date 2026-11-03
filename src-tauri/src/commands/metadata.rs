use std::path::Path;
use tauri::State;
use crate::services::metadata::SearchResult;
use crate::state::AppState;

#[tauri::command]
pub async fn search_metadata(
    query: String,
    state: State<'_, AppState>,
) -> Result<Option<SearchResult>, String> {
    Ok(state.metadata.search_game_metadata(&query).await)
}

#[tauri::command]
pub async fn download_cover_for_game(
    game_id: String,
    image_url: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let relative = state.metadata.download_cover(&game_id, &image_url).await;
    if let Some(ref rel) = relative {
        let _ = state.db.update_game(
            &game_id,
            serde_json::json!({
                "coverPath": rel
            }),
        );
    }
    Ok(relative)
}

#[tauri::command]
pub fn set_custom_cover_for_game(
    game_id: String,
    image_source_path: String,
    state: State<'_, AppState>,
) -> Option<String> {
    let p = Path::new(&image_source_path);
    let relative = state.metadata.copy_custom_cover(&game_id, p)?;
    let _ = state.db.update_game(
        &game_id,
        serde_json::json!({
            "coverPath": relative
        }),
    );
    Some(relative)
}
