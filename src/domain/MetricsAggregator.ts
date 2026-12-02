import type { PlaceFeature } from "./place-schema.ts";
import type {
  CountryChoroplethDatum,
  DimensionBucket,
  MetricAggregate,
  ViewportBounds,
} from "./types.ts";
import type { WorkspaceThemeType } from "./workspace-schema.ts";

/**
 * Layer 3 Specialized Tool:
 * Pure functional OOP calculator for viewport bounding-box clipping, dimension grouping,
 * numeric metric aggregation (sum/avg/min/max), Top-N ranking, and country choropleth scoring.
 * Only AnalyticsCoordinator is permitted to invoke this tool.
 */
export class MetricsAggregator {
  public filterByViewport(
    places: readonly PlaceFeature[],
    bounds: ViewportBounds | null,
  ): PlaceFeature[] {
    if (!bounds) {
      return [...places];
    }

    return places.filter((feature) => {
      const [lng, lat] = feature.geometry.coordinates;
      const withinLat = lat >= bounds.south && lat <= bounds.north;
      if (!withinLat) {
        return false;
      }

      // Handle anti-meridian crossing when west > east
      if (bounds.west <= bounds.east) {
        return lng >= bounds.west && lng <= bounds.east;
      }
      return lng >= bounds.west || lng <= bounds.east;
    });
  }

  public aggregateMetric(
    places: readonly PlaceFeature[],
    metricField: string,
  ): MetricAggregate {
    let count = 0;
    let sum = 0;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;

    for (const feature of places) {
      const value = feature.properties.metrics?.[metricField];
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
      field: metricField,
      count,
      sum: Number(sum.toFixed(2)),
      avg: count > 0 ? Number((sum / count).toFixed(2)) : 0,
      min: count > 0 ? Number(min.toFixed(2)) : 0,
      max: count > 0 ? Number(max.toFixed(2)) : 0,
    };
  }

  public groupByDimension(
    places: readonly PlaceFeature[],
    field: string,
    metricField?: string | null,
  ): DimensionBucket[] {
    const totals = new Map<string, { count: number; metricSum: number }>();

    for (const feature of places) {
      const key = this.extractDimensionValue(feature, field);
      if (!key) {
        continue;
      }

      const existing = totals.get(key) ?? { count: 0, metricSum: 0 };
      const metricValue =
        metricField &&
        typeof feature.properties.metrics?.[metricField] === "number" &&
        Number.isFinite(feature.properties.metrics[metricField])
          ? feature.properties.metrics[metricField]!
          : 0;

      totals.set(key, {
        count: existing.count + 1,
        metricSum: existing.metricSum + metricValue,
      });
    }

    const totalPlaces = places.length;
    const buckets: DimensionBucket[] = [];

    for (const [key, entry] of totals.entries()) {
      buckets.push({
        key,
        count: entry.count,
        percentage:
          totalPlaces > 0 ? Number(((entry.count / totalPlaces) * 100).toFixed(1)) : 0,
        metricSum: Number(entry.metricSum.toFixed(2)),
      });
    }

    return buckets.sort((a, b) => {
      if (metricField && b.metricSum !== a.metricSum) {
        return b.metricSum - a.metricSum;
      }
      return b.count - a.count || a.key.localeCompare(b.key);
    });
  }

  public buildCountryChoroplethData(
    places: readonly PlaceFeature[],
    themeType: WorkspaceThemeType,
    primaryMetricField?: string | null,
  ): Record<string, CountryChoroplethDatum> {
    const rawMap = new Map<
      string,
      { totalCount: number; visitedCount: number; wishlistCount: number; metricSum: number }
    >();

    for (const feature of places) {
      const code = feature.properties.countryCode;
      const entry = rawMap.get(code) ?? {
        totalCount: 0,
        visitedCount: 0,
        wishlistCount: 0,
        metricSum: 0,
      };
      entry.totalCount += 1;
      if (feature.properties.status === "visited") {
        entry.visitedCount += 1;
      } else {
        entry.wishlistCount += 1;
      }
      const metricVal =
        primaryMetricField &&
        typeof feature.properties.metrics?.[primaryMetricField] === "number"
          ? feature.properties.metrics[primaryMetricField]!
          : 0;
      entry.metricSum += metricVal;
      rawMap.set(code, entry);
    }

    let maxScore = 0;
    for (const entry of rawMap.values()) {
      const score =
        themeType === "analytics" && entry.metricSum > 0
          ? entry.metricSum
          : themeType === "travel"
            ? entry.visitedCount > 0
              ? entry.visitedCount
              : entry.wishlistCount * 0.4
            : entry.totalCount;
      if (score > maxScore) {
        maxScore = score;
      }
    }

    const result: Record<string, CountryChoroplethDatum> = {};
    for (const [code, entry] of rawMap.entries()) {
      const score =
        themeType === "analytics" && entry.metricSum > 0
          ? entry.metricSum
          : themeType === "travel"
            ? entry.visitedCount > 0
              ? entry.visitedCount
              : entry.wishlistCount * 0.4
            : entry.totalCount;

      result[code] = {
        countryCode: code,
        totalCount: entry.totalCount,
        visitedCount: entry.visitedCount,
        wishlistCount: entry.wishlistCount,
        metricSum: Number(entry.metricSum.toFixed(2)),
        intensity: maxScore > 0 ? Number(Math.min(1, score / maxScore).toFixed(3)) : 0,
      };
    }

    return result;
  }

  public topN<T>(items: readonly T[], limit: number): T[] {
    if (limit <= 0) {
      return [];
    }
    return items.slice(0, limit);
  }

  public extractDimensionValue(feature: PlaceFeature, field: string): string | null {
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
        const attrVal = props.attributes?.[field];
        if (attrVal === undefined || attrVal === null) {
          return null;
        }
        const text = String(attrVal).trim();
        return text.length > 0 ? text : null;
      }
    }
  }
}
