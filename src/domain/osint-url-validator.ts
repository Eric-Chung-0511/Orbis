import {
  OSRM_ROUTE_BASE_PREFIX,
  validateOsrmRouteUrl,
} from "./geocoding-url-validator.ts";
import {
  ESRI_WAYBACK_CONFIG_EXACT_URL,
  OPEN_METEO_FORECAST_PREFIX,
} from "./stage9-url-validator.ts";

export const OSINT_URL_ALLOWLIST_PREFIXES = [
  "https://opensky-network.org/api/",
  "https://earthquake.usgs.gov/earthquakes/feed/",
  "https://www.submarinecablemap.com/api/v3/",
  OPEN_METEO_FORECAST_PREFIX,
  OSRM_ROUTE_BASE_PREFIX,
] as const;

const MAX_OSINT_URL_LENGTH = 2048;

/**
 * Layer 3 Domain Security Validator:
 * Strict SSRF allowlist guard shared by frontend clients and the Vite /api/osint proxy,
 * mirroring the Rust `validate_osint_url` allowlist in `src-tauri/src/lib.rs`.
 * Explicitly restricts S3 access to the exact Esri `waybackconfig.json` manifest URL.
 */
export function validateOsintUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_OSINT_URL_LENGTH) {
    throw new Error("OSINT URL is empty or exceeds maximum length.");
  }

  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 32 || code === 127 || trimmed[i] === "@") {
      throw new Error(
        "OSINT URL contains forbidden whitespace, control characters, or credentials.",
      );
    }
  }

  const pathOnly = trimmed.split("?")[0] ?? trimmed;
  if (pathOnly.includes("..")) {
    throw new Error(
      "URL blocked by OSINT SSRF allowlist: path traversal is forbidden.",
    );
  }

  // Exact-match allowlist for Esri Wayback manifest (never allows arbitrary S3 buckets)
  if (trimmed === ESRI_WAYBACK_CONFIG_EXACT_URL) {
    return trimmed;
  }

  // Open-Meteo forecast requires exact path `/v1/forecast` followed only by optional `?query`
  if (trimmed.startsWith(OPEN_METEO_FORECAST_PREFIX)) {
    const after = trimmed.slice(OPEN_METEO_FORECAST_PREFIX.length);
    if (after.length === 0 || after.startsWith("?")) {
      return trimmed;
    }
    throw new Error(
      "URL blocked by OSINT SSRF allowlist: invalid path after Open-Meteo /v1/forecast.",
    );
  }

  // OpenStreetMap OSRM street-routing requests strictly restricted to /route/v1/(foot|bike|driving)/
  if (trimmed.startsWith(OSRM_ROUTE_BASE_PREFIX)) {
    return validateOsrmRouteUrl(trimmed);
  }

  const allowedPrefix = OSINT_URL_ALLOWLIST_PREFIXES.slice(0, 3).some(
    (prefix) => trimmed.startsWith(prefix),
  );
  if (!allowedPrefix) {
    throw new Error(
      "URL blocked by OSINT SSRF allowlist: only opensky-network.org, earthquake.usgs.gov, submarinecablemap.com v3, api.open-meteo.com/v1/forecast, and exact Esri waybackconfig.json are permitted.",
    );
  }

  return trimmed;
}
