import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AtomicFileStore } from "../server/AtomicFileStore.ts";
import {
  OPEN_METEO_ATTRIBUTION,
  WAYBACK_CATALOG_CACHE_TTL_MS,
  WEATHER_CACHE_TTL_MS,
  WaybackCoordinator,
  WeatherCoordinator,
  WorldClockCoordinator,
} from "../src/coordinators/index.ts";
import {
  DEFAULT_WORLD_CLOCKS,
  ESRI_WAYBACK_CONFIG_EXACT_URL,
  ReadOnlyModeError,
  ReadOnlySnapshotBuilder,
  SeedDataFactory,
  validateWaybackTileUrl,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  SATELLITE_RASTER_LAYER_ID,
  WAYBACK_RASTER_LAYER_ID,
  WAYBACK_SOURCE_ID,
  WaybackLayerTool,
} from "../src/map/index.ts";
import {
  OpenMeteoClient,
  StaticSnapshotAdapter,
  WaybackCatalogClient,
  mapWmoWeatherCode,
  roundCoordinateForPrivacy,
} from "../src/services/index.ts";

const MOCK_WAYBACK_CONFIG = {
  "10": {
    itemURL:
      "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/10/{level}/{row}/{col}",
    itemTitle: "World Imagery (Wayback 2014-02-20)",
  },
  "11135": {
    itemURL:
      "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/11135/{level}/{row}/{col}",
    itemTitle: "World Imagery (Wayback 2019-06-26)",
  },
  "11136": {
    itemURL:
      "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/11136/{level}/{row}/{col}",
    itemTitle: "World Imagery (Wayback 2019-11-12)",
  },
  "45441": {
    itemURL:
      "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/45441/{level}/{row}/{col}",
    itemTitle: "World Imagery (Wayback 2024-08-15)",
  },
  "99999": {
    itemURL: "https://evil.example.com/tiles/{level}/{row}/{col}",
    itemTitle: "World Imagery (Wayback 2025-01-01)",
  },
};

const MOCK_OPEN_METEO_RESPONSE = {
  timezone: "Asia/Taipei",
  current: {
    temperature_2m: 26.4,
    apparent_temperature: 28.2,
    relative_humidity_2m: 74,
    wind_speed_10m: 12.6,
    precipitation: 0.0,
    weather_code: 2,
    is_day: 1,
  },
  daily: {
    time: ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"],
    weather_code: [2, 61, 0, 95],
    temperature_2m_max: [27.1, 24.3, 25.8, 23.2],
    temperature_2m_min: [20.4, 18.9, 19.1, 17.8],
    precipitation_probability_max: [20, 80, 10, 90],
  },
};

describe("Stage 9: Esri Wayback Time Machine", () => {
  it("parses waybackconfig.json, converts {level}/{row}/{col} to {z}/{y}/{x}, filters non-Wayback URLs, and builds yearly representatives", () => {
    const client = new WaybackCatalogClient({ appMode: "studio" });
    const parsed = client.parseCatalog(MOCK_WAYBACK_CONFIG);

    // Non-Wayback entry (99999) must be rejected
    expect(parsed).toHaveLength(4);
    expect(parsed[0]!.releaseDate).toBe("2024-08-15");
    expect(parsed[0]!.releaseNum).toBe(45441);
    expect(parsed[0]!.tileUrl).toContain("/tile/45441/{z}/{y}/{x}");
    expect(parsed[0]!.tileUrl).not.toContain("{level}");
    expect(parsed[parsed.length - 1]!.releaseDate).toBe("2014-02-20");

    const yearly = client.selectYearlyRepresentative(parsed);
    expect(yearly.map((item) => item.year)).toEqual([2024, 2019, 2014]);
    expect(yearly[1]!.releaseDate).toBe("2019-11-12");

    expect(() =>
      validateWaybackTileUrl("https://evil.example.com/{z}/{y}/{x}"),
    ).toThrow();
  });

  it("caches Wayback catalog for 24 hours, updates dynamic Esri attribution, and toggles peek-latest opacity cleanly", async () => {
    let clockMs = 1_700_000_000_000;
    const fetchMock = vi.fn(async (_url: string) => {
      return new Response(JSON.stringify(MOCK_WAYBACK_CONFIG), { status: 200 });
    });
    const client = new WaybackCatalogClient({
      appMode: "studio",
      fetchImpl: fetchMock as unknown as typeof fetch,
      isTauri: () => false,
    });
    const coordinator = new WaybackCoordinator({
      catalogClient: client,
      now: () => clockMs,
    });

    await coordinator.setEnabled(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `/api/osint?url=${encodeURIComponent(ESRI_WAYBACK_CONFIG_EXACT_URL)}`,
    );

    const state1 = coordinator.getState();
    expect(state1.enabled).toBe(true);
    expect(state1.selectedRelease).not.toBeNull();
    expect(state1.attributionText).toBe(
      `Powered by Esri (World Imagery Wayback - ${state1.selectedRelease!.releaseDate})`,
    );

    // Disable & re-enable within 24h -> served from cache without refetching
    await coordinator.setEnabled(false);
    expect(coordinator.getAttributionText()).toBeNull();
    await coordinator.setEnabled(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Selecting release 10 updates attribution date
    coordinator.selectRelease(10);
    expect(coordinator.getAttributionText()).toBe(
      "Powered by Esri (World Imagery Wayback - 2014-02-20)",
    );

    // Hold to peek latest drops effective opacity to 0
    coordinator.setOpacityPct(80);
    expect(coordinator.getEffectiveOpacity()).toBeCloseTo(0.8);
    coordinator.setPeekingLatest(true);
    expect(coordinator.getEffectiveOpacity()).toBe(0);
    expect(coordinator.getAttributionText()).toBeNull();
    coordinator.setPeekingLatest(false);
    expect(coordinator.getEffectiveOpacity()).toBeCloseTo(0.8);

    // After 24h TTL expires, catalog refetches cleanly
    clockMs += WAYBACK_CATALOG_CACHE_TTL_MS + 1000;
    await coordinator.ensureCatalogLoaded();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("inserts Wayback raster layer above satellite and below roads/3D buildings without calling setStyle()", () => {
    const layers: Array<{ id: string; type: string }> = [
      { id: "background", type: "background" },
      { id: SATELLITE_RASTER_LAYER_ID, type: "raster" },
      { id: "road_primary", type: "line" },
      { id: "my-world-map-buildings-3d", type: "fill-extrusion" },
      { id: "place_label", type: "symbol" },
    ];
    const sources = new Map<string, Record<string, unknown>>();
    const addedCalls: Array<{ id: string; beforeId?: string }> = [];
    const paintUpdates: Array<{ id: string; name: string; value: unknown }> = [];

    const fakeMap = {
      getStyle: () => ({ layers }),
      getSource: (id: string) => sources.get(id),
      addSource: (id: string, src: Record<string, unknown>) => {
        sources.set(id, src);
      },
      removeSource: (id: string) => {
        sources.delete(id);
      },
      getLayer: (id: string) => layers.find((l) => l.id === id),
      addLayer: (layer: Record<string, unknown>, beforeId?: string) => {
        const id = String(layer.id);
        addedCalls.push({ id, beforeId });
        const idx = beforeId ? layers.findIndex((l) => l.id === beforeId) : -1;
        const entry = { id, type: String(layer.type) };
        if (idx >= 0) {
          layers.splice(idx, 0, entry);
        } else {
          layers.push(entry);
        }
      },
      removeLayer: (id: string) => {
        const idx = layers.findIndex((l) => l.id === id);
        if (idx >= 0) {
          layers.splice(idx, 1);
        }
      },
      setLayoutProperty: vi.fn(),
      setPaintProperty: (id: string, name: string, value: unknown) => {
        paintUpdates.push({ id, name, value });
      },
    };

    const tool = new WaybackLayerTool({
      getMap: () => fakeMap,
      isStyleReady: () => true,
    });

    tool.sync({
      enabled: true,
      tileUrl:
        "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/10/{z}/{y}/{x}",
      opacity: 0.75,
    });

    expect(sources.has(WAYBACK_SOURCE_ID)).toBe(true);
    expect(addedCalls[0]).toEqual({
      id: WAYBACK_RASTER_LAYER_ID,
      beforeId: "road_primary",
    });

    const satIdx = layers.findIndex((l) => l.id === SATELLITE_RASTER_LAYER_ID);
    const waybackIdx = layers.findIndex((l) => l.id === WAYBACK_RASTER_LAYER_ID);
    const roadIdx = layers.findIndex((l) => l.id === "road_primary");
    expect(waybackIdx).toBe(satIdx + 1);
    expect(waybackIdx).toBeLessThan(roadIdx);

    // Opacity update reuses existing layer without rebuilding source
    tool.sync({
      enabled: true,
      tileUrl:
        "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/10/{z}/{y}/{x}",
      opacity: 0,
    });
    expect(addedCalls).toHaveLength(1);
    expect(paintUpdates).toContainEqual({
      id: WAYBACK_RASTER_LAYER_ID,
      name: "raster-opacity",
      value: 0,
    });
  });
});

describe("Stage 9: Open-Meteo Live Global Weather (Privacy-Rounded & Cached)", () => {
  it("rounds coordinates to 2 decimal places, transmits zero PII, maps WMO codes, and caches for 10 minutes", async () => {
    expect(roundCoordinateForPrivacy(25.033964)).toBe(25.03);
    expect(roundCoordinateForPrivacy(121.564468)).toBe(121.56);

    expect(mapWmoWeatherCode(0, true).descriptionZhTw).toBe("晴朗");
    expect(mapWmoWeatherCode(95, true).icon).toBe("thunderstorm");
    expect(mapWmoWeatherCode(61, true).descriptionEn).toBe("Rain");

    let clockMs = 1_700_000_000_000;
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      requestedUrls.push(url);
      return new Response(JSON.stringify(MOCK_OPEN_METEO_RESPONSE), {
        status: 200,
      });
    });

    const client = new OpenMeteoClient({
      appMode: "studio",
      fetchImpl: fetchMock as unknown as typeof fetch,
      isTauri: () => false,
    });
    const coordinator = new WeatherCoordinator({
      client,
      now: () => clockMs,
    });

    const first = await coordinator.fetchWeather([121.564468, 25.033964], {
      targetLabel: "Secret Home Office",
      openFloating: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sentUrl = decodeURIComponent(requestedUrls[0]!);
    expect(sentUrl).toContain("latitude=25.03");
    expect(sentUrl).toContain("longitude=121.56");
    expect(sentUrl).not.toContain("25.033964");
    expect(sentUrl).not.toContain("Secret");
    expect(first.isFloatingOpen).toBe(true);
    expect(first.isFromCache).toBe(false);
    expect(first.data?.temperatureC).toBe(26.4);
    expect(first.data?.forecast).toHaveLength(4);
    expect(first.attributionText).toBe(OPEN_METEO_ATTRIBUTION);

    // Nearby coordinate rounding to same 25.03, 121.56 hits 10-minute cache
    const second = await coordinator.fetchWeather([121.561, 25.034], {
      targetLabel: "Taipei 101",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second.isFromCache).toBe(true);

    // After 10-minute TTL expires, fetches fresh weather
    clockMs += WEATHER_CACHE_TTL_MS + 1000;
    const third = await coordinator.fetchWeather([121.561, 25.034]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(third.isFromCache).toBe(false);
  });

  it("handles HTTP 429 rate-limit responses gracefully without throwing unhandled errors", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response("Too Many Requests", {
        status: 429,
        headers: { "Retry-After": "45" },
      });
    });

    const client = new OpenMeteoClient({
      appMode: "viewer",
      fetchImpl: fetchMock as unknown as typeof fetch,
      isTauri: () => false,
    });
    const coordinator = new WeatherCoordinator({ client });

    const state = await coordinator.fetchWeather([139.6917, 35.6895], {
      openFloating: true,
    });
    expect(state.isLoading).toBe(false);
    expect(state.errorMessage).toContain("429");
    expect(state.data).toBeNull();
  });
});

describe("Stage 9: World Clock Bookmarks Bar & Viewer Mode Security", () => {
  it("seeds 4 default global hub cities, formats Intl time/day-offset/daytime accurately, and persists in studio mode", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "mwm-clocks-"));
    try {
      const store = new AtomicFileStore({ dataDir: tmpDir });
      const seededFile = await store.readWorldClocks();
      expect(seededFile.clocks).toHaveLength(4);
      expect(seededFile.clocks.map((c) => c.id)).toEqual(
        DEFAULT_WORLD_CLOCKS.map((c) => c.id),
      );

      const created = await store.createWorldClock({
        id: "london",
        label: { "zh-TW": "倫敦", en: "London" },
        timeZone: "Europe/London",
        lng: -0.1276,
        lat: 51.5072,
      });
      expect(created.id).toBe("london");
      expect((await store.readWorldClocks()).clocks).toHaveLength(5);

      await store.deleteWorldClock("london");
      expect((await store.readWorldClocks()).clocks).toHaveLength(4);

      // Pure Intl formatting check at fixed UTC timestamp (2026-07-01T14:30:00Z):
      // Asia/Taipei (UTC+8) = 22:30 (2026-07-01, nighttime)
      // America/New_York (UTC-4 EDT) = 10:30 (2026-07-01, daytime, +0)
      // Asia/Tokyo (UTC+9) = 23:30 (2026-07-01, nighttime)
      const coordinator = new WorldClockCoordinator({
        appMode: "studio",
        now: () => new Date("2026-07-01T14:30:00.000Z"),
        localTimeZone: "Asia/Taipei",
      });

      const state = coordinator.getState();
      expect(state.localTimeText).toBe("22:30");
      expect(state.clocks).toHaveLength(4);

      const taipei = state.clocks.find((c) => c.item.id === "clock-taipei")!;
      const ashburn = state.clocks.find((c) => c.item.id === "clock-ashburn")!;
      expect(taipei.localTimeText).toBe("22:30");
      expect(taipei.isDaytime).toBe(false);
      expect(taipei.dayOffsetLabel).toBe("+0");
      expect(ashburn.localTimeText).toBe("10:30");
      expect(ashburn.isDaytime).toBe(true);
      expect(ashburn.dayOffsetLabel).toBe("+0");

      // Snapshot builder includes world-clocks.json
      const seedFactory = new SeedDataFactory();
      const manifest = seedFactory.createDefaultWorkspaceManifest();
      const builder = new ReadOnlySnapshotBuilder();
      const bundle = builder.buildSnapshot(
        manifest,
        { us_datacenters_sample: seedFactory.createUsDataCentersCollection() },
        {
          workspaceIds: ["us_datacenters_sample"],
          stripMarkdownNotes: true,
          statsAndCoordinatesOnly: false,
        },
      );
      const filesMap = builder.serializeToFilesMap(bundle);
      expect(filesMap["world-clocks.json"]).toBeDefined();
      expect(JSON.parse(filesMap["world-clocks.json"]!).clocks).toHaveLength(4);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces ReadOnlyModeError on all world clock write operations in viewer mode", async () => {
    const staticAdapter = new StaticSnapshotAdapter({
      baseUrl: "./snapshot",
      fetchImpl: (async () =>
        new Response(JSON.stringify({ version: 1, clocks: DEFAULT_WORLD_CLOCKS }), {
          status: 200,
        })) as unknown as typeof fetch,
    });

    const loaded = await staticAdapter.loadWorldClocks();
    expect(loaded).toHaveLength(4);

    await expect(
      staticAdapter.createWorldClock({
        label: { "zh-TW": "雪梨", en: "Sydney" },
        timeZone: "Australia/Sydney",
        lng: 151.2093,
        lat: -33.8688,
      }),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    await expect(
      staticAdapter.deleteWorldClock("taipei"),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    await expect(
      viewerFacade.addWorldClock({
        label: { "zh-TW": "雪梨", en: "Sydney" },
        timeZone: "Australia/Sydney",
        lng: 151.2093,
        lat: -33.8688,
      }),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    await expect(
      viewerFacade.deleteWorldClock("taipei"),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    viewerFacade.dispose();
  });
});
