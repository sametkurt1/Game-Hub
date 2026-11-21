use chrono::Utc;
use std::collections::HashMap;
use std::path::Path;
use std::process::{Child, Command};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::models::{GameRunningChangedPayload, LaunchGameResult};
use crate::services::database::DatabaseService;

#[cfg(windows)]
use crate::services::win_util::win_impl::{AutoHandle, GameJobTracker};

struct ActiveGame {
    pid: u32,
    child: Option<Child>,
    #[cfg(windows)]
    job_tracker: Option<GameJobTracker>,
    #[cfg(windows)]
    elevated_handle: Option<AutoHandle>,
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
            .filter(|&p| p > 0)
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
        let (pid, child_opt, elevated_opt, job_tracker) = {
            match Command::new(&game.exe_path).current_dir(parent_dir).spawn() {
                Ok(child) => {
                    let pid = child.id();
                    let tracker = GameJobTracker::create();
                    let assigned = if let Some(ref trk) = tracker {
                        use std::os::windows::io::AsRawHandle;
                        let raw_h = child.as_raw_handle() as windows_sys::Win32::Foundation::HANDLE;
                        trk.assign_process(raw_h)
                    } else {
                        false
                    };

                    let job_tracker = if assigned {
                        tracker
                    } else {
                        if tracker.is_some() {
                            eprintln!("[GameHub] Job Object assignment failed for PID {}: falling back to child process tracking.", pid);
                        }
                        None
                    };

                    (pid, Some(child), None, job_tracker)
                }
                Err(ref e) if e.raw_os_error() == Some(740) => {
                    // Windows Error 740: ERROR_ELEVATION_REQUIRED. Fallback to ShellExecuteExW with "runas"
                    match unsafe { crate::services::win_util::win_impl::launch_elevated(exe_path, parent_dir) } {
                        Ok(auto_h) => {
                            let pid = unsafe { windows_sys::Win32::System::Threading::GetProcessId(auto_h.handle()) };
                            let tracker = GameJobTracker::create();
                            let assigned = if let Some(ref trk) = tracker {
                                trk.assign_process(auto_h.handle())
                            } else {
                                false
                            };

                            let job_tracker = if assigned {
                                tracker
                            } else {
                                eprintln!("[GameHub] Job Object tracking degraded across UAC boundary for PID {}: monitoring via elevated process handle.", pid);
                                None
                            };

                            (pid, None, Some(auto_h), job_tracker)
                        }
                        Err(elev_err) => {
                            return LaunchGameResult {
                                success: false,
                                error: Some(format!("Oyun yönetici yetkisi gerektiriyor ve başlatılamadı: {}", elev_err)),
                            };
                        }
                    }
                }
                Err(e) => {
                    return LaunchGameResult {
                        success: false,
                        error: Some(format!("Oyun başlatılamadı: {}", e)),
                    };
                }
            }
        };

        #[cfg(not(windows))]
        let (pid, child_opt) = {
            match Command::new(&game.exe_path).current_dir(parent_dir).spawn() {
                Ok(child) => (child.id(), Some(child)),
                Err(e) => {
                    return LaunchGameResult {
                        success: false,
                        error: Some(format!("Oyun başlatılamadı: {}", e)),
                    };
                }
            }
        };

        let initial_play_time = game.play_time;

        {
            let mut active = self.active_games.lock().unwrap();
            active.insert(
                game_id.to_string(),
                ActiveGame {
                    pid,
                    child: child_opt,
                    #[cfg(windows)]
                    job_tracker,
                    #[cfg(windows)]
                    elevated_handle: elevated_opt,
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

        // Start lightweight background watcher for this game process tree (128 KB stack)
        let active_map = Arc::clone(&self.active_games);
        let db = Arc::clone(&self.db);
        let gid = game_id.to_string();
        let app_clone = app.clone();

        let _ = std::thread::Builder::new()
            .name("game-watcher".into())
            .stack_size(128 * 1024)
            .spawn(move || {
                let mut seconds_since_emit = 0u32;
                let mut seconds_since_disk_save = 0u32;

                loop {
                    std::thread::sleep(Duration::from_secs(1));

                    let mut active = active_map.lock().unwrap();
                    if let Some(game_state) = active.get_mut(&gid) {
                        #[cfg(windows)]
                        let is_still_running = {
                            // Check if any tracked component (Job Object tree, direct child, or elevated handle) is still alive
                            let job_alive = game_state
                                .job_tracker
                                .as_ref()
                                .map_or(false, |trk| trk.active_process_count() > 0);

                            let child_alive = game_state
                                .child
                                .as_mut()
                                .map_or(false, |c| matches!(c.try_wait(), Ok(None)));

                            let elev_alive = game_state.elevated_handle.as_ref().map_or(false, |elev| {
                                use windows_sys::Win32::System::Threading::WaitForSingleObject;
                                const WAIT_TIMEOUT: u32 = 0x00000102;
                                unsafe { WaitForSingleObject(elev.handle(), 0) == WAIT_TIMEOUT }
                            });

                            job_alive || child_alive || elev_alive
                        };

                        #[cfg(not(windows))]
                        let is_still_running = match game_state.child.as_mut().map(|c| c.try_wait()) {
                            Some(Ok(None)) => true,
                            _ => false,
                        };

                        if !is_still_running {
                            // Process tree has exited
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
                            if let Err(e) = db.update_game(&gid, updates) {
                                eprintln!("[Process] Failed to save final game playtime to database: {}", e);
                            }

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
                        } else {
                            // Still running
                            game_state.play_time += 1;
                            let current_time = game_state.play_time;
                            seconds_since_emit += 1;
                            seconds_since_disk_save += 1;

                            // Persist to disk every 60s (instead of 10s) to minimize SSD writes & JSON churn
                            if seconds_since_disk_save >= 60 {
                                seconds_since_disk_save = 0;
                                drop(active);
                                let updates = serde_json::json!({
                                    "playTime": current_time,
                                    "isRunning": true
                                });
                                if let Err(e) = db.update_game(&gid, updates) {
                                    eprintln!("[Process] Failed to save periodic game playtime to database: {}", e);
                                }
                            } else {
                                drop(active);
                            }

                            // Emit UI playtime update every 10s only when WebView is active/visible
                            if seconds_since_emit >= 10 {
                                seconds_since_emit = 0;
                                if !crate::services::memory::is_webview_suspended() {
                                    let _ = app_clone.emit(
                                        "game:running-changed",
                                        &GameRunningChangedPayload {
                                            game_id: gid.clone(),
                                            is_running: true,
                                            play_time: current_time,
                                            last_played: None,
                                        },
                                    );
                                }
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
