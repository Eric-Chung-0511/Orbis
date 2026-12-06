import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AlertCircle, CheckCircle2, Eye, X } from "lucide-react";
import {
  computeDesktopPanelsLayout,
  INITIAL_DESKTOP_PANELS_MINIMIZED,
  shouldHandleFocusMapShortcut,
  toggleAllDesktopPanelsFocus,
  type DesktopPanelsMinimizedState,
} from "./components/desktop-panel-layout.ts";
import {
  computePanelTopOffset,
  isTauriMacDesktop,
  MACOS_TITLEBAR_SAFE_HEIGHT_PX,
  PANEL_BOTTOM_SAFE_OFFSET_PX,
  UI_Z_INDEX,
} from "./components/ui-layout.ts";
import { useIsMobileViewport } from "./components/useMobileViewport.ts";
import { AiGuideImportModal } from "./features/ai-guide-import/AiGuideImportModal.tsx";
import { AiTripAdvisorModal } from "./features/ai-guide-import/AiTripAdvisorModal.tsx";
import { AnalyticsDrawer } from "./features/analytics-drawer/AnalyticsDrawer.tsx";
import { CountryHub } from "./features/country-hub/CountryHub.tsx";
import { RightEdgeFloatingDock } from "./features/desktop-dock/RightEdgeFloatingDock.tsx";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "./features/facade-context.tsx";
import { FeatureGuideModal } from "./features/feature-guide/FeatureGuideModal.tsx";
import { FilterPanel } from "./features/filter-panel/FilterPanel.tsx";
import { GlobalSearchModal } from "./features/global-search/GlobalSearchModal.tsx";
import { ImportWizardModal } from "./features/import-wizard/ImportWizardModal.tsx";
import { MapViewport } from "./features/map-viewport/MapViewport.tsx";
import { MobileBottomSheetController } from "./features/mobile-shell/MobileBottomSheetController.tsx";
import { MobileQuickCheckInModal } from "./features/mobile-shell/MobileQuickCheckInModal.tsx";
import { MobileTopBar } from "./features/mobile-shell/MobileTopBar.tsx";
import { NearbyDiscoveryPanel } from "./features/nearby-radar/NearbyDiscoveryPanel.tsx";
import { LocationPreviewCard } from "./features/place-editor/LocationPreviewCard.tsx";
import { PlaceEditorDrawer } from "./features/place-editor/PlaceEditorDrawer.tsx";
import { ShareExportModal } from "./features/share-export/ShareExportModal.tsx";
import { TripPlannerPanel } from "./features/trip-planner/TripPlannerPanel.tsx";

/**
 * Ultra-thin React 19 Composition Root.
 * Subscribes exclusively to WorldMapFacade snapshots and adapts cleanly to
 * studio (read-write) vs. viewer (strict read-only) execution modes as well as
 * macOS Tauri native titlebar safe-area spacing.
 */
export function App() {
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [aiGuideModalOpen, setAiGuideModalOpen] = useState(false);
  const [aiTripAdvisorOpen, setAiTripAdvisorOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [quickAddModalOpen, setQuickAddModalOpen] = useState(false);
  const [featureGuideOpen, setFeatureGuideOpen] = useState(false);
  const [toolbarHeightPx, setToolbarHeightPx] = useState<number | undefined>(
    undefined,
  );
  const [desktopMinimized, setDesktopMinimized] =
    useState<DesktopPanelsMinimizedState>(INITIAL_DESKTOP_PANELS_MINIMIZED);
  const [desktopRestoreSnapshot, setDesktopRestoreSnapshot] =
    useState<DesktopPanelsMinimizedState | null>(null);

  const isTauriMac = useMemo(() => isTauriMacDesktop(), []);
  const isMobile = useIsMobileViewport();
  const facade = useWorldMapFacade();
  const {
    errorMessage,
    lastPngExportMessage,
    editorMode,
    selectedPlaceId,
    inspectedLocation,
    nearby,
    tripPlanner,
    lastRandomPickedPlaceId,
    isAnalyticsOpen,
    rightDrawerTab,
    countryIntel,
    translations,
    isReadOnly,
    story,
  } = useWorldMapSnapshot();
  const isStoryCinemaActive = story.isActive && story.cinemaMode;
  const hasDetailPanelOpen =
    editorMode !== "closed" ||
    inspectedLocation !== null ||
    nearby.isOpen ||
    tripPlanner.isOpen;

  const prevSelectedPlaceIdRef = useRef<string | null>(selectedPlaceId);
  const prevInspectedIdRef = useRef<string | null>(inspectedLocation?.id ?? null);
  const prevRandomPickIdRef = useRef<string | null>(lastRandomPickedPlaceId);
  const prevEditorModeRef = useRef(editorMode);
  const prevRightDrawerTabRef = useRef(rightDrawerTab);
  const prevIntelCountryRef = useRef<string | null>(countryIntel.countryCode);

  // Sync desktop panel minimize flags with explicit user open/close actions
  // while preserving pre-story minimize states across Story Mode enter/exit.
  useEffect(() => {
    if (story.isActive) {
      return;
    }

    const inspectedChanged =
      inspectedLocation !== null &&
      inspectedLocation.id !== prevInspectedIdRef.current;

    if (!hasDetailPanelOpen) {
      setDesktopMinimized((prev) =>
        prev.placeEditor ? { ...prev, placeEditor: false } : prev,
      );
    } else if (
      editorMode === "create" ||
      editorMode === "edit" ||
      inspectedChanged ||
      (selectedPlaceId !== null &&
        selectedPlaceId !== prevSelectedPlaceIdRef.current) ||
      (lastRandomPickedPlaceId !== null &&
        lastRandomPickedPlaceId !== prevRandomPickIdRef.current) ||
      (prevEditorModeRef.current === "closed" && editorMode !== "closed")
    ) {
      setDesktopMinimized((prev) =>
        prev.placeEditor ? { ...prev, placeEditor: false } : prev,
      );
    }

    prevSelectedPlaceIdRef.current = selectedPlaceId;
    prevInspectedIdRef.current = inspectedLocation?.id ?? null;
    prevRandomPickIdRef.current = lastRandomPickedPlaceId;
    prevEditorModeRef.current = editorMode;
  }, [
    editorMode,
    hasDetailPanelOpen,
    inspectedLocation,
    selectedPlaceId,
    lastRandomPickedPlaceId,
    story.isActive,
  ]);

  useEffect(() => {
    if (story.isActive) {
      return;
    }

    if (!isAnalyticsOpen) {
      setDesktopMinimized((prev) =>
        prev.analytics ? { ...prev, analytics: false } : prev,
      );
    } else if (
      rightDrawerTab !== prevRightDrawerTabRef.current ||
      (countryIntel.countryCode !== null &&
        countryIntel.countryCode !== prevIntelCountryRef.current)
    ) {
      setDesktopMinimized((prev) =>
        prev.analytics ? { ...prev, analytics: false } : prev,
      );
    }

    prevRightDrawerTabRef.current = rightDrawerTab;
    prevIntelCountryRef.current = countryIntel.countryCode;
  }, [isAnalyticsOpen, rightDrawerTab, countryIntel.countryCode, story.isActive]);

  // Global Cmd+K / Ctrl+K shortcut for Global Place Search & bare `H` shortcut for desktop map focus
  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setSearchModalOpen((prev) => !prev);
        return;
      }

      if (
        !isMobile &&
        !isStoryCinemaActive &&
        !searchModalOpen &&
        !importModalOpen &&
        !shareModalOpen &&
        shouldHandleFocusMapShortcut(event)
      ) {
        event.preventDefault();
        const toggled = toggleAllDesktopPanelsFocus(
          desktopMinimized,
          desktopRestoreSnapshot,
          {
            hasAnalyticsOpen: isAnalyticsOpen,
            hasPlaceEditorOpen: hasDetailPanelOpen,
          },
        );
        setDesktopMinimized(toggled.nextMinimized);
        setDesktopRestoreSnapshot(toggled.nextRestoreSnapshot);
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [
    desktopMinimized,
    desktopRestoreSnapshot,
    hasDetailPanelOpen,
    importModalOpen,
    isAnalyticsOpen,
    isMobile,
    isStoryCinemaActive,
    searchModalOpen,
    shareModalOpen,
  ]);

  // Auto-dismiss PNG capture success toast after 4.5s
  useEffect(() => {
    if (!lastPngExportMessage) {
      return;
    }
    const timer = window.setTimeout(() => {
      facade.clearPngExportMessage();
    }, 4500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [lastPngExportMessage, facade]);

  const panelTopOffsetPx = computePanelTopOffset(isTauriMac, toolbarHeightPx);
  const desktopPanelsLayout = computeDesktopPanelsLayout(desktopMinimized, {
    hasAnalyticsOpen: isAnalyticsOpen,
    hasPlaceEditorOpen: hasDetailPanelOpen,
  });
  const layoutVars = {
    "--panel-top-offset": `${panelTopOffsetPx}px`,
    "--panel-bottom-offset": `${PANEL_BOTTOM_SAFE_OFFSET_PX}px`,
  } as CSSProperties;

  return (
    <main
      style={layoutVars}
      className="relative h-[100dvh] w-screen overflow-hidden bg-slate-950 text-slate-100"
    >
      {/* Dedicated macOS Tauri 32px native titlebar safe area (draggable window region) */}
      {isTauriMac && !isMobile && (
        <div
          data-tauri-drag-region=""
          aria-hidden="true"
          style={{ height: `${MACOS_TITLEBAR_SAFE_HEIGHT_PX}px` }}
          className={`absolute top-0 right-0 left-0 ${UI_Z_INDEX.TOP_TOOLBAR} select-none border-b border-slate-800/60 bg-slate-950/75 backdrop-blur-md`}
        />
      )}

      <MapViewport onOpenFeatureGuide={() => setFeatureGuideOpen(true)} />

      {/* Responsive Shell: Desktop (>= 768px) supports independent panel minimize + floating edge icons; Mobile (< 768px) uses MobileTopBar + Bottom Sheet */}
      {isMobile ? (
        <>
          <MobileTopBar
            onOpenSearchModal={() => setSearchModalOpen(true)}
            onOpenImportModal={() => setImportModalOpen(true)}
            onOpenShareModal={() => setShareModalOpen(true)}
            onOpenQuickCheckIn={() => setQuickAddModalOpen(true)}
            onOpenFeatureGuide={() => setFeatureGuideOpen(true)}
          />
          <MobileBottomSheetController
            onOpenQuickCheckIn={() => setQuickAddModalOpen(true)}
          />
          {!isReadOnly && (
            <MobileQuickCheckInModal
              isOpen={quickAddModalOpen}
              onClose={() => setQuickAddModalOpen(false)}
            />
          )}
        </>
      ) : (
        <>
          <CountryHub
            isTauriMac={isTauriMac}
            onToolbarHeightChange={setToolbarHeightPx}
            onOpenSearchModal={() => setSearchModalOpen(true)}
            onOpenImportModal={() => setImportModalOpen(true)}
            onOpenAiGuideModal={() => setAiGuideModalOpen(true)}
            onOpenShareModal={() => setShareModalOpen(true)}
            onOpenFeatureGuide={() => setFeatureGuideOpen(true)}
            isAnalyticsMinimized={desktopMinimized.analytics}
            onRestoreAnalytics={() => {
              setDesktopRestoreSnapshot(null);
              setDesktopMinimized((prev) => ({ ...prev, analytics: false }));
            }}
          />
          {!isStoryCinemaActive && (
            <>
              <FilterPanel
                isMinimized={desktopMinimized.places}
                onMinimizedChange={(minimized) => {
                  setDesktopRestoreSnapshot(null);
                  setDesktopMinimized((prev) => ({
                    ...prev,
                    places: minimized,
                  }));
                }}
                desktopWidthPx={desktopPanelsLayout.leftPanelWidthPx}
                onOpenAiTripAdvisor={() => setAiTripAdvisorOpen(true)}
              />
              <AnalyticsDrawer
                isMinimized={desktopMinimized.analytics}
                onMinimize={() => {
                  setDesktopRestoreSnapshot(null);
                  setDesktopMinimized((prev) => ({
                    ...prev,
                    analytics: true,
                  }));
                }}
                desktopRightOffsetPx={desktopPanelsLayout.analyticsRightOffsetPx}
                desktopWidthPx={desktopPanelsLayout.rightPanelWidthPx}
              />
              <PlaceEditorDrawer
                isMinimized={desktopMinimized.placeEditor}
                onMinimize={() => {
                  setDesktopRestoreSnapshot(null);
                  setDesktopMinimized((prev) => ({
                    ...prev,
                    placeEditor: true,
                  }));
                }}
                desktopRightOffsetPx={
                  desktopPanelsLayout.placeEditorRightOffsetPx
                }
                desktopWidthPx={desktopPanelsLayout.rightPanelWidthPx}
              />
              {editorMode === "closed" && inspectedLocation && (
                <LocationPreviewCard
                  isMinimized={desktopMinimized.placeEditor}
                  onMinimize={() => {
                    setDesktopRestoreSnapshot(null);
                    setDesktopMinimized((prev) => ({
                      ...prev,
                      placeEditor: true,
                    }));
                  }}
                  desktopRightOffsetPx={
                    desktopPanelsLayout.placeEditorRightOffsetPx
                  }
                  desktopWidthPx={desktopPanelsLayout.rightPanelWidthPx}
                />
              )}
              {editorMode === "closed" && !inspectedLocation && nearby.isOpen && (
                <NearbyDiscoveryPanel
                  desktopRightOffsetPx={
                    desktopPanelsLayout.placeEditorRightOffsetPx
                  }
                  desktopWidthPx={desktopPanelsLayout.rightPanelWidthPx}
                />
              )}
              {editorMode === "closed" &&
                !inspectedLocation &&
                !nearby.isOpen &&
                tripPlanner.isOpen && (
                  <TripPlannerPanel
                    desktopRightOffsetPx={
                      desktopPanelsLayout.placeEditorRightOffsetPx
                    }
                    desktopWidthPx={desktopPanelsLayout.rightPanelWidthPx}
                  />
                )}
              <RightEdgeFloatingDock
                isAnalyticsMinimized={desktopMinimized.analytics}
                isPlaceEditorMinimized={desktopMinimized.placeEditor}
                onExpandAnalytics={() => {
                  setDesktopRestoreSnapshot(null);
                  setDesktopMinimized((prev) => ({
                    ...prev,
                    analytics: false,
                  }));
                }}
                onExpandPlaceEditor={() => {
                  setDesktopRestoreSnapshot(null);
                  setDesktopMinimized((prev) => ({
                    ...prev,
                    placeEditor: false,
                  }));
                }}
              />
            </>
          )}
        </>
      )}

      <GlobalSearchModal
        isOpen={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
      />

      <FeatureGuideModal
        isOpen={featureGuideOpen}
        onClose={() => setFeatureGuideOpen(false)}
      />

      {!isReadOnly && (
        <>
          <ImportWizardModal
            isOpen={importModalOpen}
            onClose={() => setImportModalOpen(false)}
          />
          {!isMobile && facade.isLocalAiSupported() && (
            <>
              <AiGuideImportModal
                isOpen={aiGuideModalOpen}
                onClose={() => setAiGuideModalOpen(false)}
              />
              <AiTripAdvisorModal
                isOpen={aiTripAdvisorOpen}
                onClose={() => setAiTripAdvisorOpen(false)}
              />
            </>
          )}
          <ShareExportModal
            isOpen={shareModalOpen}
            onClose={() => setShareModalOpen(false)}
          />
        </>
      )}

      {isReadOnly && !isMobile && (
        <div
          className={`pointer-events-none absolute bottom-4 left-4 ${UI_Z_INDEX.FLOATING_PANELS} inline-flex items-center gap-1.5 rounded-full border border-slate-700/70 bg-slate-900/80 px-3 py-1 text-[11px] font-medium text-slate-300 shadow-lg backdrop-blur-md`}
        >
          <Eye className="h-3.5 w-3.5 text-sky-400" />
          <span>{translations["viewer.readOnlyBadge"]}</span>
        </div>
      )}

      {lastPngExportMessage && !errorMessage && (
        <div
          role="status"
          style={{ top: "var(--panel-top-offset, 76px)" }}
          className={`absolute left-1/2 ${UI_Z_INDEX.TOOLTIPS_AND_TOASTS} flex w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2.5 rounded-xl border border-emerald-500/50 bg-slate-950/95 px-4 py-2.5 text-xs text-emerald-100 shadow-2xl ring-1 ring-emerald-500/25 backdrop-blur-xl`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span className="flex-1 truncate">{lastPngExportMessage}</span>
          <button
            type="button"
            onClick={() => facade.clearPngExportMessage()}
            className="rounded p-0.5 text-emerald-300 hover:bg-emerald-500/20 hover:text-white"
            aria-label={translations["editor.closeAria"]}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {errorMessage && editorMode !== "create" && editorMode !== "edit" && (
        <div
          role="alert"
          style={{ top: "var(--panel-top-offset, 76px)" }}
          className={`absolute left-1/2 ${UI_Z_INDEX.TOOLTIPS_AND_TOASTS} flex w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 items-start gap-2.5 rounded-xl border border-rose-500/60 bg-slate-950/95 px-4 py-3 text-xs text-rose-100 shadow-2xl ring-1 ring-rose-500/30 backdrop-blur-xl`}
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span className="flex-1 leading-relaxed">{errorMessage}</span>
          <button
            type="button"
            onClick={() => facade.clearError()}
            className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20 hover:text-white"
            aria-label={translations["app.dismissError"]}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </main>
  );
}
