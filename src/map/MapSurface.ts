import maplibregl, { type Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CameraTarget } from "../domain/types.ts";
import {
  DEFAULT_WORLD_CAMERA,
  LOCAL_IDEOGRAPH_FONT_FAMILY,
  MAP_BASEMAP_STYLE_URL,
} from "./map-config.ts";

export interface MapSurfaceCallbacks {
  readonly onStyleReady: () => void;
  readonly onError: (error: Error) => void;
}

/**
 * Internal MapLibre host encapsulated inside src/map/.
 * Owns the MapLibre GL JS instance lifecycle so upper layers never import maplibre-gl.
 */
export class MapSurface {
  private map: MapLibreMap | null = null;
  private styleLoaded = false;

  public mount(
    container: HTMLElement,
    callbacks: MapSurfaceCallbacks,
    initialCamera: CameraTarget = DEFAULT_WORLD_CAMERA,
  ): void {
    if (this.map) {
      this.destroy();
    }

    this.styleLoaded = false;

    const map = new maplibregl.Map({
      container,
      style: MAP_BASEMAP_STYLE_URL,
      localIdeographFontFamily: LOCAL_IDEOGRAPH_FONT_FAMILY,
      center: initialCamera.center,
      zoom: initialCamera.zoom,
      pitch: initialCamera.pitch ?? 0,
      bearing: initialCamera.bearing ?? 0,
      maxPitch: 85,
      dragPan: true,
      dragRotate: true,
      pitchWithRotate: true,
      touchZoomRotate: true,
      touchPitch: true,
      attributionControl: false,
      canvasContextAttributes: {
        antialias: true,
        preserveDrawingBuffer: true,
      },
    });

    map.on("style.load", () => {
      this.styleLoaded = true;
      callbacks.onStyleReady();
    });

    map.on("error", (event) => {
      const err =
        event.error instanceof Error
          ? event.error
          : new Error("MapLibre encountered an unexpected rendering error.");
      callbacks.onError(err);
    });

    this.map = map;
  }

  public getMap(): MapLibreMap | null {
    return this.map;
  }

  public isStyleReady(): boolean {
    return this.map !== null && this.styleLoaded;
  }

  public destroy(): void {
    if (this.map) {
      this.map.remove();
      this.map = null;
    }
    this.styleLoaded = false;
  }
}
