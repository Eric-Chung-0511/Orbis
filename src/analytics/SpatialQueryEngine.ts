import type { PlaceFeature } from "../domain/place-schema.ts";
import type {
  DimensionBucket,
  OverlayComparisonRow,
  OverlayWorkspaceDataset,
  ProximityMatch,
  RadiusQueryResult,
  SpatialEngineName,
  SpatialQueryTelemetry,
} from "../domain/types.ts";
import { DuckDbWasmBackend } from "./DuckDbWasmBackend.ts";
import { InMemoryFallbackBackend } from "./InMemoryFallbackBackend.ts";
import type {
  DimensionBreakdownQuery,
  ISpatialQueryBackend,
  OverlayCrossCompareQuery,
  ProximityQuery,
  RadiusBufferQuery,
  SpatialSummaryQuery,
  SpatialSummaryQueryResult,
} from "./ISpatialQueryBackend.ts";

export interface SpatialQueryEngineOptions {
  readonly backend?: ISpatialQueryBackend;
  readonly preferWasm?: boolean;
}

export interface TimedQueryResult<T> {
  readonly data: T;
  readonly telemetry: SpatialQueryTelemetry;
}

/**
 * Layer 3 Specialized Tool:
 * Unified spatial analytics SQL engine owned exclusively by AnalyticsCoordinator.
 * Automatically activates DuckDbWasmBackend in browser environments and degrades
 * cleanly to InMemoryFallbackBackend in Node/Vitest or restricted environments.
 */
export class SpatialQueryEngine {
  private backend: ISpatialQueryBackend | null;
  private readonly preferWasm: boolean;
  private initPromise: Promise<ISpatialQueryBackend> | null = null;
  private lastPrimaryCount = 0;

  public constructor(options: SpatialQueryEngineOptions = {}) {
    this.backend = options.backend ?? null;
    this.preferWasm = options.preferWasm ?? true;
  }

  public getEngineName(): SpatialEngineName {
    if (this.backend) {
      return this.backend.engineName;
    }
    if (this.isViewerModeBuild()) {
      return "LightweightAnalytics";
    }
    return this.canAttemptWasm() ? "DuckDB-WASM" : "InMemoryFallback";
  }

  public async ensureReady(): Promise<ISpatialQueryBackend> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.bootstrapBackend();
    return this.initPromise;
  }

  public async syncPrimaryPlaces(places: readonly PlaceFeature[]): Promise<void> {
    const backend = await this.ensureReady();
    this.lastPrimaryCount = places.length;
    await backend.syncPrimaryPlaces(places);
  }

  public async syncOverlayDatasets(
    overlays: readonly OverlayWorkspaceDataset[],
  ): Promise<void> {
    const backend = await this.ensureReady();
    await backend.syncOverlayDatasets(overlays);
  }

  public async queryMetricsSummary(
    query: SpatialSummaryQuery,
  ): Promise<TimedQueryResult<SpatialSummaryQueryResult>> {
    const backend = await this.ensureReady();
    const start = performance.now();
    const data = await backend.queryMetricsSummary(query);
    const durationMs = Number((performance.now() - start).toFixed(2));
    return {
      data,
      telemetry: {
        engineName: backend.engineName,
        durationMs,
        analyzedCount: data.totalPlaces,
      },
    };
  }

  public async queryDimensionBreakdown(
    query: DimensionBreakdownQuery,
  ): Promise<TimedQueryResult<DimensionBucket[]>> {
    const backend = await this.ensureReady();
    const start = performance.now();
    const data = await backend.queryDimensionBreakdown(query);
    const durationMs = Number((performance.now() - start).toFixed(2));
    return {
      data,
      telemetry: {
        engineName: backend.engineName,
        durationMs,
        analyzedCount: this.lastPrimaryCount,
      },
    };
  }

  public async queryOverlayCrossCompare(
    query: OverlayCrossCompareQuery,
  ): Promise<TimedQueryResult<OverlayComparisonRow[]>> {
    const backend = await this.ensureReady();
    const start = performance.now();
    const data = await backend.queryOverlayCrossCompare(query);
    const durationMs = Number((performance.now() - start).toFixed(2));
    return {
      data,
      telemetry: {
        engineName: backend.engineName,
        durationMs,
        analyzedCount: this.lastPrimaryCount,
      },
    };
  }

  public async queryProximityPairs(
    query: ProximityQuery,
  ): Promise<TimedQueryResult<ProximityMatch[]>> {
    const backend = await this.ensureReady();
    const start = performance.now();
    const data = await backend.queryProximityPairs(query);
    const durationMs = Number((performance.now() - start).toFixed(2));
    return {
      data,
      telemetry: {
        engineName: backend.engineName,
        durationMs,
        analyzedCount: this.lastPrimaryCount,
      },
    };
  }

  public async queryWithinRadius(
    centerLng: number,
    centerLat: number,
    radiusKm: number,
    metricFields: readonly string[] = [],
  ): Promise<TimedQueryResult<RadiusQueryResult>> {
    const backend = await this.ensureReady();
    const start = performance.now();
    const query: RadiusBufferQuery = {
      centerLng,
      centerLat,
      radiusKm,
      metricFields,
    };
    const data = await backend.queryWithinRadius(query);
    const durationMs = Number((performance.now() - start).toFixed(2));
    return {
      data,
      telemetry: {
        engineName: backend.engineName,
        durationMs,
        analyzedCount: data.totalPlaces,
      },
    };
  }

  public async dispose(): Promise<void> {
    if (this.backend) {
      await this.backend.dispose();
    }
    this.initPromise = null;
  }

  private async bootstrapBackend(): Promise<ISpatialQueryBackend> {
    if (this.backend) {
      await this.backend.initialize();
      return this.backend;
    }

    if (this.canAttemptWasm()) {
      const wasmBackend = new DuckDbWasmBackend();
      try {
        await wasmBackend.initialize();
        this.backend = wasmBackend;
        return wasmBackend;
      } catch (error) {
        console.warn(
          "[SpatialQueryEngine] DuckDB-WASM unavailable; falling back to InMemoryFallbackBackend:",
          error instanceof Error ? error.message : String(error),
        );
        await wasmBackend.dispose().catch(() => undefined);
      }
    }

    const fallback = new InMemoryFallbackBackend();
    await fallback.initialize();
    this.backend = fallback;
    return fallback;
  }

  private isViewerModeBuild(): boolean {
    const metaEnv = (
      import.meta as unknown as {
        readonly env?: Readonly<Record<string, string | undefined>>;
      }
    ).env;
    const mode = metaEnv?.["VITE_APP_MODE"];
    return mode === "viewer" || mode === "pwa";
  }

  private canAttemptWasm(): boolean {
    return (
      this.preferWasm &&
      typeof window !== "undefined" &&
      typeof Worker !== "undefined"
    );
  }
}
