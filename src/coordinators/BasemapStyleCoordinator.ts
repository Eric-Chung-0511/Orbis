import {
  ExternalPortalUrlBuilder,
  type BasemapMode,
  type Coordinates,
  type ExternalPortalKind,
  type ExternalPortalLinks,
} from "../domain/index.ts";

export const VECTOR_BASEMAP_ATTRIBUTION =
  "© OpenStreetMap contributors | OpenFreeMap";
export const ESRI_SATELLITE_ATTRIBUTION =
  "Powered by Esri (Esri, Maxar, Earthstar Geographics)";
export const HYBRID_BASEMAP_ATTRIBUTION = `${ESRI_SATELLITE_ATTRIBUTION} | ${VECTOR_BASEMAP_ATTRIBUTION}`;
export const NATIVE_POIS_STORAGE_KEY = "orbis.map.nativePoisEnabled";

export interface PreferenceStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveBrowserLocalStorage(): PreferenceStorageLike | null {
  try {
    if (
      typeof window !== "undefined" &&
      typeof window.localStorage !== "undefined" &&
      window.localStorage !== null
    ) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage environments (e.g. sandboxed iframes / private mode)
  }
  return null;
}

/**
 * Layer 2 Coordinator:
 * Manages basemap display mode ("dark" | "satellite" | "hybrid"), 3D city
 * building extrusion state, native street POI label visibility (persisted to
 * localStorage), compliant dynamic attribution strings, and delegates zero-fee
 * external sky-eye portal URLs to ExternalPortalUrlBuilder.
 */
export class BasemapStyleCoordinator {
  private readonly portalBuilder: ExternalPortalUrlBuilder;
  private readonly preferenceStorage: PreferenceStorageLike | null;
  private basemapMode: BasemapMode = "dark";
  private buildings3DEnabled = false;
  private nativePoisEnabled = true;

  public constructor(
    portalBuilder: ExternalPortalUrlBuilder = new ExternalPortalUrlBuilder(),
    preferenceStorage: PreferenceStorageLike | null = resolveBrowserLocalStorage(),
  ) {
    this.portalBuilder = portalBuilder;
    this.preferenceStorage = preferenceStorage;
    this.nativePoisEnabled = this.readPersistedNativePoisEnabled();
  }

  public getBasemapMode(): BasemapMode {
    return this.basemapMode;
  }

  public setBasemapMode(mode: BasemapMode): BasemapMode {
    this.basemapMode = mode;
    return this.basemapMode;
  }

  public isSatelliteActive(mode: BasemapMode = this.basemapMode): boolean {
    return mode === "satellite" || mode === "hybrid";
  }

  public getAttributionText(mode: BasemapMode = this.basemapMode): string {
    switch (mode) {
      case "satellite":
        return ESRI_SATELLITE_ATTRIBUTION;
      case "hybrid":
        return HYBRID_BASEMAP_ATTRIBUTION;
      case "dark":
      default:
        return VECTOR_BASEMAP_ATTRIBUTION;
    }
  }

  public isBuildings3DEnabled(): boolean {
    return this.buildings3DEnabled;
  }

  public setBuildings3DEnabled(enabled: boolean): boolean {
    this.buildings3DEnabled = enabled;
    return this.buildings3DEnabled;
  }

  public isNativePoisEnabled(): boolean {
    return this.nativePoisEnabled;
  }

  public setNativePoisEnabled(enabled: boolean): boolean {
    this.nativePoisEnabled = enabled;
    this.persistNativePoisEnabled(enabled);
    return this.nativePoisEnabled;
  }

  private readPersistedNativePoisEnabled(): boolean {
    if (!this.preferenceStorage) {
      return true;
    }
    try {
      const raw = this.preferenceStorage.getItem(NATIVE_POIS_STORAGE_KEY);
      if (raw === "false" || raw === "0") {
        return false;
      }
      if (raw === "true" || raw === "1") {
        return true;
      }
    } catch {
      // Ignore storage read failures
    }
    return true;
  }

  private persistNativePoisEnabled(enabled: boolean): void {
    if (!this.preferenceStorage) {
      return;
    }
    try {
      this.preferenceStorage.setItem(
        NATIVE_POIS_STORAGE_KEY,
        enabled ? "true" : "false",
      );
    } catch {
      // Ignore storage write quota/privacy failures
    }
  }

  public buildExternalPortals(coordinates: Coordinates): ExternalPortalLinks {
    return this.portalBuilder.buildAll(coordinates);
  }

  public buildExternalPortalUrl(
    kind: ExternalPortalKind,
    coordinates: Coordinates,
    placeName?: string,
  ): string {
    return this.portalBuilder.buildByKind(kind, coordinates, placeName);
  }
}
