// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let t_start = std::time::Instant::now();
    #[cfg(debug_assertions)]
    eprintln!("[STARTUP-PROFILE] main() entry at t=0ms");
    game_hub_lib::run_with_start_time(t_start);
}
