import { GeodesicGeometryTool } from "./GeodesicGeometryTool.ts";
import type { Coordinates, PlaceFeature } from "./place-schema.ts";
import type {
  StoryRouteBuildOptions,
  StoryRoutePlan,
  StoryRouteSegment,
  StoryRouteStop,
} from "./types.ts";

export const DEFAULT_STORY_SEGMENT_STEPS = 36;

/**
 * Layer 3 Domain Pure Specialized Tool (zero external dependencies):
 * Orders workspace places into a deterministic Trip Route / Story sequence
 * (tripDay -> tripOrder -> visitedDate -> createdAt), optionally filtered by
 * year or tag, and precomputes smooth great-circle arcs + cumulative distances.
 */
export class StoryRouteBuilder {
  private readonly geodesicTool: GeodesicGeometryTool;

  public constructor(
    geodesicTool: GeodesicGeometryTool = new GeodesicGeometryTool(),
  ) {
    this.geodesicTool = geodesicTool;
  }

  public buildRoute(
    places: readonly PlaceFeature[],
    options: StoryRouteBuildOptions = {},
  ): StoryRoutePlan {
    const filterYear = options.year ?? null;
    const filterTag =
      options.tag && options.tag.trim().length > 0 ? options.tag.trim() : null;
    const stepsPerSegment = Math.max(
      32,
      Math.min(48, Math.floor(options.stepsPerSegment ?? DEFAULT_STORY_SEGMENT_STEPS)),
    );

    const filtered = places.filter((place) => {
      if (filterYear !== null) {
        const yearStr = place.properties.visitedDate?.slice(0, 4);
        if (!yearStr || Number(yearStr) !== filterYear) {
          return false;
        }
      }
      if (filterTag !== null) {
        const normalizedTarget = filterTag.toLowerCase();
        const hasTag = place.properties.tags.some(
          (tag) => tag.trim().toLowerCase() === normalizedTarget,
        );
        if (!hasTag) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => this.comparePlaces(a, b));

    const stops: StoryRouteStop[] = [];
    const segments: StoryRouteSegment[] = [];
    let cumulativeDistanceKm = 0;

    for (let i = 0; i < sorted.length; i += 1) {
      const place = sorted[i]!;
      let segmentDistanceKm = 0;

      if (i > 0) {
        const prev = sorted[i - 1]!;
        const fromCoords: Coordinates = prev.geometry.coordinates;
        const toCoords: Coordinates = place.geometry.coordinates;
        segmentDistanceKm = Number(
          this.geodesicTool.haversineDistanceKm(fromCoords, toCoords).toFixed(2),
        );
        cumulativeDistanceKm = Number(
          (cumulativeDistanceKm + segmentDistanceKm).toFixed(2),
        );

        const arc = this.geodesicTool.createGreatCircleLineString(
          fromCoords,
          toCoords,
          stepsPerSegment,
        );
        segments.push({
          fromIndex: i - 1,
          toIndex: i,
          fromPlaceId: prev.id,
          toPlaceId: place.id,
          distanceKm: segmentDistanceKm,
          coordinates: arc.coordinates,
        });
      }

      stops.push({
        index: i,
        stopNumber: i + 1,
        place,
        segmentDistanceKm,
        cumulativeDistanceKm,
      });
    }

    return {
      stops,
      segments,
      totalDistanceKm: cumulativeDistanceKm,
      filterYear,
      filterTag,
    };
  }

  /**
   * Priority sort comparator:
   * 1. tripDay ascending (defined before undefined)
   * 2. tripOrder ascending (defined before undefined)
   * 3. visitedDate ascending (defined before undefined)
   * 4. createdAt ascending
   * 5. id ascending (stable tie-breaker)
   */
  public comparePlaces(a: PlaceFeature, b: PlaceFeature): number {
    const dayCmp = this.compareOptionalNumber(
      a.properties.tripDay,
      b.properties.tripDay,
    );
    if (dayCmp !== 0) {
      return dayCmp;
    }

    const orderCmp = this.compareOptionalNumber(
      a.properties.tripOrder,
      b.properties.tripOrder,
    );
    if (orderCmp !== 0) {
      return orderCmp;
    }

    const dateCmp = this.compareOptionalIsoString(
      a.properties.visitedDate,
      b.properties.visitedDate,
    );
    if (dateCmp !== 0) {
      return dateCmp;
    }

    const createdCmp = a.properties.createdAt.localeCompare(
      b.properties.createdAt,
    );
    if (createdCmp !== 0) {
      return createdCmp;
    }

    return a.id.localeCompare(b.id);
  }

  private compareOptionalNumber(
    a: number | undefined,
    b: number | undefined,
  ): number {
    const aHas = typeof a === "number" && Number.isFinite(a);
    const bHas = typeof b === "number" && Number.isFinite(b);
    if (aHas && bHas) {
      return a - b;
    }
    if (aHas) {
      return -1;
    }
    if (bHas) {
      return 1;
    }
    return 0;
  }

  private compareOptionalIsoString(
    a: string | undefined,
    b: string | undefined,
  ): number {
    const aHas = typeof a === "string" && a.trim().length > 0;
    const bHas = typeof b === "string" && b.trim().length > 0;
    if (aHas && bHas) {
      return a.localeCompare(b);
    }
    if (aHas) {
      return -1;
    }
    if (bHas) {
      return 1;
    }
    return 0;
  }
}
