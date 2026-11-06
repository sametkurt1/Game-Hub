use std::path::Path;
use tauri::State;
use crate::services::database::DatabaseError;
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
        match state.db.update_game(
            &game_id,
            serde_json::json!({
                "coverPath": rel
            }),
        ) {
            Ok(_) => Ok(Some(rel.clone())),
            Err(DatabaseError::NotFound(_)) => {
                // Legitimate pre-add scenario (e.g. temporary ID before game is persisted)
                Ok(Some(rel.clone()))
            }
            Err(e) => Err(format!("Failed to persist cover to database: {}", e)),
        }
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn set_custom_cover_for_game(
    game_id: String,
    image_source_path: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let p = Path::new(&image_source_path);
    let relative = match state.metadata.copy_custom_cover(&game_id, p) {
        Some(r) => r,
        None => return Ok(None),
    };
    match state.db.update_game(
        &game_id,
        serde_json::json!({
            "coverPath": relative
        }),
    ) {
        Ok(_) => Ok(Some(relative)),
        Err(DatabaseError::NotFound(_)) => {
            // Legitimate pre-add scenario (e.g. AddGameModal using custom_<timestamp>)
            Ok(Some(relative))
        }
        Err(e) => Err(format!("Failed to persist custom cover to database: {}", e)),
    }
}
