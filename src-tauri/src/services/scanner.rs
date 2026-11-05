use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PeSubsystem {
    Gui,
    Console,
    Other(u16),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PeInspectionResult {
    Valid(PeSubsystem),
    Malformed,    // Definitively not a PE binary, wrong signature, bad bounds, or is a DLL
    Inaccessible, // File open/read failed due to OS lock, permission denied, or concurrent access
}

/// Lightweight PE Header inspection to detect subsystem without heavy external dependencies.
fn inspect_pe_header(path: &Path) -> PeInspectionResult {
    let mut file = match fs::File::open(path) {
        Ok(f) => f,
        Err(_) => return PeInspectionResult::Inaccessible,
    };

    let mut buffer = [0u8; 512];
    let bytes_read = match file.read(&mut buffer) {
        Ok(n) => n,
        Err(_) => return PeInspectionResult::Inaccessible,
    };

    if bytes_read < 0x40 {
        return PeInspectionResult::Malformed;
    }

    // Check MZ DOS signature
    if buffer[0] != b'M' || buffer[1] != b'Z' {
        return PeInspectionResult::Malformed;
    }

    // Offset 0x3C contains e_lfanew (pointer to PE header)
    let e_lfanew_raw = u32::from_le_bytes([buffer[0x3C], buffer[0x3D], buffer[0x3E], buffer[0x3F]]);
    let e_lfanew = e_lfanew_raw as usize;
    // Bounds check: must be past DOS header (0x40) and within reasonable binary limit (1 MB)
    if e_lfanew < 0x40 || e_lfanew > 0x100000 {
        return PeInspectionResult::Malformed;
    }

    if file.seek(SeekFrom::Start(e_lfanew as u64)).is_err() {
        return PeInspectionResult::Malformed;
    }

    let mut pe_header = [0u8; 128];
    if file.read_exact(&mut pe_header).is_err() {
        return PeInspectionResult::Malformed;
    }

    // Check 'PE\0\0'
    if pe_header[0] != b'P' || pe_header[1] != b'E' || pe_header[2] != 0 || pe_header[3] != 0 {
        return PeInspectionResult::Malformed;
    }

    // Skip DLLs if characteristics flag IMAGE_FILE_DLL (0x2000) is set
    let characteristics = u16::from_le_bytes([pe_header[22], pe_header[23]]);
    if characteristics & 0x2000 != 0 {
        return PeInspectionResult::Malformed;
    }

    let optional_header_magic = u16::from_le_bytes([pe_header[24], pe_header[25]]);
    let subsystem_offset = match optional_header_magic {
        0x10B => 24 + 68, // PE32
        0x20B => 24 + 68, // PE32+ (64-bit)
        _ => return PeInspectionResult::Malformed,
    };

    if subsystem_offset + 2 <= pe_header.len() {
        let subsystem = u16::from_le_bytes([pe_header[subsystem_offset], pe_header[subsystem_offset + 1]]);
        let sub = match subsystem {
            2 => PeSubsystem::Gui,     // IMAGE_SUBSYSTEM_WINDOWS_GUI
            3 => PeSubsystem::Console, // IMAGE_SUBSYSTEM_WINDOWS_CUI
            other => PeSubsystem::Other(other),
        };
        PeInspectionResult::Valid(sub)
    } else {
        PeInspectionResult::Malformed
    }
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
    pe_result: PeInspectionResult,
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
                if rel_str.contains("engine/extras") || rel_str.contains("engine/binaries/thirdparty") {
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
        let parent_dir = path.parent().unwrap_or(folder_path).to_path_buf();
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();

        // 1. Cache sibling entry during the initial traversal (no redundant fs::read_dir!)
        dir_entries_cache
            .entry(parent_dir.clone())
            .or_default()
            .push(file_name.clone());

        if path.is_file() {
            if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
                if ext.eq_ignore_ascii_case("exe") {
                    let file_name_lower = file_name.to_lowercase();

                    if !is_ignored_exe(&file_name_lower) {
                        let size_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                        let rel_path = path
                            .strip_prefix(folder_path)
                            .unwrap_or(path)
                            .to_string_lossy()
                            .to_string();

                        // 2. Validate PE Header
                        let pe_result = inspect_pe_header(path);

                        raw_candidates.push(RawCandidate {
                            full_path: path.to_path_buf(),
                            rel_path,
                            file_name,
                            size_bytes,
                            depth: entry.depth(),
                            dir: parent_dir,
                            pe_result,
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

    // 5. PE Subsystem consideration:
    // Bonus for GUI subsystem.
    // Do NOT automatically reject console subsystem (some legitimate games like Roguelikes/Dwarf Fortress use console),
    // but penalize tiny console binaries that are likely CLI helper scripts.
    // Distinguish malformed/DLL files from files that are locked/inaccessible due to running anti-cheat/OS locks.
    match item.pe_result {
        PeInspectionResult::Valid(PeSubsystem::Gui) => {
            score += 30;
        }
        PeInspectionResult::Valid(PeSubsystem::Console) => {
            if size_mb < 2.0 {
                score -= 20;
            }
        }
        PeInspectionResult::Valid(PeSubsystem::Other(_)) => {
            score -= 10;
        }
        PeInspectionResult::Inaccessible => {
            // File could not be opened/read (e.g. locked by running process, permission restriction).
            // Do NOT apply penalty to avoid false negatives for protected/active games.
        }
        PeInspectionResult::Malformed => {
            // Definitively corrupt, wrong DOS/PE magic, out-of-bounds header, or is a DLL
            score -= 100;
        }
    }

    score
}
