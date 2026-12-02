import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TRAVEL_COLOR_SCHEME,
  ExternalPortalUrlBuilder,
  PlaceFeatureSchema,
  computeMapScaleBar,
  computeTravelEstimate,
  computeTravelEstimateFromRoadKm,
  computeTripPlanMetrics,
  optimizeTripStopOrder,
  validateOsrmRouteUrl,
  type PlaceFeature,
  type WorkspaceManifest,
} from "../src/domain/index.ts";
import {
  BookmarkCoordinator,
  LiveWebcamCoordinator,
  NearbyDiscoveryCoordinator,
  PlaceRepositoryManager,
  SpatialToolCoordinator,
  TripPlannerCoordinator,
  WorldClockCoordinator,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  OsrmRoutingClient,
  OverpassNearbyClient,
  type IStorageAdapter,
} from "../src/services/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";

function makePlace(
  id: string,
  title: string,
  coordinates: [number, number],
  status: "visited" | "wishlist" = "wishlist",
): PlaceFeature {
  return PlaceFeatureSchema.parse({
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates },
    properties: {
      id,
      title,
      countryCode: "TW",
      city: "Taipei",
      status,
      category: "landmark",
      tags: [],
      markdownNote: "",
      images: [],
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
  });
}

function createStaticAdapter(places: PlaceFeature[]): IStorageAdapter {
  const manifest: WorkspaceManifest = {
    version: 1,
    defaultWorkspaceId: "personal_travel",
    workspaces: [
      {
        id: "personal_travel",
        name: { "zh-TW": "台北口袋名單", en: "Taipei List" },
        description: { "zh-TW": "口袋名單", en: "Saved list" },
        themeType: "travel",
        defaultVisualMode: "both",
        colorScheme: DEFAULT_TRAVEL_COLOR_SCHEME,
        filePath: "data/workspaces/personal_travel.geojson",
        metricFields: [],
        dimensionFields: ["countryCode", "category", "status"],
        isShareable: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };

  return {
    adapterName: "static_snapshot",
    isReadOnly: true,
    loadWorkspaceManifest: async () => manifest,
    createWorkspace: async () => {
      throw new Error("read-only");
    },
    renameWorkspace: async () => {
      throw new Error("read-only");
    },
    deleteWorkspace: async () => {
      throw new Error("read-only");
    },
    loadWorkspacePlaces: async () => ({
      type: "FeatureCollection",
      features: places,
    }),
    createPlace: async () => {
      throw new Error("read-only");
    },
    updatePlace: async () => {
      throw new Error("read-only");
    },
    deletePlace: async () => {
      throw new Error("read-only");
    },
    importPlaces: async () => {
      throw new Error("read-only");
    },
    clearWorkspacePlaces: async () => {
      throw new Error("read-only");
    },
    setAllWorkspacePlacesStatus: async () => {
      throw new Error("read-only");
    },
    loadWorkspaceTracks: async () => ({
      type: "FeatureCollection",
      features: [],
    }),
    importWorkspaceTracks: async () => {
      throw new Error("read-only");
    },
    clearWorkspaceTracks: async () => {
      throw new Error("read-only");
    },
    loadBookmarks: async () => [],
    createBookmark: async () => {
      throw new Error("read-only");
    },
    renameBookmark: async () => {
      throw new Error("read-only");
    },
    deleteBookmark: async () => "",
    loadWorldClocks: async () => [],
    createWorldClock: async () => {
      throw new Error("read-only");
    },
    deleteWorldClock: async () => "",
    loadWebcams: async () => [],
    createWebcam: async () => {
      throw new Error("read-only");
    },
    updateWebcam: async () => {
      throw new Error("read-only");
    },
    deleteWebcam: async () => "",
  };
}

describe("Practical Outing Companion Pack (Scale Bar, ETA, Transit Stops, Saved Radar & Day-Trip Optimizer)", () => {
  it("computes accurate Web Mercator scale bar steps by zoom and latitude", () => {
    const streetTaipei = computeMapScaleBar(16, 25.0339, 112);
    expect(streetTaipei.meters).toBeGreaterThanOrEqual(50);
    expect(streetTaipei.meters).toBeLessThanOrEqual(500);
    expect(streetTaipei.label).toMatch(/m$/);
    expect(streetTaipei.widthPx).toBeGreaterThanOrEqual(28);
    expect(streetTaipei.widthPx).toBeLessThanOrEqual(112);

    const worldScale = computeMapScaleBar(2, 25.0339, 112);
    expect(worldScale.meters).toBeGreaterThanOrEqual(1_000_000);
    expect(worldScale.label).toMatch(/km$/);

    // Higher latitude compresses ground meters per pixel -> smaller or equal metric step
    const equator = computeMapScaleBar(14, 0, 112);
    const highLat = computeMapScaleBar(14, 65, 112);
    expect(highLat.meters).toBeLessThanOrEqual(equator.meters);
  });

  it("estimates door-to-door walk/bike/drive minutes and recommends transit modes", () => {
    const close = computeTravelEstimate(0.5);
    expect(close.recommendedMode).toBe("walk");
    expect(close.walkMinutes).toBeGreaterThan(close.bikeMinutes);
    expect(close.bikeMinutes).toBeGreaterThanOrEqual(close.driveMinutes);

    const mid = computeTravelEstimate(1.6);
    expect(mid.recommendedMode).toBe("bike_or_bus");

    const far = computeTravelEstimate(6.5);
    expect(far.recommendedMode).toBe("transit_or_drive");
  });

  it("generates zero-fee official Google Maps & Apple Maps public transit deep-links", () => {
    const builder = new ExternalPortalUrlBuilder();
    const gTransit = builder.buildByKind(
      "google_transit",
      [121.5315, 25.1119],
      "大葉高島屋",
    );
    expect(gTransit).toContain("https://www.google.com/maps/dir/?api=1");
    expect(gTransit).toContain("travelmode=transit");

    const aTransit = builder.buildByKind(
      "apple_transit",
      [121.5315, 25.1119],
      "大葉高島屋",
    );
    expect(aTransit).toContain("https://maps.apple.com/");
    expect(aTransit).toContain("dirflg=r");
  });

  it("parses and caches on-demand nearest MRT/rail stations & bus stops via Overpass mirrors", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: "node",
              id: 1,
              lat: 25.1031,
              lon: 121.5226,
              tags: { "name:zh-Hant": "芝山站", railway: "station" },
            },
            {
              type: "node",
              id: 2,
              lat: 25.1095,
              lon: 121.5225,
              tags: { "name:zh-Hant": "明德站", station: "subway" },
            },
            {
              type: "node",
              id: 3,
              lat: 25.1112,
              lon: 121.5311,
              tags: { "name:zh-Hant": "天母棒球場", highway: "bus_stop" },
            },
            {
              type: "node",
              id: 4,
              lat: 25.1115,
              lon: 121.5318,
              tags: { "name:zh-Hant": "天母棒球場", highway: "bus_stop" },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const client = new OverpassNearbyClient({
      appMode: "pwa",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const coordinator = new NearbyDiscoveryCoordinator({
      appMode: "pwa",
      client,
    });

    const first = await coordinator.lookupNearestTransitStops(
      [121.5315, 25.1119],
      "zh-TW",
    );
    expect(first.isLoading).toBe(false);
    expect(first.errorMessage).toBeNull();
    expect(first.railStops.map((s) => s.name)).toEqual(["明德站", "芝山站"]);
    expect(first.busStops).toHaveLength(1); // deduplicated by stop name
    expect(first.busStops[0]?.name).toBe("天母棒球場");
    expect(first.busStops[0]?.walkMinutes).toBeGreaterThanOrEqual(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second call hits 5-minute TTL cache without another network round-trip
    const second = await coordinator.lookupNearestTransitStops(
      [121.5315, 25.1119],
      "zh-TW",
    );
    expect(second.isFromCache).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sorts Saved Pocket List Proximity Radar by distance and filters unvisited wishlist spots", () => {
    const places = [
      makePlace("p-far", "台北 101", [121.5645, 25.0339], "visited"),
      makePlace("p-near-wish", "天母豆漿", [121.532, 25.1122], "wishlist"),
      makePlace("p-mid-vis", "芝山咖啡", [121.525, 25.105], "visited"),
    ];

    const planner = new TripPlannerCoordinator();
    const allSorted = planner.computeSavedNearbyPlaces(
      places,
      [121.5315, 25.1119],
      500,
      "all",
    );
    expect(allSorted.map((i) => i.place.id)).toEqual([
      "p-near-wish",
      "p-mid-vis",
      "p-far",
    ]);
    expect(allSorted[0]?.withinRadius).toBe(true);
    expect(allSorted[2]?.withinRadius).toBe(false);

    const wishlistOnly = planner.computeSavedNearbyPlaces(
      places,
      [121.5315, 25.1119],
      500,
      "wishlist",
    );
    expect(wishlistOnly).toHaveLength(1);
    expect(wishlistOnly[0]?.place.id).toBe("p-near-wish");
  });

  it("optimizes day-trip stop order via Nearest-Neighbor + 2-opt and syncs numbered overlay via WorldMapFacade", async () => {
    // 4 stops in a line north-to-south, entered intentionally out of order [A, D, B, C]
    const stopA = makePlace("a", "Stop A (Start)", [121.53, 25.12]);
    const stopB = makePlace("b", "Stop B", [121.53, 25.10]);
    const stopC = makePlace("c", "Stop C", [121.53, 25.07]);
    const stopD = makePlace("d", "Stop D", [121.53, 25.03]);

    const unordered = [stopA, stopD, stopB, stopC];
    const beforeMetrics = computeTripPlanMetrics(unordered, "walk");
    const optimized = optimizeTripStopOrder(unordered);
    const afterMetrics = computeTripPlanMetrics(optimized, "walk");

    expect(optimized.map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
    expect(afterMetrics.totalDistanceKm).toBeLessThan(
      beforeMetrics.totalDistanceKm,
    );

    const syncTripOverlay = vi.fn();
    const fitToFeatures = vi.fn();
    const adapter = createStaticAdapter(unordered);
    const facade = new WorldMapFacade({
      appMode: "viewer",
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      bookmarkCoordinator: new BookmarkCoordinator(adapter),
      worldClockCoordinator: new WorldClockCoordinator({ storageAdapter: adapter }),
      liveWebcamCoordinator: new LiveWebcamCoordinator({ storageAdapter: adapter }),
      mapCoordinator: {
        getVisualMode: () => "both",
        getDeckLens: () => "none",
        getDeckLensConfig: () => ({
          radiusKm: 60,
          elevationScale: 1,
          weightField: null,
        }),
        setDeckLensConfig: vi.fn(),
        getProjection: () => "mercator",
        setLocale: vi.fn(),
        setNativePoisEnabled: vi.fn(),
        syncPlaces: vi.fn(),
        syncChoropleth: vi.fn(),
        syncTracks: vi.fn(),
        setTracksVisible: vi.fn(),
        setColorScheme: vi.fn(),
        setVisualMode: vi.fn(),
        setSelectedPlaceId: vi.fn(),
        setPickCoordinateMode: vi.fn(),
        setSpatialToolActive: vi.fn(),
        syncSpatialOverlay: vi.fn(),
        setInspectionPin: vi.fn(),
        syncTripOverlay,
        syncStoryOverlay: vi.fn(),
        fitToFeatures,
        fitToPlacesAndTracks: vi.fn(),
        flyTo: vi.fn(),
      } as never,
    });
    await facade.initialize();

    facade.setTripPlannerOpen(true);
    facade.toggleTripPlannerStop("a");
    facade.toggleTripPlannerStop("d");
    facade.toggleTripPlannerStop("b");
    facade.toggleTripPlannerStop("c");

    facade.optimizeTripPlannerOrder();
    const plan = facade.getSnapshot().tripPlanner;
    expect(plan.stopIds).toEqual(["a", "b", "c", "d"]);
    expect(plan.isOptimized).toBe(true);
    expect(plan.legs).toHaveLength(3);
    expect(syncTripOverlay).toHaveBeenLastCalledWith({
      stops: [
        { id: "a", order: 1, title: "Stop A (Start)", coordinates: [121.53, 25.12] },
        { id: "b", order: 2, title: "Stop B", coordinates: [121.53, 25.10] },
        { id: "c", order: 3, title: "Stop C", coordinates: [121.53, 25.07] },
        { id: "d", order: 4, title: "Stop D", coordinates: [121.53, 25.03] },
      ],
      isExactRoad: false,
    });
    expect(fitToFeatures).toHaveBeenCalled();

    // Launching 3D Story Mode preview works even in viewer mode without throwing ReadOnlyModeError
    expect(facade.startStoryFromTripPlan()).toBe(true);
    expect(facade.getSnapshot().story.isActive).toBe(true);
  });

  it("enforces OSRM SSRF allowlist, fetches real street geometry with TTL cache, and upgrades TripPlanner & Distance Ruler to exact road distances", async () => {
    // SSRF allowlist rejects non-OSRM hosts, unsupported profiles, and path traversal
    expect(() =>
      validateOsrmRouteUrl(
        "https://router.project-osrm.org/route/v1/foot/121.53,25.11;121.52,25.10?overview=full&geometries=geojson",
      ),
    ).not.toThrow();
    expect(() =>
      validateOsrmRouteUrl("https://evil.example.com/route/v1/foot/121,25;122,25"),
    ).toThrow(/SSRF allowlist/i);
    expect(() =>
      validateOsrmRouteUrl("https://router.project-osrm.org/table/v1/foot/121,25;122,25"),
    ).toThrow(/SSRF allowlist/i);
    expect(() =>
      validateOsrmRouteUrl("https://router.project-osrm.org/route/v1/rocket/121,25;122,25"),
    ).toThrow(/unsupported profile/i);

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 1650,
              duration: 210,
              geometry: {
                type: "LineString",
                coordinates: [
                  [121.5315, 25.1119],
                  [121.528, 25.11],
                  [121.5226, 25.1031],
                ],
              },
              legs: [{ distance: 1650, duration: 210 }],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const routingClient = new OsrmRoutingClient({
      appMode: "pwa",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const stop1 = makePlace("s1", "大葉高島屋", [121.5315, 25.1119]);
    const stop2 = makePlace("s2", "芝山站", [121.5226, 25.1031]);

    const planner = new TripPlannerCoordinator({
      appMode: "pwa",
      routingClient,
    });
    planner.addStop(stop1.id);
    planner.addStop(stop2.id);

    // Before OSRM resolves -> displays estimated urban road/walking distance
    const beforeState = planner.buildState([stop1, stop2]);
    expect(beforeState.isExactRoad).toBe(false);
    expect(beforeState.totalDistanceKm).toBeGreaterThan(1.2);

    // Fetch real street-following route from OSRM
    await planner.refreshRoadRoute([stop1, stop2]);
    const afterState = planner.buildState([stop1, stop2]);
    expect(afterState.isExactRoad).toBe(true);
    expect(afterState.totalDistanceKm).toBe(1.65);
    expect(afterState.legs[0]?.distanceKm).toBe(1.65);
    // Realistic walking duration derived from real 1.65 km road distance (~22 min at 4.5 km/h)
    expect(afterState.totalDurationMinutes).toBe(
      computeTravelEstimateFromRoadKm(1.65).walkMinutes,
    );

    const overlay = planner.buildOverlayRenderData([stop1, stop2]);
    expect(overlay.isExactRoad).toBe(true);
    expect(overlay.routeCoordinates).toHaveLength(3);

    // SpatialToolCoordinator uses real curved street geometry in Distance Ruler overlay
    const spatial = new SpatialToolCoordinator();
    spatial.setMode("distance_ruler");
    spatial.handleMapClick([121.5315, 25.1119]);
    spatial.handleMapClick([121.5226, 25.1031]);
    spatial.setRulerRoadRoute(1.65, overlay.routeCoordinates ?? null);

    expect(spatial.getState().ruler.isExactRoad).toBe(true);
    expect(spatial.getState().ruler.roadDistanceKm).toBe(1.65);
    const rulerOverlay = spatial.buildOverlayGeoJson();
    const rulerLine = rulerOverlay.features.find(
      (f) => f.properties["kind"] === "ruler_line",
    );
    expect(rulerLine?.geometry.type).toBe("LineString");
    expect(
      (rulerLine?.geometry as { coordinates: readonly unknown[] }).coordinates,
    ).toHaveLength(3);
  });

  it("supports typing/searching origin A & destination B on Distance Ruler, auto-fitting camera, swapping A<->B, and resolving real road route", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 5420,
              duration: 720,
              geometry: {
                type: "LineString",
                coordinates: [
                  [121.5315, 25.1119],
                  [121.545, 25.095],
                  [121.5574, 25.0831],
                ],
              },
              legs: [{ distance: 5420, duration: 720 }],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const routingClient = new OsrmRoutingClient({
      appMode: "pwa",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const fitToCoordinates = vi.fn();
    const flyTo = vi.fn();
    const adapter = createStaticAdapter([]);

    const facade = new WorldMapFacade({
      appMode: "viewer",
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      bookmarkCoordinator: new BookmarkCoordinator(adapter),
      worldClockCoordinator: new WorldClockCoordinator({ storageAdapter: adapter }),
      liveWebcamCoordinator: new LiveWebcamCoordinator({ storageAdapter: adapter }),
      tripPlannerCoordinator: new TripPlannerCoordinator({
        appMode: "pwa",
        routingClient,
      }),
      mapCoordinator: {
        getVisualMode: () => "both",
        getDeckLens: () => "none",
        getDeckLensConfig: () => ({
          radiusKm: 60,
          elevationScale: 1,
          weightField: null,
        }),
        setDeckLensConfig: vi.fn(),
        getProjection: () => "mercator",
        setLocale: vi.fn(),
        setNativePoisEnabled: vi.fn(),
        syncPlaces: vi.fn(),
        syncChoropleth: vi.fn(),
        syncTracks: vi.fn(),
        setTracksVisible: vi.fn(),
        setColorScheme: vi.fn(),
        setVisualMode: vi.fn(),
        setSelectedPlaceId: vi.fn(),
        setPickCoordinateMode: vi.fn(),
        setSpatialToolActive: vi.fn(),
        syncSpatialOverlay: vi.fn(),
        setInspectionPin: vi.fn(),
        syncTripOverlay: vi.fn(),
        syncStoryOverlay: vi.fn(),
        fitToFeatures: vi.fn(),
        fitToCoordinates,
        fitToPlacesAndTracks: vi.fn(),
        flyTo,
      } as never,
    });

    // Set Origin A = 大葉高島屋
    facade.setDistanceRulerEndpoint("start", [121.5315, 25.1119], "大葉高島屋");
    expect(facade.getSnapshot().spatialTool.mode).toBe("distance_ruler");
    expect(facade.getSnapshot().spatialTool.ruler.startLabel).toBe("大葉高島屋");
    expect(flyTo).toHaveBeenCalledTimes(1);

    // Set Destination B = 內湖美麗華
    facade.setDistanceRulerEndpoint("end", [121.5574, 25.0831], "美麗華百樂園");
    expect(fitToCoordinates).toHaveBeenCalledWith(
      [
        [121.5315, 25.1119],
        [121.5574, 25.0831],
      ],
      expect.objectContaining({ maxZoom: 15.5 }),
    );

    // Wait for async OSRM street route resolution
    await new Promise((resolve) => setTimeout(resolve, 15));
    const afterRoute = facade.getSnapshot().spatialTool.ruler;
    expect(afterRoute.isExactRoad).toBe(true);
    expect(afterRoute.roadDistanceKm).toBe(5.42);

    // Swap Origin <-> Destination
    facade.swapDistanceRulerEndpoints();
    expect(facade.getSnapshot().spatialTool.ruler.startLabel).toBe("美麗華百樂園");
    expect(facade.getSnapshot().spatialTool.ruler.endLabel).toBe("大葉高島屋");
  });
});
