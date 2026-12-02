import { describe, expect, it, vi } from "vitest";
import {
  BasemapStyleCoordinator,
  MapEngineCoordinator,
  NATIVE_POIS_STORAGE_KEY,
  type PreferenceStorageLike,
} from "../src/coordinators/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  BUILDINGS_3D_FALLBACK_SOURCE_ID,
  NATIVE_POI_DOTS_LAYER_ID,
  NATIVE_POI_LABELS_LAYER_ID,
  NATIVE_POI_MIN_ZOOM,
  NativePoiLayerTool,
  OPENFREEMAP_PLANET_SOURCE_URL,
  PLACES_GLOW_LAYER_ID,
  buildNativePoiTextFieldExpression,
  extractRenderedFeatureHints,
  type NativePoiMapLike,
  type NativePoiStyleLayerLike,
  type NativePoiSurfaceLike,
} from "../src/map/index.ts";

interface FakeMapHarness {
  readonly map: NativePoiMapLike;
  readonly surface: NativePoiSurfaceLike;
  readonly layers: Record<string, unknown>[];
  readonly sources: Record<string, Record<string, unknown>>;
  readonly layoutCalls: Array<{ layerId: string; name: string; value: unknown }>;
  readonly addLayerCalls: Array<{ id: string; beforeId?: string }>;
}

function createFakePoiMap(options?: {
  readonly sources?: Record<string, Record<string, unknown>>;
  readonly layers?: NativePoiStyleLayerLike[];
  readonly styleReady?: boolean;
}): FakeMapHarness {
  const sources: Record<string, Record<string, unknown>> = {
    ...(options?.sources ?? { openmaptiles: { type: "vector" } }),
  };
  const layers: Record<string, unknown>[] = (
    options?.layers ?? [
      { id: "background", type: "background" },
      { id: "poi_r20", type: "symbol", source: "openmaptiles", "source-layer": "poi" },
      { id: "road_label", type: "symbol", source: "openmaptiles", "source-layer": "transportation_name" },
      { id: PLACES_GLOW_LAYER_ID, type: "circle", source: "my-world-map-places" },
    ]
  ).map((layer) => ({ ...layer }));

  const layoutCalls: Array<{ layerId: string; name: string; value: unknown }> = [];
  const addLayerCalls: Array<{ id: string; beforeId?: string }> = [];

  const map: NativePoiMapLike = {
    getStyle() {
      return {
        sources,
        layers: layers as unknown as readonly NativePoiStyleLayerLike[],
      };
    },
    getSource(id: string) {
      return sources[id];
    },
    addSource(id: string, source: Record<string, unknown>) {
      sources[id] = source;
    },
    getLayer(id: string) {
      return layers.find((layer) => layer["id"] === id);
    },
    addLayer(layer: Record<string, unknown>, beforeId?: string) {
      const id = String(layer["id"] ?? "");
      addLayerCalls.push({ id, beforeId });
      if (beforeId) {
        const idx = layers.findIndex((existing) => existing["id"] === beforeId);
        if (idx >= 0) {
          layers.splice(idx, 0, layer);
          return;
        }
      }
      layers.push(layer);
    },
    setLayoutProperty(layerId: string, name: string, value: unknown) {
      layoutCalls.push({ layerId, name, value });
      const target = layers.find((layer) => layer["id"] === layerId);
      if (target) {
        const existingLayout =
          (target["layout"] as Record<string, unknown> | undefined) ?? {};
        target["layout"] = { ...existingLayout, [name]: value };
      }
    },
    on() {},
    off() {},
    getCanvas() {
      return { style: { cursor: "" } };
    },
  };

  const surface: NativePoiSurfaceLike = {
    getMap: () => map,
    isStyleReady: () => options?.styleReady ?? true,
  };

  return { map, surface, layers, sources, layoutCalls, addLayerCalls };
}

function createMemoryStorage(
  seed: Record<string, string> = {},
): PreferenceStorageLike & { readonly store: Map<string, string> } {
  const store = new Map<string, string>(Object.entries(seed));
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe("Native Map POIs (Layer 3 NativePoiLayerTool & MapEngineCoordinator)", () => {
  it("mounts orbis-native-poi-labels and dots at minzoom 14.5 beneath user place pins with zh-Hant priority", () => {
    const harness = createFakePoiMap();
    const tool = new NativePoiLayerTool(harness.surface, {
      initialEnabled: true,
      initialLocale: "zh-TW",
    });

    tool.initializeLayers();

    const labelLayer = harness.map.getLayer(NATIVE_POI_LABELS_LAYER_ID) as
      | Record<string, unknown>
      | undefined;
    const dotLayer = harness.map.getLayer(NATIVE_POI_DOTS_LAYER_ID) as
      | Record<string, unknown>
      | undefined;

    expect(labelLayer).toBeDefined();
    expect(dotLayer).toBeDefined();
    expect(labelLayer?.["source"]).toBe("openmaptiles");
    expect(labelLayer?.["source-layer"]).toBe("poi");
    expect(labelLayer?.["minzoom"]).toBe(NATIVE_POI_MIN_ZOOM);
    expect(dotLayer?.["minzoom"]).toBe(NATIVE_POI_MIN_ZOOM);

    // Must be inserted strictly beneath user place pins
    const labelIdx = harness.layers.findIndex(
      (l) => l["id"] === NATIVE_POI_LABELS_LAYER_ID,
    );
    const placesIdx = harness.layers.findIndex(
      (l) => l["id"] === PLACES_GLOW_LAYER_ID,
    );
    expect(labelIdx).toBeGreaterThan(-1);
    expect(placesIdx).toBeGreaterThan(labelIdx);

    // Raw basemap poi layer is suppressed to avoid duplicate colliding labels
    const rawPoiLayer = harness.map.getLayer("poi_r20") as Record<string, unknown>;
    expect((rawPoiLayer["layout"] as Record<string, unknown>)["visibility"]).toBe(
      "none",
    );

    // Verify Traditional Chinese text-field priority and collision avoidance
    const layout = labelLayer?.["layout"] as Record<string, unknown>;
    expect(layout["visibility"]).toBe("visible");
    expect(layout["text-field"]).toEqual([
      "coalesce",
      ["get", "name:zh-Hant"],
      ["get", "name:zh"],
      ["get", "name"],
    ]);
    expect(layout["text-allow-overlap"]).toBe(false);
    expect(layout["text-ignore-placement"]).toBe(false);
    expect(layout["symbol-sort-key"]).toBeDefined();

    // Filter must include English/Latin POI tags so international POIs are never dropped
    const filter = labelLayer?.["filter"] as unknown[];
    expect(filter).toContainEqual(["has", "name:en"]);
    expect(filter).toContainEqual(["has", "name:latin"]);
  });

  it("falls back to the OpenFreeMap planet vector source when active style lacks vector sources", () => {
    const harness = createFakePoiMap({
      sources: { rasterOnly: { type: "raster" } },
      layers: [{ id: "background", type: "background" }],
    });
    const tool = new NativePoiLayerTool(harness.surface);

    tool.initializeLayers();

    expect(harness.sources[BUILDINGS_3D_FALLBACK_SOURCE_ID]).toEqual({
      type: "vector",
      url: OPENFREEMAP_PLANET_SOURCE_URL,
    });
    const labelLayer = harness.map.getLayer(NATIVE_POI_LABELS_LAYER_ID) as Record<
      string,
      unknown
    >;
    expect(labelLayer["source"]).toBe(BUILDINGS_3D_FALLBACK_SOURCE_ID);
  });

  it("switches visibility cleanly between visible and none and updates text-field on locale change", () => {
    const harness = createFakePoiMap();
    const tool = new NativePoiLayerTool(harness.surface);
    tool.initializeLayers();

    tool.setEnabled(false);
    expect(
      (
        (harness.map.getLayer(NATIVE_POI_LABELS_LAYER_ID) as Record<string, unknown>)[
          "layout"
        ] as Record<string, unknown>
      )["visibility"],
    ).toBe("none");
    expect(
      (
        (harness.map.getLayer(NATIVE_POI_DOTS_LAYER_ID) as Record<string, unknown>)[
          "layout"
        ] as Record<string, unknown>
      )["visibility"],
    ).toBe("none");

    tool.setEnabled(true);
    expect(
      (
        (harness.map.getLayer(NATIVE_POI_LABELS_LAYER_ID) as Record<string, unknown>)[
          "layout"
        ] as Record<string, unknown>
      )["visibility"],
    ).toBe("visible");

    tool.setLocale("en");
    expect(
      (
        (harness.map.getLayer(NATIVE_POI_LABELS_LAYER_ID) as Record<string, unknown>)[
          "layout"
        ] as Record<string, unknown>
      )["text-field"],
    ).toEqual(buildNativePoiTextFieldExpression("en"));
  });

  it("wires MapEngineCoordinator.onStyleReady, setNativePoisEnabled, and setLocale to NativePoiLayerTool", () => {
    const harness = createFakePoiMap();
    const nativePoiTool = new NativePoiLayerTool(harness.surface, {
      initialEnabled: true,
      initialLocale: "zh-TW",
    });

    const surfaceStub = {
      mount: (
        _container: HTMLElement,
        callbacks: { onStyleReady: () => void; onError: (error: Error) => void },
      ) => {
        callbacks.onStyleReady();
      },
      destroy: vi.fn(),
      getMap: () => null,
      isStyleReady: () => false,
    };

    const coordinator = new MapEngineCoordinator({
      surface: surfaceStub as never,
      nativePoiTool,
      layerRenderer: {
        bindPlaceClickHandler: vi.fn(),
        bindTrackClickHandler: vi.fn(),
        initializeLayers: vi.fn(),
        detach: vi.fn(),
        setPinsVisible: vi.fn(),
        setPinOpacity: vi.fn(),
      } as never,
      cameraController: {
        bindCoordinatePickHandler: vi.fn(),
        applyPendingState: vi.fn(),
        detach: vi.fn(),
      } as never,
      languageLocalizer: {
        resetTrackedLayers: vi.fn(),
        applyToMap: vi.fn(),
        setLocale: vi.fn(),
        getLocale: () => "zh-TW",
      } as never,
      choroplethRenderer: {
        initializeLayers: vi.fn(),
        detach: vi.fn(),
        setVisible: vi.fn(),
      } as never,
      deckRenderer: {
        attachToMap: vi.fn(),
        updatePrimaryPlaces: vi.fn(),
        dispose: vi.fn(),
        getLensMode: () => "none",
      } as never,
      spatialOverlayRenderer: { initializeLayers: vi.fn(), detach: vi.fn() } as never,
      satelliteBasemapTool: { reset: vi.fn(), initializeLayers: vi.fn() } as never,
      waybackLayerTool: { reset: vi.fn(), initializeLayers: vi.fn() } as never,
      building3DTool: { initializeLayers: vi.fn() } as never,
      osintLayerRenderer: { initializeLayers: vi.fn(), detach: vi.fn() } as never,
      webcamLayerRenderer: { initializeLayers: vi.fn(), detach: vi.fn() } as never,
      storyPathAnimator: { initializeLayers: vi.fn(), detach: vi.fn() } as never,
      nearbyRadarRenderer: { initializeLayers: vi.fn(), detach: vi.fn() } as never,
      inspectionPinRenderer: { initializeLayers: vi.fn(), detach: vi.fn() } as never,
    });

    const onMapReady = vi.fn();
    coordinator.mount({} as HTMLElement, {
      onPlaceSelect: vi.fn(),
      onCoordinatePick: vi.fn(),
      onMapReady,
      onMapError: vi.fn(),
    });

    expect(onMapReady).toHaveBeenCalledTimes(1);
    expect(harness.map.getLayer(NATIVE_POI_LABELS_LAYER_ID)).toBeDefined();

    coordinator.setNativePoisEnabled(false);
    expect(coordinator.isNativePoisEnabled()).toBe(false);
    expect(
      (
        (harness.map.getLayer(NATIVE_POI_LABELS_LAYER_ID) as Record<string, unknown>)[
          "layout"
        ] as Record<string, unknown>
      )["visibility"],
    ).toBe("none");

    coordinator.setLocale("en");
    expect(
      (
        (harness.map.getLayer(NATIVE_POI_LABELS_LAYER_ID) as Record<string, unknown>)[
          "layout"
        ] as Record<string, unknown>
      )["text-field"],
    ).toEqual([
      "coalesce",
      ["get", "name:en"],
      ["get", "name:latin"],
      ["get", "name"],
    ]);
  });

  it("persists nativePoisEnabled in BasemapStyleCoordinator and exposes toggle through WorldMapFacade", () => {
    const storage = createMemoryStorage();
    const basemapCoordinator = new BasemapStyleCoordinator(undefined, storage);
    expect(basemapCoordinator.isNativePoisEnabled()).toBe(true);

    const setNativePoisEnabledSpy = vi.fn();
    const facade = new WorldMapFacade({
      basemapStyleCoordinator: basemapCoordinator,
      mapCoordinator: {
        getVisualMode: () => "both",
        getDeckLens: () => "none",
        getDeckLensConfig: () => ({
          radiusKm: 60,
          elevationScale: 1,
          weightField: null,
        }),
        getProjection: () => "mercator",
        setLocale: vi.fn(),
        setNativePoisEnabled: setNativePoisEnabledSpy,
      } as never,
    });

    expect(facade.getSnapshot().nativePoisEnabled).toBe(true);

    facade.toggleNativePois();
    expect(facade.getSnapshot().nativePoisEnabled).toBe(false);
    expect(setNativePoisEnabledSpy).toHaveBeenCalledWith(false);
    expect(storage.store.get(NATIVE_POIS_STORAGE_KEY)).toBe("false");

    // Rehydrating a fresh coordinator from storage preserves the disabled state
    const restoredCoordinator = new BasemapStyleCoordinator(undefined, storage);
    expect(restoredCoordinator.isNativePoisEnabled()).toBe(false);

    facade.setNativePoisEnabled(true);
    expect(facade.getSnapshot().nativePoisEnabled).toBe(true);
    expect(storage.store.get(NATIVE_POIS_STORAGE_KEY)).toBe("true");
  });

  it("extracts Tap-to-Inspect hints from clicked orbis-native-poi-labels features with top POI priority", () => {
    const hints = extractRenderedFeatureHints([
      {
        layer: { id: "building", type: "fill" },
        sourceLayer: "building",
        properties: { building: "yes" },
      },
      {
        layer: { id: NATIVE_POI_LABELS_LAYER_ID, type: "symbol" },
        sourceLayer: "poi",
        properties: {
          "name:zh-Hant": "中鼎集團大樓",
          "name:en": "CTCI Tower",
          name: "中鼎集團大樓",
          class: "office",
          subclass: "company",
        },
      },
    ]);

    expect(hints.length).toBeGreaterThanOrEqual(1);
    expect(hints[0]).toMatchObject({
      layerId: NATIVE_POI_LABELS_LAYER_ID,
      sourceLayer: "poi",
      nameZh: "中鼎集團大樓",
      nameEn: "CTCI Tower",
      categoryClass: "office",
      isPoi: true,
    });
  });
});
