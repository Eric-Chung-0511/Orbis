import type { PlaceFeature } from "../domain/place-schema.ts";
import type {
  DimensionBucket,
  MetricAggregate,
  OverlayComparisonRow,
  OverlayWorkspaceDataset,
  ProximityMatch,
  RadiusQueryResult,
  SpatialEngineName,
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

interface DuckDbRowRecord {
  readonly id: string;
  readonly workspace_id: string;
  readonly title: string;
  readonly country_code: string;
  readonly city: string;
  readonly state_or_region: string;
  readonly status: string;
  readonly category: string;
  readonly lng: number;
  readonly lat: number;
  readonly attributes_json: string;
  readonly metrics_json: string;
}

const CORE_COLUMN_SQL: Readonly<Record<string, string>> = {
  countryCode: "country_code",
  city: "city",
  stateOrRegion: "state_or_region",
  category: "category",
  status: "status",
};

/**
 * Layer 3 Specialized Tool:
 * Browser-side DuckDB-WASM spatial SQL engine implementing ISpatialQueryBackend.
 * Loads local Vite-bundled WASM & Worker assets (zero external CDN required) and
 * executes strictly parameterized SQL queries guarded by SpatialSqlGuard.
 */
export class DuckDbWasmBackend implements ISpatialQueryBackend {
  public readonly engineName: SpatialEngineName = "DuckDB-WASM";

  private db: import("@duckdb/duckdb-wasm").AsyncDuckDB | null = null;
  private conn: import("@duckdb/duckdb-wasm").AsyncDuckDBConnection | null = null;
  private worker: Worker | null = null;
  private initialized = false;
  private primaryCount = 0;
  private overlayCount = 0;

  public async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    if (typeof window === "undefined" || typeof Worker === "undefined") {
      throw new Error(
        "DuckDB-WASM requires a browser Web Worker runtime environment.",
      );
    }

    const duckdb = await import("@duckdb/duckdb-wasm");
    const [
      { default: mvpWasmUrl },
      { default: mvpWorkerUrl },
      { default: ehWasmUrl },
      { default: ehWorkerUrl },
    ] = await Promise.all([
      import("@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url"),
      import("@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url"),
      import("@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url"),
      import("@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url"),
    ]);

    const manualBundles = {
      mvp: {
        mainModule: mvpWasmUrl,
        mainWorker: mvpWorkerUrl,
      },
      eh: {
        mainModule: ehWasmUrl,
        mainWorker: ehWorkerUrl,
      },
    };

    const bundle = await duckdb.selectBundle(manualBundles);
    if (!bundle.mainWorker) {
      throw new Error("DuckDB-WASM bundle is missing a mainWorker script.");
    }

    const worker = new Worker(bundle.mainWorker);
    const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
    const db = new duckdb.AsyncDuckDB(logger, worker);

    await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
    const conn = await db.connect();

    await this.createEmptyTable(conn, "primary_places");
    await this.createEmptyTable(conn, "overlay_places");

    this.worker = worker;
    this.db = db;
    this.conn = conn;
    this.initialized = true;
  }

  public async syncPrimaryPlaces(places: readonly PlaceFeature[]): Promise<void> {
    const conn = this.requireConnection();
    this.primaryCount = places.length;

    if (places.length === 0) {
      await this.createEmptyTable(conn, "primary_places");
      return;
    }

    const records = places.map((feature) =>
      this.toRowRecord(feature, "primary"),
    );
    await this.replaceTableFromRecords(conn, "primary_places", records);
  }

  public async syncOverlayDatasets(
    overlays: readonly OverlayWorkspaceDataset[],
  ): Promise<void> {
    const conn = this.requireConnection();
    const records: DuckDbRowRecord[] = [];
    for (const overlay of overlays) {
      for (const feature of overlay.places) {
        records.push(this.toRowRecord(feature, overlay.workspaceId));
      }
    }

    this.overlayCount = records.length;
    if (records.length === 0) {
      await this.createEmptyTable(conn, "overlay_places");
      return;
    }

    await this.replaceTableFromRecords(conn, "overlay_places", records);
  }

  public async queryMetricsSummary(
    query: SpatialSummaryQuery,
  ): Promise<SpatialSummaryQueryResult> {
    const conn = this.requireConnection();
    if (this.primaryCount === 0) {
      return {
        totalPlaces: 0,
        uniqueCountries: 0,
        uniqueRegions: 0,
        metricAggregates: query.metricFields.map((field) => ({
          field,
          count: 0,
          sum: 0,
          avg: 0,
          min: 0,
          max: 0,
        })),
      };
    }

    const where = SpatialSqlGuard.buildBboxWhereClause(query.bounds);
    const baseStmt = await conn.prepare(
      `SELECT
        COUNT(*)::DOUBLE AS total_places,
        COUNT(DISTINCT country_code)::DOUBLE AS unique_countries,
        COUNT(DISTINCT NULLIF(state_or_region, ''))::DOUBLE AS unique_regions
      FROM primary_places
      WHERE ${where.sql}`,
    );

    let totalPlaces = 0;
    let uniqueCountries = 0;
    let uniqueRegions = 0;
    try {
      const baseTable = await baseStmt.query(...where.params);
      const row = baseTable.toArray()[0] as Record<string, unknown> | undefined;
      totalPlaces = Number(row?.["total_places"] ?? 0);
      uniqueCountries = Number(row?.["unique_countries"] ?? 0);
      uniqueRegions = Number(row?.["unique_regions"] ?? 0);
    } finally {
      await baseStmt.close();
    }

    const metricAggregates: MetricAggregate[] = [];
    for (const field of query.metricFields) {
      const safeField = SpatialSqlGuard.assertSafeIdentifier(field);
      const metricExpr = `TRY_CAST(json_extract_string(metrics_json, '$.${safeField}') AS DOUBLE)`;
      const metricStmt = await conn.prepare(
        `SELECT
          COUNT(${metricExpr})::DOUBLE AS cnt,
          COALESCE(SUM(${metricExpr}), 0)::DOUBLE AS sum_val,
          COALESCE(AVG(${metricExpr}), 0)::DOUBLE AS avg_val,
          COALESCE(MIN(${metricExpr}), 0)::DOUBLE AS min_val,
          COALESCE(MAX(${metricExpr}), 0)::DOUBLE AS max_val
        FROM primary_places
        WHERE ${where.sql}`,
      );
      try {
        const res = await metricStmt.query(...where.params);
        const row = res.toArray()[0] as Record<string, unknown> | undefined;
        metricAggregates.push({
          field: safeField,
          count: Number(row?.["cnt"] ?? 0),
          sum: Number(Number(row?.["sum_val"] ?? 0).toFixed(2)),
          avg: Number(Number(row?.["avg_val"] ?? 0).toFixed(2)),
          min: Number(Number(row?.["min_val"] ?? 0).toFixed(2)),
          max: Number(Number(row?.["max_val"] ?? 0).toFixed(2)),
        });
      } finally {
        await metricStmt.close();
      }
    }

    return {
      totalPlaces,
      uniqueCountries,
      uniqueRegions,
      metricAggregates,
    };
  }

  public async queryDimensionBreakdown(
    query: DimensionBreakdownQuery,
  ): Promise<DimensionBucket[]> {
    const conn = this.requireConnection();
    if (this.primaryCount === 0) {
      return [];
    }

    const safeDim = SpatialSqlGuard.assertSafeIdentifier(query.dimensionField);
    const safeMetric = query.metricField
      ? SpatialSqlGuard.assertSafeIdentifier(query.metricField)
      : null;
    const safeLimit = SpatialSqlGuard.assertPositiveLimit(query.limit);
    const where = SpatialSqlGuard.buildBboxWhereClause(query.bounds);

    const dimExpr = this.resolveDimensionSqlExpression(safeDim);
    const metricExpr = safeMetric
      ? `COALESCE(TRY_CAST(json_extract_string(metrics_json, '$.${safeMetric}') AS DOUBLE), 0)`
      : "0";
    const orderClause = safeMetric
      ? "metric_sum DESC, cnt DESC, dim_key ASC"
      : "cnt DESC, dim_key ASC";

    const sql = `
      WITH scoped AS (
        SELECT
          ${dimExpr} AS dim_key,
          ${metricExpr} AS metric_val
        FROM primary_places
        WHERE ${where.sql}
      ),
      totals AS (
        SELECT COUNT(*)::DOUBLE AS total_cnt FROM scoped
      )
      SELECT
        scoped.dim_key AS dim_key,
        COUNT(*)::DOUBLE AS cnt,
        COALESCE(SUM(scoped.metric_val), 0)::DOUBLE AS metric_sum,
        CASE WHEN totals.total_cnt > 0
          THEN ROUND((COUNT(*)::DOUBLE / totals.total_cnt) * 100, 1)
          ELSE 0
        END AS pct
      FROM scoped, totals
      WHERE scoped.dim_key IS NOT NULL AND scoped.dim_key <> ''
      GROUP BY scoped.dim_key, totals.total_cnt
      ORDER BY ${orderClause}
      LIMIT ?
    `;

    const stmt = await conn.prepare(sql);
    try {
      const result = await stmt.query(...where.params, safeLimit);
      return result.toArray().map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        return {
          key: String(row["dim_key"] ?? ""),
          count: Number(row["cnt"] ?? 0),
          percentage: Number(row["pct"] ?? 0),
          metricSum: Number(Number(row["metric_sum"] ?? 0).toFixed(2)),
        };
      });
    } finally {
      await stmt.close();
    }
  }

  public async queryOverlayCrossCompare(
    query: OverlayCrossCompareQuery,
  ): Promise<OverlayComparisonRow[]> {
    const conn = this.requireConnection();
    if (this.primaryCount === 0 && this.overlayCount === 0) {
      return [];
    }

    const safeDim = SpatialSqlGuard.assertSafeIdentifier(query.dimensionField);
    const safeMetric = query.metricField
      ? SpatialSqlGuard.assertSafeIdentifier(query.metricField)
      : null;
    const safeLimit = SpatialSqlGuard.assertPositiveLimit(query.limit);
    const wherePrimary = SpatialSqlGuard.buildBboxWhereClause(query.bounds);
    const whereOverlay = SpatialSqlGuard.buildBboxWhereClause(query.bounds);
    const dimExpr = this.resolveDimensionSqlExpression(safeDim);
    const metricExpr = safeMetric
      ? `COALESCE(TRY_CAST(json_extract_string(metrics_json, '$.${safeMetric}') AS DOUBLE), 0)`
      : "0";

    const sql = `
      WITH p AS (
        SELECT
          ${dimExpr} AS dim_key,
          COUNT(*)::DOUBLE AS p_cnt,
          COALESCE(SUM(${metricExpr}), 0)::DOUBLE AS p_metric
        FROM primary_places
        WHERE ${wherePrimary.sql}
        GROUP BY 1
      ),
      o AS (
        SELECT
          ${dimExpr} AS dim_key,
          COUNT(*)::DOUBLE AS o_cnt,
          COALESCE(SUM(${metricExpr}), 0)::DOUBLE AS o_metric
        FROM overlay_places
        WHERE ${whereOverlay.sql}
        GROUP BY 1
      )
      SELECT
        COALESCE(p.dim_key, o.dim_key) AS dim_key,
        COALESCE(p.p_cnt, 0)::DOUBLE AS primary_count,
        COALESCE(o.o_cnt, 0)::DOUBLE AS overlay_count,
        COALESCE(p.p_metric, 0)::DOUBLE AS primary_metric_sum,
        COALESCE(o.o_metric, 0)::DOUBLE AS overlay_metric_sum
      FROM p
      FULL OUTER JOIN o ON p.dim_key = o.dim_key
      WHERE COALESCE(p.dim_key, o.dim_key) IS NOT NULL
        AND COALESCE(p.dim_key, o.dim_key) <> ''
      ORDER BY (COALESCE(p.p_cnt, 0) + COALESCE(o.o_cnt, 0)) DESC, dim_key ASC
      LIMIT ?
    `;

    const stmt = await conn.prepare(sql);
    try {
      const result = await stmt.query(
        ...wherePrimary.params,
        ...whereOverlay.params,
        safeLimit,
      );
      return result.toArray().map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        return {
          key: String(row["dim_key"] ?? ""),
          primaryCount: Number(row["primary_count"] ?? 0),
          overlayCount: Number(row["overlay_count"] ?? 0),
          primaryMetricSum: Number(
            Number(row["primary_metric_sum"] ?? 0).toFixed(2),
          ),
          overlayMetricSum: Number(
            Number(row["overlay_metric_sum"] ?? 0).toFixed(2),
          ),
        };
      });
    } finally {
      await stmt.close();
    }
  }

  public async queryProximityPairs(
    query: ProximityQuery,
  ): Promise<ProximityMatch[]> {
    const conn = this.requireConnection();
    if (this.primaryCount === 0 || this.overlayCount === 0) {
      return [];
    }

    const safeLimit = SpatialSqlGuard.assertPositiveLimit(query.limit);
    const maxDistance = Number(query.maxDistanceKm);
    if (!Number.isFinite(maxDistance) || maxDistance <= 0) {
      throw new Error("maxDistanceKm must be a positive finite number.");
    }

    const whereP = SpatialSqlGuard.buildBboxWhereClause(query.bounds, "p");
    const whereO = SpatialSqlGuard.buildBboxWhereClause(query.bounds, "o");

    const sql = `
      WITH pairs AS (
        SELECT
          p.id AS primary_id,
          p.title AS primary_title,
          o.id AS overlay_id,
          o.title AS overlay_title,
          o.workspace_id AS overlay_workspace_id,
          (2 * 6371 * ASIN(SQRT(
            POWER(SIN(RADIANS(o.lat - p.lat) / 2), 2) +
            COS(RADIANS(p.lat)) * COS(RADIANS(o.lat)) *
            POWER(SIN(RADIANS(o.lng - p.lng) / 2), 2)
          )))::DOUBLE AS distance_km
        FROM primary_places p
        CROSS JOIN overlay_places o
        WHERE ${whereP.sql} AND ${whereO.sql}
      )
      SELECT *
      FROM pairs
      WHERE distance_km <= ?
      ORDER BY distance_km ASC
      LIMIT ?
    `;

    const stmt = await conn.prepare(sql);
    try {
      const result = await stmt.query(
        ...whereP.params,
        ...whereO.params,
        maxDistance,
        safeLimit,
      );
      return result.toArray().map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        return {
          primaryId: String(row["primary_id"] ?? ""),
          primaryTitle: String(row["primary_title"] ?? ""),
          overlayId: String(row["overlay_id"] ?? ""),
          overlayTitle: String(row["overlay_title"] ?? ""),
          overlayWorkspaceId: String(row["overlay_workspace_id"] ?? ""),
          distanceKm: Number(Number(row["distance_km"] ?? 0).toFixed(2)),
        };
      });
    } finally {
      await stmt.close();
    }
  }

  public async dispose(): Promise<void> {
    if (this.conn) {
      await this.conn.close().catch(() => undefined);
      this.conn = null;
    }
    if (this.db) {
      await this.db.terminate().catch(() => undefined);
      this.db = null;
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.initialized = false;
  }

  private resolveDimensionSqlExpression(safeField: string): string {
    const coreColumn = CORE_COLUMN_SQL[safeField];
    if (coreColumn) {
      return coreColumn;
    }
    return `json_extract_string(attributes_json, '$.${safeField}')`;
  }

  private toRowRecord(
    feature: PlaceFeature,
    workspaceId: string,
  ): DuckDbRowRecord {
    return {
      id: feature.id,
      workspace_id: workspaceId,
      title: feature.properties.title,
      country_code: feature.properties.countryCode,
      city: feature.properties.city,
      state_or_region: feature.properties.stateOrRegion ?? "",
      status: feature.properties.status,
      category: feature.properties.category,
      lng: feature.geometry.coordinates[0],
      lat: feature.geometry.coordinates[1],
      attributes_json: JSON.stringify(feature.properties.attributes ?? {}),
      metrics_json: JSON.stringify(feature.properties.metrics ?? {}),
    };
  }

  private async createEmptyTable(
    conn: import("@duckdb/duckdb-wasm").AsyncDuckDBConnection,
    tableName: "primary_places" | "overlay_places",
  ): Promise<void> {
    await conn.query(`
      CREATE OR REPLACE TABLE ${tableName} (
        id VARCHAR,
        workspace_id VARCHAR,
        title VARCHAR,
        country_code VARCHAR,
        city VARCHAR,
        state_or_region VARCHAR,
        status VARCHAR,
        category VARCHAR,
        lng DOUBLE,
        lat DOUBLE,
        attributes_json VARCHAR,
        metrics_json VARCHAR
      )
    `);
  }

  private async replaceTableFromRecords(
    conn: import("@duckdb/duckdb-wasm").AsyncDuckDBConnection,
    tableName: "primary_places" | "overlay_places",
    records: readonly DuckDbRowRecord[],
  ): Promise<void> {
    const db = this.db!;
    const fileName = `${tableName}.json`;
    await db.registerFileText(fileName, JSON.stringify(records));
    await conn.query(
      `CREATE OR REPLACE TABLE ${tableName} AS SELECT
        CAST(id AS VARCHAR) AS id,
        CAST(workspace_id AS VARCHAR) AS workspace_id,
        CAST(title AS VARCHAR) AS title,
        CAST(country_code AS VARCHAR) AS country_code,
        CAST(city AS VARCHAR) AS city,
        CAST(state_or_region AS VARCHAR) AS state_or_region,
        CAST(status AS VARCHAR) AS status,
        CAST(category AS VARCHAR) AS category,
        CAST(lng AS DOUBLE) AS lng,
        CAST(lat AS DOUBLE) AS lat,
        CAST(attributes_json AS VARCHAR) AS attributes_json,
        CAST(metrics_json AS VARCHAR) AS metrics_json
      FROM read_json_auto('${fileName}')`,
    );
  }

  public async queryWithinRadius(
    query: RadiusBufferQuery,
  ): Promise<RadiusQueryResult> {
    const conn = this.requireConnection();
    const center: [number, number] = [query.centerLng, query.centerLat];
    if (this.primaryCount === 0) {
      return {
        center,
        radiusKm: query.radiusKm,
        totalPlaces: 0,
        matchingPlaceIds: [],
        uniqueCountries: 0,
        uniqueRegions: 0,
        metricAggregates: query.metricFields.map((field) => ({
          field,
          count: 0,
          sum: 0,
          avg: 0,
          min: 0,
          max: 0,
        })),
        countryBuckets: [],
        regionBuckets: [],
        categoryBuckets: [],
      };
    }

    const safeMetrics = query.metricFields.map((field) =>
      SpatialSqlGuard.assertSafeIdentifier(field),
    );
    const primaryMetric = safeMetrics[0] ?? null;

    const haversineCte = `
      WITH in_radius AS (
        SELECT
          id,
          country_code,
          state_or_region,
          category,
          metrics_json,
          (6371.0088 * 2 * ASIN(SQRT(LEAST(1.0, GREATEST(0.0,
            POWER(SIN(RADIANS((lat - ?) / 2.0)), 2) +
            COS(RADIANS(?)) * COS(RADIANS(lat)) *
            POWER(SIN(RADIANS((lng - ?) / 2.0)), 2)
          ))))) AS dist_km
        FROM primary_places
      ),
      matched AS (
        SELECT * FROM in_radius WHERE dist_km <= ?
      )
    `;
    const baseParams = [
      query.centerLat,
      query.centerLat,
      query.centerLng,
      query.radiusKm,
    ];

    const idsStmt = await conn.prepare(
      `${haversineCte} SELECT id, country_code, state_or_region FROM matched`,
    );
    let matchingPlaceIds: string[] = [];
    let uniqueCountries = 0;
    let uniqueRegions = 0;
    try {
      const res = await idsStmt.query(...baseParams);
      const rows = res.toArray() as Array<Record<string, unknown>>;
      matchingPlaceIds = rows.map((r) => String(r["id"] ?? ""));
      uniqueCountries = new Set(
        rows.map((r) => String(r["country_code"] ?? "")).filter(Boolean),
      ).size;
      uniqueRegions = new Set(
        rows.map((r) => String(r["state_or_region"] ?? "")).filter(Boolean),
      ).size;
    } finally {
      await idsStmt.close();
    }

    const metricAggregates: MetricAggregate[] = [];
    for (const safeField of safeMetrics) {
      const metricStmt = await conn.prepare(`
        ${haversineCte}
        SELECT
          COUNT(val)::DOUBLE AS cnt,
          COALESCE(SUM(val), 0)::DOUBLE AS sum_val,
          COALESCE(AVG(val), 0)::DOUBLE AS avg_val,
          COALESCE(MIN(val), 0)::DOUBLE AS min_val,
          COALESCE(MAX(val), 0)::DOUBLE AS max_val
        FROM (
          SELECT TRY_CAST(json_extract_string(metrics_json, '$.${safeField}') AS DOUBLE) AS val
          FROM matched
        )
        WHERE val IS NOT NULL
      `);
      try {
        const res = await metricStmt.query(...baseParams);
        const row =
          (res.toArray()[0] as Record<string, unknown> | undefined) ?? {};
        metricAggregates.push({
          field: safeField,
          count: Number(row["cnt"] ?? 0),
          sum: Number(Number(row["sum_val"] ?? 0).toFixed(2)),
          avg: Number(Number(row["avg_val"] ?? 0).toFixed(2)),
          min: Number(Number(row["min_val"] ?? 0).toFixed(2)),
          max: Number(Number(row["max_val"] ?? 0).toFixed(2)),
        });
      } finally {
        await metricStmt.close();
      }
    }

    const queryBuckets = async (
      columnName: "country_code" | "state_or_region" | "category",
    ): Promise<DimensionBucket[]> => {
      const metricExpr = primaryMetric
        ? `COALESCE(TRY_CAST(json_extract_string(metrics_json, '$.${primaryMetric}') AS DOUBLE), 0)`
        : "0";
      const orderClause = primaryMetric
        ? "metric_sum DESC, cnt DESC, dim_key ASC"
        : "cnt DESC, dim_key ASC";
      const stmt = await conn.prepare(`
        ${haversineCte},
        totals AS (SELECT COUNT(*)::DOUBLE AS total_cnt FROM matched)
        SELECT
          matched.${columnName} AS dim_key,
          COUNT(*)::DOUBLE AS cnt,
          COALESCE(SUM(${metricExpr}), 0)::DOUBLE AS metric_sum,
          CASE WHEN totals.total_cnt > 0
            THEN ROUND((COUNT(*)::DOUBLE / totals.total_cnt) * 100, 1)
            ELSE 0
          END AS pct
        FROM matched, totals
        WHERE matched.${columnName} IS NOT NULL AND matched.${columnName} <> ''
        GROUP BY matched.${columnName}, totals.total_cnt
        ORDER BY ${orderClause}
        LIMIT 8
      `);
      try {
        const res = await stmt.query(...baseParams);
        return res.toArray().map((rawRow) => {
          const r = rawRow as Record<string, unknown>;
          return {
            key: String(r["dim_key"] ?? ""),
            count: Number(r["cnt"] ?? 0),
            percentage: Number(r["pct"] ?? 0),
            metricSum: Number(Number(r["metric_sum"] ?? 0).toFixed(2)),
          };
        });
      } finally {
        await stmt.close();
      }
    };

    const [countryBuckets, regionBuckets, categoryBuckets] = await Promise.all([
      queryBuckets("country_code"),
      queryBuckets("state_or_region"),
      queryBuckets("category"),
    ]);

    return {
      center,
      radiusKm: query.radiusKm,
      totalPlaces: matchingPlaceIds.length,
      matchingPlaceIds,
      uniqueCountries,
      uniqueRegions,
      metricAggregates,
      countryBuckets,
      regionBuckets,
      categoryBuckets,
    };
  }

  private requireConnection(): import("@duckdb/duckdb-wasm").AsyncDuckDBConnection {
    if (!this.conn) {
      throw new Error("DuckDbWasmBackend has not been initialized yet.");
    }
    return this.conn;
  }
}
