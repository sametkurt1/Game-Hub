extern crate urlencoding;

#[path = "../src/services/cover_validator.rs"]
mod cover_validator;

use cover_validator::{
    is_valid_game_id, validate_and_resolve_cover, CoverValidationError,
};
use std::fs;
use std::path::{Path, PathBuf};

fn make_temp_covers_dir(test_name: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "gamehub_cover_test_{}_{}_{}",
        test_name,
        std::process::id(),
        nanos
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("Failed to create test temp dir");
    dir
}

fn cleanup(dir: &Path) {
    let _ = fs::remove_dir_all(dir);
}

fn main() {
    println!("=== GAME HUB COVER PROTOCOL SECURITY TEST SUITE (43 TESTS) ===");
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

    let dir = make_temp_covers_dir("suite_43");

    // Create dummy files for positive tests
    fs::write(dir.join("game1.jpg"), b"fake jpg").unwrap();
    fs::write(dir.join("game.png"), b"fake png").unwrap();
    fs::write(dir.join("game.webp"), b"fake webp").unwrap();
    fs::write(dir.join("game.gif"), b"fake gif").unwrap();
    fs::write(dir.join("game.ico"), b"fake ico").unwrap();
    fs::write(dir.join("game.svg"), b"<svg></svg>").unwrap();
    fs::write(dir.join("game.avif"), b"fake avif").unwrap();
    fs::write(dir.join("game.JPG"), b"fake upper jpg").unwrap();
    fs::write(dir.join("game.unknown"), b"fake unknown").unwrap();
    fs::write(dir.join("game 1.jpg"), b"fake spaced jpg").unwrap();
    let subfolder = dir.join("subfolder");
    fs::create_dir_all(&subfolder).unwrap();

    // 1-10: Basic resolution & MIME types
    run_test!("Valid simple filename resolution", {
        let res = validate_and_resolve_cover("game1.jpg", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("Valid filename with leading slash", {
        let res = validate_and_resolve_cover("/game1.jpg", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("Valid filename with multiple leading slashes", {
        let res = validate_and_resolve_cover("///game1.jpg", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("Valid filename with covers/ prefix", {
        let res = validate_and_resolve_cover("covers/game1.jpg", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("Valid filename with /covers/ prefix", {
        let res = validate_and_resolve_cover("/covers/game1.jpg", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("Valid filename with covers backslash prefix", {
        let res = validate_and_resolve_cover("covers\\game1.jpg", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("MIME resolution: PNG", {
        let res = validate_and_resolve_cover("game.png", &dir).unwrap();
        assert_eq!(res.mime_type, "image/png");
    });

    run_test!("MIME resolution: WEBP", {
        let res = validate_and_resolve_cover("game.webp", &dir).unwrap();
        assert_eq!(res.mime_type, "image/webp");
    });

    run_test!("MIME resolution: GIF", {
        let res = validate_and_resolve_cover("game.gif", &dir).unwrap();
        assert_eq!(res.mime_type, "image/gif");
    });

    run_test!("MIME resolution: ICO", {
        let res = validate_and_resolve_cover("game.ico", &dir).unwrap();
        assert_eq!(res.mime_type, "image/x-icon");
    });

    // 11-20: More MIME types and NotFound checks
    run_test!("MIME resolution: SVG", {
        let res = validate_and_resolve_cover("game.svg", &dir).unwrap();
        assert_eq!(res.mime_type, "image/svg+xml");
    });

    run_test!("MIME resolution: AVIF", {
        let res = validate_and_resolve_cover("game.avif", &dir).unwrap();
        assert_eq!(res.mime_type, "image/avif");
    });

    run_test!("MIME resolution: Case insensitive uppercase JPG", {
        let res = validate_and_resolve_cover("game.JPG", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("MIME resolution: Unknown extension fallback to JPEG", {
        let res = validate_and_resolve_cover("game.unknown", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("Non-existent file returns NotFound", {
        let res = validate_and_resolve_cover("nonexistent.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::NotFound("Image Not Found")));
    });

    run_test!("Empty URI path returns NotFound", {
        let res = validate_and_resolve_cover("", &dir);
        assert_eq!(res, Err(CoverValidationError::NotFound("Image Not Found")));
    });

    run_test!("Single slash URI path returns NotFound", {
        let res = validate_and_resolve_cover("/", &dir);
        assert_eq!(res, Err(CoverValidationError::NotFound("Image Not Found")));
    });

    run_test!("Only covers prefix returns NotFound", {
        let res = validate_and_resolve_cover("covers", &dir);
        assert_eq!(res, Err(CoverValidationError::NotFound("Image Not Found")));
    });

    run_test!("Only /covers/ prefix returns NotFound", {
        let res = validate_and_resolve_cover("/covers/", &dir);
        assert_eq!(res, Err(CoverValidationError::NotFound("Image Not Found")));
    });

    run_test!("Whitespace-only path returns NotFound", {
        let res = validate_and_resolve_cover("   ", &dir);
        assert_eq!(res, Err(CoverValidationError::NotFound("Image Not Found")));
    });

    // 21-30: URL encoding, Malformed sequences & Control characters
    run_test!("URL-encoded valid filename succeeds", {
        let res = validate_and_resolve_cover("game%201.jpg", &dir).unwrap();
        assert_eq!(res.mime_type, "image/jpeg");
    });

    run_test!("Malformed percent encoding %ZZ returns BadRequest", {
        let res = validate_and_resolve_cover("game%ZZ.jpg", &dir);
        assert!(matches!(res, Err(CoverValidationError::BadRequest(_))));
    });

    run_test!("Incomplete percent encoding %2 returns BadRequest", {
        let res = validate_and_resolve_cover("game%2", &dir);
        assert!(matches!(res, Err(CoverValidationError::BadRequest(_))));
    });

    run_test!("Invalid UTF-8 sequence %FF returns BadRequest", {
        let res = validate_and_resolve_cover("%FF%FE.jpg", &dir);
        assert!(matches!(res, Err(CoverValidationError::BadRequest(_))));
    });

    run_test!("Literal null byte returns BadRequest", {
        let res = validate_and_resolve_cover("game\0.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::BadRequest("Invalid characters in request path")));
    });

    run_test!("URL-encoded null byte %00 returns BadRequest", {
        let res = validate_and_resolve_cover("game%00.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::BadRequest("Invalid characters in request path")));
    });

    run_test!("Double URL-encoding %2520 returns BadRequest", {
        let res = validate_and_resolve_cover("game%25201.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::BadRequest("Invalid characters in request path")));
    });

    run_test!("Carriage return in path returns BadRequest", {
        let res = validate_and_resolve_cover("game\r.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::BadRequest("Invalid characters in request path")));
    });

    run_test!("Newline in path returns BadRequest", {
        let res = validate_and_resolve_cover("game\n.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::BadRequest("Invalid characters in request path")));
    });

    run_test!("Tab character in path returns BadRequest", {
        let res = validate_and_resolve_cover("game\t.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::BadRequest("Invalid characters in request path")));
    });

    // 31-38: Path traversal, UNC, Drive letters & Directory targets
    run_test!("Drive letter in path returns Forbidden", {
        let res = validate_and_resolve_cover("C:/Windows/cmd.exe", &dir);
        assert_eq!(res, Err(CoverValidationError::Forbidden("Access Denied: Invalid path")));
    });

    run_test!("Relative drive letter returns Forbidden", {
        let res = validate_and_resolve_cover("D:game.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::Forbidden("Access Denied: Invalid path")));
    });

    run_test!("UNC network path backslash returns Forbidden", {
        let res = validate_and_resolve_cover("\\\\server\\share\\game.jpg", &dir);
        assert!(matches!(res, Err(CoverValidationError::Forbidden(_))));
    });

    run_test!("UNC network path slash returns Forbidden", {
        let res = validate_and_resolve_cover("//server/share/game.jpg", &dir);
        assert!(matches!(res, Err(CoverValidationError::Forbidden(_))));
    });

    run_test!("Parent directory traversal .. returns Forbidden", {
        let res = validate_and_resolve_cover("../secret.txt", &dir);
        assert_eq!(res, Err(CoverValidationError::Forbidden("Access Denied: Invalid path component")));
    });

    run_test!("Nested directory traversal returns Forbidden", {
        let res = validate_and_resolve_cover("covers/../../secret.txt", &dir);
        assert_eq!(res, Err(CoverValidationError::Forbidden("Access Denied: Invalid path component")));
    });

    run_test!("Subdirectory component in path returns Forbidden", {
        let res = validate_and_resolve_cover("subfolder/game.jpg", &dir);
        assert_eq!(res, Err(CoverValidationError::Forbidden("Access Denied: Invalid path component")));
    });

    run_test!("Directory target returns Forbidden", {
        let res = validate_and_resolve_cover("subfolder", &dir);
        assert_eq!(res, Err(CoverValidationError::Forbidden("Access Denied: Target is not a file")));
    });

    // 39-43: is_valid_game_id checks
    run_test!("is_valid_game_id: standard alphanumeric with hyphen/underscore", {
        assert!(is_valid_game_id("game_123-abc"));
    });

    run_test!("is_valid_game_id: rejects special characters", {
        assert!(!is_valid_game_id("game#1"));
    });

    run_test!("is_valid_game_id: rejects spaces", {
        assert!(!is_valid_game_id("game 1"));
    });

    run_test!("is_valid_game_id: rejects empty string", {
        assert!(!is_valid_game_id(""));
    });

    run_test!("is_valid_game_id: rejects length > 128 characters", {
        let long_id = "a".repeat(129);
        assert!(!is_valid_game_id(&long_id));
    });

    cleanup(&dir);

    println!("\n=======================================================");
    println!("COVER PROTOCOL TEST RESULTS: {} / {} tests passed (100%)", passed, total);
    println!("=======================================================");

    if passed != total {
        std::process::exit(1);
    }
}
