import {
  OSINT_LAYER_IDS,
  SolarTerminatorCalculator,
  type AppMode,
  type EarthquakeFeedId,
  type OsintEarthquakeItem,
  type OsintFlightItem,
  type OsintLayerId,
  type OsintLayerRuntimeState,
  type OsintOverlayRenderData,
  type OsintSelectedFeature,
  type OsintState,
  type SolarTerminatorGeometryResult,
  type ViewportBounds,
} from "../domain/index.ts";
import {
  OsintDesktopOnlyCorsError,
  OsintFeedClient,
  OsintRateLimitError,
  StorageAdapterFactory,
  type IStorageAdapter,
  type OsintSubmarineCablesPayload,
} from "../services/index.ts";

export const SOLAR_REFRESH_INTERVAL_MS = 60_000;
export const FLIGHTS_POLL_INTERVAL_MS = 30_000;
export const FLIGHTS_VIEWPORT_DEBOUNCE_MS = 1_200;
export const FLIGHTS_MIN_ZOOM = 5;
export const FLIGHTS_MAX_BBOX_AREA_SQ_DEG = 200;
export const SUBMARINE_CABLES_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const SUBMARINE_CABLES_CACHE_FILE = "submarine_cables.json";

export const OSINT_ATTRIBUTION_USGS = "USGS";
export const OSINT_ATTRIBUTION_TELEGEOGRAPHY =
  "© TeleGeography (CC BY-NC-SA 3.0)";
export const OSINT_ATTRIBUTION_OPENSKY =
  "Data: OpenSky Network (Non-Commercial)";

interface PersistedSubmarineCacheEnvelope {
  readonly cachedAtMs: number;
  readonly payload: OsintSubmarineCablesPayload;
}

export interface OsintFeedCoordinatorOptions {
  readonly appMode?: AppMode;
  readonly client?: OsintFeedClient;
  readonly storageAdapter?: IStorageAdapter;
  readonly solarCalculator?: SolarTerminatorCalculator;
  readonly nowFn?: () => number;
}

function createInitialLayerState(): OsintLayerRuntimeState {
  return {
    enabled: false,
    isLoading: false,
    count: 0,
    lastUpdatedIso: null,
    errorMessage: null,
    isDesktopOnlyNotice: false,
  };
}

/**
 * Layer 2 Coordinator:
 * Orchestrates all 4 Live OSINT overlays (Solar Terminator, USGS Earthquakes,
 * TeleGeography Submarine Cables with 7-day disk/memory cache, and OpenSky Live
 * Flights with strict zoom/area gating, 30s polling, 1.2s viewport debounce,
 * and HTTP 429 cooldown countdown). Ensures complete timer cleanup in dispose().
 */
export class OsintFeedCoordinator {
  private readonly client: OsintFeedClient;
  private readonly storageAdapter?: IStorageAdapter;
  private readonly solarCalculator: SolarTerminatorCalculator;
  private readonly nowFn: () => number;

  private readonly layerState: Record<OsintLayerId, OsintLayerRuntimeState> = {
    solar_terminator: createInitialLayerState(),
    earthquakes: createInitialLayerState(),
    submarine_cables: createInitialLayerState(),
    live_flights: createInitialLayerState(),
  };

  private earthquakeFeed: EarthquakeFeedId = "4.5_day";
  private flightsPaused = false;
  private flightsViewportTooLarge = false;
  private flightsRateLimitUntilMs = 0;
  private selectedFeature: OsintSelectedFeature | null = null;

  private latestSolar: SolarTerminatorGeometryResult | null = null;
  private latestEarthquakes: readonly OsintEarthquakeItem[] = [];
  private cachedCables: PersistedSubmarineCacheEnvelope | null = null;
  private latestFlights: readonly OsintFlightItem[] = [];

  private currentBounds: ViewportBounds | null = null;
  private currentZoom: number | null = null;

  private solarTimer: ReturnType<typeof setInterval> | null = null;
  private flightsPollTimer: ReturnType<typeof setInterval> | null = null;
  private flightsDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private rateLimitCountdownTimer: ReturnType<typeof setInterval> | null = null;

  private onChangeCallback: (() => void) | null = null;
  private eqFetchSeq = 0;
  private flightsFetchSeq = 0;

  public constructor(options: OsintFeedCoordinatorOptions = {}) {
    const appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.client = options.client ?? new OsintFeedClient({ appMode });
    this.storageAdapter = options.storageAdapter;
    this.solarCalculator =
      options.solarCalculator ?? new SolarTerminatorCalculator();
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  public bindChangeHandler(handler: () => void): void {
    this.onChangeCallback = handler;
  }

  public getState(): OsintState {
    return {
      layers: {
        solar_terminator: { ...this.layerState.solar_terminator },
        earthquakes: { ...this.layerState.earthquakes },
        submarine_cables: { ...this.layerState.submarine_cables },
        live_flights: { ...this.layerState.live_flights },
      },
      earthquakeFeed: this.earthquakeFeed,
      flightsPaused: this.flightsPaused,
      flightsViewportTooLarge: this.flightsViewportTooLarge,
      flightsRateLimitRemainingSec: this.getFlightsRateLimitRemainingSec(),
      activeAttributions: this.getActiveAttributions(),
      selectedFeature: this.selectedFeature,
    };
  }

  public getRenderData(): OsintOverlayRenderData {
    return {
      enabled: {
        solar_terminator: this.layerState.solar_terminator.enabled,
        earthquakes: this.layerState.earthquakes.enabled,
        submarine_cables: this.layerState.submarine_cables.enabled,
        live_flights: this.layerState.live_flights.enabled,
      },
      solarTerminator: this.latestSolar
        ? {
            nightPolygon: this.latestSolar.nightPolygon,
            terminatorLine: this.latestSolar.terminatorLine,
          }
        : null,
      earthquakes: this.latestEarthquakes,
      submarineCablesGeoJson: this.cachedCables?.payload.cablesGeoJson ?? null,
      landingPointsGeoJson:
        this.cachedCables?.payload.landingPointsGeoJson ?? null,
      flights: this.latestFlights,
    };
  }

  public getActiveAttributions(): readonly string[] {
    const attributions: string[] = [];
    if (this.layerState.earthquakes.enabled) {
      attributions.push(OSINT_ATTRIBUTION_USGS);
    }
    if (this.layerState.submarine_cables.enabled) {
      attributions.push(OSINT_ATTRIBUTION_TELEGEOGRAPHY);
    }
    if (this.layerState.live_flights.enabled) {
      attributions.push(OSINT_ATTRIBUTION_OPENSKY);
    }
    return attributions;
  }

  public selectFeature(feature: OsintSelectedFeature | null): void {
    this.selectedFeature = feature;
    this.notify();
  }

  public async toggleLayer(
    layerId: OsintLayerId,
    enabled: boolean,
  ): Promise<void> {
    if (!OSINT_LAYER_IDS.includes(layerId)) {
      return;
    }

    this.layerState[layerId] = {
      ...this.layerState[layerId],
      enabled,
      errorMessage: enabled ? null : null,
      isDesktopOnlyNotice: false,
    };

    if (!enabled) {
      this.handleLayerDisabled(layerId);
      this.notify();
      return;
    }

    this.notify();

    switch (layerId) {
      case "solar_terminator":
        this.refreshSolarTerminator();
        this.startSolarTimer();
        break;
      case "earthquakes":
        await this.refreshEarthquakes();
        break;
      case "submarine_cables":
        await this.loadSubmarineCables();
        break;
      case "live_flights":
        this.flightsPaused = false;
        await this.refreshFlights();
        this.ensureFlightsPollTimer();
        break;
    }
  }

  public async setEarthquakeFeed(feed: EarthquakeFeedId): Promise<void> {
    this.earthquakeFeed = feed;
    this.notify();
    if (this.layerState.earthquakes.enabled) {
      await this.refreshEarthquakes();
    }
  }

  public setFlightsPaused(paused: boolean): void {
    this.flightsPaused = paused;
    if (paused) {
      this.stopFlightsTimers();
    } else if (this.layerState.live_flights.enabled) {
      this.ensureFlightsPollTimer();
      void this.refreshFlights();
    }
    this.notify();
  }

  public updateViewport(
    bounds: ViewportBounds | null,
    zoom: number | null,
  ): void {
    this.currentBounds = bounds;
    this.currentZoom = zoom;

    if (!this.layerState.live_flights.enabled) {
      return;
    }

    const compliance = this.checkFlightsViewportCompliance(bounds, zoom);
    this.flightsViewportTooLarge = !compliance.allowed;

    if (!compliance.allowed) {
      this.clearFlightsDebounce();
      if (this.latestFlights.length > 0) {
        this.latestFlights = [];
        this.layerState.live_flights = {
          ...this.layerState.live_flights,
          count: 0,
        };
      }
      this.notify();
      return;
    }

    this.notify();
    if (this.flightsPaused || this.getFlightsRateLimitRemainingSec() > 0) {
      return;
    }

    this.clearFlightsDebounce();
    this.flightsDebounceTimer = setTimeout(() => {
      this.flightsDebounceTimer = null;
      void this.refreshFlights();
    }, FLIGHTS_VIEWPORT_DEBOUNCE_MS);
  }

  public checkFlightsViewportCompliance(
    bounds: ViewportBounds | null,
    zoom: number | null,
  ): { readonly allowed: boolean; readonly areaSqDeg: number } {
    if (!bounds || zoom === null || zoom < FLIGHTS_MIN_ZOOM) {
      return { allowed: false, areaSqDeg: Infinity };
    }
    const latSpan = Math.max(0, bounds.north - bounds.south);
    const lngSpan =
      bounds.east >= bounds.west
        ? bounds.east - bounds.west
        : 180 - bounds.west + (bounds.east + 180);
    const areaSqDeg = latSpan * lngSpan;
    return {
      allowed: areaSqDeg > 0 && areaSqDeg <= FLIGHTS_MAX_BBOX_AREA_SQ_DEG,
      areaSqDeg,
    };
  }

  public async refreshFlights(): Promise<void> {
    if (!this.layerState.live_flights.enabled) {
      return;
    }

    if (this.getFlightsRateLimitRemainingSec() > 0) {
      this.notify();
      return;
    }

    const compliance = this.checkFlightsViewportCompliance(
      this.currentBounds,
      this.currentZoom,
    );
    this.flightsViewportTooLarge = !compliance.allowed;
    if (!compliance.allowed || !this.currentBounds) {
      this.latestFlights = [];
      this.layerState.live_flights = {
        ...this.layerState.live_flights,
        isLoading: false,
        count: 0,
      };
      this.notify();
      return;
    }

    const seq = ++this.flightsFetchSeq;
    this.layerState.live_flights = {
      ...this.layerState.live_flights,
      isLoading: true,
      errorMessage: null,
      isDesktopOnlyNotice: false,
    };
    this.notify();

    try {
      const flights = await this.client.fetchLiveFlights(this.currentBounds);
      if (seq !== this.flightsFetchSeq || !this.layerState.live_flights.enabled) {
        return;
      }
      this.latestFlights = flights;
      this.layerState.live_flights = {
        ...this.layerState.live_flights,
        isLoading: false,
        count: flights.length,
        lastUpdatedIso: new Date(this.nowFn()).toISOString(),
        errorMessage: null,
        isDesktopOnlyNotice: false,
      };
      this.notify();
    } catch (error) {
      if (seq !== this.flightsFetchSeq) {
        return;
      }
      if (error instanceof OsintRateLimitError) {
        this.enterRateLimitCooldown(error.retryAfterSeconds);
        this.layerState.live_flights = {
          ...this.layerState.live_flights,
          isLoading: false,
          errorMessage: error.message,
        };
        this.notify();
        return;
      }

      const isCors = error instanceof OsintDesktopOnlyCorsError;
      this.layerState.live_flights = {
        ...this.layerState.live_flights,
        isLoading: false,
        isDesktopOnlyNotice: isCors,
        errorMessage: isCors
          ? null
          : error instanceof Error
            ? error.message
            : "Failed to load OpenSky live flight radar.",
      };
      this.notify();
    }
  }

  public dispose(): void {
    this.stopSolarTimer();
    this.stopFlightsTimers();
    this.stopRateLimitCountdownTimer();
  }

  private handleLayerDisabled(layerId: OsintLayerId): void {
    if (layerId === "solar_terminator") {
      this.stopSolarTimer();
    } else if (layerId === "live_flights") {
      this.stopFlightsTimers();
      this.latestFlights = [];
      this.flightsViewportTooLarge = false;
      this.layerState.live_flights = {
        ...this.layerState.live_flights,
        count: 0,
        isLoading: false,
      };
      if (this.selectedFeature?.kind === "flight") {
        this.selectedFeature = null;
      }
    } else if (layerId === "earthquakes") {
      if (this.selectedFeature?.kind === "earthquake") {
        this.selectedFeature = null;
      }
    } else if (layerId === "submarine_cables") {
      if (
        this.selectedFeature?.kind === "cable" ||
        this.selectedFeature?.kind === "landing_point"
      ) {
        this.selectedFeature = null;
      }
    }
  }

  private refreshSolarTerminator(): void {
    const computed = this.solarCalculator.compute(new Date(this.nowFn()));
    this.latestSolar = computed;
    this.layerState.solar_terminator = {
      ...this.layerState.solar_terminator,
      isLoading: false,
      count: 1,
      lastUpdatedIso: computed.computedAtIso,
      errorMessage: null,
      isDesktopOnlyNotice: false,
    };
    this.notify();
  }

  private async refreshEarthquakes(): Promise<void> {
    const seq = ++this.eqFetchSeq;
    this.layerState.earthquakes = {
      ...this.layerState.earthquakes,
      isLoading: true,
      errorMessage: null,
      isDesktopOnlyNotice: false,
    };
    this.notify();

    try {
      const items = await this.client.fetchEarthquakes(this.earthquakeFeed);
      if (seq !== this.eqFetchSeq || !this.layerState.earthquakes.enabled) {
        return;
      }
      this.latestEarthquakes = items;
      this.layerState.earthquakes = {
        ...this.layerState.earthquakes,
        isLoading: false,
        count: items.length,
        lastUpdatedIso: new Date(this.nowFn()).toISOString(),
        errorMessage: null,
      };
      this.notify();
    } catch (error) {
      if (seq !== this.eqFetchSeq) {
        return;
      }
      this.layerState.earthquakes = {
        ...this.layerState.earthquakes,
        isLoading: false,
        errorMessage:
          error instanceof Error
            ? error.message
            : "Failed to load USGS earthquakes feed.",
      };
      this.notify();
    }
  }

  private async loadSubmarineCables(): Promise<void> {
    const now = this.nowFn();

    // 1. In-memory cache hit
    if (
      this.cachedCables &&
      now - this.cachedCables.cachedAtMs < SUBMARINE_CABLES_CACHE_TTL_MS
    ) {
      this.layerState.submarine_cables = {
        ...this.layerState.submarine_cables,
        isLoading: false,
        count: this.cachedCables.payload.cableCount,
        lastUpdatedIso: new Date(this.cachedCables.cachedAtMs).toISOString(),
        errorMessage: null,
        isDesktopOnlyNotice: false,
      };
      this.notify();
      return;
    }

    this.layerState.submarine_cables = {
      ...this.layerState.submarine_cables,
      isLoading: true,
      errorMessage: null,
      isDesktopOnlyNotice: false,
    };
    this.notify();

    // 2. Persistent 7-day disk cache hit (Tauri appDataDir/cache/submarine_cables.json)
    if (typeof this.storageAdapter?.readCacheJson === "function") {
      const persisted =
        await this.storageAdapter.readCacheJson<PersistedSubmarineCacheEnvelope>(
          SUBMARINE_CABLES_CACHE_FILE,
        );
      if (
        persisted &&
        typeof persisted.cachedAtMs === "number" &&
        now - persisted.cachedAtMs < SUBMARINE_CABLES_CACHE_TTL_MS &&
        persisted.payload
      ) {
        this.cachedCables = persisted;
        this.layerState.submarine_cables = {
          ...this.layerState.submarine_cables,
          isLoading: false,
          count: persisted.payload.cableCount,
          lastUpdatedIso: new Date(persisted.cachedAtMs).toISOString(),
          errorMessage: null,
          isDesktopOnlyNotice: false,
        };
        this.notify();
        return;
      }
    }

    // 3. Live fetch from TeleGeography v3 + write-through to 7-day cache
    try {
      const payload = await this.client.fetchSubmarineCables();
      const envelope: PersistedSubmarineCacheEnvelope = {
        cachedAtMs: this.nowFn(),
        payload,
      };
      this.cachedCables = envelope;

      if (typeof this.storageAdapter?.writeCacheJson === "function") {
        await this.storageAdapter
          .writeCacheJson(SUBMARINE_CABLES_CACHE_FILE, envelope)
          .catch(() => undefined);
      }

      if (!this.layerState.submarine_cables.enabled) {
        return;
      }

      this.layerState.submarine_cables = {
        ...this.layerState.submarine_cables,
        isLoading: false,
        count: payload.cableCount,
        lastUpdatedIso: new Date(envelope.cachedAtMs).toISOString(),
        errorMessage: null,
        isDesktopOnlyNotice: false,
      };
      this.notify();
    } catch (error) {
      const isCors = error instanceof OsintDesktopOnlyCorsError;
      this.layerState.submarine_cables = {
        ...this.layerState.submarine_cables,
        isLoading: false,
        isDesktopOnlyNotice: isCors,
        errorMessage: isCors
          ? null
          : error instanceof Error
            ? error.message
            : "Failed to load TeleGeography submarine cable dataset.",
      };
      this.notify();
    }
  }

  private enterRateLimitCooldown(retryAfterSeconds: number): void {
    const safeSeconds = Math.max(10, Math.round(retryAfterSeconds));
    this.flightsRateLimitUntilMs = this.nowFn() + safeSeconds * 1000;
    this.stopFlightsTimers();
    this.stopRateLimitCountdownTimer();

    this.rateLimitCountdownTimer = setInterval(() => {
      const remaining = this.getFlightsRateLimitRemainingSec();
      if (remaining <= 0) {
        this.stopRateLimitCountdownTimer();
        if (this.layerState.live_flights.enabled && !this.flightsPaused) {
          this.ensureFlightsPollTimer();
        }
      }
      this.notify();
    }, 1000);
  }

  private getFlightsRateLimitRemainingSec(): number {
    const remainingMs = this.flightsRateLimitUntilMs - this.nowFn();
    return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
  }

  private startSolarTimer(): void {
    this.stopSolarTimer();
    this.solarTimer = setInterval(() => {
      if (this.layerState.solar_terminator.enabled) {
        this.refreshSolarTerminator();
      }
    }, SOLAR_REFRESH_INTERVAL_MS);
  }

  private stopSolarTimer(): void {
    if (this.solarTimer !== null) {
      clearInterval(this.solarTimer);
      this.solarTimer = null;
    }
  }

  private ensureFlightsPollTimer(): void {
    if (
      this.flightsPollTimer !== null ||
      this.flightsPaused ||
      this.getFlightsRateLimitRemainingSec() > 0
    ) {
      return;
    }
    this.flightsPollTimer = setInterval(() => {
      if (
        this.layerState.live_flights.enabled &&
        !this.flightsPaused &&
        this.getFlightsRateLimitRemainingSec() === 0
      ) {
        void this.refreshFlights();
      }
    }, FLIGHTS_POLL_INTERVAL_MS);
  }

  private clearFlightsDebounce(): void {
    if (this.flightsDebounceTimer !== null) {
      clearTimeout(this.flightsDebounceTimer);
      this.flightsDebounceTimer = null;
    }
  }

  private stopFlightsTimers(): void {
    this.clearFlightsDebounce();
    if (this.flightsPollTimer !== null) {
      clearInterval(this.flightsPollTimer);
      this.flightsPollTimer = null;
    }
  }

  private stopRateLimitCountdownTimer(): void {
    if (this.rateLimitCountdownTimer !== null) {
      clearInterval(this.rateLimitCountdownTimer);
      this.rateLimitCountdownTimer = null;
    }
  }

  private notify(): void {
    this.onChangeCallback?.();
  }
}
