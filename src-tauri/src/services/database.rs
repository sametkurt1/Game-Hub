use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use crate::models::{AppSettings, Game};

#[derive(Debug)]
pub enum DatabaseError {
    Io(std::io::Error),
    Serialization(serde_json::Error),
    NotFound(String),
    LockError(String),
}

impl std::fmt::Display for DatabaseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(e) => write!(f, "Database I/O error: {}", e),
            Self::Serialization(e) => write!(f, "Database serialization error: {}", e),
            Self::NotFound(msg) => write!(f, "Not found: {}", msg),
            Self::LockError(msg) => write!(f, "Lock error: {}", msg),
        }
    }
}

impl std::error::Error for DatabaseError {}

impl From<std::io::Error> for DatabaseError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}

impl From<serde_json::Error> for DatabaseError {
    fn from(e: serde_json::Error) -> Self {
        Self::Serialization(e)
    }
}

pub struct DatabaseService {
    data_dir: PathBuf,
    covers_dir: PathBuf,
    games_file: PathBuf,
    settings_file: PathBuf,
    games: RwLock<Vec<Game>>,
    settings: RwLock<AppSettings>,
}

fn safe_replace(tmp_path: &Path, target_path: &Path) -> Result<(), std::io::Error> {
    let max_retries = 5;
    let mut delay = std::time::Duration::from_millis(15);
    let mut last_err = None;

    for i in 0..max_retries {
        match fs::rename(tmp_path, target_path) {
            Ok(_) => return Ok(()),
            Err(e) => {
                let is_transient = {
                    #[cfg(windows)]
                    {
                        matches!(e.raw_os_error(), Some(32) | Some(5))
                    }
                    #[cfg(not(windows))]
                    {
                        matches!(
                            e.kind(),
                            std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::WouldBlock
                        )
                    }
                };

                last_err = Some(e);

                if !is_transient || i == max_retries - 1 {
                    break;
                }
                std::thread::sleep(delay);
                delay *= 2;
            }
        }
    }

    Err(last_err.unwrap_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::Other, "safe_replace failed with unknown error")
    }))
}

pub fn write_file_safely(primary_path: &Path, content: &str) -> Result<(), DatabaseError> {
    if let Some(parent) = primary_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let file_stem = primary_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data");
    let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let tmp_name = format!("{}.{}_{}.tmp", file_stem, std::process::id(), nanos);
    let tmp_path = primary_path.with_file_name(tmp_name);

    // 1. Write content to unique temporary file and flush buffers
    let write_res = (|| -> Result<(), std::io::Error> {
        let mut file = fs::File::create(&tmp_path)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(DatabaseError::Io(e));
    }

    // 2. Preserve known-good previous version as .bak
    // NEVER overwrite a valid backup with corrupted or empty data
    let bak_path = primary_path.with_extension("json.bak");
    if primary_path.exists() {
        if let Ok(existing_content) = fs::read_to_string(primary_path) {
            if !existing_content.trim().is_empty()
                && serde_json::from_str::<serde::de::IgnoredAny>(&existing_content).is_ok()
            {
                let _ = fs::copy(primary_path, &bak_path);
            }
        }
    }

    // 3. Atomically replace primary file with temporary file
    if let Err(e) = safe_replace(&tmp_path, primary_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(DatabaseError::Io(e));
    }

    Ok(())
}

impl DatabaseService {
    pub fn new() -> Self {
        let exe_portable_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.join("GameHubData")));

        let appdata_dir = dirs::data_dir().map(|d| d.join("GameHub"));

        let data_dir = if let Some(ref portable) = exe_portable_dir {
            if portable.exists() {
                portable.clone()
            } else if let Some(ref appdata) = appdata_dir {
                if appdata.exists() {
                    appdata.clone()
                } else {
                    let exe_str = portable.to_string_lossy().to_lowercase();
                    let is_system_or_build = exe_str.contains("\\program files")
                        || exe_str.contains("\\windows\\")
                        || exe_str.contains("\\target\\");
                    if !is_system_or_build && fs::create_dir_all(portable).is_ok() {
                        portable.clone()
                    } else {
                        appdata.clone()
                    }
                }
            } else {
                portable.clone()
            }
        } else if let Some(appdata) = appdata_dir {
            appdata
        } else {
            PathBuf::from("data")
        };

        Self::new_with_dir(data_dir)
    }

    pub fn new_with_dir(data_dir: PathBuf) -> Self {
        let covers_dir = data_dir.join("covers");
        let games_file = data_dir.join("games.json");
        let settings_file = data_dir.join("settings.json");

        let _ = fs::create_dir_all(&data_dir);
        let _ = fs::create_dir_all(&covers_dir);

        let initial_games = Self::load_games_from_disk(&data_dir, &games_file);
        let initial_settings = Self::load_settings_from_disk(&data_dir, &settings_file);

        Self {
            data_dir,
            covers_dir,
            games_file,
            settings_file,
            games: RwLock::new(initial_games),
            settings: RwLock::new(initial_settings),
        }
    }

    pub fn data_dir(&self) -> PathBuf {
        self.data_dir.clone()
    }

    pub fn covers_dir(&self) -> PathBuf {
        self.covers_dir.clone()
    }

    fn load_games_from_disk(data_dir: &Path, games_file: &Path) -> Vec<Game> {
        // 1. Try primary games file
        if games_file.exists() {
            if let Ok(content) = fs::read_to_string(games_file) {
                if let Ok(games) = serde_json::from_str::<Vec<Game>>(&content) {
                    return games;
                }
                eprintln!("[Database] Primary games.json is invalid or corrupted. Attempting recovery...");
            }
        }

        // 2. Try .bak file
        let bak_path = games_file.with_extension("json.bak");
        if bak_path.exists() {
            if let Ok(content) = fs::read_to_string(&bak_path) {
                if let Ok(games) = serde_json::from_str::<Vec<Game>>(&content) {
                    eprintln!(
                        "[Database] Recovered {} games from backup ({})",
                        games.len(),
                        bak_path.display()
                    );
                    if let Err(e) = write_file_safely(games_file, &content) {
                        eprintln!(
                            "[Database] Warning: Failed to restore recovered games to primary file: {}",
                            e
                        );
                    }
                    return games;
                }
            }
        }

        // 3. Try temporary files (.tmp) in data_dir
        if let Ok(entries) = fs::read_dir(data_dir) {
            let mut tmp_candidates: Vec<PathBuf> = entries
                .filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .map_or(false, |name| {
                            name.starts_with("games.json") && name.ends_with(".tmp")
                        })
                })
                .collect();

            tmp_candidates.sort_by(|a, b| {
                let m_a = fs::metadata(a).and_then(|m| m.modified()).ok();
                let m_b = fs::metadata(b).and_then(|m| m.modified()).ok();
                m_b.cmp(&m_a)
            });

            for candidate in tmp_candidates {
                if let Ok(content) = fs::read_to_string(&candidate) {
                    if let Ok(games) = serde_json::from_str::<Vec<Game>>(&content) {
                        eprintln!(
                            "[Database] Recovered {} games from temporary file ({})",
                            games.len(),
                            candidate.display()
                        );
                        if let Err(e) = write_file_safely(games_file, &content) {
                            eprintln!(
                                "[Database] Warning: Failed to restore recovered games from tmp to primary file: {}",
                                e
                            );
                        }
                        let _ = fs::remove_file(&candidate);
                        return games;
                    }
                }
            }
        }

        if games_file.exists() {
            eprintln!(
                "[Database] games.json is corrupted and no valid backup was found; starting with empty library."
            );
        }
        Vec::new()
    }

    fn load_settings_from_disk(data_dir: &Path, settings_file: &Path) -> AppSettings {
        // 1. Try primary settings file
        if settings_file.exists() {
            if let Ok(content) = fs::read_to_string(settings_file) {
                if let Ok(settings) = serde_json::from_str::<AppSettings>(&content) {
                    return settings;
                }
                eprintln!("[Database] Primary settings.json is invalid or corrupted. Attempting recovery...");
            }
        }

        // 2. Try .bak file
        let bak_path = settings_file.with_extension("json.bak");
        if bak_path.exists() {
            if let Ok(content) = fs::read_to_string(&bak_path) {
                if let Ok(settings) = serde_json::from_str::<AppSettings>(&content) {
                    eprintln!(
                        "[Database] Recovered settings from backup ({})",
                        bak_path.display()
                    );
                    if let Err(e) = write_file_safely(settings_file, &content) {
                        eprintln!(
                            "[Database] Warning: Failed to restore recovered settings to primary file: {}",
                            e
                        );
                    }
                    return settings;
                }
            }
        }

        // 3. Try temporary files (.tmp) in data_dir
        if let Ok(entries) = fs::read_dir(data_dir) {
            let mut tmp_candidates: Vec<PathBuf> = entries
                .filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .map_or(false, |name| {
                            name.starts_with("settings.json") && name.ends_with(".tmp")
                        })
                })
                .collect();

            tmp_candidates.sort_by(|a, b| {
                let m_a = fs::metadata(a).and_then(|m| m.modified()).ok();
                let m_b = fs::metadata(b).and_then(|m| m.modified()).ok();
                m_b.cmp(&m_a)
            });

            for candidate in tmp_candidates {
                if let Ok(content) = fs::read_to_string(&candidate) {
                    if let Ok(settings) = serde_json::from_str::<AppSettings>(&content) {
                        eprintln!(
                            "[Database] Recovered settings from temporary file ({})",
                            candidate.display()
                        );
                        if let Err(e) = write_file_safely(settings_file, &content) {
                            eprintln!(
                                "[Database] Warning: Failed to restore recovered settings from tmp to primary file: {}",
                                e
                            );
                        }
                        let _ = fs::remove_file(&candidate);
                        return settings;
                    }
                }
            }
        }

        if settings_file.exists() {
            eprintln!(
                "[Database] settings.json is corrupted and no valid backup was found; using defaults."
            );
        }
        AppSettings::default()
    }

    fn save_games_to_disk(&self, games: &[Game]) -> Result<(), DatabaseError> {
        let json = serde_json::to_string_pretty(games)?;
        write_file_safely(&self.games_file, &json)
    }

    fn save_settings_to_disk(&self, settings: &AppSettings) -> Result<(), DatabaseError> {
        let json = serde_json::to_string_pretty(settings)?;
        write_file_safely(&self.settings_file, &json)
    }

    pub fn get_games(&self) -> Vec<Game> {
        self.games.read().unwrap().clone()
    }

    pub fn get_game(&self, id: &str) -> Option<Game> {
        self.games
            .read()
            .unwrap()
            .iter()
            .find(|g| g.id == id)
            .cloned()
    }

    pub fn add_game(&self, game: Game) -> Result<Game, DatabaseError> {
        let mut list = self
            .games
            .write()
            .map_err(|e| DatabaseError::LockError(e.to_string()))?;
        let mut candidate = list.clone();
        candidate.push(game.clone());

        // 1. Persist candidate state to disk before modifying in-memory state
        self.save_games_to_disk(&candidate)?;

        // 2. Commit to in-memory state only upon successful persistence
        *list = candidate;
        Ok(game)
    }

    pub fn update_game(&self, id: &str, updates: serde_json::Value) -> Result<Game, DatabaseError> {
        let mut list = self
            .games
            .write()
            .map_err(|e| DatabaseError::LockError(e.to_string()))?;
        let pos = list
            .iter()
            .position(|g| g.id == id)
            .ok_or_else(|| DatabaseError::NotFound(format!("Game with id '{}' not found", id)))?;

        let current = &list[pos];
        let mut current_val = serde_json::to_value(current)?;

        if let (Some(c_obj), Some(u_obj)) = (current_val.as_object_mut(), updates.as_object()) {
            for (k, v) in u_obj {
                c_obj.insert(k.clone(), v.clone());
            }
        }

        let updated_game = serde_json::from_value::<Game>(current_val)?;
        let mut candidate = list.clone();
        candidate[pos] = updated_game.clone();

        // 1. Persist candidate state to disk before modifying in-memory state
        self.save_games_to_disk(&candidate)?;

        // 2. Commit to in-memory state only upon successful persistence
        *list = candidate;
        Ok(updated_game)
    }

    pub fn delete_game(&self, id: &str) -> Result<bool, DatabaseError> {
        let mut list = self
            .games
            .write()
            .map_err(|e| DatabaseError::LockError(e.to_string()))?;
        let initial_len = list.len();
        let mut candidate = list.clone();
        candidate.retain(|g| g.id != id);

        if candidate.len() == initial_len {
            return Ok(false);
        }

        // 1. Persist candidate state to disk before modifying in-memory state
        self.save_games_to_disk(&candidate)?;

        // 2. Commit to in-memory state only upon successful persistence
        *list = candidate;
        Ok(true)
    }

    pub fn toggle_favorite(&self, id: &str) -> Result<Game, DatabaseError> {
        let mut list = self
            .games
            .write()
            .map_err(|e| DatabaseError::LockError(e.to_string()))?;
        let pos = list
            .iter()
            .position(|g| g.id == id)
            .ok_or_else(|| DatabaseError::NotFound(format!("Game with id '{}' not found", id)))?;

        let mut candidate = list.clone();
        candidate[pos].favorite = !candidate[pos].favorite;
        let updated = candidate[pos].clone();

        // 1. Persist candidate state to disk before modifying in-memory state
        self.save_games_to_disk(&candidate)?;

        // 2. Commit to in-memory state only upon successful persistence
        *list = candidate;
        Ok(updated)
    }

    pub fn get_settings(&self) -> AppSettings {
        self.settings.read().unwrap().clone()
    }

    pub fn update_settings(&self, updates: serde_json::Value) -> Result<AppSettings, DatabaseError> {
        let mut current = self
            .settings
            .write()
            .map_err(|e| DatabaseError::LockError(e.to_string()))?;
        let mut current_val = serde_json::to_value(&*current)?;

        if let (Some(c_obj), Some(u_obj)) = (current_val.as_object_mut(), updates.as_object()) {
            for (k, v) in u_obj {
                c_obj.insert(k.clone(), v.clone());
            }
        }

        let new_settings = serde_json::from_value::<AppSettings>(current_val)?;

        // 1. Persist candidate state to disk before modifying in-memory state
        self.save_settings_to_disk(&new_settings)?;

        // 2. Commit to in-memory state only upon successful persistence
        *current = new_settings.clone();
        Ok(new_settings)
    }
}
