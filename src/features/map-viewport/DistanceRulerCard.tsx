import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  Bike,
  Bus,
  Car,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  RotateCcw,
  Ruler,
  Sparkles,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type { Coordinates, GeocodingResult } from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface RulerSearchCandidate {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly coordinates: Coordinates;
  readonly isSaved: boolean;
}

/**
 * Interactive Distance Ruler floating card:
 * Lets users measure real street-following (OSRM) distance & walking/cycling/driving
 * durations either by typing/searching origin A & destination B (saved pocket list
 * + global geocoder), picking current GPS as origin, or tapping directly on the map.
 */
export function DistanceRulerCard() {
  const facade = useWorldMapFacade();
  const { spatialTool, places, translations } = useWorldMapSnapshot();

  const [startQuery, setStartQuery] = useState("");
  const [endQuery, setEndQuery] = useState("");
  const [activeField, setActiveField] = useState<"start" | "end" | null>(null);
  const [remoteHits, setRemoteHits] = useState<readonly GeocodingResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const searchSeqRef = useRef(0);

  const ruler = spatialTool.ruler;

  // Sync input display text when endpoints change from map click, GPS, swap, or reset
  useEffect(() => {
    setStartQuery(ruler.startLabel ?? "");
  }, [ruler.startLabel]);

  useEffect(() => {
    setEndQuery(ruler.endLabel ?? "");
  }, [ruler.endLabel]);

  const activeQuery =
    activeField === "start"
      ? startQuery
      : activeField === "end"
        ? endQuery
        : "";

  // Instant local matches from saved workspace places
  const savedMatches: readonly RulerSearchCandidate[] = useMemo(() => {
    if (!activeField) {
      return [];
    }
    const q = activeQuery.trim().toLowerCase();
    const list =
      q.length === 0
        ? places.slice(0, 4)
        : places
            .filter(
              (p) =>
                p.properties.title.toLowerCase().includes(q) ||
                p.properties.city.toLowerCase().includes(q),
            )
            .slice(0, 4);
    return list.map((p) => ({
      id: `saved-${p.id}`,
      title: p.properties.title,
      subtitle: p.properties.city,
      coordinates: p.geometry.coordinates,
      isSaved: true,
    }));
  }, [activeField, activeQuery, places]);

  // Debounced remote landmark search via existing zero-fee geocoder
  useEffect(() => {
    if (!activeField) {
      setRemoteHits([]);
      setIsSearching(false);
      return;
    }
    const trimmed = activeQuery.trim();
    if (trimmed.length < 2) {
      setRemoteHits([]);
      setIsSearching(false);
      return;
    }
    const seq = ++searchSeqRef.current;
    setIsSearching(true);
    void facade
      .searchGlobalPlaces(trimmed, { debounced: true, limit: 5 })
      .then((hits) => {
        if (seq !== searchSeqRef.current) return;
        setRemoteHits(hits);
        setIsSearching(false);
      })
      .catch(() => {
        if (seq !== searchSeqRef.current) return;
        setRemoteHits([]);
        setIsSearching(false);
      });
  }, [activeField, activeQuery, facade]);

  if (spatialTool.mode !== "distance_ruler") {
    return null;
  }

  const combinedCandidates: readonly RulerSearchCandidate[] = [
    ...savedMatches,
    ...remoteHits
      .filter(
        (hit) =>
          !savedMatches.some(
            (s) => s.title.toLowerCase() === hit.title.toLowerCase(),
          ),
      )
      .map((hit) => ({
        id: `geo-${hit.id}`,
        title: hit.title,
        subtitle: hit.subtitle || hit.city || "",
        coordinates: [hit.lng, hit.lat] as Coordinates,
        isSaved: false,
      })),
  ];

  const handleSelectCandidate = (candidate: RulerSearchCandidate) => {
    if (!activeField) return;
    facade.setDistanceRulerEndpoint(
      activeField,
      candidate.coordinates,
      candidate.title,
    );
    if (activeField === "start") {
      setStartQuery(candidate.title);
      // Auto-focus destination field if not yet chosen
      setActiveField(ruler.end ? null : "end");
    } else {
      setEndQuery(candidate.title);
      setActiveField(null);
    }
    setRemoteHits([]);
  };

  const handleUseCurrentGpsAsStart = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return;
    }
    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocatingGps(false);
        const coords: Coordinates = [
          Number(position.coords.longitude.toFixed(5)),
          Number(position.coords.latitude.toFixed(5)),
        ];
        const gpsLabel = translations["nearby.useGpsAnchor"];
        setStartQuery(gpsLabel);
        facade.setDistanceRulerEndpoint("start", coords, gpsLabel);
        setActiveField(ruler.end ? null : "end");
      },
      () => {
        setIsLocatingGps(false);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  };

  const hasResult = ruler.distanceKm !== null && ruler.distanceMiles !== null;
  const isExactRoad = Boolean(ruler.isExactRoad);
  const isLoadingRoad = Boolean(ruler.isLoadingRoad);
  const fallbackEst =
    ruler.distanceKm !== null
      ? facade.getTravelEstimateForKm(ruler.distanceKm)
      : null;
  const displayKm =
    isExactRoad && ruler.roadDistanceKm != null
      ? ruler.roadDistanceKm
      : (fallbackEst?.roadEstimateKm ?? 0);
  const est =
    fallbackEst === null
      ? null
      : isExactRoad
        ? facade.getTravelEstimateFromRoadKm(displayKm)
        : fallbackEst;
  const formattedDist =
    displayKm < 1
      ? `${Math.round(displayKm * 1000)} m`
      : `${displayKm.toFixed(1)} km`;

  return (
    <div
      data-testid="distance-ruler-card"
      style={{ top: "var(--panel-top-offset, 76px)" }}
      className={`absolute left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} w-[min(27rem,calc(100vw-1.5rem))] -translate-x-1/2 rounded-2xl border border-amber-400/50 bg-slate-900/95 p-3 text-xs text-amber-100 shadow-2xl backdrop-blur-xl`}
    >
      {/* Header */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-amber-200">
          <Ruler className="h-3.5 w-3.5 text-amber-400" />
          <span>{translations["spatial.rulerButton"]}</span>
        </div>
        <div className="flex items-center gap-1">
          {(ruler.start || ruler.end) && (
            <button
              type="button"
              onClick={() => {
                setActiveField(null);
                setRemoteHits([]);
                facade.resetDistanceRuler();
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/18 px-2 py-1 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/30"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{translations["spatial.rulerResetButton"]}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => facade.clearSpatialTool()}
            className="rounded-lg bg-slate-800 p-1 text-slate-300 transition hover:bg-slate-700 hover:text-white"
            aria-label={translations["editor.closeAria"]}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Origin A & Destination B Searchable Inputs + Swap + GPS */}
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1 space-y-1.5">
          {/* Origin A */}
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-700/90 bg-slate-950/90 px-2 py-1.5 focus-within:border-emerald-400/80">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500 font-mono text-[10px] font-bold text-slate-950">
              A
            </span>
            <input
              type="text"
              data-testid="ruler-start-input"
              value={startQuery}
              onFocus={() => setActiveField("start")}
              onChange={(e) => {
                setStartQuery(e.target.value);
                setActiveField("start");
              }}
              placeholder={translations["spatial.rulerStartPlaceholder"]}
              className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-slate-500 outline-none"
            />
            {activeField === "start" && isSearching ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
            ) : (
              <button
                type="button"
                data-testid="ruler-gps-start-button"
                disabled={isLocatingGps}
                onClick={handleUseCurrentGpsAsStart}
                title={translations["spatial.rulerUseMyGps"]}
                aria-label={translations["spatial.rulerUseMyGps"]}
                className="shrink-0 rounded-md p-1 text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
              >
                {isLocatingGps ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LocateFixed className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          {/* Destination B */}
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-700/90 bg-slate-950/90 px-2 py-1.5 focus-within:border-amber-400/80">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-400 font-mono text-[10px] font-bold text-slate-950">
              B
            </span>
            <input
              type="text"
              data-testid="ruler-end-input"
              value={endQuery}
              onFocus={() => setActiveField("end")}
              onChange={(e) => {
                setEndQuery(e.target.value);
                setActiveField("end");
              }}
              placeholder={translations["spatial.rulerEndPlaceholder"]}
              className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-slate-500 outline-none"
            />
            {activeField === "end" && isSearching && (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
            )}
          </div>
        </div>

        {/* Swap A <-> B */}
        <button
          type="button"
          data-testid="ruler-swap-button"
          disabled={!ruler.start && !ruler.end}
          onClick={() => facade.swapDistanceRulerEndpoints()}
          title={translations["spatial.rulerSwapAria"]}
          aria-label={translations["spatial.rulerSwapAria"]}
          className="flex h-10 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-950/80 text-slate-300 transition hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-35"
        >
          <ArrowUpDown className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Live Search Dropdown (Saved Places + Global Landmarks) */}
      {activeField && combinedCandidates.length > 0 && (
        <ul
          data-testid="ruler-search-suggestions"
          className="mt-2 max-h-44 space-y-1 overflow-y-auto rounded-xl border border-slate-700/80 bg-slate-950/95 p-1.5"
        >
          {combinedCandidates.map((cand) => (
            <li key={cand.id}>
              <button
                type="button"
                onClick={() => handleSelectCandidate(cand)}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-800/90"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  {cand.isSaved ? (
                    <Sparkles className="h-3 w-3 shrink-0 text-emerald-400" />
                  ) : (
                    <MapPin className="h-3 w-3 shrink-0 text-amber-400" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-white">
                      {cand.title}
                    </p>
                    {cand.subtitle && (
                      <p className="truncate text-[10px] text-slate-400">
                        {cand.subtitle}
                      </p>
                    )}
                  </div>
                </div>
                {cand.isSaved && (
                  <span className="shrink-0 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.25 text-[9px] font-semibold text-emerald-200">
                    {translations["spatial.rulerSavedBadge"]}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Result Strip OR Compact Usage Hint */}
      {hasResult && est ? (
        <div className="mt-2.5 space-y-2 border-t border-slate-800 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                data-testid="ruler-route-source-badge"
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  isExactRoad
                    ? "border border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                    : isLoadingRoad
                      ? "border border-amber-400/40 bg-amber-500/15 text-amber-200 animate-pulse"
                      : "border border-slate-600/80 bg-slate-800 text-slate-300"
                }`}
              >
                {isExactRoad
                  ? translations["road.badgeExact"]
                  : isLoadingRoad
                    ? translations["road.calculating"]
                    : translations["road.badgeEstimated"]}
              </span>
              <span
                data-testid="ruler-distance-value"
                className="font-mono text-sm font-bold text-amber-300"
              >
                {isExactRoad ? formattedDist : `~${formattedDist}`}
              </span>
            </div>

            <div
              data-testid="ruler-travel-eta"
              className="flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-200"
            >
              <span className="inline-flex items-center gap-0.5">
                <Footprints className="h-3 w-3 text-emerald-300" />
                {est.walkMinutes}m
              </span>
              <span className="text-slate-600">·</span>
              <span className="inline-flex items-center gap-0.5">
                <Bike className="h-3 w-3 text-sky-300" />
                {est.bikeMinutes}m
              </span>
              <span className="text-slate-600">·</span>
              <span className="inline-flex items-center gap-0.5">
                <Car className="h-3 w-3 text-amber-300" />
                {est.driveMinutes}m
              </span>
            </div>
          </div>

          {ruler.end && (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void facade.openNavigationPortal(
                    "google_transit",
                    ruler.end!,
                    ruler.endLabel ?? undefined,
                  )
                }
                className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/12 px-2 py-1 text-[11px] font-medium text-sky-100 transition hover:bg-sky-500/22"
              >
                <Navigation className="h-3 w-3 text-sky-300" />
                <span className="truncate">
                  {translations["transit.googleTransitBtn"]}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void facade.openNavigationPortal(
                    "apple_transit",
                    ruler.end!,
                    ruler.endLabel ?? undefined,
                  )
                }
                className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-950/80 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                <Bus className="h-3 w-3 text-emerald-300" />
                <span className="truncate">
                  {translations["transit.appleTransitBtn"]}
                </span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="mt-2 text-[11px] text-slate-400">
          {translations["spatial.rulerClickMapHint"]}
        </p>
      )}
    </div>
  );
}
