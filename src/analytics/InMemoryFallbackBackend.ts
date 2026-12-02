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

interface IndexedOverlayPoint {
  readonly workspaceId: string;
  readonly feature: PlaceFeature;
}

const EARTH_RADIUS_KM = 6371;

function haversineKm(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Layer 3 Specialized Tool:
 * Pure TypeScript deterministic fallback backend implementing ISpatialQueryBackend.
 * Provides identical query semantics to DuckDbWasmBackend for Node/Vitest and restricted environments.
 */
export class InMemoryFallbackBackend implements ISpatialQueryBackend {
  public readonly engineName: SpatialEngineName = "InMemoryFallback";

  private primaryPlaces: PlaceFeature[] = [];
  private overlayPoints: IndexedOverlayPoint[] = [];

  public async initialize(): Promise<void> {
    // No asynchronous WASM bootstrap required.
  }

  public async syncPrimaryPlaces(places: readonly PlaceFeature[]): Promise<void> {
    this.primaryPlaces = [...places];
  }

  public async syncOverlayDatasets(
    overlays: readonly OverlayWorkspaceDataset[],
  ): Promise<void> {
    const flattened: IndexedOverlayPoint[] = [];
    for (const overlay of overlays) {
      for (const feature of overlay.places) {
        flattened.push({ workspaceId: overlay.workspaceId, feature });
      }
    }
    this.overlayPoints = flattened;
  }

  public async queryMetricsSummary(
    query: SpatialSummaryQuery,
  ): Promise<SpatialSummaryQueryResult> {
    const scoped = this.filterByBounds(this.primaryPlaces, query.bounds);
    const countries = new Set<string>();
    const regions = new Set<string>();

    for (const feature of scoped) {
      countries.add(feature.properties.countryCode);
      if (feature.properties.stateOrRegion) {
        regions.add(feature.properties.stateOrRegion);
      }
    }

    const metricAggregates: MetricAggregate[] = query.metricFields.map((field) => {
      SpatialSqlGuard.assertSafeIdentifier(field);
      let count = 0;
      let sum = 0;
      let min = Number.POSITIVE_INFINITY;
      let max = Number.NEGATIVE_INFINITY;

      for (const feature of scoped) {
        const value = feature.properties.metrics?.[field];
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
        field,
        count,
        sum: Number(sum.toFixed(2)),
        avg: count > 0 ? Number((sum / count).toFixed(2)) : 0,
        min: count > 0 ? Number(min.toFixed(2)) : 0,
        max: count > 0 ? Number(max.toFixed(2)) : 0,
      };
    });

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
    const groups = new Map<string, { count: number; metricSum: number }>();

    for (const feature of scoped) {
      const key = this.extractDimension(feature, safeDim);
      if (!key) {
        continue;
      }

      const prev = groups.get(key) ?? { count: 0, metricSum: 0 };
      const metricVal =
        safeMetric &&
        typeof feature.properties.metrics?.[safeMetric] === "number" &&
        Number.isFinite(feature.properties.metrics[safeMetric])
          ? feature.properties.metrics[safeMetric]!
          : 0;

      groups.set(key, {
        count: prev.count + 1,
        metricSum: prev.metricSum + metricVal,
      });
    }

    const total = scoped.length;
    const buckets: DimensionBucket[] = [];
    for (const [key, entry] of groups.entries()) {
      buckets.push({
        key,
        count: entry.count,
        percentage:
          total > 0 ? Number(((entry.count / total) * 100).toFixed(1)) : 0,
        metricSum: Number(entry.metricSum.toFixed(2)),
      });
    }

    return buckets
      .sort((a, b) => {
        if (safeMetric && b.metricSum !== a.metricSum) {
          return b.metricSum - a.metricSum;
        }
        return b.count - a.count || a.key.localeCompare(b.key);
      })
      .slice(0, safeLimit);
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
    const overlayScoped = this.overlayPoints.filter((item) =>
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
      const key = this.extractDimension(feature, safeDim);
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
      if (safeMetric && typeof feature.properties.metrics?.[safeMetric] === "number") {
        entry.primaryMetricSum += feature.properties.metrics[safeMetric]!;
      }
      rows.set(key, entry);
    }

    for (const item of overlayScoped) {
      const key = this.extractDimension(item.feature, safeDim);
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
      if (
        safeMetric &&
        typeof item.feature.properties.metrics?.[safeMetric] === "number"
      ) {
        entry.overlayMetricSum += item.feature.properties.metrics[safeMetric]!;
      }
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
    const overlayScoped = this.overlayPoints.filter((item) =>
      this.isInsideBounds(item.feature, query.bounds),
    );

    const matches: ProximityMatch[] = [];
    for (const primary of primaryScoped) {
      const [pLng, pLat] = primary.geometry.coordinates;
      for (const overlay of overlayScoped) {
        const [oLng, oLat] = overlay.feature.geometry.coordinates;
        const dist = haversineKm(pLng, pLat, oLng, oLat);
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

  public async dispose(): Promise<void> {
    this.primaryPlaces = [];
    this.overlayPoints = [];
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
      throw new Error("Radius buffer query requires finite center coordinates and positive radiusKm.");
    }

    const geodesic = new GeodesicGeometryTool();
    const center: [number, number] = [query.centerLng, query.centerLat];
    const matched = this.primaryPlaces.filter(
      (feature) =>
        geodesic.haversineDistanceKm(center, feature.geometry.coordinates) <=
        query.radiusKm,
    );

    const safeMetrics = query.metricFields.map((field) =>
      SpatialSqlGuard.assertSafeIdentifier(field),
    );
    const primaryMetric = safeMetrics[0] ?? null;

    const metricAggregates: MetricAggregate[] = safeMetrics.map((field) => {
      const values: number[] = [];
      for (const feat of matched) {
        const val = feat.properties.metrics?.[field];
        if (typeof val === "number" && Number.isFinite(val)) {
          values.push(val);
        }
      }
      if (values.length === 0) {
        return { field, count: 0, sum: 0, avg: 0, min: 0, max: 0 };
      }
      const sum = values.reduce((acc, v) => acc + v, 0);
      return {
        field,
        count: values.length,
        sum: Number(sum.toFixed(2)),
        avg: Number((sum / values.length).toFixed(2)),
        min: Number(Math.min(...values).toFixed(2)),
        max: Number(Math.max(...values).toFixed(2)),
      };
    });

    const buildBuckets = (
      extractor: (feat: PlaceFeature) => string | null,
    ): DimensionBucket[] => {
      const map = new Map<string, { count: number; metricSum: number }>();
      for (const feat of matched) {
        const key = extractor(feat);
        if (!key) continue;
        const prev = map.get(key) ?? { count: 0, metricSum: 0 };
        const mVal =
          primaryMetric &&
          typeof feat.properties.metrics?.[primaryMetric] === "number"
            ? feat.properties.metrics[primaryMetric]!
            : 0;
        map.set(key, { count: prev.count + 1, metricSum: prev.metricSum + mVal });
      }
      const total = matched.length;
      return Array.from(map.entries())
        .map(([key, entry]) => ({
          key,
          count: entry.count,
          percentage:
            total > 0 ? Number(((entry.count / total) * 100).toFixed(1)) : 0,
          metricSum: Number(entry.metricSum.toFixed(2)),
        }))
        .sort((a, b) =>
          primaryMetric && b.metricSum !== a.metricSum
            ? b.metricSum - a.metricSum
            : b.count - a.count || a.key.localeCompare(b.key),
        )
        .slice(0, 8);
    };

    const countryBuckets = buildBuckets((f) => f.properties.countryCode);
    const regionBuckets = buildBuckets((f) => f.properties.stateOrRegion ?? null);
    const categoryBuckets = buildBuckets((f) => f.properties.category);

    return {
      center,
      radiusKm: query.radiusKm,
      totalPlaces: matched.length,
      matchingPlaceIds: matched.map((f) => f.id),
      uniqueCountries: new Set(matched.map((f) => f.properties.countryCode)).size,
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
    return lng >= bounds.west || lng <= bounds.east;
  }

  private extractDimension(feature: PlaceFeature, field: string): string | null {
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
