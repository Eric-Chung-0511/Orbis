import { useEffect, useState } from "react";
import {
  BookOpen,
  BookMarked,
  Compass,
  Film,
  Globe2,
  History,
  Keyboard,
  LocateFixed,
  Radar,
  Ruler,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Upload,
  Users,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

type GuideTabId = "quick_start" | "outing" | "journal" | "advanced";

interface FeatureGuideModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

/**
 * Thin React 19 View Modal:
 * Collapsible bilingual Feature Guide & Quick Start drawer/modal that stays
 * hidden by default, adapts smoothly between centered desktop cards and a
 * bottom-anchored mobile touch sheet, and offers two 1-click interactive
 * "Try Now" actions via WorldMapFacade.
 */
export function FeatureGuideModal({
  isOpen,
  onClose,
}: FeatureGuideModalProps) {
  const facade = useWorldMapFacade();
  const { translations, workspaces } = useWorldMapSnapshot();
  const [activeTab, setActiveTab] = useState<GuideTabId>("quick_start");

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const hasUsSampleWorkspace = workspaces.some(
    (ws) => ws.id === "us_datacenters_sample",
  );

  const handleTrySample3D = () => {
    onClose();
    if (hasUsSampleWorkspace) {
      void facade.switchWorkspace("us_datacenters_sample").then(() => {
        facade.setProjection("globe");
        facade.setDeckLens("hexagon3d");
      });
      return;
    }
    facade.setProjection("globe");
    facade.setDeckLens("hexagon3d");
    facade.smartResetView();
  };

  const handleTryDistanceRuler = () => {
    onClose();
    facade.setSpatialToolMode("distance_ruler");
  };

  const tabs: ReadonlyArray<{
    readonly id: GuideTabId;
    readonly label: string;
    readonly icon: typeof Sparkles;
  }> = [
    { id: "quick_start", label: translations["guide.tabQuickStart"], icon: Sparkles },
    { id: "outing", label: translations["guide.tabOuting"], icon: Compass },
    { id: "journal", label: translations["guide.tabJournal"], icon: BookMarked },
    { id: "advanced", label: translations["guide.tabAdvanced"], icon: Globe2 },
  ];

  return (
    <div
      data-testid="feature-guide-modal"
      role="dialog"
      aria-modal="true"
      aria-label={translations["guide.modalTitle"]}
      onClick={onClose}
      className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-end justify-center bg-slate-950/75 p-0 backdrop-blur-sm md:items-center md:p-4`}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        style={{
          paddingBottom: "max(env(safe-area-inset-bottom, 0px), 8px)",
        }}
        className="flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-slate-700/90 bg-slate-900/98 shadow-2xl ring-1 ring-white/10 md:max-h-[82vh] md:max-w-2xl md:rounded-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-800 px-4 pt-4 pb-3 md:px-5">
          <div className="flex min-w-0 items-start gap-2.5">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-400/35 bg-sky-500/15 text-sky-300">
              <BookOpen className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white md:text-base">
                {translations["guide.modalTitle"]}
              </h2>
              <p className="mt-0.5 text-xs leading-snug text-slate-400">
                {translations["guide.modalSubtitle"]}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="feature-guide-close"
            onClick={onClose}
            aria-label={translations["guide.closeAria"]}
            className="mobile-touch-target inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-950/70 text-slate-300 transition hover:bg-slate-800 hover:text-white active:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 4 Category Tabs */}
        <div
          role="tablist"
          aria-label={translations["guide.modalTitle"]}
          className="grid shrink-0 grid-cols-2 gap-1.5 border-b border-slate-800/90 bg-slate-950/55 px-4 py-2.5 sm:grid-cols-4 md:px-5"
        >
          {tabs.map(({ id, label, icon: Icon }) => {
            const isSelected = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`feature-guide-tab-${id}`}
                onClick={() => setActiveTab(id)}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition ${
                  isSelected
                    ? "bg-sky-500/22 text-sky-100 ring-1 ring-sky-400/55"
                    : "bg-slate-900/75 text-slate-400 hover:bg-slate-800/80 hover:text-slate-100"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Content */}
        <div className="mobile-sheet-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5">
          {activeTab === "quick_start" && (
            <div className="space-y-3.5">
              <p className="rounded-xl border border-slate-800 bg-slate-950/65 px-3.5 py-2.5 text-xs leading-relaxed text-slate-200">
                {translations["guide.heroDesc"]}
              </p>

              {/* Two 1-Click Interactive "Try Now" Cards */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="flex flex-col justify-between gap-3 rounded-2xl border border-cyan-500/35 bg-gradient-to-br from-slate-950/90 to-cyan-950/25 p-3.5">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-cyan-200">
                      <Globe2 className="h-4 w-4 shrink-0 text-cyan-400" />
                      <span>{translations["guide.trySampleTitle"]}</span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                      {translations["guide.trySampleDesc"]}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="feature-guide-try-sample"
                    onClick={handleTrySample3D}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-400/50 bg-cyan-500/20 px-3 py-2 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-500/30 active:bg-cyan-500/35"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{translations["guide.trySampleAction"]}</span>
                  </button>
                </div>

                <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-500/35 bg-gradient-to-br from-slate-950/90 to-amber-950/20 p-3.5">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                      <Ruler className="h-4 w-4 shrink-0 text-amber-400" />
                      <span>{translations["guide.tryRulerTitle"]}</span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                      {translations["guide.tryRulerDesc"]}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="feature-guide-try-ruler"
                    onClick={handleTryDistanceRuler}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/30 active:bg-amber-500/35"
                  >
                    <Ruler className="h-3.5 w-3.5" />
                    <span>{translations["guide.tryRulerAction"]}</span>
                  </button>
                </div>
              </div>

              {/* Mobile PWA & Local-First Privacy Card */}
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
                  <Smartphone className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{translations["guide.pwaCardTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.pwaCardDesc"]}
                </p>
                <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-slate-300">
                  <li>• {translations["guide.pwaIosStep"]}</li>
                  <li>• {translations["guide.pwaAndroidStep"]}</li>
                </ul>
                <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-slate-950/65 px-2.5 py-1.5 text-[11px] text-emerald-200/95">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>{translations["guide.pwaPrivacyNote"]}</span>
                </p>
              </div>
            </div>
          )}

          {activeTab === "outing" && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <Store className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{translations["guide.outingPoiTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.outingPoiDesc"]}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-200">
                  <LocateFixed className="h-4 w-4 shrink-0 text-sky-400" />
                  <span>{translations["guide.outingGpsTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.outingGpsDesc"]}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-cyan-200">
                  <Ruler className="h-4 w-4 shrink-0 text-cyan-400" />
                  <span>{translations["guide.outingRulerTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.outingRulerDesc"]}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
                  <Radar className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{translations["guide.outingRadarTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.outingRadarDesc"]}
                </p>
              </div>
            </div>
          )}

          {activeTab === "journal" && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
                  <Users className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{translations["guide.journalVisitsTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.journalVisitsDesc"]}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <Sparkles className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{translations["guide.journalCheckInTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.journalCheckInDesc"]}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-200">
                  <Upload className="h-4 w-4 shrink-0 text-sky-400" />
                  <span>{translations["guide.journalImportTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.journalImportDesc"]}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
                  <Share2 className="h-4 w-4 shrink-0 text-indigo-400" />
                  <span>{translations["guide.journalShareTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.journalShareDesc"]}
                </p>
              </div>
            </div>
          )}

          {activeTab === "advanced" && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-cyan-200">
                    <History className="h-4 w-4 shrink-0 text-cyan-400" />
                    <span>{translations["guide.adv3dTitle"]}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                    {translations["guide.adv3dDesc"]}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                    <Film className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>{translations["guide.advStoryTitle"]}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                    {translations["guide.advStoryDesc"]}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-200">
                  <Globe2 className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>{translations["guide.advIntelTitle"]}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {translations["guide.advIntelDesc"]}
                </p>
              </div>

              <div className="rounded-2xl border border-sky-500/30 bg-sky-950/20 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-200">
                  <Keyboard className="h-4 w-4 shrink-0 text-sky-400" />
                  <span>{translations["guide.advControlsTitle"]}</span>
                </div>
                <ul className="mt-1.5 space-y-1.5 text-[11px] leading-relaxed text-slate-300">
                  <li>• {translations["guide.advControlsDesktop"]}</li>
                  <li>• {translations["guide.advControlsMobile"]}</li>
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
