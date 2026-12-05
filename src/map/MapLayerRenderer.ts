import type {
  GeoJSONSource,
  MapLayerMouseEvent,
  Map as MapLibreMap,
} from "maplibre-gl";
import type { PlacesFeatureCollection } from "../domain/place-schema.ts";
import {
  EMPTY_TRACK_COLLECTION,
  type WorkspaceTrackCollection,
} from "../domain/track-schema.ts";
import type { SelectedTrackInfo } from "../domain/types.ts";
import {
  DEFAULT_TRAVEL_COLOR_SCHEME,
  type WorkspaceColorScheme,
} from "../domain/workspace-schema.ts";
import type { MapLayerPlugin } from "./layer-registry.ts";
import {
  PLACE_COLORS,
  PLACES_CIRCLE_LAYER_ID,
  PLACES_GLOW_LAYER_ID,
  PLACES_LABEL_LAYER_ID,
  PLACES_SELECTED_RING_LAYER_ID,
  PLACES_SOURCE_ID,
  WORKSPACE_TRACKS_GLOW_LAYER_ID,
  WORKSPACE_TRACKS_LAYER_ID,
  WORKSPACE_TRACKS_SOURCE_ID,
  resolveBasemapTextFont,
} from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

/**
 * Layer 3 Specialized Tool:
 * Manages GeoJSON sources, visual marker layers, selection highlights,
 * place click events, and extensible MapLayerPlugin hooks.
 * Only MapEngineCoordinator is permitted to invoke this tool.
 */
export class MapLayerRenderer {
  private readonly surface: MapSurface;
  private readonly plugins = new Map<string, MapLayerPlugin>();
  private latestCollection: PlacesFeatureCollection = {
    type: "FeatureCollection",
    features: [],
  };
  private latestTracks: WorkspaceTrackCollection = EMPTY_TRACK_COLLECTION;
  private selectedPlaceId: string | null = null;
  private pinsVisible = true;
  private tracksVisible = true;
  private pinOpacity = 1;
  private colorScheme: WorkspaceColorScheme = DEFAULT_TRAVEL_COLOR_SCHEME;
  private placeClickHandler: ((placeId: string) => void) | null = null;
  private trackClickHandler: ((track: SelectedTrackInfo) => void) | null = null;
  private boundClickListener: ((event: MapLayerMouseEvent) => void) | null = null;
  private boundMouseEnterListener: (() => void) | null = null;
  private boundMouseLeaveListener: (() => void) | null = null;
  private boundTrackClickListener: ((event: MapLayerMouseEvent) => void) | null =
    null;
  private boundTrackMouseEnterListener: (() => void) | null = null;
  private boundTrackMouseLeaveListener: (() => void) | null = null;

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public initializeLayers(initialData: PlacesFeatureCollection): void {
    this.latestCollection = initialData;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (!map.getSource(WORKSPACE_TRACKS_SOURCE_ID)) {
      map.addSource(WORKSPACE_TRACKS_SOURCE_ID, {
        type: "geojson",
        lineMetrics: true,
        data: this.latestTracks,
      });
    } else {
      this.setTracksGeoJsonData(map, this.latestTracks);
    }

    if (!map.getLayer(WORKSPACE_TRACKS_GLOW_LAYER_ID)) {
      map.addLayer({
        id: WORKSPACE_TRACKS_GLOW_LAYER_ID,
        type: "line",
        source: WORKSPACE_TRACKS_SOURCE_ID,
        layout: {
          "line-cap": "round",
          "line-join": "round",
          visibility: this.tracksVisible ? "visible" : "none",
        },
        paint: {
          "line-color": "#38bdf8",
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            2,
            6,
            10,
            10,
            15,
            14,
          ],
          "line-opacity": 0.28,
          "line-blur": 4,
        },
      });
    }

    if (!map.getLayer(WORKSPACE_TRACKS_LAYER_ID)) {
      map.addLayer({
        id: WORKSPACE_TRACKS_LAYER_ID,
        type: "line",
        source: WORKSPACE_TRACKS_SOURCE_ID,
        layout: {
          "line-cap": "round",
          "line-join": "round",
          visibility: this.tracksVisible ? "visible" : "none",
        },
        paint: {
          "line-color": "#22d3ee",
          "line-gradient": [
            "interpolate",
            ["linear"],
            ["line-progress"],
            0,
            "#34d399",
            0.5,
            "#22d3ee",
            1,
            "#f59e0b",
          ],
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            2,
            2.2,
            10,
            3.6,
            15,
            5,
          ],
          "line-opacity": 0.95,
        },
      });
    }

    if (!map.getSource(PLACES_SOURCE_ID)) {
      map.addSource(PLACES_SOURCE_ID, {
        type: "geojson",
        data: this.latestCollection,
      });
    } else {
      this.setGeoJsonData(map, this.latestCollection);
    }

    if (!map.getLayer(PLACES_GLOW_LAYER_ID)) {
      map.addLayer({
        id: PLACES_GLOW_LAYER_ID,
        type: "circle",
        source: PLACES_SOURCE_ID,
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            1,
            10,
            6,
            15,
            12,
            20,
          ],
          "circle-color": [
            "match",
            ["get", "status"],
            "visited",
            PLACE_COLORS.visited,
            "wishlist",
            PLACE_COLORS.wishlist,
            PLACE_COLORS.visited,
          ],
          "circle-opacity": 0.22,
          "circle-blur": 0.7,
        },
      });
    }

    if (!map.getLayer(PLACES_SELECTED_RING_LAYER_ID)) {
      map.addLayer({
        id: PLACES_SELECTED_RING_LAYER_ID,
        type: "circle",
        source: PLACES_SOURCE_ID,
        filter: ["==", ["get", "id"], this.selectedPlaceId ?? ""],
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            1,
            11,
            6,
            15,
            12,
            18,
          ],
          "circle-color": "rgba(56, 189, 248, 0.12)",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": PLACE_COLORS.selectedRing,
        },
      });
    }

    if (!map.getLayer(PLACES_CIRCLE_LAYER_ID)) {
      map.addLayer({
        id: PLACES_CIRCLE_LAYER_ID,
        type: "circle",
        source: PLACES_SOURCE_ID,
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            1,
            5,
            6,
            7,
            12,
            9,
          ],
          "circle-color": [
            "match",
            ["get", "status"],
            "visited",
            PLACE_COLORS.visited,
            "wishlist",
            PLACE_COLORS.wishlist,
            PLACE_COLORS.visited,
          ],
          "circle-stroke-width": 2,
          "circle-stroke-color": PLACE_COLORS.stroke,
        },
      });
    }

    if (!map.getLayer(PLACES_LABEL_LAYER_ID)) {
      map.addLayer({
        id: PLACES_LABEL_LAYER_ID,
        type: "symbol",
        source: PLACES_SOURCE_ID,
        minzoom: 4.2,
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": ["get", "title"],
          "text-size": 11,
          "text-offset": [0, 1.35],
          "text-anchor": "top",
          "text-max-width": 12,
        },
        paint: {
          "text-color": PLACE_COLORS.labelText,
          "text-halo-color": PLACE_COLORS.labelHalo,
          "text-halo-width": 1.5,
        },
      });
    }

    this.attachLayerListeners(map);
    this.applyPinVisibility(map);
    this.applyTracksVisibility(map);
    this.applyPinOpacity(map);
    this.applyColorScheme(map);

    for (const plugin of this.plugins.values()) {
      plugin.onStyleLoad(map, this.latestCollection);
    }
  }

  public setPinsVisible(visible: boolean): void {
    this.pinsVisible = visible;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }
    this.applyPinVisibility(map);
  }

  public setTracksVisible(visible: boolean): void {
    this.tracksVisible = visible;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }
    this.applyTracksVisibility(map);
  }

  public updateTracks(collection: WorkspaceTrackCollection): void {
    this.latestTracks = collection;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }
    this.setTracksGeoJsonData(map, collection);
  }

  public bindTrackClickHandler(handler: (track: SelectedTrackInfo) => void): void {
    this.trackClickHandler = handler;
  }

  public setPinOpacity(opacity: number): void {
    this.pinOpacity = Math.max(0, Math.min(1, opacity));
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }
    this.applyPinOpacity(map);
  }

  public getPinOpacity(): number {
    return this.pinOpacity;
  }

  public setColorScheme(colorScheme: WorkspaceColorScheme): void {
    this.colorScheme = colorScheme;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }
    this.applyColorScheme(map);
  }

  private applyPinOpacity(map: MapLibreMap): void {
    if (map.getLayer(PLACES_CIRCLE_LAYER_ID)) {
      map.setPaintProperty(
        PLACES_CIRCLE_LAYER_ID,
        "circle-opacity",
        this.pinOpacity,
      );
      map.setPaintProperty(
        PLACES_CIRCLE_LAYER_ID,
        "circle-stroke-opacity",
        this.pinOpacity,
      );
    }
    if (map.getLayer(PLACES_GLOW_LAYER_ID)) {
      map.setPaintProperty(
        PLACES_GLOW_LAYER_ID,
        "circle-opacity",
        Number((0.22 * this.pinOpacity).toFixed(3)),
      );
    }
  }

  private applyPinVisibility(map: MapLibreMap): void {
    const visibility = this.pinsVisible ? "visible" : "none";
    for (const layerId of [
      PLACES_GLOW_LAYER_ID,
      PLACES_SELECTED_RING_LAYER_ID,
      PLACES_CIRCLE_LAYER_ID,
      PLACES_LABEL_LAYER_ID,
    ]) {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, "visibility", visibility);
      }
    }
  }

  private applyTracksVisibility(map: MapLibreMap): void {
    const visibility = this.tracksVisible ? "visible" : "none";
    for (const layerId of [
      WORKSPACE_TRACKS_GLOW_LAYER_ID,
      WORKSPACE_TRACKS_LAYER_ID,
    ]) {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, "visibility", visibility);
      }
    }
  }

  private applyColorScheme(map: MapLibreMap): void {
    const colorExpression = [
      "match",
      ["get", "status"],
      "visited",
      this.colorScheme.primary,
      "wishlist",
      this.colorScheme.secondary,
      this.colorScheme.primary,
    ];

    if (map.getLayer(PLACES_GLOW_LAYER_ID)) {
      map.setPaintProperty(PLACES_GLOW_LAYER_ID, "circle-color", colorExpression);
    }
    if (map.getLayer(PLACES_CIRCLE_LAYER_ID)) {
      map.setPaintProperty(PLACES_CIRCLE_LAYER_ID, "circle-color", colorExpression);
    }
  }

  public updatePlaces(collection: PlacesFeatureCollection): void {
    this.latestCollection = collection;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.setGeoJsonData(map, collection);

    for (const plugin of this.plugins.values()) {
      plugin.onDataUpdate(map, collection);
    }
  }

  public setSelectedPlaceId(placeId: string | null): void {
    this.selectedPlaceId = placeId;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (map.getLayer(PLACES_SELECTED_RING_LAYER_ID)) {
      map.setFilter(PLACES_SELECTED_RING_LAYER_ID, [
        "==",
        ["get", "id"],
        placeId ?? "",
      ]);
    }
  }

  public registerPlugin(plugin: MapLayerPlugin): void {
    this.plugins.set(plugin.id, plugin);
    const map = this.surface.getMap();
    if (map && this.surface.isStyleReady()) {
      plugin.onStyleLoad(map, this.latestCollection);
    }
  }

  public bindPlaceClickHandler(handler: (placeId: string) => void): void {
    this.placeClickHandler = handler;
  }

  public detach(): void {
    const map = this.surface.getMap();
    if (map) {
      if (this.boundClickListener) {
        map.off("click", PLACES_CIRCLE_LAYER_ID, this.boundClickListener);
      }
      if (this.boundMouseEnterListener) {
        map.off("mouseenter", PLACES_CIRCLE_LAYER_ID, this.boundMouseEnterListener);
      }
      if (this.boundMouseLeaveListener) {
        map.off("mouseleave", PLACES_CIRCLE_LAYER_ID, this.boundMouseLeaveListener);
      }
      if (this.boundTrackClickListener) {
        map.off("click", WORKSPACE_TRACKS_LAYER_ID, this.boundTrackClickListener);
      }
      if (this.boundTrackMouseEnterListener) {
        map.off(
          "mouseenter",
          WORKSPACE_TRACKS_LAYER_ID,
          this.boundTrackMouseEnterListener,
        );
      }
      if (this.boundTrackMouseLeaveListener) {
        map.off(
          "mouseleave",
          WORKSPACE_TRACKS_LAYER_ID,
          this.boundTrackMouseLeaveListener,
        );
      }
      for (const plugin of this.plugins.values()) {
        plugin.onRemove?.(map);
      }
    }
    this.boundClickListener = null;
    this.boundMouseEnterListener = null;
    this.boundMouseLeaveListener = null;
    this.boundTrackClickListener = null;
    this.boundTrackMouseEnterListener = null;
    this.boundTrackMouseLeaveListener = null;
  }

  private setGeoJsonData(map: MapLibreMap, collection: PlacesFeatureCollection): void {
    const source = map.getSource(PLACES_SOURCE_ID) as GeoJSONSource | undefined;
    if (source && typeof source.setData === "function") {
      source.setData(collection);
    }
  }

  private setTracksGeoJsonData(
    map: MapLibreMap,
    collection: WorkspaceTrackCollection,
  ): void {
    const source = map.getSource(WORKSPACE_TRACKS_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (source && typeof source.setData === "function") {
      source.setData(collection as unknown as GeoJSON.FeatureCollection);
    }
  }

  private attachLayerListeners(map: MapLibreMap): void {
    if (this.boundClickListener) {
      map.off("click", PLACES_CIRCLE_LAYER_ID, this.boundClickListener);
    }
    if (this.boundMouseEnterListener) {
      map.off("mouseenter", PLACES_CIRCLE_LAYER_ID, this.boundMouseEnterListener);
    }
    if (this.boundMouseLeaveListener) {
      map.off("mouseleave", PLACES_CIRCLE_LAYER_ID, this.boundMouseLeaveListener);
    }
    if (this.boundTrackClickListener) {
      map.off("click", WORKSPACE_TRACKS_LAYER_ID, this.boundTrackClickListener);
    }
    if (this.boundTrackMouseEnterListener) {
      map.off(
        "mouseenter",
        WORKSPACE_TRACKS_LAYER_ID,
        this.boundTrackMouseEnterListener,
      );
    }
    if (this.boundTrackMouseLeaveListener) {
      map.off(
        "mouseleave",
        WORKSPACE_TRACKS_LAYER_ID,
        this.boundTrackMouseLeaveListener,
      );
    }

    this.boundClickListener = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const placeId = feature?.properties?.["id"];
      if (typeof placeId === "string" && this.placeClickHandler) {
        event.originalEvent.stopPropagation();
        this.placeClickHandler(placeId);
      }
    };

    this.boundMouseEnterListener = () => {
      map.getCanvas().style.cursor = "pointer";
    };

    this.boundMouseLeaveListener = () => {
      map.getCanvas().style.cursor = "";
    };

    this.boundTrackClickListener = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const props = feature?.properties;
      if (!props || !this.trackClickHandler) {
        return;
      }
      const id = String(props["id"] ?? "");
      const matched = this.latestTracks.features.find((t) => t.id === id);
      if (matched) {
        event.originalEvent.stopPropagation();
        this.trackClickHandler({
          id: matched.id,
          name: matched.properties.name,
          sourceFormat: matched.properties.sourceFormat,
          distanceKm: matched.properties.distanceKm,
          ...(matched.properties.elevationGainM !== undefined
            ? { elevationGainM: matched.properties.elevationGainM }
            : {}),
          pointCount: matched.properties.pointCount,
          ...(matched.properties.startedAt
            ? { startedAt: matched.properties.startedAt }
            : {}),
          description: matched.properties.description,
        });
      }
    };

    this.boundTrackMouseEnterListener = () => {
      map.getCanvas().style.cursor = "pointer";
    };

    this.boundTrackMouseLeaveListener = () => {
      map.getCanvas().style.cursor = "";
    };

    map.on("click", PLACES_CIRCLE_LAYER_ID, this.boundClickListener);
    map.on("mouseenter", PLACES_CIRCLE_LAYER_ID, this.boundMouseEnterListener);
    map.on("mouseleave", PLACES_CIRCLE_LAYER_ID, this.boundMouseLeaveListener);
    map.on("click", WORKSPACE_TRACKS_LAYER_ID, this.boundTrackClickListener);
    map.on(
      "mouseenter",
      WORKSPACE_TRACKS_LAYER_ID,
      this.boundTrackMouseEnterListener,
    );
    map.on(
      "mouseleave",
      WORKSPACE_TRACKS_LAYER_ID,
      this.boundTrackMouseLeaveListener,
    );
  }
}
