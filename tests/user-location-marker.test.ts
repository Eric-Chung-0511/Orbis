import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  CountryHubRegistry,
  FilterSearchCoordinator,
  GeocodingCoordinator,
  LocaleCoordinator,
  MapEngineCoordinator,
} from "../src/coordinators/index.ts";
import { GeodesicGeometryTool } from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  DEFAULT_ACCURACY_HALO_METERS,
  MAX_ACCURACY_HALO_METERS,
  MIN_ACCURACY_HALO_METERS,
  PLACES_GLOW_LAYER_ID,
  SatelliteBasemapLayerTool,
  USER_LOCATION_HALO_FILL_LAYER_ID,
  USER_LOCATION_HALO_OUTLINE_LAYER_ID,
  USER_LOCATION_HALO_SOURCE_ID,
  UserLocationLayerRenderer,
  buildAccuracyHaloPolygon,
  clampAccuracyRadiusMeters,
  type UserLocationDomElementLike,
  type UserLocationMapLike,
  type UserLocationMarkerLike,
  type UserLocationSurfaceLike,
} from "../src/map/index.ts";

interface FakeDomElement extends UserLocationDomElementLike {
  readonly tagName: string;
  readonly attributes: Record<string, string>;
  readonly children: FakeDomElement[];
  readonly listeners: Map<string, Set<(event: unknown) => void>>;
  click(event?: unknown): void;
}

function createFakeElement(tagName: string): FakeDomElement {
  const attributes: Record<string, string> = {};
  const children: FakeDomElement[] = [];
  const listeners = new Map<string, Set<(event: unknown) => void>>();

  return {
    tagName,
    className: "",
    textContent: null,
    style: {},
    attributes,
    children,
    listeners,
    setAttribute(name, value) {
      attributes[name] = value;
    },
    addEventListener(type, listener) {
      const bucket = listeners.get(type) ?? new Set();
      bucket.add(listener);
      listeners.set(type, bucket);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    appendChild(child) {
      children.push(child as FakeDomElement);
      return child;
    },
    click(event = {}) {
      for (const fn of listeners.get("click") ?? []) {
        fn(event);
      }
    },
  };
}

function createFakeUserLocationHarness() {
  const sources = new Map<
    string,
    { data: unknown; setData: ReturnType<typeof vi.fn> }
  >();
  const layers: Array<Record<string, unknown>> = [
    { id: "background", type: "background" },
    { id: "poi_label", type: "symbol", layout: { visibility: "visible" } },
    { id: PLACES_GLOW_LAYER_ID, type: "circle", layout: { visibility: "visible" } },
  ];

  let styleReady = true;
  const createdMarkers: Array<{
    element: FakeDomElement;
    lngLat: [number, number];
    removed: boolean;
    setLngLat: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  }> = [];

  const map: UserLocationMapLike & {
    getStyle(): { layers: Array<Record<string, unknown>> };
    flyTo: ReturnType<typeof vi.fn>;
    easeTo: ReturnType<typeof vi.fn>;
    getZoom: () => number;
    getPitch: () => number;
    getBearing: () => number;
    setPaintProperty: ReturnType<typeof vi.fn>;
  } = {
    getStyle: () => ({ layers }),
    flyTo: vi.fn(),
    easeTo: vi.fn(),
    getZoom: () => 13,
    getPitch: () => 0,
    getBearing: () => 0,
    setPaintProperty: vi.fn(),
    getSource: (id) => sources.get(id),
    addSource: (id, source) => {
      const entry = {
        data: source["data"],
        setData: vi.fn((next: unknown) => {
          entry.data = next;
        }),
      };
      sources.set(id, entry);
    },
    getLayer: (id) => layers.find((layer) => layer["id"] === id),
    addLayer: (layer, beforeId) => {
      const clone = {
        ...layer,
        layout: { ...((layer["layout"] as Record<string, unknown>) ?? {}) },
      };
      if (beforeId) {
        const idx = layers.findIndex((l) => l["id"] === beforeId);
        if (idx >= 0) {
          layers.splice(idx, 0, clone);
          return;
        }
      }
      layers.push(clone);
    },
    setLayoutProperty: (layerId, name, value) => {
      const layer = layers.find((l) => l["id"] === layerId);
      if (layer) {
        const layout = (layer["layout"] as Record<string, unknown>) ?? {};
        layout[name] = value;
        layer["layout"] = layout;
      }
    },
  };

  const surface: UserLocationSurfaceLike = {
    getMap: () => map,
    isStyleReady: () => styleReady,
  };

  const markerFactory = (
    element: UserLocationDomElementLike,
    coordinates: [number, number],
  ): UserLocationMarkerLike => {
    const record = {
      element: element as FakeDomElement,
      lngLat: [...coordinates] as [number, number],
      removed: false,
      setLngLat: vi.fn((next: [number, number]) => {
        record.lngLat = [...next] as [number, number];
        return marker;
      }),
      remove: vi.fn(() => {
        record.removed = true;
      }),
    };
    const marker: UserLocationMarkerLike = {
      setLngLat: record.setLngLat,
      addTo: () => marker,
      remove: record.remove,
      getElement: () => element,
    };
    createdMarkers.push(record);
    return marker;
  };

  return {
    sources,
    layers,
    map,
    surface,
    createdMarkers,
    markerFactory,
    setStyleReady: (ready: boolean) => {
      styleReady = ready;
    },
    simulateStyleReload: () => {
      sources.clear();
      layers.splice(
        0,
        layers.length,
        { id: "background", type: "background" },
        { id: "poi_label", type: "symbol", layout: { visibility: "visible" } },
        {
          id: PLACES_GLOW_LAYER_ID,
          type: "circle",
          layout: { visibility: "visible" },
        },
      );
    },
  };
}

describe("User Location Marker & GPS Accuracy Halo", () => {
  it("clamps GPS accuracy radii strictly to 15m-300m and builds accurate geodesic halo polygons", () => {
    expect(clampAccuracyRadiusMeters(undefined)).toBe(DEFAULT_ACCURACY_HALO_METERS);
    expect(clampAccuracyRadiusMeters(null)).toBe(DEFAULT_ACCURACY_HALO_METERS);
    expect(clampAccuracyRadiusMeters(-5)).toBe(DEFAULT_ACCURACY_HALO_METERS);
    expect(clampAccuracyRadiusMeters(4)).toBe(MIN_ACCURACY_HALO_METERS);
    expect(clampAccuracyRadiusMeters(48.4)).toBe(48);
    expect(clampAccuracyRadiusMeters(1250)).toBe(MAX_ACCURACY_HALO_METERS);

    const center: [number, number] = [121.5228, 25.1126];
    const polygon = buildAccuracyHaloPolygon(center, 80, 64);
    expect(polygon.type).toBe("Polygon");
    expect(polygon.coordinates[0]).toHaveLength(65);
    expect(polygon.coordinates[0]?.[0]).toEqual(polygon.coordinates[0]?.[64]);

    const geodesic = new GeodesicGeometryTool();
    const firstVertex = polygon.coordinates[0]?.[0];
    expect(firstVertex).toBeDefined();
    if (firstVertex) {
      const distMeters = geodesic.haversineDistanceKm(center, firstVertex) * 1000;
      expect(distMeters).toBeGreaterThan(75);
      expect(distMeters).toBeLessThan(85);
    }
  });

  it("mounts persistent DOM blue dot above POIs with accuracy halo, updates in-place, and supports click-to-inspect", () => {
    const harness = createFakeUserLocationHarness();
    const onMarkerClick = vi.fn();
    const renderer = new UserLocationLayerRenderer(harness.surface, {
      initialLocale: "zh-TW",
      markerFactory: harness.markerFactory,
      createElement: createFakeElement,
    });
    renderer.bindClickHandler(onMarkerClick);

    const state = renderer.setUserLocation([121.5228, 25.1126], 62);
    expect(state?.coordinates).toEqual([121.5228, 25.1126]);
    expect(state?.accuracyMeters).toBe(62);
    expect(state?.clampedAccuracyMeters).toBe(62);

    // Accuracy halo layers mounted beneath user place pins
    expect(harness.sources.has(USER_LOCATION_HALO_SOURCE_ID)).toBe(true);
    const fillIdx = harness.layers.findIndex(
      (l) => l["id"] === USER_LOCATION_HALO_FILL_LAYER_ID,
    );
    const outlineIdx = harness.layers.findIndex(
      (l) => l["id"] === USER_LOCATION_HALO_OUTLINE_LAYER_ID,
    );
    const placesIdx = harness.layers.findIndex(
      (l) => l["id"] === PLACES_GLOW_LAYER_ID,
    );
    expect(fillIdx).toBeGreaterThan(-1);
    expect(outlineIdx).toBeGreaterThan(fillIdx);
    expect(placesIdx).toBeGreaterThan(outlineIdx);

    // DOM marker created once with localized label and pulse/dot structure
    expect(harness.createdMarkers).toHaveLength(1);
    const markerRecord = harness.createdMarkers[0]!;
    expect(markerRecord.element.attributes["data-testid"]).toBe(
      "user-location-marker",
    );
    expect(markerRecord.element.children.map((c) => c.className)).toEqual([
      "orbis-user-location-pill",
      "orbis-user-location-pulse",
      "orbis-user-location-dot",
    ]);
    expect(markerRecord.element.children[0]?.textContent).toBe("我在這裡");

    // Switching locale updates marker pill to English immediately
    renderer.setLocale("en");
    expect(markerRecord.element.children[0]?.textContent).toBe("You");

    // Updating GPS position reuses the same DOM marker via setLngLat (no duplicates)
    renderer.setUserLocation([121.531, 25.118], 500);
    expect(harness.createdMarkers).toHaveLength(1);
    expect(markerRecord.setLngLat).toHaveBeenCalledWith([121.531, 25.118]);
    expect(renderer.getUserLocation()?.clampedAccuracyMeters).toBe(300);

    // Clicking the blue dot stops event propagation and triggers location inspect callback
    const stopPropagation = vi.fn();
    markerRecord.element.click({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onMarkerClick).toHaveBeenCalledWith([121.531, 25.118]);
  });

  it("preserves user location marker and accuracy halo across basemap switches and style reloads", () => {
    const harness = createFakeUserLocationHarness();
    const renderer = new UserLocationLayerRenderer(harness.surface, {
      initialLocale: "zh-TW",
      markerFactory: harness.markerFactory,
      createElement: createFakeElement,
    });
    const satelliteTool = new SatelliteBasemapLayerTool(harness.surface as never);

    renderer.setUserLocation([121.5645, 25.0339], 28);
    satelliteTool.initializeLayers();

    // Switch through satellite -> hybrid -> dark: custom accuracy halo layers must stay visible
    for (const mode of ["satellite", "hybrid", "dark"] as const) {
      satelliteTool.setMode(mode);
      renderer.ensureOverlayIntegrity();

      const fillLayer = harness.map.getLayer(
        USER_LOCATION_HALO_FILL_LAYER_ID,
      ) as Record<string, unknown>;
      const outlineLayer = harness.map.getLayer(
        USER_LOCATION_HALO_OUTLINE_LAYER_ID,
      ) as Record<string, unknown>;
      expect(
        (fillLayer["layout"] as Record<string, unknown>)["visibility"],
      ).toBe("visible");
      expect(
        (outlineLayer["layout"] as Record<string, unknown>)["visibility"],
      ).toBe("visible");
      expect(harness.createdMarkers[0]?.removed).toBe(false);
    }

    // Simulate full style reload: initializeLayers rebuilds the halo cleanly
    harness.simulateStyleReload();
    renderer.initializeLayers();
    expect(harness.sources.has(USER_LOCATION_HALO_SOURCE_ID)).toBe(true);
    expect(harness.map.getLayer(USER_LOCATION_HALO_FILL_LAYER_ID)).toBeDefined();
    expect(harness.map.getLayer(USER_LOCATION_HALO_OUTLINE_LAYER_ID)).toBeDefined();
    expect(renderer.getUserLocation()?.coordinates).toEqual([121.5645, 25.0339]);
  });

  it("wires WorldMapFacade.flyToCurrentUserLocation to update marker, zoom >= 16, survive basemap toggle, and inspect on blue-dot click", async () => {
    const harness = createFakeUserLocationHarness();
    const userLocationRenderer = new UserLocationLayerRenderer(harness.surface, {
      initialLocale: "zh-TW",
      markerFactory: harness.markerFactory,
      createElement: createFakeElement,
    });
    const mapCoordinator = new MapEngineCoordinator({
      surface: harness.surface as never,
      userLocationRenderer,
    });

    const flyToSpy = vi.spyOn(mapCoordinator, "flyTo");
    const reverseGeocodeMock = vi.fn(async () => ({
      title: "Zhongcheng Rd Sec 2",
      address: "No. 55, Zhongcheng Rd Sec 2, Shilin District, Taipei",
      city: "Taipei",
      countryCode: "TW" as const,
      stateOrRegion: "Taipei",
    }));

    const facade = new WorldMapFacade({
      mapCoordinator,
      filterCoordinator: new FilterSearchCoordinator(),
      countryHubRegistry: new CountryHubRegistry(),
      localeCoordinator: new LocaleCoordinator({ storage: null }),
      geocodingCoordinator: {
        reverseGeocode: reverseGeocodeMock,
        searchPlaces: vi.fn(async () => []),
      } as unknown as GeocodingCoordinator,
    });

    // Click locate button -> updates marker + halo + zooms to street level (>= 16)
    facade.flyToCurrentUserLocation(121.5315, 25.1116, 22);
    expect(facade.getSnapshot().userGpsLocation).toEqual([121.5315, 25.1116]);
    expect(facade.getSnapshot().userGpsAccuracyMeters).toBe(22);
    expect(facade.getSnapshot().userLocation?.clampedAccuracyMeters).toBe(22);
    expect(flyToSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        center: [121.5315, 25.1116],
        zoom: 16,
      }),
    );
    expect(mapCoordinator.getUserLocation()?.coordinates).toEqual([
      121.5315, 25.1116,
    ]);

    // Switching basemap keeps the user location marker intact
    facade.setBasemapMode("satellite");
    facade.setBasemapMode("hybrid");
    expect(mapCoordinator.getUserLocation()?.coordinates).toEqual([
      121.5315, 25.1116,
    ]);

    // Clicking the blue dot opens location preview card and reverse-geocodes current address
    facade.inspectCurrentUserLocation();
    await Promise.resolve();
    expect(facade.getSnapshot().inspectedLocation).not.toBeNull();
    expect(facade.getSnapshot().inspectedLocation?.coordinates).toEqual([
      121.5315, 25.1116,
    ]);
    expect(reverseGeocodeMock).toHaveBeenCalledWith(121.5315, 25.1116, "zh-TW");
  });

  it("keeps GPS locate strictly on-demand in CameraControlDock (no watchPosition) and forwards accuracy", () => {
    const dockSource = readFileSync(
      path.resolve(process.cwd(), "src/features/map-viewport/CameraControlDock.tsx"),
      "utf8",
    );
    expect(dockSource).toContain("navigator.geolocation.getCurrentPosition");
    expect(dockSource).not.toContain("watchPosition");
    expect(dockSource).toContain("position.coords.accuracy");
  });

  it("adapts user location marker to compact macro dot at 3D globe zoom (< 5.5) and restores full pill on zoom-in", () => {
    const harness = createFakeUserLocationHarness();
    let currentZoom = 16;
    const zoomListeners = new Set<() => void>();
    harness.map.getZoom = () => currentZoom;
    harness.map.on = (_type, listener) => {
      zoomListeners.add(listener);
    };
    harness.map.off = (_type, listener) => {
      zoomListeners.delete(listener);
    };

    const renderer = new UserLocationLayerRenderer(harness.surface, {
      initialLocale: "zh-TW",
      markerFactory: harness.markerFactory,
      createElement: createFakeElement,
    });

    renderer.setUserLocation([121.5228, 25.1126], 25);
    const markerEl = harness.createdMarkers[0]!.element;
    expect(renderer.isMacroZoomMode()).toBe(false);
    expect(markerEl.attributes["data-zoom-mode"]).toBe("detail");
    expect(markerEl.className).toBe("orbis-user-location-marker");

    // Zoom out to 3D Globe (zoom 1.5) -> switches to subtle macro dot (hides text pill)
    currentZoom = 1.5;
    for (const fn of zoomListeners) {
      fn();
    }
    expect(renderer.isMacroZoomMode()).toBe(true);
    expect(markerEl.attributes["data-zoom-mode"]).toBe("macro");
    expect(markerEl.className).toContain("orbis-user-location-marker--macro");

    // Zoom back in to city/street (zoom 10) -> restores full dot + pill
    currentZoom = 10;
    for (const fn of zoomListeners) {
      fn();
    }
    expect(renderer.isMacroZoomMode()).toBe(false);
    expect(markerEl.attributes["data-zoom-mode"]).toBe("detail");
    expect(markerEl.className).toBe("orbis-user-location-marker");

    renderer.detach();
    expect(zoomListeners.size).toBe(0);
  });
});
