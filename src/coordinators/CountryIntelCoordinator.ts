import {
  COUNTRY_INTEL_TIME_WINDOW_MS,
  PlaceNewsQueryBuilder,
  RssXmlParser,
  buildGoogleNewsWebSearchUrl,
  getCountryRepresentativeTimeZone,
  resolveCountryCodeFromLocation,
  resolveFullCountryName,
  type AppMode,
  type Coordinates,
  type CountryCode,
  type CountryIntelNewsScope,
  type CountryIntelState,
  type CountryIntelTimeWindow,
  type CountryIntelTopic,
  type LocaleCode,
  type NewsHeadlineItem,
  type PlaceNewsQueryPlan,
} from "../domain/index.ts";
import {
  GoogleNewsRssClient,
  GoogleNewsUpstreamBlockedError,
} from "../services/index.ts";

export const COUNTRY_INTEL_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_COUNTRY_INTEL_TIME_WINDOW: CountryIntelTimeWindow = "7d";
export const MIN_HEADLINES_FOR_1D_WINDOW = 3;

interface CachedIntelEntry {
  readonly headlines: readonly NewsHeadlineItem[];
  readonly effectiveTimeWindow: CountryIntelTimeWindow;
  readonly relaxedFromTimeWindow: CountryIntelTimeWindow | null;
  readonly newsScope: CountryIntelNewsScope;
  readonly activePlaceQuery: string | null;
  readonly fallbackFromPlaceName: string | null;
  readonly fetchedAtMs: number;
}

export interface CountryIntelCoordinatorOptions {
  readonly rssClient?: GoogleNewsRssClient;
  readonly xmlParser?: RssXmlParser;
  readonly placeQueryBuilder?: PlaceNewsQueryBuilder;
  readonly appMode?: AppMode;
  readonly cacheTtlMs?: number;
  readonly maxHeadlines?: number;
  readonly nowProvider?: () => number;
}

export interface FetchCountryIntelRequest {
  readonly countryCode: CountryCode;
  readonly countryName: string;
  readonly locale: LocaleCode;
  readonly topic: CountryIntelTopic;
  readonly timeWindow?: CountryIntelTimeWindow;
  readonly placeName?: string | null;
  readonly preferPlaceNews?: boolean;
  readonly forceRefresh?: boolean;
  readonly signal?: AbortSignal;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return error instanceof Error && error.name === "AbortError";
}

/**
 * Layer 2 Coordinator:
 * Orchestrates Country & Place Live Intel:
 * - Resolves country codes from ISO-2 codes, normalized address strings (e.g., 臺灣/台灣 -> TW),
 *   and coordinate fallbacks.
 * - Computes real-time representative local time via `Intl.DateTimeFormat`.
 * - Executes a Place-First -> Graceful Country Fallback Google News RSS pipeline:
 *   when a named landmark is selected (e.g., "中鼎集團大樓" -> "中鼎集團"), queries
 *   landmark news first and automatically falls back to national headlines when 0 stories match.
 * - Supports `AbortSignal` cancellation and maintains a 10-minute in-memory TTL cache.
 */
export class CountryIntelCoordinator {
  private readonly rssClient: GoogleNewsRssClient;
  private readonly xmlParser: RssXmlParser;
  private readonly placeQueryBuilder: PlaceNewsQueryBuilder;
  private readonly cacheTtlMs: number;
  private readonly maxHeadlines: number;
  private readonly nowProvider: () => number;
  private readonly cache = new Map<string, CachedIntelEntry>();

  public constructor(options: CountryIntelCoordinatorOptions = {}) {
    this.rssClient =
      options.rssClient ??
      new GoogleNewsRssClient({ appMode: options.appMode });
    this.xmlParser = options.xmlParser ?? new RssXmlParser();
    this.placeQueryBuilder =
      options.placeQueryBuilder ?? new PlaceNewsQueryBuilder();
    this.cacheTtlMs = options.cacheTtlMs ?? COUNTRY_INTEL_CACHE_TTL_MS;
    this.maxHeadlines = options.maxHeadlines ?? 8;
    this.nowProvider = options.nowProvider ?? (() => Date.now());
  }

  public isLiveFeedAvailable(): boolean {
    return this.rssClient.isLiveFeedAvailable();
  }

  public resolveLocationCountryCode(params: {
    readonly countryCode?: string | null;
    readonly address?: string | null;
    readonly countryName?: string | null;
    readonly coordinates?: Coordinates | null;
  }): CountryCode | null {
    return resolveCountryCodeFromLocation(params);
  }

  public buildPlaceNewsQuery(rawPlaceName?: string | null): PlaceNewsQueryPlan | null {
    return this.placeQueryBuilder.build(rawPlaceName);
  }

  public createIdleState(
    topic: CountryIntelTopic = "general",
    timeWindow: CountryIntelTimeWindow = DEFAULT_COUNTRY_INTEL_TIME_WINDOW,
  ): CountryIntelState {
    return {
      countryCode: null,
      countryName: "",
      timeZone: "UTC",
      localTimeText: "",
      topic,
      timeWindow,
      effectiveTimeWindow: timeWindow,
      relaxedFromTimeWindow: null,
      newsScope: "country",
      requestedPlaceName: null,
      activePlaceQuery: null,
      fallbackFromPlaceName: null,
      headlines: [],
      isLoading: false,
      isFromCache: false,
      isAvailable: this.isLiveFeedAvailable(),
      isUpstreamBlocked: false,
      externalNewsUrl: null,
      externalNewsTargetLabel: "",
      fetchedAtIso: null,
      errorMessage: null,
    };
  }

  /**
   * Formats live local time for the given country's representative IANA time zone
   * using pure browser/Node `Intl.DateTimeFormat` with zero external libraries.
   */
  public formatLocalTime(
    countryCode: CountryCode,
    locale: LocaleCode,
    nowMs: number = this.nowProvider(),
  ): { readonly timeZone: string; readonly localTimeText: string } {
    const timeZone = getCountryRepresentativeTimeZone(countryCode);
    const intlLocale = locale === "zh-TW" ? "zh-TW" : "en-US";
    try {
      const formatter = new Intl.DateTimeFormat(intlLocale, {
        timeZone,
        month: "short",
        day: "numeric",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZoneName: "short",
      });
      return {
        timeZone,
        localTimeText: formatter.format(new Date(nowMs)),
      };
    } catch {
      return {
        timeZone: "UTC",
        localTimeText: new Date(nowMs).toUTCString(),
      };
    }
  }

  /**
   * Builds an immediate loading state (preserving instant local time and target
   * place context) before the async RSS fetch resolves.
   */
  public createLoadingState(
    request: FetchCountryIntelRequest,
  ): CountryIntelState {
    const code = request.countryCode.trim().toUpperCase();
    const resolvedName =
      resolveFullCountryName(code, request.locale, request.countryName) ??
      request.countryName;
    const timeWindow = request.timeWindow ?? DEFAULT_COUNTRY_INTEL_TIME_WINDOW;
    const { timeZone, localTimeText } = this.formatLocalTime(
      code,
      request.locale,
    );
    const placePlan = this.placeQueryBuilder.build(request.placeName);
    const preferPlace =
      Boolean(placePlan) && request.preferPlaceNews !== false;
    const portal = this.buildExternalNewsPortal({
      countryCode: code,
      countryName: resolvedName,
      locale: request.locale,
      topic: request.topic,
      placeQuery: preferPlace ? placePlan?.coreQuery ?? null : null,
    });

    return {
      countryCode: code,
      countryName: resolvedName,
      timeZone,
      localTimeText,
      topic: request.topic,
      timeWindow,
      effectiveTimeWindow: timeWindow,
      relaxedFromTimeWindow: null,
      newsScope: preferPlace ? "place" : "country",
      requestedPlaceName: placePlan?.originalName ?? null,
      activePlaceQuery: placePlan?.coreQuery ?? null,
      fallbackFromPlaceName: null,
      headlines: [],
      isLoading: this.isLiveFeedAvailable(),
      isFromCache: false,
      isAvailable: this.isLiveFeedAvailable(),
      isUpstreamBlocked: false,
      externalNewsUrl: portal.url,
      externalNewsTargetLabel: portal.label,
      fetchedAtIso: null,
      errorMessage: null,
    };
  }

  public async fetchCountryIntel(
    request: FetchCountryIntelRequest,
  ): Promise<CountryIntelState> {
    const code = request.countryCode.trim().toUpperCase();
    const resolvedName =
      resolveFullCountryName(code, request.locale, request.countryName) ??
      request.countryName;
    const timeWindow = request.timeWindow ?? DEFAULT_COUNTRY_INTEL_TIME_WINDOW;
    const nowMs = this.nowProvider();
    const { timeZone, localTimeText } = this.formatLocalTime(
      code,
      request.locale,
      nowMs,
    );

    const placePlan = this.placeQueryBuilder.build(request.placeName);
    const shouldAttemptPlaceFirst =
      Boolean(placePlan) && request.preferPlaceNews !== false;
    const countryPortal = this.buildExternalNewsPortal({
      countryCode: code,
      countryName: resolvedName,
      locale: request.locale,
      topic: request.topic,
      placeQuery: null,
    });
    const placePortal =
      shouldAttemptPlaceFirst && placePlan
        ? this.buildExternalNewsPortal({
            countryCode: code,
            countryName: resolvedName,
            locale: request.locale,
            topic: request.topic,
            placeQuery: placePlan.coreQuery,
          })
        : countryPortal;

    if (!this.isLiveFeedAvailable()) {
      return {
        countryCode: code,
        countryName: resolvedName,
        timeZone,
        localTimeText,
        topic: request.topic,
        timeWindow,
        effectiveTimeWindow: timeWindow,
        relaxedFromTimeWindow: null,
        newsScope: shouldAttemptPlaceFirst ? "place" : "country",
        requestedPlaceName: placePlan?.originalName ?? null,
        activePlaceQuery: placePlan?.coreQuery ?? null,
        fallbackFromPlaceName: null,
        headlines: [],
        isLoading: false,
        isFromCache: false,
        isAvailable: false,
        isUpstreamBlocked: false,
        externalNewsUrl: placePortal.url,
        externalNewsTargetLabel: placePortal.label,
        fetchedAtIso: null,
        errorMessage: null,
      };
    }

    const cacheKey = this.buildCacheKey(
      code,
      request.locale,
      request.topic,
      timeWindow,
      shouldAttemptPlaceFirst ? placePlan?.coreQuery ?? null : null,
    );
    const cached = this.cache.get(cacheKey);
    if (
      !request.forceRefresh &&
      cached &&
      nowMs - cached.fetchedAtMs < this.cacheTtlMs
    ) {
      const cachedPortal =
        cached.newsScope === "place" && cached.activePlaceQuery
          ? this.buildExternalNewsPortal({
              countryCode: code,
              countryName: resolvedName,
              locale: request.locale,
              topic: request.topic,
              placeQuery: cached.activePlaceQuery,
            })
          : countryPortal;
      return {
        countryCode: code,
        countryName: resolvedName,
        timeZone,
        localTimeText,
        topic: request.topic,
        timeWindow,
        effectiveTimeWindow: cached.effectiveTimeWindow,
        relaxedFromTimeWindow: cached.relaxedFromTimeWindow,
        newsScope: cached.newsScope,
        requestedPlaceName: placePlan?.originalName ?? null,
        activePlaceQuery: cached.activePlaceQuery ?? placePlan?.coreQuery ?? null,
        fallbackFromPlaceName: cached.fallbackFromPlaceName,
        headlines: cached.headlines,
        isLoading: false,
        isFromCache: true,
        isAvailable: true,
        isUpstreamBlocked: false,
        externalNewsUrl: cachedPortal.url,
        externalNewsTargetLabel: cachedPortal.label,
        fetchedAtIso: new Date(cached.fetchedAtMs).toISOString(),
        errorMessage: null,
      };
    }

    let fallbackFromPlaceName: string | null = null;
    try {
      // Stage 1: Attempt landmark-specific Google News RSS first when an eligible place is selected
      if (shouldAttemptPlaceFirst && placePlan) {
        const placeUrl = this.rssClient.buildPlaceSearchRssUrl({
          placeQuery: placePlan.coreQuery,
          locale: request.locale,
          timeWindow,
          countryCode: code,
        });
        const placeXml = await this.rssClient.fetchRssXml(
          placeUrl,
          request.signal,
        );
        if (request.signal?.aborted) {
          return this.createLoadingState(request);
        }
        if (placeXml === null) {
          return {
            countryCode: code,
            countryName: resolvedName,
            timeZone,
            localTimeText,
            topic: request.topic,
            timeWindow,
            effectiveTimeWindow: timeWindow,
            relaxedFromTimeWindow: null,
            newsScope: "place",
            requestedPlaceName: placePlan.originalName,
            activePlaceQuery: placePlan.coreQuery,
            fallbackFromPlaceName: null,
            headlines: [],
            isLoading: false,
            isFromCache: false,
            isAvailable: false,
            isUpstreamBlocked: false,
            externalNewsUrl: placePortal.url,
            externalNewsTargetLabel: placePortal.label,
            fetchedAtIso: null,
            errorMessage: null,
          };
        }

        const placeFetchedAtMs = this.nowProvider();
        const placeHeadlines = this.xmlParser.parse(placeXml, {
          maxItems: this.maxHeadlines,
          maxAgeMs: COUNTRY_INTEL_TIME_WINDOW_MS[timeWindow],
          nowMs: placeFetchedAtMs,
          deduplicate: true,
        });

        if (placeHeadlines.length > 0) {
          this.cache.set(cacheKey, {
            headlines: placeHeadlines,
            effectiveTimeWindow: timeWindow,
            relaxedFromTimeWindow: null,
            newsScope: "place",
            activePlaceQuery: placePlan.coreQuery,
            fallbackFromPlaceName: null,
            fetchedAtMs: placeFetchedAtMs,
          });
          return {
            countryCode: code,
            countryName: resolvedName,
            timeZone,
            localTimeText,
            topic: request.topic,
            timeWindow,
            effectiveTimeWindow: timeWindow,
            relaxedFromTimeWindow: null,
            newsScope: "place",
            requestedPlaceName: placePlan.originalName,
            activePlaceQuery: placePlan.coreQuery,
            fallbackFromPlaceName: null,
            headlines: placeHeadlines,
            isLoading: false,
            isFromCache: false,
            isAvailable: true,
            isUpstreamBlocked: false,
            externalNewsUrl: placePortal.url,
            externalNewsTargetLabel: placePortal.label,
            fetchedAtIso: new Date(placeFetchedAtMs).toISOString(),
            errorMessage: null,
          };
        }

        // Zero recent stories for this landmark -> gracefully fall back to country headlines
        fallbackFromPlaceName = placePlan.originalName;
      }

      // Stage 2: Fetch country headlines (direct or seamless fallback from 0-result place query)
      const countryCacheKey = this.buildCacheKey(
        code,
        request.locale,
        request.topic,
        timeWindow,
        null,
      );
      const cachedCountry = this.cache.get(countryCacheKey);
      if (
        !request.forceRefresh &&
        cachedCountry &&
        this.nowProvider() - cachedCountry.fetchedAtMs < this.cacheTtlMs
      ) {
        if (fallbackFromPlaceName) {
          this.cache.set(cacheKey, {
            headlines: cachedCountry.headlines,
            effectiveTimeWindow: cachedCountry.effectiveTimeWindow,
            relaxedFromTimeWindow: cachedCountry.relaxedFromTimeWindow,
            newsScope: "country",
            activePlaceQuery: placePlan?.coreQuery ?? null,
            fallbackFromPlaceName,
            fetchedAtMs: cachedCountry.fetchedAtMs,
          });
        }
        return {
          countryCode: code,
          countryName: resolvedName,
          timeZone,
          localTimeText,
          topic: request.topic,
          timeWindow,
          effectiveTimeWindow: cachedCountry.effectiveTimeWindow,
          relaxedFromTimeWindow: cachedCountry.relaxedFromTimeWindow,
          newsScope: "country",
          requestedPlaceName: placePlan?.originalName ?? null,
          activePlaceQuery: placePlan?.coreQuery ?? null,
          fallbackFromPlaceName,
          headlines: cachedCountry.headlines,
          isLoading: false,
          isFromCache: true,
          isAvailable: true,
          isUpstreamBlocked: false,
          externalNewsUrl: countryPortal.url,
          externalNewsTargetLabel: countryPortal.label,
          fetchedAtIso: new Date(cachedCountry.fetchedAtMs).toISOString(),
          errorMessage: null,
        };
      }

      const rssUrl = this.rssClient.buildCountryRssUrl({
        countryCode: code,
        countryDisplayName: resolvedName,
        locale: request.locale,
        topic: request.topic,
        timeWindow,
      });
      const xml = await this.rssClient.fetchRssXml(rssUrl, request.signal);
      if (request.signal?.aborted) {
        return this.createLoadingState(request);
      }
      if (xml === null) {
        return {
          countryCode: code,
          countryName: resolvedName,
          timeZone,
          localTimeText,
          topic: request.topic,
          timeWindow,
          effectiveTimeWindow: timeWindow,
          relaxedFromTimeWindow: null,
          newsScope: "country",
          requestedPlaceName: placePlan?.originalName ?? null,
          activePlaceQuery: placePlan?.coreQuery ?? null,
          fallbackFromPlaceName,
          headlines: [],
          isLoading: false,
          isFromCache: false,
          isAvailable: false,
          isUpstreamBlocked: false,
          externalNewsUrl: countryPortal.url,
          externalNewsTargetLabel: countryPortal.label,
          fetchedAtIso: null,
          errorMessage: null,
        };
      }

      const fetchedAtMs = this.nowProvider();
      let headlines = this.xmlParser.parse(xml, {
        maxItems: this.maxHeadlines,
        maxAgeMs: COUNTRY_INTEL_TIME_WINDOW_MS[timeWindow],
        nowMs: fetchedAtMs,
        deduplicate: true,
      });
      let effectiveTimeWindow: CountryIntelTimeWindow = timeWindow;
      let relaxedFromTimeWindow: CountryIntelTimeWindow | null = null;

      // Auto-relax 1d window to 7d when fewer than 3 fresh stories exist
      if (
        timeWindow === "1d" &&
        headlines.length < MIN_HEADLINES_FOR_1D_WINDOW &&
        !request.signal?.aborted
      ) {
        const relaxedResult = await this.fetchRelaxedSevenDayHeadlines(
          code,
          resolvedName,
          request.locale,
          request.topic,
          Boolean(request.forceRefresh),
          fetchedAtMs,
          rssUrl,
          request.signal,
        );
        if (relaxedResult && relaxedResult.length > headlines.length) {
          headlines = relaxedResult;
          effectiveTimeWindow = "7d";
          relaxedFromTimeWindow = "1d";
        }
      }

      this.cache.set(countryCacheKey, {
        headlines,
        effectiveTimeWindow,
        relaxedFromTimeWindow,
        newsScope: "country",
        activePlaceQuery: null,
        fallbackFromPlaceName: null,
        fetchedAtMs,
      });
      if (cacheKey !== countryCacheKey) {
        this.cache.set(cacheKey, {
          headlines,
          effectiveTimeWindow,
          relaxedFromTimeWindow,
          newsScope: "country",
          activePlaceQuery: placePlan?.coreQuery ?? null,
          fallbackFromPlaceName,
          fetchedAtMs,
        });
      }

      return {
        countryCode: code,
        countryName: resolvedName,
        timeZone,
        localTimeText,
        topic: request.topic,
        timeWindow,
        effectiveTimeWindow,
        relaxedFromTimeWindow,
        newsScope: "country",
        requestedPlaceName: placePlan?.originalName ?? null,
        activePlaceQuery: placePlan?.coreQuery ?? null,
        fallbackFromPlaceName,
        headlines,
        isLoading: false,
        isFromCache: false,
        isAvailable: true,
        isUpstreamBlocked: false,
        externalNewsUrl: countryPortal.url,
        externalNewsTargetLabel: countryPortal.label,
        fetchedAtIso: new Date(fetchedAtMs).toISOString(),
        errorMessage: null,
      };
    } catch (error) {
      if (isAbortError(error, request.signal)) {
        return this.createLoadingState(request);
      }
      const isUpstreamBlocked = error instanceof GoogleNewsUpstreamBlockedError;
      const keepPlaceScope =
        shouldAttemptPlaceFirst && Boolean(placePlan) && !fallbackFromPlaceName;
      const activePortal = keepPlaceScope ? placePortal : countryPortal;
      return {
        countryCode: code,
        countryName: resolvedName,
        timeZone,
        localTimeText,
        topic: request.topic,
        timeWindow,
        effectiveTimeWindow: timeWindow,
        relaxedFromTimeWindow: null,
        newsScope: keepPlaceScope ? "place" : "country",
        requestedPlaceName: placePlan?.originalName ?? null,
        activePlaceQuery: placePlan?.coreQuery ?? null,
        fallbackFromPlaceName,
        headlines: [],
        isLoading: false,
        isFromCache: false,
        isAvailable: true,
        isUpstreamBlocked,
        externalNewsUrl: activePortal.url,
        externalNewsTargetLabel: activePortal.label,
        fetchedAtIso: null,
        errorMessage:
          error instanceof Error ? error.message : "Failed to load news feed.",
      };
    }
  }

  public async openExternalUrl(url: string): Promise<void> {
    await this.rssClient.openExternalUrl(url);
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public getCacheSize(): number {
    return this.cache.size;
  }

  private async fetchRelaxedSevenDayHeadlines(
    countryCode: CountryCode,
    countryName: string,
    locale: LocaleCode,
    topic: CountryIntelTopic,
    forceRefresh: boolean,
    nowMs: number,
    initialUrl: string,
    signal?: AbortSignal,
  ): Promise<readonly NewsHeadlineItem[] | null> {
    const fallbackCacheKey = this.buildCacheKey(
      countryCode,
      locale,
      topic,
      "7d",
      null,
    );
    const cachedSevenDay = this.cache.get(fallbackCacheKey);
    if (
      !forceRefresh &&
      cachedSevenDay &&
      nowMs - cachedSevenDay.fetchedAtMs < this.cacheTtlMs
    ) {
      return cachedSevenDay.headlines;
    }

    try {
      const wasRegionalFeed = !initialUrl.includes("/rss/search");
      const sevenDayUrl = this.rssClient.buildCountryRssUrl({
        countryCode,
        countryDisplayName: countryName,
        locale,
        topic,
        timeWindow: "7d",
        preferRegionalHeadlines: !wasRegionalFeed,
      });
      const xml = await this.rssClient.fetchRssXml(sevenDayUrl, signal);
      if (xml === null || signal?.aborted) {
        return null;
      }

      const parsedAtMs = this.nowProvider();
      const sevenDayHeadlines = this.xmlParser.parse(xml, {
        maxItems: this.maxHeadlines,
        maxAgeMs: COUNTRY_INTEL_TIME_WINDOW_MS["7d"],
        nowMs: parsedAtMs,
        deduplicate: true,
      });

      this.cache.set(fallbackCacheKey, {
        headlines: sevenDayHeadlines,
        effectiveTimeWindow: "7d",
        relaxedFromTimeWindow: null,
        newsScope: "country",
        activePlaceQuery: null,
        fallbackFromPlaceName: null,
        fetchedAtMs: parsedAtMs,
      });
      return sevenDayHeadlines;
    } catch {
      return null;
    }
  }

  private buildExternalNewsPortal(params: {
    readonly countryCode: CountryCode;
    readonly countryName: string;
    readonly locale: LocaleCode;
    readonly topic: CountryIntelTopic;
    readonly placeQuery: string | null;
  }): { readonly url: string | null; readonly label: string } {
    if (params.placeQuery && params.placeQuery.trim().length > 0) {
      const cleanPlace = params.placeQuery.trim();
      return {
        label: cleanPlace,
        url: buildGoogleNewsWebSearchUrl({
          query: cleanPlace,
          locale: params.locale,
          countryCode: params.countryCode,
        }),
      };
    }

    const cleanCountry = params.countryName.trim() || params.countryCode;
    const query =
      params.topic === "infrastructure"
        ? params.locale === "zh-TW"
          ? `${cleanCountry} 資料中心 能源 基礎建設`
          : `${cleanCountry} data center energy infrastructure`
        : cleanCountry;

    return {
      label: cleanCountry,
      url: buildGoogleNewsWebSearchUrl({
        query,
        locale: params.locale,
        countryCode: params.countryCode,
      }),
    };
  }

  private buildCacheKey(
    countryCode: string,
    locale: LocaleCode,
    topic: CountryIntelTopic,
    timeWindow: CountryIntelTimeWindow,
    placeQuery: string | null,
  ): string {
    if (placeQuery) {
      return `place:${countryCode}:${locale}:${timeWindow}:${placeQuery.toLowerCase()}`;
    }
    return `country:${countryCode}:${locale}:${topic}:${timeWindow}`;
  }
}
