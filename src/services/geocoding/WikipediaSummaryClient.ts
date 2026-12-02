import {
  validateWikipediaSummaryUrl,
  type AppMode,
  type LocaleCode,
  type WikipediaSummaryData,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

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

/**
 * Layer 3 Specialized Service Tool:
 * Best-effort, zero-API-key client fetching public landmark summaries from the
 * official Wikimedia REST v1 endpoint (`zh.wikipedia.org` / `en.wikipedia.org`).
 * Includes in-memory TTL caching (including negative 404 caching) and silently
 * resolves to `null` whenever an entry does not exist or network is unavailable.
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

  public buildSummaryUrl(title: string, lang: "zh" | "en"): string {
    const cleanTitle = title.trim().replace(/\s+/g, "_");
    const base =
      lang === "zh"
        ? "https://zh.wikipedia.org/api/rest_v1/page/summary/"
        : "https://en.wikipedia.org/api/rest_v1/page/summary/";
    return validateWikipediaSummaryUrl(
      `${base}${encodeURIComponent(cleanTitle)}`,
    );
  }

  public async fetchSummary(
    rawTitle: string,
    locale: LocaleCode,
  ): Promise<WikipediaSummaryData | null> {
    const title = rawTitle.trim();
    // Skip raw coordinates, bare house numbers, or ultra-short strings
    if (
      title.length < 2 ||
      /^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(title) ||
      /^\d+[號号]?$/.test(title)
    ) {
      return null;
    }

    const primaryLang: "zh" | "en" = locale === "zh-TW" ? "zh" : "en";
    const cacheKey = `${primaryLang}:${title.toLowerCase()}`;
    const now = this.nowProvider();
    const cached = this.cache.get(cacheKey);
    if (cached && now - cached.cachedAtMs < this.cacheTtlMs) {
      return cached.data;
    }

    const data = await this.fetchByLang(title, primaryLang);
    this.cache.set(cacheKey, {
      data,
      cachedAtMs: this.nowProvider(),
    });
    return data;
  }

  public clearCache(): void {
    this.cache.clear();
  }

  private async fetchByLang(
    title: string,
    lang: "zh" | "en",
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
      const extract = payload.extract.trim();
      if (extract.length < 12) {
        return null;
      }
      return {
        title: (payload.title ?? title).trim(),
        extract,
        ...(payload.content_urls?.desktop?.page
          ? { pageUrl: payload.content_urls.desktop.page }
          : {}),
        ...(payload.thumbnail?.source
          ? { thumbnailUrl: payload.thumbnail.source }
          : {}),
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
