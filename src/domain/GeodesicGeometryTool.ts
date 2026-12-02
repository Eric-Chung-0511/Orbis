import type { Coordinates } from "./place-schema.ts";

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const KM_TO_MILES = 0.6213711922;

export interface GeoJsonPolygonGeometry {
  readonly type: "Polygon";
  readonly coordinates: readonly (readonly Coordinates[])[];
}

export interface GeoJsonLineStringGeometry {
  readonly type: "LineString";
  readonly coordinates: readonly Coordinates[];
}

/**
 * Layer 3 Domain Pure Geodesic Geometry Tool (zero external dependencies):
 * Computes spherical Haversine distance, 64-vertex geodesic buffer circles,
 * and smooth great-circle arcs between two coordinates.
 */
export class GeodesicGeometryTool {
  /**
   * Computes great-circle distance in kilometers between two [lng, lat] points
   * using the Haversine formula.
   */
  public haversineDistanceKm(from: Coordinates, to: Coordinates): number {
    const [lng1, lat1] = from;
    const [lng2, lat2] = to;

    const dLat = (lat2 - lat1) * DEG_TO_RAD;
    const dLng = (lng2 - lng1) * DEG_TO_RAD;
    const phi1 = lat1 * DEG_TO_RAD;
    const phi2 = lat2 * DEG_TO_RAD;

    const sinHalfLat = Math.sin(dLat / 2);
    const sinHalfLng = Math.sin(dLng / 2);
    const a =
      sinHalfLat * sinHalfLat +
      Math.cos(phi1) * Math.cos(phi2) * sinHalfLng * sinHalfLng;
    const clampedA = Math.min(1, Math.max(0, a));
    const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
    return EARTH_RADIUS_KM * c;
  }

  public kmToMiles(km: number): number {
    return km * KM_TO_MILES;
  }

  /**
   * Generates a closed spherical buffer circle (default 64 vertices) around
   * a [lng, lat] center at the given radius in kilometers.
   */
  public createCirclePolygon(
    center: Coordinates,
    radiusKm: number,
    steps = 64,
  ): GeoJsonPolygonGeometry {
    const safeSteps = Math.max(16, Math.min(256, Math.floor(steps)));
    const safeRadiusKm = Math.max(0.1, radiusKm);
    const angularDistance = safeRadiusKm / EARTH_RADIUS_KM;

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
      ring.push([Number(wrappedLng.toFixed(5)), Number(clampedLat.toFixed(5))]);
    }

    return {
      type: "Polygon",
      coordinates: [ring],
    };
  }

  /**
   * Generates a smooth great-circle arc LineString between two [lng, lat] points
   * using spherical linear interpolation (SLERP).
   */
  public createGreatCircleLineString(
    from: Coordinates,
    to: Coordinates,
    steps = 64,
  ): GeoJsonLineStringGeometry {
    const safeSteps = Math.max(8, Math.min(256, Math.floor(steps)));
    const lat1 = from[1] * DEG_TO_RAD;
    const lng1 = from[0] * DEG_TO_RAD;
    const lat2 = to[1] * DEG_TO_RAD;
    const lng2 = to[0] * DEG_TO_RAD;

    const x1 = Math.cos(lat1) * Math.cos(lng1);
    const y1 = Math.cos(lat1) * Math.sin(lng1);
    const z1 = Math.sin(lat1);

    const x2 = Math.cos(lat2) * Math.cos(lng2);
    const y2 = Math.cos(lat2) * Math.sin(lng2);
    const z2 = Math.sin(lat2);

    const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
    const omega = Math.acos(dot);

    if (omega < 1e-6) {
      return {
        type: "LineString",
        coordinates: [from, to],
      };
    }

    const sinOmega = Math.sin(omega);
    const coords: Coordinates[] = [];
    for (let i = 0; i <= safeSteps; i += 1) {
      const f = i / safeSteps;
      const a = Math.sin((1 - f) * omega) / sinOmega;
      const b = Math.sin(f * omega) / sinOmega;

      const x = a * x1 + b * x2;
      const y = a * y1 + b * y2;
      const z = a * z1 + b * z2;

      const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD_TO_DEG;
      const lng = Math.atan2(y, x) * RAD_TO_DEG;
      coords.push([Number(lng.toFixed(5)), Number(lat.toFixed(5))]);
    }

    return {
      type: "LineString",
      coordinates: coords,
    };
  }
}
