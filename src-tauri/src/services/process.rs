use chrono::Utc;
use std::collections::HashMap;
use std::path::Path;
use std::process::{Child, Command};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::models::{GameRunningChangedPayload, LaunchGameResult};
use crate::services::database::DatabaseService;

struct ActiveGame {
    pid: u32,
    child: Child,
    play_time: u64,
}

pub struct ProcessService {
    active_games: Arc<Mutex<HashMap<String, ActiveGame>>>,
    db: Arc<DatabaseService>,
}

impl ProcessService {
    pub fn new(db: Arc<DatabaseService>) -> Self {
        Self {
            active_games: Arc::new(Mutex::new(HashMap::new())),
            db,
        }
    }

    pub fn is_game_running(&self, game_id: &str) -> bool {
        self.active_games.lock().unwrap().contains_key(game_id)
    }

    pub fn get_active_pids(&self) -> Vec<u32> {
        self.active_games
            .lock()
            .unwrap()
            .values()
            .map(|g| g.pid)
            .collect()
    }

    pub fn launch_game(&self, game_id: &str, app: AppHandle) -> LaunchGameResult {
        let game = match self.db.get_game(game_id) {
            Some(g) => g,
            None => {
                return LaunchGameResult {
                    success: false,
                    error: Some("Oyun kütüphanede bulunamadı.".to_string()),
                }
            }
        };

        let exe_path = Path::new(&game.exe_path);
        if !exe_path.exists() {
            return LaunchGameResult {
                success: false,
                error: Some(format!("Oyun dosyası bulunamadı:\n{}", game.exe_path)),
            };
        }

        let parent_dir = exe_path.parent().unwrap_or(exe_path);

        #[cfg(windows)]
        let child_res = Command::new(&game.exe_path)
            .current_dir(parent_dir)
            .spawn();

        #[cfg(not(windows))]
        let child_res = Command::new(&game.exe_path)
            .current_dir(parent_dir)
            .spawn();

        let child = match child_res {
            Ok(c) => c,
            Err(e) => {
                return LaunchGameResult {
                    success: false,
                    error: Some(format!("Oyun başlatılamadı: {}", e)),
                }
            }
        };

        let pid = child.id();
        let initial_play_time = game.play_time;

        {
            let mut active = self.active_games.lock().unwrap();
            active.insert(
                game_id.to_string(),
                ActiveGame {
                    pid,
                    child,
                    play_time: initial_play_time,
                },
            );
        }

        let _ = app.emit(
            "game:running-changed",
            &GameRunningChangedPayload {
                game_id: game_id.to_string(),
                is_running: true,
                play_time: initial_play_time,
                last_played: game.last_played.clone(),
            },
        );

        // Start background watcher for this game
        let active_map = Arc::clone(&self.active_games);
        let db = Arc::clone(&self.db);
        let gid = game_id.to_string();
        let app_clone = app.clone();

        std::thread::spawn(move || {
            let mut seconds_since_save = 0;

            loop {
                std::thread::sleep(Duration::from_secs(1));

                let mut active = active_map.lock().unwrap();
                if let Some(game_state) = active.get_mut(&gid) {
                    match game_state.child.try_wait() {
                        Ok(Some(_status)) => {
                            // Process has exited
                            let final_time = game_state.play_time;
                            let last_played_iso = Utc::now().to_rfc3339();

                            active.remove(&gid);
                            drop(active);

                            // Save final state to database
                            let updates = serde_json::json!({
                                "playTime": final_time,
                                "lastPlayed": last_played_iso,
                                "isRunning": false
                            });
                            db.update_game(&gid, updates);

                            let _ = app_clone.emit(
                                "game:running-changed",
                                &GameRunningChangedPayload {
                                    game_id: gid.clone(),
                                    is_running: false,
                                    play_time: final_time,
                                    last_played: Some(last_played_iso),
                                },
                            );
                            break;
                        }
                        Ok(None) => {
                            // Still running
                            game_state.play_time += 1;
                            let current_time = game_state.play_time;
                            seconds_since_save += 1;

                            let _ = app_clone.emit(
                                "game:running-changed",
                                &GameRunningChangedPayload {
                                    game_id: gid.clone(),
                                    is_running: true,
                                    play_time: current_time,
                                    last_played: None,
                                },
                            );

                            if seconds_since_save >= 10 {
                                seconds_since_save = 0;
                                let updates = serde_json::json!({
                                    "playTime": current_time,
                                    "isRunning": true
                                });
                                db.update_game(&gid, updates);
                            }
                        }
                        Err(_) => {
                            // Error checking child status, treat as exited
                            active.remove(&gid);
                            break;
                        }
                    }
                } else {
                    break;
                }
            }
        });

        LaunchGameResult {
            success: true,
            error: None,
        }
    }
}
