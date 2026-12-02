import type { Coordinates } from "./place-schema.ts";

export interface SolarTerminatorGeometryResult {
  readonly computedAtIso: string;
  readonly subsolarPoint: Coordinates;
  readonly solarDeclinationDeg: number;
  readonly nightPolygon: {
    readonly type: "Polygon";
    readonly coordinates: readonly (readonly Coordinates[])[];
  };
  readonly terminatorLine: {
    readonly type: "LineString";
    readonly coordinates: readonly Coordinates[];
  };
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const POLAR_CAP_LAT = 85;

function normalizeDegrees360(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

function normalizeLongitude(deg: number): number {
  let lng = ((deg + 180) % 360 + 360) % 360 - 180;
  if (lng === -180 && deg > 0) {
    lng = 180;
  }
  return Number(lng.toFixed(4));
}

/**
 * Layer 3 Specialized Domain Tool:
 * Pure astronomical math (zero external API or library dependencies) that computes
 * the real-time subsolar point, day/night terminator curve, and global night-shadow
 * GeoJSON Polygon from any UTC timestamp.
 */
export class SolarTerminatorCalculator {
  public compute(
    date: Date = new Date(),
    stepDegrees = 2,
  ): SolarTerminatorGeometryResult {
    const safeStep = Math.max(1, Math.min(10, Math.round(stepDegrees)));
    const julianDay = date.getTime() / 86_400_000 + 2_440_587.5;
    const daysSinceJ2000 = julianDay - 2_451_545.0;

    // Mean solar longitude & mean anomaly (degrees)
    const meanLongitudeDeg = normalizeDegrees360(
      280.46 + 0.9856474 * daysSinceJ2000,
    );
    const meanAnomalyRad =
      normalizeDegrees360(357.528 + 0.9856003 * daysSinceJ2000) * DEG_TO_RAD;

    // Ecliptic longitude & obliquity of the ecliptic
    const eclipticLonRad =
      (meanLongitudeDeg +
        1.915 * Math.sin(meanAnomalyRad) +
        0.02 * Math.sin(2 * meanAnomalyRad)) *
      DEG_TO_RAD;
    const obliquityRad = (23.439 - 0.0000004 * daysSinceJ2000) * DEG_TO_RAD;

    // Solar declination (rad) & right ascension (rad)
    const sinDecl = Math.sin(obliquityRad) * Math.sin(eclipticLonRad);
    const declinationRad = Math.asin(Math.max(-1, Math.min(1, sinDecl)));
    const rightAscensionRad = Math.atan2(
      Math.cos(obliquityRad) * Math.sin(eclipticLonRad),
      Math.cos(eclipticLonRad),
    );

    // Greenwich Mean Sidereal Time (deg) -> subsolar longitude
    const gmstDeg = normalizeDegrees360(
      280.46061837 + 360.98564736629 * daysSinceJ2000,
    );
    const subsolarLng = normalizeLongitude(
      rightAscensionRad * RAD_TO_DEG - gmstDeg,
    );
    const subsolarLat = Number((declinationRad * RAD_TO_DEG).toFixed(4));

    // Avoid division-by-zero singularity exactly at the equinoxes
    const tanDecl = Math.tan(declinationRad);
    const safeTanDecl =
      Math.abs(tanDecl) < 1e-5 ? (tanDecl < 0 ? -1e-5 : 1e-5) : tanDecl;

    const lineCoords: Coordinates[] = [];
    for (let lng = -180; lng <= 180; lng += safeStep) {
      const hourAngleRad = (lng - subsolarLng) * DEG_TO_RAD;
      const latDeg = Math.atan(-Math.cos(hourAngleRad) / safeTanDecl) * RAD_TO_DEG;
      const clampedLat = Math.max(
        -POLAR_CAP_LAT,
        Math.min(POLAR_CAP_LAT, latDeg),
      );
      lineCoords.push([lng, Number(clampedLat.toFixed(4))]);
    }
    if (lineCoords[lineCoords.length - 1]?.[0] !== 180) {
      const hourAngleRad = (180 - subsolarLng) * DEG_TO_RAD;
      const latDeg = Math.atan(-Math.cos(hourAngleRad) / safeTanDecl) * RAD_TO_DEG;
      lineCoords.push([
        180,
        Number(
          Math.max(-POLAR_CAP_LAT, Math.min(POLAR_CAP_LAT, latDeg)).toFixed(4),
        ),
      ]);
    }

    // Northern summer (decl >= 0) -> South Pole is dark; Northern winter -> North Pole is dark
    const darkPoleLat = declinationRad >= 0 ? -POLAR_CAP_LAT : POLAR_CAP_LAT;
    const ring: Coordinates[] = [
      ...lineCoords,
      [180, darkPoleLat],
      [-180, darkPoleLat],
      lineCoords[0]!,
    ];

    return {
      computedAtIso: date.toISOString(),
      subsolarPoint: [subsolarLng, subsolarLat],
      solarDeclinationDeg: subsolarLat,
      nightPolygon: {
        type: "Polygon",
        coordinates: [ring],
      },
      terminatorLine: {
        type: "LineString",
        coordinates: lineCoords,
      },
    };
  }
}
