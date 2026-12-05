import type {
  GeoJSONSource,
  MapLayerMouseEvent,
  Map as MapLibreMap,
} from "maplibre-gl";
import type { NearbyOverlayRenderData } from "../domain/types.ts";
import { resolveBasemapTextFont } from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export const NEARBY_RADIUS_SOURCE_ID = "my-world-map-nearby-radius";
export const NEARBY_RADIUS_FILL_LAYER_ID = "my-world-map-nearby-radius-fill";
export const NEARBY_RADIUS_RING_LAYER_ID = "my-world-map-nearby-radius-ring";

export const NEARBY_ANCHOR_SOURCE_ID = "my-world-map-nearby-anchor";
export const NEARBY_ANCHOR_HALO_LAYER_ID = "my-world-map-nearby-anchor-halo";
export const NEARBY_ANCHOR_CORE_LAYER_ID = "my-world-map-nearby-anchor-core";

export const NEARBY_PINS_SOURCE_ID = "my-world-map-nearby-pins";
export const NEARBY_PINS_NEAREST_RING_LAYER_ID =
  "my-world-map-nearby-pins-nearest-ring";
export const NEARBY_PINS_CIRCLE_LAYER_ID = "my-world-map-nearby-pins-circle";
export const NEARBY_PINS_LABEL_LAYER_ID = "my-world-map-nearby-pins-label";

const EMPTY_FC = {
  type: "FeatureCollection" as const,
  features: [],
};

const INITIAL_RENDER_DATA: NearbyOverlayRenderData = {
  isVisible: false,
  anchor: null,
  anchorLabel: "",
  radiusMeters: 500,
  radiusPolygon: null,
  items: [],
  selectedNearbyId: null,
};

/**
 * Layer 3 Specialized Map Tool:
 * Renders the Nearby Discovery Radar overlay on MapLibre:
 * 1. Translucent blue radar search radius ring & fill
 * 2. Prominent blue radar anchor marker
 * 3. Independent nearby POI pins with special emerald highlight ring on `isNearest`
 *    and click-to-inspect interaction routed back to MapEngineCoordinator.
 */
export class NearbyRadarLayerRenderer {
  private readonly surface: MapSurface;
  private data: NearbyOverlayRenderData = INITIAL_RENDER_DATA;
  private poiClickHandler: ((poiId: string) => void) | null = null;
  private boundClickListener: ((event: MapLayerMouseEvent) => void) | null = null;
  private boundMouseEnterListener: (() => void) | null = null;
  private boundMouseLeaveListener: (() => void) | null = null;

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public bindPoiClickHandler(handler: (poiId: string) => void): void {
    this.poiClickHandler = handler;
  }

  public initializeLayers(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (!map.getSource(NEARBY_RADIUS_SOURCE_ID)) {
      map.addSource(NEARBY_RADIUS_SOURCE_ID, {
        type: "geojson",
        data: this.buildRadiusGeoJson(),
      });
    }
    if (!map.getLayer(NEARBY_RADIUS_FILL_LAYER_ID)) {
      map.addLayer({
        id: NEARBY_RADIUS_FILL_LAYER_ID,
        type: "fill",
        source: NEARBY_RADIUS_SOURCE_ID,
        paint: {
          "fill-color": "#38bdf8",
          "fill-opacity": 0.08,
        },
      });
    }
    if (!map.getLayer(NEARBY_RADIUS_RING_LAYER_ID)) {
      map.addLayer({
        id: NEARBY_RADIUS_RING_LAYER_ID,
        type: "line",
        source: NEARBY_RADIUS_SOURCE_ID,
        paint: {
          "line-color": "#38bdf8",
          "line-width": 2,
          "line-opacity": 0.65,
          "line-dasharray": [3, 2],
        },
      });
    }

    if (!map.getSource(NEARBY_ANCHOR_SOURCE_ID)) {
      map.addSource(NEARBY_ANCHOR_SOURCE_ID, {
        type: "geojson",
        data: this.buildAnchorGeoJson(),
      });
    }
    if (!map.getLayer(NEARBY_ANCHOR_HALO_LAYER_ID)) {
      map.addLayer({
        id: NEARBY_ANCHOR_HALO_LAYER_ID,
        type: "circle",
        source: NEARBY_ANCHOR_SOURCE_ID,
        paint: {
          "circle-radius": 18,
          "circle-color": "#38bdf8",
          "circle-opacity": 0.25,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#38bdf8",
          "circle-stroke-opacity": 0.65,
        },
      });
    }
    if (!map.getLayer(NEARBY_ANCHOR_CORE_LAYER_ID)) {
      map.addLayer({
        id: NEARBY_ANCHOR_CORE_LAYER_ID,
        type: "circle",
        source: NEARBY_ANCHOR_SOURCE_ID,
        paint: {
          "circle-radius": 7.5,
          "circle-color": "#0284c7",
          "circle-stroke-width": 3,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    if (!map.getSource(NEARBY_PINS_SOURCE_ID)) {
      map.addSource(NEARBY_PINS_SOURCE_ID, {
        type: "geojson",
        data: this.buildPinsGeoJson(),
      });
    }
    if (!map.getLayer(NEARBY_PINS_NEAREST_RING_LAYER_ID)) {
      map.addLayer({
        id: NEARBY_PINS_NEAREST_RING_LAYER_ID,
        type: "circle",
        source: NEARBY_PINS_SOURCE_ID,
        filter: [
          "any",
          ["==", ["get", "isNearest"], true],
          ["==", ["get", "isSelected"], true],
        ],
        paint: {
          "circle-radius": 14,
          "circle-color": "rgba(16, 185, 129, 0.22)",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#34d399",
        },
      });
    }
    if (!map.getLayer(NEARBY_PINS_CIRCLE_LAYER_ID)) {
      map.addLayer({
        id: NEARBY_PINS_CIRCLE_LAYER_ID,
        type: "circle",
        source: NEARBY_PINS_SOURCE_ID,
        paint: {
          "circle-radius": [
            "case",
            ["==", ["get", "isNearest"], true],
            8,
            ["==", ["get", "isSelected"], true],
            8,
            6.5,
          ],
          "circle-color": [
            "case",
            ["==", ["get", "isNearest"], true],
            "#10b981",
            ["==", ["get", "isSelected"], true],
            "#fbbf24",
            "#38bdf8",
          ],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#090d16",
        },
      });
    }
    if (!map.getLayer(NEARBY_PINS_LABEL_LAYER_ID)) {
      map.addLayer({
        id: NEARBY_PINS_LABEL_LAYER_ID,
        type: "symbol",
        source: NEARBY_PINS_SOURCE_ID,
        minzoom: 12.5,
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": ["get", "title"],
          "text-size": 11,
          "text-offset": [0, 1.3],
          "text-anchor": "top",
          "text-max-width": 11,
        },
        paint: {
          "text-color": "#e0f2fe",
          "text-halo-color": "#090d16",
          "text-halo-width": 1.6,
        },
      });
    }

    this.attachListeners(map);
    this.syncSources(map);
  }

  public update(data: NearbyOverlayRenderData): void {
    this.data = data;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }
    if (!map.getSource(NEARBY_PINS_SOURCE_ID)) {
      this.initializeLayers();
      return;
    }
    this.syncSources(map);
  }

  public detach(): void {
    const map = this.surface.getMap();
    if (map) {
      if (this.boundClickListener) {
        map.off("click", NEARBY_PINS_CIRCLE_LAYER_ID, this.boundClickListener);
      }
      if (this.boundMouseEnterListener) {
        map.off(
          "mouseenter",
          NEARBY_PINS_CIRCLE_LAYER_ID,
          this.boundMouseEnterListener,
        );
      }
      if (this.boundMouseLeaveListener) {
        map.off(
          "mouseleave",
          NEARBY_PINS_CIRCLE_LAYER_ID,
          this.boundMouseLeaveListener,
        );
      }
    }
    this.boundClickListener = null;
    this.boundMouseEnterListener = null;
    this.boundMouseLeaveListener = null;
  }

  private attachListeners(map: MapLibreMap): void {
    this.detach();

    this.boundClickListener = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const poiId = feature?.properties?.["id"];
      if (typeof poiId === "string" && poiId.length > 0 && this.poiClickHandler) {
        this.poiClickHandler(poiId);
      }
    };
    this.boundMouseEnterListener = () => {
      map.getCanvas().style.cursor = "pointer";
    };
    this.boundMouseLeaveListener = () => {
      map.getCanvas().style.cursor = "";
    };

    map.on("click", NEARBY_PINS_CIRCLE_LAYER_ID, this.boundClickListener);
    map.on(
      "mouseenter",
      NEARBY_PINS_CIRCLE_LAYER_ID,
      this.boundMouseEnterListener,
    );
    map.on(
      "mouseleave",
      NEARBY_PINS_CIRCLE_LAYER_ID,
      this.boundMouseLeaveListener,
    );
  }

  private syncSources(map: MapLibreMap): void {
    const radiusSource = map.getSource(NEARBY_RADIUS_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    radiusSource?.setData?.(this.buildRadiusGeoJson());

    const anchorSource = map.getSource(NEARBY_ANCHOR_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    anchorSource?.setData?.(this.buildAnchorGeoJson());

    const pinsSource = map.getSource(NEARBY_PINS_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    pinsSource?.setData?.(this.buildPinsGeoJson());
  }

  private buildRadiusGeoJson() {
    if (!this.data.isVisible || !this.data.radiusPolygon) {
      return EMPTY_FC;
    }
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          id: "nearby-radar-radius",
          geometry: {
            type: "Polygon" as const,
            coordinates: this.data.radiusPolygon.coordinates.map((ring) =>
              ring.map(([lng, lat]) => [lng, lat]),
            ),
          },
          properties: {
            radiusMeters: this.data.radiusMeters,
          },
        },
      ],
    };
  }

  private buildAnchorGeoJson() {
    if (!this.data.isVisible || !this.data.anchor) {
      return EMPTY_FC;
    }
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          id: "nearby-radar-anchor",
          geometry: {
            type: "Point" as const,
            coordinates: this.data.anchor,
          },
          properties: {
            label: this.data.anchorLabel,
          },
        },
      ],
    };
  }

  private buildPinsGeoJson() {
    if (!this.data.isVisible || this.data.items.length === 0) {
      return EMPTY_FC;
    }
    return {
      type: "FeatureCollection" as const,
      features: this.data.items.map((item) => ({
        type: "Feature" as const,
        id: item.id,
        geometry: {
          type: "Point" as const,
          coordinates: item.coordinates,
        },
        properties: {
          id: item.id,
          title: item.title,
          distanceMeters: item.distanceMeters,
          isNearest: item.isNearest,
          isSelected: item.id === this.data.selectedNearbyId,
        },
      })),
    };
  }
}
