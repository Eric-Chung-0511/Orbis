import {
  GeodesicGeometryTool,
  computeTravelEstimate,
  type Coordinates,
  type RadiusQueryResult,
  type SpatialOverlayFeatureCollection,
  type SpatialToolMode,
  type SpatialToolState,
} from "../domain/index.ts";

export const DEFAULT_RADIUS_BUFFER_KM = 250;
export const MIN_RADIUS_BUFFER_KM = 10;
export const MAX_RADIUS_BUFFER_KM = 2000;

/**
 * Layer 2 Coordinator:
 * Manages interactive spatial tools (`radius_query` & `distance_ruler`),
 * delegates spherical geometry calculations to GeodesicGeometryTool, and builds
 * clean GeoJSON overlay collections for MapEngineCoordinator.
 */
export class SpatialToolCoordinator {
  private readonly geodesic: GeodesicGeometryTool;
  private mode: SpatialToolMode = "none";
  private radiusCenter: Coordinates | null = null;
  private radiusKm = DEFAULT_RADIUS_BUFFER_KM;
  private radiusResult: RadiusQueryResult | null = null;
  private rulerStart: Coordinates | null = null;
  private rulerEnd: Coordinates | null = null;
  private rulerStartLabel: string | null = null;
  private rulerEndLabel: string | null = null;
  private rulerDistanceKm: number | null = null;
  private rulerDistanceMiles: number | null = null;
  private rulerRoadDistanceKm: number | null = null;
  private rulerRoadGeometry: readonly Coordinates[] | null = null;
  private rulerIsLoadingRoad = false;
  private rulerIsExactRoad = false;

  public constructor(
    geodesic: GeodesicGeometryTool = new GeodesicGeometryTool(),
  ) {
    this.geodesic = geodesic;
  }

  public getState(): SpatialToolState {
    return {
      mode: this.mode,
      radiusCenter: this.radiusCenter,
      radiusKm: this.radiusKm,
      radiusResult: this.radiusResult,
      ruler: {
        start: this.rulerStart,
        end: this.rulerEnd,
        startLabel: this.rulerStartLabel,
        endLabel: this.rulerEndLabel,
        distanceKm: this.rulerDistanceKm,
        distanceMiles: this.rulerDistanceMiles,
        roadDistanceKm: this.rulerRoadDistanceKm,
        isLoadingRoad: this.rulerIsLoadingRoad,
        isExactRoad: this.rulerIsExactRoad,
      },
    };
  }

  public getMode(): SpatialToolMode {
    return this.mode;
  }

  public isActive(): boolean {
    return this.mode !== "none";
  }

  public setMode(mode: SpatialToolMode): SpatialToolState {
    if (mode === this.mode || mode === "none") {
      return this.clear();
    }

    this.mode = mode;
    this.radiusCenter = null;
    this.radiusResult = null;
    this.rulerStart = null;
    this.rulerEnd = null;
    this.rulerStartLabel = null;
    this.rulerEndLabel = null;
    this.rulerDistanceKm = null;
    this.rulerDistanceMiles = null;
    this.rulerRoadDistanceKm = null;
    this.rulerRoadGeometry = null;
    this.rulerIsLoadingRoad = false;
    this.rulerIsExactRoad = false;
    return this.getState();
  }

  public clear(): SpatialToolState {
    this.mode = "none";
    this.radiusCenter = null;
    this.radiusResult = null;
    this.rulerStart = null;
    this.rulerEnd = null;
    this.rulerStartLabel = null;
    this.rulerEndLabel = null;
    this.rulerDistanceKm = null;
    this.rulerDistanceMiles = null;
    this.rulerRoadDistanceKm = null;
    this.rulerRoadGeometry = null;
    this.rulerIsLoadingRoad = false;
    this.rulerIsExactRoad = false;
    return this.getState();
  }

  public setRadiusKm(km: number): SpatialToolState {
    const clamped = Math.max(
      MIN_RADIUS_BUFFER_KM,
      Math.min(MAX_RADIUS_BUFFER_KM, Math.round(km)),
    );
    this.radiusKm = clamped;
    return this.getState();
  }

  public setRadiusResult(result: RadiusQueryResult | null): SpatialToolState {
    this.radiusResult = result;
    return this.getState();
  }

  public resetRuler(): SpatialToolState {
    this.rulerStart = null;
    this.rulerEnd = null;
    this.rulerStartLabel = null;
    this.rulerEndLabel = null;
    this.rulerDistanceKm = null;
    this.rulerDistanceMiles = null;
    this.rulerRoadDistanceKm = null;
    this.rulerRoadGeometry = null;
    this.rulerIsLoadingRoad = false;
    this.rulerIsExactRoad = false;
    return this.getState();
  }

  /**
   * Explicitly sets either endpoint A ("start") or B ("end") from place search,
   * GPS location, or a saved pocket-list item, recomputing metrics when both
   * endpoints are present.
   */
  public setRulerEndpoint(
    which: "start" | "end",
    coordinates: Coordinates,
    label?: string | null,
  ): SpatialToolState {
    this.mode = "distance_ruler";
    this.radiusCenter = null;
    this.radiusResult = null;
    const cleanLabel = label?.trim() ? label.trim() : null;

    if (which === "start") {
      this.rulerStart = coordinates;
      this.rulerStartLabel = cleanLabel;
    } else {
      this.rulerEnd = coordinates;
      this.rulerEndLabel = cleanLabel;
    }

    this.recomputeRulerEstimatedMetrics();
    return this.getState();
  }

  public swapRulerEndpoints(): SpatialToolState {
    const prevStart = this.rulerStart;
    const prevStartLabel = this.rulerStartLabel;
    this.rulerStart = this.rulerEnd;
    this.rulerStartLabel = this.rulerEndLabel;
    this.rulerEnd = prevStart;
    this.rulerEndLabel = prevStartLabel;
    this.recomputeRulerEstimatedMetrics();
    return this.getState();
  }

  private recomputeRulerEstimatedMetrics(): void {
    this.rulerRoadGeometry = null;
    this.rulerIsLoadingRoad = false;
    this.rulerIsExactRoad = false;
    if (this.rulerStart && this.rulerEnd) {
      const km = this.geodesic.haversineDistanceKm(
        this.rulerStart,
        this.rulerEnd,
      );
      this.rulerDistanceKm = Number(km.toFixed(2));
      this.rulerDistanceMiles = Number(
        this.geodesic.kmToMiles(km).toFixed(2),
      );
      this.rulerRoadDistanceKm = computeTravelEstimate(km).roadEstimateKm;
    } else {
      this.rulerDistanceKm = null;
      this.rulerDistanceMiles = null;
      this.rulerRoadDistanceKm = null;
    }
  }

  public setRulerLoadingRoad(loading: boolean): SpatialToolState {
    this.rulerIsLoadingRoad = loading;
    return this.getState();
  }

  public setRulerRoadRoute(
    roadDistanceKm: number | null,
    geometry: readonly Coordinates[] | null,
  ): SpatialToolState {
    this.rulerIsLoadingRoad = false;
    if (
      roadDistanceKm !== null &&
      Number.isFinite(roadDistanceKm) &&
      geometry &&
      geometry.length >= 2
    ) {
      this.rulerRoadDistanceKm = Number(roadDistanceKm.toFixed(2));
      this.rulerRoadGeometry = geometry;
      this.rulerIsExactRoad = true;
    } else {
      this.rulerRoadGeometry = null;
      this.rulerIsExactRoad = false;
    }
    return this.getState();
  }

  /**
   * Handles a map click while a spatial tool is active.
   * Returns whether a radius query should be executed.
   */
  public handleMapClick(coordinates: Coordinates): {
    readonly state: SpatialToolState;
    readonly needsRadiusQuery: boolean;
  } {
    if (this.mode === "radius_query") {
      this.radiusCenter = coordinates;
      return { state: this.getState(), needsRadiusQuery: true };
    }

    if (this.mode === "distance_ruler") {
      if (!this.rulerStart || (this.rulerStart && this.rulerEnd)) {
        this.rulerStart = coordinates;
        this.rulerStartLabel = `${coordinates[1].toFixed(4)}, ${coordinates[0].toFixed(4)}`;
        this.rulerEnd = null;
        this.rulerEndLabel = null;
        this.recomputeRulerEstimatedMetrics();
      } else {
        this.rulerEnd = coordinates;
        this.rulerEndLabel = `${coordinates[1].toFixed(4)}, ${coordinates[0].toFixed(4)}`;
        this.recomputeRulerEstimatedMetrics();
      }
      return { state: this.getState(), needsRadiusQuery: false };
    }

    return { state: this.getState(), needsRadiusQuery: false };
  }

  /**
   * Builds the GeoJSON overlay features (buffer polygon, center marker, great-circle
   * ruler line, A/B markers, and midpoint label) rendered by SpatialOverlayRenderer.
   */
  public buildOverlayGeoJson(): SpatialOverlayFeatureCollection {
    const features: Array<{
      readonly type: "Feature";
      readonly geometry:
        | { readonly type: "Polygon"; readonly coordinates: readonly (readonly Coordinates[])[] }
        | { readonly type: "LineString"; readonly coordinates: readonly Coordinates[] }
        | { readonly type: "Point"; readonly coordinates: Coordinates };
      readonly properties: Readonly<Record<string, string | number>>;
    }> = [];

    if (this.mode === "radius_query" && this.radiusCenter) {
      const circle = this.geodesic.createCirclePolygon(
        this.radiusCenter,
        this.radiusKm,
        64,
      );
      features.push({
        type: "Feature",
        geometry: circle,
        properties: {
          kind: "radius_circle",
          radiusKm: this.radiusKm,
        },
      });
      features.push({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: this.radiusCenter,
        },
        properties: {
          kind: "radius_center",
          label: `${this.radiusKm} km`,
        },
      });
    }

    if (this.mode === "distance_ruler" && this.rulerStart) {
      features.push({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: this.rulerStart,
        },
        properties: {
          kind: "ruler_point",
          label: "A",
        },
      });

      if (this.rulerEnd) {
        const lineGeometry =
          this.rulerRoadGeometry && this.rulerRoadGeometry.length >= 2
            ? {
                type: "LineString" as const,
                coordinates: this.rulerRoadGeometry,
              }
            : this.geodesic.createGreatCircleLineString(
                this.rulerStart,
                this.rulerEnd,
                64,
              );
        const displayRoadKm =
          this.rulerRoadDistanceKm ?? this.rulerDistanceKm ?? 0;
        const displayRoadLabel =
          displayRoadKm < 1
            ? `${Math.round(displayRoadKm * 1000)} m`
            : `${displayRoadKm.toFixed(1)} km`;

        features.push({
          type: "Feature",
          geometry: lineGeometry,
          properties: {
            kind: "ruler_line",
            distanceKm: displayRoadKm,
          },
        });
        features.push({
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: this.rulerEnd,
          },
          properties: {
            kind: "ruler_point",
            label: "B",
          },
        });

        const midIdx = Math.floor(lineGeometry.coordinates.length / 2);
        const midCoord = lineGeometry.coordinates[midIdx] ?? this.rulerEnd;
        features.push({
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: midCoord,
          },
          properties: {
            kind: "ruler_midpoint",
            label: this.rulerIsExactRoad
              ? displayRoadLabel
              : `~${displayRoadLabel}`,
          },
        });
      }
    }

    return {
      type: "FeatureCollection",
      features,
    };
  }
}
