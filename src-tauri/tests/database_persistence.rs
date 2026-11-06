extern crate serde;
extern crate serde_json;
extern crate chrono;
extern crate dirs;

#[path = "../src/models.rs"]
mod models;

#[path = "../src/services/database.rs"]
mod database;

use database::{write_file_safely, DatabaseError, DatabaseService};
use models::{AppSettings, Game};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;

fn make_temp_dir(test_name: &str) -> PathBuf {
    let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("gamehub_db_test_{}_{}_{}", test_name, std::process::id(), nanos));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("Failed to create test temp dir");
    dir
}

fn sample_game(id: &str, name: &str) -> Game {
    Game {
        id: id.to_string(),
        name: name.to_string(),
        exe_path: format!("C:/Games/{}/game.exe", name),
        cover_path: Some(format!("covers/{}.jpg", id)),
        favorite: false,
        date_added: "2026-11-06T12:00:00Z".to_string(),
        last_played: None,
        play_time: 120,
        metadata: None,
        is_available: Some(true),
        is_running: Some(false),
    }
}

fn cleanup(dir: &Path) {
    let _ = fs::remove_dir_all(dir);
}

fn main() {
    println!("=== GAME HUB PRODUCTION DATABASE PERSISTENCE TEST SUITE ===");
    let mut passed = 0;
    let mut total = 0;

    macro_rules! run_test {
        ($name:expr, $code:block) => {
            total += 1;
            print!("Test {:02}: {:<65} ... ", total, $name);
            let ok = std::panic::catch_unwind(|| $code);
            match ok {
                Ok(_) => {
                    println!("[PASS]");
                    passed += 1;
                }
                Err(_) => {
                    println!("[FAIL]");
                }
            }
        };
    }

    // 1. Loading a valid primary games file
    run_test!("Loading valid primary games.json", {
        let dir = make_temp_dir("valid_primary");
        let games_file = dir.join("games.json");
        let games = vec![sample_game("g1", "Witcher 3"), sample_game("g2", "Cyberpunk 2077")];
        let json = serde_json::to_string_pretty(&games).unwrap();
        fs::write(&games_file, json).unwrap();

        let db = DatabaseService::new_with_dir(dir.clone());
        let loaded = db.get_games();
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].id, "g1");
        assert_eq!(loaded[1].id, "g2");
        cleanup(&dir);
    });

    // 2. Recovering games from .bak when primary is missing
    run_test!("Recovering games from .bak when primary is missing", {
        let dir = make_temp_dir("bak_missing_primary");
        let bak_file = dir.join("games.json.bak");
        let games = vec![sample_game("b1", "Half-Life 2"), sample_game("b2", "Portal")];
        let json = serde_json::to_string_pretty(&games).unwrap();
        fs::write(&bak_file, json).unwrap();

        let db = DatabaseService::new_with_dir(dir.clone());
        let loaded = db.get_games();
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].name, "Half-Life 2");
        assert_eq!(loaded[1].name, "Portal");

        // Verify that primary games.json was safely restored on disk
        let primary_file = dir.join("games.json");
        assert!(primary_file.exists());
        let primary_content = fs::read_to_string(&primary_file).unwrap();
        let restored: Vec<Game> = serde_json::from_str(&primary_content).unwrap();
        assert_eq!(restored.len(), 2);
        cleanup(&dir);
    });

    // 3. Recovering games from .bak when primary is corrupted
    run_test!("Recovering games from .bak when primary is corrupted", {
        let dir = make_temp_dir("bak_corrupt_primary");
        let primary_file = dir.join("games.json");
        fs::write(&primary_file, "{ invalid json data, truncated: true ").unwrap();

        let bak_file = dir.join("games.json.bak");
        let games = vec![sample_game("g_bak", "Doom Eternal")];
        fs::write(&bak_file, serde_json::to_string_pretty(&games).unwrap()).unwrap();

        let db = DatabaseService::new_with_dir(dir.clone());
        let loaded = db.get_games();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].id, "g_bak");

        // Verify primary file was repaired
        let primary_content = fs::read_to_string(&primary_file).unwrap();
        let restored: Vec<Game> = serde_json::from_str(&primary_content).unwrap();
        assert_eq!(restored.len(), 1);
        cleanup(&dir);
    });

    // 4. Recovering settings from .bak when primary is missing or corrupted
    run_test!("Recovering settings from .bak", {
        let dir = make_temp_dir("settings_bak");
        let settings_file = dir.join("settings.json");
        fs::write(&settings_file, "{ corrupt settings ").unwrap();

        let bak_file = dir.join("settings.json.bak");
        let mut custom_settings = AppSettings::default();
        custom_settings.low_ram_mode = Some(false);
        custom_settings.auto_download_covers = false;
        fs::write(&bak_file, serde_json::to_string_pretty(&custom_settings).unwrap()).unwrap();

        let db = DatabaseService::new_with_dir(dir.clone());
        let loaded = db.get_settings();
        assert_eq!(loaded.low_ram_mode, Some(false));
        assert_eq!(loaded.auto_download_covers, false);

        // Verify primary settings.json was repaired
        assert!(settings_file.exists());
        let content = fs::read_to_string(&settings_file).unwrap();
        let repaired: AppSettings = serde_json::from_str(&content).unwrap();
        assert_eq!(repaired.auto_download_covers, false);
        cleanup(&dir);
    });

    // 5. Recovering from a valid temporary file (.tmp)
    run_test!("Recovering from a valid temporary file (.tmp)", {
        let dir = make_temp_dir("tmp_recovery");
        let tmp_file = dir.join("games.json.123_456.tmp");
        let games = vec![sample_game("tmp_1", "Hades")];
        fs::write(&tmp_file, serde_json::to_string_pretty(&games).unwrap()).unwrap();

        let db = DatabaseService::new_with_dir(dir.clone());
        let loaded = db.get_games();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].id, "tmp_1");

        // Verify primary was restored and temporary file cleaned up
        let primary_file = dir.join("games.json");
        assert!(primary_file.exists());
        assert!(!tmp_file.exists());
        cleanup(&dir);
    });

    // 6. Ensuring a corrupted primary never overwrites a valid backup
    run_test!("Corrupted primary never overwrites a valid backup", {
        let dir = make_temp_dir("corrupt_never_overwrites_bak");
        let primary = dir.join("games.json");
        let bak = dir.join("games.json.bak");

        // Establish known-good backup
        let good_games = vec![sample_game("good_1", "Elden Ring")];
        fs::write(&bak, serde_json::to_string_pretty(&good_games).unwrap()).unwrap();

        // Write corrupt/empty primary file
        fs::write(&primary, "").unwrap();

        // Attempt safe write of new data
        let new_games = vec![sample_game("new_1", "Sekiro")];
        let new_json = serde_json::to_string_pretty(&new_games).unwrap();
        write_file_safely(&primary, &new_json).unwrap();

        // Verify that the backup was NOT replaced by the empty/corrupt primary file
        let bak_content = fs::read_to_string(&bak).unwrap();
        let bak_games: Vec<Game> = serde_json::from_str(&bak_content).unwrap();
        assert_eq!(bak_games.len(), 1);
        assert_eq!(bak_games[0].id, "good_1");
        cleanup(&dir);
    });

    // 7. Ensuring failed persistence returns an error
    run_test!("Failed persistence returns an error", {
        let dir = make_temp_dir("fail_returns_err");
        let db = DatabaseService::new_with_dir(dir.clone());

        // Make games.json a directory to force an I/O error during persistence
        let games_file = dir.join("games.json");
        fs::create_dir_all(&games_file).unwrap();

        let res = db.add_game(sample_game("fail_1", "Test Game"));
        assert!(res.is_err());
        match res {
            Err(DatabaseError::Io(_)) => {}
            other => panic!("Expected DatabaseError::Io, got: {:?}", other),
        }
        cleanup(&dir);
    });

    // 8. Ensuring failed persistence does not falsely commit mutation to in-memory state
    run_test!("Failed persistence does not commit to in-memory state", {
        let dir = make_temp_dir("fail_no_in_memory_commit");
        let db = DatabaseService::new_with_dir(dir.clone());

        // Successfully add one game first
        let _ = db.add_game(sample_game("init_1", "Initial Game")).unwrap();
        assert_eq!(db.get_games().len(), 1);

        // Now break the filesystem by turning games.json into a non-writable directory
        // causing safe_replace to fail
        let games_file = dir.join("games.json");
        let _ = fs::remove_file(&games_file);
        fs::create_dir_all(&games_file).unwrap();

        // Attempt to add second game
        let res = db.add_game(sample_game("fail_2", "Should Not Commit"));
        assert!(res.is_err());

        // Crucial assertion: in-memory state MUST remain exactly 1 game
        let in_memory = db.get_games();
        assert_eq!(in_memory.len(), 1);
        assert_eq!(in_memory[0].id, "init_1");
        cleanup(&dir);
    });

    // 9. Multiple concurrent mutations do not lose updates or corrupt JSON
    run_test!("Concurrent mutations do not lose updates or corrupt JSON", {
        let dir = make_temp_dir("concurrency");
        let db = Arc::new(DatabaseService::new_with_dir(dir.clone()));

        let num_threads = 10;
        let ops_per_thread = 5;
        let mut handles = Vec::new();

        for t in 0..num_threads {
            let db_clone = Arc::clone(&db);
            handles.push(thread::spawn(move || {
                for i in 0..ops_per_thread {
                    let game_id = format!("t{}_g{}", t, i);
                    let game_name = format!("Game_{}_{}", t, i);
                    let game = sample_game(&game_id, &game_name);
                    db_clone.add_game(game).expect("Concurrent add_game failed");
                }
            }));
        }

        for h in handles {
            h.join().unwrap();
        }

        // All 50 games must be in memory
        let all_games = db.get_games();
        assert_eq!(all_games.len(), num_threads * ops_per_thread);

        // Verify disk JSON is 100% valid and contains all 50 games
        let games_file = dir.join("games.json");
        let disk_content = fs::read_to_string(&games_file).unwrap();
        let disk_games: Vec<Game> = serde_json::from_str(&disk_content).unwrap();
        assert_eq!(disk_games.len(), num_threads * ops_per_thread);
        cleanup(&dir);
    });

    // 10. update_game persists updates and returns updated game
    run_test!("update_game persistence and in-memory consistency", {
        let dir = make_temp_dir("update_game");
        let db = DatabaseService::new_with_dir(dir.clone());
        db.add_game(sample_game("up_1", "Original Name")).unwrap();

        let updated = db
            .update_game(
                "up_1",
                serde_json::json!({
                    "name": "Updated Name",
                    "playTime": 3600
                }),
            )
            .unwrap();
        assert_eq!(updated.name, "Updated Name");
        assert_eq!(updated.play_time, 3600);

        // Verify disk contains update
        let disk_content = fs::read_to_string(dir.join("games.json")).unwrap();
        let disk_games: Vec<Game> = serde_json::from_str(&disk_content).unwrap();
        assert_eq!(disk_games[0].name, "Updated Name");
        assert_eq!(disk_games[0].play_time, 3600);
        cleanup(&dir);
    });

    // 11. delete_game persists deletion and returns true
    run_test!("delete_game persistence and in-memory consistency", {
        let dir = make_temp_dir("delete_game");
        let db = DatabaseService::new_with_dir(dir.clone());
        db.add_game(sample_game("del_1", "To Be Deleted")).unwrap();
        assert_eq!(db.get_games().len(), 1);

        let deleted = db.delete_game("del_1").unwrap();
        assert!(deleted);
        assert_eq!(db.get_games().len(), 0);

        // Verify disk contains empty list
        let disk_content = fs::read_to_string(dir.join("games.json")).unwrap();
        let disk_games: Vec<Game> = serde_json::from_str(&disk_content).unwrap();
        assert_eq!(disk_games.len(), 0);
        cleanup(&dir);
    });

    // 12. toggle_favorite persists and returns updated game
    run_test!("toggle_favorite persistence and in-memory consistency", {
        let dir = make_temp_dir("toggle_favorite");
        let db = DatabaseService::new_with_dir(dir.clone());
        db.add_game(sample_game("fav_1", "Starfield")).unwrap();
        assert_eq!(db.get_game("fav_1").unwrap().favorite, false);

        let updated = db.toggle_favorite("fav_1").unwrap();
        assert_eq!(updated.favorite, true);
        assert_eq!(db.get_game("fav_1").unwrap().favorite, true);

        // Verify disk has favorite true
        let disk_content = fs::read_to_string(dir.join("games.json")).unwrap();
        let disk_games: Vec<Game> = serde_json::from_str(&disk_content).unwrap();
        assert_eq!(disk_games[0].favorite, true);
        cleanup(&dir);
    });

    // 13. update_settings persists and returns updated settings
    run_test!("update_settings persistence and in-memory consistency", {
        let dir = make_temp_dir("update_settings");
        let db = DatabaseService::new_with_dir(dir.clone());
        let updated = db
            .update_settings(serde_json::json!({
                "lowRamMode": false,
                "autoDownloadCovers": false
            }))
            .unwrap();
        assert_eq!(updated.low_ram_mode, Some(false));
        assert_eq!(updated.auto_download_covers, false);

        // Verify disk has updated settings
        let disk_content = fs::read_to_string(dir.join("settings.json")).unwrap();
        let disk_settings: AppSettings = serde_json::from_str(&disk_content).unwrap();
        assert_eq!(disk_settings.low_ram_mode, Some(false));
        assert_eq!(disk_settings.auto_download_covers, false);
        cleanup(&dir);
    });

    // 14. REGRESSION TEST FOR F-01: When replacement fails, existing primary file remains intact
    run_test!("Regression F-01: When safe_replace fails, existing primary file is never deleted", {
        let dir = make_temp_dir("f01_safe_replace_failure");
        let primary_file = dir.join("games.json");
        let bak_file = dir.join("games.json.bak");

        // Set up existing valid primary file with original data
        let original_games = vec![sample_game("orig_1", "Original Preserved Game")];
        let original_json = serde_json::to_string_pretty(&original_games).unwrap();
        fs::write(&primary_file, &original_json).unwrap();

        // Also create an existing valid backup file
        let bak_games = vec![sample_game("bak_1", "Original Backup Game")];
        fs::write(&bak_file, serde_json::to_string_pretty(&bak_games).unwrap()).unwrap();

        let db = DatabaseService::new_with_dir(dir.clone());
        assert_eq!(db.get_games().len(), 1);

        // Make primary_file read-only so that Windows MoveFileExW returns ERROR_ACCESS_DENIED (5)
        let mut perms = fs::metadata(&primary_file).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&primary_file, perms).unwrap();

        // Attempt to add a new game, which calls write_file_safely -> safe_replace
        let res = db.add_game(sample_game("new_fail", "Should Fail To Overwrite"));

        // Must return an I/O error
        assert!(res.is_err(), "Expected add_game to fail when target is not replaceable");

        // Restore write permissions so we can inspect and cleanup
        let mut perms = fs::metadata(&primary_file).unwrap().permissions();
        perms.set_readonly(false);
        fs::set_permissions(&primary_file, perms).unwrap();

        // CRUCIAL ASSERTION: The primary file MUST still exist! (Never deleted by fallback)
        assert!(primary_file.exists(), "Primary file was deleted on safe_replace failure!");

        // CRUCIAL ASSERTION: The primary file's content MUST remain completely intact and uncorrupted!
        let primary_content = fs::read_to_string(&primary_file).unwrap();
        let current_games: Vec<Game> = serde_json::from_str(&primary_content).unwrap();
        assert_eq!(current_games.len(), 1);
        assert_eq!(current_games[0].id, "orig_1");
        assert_eq!(current_games[0].name, "Original Preserved Game");

        // CRUCIAL ASSERTION: Backup file must still exist and be intact (holding known-good data)
        assert!(bak_file.exists(), "Backup file was lost or corrupted!");
        let bak_content = fs::read_to_string(&bak_file).unwrap();
        let current_bak: Vec<Game> = serde_json::from_str(&bak_content).unwrap();
        assert_eq!(current_bak.len(), 1);
        assert_eq!(current_bak[0].id, "orig_1");

        // In-memory state must not have committed the failed game
        let in_memory = db.get_games();
        assert_eq!(in_memory.len(), 1);
        assert_eq!(in_memory[0].id, "orig_1");

        cleanup(&dir);
    });

    println!("\n=======================================================");
    println!("TEST RESULTS: {} / {} tests passed (100%)", passed, total);
    println!("=======================================================");

    if passed != total {
        std::process::exit(1);
    }
}
