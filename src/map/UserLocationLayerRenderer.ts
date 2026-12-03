import maplibregl, { type Map as MapLibreMap } from "maplibre-gl";
import type { Coordinates } from "../domain/place-schema.ts";
import type { LocaleCode, UserLocationState } from "../domain/types.ts";
import { PLACES_GLOW_LAYER_ID } from "./map-config.ts";

export const USER_LOCATION_HALO_SOURCE_ID = "my-world-map-user-location-halo";
export const USER_LOCATION_HALO_FILL_LAYER_ID =
  "my-world-map-user-location-halo-fill";
export const USER_LOCATION_HALO_OUTLINE_LAYER_ID =
  "my-world-map-user-location-halo-outline";

export const MIN_ACCURACY_HALO_METERS = 15;
export const MAX_ACCURACY_HALO_METERS = 300;
export const DEFAULT_ACCURACY_HALO_METERS = 35;
export const USER_LOCATION_MACRO_ZOOM_THRESHOLD = 5.5;

const EARTH_RADIUS_METERS = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const EMPTY_HALO_COLLECTION = {
  type: "FeatureCollection" as const,
  features: [] as unknown[],
};

export interface UserLocationGeoJsonSourceLike {
  setData(data: unknown): void;
}

export interface UserLocationMapLike {
  getSource(id: string): UserLocationGeoJsonSourceLike | unknown;
  addSource(id: string, source: Record<string, unknown>): void;
  getLayer(id: string): unknown;
  addLayer(layer: Record<string, unknown>, beforeId?: string): void;
  setLayoutProperty?(layerId: string, name: string, value: unknown): void;
  getZoom?(): number;
  on?(type: string, listener: () => void): void;
  off?(type: string, listener: () => void): void;
}

export interface UserLocationSurfaceLike {
  getMap(): UserLocationMapLike | null;
  isStyleReady(): boolean;
}

export interface UserLocationDomElementLike {
  className: string;
  textContent: string | null;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
  appendChild?(child: UserLocationDomElementLike): unknown;
  style?: Record<string, string>;
}

export interface UserLocationMarkerLike {
  setLngLat(lngLat: Coordinates): UserLocationMarkerLike;
  addTo(map: unknown): UserLocationMarkerLike;
  remove(): void;
  getElement?(): UserLocationDomElementLike;
}

export type UserLocationMarkerFactory = (
  element: UserLocationDomElementLike,
  coordinates: Coordinates,
  map: unknown,
) => UserLocationMarkerLike;

export interface UserLocationLayerRendererOptions {
  readonly initialLocale?: LocaleCode;
  readonly markerFactory?: UserLocationMarkerFactory;
  readonly createElement?: (tagName: string) => UserLocationDomElementLike;
}

/**
 * Clamps reported GPS accuracy (meters) into a practical street-level visual
 * halo range (`15m`–`300m`) so indoor GPS drift never floods the viewport.
 */
export function clampAccuracyRadiusMeters(
  accuracyMeters?: number | null,
): number {
  if (
    typeof accuracyMeters !== "number" ||
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters <= 0
  ) {
    return DEFAULT_ACCURACY_HALO_METERS;
  }
  return Math.round(
    Math.min(
      MAX_ACCURACY_HALO_METERS,
      Math.max(MIN_ACCURACY_HALO_METERS, accuracyMeters),
    ),
  );
}

/**
 * Generates a high-precision closed geodesic circle polygon around `[lng, lat]`
 * for street-scale meter radii (`15m`–`300m`).
 */
export function buildAccuracyHaloPolygon(
  center: Coordinates,
  radiusMeters: number,
  steps = 64,
): {
  readonly type: "Polygon";
  readonly coordinates: readonly (readonly Coordinates[])[];
} {
  const safeSteps = Math.max(24, Math.min(128, Math.floor(steps)));
  const safeRadius = clampAccuracyRadiusMeters(radiusMeters);
  const angularDistance = safeRadius / EARTH_RADIUS_METERS;

  const lat1 = center[1] * DEG_TO_RAD;
  const lng1 = center[0] * DEG_TO_RAD;
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAng = Math.sin(angularDistance);
  const cosAng = Math.cos(angularDistance);

  const ring: Coordinates[] = [];
  for (let i = 0; i <= safeSteps; i += 1) {
    const bearing = (2 * Math.PI * i) / safeSteps;
    const sinLat2 = sinLat1 * cosAng + cosLat1 * sinAng * Math.cos(bearing);
    const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
    const y = Math.sin(bearing) * sinAng * cosLat1;
    const x = cosAng - sinLat1 * Math.sin(lat2);
    const lng2 = lng1 + Math.atan2(y, x);

    const wrappedLng = ((((lng2 * RAD_TO_DEG) + 540) % 360) - 180);
    const clampedLat = Math.max(-89.9, Math.min(89.9, lat2 * RAD_TO_DEG));
    ring.push([Number(wrappedLng.toFixed(6)), Number(clampedLat.toFixed(6))]);
  }

  return {
    type: "Polygon",
    coordinates: [ring],
  };
}

function getMarkerLabelForLocale(locale: LocaleCode): string {
  return locale === "zh-TW" ? "我在這裡" : "You";
}

function getMarkerAriaForLocale(locale: LocaleCode): string {
  return locale === "zh-TW"
    ? "目前所在位置標記，點擊查看位置詳情"
    : "Your current location marker — click to inspect";
}

/**
 * Layer 3 Specialized Map Tool:
 * Renders a persistent, high-contrast iOS-style User Location blue dot
 * (`maplibregl.Marker` mounted above all vector POI dots and labels, strictly
 * within the map canvas stacking context) paired with a geodesic GPS accuracy
 * halo (`15m`–`300m`). Survives basemap mode switches and style reloads.
 *
 * Only MapEngineCoordinator is permitted to invoke this tool.
 */
export class UserLocationLayerRenderer {
  private readonly surface: UserLocationSurfaceLike;
  private readonly markerFactory: UserLocationMarkerFactory;
  private readonly createElementFn:
    | ((tagName: string) => UserLocationDomElementLike)
    | null;
  private locale: LocaleCode;
  private activeLocation: UserLocationState | null = null;
  private marker: UserLocationMarkerLike | null = null;
  private markerRootEl: UserLocationDomElementLike | null = null;
  private markerPillEl: UserLocationDomElementLike | null = null;
  private attachedMapRef: unknown = null;
  private clickHandler: ((coordinates: Coordinates) => void) | null = null;
  private boundDomClickListener: ((event: unknown) => void) | null = null;
  private boundZoomListener: (() => void) | null = null;
  private isMacroZoom = false;

  public constructor(
    surface: UserLocationSurfaceLike,
    options: UserLocationLayerRendererOptions = {},
  ) {
    this.surface = surface;
    this.locale = options.initialLocale ?? "zh-TW";
    this.markerFactory =
      options.markerFactory ??
      ((element, coordinates, map) => {
        const marker = new maplibregl.Marker({
          element: element as unknown as HTMLElement,
          anchor: "center",
        })
          .setLngLat(coordinates)
          .addTo(map as MapLibreMap);
        return marker as unknown as UserLocationMarkerLike;
      });
    this.createElementFn =
      options.createElement ??
      (typeof document !== "undefined"
        ? (tagName: string) =>
            document.createElement(tagName) as unknown as UserLocationDomElementLike
        : null);
  }

  public bindClickHandler(
    handler: (coordinates: Coordinates) => void,
  ): void {
    this.clickHandler = handler;
  }

  public getUserLocation(): UserLocationState | null {
    return this.activeLocation;
  }

  public getLocale(): LocaleCode {
    return this.locale;
  }

  public setLocale(locale: LocaleCode): void {
    this.locale = locale;
    if (this.markerPillEl) {
      this.markerPillEl.textContent = getMarkerLabelForLocale(locale);
    }
    if (this.markerRootEl) {
      const aria = getMarkerAriaForLocale(locale);
      this.markerRootEl.setAttribute("aria-label", aria);
      this.markerRootEl.setAttribute("title", aria);
    }
  }

  public setUserLocation(
    coordinates: Coordinates,
    accuracyMeters?: number | null,
  ): UserLocationState | null {
    const [lng, lat] = coordinates;
    if (
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      return null;
    }

    const clampedAccuracyMeters = clampAccuracyRadiusMeters(accuracyMeters);
    const normalizedAccuracy =
      typeof accuracyMeters === "number" &&
      Number.isFinite(accuracyMeters) &&
      accuracyMeters > 0
        ? Math.round(accuracyMeters)
        : clampedAccuracyMeters;

    this.activeLocation = {
      coordinates: [lng, lat],
      accuracyMeters: normalizedAccuracy,
      clampedAccuracyMeters,
      updatedAt: new Date().toISOString(),
    };

    this.syncHaloLayers();
    this.syncDomMarker();
    return this.activeLocation;
  }

  public initializeLayers(): void {
    this.ensureOverlayIntegrity();
  }

  /**
   * Re-verifies accuracy halo layers and persistent DOM marker after any
   * style reload or basemap mode toggle (`dark` / `satellite` / `hybrid`).
   */
  public ensureOverlayIntegrity(): void {
    this.syncHaloLayers();
    this.syncDomMarker();
    this.updateZoomScale();
  }

  /**
   * Option A zoom-adaptive presentation: hides the "You / 我在這裡" pill and
   * switches the blue dot into a subtle minimal indicator at macro 3D globe
   * zoom (`< 5.5`), automatically restoring full prominence on zoom-in.
   */
  public updateZoomScale(explicitZoom?: number | null): void {
    const map = this.surface.getMap();
    const liveZoom =
      typeof explicitZoom === "number" && Number.isFinite(explicitZoom)
        ? explicitZoom
        : typeof map?.getZoom === "function"
          ? map.getZoom()
          : null;
    const nextMacro =
      liveZoom !== null &&
      Number.isFinite(liveZoom) &&
      liveZoom < USER_LOCATION_MACRO_ZOOM_THRESHOLD;
    this.isMacroZoom = nextMacro;
    this.applyZoomModeToMarkerElement();
  }

  public isMacroZoomMode(): boolean {
    return this.isMacroZoom;
  }

  public clear(): void {
    this.activeLocation = null;
    this.removeDomMarker();
    this.syncHaloLayers();
  }

  public detach(): void {
    this.removeDomMarker();
    this.attachedMapRef = null;
  }

  private syncHaloLayers(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    const geoJson = this.buildHaloGeoJson(this.activeLocation);
    const existingSource = map.getSource(USER_LOCATION_HALO_SOURCE_ID) as
      | UserLocationGeoJsonSourceLike
      | undefined;

    if (!existingSource) {
      map.addSource(USER_LOCATION_HALO_SOURCE_ID, {
        type: "geojson",
        data: geoJson,
      });
    } else if (typeof existingSource.setData === "function") {
      existingSource.setData(geoJson);
    }

    const beforeId = map.getLayer(PLACES_GLOW_LAYER_ID)
      ? PLACES_GLOW_LAYER_ID
      : undefined;

    if (!map.getLayer(USER_LOCATION_HALO_FILL_LAYER_ID)) {
      const fillLayer = {
        id: USER_LOCATION_HALO_FILL_LAYER_ID,
        type: "fill",
        source: USER_LOCATION_HALO_SOURCE_ID,
        layout: {
          visibility: "visible",
        },
        paint: {
          "fill-color": "#0A84FF",
          "fill-opacity": 0.16,
        },
      };
      if (beforeId) {
        map.addLayer(fillLayer, beforeId);
      } else {
        map.addLayer(fillLayer);
      }
    } else if (typeof map.setLayoutProperty === "function") {
      map.setLayoutProperty(
        USER_LOCATION_HALO_FILL_LAYER_ID,
        "visibility",
        "visible",
      );
    }

    if (!map.getLayer(USER_LOCATION_HALO_OUTLINE_LAYER_ID)) {
      const outlineLayer = {
        id: USER_LOCATION_HALO_OUTLINE_LAYER_ID,
        type: "line",
        source: USER_LOCATION_HALO_SOURCE_ID,
        layout: {
          visibility: "visible",
        },
        paint: {
          "line-color": "#0A84FF",
          "line-opacity": 0.62,
          "line-width": 1.6,
          "line-dasharray": [3, 2.5],
        },
      };
      if (beforeId) {
        map.addLayer(outlineLayer, beforeId);
      } else {
        map.addLayer(outlineLayer);
      }
    } else if (typeof map.setLayoutProperty === "function") {
      map.setLayoutProperty(
        USER_LOCATION_HALO_OUTLINE_LAYER_ID,
        "visibility",
        "visible",
      );
    }
  }

  private syncDomMarker(): void {
    if (!this.activeLocation) {
      this.removeDomMarker();
      return;
    }

    const map = this.surface.getMap();
    if (!map) {
      return;
    }

    // If the underlying MapLibre instance was recreated, remount the marker cleanly.
    if (this.marker && this.attachedMapRef !== map) {
      this.removeDomMarker();
    }

    if (this.marker) {
      this.marker.setLngLat(this.activeLocation.coordinates);
      this.updateZoomScale();
      return;
    }

    const element = this.buildMarkerElement();
    if (!element) {
      return;
    }

    this.marker = this.markerFactory(
      element,
      this.activeLocation.coordinates,
      map,
    );
    this.attachedMapRef = map;
    this.attachZoomListener(map);
    this.updateZoomScale();
  }

  private buildMarkerElement(): UserLocationDomElementLike | null {
    if (!this.createElementFn) {
      return null;
    }

    const root = this.createElementFn("button");
    root.className = "orbis-user-location-marker";
    root.setAttribute("type", "button");
    root.setAttribute("data-testid", "user-location-marker");
    const aria = getMarkerAriaForLocale(this.locale);
    root.setAttribute("aria-label", aria);
    root.setAttribute("title", aria);
    if (root.style) {
      root.style["zIndex"] = "8";
    }

    const pill = this.createElementFn("span");
    pill.className = "orbis-user-location-pill";
    pill.setAttribute("data-testid", "user-location-pill");
    pill.textContent = getMarkerLabelForLocale(this.locale);

    const pulse = this.createElementFn("span");
    pulse.className = "orbis-user-location-pulse";
    pulse.setAttribute("aria-hidden", "true");

    const dot = this.createElementFn("span");
    dot.className = "orbis-user-location-dot";
    dot.setAttribute("aria-hidden", "true");

    root.appendChild?.(pill);
    root.appendChild?.(pulse);
    root.appendChild?.(dot);

    const onClick = (rawEvent: unknown) => {
      const evt = rawEvent as { stopPropagation?: () => void } | null;
      evt?.stopPropagation?.();
      if (this.activeLocation && this.clickHandler) {
        this.clickHandler(this.activeLocation.coordinates);
      }
    };
    root.addEventListener("click", onClick);

    this.markerRootEl = root;
    this.markerPillEl = pill;
    this.boundDomClickListener = onClick;
    this.applyZoomModeToMarkerElement();
    return root;
  }

  private applyZoomModeToMarkerElement(): void {
    if (!this.markerRootEl) {
      return;
    }
    this.markerRootEl.className = this.isMacroZoom
      ? "orbis-user-location-marker orbis-user-location-marker--macro"
      : "orbis-user-location-marker";
    this.markerRootEl.setAttribute(
      "data-zoom-mode",
      this.isMacroZoom ? "macro" : "detail",
    );
  }

  private attachZoomListener(map: UserLocationMapLike): void {
    if (typeof map.on !== "function") {
      return;
    }
    if (this.boundZoomListener && typeof map.off === "function") {
      map.off("zoom", this.boundZoomListener);
    }
    this.boundZoomListener = () => {
      this.updateZoomScale();
    };
    map.on("zoom", this.boundZoomListener);
  }

  private removeDomMarker(): void {
    const map = this.attachedMapRef as UserLocationMapLike | null;
    if (map && typeof map.off === "function" && this.boundZoomListener) {
      map.off("zoom", this.boundZoomListener);
    }
    this.boundZoomListener = null;

    if (this.markerRootEl && this.boundDomClickListener) {
      this.markerRootEl.removeEventListener("click", this.boundDomClickListener);
    }
    this.boundDomClickListener = null;
    this.markerRootEl = null;
    this.markerPillEl = null;

    if (this.marker) {
      this.marker.remove();
      this.marker = null;
    }
    this.attachedMapRef = null;
  }

  private buildHaloGeoJson(location: UserLocationState | null): unknown {
    if (!location) {
      return EMPTY_HALO_COLLECTION;
    }
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "user-location-accuracy-halo",
          geometry: buildAccuracyHaloPolygon(
            location.coordinates,
            location.clampedAccuracyMeters,
          ),
          properties: {
            accuracyMeters: location.accuracyMeters,
            clampedAccuracyMeters: location.clampedAccuracyMeters,
          },
        },
      ],
    };
  }
}
