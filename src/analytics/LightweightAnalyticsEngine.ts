import { GeodesicGeometryTool } from "../domain/GeodesicGeometryTool.ts";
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
import {
  SpatialSqlGuard,
  type DimensionBreakdownQuery,
  type ISpatialQueryBackend,
  type OverlayCrossCompareQuery,
  type ProximityQuery,
  type RadiusBufferQuery,
  type SpatialSummaryQuery,
  type SpatialSummaryQueryResult,
} from "./ISpatialQueryBackend.ts";

interface IndexedOverlayFeature {
  readonly workspaceId: string;
  readonly feature: PlaceFeature;
}

/**
 * Layer 3 Specialized Tool:
 * Zero-dependency pure TypeScript/JS spatial aggregation engine implementing
 * the exact same `ISpatialQueryBackend` contract as `DuckDbWasmBackend`.
 *
 * Used by the read-only `viewer` build (`VITE_APP_MODE=viewer`) so static
 * deployments (such as Cloudflare Pages) ship with zero `.wasm` binaries and
 * zero external CDN dependencies while preserving full KPI, Top-N ranking,
 * viewport bbox sync, cross-filtering, overlay comparison, and radius query
 * parity with the Studio DuckDB-WASM backend.
 */
export class LightweightAnalyticsEngine implements ISpatialQueryBackend {
  public readonly engineName: SpatialEngineName = "LightweightAnalytics";

  private readonly geodesic = new GeodesicGeometryTool();
  private primaryPlaces: PlaceFeature[] = [];
  private overlayFeatures: IndexedOverlayFeature[] = [];

  public async initialize(): Promise<void> {
    // Pure in-memory JS engine; ready synchronously with zero WASM/Worker overhead.
  }

  public async syncPrimaryPlaces(
    places: readonly PlaceFeature[],
  ): Promise<void> {
    this.primaryPlaces = [...places];
  }

  public async syncOverlayDatasets(
    overlays: readonly OverlayWorkspaceDataset[],
  ): Promise<void> {
    const flattened: IndexedOverlayFeature[] = [];
    for (const overlay of overlays) {
      for (const feature of overlay.places) {
        flattened.push({ workspaceId: overlay.workspaceId, feature });
      }
    }
    this.overlayFeatures = flattened;
  }

  public async queryMetricsSummary(
    query: SpatialSummaryQuery,
  ): Promise<SpatialSummaryQueryResult> {
    const scoped = this.filterByBounds(this.primaryPlaces, query.bounds);
    const countries = new Set<string>();
    const regions = new Set<string>();

    for (const feature of scoped) {
      countries.add(feature.properties.countryCode);
      const region = feature.properties.stateOrRegion;
      if (region && region.length > 0) {
        regions.add(region);
      }
    }

    const metricAggregates = this.aggregateMetricFields(
      scoped,
      query.metricFields,
    );

    return {
      totalPlaces: scoped.length,
      uniqueCountries: countries.size,
      uniqueRegions: regions.size,
      metricAggregates,
    };
  }

  public async queryDimensionBreakdown(
    query: DimensionBreakdownQuery,
  ): Promise<DimensionBucket[]> {
    const safeDim = SpatialSqlGuard.assertSafeIdentifier(query.dimensionField);
    const safeMetric = query.metricField
      ? SpatialSqlGuard.assertSafeIdentifier(query.metricField)
      : null;
    const safeLimit = SpatialSqlGuard.assertPositiveLimit(query.limit);

    const scoped = this.filterByBounds(this.primaryPlaces, query.bounds);
    return this.buildDimensionBuckets(
      scoped,
      (feature) => this.extractDimensionValue(feature, safeDim),
      safeMetric,
      safeLimit,
    );
  }

  public async queryOverlayCrossCompare(
    query: OverlayCrossCompareQuery,
  ): Promise<OverlayComparisonRow[]> {
    const safeDim = SpatialSqlGuard.assertSafeIdentifier(query.dimensionField);
    const safeMetric = query.metricField
      ? SpatialSqlGuard.assertSafeIdentifier(query.metricField)
      : null;
    const safeLimit = SpatialSqlGuard.assertPositiveLimit(query.limit);

    const primaryScoped = this.filterByBounds(this.primaryPlaces, query.bounds);
    const overlayScoped = this.overlayFeatures.filter((item) =>
      this.isInsideBounds(item.feature, query.bounds),
    );

    const rows = new Map<
      string,
      {
        primaryCount: number;
        overlayCount: number;
        primaryMetricSum: number;
        overlayMetricSum: number;
      }
    >();

    for (const feature of primaryScoped) {
      const key = this.extractDimensionValue(feature, safeDim);
      if (!key) {
        continue;
      }
      const entry = rows.get(key) ?? {
        primaryCount: 0,
        overlayCount: 0,
        primaryMetricSum: 0,
        overlayMetricSum: 0,
      };
      entry.primaryCount += 1;
      entry.primaryMetricSum += this.extractFiniteMetric(feature, safeMetric);
      rows.set(key, entry);
    }

    for (const item of overlayScoped) {
      const key = this.extractDimensionValue(item.feature, safeDim);
      if (!key) {
        continue;
      }
      const entry = rows.get(key) ?? {
        primaryCount: 0,
        overlayCount: 0,
        primaryMetricSum: 0,
        overlayMetricSum: 0,
      };
      entry.overlayCount += 1;
      entry.overlayMetricSum += this.extractFiniteMetric(
        item.feature,
        safeMetric,
      );
      rows.set(key, entry);
    }

    return Array.from(rows.entries())
      .map(([key, value]) => ({
        key,
        primaryCount: value.primaryCount,
        overlayCount: value.overlayCount,
        primaryMetricSum: Number(value.primaryMetricSum.toFixed(2)),
        overlayMetricSum: Number(value.overlayMetricSum.toFixed(2)),
      }))
      .sort(
        (a, b) =>
          b.primaryCount +
            b.overlayCount -
            (a.primaryCount + a.overlayCount) || a.key.localeCompare(b.key),
      )
      .slice(0, safeLimit);
  }

  public async queryProximityPairs(
    query: ProximityQuery,
  ): Promise<ProximityMatch[]> {
    const safeLimit = SpatialSqlGuard.assertPositiveLimit(query.limit);
    const maxDistance = Number(query.maxDistanceKm);
    if (!Number.isFinite(maxDistance) || maxDistance <= 0) {
      throw new Error("maxDistanceKm must be a positive finite number.");
    }

    const primaryScoped = this.filterByBounds(this.primaryPlaces, query.bounds);
    const overlayScoped = this.overlayFeatures.filter((item) =>
      this.isInsideBounds(item.feature, query.bounds),
    );

    const matches: ProximityMatch[] = [];
    for (const primary of primaryScoped) {
      for (const overlay of overlayScoped) {
        const dist = this.geodesic.haversineDistanceKm(
          primary.geometry.coordinates,
          overlay.feature.geometry.coordinates,
        );
        if (dist <= maxDistance) {
          matches.push({
            primaryId: primary.id,
            primaryTitle: primary.properties.title,
            overlayId: overlay.feature.id,
            overlayTitle: overlay.feature.properties.title,
            overlayWorkspaceId: overlay.workspaceId,
            distanceKm: Number(dist.toFixed(2)),
          });
        }
      }
    }

    return matches
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, safeLimit);
  }

  public async queryWithinRadius(
    query: RadiusBufferQuery,
  ): Promise<RadiusQueryResult> {
    if (
      !Number.isFinite(query.centerLng) ||
      !Number.isFinite(query.centerLat) ||
      !Number.isFinite(query.radiusKm) ||
      query.radiusKm <= 0
    ) {
      throw new Error(
        "Radius buffer query requires finite center coordinates and positive radiusKm.",
      );
    }

    const center: [number, number] = [query.centerLng, query.centerLat];
    const matched = this.primaryPlaces.filter(
      (feature) =>
        this.geodesic.haversineDistanceKm(
          center,
          feature.geometry.coordinates,
        ) <= query.radiusKm,
    );

    const safeMetrics = query.metricFields.map((field) =>
      SpatialSqlGuard.assertSafeIdentifier(field),
    );
    const primaryMetric = safeMetrics[0] ?? null;

    const metricAggregates = this.aggregateMetricFields(matched, safeMetrics);
    const countryBuckets = this.buildDimensionBuckets(
      matched,
      (f) => f.properties.countryCode,
      primaryMetric,
      8,
    );
    const regionBuckets = this.buildDimensionBuckets(
      matched,
      (f) => f.properties.stateOrRegion ?? null,
      primaryMetric,
      8,
    );
    const categoryBuckets = this.buildDimensionBuckets(
      matched,
      (f) => f.properties.category,
      primaryMetric,
      8,
    );

    return {
      center,
      radiusKm: query.radiusKm,
      totalPlaces: matched.length,
      matchingPlaceIds: matched.map((f) => f.id),
      uniqueCountries: new Set(matched.map((f) => f.properties.countryCode))
        .size,
      uniqueRegions: new Set(
        matched
          .map((f) => f.properties.stateOrRegion)
          .filter((v): v is string => Boolean(v)),
      ).size,
      metricAggregates,
      countryBuckets,
      regionBuckets,
      categoryBuckets,
    };
  }

  public async dispose(): Promise<void> {
    this.primaryPlaces = [];
    this.overlayFeatures = [];
  }

  private aggregateMetricFields(
    places: readonly PlaceFeature[],
    metricFields: readonly string[],
  ): MetricAggregate[] {
    return metricFields.map((field) => {
      const safeField = SpatialSqlGuard.assertSafeIdentifier(field);
      let count = 0;
      let sum = 0;
      let min = Number.POSITIVE_INFINITY;
      let max = Number.NEGATIVE_INFINITY;

      for (const feature of places) {
        const value = feature.properties.metrics?.[safeField];
        if (typeof value === "number" && Number.isFinite(value)) {
          count += 1;
          sum += value;
          if (value < min) {
            min = value;
          }
          if (value > max) {
            max = value;
          }
        }
      }

      return {
        field: safeField,
        count,
        sum: Number(sum.toFixed(2)),
        avg: count > 0 ? Number((sum / count).toFixed(2)) : 0,
        min: count > 0 ? Number(min.toFixed(2)) : 0,
        max: count > 0 ? Number(max.toFixed(2)) : 0,
      };
    });
  }

  private buildDimensionBuckets(
    places: readonly PlaceFeature[],
    extractor: (feature: PlaceFeature) => string | null,
    metricField: string | null,
    limit: number,
  ): DimensionBucket[] {
    const groups = new Map<string, { count: number; metricSum: number }>();

    for (const feature of places) {
      const key = extractor(feature);
      if (!key) {
        continue;
      }
      const prev = groups.get(key) ?? { count: 0, metricSum: 0 };
      const metricVal = this.extractFiniteMetric(feature, metricField);
      groups.set(key, {
        count: prev.count + 1,
        metricSum: prev.metricSum + metricVal,
      });
    }

    const total = places.length;
    return Array.from(groups.entries())
      .map(([key, entry]) => ({
        key,
        count: entry.count,
        percentage:
          total > 0 ? Number(((entry.count / total) * 100).toFixed(1)) : 0,
        metricSum: Number(entry.metricSum.toFixed(2)),
      }))
      .sort((a, b) => {
        if (metricField && b.metricSum !== a.metricSum) {
          return b.metricSum - a.metricSum;
        }
        return b.count - a.count || a.key.localeCompare(b.key);
      })
      .slice(0, limit);
  }

  private filterByBounds(
    places: readonly PlaceFeature[],
    bounds: ViewportBounds | null,
  ): PlaceFeature[] {
    if (!bounds) {
      return [...places];
    }
    return places.filter((feature) => this.isInsideBounds(feature, bounds));
  }

  private isInsideBounds(
    feature: PlaceFeature,
    bounds: ViewportBounds | null,
  ): boolean {
    if (!bounds) {
      return true;
    }
    const [lng, lat] = feature.geometry.coordinates;
    if (lat < bounds.south || lat > bounds.north) {
      return false;
    }
    if (bounds.west <= bounds.east) {
      return lng >= bounds.west && lng <= bounds.east;
    }
    // Anti-meridian wrap (west > east)
    return lng >= bounds.west || lng <= bounds.east;
  }

  private extractFiniteMetric(
    feature: PlaceFeature,
    metricField: string | null,
  ): number {
    if (!metricField) {
      return 0;
    }
    const val = feature.properties.metrics?.[metricField];
    return typeof val === "number" && Number.isFinite(val) ? val : 0;
  }

  private extractDimensionValue(
    feature: PlaceFeature,
    field: string,
  ): string | null {
    const props = feature.properties;
    switch (field) {
      case "countryCode":
        return props.countryCode;
      case "city":
        return props.city;
      case "stateOrRegion":
        return props.stateOrRegion ?? null;
      case "category":
        return props.category;
      case "status":
        return props.status;
      default: {
        const raw = props.attributes?.[field];
        if (raw === undefined || raw === null) {
          return null;
        }
        const text = String(raw).trim();
        return text.length > 0 ? text : null;
      }
    }
  }
}
