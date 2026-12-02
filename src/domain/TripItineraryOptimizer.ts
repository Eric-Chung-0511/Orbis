import { computeDistanceMeters } from "./PlaceMemoryMatcher.ts";
import {
  computeTravelEstimate,
  getMinutesForTravelMode,
  type TravelEstimate,
  type TripTravelMode,
} from "./TravelEstimateCalculator.ts";
import type { PlaceFeature } from "./place-schema.ts";

export interface TripPlanLeg {
  readonly fromPlaceId: string;
  readonly toPlaceId: string;
  readonly distanceKm: number;
  readonly estimate: TravelEstimate;
  readonly durationMinutes: number;
}

export interface TripPlanMetrics {
  readonly legs: readonly TripPlanLeg[];
  readonly totalDistanceKm: number;
  readonly totalDurationMinutes: number;
}

function legDistanceMeters(a: PlaceFeature, b: PlaceFeature): number {
  return computeDistanceMeters(a.geometry.coordinates, b.geometry.coordinates);
}

function totalPathMeters(stops: readonly PlaceFeature[]): number {
  let sum = 0;
  for (let i = 0; i < stops.length - 1; i += 1) {
    sum += legDistanceMeters(stops[i]!, stops[i + 1]!);
  }
  return sum;
}

/**
 * Pure domain day-trip route optimizer (zero external APIs, millisecond runtime):
 * Preserves the first stop as the starting anchor, constructs an initial open
 * path via Nearest-Neighbor, and refines it with 2-opt segment reversals to
 * eliminate backtracking and crossings.
 */
export function optimizeTripStopOrder(
  stops: readonly PlaceFeature[],
): PlaceFeature[] {
  if (stops.length <= 2) {
    return [...stops];
  }

  // Step 1: Nearest-Neighbor open path anchored at stops[0]
  const remaining = stops.slice(1);
  const route: PlaceFeature[] = [stops[0]!];

  while (remaining.length > 0) {
    const current = route[route.length - 1]!;
    let nearestIdx = 0;
    let nearestDist = Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const dist = legDistanceMeters(current, remaining[i]!);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestIdx = i;
      }
    }
    route.push(remaining.splice(nearestIdx, 1)[0]!);
  }

  // Step 2: 2-opt refinement on open path (keeping index 0 fixed)
  if (route.length >= 4) {
    let improved = true;
    let iterations = 0;
    while (improved && iterations < 40) {
      improved = false;
      iterations += 1;
      for (let i = 1; i < route.length - 1; i += 1) {
        for (let k = i + 1; k < route.length; k += 1) {
          const candidate = [
            ...route.slice(0, i),
            ...route.slice(i, k + 1).reverse(),
            ...route.slice(k + 1),
          ];
          if (totalPathMeters(candidate) + 1 < totalPathMeters(route)) {
            route.splice(0, route.length, ...candidate);
            improved = true;
          }
        }
      }
    }
  }

  return route;
}

/**
 * Computes per-leg distances, walking/cycling/driving estimates, and route totals
 * for an ordered sequence of day-trip stops.
 */
export function computeTripPlanMetrics(
  stops: readonly PlaceFeature[],
  travelMode: TripTravelMode,
): TripPlanMetrics {
  const legs: TripPlanLeg[] = [];
  let totalDistanceKm = 0;
  let totalDurationMinutes = 0;

  for (let i = 0; i < stops.length - 1; i += 1) {
    const from = stops[i]!;
    const to = stops[i + 1]!;
    const distanceKm = Number(
      (legDistanceMeters(from, to) / 1000).toFixed(2),
    );
    const estimate = computeTravelEstimate(distanceKm);
    const durationMinutes = getMinutesForTravelMode(estimate, travelMode);
    legs.push({
      fromPlaceId: from.id,
      toPlaceId: to.id,
      distanceKm,
      estimate,
      durationMinutes,
    });
    totalDistanceKm += distanceKm;
    totalDurationMinutes += durationMinutes;
  }

  return {
    legs,
    totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
    totalDurationMinutes,
  };
}
