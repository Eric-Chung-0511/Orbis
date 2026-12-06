import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  Globe2,
  HelpCircle,
  Languages,
  Newspaper,
  Plus,
  Radar,
  Search,
  Share2,
  Sparkles,
} from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import {
  MACOS_TOOLBAR_TOP_PX,
  UI_Z_INDEX,
  WEB_TOOLBAR_TOP_PX,
} from "../../components/ui-layout.ts";
import type { HubRegion, TranslationKey } from "../../facade/index.ts";
import { BookmarksMenu } from "../bookmarks/BookmarksMenu.tsx";
import { CapturePngMenu } from "../bookmarks/CapturePngMenu.tsx";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";
import { OsintControlMenu } from "../osint/OsintControlMenu.tsx";
import { WorldClockMenu } from "../world-clock/WorldClockMenu.tsx";
import { WorkspaceSwitcher } from "../workspace-switcher/WorkspaceSwitcher.tsx";

const REGION_TRANSLATION_KEYS: Record<HubRegion, TranslationKey> = {
  asia: "region.asia",
  europe: "region.europe",
  americas: "region.americas",
  oceania: "region.oceania",
};

type ActiveToolbarDropdown =
  | "none"
  | "workspace"
  | "region"
  | "bookmarks"
  | "capture"
  | "osint"
  | "clocks";

interface CountryHubProps {
  readonly isTauriMac: boolean;
  readonly onToolbarHeightChange?: (heightPx: number) => void;
  readonly onOpenSearchModal: () => void;
  readonly onOpenImportModal: () => void;
  readonly onOpenAiGuideModal?: () => void;
  readonly onOpenShareModal: () => void;
  readonly onOpenFeatureGuide: () => void;
  readonly isAnalyticsMinimized?: boolean;
  readonly onRestoreAnalytics?: () => void;
}

export function CountryHub({
  isTauriMac,
  onToolbarHeightChange,
  onOpenSearchModal,
  onOpenImportModal,
  onOpenAiGuideModal,
  onOpenShareModal,
  onOpenFeatureGuide,
  isAnalyticsMinimized = false,
  onRestoreAnalytics,
}: CountryHubProps) {
  const headerRef = useRef<HTMLElement | null>(null);
  const regionBarRef = useRef<HTMLDivElement | null>(null);
  const [activeRegion, setActiveRegion] = useState<HubRegion>("asia");
  const [activeDropdown, setActiveDropdown] =
    useState<ActiveToolbarDropdown>("none");
  const facade = useWorldMapFacade();
  const {
    isReadOnly,
    locale,
    translations,
    regions,
    hubCountries,
    countryStats,
    worldStats,
    activeHubCode,
    isAnalyticsOpen,
    rightDrawerTab,
    nearby,
  } = useWorldMapSnapshot();

  useEffect(() => {
    const header = headerRef.current;
    if (!header || !onToolbarHeightChange) {
      return;
    }

    const reportHeight = () => {
      const measured = header.getBoundingClientRect().height;
      if (measured > 0) {
        onToolbarHeightChange(measured);
      }
    };

    reportHeight();

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(reportHeight);
    observer.observe(header);
    return () => {
      observer.disconnect();
    };
  }, [onToolbarHeightChange]);

  const regionsExpanded = activeDropdown === "region";
  const visibleCountries = hubCountries.filter(
    (country) => country.region === activeRegion,
  );
  const toolbarTopPx = isTauriMac ? MACOS_TOOLBAR_TOP_PX : WEB_TOOLBAR_TOP_PX;

  return (
    <header
      ref={headerRef}
      style={{ top: `${toolbarTopPx}px` }}
      className={`pointer-events-none absolute right-4 left-4 ${UI_Z_INDEX.TOP_TOOLBAR} flex flex-wrap items-center justify-between gap-2.5`}
    >
      {/* Left: Workspace Switcher + Regional Country Hub */}
      <div className="pointer-events-auto flex max-w-full min-w-0 flex-wrap items-center gap-2">
        <WorkspaceSwitcher
          isOpen={activeDropdown === "workspace"}
          onToggle={() =>
            setActiveDropdown((prev) =>
              prev === "workspace" ? "none" : "workspace",
            )
          }
          onClose={() =>
            setActiveDropdown((prev) => (prev === "workspace" ? "none" : prev))
          }
          onOpenImportModal={() => {
            setActiveDropdown("none");
            onOpenImportModal();
          }}
        />

        <div
          ref={regionBarRef}
          className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-700/80 bg-slate-900/92 p-1 shadow-2xl backdrop-blur-xl"
        >
          <button
            type="button"
            onClick={() => {
              setActiveDropdown("none");
              facade.focusCountry("WORLD");
            }}
            className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
              activeHubCode === "WORLD"
                ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40"
                : "text-slate-300 hover:bg-slate-800/90 hover:text-white"
            }`}
          >
            <Globe2 className="h-3.5 w-3.5 text-sky-400" />
            <span>{translations["hub.world"]}</span>
            <span className="rounded-md bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              {worldStats.total}
            </span>
          </button>

          <div className="mx-0.5 h-4 w-px shrink-0 bg-slate-700/70" />

          {regions.map((region) => {
            const regionCountries = hubCountries.filter(
              (country) => country.region === region,
            );
            const regionTotal = regionCountries.reduce(
              (sum, country) => sum + (countryStats[country.code]?.total ?? 0),
              0,
            );
            const isActiveTab = activeRegion === region && regionsExpanded;

            return (
              <button
                key={region}
                type="button"
                aria-expanded={isActiveTab}
                onClick={() => {
                  if (activeRegion === region && regionsExpanded) {
                    setActiveDropdown("none");
                  } else {
                    setActiveRegion(region);
                    setActiveDropdown("region");
                  }
                }}
                className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition ${
                  isActiveTab
                    ? "bg-slate-800 text-white ring-1 ring-sky-400/40"
                    : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
                }`}
              >
                <span>{translations[REGION_TRANSLATION_KEYS[region]]}</span>
                {regionTotal > 0 && (
                  <span className="rounded bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                    {regionTotal}
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            aria-expanded={regionsExpanded}
            onClick={() =>
              setActiveDropdown((prev) =>
                prev === "region" ? "none" : "region",
              )
            }
            title={
              regionsExpanded
                ? translations["hub.collapseRegions"]
                : translations["hub.expandRegions"]
            }
            aria-label={
              regionsExpanded
                ? translations["hub.collapseRegions"]
                : translations["hub.expandRegions"]
            }
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            {regionsExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Region Countries Dropdown rendered in document.body at z-50 */}
        <PortalPopover
          isOpen={regionsExpanded}
          anchorRef={regionBarRef}
          onClose={() =>
            setActiveDropdown((prev) => (prev === "region" ? "none" : prev))
          }
          role="menu"
          ariaLabel={translations[REGION_TRANSLATION_KEYS[activeRegion]]}
          className="rounded-2xl border border-slate-700/90 bg-slate-900/98 p-1.5 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {visibleCountries.map((country) => {
              const stats = countryStats[country.code] ?? {
                total: 0,
                visited: 0,
                wishlist: 0,
              };
              const isActive = activeHubCode === country.code;
              const displayName =
                locale === "zh-TW" ? country.nameZhTw : country.nameEn;

              return (
                <button
                  key={country.code}
                  type="button"
                  onClick={() => {
                    facade.focusCountry(country.code);
                    setActiveDropdown("none");
                  }}
                  title={facade.t("hub.countryTooltip", {
                    name: displayName,
                    visited: stats.visited,
                    wishlist: stats.wishlist,
                  })}
                  className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition ${
                    isActive
                      ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40"
                      : "text-slate-300 hover:bg-slate-800/90 hover:text-white"
                  }`}
                >
                  <span className="font-mono text-[10px] font-bold tracking-wider text-slate-400">
                    {country.code}
                  </span>
                  <span>{displayName}</span>
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-950/80 px-1.5 py-0.5 font-mono text-[10px]">
                    <span className="text-emerald-400">{stats.visited}</span>
                    <span className="text-slate-600">/</span>
                    <span className="text-amber-400">{stats.wishlist}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </PortalPopover>
      </div>

      {/* Right toolbar: Search (Cmd+K) + Bookmarks + PNG Capture + Country Intel + Analytics + Locale + Share + Add */}
      <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setActiveDropdown("none");
            onOpenSearchModal();
          }}
          title={`${translations["search.button"]} (${translations["search.shortcutHint"]})`}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/92 px-2.5 py-2 text-xs font-semibold text-slate-200 shadow-xl backdrop-blur-xl transition hover:border-sky-400/40 hover:bg-slate-800 hover:text-white"
        >
          <Search className="h-3.5 w-3.5 text-sky-400" />
          <span className="hidden xl:inline">{translations["search.button"]}</span>
          <kbd className="rounded bg-slate-950/90 px-1 py-0.5 font-mono text-[10px] text-slate-400">
            {translations["search.shortcutHint"]}
          </kbd>
        </button>

        <button
          type="button"
          data-testid="desktop-nearby-radar-button"
          onClick={() => {
            setActiveDropdown("none");
            facade.toggleNearbyPanel();
          }}
          title={translations["nearby.title"]}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl transition ${
            nearby.isOpen || nearby.results.length > 0
              ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
              : "border-slate-700/80 bg-slate-900/92 text-slate-200 hover:border-sky-400/40 hover:bg-slate-800 hover:text-white"
          }`}
        >
          <Radar className="h-3.5 w-3.5 text-cyan-400" />
          <span className="hidden xl:inline">{translations["nearby.button"]}</span>
          {nearby.results.length > 0 && (
            <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200">
              {nearby.results.length}
            </span>
          )}
        </button>

        {!isReadOnly && facade.isLocalAiSupported() && onOpenAiGuideModal && (
          <button
            type="button"
            data-testid="toolbar-ai-guide-import-button"
            onClick={() => {
              setActiveDropdown("none");
              onOpenAiGuideModal();
            }}
            title={translations["aiGuide.modalTitle"]}
            className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/45 bg-violet-500/15 px-2.5 py-2 text-xs font-semibold text-violet-100 shadow-xl backdrop-blur-xl transition hover:border-violet-400/70 hover:bg-violet-500/25 hover:text-white"
          >
            <Sparkles className="h-3.5 w-3.5 text-violet-300" />
            <span className="hidden xl:inline">
              {translations["aiGuide.toolbarButton"]}
            </span>
          </button>
        )}

        <BookmarksMenu
          isOpen={activeDropdown === "bookmarks"}
          onToggle={() =>
            setActiveDropdown((prev) =>
              prev === "bookmarks" ? "none" : "bookmarks",
            )
          }
          onClose={() =>
            setActiveDropdown((prev) => (prev === "bookmarks" ? "none" : prev))
          }
        />

        <WorldClockMenu
          isOpen={activeDropdown === "clocks"}
          onToggle={() =>
            setActiveDropdown((prev) => (prev === "clocks" ? "none" : "clocks"))
          }
          onClose={() =>
            setActiveDropdown((prev) => (prev === "clocks" ? "none" : prev))
          }
        />

        <OsintControlMenu
          isOpen={activeDropdown === "osint"}
          onToggle={() =>
            setActiveDropdown((prev) => (prev === "osint" ? "none" : "osint"))
          }
          onClose={() =>
            setActiveDropdown((prev) => (prev === "osint" ? "none" : prev))
          }
        />

        <CapturePngMenu
          isOpen={activeDropdown === "capture"}
          onToggle={() =>
            setActiveDropdown((prev) =>
              prev === "capture" ? "none" : "capture",
            )
          }
          onClose={() =>
            setActiveDropdown((prev) => (prev === "capture" ? "none" : prev))
          }
        />

        <button
          type="button"
          onClick={() => {
            setActiveDropdown("none");
            if (isAnalyticsOpen && rightDrawerTab === "intel" && isAnalyticsMinimized && onRestoreAnalytics) {
              onRestoreAnalytics();
              return;
            }
            facade.toggleCountryIntelDrawer();
          }}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl transition ${
            isAnalyticsOpen && rightDrawerTab === "intel"
              ? "border-sky-400/50 bg-sky-500/25 text-sky-100"
              : "border-slate-700/80 bg-slate-900/92 text-slate-200 hover:bg-slate-800"
          }`}
        >
          <Newspaper className="h-3.5 w-3.5 text-sky-400" />
          <span className="hidden xl:inline">
            {translations["intel.toggleButton"]}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveDropdown("none");
            if (isAnalyticsOpen && rightDrawerTab === "analytics" && isAnalyticsMinimized && onRestoreAnalytics) {
              onRestoreAnalytics();
              return;
            }
            facade.toggleAnalyticsOpen();
          }}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl transition ${
            isAnalyticsOpen && rightDrawerTab === "analytics"
              ? "border-cyan-400/50 bg-cyan-500/25 text-cyan-100"
              : "border-slate-700/80 bg-slate-900/92 text-slate-200 hover:bg-slate-800"
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5 text-cyan-400" />
          <span className="hidden md:inline">
            {translations["analytics.toggleButton"]}
          </span>
        </button>

        <div
          className="flex items-center gap-0.5 rounded-xl border border-slate-700/80 bg-slate-900/92 p-1 shadow-xl backdrop-blur-xl"
          role="group"
          aria-label="Language switcher"
        >
          <Languages className="mr-1 ml-1.5 h-3.5 w-3.5 text-slate-400" />
          <button
            type="button"
            onClick={() => facade.setLocale("zh-TW")}
            title={translations["locale.switchToZhTw"]}
            className={`rounded-lg px-2 py-1 text-xs font-semibold transition ${
              locale === "zh-TW"
                ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/40"
                : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            }`}
          >
            {translations["locale.shortZhTw"]}
          </button>
          <button
            type="button"
            onClick={() => facade.setLocale("en")}
            title={translations["locale.switchToEn"]}
            className={`rounded-lg px-2 py-1 text-xs font-semibold transition ${
              locale === "en"
                ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/40"
                : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            }`}
          >
            {translations["locale.shortEn"]}
          </button>
        </div>

        <button
          type="button"
          data-testid="desktop-feature-guide-button"
          onClick={() => {
            setActiveDropdown("none");
            onOpenFeatureGuide();
          }}
          title={translations["guide.openButtonAria"]}
          aria-label={translations["guide.openButtonAria"]}
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/92 text-sky-300 shadow-xl backdrop-blur-xl transition hover:border-sky-400/50 hover:bg-slate-800 hover:text-sky-100"
        >
          <HelpCircle className="h-4 w-4" />
        </button>

        {!isReadOnly && (
          <button
            type="button"
            onClick={() => {
              setActiveDropdown("none");
              onOpenShareModal();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 shadow-xl backdrop-blur-xl transition hover:bg-sky-500/25 hover:text-white"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">
              {translations["share.button"]}
            </span>
          </button>
        )}

        {!isReadOnly && (
          <button
            type="button"
            onClick={() => {
              setActiveDropdown("none");
              facade.openCreateDraft();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 shadow-xl backdrop-blur-xl transition hover:bg-emerald-500/30 hover:text-white"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">
              {translations["hub.addPlace"]}
            </span>
          </button>
        )}
      </div>
    </header>
  );
}
