import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  OSINT_ATTRIBUTION_OPENSKY,
  OSINT_ATTRIBUTION_TELEGEOGRAPHY,
  OSINT_ATTRIBUTION_USGS,
  OsintFeedCoordinator,
} from "../src/coordinators/index.ts";
import {
  SolarTerminatorCalculator,
  validateOsintUrl,
  type ViewportBounds,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  OsintFeedClient,
  type IStorageAdapter,
} from "../src/services/index.ts";

const TAIWAN_REGIONAL_BOUNDS: ViewportBounds = {
  west: 119.0,
  south: 21.5,
  east: 123.0,
  north: 25.5,
}; // 4 * 4 = 16 sq deg (well within 200 sq deg limit)

const CONTINENTAL_BOUNDS: ViewportBounds = {
  west: -125.0,
  south: 25.0,
  east: -65.0,
  north: 50.0,
}; // 60 * 25 = 1500 sq deg (exceeds 200 sq deg limit)

describe("Stage 8B: SolarTerminatorCalculator Pure Astronomical Math", () => {
  it("computes valid closed night-shadow polygons across solstices and equinox with zero singularities", () => {
    const calculator = new SolarTerminatorCalculator();

    // Northern Summer Solstice at 12:00 UTC -> Sun near Prime Meridian (~0 deg) & +23.4 deg N, South Pole dark
    const summer = calculator.compute(new Date("2026-06-21T12:00:00Z"), 2);
    expect(summer.solarDeclinationDeg).toBeGreaterThan(22);
    expect(Math.abs(summer.subsolarPoint[0])).toBeLessThan(5);
    const summerRing = summer.nightPolygon.coordinates[0]!;
    expect(summerRing.length).toBeGreaterThan(100);
    expect(summerRing[0]).toEqual(summerRing[summerRing.length - 1]);
    // Dark pole anchor should be -85 (South Pole)
    expect(summerRing.some((pt) => pt[1] === -85)).toBe(true);

    // Northern Winter Solstice at 04:00 UTC -> Sun near +120 deg E (Taipei noon) & -23.4 deg S, North Pole dark
    const winter = calculator.compute(new Date("2026-12-21T04:00:00Z"), 2);
    expect(winter.solarDeclinationDeg).toBeLessThan(-22);
    expect(winter.subsolarPoint[0]).toBeGreaterThan(110);
    expect(winter.subsolarPoint[0]).toBeLessThan(130);
    const winterRing = winter.nightPolygon.coordinates[0]!;
    expect(winterRing[0]).toEqual(winterRing[winterRing.length - 1]);
    expect(winterRing.some((pt) => pt[1] === 85)).toBe(true);

    // Vernal Equinox -> finite coordinates, no division by zero
    const equinox = calculator.compute(new Date("2026-03-20T14:46:00Z"), 2);
    for (const [lng, lat] of equinox.nightPolygon.coordinates[0]!) {
      expect(Number.isFinite(lng)).toBe(true);
      expect(Number.isFinite(lat)).toBe(true);
      expect(lng).toBeGreaterThanOrEqual(-180);
      expect(lng).toBeLessThanOrEqual(180);
      expect(lat).toBeGreaterThanOrEqual(-85);
      expect(lat).toBeLessThanOrEqual(85);
    }
  });
});

describe("Stage 8B: OSINT SSRF Allowlist, OpenSky Quota Guards & 429 Cooldown", () => {
  it("strictly enforces the 3 official OSINT URL allowlist prefixes and rejects SSRF attempts", () => {
    expect(
      validateOsintUrl(
        "https://opensky-network.org/api/states/all?lamin=21&lomin=119&lamax=25&lomax=123",
      ),
    ).toContain("opensky-network.org");
    expect(
      validateOsintUrl(
        "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson",
      ),
    ).toContain("earthquake.usgs.gov");
    expect(
      validateOsintUrl(
        "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json",
      ),
    ).toContain("submarinecablemap.com");

    expect(() =>
      validateOsintUrl("http://opensky-network.org/api/states/all"),
    ).toThrow(/allowlist/i);
    expect(() =>
      validateOsintUrl("https://169.254.169.254/latest/meta-data"),
    ).toThrow(/allowlist/i);
    expect(() =>
      validateOsintUrl("https://opensky-network.org/api/@evil.com/x"),
    ).toThrow(/forbidden/i);
    expect(() =>
      validateOsintUrl(
        "https://earthquake.usgs.gov/earthquakes/feed/../secret",
      ),
    ).toThrow(/traversal/i);
  });

  it("blocks OpenSky requests when zoom < 5 or bbox area > 200 sq deg, and enters cooldown on HTTP 429", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes("opensky-network.org")) {
        return new Response(
          JSON.stringify({
            time: 1700000000,
            states: [
              [
                "899001",
                "CAL101  ",
                "Taiwan",
                1700000000,
                1700000000,
                121.23,
                25.08,
                10200,
                false,
                245.5,
                42.0,
              ],
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const client = new OsintFeedClient({
      appMode: "studio",
      fetchImpl: fetchMock as unknown as typeof fetch,
      isTauri: () => false,
    });
    const coordinator = new OsintFeedCoordinator({
      appMode: "studio",
      client,
    });

    // 1. Zoom too low (zoom = 3) -> MUST block request
    coordinator.updateViewport(TAIWAN_REGIONAL_BOUNDS, 3);
    await coordinator.toggleLayer("live_flights", true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(coordinator.getState().flightsViewportTooLarge).toBe(true);

    // 2. Area too large (1500 sq deg even at zoom 6) -> MUST block request
    coordinator.updateViewport(CONTINENTAL_BOUNDS, 6);
    await coordinator.refreshFlights();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(coordinator.getState().flightsViewportTooLarge).toBe(true);

    // 3. Compliant regional view (Taiwan, zoom = 7, 16 sq deg) -> fetches & parses aircraft
    coordinator.updateViewport(TAIWAN_REGIONAL_BOUNDS, 7);
    await coordinator.refreshFlights();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(coordinator.getState().flightsViewportTooLarge).toBe(false);
    expect(coordinator.getState().layers.live_flights.count).toBe(1);
    expect(coordinator.getRenderData().flights[0]!.callsign).toBe("CAL101");
    expect(coordinator.getRenderData().flights[0]!.trueTrackDeg).toBe(42);

    // 4. Simulate HTTP 429 with X-Rate-Limit-Retry-After-Seconds: 45 -> enters cooldown & blocks retries
    fetchMock.mockImplementationOnce(async () => {
      return new Response(JSON.stringify({ message: "Too Many Requests" }), {
        status: 429,
        headers: { "X-Rate-Limit-Retry-After-Seconds": "45" },
      });
    });

    await coordinator.refreshFlights();
    expect(coordinator.getState().flightsRateLimitRemainingSec).toBeGreaterThanOrEqual(44);
    expect(coordinator.getState().flightsRateLimitRemainingSec).toBeLessThanOrEqual(45);

    // Subsequent manual refresh during cooldown MUST NOT call upstream again
    const callsBefore = fetchMock.mock.calls.length;
    await coordinator.refreshFlights();
    expect(fetchMock.mock.calls.length).toBe(callsBefore);

    coordinator.dispose();
  });

  it("caches TeleGeography submarine cables locally for 7 days via IStorageAdapter", async () => {
    const diskCache = new Map<string, unknown>();
    const mockStorage = {
      adapterName: "tauri",
      isReadOnly: false,
      readCacheJson: vi.fn(async (key: string) => diskCache.get(key) ?? null),
      writeCacheJson: vi.fn(async (key: string, payload: unknown) => {
        diskCache.set(key, payload);
      }),
    } as unknown as IStorageAdapter;

    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: [121.5, 25.0] },
              properties: { id: "c1", name: "APG" },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const client = new OsintFeedClient({
      appMode: "studio",
      fetchImpl: fetchMock as unknown as typeof fetch,
      isTauri: () => false,
    });

    // First launch: fetches cables + landing points (2 calls) and writes disk cache
    const coord1 = new OsintFeedCoordinator({
      appMode: "studio",
      client,
      storageAdapter: mockStorage,
    });
    await coord1.toggleLayer("submarine_cables", true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mockStorage.writeCacheJson).toHaveBeenCalledTimes(1);
    expect(coord1.getState().layers.submarine_cables.count).toBe(1);
    coord1.dispose();

    // Second launch (fresh instance): hits 7-day disk cache with ZERO network requests
    fetchMock.mockClear();
    const coord2 = new OsintFeedCoordinator({
      appMode: "studio",
      client,
      storageAdapter: mockStorage,
    });
    await coord2.toggleLayer("submarine_cables", true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(coord2.getState().layers.submarine_cables.count).toBe(1);
    coord2.dispose();
  });
});

describe("Stage 8B: Dynamic Legal Attribution, Viewer Fallback & Tauri CSP", () => {
  it("appends and removes USGS, TeleGeography, and OpenSky attributions dynamically on WorldMapFacade", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({ type: "FeatureCollection", features: [] }),
        { status: 200 },
      );
    });
    const client = new OsintFeedClient({
      appMode: "studio",
      fetchImpl: fetchMock as unknown as typeof fetch,
      isTauri: () => false,
    });
    const osintCoordinator = new OsintFeedCoordinator({
      appMode: "studio",
      client,
    });
    const facade = new WorldMapFacade({
      appMode: "studio",
      osintFeedCoordinator: osintCoordinator,
    });

    // Default: all OSINT layers off -> only vector basemap attribution
    expect(facade.getSnapshot().basemapAttribution).not.toContain(
      OSINT_ATTRIBUTION_USGS,
    );
    expect(facade.getSnapshot().basemapAttribution).not.toContain(
      OSINT_ATTRIBUTION_TELEGEOGRAPHY,
    );
    expect(facade.getSnapshot().basemapAttribution).not.toContain(
      OSINT_ATTRIBUTION_OPENSKY,
    );

    await facade.toggleOsintLayer("earthquakes", true);
    expect(facade.getSnapshot().basemapAttribution).toContain(
      OSINT_ATTRIBUTION_USGS,
    );

    await facade.toggleOsintLayer("submarine_cables", true);
    expect(facade.getSnapshot().basemapAttribution).toContain(
      OSINT_ATTRIBUTION_TELEGEOGRAPHY,
    );

    await facade.toggleOsintLayer("live_flights", true);
    expect(facade.getSnapshot().basemapAttribution).toContain(
      OSINT_ATTRIBUTION_OPENSKY,
    );

    // Turning layers off removes their attributions immediately
    await facade.toggleOsintLayer("earthquakes", false);
    await facade.toggleOsintLayer("submarine_cables", false);
    await facade.toggleOsintLayer("live_flights", false);
    expect(facade.getSnapshot().basemapAttribution).not.toContain(
      OSINT_ATTRIBUTION_USGS,
    );
    expect(facade.getSnapshot().basemapAttribution).not.toContain(
      OSINT_ATTRIBUTION_TELEGEOGRAPHY,
    );
    expect(facade.getSnapshot().basemapAttribution).not.toContain(
      OSINT_ATTRIBUTION_OPENSKY,
    );

    facade.dispose();
  });

  it("gracefully flags desktop-only CORS notice in viewer mode without throwing", async () => {
    const corsRejectFetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch (CORS blocked)");
    });
    const viewerClient = new OsintFeedClient({
      appMode: "viewer",
      fetchImpl: corsRejectFetch as unknown as typeof fetch,
      isTauri: () => false,
    });
    const coord = new OsintFeedCoordinator({
      appMode: "viewer",
      client: viewerClient,
    });

    await coord.toggleLayer("submarine_cables", true);
    expect(coord.getState().layers.submarine_cables.isDesktopOnlyNotice).toBe(
      true,
    );
    expect(coord.getState().layers.submarine_cables.errorMessage).toBeNull();
    coord.dispose();
  });

  it("permits OSINT domains in Tauri CSP connect-src", () => {
    const confRaw = readFileSync(
      path.resolve(process.cwd(), "src-tauri/tauri.conf.json"),
      "utf8",
    );
    const conf = JSON.parse(confRaw) as {
      app: { security: { csp: string } };
    };
    const csp = conf.app.security.csp;
    expect(csp).toContain("https://earthquake.usgs.gov");
    expect(csp).toContain("https://www.submarinecablemap.com");
    expect(csp).toContain("https://opensky-network.org");
  });
});
