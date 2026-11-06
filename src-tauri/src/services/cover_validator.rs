use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, PartialEq, Eq)]
pub enum CoverValidationError {
    BadRequest(&'static str),
    Forbidden(&'static str),
    NotFound(&'static str),
    #[allow(dead_code)]
    InternalError(&'static str),
}

impl std::fmt::Display for CoverValidationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadRequest(msg) => write!(f, "Bad Request: {}", msg),
            Self::Forbidden(msg) => write!(f, "Forbidden: {}", msg),
            Self::NotFound(msg) => write!(f, "Not Found: {}", msg),
            Self::InternalError(msg) => write!(f, "Internal Error: {}", msg),
        }
    }
}

impl std::error::Error for CoverValidationError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedCover {
    pub canonical_path: PathBuf,
    pub mime_type: &'static str,
}

/// Validates game IDs strictly.
/// Rejects empty IDs, IDs longer than 128 characters, or IDs with characters other than
/// ASCII alphanumeric, underscores, and hyphens.
/// Prevents path traversal, lossy collisions, and unwanted filesystem mappings.
pub fn is_valid_game_id(id: &str) -> bool {
    if id.is_empty() || id.len() > 128 {
        return false;
    }
    id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Resolves MIME type from file extension.
pub fn resolve_mime_type(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("jpg")
        .to_lowercase();

    match ext.as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        _ => "image/jpeg",
    }
}

/// Production validator for custom cover URI scheme requests (`gamehub-cover://`).
///
/// Ensures:
/// 1. Safe percent-decoding; rejects malformed sequences and double-encoding.
/// 2. Control chars, null bytes, UNC prefixes, drive letters, and relative traversals are rejected.
/// 3. Request targets strictly a single flat filename component.
/// 4. Directory escapes, missing files, and directory requests return appropriate errors.
/// 5. Symlinks and junctions are canonicalized and verified to reside strictly within `covers_dir`.
/// 6. Only regular files can be served.
pub fn validate_and_resolve_cover(
    raw_uri_path: &str,
    covers_dir: &Path,
) -> Result<ValidatedCover, CoverValidationError> {
    // 1. Decode percent-encoding safely (reject malformed encodings)
    let decoded = match urlencoding::decode(raw_uri_path) {
        Ok(d) => d.into_owned(),
        Err(_) => {
            return Err(CoverValidationError::BadRequest("Invalid URL encoding"));
        }
    };

    // 2. Reject null bytes, double encoding (residual '%'), or control characters
    if decoded.contains('\0') || decoded.contains('%') || decoded.chars().any(|c| c.is_control()) {
        return Err(CoverValidationError::BadRequest(
            "Invalid characters in request path",
        ));
    }

    // 3. Normalize separators to forward slashes and trim leading slashes
    let normalized = decoded.replace('\\', "/");
    let mut subpath = normalized.trim_start_matches('/');

    // Strip optional leading "covers/" prefix if present
    if let Some(stripped) = subpath.strip_prefix("covers/") {
        subpath = stripped;
    } else if subpath == "covers" {
        subpath = "";
    }

    // Reject empty path (directory request)
    if subpath.trim().is_empty() {
        return Err(CoverValidationError::NotFound("Image Not Found"));
    }

    // 4. Reject drive letters, UNC paths, root indicators, or traversal sequences
    if subpath.contains(':') || subpath.starts_with('/') || subpath.starts_with('\\') {
        return Err(CoverValidationError::Forbidden(
            "Access Denied: Invalid path",
        ));
    }

    let path_obj = Path::new(subpath);

    // Ensure strictly one path component (flat filename only, no subdirectories or traversal)
    let mut components = path_obj.components();
    let single_component = match (components.next(), components.next()) {
        (Some(Component::Normal(name)), None) => name,
        _ => {
            return Err(CoverValidationError::Forbidden(
                "Access Denied: Invalid path component",
            ));
        }
    };

    // 5. Canonicalize the designated covers directory
    let canonical_covers = match fs::canonicalize(covers_dir) {
        Ok(p) => p,
        Err(_) => {
            return Err(CoverValidationError::NotFound(
                "Covers directory not available",
            ));
        }
    };

    // 6. Resolve requested file path and canonicalize (resolving all symlinks/junctions)
    let candidate_path = canonical_covers.join(single_component);
    let canonical_file = match fs::canonicalize(&candidate_path) {
        Ok(p) => p,
        Err(_) => {
            return Err(CoverValidationError::NotFound("Image Not Found"));
        }
    };

    // 7. Strict boundary check: file must be strictly inside canonical_covers
    if !canonical_file.starts_with(&canonical_covers) || canonical_file == canonical_covers {
        return Err(CoverValidationError::Forbidden(
            "Access Denied: Path escapes covers directory",
        ));
    }

    // 8. Verify target is a regular file
    let meta = match fs::metadata(&canonical_file) {
        Ok(m) => m,
        Err(_) => {
            return Err(CoverValidationError::NotFound("Image Not Found"));
        }
    };

    if !meta.is_file() {
        return Err(CoverValidationError::Forbidden(
            "Access Denied: Target is not a file",
        ));
    }

    // 9. Determine MIME type
    let mime = resolve_mime_type(&canonical_file);

    Ok(ValidatedCover {
        canonical_path: canonical_file,
        mime_type: mime,
    })
}
