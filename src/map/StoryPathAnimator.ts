import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { StoryOverlayRenderData } from "../domain/types.ts";
import { resolveBasemapTextFont } from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export const STORY_COMPLETED_SOURCE_ID = "my-world-map-story-completed-source";
export const STORY_COMPLETED_GLOW_LAYER_ID =
  "my-world-map-story-completed-glow";
export const STORY_COMPLETED_LINE_LAYER_ID =
  "my-world-map-story-completed-line";

export const STORY_ACTIVE_SOURCE_ID = "my-world-map-story-active-source";
export const STORY_ACTIVE_GLOW_LAYER_ID = "my-world-map-story-active-glow";
export const STORY_ACTIVE_LINE_LAYER_ID = "my-world-map-story-active-line";

export const STORY_STOPS_SOURCE_ID = "my-world-map-story-stops-source";
export const STORY_STOPS_PULSE_LAYER_ID = "my-world-map-story-stops-pulse";
export const STORY_STOPS_CIRCLE_LAYER_ID = "my-world-map-story-stops-circle";
export const STORY_STOPS_LABEL_LAYER_ID = "my-world-map-story-stops-label";

export const STORY_HEAD_SOURCE_ID = "my-world-map-story-head-source";
export const STORY_HEAD_LAYER_ID = "my-world-map-story-head-dot";

const ALL_STORY_LAYER_IDS = [
  STORY_HEAD_LAYER_ID,
  STORY_STOPS_LABEL_LAYER_ID,
  STORY_STOPS_CIRCLE_LAYER_ID,
  STORY_STOPS_PULSE_LAYER_ID,
  STORY_ACTIVE_LINE_LAYER_ID,
  STORY_ACTIVE_GLOW_LAYER_ID,
  STORY_COMPLETED_LINE_LAYER_ID,
  STORY_COMPLETED_GLOW_LAYER_ID,
] as const;

const ALL_STORY_SOURCE_IDS = [
  STORY_HEAD_SOURCE_ID,
  STORY_STOPS_SOURCE_ID,
  STORY_ACTIVE_SOURCE_ID,
  STORY_COMPLETED_SOURCE_ID,
] as const;

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const INACTIVE_RENDER_DATA: StoryOverlayRenderData = {
  active: false,
  stops: [],
  currentIndex: 0,
  completedLineStrings: [],
  activeLineString: null,
  movingHead: null,
};

/**
 * Layer 3 Specialized Map Tool:
 * Renders dedicated Trip Route / Story Mode layers on MapLibre GL JS:
 * - Glowing completed great-circle paths
 * - Luminous progressive light trail for the active transition leg
 * - Numbered stop bubbles (1, 2, 3...) + pulsing beacon halo on the active stop
 * - Luminous moving travel head marker along the active arc
 *
 * Cleans up all story layers & sources completely upon exiting Story Mode.
 */
export class StoryPathAnimator {
  private readonly surface: MapSurface;
  private latestData: StoryOverlayRenderData = INACTIVE_RENDER_DATA;

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public initializeLayers(): void {
    if (!this.latestData.active) {
      return;
    }
    this.applyToMap();
  }

  public update(data: StoryOverlayRenderData): void {
    this.latestData = data;
    if (!data.active) {
      this.clear();
      return;
    }
    this.applyToMap();
  }

  public clear(): void {
    this.latestData = INACTIVE_RENDER_DATA;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    for (const layerId of ALL_STORY_LAYER_IDS) {
      if (map.getLayer(layerId)) {
        map.removeLayer(layerId);
      }
    }
    for (const sourceId of ALL_STORY_SOURCE_IDS) {
      if (map.getSource(sourceId)) {
        map.removeSource(sourceId);
      }
    }
  }

  public detach(): void {
    this.clear();
  }

  private applyToMap(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.ensureLayersCreated(map);

    const completedFc: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: this.latestData.completedLineStrings
        .filter((coords) => coords.length >= 2)
        .map((coords, idx) => ({
          type: "Feature",
          id: `story-completed-${idx}`,
          geometry: {
            type: "LineString",
            coordinates: coords.map((pt) => [pt[0], pt[1]]),
          },
          properties: { idx },
        })),
    };

    const activeFc: GeoJSON.FeatureCollection =
      this.latestData.activeLineString &&
      this.latestData.activeLineString.length >= 2
        ? {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                id: "story-active-leg",
                geometry: {
                  type: "LineString",
                  coordinates: this.latestData.activeLineString.map((pt) => [
                    pt[0],
                    pt[1],
                  ]),
                },
                properties: {},
              },
            ],
          }
        : EMPTY_FC;

    const stopsFc: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: this.latestData.stops.map((stop) => ({
        type: "Feature",
        id: `story-stop-${stop.stopNumber}`,
        geometry: {
          type: "Point",
          coordinates: [
            stop.place.geometry.coordinates[0],
            stop.place.geometry.coordinates[1],
          ],
        },
        properties: {
          stopNumber: String(stop.stopNumber),
          index: stop.index,
          isCurrent: stop.index === this.latestData.currentIndex ? 1 : 0,
          isVisited: stop.index <= this.latestData.currentIndex ? 1 : 0,
        },
      })),
    };

    const headFc: GeoJSON.FeatureCollection = this.latestData.movingHead
      ? {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              id: "story-moving-head",
              geometry: {
                type: "Point",
                coordinates: [
                  this.latestData.movingHead[0],
                  this.latestData.movingHead[1],
                ],
              },
              properties: {},
            },
          ],
        }
      : EMPTY_FC;

    this.setSourceData(map, STORY_COMPLETED_SOURCE_ID, completedFc);
    this.setSourceData(map, STORY_ACTIVE_SOURCE_ID, activeFc);
    this.setSourceData(map, STORY_STOPS_SOURCE_ID, stopsFc);
    this.setSourceData(map, STORY_HEAD_SOURCE_ID, headFc);
  }

  private ensureLayersCreated(map: MapLibreMap): void {
    if (!map.getSource(STORY_COMPLETED_SOURCE_ID)) {
      map.addSource(STORY_COMPLETED_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }
    if (!map.getSource(STORY_ACTIVE_SOURCE_ID)) {
      map.addSource(STORY_ACTIVE_SOURCE_ID, {
        type: "geojson",
        lineMetrics: true,
        data: EMPTY_FC,
      });
    }
    if (!map.getSource(STORY_STOPS_SOURCE_ID)) {
      map.addSource(STORY_STOPS_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }
    if (!map.getSource(STORY_HEAD_SOURCE_ID)) {
      map.addSource(STORY_HEAD_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }

    if (!map.getLayer(STORY_COMPLETED_GLOW_LAYER_ID)) {
      map.addLayer({
        id: STORY_COMPLETED_GLOW_LAYER_ID,
        type: "line",
        source: STORY_COMPLETED_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#38bdf8",
          "line-width": 8,
          "line-opacity": 0.25,
          "line-blur": 4,
        },
      });
    }

    if (!map.getLayer(STORY_COMPLETED_LINE_LAYER_ID)) {
      map.addLayer({
        id: STORY_COMPLETED_LINE_LAYER_ID,
        type: "line",
        source: STORY_COMPLETED_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#22d3ee",
          "line-width": 3,
          "line-opacity": 0.9,
        },
      });
    }

    if (!map.getLayer(STORY_ACTIVE_GLOW_LAYER_ID)) {
      map.addLayer({
        id: STORY_ACTIVE_GLOW_LAYER_ID,
        type: "line",
        source: STORY_ACTIVE_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#f59e0b",
          "line-width": 11,
          "line-opacity": 0.35,
          "line-blur": 5,
        },
      });
    }

    if (!map.getLayer(STORY_ACTIVE_LINE_LAYER_ID)) {
      map.addLayer({
        id: STORY_ACTIVE_LINE_LAYER_ID,
        type: "line",
        source: STORY_ACTIVE_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#fbbf24",
          "line-gradient": [
            "interpolate",
            ["linear"],
            ["line-progress"],
            0,
            "#22d3ee",
            0.65,
            "#f59e0b",
            1,
            "#fef08a",
          ],
          "line-width": 4,
          "line-opacity": 1,
        },
      });
    }

    if (!map.getLayer(STORY_STOPS_PULSE_LAYER_ID)) {
      map.addLayer({
        id: STORY_STOPS_PULSE_LAYER_ID,
        type: "circle",
        source: STORY_STOPS_SOURCE_ID,
        filter: ["==", ["get", "isCurrent"], 1],
        paint: {
          "circle-radius": 24,
          "circle-color": "#f59e0b",
          "circle-opacity": 0.28,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#fde047",
          "circle-stroke-opacity": 0.85,
        },
      });
    }

    if (!map.getLayer(STORY_STOPS_CIRCLE_LAYER_ID)) {
      map.addLayer({
        id: STORY_STOPS_CIRCLE_LAYER_ID,
        type: "circle",
        source: STORY_STOPS_SOURCE_ID,
        paint: {
          "circle-radius": [
            "case",
            ["==", ["get", "isCurrent"], 1],
            13,
            10,
          ],
          "circle-color": [
            "case",
            ["==", ["get", "isCurrent"], 1],
            "#f59e0b",
            ["==", ["get", "isVisited"], 1],
            "#0ea5e9",
            "#334155",
          ],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#f8fafc",
        },
      });
    }

    if (!map.getLayer(STORY_STOPS_LABEL_LAYER_ID)) {
      map.addLayer({
        id: STORY_STOPS_LABEL_LAYER_ID,
        type: "symbol",
        source: STORY_STOPS_SOURCE_ID,
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": ["get", "stopNumber"],
          "text-size": 11,
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        },
        paint: {
          "text-color": "#020617",
          "text-halo-color": "#f8fafc",
          "text-halo-width": 0.6,
        },
      });
    }

    if (!map.getLayer(STORY_HEAD_LAYER_ID)) {
      map.addLayer({
        id: STORY_HEAD_LAYER_ID,
        type: "circle",
        source: STORY_HEAD_SOURCE_ID,
        paint: {
          "circle-radius": 7,
          "circle-color": "#fef08a",
          "circle-stroke-width": 3,
          "circle-stroke-color": "#f59e0b",
          "circle-opacity": 1,
        },
      });
    }
  }

  private setSourceData(
    map: MapLibreMap,
    sourceId: string,
    data: GeoJSON.FeatureCollection,
  ): void {
    const source = map.getSource(sourceId) as GeoJSONSource | undefined;
    if (source && typeof source.setData === "function") {
      source.setData(data);
    }
  }
}
