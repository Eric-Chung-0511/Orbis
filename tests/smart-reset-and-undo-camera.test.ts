import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CountryHubRegistry,
  DEFAULT_TAIWAN_OVERVIEW_CAMERA,
  FilterSearchCoordinator,
  GLOBAL_3D_RESET_CAMERA,
  GeocodingCoordinator,
  LocaleCoordinator,
  MapEngineCoordinator,
  PlaceRepositoryManager,
} from "../src/coordinators/index.ts";
import {
  GeoJsonValidator,
  resolveGlobeResetCamera,
  resolveRegionalOverviewFromTimeZone,
  type PlaceFeature,
  type PlacesFeatureCollection,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";

function createPlace(
  id: string,
  title: string,
  coordinates: [number, number],
): PlaceFeature {
  return {
    type: "Feature",
    id,
    geometry: {
      type: "Point",
      coordinates,
    },
    properties: {
      id,
      title,
      countryCode: "TW",
      city: "Taipei",
      status: "visited",
      category: "landmark",
      tags: ["test"],
      markdownNote: "",
      images: [],
      attributes: {},
      metrics: {},
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
  };
}

function createFakeCameraHarness(initialCamera = {
  lng: 0,
  lat: -78.5,
  zoom: 2.8,
  pitch: 55,
  bearing: 132,
}) {
  let camera = { ...initialCamera };
  const flyToCalls: Array<Record<string, unknown>> = [];
  const fitBoundsCalls: Array<{
    bounds: unknown;
    options: Record<string, unknown>;
  }> = [];

  const fakeMap = {
    getCenter: () => ({ lng: camera.lng, lat: camera.lat }),
    getZoom: () => camera.zoom,
    getPitch: () => camera.pitch,
    getBearing: () => camera.bearing,
    getContainer: () => ({ clientWidth: 430, clientHeight: 932 }),
    getCanvas: () => ({ style: { cursor: "" } }),
    flyTo: vi.fn((opts: Record<string, unknown>) => {
      flyToCalls.push(opts);
      const center = opts["center"] as [number, number] | undefined;
      if (center) {
        camera.lng = center[0];
        camera.lat = center[1];
      }
      if (typeof opts["zoom"] === "number") {
        camera.zoom = opts["zoom"];
      }
      if (typeof opts["pitch"] === "number") {
        camera.pitch = opts["pitch"];
      }
      if (typeof opts["bearing"] === "number") {
        camera.bearing = opts["bearing"];
      }
    }),
    fitBounds: vi.fn(
      (
        bounds: [[number, number], [number, number]],
        options: Record<string, unknown>,
      ) => {
        fitBoundsCalls.push({ bounds, options });
        const [[minLng, minLat], [maxLng, maxLat]] = bounds;
        camera.lng = (minLng + maxLng) / 2;
        camera.lat = (minLat + maxLat) / 2;
        camera.zoom = 11.5;
        camera.bearing =
          typeof options["bearing"] === "number" ? options["bearing"] : 0;
        camera.pitch =
          typeof options["pitch"] === "number" ? options["pitch"] : 0;
      },
    ),
    easeTo: vi.fn(),
    getSource: () => undefined,
    addSource: vi.fn(),
    getLayer: () => undefined,
    addLayer: vi.fn(),
    setLayoutProperty: vi.fn(),
    setPaintProperty: vi.fn(),
    getStyle: () => ({ layers: [] }),
  };

  const fakeSurface = {
    getMap: () => fakeMap,
    isStyleReady: () => true,
  };

  return {
    fakeMap,
    fakeSurface,
    flyToCalls,
    fitBoundsCalls,
    getCamera: () => ({ ...camera }),
    setCamera: (next: Partial<typeof camera>) => {
      camera = { ...camera, ...next };
    },
  };
}

function createMemoryPlaceRepo(
  features: readonly PlaceFeature[],
): PlaceRepositoryManager {
  const collection: PlacesFeatureCollection = {
    type: "FeatureCollection",
    features: [...features],
  };
  const fakeApi = {
    adapterName: "http" as const,
    isReadOnly: false,
    loadWorkspacePlaces: vi.fn(async () => collection),
    fetchPlaces: vi.fn(async () => collection),
    createPlace: vi.fn(),
    updatePlace: vi.fn(),
    deletePlace: vi.fn(),
  };
  const repo = new PlaceRepositoryManager(fakeApi as never, new GeoJsonValidator());
  return repo;
}

describe("Smart View Reset (Two-Stage) & Undo Last Camera Jump", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resets to Taiwan north-up overview when workspace has 0 places, then toggles to Global 3D Globe on 2nd tap", () => {
    const harness = createFakeCameraHarness({
      lng: -45,
      lat: -79,
      zoom: 3.2,
      pitch: 60,
      bearing: 145,
    });
    const mapCoordinator = new MapEngineCoordinator({
      surface: harness.fakeSurface as never,
    });

    // Stage 1 (0 places): returns from Antarctica to north-up Taiwan overview
    const stage1 = mapCoordinator.smartResetView([], 1000);
    expect(stage1.stage).toBe("overview");
    expect(stage1.usedFitBounds).toBe(false);
    expect(stage1.target.center).toEqual(DEFAULT_TAIWAN_OVERVIEW_CAMERA.center);
    expect(stage1.target.zoom).toBe(6.8);
    expect(stage1.target.bearing).toBe(0);
    expect(stage1.target.pitch).toBe(0);
    expect(harness.getCamera()).toMatchObject({
      lng: 120.96,
      lat: 23.75,
      zoom: 6.8,
      bearing: 0,
      pitch: 0,
    });

    // Previous camera state captured Antarctica view before reset
    expect(mapCoordinator.getPreviousCameraState()).toMatchObject({
      center: [-45, -79],
      zoom: 3.2,
      bearing: 145,
      pitch: 60,
    });

    // Stage 2 (already at Taiwan overview / 2nd tap): zooms out to full 3D Globe
    const stage2 = mapCoordinator.smartResetView([], 2500);
    expect(stage2.stage).toBe("globe");
    expect(stage2.target.zoom).toBe(GLOBAL_3D_RESET_CAMERA.zoom);
    expect(stage2.target.bearing).toBe(0);
    expect(stage2.target.pitch).toBe(0);
    expect(harness.getCamera()).toMatchObject({
      zoom: 1.5,
      bearing: 0,
      pitch: 0,
    });
  });

  it("fits bounds to all workspace places on Stage 1 when >= 1 places exist, then resets to Globe on Stage 2", () => {
    const places: PlaceFeature[] = [
      createPlace("p-1", "Taipei 101", [121.5645, 25.0339]),
      createPlace("p-2", "Dayeh Takashimaya", [121.5315, 25.1116]),
      createPlace("p-3", "Miramar", [121.5575, 25.0829]),
    ];

    const harness = createFakeCameraHarness({
      lng: 10,
      lat: -75,
      zoom: 3.4,
      pitch: 50,
      bearing: -90,
    });
    const mapCoordinator = new MapEngineCoordinator({
      surface: harness.fakeSurface as never,
    });

    const stage1 = mapCoordinator.smartResetView(places, 5000);
    expect(stage1.stage).toBe("overview");
    expect(stage1.usedFitBounds).toBe(true);
    expect(harness.fitBoundsCalls).toHaveLength(1);
    expect(harness.fitBoundsCalls[0]?.options).toMatchObject({
      bearing: 0,
      pitch: 0,
    });

    // Tapping a 2nd time transitions to full 3D Globe north-up
    const stage2 = mapCoordinator.smartResetView(places, 7000);
    expect(stage2.stage).toBe("globe");
    expect(harness.getCamera().zoom).toBe(1.5);
    expect(harness.getCamera().bearing).toBe(0);
    expect(harness.getCamera().pitch).toBe(0);
  });

  it("clears inspection pin, collapses mobile sheet, captures previousCameraState on jumps, restores on undo, and auto-dismisses after 12s", async () => {
    vi.useFakeTimers();

    const places: PlaceFeature[] = [
      createPlace("p-1", "Taipei 101", [121.5645, 25.0339]),
      createPlace("p-2", "Miramar", [121.5575, 25.0829]),
    ];
    const repo = createMemoryPlaceRepo(places);
    await repo.loadAll();

    const harness = createFakeCameraHarness({
      lng: 121.52,
      lat: 25.10,
      zoom: 14.2,
      pitch: 25,
      bearing: 18,
    });
    const mapCoordinator = new MapEngineCoordinator({
      surface: harness.fakeSurface as never,
    });

    const facade = new WorldMapFacade({
      mapCoordinator,
      placeRepository: repo,
      filterCoordinator: new FilterSearchCoordinator(),
      countryHubRegistry: new CountryHubRegistry(),
      localeCoordinator: new LocaleCoordinator({ storage: null }),
      geocodingCoordinator: {
        reverseGeocode: vi.fn(async () => ({
          title: "Test Building",
          address: "Taipei",
          city: "Taipei",
          countryCode: "TW" as const,
          stateOrRegion: "Taipei",
        })),
        searchPlaces: vi.fn(async () => []),
      } as unknown as GeocodingCoordinator,
    });

    // 1. Accidental map building tap records previous camera before jumping to zoom 16
    facade.inspectMapLocation([121.5645, 25.0339], []);
    expect(facade.getSnapshot().inspectedLocation).not.toBeNull();
    expect(facade.getSnapshot().previousCameraState).toMatchObject({
      center: [121.52, 25.1],
      zoom: 14.2,
      bearing: 18,
      pitch: 25,
    });
    expect(harness.getCamera().zoom).toBe(16);

    // 2. Clicking "Back / 回到剛才位置" restores exact prior view and hides pill
    const restored = facade.restorePreviousCamera();
    expect(restored).toBe(true);
    expect(facade.getSnapshot().previousCameraState).toBeNull();
    expect(harness.getCamera()).toMatchObject({
      lng: 121.52,
      lat: 25.1,
      zoom: 14.2,
      bearing: 18,
      pitch: 25,
    });

    // 3. Search jump captures previous view, then Smart View Reset clears inspection & collapses sheet
    facade.inspectGeocodingResult({
      id: "geo-1",
      title: "Shibuya",
      subtitle: "Tokyo, Japan",
      city: "Tokyo",
      lng: 139.7016,
      lat: 35.658,
      countryCode: "JP",
      featureType: "poi",
      provider: "photon",
    });
    expect(facade.getSnapshot().inspectedLocation?.title).toBe("Shibuya");
    expect(facade.getSnapshot().previousCameraState).not.toBeNull();

    const tokenBefore = facade.getSnapshot().mobileSheetCollapseToken;
    const resetResult = facade.smartResetView();
    expect(resetResult.stage).toBe("overview");
    expect(facade.getSnapshot().inspectedLocation).toBeNull();
    expect(mapCoordinator.getInspectionPin()).toBeNull();
    expect(facade.getSnapshot().mobileSheetCollapseToken).toBe(tokenBefore + 1);
    expect(facade.getSnapshot().previousCameraState).not.toBeNull();

    // 4. After 12 seconds of inactivity, the Undo pill auto-dismisses cleanly
    vi.advanceTimersByTime(12_000);
    expect(facade.getSnapshot().previousCameraState).toBeNull();

    // 5. Random pick also captures previous camera and supports manual dismiss
    facade.pickRandomPlace();
    expect(facade.getSnapshot().previousCameraState).not.toBeNull();
    facade.dismissPreviousCameraUndo();
    expect(facade.getSnapshot().previousCameraState).toBeNull();
  });

  it("mounts 44x44 Smart View Reset button in CameraControlDock and UndoCameraJumpPill in MapViewport", () => {
    const root = process.cwd();
    const dockSrc = readFileSync(
      path.join(root, "src/features/map-viewport/CameraControlDock.tsx"),
      "utf8",
    );
    expect(dockSrc).toContain('data-testid="mobile-smart-reset-view-button"');
    expect(dockSrc).toContain("facade.smartResetView()");
    expect(dockSrc).toContain("mobile-touch-target inline-flex h-11 w-11");

    const pillSrc = readFileSync(
      path.join(root, "src/features/map-viewport/UndoCameraJumpPill.tsx"),
      "utf8",
    );
    expect(pillSrc).toContain('data-testid="undo-camera-jump-pill"');
    expect(pillSrc).toContain("facade.restorePreviousCamera()");
    expect(pillSrc).toContain("facade.dismissPreviousCameraUndo()");

    const viewportSrc = readFileSync(
      path.join(root, "src/features/map-viewport/MapViewport.tsx"),
      "utf8",
    );
    expect(viewportSrc).toContain("<UndoCameraJumpPill isMobile={isMobile} />");
  });

  it("adapts empty-workspace Smart View Reset globally via GPS priority then offline IANA timezone, orienting Stage 2 globe to user hemisphere", () => {
    // Pure offline timezone mapping (zero network calls)
    expect(resolveRegionalOverviewFromTimeZone("Asia/Taipei").center).toEqual([
      120.96, 23.75,
    ]);
    expect(resolveRegionalOverviewFromTimeZone("America/New_York").center).toEqual([
      -77.0, 39.8,
    ]);
    expect(resolveRegionalOverviewFromTimeZone("Europe/London").center).toEqual([
      -1.5, 53.5,
    ]);
    expect(resolveRegionalOverviewFromTimeZone("Asia/Tokyo").center).toEqual([
      138.25, 36.2,
    ]);
    expect(resolveRegionalOverviewFromTimeZone("Africa/Cairo").center).toEqual([
      20.0, 4.0,
    ]);
    expect(resolveGlobeResetCamera(-77.0)).toMatchObject({
      center: [-77, 22],
      zoom: 1.5,
      bearing: 0,
      pitch: 0,
    });

    // Priority 2: 0 places + active on-device GPS -> returns to user's city (zoom 11.5)
    const gpsHarness = createFakeCameraHarness({
      lng: 0,
      lat: -80,
      zoom: 2.5,
      pitch: 45,
      bearing: 90,
    });
    const gpsMapCoord = new MapEngineCoordinator({
      surface: gpsHarness.fakeSurface as never,
    });
    const gpsStage1 = gpsMapCoord.smartResetView([], {
      nowMs: 1000,
      userGpsLocation: [-73.9857, 40.7484],
      timeZone: "America/New_York",
    });
    expect(gpsStage1.stage).toBe("overview");
    expect(gpsStage1.target.center).toEqual([-73.9857, 40.7484]);
    expect(gpsStage1.target.zoom).toBe(11.5);

    const gpsStage2 = gpsMapCoord.smartResetView([], {
      nowMs: 2500,
      userGpsLocation: [-73.9857, 40.7484],
      timeZone: "America/New_York",
    });
    expect(gpsStage2.stage).toBe("globe");
    expect(gpsStage2.target.center[0]).toBeCloseTo(-73.99, 1);
    expect(gpsStage2.target.zoom).toBe(1.5);

    // Priority 3: 0 places + no GPS + US timezone -> frames US East, then Americas-facing Globe
    const tzHarness = createFakeCameraHarness({
      lng: 0,
      lat: -80,
      zoom: 2.5,
      pitch: 45,
      bearing: 90,
    });
    const tzMapCoord = new MapEngineCoordinator({
      surface: tzHarness.fakeSurface as never,
    });
    const tzStage1 = tzMapCoord.smartResetView([], {
      nowMs: 1000,
      timeZone: "America/New_York",
    });
    expect(tzStage1.stage).toBe("overview");
    expect(tzStage1.target.center).toEqual([-77.0, 39.8]);

    const tzStage2 = tzMapCoord.smartResetView([], {
      nowMs: 2500,
      timeZone: "America/New_York",
    });
    expect(tzStage2.stage).toBe("globe");
    expect(tzStage2.target.center).toEqual([-77, 22]);
    expect(tzStage2.target.zoom).toBe(1.5);
  });

  it("provides collapsible bilingual FeatureGuideModal with 4 tabs, 2 Try Now actions, and desktop/mobile triggers", () => {
    const root = process.cwd();
    const modalSrc = readFileSync(
      path.join(root, "src/features/feature-guide/FeatureGuideModal.tsx"),
      "utf8",
    );
    expect(modalSrc).toContain('data-testid="feature-guide-modal"');
    expect(modalSrc).toContain("UI_Z_INDEX.MODALS");
    expect(modalSrc).toContain('data-testid="feature-guide-try-sample"');
    expect(modalSrc).toContain('data-testid="feature-guide-try-ruler"');
    expect(modalSrc).toContain('facade.switchWorkspace("us_datacenters_sample")');
    expect(modalSrc).toContain('facade.setSpatialToolMode("distance_ruler")');

    const countryHubSrc = readFileSync(
      path.join(root, "src/features/country-hub/CountryHub.tsx"),
      "utf8",
    );
    expect(countryHubSrc).toContain('data-testid="desktop-feature-guide-button"');

    const dockSrc = readFileSync(
      path.join(root, "src/features/map-viewport/CameraControlDock.tsx"),
      "utf8",
    );
    expect(dockSrc).toContain('data-testid="dock-open-feature-guide-button"');

    const mobileTopBarSrc = readFileSync(
      path.join(root, "src/features/mobile-shell/MobileTopBar.tsx"),
      "utf8",
    );
    expect(mobileTopBarSrc).toContain('data-testid="mobile-feature-guide-button"');
  });

  it("flies smoothly to any clicked country on the 3D globe (hub and non-hub), records undo camera, and preserves place filters", () => {
    const harness = createFakeCameraHarness({
      lng: 120.96,
      lat: 23.75,
      zoom: 1.5,
      pitch: 0,
      bearing: 0,
    });
    const mapCoordinator = new MapEngineCoordinator({
      surface: harness.fakeSurface as never,
    });
    const hubRegistry = new CountryHubRegistry();

    const facade = new WorldMapFacade({
      mapCoordinator,
      filterCoordinator: new FilterSearchCoordinator(),
      countryHubRegistry: hubRegistry,
      localeCoordinator: new LocaleCoordinator({ storage: null }),
    });

    // Clicking Germany (hub country) on the 3D globe flies to Germany's camera and records prior globe view
    facade.handleGlobeCountryClick("DE", [10.4, 51.1]);
    const deTarget = hubRegistry.getCameraTarget("DE");
    expect(harness.getCamera().lng).toBeCloseTo(deTarget.center[0], 2);
    expect(harness.getCamera().lat).toBeCloseTo(deTarget.center[1], 2);
    expect(harness.getCamera().zoom).toBe(deTarget.zoom);
    expect(facade.getSnapshot().previousCameraState).toMatchObject({
      center: [120.96, 23.75],
      zoom: 1.5,
    });
    // Does not lock or mutate the user's saved-place country filter
    expect(facade.getSnapshot().filters.countryCode).toBe("ALL");

    // Clicking a non-hub country (Brazil) flies smoothly to the clicked coordinates at zoom 5.0
    facade.handleGlobeCountryClick("BR", [-47.9, -15.8]);
    expect(harness.getCamera()).toMatchObject({
      lng: -47.9,
      lat: -15.8,
      zoom: 5.0,
    });
    expect(facade.getSnapshot().filters.countryCode).toBe("ALL");
  });
});
