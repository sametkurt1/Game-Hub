use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub name: Option<String>,
    pub cover_url: Option<String>,
    pub developer: Option<String>,
    pub publisher: Option<String>,
    pub release_date: Option<String>,
    pub genres: Option<Vec<String>>,
    pub summary: Option<String>,
    pub steam_app_id: Option<u32>,
}

#[cfg(windows)]
mod winhttp_client {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr;
    use windows_sys::Win32::Foundation::FALSE;
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpCrackUrl, WinHttpOpen, WinHttpOpenRequest,
        WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse,
        WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts, URL_COMPONENTS,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
        WINHTTP_DECOMPRESSION_FLAG_DEFLATE, WINHTTP_DECOMPRESSION_FLAG_GZIP, WINHTTP_FLAG_SECURE,
        WINHTTP_OPTION_DECOMPRESSION, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    };

    const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024; // 16 MB safety ceiling
    const INTERNET_SCHEME_HTTPS: i32 = 2;

    struct WinHttpHandle(*mut c_void);

    impl WinHttpHandle {
        fn new(raw: *mut c_void) -> Option<Self> {
            if raw.is_null() {
                None
            } else {
                Some(Self(raw))
            }
        }
        fn raw(&self) -> *mut c_void {
            self.0
        }
    }

    impl Drop for WinHttpHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    WinHttpCloseHandle(self.0);
                }
                self.0 = ptr::null_mut();
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn open_session(timeout_ms: i32) -> Option<WinHttpHandle> {
        let agent = to_wide("Mozilla/5.0 (Windows NT 10.0; Win64; x64) GameHub/1.0");
        unsafe {
            let mut h = WinHttpOpen(
                agent.as_ptr(),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                ptr::null(),
                ptr::null(),
                0,
            );
            if h.is_null() {
                h = WinHttpOpen(
                    agent.as_ptr(),
                    WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                    ptr::null(),
                    ptr::null(),
                    0,
                );
            }
            let session = WinHttpHandle::new(h)?;
            let _ = WinHttpSetTimeouts(
                session.raw(),
                timeout_ms,
                timeout_ms,
                timeout_ms,
                timeout_ms,
            );
            let decompress: u32 =
                WINHTTP_DECOMPRESSION_FLAG_GZIP | WINHTTP_DECOMPRESSION_FLAG_DEFLATE;
            let _ = WinHttpSetOption(
                session.raw(),
                WINHTTP_OPTION_DECOMPRESSION,
                &decompress as *const u32 as *const c_void,
                size_of::<u32>() as u32,
            );
            Some(session)
        }
    }

    fn parse_url(url: &str) -> Option<(Vec<u16>, u16, Vec<u16>, bool)> {
        let wide_url = to_wide(url);
        let mut host_buf = vec![0u16; 512];
        let mut path_buf = vec![0u16; 2048];
        let mut extra_buf = vec![0u16; 2048];

        unsafe {
            let mut comps: URL_COMPONENTS = std::mem::zeroed();
            comps.dwStructSize = size_of::<URL_COMPONENTS>() as u32;
            comps.lpszHostName = host_buf.as_mut_ptr();
            comps.dwHostNameLength = host_buf.len() as u32;
            comps.lpszUrlPath = path_buf.as_mut_ptr();
            comps.dwUrlPathLength = path_buf.len() as u32;
            comps.lpszExtraInfo = extra_buf.as_mut_ptr();
            comps.dwExtraInfoLength = extra_buf.len() as u32;

            // dwUrlLength excludes null terminator
            if WinHttpCrackUrl(wide_url.as_ptr(), (wide_url.len() - 1) as u32, 0, &mut comps)
                == FALSE
            {
                return None;
            }

            let host_len = comps.dwHostNameLength as usize;
            let path_len = comps.dwUrlPathLength as usize;
            let extra_len = comps.dwExtraInfoLength as usize;

            if host_len == 0 {
                return None;
            }

            let mut host = Vec::with_capacity(host_len + 1);
            host.extend_from_slice(&host_buf[..host_len]);
            host.push(0);

            let mut object_path = Vec::with_capacity(path_len + extra_len + 2);
            if path_len == 0 {
                object_path.push(b'/' as u16);
            } else {
                object_path.extend_from_slice(&path_buf[..path_len]);
            }
            if extra_len > 0 {
                object_path.extend_from_slice(&extra_buf[..extra_len]);
            }
            object_path.push(0);

            let is_https = comps.nScheme == INTERNET_SCHEME_HTTPS;
            let port = if comps.nPort != 0 {
                comps.nPort
            } else if is_https {
                443
            } else {
                80
            };

            Some((host, port, object_path, is_https))
        }
    }

    pub fn request_bytes(method: &str, url: &str, timeout_ms: i32, read_body: bool) -> Option<Vec<u8>> {
        let (host, port, object_path, is_https) = parse_url(url)?;
        let session = open_session(timeout_ms)?;
        let verb = to_wide(method);

        unsafe {
            let conn = WinHttpHandle::new(WinHttpConnect(session.raw(), host.as_ptr(), port, 0))?;
            let flags = if is_https { WINHTTP_FLAG_SECURE } else { 0 };
            let req = WinHttpHandle::new(WinHttpOpenRequest(
                conn.raw(),
                verb.as_ptr(),
                object_path.as_ptr(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                flags,
            ))?;

            if WinHttpSendRequest(req.raw(), ptr::null(), 0, ptr::null(), 0, 0, 0) == FALSE {
                return None;
            }
            if WinHttpReceiveResponse(req.raw(), ptr::null_mut()) == FALSE {
                return None;
            }

            let mut status_code: u32 = 0;
            let mut status_size: u32 = size_of::<u32>() as u32;
            if WinHttpQueryHeaders(
                req.raw(),
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                ptr::null(),
                &mut status_code as *mut u32 as *mut c_void,
                &mut status_size,
                ptr::null_mut(),
            ) == FALSE
            {
                return None;
            }

            if !(200..300).contains(&status_code) {
                return None;
            }

            if !read_body {
                return Some(Vec::new());
            }

            let mut body: Vec<u8> = Vec::new();
            let mut chunk = [0u8; 16384];
            loop {
                let mut avail: u32 = 0;
                if WinHttpQueryDataAvailable(req.raw(), &mut avail) == FALSE {
                    break;
                }
                if avail == 0 {
                    break;
                }

                let mut remaining = avail as usize;
                while remaining > 0 {
                    let to_read = remaining.min(chunk.len());
                    let mut read_now: u32 = 0;
                    if WinHttpReadData(
                        req.raw(),
                        chunk.as_mut_ptr() as *mut c_void,
                        to_read as u32,
                        &mut read_now,
                    ) == FALSE
                        || read_now == 0
                    {
                        return Some(body);
                    }
                    let n = read_now as usize;
                    if body.len().saturating_add(n) > MAX_RESPONSE_BYTES {
                        return None;
                    }
                    body.extend_from_slice(&chunk[..n]);
                    remaining = remaining.saturating_sub(n);
                }
            }

            Some(body)
        }
    }

    pub fn http_get_bytes(url: &str, timeout_ms: i32) -> Option<Vec<u8>> {
        request_bytes("GET", url, timeout_ms, true)
    }

    pub fn http_head_ok(url: &str, timeout_ms: i32) -> bool {
        request_bytes("HEAD", url, timeout_ms, false).is_some()
    }
}

#[cfg(not(windows))]
mod winhttp_client {
    pub fn http_get_bytes(_url: &str, _timeout_ms: i32) -> Option<Vec<u8>> {
        None
    }

    pub fn http_head_ok(_url: &str, _timeout_ms: i32) -> bool {
        false
    }
}

pub struct MetadataService {
    covers_dir: PathBuf,
}

impl MetadataService {
    pub fn new(covers_dir: PathBuf) -> Self {
        Self { covers_dir }
    }

    fn search_game_metadata_blocking(query: &str) -> Option<SearchResult> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return None;
        }

        let mut app_id: Option<u32> = None;
        let mut matched_name = trimmed.to_string();
        let mut tiny_image: Option<String> = None;
        let mut logo_image: Option<String> = None;

        // 1. Steam Storefront search
        let store_url = format!(
            "https://store.steampowered.com/api/storesearch/?term={}&l=turkish&cc=tr",
            urlencoding::encode(trimmed)
        );

        if let Some(bytes) = winhttp_client::http_get_bytes(&store_url, 8000) {
            #[derive(Deserialize)]
            struct StoreSearchItem {
                id: u32,
                name: Option<String>,
                tiny_image: Option<String>,
            }
            #[derive(Deserialize)]
            struct StoreSearchResp {
                items: Option<Vec<StoreSearchItem>>,
            }

            if let Ok(data) = serde_json::from_slice::<StoreSearchResp>(&bytes) {
                if let Some(items) = data.items {
                    if let Some(first) = items.into_iter().next() {
                        app_id = Some(first.id);
                        if let Some(n) = first.name {
                            matched_name = n;
                        }
                        tiny_image = first.tiny_image;
                    }
                }
            }
        }

        // 2. Steam Community search fallback
        if app_id.is_none() {
            let comm_url = format!(
                "https://steamcommunity.com/actions/SearchApps/{}",
                urlencoding::encode(trimmed)
            );

            if let Some(bytes) = winhttp_client::http_get_bytes(&comm_url, 8000) {
                #[derive(Deserialize)]
                struct CommItem {
                    appid: String,
                    name: Option<String>,
                    logo: Option<String>,
                }

                if let Ok(items) = serde_json::from_slice::<Vec<CommItem>>(&bytes) {
                    if let Some(first) = items.into_iter().next() {
                        if let Ok(parsed_id) = first.appid.parse::<u32>() {
                            app_id = Some(parsed_id);
                            if let Some(n) = first.name {
                                matched_name = n;
                            }
                            logo_image = first.logo;
                        }
                    }
                }
            }
        }

        let app_id = app_id?;

        // 3. Steam App Details
        let mut developer: Option<String> = None;
        let mut publisher: Option<String> = None;
        let mut release_date: Option<String> = None;
        let mut genres: Vec<String> = Vec::new();
        let mut summary: Option<String> = None;
        let mut header_image: Option<String> = None;
        let mut capsule_image: Option<String> = None;

        let details_url = format!(
            "https://store.steampowered.com/api/appdetails?appids={}&l=turkish",
            app_id
        );

        if let Some(bytes) = winhttp_client::http_get_bytes(&details_url, 8000) {
            if let Ok(json_map) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                if let Some(app_obj) = json_map.get(&app_id.to_string()) {
                    if app_obj.get("success").and_then(|v| v.as_bool()) == Some(true) {
                        if let Some(data) = app_obj.get("data") {
                            developer = data
                                .get("developers")
                                .and_then(|v| v.as_array())
                                .and_then(|arr| arr.first())
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());

                            publisher = data
                                .get("publishers")
                                .and_then(|v| v.as_array())
                                .and_then(|arr| arr.first())
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());

                            release_date = data
                                .get("release_date")
                                .and_then(|v| v.get("date"))
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());

                            if let Some(genres_arr) = data.get("genres").and_then(|v| v.as_array()) {
                                genres = genres_arr
                                    .iter()
                                    .filter_map(|g| g.get("description").and_then(|d| d.as_str()))
                                    .map(|s| s.to_string())
                                    .collect();
                            }

                            summary = data
                                .get("short_description")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());

                            header_image = data
                                .get("header_image")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());

                            capsule_image = data
                                .get("capsule_image")
                                .or_else(|| data.get("capsule_imagev5"))
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());
                        }
                    }
                }
            }
        }

        // 4. Candidate cover URLs checked in parallel while preserving priority order.
        // Prefer standard 600x900 over 2x (1200x1800) to cut decoded cover RAM & disk usage by 4x
        // while staying razor-sharp on desktop game cards.
        let candidates = vec![
            format!(
                "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900.jpg",
                app_id
            ),
            format!(
                "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900_2x.jpg",
                app_id
            ),
            format!(
                "https://cdn.cloudflare.steamstatic.com/steam/apps/{}/library_600x900.jpg",
                app_id
            ),
            header_image.unwrap_or_default(),
            format!(
                "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/header.jpg",
                app_id
            ),
            capsule_image.unwrap_or_default(),
            format!(
                "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/capsule_616x353.jpg",
                app_id
            ),
            logo_image.unwrap_or_default(),
            tiny_image.unwrap_or_default(),
        ];

        let valid_candidates: Vec<String> =
            candidates.into_iter().filter(|u| !u.is_empty()).collect();

        let resolved_cover = std::thread::scope(|scope| {
            let handles: Vec<_> = valid_candidates
                .iter()
                .map(|url| {
                    scope.spawn(move || {
                        if winhttp_client::http_head_ok(url, 2500) {
                            Some(url.as_str())
                        } else {
                            None
                        }
                    })
                })
                .collect();

            handles
                .into_iter()
                .filter_map(|h| h.join().ok().flatten())
                .next()
                .map(|s| s.to_string())
        });

        Some(SearchResult {
            name: Some(matched_name),
            cover_url: resolved_cover,
            developer,
            publisher,
            release_date,
            genres: if genres.is_empty() {
                None
            } else {
                Some(genres)
            },
            summary,
            steam_app_id: Some(app_id),
        })
    }

    pub async fn search_game_metadata(&self, query: &str) -> Option<SearchResult> {
        let q = query.to_string();
        tokio::task::spawn_blocking(move || Self::search_game_metadata_blocking(&q))
            .await
            .ok()
            .flatten()
    }

    pub async fn download_cover(&self, game_id: &str, image_url: &str) -> Option<String> {
        if !crate::services::cover_validator::is_valid_game_id(game_id) {
            return None;
        }

        let gid = game_id.to_string();
        let url = image_url.to_string();
        let covers_dir = self.covers_dir.clone();

        tokio::task::spawn_blocking(move || {
            let bytes = winhttp_client::http_get_bytes(&url, 8000)?;
            if bytes.is_empty() {
                return None;
            }

            let _ = fs::create_dir_all(&covers_dir);
            let file_name = format!("{}.jpg", gid);
            let dest = covers_dir.join(&file_name);
            fs::write(&dest, &bytes).ok()?;

            Some(format!("covers/{}", file_name))
        })
        .await
        .ok()
        .flatten()
    }

    pub fn copy_custom_cover(&self, game_id: &str, source_path: &Path) -> Option<String> {
        if !crate::services::cover_validator::is_valid_game_id(game_id) {
            return None;
        }

        let actual_source = if source_path.exists() {
            source_path.to_path_buf()
        } else if let Some(file_name) = source_path.file_name() {
            let in_covers = self.covers_dir.join(file_name);
            if in_covers.exists() {
                in_covers
            } else {
                return None;
            }
        } else {
            return None;
        };

        if !actual_source.is_file() {
            return None;
        }

        let ext = actual_source
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("jpg")
            .to_lowercase();

        let allowed_exts = ["jpg", "jpeg", "png", "webp", "gif", "ico", "avif"];
        if !allowed_exts.contains(&ext.as_str()) {
            return None;
        }

        let _ = fs::create_dir_all(&self.covers_dir);
        let file_name = format!("{}.{}", game_id, ext);
        let dest = self.covers_dir.join(&file_name);

        let is_same_file = actual_source == dest
            || match (fs::canonicalize(&actual_source), fs::canonicalize(&dest)) {
                (Ok(s), Ok(d)) => s == d,
                _ => false,
            };

        if !is_same_file {
            fs::copy(&actual_source, &dest).ok()?;
        }

        Some(format!("covers/{}", file_name))
    }

    /// Removes a local cover file inside `covers_dir` if present (prevents orphaned cover disk bloat).
    pub fn remove_local_cover(&self, cover_path: &str) {
        if let Ok(validated) =
            crate::services::cover_validator::validate_and_resolve_cover(cover_path, &self.covers_dir)
        {
            let _ = fs::remove_file(validated.canonical_path);
        }
    }
}
