import type {
  AppMode,
  Coordinates,
  GeocodingResult,
  LocaleCode,
  ReverseGeocodingPrefill,
} from "../domain/index.ts";
import { PhotonGeocodingClient } from "../services/index.ts";

export const GEOCODING_DEBOUNCE_MS = 350;
export const GEOCODING_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

interface CachedSearchEntry {
  readonly results: readonly GeocodingResult[];
  readonly cachedAtMs: number;
}

interface CachedReverseEntry {
  readonly result: ReverseGeocodingPrefill | null;
  readonly cachedAtMs: number;
}

export interface GeocodingCoordinatorOptions {
  readonly client?: PhotonGeocodingClient;
  readonly appMode?: AppMode;
  readonly debounceMs?: number;
  readonly cacheTtlMs?: number;
  readonly nowProvider?: () => number;
}

export interface SearchPlacesOptions {
  readonly biasCenter?: Coordinates;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates Cmd+K global place search (with 350ms debounce, viewport
 * location bias, and short-term memory cache) and non-blocking background
 * reverse geocoding via PhotonGeocodingClient.
 */
export class GeocodingCoordinator {
  private readonly client: PhotonGeocodingClient;
  private readonly debounceMs: number;
  private readonly cacheTtlMs: number;
  private readonly nowProvider: () => number;
  private readonly searchCache = new Map<string, CachedSearchEntry>();
  private readonly reverseCache = new Map<string, CachedReverseEntry>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingResolve: ((results: readonly GeocodingResult[]) => void) | null =
    null;

  public constructor(options: GeocodingCoordinatorOptions = {}) {
    this.client =
      options.client ??
      new PhotonGeocodingClient({ appMode: options.appMode });
    this.debounceMs = options.debounceMs ?? GEOCODING_DEBOUNCE_MS;
    this.cacheTtlMs = options.cacheTtlMs ?? GEOCODING_CACHE_TTL_MS;
    this.nowProvider = options.nowProvider ?? (() => Date.now());
  }

  /**
   * Debounced global search (350ms default) to avoid hammering upstream geocoders
   * while typing in the Cmd+K modal.
   */
  public searchPlacesDebounced(
    query: string,
    locale: LocaleCode,
    limit = 6,
    options: SearchPlacesOptions = {},
  ): Promise<readonly GeocodingResult[]> {
    const trimmed = query.trim();
    this.cancelPendingDebounce();

    if (trimmed.length < 2) {
      return Promise.resolve([]);
    }

    const cacheKey = this.buildSearchCacheKey(
      trimmed,
      locale,
      limit,
      options.biasCenter,
    );
    const cached = this.getCachedSearch(cacheKey);
    if (cached) {
      return Promise.resolve(cached);
    }

    return new Promise<readonly GeocodingResult[]>((resolve, reject) => {
      this.pendingResolve = resolve;
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        this.pendingResolve = null;
        void this.searchPlaces(trimmed, locale, limit, options).then(
          resolve,
          reject,
        );
      }, this.debounceMs);
    });
  }

  /**
   * Immediate global search with short-term memory caching and optional
   * geographic location bias toward the current map viewport center.
   */
  public async searchPlaces(
    query: string,
    locale: LocaleCode,
    limit = 6,
    options: SearchPlacesOptions = {},
  ): Promise<readonly GeocodingResult[]> {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return [];
    }

    const cacheKey = this.buildSearchCacheKey(
      trimmed,
      locale,
      limit,
      options.biasCenter,
    );
    const cached = this.getCachedSearch(cacheKey);
    if (cached) {
      return cached;
    }

    const results = await this.client.search(trimmed, locale, limit, {
      biasCenter: options.biasCenter,
    });
    this.searchCache.set(cacheKey, {
      results,
      cachedAtMs: this.nowProvider(),
    });
    return results;
  }

  /**
   * Background reverse geocoding for map-click coordinate picking and
   * arbitrary building inspection. Uses 5-decimal precision (~1m) so adjacent
   * buildings resolve distinct addresses while caching repeated clicks.
   */
  public async reverseGeocode(
    lng: number,
    lat: number,
    locale: LocaleCode,
  ): Promise<ReverseGeocodingPrefill | null> {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return null;
    }

    const cacheKey = `${locale}:${lng.toFixed(5)},${lat.toFixed(5)}`;
    const now = this.nowProvider();
    const cached = this.reverseCache.get(cacheKey);
    if (cached && now - cached.cachedAtMs < this.cacheTtlMs) {
      return cached.result;
    }

    try {
      const result = await this.client.reverse(lng, lat, locale);
      this.reverseCache.set(cacheKey, {
        result,
        cachedAtMs: this.nowProvider(),
      });
      return result;
    } catch {
      return null;
    }
  }

  public cancelPendingDebounce(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pendingResolve) {
      this.pendingResolve([]);
      this.pendingResolve = null;
    }
  }

  public clearCache(): void {
    this.searchCache.clear();
    this.reverseCache.clear();
  }

  private getCachedSearch(
    cacheKey: string,
  ): readonly GeocodingResult[] | null {
    const entry = this.searchCache.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (this.nowProvider() - entry.cachedAtMs >= this.cacheTtlMs) {
      this.searchCache.delete(cacheKey);
      return null;
    }
    return entry.results;
  }

  private buildSearchCacheKey(
    query: string,
    locale: LocaleCode,
    limit: number,
    biasCenter?: Coordinates,
  ): string {
    // Quantize bias center to ~0.1 deg (~11km) so small pans reuse cached results
    const biasKey =
      biasCenter &&
      Number.isFinite(biasCenter[0]) &&
      Number.isFinite(biasCenter[1])
        ? `${biasCenter[0].toFixed(1)},${biasCenter[1].toFixed(1)}`
        : "global";
    return `${locale}:${limit}:${biasKey}:${query.toLowerCase()}`;
  }
}
