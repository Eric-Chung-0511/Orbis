import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bookmark,
  Coffee,
  Compass,
  Dices,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  Radar,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Store,
  TrainFront,
  Trees,
  Utensils,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  NEARBY_RADIUS_METERS,
  type GeocodingResult,
  type NearbyIntentCategory,
  type NearbyRadiusMeters,
  type PlaceStatusFilter,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

const INTENT_ITEMS: ReadonlyArray<{
  readonly id: NearbyIntentCategory;
  readonly labelKey:
    | "nearby.intentAll"
    | "nearby.intentRestaurant"
    | "nearby.intentCafe"
    | "nearby.intentConvenience"
    | "nearby.intentMall"
    | "nearby.intentSubway"
    | "nearby.intentPark";
  readonly icon: typeof Sparkles;
}> = [
  { id: "restaurant", labelKey: "nearby.intentRestaurant", icon: Utensils },
  { id: "cafe", labelKey: "nearby.intentCafe", icon: Coffee },
  { id: "convenience", labelKey: "nearby.intentConvenience", icon: Store },
  { id: "mall", labelKey: "nearby.intentMall", icon: ShoppingBag },
  { id: "subway", labelKey: "nearby.intentSubway", icon: TrainFront },
  { id: "park", labelKey: "nearby.intentPark", icon: Trees },
  { id: "all", labelKey: "nearby.intentAll", icon: Sparkles },
];

const RADIUS_LABEL_KEYS: Readonly<
  Record<
    NearbyRadiusMeters,
    "nearby.radius500m" | "nearby.radius1km" | "nearby.radius2km"
  >
> = {
  500: "nearby.radius500m",
  1000: "nearby.radius1km",
  2000: "nearby.radius2km",
};

function formatMeters(meters: number): string {
  if (meters < 1000) {
    return `${meters} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

export interface NearbyDiscoveryPanelProps {
  readonly embeddedInSheet?: boolean;
  readonly desktopRightOffsetPx?: number;
  readonly desktopWidthPx?: number;
}

/**
 * Nearby Discovery & Inspiration Radar Panel.
 * Renders cleanly inside the Mobile Bottom Sheet (`embeddedInSheet`) on phones
 * or as a frosted glass right-hand drawer on desktop viewports (`>= 768px`).
 */
export function NearbyDiscoveryPanel({
  embeddedInSheet = false,
  desktopRightOffsetPx = 16,
  desktopWidthPx = 340,
}: NearbyDiscoveryPanelProps = {}) {
  const facade = useWorldMapFacade();
  const { nearby, places, userGpsLocation, locale, translations } =
    useWorldMapSnapshot();

  const [radarTab, setRadarTab] = useState<"discover" | "saved">("discover");
  const [savedStatusFilter, setSavedStatusFilter] =
    useState<PlaceStatusFilter>("all");
  const [anchorQuery, setAnchorQuery] = useState("");
  const [anchorHits, setAnchorHits] = useState<readonly GeocodingResult[]>([]);
  const [isSearchingAnchor, setIsSearchingAnchor] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    const trimmed = anchorQuery.trim();
    if (trimmed.length < 2) {
      setAnchorHits([]);
      setIsSearchingAnchor(false);
      return;
    }
    const seq = ++searchSeqRef.current;
    setIsSearchingAnchor(true);
    void facade
      .searchGlobalPlaces(trimmed, { debounced: true, limit: 5 })
      .then((hits) => {
        if (seq !== searchSeqRef.current) return;
        setAnchorHits(hits);
        setIsSearchingAnchor(false);
      })
      .catch(() => {
        if (seq !== searchSeqRef.current) return;
        setAnchorHits([]);
        setIsSearchingAnchor(false);
      });
  }, [anchorQuery, facade]);

  if (!nearby.isOpen) {
    return null;
  }

  const handleUseCurrentGps = () => {
    setGpsError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsError(translations["gps.unavailableError"]);
      return;
    }
    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocatingGps(false);
        const lng = Number(position.coords.longitude.toFixed(5));
        const lat = Number(position.coords.latitude.toFixed(5));
        void facade.setNearbyAnchor({
          coordinates: [lng, lat],
          label: translations["nearby.useGpsAnchor"],
          source: "gps",
        });
      },
      (error) => {
        setIsLocatingGps(false);
        if (error.code === error.PERMISSION_DENIED) {
          setGpsError(translations["gps.permissionDeniedError"]);
        } else {
          setGpsError(translations["gps.unavailableError"]);
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 30_000,
      },
    );
  };

  const handleUseMapCenter = () => {
    setGpsError(null);
    const center = facade.getCurrentMapCenter();
    void facade.setNearbyAnchor({
      coordinates: center,
      label: translations["nearby.useMapCenterAnchor"],
      source: "map_center",
    });
  };

  const handleSelectAnchorHit = (hit: GeocodingResult) => {
    setAnchorQuery("");
    setAnchorHits([]);
    setGpsError(null);
    void facade.setNearbyAnchor({
      coordinates: [hit.lng, hit.lat],
      label: hit.title,
      source: "search",
    });
  };

  const savedAnchorCoords =
    nearby.anchor?.coordinates ??
    userGpsLocation ??
    facade.getCurrentMapCenter();
  const savedNearbyItems =
    radarTab === "saved"
      ? facade.getSavedNearbyPlaces(
          savedAnchorCoords,
          nearby.radiusMeters,
          savedStatusFilter,
        )
      : [];
  const savedWithinRadiusCount = savedNearbyItems.filter(
    (item) => item.withinRadius,
  ).length;

  const panelBody = (
    <div
      data-testid="nearby-discovery-body"
      className="flex flex-col gap-3"
    >
      {/* Top Mode Switch: Discover New POIs vs My Pocket List Proximity Radar */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950/90 p-1">
        <button
          type="button"
          data-testid="nearby-tab-discover"
          onClick={() => setRadarTab("discover")}
          className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition ${
            radarTab === "discover"
              ? "bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/50"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <Radar className="h-3.5 w-3.5" />
          <span>{translations["nearby.tabDiscover"]}</span>
        </button>
        <button
          type="button"
          data-testid="nearby-tab-saved"
          onClick={() => setRadarTab("saved")}
          className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition ${
            radarTab === "saved"
              ? "bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400/50"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <Bookmark className="h-3.5 w-3.5" />
          <span>
            {translations["nearby.tabSaved"]} ({places.length})
          </span>
        </button>
      </div>

      {/* 1. Anchor Selection Section */}
      <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/75 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-sky-300">
            {translations["nearby.anchorSection"]}
          </span>
          {nearby.anchor && (
            <button
              type="button"
              onClick={() => facade.clearNearbyDiscovery()}
              className="text-[11px] font-medium text-slate-400 transition hover:text-rose-300"
            >
              {translations["nearby.clearButton"]}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="nearby-gps-anchor-button"
            disabled={isLocatingGps}
            onClick={handleUseCurrentGps}
            className="mobile-touch-target inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-sky-400/45 bg-sky-500/18 px-2.5 py-2 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/28 active:bg-sky-500/35 disabled:opacity-60"
          >
            {isLocatingGps ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
            ) : (
              <LocateFixed className="h-3.5 w-3.5 text-sky-300" />
            )}
            <span className="truncate">
              {isLocatingGps
                ? translations["gps.locating"]
                : translations["nearby.useGpsAnchor"]}
            </span>
          </button>

          <button
            type="button"
            data-testid="nearby-map-center-anchor-button"
            onClick={handleUseMapCenter}
            className="mobile-touch-target inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 active:bg-slate-700"
          >
            <Compass className="h-3.5 w-3.5 text-cyan-300" />
            <span className="truncate">
              {translations["nearby.useMapCenterAnchor"]}
            </span>
          </button>
        </div>

        {/* Anchor Search Input */}
        <div className="relative">
          <div className="flex items-center gap-2 rounded-xl border border-slate-700/90 bg-slate-900 px-2.5 py-2 focus-within:border-sky-400">
            {isSearchingAnchor ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
            ) : (
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            <input
              type="text"
              value={anchorQuery}
              onChange={(e) => setAnchorQuery(e.target.value)}
              placeholder={translations["nearby.anchorSearchPlaceholder"]}
              data-testid="nearby-anchor-search-input"
              className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-slate-500 outline-none"
            />
            {anchorQuery && (
              <button
                type="button"
                onClick={() => {
                  setAnchorQuery("");
                  setAnchorHits([]);
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {anchorHits.length > 0 && (
            <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950 p-1.5 shadow-xl">
              {anchorHits.map((hit) => (
                <li key={hit.id}>
                  <button
                    type="button"
                    onClick={() => handleSelectAnchorHit(hit)}
                    className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-800"
                  >
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-white">
                        {hit.title}
                      </span>
                      {hit.subtitle && (
                        <span className="block truncate text-[10px] text-slate-400">
                          {hit.subtitle}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {gpsError && (
          <p className="flex items-center gap-1.5 text-[11px] text-amber-300">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{gpsError}</span>
          </p>
        )}

        {nearby.anchor && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-200">
            <span className="truncate font-medium">
              {facade.t("nearby.anchorCurrentLabel", {
                label: nearby.anchor.label,
              })}
            </span>
            <button
              type="button"
              onClick={() => void facade.searchNearbyPlaces({ forceRefresh: true })}
              title={translations["nearby.retryButton"]}
              className="shrink-0 rounded p-1 text-sky-300 hover:bg-sky-500/20"
            >
              <RefreshCw
                className={`h-3 w-3 ${nearby.isLoading ? "animate-spin" : ""}`}
              />
            </button>
          </div>
        )}
      </div>

      {/* 2. Saved Pocket List Proximity Radar (100% Local, Zero API) */}
      {radarTab === "saved" && (
        <div data-testid="nearby-saved-radar-section" className="space-y-2.5">
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-950/80 p-1">
            {(
              [
                { id: "all" as PlaceStatusFilter, key: "nearby.savedFilterAll" },
                {
                  id: "wishlist" as PlaceStatusFilter,
                  key: "nearby.savedFilterWishlist",
                },
                {
                  id: "visited" as PlaceStatusFilter,
                  key: "nearby.savedFilterVisited",
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSavedStatusFilter(opt.id)}
                className={`min-h-[34px] rounded-lg px-1.5 text-[11px] font-medium transition ${
                  savedStatusFilter === opt.id
                    ? "bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400/45"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {translations[opt.key]}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              {facade.t("nearby.savedSummary", {
                within: savedWithinRadiusCount,
                radius: formatMeters(nearby.radiusMeters),
                total: savedNearbyItems.length,
              })}
            </span>
          </div>

          {savedNearbyItems.length > 0 && (
            <button
              type="button"
              data-testid="nearby-saved-random-pick"
              onClick={() => {
                facade.pickRandomSavedNearbyPlace(
                  savedAnchorCoords,
                  nearby.radiusMeters,
                  savedStatusFilter,
                );
              }}
              className="mobile-touch-target inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-100 shadow transition hover:bg-emerald-500/30"
            >
              <Dices className="h-4 w-4 text-emerald-300" />
              <span>{translations["nearby.savedRandomPick"]}</span>
            </button>
          )}

          {savedNearbyItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700/80 bg-slate-950/60 p-4 text-center text-xs text-slate-400">
              {translations["nearby.savedEmpty"]}
            </div>
          ) : (
            <ul className="space-y-1.5">
              {savedNearbyItems.slice(0, 30).map((item, idx) => (
                <li key={item.place.id}>
                  <button
                    type="button"
                    data-testid="nearby-saved-place-row"
                    onClick={() => {
                      facade.setNearbyPanelOpen(false);
                      facade.selectPlace(item.place.id);
                    }}
                    className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                      item.withinRadius
                        ? "border-emerald-400/40 bg-emerald-500/10 hover:bg-emerald-500/18"
                        : "border-slate-800 bg-slate-950/75 hover:border-slate-600 hover:bg-slate-900"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-white">
                          {item.place.properties.title}
                        </span>
                        {idx === 0 && (
                          <span className="shrink-0 rounded-full border border-emerald-400/50 bg-emerald-500/25 px-1.5 py-0.25 text-[10px] font-bold text-emerald-200">
                            {translations["nearby.nearestBadge"]}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                        <Footprints className="h-3 w-3 shrink-0 text-emerald-300" />
                        <span>
                          {facade.t("transit.walkMins", {
                            mins: item.estimate.walkMinutes,
                          })}
                        </span>
                        <span>·</span>
                        <span>
                          {item.place.properties.status === "visited"
                            ? translations["status.visited"]
                            : translations["status.wishlist"]}
                        </span>
                      </p>
                    </div>
                    <span className="shrink-0 rounded-lg bg-slate-900 px-2 py-1 font-mono text-[11px] font-semibold text-emerald-300 ring-1 ring-slate-700/80">
                      ~{formatMeters(item.walkDistanceMeters)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 2. Intent Category Pills + Distance Radius Selector */}
      {radarTab === "discover" && (
      <>
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {INTENT_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = nearby.intent === item.id;
            const isActiveLoading = active && nearby.isLoading;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`nearby-intent-${item.id}`}
                onClick={() => void facade.setNearbyIntent(item.id)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                  active
                    ? "border-sky-400/70 bg-sky-500/25 text-sky-100 shadow-sm ring-1 ring-sky-400/30"
                    : "border-slate-700/90 bg-slate-900/90 text-slate-300 hover:border-slate-500 hover:text-white active:bg-slate-800"
                }`}
              >
                {isActiveLoading ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-300" />
                ) : (
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{translations[item.labelKey]}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950/80 p-0.5">
            {NEARBY_RADIUS_METERS.map((r) => {
              const active = nearby.radiusMeters === r;
              return (
                <button
                  key={r}
                  type="button"
                  data-testid={`nearby-radius-${r}`}
                  onClick={() => void facade.setNearbyRadius(r)}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition ${
                    active
                      ? "bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/50"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {translations[RADIUS_LABEL_KEYS[r]]}
                </button>
              );
            })}
          </div>

          {nearby.resultSource === "map_vector_fallback" &&
          nearby.results.length > 0 ? (
            <span
              data-testid="nearby-vector-fallback-badge"
              className="rounded-md border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-200"
            >
              {translations["nearby.vectorFallbackBadge"]}
            </span>
          ) : (
            nearby.isFromCache &&
            nearby.results.length > 0 && (
              <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                {translations["nearby.cachedBadge"]}
              </span>
            )
          )}
        </div>
      </div>

      {/* 3. Random Inspiration CTA from Nearby Results */}
      {nearby.results.length > 0 && (
        <button
          type="button"
          data-testid="nearby-random-pick-button"
          onClick={() => {
            facade.pickRandomNearbyPoi();
          }}
          className="mobile-touch-target inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-3 py-2.5 text-xs font-semibold text-emerald-100 shadow-lg transition hover:bg-emerald-500/30 active:bg-emerald-500/35"
        >
          <Dices className="h-4 w-4 text-emerald-300" />
          <span>{translations["nearby.randomPickButton"]}</span>
        </button>
      )}

      {/* 4. Results / Loading / Error / Idle / Empty State */}
      {nearby.isLoading ? (
        <div
          data-testid="nearby-loading-state"
          className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-8 text-xs text-sky-300"
        >
          <Loader2 className="h-5 w-5 animate-spin" />
          <span>
            {nearby.intent
              ? facade.t("nearby.searchingCategory", {
                  category:
                    translations[
                      INTENT_ITEMS.find((i) => i.id === nearby.intent)
                        ?.labelKey ?? "nearby.intentAll"
                    ],
                })
              : translations["nearby.searching"]}
          </span>
        </div>
      ) : nearby.errorMessage ? (
        <div className="space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span className="leading-relaxed">{nearby.errorMessage}</span>
          </div>
          <button
            type="button"
            data-testid="nearby-error-retry-button"
            onClick={() => void facade.searchNearbyPlaces({ forceRefresh: true })}
            className="mobile-touch-target inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/30 active:bg-amber-500/35"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{translations["nearby.retryButton"]}</span>
          </button>
        </div>
      ) : !nearby.intent || !nearby.hasSearched ? (
        <div
          data-testid="nearby-idle-prompt"
          className="rounded-xl border border-dashed border-sky-500/35 bg-sky-500/5 px-4 py-6 text-center text-xs leading-relaxed text-sky-200/90"
        >
          {nearby.anchor
            ? translations["nearby.idlePrompt"]
            : translations["nearby.emptyPrompt"]}
        </div>
      ) : nearby.results.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-7 text-center text-xs leading-relaxed text-slate-400">
          {translations["nearby.noResults"]}
        </div>
      ) : (
        <div className="space-y-2">
          {nearby.resultSource === "map_vector_fallback" && (
            <div
              data-testid="nearby-vector-fallback-banner"
              className="space-y-2 rounded-xl border border-sky-400/35 bg-sky-500/10 p-2.5 text-[11px] text-sky-100"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
                <span className="leading-relaxed">
                  {nearby.fallbackNotice ??
                    translations["nearby.vectorFallbackNotice"]}
                </span>
              </div>
              <button
                type="button"
                data-testid="nearby-vector-fallback-retry"
                onClick={() =>
                  void facade.searchNearbyPlaces({ forceRefresh: true })
                }
                className="mobile-touch-target inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-100 transition hover:bg-sky-500/30 active:bg-sky-500/35"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{translations["nearby.vectorFallbackRetryButton"]}</span>
              </button>
            </div>
          )}

          <p className="text-[11px] font-medium text-slate-400">
            {facade.t("nearby.resultsCount", { count: nearby.results.length })}
          </p>

          <ul data-testid="nearby-results-list" className="space-y-1.5">
            {nearby.results.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  data-testid={`nearby-result-item-${item.id}`}
                  onClick={() => facade.selectNearbyPoi(item.id)}
                  className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                    item.isNearest
                      ? "border-emerald-400/45 bg-emerald-500/10 hover:bg-emerald-500/18"
                      : "border-slate-800 bg-slate-950/70 hover:border-sky-400/40 hover:bg-slate-800/80"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-white">
                        {item.title}
                      </span>
                      {item.isNearest && (
                        <span
                          data-testid="nearby-nearest-badge"
                          className="shrink-0 rounded-full border border-emerald-400/50 bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200"
                        >
                          {translations["nearby.nearestBadge"]}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-400">
                      {item.categoryLabel[locale]}
                      {item.address ? ` · ${item.address}` : ""}
                    </p>
                  </div>

                  <span className="shrink-0 rounded-lg bg-slate-900 px-2 py-1 font-mono text-[11px] font-semibold text-sky-300 ring-1 ring-slate-700/80">
                    {formatMeters(item.distanceMeters)}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <p className="pt-1 text-center text-[10px] text-slate-500">
            {translations["nearby.attribution"]}
          </p>
        </div>
      )}
      </>
      )}
    </div>
  );

  if (embeddedInSheet) {
    return <div className="p-4">{panelBody}</div>;
  }

  return (
    <aside
      role="region"
      aria-label={translations["nearby.title"]}
      data-testid="nearby-discovery-panel"
      style={{
        top: "var(--panel-top-offset, 76px)",
        bottom: "var(--panel-bottom-offset, 24px)",
        right: `${desktopRightOffsetPx}px`,
        width: `${desktopWidthPx}px`,
      }}
      className={`absolute ${UI_Z_INDEX.FLOATING_PANELS} flex flex-col overflow-hidden rounded-2xl border border-sky-400/35 bg-slate-900/92 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-sky-400/40 bg-sky-500/15 text-sky-300">
            <Radar className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-xs font-semibold text-white">
              {translations["nearby.title"]}
            </h2>
            <p className="truncate text-[10px] text-slate-400">
              {translations["nearby.subtitle"]}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => facade.setNearbyPanelOpen(false)}
          title={translations["editor.closeAria"]}
          aria-label={translations["editor.closeAria"]}
          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">{panelBody}</div>
    </aside>
  );
}
