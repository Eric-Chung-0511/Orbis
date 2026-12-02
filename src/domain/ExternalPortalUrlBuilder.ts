import type { Coordinates } from "./place-schema.ts";
import type { ExternalPortalKind, ExternalPortalLinks } from "./types.ts";

/**
 * Layer 3 Specialized Domain Tool:
 * Builds strict, zero-fee, API-key-free official external HTTPS URLs
 * (Google Street View, Google Maps Satellite, Apple Maps, FlightRadar24)
 * from validated WGS-84 coordinates.
 */
export class ExternalPortalUrlBuilder {
  /**
   * Validates WGS-84 `[lng, lat]` coordinates and rejects NaN, Infinity, or out-of-range values.
   */
  public validateCoordinates(coordinates: Coordinates): readonly [number, number] {
    const [lng, lat] = coordinates;
    if (
      typeof lng !== "number" ||
      typeof lat !== "number" ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat)
    ) {
      throw new Error(
        `Invalid non-finite coordinates for external portal URL: [${String(lng)}, ${String(lat)}].`,
      );
    }
    if (lng < -180 || lng > 180) {
      throw new Error(
        `Longitude out of range [-180, 180] for external portal URL: ${lng}.`,
      );
    }
    if (lat < -90 || lat > 90) {
      throw new Error(
        `Latitude out of range [-90, 90] for external portal URL: ${lat}.`,
      );
    }

    return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
  }

  /**
   * Opens Google Street View at the coordinate using `layer=c&cbll` with `q=lat,lng`,
   * which opens Street View directly when coverage exists AND gracefully falls back
   * to the pinned Google Map (instead of a black screen) when clicking rooftops,
   * parks, or regions without Street View imagery.
   */
  public buildGoogleStreetViewUrl(coordinates: Coordinates): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    return `https://www.google.com/maps?q=${lat},${lng}&layer=c&cbll=${lat},${lng}`;
  }

  public buildGoogleSatelliteUrl(coordinates: Coordinates): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    return `https://www.google.com/maps/@${lat},${lng},18z/data=!3m1!1e3`;
  }

  public buildAppleMapsUrl(coordinates: Coordinates): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    return `https://maps.apple.com/?ll=${lat},${lng}&t=h`;
  }

  public buildFlightRadar24Url(coordinates: Coordinates): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    return `https://www.flightradar24.com/${lat.toFixed(4)},${lng.toFixed(4)}/10`;
  }

  public buildGoogleMapsDirectionsUrl(
    coordinates: Coordinates,
    placeName?: string,
  ): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    const cleanName = placeName?.trim();
    if (cleanName) {
      return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${cleanName} ${lat},${lng}`)}`;
    }
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  }

  /**
   * Opens Google Maps on the landmark's official place page (reviews, photos,
   * opening hours, and directions) using zero-fee official search URL parameters.
   */
  public buildGoogleMapsPlaceSearchUrl(
    coordinates: Coordinates,
    placeName?: string,
  ): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    const cleanName = placeName?.trim();
    const query = cleanName ? `${cleanName} ${lat},${lng}` : `${lat},${lng}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  public buildAppleMapsDirectionsUrl(
    coordinates: Coordinates,
    placeName?: string,
  ): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    const cleanName = placeName?.trim();
    if (cleanName) {
      return `https://maps.apple.com/?daddr=${lat},${lng}&q=${encodeURIComponent(cleanName)}`;
    }
    return `https://maps.apple.com/?daddr=${lat},${lng}`;
  }

  /**
   * Opens Google Maps directly in public transit mode (MRT / bus / rail)
   * using zero-fee official URL parameters.
   */
  public buildGoogleMapsTransitUrl(
    coordinates: Coordinates,
    placeName?: string,
  ): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    const cleanName = placeName?.trim();
    const destination = cleanName ? `${cleanName} ${lat},${lng}` : `${lat},${lng}`;
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=transit`;
  }

  /**
   * Opens Apple Maps directly in public transit routing mode (`dirflg=r`).
   */
  public buildAppleMapsTransitUrl(
    coordinates: Coordinates,
    placeName?: string,
  ): string {
    const [lng, lat] = this.validateCoordinates(coordinates);
    const cleanName = placeName?.trim();
    if (cleanName) {
      return `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=r&q=${encodeURIComponent(cleanName)}`;
    }
    return `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=r`;
  }

  public buildAll(coordinates: Coordinates): ExternalPortalLinks {
    return {
      googleStreetView: this.buildGoogleStreetViewUrl(coordinates),
      googleSatellite: this.buildGoogleSatelliteUrl(coordinates),
      appleMaps: this.buildAppleMapsUrl(coordinates),
      flightRadar24: this.buildFlightRadar24Url(coordinates),
    };
  }

  public buildByKind(
    kind: ExternalPortalKind,
    coordinates: Coordinates,
    placeName?: string,
  ): string {
    switch (kind) {
      case "google_street_view":
        return this.buildGoogleStreetViewUrl(coordinates);
      case "google_satellite":
        return this.buildGoogleSatelliteUrl(coordinates);
      case "apple_maps":
        return this.buildAppleMapsUrl(coordinates);
      case "flightradar24":
        return this.buildFlightRadar24Url(coordinates);
      case "google_directions":
        return this.buildGoogleMapsDirectionsUrl(coordinates, placeName);
      case "google_place_search":
        return this.buildGoogleMapsPlaceSearchUrl(coordinates, placeName);
      case "apple_directions":
        return this.buildAppleMapsDirectionsUrl(coordinates, placeName);
      case "google_transit":
        return this.buildGoogleMapsTransitUrl(coordinates, placeName);
      case "apple_transit":
        return this.buildAppleMapsTransitUrl(coordinates, placeName);
    }
  }
}
