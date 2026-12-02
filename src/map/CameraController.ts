import type { MapMouseEvent } from "maplibre-gl";
import type { Coordinates, PlaceFeature } from "../domain/place-schema.ts";
import type {
  CameraTarget,
  LiveCameraState,
  MapRenderedFeatureHint,
  ProjectionMode,
  ViewportBounds,
} from "../domain/types.ts";
import {
  CHOROPLETH_FILL_LAYER_ID,
  CUSTOM_LAYER_ID_PREFIX,
  DEFAULT_PROJECTION_MODE,
  PLACES_CIRCLE_LAYER_ID,
  WORKSPACE_TRACKS_LAYER_ID,
} from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";
import {
  OSINT_CABLES_LINE_LAYER_ID,
  OSINT_EARTHQUAKES_CIRCLE_LAYER_ID,
  OSINT_FLIGHTS_SYMBOL_LAYER_ID,
} from "./OsintLayerRenderer.ts";
import { STORY_STOPS_CIRCLE_LAYER_ID } from "./StoryPathAnimator.ts";
import { WEBCAMS_CIRCLE_LAYER_ID } from "./WebcamLayerRenderer.ts";
import { NEARBY_PINS_CIRCLE_LAYER_ID } from "./NearbyRadarLayerRenderer.ts";

export const MAX_CAMERA_PITCH_DEG = 85;
export const RIGHT_DRAG_SUPPRESS_THRESHOLD_PX = 5;
export const COUNTRY_CLICK_MAX_ZOOM = 6.5;

export interface MapLocationInspectEvent {
  readonly coordinates: Coordinates;
  readonly renderedFeatures: readonly MapRenderedFeatureHint[];
  readonly currentZoom: number;
}

const INTERACTIVE_CUSTOM_LAYER_IDS: readonly string[] = [
  PLACES_CIRCLE_LAYER_ID,
  WORKSPACE_TRACKS_LAYER_ID,
  WEBCAMS_CIRCLE_LAYER_ID,
  NEARBY_PINS_CIRCLE_LAYER_ID,
  OSINT_CABLES_LINE_LAYER_ID,
  OSINT_EARTHQUAKES_CIRCLE_LAYER_ID,
  OSINT_FLIGHTS_SYMBOL_LAYER_ID,
  STORY_STOPS_CIRCLE_LAYER_ID,
];

function pickStringProperty(
  props: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const val = props[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

/**
 * Pure helper extracting normalized POI / building feature hints from MapLibre
 * `queryRenderedFeatures` results while ignoring custom Orbis overlay layers.
 */
export function extractRenderedFeatureHints(
  rawFeatures: readonly {
    readonly layer?: { readonly id?: string; readonly type?: string };
    readonly sourceLayer?: string;
    readonly properties?: Record<string, unknown> | null;
  }[],
): MapRenderedFeatureHint[] {
  const hints: MapRenderedFeatureHint[] = [];
  const seenKeys = new Set<string>();

  for (const feature of rawFeatures) {
    const layerId = feature.layer?.id ?? "";
    if (
      !layerId ||
      layerId.startsWith(CUSTOM_LAYER_ID_PREFIX) ||
      layerId.startsWith("spatial-") ||
      layerId.startsWith("workspace-tracks")
    ) {
      continue;
    }

    const props = feature.properties ?? {};
    const sourceLayer =
      typeof feature.sourceLayer === "string"
        ? feature.sourceLayer.toLowerCase()
        : "";
    const lowerLayer = layerId.toLowerCase();

    const nameZh = pickStringProperty(props, [
      "name:zh-Hant",
      "name:zh-TW",
      "name:zh",
      "name_zh",
    ]);
    const nameEn = pickStringProperty(props, ["name:en", "name_en"]);
    const name = pickStringProperty(props, [
      "name",
      "name:latin",
      "name_int",
      "house_name",
    ]);
    const categoryClass = pickStringProperty(props, [
      "class",
      "category",
      "amenity",
      "shop",
      "tourism",
      "building",
    ]);
    const subclass = pickStringProperty(props, ["subclass", "type"]);

    const isPoi =
      sourceLayer.includes("poi") ||
      lowerLayer.includes("poi") ||
      Boolean(props["amenity"] || props["shop"] || props["tourism"]);
    const isBuilding =
      sourceLayer.includes("building") ||
      lowerLayer.includes("building") ||
      feature.layer?.type === "fill-extrusion";

    if (!name && !nameZh && !nameEn && !isBuilding && !isPoi) {
      continue;
    }

    const dedupeKey = `${nameZh ?? ""}|${name ?? ""}|${nameEn ?? ""}|${categoryClass ?? ""}|${isBuilding ? "b" : "p"}`;
    if (seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);

    hints.push({
      ...(name ? { name } : {}),
      ...(nameZh ? { nameZh } : {}),
      ...(nameEn ? { nameEn } : {}),
      layerId,
      ...(sourceLayer ? { sourceLayer } : {}),
      ...(categoryClass ? { categoryClass } : {}),
      ...(subclass ? { subclass } : {}),
      ...(isBuilding ? { isBuilding: true } : {}),
      ...(isPoi ? { isPoi: true } : {}),
    });
  }

  // Prioritize named POIs first, then named buildings, then unnamed building footprints
  return hints.sort((a, b) => {
    const score = (h: MapRenderedFeatureHint): number => {
      const hasName = Boolean(h.nameZh || h.name || h.nameEn);
      if (h.isPoi && hasName) return 4;
      if (hasName && h.isBuilding) return 3;
      if (hasName) return 2;
      if (h.isBuilding) return 1;
      return 0;
    };
    return score(b) - score(a);
  });
}

/**
 * Pure gesture classifier: returns true ONLY when the right-mouse press moved
 * strictly less than `thresholdPx` (5 px), ensuring right-drag 3D rotation never
 * triggers the sky-eye context menu.
 */
export function shouldOpenContextMenuAfterRightButton(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  thresholdPx = RIGHT_DRAG_SUPPRESS_THRESHOLD_PX,
): boolean {
  const distance = Math.hypot(endX - startX, endY - startY);
  return distance < thresholdPx;
}

export interface CameraOrientationSnapshot {
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
  readonly centerLat?: number;
}

export interface FitToFeaturesOptions {
  readonly padding?:
    | number
    | {
        readonly top: number;
        readonly bottom: number;
        readonly left: number;
        readonly right: number;
      };
  readonly maxZoom?: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly durationMs?: number;
}

/**
 * Layer 3 Specialized Tool:
 * Controls smooth camera flyTo transitions, 2D Mercator / 3D Globe projection switching,
 * viewport bounding-box reporting, and interactive map coordinate picking.
 * Only MapEngineCoordinator is permitted to invoke this tool.
 */
export class CameraController {
  private readonly surface: MapSurface;
  private projection: ProjectionMode = DEFAULT_PROJECTION_MODE;
  private pickModeEnabled = false;
  private spatialToolActive = false;
  private coordinatePickHandler: ((coordinates: Coordinates) => void) | null =
    null;
  private spatialToolClickHandler: ((coordinates: Coordinates) => void) | null =
    null;
  private mapLocationInspectHandler:
    | ((payload: MapLocationInspectEvent) => void)
    | null = null;
  private contextMenuHandler:
    | ((payload: {
        readonly coordinates: Coordinates;
        readonly screenX: number;
        readonly screenY: number;
      }) => void)
    | null = null;
  private viewportBoundsHandler: ((bounds: ViewportBounds) => void) | null =
    null;
  private orientationHandler:
    | ((orientation: CameraOrientationSnapshot) => void)
    | null = null;
  private boundMapClickListener: ((event: MapMouseEvent) => void) | null = null;
  private boundContextMenuListener: ((event: MapMouseEvent) => void) | null =
    null;
  private boundMoveEndListener: (() => void) | null = null;
  private boundMoveListener: (() => void) | null = null;
  private orientationRafId: number | null = null;

  // Gesture state for right-drag vs short-click disambiguation and Alt/Option+Left-drag 3D tilt
  private rightButtonDownPoint: { x: number; y: number } | null = null;
  private rightButtonMaxDragPx = 0;
  private altDragActive = false;
  private altDragLastPoint: { x: number; y: number } | null = null;
  private boundCanvasMouseDown: ((event: MouseEvent) => void) | null = null;
  private boundWindowMouseMove: ((event: MouseEvent) => void) | null = null;
  private boundWindowMouseUp: ((event: MouseEvent) => void) | null = null;

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public applyPendingState(): void {
    this.applyProjectionToMap(this.projection);
    this.applyCursorForPickMode();
    this.attachClickListener();
    this.attachContextMenuListener();
    this.attachGestureListeners();
    this.attachViewportListener();
    this.emitCurrentViewportBounds();
    this.emitOrientationNow();
  }

  public flyTo(target: CameraTarget): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }

    map.flyTo({
      center: target.center,
      zoom: target.zoom,
      pitch: target.pitch ?? 0,
      bearing: target.bearing ?? 0,
      duration: target.durationMs ?? 1200,
      essential: true,
    });
  }

  public setPitch(pitch: number, durationMs = 700): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }
    map.easeTo({
      pitch: Math.max(0, Math.min(MAX_CAMERA_PITCH_DEG, pitch)),
      duration: durationMs,
      essential: true,
    });
  }

  public easeToZoomAndPitch(
    zoom: number,
    pitch: number,
    durationMs = 950,
  ): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }
    map.easeTo({
      zoom: Math.max(0, Math.min(20, zoom)),
      pitch: Math.max(0, Math.min(MAX_CAMERA_PITCH_DEG, pitch)),
      duration: durationMs,
      essential: true,
    });
  }

  public resetNorth(durationMs = 550): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }
    map.easeTo({
      bearing: 0,
      duration: durationMs,
      essential: true,
    });
  }

  public zoomIn(durationMs = 260): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }
    map.zoomIn({ duration: durationMs });
  }

  public zoomOut(durationMs = 260): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }
    map.zoomOut({ duration: durationMs });
  }

  public getZoom(): number | null {
    const map = this.surface.getMap();
    if (!map) {
      return null;
    }
    try {
      const zoom = map.getZoom();
      return Number.isFinite(zoom) ? zoom : null;
    } catch {
      return null;
    }
  }

  public getPitch(): number | null {
    const map = this.surface.getMap();
    if (!map) {
      return null;
    }
    try {
      const pitch = map.getPitch();
      return Number.isFinite(pitch) ? pitch : null;
    } catch {
      return null;
    }
  }

  /**
   * Captures the live MapLibre camera coordinates, zoom, tilt, bearing, and projection
   * for saving Camera Bookmarks.
   */
  public getLiveCameraState(): LiveCameraState {
    const map = this.surface.getMap();
    if (!map) {
      return {
        lng: 25,
        lat: 20,
        zoom: 1.8,
        pitch: 0,
        bearing: 0,
        projection: this.projection,
      };
    }
    try {
      const center = map.getCenter();
      return {
        lng: Number(center.lng.toFixed(5)),
        lat: Number(center.lat.toFixed(5)),
        zoom: Number(map.getZoom().toFixed(2)),
        pitch: Number(Math.max(0, Math.min(85, map.getPitch())).toFixed(1)),
        bearing: Number(map.getBearing().toFixed(1)),
        projection: this.projection,
      };
    } catch {
      return {
        lng: 25,
        lat: 20,
        zoom: 1.8,
        pitch: 0,
        bearing: 0,
        projection: this.projection,
      };
    }
  }

  public hasVisibleFeaturesInViewport(
    features: readonly PlaceFeature[],
  ): boolean {
    if (features.length === 0) {
      return false;
    }
    const bounds = this.getCurrentViewportBounds();
    if (!bounds) {
      return true;
    }

    return features.some((feature) => {
      const [lng, lat] = feature.geometry.coordinates;
      const inLat = lat >= bounds.south && lat <= bounds.north;
      const inLng =
        bounds.west <= bounds.east
          ? lng >= bounds.west && lng <= bounds.east
          : lng >= bounds.west || lng <= bounds.east;
      return inLat && inLng;
    });
  }

  /**
   * Computes a bounding box for the given features and smoothly frames them
   * using MapLibre `fitBounds` (or `flyTo` for single-point / global-spanning datasets).
   */
  public fitToFeatures(
    features: readonly PlaceFeature[],
    options: FitToFeaturesOptions = {},
  ): boolean {
    if (features.length === 0) {
      return false;
    }
    return this.fitToCoordinates(
      features.map((feature) => feature.geometry.coordinates),
      options,
    );
  }

  /**
   * Computes a bounding box for an arbitrary array of [lng, lat] coordinates
   * (such as GPX/KML tracks plus place markers) and smoothly frames the route.
   */
  public fitToCoordinates(
    coordinates: readonly Coordinates[],
    options: FitToFeaturesOptions = {},
  ): boolean {
    const map = this.surface.getMap();
    if (!map || coordinates.length === 0) {
      return false;
    }

    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    for (const [lng, lat] of coordinates) {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        continue;
      }
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }

    if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) {
      return false;
    }

    const duration = options.durationMs ?? 1200;
    const bearing = options.bearing ?? 0;
    const maxZoom = options.maxZoom ?? 10;
    const lngSpan = maxLng - minLng;
    const latSpan = maxLat - minLat;

    // Single point or overlapping points: fly directly to the coordinate.
    if (lngSpan < 0.0005 && latSpan < 0.0005) {
      map.flyTo({
        center: [minLng, minLat],
        zoom: Math.min(maxZoom, 10),
        pitch: options.pitch ?? 0,
        bearing,
        duration,
        essential: true,
      });
      return true;
    }

    // Global-spanning datasets (e.g., Asia + Europe + Americas + Oceania):
    // frame cleanly at world scale instead of wrapping awkwardly across the antimeridian.
    if (lngSpan > 180) {
      const centerLat = Math.max(-35, Math.min(45, (minLat + maxLat) / 2));
      map.flyTo({
        center: [25, centerLat],
        zoom: Math.min(maxZoom, 2.0),
        pitch: options.pitch ?? 0,
        bearing,
        duration,
        essential: true,
      });
      return true;
    }

    const resolvedPadding = this.resolveSafeFitPadding(options.padding);
    map.fitBounds(
      [
        [minLng, minLat],
        [maxLng, maxLat],
      ],
      {
        padding: resolvedPadding,
        maxZoom,
        ...(options.pitch !== undefined ? { pitch: options.pitch } : {}),
        bearing,
        duration,
        essential: true,
      },
    );
    return true;
  }

  /**
   * Smoothly frames an explicit `[west, south, east, north]` geographic bounding
   * box (used for Adaptive FlyTo on cities and countries returned by geocoders).
   */
  public fitToBounds(
    bbox: readonly [number, number, number, number],
    options: FitToFeaturesOptions = {},
  ): boolean {
    const [west, south, east, north] = bbox;
    if (
      !Number.isFinite(west) ||
      !Number.isFinite(south) ||
      !Number.isFinite(east) ||
      !Number.isFinite(north)
    ) {
      return false;
    }
    return this.fitToCoordinates(
      [
        [west, south],
        [east, north],
      ],
      options,
    );
  }

  private resolveSafeFitPadding(
    requested?: FitToFeaturesOptions["padding"],
  ): { top: number; bottom: number; left: number; right: number } {
    const base =
      typeof requested === "number"
        ? { top: requested, bottom: requested, left: requested, right: requested }
        : requested
          ? {
              top: requested.top,
              bottom: requested.bottom,
              left: requested.left,
              right: requested.right,
            }
          : { top: 110, bottom: 96, left: 120, right: 120 };

    const container = this.surface.getMap()?.getContainer?.();
    if (!container) {
      return base;
    }

    const width = container.clientWidth || 1280;
    const height = container.clientHeight || 720;
    const maxHorizontalSum = Math.max(40, Math.floor(width * 0.45));
    const maxVerticalSum = Math.max(40, Math.floor(height * 0.4));

    let { left, right, top, bottom } = base;
    if (left + right > maxHorizontalSum) {
      const scale = maxHorizontalSum / (left + right);
      left = Math.floor(left * scale);
      right = Math.floor(right * scale);
    }
    if (top + bottom > maxVerticalSum) {
      const scale = maxVerticalSum / (top + bottom);
      top = Math.floor(top * scale);
      bottom = Math.floor(bottom * scale);
    }

    return { top, bottom, left, right };
  }

  public setProjection(mode: ProjectionMode): void {
    this.projection = mode;
    this.applyProjectionToMap(mode);
  }

  public getProjection(): ProjectionMode {
    return this.projection;
  }

  public setPickCoordinateMode(enabled: boolean): void {
    this.pickModeEnabled = enabled;
    this.applyCursorForPickMode();
  }

  public setSpatialToolActive(active: boolean): void {
    this.spatialToolActive = active;
    this.applyCursorForPickMode();
  }

  public bindCoordinatePickHandler(
    handler: (coordinates: Coordinates) => void,
  ): void {
    this.coordinatePickHandler = handler;
  }

  public bindSpatialToolClickHandler(
    handler: (coordinates: Coordinates) => void,
  ): void {
    this.spatialToolClickHandler = handler;
  }

  public bindMapLocationInspectHandler(
    handler: (payload: MapLocationInspectEvent) => void,
  ): void {
    this.mapLocationInspectHandler = handler;
  }

  public bindContextMenuHandler(
    handler: (payload: {
      readonly coordinates: Coordinates;
      readonly screenX: number;
      readonly screenY: number;
    }) => void,
  ): void {
    this.contextMenuHandler = handler;
  }

  public bindViewportBoundsHandler(
    handler: (bounds: ViewportBounds) => void,
  ): void {
    this.viewportBoundsHandler = handler;
  }

  public bindCameraOrientationHandler(
    handler: (orientation: CameraOrientationSnapshot) => void,
  ): void {
    this.orientationHandler = handler;
  }

  public getCurrentViewportBounds(): ViewportBounds | null {
    const map = this.surface.getMap();
    if (!map) {
      return null;
    }
    try {
      const bounds = map.getBounds();
      return {
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      };
    } catch {
      return null;
    }
  }

  public detach(): void {
    const map = this.surface.getMap();
    if (map) {
      if (this.boundMapClickListener) {
        map.off("click", this.boundMapClickListener);
      }
      if (this.boundContextMenuListener) {
        map.off("contextmenu", this.boundContextMenuListener);
      }
      if (this.boundMoveEndListener) {
        map.off("moveend", this.boundMoveEndListener);
      }
      if (this.boundMoveListener) {
        map.off("move", this.boundMoveListener);
      }
      const canvas = map.getCanvas?.();
      if (canvas && this.boundCanvasMouseDown) {
        canvas.removeEventListener("mousedown", this.boundCanvasMouseDown);
      }
    }
    if (typeof window !== "undefined") {
      if (this.boundWindowMouseMove) {
        window.removeEventListener("mousemove", this.boundWindowMouseMove);
      }
      if (this.boundWindowMouseUp) {
        window.removeEventListener("mouseup", this.boundWindowMouseUp);
      }
      if (this.orientationRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this.orientationRafId);
      }
    }
    this.orientationRafId = null;
    this.rightButtonDownPoint = null;
    this.altDragActive = false;
    this.altDragLastPoint = null;
    this.boundCanvasMouseDown = null;
    this.boundWindowMouseMove = null;
    this.boundWindowMouseUp = null;
    this.boundMapClickListener = null;
    this.boundContextMenuListener = null;
    this.boundMoveEndListener = null;
    this.boundMoveListener = null;
  }

  private applyProjectionToMap(mode: ProjectionMode): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    try {
      map.setProjection({ type: mode });
    } catch (error) {
      console.warn(
        `Unable to switch MapLibre projection to "${mode}":`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private applyCursorForPickMode(): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }
    map.getCanvas().style.cursor =
      this.pickModeEnabled || this.spatialToolActive ? "crosshair" : "";
  }

  private attachClickListener(): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }

    if (this.boundMapClickListener) {
      map.off("click", this.boundMapClickListener);
    }

    this.boundMapClickListener = (event: MapMouseEvent) => {
      const wrapped =
        typeof event.lngLat.wrap === "function"
          ? event.lngLat.wrap()
          : event.lngLat;
      const lng = Number(wrapped.lng.toFixed(5));
      const lat = Number(wrapped.lat.toFixed(5));

      if (this.spatialToolActive && this.spatialToolClickHandler) {
        this.spatialToolClickHandler([lng, lat]);
        return;
      }

      if (this.pickModeEnabled && this.coordinatePickHandler) {
        this.coordinatePickHandler([lng, lat]);
        return;
      }

      if (this.altDragActive || !this.mapLocationInspectHandler) {
        return;
      }

      // Guard against conflicts with saved places, clusters, tracks, webcams, OSINT, and story stops
      const activeInteractiveLayers = INTERACTIVE_CUSTOM_LAYER_IDS.filter(
        (layerId) => Boolean(map.getLayer(layerId)),
      );
      const styleLayers = map.getStyle?.()?.layers ?? [];
      for (const styleLayer of styleLayers) {
        if (
          styleLayer.id &&
          /cluster/i.test(styleLayer.id) &&
          !activeInteractiveLayers.includes(styleLayer.id)
        ) {
          activeInteractiveLayers.push(styleLayer.id);
        }
      }

      if (activeInteractiveLayers.length > 0 && map.queryRenderedFeatures) {
        const interactiveHits = map.queryRenderedFeatures(event.point, {
          layers: activeInteractiveLayers,
        });
        if (interactiveHits.length > 0) {
          return;
        }
      }

      const currentZoom =
        typeof map.getZoom === "function" && Number.isFinite(map.getZoom())
          ? map.getZoom()
          : 12;

      // At macro country scale (< 6.5), let CountryChoroplethRenderer handle country polygon clicks
      if (
        currentZoom < COUNTRY_CLICK_MAX_ZOOM &&
        map.getLayer(CHOROPLETH_FILL_LAYER_ID) &&
        map.queryRenderedFeatures
      ) {
        const countryHits = map.queryRenderedFeatures(event.point, {
          layers: [CHOROPLETH_FILL_LAYER_ID],
        });
        if (countryHits.length > 0) {
          return;
        }
      }

      // Query rendered vector features in a small 12x12px box around the tap point
      let renderedFeatures: MapRenderedFeatureHint[] = [];
      if (map.queryRenderedFeatures && event.point) {
        try {
          const hitBox: [[number, number], [number, number]] = [
            [event.point.x - 6, event.point.y - 6],
            [event.point.x + 6, event.point.y + 6],
          ];
          const rawHits = map.queryRenderedFeatures(hitBox);
          renderedFeatures = extractRenderedFeatureHints(
            rawHits as unknown as Parameters<typeof extractRenderedFeatureHints>[0],
          );
        } catch {
          renderedFeatures = [];
        }
      }

      this.mapLocationInspectHandler({
        coordinates: [lng, lat],
        renderedFeatures,
        currentZoom,
      });
    };

    map.on("click", this.boundMapClickListener);
  }

  private attachContextMenuListener(): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }

    if (this.boundContextMenuListener) {
      map.off("contextmenu", this.boundContextMenuListener);
    }

    this.boundContextMenuListener = (event: MapMouseEvent) => {
      event.originalEvent?.preventDefault?.();
      // If a right-button press is actively tracked, defer menu decision to mouseup
      // so macOS right-drag 3D rotation (>= 5px) never pops the context menu.
      if (this.rightButtonDownPoint) {
        return;
      }
      if (!this.contextMenuHandler) {
        return;
      }

      const wrapped =
        typeof event.lngLat.wrap === "function"
          ? event.lngLat.wrap()
          : event.lngLat;
      const lng = Number(wrapped.lng.toFixed(5));
      const lat = Number(wrapped.lat.toFixed(5));
      const screenX = event.originalEvent?.clientX ?? event.point.x;
      const screenY = event.originalEvent?.clientY ?? event.point.y;
      this.contextMenuHandler({
        coordinates: [lng, lat],
        screenX,
        screenY,
      });
    };

    map.on("contextmenu", this.boundContextMenuListener);
  }

  /**
   * Attaches non-conflicting 3D gesture handlers:
   * 1. Right-button drag (>= 5px) rotates/tilts via MapLibre without popping the context menu;
   *    right-button short click (< 5px) opens the Sky-Eye Context Menu.
   * 2. Option(Alt) + Left-button drag smoothly rotates bearing & tilts pitch (0..85 deg)
   *    for effortless single-finger trackpad 3D control alongside MapLibre's Ctrl + drag.
   */
  private attachGestureListeners(): void {
    const map = this.surface.getMap();
    if (!map || typeof window === "undefined") {
      return;
    }

    const canvas = map.getCanvas();
    if (this.boundCanvasMouseDown) {
      canvas.removeEventListener("mousedown", this.boundCanvasMouseDown);
    }
    if (this.boundWindowMouseMove) {
      window.removeEventListener("mousemove", this.boundWindowMouseMove);
    }
    if (this.boundWindowMouseUp) {
      window.removeEventListener("mouseup", this.boundWindowMouseUp);
    }

    this.boundCanvasMouseDown = (event: MouseEvent) => {
      if (event.button === 2) {
        this.rightButtonDownPoint = { x: event.clientX, y: event.clientY };
        this.rightButtonMaxDragPx = 0;
        return;
      }

      // Option (Alt) + Left-click drag for laptop trackpad 3D rotation/pitch
      if (event.button === 0 && event.altKey && !event.ctrlKey) {
        event.preventDefault();
        this.altDragActive = true;
        this.altDragLastPoint = { x: event.clientX, y: event.clientY };
        map.dragPan?.disable?.();
      }
    };

    this.boundWindowMouseMove = (event: MouseEvent) => {
      if (this.rightButtonDownPoint) {
        const dist = Math.hypot(
          event.clientX - this.rightButtonDownPoint.x,
          event.clientY - this.rightButtonDownPoint.y,
        );
        if (dist > this.rightButtonMaxDragPx) {
          this.rightButtonMaxDragPx = dist;
        }
      }

      if (this.altDragActive && this.altDragLastPoint) {
        const dx = event.clientX - this.altDragLastPoint.x;
        const dy = event.clientY - this.altDragLastPoint.y;
        this.altDragLastPoint = { x: event.clientX, y: event.clientY };

        const nextBearing = map.getBearing() + dx * 0.45;
        const nextPitch = Math.max(
          0,
          Math.min(MAX_CAMERA_PITCH_DEG, map.getPitch() - dy * 0.35),
        );
        map.jumpTo({ bearing: nextBearing, pitch: nextPitch });
      }
    };

    this.boundWindowMouseUp = (event: MouseEvent) => {
      if (event.button === 2 && this.rightButtonDownPoint) {
        const start = this.rightButtonDownPoint;
        const maxDrag = this.rightButtonMaxDragPx;
        this.rightButtonDownPoint = null;
        this.rightButtonMaxDragPx = 0;

        if (
          this.contextMenuHandler &&
          maxDrag < RIGHT_DRAG_SUPPRESS_THRESHOLD_PX &&
          shouldOpenContextMenuAfterRightButton(
            start.x,
            start.y,
            event.clientX,
            event.clientY,
          )
        ) {
          const rect = canvas.getBoundingClientRect();
          const pointX = event.clientX - rect.left;
          const pointY = event.clientY - rect.top;
          if (
            pointX >= 0 &&
            pointY >= 0 &&
            pointX <= rect.width &&
            pointY <= rect.height
          ) {
            const rawLngLat = map.unproject([pointX, pointY]);
            const wrapped =
              typeof rawLngLat.wrap === "function"
                ? rawLngLat.wrap()
                : rawLngLat;
            this.contextMenuHandler({
              coordinates: [
                Number(wrapped.lng.toFixed(5)),
                Number(wrapped.lat.toFixed(5)),
              ],
              screenX: event.clientX,
              screenY: event.clientY,
            });
          }
        }
      }

      if (this.altDragActive) {
        this.altDragActive = false;
        this.altDragLastPoint = null;
        map.dragPan?.enable?.();
      }
    };

    canvas.addEventListener("mousedown", this.boundCanvasMouseDown);
    window.addEventListener("mousemove", this.boundWindowMouseMove);
    window.addEventListener("mouseup", this.boundWindowMouseUp);
  }

  private attachViewportListener(): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }

    if (this.boundMoveEndListener) {
      map.off("moveend", this.boundMoveEndListener);
    }
    if (this.boundMoveListener) {
      map.off("move", this.boundMoveListener);
    }

    this.boundMoveEndListener = () => {
      this.emitCurrentViewportBounds();
      this.emitOrientationNow();
    };

    this.boundMoveListener = () => {
      if (
        this.orientationRafId !== null ||
        typeof requestAnimationFrame !== "function"
      ) {
        return;
      }
      this.orientationRafId = requestAnimationFrame(() => {
        this.orientationRafId = null;
        this.emitOrientationNow();
      });
    };

    map.on("moveend", this.boundMoveEndListener);
    map.on("move", this.boundMoveListener);
  }

  private emitOrientationNow(): void {
    if (!this.orientationHandler) {
      return;
    }
    const map = this.surface.getMap();
    if (!map) {
      return;
    }
    try {
      const center = typeof map.getCenter === "function" ? map.getCenter() : null;
      this.orientationHandler({
        zoom: Number(map.getZoom().toFixed(2)),
        pitch: Number(
          Math.max(0, Math.min(MAX_CAMERA_PITCH_DEG, map.getPitch())).toFixed(1),
        ),
        bearing: Number(map.getBearing().toFixed(1)),
        ...(center && Number.isFinite(center.lat)
          ? { centerLat: Number(center.lat.toFixed(3)) }
          : {}),
      });
    } catch {
      // Ignore transient states while map is tearing down.
    }
  }

  private emitCurrentViewportBounds(): void {
    if (!this.viewportBoundsHandler) {
      return;
    }
    const bounds = this.getCurrentViewportBounds();
    if (bounds) {
      this.viewportBoundsHandler(bounds);
    }
  }
}
