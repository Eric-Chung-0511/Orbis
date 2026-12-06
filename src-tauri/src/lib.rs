use std::process::Command;
use std::time::Duration;

const GOOGLE_NEWS_RSS_PREFIX: &str = "https://news.google.com/rss";
const PHOTON_PREFIX: &str = "https://photon.komoot.io/";
const NOMINATIM_PREFIX: &str = "https://nominatim.openstreetmap.org/";
const ZH_WIKIPEDIA_SUMMARY_PREFIX: &str = "https://zh.wikipedia.org/api/rest_v1/page/summary/";
const EN_WIKIPEDIA_SUMMARY_PREFIX: &str = "https://en.wikipedia.org/api/rest_v1/page/summary/";
const JA_WIKIPEDIA_SUMMARY_PREFIX: &str = "https://ja.wikipedia.org/api/rest_v1/page/summary/";
const KO_WIKIPEDIA_SUMMARY_PREFIX: &str = "https://ko.wikipedia.org/api/rest_v1/page/summary/";
const OVERPASS_MIRROR_URLS: [&str; 3] = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const OPENSKY_PREFIX: &str = "https://opensky-network.org/api/";
const USGS_EQ_PREFIX: &str = "https://earthquake.usgs.gov/earthquakes/feed/";
const TELEGEOGRAPHY_PREFIX: &str = "https://www.submarinecablemap.com/api/v3/";
const ESRI_WAYBACK_CONFIG_EXACT_URL: &str =
    "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json";
const OPEN_METEO_FORECAST_PREFIX: &str = "https://api.open-meteo.com/v1/forecast";
const OSRM_ROUTE_PREFIX: &str = "https://router.project-osrm.org/route/v1/";
const OLLAMA_LOCAL_BASE_URL: &str = "http://localhost:11434";
const OLLAMA_ALLOWED_PATHS: [&str; 3] = ["/api/tags", "/api/show", "/api/chat"];
const MAX_URL_LENGTH: usize = 2048;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OsintHttpResponse {
    status: u16,
    body: String,
    retry_after_seconds: Option<u64>,
}

/// Strict SSRF allowlist guard for the Tauri RSS fetcher.
/// Ensures only canonical `https://news.google.com/rss...` URLs without
/// credentials, whitespace, control characters, or path traversal are permitted.
fn validate_google_news_rss_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LENGTH {
        return Err("RSS URL is empty or exceeds maximum length.".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || c == '@')
    {
        return Err(
            "RSS URL contains forbidden whitespace, control characters, or credentials."
                .to_string(),
        );
    }
    if !trimmed.starts_with(GOOGLE_NEWS_RSS_PREFIX) {
        return Err(format!(
            "URL blocked by SSRF allowlist: must start with '{GOOGLE_NEWS_RSS_PREFIX}'."
        ));
    }

    let after_prefix = &trimmed[GOOGLE_NEWS_RSS_PREFIX.len()..];
    if !after_prefix.is_empty()
        && !after_prefix.starts_with('/')
        && !after_prefix.starts_with('?')
    {
        return Err("URL blocked by SSRF allowlist: invalid path after /rss.".to_string());
    }

    let path_part = trimmed.split('?').next().unwrap_or(trimmed);
    if path_part.contains("..") {
        return Err("URL blocked by SSRF allowlist: path traversal is forbidden.".to_string());
    }

    Ok(trimmed.to_string())
}

/// Strict SSRF allowlist guard for the Tauri Geocoding proxy.
/// Permits ONLY canonical HTTPS requests to `photon.komoot.io` and
/// `nominatim.openstreetmap.org`.
fn validate_geocoding_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LENGTH {
        return Err("Geocoding URL is empty or exceeds maximum length.".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || c == '@')
    {
        return Err(
            "Geocoding URL contains forbidden whitespace, control characters, or credentials."
                .to_string(),
        );
    }
    if !trimmed.starts_with(PHOTON_PREFIX) && !trimmed.starts_with(NOMINATIM_PREFIX) {
        return Err(
            "URL blocked by geocoding SSRF allowlist: only photon.komoot.io and nominatim.openstreetmap.org are permitted."
                .to_string(),
        );
    }
    let path_part = trimmed.split('?').next().unwrap_or(trimmed);
    if path_part.contains("..") {
        return Err(
            "URL blocked by geocoding SSRF allowlist: path traversal is forbidden.".to_string(),
        );
    }

    Ok(trimmed.to_string())
}

/// Strict SSRF allowlist guard for best-effort Wikipedia landmark summaries.
/// Permits ONLY canonical HTTPS REST v1 summary endpoints on `zh.wikipedia.org`
/// and `en.wikipedia.org`.
fn validate_wikipedia_summary_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LENGTH {
        return Err("Wikipedia summary URL is empty or exceeds maximum length.".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || c == '@')
    {
        return Err(
            "Wikipedia summary URL contains forbidden whitespace, control characters, or credentials."
                .to_string(),
        );
    }
    if !trimmed.starts_with(ZH_WIKIPEDIA_SUMMARY_PREFIX)
        && !trimmed.starts_with(EN_WIKIPEDIA_SUMMARY_PREFIX)
        && !trimmed.starts_with(JA_WIKIPEDIA_SUMMARY_PREFIX)
        && !trimmed.starts_with(KO_WIKIPEDIA_SUMMARY_PREFIX)
    {
        return Err(
            "URL blocked by Wikipedia SSRF allowlist: only zh/en/ja/ko wikipedia.org /api/rest_v1/page/summary/ endpoints are permitted."
                .to_string(),
        );
    }
    let path_part = trimmed.split('?').next().unwrap_or(trimmed);
    if path_part.contains("..") {
        return Err(
            "URL blocked by Wikipedia SSRF allowlist: path traversal is forbidden.".to_string(),
        );
    }

    Ok(trimmed.to_string())
}

/// Strict SSRF allowlist guard for OpenStreetMap Overpass API nearby queries.
fn validate_overpass_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if !OVERPASS_MIRROR_URLS.contains(&trimmed) {
        return Err(
            "URL blocked by Overpass SSRF allowlist: endpoint is not an approved Overpass interpreter mirror."
                .to_string(),
        );
    }
    Ok(trimmed.to_string())
}

/// Strict SSRF allowlist guard for the Tauri Live OSINT / Wayback / Weather JSON fetcher.
/// Permits ONLY canonical HTTPS endpoints for OpenSky Network, USGS Earthquakes,
/// TeleGeography Submarine Cable Map v3, the exact Esri Wayback catalog URL,
/// and Open-Meteo v1 forecast queries.
fn validate_osint_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LENGTH {
        return Err("OSINT URL is empty or exceeds maximum length.".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || c == '@')
    {
        return Err(
            "OSINT URL contains forbidden whitespace, control characters, or credentials."
                .to_string(),
        );
    }

    if trimmed == ESRI_WAYBACK_CONFIG_EXACT_URL {
        return Ok(trimmed.to_string());
    }

    let is_open_meteo = trimmed.starts_with(OPEN_METEO_FORECAST_PREFIX) && {
        let rest = &trimmed[OPEN_METEO_FORECAST_PREFIX.len()..];
        rest.is_empty() || rest.starts_with('?')
    };

    let is_osrm_route = trimmed.starts_with(OSRM_ROUTE_PREFIX) && {
        let rest = &trimmed[OSRM_ROUTE_PREFIX.len()..];
        rest.starts_with("foot/") || rest.starts_with("bike/") || rest.starts_with("driving/")
    };

    if !is_open_meteo
        && !is_osrm_route
        && !trimmed.starts_with(OPENSKY_PREFIX)
        && !trimmed.starts_with(USGS_EQ_PREFIX)
        && !trimmed.starts_with(TELEGEOGRAPHY_PREFIX)
    {
        return Err(
            "URL blocked by OSINT SSRF allowlist: only opensky-network.org, earthquake.usgs.gov, submarinecablemap.com API v3, exact Esri Wayback config, api.open-meteo.com/v1/forecast, and router.project-osrm.org/route/v1/ are permitted."
                .to_string(),
        );
    }
    let path_part = trimmed.split('?').next().unwrap_or(trimmed);
    if path_part.contains("..") {
        return Err(
            "URL blocked by OSINT SSRF allowlist: path traversal is forbidden.".to_string(),
        );
    }

    Ok(trimmed.to_string())
}

/// Validates that an external link uses strict `https://` before handing it to
/// the operating system's default browser.
fn validate_external_https_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LENGTH {
        return Err("External URL is empty or exceeds maximum length.".to_string());
    }
    if !trimmed.starts_with("https://") {
        return Err("Only HTTPS external URLs are permitted.".to_string());
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("External URL contains illegal whitespace or control characters.".to_string());
    }
    Ok(trimmed.to_string())
}

/// CORS-free Google News RSS fetcher executed inside the Rust backend.
#[tauri::command]
async fn fetch_country_news_rss(url: String) -> Result<String, String> {
    let validated = validate_google_news_rss_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("Orbis/1.0 (personal-non-commercial)")
        .build()
        .map_err(|err| format!("Failed to initialize HTTP client: {err}"))?;

    let response = client
        .get(&validated)
        .header("Accept", "application/rss+xml, application/xml, text/xml")
        .send()
        .await
        .map_err(|err| format!("Failed to fetch Google News RSS feed: {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Google News RSS upstream returned HTTP {}.",
            response.status().as_u16()
        ));
    }

    response
        .text()
        .await
        .map_err(|err| format!("Failed to decode RSS XML response body: {err}"))
}

/// CORS-free Photon / Nominatim geocoding JSON fetcher with strict domain allowlist.
#[tauri::command]
async fn fetch_geocoding_json(url: String) -> Result<String, String> {
    let validated = validate_geocoding_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("Orbis/1.0 (personal-non-commercial)")
        .build()
        .map_err(|err| format!("Failed to initialize geocoding HTTP client: {err}"))?;

    let response = client
        .get(&validated)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|err| format!("Failed to fetch geocoding response: {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Geocoding upstream returned HTTP {}.",
            response.status().as_u16()
        ));
    }

    response
        .text()
        .await
        .map_err(|err| format!("Failed to decode geocoding JSON body: {err}"))
}

/// Best-effort CORS-free Wikipedia REST v1 landmark summary fetcher with strict domain/path allowlist.
#[tauri::command]
async fn fetch_wikipedia_summary(url: String) -> Result<Option<String>, String> {
    let validated = validate_wikipedia_summary_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .user_agent("Orbis/1.0 (personal-non-commercial)")
        .build()
        .map_err(|err| format!("Failed to initialize Wikipedia HTTP client: {err}"))?;

    let response = client
        .get(&validated)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|err| format!("Failed to fetch Wikipedia summary: {err}"))?;

    if response.status().as_u16() == 404 {
        return Ok(None);
    }

    if !response.status().is_success() {
        return Err(format!(
            "Wikipedia summary upstream returned HTTP {}.",
            response.status().as_u16()
        ));
    }

    response
        .text()
        .await
        .map(Some)
        .map_err(|err| format!("Failed to decode Wikipedia summary body: {err}"))
}

/// CORS-free OpenStreetMap Overpass API interpreter fetcher for nearby POI discovery.
#[tauri::command]
async fn fetch_overpass_json(url: String, query: String) -> Result<String, String> {
    let validated = validate_overpass_url(&url)?;
    let trimmed_query = query.trim();
    if trimmed_query.is_empty() || trimmed_query.len() > 4000 {
        return Err("Overpass query must be between 1 and 4000 characters.".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(16))
        .user_agent("Orbis/1.0 (personal-non-commercial)")
        .build()
        .map_err(|err| format!("Failed to initialize Overpass HTTP client: {err}"))?;

    let response = client
        .post(&validated)
        .header("Accept", "application/json")
        .form(&[("data", trimmed_query)])
        .send()
        .await
        .map_err(|err| format!("Failed to query Overpass API: {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Overpass upstream returned HTTP {}.",
            response.status().as_u16()
        ));
    }

    response
        .text()
        .await
        .map_err(|err| format!("Failed to decode Overpass JSON body: {err}"))
}

/// CORS-free Live OSINT JSON fetcher with strict domain allowlist, compliant
/// non-commercial User-Agent, and explicit HTTP status + rate-limit header passthrough.
#[tauri::command]
async fn fetch_osint_json(url: String) -> Result<OsintHttpResponse, String> {
    let validated = validate_osint_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Orbis/1.0 (personal-non-commercial)")
        .build()
        .map_err(|err| format!("Failed to initialize OSINT HTTP client: {err}"))?;

    let response = client
        .get(&validated)
        .header("Accept", "application/json, application/geo+json")
        .send()
        .await
        .map_err(|err| format!("Failed to fetch OSINT feed: {err}"))?;

    let status = response.status().as_u16();
    let retry_after_seconds = response
        .headers()
        .get("x-rate-limit-retry-after-seconds")
        .or_else(|| response.headers().get("retry-after"))
        .and_then(|val| val.to_str().ok())
        .and_then(|raw| raw.trim().parse::<u64>().ok());

    let body = response
        .text()
        .await
        .map_err(|err| format!("Failed to decode OSINT response body: {err}"))?;

    Ok(OsintHttpResponse {
        status,
        body,
        retry_after_seconds,
    })
}

/// Opens a validated HTTPS article link in the system's default web browser.
#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let validated = validate_external_https_url(&url)?;

    #[cfg(target_os = "macos")]
    let spawn_result = Command::new("open").arg(&validated).spawn();

    #[cfg(target_os = "linux")]
    let spawn_result = Command::new("xdg-open").arg(&validated).spawn();

    #[cfg(target_os = "windows")]
    let spawn_result = Command::new("cmd").args(["/C", "start", "", &validated]).spawn();

    spawn_result
        .map(|_| ())
        .map_err(|err| format!("Failed to launch system browser: {err}"))
}

/// Strict localhost-only path allowlist guard for optional local Ollama AI integration.
/// Permits ONLY `/api/tags`, `/api/show`, and `/api/chat` against `http://localhost:11434`.
fn validate_ollama_local_path(raw_path: &str, method: &str) -> Result<String, String> {
    let trimmed = raw_path.trim();
    if !OLLAMA_ALLOWED_PATHS.contains(&trimmed) {
        return Err(
            "Path blocked by local Ollama allowlist: only /api/tags, /api/show, and /api/chat are permitted."
                .to_string(),
        );
    }
    let upper_method = method.trim().to_uppercase();
    if trimmed == "/api/tags" && upper_method != "GET" {
        return Err("Local Ollama /api/tags only permits GET.".to_string());
    }
    if (trimmed == "/api/show" || trimmed == "/api/chat") && upper_method != "POST" {
        return Err(format!("Local Ollama {trimmed} only permits POST."));
    }
    Ok(trimmed.to_string())
}

/// CORS-free localhost-only Ollama IPC bridge (`http://localhost:11434`).
/// Zero external network requests, zero API keys, and zero `OLLAMA_ORIGINS` friction.
#[tauri::command]
async fn ollama_local_request(
    path: String,
    method: String,
    body: Option<String>,
) -> Result<String, String> {
    let validated_path = validate_ollama_local_path(&path, &method)?;
    let target_url = format!("{OLLAMA_LOCAL_BASE_URL}{validated_path}");
    let timeout_secs = if validated_path == "/api/chat" { 180 } else { 5 };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("Orbis/1.0 (local-ollama-studio)")
        .build()
        .map_err(|err| format!("Failed to initialize local Ollama HTTP client: {err}"))?;

    let request = if validated_path == "/api/tags" {
        client.get(&target_url).header("Accept", "application/json")
    } else {
        let payload = body.unwrap_or_else(|| "{}".to_string());
        if payload.len() > 16 * 1024 * 1024 {
            return Err("Local Ollama request body exceeds the 16 MB limit.".to_string());
        }
        client
            .post(&target_url)
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .body(payload)
    };

    let response = request.send().await.map_err(|err| {
        format!("Unable to connect to local Ollama on localhost:11434: {err}")
    })?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let detail = response.text().await.unwrap_or_default();
        return Err(format!(
            "Local Ollama returned HTTP {status}: {}",
            detail.chars().take(240).collect::<String>()
        ));
    }

    response
        .text()
        .await
        .map_err(|err| format!("Failed to decode local Ollama response: {err}"))
}

/// Tauri v2 entry point registering least-privilege filesystem/dialog plugins
/// and SSRF-hardened Country Live Intel + Geocoding + Local Ollama IPC commands.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            fetch_country_news_rss,
            fetch_geocoding_json,
            fetch_wikipedia_summary,
            fetch_overpass_json,
            fetch_osint_json,
            ollama_local_request,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running Orbis Tauri application");
}

#[cfg(test)]
mod tests {
    use super::{
        validate_external_https_url, validate_geocoding_url, validate_google_news_rss_url,
        validate_ollama_local_path, validate_osint_url,
    };

    #[test]
    fn allows_canonical_google_news_rss_urls() {
        let valid = "https://news.google.com/rss/search?q=Japan&hl=en-US&gl=US&ceid=US:en";
        assert!(validate_google_news_rss_url(valid).is_ok());
    }

    #[test]
    fn blocks_ssrf_and_non_allowlisted_urls() {
        assert!(validate_google_news_rss_url("http://news.google.com/rss/search?q=JP").is_err());
        assert!(validate_google_news_rss_url("https://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_google_news_rss_url("https://news.google.com/rss@evil.com/x").is_err());
        assert!(validate_google_news_rss_url("https://news.google.com/rss/../secret").is_err());
        assert!(validate_google_news_rss_url("https://news.google.com/rss.evil.com").is_err());
    }

    #[test]
    fn allows_photon_and_nominatim_and_blocks_ssrf_geocoding_urls() {
        assert!(validate_geocoding_url("https://photon.komoot.io/api?q=Tokyo&limit=6").is_ok());
        assert!(validate_geocoding_url("https://photon.komoot.io/reverse?lon=121.5&lat=25.0").is_ok());
        assert!(
            validate_geocoding_url("https://nominatim.openstreetmap.org/search?q=Ashburn&format=jsonv2")
                .is_ok()
        );
        assert!(validate_geocoding_url("http://photon.komoot.io/api?q=Tokyo").is_err());
        assert!(validate_geocoding_url("https://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_geocoding_url("https://photon.komoot.io/@evil.com/api").is_err());
        assert!(validate_geocoding_url("https://photon.komoot.io/../secret").is_err());
    }

    #[test]
    fn external_url_requires_https() {
        assert!(validate_external_https_url("https://example.com/article").is_ok());
        assert!(validate_external_https_url("javascript:alert(1)").is_err());
        assert!(validate_external_https_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn allows_osint_allowlist_and_blocks_ssrf_urls() {
        assert!(validate_osint_url(
            "https://opensky-network.org/api/states/all?lamin=21&lomin=119&lamax=26&lomax=123"
        )
        .is_ok());
        assert!(validate_osint_url(
            "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson"
        )
        .is_ok());
        assert!(validate_osint_url(
            "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json"
        )
        .is_ok());
        assert!(validate_osint_url(
            "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json"
        )
        .is_ok());
        assert!(validate_osint_url(
            "https://api.open-meteo.com/v1/forecast?latitude=25.03&longitude=121.56&current=temperature_2m"
        )
        .is_ok());
        assert!(validate_osint_url(
            "https://s3-us-west-2.amazonaws.com/other-bucket/secret.json"
        )
        .is_err());
        assert!(validate_osint_url(
            "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json?evil=1"
        )
        .is_err());
        assert!(validate_osint_url(
            "https://api.open-meteo.com/v1/forecast/extra"
        )
        .is_err());
        assert!(validate_osint_url("http://opensky-network.org/api/states/all").is_err());
        assert!(validate_osint_url("https://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_osint_url("https://opensky-network.org/api/@evil.com/x").is_err());
        assert!(validate_osint_url("https://earthquake.usgs.gov/earthquakes/feed/../secret").is_err());
    }

    #[test]
    fn allows_strict_local_ollama_paths_and_blocks_others() {
        assert!(validate_ollama_local_path("/api/tags", "GET").is_ok());
        assert!(validate_ollama_local_path("/api/show", "POST").is_ok());
        assert!(validate_ollama_local_path("/api/chat", "POST").is_ok());
        assert!(validate_ollama_local_path("/api/tags", "POST").is_err());
        assert!(validate_ollama_local_path("/api/chat", "GET").is_err());
        assert!(validate_ollama_local_path("/api/delete", "POST").is_err());
        assert!(validate_ollama_local_path("/api/pull", "POST").is_err());
        assert!(validate_ollama_local_path("../etc/passwd", "GET").is_err());
    }
}
