use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use crate::models::{ExeCandidate, ScanFolderResult};

const IGNORED_DIR_NAMES: &[&str] = &[
    "_commonredist",
    "_redist",
    "redist",
    "redistributable",
    "directx",
    "prerequisites",
    "support",
    "dotnet",
    "vcredist",
    "installers",
    "installer",
    "$recycle.bin",
    ".git",
    "node_modules",
    "crashreport",
    "crashreports",
    "easyanticheat",
    "battleye",
    "eac",
    "mono",
    "thirdparty",
];

const IGNORED_EXES: &[&str] = &[
    "dxwebsetup.exe",
    "oalinst.exe",
    "launcher_updater.exe",
    "resolution.exe",
    "autorun.exe",
    "quicksfv.exe",
];

fn is_ignored_exe(file_name_lower: &str) -> bool {
    if IGNORED_EXES.contains(&file_name_lower) {
        return true;
    }

    if file_name_lower.starts_with("unins")
        || file_name_lower.starts_with("uninstall")
        || file_name_lower.starts_with("setup")
        || file_name_lower.starts_with("installer")
        || file_name_lower.starts_with("install")
        || file_name_lower.starts_with("vcredist")
        || file_name_lower.starts_with("vc_redist")
        || file_name_lower.starts_with("dotnet")
        || file_name_lower.starts_with("unitycrashhandler")
        || file_name_lower.starts_with("crashreport")
        || file_name_lower.starts_with("crashsender")
        || file_name_lower.starts_with("crashpad_handler")
        || file_name_lower.starts_with("feedback")
        || file_name_lower.starts_with("easyanticheat")
        || file_name_lower.starts_with("battleye")
        || file_name_lower.starts_with("update")
        || file_name_lower.starts_with("patch")
        || file_name_lower.starts_with("patcher")
        || file_name_lower.starts_with("repair")
        || file_name_lower.starts_with("config")
        || file_name_lower.starts_with("7z")
        || file_name_lower.starts_with("unrar")
        || file_name_lower.starts_with("dedicatedserver")
        || file_name_lower.ends_with("server.exe")
    {
        return true;
    }

    false
}

fn format_file_size(bytes: u64) -> String {
    let mb = bytes as f64 / (1024.0 * 1024.0);
    if mb >= 1024.0 {
        format!("{:.2} GB", mb / 1024.0)
    } else if mb >= 1.0 {
        format!("{:.1} MB", mb)
    } else {
        format!("{} KB", bytes / 1024)
    }
}

pub fn clean_game_name(raw: &str) -> String {
    let mut cleaned = raw.to_string();

    // Strip common release group suffixes
    let repacks = [
        "-steamrip",
        "_steamrip",
        "steamrip.com",
        "steamrip",
        "fitgirl",
        "repack",
        "codex",
        "flt",
        "skidrow",
        "plaza",
        "goldberg",
    ];
    for r in &repacks {
        let lower = cleaned.to_lowercase();
        if let Some(pos) = lower.find(r) {
            cleaned.replace_range(pos..pos + r.len(), "");
        }
    }

    // Strip architecture/build suffixes
    let suffixes = [
        "-win64-shipping",
        "-wingdk-shipping",
        "win64",
        "win32",
        "x64",
        "x86",
        "shipping",
        "release",
        "directx",
        "dx11",
        "dx12",
        "launcher",
        "setup",
    ];
    for s in &suffixes {
        if cleaned.to_lowercase().ends_with(s) {
            let len = cleaned.len();
            cleaned.truncate(len - s.len());
        }
    }

    // Replace delimiters with spaces
    let mut result = String::new();
    let chars: Vec<char> = cleaned.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        if c == '_' || c == '.' || c == '-' {
            result.push(' ');
        } else if c.is_uppercase() && i > 0 && chars[i - 1].is_lowercase() {
            result.push(' ');
            result.push(c);
        } else if c.is_numeric() && i > 0 && chars[i - 1].is_alphabetic() {
            result.push(' ');
            result.push(c);
        } else {
            result.push(c);
        }
    }

    // Collapse spaces and capitalize
    let words: Vec<String> = result
        .split_whitespace()
        .map(|w| {
            let mut c = w.chars();
            match c.next() {
                None => String::new(),
                Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
            }
        })
        .collect();

    let final_name = words.join(" ");
    if final_name.is_empty() {
        "Bilinmeyen Oyun".to_string()
    } else {
        final_name
    }
}

pub fn guess_game_name_from_exe(exe_path: &Path) -> String {
    let file_stem = exe_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Oyun");

    let generic_names: HashSet<&str> = [
        "game", "main", "launcher", "start", "play", "shipping", "client", "engine", "app",
        "run", "boot", "loader", "bin", "binaries", "win64", "win32", "x64", "x86", "release",
    ]
    .iter()
    .cloned()
    .collect();

    if generic_names.contains(&file_stem.to_lowercase().as_str()) || file_stem.len() <= 2 {
        let mut cur = exe_path.parent();
        for _ in 0..4 {
            if let Some(dir) = cur {
                if let Some(folder_name) = dir.file_name().and_then(|s| s.to_str()) {
                    if !folder_name.contains(':')
                        && !folder_name.is_empty()
                        && !generic_names.contains(&folder_name.to_lowercase().as_str())
                    {
                        return clean_game_name(folder_name);
                    }
                }
                cur = dir.parent();
            } else {
                break;
            }
        }
    }

    clean_game_name(file_stem)
}

struct RawCandidate {
    full_path: PathBuf,
    rel_path: String,
    file_name: String,
    size_bytes: u64,
    depth: usize,
    dir: PathBuf,
}

pub fn scan_folder_for_game(folder_path: &Path) -> ScanFolderResult {
    let folder_str = folder_path.to_string_lossy().to_string();
    if !folder_path.exists() || !folder_path.is_dir() {
        return ScanFolderResult {
            folder_path: folder_str,
            suggested_name: String::new(),
            best_exe: None,
            candidates: Vec::new(),
        };
    }

    let root_folder_name = folder_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();

    let mut raw_candidates: Vec<RawCandidate> = Vec::new();
    let mut dir_entries_cache: HashMap<PathBuf, Vec<String>> = HashMap::new();

    let walker = WalkDir::new(folder_path)
        .max_depth(4)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if name.starts_with('.') {
                    return false;
                }
                for ignored in IGNORED_DIR_NAMES {
                    if name == *ignored {
                        return false;
                    }
                }
                let rel = entry.path().strip_prefix(folder_path).unwrap_or(entry.path());
                let rel_str = rel.to_string_lossy().to_lowercase().replace('\\', "/");
                if rel_str.contains("engine/extras") || rel_str.contains("engine/binaries/thirdparty")
                {
                    return false;
                }
            }
            true
        });

    let mut total_entries = 0;
    for entry in walker.filter_map(Result::ok) {
        total_entries += 1;
        if total_entries > 25_000 {
            break;
        }

        let path = entry.path();
        if path.is_file() {
            if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
                if ext.eq_ignore_ascii_case("exe") {
                    let file_name = path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_string();
                    let file_name_lower = file_name.to_lowercase();

                    if !is_ignored_exe(&file_name_lower) {
                        let size_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                        let rel_path = path
                            .strip_prefix(folder_path)
                            .unwrap_or(path)
                            .to_string_lossy()
                            .to_string();

                        let parent_dir = path.parent().unwrap_or(folder_path).to_path_buf();

                        // Cache sibling entries for scoring
                        dir_entries_cache.entry(parent_dir.clone()).or_insert_with(|| {
                            if let Ok(entries) = fs::read_dir(&parent_dir) {
                                entries
                                    .filter_map(|e| e.ok())
                                    .map(|e| e.file_name().to_string_lossy().to_string())
                                    .collect()
                            } else {
                                Vec::new()
                            }
                        });

                        raw_candidates.push(RawCandidate {
                            full_path: path.to_path_buf(),
                            rel_path,
                            file_name,
                            size_bytes,
                            depth: entry.depth(),
                            dir: parent_dir,
                        });
                    }
                }
            }
        }
    }

    // Score and rank candidates
    let mut candidates: Vec<ExeCandidate> = raw_candidates
        .into_iter()
        .map(|item| {
            let score = calculate_score(&item, &root_folder_name, &dir_entries_cache);
            ExeCandidate {
                file_path: item.full_path.to_string_lossy().to_string(),
                relative_path: item.rel_path,
                file_name: item.file_name,
                size_bytes: item.size_bytes,
                size_formatted: format_file_size(item.size_bytes),
                score,
            }
        })
        .collect();

    // Sort descending by score, then by file size
    candidates.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| b.size_bytes.cmp(&a.size_bytes))
    });

    let best_exe = candidates.first().cloned();

    let raw_title = if root_folder_name.is_empty()
        || root_folder_name.to_lowercase().contains("steamrip")
        || root_folder_name.len() < 3
    {
        best_exe
            .as_ref()
            .map(|b| b.file_name.trim_end_matches(".exe").to_string())
            .unwrap_or_else(|| root_folder_name.clone())
    } else {
        root_folder_name
    };

    let suggested_name = clean_game_name(&raw_title);

    ScanFolderResult {
        folder_path: folder_str,
        suggested_name,
        best_exe,
        candidates,
    }
}

fn calculate_score(
    item: &RawCandidate,
    root_folder_name: &str,
    dir_cache: &HashMap<PathBuf, Vec<String>>,
) -> i32 {
    let mut score = 10;
    let size_mb = item.size_bytes as f64 / (1024.0 * 1024.0);
    let lower_name = item.file_name.to_lowercase();
    let lower_rel = item.rel_path.to_lowercase().replace('\\', "/");

    // 1. File size heuristics
    if size_mb > 50.0 {
        score += 60;
    } else if size_mb > 20.0 {
        score += 45;
    } else if size_mb > 5.0 {
        score += 30;
    } else if size_mb > 1.0 {
        score += 15;
    } else if size_mb < 0.5 {
        score -= 30;
    }

    // 2. Directory structure heuristics
    if lower_rel.contains("binaries/win64") || lower_rel.contains("bin/x64") {
        score += 40;
    } else if item.depth == 1 {
        score += 25;
    } else if item.depth == 2 {
        score += 15;
    } else if item.depth > 3 {
        score -= 15;
    }

    // 3. Name heuristics
    if lower_name.ends_with("-win64-shipping.exe") || lower_name.ends_with("-wingdk-shipping.exe") {
        score += 60;
    }

    let clean_root: String = root_folder_name
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    let clean_exe: String = lower_name
        .trim_end_matches(".exe")
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();

    if !clean_exe.is_empty() && clean_root.contains(&clean_exe) {
        score += 50;
    }
    if !clean_exe.is_empty() && clean_root.starts_with(&clean_exe) {
        score += 25;
    }

    if lower_name.contains("launcher")
        || lower_name.contains("start")
        || lower_name.contains("play")
    {
        score += 15;
    }

    if lower_name.contains("benchmark")
        || lower_name.contains("editor")
        || lower_name.contains("tool")
        || lower_name.contains("debug")
        || lower_name.contains("test")
        || lower_name.contains("helper")
    {
        score -= 50;
    }

    // 4. Sibling indicators in same folder (Steam, Unity, Unreal)
    if let Some(siblings) = dir_cache.get(&item.dir) {
        for sib in siblings {
            let s_lower = sib.to_lowercase();
            if s_lower == "steam_api64.dll" || s_lower == "steam_api.dll" {
                score += 35;
            }
            if s_lower == "unityplayer.dll" {
                score += 30;
            }
            if s_lower.ends_with("_data") {
                score += 50;
            }
        }
    }

    score
}
