export const ESRI_WAYBACK_CONFIG_EXACT_URL =
  "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json";
export const ESRI_WAYBACK_TILE_PREFIX = "https://wayback.maptiles.arcgis.com/";
export const OPEN_METEO_FORECAST_PREFIX =
  "https://api.open-meteo.com/v1/forecast";

const MAX_STAGE9_URL_LENGTH = 2048;

function assertSafeUrlCharacters(trimmed: string, label: string): void {
  if (!trimmed || trimmed.length > MAX_STAGE9_URL_LENGTH) {
    throw new Error(`${label} URL is empty or exceeds maximum length.`);
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 32 || code === 127 || trimmed[i] === "@") {
      throw new Error(
        `${label} URL contains forbidden whitespace, control characters, or credentials.`,
      );
    }
  }
  const pathOnly = trimmed.split("?")[0] ?? trimmed;
  if (pathOnly.includes("..")) {
    throw new Error(
      `${label} URL blocked by SSRF allowlist: path traversal is forbidden.`,
    );
  }
}

/**
 * Strictly permits ONLY the exact Esri Wayback configuration manifest URL.
 * Any other S3 bucket or path on `s3-us-west-2.amazonaws.com` is unconditionally rejected.
 */
export function validateWaybackConfigUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  assertSafeUrlCharacters(trimmed, "Wayback config");
  if (trimmed !== ESRI_WAYBACK_CONFIG_EXACT_URL) {
    throw new Error(
      "URL blocked by Wayback SSRF allowlist: only the exact Esri waybackconfig.json manifest is permitted.",
    );
  }
  return trimmed;
}

/**
 * Strictly permits ONLY Esri Wayback raster tile endpoints under `https://wayback.maptiles.arcgis.com/`.
 */
export function validateWaybackTileUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  assertSafeUrlCharacters(trimmed, "Wayback tile");
  if (!trimmed.startsWith(ESRI_WAYBACK_TILE_PREFIX)) {
    throw new Error(
      "URL blocked by Wayback tile allowlist: only wayback.maptiles.arcgis.com tiles are permitted.",
    );
  }
  return trimmed;
}

/**
 * Strictly permits ONLY the Open-Meteo free forecast endpoint (`https://api.open-meteo.com/v1/forecast?...`).
 */
export function validateOpenMeteoUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  assertSafeUrlCharacters(trimmed, "Open-Meteo");
  if (!trimmed.startsWith(OPEN_METEO_FORECAST_PREFIX)) {
    throw new Error(
      "URL blocked by Open-Meteo SSRF allowlist: only api.open-meteo.com/v1/forecast is permitted.",
    );
  }
  const after = trimmed.slice(OPEN_METEO_FORECAST_PREFIX.length);
  if (after.length > 0 && !after.startsWith("?")) {
    throw new Error(
      "URL blocked by Open-Meteo SSRF allowlist: invalid path after /v1/forecast.",
    );
  }
  return trimmed;
}
