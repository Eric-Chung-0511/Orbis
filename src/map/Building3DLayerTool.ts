import { CUSTOM_LAYER_ID_PREFIX } from "./map-config.ts";
import { SATELLITE_RASTER_LAYER_ID } from "./SatelliteBasemapLayerTool.ts";

export const OPENFREEMAP_PLANET_SOURCE_URL =
  "https://tiles.openfreemap.org/planet";
export const BUILDINGS_3D_FALLBACK_SOURCE_ID = "my-world-map-openfreemap-planet";
export const BUILDINGS_3D_LAYER_ID = "my-world-map-buildings-3d";
export const BUILDINGS_3D_MIN_ZOOM = 13.5;

export interface Building3DStyleLayerLike {
  readonly id: string;
  readonly type: string;
  readonly source?: string;
  readonly "source-layer"?: string;
}

export interface Building3DMapLike {
  getStyle():
    | {
        readonly sources?: Readonly<Record<string, { readonly type?: string }>>;
        readonly layers?: readonly Building3DStyleLayerLike[];
      }
    | undefined;
  getSource(id: string): unknown;
  addSource(id: string, source: Record<string, unknown>): void;
  getLayer(id: string): unknown;
  addLayer(layer: Record<string, unknown>, beforeId?: string): void;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
}

export interface Building3DSurfaceLike {
  getMap(): Building3DMapLike | null;
  isStyleReady(): boolean;
}

/**
 * Layer 3 Specialized Map Tool:
 * Renders high-contrast dark-tech 3D extruded city buildings (`fill-extrusion`)
 * starting at zoom 13.5 (full height by zoom 14.2) using OpenFreeMap vector tiles
 * (`building` source-layer, `render_height` / `height`), always inserted above
 * satellite imagery and strictly beneath symbol text labels and user place pins.
 * Only MapEngineCoordinator may invoke this tool.
 */
export class Building3DLayerTool {
  private readonly surface: Building3DSurfaceLike;
  private enabled = false;

  public constructor(surface: Building3DSurfaceLike) {
    this.surface = surface;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.applyToMap();
  }

  public initializeLayers(): void {
    this.applyToMap();
  }

  public applyToMap(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (this.enabled) {
      this.ensure3DBuildingsLayer(map);
    }

    if (map.getLayer(BUILDINGS_3D_LAYER_ID)) {
      map.setLayoutProperty(
        BUILDINGS_3D_LAYER_ID,
        "visibility",
        this.enabled ? "visible" : "none",
      );
    }
  }

  private ensure3DBuildingsLayer(map: Building3DMapLike): void {
    if (map.getLayer(BUILDINGS_3D_LAYER_ID)) {
      return;
    }

    const style = map.getStyle();
    const layers = style?.layers ?? [];
    const sourceId = this.resolveBuildingVectorSourceId(map, style);
    const beforeId = this.findInsertionBeforeLayerId(layers);

    const heightExpr = [
      "to-number",
      ["coalesce", ["get", "render_height"], ["get", "height"], 15],
      15,
    ];
    const baseExpr = [
      "to-number",
      ["coalesce", ["get", "render_min_height"], ["get", "min_height"], 0],
      0,
    ];

    const layerDef: Record<string, unknown> = {
      id: BUILDINGS_3D_LAYER_ID,
      type: "fill-extrusion",
      source: sourceId,
      "source-layer": "building",
      minzoom: BUILDINGS_3D_MIN_ZOOM,
      filter: ["!=", ["get", "hide_3d"], true],
      layout: {
        visibility: this.enabled ? "visible" : "none",
      },
      paint: {
        "fill-extrusion-color": [
          "interpolate",
          ["linear"],
          heightExpr,
          0,
          "#475569",
          25,
          "#1d4ed8",
          70,
          "#0284c7",
          150,
          "#38bdf8",
          280,
          "#bae6fd",
        ],
        "fill-extrusion-height": [
          "interpolate",
          ["linear"],
          ["zoom"],
          BUILDINGS_3D_MIN_ZOOM,
          0,
          14.2,
          heightExpr,
        ],
        "fill-extrusion-base": [
          "interpolate",
          ["linear"],
          ["zoom"],
          BUILDINGS_3D_MIN_ZOOM,
          0,
          14.2,
          baseExpr,
        ],
        "fill-extrusion-opacity": 0.85,
        "fill-extrusion-vertical-gradient": true,
      },
    };

    if (beforeId) {
      map.addLayer(layerDef, beforeId);
    } else {
      map.addLayer(layerDef);
    }
  }

  private resolveBuildingVectorSourceId(
    map: Building3DMapLike,
    style:
      | {
          readonly sources?: Readonly<Record<string, { readonly type?: string }>>;
          readonly layers?: readonly Building3DStyleLayerLike[];
        }
      | undefined,
  ): string {
    const existingBuildingLayer = style?.layers?.find(
      (layer) =>
        layer["source-layer"] === "building" &&
        typeof layer.source === "string" &&
        layer.source.length > 0,
    );
    if (existingBuildingLayer?.source) {
      return existingBuildingLayer.source;
    }

    if (style?.sources?.["openmaptiles"]?.type === "vector") {
      return "openmaptiles";
    }

    if (style?.sources) {
      for (const [id, source] of Object.entries(style.sources)) {
        if (source?.type === "vector") {
          return id;
        }
      }
    }

    if (!map.getSource(BUILDINGS_3D_FALLBACK_SOURCE_ID)) {
      map.addSource(BUILDINGS_3D_FALLBACK_SOURCE_ID, {
        type: "vector",
        url: OPENFREEMAP_PLANET_SOURCE_URL,
      });
    }
    return BUILDINGS_3D_FALLBACK_SOURCE_ID;
  }

  /**
   * Inserts the 3D building extrusion layer strictly above satellite raster imagery
   * (if present) and strictly beneath symbol text labels and user place pins.
   */
  private findInsertionBeforeLayerId(
    layers: readonly Building3DStyleLayerLike[],
  ): string | undefined {
    const satelliteIdx = layers.findIndex(
      (layer) => layer.id === SATELLITE_RASTER_LAYER_ID,
    );
    const startIdx = satelliteIdx >= 0 ? satelliteIdx + 1 : 0;

    for (let i = startIdx; i < layers.length; i += 1) {
      const layer = layers[i]!;
      if (layer.type === "symbol") {
        return layer.id;
      }
      if (
        layer.id.startsWith(CUSTOM_LAYER_ID_PREFIX) &&
        layer.id.includes("places")
      ) {
        return layer.id;
      }
    }
    return undefined;
  }
}
