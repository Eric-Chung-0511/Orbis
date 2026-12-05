import type {
  GeoJSONSource,
  Map as MapLibreMap,
  MapLayerMouseEvent,
} from "maplibre-gl";
import type { WebcamsOverlayRenderData } from "../domain/types.ts";
import { resolveBasemapTextFont } from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export const WEBCAMS_SOURCE_ID = "my-world-map-webcams-source";
export const WEBCAMS_GLOW_LAYER_ID = "my-world-map-webcams-glow";
export const WEBCAMS_CIRCLE_LAYER_ID = "my-world-map-webcams-circle";
export const WEBCAMS_SELECTED_RING_LAYER_ID = "my-world-map-webcams-selected";
export const WEBCAMS_LABEL_LAYER_ID = "my-world-map-webcams-label";

const ALL_WEBCAM_LAYER_IDS = [
  WEBCAMS_LABEL_LAYER_ID,
  WEBCAMS_SELECTED_RING_LAYER_ID,
  WEBCAMS_CIRCLE_LAYER_ID,
  WEBCAMS_GLOW_LAYER_ID,
] as const;

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const INACTIVE_RENDER_DATA: WebcamsOverlayRenderData = {
  enabled: false,
  items: [],
  selectedWebcamId: null,
};

/**
 * Layer 3 Specialized Map Tool:
 * Renders minimalist luminous rose/magenta camera beacons for Public Live City Webcams,
 * visually distinct from workspace pins (emerald/amber) and OSINT layers (orange/cyan).
 * Only MapEngineCoordinator may own and invoke this tool.
 */
export class WebcamLayerRenderer {
  private readonly surface: MapSurface;
  private latestData: WebcamsOverlayRenderData = INACTIVE_RENDER_DATA;
  private clickHandler: ((webcamId: string) => void) | null = null;
  private boundMap: MapLibreMap | null = null;

  private readonly handleLayerClick = (event: MapLayerMouseEvent): void => {
    const feature = event.features?.[0];
    const id = feature?.properties?.id;
    if (typeof id === "string" && id.length > 0) {
      event.originalEvent?.stopPropagation?.();
      this.clickHandler?.(id);
    }
  };

  private readonly handleMouseEnter = (): void => {
    const map = this.surface.getMap();
    if (map) {
      map.getCanvas().style.cursor = "pointer";
    }
  };

  private readonly handleMouseLeave = (): void => {
    const map = this.surface.getMap();
    if (map) {
      map.getCanvas().style.cursor = "";
    }
  };

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public bindWebcamClickHandler(
    handler: ((webcamId: string) => void) | null,
  ): void {
    this.clickHandler = handler;
    const map = this.surface.getMap();
    if (map && this.surface.isStyleReady() && this.latestData.enabled) {
      this.bindMapListeners(map);
    }
  }

  public initializeLayers(): void {
    if (!this.latestData.enabled) {
      return;
    }
    this.applyToMap();
  }

  public update(data: WebcamsOverlayRenderData): void {
    this.latestData = data;
    if (!data.enabled) {
      this.clear();
      return;
    }
    this.applyToMap();
  }

  public clear(): void {
    this.latestData = INACTIVE_RENDER_DATA;
    const map = this.surface.getMap();
    if (!map) {
      return;
    }
    this.unbindMapListeners(map);
    if (!this.surface.isStyleReady()) {
      return;
    }

    for (const layerId of ALL_WEBCAM_LAYER_IDS) {
      if (map.getLayer(layerId)) {
        map.removeLayer(layerId);
      }
    }
    if (map.getSource(WEBCAMS_SOURCE_ID)) {
      map.removeSource(WEBCAMS_SOURCE_ID);
    }
  }

  public detach(): void {
    this.clickHandler = null;
    this.clear();
  }

  private applyToMap(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.ensureLayersCreated(map);
    this.bindMapListeners(map);

    const selectedId = this.latestData.selectedWebcamId;
    const fc: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: this.latestData.items.map((item) => ({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [item.lng, item.lat],
        },
        properties: {
          id: item.id,
          city: item.city,
          category: item.category,
          feedType: item.feedType,
          selected: item.id === selectedId ? 1 : 0,
          glyph: "CAM",
        },
      })),
    };

    const source = map.getSource(WEBCAMS_SOURCE_ID) as GeoJSONSource | undefined;
    source?.setData(fc);
  }

  private ensureLayersCreated(map: MapLibreMap): void {
    if (!map.getSource(WEBCAMS_SOURCE_ID)) {
      map.addSource(WEBCAMS_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }

    if (!map.getLayer(WEBCAMS_GLOW_LAYER_ID)) {
      map.addLayer({
        id: WEBCAMS_GLOW_LAYER_ID,
        type: "circle",
        source: WEBCAMS_SOURCE_ID,
        paint: {
          "circle-radius": [
            "case",
            ["==", ["get", "selected"], 1],
            20,
            14,
          ],
          "circle-color": "#f43f5e",
          "circle-opacity": [
            "case",
            ["==", ["get", "selected"], 1],
            0.34,
            0.18,
          ],
          "circle-blur": 0.65,
        },
      });
    }

    if (!map.getLayer(WEBCAMS_CIRCLE_LAYER_ID)) {
      map.addLayer({
        id: WEBCAMS_CIRCLE_LAYER_ID,
        type: "circle",
        source: WEBCAMS_SOURCE_ID,
        paint: {
          "circle-radius": [
            "case",
            ["==", ["get", "selected"], 1],
            9.5,
            7.5,
          ],
          "circle-color": [
            "case",
            ["==", ["get", "selected"], 1],
            "#fb7185",
            "#1e1b2e",
          ],
          "circle-stroke-color": "#fb7185",
          "circle-stroke-width": [
            "case",
            ["==", ["get", "selected"], 1],
            2.6,
            2,
          ],
          "circle-opacity": 0.96,
        },
      });
    }

    if (!map.getLayer(WEBCAMS_SELECTED_RING_LAYER_ID)) {
      map.addLayer({
        id: WEBCAMS_SELECTED_RING_LAYER_ID,
        type: "circle",
        source: WEBCAMS_SOURCE_ID,
        filter: ["==", ["get", "selected"], 1],
        paint: {
          "circle-radius": 14,
          "circle-color": "rgba(0,0,0,0)",
          "circle-stroke-color": "#fda4af",
          "circle-stroke-width": 1.6,
          "circle-stroke-opacity": 0.9,
        },
      });
    }

    if (!map.getLayer(WEBCAMS_LABEL_LAYER_ID)) {
      map.addLayer({
        id: WEBCAMS_LABEL_LAYER_ID,
        type: "symbol",
        source: WEBCAMS_SOURCE_ID,
        minzoom: 3,
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": ["get", "city"],
          "text-size": 10.5,
          "text-offset": [0, 1.35],
          "text-anchor": "top",
          "text-allow-overlap": false,
        },
        paint: {
          "text-color": "#ffe4e6",
          "text-halo-color": "rgba(15, 23, 42, 0.9)",
          "text-halo-width": 1.4,
        },
      });
    }
  }

  private bindMapListeners(map: MapLibreMap): void {
    if (this.boundMap === map) {
      return;
    }
    if (this.boundMap) {
      this.unbindMapListeners(this.boundMap);
    }

    if (typeof map.on === "function") {
      map.on("click", WEBCAMS_CIRCLE_LAYER_ID, this.handleLayerClick);
      map.on("mouseenter", WEBCAMS_CIRCLE_LAYER_ID, this.handleMouseEnter);
      map.on("mouseleave", WEBCAMS_CIRCLE_LAYER_ID, this.handleMouseLeave);
      this.boundMap = map;
    }
  }

  private unbindMapListeners(map: MapLibreMap): void {
    if (typeof map.off === "function") {
      map.off("click", WEBCAMS_CIRCLE_LAYER_ID, this.handleLayerClick);
      map.off("mouseenter", WEBCAMS_CIRCLE_LAYER_ID, this.handleMouseEnter);
      map.off("mouseleave", WEBCAMS_CIRCLE_LAYER_ID, this.handleMouseLeave);
    }
    if (this.boundMap === map) {
      this.boundMap = null;
    }
  }
}
