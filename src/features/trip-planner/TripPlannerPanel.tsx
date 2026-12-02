import {
  ArrowDown,
  ArrowUp,
  Bike,
  Car,
  Film,
  Footprints,
  Plus,
  Route,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type { TripTravelMode } from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

export interface TripPlannerPanelProps {
  readonly embeddedInSheet?: boolean;
  readonly desktopRightOffsetPx?: number;
  readonly desktopWidthPx?: number;
}

const TRAVEL_MODES: ReadonlyArray<{
  readonly mode: TripTravelMode;
  readonly labelKey: "trip.modeWalk" | "trip.modeBike" | "trip.modeDrive";
  readonly icon: typeof Footprints;
}> = [
  { mode: "walk", labelKey: "trip.modeWalk", icon: Footprints },
  { mode: "bike", labelKey: "trip.modeBike", icon: Bike },
  { mode: "drive", labelKey: "trip.modeDrive", icon: Car },
];

/**
 * Smart Day-Trip Optimizer Panel:
 * Select 2-12 saved places, optimize visiting order with zero-API TSP/2-opt,
 * inspect per-leg distance & walking/cycling/driving ETA, visualize numbered
 * stops (`1 -> 2 -> 3`) on the map, and preview directly in 3D Story Mode.
 */
export function TripPlannerPanel({
  embeddedInSheet = false,
  desktopRightOffsetPx = 16,
  desktopWidthPx = 340,
}: TripPlannerPanelProps = {}) {
  const facade = useWorldMapFacade();
  const { tripPlanner, places, translations } = useWorldMapSnapshot();

  if (!tripPlanner.isOpen) {
    return null;
  }

  const selectedSet = new Set(tripPlanner.stopIds);
  const availableToAdd = places.filter((p) => !selectedSet.has(p.id));

  const body = (
    <div data-testid="trip-planner-body" className="flex flex-col gap-3">
      <p className="text-[11px] leading-relaxed text-slate-400">
        {translations["trip.subtitle"]}
      </p>

      {/* Travel Mode Switcher */}
      <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/80 p-1">
        {TRAVEL_MODES.map(({ mode, labelKey, icon: Icon }) => {
          const active = tripPlanner.travelMode === mode;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => facade.setTripPlannerTravelMode(mode)}
              className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg text-xs font-medium transition ${
                active
                  ? "bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400/50"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{translations[labelKey]}</span>
            </button>
          );
        })}
      </div>

      {/* Route Totals & Primary Actions */}
      {tripPlanner.stops.length > 0 && (
        <div className="space-y-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3">
          <div className="flex items-center justify-between gap-2">
            <p
              data-testid="trip-planner-summary"
              className="font-mono text-xs font-semibold text-emerald-200"
            >
              {facade.t("trip.totalSummary", {
                stops: tripPlanner.stops.length,
                km: tripPlanner.totalDistanceKm.toFixed(1),
                mins: tripPlanner.totalDurationMinutes,
              })}
            </p>
            {tripPlanner.stops.length >= 2 && (
              <span
                data-testid="trip-route-source-badge"
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  tripPlanner.isExactRoad
                    ? "border border-emerald-400/50 bg-emerald-500/20 text-emerald-100"
                    : tripPlanner.isLoadingRoad
                      ? "border border-amber-400/40 bg-amber-500/15 text-amber-200 animate-pulse"
                      : "border border-slate-600/80 bg-slate-900 text-slate-300"
                }`}
              >
                {tripPlanner.isExactRoad
                  ? translations["road.badgeExact"]
                  : tripPlanner.isLoadingRoad
                    ? translations["road.calculating"]
                    : translations["road.badgeEstimated"]}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="trip-optimize-button"
              disabled={tripPlanner.stops.length < 3}
              onClick={() => facade.optimizeTripPlannerOrder()}
              className="mobile-touch-target inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{translations["trip.optimizeButton"]}</span>
            </button>
            <button
              type="button"
              data-testid="trip-story-preview-button"
              disabled={tripPlanner.stops.length < 2}
              onClick={() => facade.startStoryFromTripPlan()}
              className="mobile-touch-target inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/20 px-2.5 py-1.5 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Film className="h-3.5 w-3.5 text-amber-300" />
              <span>{translations["trip.applyStoryButton"]}</span>
            </button>
          </div>
          {tripPlanner.isOptimized && (
            <p className="text-[11px] font-medium text-emerald-300">
              {translations["trip.optimizedToast"]}
            </p>
          )}
        </div>
      )}

      {/* Ordered Stops List with Per-Leg Connectors */}
      {tripPlanner.stops.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-700/80 bg-slate-950/60 p-4 text-center text-xs text-slate-400">
          {translations["trip.emptyHint"]}
        </div>
      ) : (
        <div className="space-y-1.5">
          {tripPlanner.stops.map((stop, idx) => {
            const leg = tripPlanner.legs[idx];
            return (
              <div key={stop.id} className="space-y-1">
                <div
                  data-testid={`trip-stop-row-${idx + 1}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/85 px-2.5 py-2"
                >
                  <button
                    type="button"
                    onClick={() =>
                      facade.flyToCoordinates(stop.geometry.coordinates, 16)
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold text-white ${
                        idx === 0 ? "bg-emerald-500" : "bg-sky-600"
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-slate-100">
                          {stop.properties.title}
                        </span>
                        {idx === 0 && (
                          <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.25 text-[9px] font-semibold text-emerald-300">
                            {translations["trip.startStopBadge"]}
                          </span>
                        )}
                      </div>
                      <span className="block truncate text-[10px] text-slate-400">
                        {stop.properties.city}
                      </span>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => facade.moveTripPlannerStop(stop.id, "up")}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                      aria-label="Move stop up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === tripPlanner.stops.length - 1}
                      onClick={() => facade.moveTripPlannerStop(stop.id, "down")}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                      aria-label="Move stop down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => facade.removeTripPlannerStop(stop.id)}
                      className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                      aria-label="Remove stop"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {leg && (
                  <div className="ml-4 flex items-center gap-2 border-l-2 border-dashed border-emerald-500/40 pl-3 py-0.5 font-mono text-[10px] text-emerald-300/90">
                    <span>
                      {leg.distanceKm < 1
                        ? `${Math.round(leg.distanceKm * 1000)} m`
                        : `${leg.distanceKm.toFixed(1)} km`}
                    </span>
                    <span>·</span>
                    <span>~{leg.durationMinutes} min</span>
                  </div>
                )}
              </div>
            );
          })}

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={() => facade.clearTripPlanner()}
              className="text-[11px] font-medium text-slate-400 hover:text-rose-300"
            >
              {translations["trip.clearButton"]}
            </button>
          </div>
        </div>
      )}

      {/* Quick Add Saved Places */}
      {availableToAdd.length > 0 && (
        <div className="space-y-1.5 border-t border-slate-800 pt-2.5">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            {translations["trip.pickSavedTitle"]}
          </span>
          <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
            {availableToAdd.slice(0, 20).map((place) => (
              <button
                key={place.id}
                type="button"
                onClick={() => facade.toggleTripPlannerStop(place.id)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:border-emerald-400/50 hover:bg-slate-900"
              >
                <span className="truncate">{place.properties.title}</span>
                <Plus className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (embeddedInSheet) {
    return <div className="p-4">{body}</div>;
  }

  return (
    <aside
      role="region"
      aria-label={translations["trip.title"]}
      data-testid="trip-planner-panel"
      style={{
        top: "var(--panel-top-offset, 76px)",
        bottom: "var(--panel-bottom-offset, 24px)",
        right: `${desktopRightOffsetPx}px`,
        width: `${desktopWidthPx}px`,
      }}
      className={`absolute ${UI_Z_INDEX.FLOATING_PANELS} flex flex-col overflow-hidden rounded-2xl border border-emerald-400/30 bg-slate-900/92 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-400/40 bg-emerald-500/15 text-emerald-300">
            <Route className="h-3.5 w-3.5" />
          </div>
          <span className="truncate text-xs font-semibold text-emerald-100">
            {translations["trip.title"]}
          </span>
        </div>
        <button
          type="button"
          onClick={() => facade.setTripPlannerOpen(false)}
          aria-label={translations["editor.closeAria"]}
          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">{body}</div>
    </aside>
  );
}
