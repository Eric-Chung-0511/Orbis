import { useEffect, useState } from "react";
import {
  Bike,
  Bus,
  Car,
  Footprints,
  Loader2,
  Navigation,
  Route,
  TrainFront,
} from "lucide-react";
import type { Coordinates, TravelEstimate } from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

export interface TransitAdvisorWidgetProps {
  readonly coordinates: Coordinates;
  readonly placeName: string;
  readonly distanceFromUserKm: number | null;
}

function formatDurationMinutes(mins: number, locale: "zh-TW" | "en"): string {
  if (mins < 60) {
    return locale === "zh-TW" ? `${mins} 分` : `${mins}m`;
  }
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (locale === "zh-TW") {
    return m === 0 ? `${h} 小時` : `${h} 時 ${m} 分`;
  }
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function formatMetersShort(meters: number): string {
  if (meters < 1000) {
    return `${meters} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Compact, zero-cost "How to Get There" widget:
 * 1. Door-to-door walking / cycling / driving ETA & smart mode recommendation
 * 2. On-demand nearest MRT/rail & bus stop probe (Overpass 3-mirror failover)
 * 3. 1-tap official Google Maps & Apple Maps public transit deep links
 */
export function TransitAdvisorWidget({
  coordinates,
  placeName,
  distanceFromUserKm,
}: TransitAdvisorWidgetProps) {
  const facade = useWorldMapFacade();
  const { transitLookup, userGpsLocation, locale, translations } =
    useWorldMapSnapshot();

  const targetKey = `${coordinates[0].toFixed(4)},${coordinates[1].toFixed(4)}`;
  const [exactRoadEstimate, setExactRoadEstimate] =
    useState<TravelEstimate | null>(null);
  const [isLoadingExactRoad, setIsLoadingExactRoad] = useState(false);

  useEffect(() => {
    setExactRoadEstimate(null);
    setIsLoadingExactRoad(false);
  }, [targetKey]);

  const isCurrentTarget = transitLookup.targetKey === targetKey;
  const isLoading = isCurrentTarget && transitLookup.isLoading;
  const hasQueried = isCurrentTarget && !transitLookup.isLoading;

  const estimate: TravelEstimate | null =
    exactRoadEstimate ??
    (distanceFromUserKm !== null
      ? facade.getTravelEstimateForKm(distanceFromUserKm)
      : null);

  const handleFetchExactRoad = async () => {
    if (!userGpsLocation || isLoadingExactRoad) {
      return;
    }
    setIsLoadingExactRoad(true);
    try {
      const resolved = await facade.fetchRealRoadEstimate(
        userGpsLocation,
        coordinates,
        "walk",
      );
      if (resolved) {
        setExactRoadEstimate(resolved);
      }
    } finally {
      setIsLoadingExactRoad(false);
    }
  };

  const recommendationText =
    estimate?.recommendedMode === "walk"
      ? translations["transit.recommendWalk"]
      : estimate?.recommendedMode === "bike_or_bus"
        ? translations["transit.recommendBikeOrBus"]
        : estimate?.recommendedMode === "transit_or_drive"
          ? translations["transit.recommendTransitOrDrive"]
          : null;

  return (
    <div
      data-testid="transit-advisor-widget"
      className="space-y-2.5 rounded-xl border border-cyan-500/25 bg-slate-950/75 p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
          <TrainFront className="h-3.5 w-3.5 text-cyan-400" />
          <span>{translations["transit.sectionTitle"]}</span>
        </span>
      </div>

      {/* Door-to-door Travel ETA Chips & Smart Mode Recommendation */}
      {estimate && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold text-emerald-200">
              {estimate.isExactRoad
                ? formatMetersShort(estimate.roadEstimateMeters)
                : facade.t("road.walkDistanceLabel", {
                    distance: formatMetersShort(estimate.roadEstimateMeters),
                  })}
            </span>
            <div className="flex items-center gap-1.5">
              <span
                className={`rounded-full px-1.5 py-0.25 text-[10px] font-semibold ${
                  estimate.isExactRoad
                    ? "border border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                    : "border border-slate-700 bg-slate-900 text-slate-400"
                }`}
              >
                {estimate.isExactRoad
                  ? translations["road.badgeExact"]
                  : translations["road.badgeEstimated"]}
              </span>
              {userGpsLocation && !estimate.isExactRoad && (
                <button
                  type="button"
                  disabled={isLoadingExactRoad}
                  onClick={() => void handleFetchExactRoad()}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  {isLoadingExactRoad ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  ) : (
                    <Route className="h-2.5 w-2.5" />
                  )}
                  <span>{translations["road.fetchExactButton"]}</span>
                </button>
              )}
            </div>
          </div>
          {recommendationText && (
            <p
              data-testid="transit-recommendation"
              className="rounded-lg border border-emerald-400/30 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-medium text-emerald-200"
            >
              {recommendationText}
            </p>
          )}
          <div className="grid grid-cols-3 gap-1.5 text-[11px]">
            <div className="flex items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-900/80 px-1.5 py-1 text-slate-200">
              <Footprints className="h-3 w-3 shrink-0 text-emerald-300" />
              <span className="truncate">
                {formatDurationMinutes(estimate.walkMinutes, locale)}
              </span>
            </div>
            <div className="flex items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-900/80 px-1.5 py-1 text-slate-200">
              <Bike className="h-3 w-3 shrink-0 text-sky-300" />
              <span className="truncate">
                {formatDurationMinutes(estimate.bikeMinutes, locale)}
              </span>
            </div>
            <div className="flex items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-900/80 px-1.5 py-1 text-slate-200">
              <Car className="h-3 w-3 shrink-0 text-amber-300" />
              <span className="truncate">
                {formatDurationMinutes(estimate.driveMinutes, locale)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* On-demand Nearest MRT / Bus Stops Probe */}
      <button
        type="button"
        data-testid="transit-find-stops-button"
        disabled={isLoading}
        onClick={() => void facade.lookupNearestTransitStops(coordinates)}
        className="mobile-touch-target inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-100 transition hover:bg-cyan-500/25 disabled:opacity-60"
      >
        {isLoading ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
            <span>{translations["transit.searchingStops"]}</span>
          </>
        ) : (
          <>
            <Bus className="h-3.5 w-3.5 text-cyan-300" />
            <span>{translations["transit.findStopsButton"]}</span>
          </>
        )}
      </button>

      {hasQueried && transitLookup.errorMessage && (
        <p className="text-[11px] text-rose-300">{transitLookup.errorMessage}</p>
      )}

      {hasQueried && !transitLookup.errorMessage && (
        <div data-testid="transit-stops-results" className="space-y-2">
          {transitLookup.railStops.length === 0 &&
          transitLookup.busStops.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              {translations["transit.noStopsFound"]}
            </p>
          ) : (
            <>
              {transitLookup.railStops.length > 0 && (
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-300">
                    <TrainFront className="h-3 w-3" />
                    {translations["transit.railLabel"]}
                  </span>
                  <ul className="space-y-1">
                    {transitLookup.railStops.map((stop) => (
                      <li key={stop.id}>
                        <button
                          type="button"
                          onClick={() =>
                            facade.flyToCoordinates(stop.coordinates, 16.5)
                          }
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/75 px-2 py-1 text-left text-[11px] text-slate-200 transition hover:border-sky-400/50 hover:text-white"
                        >
                          <span className="truncate font-medium">
                            {stop.name}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-sky-300">
                            ~
                            {formatMetersShort(
                              stop.walkDistanceMeters ??
                                Math.round(stop.distanceMeters * 1.25),
                            )}{" "}
                            ·{" "}
                            {facade.t("transit.walkMins", {
                              mins: stop.walkMinutes,
                            })}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {transitLookup.busStops.length > 0 && (
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                    <Bus className="h-3 w-3" />
                    {translations["transit.busLabel"]}
                  </span>
                  <ul className="space-y-1">
                    {transitLookup.busStops.map((stop) => (
                      <li key={stop.id}>
                        <button
                          type="button"
                          onClick={() =>
                            facade.flyToCoordinates(stop.coordinates, 16.5)
                          }
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/75 px-2 py-1 text-left text-[11px] text-slate-200 transition hover:border-emerald-400/50 hover:text-white"
                        >
                          <span className="truncate font-medium">
                            {stop.name}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-emerald-300">
                            ~
                            {formatMetersShort(
                              stop.walkDistanceMeters ??
                                Math.round(stop.distanceMeters * 1.25),
                            )}{" "}
                            ·{" "}
                            {facade.t("transit.walkMins", {
                              mins: stop.walkMinutes,
                            })}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* 1-Tap Official Public Transit Navigation Portals (Zero API Key) */}
      <div className="grid grid-cols-2 gap-1.5 pt-0.5">
        <button
          type="button"
          data-testid="transit-google-portal"
          onClick={() =>
            void facade.openNavigationPortal(
              "google_transit",
              coordinates,
              placeName,
            )
          }
          className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/12 px-2 py-1 text-[11px] font-medium text-sky-100 transition hover:bg-sky-500/22"
        >
          <Navigation className="h-3 w-3 shrink-0 text-sky-300" />
          <span className="truncate">
            {translations["transit.googleTransitBtn"]}
          </span>
        </button>
        <button
          type="button"
          data-testid="transit-apple-portal"
          onClick={() =>
            void facade.openNavigationPortal(
              "apple_transit",
              coordinates,
              placeName,
            )
          }
          className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900/80 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
        >
          <Bus className="h-3 w-3 shrink-0 text-emerald-300" />
          <span className="truncate">
            {translations["transit.appleTransitBtn"]}
          </span>
        </button>
      </div>
    </div>
  );
}
