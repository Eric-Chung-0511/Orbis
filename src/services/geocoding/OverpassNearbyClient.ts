import {
  GeodesicGeometryTool,
  OVERPASS_MIRROR_URLS,
  computeTravelEstimate,
  normalizeLocationCategory,
  resolveLocalizedOsmName,
  validateOverpassUrl,
  type AppMode,
  type Coordinates,
  type LocaleCode,
  type NearbyIntentCategory,
  type NearbyPoiItem,
  type NearbyRadiusMeters,
  type OsmVenueDetails,
  type TransitStopItem,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

export const OVERPASS_MAX_RESULTS = 40;
export const OVERPASS_SERVER_LIMIT = 60;
export const OVERPASS_QUERY_TIMEOUT_SEC = 8;
export const OVERPASS_DEFAULT_TIMEOUT_MS = 6_500;
export const OVERPASS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OVERPASS_COOLDOWN_RATE_LIMIT_MS = 120_000; // 120s cooldown on HTTP 429
export const OVERPASS_COOLDOWN_FAILURE_MS = 60_000; // 60s cooldown on 503/504/timeout/network
export const OVERPASS_PERSISTENT_CACHE_MAX_ENTRIES = 30;
export const OVERPASS_PERSISTENT_CACHE_STORAGE_KEY = "orbis.overpass.cache.v1";

/**
 * Minimal Web Storage-compatible interface for short-TTL public Overpass cache
 * persistence across mobile PWA reloads and background evictions.
 */
export interface OverpassPersistentStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface OverpassMirrorHealthState {
  readonly mirrorUrl: string;
  readonly cooldownUntilMs: number;
  readonly lastHealthyAtMs: number;
  readonly consecutiveFailures: number;
}

export interface OverpassNearbyClientOptions {
  readonly appMode?: AppMode;
  readonly isTauriRuntime?: boolean;
  readonly mirrorUrls?: readonly string[];
  readonly proxyEndpoint?: string;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly rateLimitCooldownMs?: number;
  readonly failureCooldownMs?: number;
  readonly persistentCacheMaxEntries?: number;
  readonly persistentStorageKey?: string;
  readonly persistentStorage?: OverpassPersistentStorageLike | null;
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
  readonly isOfflineError?: boolean;
  readonly resolvedMirrorUrl?: string;
  readonly aborted?: boolean;
}

export interface OverpassTransitQueryResult {
  readonly railStops: readonly TransitStopItem[];
  readonly busStops: readonly TransitStopItem[];
  readonly isFromCache: boolean;
  readonly errorMessage: string | null;
  readonly isOfflineError?: boolean;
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

interface PersistentCacheRecord {
  readonly kind: "nearby" | "transit";
  readonly cachedAtMs: number;
  readonly resolvedMirrorUrl?: string;
  readonly items?: readonly NearbyPoiItem[];
  readonly railStops?: readonly TransitStopItem[];
  readonly busStops?: readonly TransitStopItem[];
}

interface PersistentCacheEnvelope {
  readonly version: 1;
  readonly entries: Record<string, PersistentCacheRecord>;
}

interface MutableMirrorHealth {
  cooldownUntilMs: number;
  lastHealthyAtMs: number;
  consecutiveFailures: number;
}

class OverpassHttpStatusError extends Error {
  public readonly statusCode: number;

  public constructor(statusCode: number) {
    super(`HTTP ${statusCode}`);
    this.name = "OverpassHttpStatusError";
    this.statusCode = statusCode;
  }
}

function resolveDefaultPersistentStorage(): OverpassPersistentStorageLike | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const storage = window.localStorage;
    if (
      storage &&
      typeof storage.getItem === "function" &&
      typeof storage.setItem === "function"
    ) {
      return storage;
    }
  } catch {
    // Safari Private Browsing or sandboxed iframe may block localStorage access
  }
  return null;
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
  return resolveLocalizedOsmName(tags, locale);
}

function formatOsmAddress(
  tags: Readonly<Record<string, string>>,
): string | undefined {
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

function extractHttpStatusCode(error: unknown): number | null {
  if (error instanceof OverpassHttpStatusError) {
    return error.statusCode;
  }
  const message = error instanceof Error ? error.message : String(error);
  const match = /\bHTTP\s+(\d{3})\b/i.exec(message);
  if (match && match[1]) {
    const code = Number.parseInt(match[1], 10);
    if (Number.isFinite(code)) {
      return code;
    }
  }
  return null;
}

/**
 * Layer 3 Specialized Service Tool:
 * Free, zero-API-key nearby POI discovery client backed by multiple public
 * OpenStreetMap Overpass API mirrors with polite sequential failover,
 * per-mirror Circuit Breaker + sticky healthy mirror selection, mobile-friendly
 * 6.5s timeout (`[timeout:8]`), and a bounded 10-minute persistent cache
 * (<= 30 public OSM entries, zero user PII).
 */
export class OverpassNearbyClient {
  private readonly appMode: AppMode;
  private readonly isTauriRuntimeOverride?: boolean;
  private readonly mirrorUrls: readonly string[];
  private readonly proxyEndpoint: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly rateLimitCooldownMs: number;
  private readonly failureCooldownMs: number;
  private readonly persistentCacheMaxEntries: number;
  private readonly persistentStorageKey: string;
  private readonly persistentStorage: OverpassPersistentStorageLike | null;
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
  private readonly venueDetailsCache = new Map<
    string,
    { readonly data: OsmVenueDetails | null; readonly cachedAtMs: number }
  >();
  private readonly mirrorHealth = new Map<string, MutableMirrorHealth>();

  public constructor(options: OverpassNearbyClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.isTauriRuntimeOverride = options.isTauriRuntime;
    this.mirrorUrls = (options.mirrorUrls ?? OVERPASS_MIRROR_URLS).map((u) =>
      validateOverpassUrl(u),
    );
    this.proxyEndpoint = options.proxyEndpoint ?? "/api/overpass";
    this.timeoutMs = options.timeoutMs ?? OVERPASS_DEFAULT_TIMEOUT_MS;
    this.cacheTtlMs = options.cacheTtlMs ?? OVERPASS_CACHE_TTL_MS;
    this.rateLimitCooldownMs =
      options.rateLimitCooldownMs ?? OVERPASS_COOLDOWN_RATE_LIMIT_MS;
    this.failureCooldownMs =
      options.failureCooldownMs ?? OVERPASS_COOLDOWN_FAILURE_MS;
    this.persistentCacheMaxEntries = Math.max(
      1,
      options.persistentCacheMaxEntries ??
        OVERPASS_PERSISTENT_CACHE_MAX_ENTRIES,
    );
    this.persistentStorageKey =
      options.persistentStorageKey ?? OVERPASS_PERSISTENT_CACHE_STORAGE_KEY;
    this.persistentStorage =
      options.persistentStorage !== undefined
        ? options.persistentStorage
        : resolveDefaultPersistentStorage();
    this.nowProvider = options.nowProvider ?? (() => Date.now());
    this.isOnlineProvider =
      options.isOnlineProvider ??
      (() =>
        typeof navigator === "undefined" || navigator.onLine !== false);
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tauriInvokeImpl = options.tauriInvokeImpl;

    for (const url of this.mirrorUrls) {
      this.mirrorHealth.set(url, {
        cooldownUntilMs: 0,
        lastHealthyAtMs: 0,
        consecutiveFailures: 0,
      });
    }
  }

  public getMirrorUrls(): readonly string[] {
    return this.mirrorUrls;
  }

  public getMirrorHealthSnapshot(): readonly OverpassMirrorHealthState[] {
    return this.mirrorUrls.map((mirrorUrl) => {
      const state = this.mirrorHealth.get(mirrorUrl);
      return {
        mirrorUrl,
        cooldownUntilMs: state?.cooldownUntilMs ?? 0,
        lastHealthyAtMs: state?.lastHealthyAtMs ?? 0,
        consecutiveFailures: state?.consecutiveFailures ?? 0,
      };
    });
  }

  /**
   * Builds a lightweight, mobile-friendly Overpass QL query with an 8-second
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
   * Executes a nearby Overpass discovery scan with 10-minute memory + bounded
   * persistent cache and polite sequential multi-mirror Circuit Breaker failover.
   * Never throws unhandled rejections.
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
      const memCached = this.cache.get(cacheKey);
      if (memCached && now - memCached.cachedAtMs < this.cacheTtlMs) {
        return {
          items: memCached.items,
          isFromCache: true,
          errorMessage: null,
          ...(memCached.resolvedMirrorUrl
            ? { resolvedMirrorUrl: memCached.resolvedMirrorUrl }
            : {}),
        };
      }

      const persisted = this.readPersistentNearbyEntry(cacheKey, now);
      if (persisted) {
        this.cache.set(cacheKey, persisted);
        return {
          items: persisted.items,
          isFromCache: true,
          errorMessage: null,
          ...(persisted.resolvedMirrorUrl
            ? { resolvedMirrorUrl: persisted.resolvedMirrorUrl }
            : {}),
        };
      }
    }

    if (!this.isOnlineProvider()) {
      return {
        items: [],
        isFromCache: false,
        errorMessage: this.formatOfflineError(params.locale),
        isOfflineError: true,
      };
    }

    const query = this.buildOverpassQuery(
      params.anchor,
      params.radiusMeters,
      params.intent,
    );

    const candidateMirrors = this.selectMirrorsForAttempt(now);
    const mirrorErrors: string[] = [];

    for (const mirrorUrl of candidateMirrors) {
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
        const completedAt = this.nowProvider();
        this.markMirrorHealthy(mirrorUrl, completedAt);
        const items = this.parseOverpassResponse(
          rawJson,
          params.anchor,
          params.intent,
          params.locale,
        );
        const entry: CachedOverpassEntry = {
          items,
          cachedAtMs: completedAt,
          resolvedMirrorUrl: mirrorUrl,
        };
        this.cache.set(cacheKey, entry);
        this.writePersistentEntry(cacheKey, {
          kind: "nearby",
          cachedAtMs: completedAt,
          resolvedMirrorUrl: mirrorUrl,
          items,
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
        this.markMirrorFailed(mirrorUrl, error, this.nowProvider());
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

    // All candidate mirrors failed — distinguish genuine device offline vs busy public mirrors
    const isOfflineNow = !this.isOnlineProvider();
    const message = isOfflineNow
      ? this.formatOfflineError(params.locale)
      : this.formatAllMirrorsBusyError(params.locale, mirrorErrors);

    return {
      items: [],
      isFromCache: false,
      errorMessage: message,
      isOfflineError: isOfflineNow,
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
   * free multi-mirror Overpass Circuit Breaker + 10-minute memory/persistent cache.
   */
  public async searchNearestTransitStops(params: {
    readonly coordinates: Coordinates;
    readonly locale: LocaleCode;
    readonly forceRefresh?: boolean;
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
    if (!params.forceRefresh) {
      const memCached = this.transitCache.get(cacheKey);
      if (memCached && now - memCached.cachedAtMs < this.cacheTtlMs) {
        return {
          railStops: memCached.railStops,
          busStops: memCached.busStops,
          isFromCache: true,
          errorMessage: null,
          ...(memCached.resolvedMirrorUrl
            ? { resolvedMirrorUrl: memCached.resolvedMirrorUrl }
            : {}),
        };
      }

      const persisted = this.readPersistentTransitEntry(cacheKey, now);
      if (persisted) {
        this.transitCache.set(cacheKey, persisted);
        return {
          railStops: persisted.railStops,
          busStops: persisted.busStops,
          isFromCache: true,
          errorMessage: null,
          ...(persisted.resolvedMirrorUrl
            ? { resolvedMirrorUrl: persisted.resolvedMirrorUrl }
            : {}),
        };
      }
    }

    if (!this.isOnlineProvider()) {
      return {
        railStops: [],
        busStops: [],
        isFromCache: false,
        errorMessage: this.formatOfflineError(params.locale),
        isOfflineError: true,
      };
    }

    const query = this.buildNearestTransitQuery(params.coordinates);
    const candidateMirrors = this.selectMirrorsForAttempt(now);
    const mirrorErrors: string[] = [];

    for (const mirrorUrl of candidateMirrors) {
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
        const completedAt = this.nowProvider();
        this.markMirrorHealthy(mirrorUrl, completedAt);
        const parsed = this.parseNearestTransitResponse(
          rawJson,
          params.coordinates,
          params.locale,
        );
        const entry: CachedTransitEntry = {
          railStops: parsed.railStops,
          busStops: parsed.busStops,
          cachedAtMs: completedAt,
          resolvedMirrorUrl: mirrorUrl,
        };
        this.transitCache.set(cacheKey, entry);
        this.writePersistentEntry(cacheKey, {
          kind: "transit",
          cachedAtMs: completedAt,
          resolvedMirrorUrl: mirrorUrl,
          railStops: parsed.railStops,
          busStops: parsed.busStops,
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
        this.markMirrorFailed(mirrorUrl, error, this.nowProvider());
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
      isOfflineError: isOfflineNow,
    };
  }

  /**
   * Lightweight, cached single-point OSM venue metadata lookup (opening hours,
   * website, floor level, cuisine, accessibility, and OSM `wikipedia` tag)
   * using the existing free Overpass mirrors. Silently resolves to `null` on
   * offline / timeout / headless test environments.
   */
  public async fetchVenueDetails(params: {
    readonly coordinates: Coordinates;
    readonly title?: string;
    readonly signal?: AbortSignal;
  }): Promise<OsmVenueDetails | null> {
    if (params.signal?.aborted) {
      return null;
    }
    if (!this.hasCustomFetch && typeof window === "undefined") {
      return null;
    }

    const [lng, lat] = params.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return null;
    }

    const cleanTitle = (params.title ?? "").trim().toLowerCase();
    const cacheKey = `venue:${lng.toFixed(4)},${lat.toFixed(4)}:${cleanTitle}`;
    const now = this.nowProvider();
    const cached = this.venueDetailsCache.get(cacheKey);
    if (cached && now - cached.cachedAtMs < this.cacheTtlMs) {
      return cached.data;
    }

    if (!this.isOnlineProvider()) {
      return null;
    }

    const query = [
      "[out:json][timeout:6];",
      `(nwr(around:45,${lat.toFixed(6)},${lng.toFixed(6)})["name"];);`,
      "out center tags 12;",
    ].join("");

    const candidateMirrors = this.selectMirrorsForAttempt(now).slice(0, 2);
    for (const mirrorUrl of candidateMirrors) {
      if (params.signal?.aborted) {
        return null;
      }
      try {
        const rawJson = await this.executeSingleMirrorRequest(
          mirrorUrl,
          query,
          params.signal,
        );
        const completedAt = this.nowProvider();
        this.markMirrorHealthy(mirrorUrl, completedAt);
        const details = this.extractBestVenueDetails(
          rawJson,
          params.coordinates,
          params.title ?? "",
        );
        this.venueDetailsCache.set(cacheKey, {
          data: details,
          cachedAtMs: completedAt,
        });
        return details;
      } catch (error) {
        this.markMirrorFailed(mirrorUrl, error, this.nowProvider());
      }
    }

    return null;
  }

  private extractBestVenueDetails(
    raw: unknown,
    anchor: Coordinates,
    targetTitle: string,
  ): OsmVenueDetails | null {
    const parsed = raw as {
      readonly elements?: ReadonlyArray<{
        readonly lat?: number;
        readonly lon?: number;
        readonly center?: { readonly lat?: number; readonly lon?: number };
        readonly tags?: Readonly<Record<string, string>>;
      }>;
    };
    const elements = parsed?.elements;
    if (!Array.isArray(elements) || elements.length === 0) {
      return null;
    }

    const normTarget = targetTitle.trim().toLowerCase().replace(/\s+/g, "");
    let bestTags: Readonly<Record<string, string>> | null = null;
    let bestScore = -1;

    for (const el of elements) {
      const tags = el?.tags;
      if (!tags) {
        continue;
      }
      const elLat = el.lat ?? el.center?.lat;
      const elLon = el.lon ?? el.center?.lon;
      const distMeters =
        typeof elLat === "number" && typeof elLon === "number"
          ? this.geodesicTool.haversineDistanceKm(anchor, [elLon, elLat]) * 1000
          : 45;

      const candidateNames = [
        tags["name"],
        tags["name:zh-Hant"],
        tags["name:zh"],
        tags["name:en"],
        tags["name:ja"],
        tags["name:ko"],
        tags["brand"],
      ]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .map((v) => v.trim().toLowerCase().replace(/\s+/g, ""));

      let score = Math.max(0, 45 - distMeters);
      if (normTarget.length >= 2) {
        if (candidateNames.some((n) => n === normTarget)) {
          score += 120;
        } else if (
          candidateNames.some(
            (n) => n.includes(normTarget) || normTarget.includes(n),
          )
        ) {
          score += 65;
        }
      }
      if (tags["opening_hours"]) score += 18;
      if (tags["website"] || tags["contact:website"]) score += 14;
      if (tags["wikipedia"]) score += 12;
      if (tags["shop"] || tags["amenity"] || tags["tourism"]) score += 10;

      if (score > bestScore) {
        bestScore = score;
        bestTags = tags;
      }
    }

    if (!bestTags) {
      return null;
    }

    const rawWebsite = (
      bestTags["website"] ??
      bestTags["contact:website"] ??
      ""
    ).trim();
    const safeWebsite = /^https?:\/\/[^\s]+$/i.test(rawWebsite)
      ? rawWebsite
      : undefined;
    const openingHours = bestTags["opening_hours"]?.trim() || undefined;
    const phone = (bestTags["phone"] ?? bestTags["contact:phone"] ?? "").trim() || undefined;
    const level = bestTags["level"]?.trim() || undefined;
    const rawCuisine = bestTags["cuisine"]?.trim();
    const cuisine = rawCuisine
      ? rawCuisine
          .split(/[;,]/)
          .map((item) => item.trim().replace(/_/g, " "))
          .filter(Boolean)
          .slice(0, 3)
          .join(" · ")
      : undefined;
    const rawWheelchair = bestTags["wheelchair"]?.trim().toLowerCase();
    const wheelchair: "yes" | "limited" | "no" | undefined =
      rawWheelchair === "yes" ||
      rawWheelchair === "limited" ||
      rawWheelchair === "no"
        ? rawWheelchair
        : undefined;
    const osmWikipediaTag = bestTags["wikipedia"]?.trim() || undefined;
    const brand = bestTags["brand"]?.trim() || undefined;

    let osmKey: string | undefined;
    let osmValue: string | undefined;
    for (const key of ["shop", "amenity", "tourism", "leisure", "railway", "building"] as const) {
      const val = bestTags[key]?.trim();
      if (val && val !== "yes") {
        osmKey = key;
        osmValue = val;
        break;
      }
    }

    if (
      !openingHours &&
      !safeWebsite &&
      !phone &&
      !level &&
      !cuisine &&
      !wheelchair &&
      !osmWikipediaTag &&
      !osmValue
    ) {
      return null;
    }

    return {
      ...(openingHours ? { openingHours } : {}),
      ...(safeWebsite ? { website: safeWebsite } : {}),
      ...(phone ? { phone } : {}),
      ...(level ? { level } : {}),
      ...(cuisine ? { cuisine } : {}),
      ...(wheelchair ? { wheelchair } : {}),
      ...(osmKey ? { osmKey } : {}),
      ...(osmValue ? { osmValue } : {}),
      ...(osmWikipediaTag ? { osmWikipediaTag } : {}),
      ...(brand ? { brand } : {}),
    };
  }

  public clearCache(): void {
    this.cache.clear();
    this.transitCache.clear();
    this.venueDetailsCache.clear();
    if (this.persistentStorage) {
      try {
        if (typeof this.persistentStorage.removeItem === "function") {
          this.persistentStorage.removeItem(this.persistentStorageKey);
        } else {
          this.persistentStorage.setItem(
            this.persistentStorageKey,
            JSON.stringify({ version: 1, entries: {} }),
          );
        }
      } catch {
        // Ignore storage restrictions
      }
    }
  }

  private selectMirrorsForAttempt(nowMs: number): string[] {
    const healthy: Array<{
      readonly url: string;
      readonly originalIndex: number;
      readonly lastHealthyAtMs: number;
    }> = [];
    const cooling: Array<{
      readonly url: string;
      readonly originalIndex: number;
      readonly cooldownUntilMs: number;
    }> = [];

    this.mirrorUrls.forEach((url, index) => {
      const state = this.mirrorHealth.get(url);
      const cooldownUntilMs = state?.cooldownUntilMs ?? 0;
      const lastHealthyAtMs = state?.lastHealthyAtMs ?? 0;
      if (cooldownUntilMs <= nowMs) {
        healthy.push({ url, originalIndex: index, lastHealthyAtMs });
      } else {
        cooling.push({ url, originalIndex: index, cooldownUntilMs });
      }
    });

    if (healthy.length > 0) {
      // Sticky healthy mirror first (most recent success), then preserve default mirror order
      healthy.sort((a, b) => {
        if (b.lastHealthyAtMs !== a.lastHealthyAtMs) {
          return b.lastHealthyAtMs - a.lastHealthyAtMs;
        }
        return a.originalIndex - b.originalIndex;
      });
      return healthy.map((entry) => entry.url);
    }

    // All mirrors are currently cooling down: gently probe only the single mirror
    // whose cooldown expires earliest so we never permanently lock out or flood mirrors.
    cooling.sort((a, b) => {
      if (a.cooldownUntilMs !== b.cooldownUntilMs) {
        return a.cooldownUntilMs - b.cooldownUntilMs;
      }
      return a.originalIndex - b.originalIndex;
    });
    return cooling[0] ? [cooling[0].url] : [];
  }

  private markMirrorHealthy(mirrorUrl: string, nowMs: number): void {
    const current = this.mirrorHealth.get(mirrorUrl);
    if (current) {
      current.cooldownUntilMs = 0;
      current.lastHealthyAtMs = nowMs;
      current.consecutiveFailures = 0;
    } else {
      this.mirrorHealth.set(mirrorUrl, {
        cooldownUntilMs: 0,
        lastHealthyAtMs: nowMs,
        consecutiveFailures: 0,
      });
    }
  }

  private markMirrorFailed(
    mirrorUrl: string,
    error: unknown,
    nowMs: number,
  ): void {
    const statusCode = extractHttpStatusCode(error);
    const cooldownDuration =
      statusCode === 429 ? this.rateLimitCooldownMs : this.failureCooldownMs;
    const current = this.mirrorHealth.get(mirrorUrl);
    if (current) {
      current.cooldownUntilMs = nowMs + cooldownDuration;
      current.consecutiveFailures += 1;
    } else {
      this.mirrorHealth.set(mirrorUrl, {
        cooldownUntilMs: nowMs + cooldownDuration,
        lastHealthyAtMs: 0,
        consecutiveFailures: 1,
      });
    }
  }

  private readPersistentEnvelope(): PersistentCacheEnvelope {
    if (!this.persistentStorage) {
      return { version: 1, entries: {} };
    }
    try {
      const raw = this.persistentStorage.getItem(this.persistentStorageKey);
      if (!raw) {
        return { version: 1, entries: {} };
      }
      const parsed = JSON.parse(raw) as Partial<PersistentCacheEnvelope> | null;
      if (
        !parsed ||
        parsed.version !== 1 ||
        typeof parsed.entries !== "object" ||
        parsed.entries === null
      ) {
        return { version: 1, entries: {} };
      }
      return {
        version: 1,
        entries: { ...parsed.entries },
      };
    } catch {
      return { version: 1, entries: {} };
    }
  }

  private readPersistentNearbyEntry(
    cacheKey: string,
    nowMs: number,
  ): CachedOverpassEntry | null {
    const envelope = this.readPersistentEnvelope();
    const record = envelope.entries[cacheKey];
    if (
      !record ||
      record.kind !== "nearby" ||
      typeof record.cachedAtMs !== "number" ||
      !Array.isArray(record.items)
    ) {
      return null;
    }
    if (nowMs - record.cachedAtMs >= this.cacheTtlMs) {
      return null;
    }
    return {
      items: record.items,
      cachedAtMs: record.cachedAtMs,
      ...(record.resolvedMirrorUrl
        ? { resolvedMirrorUrl: record.resolvedMirrorUrl }
        : {}),
    };
  }

  private readPersistentTransitEntry(
    cacheKey: string,
    nowMs: number,
  ): CachedTransitEntry | null {
    const envelope = this.readPersistentEnvelope();
    const record = envelope.entries[cacheKey];
    if (
      !record ||
      record.kind !== "transit" ||
      typeof record.cachedAtMs !== "number" ||
      !Array.isArray(record.railStops) ||
      !Array.isArray(record.busStops)
    ) {
      return null;
    }
    if (nowMs - record.cachedAtMs >= this.cacheTtlMs) {
      return null;
    }
    return {
      railStops: record.railStops,
      busStops: record.busStops,
      cachedAtMs: record.cachedAtMs,
      ...(record.resolvedMirrorUrl
        ? { resolvedMirrorUrl: record.resolvedMirrorUrl }
        : {}),
    };
  }

  private writePersistentEntry(
    cacheKey: string,
    record: PersistentCacheRecord,
  ): void {
    if (!this.persistentStorage) {
      return;
    }
    try {
      const nowMs = this.nowProvider();
      const envelope = this.readPersistentEnvelope();
      const freshEntries: Array<[string, PersistentCacheRecord]> = [];

      for (const [key, entry] of Object.entries(envelope.entries)) {
        if (key === cacheKey) {
          continue;
        }
        if (
          entry &&
          typeof entry.cachedAtMs === "number" &&
          nowMs - entry.cachedAtMs < this.cacheTtlMs
        ) {
          freshEntries.push([key, entry]);
        }
      }

      freshEntries.push([cacheKey, record]);

      // Enforce strict entry cap by evicting oldest cachedAtMs entries first
      if (freshEntries.length > this.persistentCacheMaxEntries) {
        freshEntries.sort((a, b) => a[1].cachedAtMs - b[1].cachedAtMs);
        freshEntries.splice(
          0,
          freshEntries.length - this.persistentCacheMaxEntries,
        );
      }

      const nextEntries: Record<string, PersistentCacheRecord> = {};
      for (const [key, entry] of freshEntries) {
        nextEntries[key] = entry;
      }

      this.persistentStorage.setItem(
        this.persistentStorageKey,
        JSON.stringify({
          version: 1,
          entries: nextEntries,
        }),
      );
    } catch {
      // Gracefully ignore storage quota or Safari Private Browsing failures
    }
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
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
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
        throw new OverpassHttpStatusError(response.status);
      }
      return (await response.json()) as unknown;
    } catch (error) {
      if (timedOut && !externalSignal?.aborted) {
        throw new Error(
          `Overpass mirror timed out after ${this.timeoutMs}ms.`,
        );
      }
      throw error;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }
}
