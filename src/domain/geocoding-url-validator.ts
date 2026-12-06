const ALLOWED_GEOCODING_PREFIXES = [
  "https://photon.komoot.io/",
  "https://nominatim.openstreetmap.org/",
] as const;

const ALLOWED_GEOCODING_HOSTS = new Set<string>([
  "photon.komoot.io",
  "nominatim.openstreetmap.org",
]);

const MAX_GEOCODING_URL_LENGTH = 2048;

/**
 * Strict SSRF allowlist validator shared across PhotonGeocodingClient and
 * Vite Dev Server `/api/geocode` proxy.
 * Permits ONLY canonical HTTPS requests to `photon.komoot.io` and
 * `nominatim.openstreetmap.org`.
 */
export function validateGeocodingUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_GEOCODING_URL_LENGTH) {
    throw new Error("Geocoding URL is empty or exceeds maximum length.");
  }

  if (/[\s\u0000-\u001F\u007F@]/.test(trimmed)) {
    throw new Error(
      "Geocoding URL contains forbidden whitespace, control characters, or credentials.",
    );
  }

  const matchesPrefix = ALLOWED_GEOCODING_PREFIXES.some((prefix) =>
    trimmed.startsWith(prefix),
  );
  if (!matchesPrefix) {
    throw new Error(
      'URL blocked by geocoding SSRF allowlist: only "https://photon.komoot.io/" and "https://nominatim.openstreetmap.org/" are permitted.',
    );
  }

  const rawPath = trimmed.split("?")[0] ?? trimmed;
  if (rawPath.includes("..")) {
    throw new Error("URL blocked by geocoding SSRF allowlist: path traversal is forbidden.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Geocoding URL is malformed.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("URL blocked by geocoding SSRF allowlist: only HTTPS is permitted.");
  }
  if (!ALLOWED_GEOCODING_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `URL blocked by geocoding SSRF allowlist: host "${parsed.hostname}" is not allowed.`,
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error(
      "URL blocked by geocoding SSRF allowlist: embedded credentials are forbidden.",
    );
  }

  return parsed.toString();
}

const ALLOWED_WIKIPEDIA_SUMMARY_PREFIXES = [
  "https://zh.wikipedia.org/api/rest_v1/page/summary/",
  "https://en.wikipedia.org/api/rest_v1/page/summary/",
  "https://ja.wikipedia.org/api/rest_v1/page/summary/",
  "https://ko.wikipedia.org/api/rest_v1/page/summary/",
] as const;

const ALLOWED_WIKIPEDIA_HOSTS = new Set<string>([
  "zh.wikipedia.org",
  "en.wikipedia.org",
  "ja.wikipedia.org",
  "ko.wikipedia.org",
]);

/**
 * Strict SSRF allowlist validator for best-effort public Wikipedia landmark summaries.
 * Permits ONLY canonical HTTPS REST v1 summary requests to `zh`, `en`, `ja`,
 * and `ko` Wikipedia domains.
 */
export function validateWikipediaSummaryUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_GEOCODING_URL_LENGTH) {
    throw new Error("Wikipedia summary URL is empty or exceeds maximum length.");
  }

  if (/[\s\u0000-\u001F\u007F@]/.test(trimmed)) {
    throw new Error(
      "Wikipedia summary URL contains forbidden whitespace, control characters, or credentials.",
    );
  }

  const matchesPrefix = ALLOWED_WIKIPEDIA_SUMMARY_PREFIXES.some((prefix) =>
    trimmed.startsWith(prefix),
  );
  if (!matchesPrefix) {
    throw new Error(
      'URL blocked by Wikipedia SSRF allowlist: only "https://zh.wikipedia.org/api/rest_v1/page/summary/" and "https://en.wikipedia.org/api/rest_v1/page/summary/" are permitted.',
    );
  }

  const rawPath = trimmed.split("?")[0] ?? trimmed;
  if (rawPath.includes("..")) {
    throw new Error(
      "URL blocked by Wikipedia SSRF allowlist: path traversal is forbidden.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Wikipedia summary URL is malformed.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error(
      "URL blocked by Wikipedia SSRF allowlist: only HTTPS is permitted.",
    );
  }
  if (!ALLOWED_WIKIPEDIA_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `URL blocked by Wikipedia SSRF allowlist: host "${parsed.hostname}" is not allowed.`,
    );
  }
  if (!parsed.pathname.startsWith("/api/rest_v1/page/summary/")) {
    throw new Error(
      "URL blocked by Wikipedia SSRF allowlist: path must start with /api/rest_v1/page/summary/.",
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error(
      "URL blocked by Wikipedia SSRF allowlist: embedded credentials are forbidden.",
    );
  }

  return parsed.toString();
}

export const OVERPASS_MIRROR_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
] as const;

export const OVERPASS_INTERPRETER_EXACT_URL = OVERPASS_MIRROR_URLS[0];

const ALLOWED_OVERPASS_URLS = new Set<string>(OVERPASS_MIRROR_URLS);

/**
 * Strict SSRF allowlist validator for the zero-cost, API-key-free OpenStreetMap
 * Overpass API mirror endpoints used by OverpassNearbyClient.
 */
export function validateOverpassUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!ALLOWED_OVERPASS_URLS.has(trimmed)) {
    throw new Error(
      `URL blocked by Overpass SSRF allowlist: "${trimmed}" is not an approved Overpass interpreter endpoint.`,
    );
  }
  return trimmed;
}

export const OSRM_ROUTE_BASE_PREFIX =
  "https://router.project-osrm.org/route/v1/";

const ALLOWED_OSRM_PROFILES = new Set<string>(["foot", "bike", "driving"]);

/**
 * Strict SSRF allowlist validator for zero-cost, API-key-free OpenStreetMap
 * OSRM street-routing requests (`foot`, `bike`, or `driving` profiles only).
 */
export function validateOsrmRouteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error("OSRM route URL is empty or exceeds maximum length.");
  }

  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 32 || code === 127 || trimmed[i] === "@") {
      throw new Error(
        "OSRM route URL contains forbidden whitespace, control characters, or credentials.",
      );
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("OSRM route URL is malformed.");
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "router.project-osrm.org"
  ) {
    throw new Error(
      "URL blocked by OSRM SSRF allowlist: only https://router.project-osrm.org/route/v1/ is permitted.",
    );
  }

  if (parsed.pathname.includes("..")) {
    throw new Error(
      "URL blocked by OSRM SSRF allowlist: path traversal is forbidden.",
    );
  }

  if (!parsed.pathname.startsWith("/route/v1/")) {
    throw new Error(
      "URL blocked by OSRM SSRF allowlist: path must start with /route/v1/.",
    );
  }

  const profileSegment = parsed.pathname.slice("/route/v1/".length).split("/")[0] ?? "";
  if (!ALLOWED_OSRM_PROFILES.has(profileSegment)) {
    throw new Error(
      `URL blocked by OSRM SSRF allowlist: unsupported profile "${profileSegment}".`,
    );
  }

  return parsed.toString();
}
