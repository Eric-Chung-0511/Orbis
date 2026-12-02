import {
  BarChart3,
  CircleDot,
  Cpu,
  Eye,
  FilterX,
  Globe,
  Layers,
  MapPin,
  Minus,
  Newspaper,
  X,
  Zap,
} from "lucide-react";
import { CATEGORY_TRANSLATION_KEYS } from "../../components/CategoryBadge.tsx";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type { DimensionBucket, PlaceCategory } from "../../facade/index.ts";
import { CountryIntelPanel } from "../country-intel/CountryIntelPanel.tsx";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface AnalyticsDrawerProps {
  readonly embeddedInSheet?: boolean;
  readonly isMinimized?: boolean;
  readonly onMinimize?: () => void;
  readonly desktopRightOffsetPx?: number;
  readonly desktopWidthPx?: number;
}

export function AnalyticsDrawer({
  embeddedInSheet = false,
  isMinimized = false,
  onMinimize,
  desktopRightOffsetPx,
  desktopWidthPx = 340,
}: AnalyticsDrawerProps = {}) {
  const facade = useWorldMapFacade();
  const {
    translations,
    analytics,
    overlayComparisons,
    queryTelemetry,
    isAnalyticsOpen,
    rightDrawerTab,
    countryIntel,
    viewportSyncEnabled,
    editorMode,
    filters,
    activeWorkspace,
    spatialTool,
  } = useWorldMapSnapshot();

  if (!isAnalyticsOpen || (!embeddedInSheet && isMinimized)) {
    return null;
  }

  const activeRadiusResult =
    spatialTool.mode === "radius_query" ? spatialTool.radiusResult : null;

  const isAnalyticsTheme = activeWorkspace?.themeType === "analytics";
  const accentBarClass = isAnalyticsTheme
    ? "from-sky-500 to-cyan-400"
    : "from-emerald-500 to-teal-400";

  const useRegionsChart = activeRadiusResult
    ? activeRadiusResult.regionBuckets.length > 1
    : analytics.topRegions.length > 1;
  const geoBuckets = activeRadiusResult
    ? useRegionsChart
      ? activeRadiusResult.regionBuckets
      : activeRadiusResult.countryBuckets
    : useRegionsChart
      ? analytics.topRegions
      : analytics.topCountries;
  const geoField = useRegionsChart ? "stateOrRegion" : "countryCode";
  const geoTitle = useRegionsChart
    ? translations["analytics.chartRegionsTitle"]
    : translations["analytics.chartCountriesTitle"];

  const effectiveTotalPlaces = activeRadiusResult
    ? activeRadiusResult.totalPlaces
    : analytics.totalPlaces;
  const effectiveCountriesCount = activeRadiusResult
    ? activeRadiusResult.uniqueCountries
    : analytics.uniqueCountries;
  const effectiveRegionsCount = activeRadiusResult
    ? activeRadiusResult.uniqueRegions
    : analytics.uniqueRegions;
  const effectiveMetricAggregates = activeRadiusResult
    ? activeRadiusResult.metricAggregates
    : analytics.metricAggregates;
  const effectiveDimensionField = activeRadiusResult
    ? "category"
    : analytics.primaryDimensionField;
  const effectiveDimensionBuckets = activeRadiusResult
    ? activeRadiusResult.categoryBuckets
    : analytics.primaryDimensionBuckets;

  const primaryMetric = effectiveMetricAggregates[0] ?? null;
  const secondaryMetric = effectiveMetricAggregates[1] ?? null;

  const formatLabel = (field: string, value: string): string => {
    if (field === "countryCode") {
      return `${value} · ${facade.getCountryDisplayName(value)}`;
    }
    if (field === "category" && value in CATEGORY_TRANSLATION_KEYS) {
      return translations[CATEGORY_TRANSLATION_KEYS[value as PlaceCategory]];
    }
    if (field === "status") {
      return value === "visited"
        ? translations["status.visited"]
        : translations["status.wishlist"];
    }
    return value;
  };

  const renderBarChart = (
    title: string,
    field: string,
    buckets: readonly DimensionBucket[],
  ) => {
    const maxValue = buckets.reduce(
      (max, item) =>
        Math.max(
          max,
          primaryMetric && item.metricSum > 0 ? item.metricSum : item.count,
        ),
      1,
    );

    return (
      <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-200">{title}</h3>
          <span className="text-[10px] text-slate-500">
            {primaryMetric ? primaryMetric.field : translations["analytics.kpiTotalPoints"]}
          </span>
        </div>

        {buckets.length === 0 ? (
          <p className="py-3 text-center text-xs text-slate-500">
            {translations["analytics.noData"]}
          </p>
        ) : (
          <div className="space-y-1.5">
            {buckets.map((bucket) => {
              const displayValue =
                primaryMetric && bucket.metricSum > 0
                  ? bucket.metricSum
                  : bucket.count;
              const widthPct = Math.max(6, Math.round((displayValue / maxValue) * 100));
              const isSelected =
                (field === "countryCode" &&
                  filters.countryCode === bucket.key) ||
                (filters.dimensionFilter?.field === field &&
                  filters.dimensionFilter.value === bucket.key);

              return (
                <button
                  key={bucket.key}
                  type="button"
                  onClick={() => facade.setDimensionFilter(field, bucket.key)}
                  className={`group w-full rounded-lg p-1.5 text-left transition ${
                    isSelected
                      ? "bg-sky-500/18 ring-1 ring-sky-400/50"
                      : "hover:bg-slate-800/70"
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate font-medium text-slate-200">
                      {formatLabel(field, bucket.key)}
                    </span>
                    <span className="shrink-0 font-mono text-slate-300">
                      {primaryMetric && bucket.metricSum > 0
                        ? `${bucket.metricSum.toLocaleString()} (${bucket.count})`
                        : `${bucket.count} · ${bucket.percentage}%`}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${accentBarClass} transition-all duration-300`}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  // Shift left on wide viewports when PlaceEditorDrawer is open so both panels stay visible.
  const positionClass =
    desktopRightOffsetPx !== undefined
      ? ""
      : editorMode !== "closed"
        ? "right-4 xl:right-[23.25rem]"
        : "right-4";

  return (
    <aside
      style={
        embeddedInSheet
          ? undefined
          : {
              top: "var(--panel-top-offset, 76px)",
              bottom: "var(--panel-bottom-offset, 116px)",
              width: `${desktopWidthPx}px`,
              ...(desktopRightOffsetPx !== undefined
                ? { right: `${desktopRightOffsetPx}px` }
                : {}),
            }
      }
      className={
        embeddedInSheet
          ? "flex min-h-0 flex-1 flex-col overflow-hidden"
          : `absolute ${UI_Z_INDEX.FLOATING_PANELS} flex max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-900/92 shadow-2xl backdrop-blur-xl transition-all duration-200 ${positionClass}`
      }
    >
      {/* Header with Analytics / Country Live Intel Tab Switcher */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2.5">
        <div
          className="grid flex-1 grid-cols-2 gap-1 rounded-xl bg-slate-950/80 p-1"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={rightDrawerTab === "analytics"}
            onClick={() => facade.setRightDrawerTab("analytics")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
              embeddedInSheet ? "min-h-[44px]" : ""
            } ${
              rightDrawerTab === "analytics"
                ? "bg-slate-800 text-white shadow"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <BarChart3
              className={`h-3.5 w-3.5 ${isAnalyticsTheme ? "text-cyan-400" : "text-emerald-400"}`}
            />
            <span className="truncate">
              {translations["intel.analyticsTabLabel"]}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={rightDrawerTab === "intel"}
            onClick={() => facade.setRightDrawerTab("intel")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
              embeddedInSheet ? "min-h-[44px]" : ""
            } ${
              rightDrawerTab === "intel"
                ? "bg-sky-500/20 text-sky-100 ring-1 ring-sky-400/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Newspaper className="h-3.5 w-3.5 text-sky-400" />
            <span className="truncate">{translations["intel.tabLabel"]}</span>
            {countryIntel.countryCode && (
              <span className="rounded bg-slate-900/90 px-1 py-0.5 font-mono text-[9px] text-sky-300">
                {countryIntel.countryCode}
              </span>
            )}
          </button>
        </div>

        {!embeddedInSheet && (
          <div className="flex shrink-0 items-center gap-0.5">
            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                title={translations["panel.minimizeButton"]}
                aria-label={translations["panel.minimizeButton"]}
                data-testid="minimize-analytics-button"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-sky-300"
              >
                <Minus className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => facade.setAnalyticsOpen(false)}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              aria-label={translations["editor.closeAria"]}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {rightDrawerTab === "intel" ? (
        <CountryIntelPanel />
      ) : (
        <>
          {/* Sync to Viewport Toggle */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/60 px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
            <Eye className="h-3.5 w-3.5 text-sky-400" />
            <span>{translations["analytics.syncViewport"]}</span>
          </div>
          <p className="truncate text-[10px] text-slate-400">
            {translations["analytics.syncViewportHint"]}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={viewportSyncEnabled}
          onClick={() => facade.setViewportSync(!viewportSyncEnabled)}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
            viewportSyncEnabled ? "bg-cyan-400" : "bg-slate-700"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 rounded-full bg-slate-950 transition ${
              viewportSyncEnabled ? "translate-x-4.5" : "translate-x-1"
            }`}
          />
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 space-y-3.5 overflow-y-auto p-3.5">
        {/* Stage 7B Radius Buffer Active Scope Banner */}
        {activeRadiusResult && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-cyan-400/45 bg-cyan-500/15 px-3 py-2 text-xs text-cyan-100">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold">
              <CircleDot className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
              <span className="truncate">
                {facade.t("spatial.radiusDrawerBanner", {
                  km: activeRadiusResult.radiusKm.toLocaleString(),
                  count: activeRadiusResult.totalPlaces.toLocaleString(),
                })}
              </span>
            </span>
            <button
              type="button"
              onClick={() => facade.clearSpatialTool()}
              className="shrink-0 rounded-lg bg-slate-900/80 px-2 py-0.5 text-[11px] font-medium text-cyan-200 transition hover:bg-slate-800 hover:text-white"
            >
              {translations["spatial.radiusClearButton"]}
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-400">
              <MapPin className="h-3 w-3 text-sky-400" />
              {translations["analytics.kpiTotalPoints"]}
            </span>
            <p className="mt-1 font-mono text-xl font-bold text-white">
              {effectiveTotalPlaces.toLocaleString()}
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-400">
              <Globe className="h-3 w-3 text-emerald-400" />
              {useRegionsChart
                ? translations["analytics.kpiRegions"]
                : translations["analytics.kpiCountries"]}
            </span>
            <p className="mt-1 font-mono text-xl font-bold text-white">
              {(useRegionsChart
                ? effectiveRegionsCount
                : effectiveCountriesCount
              ).toLocaleString()}
            </p>
          </div>

          {primaryMetric && (
            <div className="col-span-2 rounded-xl border border-cyan-500/25 bg-cyan-500/8 p-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-cyan-300">
                  <Zap className="h-3 w-3" />
                  {facade.t("analytics.kpiMetricSum", {
                    field: primaryMetric.field,
                  })}
                </span>
                <span className="font-mono text-[11px] text-cyan-200/80">
                  {facade.t("analytics.kpiMetricAvg", {
                    avg: primaryMetric.avg.toLocaleString(),
                  })}
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <p className="font-mono text-2xl font-bold text-cyan-200">
                  {primaryMetric.sum.toLocaleString()}
                </p>
                {secondaryMetric && (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                    <Layers className="h-3 w-3 text-slate-400" />
                    {secondaryMetric.field}:{" "}
                    <strong className="font-mono text-white">
                      {secondaryMetric.sum.toLocaleString()}
                    </strong>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Cross-filter banner */}
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>{translations["analytics.crossFilterHint"]}</span>
          {filters.dimensionFilter && (
            <button
              type="button"
              onClick={() => facade.setDimensionFilter(null, null)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-200 hover:bg-sky-500/30"
            >
              <FilterX className="h-3 w-3" />
              {translations["analytics.clearCrossFilter"]}
            </button>
          )}
        </div>

        {/* Geographic Top-N Bar Chart */}
        {renderBarChart(geoTitle, geoField, geoBuckets)}

        {/* Primary Dimension Breakdown Chart */}
        {renderBarChart(
          facade.t("analytics.chartDimensionTitle", {
            field: effectiveDimensionField,
          }),
          effectiveDimensionField,
          effectiveDimensionBuckets,
        )}

        {/* Primary vs. Overlay Cross-Dataset Comparison */}
        {overlayComparisons.length > 0 && (
          <div className="space-y-2 rounded-xl border border-violet-500/30 bg-violet-500/8 p-3">
            <h3 className="text-xs font-semibold text-violet-200">
              {translations["analytics.overlayCompareTitle"]}
            </h3>
            <div className="space-y-1.5">
              {overlayComparisons.map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/60 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="truncate font-medium text-slate-200">
                    {row.key.length === 2
                      ? `${row.key} · ${facade.getCountryDisplayName(row.key)}`
                      : row.key}
                  </span>
                  <div className="flex shrink-0 items-center gap-2 font-mono">
                    <span className="text-cyan-300">
                      {translations["analytics.overlayPrimaryCol"]}:{" "}
                      {row.primaryCount}
                    </span>
                    <span className="text-slate-600">|</span>
                    <span className="text-violet-300">
                      {translations["analytics.overlaySecondaryCol"]}:{" "}
                      {row.overlayCount}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Minimal Query Engine Telemetry Footer */}
      <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/80 px-4 py-2 text-[10px] font-mono text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <Cpu className="h-3 w-3 text-cyan-400" />
          {facade.t("analytics.telemetryEngine", {
            engine: queryTelemetry.engineName,
            count: queryTelemetry.analyzedCount.toLocaleString(),
            ms: queryTelemetry.durationMs.toFixed(2),
          })}
        </span>
      </div>
        </>
      )}
    </aside>
  );
}
