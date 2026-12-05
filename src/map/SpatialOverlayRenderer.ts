import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { SpatialOverlayFeatureCollection } from "../domain/types.ts";
import { resolveBasemapTextFont } from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export const SPATIAL_OVERLAY_SOURCE_ID = "spatial-tool-overlay-source";
export const SPATIAL_RADIUS_FILL_LAYER_ID = "spatial-radius-fill-layer";
export const SPATIAL_RADIUS_GLOW_LAYER_ID = "spatial-radius-glow-layer";
export const SPATIAL_RADIUS_OUTLINE_LAYER_ID = "spatial-radius-outline-layer";
export const SPATIAL_RADIUS_CENTER_LAYER_ID = "spatial-radius-center-layer";
export const SPATIAL_RULER_LINE_LAYER_ID = "spatial-ruler-line-layer";
export const SPATIAL_RULER_POINTS_LAYER_ID = "spatial-ruler-points-layer";
export const SPATIAL_OVERLAY_LABELS_LAYER_ID = "spatial-overlay-labels-layer";

const EMPTY_OVERLAY: SpatialOverlayFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

/**
 * Layer 3 Specialized Tool:
 * Renders interactive spatial analysis overlays (geodesic radius buffer circle +
 * center pin, and great-circle two-point ruler arc + A/B markers + distance label)
 * on the MapLibre GL JS canvas. Only MapEngineCoordinator may invoke this class.
 */
export class SpatialOverlayRenderer {
  private readonly surface: MapSurface;
  private latestCollection: SpatialOverlayFeatureCollection = EMPTY_OVERLAY;

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public initializeLayers(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.ensureSourceAndLayers(map);
    this.pushData(map, this.latestCollection);
  }

  public updateOverlay(collection: SpatialOverlayFeatureCollection): void {
    this.latestCollection = collection;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.ensureSourceAndLayers(map);
    this.pushData(map, collection);
  }

  public clear(): void {
    this.updateOverlay(EMPTY_OVERLAY);
  }

  public detach(): void {
    this.latestCollection = EMPTY_OVERLAY;
  }

  private ensureSourceAndLayers(map: MapLibreMap): void {
    if (!map.getSource(SPATIAL_OVERLAY_SOURCE_ID)) {
      map.addSource(SPATIAL_OVERLAY_SOURCE_ID, {
        type: "geojson",
        data: this.latestCollection as unknown as GeoJSON.GeoJSON,
      });
    }

    if (!map.getLayer(SPATIAL_RADIUS_FILL_LAYER_ID)) {
      map.addLayer({
        id: SPATIAL_RADIUS_FILL_LAYER_ID,
        type: "fill",
        source: SPATIAL_OVERLAY_SOURCE_ID,
        filter: ["==", ["get", "kind"], "radius_circle"],
        paint: {
          "fill-color": "#06b6d4",
          "fill-opacity": 0.16,
        },
      });
    }

    if (!map.getLayer(SPATIAL_RADIUS_GLOW_LAYER_ID)) {
      map.addLayer({
        id: SPATIAL_RADIUS_GLOW_LAYER_ID,
        type: "line",
        source: SPATIAL_OVERLAY_SOURCE_ID,
        filter: ["==", ["get", "kind"], "radius_circle"],
        paint: {
          "line-color": "#22d3ee",
          "line-width": 7,
          "line-blur": 4,
          "line-opacity": 0.4,
        },
      });
    }

    if (!map.getLayer(SPATIAL_RADIUS_OUTLINE_LAYER_ID)) {
      map.addLayer({
        id: SPATIAL_RADIUS_OUTLINE_LAYER_ID,
        type: "line",
        source: SPATIAL_OVERLAY_SOURCE_ID,
        filter: ["==", ["get", "kind"], "radius_circle"],
        paint: {
          "line-color": "#67e8f9",
          "line-width": 2,
          "line-dasharray": [3, 2],
        },
      });
    }

    if (!map.getLayer(SPATIAL_RADIUS_CENTER_LAYER_ID)) {
      map.addLayer({
        id: SPATIAL_RADIUS_CENTER_LAYER_ID,
        type: "circle",
        source: SPATIAL_OVERLAY_SOURCE_ID,
        filter: ["==", ["get", "kind"], "radius_center"],
        paint: {
          "circle-radius": 6,
          "circle-color": "#06b6d4",
          "circle-stroke-color": "#f8fafc",
          "circle-stroke-width": 2,
        },
      });
    }

    if (!map.getLayer(SPATIAL_RULER_LINE_LAYER_ID)) {
      map.addLayer({
        id: SPATIAL_RULER_LINE_LAYER_ID,
        type: "line",
        source: SPATIAL_OVERLAY_SOURCE_ID,
        filter: ["==", ["get", "kind"], "ruler_line"],
        paint: {
          "line-color": "#f59e0b",
          "line-width": 3,
          "line-dasharray": [4, 2],
          "line-opacity": 0.95,
        },
      });
    }

    if (!map.getLayer(SPATIAL_RULER_POINTS_LAYER_ID)) {
      map.addLayer({
        id: SPATIAL_RULER_POINTS_LAYER_ID,
        type: "circle",
        source: SPATIAL_OVERLAY_SOURCE_ID,
        filter: ["==", ["get", "kind"], "ruler_point"],
        paint: {
          "circle-radius": 6.5,
          "circle-color": "#f59e0b",
          "circle-stroke-color": "#0f172a",
          "circle-stroke-width": 2,
        },
      });
    }

    if (!map.getLayer(SPATIAL_OVERLAY_LABELS_LAYER_ID)) {
      map.addLayer({
        id: SPATIAL_OVERLAY_LABELS_LAYER_ID,
        type: "symbol",
        source: SPATIAL_OVERLAY_SOURCE_ID,
        filter: [
          "in",
          ["get", "kind"],
          ["literal", ["ruler_midpoint", "ruler_point", "radius_center"]],
        ],
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": ["get", "label"],
          "text-size": 12,
          "text-offset": [0, -1.3],
          "text-anchor": "bottom",
          "text-allow-overlap": true,
        },
        paint: {
          "text-color": "#f8fafc",
          "text-halo-color": "#0f172a",
          "text-halo-width": 2,
        },
      });
    }
  }

  private pushData(
    map: MapLibreMap,
    collection: SpatialOverlayFeatureCollection,
  ): void {
    const source = map.getSource(SPATIAL_OVERLAY_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (source) {
      source.setData(collection as unknown as GeoJSON.GeoJSON);
    }
  }
}
