import {
  CHOROPLETH_FILL_LAYER_ID,
  CUSTOM_LAYER_ID_PREFIX,
} from "./map-config.ts";
import { SATELLITE_RASTER_LAYER_ID } from "./SatelliteBasemapLayerTool.ts";

export const WAYBACK_SOURCE_ID = "my-world-map-wayback-source";
export const WAYBACK_RASTER_LAYER_ID = "my-world-map-wayback-imagery";

const HYBRID_ROAD_OR_BORDER_PATTERN =
  /road|highway|motorway|trunk|primary|secondary|tertiary|street|path|rail|boundary|border|admin|bridge|tunnel|ferry|aeroway/i;

export interface WaybackStyleLayerLike {
  readonly id: string;
  readonly type: string;
}

export interface WaybackMapLike {
  getStyle(): { readonly layers?: readonly WaybackStyleLayerLike[] } | undefined;
  getSource(id: string): unknown;
  addSource(id: string, source: Record<string, unknown>): void;
  removeSource(id: string): void;
  getLayer(id: string): unknown;
  addLayer(layer: Record<string, unknown>, beforeId?: string): void;
  removeLayer(id: string): void;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
  setPaintProperty(layerId: string, name: string, value: unknown): void;
}

export interface WaybackSurfaceLike {
  getMap(): WaybackMapLike | null;
  isStyleReady(): boolean;
}

export interface WaybackOverlaySyncParams {
  readonly enabled: boolean;
  readonly tileUrl: string | null;
  readonly opacity: number;
}

/**
 * Layer 3 Specialized Map Tool:
 * Manages the historical Esri World Imagery Wayback raster overlay directly
 * inside the active MapLibre style WITHOUT calling `map.setStyle()`.
 *
 * Layer ordering guarantee:
 * Live Esri Satellite (`my-world-map-satellite-imagery`)
 *   < Historical Wayback (`my-world-map-wayback-imagery`)
 *   < Roads / Borders / 3D City Buildings / Country Choropleth / Labels / Pins
 *
 * This allows smooth opacity blending and instant "Hold to Peek Latest" comparisons.
 */
export class WaybackLayerTool {
  private readonly surface: WaybackSurfaceLike;
  private enabled = false;
  private tileUrl: string | null = null;
  private appliedTileUrl: string | null = null;
  private opacity = 1;

  public constructor(surface: WaybackSurfaceLike) {
    this.surface = surface;
  }

  public sync(params: WaybackOverlaySyncParams): void {
    this.enabled = params.enabled;
    this.tileUrl = params.tileUrl;
    this.opacity = Math.max(0, Math.min(1, params.opacity));
    this.applyToMap();
  }

  public initializeLayers(): void {
    this.appliedTileUrl = null;
    this.applyToMap();
  }

  public reset(): void {
    this.appliedTileUrl = null;
  }

  public applyToMap(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (!this.enabled || !this.tileUrl) {
      if (map.getLayer(WAYBACK_RASTER_LAYER_ID)) {
        map.setLayoutProperty(WAYBACK_RASTER_LAYER_ID, "visibility", "none");
      }
      return;
    }

    const needsSourceRebuild =
      !map.getSource(WAYBACK_SOURCE_ID) ||
      !map.getLayer(WAYBACK_RASTER_LAYER_ID) ||
      this.appliedTileUrl !== this.tileUrl;

    if (needsSourceRebuild) {
      if (map.getLayer(WAYBACK_RASTER_LAYER_ID)) {
        map.removeLayer(WAYBACK_RASTER_LAYER_ID);
      }
      if (map.getSource(WAYBACK_SOURCE_ID)) {
        map.removeSource(WAYBACK_SOURCE_ID);
      }

      map.addSource(WAYBACK_SOURCE_ID, {
        type: "raster",
        tiles: [this.tileUrl],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Powered by Esri (World Imagery Wayback)",
      });

      const layers = map.getStyle()?.layers ?? [];
      const beforeId = this.findInsertionBeforeLayerId(layers);
      const layerDef: Record<string, unknown> = {
        id: WAYBACK_RASTER_LAYER_ID,
        type: "raster",
        source: WAYBACK_SOURCE_ID,
        layout: {
          visibility: "visible",
        },
        paint: {
          "raster-opacity": this.opacity,
          "raster-fade-duration": 150,
        },
      };

      if (beforeId) {
        map.addLayer(layerDef, beforeId);
      } else {
        map.addLayer(layerDef);
      }

      this.appliedTileUrl = this.tileUrl;
      return;
    }

    map.setLayoutProperty(WAYBACK_RASTER_LAYER_ID, "visibility", "visible");
    map.setPaintProperty(WAYBACK_RASTER_LAYER_ID, "raster-opacity", this.opacity);
  }

  /**
   * Places the Wayback raster layer immediately AFTER `my-world-map-satellite-imagery`
   * (if present) and BEFORE roads/borders, 3D buildings, choropleth fills, symbols, and pins.
   */
  private findInsertionBeforeLayerId(
    layers: readonly WaybackStyleLayerLike[],
  ): string | undefined {
    const satIdx = layers.findIndex(
      (layer) => layer.id === SATELLITE_RASTER_LAYER_ID,
    );
    if (satIdx >= 0 && satIdx + 1 < layers.length) {
      return layers[satIdx + 1]!.id;
    }

    for (const layer of layers) {
      if (
        layer.id === CHOROPLETH_FILL_LAYER_ID ||
        layer.id === "my-world-map-buildings-3d"
      ) {
        return layer.id;
      }
      if (!layer.id.startsWith(CUSTOM_LAYER_ID_PREFIX)) {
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

    for (const layer of layers) {
      if (
        layer.type === "symbol" ||
        layer.id.startsWith(CUSTOM_LAYER_ID_PREFIX)
      ) {
        return layer.id;
      }
    }
    return undefined;
  }
}
