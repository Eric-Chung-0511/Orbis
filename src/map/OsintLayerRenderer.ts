import type {
  GeoJSONSource,
  Map as MapLibreMap,
  MapLayerMouseEvent,
} from "maplibre-gl";
import type {
  OsintEarthquakeItem,
  OsintFlightItem,
  OsintOverlayRenderData,
  OsintSelectedFeature,
} from "../domain/types.ts";
import { PLACES_GLOW_LAYER_ID } from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export const OSINT_SOLAR_SOURCE_ID = "osint-solar-source";
export const OSINT_SOLAR_FILL_LAYER_ID = "osint-solar-night-fill";
export const OSINT_SOLAR_GLOW_LAYER_ID = "osint-solar-terminator-glow";
export const OSINT_SOLAR_LINE_LAYER_ID = "osint-solar-terminator-line";

export const OSINT_CABLES_SOURCE_ID = "osint-cables-source";
export const OSINT_CABLES_GLOW_LAYER_ID = "osint-cables-glow";
export const OSINT_CABLES_LINE_LAYER_ID = "osint-cables-line";

export const OSINT_LANDINGS_SOURCE_ID = "osint-landings-source";
export const OSINT_LANDINGS_CIRCLE_LAYER_ID = "osint-landings-circle";

export const OSINT_EARTHQUAKES_SOURCE_ID = "osint-earthquakes-source";
export const OSINT_EARTHQUAKES_GLOW_LAYER_ID = "osint-earthquakes-glow";
export const OSINT_EARTHQUAKES_CIRCLE_LAYER_ID = "osint-earthquakes-circle";

export const OSINT_FLIGHTS_SOURCE_ID = "osint-flights-source";
export const OSINT_FLIGHTS_SYMBOL_LAYER_ID = "osint-flights-symbol";
export const OSINT_AIRCRAFT_ICON_ID = "osint-aircraft-icon";

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const EMPTY_OSINT_DATA: OsintOverlayRenderData = {
  enabled: {
    solar_terminator: false,
    earthquakes: false,
    submarine_cables: false,
    live_flights: false,
  },
  solarTerminator: null,
  earthquakes: [],
  submarineCablesGeoJson: null,
  landingPointsGeoJson: null,
  flights: [],
};

/**
 * Layer 3 Specialized Map Tool:
 * Renders all 4 Live OSINT overlays (Solar Terminator, TeleGeography Submarine Cables
 * & Landing Stations, USGS Real-Time Earthquakes, OpenSky Live Flights) in completely
 * isolated `osint-*` MapLibre sources/layers so workspace datasets remain untouched.
 * Only MapEngineCoordinator is permitted to invoke this tool.
 */
export class OsintLayerRenderer {
  private readonly surface: MapSurface;
  private latestData: OsintOverlayRenderData = EMPTY_OSINT_DATA;
  private earthquakeIndex = new Map<string, OsintEarthquakeItem>();
  private flightIndex = new Map<string, OsintFlightItem>();
  private featureSelectHandler:
    | ((feature: OsintSelectedFeature) => void)
    | null = null;
  private listenersAttached = false;

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public bindFeatureSelectHandler(
    handler: (feature: OsintSelectedFeature) => void,
  ): void {
    this.featureSelectHandler = handler;
  }

  public initializeLayers(): void {
    this.listenersAttached = false;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.ensureAircraftIcon(map);
    this.ensureSourcesAndLayers(map);
    this.attachListeners(map);
    this.pushDataAndVisibility(map, this.latestData);
  }

  public updateData(data: OsintOverlayRenderData): void {
    this.latestData = data;
    this.earthquakeIndex = new Map(data.earthquakes.map((item) => [item.id, item]));
    this.flightIndex = new Map(data.flights.map((item) => [item.icao24, item]));

    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.ensureAircraftIcon(map);
    this.ensureSourcesAndLayers(map);
    this.attachListeners(map);
    this.pushDataAndVisibility(map, data);
  }

  public detach(): void {
    this.listenersAttached = false;
  }

  private ensureAircraftIcon(map: MapLibreMap): void {
    if (
      typeof map.hasImage === "function" &&
      map.hasImage(OSINT_AIRCRAFT_ICON_ID)
    ) {
      return;
    }
    if (typeof document === "undefined") {
      return;
    }

    const size = 32;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    // Minimal crisp aircraft chevron pointing North (0 deg), rotated via icon-rotate
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.fillStyle = "#fde047";
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(9, 10);
    ctx.lineTo(0, 5);
    ctx.lineTo(-9, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    const imageData = ctx.getImageData(0, 0, size, size);
    map.addImage(
      OSINT_AIRCRAFT_ICON_ID,
      {
        width: size,
        height: size,
        data: new Uint8Array(imageData.data.buffer),
      },
      { pixelRatio: 2 },
    );
  }

  private ensureSourcesAndLayers(map: MapLibreMap): void {
    const beforePlacesId = map.getLayer(PLACES_GLOW_LAYER_ID)
      ? PLACES_GLOW_LAYER_ID
      : undefined;

    // 1. Solar Day/Night Terminator
    if (!map.getSource(OSINT_SOLAR_SOURCE_ID)) {
      map.addSource(OSINT_SOLAR_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }
    if (!map.getLayer(OSINT_SOLAR_FILL_LAYER_ID)) {
      map.addLayer(
        {
          id: OSINT_SOLAR_FILL_LAYER_ID,
          type: "fill",
          source: OSINT_SOLAR_SOURCE_ID,
          filter: ["==", ["get", "kind"], "night_shadow"],
          layout: { visibility: "none" },
          paint: {
            "fill-color": "#020617",
            "fill-opacity": 0.42,
          },
        },
        beforePlacesId,
      );
    }
    if (!map.getLayer(OSINT_SOLAR_GLOW_LAYER_ID)) {
      map.addLayer(
        {
          id: OSINT_SOLAR_GLOW_LAYER_ID,
          type: "line",
          source: OSINT_SOLAR_SOURCE_ID,
          filter: ["==", ["get", "kind"], "terminator_line"],
          layout: { visibility: "none" },
          paint: {
            "line-color": "#f59e0b",
            "line-width": 6,
            "line-blur": 4,
            "line-opacity": 0.35,
          },
        },
        beforePlacesId,
      );
    }
    if (!map.getLayer(OSINT_SOLAR_LINE_LAYER_ID)) {
      map.addLayer(
        {
          id: OSINT_SOLAR_LINE_LAYER_ID,
          type: "line",
          source: OSINT_SOLAR_SOURCE_ID,
          filter: ["==", ["get", "kind"], "terminator_line"],
          layout: { visibility: "none" },
          paint: {
            "line-color": "#fcd34d",
            "line-width": 1.4,
            "line-opacity": 0.78,
          },
        },
        beforePlacesId,
      );
    }

    // 2. TeleGeography Submarine Cables & Landing Stations
    if (!map.getSource(OSINT_CABLES_SOURCE_ID)) {
      map.addSource(OSINT_CABLES_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }
    if (!map.getLayer(OSINT_CABLES_GLOW_LAYER_ID)) {
      map.addLayer(
        {
          id: OSINT_CABLES_GLOW_LAYER_ID,
          type: "line",
          source: OSINT_CABLES_SOURCE_ID,
          layout: { visibility: "none" },
          paint: {
            "line-color": "#06b6d4",
            "line-width": 4.5,
            "line-blur": 3,
            "line-opacity": 0.25,
          },
        },
        beforePlacesId,
      );
    }
    if (!map.getLayer(OSINT_CABLES_LINE_LAYER_ID)) {
      map.addLayer(
        {
          id: OSINT_CABLES_LINE_LAYER_ID,
          type: "line",
          source: OSINT_CABLES_SOURCE_ID,
          layout: { visibility: "none" },
          paint: {
            "line-color": ["coalesce", ["get", "color"], "#22d3ee"],
            "line-width": [
              "interpolate",
              ["linear"],
              ["zoom"],
              1,
              1.0,
              6,
              1.6,
              12,
              2.4,
            ],
            "line-opacity": 0.84,
          },
        },
        beforePlacesId,
      );
    }

    if (!map.getSource(OSINT_LANDINGS_SOURCE_ID)) {
      map.addSource(OSINT_LANDINGS_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }
    if (!map.getLayer(OSINT_LANDINGS_CIRCLE_LAYER_ID)) {
      map.addLayer(
        {
          id: OSINT_LANDINGS_CIRCLE_LAYER_ID,
          type: "circle",
          source: OSINT_LANDINGS_SOURCE_ID,
          layout: { visibility: "none" },
          paint: {
            "circle-radius": [
              "interpolate",
              ["linear"],
              ["zoom"],
              1,
              2.2,
              6,
              4.0,
              12,
              6.0,
            ],
            "circle-color": "#67e8f9",
            "circle-stroke-color": "#0f172a",
            "circle-stroke-width": 1,
            "circle-opacity": 0.9,
          },
        },
        beforePlacesId,
      );
    }

    // 3. USGS Real-Time Earthquakes
    if (!map.getSource(OSINT_EARTHQUAKES_SOURCE_ID)) {
      map.addSource(OSINT_EARTHQUAKES_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }
    if (!map.getLayer(OSINT_EARTHQUAKES_GLOW_LAYER_ID)) {
      map.addLayer({
        id: OSINT_EARTHQUAKES_GLOW_LAYER_ID,
        type: "circle",
        source: OSINT_EARTHQUAKES_SOURCE_ID,
        layout: { visibility: "none" },
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["get", "magnitude"],
            2.0,
            9,
            4.5,
            15,
            6.0,
            24,
            8.0,
            36,
          ],
          "circle-color": [
            "interpolate",
            ["linear"],
            ["get", "magnitude"],
            2.5,
            "#22c55e",
            4.5,
            "#f59e0b",
            6.0,
            "#f97316",
            7.0,
            "#ef4444",
          ],
          "circle-opacity": 0.28,
          "circle-blur": 0.65,
        },
      });
    }
    if (!map.getLayer(OSINT_EARTHQUAKES_CIRCLE_LAYER_ID)) {
      map.addLayer({
        id: OSINT_EARTHQUAKES_CIRCLE_LAYER_ID,
        type: "circle",
        source: OSINT_EARTHQUAKES_SOURCE_ID,
        layout: { visibility: "none" },
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["get", "magnitude"],
            2.0,
            4,
            4.5,
            6.5,
            6.0,
            10.5,
            8.0,
            16,
          ],
          "circle-color": [
            "interpolate",
            ["linear"],
            ["get", "magnitude"],
            2.5,
            "#22c55e",
            4.5,
            "#f59e0b",
            6.0,
            "#f97316",
            7.0,
            "#ef4444",
          ],
          "circle-stroke-color": "#020617",
          "circle-stroke-width": 1.5,
        },
      });
    }

    // 4. OpenSky Regional Live Flights
    if (!map.getSource(OSINT_FLIGHTS_SOURCE_ID)) {
      map.addSource(OSINT_FLIGHTS_SOURCE_ID, {
        type: "geojson",
        data: EMPTY_FC,
      });
    }
    if (!map.getLayer(OSINT_FLIGHTS_SYMBOL_LAYER_ID)) {
      map.addLayer({
        id: OSINT_FLIGHTS_SYMBOL_LAYER_ID,
        type: "symbol",
        source: OSINT_FLIGHTS_SOURCE_ID,
        layout: {
          visibility: "none",
          "icon-image": OSINT_AIRCRAFT_ICON_ID,
          "icon-size": 0.85,
          "icon-rotate": ["get", "heading"],
          "icon-rotation-alignment": "map",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
      });
    }
  }

  private pushDataAndVisibility(
    map: MapLibreMap,
    data: OsintOverlayRenderData,
  ): void {
    // Solar terminator
    const solarVis = data.enabled.solar_terminator ? "visible" : "none";
    this.setLayerVis(map, OSINT_SOLAR_FILL_LAYER_ID, solarVis);
    this.setLayerVis(map, OSINT_SOLAR_GLOW_LAYER_ID, solarVis);
    this.setLayerVis(map, OSINT_SOLAR_LINE_LAYER_ID, solarVis);

    const solarSource = map.getSource(OSINT_SOLAR_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (solarSource) {
      const solarFc: GeoJSON.FeatureCollection =
        data.enabled.solar_terminator && data.solarTerminator
          ? {
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  geometry: {
                    type: "Polygon",
                    coordinates: data.solarTerminator.nightPolygon
                      .coordinates as unknown as GeoJSON.Position[][],
                  },
                  properties: { kind: "night_shadow" },
                },
                {
                  type: "Feature",
                  geometry: {
                    type: "LineString",
                    coordinates: data.solarTerminator.terminatorLine
                      .coordinates as unknown as GeoJSON.Position[],
                  },
                  properties: { kind: "terminator_line" },
                },
              ],
            }
          : EMPTY_FC;
      solarSource.setData(solarFc);
    }

    // Submarine cables & landing points
    const cablesVis = data.enabled.submarine_cables ? "visible" : "none";
    this.setLayerVis(map, OSINT_CABLES_GLOW_LAYER_ID, cablesVis);
    this.setLayerVis(map, OSINT_CABLES_LINE_LAYER_ID, cablesVis);
    this.setLayerVis(map, OSINT_LANDINGS_CIRCLE_LAYER_ID, cablesVis);

    const cablesSource = map.getSource(OSINT_CABLES_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (cablesSource) {
      cablesSource.setData(
        (data.enabled.submarine_cables && data.submarineCablesGeoJson
          ? data.submarineCablesGeoJson
          : EMPTY_FC) as GeoJSON.GeoJSON,
      );
    }
    const landingsSource = map.getSource(OSINT_LANDINGS_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (landingsSource) {
      landingsSource.setData(
        (data.enabled.submarine_cables && data.landingPointsGeoJson
          ? data.landingPointsGeoJson
          : EMPTY_FC) as GeoJSON.GeoJSON,
      );
    }

    // Earthquakes
    const eqVis = data.enabled.earthquakes ? "visible" : "none";
    this.setLayerVis(map, OSINT_EARTHQUAKES_GLOW_LAYER_ID, eqVis);
    this.setLayerVis(map, OSINT_EARTHQUAKES_CIRCLE_LAYER_ID, eqVis);

    const eqSource = map.getSource(OSINT_EARTHQUAKES_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (eqSource) {
      const eqFc: GeoJSON.FeatureCollection = data.enabled.earthquakes
        ? {
            type: "FeatureCollection",
            features: data.earthquakes.map((item) => ({
              type: "Feature",
              id: item.id,
              geometry: {
                type: "Point",
                coordinates: [...item.coordinates],
              },
              properties: {
                id: item.id,
                magnitude: item.magnitude,
                place: item.place,
              },
            })),
          }
        : EMPTY_FC;
      eqSource.setData(eqFc);
    }

    // Live Flights
    const flightsVis = data.enabled.live_flights ? "visible" : "none";
    this.setLayerVis(map, OSINT_FLIGHTS_SYMBOL_LAYER_ID, flightsVis);

    const flightsSource = map.getSource(OSINT_FLIGHTS_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (flightsSource) {
      const flightsFc: GeoJSON.FeatureCollection = data.enabled.live_flights
        ? {
            type: "FeatureCollection",
            features: data.flights.map((item) => ({
              type: "Feature",
              id: item.icao24,
              geometry: {
                type: "Point",
                coordinates: [...item.coordinates],
              },
              properties: {
                icao24: item.icao24,
                callsign: item.callsign,
                heading: item.trueTrackDeg,
              },
            })),
          }
        : EMPTY_FC;
      flightsSource.setData(flightsFc);
    }
  }

  private setLayerVis(
    map: MapLibreMap,
    layerId: string,
    visibility: "visible" | "none",
  ): void {
    if (map.getLayer(layerId)) {
      map.setLayoutProperty(layerId, "visibility", visibility);
    }
  }

  private attachListeners(map: MapLibreMap): void {
    if (this.listenersAttached) {
      return;
    }
    this.listenersAttached = true;

    const interactiveLayers = [
      OSINT_EARTHQUAKES_CIRCLE_LAYER_ID,
      OSINT_FLIGHTS_SYMBOL_LAYER_ID,
      OSINT_LANDINGS_CIRCLE_LAYER_ID,
      OSINT_CABLES_LINE_LAYER_ID,
    ];

    for (const layerId of interactiveLayers) {
      map.on("mouseenter", layerId, () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", layerId, () => {
        map.getCanvas().style.cursor = "";
      });
    }

    map.on("click", OSINT_EARTHQUAKES_CIRCLE_LAYER_ID, (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const eqId = String(feature?.properties?.id ?? "");
      const eq = this.earthquakeIndex.get(eqId);
      if (eq && this.featureSelectHandler) {
        this.featureSelectHandler({ kind: "earthquake", data: eq });
      }
    });

    map.on("click", OSINT_FLIGHTS_SYMBOL_LAYER_ID, (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const icao = String(feature?.properties?.icao24 ?? "");
      const flight = this.flightIndex.get(icao);
      if (flight && this.featureSelectHandler) {
        this.featureSelectHandler({ kind: "flight", data: flight });
      }
    });

    map.on("click", OSINT_LANDINGS_CIRCLE_LAYER_ID, (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const props = feature?.properties ?? {};
      const name = String(props.name ?? "Landing Station");
      const id = String(props.id ?? name);
      if (this.featureSelectHandler) {
        this.featureSelectHandler({
          kind: "landing_point",
          data: {
            id,
            name,
            coordinates: [
              Number(event.lngLat.lng.toFixed(4)),
              Number(event.lngLat.lat.toFixed(4)),
            ],
          },
        });
      }
    });

    map.on("click", OSINT_CABLES_LINE_LAYER_ID, (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const props = feature?.properties ?? {};
      const name = String(props.name ?? "Submarine Cable");
      const id = String(props.id ?? name);
      const color = typeof props.color === "string" ? props.color : undefined;
      if (this.featureSelectHandler) {
        this.featureSelectHandler({
          kind: "cable",
          data: { id, name, ...(color ? { color } : {}) },
        });
      }
    });
  }
}
