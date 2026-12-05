import type {
  AppMode,
  Coordinates,
  GeocodingResult,
  LocaleCode,
  ReverseGeocodingPrefill,
  SearchHistoryEntry,
} from "../domain/index.ts";
import { PhotonGeocodingClient } from "../services/index.ts";

export const GEOCODING_DEBOUNCE_MS = 350;
export const GEOCODING_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const SEARCH_HISTORY_MAX_ITEMS = 10;
export const SEARCH_HISTORY_STORAGE_KEY = "orbis.search.history.v1";

export interface SearchHistoryStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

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
  readonly historyStorage?: SearchHistoryStorageLike | null;
  readonly historyStorageKey?: string;
  readonly maxHistoryItems?: number;
}

export interface SearchPlacesOptions {
  readonly biasCenter?: Coordinates;
}

function resolveDefaultHistoryStorage(): SearchHistoryStorageLike | null {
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
    // Ignore restricted private browsing storage access
  }
  return null;
}

function isValidStoredHistoryEntry(raw: unknown): raw is SearchHistoryEntry {
  if (!raw || typeof raw !== "object") {
    return false;
  }
  const item = raw as Record<string, unknown>;
  if (
    typeof item["id"] !== "string" ||
    item["id"].trim().length === 0 ||
    typeof item["query"] !== "string" ||
    typeof item["searchedAtIso"] !== "string" ||
    !item["result"] ||
    typeof item["result"] !== "object"
  ) {
    return false;
  }
  const res = item["result"] as Record<string, unknown>;
  return (
    typeof res["id"] === "string" &&
    typeof res["title"] === "string" &&
    res["title"].trim().length > 0 &&
    typeof res["lng"] === "number" &&
    Number.isFinite(res["lng"]) &&
    typeof res["lat"] === "number" &&
    Number.isFinite(res["lat"]) &&
    typeof res["countryCode"] === "string" &&
    typeof res["city"] === "string" &&
    typeof res["subtitle"] === "string" &&
    (res["provider"] === "photon" || res["provider"] === "nominatim")
  );
}

/**
 * Layer 2 Coordinator:
 * Orchestrates Cmd+K global place search (with 350ms debounce, viewport
 * location bias, short-term memory cache, and bounded 10-item local search
 * history) and non-blocking background reverse geocoding via PhotonGeocodingClient.
 */
export class GeocodingCoordinator {
  private readonly client: PhotonGeocodingClient;
  private readonly debounceMs: number;
  private readonly cacheTtlMs: number;
  private readonly nowProvider: () => number;
  private readonly historyStorage: SearchHistoryStorageLike | null;
  private readonly historyStorageKey: string;
  private readonly maxHistoryItems: number;
  private readonly searchCache = new Map<string, CachedSearchEntry>();
  private readonly reverseCache = new Map<string, CachedReverseEntry>();
  private searchHistory: SearchHistoryEntry[] = [];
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
    this.historyStorage =
      options.historyStorage !== undefined
        ? options.historyStorage
        : resolveDefaultHistoryStorage();
    this.historyStorageKey =
      options.historyStorageKey ?? SEARCH_HISTORY_STORAGE_KEY;
    this.maxHistoryItems = Math.max(
      1,
      Math.min(50, options.maxHistoryItems ?? SEARCH_HISTORY_MAX_ITEMS),
    );
    this.searchHistory = this.loadPersistedHistory();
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

  public getSearchHistory(): readonly SearchHistoryEntry[] {
    return this.searchHistory;
  }

  /**
   * Records a selected search result into the local-only bounded history
   * (newest first, deduplicated by ID or same normalized title + coordinates,
   * capped at 10 items). Never uploaded to any remote server.
   */
  public recordSearchHistory(
    result: GeocodingResult,
    rawQuery?: string,
  ): readonly SearchHistoryEntry[] {
    const cleanTitle = result.title.trim();
    if (!cleanTitle || !Number.isFinite(result.lng) || !Number.isFinite(result.lat)) {
      return this.searchHistory;
    }

    const queryText = (rawQuery ?? "").trim() || cleanTitle;
    const normTitle = cleanTitle.toLowerCase();
    const nowIso = new Date(this.nowProvider()).toISOString();

    const filtered = this.searchHistory.filter((entry) => {
      if (entry.result.id === result.id) {
        return false;
      }
      const sameTitle = entry.result.title.trim().toLowerCase() === normTitle;
      const nearCoords =
        Math.abs(entry.result.lng - result.lng) < 0.0002 &&
        Math.abs(entry.result.lat - result.lat) < 0.0002;
      return !(sameTitle && nearCoords);
    });

    const newEntry: SearchHistoryEntry = {
      id: result.id || `hist-${this.nowProvider()}-${result.lng.toFixed(4)}-${result.lat.toFixed(4)}`,
      query: queryText,
      result,
      searchedAtIso: nowIso,
    };

    this.searchHistory = [newEntry, ...filtered].slice(0, this.maxHistoryItems);
    this.persistHistory();
    return this.searchHistory;
  }

  public removeSearchHistoryItem(id: string): readonly SearchHistoryEntry[] {
    const next = this.searchHistory.filter((entry) => entry.id !== id);
    if (next.length === this.searchHistory.length) {
      return this.searchHistory;
    }
    this.searchHistory = next;
    this.persistHistory();
    return this.searchHistory;
  }

  public clearSearchHistory(): readonly SearchHistoryEntry[] {
    if (this.searchHistory.length === 0) {
      return this.searchHistory;
    }
    this.searchHistory = [];
    this.persistHistory();
    return this.searchHistory;
  }

  private loadPersistedHistory(): SearchHistoryEntry[] {
    if (!this.historyStorage) {
      return [];
    }
    try {
      const raw = this.historyStorage.getItem(this.historyStorageKey);
      if (!raw) {
        return [];
      }
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed
        .filter(isValidStoredHistoryEntry)
        .slice(0, this.maxHistoryItems);
    } catch {
      return [];
    }
  }

  private persistHistory(): void {
    if (!this.historyStorage) {
      return;
    }
    try {
      if (
        this.searchHistory.length === 0 &&
        typeof this.historyStorage.removeItem === "function"
      ) {
        this.historyStorage.removeItem(this.historyStorageKey);
        return;
      }
      this.historyStorage.setItem(
        this.historyStorageKey,
        JSON.stringify(this.searchHistory),
      );
    } catch {
      // Ignore storage quota or private mode write errors
    }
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
