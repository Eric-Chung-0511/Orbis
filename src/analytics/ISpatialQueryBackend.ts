import type { PlaceFeature } from "../domain/place-schema.ts";
import type {
  DimensionBucket,
  MetricAggregate,
  OverlayComparisonRow,
  OverlayWorkspaceDataset,
  ProximityMatch,
  RadiusQueryResult,
  SpatialEngineName,
  ViewportBounds,
} from "../domain/types.ts";

export type SpatialTableName = "primary_places" | "overlay_places";

export interface SpatialSummaryQuery {
  readonly bounds: ViewportBounds | null;
  readonly metricFields: readonly string[];
}

export interface SpatialSummaryQueryResult {
  readonly totalPlaces: number;
  readonly uniqueCountries: number;
  readonly uniqueRegions: number;
  readonly metricAggregates: readonly MetricAggregate[];
}

export interface DimensionBreakdownQuery {
  readonly bounds: ViewportBounds | null;
  readonly dimensionField: string;
  readonly metricField?: string | null;
  readonly limit: number;
}

export interface OverlayCrossCompareQuery {
  readonly bounds: ViewportBounds | null;
  readonly dimensionField: "stateOrRegion" | "countryCode";
  readonly metricField?: string | null;
  readonly limit: number;
}

export interface ProximityQuery {
  readonly bounds: ViewportBounds | null;
  readonly maxDistanceKm: number;
  readonly limit: number;
}

export interface RadiusBufferQuery {
  readonly centerLng: number;
  readonly centerLat: number;
  readonly radiusKm: number;
  readonly metricFields: readonly string[];
}

export interface ParameterizedSqlFragment {
  readonly sql: string;
  readonly params: readonly number[];
}

const SAFE_IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]{0,59}$/;

/**
 * Security helper enforcing strict identifier allow-listing and parameterized SQL clauses
 * to guarantee zero SQL injection across DuckDB-WASM queries.
 */
export class SpatialSqlGuard {
  public static assertSafeIdentifier(identifier: string): string {
    const trimmed = identifier.trim();
    if (!SAFE_IDENTIFIER_REGEX.test(trimmed)) {
      throw new Error(
        `Unsafe SQL identifier rejected: "${identifier}". Identifiers must match /^[a-zA-Z_][a-zA-Z0-9_]{0,59}$/.`,
      );
    }
    return trimmed;
  }

  public static assertPositiveLimit(limit: number): number {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new Error(
        `Invalid SQL limit "${limit}". Limit must be an integer between 1 and 1000.`,
      );
    }
    return limit;
  }

  public static buildBboxWhereClause(
    bounds: ViewportBounds | null,
    tableAlias?: string,
  ): ParameterizedSqlFragment {
    if (!bounds) {
      return { sql: "1 = 1", params: [] };
    }

    const prefix = tableAlias
      ? `${this.assertSafeIdentifier(tableAlias)}.`
      : "";
    const values = [bounds.west, bounds.south, bounds.east, bounds.north];
    if (!values.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new Error("Viewport bounds must contain finite numeric coordinates.");
    }

    if (bounds.west <= bounds.east) {
      return {
        sql: `${prefix}lat BETWEEN ? AND ? AND ${prefix}lng BETWEEN ? AND ?`,
        params: [bounds.south, bounds.north, bounds.west, bounds.east],
      };
    }

    // Anti-meridian wrap (west > east)
    return {
      sql: `${prefix}lat BETWEEN ? AND ? AND (${prefix}lng >= ? OR ${prefix}lng <= ?)`,
      params: [bounds.south, bounds.north, bounds.west, bounds.east],
    };
  }
}

/**
 * Unified Layer 3 contract implemented by both DuckDbWasmBackend (browser)
 * and InMemoryFallbackBackend (Node/Vitest or restricted environments).
 */
export interface ISpatialQueryBackend {
  readonly engineName: SpatialEngineName;
  initialize(): Promise<void>;
  syncPrimaryPlaces(places: readonly PlaceFeature[]): Promise<void>;
  syncOverlayDatasets(overlays: readonly OverlayWorkspaceDataset[]): Promise<void>;
  queryMetricsSummary(query: SpatialSummaryQuery): Promise<SpatialSummaryQueryResult>;
  queryDimensionBreakdown(query: DimensionBreakdownQuery): Promise<DimensionBucket[]>;
  queryOverlayCrossCompare(
    query: OverlayCrossCompareQuery,
  ): Promise<OverlayComparisonRow[]>;
  queryProximityPairs(query: ProximityQuery): Promise<ProximityMatch[]>;
  queryWithinRadius(query: RadiusBufferQuery): Promise<RadiusQueryResult>;
  dispose(): Promise<void>;
}
