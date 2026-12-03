import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  ChevronUp,
  Dices,
  MapPin,
  Newspaper,
  Plus,
  Radar,
  Route,
  Video,
} from "lucide-react";
import { MobileBottomSheet } from "../../components/MobileBottomSheet.tsx";
import type { MobileSheetSnap } from "../../components/ui-layout.ts";
import { AnalyticsDrawer } from "../analytics-drawer/AnalyticsDrawer.tsx";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";
import { FilterPanel } from "../filter-panel/FilterPanel.tsx";
import { NearbyDiscoveryPanel } from "../nearby-radar/NearbyDiscoveryPanel.tsx";
import { LocationPreviewCard } from "../place-editor/LocationPreviewCard.tsx";
import { PlaceEditorDrawer } from "../place-editor/PlaceEditorDrawer.tsx";
import { TripPlannerPanel } from "../trip-planner/TripPlannerPanel.tsx";
import { WebcamPlayerCard } from "../webcams/WebcamPlayerCard.tsx";

type ActiveMobilePanel =
  | "places"
  | "place"
  | "inspect"
  | "nearby"
  | "trip"
  | "analytics"
  | "intel"
  | "webcam";

/**
 * Mobile-only (`< 768px`) mutually-exclusive Bottom Sheet controller.
 * Consolidates Places/Random Pick, Place Detail/Weather/Navigation, Analytics,
 * Country Live Intel, and Live Webcams into a single three-state bottom sheet
 * (`peek` / `half` / `expanded`) so panels never overlap on iPhone viewports.
 */
interface MobileBottomSheetControllerProps {
  readonly onOpenQuickCheckIn?: () => void;
}

export function MobileBottomSheetController({
  onOpenQuickCheckIn,
}: MobileBottomSheetControllerProps = {}) {
  const facade = useWorldMapFacade();
  const {
    isReadOnly,
    locale,
    translations,
    activeWorkspace,
    places,
    filteredPlaces,
    randomPickCandidateCount,
    editorMode,
    selectedPlace,
    selectedPlaceId,
    inspectedLocation,
    nearby,
    tripPlanner,
    lastRandomPickedPlaceId,
    isPickCoordinateMode,
    isAnalyticsOpen,
    rightDrawerTab,
    webcams,
    story,
    mobileSheetCollapseToken,
  } = useWorldMapSnapshot();

  const [snap, setSnap] = useState<MobileSheetSnap>("peek");
  const prevCollapseTokenRef = useRef<number>(mobileSheetCollapseToken);
  const prevPanelRef = useRef<ActiveMobilePanel>("places");
  const prevSelectedPlaceIdRef = useRef<string | null>(null);
  const prevInspectedIdRef = useRef<string | null>(null);
  const prevRandomPickIdRef = useRef<string | null>(null);
  const prevWebcamIdRef = useRef<string | null>(null);

  const activePanel: ActiveMobilePanel = webcams.selectedWebcam
    ? "webcam"
    : editorMode !== "closed"
      ? "place"
      : inspectedLocation
        ? "inspect"
        : nearby.isOpen
          ? "nearby"
          : tripPlanner.isOpen
            ? "trip"
            : isAnalyticsOpen
            ? rightDrawerTab === "intel"
              ? "intel"
              : "analytics"
            : "places";

  // Enforce strict mutual exclusion and smart snap transitions on mobile
  useEffect(() => {
    const prevPanel = prevPanelRef.current;
    const placeChanged =
      selectedPlaceId !== null &&
      selectedPlaceId !== prevSelectedPlaceIdRef.current;
    const inspectedChanged =
      inspectedLocation !== null &&
      inspectedLocation.id !== prevInspectedIdRef.current;
    const randomPickedChanged =
      lastRandomPickedPlaceId !== null &&
      lastRandomPickedPlaceId !== prevRandomPickIdRef.current;
    const webcamChanged =
      webcams.selectedWebcamId !== null &&
      webcams.selectedWebcamId !== prevWebcamIdRef.current;

    if (activePanel === "webcam") {
      if (isAnalyticsOpen) {
        facade.setAnalyticsOpen(false);
      }
      if (editorMode === "view") {
        facade.closeEditor();
      }
      if (prevPanel !== "webcam" || webcamChanged) {
        setSnap("half");
      }
    } else if (activePanel === "inspect") {
      if (isAnalyticsOpen) {
        facade.setAnalyticsOpen(false);
      }
      if (prevPanel !== "inspect" || inspectedChanged) {
        // Search selection or map-tap building inspection -> Half height so top half shows pin + street
        setSnap("half");
      }
    } else if (activePanel === "nearby") {
      if (isAnalyticsOpen) {
        facade.setAnalyticsOpen(false);
      }
      if (prevPanel !== "nearby") {
        setSnap("half");
      }
    } else if (activePanel === "trip") {
      if (isAnalyticsOpen) {
        facade.setAnalyticsOpen(false);
      }
      if (prevPanel !== "trip") {
        setSnap("half");
      }
    } else if (activePanel === "place") {
      if (isAnalyticsOpen) {
        facade.setAnalyticsOpen(false);
      }
      if (isPickCoordinateMode) {
        setSnap("peek");
      } else if (editorMode === "create" || editorMode === "edit") {
        setSnap("expanded");
      } else if (
        prevPanel !== "place" ||
        placeChanged ||
        randomPickedChanged
      ) {
        // Place detail or Random Pick -> Half height so top half shows 3D fly-to
        setSnap("half");
      }
    } else if (activePanel === "analytics" || activePanel === "intel") {
      if (prevPanel !== activePanel) {
        setSnap("half");
      }
    } else if (prevPanel !== "places") {
      // Returning to default Places list collapses cleanly to Peek capsule
      setSnap("peek");
    }

    prevPanelRef.current = activePanel;
    prevSelectedPlaceIdRef.current = selectedPlaceId;
    prevInspectedIdRef.current = inspectedLocation?.id ?? null;
    prevRandomPickIdRef.current = lastRandomPickedPlaceId;
    prevWebcamIdRef.current = webcams.selectedWebcamId;
  }, [
    activePanel,
    editorMode,
    facade,
    inspectedLocation,
    isAnalyticsOpen,
    isPickCoordinateMode,
    lastRandomPickedPlaceId,
    selectedPlaceId,
    webcams.selectedWebcamId,
  ]);

  // Collapse sheet cleanly to peek height whenever Smart View Reset runs
  useEffect(() => {
    if (mobileSheetCollapseToken !== prevCollapseTokenRef.current) {
      prevCollapseTokenRef.current = mobileSheetCollapseToken;
      setSnap("peek");
    }
  }, [mobileSheetCollapseToken]);

  // Hide sheet cleanly when Story Mode cinema overlay is active
  if (story.isActive) {
    return null;
  }

  const activeWorkspaceName =
    activeWorkspace?.name[locale] ?? translations["app.title"];

  const handleCloseActivePanel = () => {
    if (activePanel === "webcam") {
      facade.selectWebcam(null);
      setSnap("peek");
      return;
    }
    if (activePanel === "place") {
      facade.closeEditor();
      setSnap("peek");
      return;
    }
    if (activePanel === "inspect") {
      facade.clearInspectedLocation();
      setSnap(nearby.isOpen ? "half" : "peek");
      return;
    }
    if (activePanel === "nearby") {
      facade.setNearbyPanelOpen(false);
      setSnap("peek");
      return;
    }
    if (activePanel === "trip") {
      facade.setTripPlannerOpen(false);
      setSnap("peek");
      return;
    }
    if (activePanel === "analytics" || activePanel === "intel") {
      facade.setAnalyticsOpen(false);
      setSnap("peek");
      return;
    }
    setSnap("peek");
  };

  const peekContent = (
    <>
      <button
        type="button"
        onClick={() => setSnap("half")}
        className="mobile-touch-target flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl px-1.5 text-left active:bg-slate-800/70"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-400/35 bg-sky-500/15 text-sky-300">
          <MapPin className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-slate-100">
            {activeWorkspaceName}
          </p>
          <p className="text-[11px] text-slate-400">
            {facade.t("mobile.placesCountShort", {
              filtered: filteredPlaces.length,
              total: places.length,
            })}
          </p>
        </div>
        <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      <div className="flex shrink-0 items-center gap-1.5">
        {!isReadOnly && onOpenQuickCheckIn && (
          <button
            type="button"
            onClick={onOpenQuickCheckIn}
            data-testid="mobile-peek-quick-add"
            title={translations["quickAdd.modalTitle"]}
            aria-label={translations["quickAdd.modalTitle"]}
            className="mobile-touch-target inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-sky-400/45 bg-sky-500/20 px-2.5 text-xs font-semibold text-sky-100 transition active:bg-sky-500/35"
          >
            <Plus className="h-4 w-4 text-sky-300" />
            <span>{translations["quickAdd.buttonShort"]}</span>
          </button>
        )}

        <button
          type="button"
          disabled={randomPickCandidateCount === 0}
          onClick={() => {
            facade.pickRandomPlace();
          }}
          title={
            randomPickCandidateCount === 0
              ? translations["randomPick.emptyTooltip"]
              : translations["randomPick.button"]
          }
          className="mobile-touch-target inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-3 text-xs font-semibold text-emerald-100 transition active:bg-emerald-500/35 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Dices className="h-4 w-4 text-emerald-300" />
          <span>{translations["randomPick.button"]}</span>
        </button>
      </div>
    </>
  );

  const expandedHeader = (() => {
    if (activePanel === "webcam" && webcams.selectedWebcam) {
      return (
        <div className="flex min-w-0 items-center gap-2">
          <Video className="h-4 w-4 shrink-0 text-rose-400" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white">
              {webcams.selectedWebcam.name[locale]}
            </h2>
            <p className="truncate text-[11px] text-slate-400">
              {webcams.selectedWebcam.city}, {webcams.selectedWebcam.countryCode}
            </p>
          </div>
        </div>
      );
    }

    if (activePanel === "nearby") {
      return (
        <div className="flex min-w-0 items-center gap-2">
          <Radar className="h-4 w-4 shrink-0 text-sky-400" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white">
              {translations["nearby.title"]}
            </h2>
            <p className="truncate text-[11px] text-slate-400">
              {nearby.anchor
                ? facade.t("nearby.anchorCurrentLabel", {
                    label: nearby.anchor.label,
                  })
                : translations["nearby.subtitle"]}
            </p>
          </div>
        </div>
      );
    }

    if (activePanel === "trip") {
      return (
        <div className="flex min-w-0 items-center gap-2">
          <Route className="h-4 w-4 shrink-0 text-emerald-400" />
          <h2 className="truncate text-sm font-semibold text-white">
            {translations["trip.title"]}
          </h2>
        </div>
      );
    }

    if (activePanel === "inspect" && inspectedLocation) {
      return (
        <div className="flex min-w-0 items-center gap-2">
          <MapPin className="h-4 w-4 shrink-0 text-amber-400" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white">
              {inspectedLocation.title || translations["inspect.unknownBuilding"]}
            </h2>
            <p className="truncate text-[11px] text-amber-300/80">
              {inspectedLocation.categoryLabel[locale]}
            </p>
          </div>
        </div>
      );
    }

    if (activePanel === "place") {
      return (
        <div className="flex min-w-0 items-center gap-2">
          <MapPin className="h-4 w-4 shrink-0 text-emerald-400" />
          <h2 className="truncate text-sm font-semibold text-white">
            {editorMode === "view" && selectedPlace
              ? selectedPlace.properties.title
              : editorMode === "create"
                ? translations["editor.titleCreate"]
                : translations["editor.titleEdit"]}
          </h2>
        </div>
      );
    }

    if (activePanel === "analytics" || activePanel === "intel") {
      return (
        <div className="flex min-w-0 items-center gap-2">
          {activePanel === "intel" ? (
            <Newspaper className="h-4 w-4 shrink-0 text-sky-400" />
          ) : (
            <BarChart3 className="h-4 w-4 shrink-0 text-cyan-400" />
          )}
          <h2 className="truncate text-sm font-semibold text-white">
            {activePanel === "intel"
              ? translations["intel.title"]
              : translations["analytics.title"]}
          </h2>
        </div>
      );
    }

    return (
      <div className="flex min-w-0 items-center gap-2">
        <MapPin className="h-4 w-4 shrink-0 text-sky-400" />
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-white">
            {translations["mobile.placesTitle"]}
          </h2>
          <p className="truncate text-[11px] text-slate-400">
            {facade.t("filter.showingCount", {
              filtered: filteredPlaces.length,
              total: places.length,
            })}
          </p>
        </div>
      </div>
    );
  })();

  return (
    <MobileBottomSheet
      snap={snap}
      onSnapChange={setSnap}
      peekContent={peekContent}
      expandedHeader={expandedHeader}
      onClose={handleCloseActivePanel}
      ariaLabel={translations["mobile.sheetAria"]}
      dragHandleAriaLabel={translations["mobile.dragHandleAria"]}
      expandAriaLabel={translations["mobile.expandSheet"]}
      collapseAriaLabel={translations["mobile.collapseSheet"]}
      closeAriaLabel={translations["editor.closeAria"]}
    >
      {activePanel === "webcam" && <WebcamPlayerCard embeddedInSheet />}
      {activePanel === "inspect" && <LocationPreviewCard embeddedInSheet />}
      {activePanel === "nearby" && <NearbyDiscoveryPanel embeddedInSheet />}
      {activePanel === "trip" && <TripPlannerPanel embeddedInSheet />}
      {activePanel === "place" && <PlaceEditorDrawer embeddedInSheet />}
      {(activePanel === "analytics" || activePanel === "intel") && (
        <AnalyticsDrawer embeddedInSheet />
      )}
      {activePanel === "places" && <FilterPanel embeddedInSheet />}
    </MobileBottomSheet>
  );
}
