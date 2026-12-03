import type { CountryCode } from "./place-schema.ts";
import type {
  CountryIntelTimeWindow,
  LocaleCode,
  NewsHeadlineItem,
} from "./types.ts";

const GOOGLE_NEWS_RSS_ORIGIN = "https://news.google.com";
const GOOGLE_NEWS_RSS_PREFIX = "https://news.google.com/rss";
const MAX_URL_LENGTH = 2048;
const MAX_SCANNED_ITEMS = 120;
const NEAR_DUPLICATE_PREFIX_LENGTH = 12;
const NEAR_DUPLICATE_DICE_THRESHOLD = 0.65;
const NEAR_DUPLICATE_MIN_LENGTH = 8;

export const COUNTRY_INTEL_TIME_WINDOW_MS: Readonly<
  Record<CountryIntelTimeWindow, number>
> = {
  "1d": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

export interface RssParseOptions {
  readonly maxItems?: number;
  readonly maxAgeMs?: number;
  readonly nowMs?: number;
  readonly deduplicate?: boolean;
}

/**
 * Strict SSRF allowlist validator shared across frontend GoogleNewsRssClient
 * and Vite Dev Server `/api/news` proxy.
 * Only allows canonical `https://news.google.com/rss...` URLs with zero
 * embedded credentials, whitespace, control characters, or path traversal.
 */
export function validateGoogleNewsRssUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) {
    throw new Error("Google News RSS URL is empty or exceeds maximum length.");
  }

  if (/[\s\u0000-\u001F\u007F@]/.test(trimmed)) {
    throw new Error(
      "Google News RSS URL contains illegal whitespace, control characters, or credentials.",
    );
  }

  if (!trimmed.startsWith(GOOGLE_NEWS_RSS_PREFIX)) {
    throw new Error(
      `URL blocked by SSRF allowlist: must start with "${GOOGLE_NEWS_RSS_PREFIX}".`,
    );
  }

  const afterPrefix = trimmed.slice(GOOGLE_NEWS_RSS_PREFIX.length);
  if (
    afterPrefix.length > 0 &&
    !afterPrefix.startsWith("/") &&
    !afterPrefix.startsWith("?")
  ) {
    throw new Error(
      "URL blocked by SSRF allowlist: invalid path segment after /rss.",
    );
  }

  const rawPathPart = trimmed.split("?")[0] ?? trimmed;
  if (rawPathPart.includes("..")) {
    throw new Error(
      "URL blocked by SSRF allowlist: path traversal is forbidden.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Google News RSS URL is malformed.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("URL blocked by SSRF allowlist: only HTTPS is permitted.");
  }
  if (parsed.origin !== GOOGLE_NEWS_RSS_ORIGIN || parsed.hostname !== "news.google.com") {
    throw new Error("URL blocked by SSRF allowlist: hostname must be news.google.com.");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("URL blocked by SSRF allowlist: embedded credentials are forbidden.");
  }
  if (!parsed.pathname.startsWith("/rss") || parsed.pathname.includes("..")) {
    throw new Error("URL blocked by SSRF allowlist: pathname must stay under /rss.");
  }

  return parsed.toString();
}

/**
 * Validates an external article link before exposing it to the UI or opening
 * it in the system browser. Only allows strict `https://` URLs.
 */
export function sanitizeExternalHttpsUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) {
    return null;
  }
  if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username !== "" || parsed.password !== "") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const GOOGLE_NEWS_WEB_EDITIONS: Readonly<
  Record<LocaleCode, Readonly<Record<string, { hl: string; gl: string; ceid: string }>>>
> = {
  "zh-TW": {
    TW: { hl: "zh-TW", gl: "TW", ceid: "TW:zh-Hant" },
    HK: { hl: "zh-HK", gl: "HK", ceid: "HK:zh-Hant" },
  },
  en: {
    US: { hl: "en-US", gl: "US", ceid: "US:en" },
    GB: { hl: "en-GB", gl: "GB", ceid: "GB:en" },
    CA: { hl: "en-CA", gl: "CA", ceid: "CA:en" },
    AU: { hl: "en-AU", gl: "AU", ceid: "AU:en" },
    NZ: { hl: "en-NZ", gl: "NZ", ceid: "NZ:en" },
    SG: { hl: "en-SG", gl: "SG", ceid: "SG:en" },
  },
};

/**
 * Builds a canonical official Google News web search portal URL
 * (`https://news.google.com/search?...`) suitable for opening in the user's
 * browser when inline RSS fetching is unavailable or rate-limited on cloud IPs.
 */
export function buildGoogleNewsWebSearchUrl(params: {
  readonly query: string;
  readonly locale: LocaleCode;
  readonly countryCode?: CountryCode | null;
}): string | null {
  const cleanQuery = params.query.trim();
  if (cleanQuery.length === 0) {
    return null;
  }

  const normalizedCode = params.countryCode?.trim().toUpperCase() ?? "";
  const regionalEdition =
    normalizedCode.length === 2
      ? GOOGLE_NEWS_WEB_EDITIONS[params.locale][normalizedCode]
      : undefined;

  const edition =
    regionalEdition ??
    (params.locale === "zh-TW"
      ? { hl: "zh-TW", gl: "TW", ceid: "TW:zh-Hant" }
      : { hl: "en-US", gl: "US", ceid: "US:en" });

  const searchParams = new URLSearchParams({
    q: cleanQuery,
    hl: edition.hl,
    gl: edition.gl,
    ceid: edition.ceid,
  });

  return sanitizeExternalHttpsUrl(
    `${GOOGLE_NEWS_RSS_ORIGIN}/search?${searchParams.toString()}`,
  );
}

function stripCdata(value: string): string {
  return value.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1");
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const codePoint = Number.parseInt(hex, 16);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : "";
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const codePoint = Number.parseInt(dec, 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : "";
    })
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function extractTagContent(block: string, tagName: string): string | null {
  const regex = new RegExp(
    `<${tagName}(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    "i",
  );
  const match = regex.exec(block);
  if (!match || match[1] === undefined) {
    return null;
  }
  return decodeXmlEntities(stripCdata(match[1].trim())).trim();
}

function normalizeTitleAndSource(
  rawTitle: string,
  explicitSource: string | null,
): { readonly title: string; readonly source: string } {
  const cleanTitle = rawTitle.replace(/\s+/g, " ").trim();
  if (explicitSource && explicitSource.trim().length > 0) {
    const src = explicitSource.replace(/\s+/g, " ").trim();
    const suffix = ` - ${src}`;
    const stripped = cleanTitle.endsWith(suffix)
      ? cleanTitle.slice(0, -suffix.length).trim()
      : cleanTitle;
    return { title: stripped || cleanTitle, source: src };
  }

  // Google News RSS titles typically end with " - Publisher Name"
  const lastDash = cleanTitle.lastIndexOf(" - ");
  if (lastDash > 12 && lastDash < cleanTitle.length - 3) {
    return {
      title: cleanTitle.slice(0, lastDash).trim(),
      source: cleanTitle.slice(lastDash + 3).trim(),
    };
  }

  return { title: cleanTitle, source: "Google News" };
}

function stripTrailingPublisherSuffix(rawTitle: string): string {
  const separators = [" - ", " | ", " ｜ ", " — ", " – "];
  let current = rawTitle.replace(/\s+/g, " ").trim();
  for (const sep of separators) {
    const idx = current.lastIndexOf(sep);
    if (idx >= 8 && idx < current.length - sep.length) {
      current = current.slice(0, idx).trim();
      break;
    }
  }
  return current;
}

/**
 * Normalizes a headline title for near-duplicate syndication detection:
 * strips trailing publisher suffixes, bracketed wire prefixes, punctuation,
 * and whitespace while keeping Unicode letters and digits.
 */
export function normalizeHeadlineForDedup(title: string): string {
  const withoutPublisher = stripTrailingPublisherSuffix(title);
  const withoutPrefixes = withoutPublisher
    .replace(/^(?:【[^】]{1,16}】|\[[^\]]{1,16}\]|\([^)]{1,16}\)|（[^）]{1,16}）)\s*/g, "")
    .replace(/^(?:快訊|即時|獨|獨家|影|更新|breaking|update|live)\s*[／/:：|-]\s*/i, "");
  return withoutPrefixes
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}

function buildCharBigrams(value: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 0; i < value.length - 1; i += 1) {
    const bigram = value.slice(i, i + 2);
    counts.set(bigram, (counts.get(bigram) ?? 0) + 1);
  }
  return counts;
}

function computeDiceSimilarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }
  const bigramsA = buildCharBigrams(a);
  const bigramsB = buildCharBigrams(b);
  let intersection = 0;
  for (const [bigram, countA] of bigramsA.entries()) {
    const countB = bigramsB.get(bigram);
    if (countB !== undefined) {
      intersection += Math.min(countA, countB);
    }
  }
  const totalBigrams = a.length - 1 + (b.length - 1);
  return totalBigrams > 0 ? (2 * intersection) / totalBigrams : 0;
}

/**
 * Returns true when two normalized headlines describe the same syndicated story
 * (identical normalized text, matching 12-char core prefix, containment, or
 * high character-bigram overlap).
 */
export function areHeadlinesNearDuplicate(normA: string, normB: string): boolean {
  if (normA.length === 0 || normB.length === 0) {
    return false;
  }
  if (normA === normB) {
    return true;
  }

  const minLen = Math.min(normA.length, normB.length);
  if (minLen >= NEAR_DUPLICATE_PREFIX_LENGTH) {
    if (
      normA.slice(0, NEAR_DUPLICATE_PREFIX_LENGTH) ===
      normB.slice(0, NEAR_DUPLICATE_PREFIX_LENGTH)
    ) {
      return true;
    }
  }

  if (minLen >= 10 && (normA.includes(normB) || normB.includes(normA))) {
    return true;
  }

  if (minLen >= NEAR_DUPLICATE_MIN_LENGTH) {
    return computeDiceSimilarity(normA, normB) >= NEAR_DUPLICATE_DICE_THRESHOLD;
  }

  return false;
}

interface ParsedHeadlineCandidate {
  readonly title: string;
  readonly source: string;
  readonly link: string;
  readonly publishedAtIso: string | null;
  readonly publishedAtMs: number | null;
  readonly normalizedTitle: string;
  readonly originalOrder: number;
}

/**
 * Layer 3 Domain Specialized Tool:
 * Pure, zero-DOM-dependency RSS 2.0 XML parser that extracts verified `https://`
 * news headline entries, enforces optional time-window expiration filtering,
 * sorts strictly descending by `pubDate`, and deduplicates syndicated stories.
 */
export class RssXmlParser {
  public parse(
    xmlContent: string,
    optionsOrMaxItems: number | RssParseOptions = 8,
  ): readonly NewsHeadlineItem[] {
    if (typeof xmlContent !== "string" || xmlContent.trim().length === 0) {
      return [];
    }

    const options: RssParseOptions =
      typeof optionsOrMaxItems === "number"
        ? { maxItems: optionsOrMaxItems }
        : optionsOrMaxItems;

    const limit = Math.max(1, Math.min(20, Math.floor(options.maxItems ?? 8)));
    const maxAgeMs =
      typeof options.maxAgeMs === "number" &&
      Number.isFinite(options.maxAgeMs) &&
      options.maxAgeMs > 0
        ? options.maxAgeMs
        : null;
    const nowMs =
      typeof options.nowMs === "number" && Number.isFinite(options.nowMs)
        ? options.nowMs
        : Date.now();
    const shouldDeduplicate = options.deduplicate ?? true;

    const candidates: ParsedHeadlineCandidate[] = [];
    const seenLinks = new Set<string>();
    const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

    let scanned = 0;
    let match: RegExpExecArray | null;
    while ((match = itemRegex.exec(xmlContent)) !== null) {
      if (scanned >= MAX_SCANNED_ITEMS) {
        break;
      }
      scanned += 1;

      const block = match[1] ?? "";
      const rawTitle = extractTagContent(block, "title");
      const rawLink = extractTagContent(block, "link");
      if (!rawTitle || !rawLink) {
        continue;
      }

      const safeLink = sanitizeExternalHttpsUrl(rawLink);
      if (!safeLink || seenLinks.has(safeLink)) {
        continue;
      }
      seenLinks.add(safeLink);

      const rawSource = extractTagContent(block, "source");
      const rawPubDate = extractTagContent(block, "pubDate");
      const { title, source } = normalizeTitleAndSource(rawTitle, rawSource);

      let publishedAtMs: number | null = null;
      let publishedAtIso: string | null = null;
      if (rawPubDate) {
        const parsedMs = Date.parse(rawPubDate);
        if (Number.isFinite(parsedMs)) {
          publishedAtMs = parsedMs;
          publishedAtIso = new Date(parsedMs).toISOString();
        }
      }

      // Enforce strict freshness cutoff when a time window is specified
      if (maxAgeMs !== null) {
        if (publishedAtMs === null) {
          continue;
        }
        if (nowMs - publishedAtMs > maxAgeMs) {
          continue;
        }
      }

      candidates.push({
        title,
        source,
        link: safeLink,
        publishedAtIso,
        publishedAtMs,
        normalizedTitle: normalizeHeadlineForDedup(title),
        originalOrder: candidates.length,
      });
    }

    // Strictly sort newest first (descending by publishedAt timestamp)
    candidates.sort((a, b) => {
      if (a.publishedAtMs !== null && b.publishedAtMs !== null) {
        if (b.publishedAtMs !== a.publishedAtMs) {
          return b.publishedAtMs - a.publishedAtMs;
        }
      } else if (a.publishedAtMs !== null) {
        return -1;
      } else if (b.publishedAtMs !== null) {
        return 1;
      }
      return a.originalOrder - b.originalOrder;
    });

    // Deduplicate syndicated near-identical headlines while keeping the newest copy
    const kept: ParsedHeadlineCandidate[] = [];
    for (const candidate of candidates) {
      if (kept.length >= limit) {
        break;
      }
      if (
        shouldDeduplicate &&
        candidate.normalizedTitle.length > 0 &&
        kept.some((existing) =>
          areHeadlinesNearDuplicate(
            existing.normalizedTitle,
            candidate.normalizedTitle,
          ),
        )
      ) {
        continue;
      }
      kept.push(candidate);
    }

    return kept.map((item, index) => ({
      id: `${index}-${item.link.slice(-24)}`,
      title: item.title,
      source: item.source,
      link: item.link,
      publishedAtIso: item.publishedAtIso,
    }));
  }
}
