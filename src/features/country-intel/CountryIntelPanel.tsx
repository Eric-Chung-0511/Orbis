import { useEffect } from "react";
import {
  Clock,
  Cpu,
  ExternalLink,
  Globe2,
  MapPin,
  Newspaper,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import {
  COUNTRY_INTEL_TIME_WINDOWS,
  type CountryIntelTimeWindow,
  type CountryIntelTopic,
  type TranslationKey,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

const QUICK_PICK_CODES = ["TW", "JP", "US", "GB", "DE", "SG"] as const;

const TIME_WINDOW_LABEL_KEYS: Readonly<
  Record<CountryIntelTimeWindow, TranslationKey>
> = {
  "1d": "intel.window1d",
  "7d": "intel.window7d",
  "30d": "intel.window30d",
};

export function CountryIntelPanel() {
  const facade = useWorldMapFacade();
  const {
    translations,
    countryIntel,
    activeWorkspace,
    isReadOnly,
  } = useWorldMapSnapshot();

  useEffect(() => {
    if (!countryIntel.countryCode) {
      return;
    }
    const timer = window.setInterval(() => {
      facade.refreshCountryLocalTime();
    }, 15_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [countryIntel.countryCode, facade]);

  const showInfrastructureTopic = activeWorkspace?.themeType === "analytics";

  const formatRelativeTime = (publishedAtIso: string | null): string => {
    if (!publishedAtIso) {
      return "";
    }
    const parsedMs = Date.parse(publishedAtIso);
    if (!Number.isFinite(parsedMs)) {
      return "";
    }
    const diffMinutes = Math.max(0, Math.floor((Date.now() - parsedMs) / 60_000));
    if (diffMinutes < 1) {
      return translations["intel.justNow"];
    }
    if (diffMinutes < 60) {
      return facade.t("intel.minutesAgo", { count: diffMinutes });
    }
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) {
      return facade.t("intel.hoursAgo", { count: diffHours });
    }
    const diffDays = Math.floor(diffHours / 24);
    return facade.t("intel.daysAgo", { count: diffDays });
  };

  if (!countryIntel.countryCode) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center space-y-4 p-6 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-sky-400/30 bg-sky-500/10 text-sky-400">
          <Newspaper className="h-5 w-5" />
        </div>
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-100">
            {translations["intel.title"]}
          </h3>
          <p className="max-w-xs text-xs leading-relaxed text-slate-400">
            {translations["intel.selectCountryHint"]}
          </p>
        </div>

        <div className="flex flex-wrap justify-center gap-1.5 pt-1">
          {QUICK_PICK_CODES.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => void facade.fetchCountryIntel(code)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-400/50 hover:bg-sky-500/15 hover:text-white"
            >
              <span className="font-mono text-[10px] font-bold text-sky-400">
                {code}
              </span>
              <span>{facade.getCountryDisplayName(code)}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const handleTopicChange = (topic: CountryIntelTopic) => {
    void facade.setCountryIntelTopic(topic);
  };

  const handleTimeWindowChange = (timeWindow: CountryIntelTimeWindow) => {
    void facade.setCountryIntelTimeWindow(timeWindow);
  };

  const handleForceRefresh = () => {
    if (!countryIntel.countryCode) {
      return;
    }
    void facade.fetchCountryIntel(
      countryIntel.countryCode,
      countryIntel.topic,
      {
        timeWindow: countryIntel.timeWindow,
        placeName: countryIntel.requestedPlaceName,
        preferPlaceNews: countryIntel.newsScope === "place",
        forceRefresh: true,
      },
    );
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Country Header + Live Local Time */}
      <div className="space-y-2.5 border-b border-slate-800 bg-slate-950/60 px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="rounded-md border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-sky-300">
                {countryIntel.countryCode}
              </span>
              <h3 className="truncate text-sm font-semibold text-white">
                {countryIntel.countryName}
              </h3>
            </div>

            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-300">
              <Clock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="text-slate-400">
                {translations["intel.localTimeLabel"]}:
              </span>
              <span className="font-mono font-medium text-emerald-200">
                {countryIntel.localTimeText}
              </span>
            </div>
            <p className="mt-0.5 pl-5 font-mono text-[10px] text-slate-500">
              {countryIntel.timeZone}
            </p>
          </div>
        </div>

        {/* Place-First vs Country Scope Toggle Capsule */}
        {countryIntel.isAvailable && (
          <div
            data-testid="intel-scope-bar"
            className="flex flex-wrap items-center gap-1.5"
          >
            {countryIntel.newsScope === "place" && countryIntel.activePlaceQuery ? (
              <>
                <span
                  data-testid="intel-scope-place-badge"
                  className="inline-flex max-w-full items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-100"
                >
                  <MapPin className="h-3 w-3 shrink-0 text-amber-300" />
                  <span className="truncate">
                    {facade.t("intel.scopePlaceBadge", {
                      query: countryIntel.activePlaceQuery,
                    })}
                  </span>
                </span>
                <button
                  type="button"
                  data-testid="intel-switch-to-country-button"
                  disabled={countryIntel.isLoading}
                  onClick={() => void facade.setCountryIntelScope("country")}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 transition hover:border-sky-400/50 hover:bg-sky-500/15 hover:text-sky-100 disabled:opacity-50"
                >
                  <Globe2 className="h-3 w-3 text-sky-400" />
                  <span>
                    {facade.t("intel.scopeCountryButton", {
                      country: countryIntel.countryName,
                    })}
                  </span>
                </button>
              </>
            ) : (
              <>
                <span
                  data-testid="intel-scope-country-badge"
                  className="inline-flex items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-100"
                >
                  <Globe2 className="h-3 w-3 shrink-0 text-sky-300" />
                  <span>
                    {facade.t("intel.scopeCountryBadge", {
                      country: countryIntel.countryName,
                    })}
                  </span>
                </span>
                {countryIntel.activePlaceQuery &&
                  !countryIntel.fallbackFromPlaceName && (
                    <button
                      type="button"
                      data-testid="intel-switch-to-place-button"
                      disabled={countryIntel.isLoading}
                      onClick={() => void facade.setCountryIntelScope("place")}
                      className="inline-flex max-w-full items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-[11px] font-medium text-slate-300 transition hover:border-amber-400/50 hover:bg-amber-500/15 hover:text-amber-100 disabled:opacity-50"
                    >
                      <MapPin className="h-3 w-3 shrink-0 text-amber-300" />
                      <span className="truncate">
                        {facade.t("intel.scopePlaceButton", {
                          query: countryIntel.activePlaceQuery,
                        })}
                      </span>
                    </button>
                  )}
              </>
            )}
          </div>
        )}

        {/* Time-Window Selector Capsule (24h / 7d / 30d) + Force Refresh Icon Button */}
        {countryIntel.isAvailable && !isReadOnly && (
          <div className="flex items-center justify-between gap-2">
            <div
              role="group"
              aria-label={translations["intel.timeWindowAria"]}
              className="inline-flex items-center gap-0.5 rounded-full border border-slate-800 bg-slate-900/90 p-0.5"
            >
              {COUNTRY_INTEL_TIME_WINDOWS.map((win) => {
                const isActive = countryIntel.timeWindow === win;
                return (
                  <button
                    key={win}
                    type="button"
                    disabled={countryIntel.isLoading}
                    aria-pressed={isActive}
                    onClick={() => handleTimeWindowChange(win)}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition disabled:opacity-60 ${
                      isActive
                        ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {translations[TIME_WINDOW_LABEL_KEYS[win]]}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={countryIntel.isLoading}
              onClick={handleForceRefresh}
              title={translations["intel.refreshButton"]}
              aria-label={translations["intel.refreshButton"]}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-400/50 hover:bg-slate-800 hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${countryIntel.isLoading ? "animate-spin text-sky-400" : ""}`}
              />
            </button>
          </div>
        )}

        {/* Context-Aware Topic Tabs for Analytics Workspaces */}
        {showInfrastructureTopic && countryIntel.isAvailable && (
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-900/90 p-1">
            <button
              type="button"
              onClick={() => handleTopicChange("general")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-medium transition ${
                countryIntel.topic === "general"
                  ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Globe2 className="h-3 w-3" />
              <span>{translations["intel.topicGeneral"]}</span>
            </button>
            <button
              type="button"
              onClick={() => handleTopicChange("infrastructure")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] font-medium transition ${
                countryIntel.topic === "infrastructure"
                  ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Cpu className="h-3 w-3" />
              <span>{translations["intel.topicInfrastructure"]}</span>
            </button>
          </div>
        )}
      </div>

      {/* Headlines Body */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {!countryIntel.isAvailable ? (
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs leading-relaxed text-slate-300">
            <p className="text-slate-400">
              {translations["intel.viewerModeNotice"]}
            </p>
            {countryIntel.externalNewsUrl && (
              <button
                type="button"
                data-testid="intel-open-google-news-button"
                onClick={() =>
                  void facade.openExternalUrl(countryIntel.externalNewsUrl!)
                }
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-sky-400/45 bg-sky-500/20 px-3.5 py-2.5 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/30 active:scale-[0.99]"
              >
                <Newspaper className="h-4 w-4 shrink-0 text-sky-300" />
                <span className="truncate">
                  {facade.t("intel.openGoogleNewsButton", {
                    target:
                      countryIntel.externalNewsTargetLabel ||
                      countryIntel.countryName,
                  })}
                </span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              </button>
            )}
          </div>
        ) : countryIntel.isLoading ? (
          <div className="space-y-2.5" aria-busy="true">
            {Array.from({ length: 5 }).map((_, index) => (
              <div
                key={index}
                className="animate-pulse space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
              >
                <div className="h-3.5 w-11/12 rounded bg-slate-800" />
                <div className="h-3 w-2/3 rounded bg-slate-800/80" />
                <div className="flex items-center gap-2 pt-1">
                  <div className="h-2.5 w-20 rounded bg-slate-800/70" />
                  <div className="h-2.5 w-14 rounded bg-slate-800/60" />
                </div>
              </div>
            ))}
          </div>
        ) : countryIntel.isUpstreamBlocked ? (
          <div
            data-testid="intel-cloud-blocked-card"
            className="space-y-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 text-xs"
          >
            <div className="flex items-start gap-2.5 text-slate-200">
              <Newspaper className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
              <p className="leading-relaxed">
                {facade.t("intel.cloudProxyBlockedNotice", {
                  target:
                    countryIntel.externalNewsTargetLabel ||
                    countryIntel.countryName,
                })}
              </p>
            </div>
            {countryIntel.externalNewsUrl && (
              <button
                type="button"
                data-testid="intel-open-google-news-button"
                onClick={() =>
                  void facade.openExternalUrl(countryIntel.externalNewsUrl!)
                }
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-sky-400/50 bg-sky-500/25 px-3.5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-500/35 active:scale-[0.99]"
              >
                <span className="truncate">
                  {facade.t("intel.openGoogleNewsButton", {
                    target:
                      countryIntel.externalNewsTargetLabel ||
                      countryIntel.countryName,
                  })}
                </span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-sky-200" />
              </button>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleForceRefresh}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-400/40 hover:text-white"
              >
                <RefreshCw className="h-3 w-3" />
                <span>{translations["intel.retryButton"]}</span>
              </button>
            </div>
          </div>
        ) : countryIntel.errorMessage ? (
          <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs">
            <div className="flex items-start gap-2 text-amber-200">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <p className="font-medium leading-relaxed">
                  {translations["intel.offlineError"]}
                </p>
                <p className="font-mono text-[10px] text-amber-300/80">
                  {countryIntel.errorMessage}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {countryIntel.externalNewsUrl && (
                <button
                  type="button"
                  data-testid="intel-open-google-news-button"
                  onClick={() =>
                    void facade.openExternalUrl(countryIntel.externalNewsUrl!)
                  }
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/20 px-3 py-1.5 text-[11px] font-semibold text-sky-100 transition hover:bg-sky-500/30"
                >
                  <span className="truncate">
                    {facade.t("intel.openGoogleNewsButton", {
                      target:
                        countryIntel.externalNewsTargetLabel ||
                        countryIntel.countryName,
                    })}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </button>
              )}
              <button
                type="button"
                onClick={handleForceRefresh}
                className="rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-[11px] font-semibold text-amber-100 transition hover:bg-amber-500/30"
              >
                {translations["intel.retryButton"]}
              </button>
            </div>
          </div>
        ) : countryIntel.headlines.length === 0 ? (
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-5 text-center text-xs text-slate-400">
            <p>{translations["intel.emptyHeadlines"]}</p>
            {countryIntel.externalNewsUrl && (
              <button
                type="button"
                data-testid="intel-open-google-news-button"
                onClick={() =>
                  void facade.openExternalUrl(countryIntel.externalNewsUrl!)
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/25"
              >
                <span>
                  {facade.t("intel.openGoogleNewsButton", {
                    target:
                      countryIntel.externalNewsTargetLabel ||
                      countryIntel.countryName,
                  })}
                </span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between px-0.5 text-[10px] text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    countryIntel.isFromCache ? "bg-sky-400" : "bg-emerald-400"
                  }`}
                />
                {countryIntel.isFromCache
                  ? translations["intel.cachedBadge"]
                  : translations["intel.liveBadge"]}
              </span>
              {countryIntel.externalNewsUrl ? (
                <button
                  type="button"
                  data-testid="intel-open-google-news-compact"
                  onClick={() =>
                    void facade.openExternalUrl(countryIntel.externalNewsUrl!)
                  }
                  className="inline-flex items-center gap-1 font-medium text-sky-300 transition hover:text-sky-200"
                >
                  <span>{translations["intel.openGoogleNewsCompact"]}</span>
                  <ExternalLink className="h-3 w-3" />
                </button>
              ) : (
                <span className="font-mono text-slate-500">Google News RSS</span>
              )}
            </div>

            {countryIntel.fallbackFromPlaceName && (
              <p
                data-testid="intel-place-fallback-notice"
                className="rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1.5 text-[10px] leading-relaxed text-slate-300"
              >
                {facade.t("intel.placeFallbackNotice", {
                  place: countryIntel.fallbackFromPlaceName,
                  country: countryIntel.countryName,
                })}
              </p>
            )}

            {countryIntel.relaxedFromTimeWindow === "1d" &&
              countryIntel.effectiveTimeWindow === "7d" && (
                <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-1.5 text-[10px] leading-relaxed text-amber-200/90">
                  {translations["intel.windowRelaxedTo7d"]}
                </p>
              )}

            <ul className="space-y-2">
              {countryIntel.headlines.map((item) => {
                const relTime = formatRelativeTime(item.publishedAtIso);
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void facade.openExternalUrl(item.link)}
                      aria-label={translations["intel.openArticleAria"]}
                      className="group w-full rounded-xl border border-slate-800/90 bg-slate-950/65 p-3 text-left transition hover:border-sky-400/40 hover:bg-slate-800/75"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-3 text-xs font-medium leading-relaxed text-slate-100 group-hover:text-sky-100">
                          {item.title}
                        </span>
                        <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 transition group-hover:text-sky-400" />
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2 text-[10px]">
                        <span className="truncate rounded-md bg-slate-800/90 px-2 py-0.5 font-medium text-slate-300">
                          {item.source}
                        </span>
                        {relTime && (
                          <span className="shrink-0 font-mono text-slate-400">
                            {relTime}
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
