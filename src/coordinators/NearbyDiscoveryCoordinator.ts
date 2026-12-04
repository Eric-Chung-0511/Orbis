import {
  GeodesicGeometryTool,
  RandomPlacePicker,
  type AppMode,
  type Coordinates,
  type GeocodingResult,
  type LocaleCode,
  type NearbyAnchor,
  type NearbyDiscoveryState,
  type NearbyIntentCategory,
  type NearbyOverlayRenderData,
  type NearbyPoiItem,
  type NearbyRadiusMeters,
  type NearbyResultSource,
  type TransitLookupState,
} from "../domain/index.ts";
import { OverpassNearbyClient } from "../services/index.ts";

export const NEARBY_INTENT_DEBOUNCE_MS = 250;

export interface NearbyDiscoveryCoordinatorOptions {
  readonly appMode?: AppMode;
  readonly client?: OverpassNearbyClient;
  readonly geodesicTool?: GeodesicGeometryTool;
  readonly randomPicker?: RandomPlacePicker;
  readonly debounceMs?: number;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates the Nearby Discovery & Inspiration Radar workflow:
 * - Idle-first design: opening the radar or setting an anchor marks the map
 *   and waits for an explicit category tap before issuing any Overpass query.
 * - Full race-condition & rapid-tap protection: 250ms debounce, immediate
 *   `AbortController.abort()` cancellation of superseded in-flight requests,
 *   and monotonically increasing `requestSeq` token guarding state writes.
 * - Geodesic radar circle geometry generation for NearbyRadarLayerRenderer.
 * - Anti-repeat random inspiration pick (`pickRandomNearby`) directly from results.
 */
export class NearbyDiscoveryCoordinator {
  private readonly client: OverpassNearbyClient;
  private readonly geodesicTool: GeodesicGeometryTool;
  private readonly randomPicker: RandomPlacePicker;
  private readonly debounceMs: number;

  private isOpen = false;
  private anchor: NearbyAnchor | null = null;
  private intent: NearbyIntentCategory | null = null;
  private hasSearched = false;
  private radiusMeters: NearbyRadiusMeters = 500;
  private results: readonly NearbyPoiItem[] = [];
  private resultSource: NearbyResultSource = null;
  private fallbackNotice: string | null = null;
  private isLoading = false;
  private errorMessage: string | null = null;
  private isFromCache = false;
  private selectedNearbyId: string | null = null;
  private lastRandomPickedId: string | null = null;
  private lastUpdatedAt: string | null = null;
  private requestSeq = 0;
  private lastSearchOutcome: {
    readonly requestId: number;
    readonly aborted: boolean;
    readonly isOffline: boolean;
    readonly hadError: boolean;
  } = {
    requestId: 0,
    aborted: false,
    isOffline: false,
    hadError: false,
  };
  private activeAbortController: AbortController | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingDebounceResolve: ((state: NearbyDiscoveryState) => void) | null =
    null;

  private transitState: TransitLookupState = {
    targetKey: null,
    coordinates: null,
    isLoading: false,
    railStops: [],
    busStops: [],
    errorMessage: null,
    isFromCache: false,
  };
  private transitSeq = 0;
  private transitAbortController: AbortController | null = null;

  public constructor(options: NearbyDiscoveryCoordinatorOptions = {}) {
    this.client =
      options.client ?? new OverpassNearbyClient({ appMode: options.appMode });
    this.geodesicTool = options.geodesicTool ?? new GeodesicGeometryTool();
    this.randomPicker = options.randomPicker ?? new RandomPlacePicker();
    this.debounceMs = options.debounceMs ?? NEARBY_INTENT_DEBOUNCE_MS;
  }

  public getState(): NearbyDiscoveryState {
    return {
      isOpen: this.isOpen,
      anchor: this.anchor,
      intent: this.intent,
      hasSearched: this.hasSearched,
      activeRequestId: this.requestSeq,
      radiusMeters: this.radiusMeters,
      results: this.results,
      resultSource: this.resultSource,
      fallbackNotice: this.fallbackNotice,
      isLoading: this.isLoading,
      errorMessage: this.errorMessage,
      isFromCache: this.isFromCache,
      selectedNearbyId: this.selectedNearbyId,
      lastRandomPickedId: this.lastRandomPickedId,
      lastUpdatedAt: this.lastUpdatedAt,
    };
  }

  public getLastSearchOutcome(): {
    readonly requestId: number;
    readonly aborted: boolean;
    readonly isOffline: boolean;
    readonly hadError: boolean;
  } {
    return this.lastSearchOutcome;
  }

  public getOverlayRenderData(): NearbyOverlayRenderData {
    const isVisible = Boolean(
      this.anchor && (this.isOpen || this.results.length > 0),
    );
    const radiusPolygon =
      isVisible && this.anchor
        ? this.geodesicTool.createCirclePolygon(
            this.anchor.coordinates,
            this.radiusMeters / 1000,
            64,
          )
        : null;

    return {
      isVisible,
      anchor: this.anchor?.coordinates ?? null,
      anchorLabel: this.anchor?.label ?? "",
      radiusMeters: this.radiusMeters,
      radiusPolygon,
      items: isVisible ? this.results : [],
      selectedNearbyId: this.selectedNearbyId,
    };
  }

  public setOpen(open: boolean): void {
    this.isOpen = open;
  }

  /**
   * Sets the radar anchor and transitions cleanly to idle state (`intent = null`)
   * without triggering an automatic Overpass request. Any previous in-flight
   * query is immediately aborted.
   */
  public setAnchor(anchor: NearbyAnchor | null): void {
    this.abortInFlight();
    this.anchor = anchor;
    this.intent = null;
    this.hasSearched = false;
    this.results = [];
    this.resultSource = null;
    this.fallbackNotice = null;
    this.isLoading = false;
    this.isFromCache = false;
    this.selectedNearbyId = null;
    this.lastRandomPickedId = null;
    this.errorMessage = null;
    this.lastUpdatedAt = null;
    this.randomPicker.reset();
  }

  public setIntent(intent: NearbyIntentCategory | null): void {
    this.abortInFlight();
    this.intent = intent;
    this.selectedNearbyId = null;
    this.lastRandomPickedId = null;
    this.errorMessage = null;
    this.fallbackNotice = null;
    this.randomPicker.reset();
  }

  public setRadius(radiusMeters: NearbyRadiusMeters): void {
    if (this.radiusMeters === radiusMeters) {
      return;
    }
    this.abortInFlight();
    this.radiusMeters = radiusMeters;
    this.selectedNearbyId = null;
    this.lastRandomPickedId = null;
    this.errorMessage = null;
    this.fallbackNotice = null;
    this.randomPicker.reset();
  }

  public selectPoi(poiId: string | null): NearbyPoiItem | null {
    this.selectedNearbyId = poiId;
    if (!poiId) {
      return null;
    }
    return this.results.find((item) => item.id === poiId) ?? null;
  }

  public getById(poiId: string): NearbyPoiItem | null {
    return this.results.find((item) => item.id === poiId) ?? null;
  }

  /**
   * Immediately cancels any pending debounce timer and aborts any active
   * in-flight Overpass network connection via `AbortController.abort()`.
   */
  public abortInFlight(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pendingDebounceResolve) {
      const resolve = this.pendingDebounceResolve;
      this.pendingDebounceResolve = null;
      resolve(this.getState());
    }
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.isLoading = false;
  }

  /**
   * Executes a guarded Overpass search for the currently selected `intent` and
   * `anchor`. Supports optional 250ms debounce to coalesce rapid category clicks,
   * cancels any previous in-flight request via `AbortController`, and verifies
   * `requestId === this.requestSeq` before mutating state so stale responses can
   * never overwrite newer selections.
   */
  public async executeSearch(
    locale: LocaleCode,
    options: {
      readonly forceRefresh?: boolean;
      readonly debounce?: boolean;
      readonly onLoadingStart?: () => void;
    } = {},
  ): Promise<NearbyDiscoveryState> {
    if (!this.anchor || !this.intent) {
      return this.getState();
    }

    this.abortInFlight();

    const targetAnchor = this.anchor;
    const targetIntent = this.intent;
    const targetRadius = this.radiusMeters;
    const myRequestId = ++this.requestSeq;

    this.isLoading = true;
    this.hasSearched = true;
    this.errorMessage = null;
    this.fallbackNotice = null;
    options.onLoadingStart?.();

    const waitMs = options.debounce ? this.debounceMs : 0;
    if (waitMs > 0) {
      const proceeded = await new Promise<boolean>((resolve) => {
        this.pendingDebounceResolve = () => resolve(false);
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null;
          this.pendingDebounceResolve = null;
          resolve(true);
        }, waitMs);
      });
      if (!proceeded || myRequestId !== this.requestSeq) {
        if (myRequestId === this.requestSeq) {
          this.lastSearchOutcome = {
            requestId: myRequestId,
            aborted: true,
            isOffline: false,
            hadError: false,
          };
        }
        return this.getState();
      }
    }

    const controller = new AbortController();
    this.activeAbortController = controller;

    const response = await this.client.searchNearby({
      anchor: targetAnchor.coordinates,
      radiusMeters: targetRadius,
      intent: targetIntent,
      locale,
      forceRefresh: options.forceRefresh,
      signal: controller.signal,
    });

    if (
      myRequestId !== this.requestSeq ||
      controller.signal.aborted ||
      response.aborted
    ) {
      if (myRequestId === this.requestSeq) {
        this.lastSearchOutcome = {
          requestId: myRequestId,
          aborted: true,
          isOffline: false,
          hadError: false,
        };
      }
      return this.getState();
    }

    if (this.activeAbortController === controller) {
      this.activeAbortController = null;
    }

    this.isLoading = false;
    this.isFromCache = response.isFromCache;
    this.errorMessage = response.errorMessage;
    this.lastSearchOutcome = {
      requestId: myRequestId,
      aborted: false,
      isOffline: Boolean(response.isOfflineError),
      hadError: Boolean(response.errorMessage),
    };
    if (!response.errorMessage) {
      this.results = response.items;
      this.resultSource = "overpass";
      this.fallbackNotice = null;
      this.selectedNearbyId = null;
      this.lastRandomPickedId = null;
      this.lastUpdatedAt = new Date().toISOString();
      this.randomPicker.reset();
    } else {
      this.results = [];
      this.resultSource = null;
      this.fallbackNotice = null;
    }

    return this.getState();
  }

  /**
   * Populates nearby discovery results from already-loaded MapLibre native
   * vector tile POIs when all public Overpass mirrors are temporarily busy.
   * Guarded by `requestSeq` so superseded searches cannot overwrite newer state.
   */
  public applyVectorFallbackResults(
    items: readonly NearbyPoiItem[],
    fallbackNotice: string,
    expectedRequestId?: number,
  ): boolean {
    if (
      expectedRequestId !== undefined &&
      expectedRequestId !== this.requestSeq
    ) {
      return false;
    }
    if (items.length === 0) {
      return false;
    }

    const sorted = [...items]
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .map((item, idx) => ({
        ...item,
        isNearest: idx === 0,
      }));

    this.results = sorted;
    this.resultSource = "map_vector_fallback";
    this.fallbackNotice = fallbackNotice;
    this.errorMessage = null;
    this.isFromCache = false;
    this.isLoading = false;
    this.selectedNearbyId = null;
    this.lastRandomPickedId = null;
    this.lastUpdatedAt = new Date().toISOString();
    this.randomPicker.reset();
    return true;
  }

  /**
   * Appends street-level zoom guidance to the active Overpass-busy error
   * message when local vector POI fallback yielded 0 loaded features.
   */
  public appendZoomInGuidance(
    guidance: string,
    expectedRequestId?: number,
  ): void {
    if (
      expectedRequestId !== undefined &&
      expectedRequestId !== this.requestSeq
    ) {
      return;
    }
    if (!this.errorMessage || !guidance.trim()) {
      return;
    }
    if (!this.errorMessage.includes(guidance)) {
      this.errorMessage = `${this.errorMessage} ${guidance}`;
    }
  }

  /**
   * Anti-repeat random pick directly from the active nearby Overpass results.
   * Works even when the user's personal saved workspace has 0 places.
   */
  public pickRandomNearby(): NearbyPoiItem | null {
    const picked = this.randomPicker.pick(this.results);
    if (!picked) {
      return null;
    }
    this.selectedNearbyId = picked.id;
    this.lastRandomPickedId = picked.id;
    return picked;
  }

  public toGeocodingResult(
    item: NearbyPoiItem,
    locale: LocaleCode,
  ): GeocodingResult {
    const distText =
      item.distanceMeters < 1000
        ? `${item.distanceMeters} m`
        : `${(item.distanceMeters / 1000).toFixed(1)} km`;
    const anchorPrefix = this.anchor?.label ? `${this.anchor.label} · ` : "";
    return {
      id: item.id,
      title: item.title,
      subtitle: `${anchorPrefix}${item.categoryLabel[locale]} · ${distText}`,
      ...(item.address ? { address: item.address } : {}),
      countryCode: "TW",
      city: this.anchor?.label || item.title,
      lng: item.coordinates[0],
      lat: item.coordinates[1],
      ...(item.osmKey ? { osmKey: item.osmKey } : {}),
      ...(item.osmValue ? { osmValue: item.osmValue } : {}),
      featureType: "poi",
      provider: "photon",
    };
  }

  public getTransitLookupState(): TransitLookupState {
    return this.transitState;
  }

  public clearTransitLookup(): void {
    this.transitSeq += 1;
    if (this.transitAbortController) {
      try {
        this.transitAbortController.abort();
      } catch {
        // Ignore abort errors
      }
      this.transitAbortController = null;
    }
    this.transitState = {
      targetKey: null,
      coordinates: null,
      isLoading: false,
      railStops: [],
      busStops: [],
      errorMessage: null,
      isFromCache: false,
    };
  }

  /**
   * On-demand lookup of nearest MRT/rail stations & bus stops around a destination
   * coordinate. Protected by AbortController + monotonic sequence guard.
   */
  public async lookupNearestTransitStops(
    coordinates: Coordinates,
    locale: LocaleCode,
    onStateChange?: (state: TransitLookupState) => void,
  ): Promise<TransitLookupState> {
    const targetKey = `${coordinates[0].toFixed(4)},${coordinates[1].toFixed(4)}`;
    const seq = ++this.transitSeq;

    if (this.transitAbortController) {
      try {
        this.transitAbortController.abort();
      } catch {
        // Ignore abort errors
      }
    }
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    this.transitAbortController = controller;

    this.transitState = {
      targetKey,
      coordinates,
      isLoading: true,
      railStops: [],
      busStops: [],
      errorMessage: null,
      isFromCache: false,
    };
    onStateChange?.(this.transitState);

    const response = await this.client.searchNearestTransitStops({
      coordinates,
      locale,
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (seq !== this.transitSeq || response.aborted) {
      return this.transitState;
    }

    if (this.transitAbortController === controller) {
      this.transitAbortController = null;
    }

    this.transitState = {
      targetKey,
      coordinates,
      isLoading: false,
      railStops: response.railStops,
      busStops: response.busStops,
      errorMessage: response.errorMessage,
      isFromCache: response.isFromCache,
    };
    onStateChange?.(this.transitState);
    return this.transitState;
  }

  public clear(): void {
    this.requestSeq += 1;
    this.abortInFlight();
    this.isOpen = false;
    this.anchor = null;
    this.intent = null;
    this.hasSearched = false;
    this.results = [];
    this.resultSource = null;
    this.fallbackNotice = null;
    this.isLoading = false;
    this.errorMessage = null;
    this.isFromCache = false;
    this.selectedNearbyId = null;
    this.lastRandomPickedId = null;
    this.lastUpdatedAt = null;
    this.lastSearchOutcome = {
      requestId: this.requestSeq,
      aborted: true,
      isOffline: false,
      hadError: false,
    };
    this.randomPicker.reset();
  }
}
