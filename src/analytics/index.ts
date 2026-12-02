export { SpatialSqlGuard } from "./ISpatialQueryBackend.ts";
export type {
  SpatialTableName,
  SpatialSummaryQuery,
  SpatialSummaryQueryResult,
  DimensionBreakdownQuery,
  OverlayCrossCompareQuery,
  ProximityQuery,
  ParameterizedSqlFragment,
  ISpatialQueryBackend,
} from "./ISpatialQueryBackend.ts";
export { InMemoryFallbackBackend } from "./InMemoryFallbackBackend.ts";
export { LightweightAnalyticsEngine } from "./LightweightAnalyticsEngine.ts";
export { DuckDbWasmBackend } from "./DuckDbWasmBackend.ts";
export { SpatialQueryEngine } from "./SpatialQueryEngine.ts";
export type {
  SpatialQueryEngineOptions,
  TimedQueryResult,
} from "./SpatialQueryEngine.ts";
