import type { GeoJSONSource } from "maplibre-gl";
import type { TripOverlayRenderData } from "../domain/types.ts";
import {
  CUSTOM_LAYER_ID_PREFIX,
  resolveBasemapTextFont,
} from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export const TRIP_ROUTE_LINE_SOURCE_ID = `${CUSTOM_LAYER_ID_PREFIX}trip-route-line-src`;
export const TRIP_ROUTE_LINE_GLOW_LAYER_ID = `${CUSTOM_LAYER_ID_PREFIX}trip-route-line-glow`;
export const TRIP_ROUTE_LINE_LAYER_ID = `${CUSTOM_LAYER_ID_PREFIX}trip-route-line`;
export const TRIP_STOPS_SOURCE_ID = `${CUSTOM_LAYER_ID_PREFIX}trip-stops-src`;
export const TRIP_STOPS_CIRCLE_LAYER_ID = `${CUSTOM_LAYER_ID_PREFIX}trip-stops-circle`;
export const TRIP_STOPS_NUMBER_LAYER_ID = `${CUSTOM_LAYER_ID_PREFIX}trip-stops-number`;

const EMPTY_COLLECTION = {
  type: "FeatureCollection" as const,
  features: [],
};

/**
 * Layer 3 Specialized Map Tool:
 * Renders the Smart Day-Trip Optimizer numbered itinerary overlay (`1 -> 2 -> 3`)
 * with a glowing dashed route line and numbered stop badges.
 * Only MapEngineCoordinator may invoke this tool.
 */
export class TripRouteLayerRenderer {
  private readonly surface: MapSurface;
  private latestData: TripOverlayRenderData = { stops: [] };

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public initializeLayers(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (!map.getSource(TRIP_ROUTE_LINE_SOURCE_ID)) {
      map.addSource(TRIP_ROUTE_LINE_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_COLLECTION,
      });
    }

    if (!map.getLayer(TRIP_ROUTE_LINE_GLOW_LAYER_ID)) {
      map.addLayer({
        id: TRIP_ROUTE_LINE_GLOW_LAYER_ID,
        type: "line",
        source: TRIP_ROUTE_LINE_SOURCE_ID,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#10b981",
          "line-width": 7,
          "line-opacity": 0.25,
          "line-blur": 2,
        },
      });
    }

    if (!map.getLayer(TRIP_ROUTE_LINE_LAYER_ID)) {
      map.addLayer({
        id: TRIP_ROUTE_LINE_LAYER_ID,
        type: "line",
        source: TRIP_ROUTE_LINE_SOURCE_ID,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#34d399",
          "line-width": 3,
          "line-dasharray": [2.2, 1.6],
          "line-opacity": 0.95,
        },
      });
    }

    if (!map.getSource(TRIP_STOPS_SOURCE_ID)) {
      map.addSource(TRIP_STOPS_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_COLLECTION,
      });
    }

    if (!map.getLayer(TRIP_STOPS_CIRCLE_LAYER_ID)) {
      map.addLayer({
        id: TRIP_STOPS_CIRCLE_LAYER_ID,
        type: "circle",
        source: TRIP_STOPS_SOURCE_ID,
        paint: {
          "circle-radius": 11.5,
          "circle-color": [
            "case",
            ["==", ["get", "order"], 1],
            "#10b981",
            "#0284c7",
          ],
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#f8fafc",
        },
      });
    }

    if (!map.getLayer(TRIP_STOPS_NUMBER_LAYER_ID)) {
      map.addLayer({
        id: TRIP_STOPS_NUMBER_LAYER_ID,
        type: "symbol",
        source: TRIP_STOPS_SOURCE_ID,
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": ["to-string", ["get", "order"]],
          "text-size": 11.5,
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "#090d16",
          "text-halo-width": 0.8,
        },
      });
    }

    this.syncSources();
  }

  public update(data: TripOverlayRenderData): void {
    this.latestData = data;
    this.syncSources();
  }

  public detach(): void {
    // Lifecycle managed by MapSurface.destroy()
  }

  private syncSources(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    const stops = this.latestData.stops;
    const customCoords = this.latestData.routeCoordinates;
    const lineSource = map.getSource(TRIP_ROUTE_LINE_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (lineSource && typeof lineSource.setData === "function") {
      if (customCoords && customCoords.length >= 2) {
        lineSource.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: [...customCoords],
              },
              properties: {
                isExactRoad: Boolean(this.latestData.isExactRoad),
              },
            },
          ],
        });
      } else if (stops.length >= 2) {
        lineSource.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: stops.map((stop) => stop.coordinates),
              },
              properties: {
                isExactRoad: false,
              },
            },
          ],
        });
      } else {
        lineSource.setData(EMPTY_COLLECTION);
      }
    }

    const stopsSource = map.getSource(TRIP_STOPS_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (stopsSource && typeof stopsSource.setData === "function") {
      stopsSource.setData({
        type: "FeatureCollection",
        features: stops.map((stop) => ({
          type: "Feature" as const,
          id: stop.id,
          geometry: {
            type: "Point" as const,
            coordinates: stop.coordinates,
          },
          properties: {
            id: stop.id,
            order: stop.order,
            title: stop.title,
          },
        })),
      });
    }
  }
}
