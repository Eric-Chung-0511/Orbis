import {
  sanitizeExternalHttpsUrl,
  validateOsintUrl,
  type AppMode,
  type EarthquakeFeedId,
  type OsintEarthquakeItem,
  type OsintFlightItem,
  type ViewportBounds,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

export const USGS_EARTHQUAKE_FEED_URLS: Readonly<
  Record<EarthquakeFeedId, string>
> = {
  "4.5_day":
    "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson",
  "2.5_day":
    "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson",
  significant_month:
    "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.geojson",
};

export const TELEGEOGRAPHY_CABLES_URL =
  "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json";
export const TELEGEOGRAPHY_LANDING_POINTS_URL =
  "https://www.submarinecablemap.com/api/v3/landing-point/landing-point-geo.json";

export interface OsintHttpEnvelope {
  readonly status: number;
  readonly body: string;
  readonly retryAfterSeconds: number | null;
}

export class OsintRateLimitError extends Error {
  public readonly retryAfterSeconds: number;

  public constructor(retryAfterSeconds: number) {
    super(
      `OSINT upstream rate limit reached (HTTP 429). Retry after ${retryAfterSeconds}s.`,
    );
    this.name = "OsintRateLimitError";
    this.retryAfterSeconds = Math.max(10, Math.round(retryAfterSeconds));
  }
}

export class OsintDesktopOnlyCorsError extends Error {
  public constructor(sourceLabel: string) {
    super(
      `${sourceLabel} is restricted by static browser CORS in viewer mode and requires the desktop app.`,
    );
    this.name = "OsintDesktopOnlyCorsError";
  }
}

export interface OsintSubmarineCablesPayload {
  readonly cablesGeoJson: Record<string, unknown>;
  readonly landingPointsGeoJson: Record<string, unknown>;
  readonly cableCount: number;
  readonly landingPointCount: number;
}

export interface OsintFeedClientOptions {
  readonly appMode?: AppMode;
  readonly fetchImpl?: typeof fetch;
  readonly invokeTauri?: (
    cmd: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  readonly isTauri?: () => boolean;
}

/**
 * Layer 3 Specialized Service Tool:
 * Fetches live OSINT public feeds (USGS Earthquakes, TeleGeography Submarine Cables,
 * OpenSky Network Flights) through SSRF-allowlisted Tauri IPC (`fetch_osint_json`)
 * or Vite Dev proxy (`/api/osint`), with graceful viewer-mode CORS handling and
 * explicit HTTP 429 rate-limit parsing.
 */
export class OsintFeedClient {
  private readonly appMode: AppMode;
  private readonly fetchImpl: typeof fetch;
  private readonly invokeTauri?: (
    cmd: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  private readonly isTauri: () => boolean;

  public constructor(options: OsintFeedClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.invokeTauri = options.invokeTauri;
    this.isTauri =
      options.isTauri ?? (() => StorageAdapterFactory.isTauriEnvironment());
  }

  public buildOpenSkyUrl(bounds: ViewportBounds): string {
    const lamin = Math.max(-90, Math.min(90, bounds.south)).toFixed(4);
    const lamax = Math.max(-90, Math.min(90, bounds.north)).toFixed(4);
    const lomin = Math.max(-180, Math.min(180, bounds.west)).toFixed(4);
    const lomax = Math.max(-180, Math.min(180, bounds.east)).toFixed(4);
    return `https://opensky-network.org/api/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`;
  }

  public async fetchEarthquakes(
    feed: EarthquakeFeedId = "4.5_day",
  ): Promise<readonly OsintEarthquakeItem[]> {
    const url = USGS_EARTHQUAKE_FEED_URLS[feed];
    const json = (await this.fetchValidatedJson(url, {
      sourceLabel: "USGS Earthquakes",
      allowDirectViewerFetch: true,
    })) as {
      features?: Array<{
        id?: string;
        geometry?: { coordinates?: number[] };
        properties?: {
          mag?: number | null;
          place?: string | null;
          time?: number | null;
          url?: string | null;
          title?: string | null;
          tsunami?: number | null;
        };
      }>;
    };

    const rawFeatures = Array.isArray(json?.features) ? json.features : [];
    const results: OsintEarthquakeItem[] = [];

    for (const feat of rawFeatures) {
      const coords = feat.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) {
        continue;
      }
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      const depthKm = Number.isFinite(Number(coords[2]))
        ? Number(Number(coords[2]).toFixed(1))
        : 0;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        continue;
      }

      const mag = Number.isFinite(Number(feat.properties?.mag))
        ? Number(Number(feat.properties?.mag).toFixed(1))
        : 0;
      const place =
        typeof feat.properties?.place === "string" &&
        feat.properties.place.trim().length > 0
          ? feat.properties.place.trim()
          : "Unknown Seismic Location";
      const title =
        typeof feat.properties?.title === "string" &&
        feat.properties.title.trim().length > 0
          ? feat.properties.title.trim()
          : `M ${mag} - ${place}`;
      const timeMs =
        typeof feat.properties?.time === "number" &&
        Number.isFinite(feat.properties.time)
          ? feat.properties.time
          : Date.now();
      const rawUrl =
        typeof feat.properties?.url === "string"
          ? sanitizeExternalHttpsUrl(feat.properties.url)
          : null;

      results.push({
        id: feat.id ?? `eq-${timeMs}-${results.length}`,
        title,
        place,
        magnitude: mag,
        depthKm,
        timeIso: new Date(timeMs).toISOString(),
        coordinates: [Number(lng.toFixed(4)), Number(lat.toFixed(4))],
        url: rawUrl ?? "https://earthquake.usgs.gov/earthquakes/map/",
        tsunami: feat.properties?.tsunami === 1,
      });
    }

    return results;
  }

  public async fetchSubmarineCables(): Promise<OsintSubmarineCablesPayload> {
    const [cablesRaw, landingsRaw] = await Promise.all([
      this.fetchValidatedJson(TELEGEOGRAPHY_CABLES_URL, {
        sourceLabel: "TeleGeography Submarine Cables",
        allowDirectViewerFetch: true,
      }),
      this.fetchValidatedJson(TELEGEOGRAPHY_LANDING_POINTS_URL, {
        sourceLabel: "TeleGeography Landing Points",
        allowDirectViewerFetch: true,
      }),
    ]);

    const cablesGeoJson =
      typeof cablesRaw === "object" && cablesRaw !== null
        ? (cablesRaw as Record<string, unknown>)
        : { type: "FeatureCollection", features: [] };
    const landingPointsGeoJson =
      typeof landingsRaw === "object" && landingsRaw !== null
        ? (landingsRaw as Record<string, unknown>)
        : { type: "FeatureCollection", features: [] };

    const cableCount = Array.isArray(cablesGeoJson.features)
      ? cablesGeoJson.features.length
      : 0;
    const landingPointCount = Array.isArray(landingPointsGeoJson.features)
      ? landingPointsGeoJson.features.length
      : 0;

    return {
      cablesGeoJson,
      landingPointsGeoJson,
      cableCount,
      landingPointCount,
    };
  }

  public async fetchLiveFlights(
    bounds: ViewportBounds,
  ): Promise<readonly OsintFlightItem[]> {
    const url = this.buildOpenSkyUrl(bounds);
    const json = (await this.fetchValidatedJson(url, {
      sourceLabel: "OpenSky Network",
      allowDirectViewerFetch: true,
    })) as { states?: unknown[] | null };

    const rawStates = Array.isArray(json?.states) ? json.states : [];
    const flights: OsintFlightItem[] = [];

    for (const row of rawStates) {
      if (!Array.isArray(row) || row.length < 11) {
        continue;
      }
      const icao24 = typeof row[0] === "string" ? row[0].trim() : "";
      const callsign =
        typeof row[1] === "string" && row[1].trim().length > 0
          ? row[1].trim()
          : icao24.toUpperCase() || "UNKNOWN";
      const originCountry =
        typeof row[2] === "string" && row[2].trim().length > 0
          ? row[2].trim()
          : "Unknown";
      const lng = typeof row[5] === "number" ? row[5] : Number.NaN;
      const lat = typeof row[6] === "number" ? row[6] : Number.NaN;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        continue;
      }

      const baroAltitudeM =
        typeof row[7] === "number" && Number.isFinite(row[7])
          ? Math.round(row[7])
          : null;
      const onGround = Boolean(row[8]);
      const velocityMs =
        typeof row[9] === "number" && Number.isFinite(row[9])
          ? Number(row[9].toFixed(1))
          : null;
      const trueTrackDeg =
        typeof row[10] === "number" && Number.isFinite(row[10])
          ? Number((((row[10] % 360) + 360) % 360).toFixed(1))
          : 0;

      flights.push({
        icao24: icao24 || `ac-${flights.length}`,
        callsign,
        originCountry,
        coordinates: [Number(lng.toFixed(4)), Number(lat.toFixed(4))],
        baroAltitudeM,
        velocityMs,
        trueTrackDeg,
        onGround,
      });
    }

    return flights;
  }

  public async fetchRawEnvelope(
    rawUrl: string,
    options: {
      readonly sourceLabel: string;
      readonly allowDirectViewerFetch: boolean;
    },
  ): Promise<OsintHttpEnvelope> {
    const validatedUrl = validateOsintUrl(rawUrl);

    if (this.isTauri()) {
      const response = (await this.invokeTauriCommand("fetch_osint_json", {
        url: validatedUrl,
      })) as Partial<OsintHttpEnvelope>;

      return {
        status: typeof response?.status === "number" ? response.status : 500,
        body: typeof response?.body === "string" ? response.body : "",
        retryAfterSeconds:
          typeof response?.retryAfterSeconds === "number"
            ? response.retryAfterSeconds
            : null,
      };
    }

    const isStaticMode =
      this.appMode === "viewer" || this.appMode === "pwa";
    const requestUrl = isStaticMode
      ? validatedUrl
      : `/api/osint?url=${encodeURIComponent(validatedUrl)}`;

    try {
      const response = await this.fetchImpl(requestUrl, {
        method: "GET",
        headers: { Accept: "application/json, application/geo+json" },
      });
      const retryHeader =
        response.headers?.get?.("x-rate-limit-retry-after-seconds") ??
        response.headers?.get?.("retry-after") ??
        null;
      const parsedRetry =
        retryHeader && Number.isFinite(Number(retryHeader))
          ? Number(retryHeader)
          : null;
      const body = await response.text();
      return {
        status: response.status,
        body,
        retryAfterSeconds: parsedRetry,
      };
    } catch (error) {
      if (isStaticMode && options.allowDirectViewerFetch) {
        throw new OsintDesktopOnlyCorsError(options.sourceLabel);
      }
      throw error;
    }
  }

  private async fetchValidatedJson(
    rawUrl: string,
    options: {
      readonly sourceLabel: string;
      readonly allowDirectViewerFetch: boolean;
    },
  ): Promise<unknown> {
    const envelope = await this.fetchRawEnvelope(rawUrl, options);

    if (envelope.status === 429) {
      throw new OsintRateLimitError(envelope.retryAfterSeconds ?? 60);
    }

    if (envelope.status < 200 || envelope.status >= 300) {
      if (
        (this.appMode === "viewer" || this.appMode === "pwa") &&
        envelope.status === 0
      ) {
        throw new OsintDesktopOnlyCorsError(options.sourceLabel);
      }
      throw new Error(
        `${options.sourceLabel} upstream returned HTTP ${envelope.status}.`,
      );
    }

    return JSON.parse(envelope.body) as unknown;
  }

  private async invokeTauriCommand(
    cmd: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (this.invokeTauri) {
      return this.invokeTauri(cmd, args);
    }
    const core = await import("@tauri-apps/api/core");
    return core.invoke(cmd, args);
  }
}
