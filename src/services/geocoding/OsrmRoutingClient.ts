import {
  OSRM_ROUTE_BASE_PREFIX,
  validateOsrmRouteUrl,
  type AppMode,
  type Coordinates,
  type TripTravelMode,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

export const OSRM_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OSRM_TIMEOUT_MS = 7_500;
export const OSRM_MAX_WAYPOINTS = 12;

export interface OsrmLegMetric {
  readonly distanceMeters: number;
  readonly distanceKm: number;
}

export interface OsrmRouteResult {
  readonly totalDistanceMeters: number;
  readonly totalDistanceKm: number;
  readonly legs: readonly OsrmLegMetric[];
  readonly geometry: readonly Coordinates[];
  readonly isFromCache: boolean;
}

export interface OsrmRoutingClientOptions {
  readonly appMode?: AppMode;
  readonly isTauriRuntime?: boolean;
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

interface OsrmRawResponse {
  readonly code?: string;
  readonly routes?: ReadonlyArray<{
    readonly distance?: number;
    readonly duration?: number;
    readonly geometry?: {
      readonly type?: string;
      readonly coordinates?: ReadonlyArray<readonly [number, number]>;
    };
    readonly legs?: ReadonlyArray<{
      readonly distance?: number;
      readonly duration?: number;
    }>;
  }>;
}

interface CachedOsrmRoute {
  readonly result: OsrmRouteResult;
  readonly cachedAtMs: number;
}

function mapTravelModeToOsrmProfile(
  mode: TripTravelMode,
): "foot" | "bike" | "driving" {
  switch (mode) {
    case "bike":
      return "bike";
    case "drive":
      return "driving";
    case "walk":
    default:
      return "foot";
  }
}

/**
 * Layer 3 Specialized Service Tool:
 * Free, zero-API-key OpenStreetMap OSRM street-routing client (`router.project-osrm.org`).
 * Returns real street-following GeoJSON LineString geometry and genuine road/bridge
 * distances with 10-minute TTL caching, AbortSignal cancellation, SSRF validation,
 * and silent `null` fallback so UI seamlessly falls back to urban detour estimation
 * when offline, cross-ocean, or rate-limited.
 */
export class OsrmRoutingClient {
  private readonly appMode: AppMode;
  private readonly isTauriRuntimeOverride?: boolean;
  private readonly proxyEndpoint: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly nowProvider: () => number;
  private readonly isOnlineProvider: () => boolean;
  private readonly hasCustomFetch: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
  private readonly cache = new Map<string, CachedOsrmRoute>();

  public constructor(options: OsrmRoutingClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.isTauriRuntimeOverride = options.isTauriRuntime;
    this.proxyEndpoint = options.proxyEndpoint ?? "/api/osint";
    this.timeoutMs = options.timeoutMs ?? OSRM_TIMEOUT_MS;
    this.cacheTtlMs = options.cacheTtlMs ?? OSRM_CACHE_TTL_MS;
    this.nowProvider = options.nowProvider ?? (() => Date.now());
    this.isOnlineProvider =
      options.isOnlineProvider ??
      (() => typeof navigator === "undefined" || navigator.onLine !== false);
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tauriInvokeImpl = options.tauriInvokeImpl;
  }

  public buildRouteUrl(
    waypoints: readonly Coordinates[],
    travelMode: TripTravelMode = "walk",
  ): string {
    if (waypoints.length < 2 || waypoints.length > OSRM_MAX_WAYPOINTS) {
      throw new Error(
        `OSRM route requires between 2 and ${OSRM_MAX_WAYPOINTS} waypoints.`,
      );
    }
    const profile = mapTravelModeToOsrmProfile(travelMode);
    const coordStr = waypoints
      .map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`)
      .join(";");
    const url = `${OSRM_ROUTE_BASE_PREFIX}${profile}/${coordStr}?overview=full&geometries=geojson&steps=false`;
    return validateOsrmRouteUrl(url);
  }

  public parseRouteResponse(raw: unknown): OsrmRouteResult | null {
    const payload = raw as OsrmRawResponse | null | undefined;
    if (
      !payload ||
      payload.code !== "Ok" ||
      !Array.isArray(payload.routes) ||
      payload.routes.length === 0
    ) {
      return null;
    }

    const best = payload.routes[0];
    if (
      !best ||
      typeof best.distance !== "number" ||
      !Number.isFinite(best.distance) ||
      best.distance < 0
    ) {
      return null;
    }

    const rawCoords = best.geometry?.coordinates;
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
      return null;
    }

    const geometry: Coordinates[] = [];
    for (const pair of rawCoords) {
      if (
        Array.isArray(pair) &&
        pair.length >= 2 &&
        typeof pair[0] === "number" &&
        typeof pair[1] === "number" &&
        Number.isFinite(pair[0]) &&
        Number.isFinite(pair[1])
      ) {
        geometry.push([pair[0], pair[1]]);
      }
    }
    if (geometry.length < 2) {
      return null;
    }

    const legs: OsrmLegMetric[] = Array.isArray(best.legs)
      ? best.legs.map((leg: { readonly distance?: number }) => {
          const distM =
            typeof leg.distance === "number" && Number.isFinite(leg.distance)
              ? Math.max(0, Math.round(leg.distance))
              : 0;
          return {
            distanceMeters: distM,
            distanceKm: Number((distM / 1000).toFixed(2)),
          };
        })
      : [
          {
            distanceMeters: Math.round(best.distance),
            distanceKm: Number((best.distance / 1000).toFixed(2)),
          },
        ];

    const totalDistanceMeters = Math.round(best.distance);
    return {
      totalDistanceMeters,
      totalDistanceKm: Number((totalDistanceMeters / 1000).toFixed(2)),
      legs,
      geometry,
      isFromCache: false,
    };
  }

  /**
   * Fetches real street-following route geometry and road distance for 2..12 waypoints.
   * Returns `null` cleanly on offline, timeout, abort, cross-ocean, or rate-limit.
   */
  public async fetchRoute(params: {
    readonly waypoints: readonly Coordinates[];
    readonly travelMode?: TripTravelMode;
    readonly signal?: AbortSignal;
  }): Promise<OsrmRouteResult | null> {
    const mode = params.travelMode ?? "walk";
    if (
      params.waypoints.length < 2 ||
      params.waypoints.length > OSRM_MAX_WAYPOINTS ||
      params.signal?.aborted
    ) {
      return null;
    }

    const url = this.buildRouteUrl(params.waypoints, mode);
    const now = this.nowProvider();
    const cached = this.cache.get(url);
    if (cached && now - cached.cachedAtMs < this.cacheTtlMs) {
      return { ...cached.result, isFromCache: true };
    }

    if (!this.isOnlineProvider()) {
      return null;
    }

    try {
      const raw = await this.executeGetJson(url, params.signal);
      if (params.signal?.aborted) {
        return null;
      }
      const parsed = this.parseRouteResponse(raw);
      if (!parsed) {
        return null;
      }
      this.cache.set(url, { result: parsed, cachedAtMs: this.nowProvider() });
      return parsed;
    } catch {
      return null;
    }
  }

  private async executeGetJson(
    validatedUrl: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (this.shouldUseTauriInvoke()) {
      const envelope = await this.invokeTauri<{ status: number; body: string }>(
        "fetch_osint_json",
        { url: validatedUrl },
      );
      if (!envelope || envelope.status < 200 || envelope.status >= 300) {
        throw new Error(`OSRM Tauri fetch failed with HTTP ${envelope?.status ?? 0}`);
      }
      return JSON.parse(envelope.body) as unknown;
    }

    const useDevProxy =
      !this.hasCustomFetch &&
      this.appMode === "studio" &&
      typeof window !== "undefined";
    const requestUrl = useDevProxy
      ? `${this.proxyEndpoint}?url=${encodeURIComponent(validatedUrl)}`
      : validatedUrl;

    const timeoutController =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const onExternalAbort = () => {
      timeoutController?.abort();
    };
    signal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => timeoutController?.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(requestUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        ...(timeoutController ? { signal: timeoutController.signal } : {}),
      });
      if (!response.ok) {
        throw new Error(`OSRM HTTP ${response.status}`);
      }
      return (await response.json()) as unknown;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  private shouldUseTauriInvoke(): boolean {
    if (this.tauriInvokeImpl) {
      return true;
    }
    if (this.isTauriRuntimeOverride !== undefined) {
      return this.isTauriRuntimeOverride;
    }
    if (this.hasCustomFetch) {
      return false;
    }
    return StorageAdapterFactory.isTauriEnvironment();
  }

  private async invokeTauri<T>(
    cmd: string,
    args?: Record<string, unknown>,
  ): Promise<T> {
    if (this.tauriInvokeImpl) {
      return this.tauriInvokeImpl<T>(cmd, args);
    }
    const core = await import("@tauri-apps/api/core");
    return core.invoke<T>(cmd, args);
  }
}
