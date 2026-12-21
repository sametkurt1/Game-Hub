use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameMetadata {
    pub developer: Option<String>,
    pub publisher: Option<String>,
    pub release_date: Option<String>,
    pub genres: Option<Vec<String>>,
    pub summary: Option<String>,
    pub steam_app_id: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub name: String,
    pub exe_path: String,
    pub cover_path: Option<String>,
    pub favorite: bool,
    pub date_added: String,
    pub last_played: Option<String>,
    pub play_time: u64,
    pub metadata: Option<GameMetadata>,
    pub is_available: Option<bool>,
    pub is_running: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub run_in_tray: bool,
    pub auto_download_covers: bool,
    pub auto_fetch_metadata: bool,
    pub low_ram_mode: Option<bool>,
    pub minimize_on_game_launch: Option<bool>,
    pub hide_to_tray_on_game_launch: Option<bool>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            run_in_tray: true,
            auto_download_covers: true,
            auto_fetch_metadata: true,
            low_ram_mode: Some(true),
            minimize_on_game_launch: Some(true),
            hide_to_tray_on_game_launch: Some(false),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExeCandidate {
    pub file_path: String,
    pub relative_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub size_formatted: String,
    pub score: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanFolderResult {
    pub folder_path: String,
    pub suggested_name: String,
    pub best_exe: Option<ExeCandidate>,
    pub candidates: Vec<ExeCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimMemoryResult {
    pub success: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanRamResult {
    pub success: bool,
    pub freed_bytes: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchGameResult {
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialogSelectResult {
    pub canceled: bool,
    pub file_path: Option<String>,
    pub suggested_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialogFolderResult {
    pub canceled: bool,
    pub folder_path: Option<String>,
    pub scan_result: Option<ScanFolderResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameRunningChangedPayload {
    pub game_id: String,
    pub is_running: bool,
    pub play_time: u64,
    pub last_played: Option<String>,
}
