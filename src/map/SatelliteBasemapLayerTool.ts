import type { BasemapMode } from "../domain/types.ts";
import {
  CHOROPLETH_FILL_LAYER_ID,
  CUSTOM_LAYER_ID_PREFIX,
} from "./map-config.ts";

export const ESRI_WORLD_IMAGERY_TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const SATELLITE_SOURCE_ID = "my-world-map-satellite-source";
export const SATELLITE_RASTER_LAYER_ID = "my-world-map-satellite-imagery";

const SPATIAL_OVERLAY_PREFIX = "spatial-";
const OSINT_LAYER_PREFIX = "osint-";
const WORKSPACE_TRACKS_PREFIX = "workspace-tracks-";
const HYBRID_ROAD_OR_BORDER_PATTERN =
  /road|highway|motorway|trunk|primary|secondary|tertiary|street|path|rail|boundary|border|admin|bridge|tunnel|ferry|aeroway/i;

export interface BasemapStyleLayerLike {
  readonly id: string;
  readonly type: string;
  readonly layout?: { readonly visibility?: string };
}

export interface BasemapMapLike {
  getStyle(): { readonly layers?: readonly BasemapStyleLayerLike[] } | undefined;
  getSource(id: string): unknown;
  addSource(id: string, source: Record<string, unknown>): void;
  getLayer(id: string): unknown;
  addLayer(layer: Record<string, unknown>, beforeId?: string): void;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
  getLayoutProperty?(layerId: string, name: string): unknown;
}

export interface BasemapSurfaceLike {
  getMap(): BasemapMapLike | null;
  isStyleReady(): boolean;
}

function isAppCustomLayer(layerId: string): boolean {
  return (
    layerId.startsWith(CUSTOM_LAYER_ID_PREFIX) ||
    layerId.startsWith(SPATIAL_OVERLAY_PREFIX) ||
    layerId.startsWith(OSINT_LAYER_PREFIX) ||
    layerId.startsWith(WORKSPACE_TRACKS_PREFIX)
  );
}

/**
 * Layer 3 Specialized Map Tool:
 * Injects Esri World Imagery as a live raster layer directly inside the existing
 * MapLibre style WITHOUT calling `map.setStyle()`, preserving all custom pins,
 * country choropleth fills, spatial overlays, deck.gl 3D layers, and localized
 * Traditional Chinese labels.
 *
 * Strictly complies with personal non-commercial live streaming tile usage
 * (zero bulk downloading or offline tile hoarding).
 */
export class SatelliteBasemapLayerTool {
  private readonly surface: BasemapSurfaceLike;
  private mode: BasemapMode = "dark";
  private readonly originalVisibility = new Map<string, "visible" | "none">();

  public constructor(surface: BasemapSurfaceLike) {
    this.surface = surface;
  }

  public getMode(): BasemapMode {
    return this.mode;
  }

  public setMode(mode: BasemapMode): void {
    this.mode = mode;
    this.applyToMap();
  }

  public initializeLayers(): void {
    this.originalVisibility.clear();
    this.applyToMap();
  }

  public reset(): void {
    this.originalVisibility.clear();
  }

  public applyToMap(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    const layers = map.getStyle()?.layers ?? [];

    // Lazy-create the Esri World Imagery source & raster layer only when satellite/hybrid is used
    // so Dark Vector mode incurs zero tile requests to ArcGIS Online.
    if (this.mode === "satellite" || this.mode === "hybrid") {
      this.ensureSatelliteLayer(map, layers);
    }

    const hasSatelliteLayer = Boolean(map.getLayer(SATELLITE_RASTER_LAYER_ID));
    if (hasSatelliteLayer) {
      map.setLayoutProperty(
        SATELLITE_RASTER_LAYER_ID,
        "visibility",
        this.mode === "dark" ? "none" : "visible",
      );
    }

    // Re-query layers after potential insertion and manage basemap label/road visibility
    const currentLayers = map.getStyle()?.layers ?? [];
    for (const layer of currentLayers) {
      if (isAppCustomLayer(layer.id)) {
        continue;
      }

      const isSymbol = layer.type === "symbol";
      const isRoadOrBorder =
        layer.type === "line" && HYBRID_ROAD_OR_BORDER_PATTERN.test(layer.id);

      if (!isSymbol && !isRoadOrBorder) {
        continue;
      }

      if (!this.originalVisibility.has(layer.id)) {
        const currentVis =
          layer.layout?.visibility === "none" ? "none" : "visible";
        this.originalVisibility.set(layer.id, currentVis);
      }

      const baselineVis = this.originalVisibility.get(layer.id) ?? "visible";
      const desiredVis = this.mode === "satellite" ? "none" : baselineVis;
      map.setLayoutProperty(layer.id, "visibility", desiredVis);
    }
  }

  private ensureSatelliteLayer(
    map: BasemapMapLike,
    layers: readonly BasemapStyleLayerLike[],
  ): void {
    if (!map.getSource(SATELLITE_SOURCE_ID)) {
      map.addSource(SATELLITE_SOURCE_ID, {
        type: "raster",
        tiles: [ESRI_WORLD_IMAGERY_TILE_URL],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Powered by Esri (Esri, Maxar, Earthstar Geographics)",
      });
    }

    if (map.getLayer(SATELLITE_RASTER_LAYER_ID)) {
      return;
    }

    const beforeId = this.findInsertionBeforeLayerId(layers);
    const layerDef: Record<string, unknown> = {
      id: SATELLITE_RASTER_LAYER_ID,
      type: "raster",
      source: SATELLITE_SOURCE_ID,
      layout: {
        visibility: "visible",
      },
      paint: {
        "raster-opacity": 1,
        "raster-fade-duration": 200,
      },
    };

    if (beforeId) {
      map.addLayer(layerDef, beforeId);
    } else {
      map.addLayer(layerDef);
    }
  }

  /**
   * Inserts the satellite raster layer beneath the earliest road/border line layer,
   * country choropleth fill layer, or symbol text layer so Hybrid mode displays
   * OpenFreeMap roads, borders, country highlights, and Traditional Chinese labels
   * crisply on top of real satellite imagery.
   */
  private findInsertionBeforeLayerId(
    layers: readonly BasemapStyleLayerLike[],
  ): string | undefined {
    for (const layer of layers) {
      if (
        layer.id === CHOROPLETH_FILL_LAYER_ID ||
        layer.id === "my-world-map-buildings-3d"
      ) {
        return layer.id;
      }
      if (!isAppCustomLayer(layer.id)) {
        if (
          layer.type === "line" &&
          HYBRID_ROAD_OR_BORDER_PATTERN.test(layer.id)
        ) {
          return layer.id;
        }
        if (layer.type === "symbol") {
          return layer.id;
        }
      }
    }

    // Fallback: insert beneath the very first symbol or custom layer
    for (const layer of layers) {
      if (layer.type === "symbol" || isAppCustomLayer(layer.id)) {
        return layer.id;
      }
    }
    return undefined;
  }
}
