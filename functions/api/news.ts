/**
 * Cloudflare Pages Function: `/api/news`
 *
 * Lightweight, zero-cost, privacy-preserving RSS proxy enabling Google News RSS
 * (landmark/company-first news with country fallback) on static PWA & Viewer
 * deployments hosted on Cloudflare Pages without browser CORS errors.
 *
 * Security & Compliance Guardrails:
 * 1. GET-only endpoint.
 * 2. Strict same-origin anti-hotlink guard (blocks cross-site proxy abuse).
 * 3. Strict SSRF allowlist locked exclusively to `https://news.google.com/rss*`.
 * 4. 8s upstream timeout, 512 KiB response cap, 15-minute browser & edge cache,
 *    and zero user PII logging or persistence.
 */

const GOOGLE_NEWS_ORIGIN = "https://news.google.com";
const GOOGLE_NEWS_HOSTNAME = "news.google.com";
const MAX_RSS_URL_LENGTH = 2048;
const MAX_XML_BYTES = 512 * 1024;
const UPSTREAM_TIMEOUT_MS = 8_000;
const CACHE_CONTROL_HEADER = "public, max-age=900, s-maxage=900";

export interface CloudflarePagesContext {
  readonly request: Request;
}

export function validateGoogleNewsRssTargetUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_RSS_URL_LENGTH) {
    throw new Error("Missing or oversized Google News RSS URL parameter.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid URL format for Google News RSS request.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("URL blocked by SSRF allowlist: protocol must be https.");
  }
  if (
    parsed.origin !== GOOGLE_NEWS_ORIGIN ||
    parsed.hostname !== GOOGLE_NEWS_HOSTNAME
  ) {
    throw new Error(
      "URL blocked by SSRF allowlist: hostname must be news.google.com.",
    );
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new Error(
      "URL blocked by SSRF allowlist: credentials and custom ports are forbidden.",
    );
  }
  if (parsed.pathname !== "/rss" && !parsed.pathname.startsWith("/rss/")) {
    throw new Error(
      "URL blocked by SSRF allowlist: pathname must start with /rss.",
    );
  }

  return parsed.toString();
}

export function isSameOriginNewsRequest(request: Request): boolean {
  let requestOrigin: string;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }

  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader && originHeader !== requestOrigin) {
    return false;
  }

  const refererHeader = request.headers.get("referer")?.trim();
  if (refererHeader) {
    try {
      if (new URL(refererHeader).origin !== requestOrigin) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

function jsonError(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ code, message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function handleNewsProxyRequest(
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (request.method.toUpperCase() !== "GET") {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Only GET requests are allowed.");
  }

  if (!isSameOriginNewsRequest(request)) {
    return jsonError(
      403,
      "FORBIDDEN_ORIGIN",
      "Cross-site requests to /api/news are not permitted.",
    );
  }

  let targetUrl: string;
  try {
    const reqUrl = new URL(request.url);
    targetUrl = validateGoogleNewsRssTargetUrl(
      reqUrl.searchParams.get("url") ?? "",
    );
  } catch (error) {
    return jsonError(
      403,
      "FORBIDDEN_URL",
      error instanceof Error
        ? error.message
        : "Requested URL is not permitted by the Google News RSS allowlist.",
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const upstream = await fetchImpl(targetUrl, {
      method: "GET",
      headers: {
        "User-Agent": "Orbis/1.0 (personal-non-commercial)",
        Accept: "application/rss+xml, application/xml, text/xml",
      },
      redirect: "follow",
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return jsonError(
        502,
        "UPSTREAM_ERROR",
        `Google News RSS upstream responded with HTTP ${upstream.status}.`,
      );
    }

    const xml = await upstream.text();
    const byteLength = new TextEncoder().encode(xml).byteLength;
    if (byteLength > MAX_XML_BYTES) {
      return jsonError(
        502,
        "UPSTREAM_TOO_LARGE",
        "Upstream RSS payload exceeded the 512 KiB safety limit.",
      );
    }

    return new Response(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": CACHE_CONTROL_HEADER,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const isAbort =
      error instanceof Error && error.name === "AbortError";
    return jsonError(
      504,
      isAbort ? "UPSTREAM_TIMEOUT" : "UPSTREAM_FETCH_FAILED",
      isAbort
        ? "Google News RSS upstream request timed out."
        : "Unable to fetch Google News RSS feed.",
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequest(
  context: CloudflarePagesContext,
): Promise<Response> {
  return handleNewsProxyRequest(context.request);
}
