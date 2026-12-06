import {
  convertSimplifiedToTraditionalZhTw,
  separateCjkAndLatinTokens,
  validateWikipediaSummaryUrl,
  type AppMode,
  type LocaleCode,
  type WikipediaSummaryData,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

export type WikipediaLang = "zh" | "en" | "ja" | "ko";

export interface WikipediaFetchOptions {
  readonly countryCode?: string;
  readonly osmWikipediaTag?: string;
}

export interface WikipediaSummaryClientOptions {
  readonly appMode?: AppMode;
  readonly isTauriRuntime?: boolean;
  readonly proxyEndpoint?: string;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly nowProvider?: () => number;
  readonly fetchImpl?: typeof fetch;
  readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
}

interface WikipediaRestSummaryRaw {
  readonly type?: string;
  readonly title?: string;
  readonly extract?: string;
  readonly thumbnail?: {
    readonly source?: string;
  };
  readonly content_urls?: {
    readonly desktop?: {
      readonly page?: string;
    };
  };
}

interface CachedWikiEntry {
  readonly data: WikipediaSummaryData | null;
  readonly cachedAtMs: number;
}

const DEFAULT_WIKI_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const WIKIPEDIA_BASE_URLS: Readonly<Record<WikipediaLang, string>> = {
  zh: "https://zh.wikipedia.org/api/rest_v1/page/summary/",
  en: "https://en.wikipedia.org/api/rest_v1/page/summary/",
  ja: "https://ja.wikipedia.org/api/rest_v1/page/summary/",
  ko: "https://ko.wikipedia.org/api/rest_v1/page/summary/",
};

function sanitizeWikimediaThumbnailUrl(rawUrl?: string): string | undefined {
  if (!rawUrl || typeof rawUrl !== "string") {
    return undefined;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("https://upload.wikimedia.org/")) {
    return undefined;
  }
  return trimmed;
}

function parseOsmWikipediaTag(
  rawTag?: string,
): { readonly lang: WikipediaLang; readonly title: string } | null {
  if (!rawTag) {
    return null;
  }
  const colonIdx = rawTag.indexOf(":");
  if (colonIdx <= 0) {
    return null;
  }
  const langCandidate = rawTag.slice(0, colonIdx).trim().toLowerCase();
  const titleCandidate = rawTag.slice(colonIdx + 1).trim();
  if (
    !titleCandidate ||
    (langCandidate !== "zh" &&
      langCandidate !== "en" &&
      langCandidate !== "ja" &&
      langCandidate !== "ko")
  ) {
    return null;
  }
  return { lang: langCandidate, title: titleCandidate };
}

/**
 * Extracts a cleaner brand or landmark root when a branch name (e.g.
 * "LUMINE新宿" -> "LUMINE", "一蘭 渋谷店" -> "一蘭") fails direct lookup.
 */
function extractBrandCoreTitle(rawTitle: string): string | null {
  const spaced = separateCjkAndLatinTokens(rawTitle);
  const latinMatch = spaced.match(/^([A-Za-z][A-Za-z0-9&'.\-]{2,})\s+[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/);
  if (latinMatch?.[1]) {
    return latinMatch[1].trim();
  }
  const branchStripped = rawTitle
    .replace(/\s*(?:新宿|渋谷|澀谷|銀座|池袋|上野|原宿|梅田|難波|明洞|江南|弘大)?(?:本店|支店|分店|門市|百貨店?|店|1|2|EST)$/i, "")
    .trim();
  if (branchStripped.length >= 2 && branchStripped !== rawTitle.trim()) {
    return branchStripped;
  }
  return null;
}

/**
 * Layer 3 Specialized Service Tool:
 * Best-effort, zero-API-key client fetching public landmark summaries and
 * Wikimedia Commons cover photos from official Wikimedia REST v1 endpoints
 * (`zh` / `en` / `ja` / `ko`). Includes in-memory TTL caching (including
 * negative 404 caching) and silently resolves to `null` when unavailable.
 */
export class WikipediaSummaryClient {
  private readonly appMode: AppMode;
  private readonly isTauriRuntimeOverride?: boolean;
  private readonly proxyEndpoint: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly nowProvider: () => number;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
  private readonly cache = new Map<string, CachedWikiEntry>();

  public constructor(options: WikipediaSummaryClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.isTauriRuntimeOverride = options.isTauriRuntime;
    this.proxyEndpoint = options.proxyEndpoint ?? "/api/wiki";
    this.timeoutMs = options.timeoutMs ?? 4_500;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_WIKI_CACHE_TTL_MS;
    this.nowProvider = options.nowProvider ?? (() => Date.now());
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tauriInvokeImpl = options.tauriInvokeImpl;
  }

  public buildSummaryUrl(title: string, lang: WikipediaLang): string {
    const cleanTitle = title.trim().replace(/\s+/g, "_");
    const base = WIKIPEDIA_BASE_URLS[lang];
    return validateWikipediaSummaryUrl(
      `${base}${encodeURIComponent(cleanTitle)}`,
    );
  }

  public async fetchSummary(
    rawTitle: string,
    locale: LocaleCode,
    options: WikipediaFetchOptions = {},
  ): Promise<WikipediaSummaryData | null> {
    const title = rawTitle.trim();
    const osmWiki = parseOsmWikipediaTag(options.osmWikipediaTag);
    // Skip raw coordinates, bare house numbers, or ultra-short strings (unless OSM wikipedia tag is present)
    if (
      !osmWiki &&
      (title.length < 2 ||
        /^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(title) ||
        /^\d+[號号]?$/.test(title))
    ) {
      return null;
    }

    const primaryLang: WikipediaLang = locale === "zh-TW" ? "zh" : "en";
    const country = (options.countryCode ?? "").trim().toUpperCase();
    const cacheKey = `${primaryLang}:${country}:${(options.osmWikipediaTag ?? "").toLowerCase()}:${title.toLowerCase()}`;
    const now = this.nowProvider();
    const cached = this.cache.get(cacheKey);
    if (cached && now - cached.cachedAtMs < this.cacheTtlMs) {
      return cached.data;
    }

    const candidates: Array<{ readonly lang: WikipediaLang; readonly title: string }> = [];
    const pushCandidate = (lang: WikipediaLang, candidateTitle: string) => {
      const clean = candidateTitle.trim();
      if (clean.length < 2) {
        return;
      }
      if (
        !candidates.some(
          (item) =>
            item.lang === lang &&
            item.title.toLowerCase() === clean.toLowerCase(),
        )
      ) {
        candidates.push({ lang, title: clean });
      }
    };

    // 1. Exact OSM `wikipedia` tag has highest accuracy (e.g. `ja:ルミネ`, `zh:新宿站`)
    if (osmWiki) {
      if (locale === "zh-TW" && osmWiki.lang !== "zh") {
        pushCandidate("zh", title);
      }
      pushCandidate(osmWiki.lang, osmWiki.title);
    }

    // 2. Direct title lookup in UI primary language
    pushCandidate(primaryLang, title);

    // 3. Brand/landmark core fallback (e.g. "LUMINE新宿" -> "LUMINE")
    const brandCore = extractBrandCoreTitle(title);
    if (brandCore) {
      pushCandidate(primaryLang, brandCore);
    }

    // 4. Local-country Wikipedia fallback for Japan/Korea + English fallback
    if (country === "JP") {
      pushCandidate("ja", title);
      if (brandCore) {
        pushCandidate("ja", brandCore);
      }
    } else if (country === "KR") {
      pushCandidate("ko", title);
    }
    if (primaryLang !== "en") {
      pushCandidate("en", brandCore ?? title);
    }

    // Cap upstream lookups to at most 3 attempts to remain lightweight & respectful
    let resolved: WikipediaSummaryData | null = null;
    for (const candidate of candidates.slice(0, 3)) {
      const hit = await this.fetchByLang(candidate.title, candidate.lang, locale);
      if (hit) {
        resolved = hit;
        break;
      }
    }

    this.cache.set(cacheKey, {
      data: resolved,
      cachedAtMs: this.nowProvider(),
    });
    return resolved;
  }

  public clearCache(): void {
    this.cache.clear();
  }

  private async fetchByLang(
    title: string,
    lang: WikipediaLang,
    locale: LocaleCode,
  ): Promise<WikipediaSummaryData | null> {
    try {
      const validatedUrl = this.buildSummaryUrl(title, lang);
      const raw = await this.requestJson(validatedUrl);
      if (!raw || typeof raw !== "object") {
        return null;
      }
      const payload = raw as WikipediaRestSummaryRaw;
      if (
        payload.type === "disambiguation" ||
        payload.type === "no-extract" ||
        typeof payload.extract !== "string"
      ) {
        return null;
      }
      const rawExtract = payload.extract.trim();
      if (rawExtract.length < 12) {
        return null;
      }
      const extract =
        lang === "zh" && locale === "zh-TW"
          ? convertSimplifiedToTraditionalZhTw(rawExtract)
          : rawExtract;
      const rawTitleText = (payload.title ?? title).trim();
      const normalizedTitle =
        lang === "zh" && locale === "zh-TW"
          ? convertSimplifiedToTraditionalZhTw(rawTitleText)
          : rawTitleText;
      const thumbnailUrl = sanitizeWikimediaThumbnailUrl(
        payload.thumbnail?.source,
      );
      return {
        title: normalizedTitle,
        extract,
        ...(payload.content_urls?.desktop?.page
          ? { pageUrl: payload.content_urls.desktop.page }
          : {}),
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        lang,
      };
    } catch {
      return null;
    }
  }

  private isTauriEnvironment(): boolean {
    return (
      this.isTauriRuntimeOverride ?? StorageAdapterFactory.isTauriEnvironment()
    );
  }

  private async resolveTauriInvoke(): Promise<
    <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>
  > {
    if (this.tauriInvokeImpl) {
      return this.tauriInvokeImpl;
    }
    const core = await import("@tauri-apps/api/core");
    return core.invoke;
  }

  private async requestJson(validatedUrl: string): Promise<unknown | null> {
    if (this.isTauriEnvironment()) {
      const invoke = await this.resolveTauriInvoke();
      const timeoutPromise = new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), this.timeoutMs);
      });
      const text = await Promise.race([
        invoke<string | null>("fetch_wikipedia_summary", { url: validatedUrl }),
        timeoutPromise,
      ]);
      if (!text) {
        return null;
      }
      return JSON.parse(text) as unknown;
    }

    const requestUrl =
      this.appMode === "viewer" || this.appMode === "pwa"
        ? validatedUrl
        : `${this.proxyEndpoint}?url=${encodeURIComponent(validatedUrl)}`;

    if (
      !this.hasCustomFetch &&
      requestUrl.startsWith("/") &&
      typeof window === "undefined"
    ) {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(requestUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (response.status === 404 || !response.ok) {
        return null;
      }
      return (await response.json()) as unknown;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
