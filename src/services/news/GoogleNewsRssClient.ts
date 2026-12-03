import {
  resolveFullCountryName,
  sanitizeExternalHttpsUrl,
  validateGoogleNewsRssUrl,
  type AppMode,
  type CountryCode,
  type CountryIntelTimeWindow,
  type CountryIntelTopic,
  type LocaleCode,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

interface RegionalHeadlinesEdition {
  readonly hl: string;
  readonly gl: string;
  readonly ceid: string;
}

const REGIONAL_HEADLINES_EDITIONS: Readonly<
  Record<LocaleCode, Readonly<Record<string, RegionalHeadlinesEdition>>>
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
    IE: { hl: "en-IE", gl: "IE", ceid: "IE:en" },
    IN: { hl: "en-IN", gl: "IN", ceid: "IN:en" },
    MY: { hl: "en-MY", gl: "MY", ceid: "MY:en" },
    PH: { hl: "en-PH", gl: "PH", ceid: "PH:en" },
    ZA: { hl: "en-ZA", gl: "ZA", ceid: "ZA:en" },
  },
};

export interface BuildCountryRssUrlRequest {
  readonly countryCode?: CountryCode;
  readonly countryDisplayName: string;
  readonly locale: LocaleCode;
  readonly topic?: CountryIntelTopic;
  readonly timeWindow?: CountryIntelTimeWindow;
  readonly preferRegionalHeadlines?: boolean;
}

export interface BuildPlaceRssUrlRequest {
  readonly placeQuery: string;
  readonly locale: LocaleCode;
  readonly timeWindow?: CountryIntelTimeWindow;
  readonly countryCode?: CountryCode;
}

export interface GoogleNewsRssClientOptions {
  readonly appMode?: AppMode;
  readonly isTauriRuntime?: boolean;
  readonly proxyEndpoint?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
}

const BARE_TWO_LETTER_CODE_REGEX = /^[A-Za-z]{2}$/;

/**
 * Typed error raised when Google News RSS refuses a cloud datacenter egress IP
 * (typically HTTP 503 or HTTP 429 proxied as HTTP 502 UPSTREAM_ERROR).
 */
export class GoogleNewsUpstreamBlockedError extends Error {
  public readonly statusCode: number;
  public readonly isUpstreamBlocked = true;

  public constructor(statusCode: number, message: string) {
    super(message);
    this.name = "GoogleNewsUpstreamBlockedError";
    this.statusCode = statusCode;
  }
}

/**
 * Layer 3 Specialized Service Tool:
 * Builds locale/topic/time-window-aware Google News RSS URLs (using full
 * localized country names, never bare 2-letter ISO codes) and fetches XML
 * without CORS via Tauri Rust IPC (`fetch_country_news_rss`) in desktop mode
 * or Vite Dev Middleware (`/api/news?url=...`) in Web Studio mode.
 * Gracefully disables live fetching in static `viewer` mode without throwing.
 */
export class GoogleNewsRssClient {
  private readonly appMode: AppMode;
  private readonly isTauriRuntimeOverride?: boolean;
  private readonly proxyEndpoint: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;

  public constructor(options: GoogleNewsRssClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.isTauriRuntimeOverride = options.isTauriRuntime;
    this.proxyEndpoint = options.proxyEndpoint ?? "/api/news";
    this.timeoutMs = options.timeoutMs ?? 12_000;
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tauriInvokeImpl = options.tauriInvokeImpl;
  }

  public isLiveFeedAvailable(): boolean {
    return this.appMode === "studio" || this.appMode === "pwa";
  }

  /**
   * Resolves a full localized country name suitable for Google News RSS search.
   * Expands bare ISO-2 codes (e.g., "SD" -> "蘇丹" / "Sudan") and rejects
   * unresolvable 2-letter abbreviations so queries never match unrelated acronyms.
   */
  public resolveSearchCountryName(
    countryDisplayName: string,
    locale: LocaleCode,
    countryCode?: CountryCode,
  ): string {
    const trimmedName = countryDisplayName.trim();
    const candidateCode =
      countryCode?.trim().toUpperCase() ||
      (BARE_TWO_LETTER_CODE_REGEX.test(trimmedName)
        ? trimmedName.toUpperCase()
        : "");

    if (candidateCode) {
      const resolved = resolveFullCountryName(
        candidateCode,
        locale,
        trimmedName,
      );
      if (resolved && !BARE_TWO_LETTER_CODE_REGEX.test(resolved)) {
        return resolved;
      }
    }

    if (trimmedName.length > 0 && !BARE_TWO_LETTER_CODE_REGEX.test(trimmedName)) {
      return trimmedName;
    }

    throw new Error(
      `Cannot build Google News query from bare 2-letter code "${candidateCode || trimmedName}".`,
    );
  }

  /**
   * Builds a strictly validated Google News RSS URL for a country.
   * Uses official regional top-headlines RSS for supported locale-matched
   * editions on general topic when preferred, or time-bounded full-name search
   * (`when:1d` / `when:7d` / `when:30d`) for all other queries.
   */
  public buildCountryRssUrl(request: BuildCountryRssUrlRequest): string {
    const topic = request.topic ?? "general";
    const timeWindow = request.timeWindow ?? "7d";
    const preferRegional = request.preferRegionalHeadlines ?? true;
    const normalizedCode = request.countryCode?.trim().toUpperCase() ?? "";

    if (
      preferRegional &&
      topic === "general" &&
      timeWindow !== "30d" &&
      normalizedCode.length === 2
    ) {
      const edition = REGIONAL_HEADLINES_EDITIONS[request.locale][normalizedCode];
      if (edition) {
        const regionalParams = new URLSearchParams({
          hl: edition.hl,
          gl: edition.gl,
          ceid: edition.ceid,
        });
        return validateGoogleNewsRssUrl(
          `https://news.google.com/rss?${regionalParams.toString()}`,
        );
      }
    }

    return this.buildSearchRssUrl(
      request.countryDisplayName,
      request.locale,
      topic,
      timeWindow,
      request.countryCode,
    );
  }

  /**
   * Builds a strictly validated Google News RSS search URL matching the active
   * UI locale (`zh-TW` / `en`), topic (`general` / `infrastructure`), and
   * freshness time window (`1d` / `7d` / `30d`).
   */
  public buildSearchRssUrl(
    countryDisplayName: string,
    locale: LocaleCode,
    topic: CountryIntelTopic = "general",
    timeWindow: CountryIntelTimeWindow = "7d",
    countryCode?: CountryCode,
  ): string {
    const fullCountryName = this.resolveSearchCountryName(
      countryDisplayName,
      locale,
      countryCode,
    );
    const query = this.buildTopicQuery(
      fullCountryName,
      locale,
      topic,
      timeWindow,
    );

    const params =
      locale === "zh-TW"
        ? new URLSearchParams({
            q: query,
            hl: "zh-TW",
            gl: "TW",
            ceid: "TW:zh-Hant",
          })
        : new URLSearchParams({
            q: query,
            hl: "en-US",
            gl: "US",
            ceid: "US:en",
          });

    const rawUrl = `https://news.google.com/rss/search?${params.toString()}`;
    return validateGoogleNewsRssUrl(rawUrl);
  }

  /**
   * Builds a strictly validated Google News RSS search URL targeting a named
   * landmark or organization (e.g., "中鼎集團", "大葉高島屋") bounded by the
   * active freshness window (`when:1d` / `when:7d` / `when:30d`).
   */
  public buildPlaceSearchRssUrl(request: BuildPlaceRssUrlRequest): string {
    const cleanQuery = request.placeQuery.trim();
    if (cleanQuery.length < 2) {
      throw new Error(
        `Cannot build Google News place query from too-short keyword "${cleanQuery}".`,
      );
    }

    const timeWindow = request.timeWindow ?? "7d";
    const quoted = /\s/.test(cleanQuery) ? `"${cleanQuery}"` : `"${cleanQuery}"`;
    const query = `${quoted} when:${timeWindow}`;
    const normalizedCode = request.countryCode?.trim().toUpperCase() ?? "";
    const edition =
      normalizedCode.length === 2
        ? REGIONAL_HEADLINES_EDITIONS[request.locale][normalizedCode]
        : undefined;

    const params = edition
      ? new URLSearchParams({
          q: query,
          hl: edition.hl,
          gl: edition.gl,
          ceid: edition.ceid,
        })
      : request.locale === "zh-TW"
        ? new URLSearchParams({
            q: query,
            hl: "zh-TW",
            gl: "TW",
            ceid: "TW:zh-Hant",
          })
        : new URLSearchParams({
            q: query,
            hl: "en-US",
            gl: "US",
            ceid: "US:en",
          });

    return validateGoogleNewsRssUrl(
      `https://news.google.com/rss/search?${params.toString()}`,
    );
  }

  /**
   * Fetches raw RSS XML using the environment-appropriate CORS-free channel,
   * supporting external AbortSignal cancellation for rapid location switching.
   * Returns `null` in static `viewer` mode (or when a PWA host has no `/api/news`
   * edge proxy) so deployments degrade gracefully without throwing.
   */
  public async fetchRssXml(
    rawUrl: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    if (!this.isLiveFeedAvailable()) {
      return null;
    }

    if (signal?.aborted) {
      throw new DOMException("RSS fetch cancelled by caller.", "AbortError");
    }

    const validatedUrl = validateGoogleNewsRssUrl(rawUrl);

    if (this.isTauriEnvironment()) {
      return this.fetchViaTauriCommand(validatedUrl, signal);
    }

    return this.fetchViaWebProxy(validatedUrl, signal);
  }

  /**
   * Safely opens a verified `https://` URL in the native macOS default browser
   * (Tauri) or a new tab with `noopener,noreferrer` (Web).
   */
  public async openExternalUrl(rawUrl: string): Promise<void> {
    const safeUrl = sanitizeExternalHttpsUrl(rawUrl);
    if (!safeUrl) {
      throw new Error("Blocked attempt to open an unsafe external URL.");
    }

    if (this.isTauriEnvironment()) {
      const invoke = await this.resolveTauriInvoke();
      await invoke<void>("open_external_url", { url: safeUrl });
      return;
    }

    if (typeof window !== "undefined" && typeof window.open === "function") {
      window.open(safeUrl, "_blank", "noopener,noreferrer");
    }
  }

  private buildTopicQuery(
    fullCountryName: string,
    locale: LocaleCode,
    topic: CountryIntelTopic,
    timeWindow: CountryIntelTimeWindow,
  ): string {
    const countryTerm = /\s/.test(fullCountryName)
      ? `"${fullCountryName}"`
      : fullCountryName;

    if (topic === "infrastructure") {
      if (locale === "zh-TW") {
        return `"${fullCountryName}" (資料中心 OR 能源 OR 基礎建設 OR 電力 OR 半導體) when:${timeWindow}`;
      }
      return `"${fullCountryName}" ("data center" OR energy OR infrastructure OR "power grid" OR cloud) when:${timeWindow}`;
    }

    return `${countryTerm} when:${timeWindow}`;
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

  private async fetchViaTauriCommand(
    url: string,
    externalSignal?: AbortSignal,
  ): Promise<string> {
    if (externalSignal?.aborted) {
      throw new DOMException("RSS fetch cancelled by caller.", "AbortError");
    }

    const invoke = await this.resolveTauriInvoke();
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      setTimeout(() => {
        reject(new Error("Google News RSS request timed out in desktop client."));
      }, this.timeoutMs);
    });
    const racers: Promise<string>[] = [
      invoke<string>("fetch_country_news_rss", { url }),
      timeoutPromise,
    ];
    if (externalSignal) {
      racers.push(
        new Promise<never>((_resolve, reject) => {
          externalSignal.addEventListener(
            "abort",
            () =>
              reject(
                new DOMException("RSS fetch cancelled by caller.", "AbortError"),
              ),
            { once: true },
          );
        }),
      );
    }

    try {
      return await Promise.race(racers);
    } catch (error) {
      if (externalSignal?.aborted) {
        throw error;
      }
      console.error("[GoogleNewsRssClient] Tauri RSS fetch failed:", error);
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private async fetchViaWebProxy(
    url: string,
    externalSignal?: AbortSignal,
  ): Promise<string | null> {
    if (
      !this.hasCustomFetch &&
      this.proxyEndpoint.startsWith("/") &&
      typeof window === "undefined"
    ) {
      throw new Error(
        "Relative /api/news proxy is unavailable in headless Node runtime.",
      );
    }

    if (externalSignal?.aborted) {
      throw new DOMException("RSS fetch cancelled by caller.", "AbortError");
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const proxyUrl = `${this.proxyEndpoint}?url=${encodeURIComponent(url)}`;

    try {
      const response = await this.fetchImpl(proxyUrl, {
        method: "GET",
        headers: {
          Accept: "application/rss+xml, application/xml, text/xml",
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        if (this.appMode === "pwa" && response.status === 404) {
          return null;
        }
        const errorBody = await response.text().catch(() => "");
        const isUpstreamCloudBlock =
          response.status === 503 ||
          response.status === 429 ||
          (response.status === 502 &&
            (/HTTP\s*(?:503|429)/i.test(errorBody) ||
              errorBody.includes("UPSTREAM_ERROR")));
        if (isUpstreamCloudBlock) {
          throw new GoogleNewsUpstreamBlockedError(
            response.status,
            `Google News RSS upstream blocked cloud proxy request (HTTP ${response.status}).`,
          );
        }
        throw new Error(
          `News proxy returned HTTP ${response.status} while fetching RSS feed.`,
        );
      }

      const body = await response.text();
      // Static hosts with SPA fallback return index.html instead of RSS XML when /api/news is absent
      if (this.appMode === "pwa" && /^\s*<!doctype\s+html|^\s*<html/i.test(body)) {
        return null;
      }

      return body;
    } catch (error) {
      if (externalSignal?.aborted) {
        throw error;
      }
      console.error("[GoogleNewsRssClient] Web proxy RSS fetch failed:", error);
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }
}
