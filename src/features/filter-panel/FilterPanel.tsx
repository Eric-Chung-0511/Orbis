import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Bookmark,
  ChevronLeft,
  Dices,
  Layers,
  List,
  MapPin,
  RotateCcw,
  Route,
  Search,
  Sparkles,
  Star,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  CATEGORY_TRANSLATION_KEYS,
  CategoryBadge,
} from "../../components/CategoryBadge.tsx";
import { StatusBadge } from "../../components/StatusBadge.tsx";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  PLACE_CATEGORIES,
  type PlaceCategoryFilter,
  type PlaceStatusFilter,
  type TranslationKey,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

const STATUS_OPTIONS: readonly {
  readonly value: PlaceStatusFilter;
  readonly labelKey: TranslationKey;
}[] = [
  { value: "all", labelKey: "status.all" },
  { value: "visited", labelKey: "status.visited" },
  { value: "wishlist", labelKey: "status.wishlist" },
];

interface FilterPanelProps {
  readonly embeddedInSheet?: boolean;
  readonly isMinimized?: boolean;
  readonly onMinimizedChange?: (minimized: boolean) => void;
  readonly desktopWidthPx?: number;
  readonly onOpenAiTripAdvisor?: () => void;
}

export function FilterPanel({
  embeddedInSheet = false,
  isMinimized,
  onMinimizedChange,
  desktopWidthPx = 320,
  onOpenAiTripAdvisor,
}: FilterPanelProps = {}) {
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const collapsed = isMinimized ?? internalCollapsed;
  const setCollapsed = (next: boolean) => {
    if (onMinimizedChange) {
      onMinimizedChange(next);
    } else {
      setInternalCollapsed(next);
    }
  };
  const [confirmAction, setConfirmAction] = useState<
    "none" | "clear" | "wishlist" | "clear_tracks"
  >("none");
  const facade = useWorldMapFacade();
  const {
    isReadOnly,
    isSaving,
    locale,
    translations,
    workspaces,
    activeWorkspace,
    activeWorkspaceId,
    overlayWorkspaceIds,
    overlayDatasets,
    places,
    filteredPlaces,
    randomPickCandidateCount,
    isRandomPickFromRadius,
    workspaceTracks,
    availableCountries,
    availableTags,
    availableCompanions,
    filters,
    selectedPlaceId,
    isLoading,
  } = useWorldMapSnapshot();

  useEffect(() => {
    if (confirmAction === "none") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSaving) {
        event.preventDefault();
        setConfirmAction("none");
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [confirmAction, isSaving]);

  const visitedCount = places.filter(
    (feature) => feature.properties.status === "visited",
  ).length;
  const trackCount = workspaceTracks.features.length;
  const totalTrackDistanceKm = workspaceTracks.features.reduce(
    (sum, track) => sum + (track.properties.distanceKm ?? 0),
    0,
  );
  const activeWorkspaceName =
    activeWorkspace?.name[locale] ?? translations["app.title"];

  const overlayCandidates = workspaces.filter(
    (workspace) => workspace.id !== activeWorkspaceId,
  );

  const hasActiveFilters =
    filters.status !== "all" ||
    filters.countryCode !== "ALL" ||
    filters.category !== "all" ||
    filters.tag !== null ||
    Boolean(filters.companion) ||
    filters.dimensionFilter !== null ||
    filters.searchQuery.trim().length > 0;

  if (!embeddedInSheet && collapsed) {
    const expandLabel = translations["panel.expandPlacesTooltip"];
    return (
      <div
        style={{ top: "var(--panel-top-offset, 76px)" }}
        className={`group absolute left-4 ${UI_Z_INDEX.FLOATING_PANELS} flex items-center`}
      >
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title={expandLabel}
          aria-label={expandLabel}
          data-testid="dock-expand-places"
          className="relative flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-700/80 bg-slate-900/90 text-slate-100 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl transition hover:border-sky-400/55 hover:bg-slate-800/95 hover:text-white"
        >
          <List className="h-4 w-4 text-sky-400" />
          <span className="absolute -top-1.5 -right-1.5 min-w-[1.25rem] rounded-full border border-slate-800 bg-sky-500 px-1 py-0.25 text-center font-mono text-[10px] font-bold leading-tight text-slate-950 shadow">
            {filteredPlaces.length}
          </span>
        </button>
        <span
          role="tooltip"
          className="pointer-events-none ml-2 hidden whitespace-nowrap rounded-lg border border-slate-700/80 bg-slate-950/95 px-2.5 py-1 text-[11px] font-medium text-slate-100 shadow-xl backdrop-blur-md group-hover:inline-block"
        >
          {expandLabel} ({filteredPlaces.length}/{places.length})
        </span>
      </div>
    );
  }

  return (
    <aside
      style={
        embeddedInSheet
          ? undefined
          : {
              top: "var(--panel-top-offset, 76px)",
              bottom: "var(--panel-bottom-offset, 116px)",
              width: `${desktopWidthPx}px`,
            }
      }
      className={
        embeddedInSheet
          ? "flex min-h-0 flex-1 flex-col overflow-hidden"
          : `absolute left-4 ${UI_Z_INDEX.FLOATING_PANELS} flex max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-900/88 shadow-2xl backdrop-blur-xl transition-all duration-200`
      }
    >
      {!embeddedInSheet && (
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-4 py-3">
        <div>
          <h1 className="text-sm font-semibold tracking-tight text-slate-100">
            {translations["app.title"]}
          </h1>
          <p className="text-[11px] text-slate-400">
            {facade.t("filter.showingCount", {
              filtered: filteredPlaces.length,
              total: places.length,
            })}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => facade.resetFilters()}
              title={translations["filter.resetTooltip"]}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-sky-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title={translations["filter.collapseTooltip"]}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        </div>
      </div>
      )}

      {/* Filter Controls */}
      <div className="max-h-[46%] shrink-0 space-y-3 overflow-y-auto border-b border-slate-800 p-3.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={filters.searchQuery}
            onChange={(event) => facade.setSearchQuery(event.target.value)}
            placeholder={translations["filter.searchPlaceholder"]}
            className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 py-1.5 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none transition focus:border-sky-500/60"
          />
        </div>

        {/* Status toggle */}
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-950/70 p-1">
          {STATUS_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => facade.setStatusFilter(option.value)}
              className={`rounded-lg py-1 text-xs font-medium transition ${
                filters.status === option.value
                  ? "bg-slate-800 text-white shadow"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {translations[option.labelKey]}
            </button>
          ))}
        </div>

        {/* Country & Category selects */}
        <div className="grid grid-cols-2 gap-2">
          <select
            aria-label={translations["filter.countrySelectAria"]}
            value={filters.countryCode}
            onChange={(event) => facade.setCountryFilter(event.target.value)}
            className="rounded-xl border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-sky-500/60"
          >
            <option value="ALL">{translations["filter.allCountries"]}</option>
            {availableCountries.map((code) => (
              <option key={code} value={code}>
                {code} — {facade.getCountryDisplayName(code)}
              </option>
            ))}
          </select>

          <select
            aria-label={translations["filter.categorySelectAria"]}
            value={filters.category}
            onChange={(event) =>
              facade.setCategoryFilter(
                event.target.value as PlaceCategoryFilter,
              )
            }
            className="rounded-xl border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-sky-500/60"
          >
            <option value="all">{translations["filter.allCategories"]}</option>
            {PLACE_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {translations[CATEGORY_TRANSLATION_KEYS[category]]}
              </option>
            ))}
          </select>
        </div>

        {/* Random Place Picker ("Pick One For Me") */}
        <button
          type="button"
          disabled={randomPickCandidateCount === 0}
          title={
            randomPickCandidateCount === 0
              ? translations["randomPick.emptyTooltip"]
              : translations["randomPick.button"]
          }
          onClick={() => {
            facade.pickRandomPlace();
          }}
          className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
            randomPickCandidateCount > 0
              ? "border-emerald-400/40 bg-gradient-to-r from-emerald-500/18 via-teal-500/14 to-sky-500/18 text-emerald-100 shadow-sm hover:border-emerald-300/65 hover:from-emerald-500/28 hover:to-sky-500/28 hover:text-white"
              : "cursor-not-allowed border-slate-800 bg-slate-950/50 text-slate-500"
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Dices
              className={`h-3.5 w-3.5 shrink-0 ${
                randomPickCandidateCount > 0
                  ? "text-emerald-300"
                  : "text-slate-600"
              }`}
            />
            <span>{translations["randomPick.button"]}</span>
          </span>

          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            {isRandomPickFromRadius && (
              <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-cyan-200">
                {translations["randomPick.radiusScopeHint"]}
              </span>
            )}
            <span
              className={`rounded-md px-1.5 py-0.5 ${
                randomPickCandidateCount > 0
                  ? "bg-slate-950/70 text-emerald-200"
                  : "bg-slate-900/70 text-slate-500"
              }`}
            >
              {randomPickCandidateCount}
            </span>
          </span>
        </button>

        {/* Local AI Trip Advisor button (Desktop Studio only) */}
        {!embeddedInSheet &&
          !isReadOnly &&
          facade.isLocalAiSupported() &&
          onOpenAiTripAdvisor &&
          filteredPlaces.length > 0 && (
            <button
              type="button"
              data-testid="filter-panel-ai-trip-advisor-button"
              onClick={onOpenAiTripAdvisor}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-violet-400/40 bg-gradient-to-r from-violet-500/20 via-indigo-500/15 to-fuchsia-500/15 px-3 py-2 text-xs font-semibold text-violet-100 shadow-sm transition hover:border-violet-300/70 hover:from-violet-500/30 hover:to-fuchsia-500/25 active:scale-[0.99]"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                <span className="truncate">
                  {translations["aiAdvisor.triggerButton"]}
                </span>
              </span>
              <span className="shrink-0 rounded-md bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-violet-200">
                {filters.tag ? `#${filters.tag}` : filteredPlaces.length}
              </span>
            </button>
          )}

        {/* Active Cross-Filter Badge */}
        {filters.dimensionFilter && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] text-cyan-200">
            <span className="truncate">
              {facade.t("filter.activeDimensionBadge", {
                field: filters.dimensionFilter.field,
                value: filters.dimensionFilter.value,
              })}
            </span>
            <button
              type="button"
              onClick={() => facade.setDimensionFilter(null, null)}
              className="shrink-0 font-bold text-cyan-300 hover:text-white"
            >
              ×
            </button>
          </div>
        )}

        {/* Companions reverse-lookup filter ("Went With") */}
        {availableCompanions.length > 0 && (
          <div
            data-testid="companion-filter-section"
            className="space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                <Users className="h-3 w-3 text-violet-400" />
                <span>{translations["memory.filterByCompanionLabel"]}</span>
              </span>
              {filters.companion && (
                <button
                  type="button"
                  onClick={() => facade.setCompanionFilter(null)}
                  className="text-[10px] font-medium text-violet-300 hover:text-white"
                >
                  {translations["memory.clearCompanionFilter"]}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {availableCompanions.slice(0, 10).map((companion) => {
                const active = filters.companion === companion;
                return (
                  <button
                    key={companion}
                    type="button"
                    data-testid={`companion-filter-pill-${companion}`}
                    aria-pressed={active}
                    onClick={() => facade.setCompanionFilter(companion)}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                      active
                        ? "border border-violet-400/60 bg-violet-500/25 text-violet-100"
                        : "border border-slate-700/70 bg-slate-950/60 text-slate-300 hover:border-violet-500/40 hover:text-violet-200"
                    }`}
                  >
                    @{companion}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Top tags */}
        {availableTags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {availableTags.slice(0, 8).map((tag) => {
              const active = filters.tag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => facade.setTagFilter(tag)}
                  className={`rounded-full px-2 py-0.5 text-[11px] transition ${
                    active
                      ? "border border-sky-400/50 bg-sky-500/20 text-sky-200"
                      : "border border-slate-700/70 bg-slate-950/60 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                  }`}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
        )}

        {/* Layer Overlay Manager */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
              <Layers className="h-3 w-3 text-violet-400" />
              {translations["overlay.sectionTitle"]}
            </span>
            {overlayWorkspaceIds.length > 0 && (
              <button
                type="button"
                onClick={() => facade.clearOverlayWorkspaces()}
                className="text-[10px] font-medium text-violet-300 hover:text-white"
              >
                {translations["overlay.clearAll"]}
              </button>
            )}
          </div>

          {overlayCandidates.length === 0 ? (
            <p className="text-[10px] text-slate-500">
              {translations["overlay.emptyHint"]}
            </p>
          ) : (
            <div className="space-y-1">
              {overlayCandidates.map((workspace) => {
                const isChecked = overlayWorkspaceIds.includes(workspace.id);
                const activeDataset = overlayDatasets.find(
                  (d) => d.workspaceId === workspace.id,
                );
                return (
                  <label
                    key={workspace.id}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] transition ${
                      isChecked
                        ? "bg-violet-500/15 text-violet-200"
                        : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() =>
                          void facade.toggleOverlayWorkspace(workspace.id)
                        }
                        className="h-3.5 w-3.5 rounded accent-violet-400"
                      />
                      <span className="truncate">{workspace.name[locale]}</span>
                    </span>
                    {activeDataset && (
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/30"
                        style={{ backgroundColor: activeDataset.color }}
                      />
                    )}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Compact GPX / KML Tracks Status Strip */}
      {trackCount > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-cyan-500/25 bg-cyan-950/35 px-3.5 py-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-cyan-200">
            <Route className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
            <span className="truncate">
              {facade.t("tracks.loadedSummary", {
                count: trackCount,
                km: totalTrackDistanceKm.toFixed(1),
              })}
            </span>
          </div>
          {!isReadOnly && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setConfirmAction("clear_tracks")}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/12 px-2 py-0.5 text-[10px] font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-40"
            >
              <Trash2 className="h-2.5 w-2.5" />
              <span>{translations["tracks.clearButton"]}</span>
            </button>
          )}
        </div>
      )}

      {/* Synchronized Place List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {isLoading ? (
          <div className="py-10 text-center text-xs text-slate-400">
            {translations["app.loadingPlaces"]}
          </div>
        ) : filteredPlaces.length === 0 ? (
          <div className="space-y-2 py-10 text-center">
            <p className="text-xs text-slate-400">
              {translations["filter.emptyState"]}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => facade.resetFilters()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
              >
                {translations["filter.clearFilters"]}
              </button>
            )}
          </div>
        ) : (
          <ul className="space-y-1.5">
            {filteredPlaces.map((feature) => {
              const props = feature.properties;
              const isSelected = selectedPlaceId === feature.id;
              const statusLabel =
                props.status === "visited"
                  ? translations["status.visited"]
                  : translations["status.wishlist"];
              const categoryLabel =
                translations[CATEGORY_TRANSLATION_KEYS[props.category]];

              return (
                <li key={feature.id}>
                  <button
                    type="button"
                    onClick={() => facade.selectPlace(feature.id)}
                    className={`w-full rounded-xl border p-2.5 text-left transition ${
                      isSelected
                        ? "border-sky-400/50 bg-sky-500/12 shadow-md"
                        : "border-slate-800/80 bg-slate-950/50 hover:border-slate-700 hover:bg-slate-800/60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-1 text-xs font-semibold text-slate-100">
                        {props.title}
                      </span>
                      <StatusBadge status={props.status} label={statusLabel} />
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1 truncate">
                        <MapPin className="h-3 w-3 shrink-0 text-slate-500" />
                        {props.city},{" "}
                        {facade.getCountryDisplayName(props.countryCode)}
                      </span>
                      {props.rating !== undefined && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-amber-300">
                          <Star className="h-3 w-3 fill-amber-300" />
                          {props.rating}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <CategoryBadge
                        category={props.category}
                        label={categoryLabel}
                      />
                      {facade.getPlaceVisitCount(feature) >= 2 && (
                        <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
                          {facade.t("memory.visitCountBadge", {
                            count: facade.getPlaceVisitCount(feature),
                          })}
                        </span>
                      )}
                      {facade.getPlaceCompanions(feature)
                        .slice(0, 2)
                        .map((companion) => (
                          <span
                            key={companion}
                            className="rounded-full border border-violet-400/30 bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-200"
                          >
                            @{companion}
                          </span>
                        ))}
                      {props.tags.slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Subtle Studio-Only Workspace Bulk Cleanup Footer */}
      {!isReadOnly && (places.length > 0 || trackCount > 0) && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800/90 bg-slate-950/70 px-3 py-2">
          {visitedCount > 0 ? (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setConfirmAction("wishlist")}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-amber-500/10 hover:text-amber-300 disabled:opacity-40"
            >
              <Bookmark className="h-3 w-3" />
              <span>{translations["filter.markAllWishlistButton"]}</span>
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            disabled={isSaving}
            onClick={() => setConfirmAction("clear")}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-rose-500/12 hover:text-rose-300 disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            <span>{translations["filter.clearWorkspaceButton"]}</span>
          </button>
        </div>
      )}

      {/* Secondary Confirmation Modal (Studio only, rendered at z-60 via Portal) */}
      {!isReadOnly &&
        confirmAction !== "none" &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              confirmAction === "clear"
                ? translations["filter.clearWorkspaceConfirmTitle"]
                : confirmAction === "clear_tracks"
                  ? translations["tracks.clearConfirmTitle"]
                  : translations["filter.markAllWishlistConfirmTitle"]
            }
            className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm`}
          >
            <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className={`h-4 w-4 ${
                      confirmAction === "clear" ||
                      confirmAction === "clear_tracks"
                        ? "text-rose-400"
                        : "text-amber-400"
                    }`}
                  />
                  <h2 className="text-sm font-semibold text-white">
                    {confirmAction === "clear"
                      ? translations["filter.clearWorkspaceConfirmTitle"]
                      : confirmAction === "clear_tracks"
                        ? translations["tracks.clearConfirmTitle"]
                        : translations["filter.markAllWishlistConfirmTitle"]}
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setConfirmAction("none")}
                  className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                  aria-label={translations["editor.closeAria"]}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-5 text-xs leading-relaxed text-slate-300">
                {confirmAction === "clear"
                  ? facade.t("filter.clearWorkspaceConfirmBody", {
                      name: activeWorkspaceName,
                      count: places.length,
                    })
                  : confirmAction === "clear_tracks"
                    ? facade.t("tracks.clearConfirmBody", {
                        name: activeWorkspaceName,
                        count: trackCount,
                        km: totalTrackDistanceKm.toFixed(1),
                      })
                    : facade.t("filter.markAllWishlistConfirmBody", {
                        name: activeWorkspaceName,
                        count: places.length,
                      })}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/70 px-5 py-3">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setConfirmAction("none")}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
                >
                  {translations["editor.cancel"]}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={async () => {
                    try {
                      if (confirmAction === "clear") {
                        await facade.clearWorkspacePlaces(activeWorkspaceId);
                      } else if (confirmAction === "clear_tracks") {
                        await facade.clearWorkspaceTracks(activeWorkspaceId);
                      } else {
                        await facade.convertAllWorkspacePlacesToWishlist(
                          activeWorkspaceId,
                        );
                      }
                      setConfirmAction("none");
                    } catch {
                      // Error surfaced cleanly via WorldMapSnapshot.errorMessage
                      setConfirmAction("none");
                    }
                  }}
                  className={`rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                    confirmAction === "clear" ||
                    confirmAction === "clear_tracks"
                      ? "bg-rose-600 text-white hover:bg-rose-500"
                      : "bg-amber-400 text-slate-950 hover:bg-amber-300"
                  }`}
                >
                  {isSaving
                    ? translations["filter.processingAction"]
                    : confirmAction === "clear"
                      ? translations["filter.clearWorkspaceConfirmAction"]
                      : confirmAction === "clear_tracks"
                        ? translations["tracks.clearConfirmAction"]
                        : translations["filter.markAllWishlistConfirmAction"]}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </aside>
  );
}
