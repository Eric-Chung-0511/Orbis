import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { Coordinates } from "../domain/place-schema.ts";
import {
  LOCAL_IDEOGRAPH_FONT_FAMILY,
  resolveBasemapTextFont,
} from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export const INSPECTION_PIN_SOURCE_ID = "my-world-map-inspection-pin";
export const INSPECTION_PIN_PULSE_LAYER_ID = "my-world-map-inspection-pin-pulse";
export const INSPECTION_PIN_HALO_LAYER_ID = "my-world-map-inspection-pin-halo";
export const INSPECTION_PIN_CORE_LAYER_ID = "my-world-map-inspection-pin-core";
export const INSPECTION_PIN_LABEL_LAYER_ID = "my-world-map-inspection-pin-label";

export interface InspectionPinData {
  readonly coordinates: Coordinates;
  readonly label: string;
}

const EMPTY_PIN_COLLECTION = {
  type: "FeatureCollection" as const,
  features: [],
};

/**
 * Layer 3 Specialized Tool:
 * Renders a high-contrast, glowing amber-gold ephemeral inspection pin with
 * animated pulsing ripple and floating label for search selections and
 * map-tap building inspections. Visually distinct from saved workspace pins
 * and automatically removed when inspection is cleared or saved as a place.
 */
export class InspectionPinRenderer {
  private readonly surface: MapSurface;
  private activePin: InspectionPinData | null = null;
  private pulseRafId: number | null = null;
  private pulseStartMs = 0;

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public initializeLayers(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (!map.getSource(INSPECTION_PIN_SOURCE_ID)) {
      map.addSource(INSPECTION_PIN_SOURCE_ID, {
        type: "geojson",
        data: this.buildGeoJson(this.activePin),
      });
    } else {
      this.syncSourceData(map);
    }

    if (!map.getLayer(INSPECTION_PIN_PULSE_LAYER_ID)) {
      map.addLayer({
        id: INSPECTION_PIN_PULSE_LAYER_ID,
        type: "circle",
        source: INSPECTION_PIN_SOURCE_ID,
        paint: {
          "circle-radius": 18,
          "circle-color": "rgba(251, 191, 36, 0.22)",
          "circle-stroke-width": 2,
          "circle-stroke-color": "#fbbf24",
          "circle-stroke-opacity": 0.7,
          "circle-opacity": 0.45,
        },
      });
    }

    if (!map.getLayer(INSPECTION_PIN_HALO_LAYER_ID)) {
      map.addLayer({
        id: INSPECTION_PIN_HALO_LAYER_ID,
        type: "circle",
        source: INSPECTION_PIN_SOURCE_ID,
        paint: {
          "circle-radius": 14,
          "circle-color": "#f59e0b",
          "circle-opacity": 0.35,
          "circle-blur": 0.85,
        },
      });
    }

    if (!map.getLayer(INSPECTION_PIN_CORE_LAYER_ID)) {
      map.addLayer({
        id: INSPECTION_PIN_CORE_LAYER_ID,
        type: "circle",
        source: INSPECTION_PIN_SOURCE_ID,
        paint: {
          "circle-radius": 8.5,
          "circle-color": "#fbbf24",
          "circle-stroke-width": 3,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    if (!map.getLayer(INSPECTION_PIN_LABEL_LAYER_ID)) {
      map.addLayer({
        id: INSPECTION_PIN_LABEL_LAYER_ID,
        type: "symbol",
        source: INSPECTION_PIN_SOURCE_ID,
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": ["get", "label"],
          "text-size": 12.5,
          "text-offset": [0, -1.65],
          "text-anchor": "bottom",
          "text-max-width": 16,
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        },
        paint: {
          "text-color": "#fef3c7",
          "text-halo-color": "#090d16",
          "text-halo-width": 2.2,
          "text-halo-blur": 0.4,
        },
      });
      // Keep reference to CJK fallback stack constant used by map config
      void LOCAL_IDEOGRAPH_FONT_FAMILY;
    }

    if (this.activePin) {
      this.startPulseAnimation();
    }
  }

  public setPin(pin: InspectionPinData | null): void {
    this.activePin = pin;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (!map.getSource(INSPECTION_PIN_SOURCE_ID)) {
      this.initializeLayers();
    } else {
      this.syncSourceData(map);
    }

    if (pin) {
      this.startPulseAnimation();
    } else {
      this.stopPulseAnimation();
    }
  }

  public getActivePin(): InspectionPinData | null {
    return this.activePin;
  }

  public detach(): void {
    this.stopPulseAnimation();
  }

  private syncSourceData(map: MapLibreMap): void {
    const source = map.getSource(INSPECTION_PIN_SOURCE_ID) as
      | GeoJSONSource
      | undefined;
    if (source && typeof source.setData === "function") {
      source.setData(this.buildGeoJson(this.activePin));
    }
  }

  private buildGeoJson(pin: InspectionPinData | null) {
    if (!pin) {
      return EMPTY_PIN_COLLECTION;
    }
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          id: "inspection-pin-active",
          geometry: {
            type: "Point" as const,
            coordinates: pin.coordinates,
          },
          properties: {
            label: pin.label,
          },
        },
      ],
    };
  }

  private startPulseAnimation(): void {
    if (
      this.pulseRafId !== null ||
      typeof requestAnimationFrame !== "function"
    ) {
      return;
    }
    this.pulseStartMs =
      typeof performance !== "undefined" ? performance.now() : Date.now();

    const tick = (nowMs: number) => {
      const map = this.surface.getMap();
      if (!this.activePin || !map || !this.surface.isStyleReady()) {
        this.pulseRafId = null;
        return;
      }
      if (!map.getLayer(INSPECTION_PIN_PULSE_LAYER_ID)) {
        this.pulseRafId = null;
        return;
      }

      const elapsed = (nowMs - this.pulseStartMs) % 1600;
      const progress = elapsed / 1600; // 0..1
      const radius = 11 + progress * 22;
      const strokeOpacity = Number(((1 - progress) * 0.85).toFixed(3));
      const fillOpacity = Number(((1 - progress) * 0.28).toFixed(3));

      try {
        map.setPaintProperty(
          INSPECTION_PIN_PULSE_LAYER_ID,
          "circle-radius",
          radius,
        );
        map.setPaintProperty(
          INSPECTION_PIN_PULSE_LAYER_ID,
          "circle-stroke-opacity",
          strokeOpacity,
        );
        map.setPaintProperty(
          INSPECTION_PIN_PULSE_LAYER_ID,
          "circle-opacity",
          fillOpacity,
        );
      } catch {
        this.pulseRafId = null;
        return;
      }

      this.pulseRafId = requestAnimationFrame(tick);
    };

    this.pulseRafId = requestAnimationFrame(tick);
  }

  private stopPulseAnimation(): void {
    if (
      this.pulseRafId !== null &&
      typeof cancelAnimationFrame === "function"
    ) {
      cancelAnimationFrame(this.pulseRafId);
    }
    this.pulseRafId = null;
  }
}
