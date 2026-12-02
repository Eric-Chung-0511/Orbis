import { useRef } from "react";
import {
  Activity,
  AlertTriangle,
  Loader2,
  Pause,
  Plane,
  Play,
  Plus,
  Radar,
  RefreshCw,
  SunMoon,
  Video,
  Waves,
} from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import {
  EARTHQUAKE_FEED_IDS,
  WEBCAM_CATEGORIES,
  type EarthquakeFeedId,
  type OsintLayerId,
  type TranslationKey,
  type WebcamCategoryFilter,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface OsintControlMenuProps {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly onClose: () => void;
}

const EQ_FEED_LABELS: Record<EarthquakeFeedId, TranslationKey> = {
  "4.5_day": "osint.eqFeed45Day",
  "2.5_day": "osint.eqFeed25Day",
  significant_month: "osint.eqFeedSignificantMonth",
};

const WEBCAM_CATEGORY_LABELS: Record<WebcamCategoryFilter, TranslationKey> = {
  all: "webcam.categoryAll",
  city: "webcam.categoryCity",
  scenic: "webcam.categoryScenic",
  traffic: "webcam.categoryTraffic",
  harbor: "webcam.categoryHarbor",
  nature: "webcam.categoryNature",
};

export function OsintControlMenu({
  isOpen,
  onToggle,
  onClose,
}: OsintControlMenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const facade = useWorldMapFacade();
  const { osint, webcams, isReadOnly, translations, locale } =
    useWorldMapSnapshot();

  const activeCount =
    Object.values(osint.layers).filter((layer) => layer.enabled).length +
    (webcams.enabled ? 1 : 0);

  const layerConfigs: ReadonlyArray<{
    readonly id: OsintLayerId;
    readonly titleKey: TranslationKey;
    readonly descKey: TranslationKey;
    readonly icon: typeof Radar;
    readonly accentClass: string;
  }> = [
    {
      id: "solar_terminator",
      titleKey: "osint.layerSolar",
      descKey: "osint.layerSolarDesc",
      icon: SunMoon,
      accentClass: "text-amber-300",
    },
    {
      id: "earthquakes",
      titleKey: "osint.layerEarthquakes",
      descKey: "osint.layerEarthquakesDesc",
      icon: Activity,
      accentClass: "text-orange-400",
    },
    {
      id: "submarine_cables",
      titleKey: "osint.layerCables",
      descKey: "osint.layerCablesDesc",
      icon: Waves,
      accentClass: "text-cyan-400",
    },
    {
      id: "live_flights",
      titleKey: "osint.layerFlights",
      descKey: "osint.layerFlightsDesc",
      icon: Plane,
      accentClass: "text-yellow-300",
    },
  ];

  const formatTimeShort = (iso: string | null): string | null => {
    if (!iso) return null;
    try {
      return new Date(iso).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      return null;
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        onClick={onToggle}
        title={translations["osint.panelTitle"]}
        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl transition ${
          isOpen || activeCount > 0
            ? "border-cyan-400/50 bg-cyan-500/20 text-cyan-100"
            : "border-slate-700/80 bg-slate-900/92 text-slate-200 hover:border-cyan-400/40 hover:bg-slate-800 hover:text-white"
        }`}
      >
        <Radar
          className={`h-3.5 w-3.5 ${activeCount > 0 ? "animate-pulse text-cyan-300" : "text-cyan-400"}`}
        />
        <span className="hidden xl:inline">{translations["osint.button"]}</span>
        {activeCount > 0 && (
          <span className="rounded-md bg-cyan-500/30 px-1.5 py-0.5 font-mono text-[10px] text-cyan-100">
            {activeCount}
          </span>
        )}
      </button>

      <PortalPopover
        isOpen={isOpen}
        anchorRef={triggerRef}
        onClose={onClose}
        role="dialog"
        ariaLabel={translations["osint.panelTitle"]}
        className="w-[22.5rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/98 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-cyan-400" />
            <h3 className="text-xs font-semibold text-slate-100">
              {translations["osint.panelTitle"]}
            </h3>
          </div>
          {activeCount > 0 && (
            <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-200">
              {activeCount}/5
            </span>
          )}
        </div>

        <div className="max-h-[70vh] space-y-2 overflow-y-auto p-3">
          {layerConfigs.map(({ id, titleKey, descKey, icon: Icon, accentClass }) => {
            const state = osint.layers[id];
            const updatedLabel = formatTimeShort(state.lastUpdatedIso);

            return (
              <div
                key={id}
                className={`rounded-xl border p-2.5 transition ${
                  state.enabled
                    ? "border-cyan-500/40 bg-slate-950/85"
                    : "border-slate-800 bg-slate-950/55"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${accentClass}`} />
                      <span className="text-xs font-semibold text-slate-100">
                        {translations[titleKey]}
                      </span>
                      {state.isLoading && (
                        <Loader2 className="h-3 w-3 animate-spin text-cyan-400" />
                      )}
                      {state.enabled && !state.isLoading && id !== "solar_terminator" && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                          {facade.t("osint.countBadge", {
                            count: state.count.toLocaleString(),
                          })}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                      {translations[descKey]}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={state.enabled}
                    aria-label={translations[titleKey]}
                    onClick={() => {
                      void facade.toggleOsintLayer(id, !state.enabled);
                    }}
                    className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                      state.enabled ? "bg-cyan-400" : "bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-slate-950 transition ${
                        state.enabled ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                {/* Earthquake feed switcher */}
                {id === "earthquakes" && state.enabled && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {EARTHQUAKE_FEED_IDS.map((feedId) => (
                      <button
                        key={feedId}
                        type="button"
                        onClick={() => {
                          void facade.setEarthquakeFeed(feedId);
                        }}
                        className={`rounded-lg px-2 py-0.5 text-[10px] font-medium transition ${
                          osint.earthquakeFeed === feedId
                            ? "bg-orange-500/25 text-orange-200 ring-1 ring-orange-400/40"
                            : "bg-slate-800/80 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {translations[EQ_FEED_LABELS[feedId]]}
                      </button>
                    ))}
                  </div>
                )}

                {/* OpenSky controls & rate-limit / zoom guard banners */}
                {id === "live_flights" && state.enabled && (
                  <div className="mt-2 space-y-1.5">
                    {osint.flightsViewportTooLarge && (
                      <p className="flex items-start gap-1.5 rounded-lg bg-amber-500/15 px-2 py-1.5 text-[10px] leading-snug text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                        <span>{translations["osint.flightsZoomHint"]}</span>
                      </p>
                    )}

                    {osint.flightsRateLimitRemainingSec > 0 && (
                      <p className="flex items-center gap-1.5 rounded-lg bg-rose-500/15 px-2 py-1.5 font-mono text-[10px] text-rose-200">
                        <AlertTriangle className="h-3 w-3 shrink-0 text-rose-400" />
                        <span>
                          {facade.t("osint.flightsRateLimit", {
                            seconds: osint.flightsRateLimitRemainingSec,
                          })}
                        </span>
                      </p>
                    )}

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          facade.setLiveFlightsPaused(!osint.flightsPaused)
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-medium text-slate-200 transition hover:bg-slate-700"
                      >
                        {osint.flightsPaused ? (
                          <>
                            <Play className="h-2.5 w-2.5 text-emerald-400" />
                            {translations["osint.flightsResume"]}
                          </>
                        ) : (
                          <>
                            <Pause className="h-2.5 w-2.5 text-amber-400" />
                            {translations["osint.flightsPause"]}
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={
                          state.isLoading ||
                          osint.flightsViewportTooLarge ||
                          osint.flightsRateLimitRemainingSec > 0
                        }
                        onClick={() => {
                          void facade.refreshLiveFlights();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-45"
                      >
                        <RefreshCw className="h-2.5 w-2.5 text-cyan-400" />
                        {translations["osint.flightsRefresh"]}
                      </button>
                    </div>
                  </div>
                )}

                {/* Desktop-only CORS notice (viewer mode graceful fallback) */}
                {state.isDesktopOnlyNotice && (
                  <p className="mt-2 rounded-lg bg-sky-500/12 px-2 py-1.5 text-[10px] text-sky-200">
                    {translations["osint.desktopOnlyNotice"]}
                  </p>
                )}

                {/* Non-CORS fetch error */}
                {state.errorMessage &&
                  !(
                    id === "live_flights" &&
                    osint.flightsRateLimitRemainingSec > 0
                  ) && (
                    <p className="mt-2 rounded-lg bg-rose-500/12 px-2 py-1.5 text-[10px] text-rose-200">
                      {state.errorMessage}
                    </p>
                  )}

                {state.enabled && updatedLabel && (
                  <p className="mt-1.5 font-mono text-[10px] text-slate-500">
                    {facade.t("osint.updatedAt", { time: updatedLabel })}
                  </p>
                )}
              </div>
            );
          })}

          {/* 5th Independent Live Overlay: Legal Public Live City Webcams */}
          <div
            className={`rounded-xl border p-2.5 transition ${
              webcams.enabled
                ? "border-rose-500/45 bg-slate-950/85"
                : "border-slate-800 bg-slate-950/55"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <Video className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span className="text-xs font-semibold text-slate-100">
                    {translations["webcam.layerTitle"]}
                  </span>
                  {webcams.enabled && (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-rose-300">
                      {facade.t("osint.countBadge", {
                        count: webcams.visibleItems.length,
                      })}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                  {translations["webcam.layerDesc"]}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={webcams.enabled}
                aria-label={translations["webcam.layerTitle"]}
                onClick={() => {
                  facade.setWebcamsLayerEnabled(!webcams.enabled);
                }}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                  webcams.enabled ? "bg-rose-400" : "bg-slate-700"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-slate-950 transition ${
                    webcams.enabled ? "translate-x-4.5" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {webcams.enabled && (
              <div className="mt-2 space-y-2">
                <div className="flex flex-wrap gap-1">
                  {(["all", ...WEBCAM_CATEGORIES] as readonly WebcamCategoryFilter[]).map(
                    (cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => facade.setWebcamCategoryFilter(cat)}
                        className={`rounded-lg px-2 py-0.5 text-[10px] font-medium transition ${
                          webcams.categoryFilter === cat
                            ? "bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/40"
                            : "bg-slate-800/80 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {translations[WEBCAM_CATEGORY_LABELS[cat]]}
                      </button>
                    ),
                  )}
                </div>

                {/* Quick jump list of visible public webcams */}
                <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                  {webcams.visibleItems.map((cam) => (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() => {
                        facade.selectWebcam(cam.id);
                        onClose();
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] transition ${
                        webcams.selectedWebcamId === cam.id
                          ? "bg-rose-500/20 text-rose-100 ring-1 ring-rose-400/40"
                          : "bg-slate-900/80 text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      <span className="truncate">{cam.name[locale]}</span>
                      <span className="shrink-0 font-mono text-[9px] text-slate-400">
                        {cam.countryCode}
                      </span>
                    </button>
                  ))}
                </div>

                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      facade.setWebcamAddModalOpen(true);
                      onClose();
                    }}
                    className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/22"
                  >
                    <Plus className="h-3 w-3" />
                    {translations["webcam.addCustomButton"]}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-slate-800 bg-slate-950/90 px-3.5 py-2 text-[10px] text-slate-400">
          {translations["osint.nonCommercialFooter"]}
        </div>
      </PortalPopover>
    </>
  );
}
