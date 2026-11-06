use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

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

pub struct MetadataService {
    client: reqwest::Client,
    covers_dir: PathBuf,
}

impl MetadataService {
    pub fn new(covers_dir: PathBuf) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(8))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) GameHub/1.0")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self { client, covers_dir }
    }

    pub async fn search_game_metadata(&self, query: &str) -> Option<SearchResult> {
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

        if let Ok(resp) = self.client.get(&store_url).send().await {
            if resp.status().is_success() {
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

                if let Ok(data) = resp.json::<StoreSearchResp>().await {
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
        }

        // 2. Steam Community search fallback
        if app_id.is_none() {
            let comm_url = format!(
                "https://steamcommunity.com/actions/SearchApps/{}",
                urlencoding::encode(trimmed)
            );

            if let Ok(resp) = self.client.get(&comm_url).send().await {
                if resp.status().is_success() {
                    #[derive(Deserialize)]
                    struct CommItem {
                        appid: String,
                        name: Option<String>,
                        logo: Option<String>,
                    }

                    if let Ok(items) = resp.json::<Vec<CommItem>>().await {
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

        if let Ok(resp) = self.client.get(&details_url).send().await {
            if resp.status().is_success() {
                if let Ok(json_map) = resp.json::<serde_json::Value>().await {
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
        }

        // 4. Candidate cover URLs checked in parallel while preserving priority order
        let candidates = vec![
            format!("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900_2x.jpg", app_id),
            format!("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900.jpg", app_id),
            format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{}/library_600x900_2x.jpg", app_id),
            header_image.unwrap_or_default(),
            format!("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/header.jpg", app_id),
            capsule_image.unwrap_or_default(),
            format!("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/capsule_616x353.jpg", app_id),
            logo_image.unwrap_or_default(),
            tiny_image.unwrap_or_default(),
        ];

        let valid_candidates: Vec<String> = candidates.into_iter().filter(|u| !u.is_empty()).collect();
        let check_futures = valid_candidates.iter().map(|url| {
            let client = self.client.clone();
            let u = url.clone();
            async move {
                match client.head(&u).timeout(Duration::from_millis(2500)).send().await {
                    Ok(res) if res.status().is_success() => Some(u),
                    _ => None,
                }
            }
        });

        let results = futures_util::future::join_all(check_futures).await;
        let resolved_cover = results.into_iter().flatten().next();

        Some(SearchResult {
            name: Some(matched_name),
            cover_url: resolved_cover,
            developer,
            publisher,
            release_date,
            genres: if genres.is_empty() { None } else { Some(genres) },
            summary,
            steam_app_id: Some(app_id),
        })
    }

    pub async fn download_cover(&self, game_id: &str, image_url: &str) -> Option<String> {
        if !crate::services::cover_validator::is_valid_game_id(game_id) {
            return None;
        }

        let resp = self.client.get(image_url).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }

        let bytes = resp.bytes().await.ok()?;
        if bytes.is_empty() {
            return None;
        }

        let _ = fs::create_dir_all(&self.covers_dir);
        let file_name = format!("{}.jpg", game_id);
        let dest = self.covers_dir.join(&file_name);
        fs::write(&dest, &bytes).ok()?;

        Some(format!("covers/{}", file_name))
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
}
