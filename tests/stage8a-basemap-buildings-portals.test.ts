import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  BasemapStyleCoordinator,
  ESRI_SATELLITE_ATTRIBUTION,
  HYBRID_BASEMAP_ATTRIBUTION,
  MapEngineCoordinator,
  VECTOR_BASEMAP_ATTRIBUTION,
} from "../src/coordinators/index.ts";
import {
  ExternalPortalUrlBuilder,
  ReadOnlyModeError,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  BUILDINGS_3D_LAYER_ID,
  BUILDINGS_3D_MIN_ZOOM,
  Building3DLayerTool,
  ESRI_WORLD_IMAGERY_TILE_URL,
  MapSnapshotExporter,
  SATELLITE_RASTER_LAYER_ID,
  SATELLITE_SOURCE_ID,
  SatelliteBasemapLayerTool,
  type BasemapMapLike,
  type BasemapStyleLayerLike,
  type Building3DMapLike,
} from "../src/map/index.ts";

describe("Stage 8A: ExternalPortalUrlBuilder & Right-Click Sky-Eye Portals", () => {
  it("generates exact zero-fee official HTTPS portal URLs and rejects invalid coordinates", () => {
    const builder = new ExternalPortalUrlBuilder();
    const coords: [number, number] = [121.5645, 25.0339];

    const links = builder.buildAll(coords);
    expect(links.googleStreetView).toBe(
      "https://www.google.com/maps?q=25.0339,121.5645&layer=c&cbll=25.0339,121.5645",
    );
    expect(links.googleSatellite).toBe(
      "https://www.google.com/maps/@25.0339,121.5645,18z/data=!3m1!1e3",
    );
    expect(links.appleMaps).toBe(
      "https://maps.apple.com/?ll=25.0339,121.5645&t=h",
    );
    expect(links.flightRadar24).toBe(
      "https://www.flightradar24.com/25.0339,121.5645/10",
    );

    // Guard invalid / non-finite / out-of-range coordinates
    expect(() => builder.buildAll([Number.NaN, 25])).toThrow(/non-finite/i);
    expect(() => builder.buildAll([121, Number.POSITIVE_INFINITY])).toThrow(
      /non-finite/i,
    );
    expect(() => builder.buildAll([181.5, 25])).toThrow(/Longitude out of range/i);
    expect(() => builder.buildAll([121, -95])).toThrow(/Latitude out of range/i);
  });

  it("blocks context-menu place creation in viewer mode and verifies MapContextMenu hides Add Place", () => {
    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    viewerFacade.openMapContextMenu([139.7671, 35.6812], 320, 240);

    const snap = viewerFacade.getSnapshot();
    expect(snap.isReadOnly).toBe(true);
    expect(snap.contextMenu).not.toBeNull();
    expect(snap.contextMenu!.portals.googleStreetView).toContain(
      "cbll=35.6812,139.7671",
    );
    expect(() => viewerFacade.openCreateDraftFromContextMenu()).toThrow(
      ReadOnlyModeError,
    );

    // Verify MapContextMenu guards Add Place item behind `!isReadOnly` and uses z-50 Portal
    const menuSource = readFileSync(
      path.resolve(process.cwd(), "src/features/map-viewport/MapContextMenu.tsx"),
      "utf8",
    );
    expect(menuSource).toContain("UI_Z_INDEX.DROPDOWNS");
    expect(menuSource).toContain("{!isReadOnly && (");
    expect(menuSource).toContain("contextMenu.addPlaceHere");
  });
});

describe("Stage 8A: BasemapStyleCoordinator, Satellite Layer Ordering & Dynamic Attribution", () => {
  it("switches legal attribution dynamically across dark, satellite, and hybrid modes", () => {
    const coordinator = new BasemapStyleCoordinator();
    expect(coordinator.getBasemapMode()).toBe("dark");
    expect(coordinator.getAttributionText()).toBe(VECTOR_BASEMAP_ATTRIBUTION);
    expect(coordinator.isSatelliteActive()).toBe(false);

    coordinator.setBasemapMode("satellite");
    expect(coordinator.getAttributionText()).toBe(ESRI_SATELLITE_ATTRIBUTION);
    expect(coordinator.isSatelliteActive()).toBe(true);

    coordinator.setBasemapMode("hybrid");
    expect(coordinator.getAttributionText()).toBe(HYBRID_BASEMAP_ATTRIBUTION);
    expect(coordinator.getAttributionText()).toContain("Powered by Esri");
    expect(coordinator.getAttributionText()).toContain("OpenFreeMap");
  });

  it("injects Esri World Imagery below roads/labels without calling setStyle and preserves all custom layers", () => {
    const layers: Array<BasemapStyleLayerLike & { visibility?: string }> = [
      { id: "background", type: "background" },
      { id: "water", type: "fill" },
      { id: "highway-primary", type: "line", layout: { visibility: "visible" } },
      { id: "boundary-country", type: "line", layout: { visibility: "visible" } },
      { id: "place-city-label", type: "symbol", layout: { visibility: "visible" } },
      { id: "my-world-map-places-circle", type: "circle", layout: { visibility: "visible" } },
    ];
    const sources = new Map<string, Record<string, unknown>>();
    const visibilityLog = new Map<string, string>();
    const setStyleSpy = vi.fn();

    const mockMap: BasemapMapLike & { setStyle: ReturnType<typeof vi.fn> } = {
      setStyle: setStyleSpy,
      getStyle: () => ({ layers }),
      getSource: (id) => sources.get(id),
      addSource: (id, src) => {
        sources.set(id, src);
      },
      getLayer: (id) => layers.find((l) => l.id === id),
      addLayer: (layerDef, beforeId) => {
        const entry = {
          id: String(layerDef.id),
          type: String(layerDef.type),
          layout: { visibility: "visible" },
        };
        if (beforeId) {
          const idx = layers.findIndex((l) => l.id === beforeId);
          if (idx >= 0) {
            layers.splice(idx, 0, entry);
            return;
          }
        }
        layers.push(entry);
      },
      setLayoutProperty: (layerId, name, value) => {
        if (name === "visibility") {
          visibilityLog.set(layerId, String(value));
        }
      },
    };

    const tool = new SatelliteBasemapLayerTool({
      getMap: () => mockMap,
      isStyleReady: () => true,
    });

    // Hybrid mode: inserts satellite beneath highway-primary & place-city-label, keeps roads & labels visible
    tool.setMode("hybrid");
    expect(setStyleSpy).not.toHaveBeenCalled();
    expect(sources.get(SATELLITE_SOURCE_ID)).toMatchObject({
      type: "raster",
      tiles: [ESRI_WORLD_IMAGERY_TILE_URL],
      tileSize: 256,
    });

    const satIdx = layers.findIndex((l) => l.id === SATELLITE_RASTER_LAYER_ID);
    const roadIdx = layers.findIndex((l) => l.id === "highway-primary");
    const labelIdx = layers.findIndex((l) => l.id === "place-city-label");
    const pinIdx = layers.findIndex((l) => l.id === "my-world-map-places-circle");
    expect(satIdx).toBeGreaterThan(-1);
    expect(satIdx).toBeLessThan(roadIdx);
    expect(satIdx).toBeLessThan(labelIdx);
    expect(satIdx).toBeLessThan(pinIdx);
    expect(visibilityLog.get(SATELLITE_RASTER_LAYER_ID)).toBe("visible");
    expect(visibilityLog.get("highway-primary")).toBe("visible");
    expect(visibilityLog.get("place-city-label")).toBe("visible");

    // Pure satellite mode: hides basemap roads/labels while preserving custom pin layer
    tool.setMode("satellite");
    expect(visibilityLog.get(SATELLITE_RASTER_LAYER_ID)).toBe("visible");
    expect(visibilityLog.get("place-city-label")).toBe("none");
    expect(visibilityLog.get("highway-primary")).toBe("none");
    expect(visibilityLog.has("my-world-map-places-circle")).toBe(false);

    // Back to dark vector mode: hides satellite and restores basemap labels/roads
    tool.setMode("dark");
    expect(visibilityLog.get(SATELLITE_RASTER_LAYER_ID)).toBe("none");
    expect(visibilityLog.get("place-city-label")).toBe("visible");
    expect(visibilityLog.get("highway-primary")).toBe("visible");
  });

  it("forces Esri legal attribution onto exported PNGs in satellite/hybrid modes even without watermark", async () => {
    const drawnTexts: string[] = [];
    const fakeCtx = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      font: "",
      textBaseline: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      measureText: (txt: string) => ({ width: txt.length * 6 }),
      fillText: (txt: string) => {
        drawnTexts.push(txt);
      },
    };

    const fakeOutputCanvas = {
      width: 0,
      height: 0,
      getContext: () => fakeCtx,
      toDataURL: () => "data:image/png;base64,iVBORw0KGgo=",
    };
    const origDoc = globalThis.document;
    globalThis.document = {
      createElement: () => fakeOutputCanvas,
    } as unknown as Document;

    try {
      const mockSurface = {
        getMap: () => ({
          getCanvas: () => ({ width: 800, height: 600, clientWidth: 800 }),
          once: (_evt: string, cb: () => void) => cb(),
          triggerRepaint: vi.fn(),
        }),
      };
      const mockDeck = {
        syncProjection: vi.fn(),
        getCanvas: () => null,
      };
      const exporter = new MapSnapshotExporter(
        mockSurface as never,
        mockDeck as never,
      );

      await exporter.captureCleanPng({
        includeWatermark: false,
        basemapMode: "hybrid",
        attributionText: HYBRID_BASEMAP_ATTRIBUTION,
      });

      expect(
        drawnTexts.some((txt) => txt.includes("Powered by Esri")),
      ).toBe(true);
    } finally {
      globalThis.document = origDoc;
    }
  });
});

describe("Stage 8A: Building3DLayerTool, Auto-Tilt & Tauri CSP Compliance", () => {
  it("adds 3D building fill-extrusion beneath symbol layers and auto-tilts to pitch 45 at city zoom", () => {
    const layers: Array<{
      id: string;
      type: string;
      source?: string;
      "source-layer"?: string;
      minzoom?: number;
      paint?: Record<string, unknown>;
    }> = [
      { id: "background", type: "background" },
      { id: "building-2d", type: "fill", source: "openmaptiles", "source-layer": "building" },
      { id: "place-label", type: "symbol" },
    ];
    const vis = new Map<string, string>();

    const mockMap: Building3DMapLike = {
      getStyle: () => ({
        sources: { openmaptiles: { type: "vector" } },
        layers,
      }),
      getSource: (id) => (id === "openmaptiles" ? { type: "vector" } : undefined),
      addSource: vi.fn(),
      getLayer: (id) => layers.find((l) => l.id === id),
      addLayer: (layerDef, beforeId) => {
        const idx = beforeId
          ? layers.findIndex((l) => l.id === beforeId)
          : layers.length;
        layers.splice(
          idx >= 0 ? idx : layers.length,
          0,
          layerDef as (typeof layers)[number],
        );
      },
      setLayoutProperty: (layerId, name, value) => {
        if (name === "visibility") vis.set(layerId, String(value));
      },
    };

    const buildingTool = new Building3DLayerTool({
      getMap: () => mockMap,
      isStyleReady: () => true,
    });
    const setPitchSpy = vi.fn();
    const easeToCitySpy = vi.fn();
    let currentZoom = 15.2;
    let currentPitch = 0;

    const mockCamera = {
      getZoom: () => currentZoom,
      getPitch: () => currentPitch,
      setPitch: setPitchSpy,
      easeToZoomAndPitch: easeToCitySpy,
    };

    const coordinator = new MapEngineCoordinator({
      building3DTool: buildingTool,
      cameraController: mockCamera as never,
    });

    coordinator.setBuildings3DEnabled(true);

    const bldgIdx = layers.findIndex((l) => l.id === BUILDINGS_3D_LAYER_ID);
    const labelIdx = layers.findIndex((l) => l.id === "place-label");
    expect(bldgIdx).toBeGreaterThan(-1);
    expect(bldgIdx).toBeLessThan(labelIdx);
    expect(layers[bldgIdx]!.type).toBe("fill-extrusion");
    expect(layers[bldgIdx]!.minzoom).toBe(BUILDINGS_3D_MIN_ZOOM);
    expect(layers[bldgIdx]!.paint?.["fill-extrusion-opacity"]).toBe(0.85);
    expect(vis.get(BUILDINGS_3D_LAYER_ID)).toBe("visible");
    expect(setPitchSpy).toHaveBeenCalledWith(45, 750);

    // At metro zoom (e.g. zoom 11.5), enabling 3D buildings eases in to street-level 3D view
    setPitchSpy.mockClear();
    easeToCitySpy.mockClear();
    currentZoom = 11.5;
    currentPitch = 0;
    coordinator.setBuildings3DEnabled(true);
    expect(easeToCitySpy).toHaveBeenCalledWith(15.2, 50, 950);

    // At world zoom, toggling 3D buildings should not force pitch tilt
    setPitchSpy.mockClear();
    easeToCitySpy.mockClear();
    currentZoom = 3.0;
    currentPitch = 0;
    coordinator.setBuildings3DEnabled(true);
    expect(setPitchSpy).not.toHaveBeenCalled();
    expect(easeToCitySpy).not.toHaveBeenCalled();
  });

  it("allows https://server.arcgisonline.com in both img-src and connect-src of Tauri CSP", () => {
    const confRaw = readFileSync(
      path.resolve(process.cwd(), "src-tauri/tauri.conf.json"),
      "utf8",
    );
    const conf = JSON.parse(confRaw) as {
      app: { security: { csp: string } };
    };
    const csp = conf.app.security.csp;
    const directives = Object.fromEntries(
      csp.split(";").map((part) => {
        const trimmed = part.trim();
        const firstSpace = trimmed.indexOf(" ");
        return [trimmed.slice(0, firstSpace), trimmed.slice(firstSpace + 1)];
      }),
    );

    expect(directives["img-src"]).toContain("https://server.arcgisonline.com");
    expect(directives["connect-src"]).toContain(
      "https://server.arcgisonline.com",
    );
  });
});
