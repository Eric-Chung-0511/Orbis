import { SpatialQueryEngine } from "../analytics/index.ts";
import {
  MetricsAggregator,
  type AnalyticsSummary,
  type OverlayComparisonRow,
  type OverlayWorkspaceDataset,
  type PlaceFeature,
  type ProximityMatch,
  type RadiusQueryResult,
  type SpatialQueryTelemetry,
  type ViewportBounds,
  type WorkspaceMetadata,
} from "../domain/index.ts";

export interface SpatialAnalyticsExecutionResult {
  readonly summary: AnalyticsSummary;
  readonly overlayComparisons: readonly OverlayComparisonRow[];
  readonly telemetry: SpatialQueryTelemetry;
}

/**
 * Layer 2 Coordinator:
 * Coordinates spatial analytics via SpatialQueryEngine (DuckDB-WASM in browser,
 * InMemoryFallback in Node/Vitest) and MetricsAggregator, including viewport bbox
 * clipping and multi-workspace overlay cross-comparisons.
 */
export class AnalyticsCoordinator {
  private readonly aggregator: MetricsAggregator;
  private readonly queryEngine: SpatialQueryEngine;
  private viewportSyncEnabled = false;
  private viewportBounds: ViewportBounds | null = null;
  private lastTelemetry: SpatialQueryTelemetry;
  private lastOverlayComparisons: readonly OverlayComparisonRow[] = [];

  public constructor(
    aggregator: MetricsAggregator = new MetricsAggregator(),
    queryEngine: SpatialQueryEngine = new SpatialQueryEngine(),
  ) {
    this.aggregator = aggregator;
    this.queryEngine = queryEngine;
    this.lastTelemetry = {
      engineName: queryEngine.getEngineName(),
      durationMs: 0,
      analyzedCount: 0,
    };
  }

  public setViewportSync(enabled: boolean): void {
    this.viewportSyncEnabled = enabled;
  }

  public isViewportSyncEnabled(): boolean {
    return this.viewportSyncEnabled;
  }

  public setViewportBounds(bounds: ViewportBounds | null): void {
    this.viewportBounds = bounds;
  }

  public getViewportBounds(): ViewportBounds | null {
    return this.viewportBounds;
  }

  public getLastTelemetry(): SpatialQueryTelemetry {
    return this.lastTelemetry;
  }

  public getLastOverlayComparisons(): readonly OverlayComparisonRow[] {
    return this.lastOverlayComparisons;
  }

  /**
   * Fast synchronous summary for immediate initial UI rendering & choropleth updates.
   */
  public computeSummary(
    places: readonly PlaceFeature[],
    workspace: WorkspaceMetadata | null,
    customGroupByField?: string,
  ): AnalyticsSummary {
    const isViewportClipped =
      this.viewportSyncEnabled && this.viewportBounds !== null;
    const scopedPlaces = isViewportClipped
      ? this.aggregator.filterByViewport(places, this.viewportBounds)
      : [...places];

    const themeType = workspace?.themeType ?? "travel";
    const metricFields = this.resolveMetricFields(scopedPlaces, workspace);
    const primaryMetricField = metricFields[0] ?? null;

    const metricAggregates = metricFields.map((field) =>
      this.aggregator.aggregateMetric(scopedPlaces, field),
    );

    const countryBuckets = this.aggregator.groupByDimension(
      scopedPlaces,
      "countryCode",
      primaryMetricField,
    );
    const regionBuckets = this.aggregator.groupByDimension(
      scopedPlaces,
      "stateOrRegion",
      primaryMetricField,
    );

    const primaryDimensionField =
      customGroupByField ??
      this.resolvePrimaryDimensionField(scopedPlaces, workspace);
    const primaryDimensionBuckets = this.aggregator.topN(
      this.aggregator.groupByDimension(
        scopedPlaces,
        primaryDimensionField,
        primaryMetricField,
      ),
      8,
    );

    const choroplethByCountry = this.aggregator.buildCountryChoroplethData(
      scopedPlaces,
      themeType,
      primaryMetricField,
    );

    return {
      totalPlaces: scopedPlaces.length,
      uniqueCountries: countryBuckets.length,
      uniqueRegions: regionBuckets.length,
      primaryMetricField,
      metricAggregates,
      topCountries: this.aggregator.topN(countryBuckets, 8),
      topRegions: this.aggregator.topN(regionBuckets, 8),
      primaryDimensionField,
      primaryDimensionBuckets,
      choroplethByCountry,
      isViewportClipped,
    };
  }

  /**
   * Executes full SQL-backed analytics (DuckDB-WASM or InMemoryFallback) across the
   * primary dataset and any active overlay workspaces, updating engine telemetry.
   */
  public async runEngineAnalytics(
    places: readonly PlaceFeature[],
    workspace: WorkspaceMetadata | null,
    overlays: readonly OverlayWorkspaceDataset[] = [],
    customGroupByField?: string,
  ): Promise<SpatialAnalyticsExecutionResult> {
    const activeBounds = this.viewportSyncEnabled ? this.viewportBounds : null;
    const metricFields = this.resolveMetricFields(places, workspace);
    const primaryMetricField = metricFields[0] ?? null;
    const primaryDimensionField =
      customGroupByField ?? this.resolvePrimaryDimensionField(places, workspace);

    await this.queryEngine.syncPrimaryPlaces(places);
    await this.queryEngine.syncOverlayDatasets(overlays);

    const startedAt = performance.now();

    const [summaryRes, countryRes, regionRes, dimRes] = await Promise.all([
      this.queryEngine.queryMetricsSummary({
        bounds: activeBounds,
        metricFields,
      }),
      this.queryEngine.queryDimensionBreakdown({
        bounds: activeBounds,
        dimensionField: "countryCode",
        metricField: primaryMetricField,
        limit: 8,
      }),
      this.queryEngine.queryDimensionBreakdown({
        bounds: activeBounds,
        dimensionField: "stateOrRegion",
        metricField: primaryMetricField,
        limit: 8,
      }),
      this.queryEngine.queryDimensionBreakdown({
        bounds: activeBounds,
        dimensionField: primaryDimensionField,
        metricField: primaryMetricField,
        limit: 8,
      }),
    ]);

    let overlayComparisons: readonly OverlayComparisonRow[] = [];
    if (overlays.length > 0) {
      const compareField =
        summaryRes.data.uniqueRegions > 1 ? "stateOrRegion" : "countryCode";
      const compareRes = await this.queryEngine.queryOverlayCrossCompare({
        bounds: activeBounds,
        dimensionField: compareField,
        metricField: primaryMetricField,
        limit: 8,
      });
      overlayComparisons = compareRes.data;
    }

    const totalDurationMs = Number((performance.now() - startedAt).toFixed(2));
    const scopedForChoropleth = activeBounds
      ? this.aggregator.filterByViewport(places, activeBounds)
      : places;
    const choroplethByCountry = this.aggregator.buildCountryChoroplethData(
      scopedForChoropleth,
      workspace?.themeType ?? "travel",
      primaryMetricField,
    );

    const summary: AnalyticsSummary = {
      totalPlaces: summaryRes.data.totalPlaces,
      uniqueCountries: summaryRes.data.uniqueCountries,
      uniqueRegions: summaryRes.data.uniqueRegions,
      primaryMetricField,
      metricAggregates: summaryRes.data.metricAggregates,
      topCountries: countryRes.data,
      topRegions: regionRes.data,
      primaryDimensionField,
      primaryDimensionBuckets: dimRes.data,
      choroplethByCountry,
      isViewportClipped: activeBounds !== null,
    };

    const telemetry: SpatialQueryTelemetry = {
      engineName: summaryRes.telemetry.engineName,
      durationMs: totalDurationMs,
      analyzedCount: summaryRes.data.totalPlaces,
    };

    this.lastTelemetry = telemetry;
    this.lastOverlayComparisons = overlayComparisons;

    return {
      summary,
      overlayComparisons,
      telemetry,
    };
  }

  public async queryProximityMatches(
    maxDistanceKm = 150,
    limit = 20,
  ): Promise<ProximityMatch[]> {
    const activeBounds = this.viewportSyncEnabled ? this.viewportBounds : null;
    const res = await this.queryEngine.queryProximityPairs({
      bounds: activeBounds,
      maxDistanceKm,
      limit,
    });
    return res.data;
  }

  public async queryWithinRadius(
    places: readonly PlaceFeature[],
    workspace: WorkspaceMetadata | null,
    centerLng: number,
    centerLat: number,
    radiusKm: number,
  ): Promise<RadiusQueryResult> {
    await this.queryEngine.syncPrimaryPlaces(places);
    const metricFields = this.resolveMetricFields(places, workspace);
    const res = await this.queryEngine.queryWithinRadius(
      centerLng,
      centerLat,
      radiusKm,
      metricFields,
    );
    this.lastTelemetry = res.telemetry;
    return res.data;
  }

  public async dispose(): Promise<void> {
    await this.queryEngine.dispose();
  }

  private resolveMetricFields(
    places: readonly PlaceFeature[],
    workspace: WorkspaceMetadata | null,
  ): string[] {
    if (workspace && workspace.metricFields.length > 0) {
      return [...workspace.metricFields];
    }

    const discovered = new Set<string>();
    for (const feature of places) {
      for (const key of Object.keys(feature.properties.metrics ?? {})) {
        discovered.add(key);
      }
    }
    return Array.from(discovered);
  }

  private resolvePrimaryDimensionField(
    places: readonly PlaceFeature[],
    workspace: WorkspaceMetadata | null,
  ): string {
    const candidates = workspace?.dimensionFields ?? [];
    for (const candidate of candidates) {
      if (candidate !== "countryCode" && candidate !== "stateOrRegion") {
        const hasAny = places.some(
          (feat) =>
            this.aggregator.extractDimensionValue(feat, candidate) !== null,
        );
        if (hasAny) {
          return candidate;
        }
      }
    }
    return "category";
  }
}
