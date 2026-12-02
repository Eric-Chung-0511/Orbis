import {
  GeodesicGeometryTool,
  OVERPASS_MIRROR_URLS,
  computeTravelEstimate,
  normalizeLocationCategory,
  validateOverpassUrl,
  type AppMode,
  type Coordinates,
  type LocaleCode,
  type NearbyIntentCategory,
  type NearbyPoiItem,
  type NearbyRadiusMeters,
  type TransitStopItem,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

export const OVERPASS_MAX_RESULTS = 40;
export const OVERPASS_SERVER_LIMIT = 60;
export const OVERPASS_QUERY_TIMEOUT_SEC = 12;
export const OVERPASS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface OverpassNearbyClientOptions {
  readonly appMode?: AppMode;
  readonly isTauriRuntime?: boolean;
  readonly mirrorUrls?: readonly string[];
  readonly proxyEndpoint?: string;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly nowProvider?: () => number;
  readonly isOnlineProvider?: () => boolean;
  readonly fetchImpl?: typeof fetch;
  readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
}

export interface OverpassNearbyQueryResult {
  readonly items: readonly NearbyPoiItem[];
  readonly isFromCache: boolean;
  readonly errorMessage: string | null;
  readonly resolvedMirrorUrl?: string;
  readonly aborted?: boolean;
}

export interface OverpassTransitQueryResult {
  readonly railStops: readonly TransitStopItem[];
  readonly busStops: readonly TransitStopItem[];
  readonly isFromCache: boolean;
  readonly errorMessage: string | null;
  readonly resolvedMirrorUrl?: string;
  readonly aborted?: boolean;
}

interface CachedTransitEntry {
  readonly railStops: readonly TransitStopItem[];
  readonly busStops: readonly TransitStopItem[];
  readonly cachedAtMs: number;
  readonly resolvedMirrorUrl?: string;
}

interface OverpassElementRaw {
  readonly type?: "node" | "way" | "relation";
  readonly id?: number;
  readonly lat?: number;
  readonly lon?: number;
  readonly center?: {
    readonly lat?: number;
    readonly lon?: number;
  };
  readonly tags?: Readonly<Record<string, string>>;
}

interface OverpassResponseRaw {
  readonly elements?: readonly OverpassElementRaw[];
}

interface CachedOverpassEntry {
  readonly items: readonly NearbyPoiItem[];
  readonly cachedAtMs: number;
  readonly resolvedMirrorUrl?: string;
}

function resolveElementCoordinates(
  el: OverpassElementRaw,
): Coordinates | null {
  const lon = el.lon ?? el.center?.lon;
  const lat = el.lat ?? el.center?.lat;
  if (
    typeof lon !== "number" ||
    typeof lat !== "number" ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat)
  ) {
    return null;
  }
  return [Number(lon.toFixed(5)), Number(lat.toFixed(5))];
}

function resolveElementName(
  tags: Readonly<Record<string, string>>,
  locale: LocaleCode,
): string | null {
  const candidates =
    locale === "zh-TW"
      ? [
          tags["name:zh-Hant"],
          tags["name:zh-TW"],
          tags["name:zh"],
          tags["name"],
          tags["brand:zh"],
          tags["brand"],
          tags["name:en"],
        ]
      : [
          tags["name:en"],
          tags["name"],
          tags["brand:en"],
          tags["brand"],
          tags["name:zh-Hant"],
          tags["name:zh"],
        ];

  for (const raw of candidates) {
    if (typeof raw === "string" && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return null;
}

function formatOsmAddress(tags: Readonly<Record<string, string>>): string | undefined {
  const full = tags["addr:full"]?.trim();
  if (full) {
    return full;
  }
  const parts = [
    tags["addr:city"],
    tags["addr:district"] ?? tags["addr:suburb"],
    tags["addr:street"],
    tags["addr:housenumber"],
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim());

  if (parts.length > 0) {
    return parts.join(" ");
  }
  return undefined;
}

function resolvePrimaryOsmKeyValue(tags: Readonly<Record<string, string>>): {
  readonly osmKey?: string;
  readonly osmValue?: string;
} {
  for (const key of [
    "amenity",
    "shop",
    "railway",
    "station",
    "leisure",
    "tourism",
    "building",
  ]) {
    const value = tags[key]?.trim();
    if (value) {
      return { osmKey: key, osmValue: value };
    }
  }
  return {};
}

/**
 * Layer 3 Specialized Service Tool:
 * Free, zero-API-key nearby POI discovery client backed by multiple public
 * OpenStreetMap Overpass API mirrors with automatic sequential failover:
 *   1. https://overpass-api.de/api/interpreter
 *   2. https://overpass.kumi.systems/api/interpreter
 *   3. https://maps.mail.ru/osm/tools/overpass/api/interpreter
 *
 * Uses CORS-safelisted form POST (`application/x-www-form-urlencoded;charset=UTF-8`)
 * to avoid unnecessary `OPTIONS` preflight failures in Safari/iOS PWA, enforces
 * server-side result capping (`out center 60;`), strict SSRF allowlist validation,
 * exact Haversine nearest-first sorting, 5-minute TTL cache, and clear distinction
 * between offline devices vs temporarily busy public mirrors.
 */
export class OverpassNearbyClient {
  private readonly appMode: AppMode;
  private readonly isTauriRuntimeOverride?: boolean;
  private readonly mirrorUrls: readonly string[];
  private readonly proxyEndpoint: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly nowProvider: () => number;
  private readonly isOnlineProvider: () => boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
  private readonly geodesicTool = new GeodesicGeometryTool();
  private readonly cache = new Map<string, CachedOverpassEntry>();
  private readonly transitCache = new Map<string, CachedTransitEntry>();

  public constructor(options: OverpassNearbyClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.isTauriRuntimeOverride = options.isTauriRuntime;
    this.mirrorUrls = (options.mirrorUrls ?? OVERPASS_MIRROR_URLS).map((u) =>
      validateOverpassUrl(u),
    );
    this.proxyEndpoint = options.proxyEndpoint ?? "/api/overpass";
    this.timeoutMs = options.timeoutMs ?? 13_000;
    this.cacheTtlMs = options.cacheTtlMs ?? OVERPASS_CACHE_TTL_MS;
    this.nowProvider = options.nowProvider ?? (() => Date.now());
    this.isOnlineProvider =
      options.isOnlineProvider ??
      (() =>
        typeof navigator === "undefined" || navigator.onLine !== false);
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tauriInvokeImpl = options.tauriInvokeImpl;
  }

  public getMirrorUrls(): readonly string[] {
    return this.mirrorUrls;
  }

  /**
   * Builds a lightweight, dense-urban-safe Overpass QL query with a 12-second
   * server timeout and `out center 60;` server-side truncation so polygons are
   * reduced to center coordinates and peak-hour load stays minimal.
   */
  public buildOverpassQuery(
    anchor: Coordinates,
    radiusMeters: NearbyRadiusMeters,
    intent: NearbyIntentCategory,
  ): string {
    const [lng, lat] = anchor;
    const r = Math.max(100, Math.min(5000, Math.round(radiusMeters)));
    const latStr = lat.toFixed(6);
    const lngStr = lng.toFixed(6);
    const around = `(around:${r},${latStr},${lngStr})`;

    let filters: string[];
    switch (intent) {
      case "restaurant":
        filters = [
          `nwr["amenity"~"^(restaurant|fast_food|food_court)$"]["name"]${around};`,
        ];
        break;
      case "cafe":
        filters = [`nwr["amenity"="cafe"]["name"]${around};`];
        break;
      case "convenience":
        filters = [`nwr["shop"="convenience"]["name"]${around};`];
        break;
      case "mall":
        filters = [
          `nwr["shop"~"^(department_store|mall)$"]["name"]${around};`,
        ];
        break;
      case "subway":
        filters = [
          `nwr["railway"~"^(station|subway_entrance)$"]["name"]${around};`,
          `nwr["station"="subway"]["name"]${around};`,
        ];
        break;
      case "park":
        filters = [
          `nwr["leisure"="park"]["name"]${around};`,
          `nwr["tourism"~"^(attraction|viewpoint|museum)$"]["name"]${around};`,
        ];
        break;
      case "all":
      default:
        filters = [
          `nwr["amenity"~"^(restaurant|fast_food|food_court|cafe)$"]["name"]${around};`,
          `nwr["shop"~"^(department_store|mall)$"]["name"]${around};`,
          `nwr["leisure"="park"]["name"]${around};`,
          `nwr["tourism"~"^(attraction|viewpoint|museum)$"]["name"]${around};`,
        ];
        break;
    }

    return `[out:json][timeout:${OVERPASS_QUERY_TIMEOUT_SEC}];\n(\n  ${filters.join("\n  ")}\n);\nout center ${OVERPASS_SERVER_LIMIT};`;
  }

  /**
   * Parses raw Overpass JSON elements, strips unnamed noise nodes, deduplicates
   * overlapping features with identical names, computes exact Haversine distance
   * from `anchor`, sorts strictly ascending by distance, caps at 40 items, and
   * flags index 0 as `isNearest: true`.
   */
  public parseOverpassResponse(
    raw: unknown,
    anchor: Coordinates,
    intent: NearbyIntentCategory,
    locale: LocaleCode,
    maxResults = OVERPASS_MAX_RESULTS,
  ): NearbyPoiItem[] {
    const payload = raw as OverpassResponseRaw | null | undefined;
    if (!payload || !Array.isArray(payload.elements)) {
      return [];
    }

    const dedupedByName = new Map<string, NearbyPoiItem>();

    for (const el of payload.elements) {
      const tags = el?.tags;
      if (!tags) {
        continue;
      }
      const title = resolveElementName(tags, locale);
      if (!title) {
        continue;
      }
      const coordinates = resolveElementCoordinates(el);
      if (!coordinates) {
        continue;
      }

      const distanceKm = this.geodesicTool.haversineDistanceKm(
        anchor,
        coordinates,
      );
      if (!Number.isFinite(distanceKm)) {
        continue;
      }
      const distanceMeters = Math.max(0, Math.round(distanceKm * 1000));
      const { osmKey, osmValue } = resolvePrimaryOsmKeyValue(tags);
      const normalizedCat = normalizeLocationCategory(osmKey, osmValue);
      const address = formatOsmAddress(tags);
      const openingHours = tags["opening_hours"]?.trim() || undefined;

      const candidate: NearbyPoiItem = {
        id: `osm-${el.type ?? "node"}-${el.id ?? `${coordinates[0]}-${coordinates[1]}`}`,
        title,
        coordinates,
        distanceMeters,
        isNearest: false,
        categoryLabel: normalizedCat.label,
        suggestedCategory: normalizedCat.suggestedCategory,
        intent,
        ...(address ? { address } : {}),
        ...(osmKey ? { osmKey } : {}),
        ...(osmValue ? { osmValue } : {}),
        ...(openingHours ? { openingHours } : {}),
      };

      const dedupeKey = title.toLowerCase();
      const existing = dedupedByName.get(dedupeKey);
      if (!existing || candidate.distanceMeters < existing.distanceMeters) {
        dedupedByName.set(dedupeKey, candidate);
      }
    }

    const sorted = [...dedupedByName.values()]
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, Math.max(1, maxResults));

    return sorted.map((item, idx) => ({
      ...item,
      isNearest: idx === 0,
    }));
  }

  /**
   * Executes a nearby Overpass discovery scan with 5-minute TTL cache and
   * automatic multi-mirror failover. Never throws unhandled rejections.
   */
  public async searchNearby(params: {
    readonly anchor: Coordinates;
    readonly radiusMeters: NearbyRadiusMeters;
    readonly intent: NearbyIntentCategory;
    readonly locale: LocaleCode;
    readonly forceRefresh?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<OverpassNearbyQueryResult> {
    if (params.signal?.aborted) {
      return {
        items: [],
        isFromCache: false,
        errorMessage: null,
        aborted: true,
      };
    }

    const cacheKey = this.buildCacheKey(
      params.anchor,
      params.radiusMeters,
      params.intent,
      params.locale,
    );
    const now = this.nowProvider();
    if (!params.forceRefresh) {
      const cached = this.cache.get(cacheKey);
      if (cached && now - cached.cachedAtMs < this.cacheTtlMs) {
        return {
          items: cached.items,
          isFromCache: true,
          errorMessage: null,
          ...(cached.resolvedMirrorUrl
            ? { resolvedMirrorUrl: cached.resolvedMirrorUrl }
            : {}),
        };
      }
    }

    if (!this.isOnlineProvider()) {
      return {
        items: [],
        isFromCache: false,
        errorMessage: this.formatOfflineError(params.locale),
      };
    }

    const query = this.buildOverpassQuery(
      params.anchor,
      params.radiusMeters,
      params.intent,
    );

    const mirrorErrors: string[] = [];
    for (const mirrorUrl of this.mirrorUrls) {
      if (params.signal?.aborted) {
        return {
          items: [],
          isFromCache: false,
          errorMessage: null,
          aborted: true,
        };
      }
      try {
        const rawJson = await this.executeSingleMirrorRequest(
          mirrorUrl,
          query,
          params.signal,
        );
        if (params.signal?.aborted) {
          return {
            items: [],
            isFromCache: false,
            errorMessage: null,
            aborted: true,
          };
        }
        const items = this.parseOverpassResponse(
          rawJson,
          params.anchor,
          params.intent,
          params.locale,
        );
        this.cache.set(cacheKey, {
          items,
          cachedAtMs: this.nowProvider(),
          resolvedMirrorUrl: mirrorUrl,
        });
        return {
          items,
          isFromCache: false,
          errorMessage: null,
          resolvedMirrorUrl: mirrorUrl,
        };
      } catch (error) {
        if (params.signal?.aborted) {
          return {
            items: [],
            isFromCache: false,
            errorMessage: null,
            aborted: true,
          };
        }
        const detail = error instanceof Error ? error.message : String(error);
        mirrorErrors.push(`${mirrorUrl}: ${detail}`);
        console.warn(
          `[OverpassNearbyClient] Mirror "${mirrorUrl}" failed (${detail}); trying next fallback mirror if available.`,
        );
      }
    }

    if (params.signal?.aborted) {
      return {
        items: [],
        isFromCache: false,
        errorMessage: null,
        aborted: true,
      };
    }

    // All mirrors failed — distinguish genuine device offline vs busy public mirrors
    const isOfflineNow = !this.isOnlineProvider();
    const message = isOfflineNow
      ? this.formatOfflineError(params.locale)
      : this.formatAllMirrorsBusyError(params.locale, mirrorErrors);

    return {
      items: [],
      isFromCache: false,
      errorMessage: message,
    };
  }

  /**
   * Builds a lightweight Overpass QL query for nearby MRT/rail stations (1.2 km)
   * and bus stops (500 m) around a destination coordinate.
   */
  public buildNearestTransitQuery(coordinates: Coordinates): string {
    const [lng, lat] = coordinates;
    const latStr = lat.toFixed(6);
    const lngStr = lng.toFixed(6);
    return [
      `[out:json][timeout:${OVERPASS_QUERY_TIMEOUT_SEC}];`,
      `(`,
      `  nwr["railway"~"^(station|subway_entrance|halt)$"]["name"](around:1200,${latStr},${lngStr});`,
      `  nwr["station"="subway"]["name"](around:1200,${latStr},${lngStr});`,
      `  node["highway"="bus_stop"]["name"](around:500,${latStr},${lngStr});`,
      `  node["public_transport"="platform"]["bus"="yes"]["name"](around:500,${latStr},${lngStr});`,
      `);`,
      `out center 60;`,
    ].join("\n");
  }

  /**
   * Parses raw Overpass transit elements into deduplicated top-3 rail/MRT stations
   * and top-3 bus stops sorted ascending by walking distance.
   */
  public parseNearestTransitResponse(
    raw: unknown,
    target: Coordinates,
    locale: LocaleCode,
  ): {
    readonly railStops: readonly TransitStopItem[];
    readonly busStops: readonly TransitStopItem[];
  } {
    const payload = raw as OverpassResponseRaw | null | undefined;
    if (!payload || !Array.isArray(payload.elements)) {
      return { railStops: [], busStops: [] };
    }

    const railByName = new Map<string, TransitStopItem>();
    const busByName = new Map<string, TransitStopItem>();

    for (const el of payload.elements) {
      const tags = el?.tags;
      if (!tags) {
        continue;
      }
      const name = resolveElementName(tags, locale);
      if (!name) {
        continue;
      }
      const coordinates = resolveElementCoordinates(el);
      if (!coordinates) {
        continue;
      }

      const distanceKm = this.geodesicTool.haversineDistanceKm(
        target,
        coordinates,
      );
      if (!Number.isFinite(distanceKm)) {
        continue;
      }
      const distanceMeters = Math.max(0, Math.round(distanceKm * 1000));
      const est = computeTravelEstimate(distanceKm);
      const walkMinutes = est.walkMinutes;
      const walkDistanceMeters = est.roadEstimateMeters;

      const isRail = Boolean(
        tags["railway"] === "station" ||
          tags["railway"] === "subway_entrance" ||
          tags["railway"] === "halt" ||
          tags["station"] === "subway",
      );
      const kind: "rail" | "bus" = isRail ? "rail" : "bus";
      const item: TransitStopItem = {
        id: `transit-${kind}-${el.type ?? "node"}-${el.id ?? `${coordinates[0]}-${coordinates[1]}`}`,
        name,
        kind,
        coordinates,
        distanceMeters,
        walkDistanceMeters,
        walkMinutes,
      };

      const bucket = isRail ? railByName : busByName;
      const key = name.toLowerCase();
      const prev = bucket.get(key);
      if (!prev || item.distanceMeters < prev.distanceMeters) {
        bucket.set(key, item);
      }
    }

    const railStops = [...railByName.values()]
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, 3);
    const busStops = [...busByName.values()]
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, 3);

    return { railStops, busStops };
  }

  /**
   * On-demand lookup for nearest MRT/rail stations & bus stops using the same
   * free multi-mirror Overpass failover + 5-min TTL cache.
   */
  public async searchNearestTransitStops(params: {
    readonly coordinates: Coordinates;
    readonly locale: LocaleCode;
    readonly signal?: AbortSignal;
  }): Promise<OverpassTransitQueryResult> {
    if (params.signal?.aborted) {
      return {
        railStops: [],
        busStops: [],
        isFromCache: false,
        errorMessage: null,
        aborted: true,
      };
    }

    const cacheKey = `transit:${params.coordinates[0].toFixed(3)},${params.coordinates[1].toFixed(3)}:${params.locale}`;
    const now = this.nowProvider();
    const cached = this.transitCache.get(cacheKey);
    if (cached && now - cached.cachedAtMs < this.cacheTtlMs) {
      return {
        railStops: cached.railStops,
        busStops: cached.busStops,
        isFromCache: true,
        errorMessage: null,
        ...(cached.resolvedMirrorUrl
          ? { resolvedMirrorUrl: cached.resolvedMirrorUrl }
          : {}),
      };
    }

    if (!this.isOnlineProvider()) {
      return {
        railStops: [],
        busStops: [],
        isFromCache: false,
        errorMessage: this.formatOfflineError(params.locale),
      };
    }

    const query = this.buildNearestTransitQuery(params.coordinates);
    const mirrorErrors: string[] = [];

    for (const mirrorUrl of this.mirrorUrls) {
      if (params.signal?.aborted) {
        return {
          railStops: [],
          busStops: [],
          isFromCache: false,
          errorMessage: null,
          aborted: true,
        };
      }
      try {
        const rawJson = await this.executeSingleMirrorRequest(
          mirrorUrl,
          query,
          params.signal,
        );
        if (params.signal?.aborted) {
          return {
            railStops: [],
            busStops: [],
            isFromCache: false,
            errorMessage: null,
            aborted: true,
          };
        }
        const parsed = this.parseNearestTransitResponse(
          rawJson,
          params.coordinates,
          params.locale,
        );
        this.transitCache.set(cacheKey, {
          railStops: parsed.railStops,
          busStops: parsed.busStops,
          cachedAtMs: this.nowProvider(),
          resolvedMirrorUrl: mirrorUrl,
        });
        return {
          railStops: parsed.railStops,
          busStops: parsed.busStops,
          isFromCache: false,
          errorMessage: null,
          resolvedMirrorUrl: mirrorUrl,
        };
      } catch (error) {
        if (params.signal?.aborted) {
          return {
            railStops: [],
            busStops: [],
            isFromCache: false,
            errorMessage: null,
            aborted: true,
          };
        }
        const detail = error instanceof Error ? error.message : String(error);
        mirrorErrors.push(`${mirrorUrl}: ${detail}`);
      }
    }

    const isOfflineNow = !this.isOnlineProvider();
    return {
      railStops: [],
      busStops: [],
      isFromCache: false,
      errorMessage: isOfflineNow
        ? this.formatOfflineError(params.locale)
        : this.formatAllMirrorsBusyError(params.locale, mirrorErrors),
    };
  }

  public clearCache(): void {
    this.cache.clear();
  }

  private buildCacheKey(
    anchor: Coordinates,
    radiusMeters: NearbyRadiusMeters,
    intent: NearbyIntentCategory,
    locale: LocaleCode,
  ): string {
    return `${locale}:${intent}:${radiusMeters}:${anchor[0].toFixed(3)},${anchor[1].toFixed(3)}`;
  }

  private formatOfflineError(locale: LocaleCode): string {
    return locale === "zh-TW"
      ? "裝置目前無網路連線，請確認行動網路或 Wi-Fi 後再試。"
      : "Your device appears to be offline. Please check cellular or Wi-Fi connectivity and retry.";
  }

  private formatAllMirrorsBusyError(
    locale: LocaleCode,
    mirrorErrors: readonly string[],
  ): string {
    const saw429 = mirrorErrors.some((e) => e.includes("429"));
    if (locale === "zh-TW") {
      return saw429
        ? "公開地圖伺服器暫時忙碌或限流（已自動嘗試多組備援節點），請稍候幾秒再試或改選 500m 範圍。"
        : "公開地圖伺服器暫時忙碌（已自動嘗試多組備援節點），請稍後再試或改選 500m 範圍。";
    }
    return saw429
      ? "Public OpenStreetMap servers are temporarily busy or rate-limited (all fallback mirrors tried). Please wait a few seconds or switch to 500m."
      : "Public OpenStreetMap servers are temporarily busy (all fallback mirrors tried). Please retry shortly or switch to 500m.";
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

  private async executeSingleMirrorRequest(
    mirrorUrl: string,
    query: string,
    externalSignal?: AbortSignal,
  ): Promise<unknown> {
    const validatedUrl = validateOverpassUrl(mirrorUrl);

    if (externalSignal?.aborted) {
      throw new DOMException("Nearby request cancelled by caller.", "AbortError");
    }

    if (this.isTauriEnvironment()) {
      const invoke = await this.resolveTauriInvoke();
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error("Overpass nearby query timed out in desktop client."));
        }, this.timeoutMs);
      });
      const cancelPromise = externalSignal
        ? new Promise<never>((_resolve, reject) => {
            externalSignal.addEventListener(
              "abort",
              () =>
                reject(
                  new DOMException(
                    "Nearby request cancelled by caller.",
                    "AbortError",
                  ),
                ),
              { once: true },
            );
          })
        : null;
      const racers: Promise<string>[] = [
        invoke<string>("fetch_overpass_json", { url: validatedUrl, query }),
        timeoutPromise,
      ];
      if (cancelPromise) {
        racers.push(cancelPromise);
      }
      const text = await Promise.race(racers);
      return JSON.parse(text) as unknown;
    }

    const isDirectStatic =
      this.appMode === "viewer" || this.appMode === "pwa";

    if (
      !isDirectStatic &&
      !this.hasCustomFetch &&
      this.proxyEndpoint.startsWith("/") &&
      typeof window === "undefined"
    ) {
      throw new Error(
        "Relative /api/overpass proxy is unavailable in headless Node runtime.",
      );
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      // In direct browser mode (PWA / Viewer), use a strictly CORS-safelisted simple form POST
      // with zero non-safelisted headers so Safari/iOS skips the OPTIONS preflight request.
      const response = isDirectStatic
        ? await this.fetchImpl(validatedUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            },
            body: `data=${encodeURIComponent(query)}`,
            signal: controller.signal,
          })
        : await this.fetchImpl(this.proxyEndpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({ url: validatedUrl, query }),
            signal: controller.signal,
          });

      if (response.status !== 200) {
        throw new Error(`HTTP ${response.status}`);
      }
      return (await response.json()) as unknown;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }
}
