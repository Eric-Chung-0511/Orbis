import type {
  Coordinates,
  PlaceFeature,
  VisitLogEntry,
} from "./place-schema.ts";

const EARTH_RADIUS_METERS = 6_371_000;
const SAME_BUILDING_RADIUS_METERS = 35;
const SAME_TITLE_RADIUS_METERS = 150;

/**
 * Computes great-circle distance in meters between two [lng, lat] points.
 */
export function computeDistanceMeters(
  a: Coordinates,
  b: Coordinates,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function normalizeTitleForComparison(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s\-_.,·・()（）「」『』【】]/g, "");
}

/**
 * Finds an already-saved place in the active workspace that corresponds to the
 * inspected map point (either within 35 m or within 150 m with a matching title),
 * preventing duplicate pins when users tap a previously bookmarked venue.
 */
export function findMatchingSavedPlace(
  coordinates: Coordinates,
  title: string,
  places: readonly PlaceFeature[],
): PlaceFeature | null {
  if (places.length === 0) {
    return null;
  }

  const normalizedQueryTitle = normalizeTitleForComparison(title);
  let bestMatch: PlaceFeature | null = null;
  let bestScore = Infinity;

  for (const place of places) {
    const distance = computeDistanceMeters(
      coordinates,
      place.geometry.coordinates,
    );
    if (distance > SAME_TITLE_RADIUS_METERS) {
      continue;
    }

    const normalizedPlaceTitle = normalizeTitleForComparison(
      place.properties.title,
    );
    const hasTitleOverlap =
      normalizedQueryTitle.length >= 2 &&
      normalizedPlaceTitle.length >= 2 &&
      (normalizedPlaceTitle.includes(normalizedQueryTitle) ||
        normalizedQueryTitle.includes(normalizedPlaceTitle));

    if (distance <= SAME_BUILDING_RADIUS_METERS || hasTitleOverlap) {
      const score = hasTitleOverlap ? distance * 0.5 : distance;
      if (score < bestScore) {
        bestScore = score;
        bestMatch = place;
      }
    }
  }

  return bestMatch;
}

/**
 * Returns the deduplicated union of companions recorded directly on the place
 * and across all of its visit log entries.
 */
export function collectPlaceCompanions(place: PlaceFeature): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const name of place.properties.companions ?? []) {
    const clean = name.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }

  for (const log of place.properties.visitLogs ?? []) {
    for (const name of log.companions ?? []) {
      const clean = name.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        result.push(clean);
      }
    }
  }

  return result;
}

/**
 * Returns the effective visit count for a place:
 * - Number of structured visit logs if at least one exists
 * - 1 if the place is marked visited with no explicit log entries yet
 * - 0 for wishlist places with no visit logs
 */
export function getEffectiveVisitCount(place: PlaceFeature): number {
  const logCount = place.properties.visitLogs?.length ?? 0;
  if (logCount > 0) {
    return logCount;
  }
  return place.properties.status === "visited" ? 1 : 0;
}

/**
 * Sorts visit logs newest-date-first without mutating the input array.
 */
export function sortVisitLogsDescending(
  logs: readonly VisitLogEntry[],
): VisitLogEntry[] {
  return [...logs].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Formats a local calendar date offset from today (0 = today, -1 = yesterday)
 * into canonical YYYY-MM-DD format.
 */
export function formatLocalIsoDate(
  daysOffset = 0,
  now: Date = new Date(),
): string {
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + daysOffset,
  );
  const year = target.getFullYear();
  const month = String(target.getMonth() + 1).padStart(2, "0");
  const day = String(target.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
