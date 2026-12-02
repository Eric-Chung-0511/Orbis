export type RecommendedTravelMode =
  | "walk"
  | "bike_or_bus"
  | "transit_or_drive";

export type TripTravelMode = "walk" | "bike" | "drive";

export interface TravelEstimate {
  readonly straightLineKm: number;
  readonly roadEstimateKm: number;
  readonly roadEstimateMeters: number;
  readonly walkMinutes: number;
  readonly bikeMinutes: number;
  readonly driveMinutes: number;
  readonly recommendedMode: RecommendedTravelMode;
  readonly isExactRoad?: boolean;
}

export interface MapScaleBarSpec {
  readonly meters: number;
  readonly label: string;
  readonly widthPx: number;
}

const URBAN_DETOUR_FACTOR = 1.25;
const WALK_SPEED_KMH = 4.5;
const BIKE_SPEED_KMH = 13;
const URBAN_DRIVE_SPEED_KMH = 26;
const INTERCITY_DRIVE_SPEED_KMH = 52;

const NICE_SCALE_METERS: readonly number[] = [
  5,
  10,
  20,
  50,
  100,
  200,
  500,
  1_000,
  2_000,
  5_000,
  10_000,
  20_000,
  50_000,
  100_000,
  200_000,
  500_000,
  1_000_000,
  2_000_000,
  5_000_000,
];

/**
 * Computes realistic walking, cycling (YouBike), and driving durations directly
 * from an already-measured street/road distance (e.g. from OSRM routing) without
 * applying an extra detour multiplier.
 */
export function computeTravelEstimateFromRoadKm(
  roadKm: number,
  straightLineKm?: number,
): TravelEstimate {
  const safeRoadKm =
    Number.isFinite(roadKm) && roadKm > 0 ? roadKm : 0;
  const roundedRoadKm = Number(safeRoadKm.toFixed(2));
  const roadEstimateMeters = Math.round(safeRoadKm * 1000);
  const driveSpeed =
    safeRoadKm > 15 ? INTERCITY_DRIVE_SPEED_KMH : URBAN_DRIVE_SPEED_KMH;

  const walkMinutes =
    safeRoadKm === 0
      ? 0
      : Math.max(1, Math.round((safeRoadKm / WALK_SPEED_KMH) * 60));
  const bikeMinutes =
    safeRoadKm === 0
      ? 0
      : Math.max(1, Math.round((safeRoadKm / BIKE_SPEED_KMH) * 60));
  const driveMinutes =
    safeRoadKm === 0
      ? 0
      : Math.max(1, Math.round((safeRoadKm / driveSpeed) * 60));

  const recommendedMode: RecommendedTravelMode =
    safeRoadKm < 1.1
      ? "walk"
      : safeRoadKm <= 3.1
        ? "bike_or_bus"
        : "transit_or_drive";

  return {
    straightLineKm: Number(
      (straightLineKm !== undefined && Number.isFinite(straightLineKm)
        ? straightLineKm
        : safeRoadKm / URBAN_DETOUR_FACTOR
      ).toFixed(2),
    ),
    roadEstimateKm: roundedRoadKm,
    roadEstimateMeters,
    walkMinutes,
    bikeMinutes,
    driveMinutes,
    recommendedMode,
    isExactRoad: true,
  };
}

/**
 * Pure domain calculator:
 * Estimates practical door-to-door walking, cycling (YouBike), and driving
 * durations from a straight-line geodesic distance (applying a 1.25x urban
 * street detour factor) and recommends the most practical transit mode.
 */
export function computeTravelEstimate(straightLineKm: number): TravelEstimate {
  const safeKm =
    Number.isFinite(straightLineKm) && straightLineKm > 0 ? straightLineKm : 0;
  const roadEstimateKm = Number((safeKm * URBAN_DETOUR_FACTOR).toFixed(2));
  const roadEstimateMeters = Math.round(safeKm * URBAN_DETOUR_FACTOR * 1000);
  const driveSpeed =
    roadEstimateKm > 15 ? INTERCITY_DRIVE_SPEED_KMH : URBAN_DRIVE_SPEED_KMH;

  const walkMinutes =
    safeKm === 0 ? 0 : Math.max(1, Math.round((roadEstimateKm / WALK_SPEED_KMH) * 60));
  const bikeMinutes =
    safeKm === 0 ? 0 : Math.max(1, Math.round((roadEstimateKm / BIKE_SPEED_KMH) * 60));
  const driveMinutes =
    safeKm === 0 ? 0 : Math.max(1, Math.round((roadEstimateKm / driveSpeed) * 60));

  const recommendedMode: RecommendedTravelMode =
    safeKm < 0.9
      ? "walk"
      : safeKm <= 2.5
        ? "bike_or_bus"
        : "transit_or_drive";

  return {
    straightLineKm: Number(safeKm.toFixed(2)),
    roadEstimateKm,
    roadEstimateMeters,
    walkMinutes,
    bikeMinutes,
    driveMinutes,
    recommendedMode,
    isExactRoad: false,
  };
}

/**
 * Picks the estimated duration in minutes for the selected travel mode.
 */
export function getMinutesForTravelMode(
  estimate: TravelEstimate,
  mode: TripTravelMode,
): number {
  switch (mode) {
    case "bike":
      return estimate.bikeMinutes;
    case "drive":
      return estimate.driveMinutes;
    case "walk":
    default:
      return estimate.walkMinutes;
  }
}

/**
 * Pure Web Mercator metric scale bar calculator.
 * Computes the crispest human-readable metric bar (`50 m`, `200 m`, `1 km`, ...)
 * fitting inside `maxWidthPx` at the active zoom level and latitude.
 */
export function computeMapScaleBar(
  zoom: number,
  latitudeDeg: number,
  maxWidthPx = 112,
): MapScaleBarSpec {
  const clampedZoom = Number.isFinite(zoom)
    ? Math.max(0, Math.min(22, zoom))
    : 2;
  const clampedLat = Number.isFinite(latitudeDeg)
    ? Math.max(-85, Math.min(85, latitudeDeg))
    : 0;
  const cosLat = Math.max(0.08, Math.cos((clampedLat * Math.PI) / 180));
  const metersPerPixel = (156_543.03392 * cosLat) / Math.pow(2, clampedZoom);
  const maxMeters = metersPerPixel * Math.max(40, maxWidthPx);

  let chosen = NICE_SCALE_METERS[0]!;
  for (const step of NICE_SCALE_METERS) {
    if (step <= maxMeters) {
      chosen = step;
    } else {
      break;
    }
  }

  const widthPx = Math.max(
    28,
    Math.min(maxWidthPx, Math.round(chosen / metersPerPixel)),
  );
  const label =
    chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;

  return {
    meters: chosen,
    label,
    widthPx,
  };
}
