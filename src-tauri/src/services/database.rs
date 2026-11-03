use std::fs;
use std::path::PathBuf;
use std::sync::RwLock;

use crate::models::{AppSettings, Game};

pub struct DatabaseService {
    data_dir: PathBuf,
    covers_dir: PathBuf,
    games_file: PathBuf,
    settings_file: PathBuf,
    games: RwLock<Vec<Game>>,
    settings: RwLock<AppSettings>,
}

impl DatabaseService {
    pub fn new() -> Self {
        let data_dir = if let Some(app_data) = dirs::data_dir() {
            app_data.join("GameHub")
        } else {
            PathBuf::from("data")
        };

        let covers_dir = data_dir.join("covers");
        let games_file = data_dir.join("games.json");
        let settings_file = data_dir.join("settings.json");

        let _ = fs::create_dir_all(&data_dir);
        let _ = fs::create_dir_all(&covers_dir);

        let initial_games = Self::load_games_from_disk(&games_file);
        let initial_settings = Self::load_settings_from_disk(&settings_file);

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

    fn load_games_from_disk(path: &PathBuf) -> Vec<Game> {
        if !path.exists() {
            return Vec::new();
        }

        if let Ok(content) = fs::read_to_string(path) {
            if let Ok(games) = serde_json::from_str::<Vec<Game>>(&content) {
                return games;
            }
        }

        // Try fallback to .bak
        let bak = path.with_extension("json.bak");
        if bak.exists() {
            if let Ok(content) = fs::read_to_string(&bak) {
                if let Ok(games) = serde_json::from_str::<Vec<Game>>(&content) {
                    return games;
                }
            }
        }

        Vec::new()
    }

    fn load_settings_from_disk(path: &PathBuf) -> AppSettings {
        if path.exists() {
            if let Ok(content) = fs::read_to_string(path) {
                if let Ok(settings) = serde_json::from_str::<AppSettings>(&content) {
                    return settings;
                }
            }
        }
        AppSettings::default()
    }

    fn save_games_to_disk(&self, games: &[Game]) {
        if let Ok(json) = serde_json::to_string_pretty(games) {
            // Write to .tmp first, then rename for atomic persistence
            let tmp = self.games_file.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::copy(&self.games_file, self.games_file.with_extension("json.bak"));
                let _ = fs::rename(tmp, &self.games_file);
            }
        }
    }

    fn save_settings_to_disk(&self, settings: &AppSettings) {
        if let Ok(json) = serde_json::to_string_pretty(settings) {
            let tmp = self.settings_file.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(tmp, &self.settings_file);
            }
        }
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

    pub fn add_game(&self, game: Game) -> Game {
        let mut list = self.games.write().unwrap();
        list.push(game.clone());
        self.save_games_to_disk(&list);
        game
    }

    pub fn update_game(&self, id: &str, updates: serde_json::Value) -> Option<Game> {
        let mut list = self.games.write().unwrap();
        if let Some(pos) = list.iter().position(|g| g.id == id) {
            let current = &list[pos];
            let mut current_val = serde_json::to_value(current).ok()?;

            if let (Some(c_obj), Some(u_obj)) = (current_val.as_object_mut(), updates.as_object()) {
                for (k, v) in u_obj {
                    c_obj.insert(k.clone(), v.clone());
                }
            }

            if let Ok(updated_game) = serde_json::from_value::<Game>(current_val) {
                list[pos] = updated_game.clone();
                self.save_games_to_disk(&list);
                return Some(updated_game);
            }
        }
        None
    }

    pub fn delete_game(&self, id: &str) -> bool {
        let mut list = self.games.write().unwrap();
        let initial_len = list.len();
        list.retain(|g| g.id != id);
        if list.len() != initial_len {
            self.save_games_to_disk(&list);
            true
        } else {
            false
        }
    }

    pub fn toggle_favorite(&self, id: &str) -> Option<Game> {
        let mut list = self.games.write().unwrap();
        if let Some(pos) = list.iter().position(|g| g.id == id) {
            list[pos].favorite = !list[pos].favorite;
            let updated = list[pos].clone();
            self.save_games_to_disk(&list);
            return Some(updated);
        }
        None
    }

    pub fn get_settings(&self) -> AppSettings {
        self.settings.read().unwrap().clone()
    }

    pub fn update_settings(&self, updates: serde_json::Value) -> AppSettings {
        let mut current = self.settings.write().unwrap();
        let mut current_val = serde_json::to_value(&*current).unwrap_or_default();

        if let (Some(c_obj), Some(u_obj)) = (current_val.as_object_mut(), updates.as_object()) {
            for (k, v) in u_obj {
                c_obj.insert(k.clone(), v.clone());
            }
        }

        if let Ok(new_settings) = serde_json::from_value::<AppSettings>(current_val) {
            *current = new_settings;
            self.save_settings_to_disk(&current);
        }

        current.clone()
    }
}
