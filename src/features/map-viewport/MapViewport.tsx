import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  Building2,
  Camera,
  Check,
  ChevronUp,
  CircleDot,
  Clock,
  Crosshair,
  Film,
  Globe,
  History,
  Layers,
  Map as MapIcon,
  Route,
  Ruler,
  Satellite,
  Store,
  X,
} from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import { useIsMobileViewport } from "../../components/useMobileViewport.ts";
import type { BasemapMode } from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";
import { OsintFeatureCard } from "../osint/OsintFeatureCard.tsx";
import { PhotoIngestPanel } from "../photo-ingest/PhotoIngestPanel.tsx";
import { StoryModeOverlay } from "../story-mode/StoryModeOverlay.tsx";
import { TimelineDock } from "../timeline/TimelineDock.tsx";
import { WaybackControlDock } from "../wayback/WaybackControlDock.tsx";
import { WebcamPlayerCard } from "../webcams/WebcamPlayerCard.tsx";
import { WeatherFloatingCard } from "../weather/WeatherFloatingCard.tsx";
import { CameraControlDock } from "./CameraControlDock.tsx";
import { DistanceRulerCard } from "./DistanceRulerCard.tsx";
import { LensController } from "./LensController.tsx";
import { MapContextMenu } from "./MapContextMenu.tsx";
import { TrackFeatureCard } from "./TrackFeatureCard.tsx";
import { UndoCameraJumpPill } from "./UndoCameraJumpPill.tsx";

const IMAGE_FILE_PATTERN = /\.(jpe?g|png|webp|heic|heif)$/i;

function extractDroppedImageFiles(dataTransfer: DataTransfer): File[] {
  return Array.from(dataTransfer.files).filter(
    (file) =>
      file.type.startsWith("image/") || IMAGE_FILE_PATTERN.test(file.name),
  );
}

interface MapViewportProps {
  readonly onOpenFeatureGuide?: () => void;
}

export function MapViewport({ onOpenFeatureGuide }: MapViewportProps = {}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const basemapTriggerRef = useRef<HTMLButtonElement | null>(null);
  const dragDepthRef = useRef(0);
  const [isDraggingPhoto, setIsDraggingPhoto] = useState(false);
  const [openBottomMenu, setOpenBottomMenu] = useState<
    "none" | "basemap" | "lens"
  >("none");
  const [copiedCoordsToast, setCopiedCoordsToast] = useState<string | null>(
    null,
  );
  const isMobile = useIsMobileViewport();

  const facade = useWorldMapFacade();
  const {
    isReadOnly,
    projection,
    basemapMode,
    basemapAttribution,
    buildings3DEnabled,
    nativePoisEnabled,
    currentZoom,
    mapScaleBar,
    tripPlanner,
    contextMenu,
    osint,
    wayback,
    weather,
    webcams,
    workspaceTracks,
    tracksVisible,
    selectedTrack,
    places,
    story,
    isPickCoordinateMode,
    isMapReady,
    translations,
    spatialTool,
    timeline,
  } = useWorldMapSnapshot();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    facade.mountMap(container);
    return () => {
      facade.unmountMap();
    };
  }, [facade]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (contextMenu) {
        facade.closeMapContextMenu();
      } else if (webcams.isAddModalOpen) {
        facade.setWebcamAddModalOpen(false);
      } else if (webcams.selectedWebcamId) {
        facade.selectWebcam(null);
      } else if (selectedTrack) {
        facade.selectTrack(null);
      } else if (weather.isFloatingOpen) {
        facade.closeWeatherFloatingCard();
      } else if (osint.selectedFeature) {
        facade.selectOsintFeature(null);
      } else if (spatialTool.mode !== "none") {
        facade.clearSpatialTool();
      } else if (isPickCoordinateMode) {
        facade.setPickCoordinateMode(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    facade,
    contextMenu,
    webcams.isAddModalOpen,
    webcams.selectedWebcamId,
    selectedTrack,
    weather.isFloatingOpen,
    osint.selectedFeature,
    spatialTool.mode,
    isPickCoordinateMode,
  ]);

  useEffect(() => {
    if (!copiedCoordsToast) {
      return;
    }
    const timer = setTimeout(() => setCopiedCoordsToast(null), 2200);
    return () => clearTimeout(timer);
  }, [copiedCoordsToast]);

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (isReadOnly) {
      return;
    }
    if (!event.dataTransfer.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingPhoto(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (isReadOnly) {
      return;
    }
    if (!event.dataTransfer.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (isReadOnly) {
      return;
    }
    if (!event.dataTransfer.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingPhoto(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (isReadOnly) {
      return;
    }
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingPhoto(false);
    const files = extractDroppedImageFiles(event.dataTransfer);
    if (files.length > 0) {
      void facade.ingestDroppedPhotos(files).catch(() => {});
    }
  };

  const basemapMeta =
    basemapMode === "satellite"
      ? { icon: Satellite, label: translations["basemap.satellite"] }
      : basemapMode === "hybrid"
        ? { icon: Layers, label: translations["basemap.hybrid"] }
        : { icon: MapIcon, label: translations["basemap.dark"] };
  const ActiveBasemapIcon = basemapMeta.icon;
  const radiusPrimaryMetric =
    spatialTool.radiusResult?.metricAggregates[0] ?? null;

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-slate-950"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Strict z-0 isolated stacking context for MapLibre GL JS & deck.gl canvas */}
      <div className={`relative ${UI_Z_INDEX.MAP_CANVAS} isolate h-full w-full`}>
        <div
          ref={containerRef}
          className="h-full w-full"
          aria-label={translations["app.mapAriaLabel"]}
        />

        {!isMapReady && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px]">
            <div className="rounded-xl border border-slate-800 bg-slate-900/90 px-4 py-2.5 text-xs font-medium tracking-wide text-slate-300 shadow-lg">
              {translations["app.loadingBasemap"]}
            </div>
          </div>
        )}
      </div>

      {/* Studio-only local photo drag-and-drop highlight overlay */}
      {!isReadOnly && isDraggingPhoto && (
        <div
          className={`pointer-events-none absolute inset-4 ${UI_Z_INDEX.FLOATING_PANELS} flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-emerald-400/80 bg-slate-950/75 text-center backdrop-blur-sm`}
        >
          <div className="mb-3 rounded-2xl bg-emerald-500/20 p-3.5 text-emerald-300 ring-1 ring-emerald-400/40">
            <Camera className="h-8 w-8" />
          </div>
          <p className="text-base font-semibold text-white">
            {translations["photo.dropOverlayTitle"]}
          </p>
          <p className="mt-1 max-w-md text-xs text-slate-300">
            {translations["photo.dropOverlayHint"]}
          </p>
        </div>
      )}

      {isPickCoordinateMode && (
        <div
          className={`absolute bottom-20 left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} flex -translate-x-1/2 items-center gap-3 rounded-full border border-sky-400/40 bg-slate-900/95 px-4 py-2 text-xs font-medium text-sky-200 shadow-2xl backdrop-blur-md`}
        >
          <Crosshair className="h-4 w-4 animate-pulse text-sky-400" />
          <span>{translations["map.pickBanner"]}</span>
          <button
            type="button"
            onClick={() => facade.setPickCoordinateMode(false)}
            className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300 transition hover:bg-slate-700 hover:text-white"
          >
            {translations["editor.cancel"]}
          </button>
        </div>
      )}

      {/* Active Spatial Tool Floating HUD: Radius Buffer Slider OR Distance Ruler */}
      {spatialTool.mode === "radius_query" && (
        <div
          style={{ top: "var(--panel-top-offset, 76px)" }}
          className={`absolute left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-cyan-500/45 bg-slate-900/94 px-4 py-3 shadow-2xl backdrop-blur-xl`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-200">
              <CircleDot className="h-3.5 w-3.5 text-cyan-400" />
              <span>{translations["spatial.radiusTitle"]}</span>
            </div>
            <button
              type="button"
              onClick={() => facade.clearSpatialTool()}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 transition hover:bg-slate-700 hover:text-white"
            >
              <X className="h-3 w-3" />
              {translations["spatial.radiusClearButton"]}
            </button>
          </div>

          {!spatialTool.radiusCenter ? (
            <p className="mt-1.5 text-[11px] text-slate-300">
              {translations["spatial.radiusPickHint"]}
            </p>
          ) : (
            <div className="mt-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">
                  {translations["spatial.radiusSliderLabel"]}
                </span>
                <span className="font-mono font-semibold text-cyan-300">
                  {spatialTool.radiusKm.toLocaleString()} km
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={2000}
                step={10}
                value={spatialTool.radiusKm}
                onChange={(event) =>
                  facade.setSpatialRadiusKm(Number(event.target.value))
                }
                className="h-1.5 w-full cursor-pointer accent-cyan-400"
                aria-label={translations["spatial.radiusSliderLabel"]}
              />
              {spatialTool.radiusResult && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/75 px-3 py-1.5 text-[11px]">
                  <span className="font-medium text-slate-200">
                    {facade.t("spatial.radiusSummaryPoints", {
                      count:
                        spatialTool.radiusResult.totalPlaces.toLocaleString(),
                    })}
                  </span>
                  {radiusPrimaryMetric && (
                    <span className="font-mono text-cyan-300">
                      {radiusPrimaryMetric.field}:{" "}
                      {radiusPrimaryMetric.sum.toLocaleString()}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <DistanceRulerCard />

      <TimelineDock />
      <WaybackControlDock />
      <WeatherFloatingCard />
      <TrackFeatureCard />
      <StoryModeOverlay />
      <PhotoIngestPanel />
      <OsintFeatureCard />
      <WebcamPlayerCard hidePlayerCard={isMobile} />
      <MapContextMenu
        onCopiedCoordinates={(coordsText) => setCopiedCoordsToast(coordsText)}
      />

      {buildings3DEnabled &&
        currentZoom < 13.5 &&
        !timeline.isOpen &&
        !wayback.enabled &&
        !isPickCoordinateMode && (
          <div
            className={`absolute bottom-20 left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-indigo-400/45 bg-slate-900/94 px-4 py-1.5 text-xs text-indigo-100 shadow-2xl backdrop-blur-xl`}
          >
            <Building2 className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
            <span>{translations["basemap.buildings3dZoomHint"]}</span>
            <button
              type="button"
              onClick={() => facade.flyToBuildings3DPreview()}
              className="shrink-0 rounded-full bg-indigo-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-100 ring-1 ring-indigo-400/50 transition hover:bg-indigo-500/45"
            >
              {translations["basemap.buildings3dPreviewButton"]}
            </button>
          </div>
        )}

      {copiedCoordsToast && (
        <div
          className={`pointer-events-none absolute bottom-16 left-1/2 ${UI_Z_INDEX.TOOLTIPS_AND_TOASTS} flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-emerald-400/40 bg-slate-900/95 px-3.5 py-1.5 text-xs font-medium text-emerald-200 shadow-xl backdrop-blur-md`}
        >
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          <span>
            {facade.t("contextMenu.copiedToast", { coords: copiedCoordsToast })}
          </span>
        </div>
      )}

      {/* Compact Centered Floating Bottom Dock (Desktop >= 768px only; mobile uses MobileTopBar + Bottom Sheet) */}
      {!story.isActive && !isMobile && (
        <div
          className={`absolute bottom-4 left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-1.5 rounded-2xl border border-slate-700/75 bg-slate-900/92 p-1.5 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
        >
          {/* Compact 2D / 3D Globe Segmented Switch */}
          <div className="flex items-center gap-0.5 rounded-xl bg-slate-950/70 p-0.5">
            <button
              type="button"
              onClick={() => facade.setProjection("mercator")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
                projection === "mercator"
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40"
                  : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              }`}
            >
              <MapIcon className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">
                {translations["map.projection2d"]}
              </span>
            </button>
            <button
              type="button"
              onClick={() => facade.setProjection("globe")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
                projection === "globe"
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40"
                  : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              }`}
            >
              <Globe className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">
                {translations["map.projection3d"]}
              </span>
            </button>
          </div>

          <div className="h-5 w-px bg-slate-700/70" />

          {/* Basemap / Wayback / 3D Buildings Upward Popover Trigger (z-50) */}
          <button
            ref={basemapTriggerRef}
            type="button"
            aria-expanded={openBottomMenu === "basemap"}
            aria-label={translations["basemap.ariaGroup"]}
            onClick={() =>
              setOpenBottomMenu((prev) =>
                prev === "basemap" ? "none" : "basemap",
              )
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
              openBottomMenu === "basemap" ||
              basemapMode !== "dark" ||
              wayback.enabled ||
              buildings3DEnabled
                ? "border-cyan-400/50 bg-cyan-500/20 text-cyan-100"
                : "border-slate-700/80 bg-slate-950/60 text-slate-200 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <ActiveBasemapIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="whitespace-nowrap">{basemapMeta.label}</span>
            {wayback.enabled && (
              <span
                className="h-1.5 w-1.5 rounded-full bg-amber-400"
                title={translations["wayback.button"]}
              />
            )}
            {buildings3DEnabled && (
              <span
                className="h-1.5 w-1.5 rounded-full bg-indigo-400"
                title={translations["basemap.buildings3d"]}
              />
            )}
            <ChevronUp
              className={`h-3 w-3 opacity-75 transition-transform ${
                openBottomMenu === "basemap" ? "rotate-180" : ""
              }`}
            />
          </button>

          <PortalPopover
            isOpen={openBottomMenu === "basemap"}
            anchorRef={basemapTriggerRef}
            onClose={() => setOpenBottomMenu("none")}
            placement="top"
            offsetY={10}
            role="dialog"
            ariaLabel={translations["basemap.ariaGroup"]}
            className="w-64 rounded-2xl border border-slate-700/90 bg-slate-900/98 p-3 text-xs shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
          >
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  {
                    mode: "dark" as BasemapMode,
                    label: translations["basemap.dark"],
                    icon: MapIcon,
                  },
                  {
                    mode: "satellite" as BasemapMode,
                    label: translations["basemap.satellite"],
                    icon: Satellite,
                  },
                  {
                    mode: "hybrid" as BasemapMode,
                    label: translations["basemap.hybrid"],
                    icon: Layers,
                  },
                ] as const
              ).map(({ mode, label, icon: Icon }) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={basemapMode === mode}
                  onClick={() => facade.setBasemapMode(mode)}
                  className={`inline-flex flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-medium transition ${
                    basemapMode === mode
                      ? "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50"
                      : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>

            <div className="my-2.5 h-px bg-slate-800" />

            <div className="space-y-1.5">
              <button
                type="button"
                aria-pressed={wayback.enabled}
                onClick={() => {
                  void facade.toggleWayback();
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                  wayback.enabled
                    ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/45"
                    : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <History className="h-3.5 w-3.5 text-amber-300" />
                  {translations["wayback.button"]}
                </span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    wayback.enabled ? "bg-amber-400" : "bg-slate-600"
                  }`}
                />
              </button>

              <button
                type="button"
                aria-pressed={buildings3DEnabled}
                onClick={() => facade.toggleBuildings3D()}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                  buildings3DEnabled
                    ? "bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-400/45"
                    : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Building2 className="h-3.5 w-3.5 text-indigo-300" />
                  {translations["basemap.buildings3d"]}
                </span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    buildings3DEnabled ? "bg-indigo-400" : "bg-slate-600"
                  }`}
                />
              </button>

              <button
                type="button"
                data-testid="desktop-toggle-native-pois"
                aria-pressed={nativePoisEnabled}
                onClick={() => facade.toggleNativePois()}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                  nativePoisEnabled
                    ? "bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/45"
                    : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Store className="h-3.5 w-3.5 text-amber-300" />
                  {translations["basemap.nativePois"]}
                </span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    nativePoisEnabled ? "bg-amber-400" : "bg-slate-600"
                  }`}
                />
              </button>
            </div>
          </PortalPopover>

          {/* Visual Lens Upward Popover Trigger (z-50) */}
          <LensController
            isOpen={openBottomMenu === "lens"}
            onToggle={() =>
              setOpenBottomMenu((prev) => (prev === "lens" ? "none" : "lens"))
            }
            onClose={() => setOpenBottomMenu("none")}
          />

          <div className="h-5 w-px bg-slate-700/70" />

          {/* Compact Spatial, Timeline, Story & Tracks Controls */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => facade.setSpatialToolMode("radius_query")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
                spatialTool.mode === "radius_query"
                  ? "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <CircleDot className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span className="whitespace-nowrap">
                {translations["spatial.radiusButton"]}
              </span>
            </button>

            <button
              type="button"
              onClick={() => facade.setSpatialToolMode("distance_ruler")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
                spatialTool.mode === "distance_ruler"
                  ? "bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <Ruler className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span className="whitespace-nowrap">
                {translations["spatial.rulerButton"]}
              </span>
            </button>

            <button
              type="button"
              onClick={() => facade.toggleTimelineOpen()}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
                timeline.isOpen
                  ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span className="whitespace-nowrap">
                {translations["timeline.toggleButton"]}
              </span>
            </button>

            <button
              type="button"
              data-testid="desktop-trip-planner-button"
              onClick={() => facade.setTripPlannerOpen(!tripPlanner.isOpen)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
                tripPlanner.isOpen || tripPlanner.stopIds.length > 0
                  ? "bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <Route className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="whitespace-nowrap">
                {translations["trip.toggleButton"]}
              </span>
              {tripPlanner.stopIds.length > 0 && (
                <span className="rounded bg-slate-950/70 px-1 py-0.25 font-mono text-[10px]">
                  {tripPlanner.stopIds.length}
                </span>
              )}
            </button>

            <button
              type="button"
              disabled={places.length < 2}
              title={
                places.length < 2
                  ? translations["story.needTwoPlacesHint"]
                  : translations["story.enterButton"]
              }
              onClick={() => {
                facade.enterStoryMode();
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                places.length >= 2
                  ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/45 hover:bg-amber-500/30 hover:text-white"
                  : "cursor-not-allowed text-slate-500 opacity-55"
              }`}
            >
              <Film className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="whitespace-nowrap">
                {translations["story.enterButton"]}
              </span>
            </button>

            {workspaceTracks.features.length > 0 && (
              <button
                type="button"
                aria-pressed={tracksVisible}
                onClick={() => facade.toggleTracksVisible()}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition ${
                  tracksVisible
                    ? "bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/50"
                    : "text-slate-400 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Route className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                <span className="whitespace-nowrap">
                  {translations["tracks.toggleVisible"]}
                </span>
                <span className="rounded bg-slate-950/70 px-1 py-0.25 font-mono text-[10px]">
                  {workspaceTracks.features.length}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Undo Last Camera Jump Pill (auto-dismisses after 12s, zero obstruction) */}
      <UndoCameraJumpPill isMobile={isMobile} />

      {/* Bottom-Right Intuitive 3D Camera Controls (Desktop full dock / Mobile compact touch stack) */}
      <CameraControlDock
        compactMobile={isMobile}
        onOpenFeatureGuide={onOpenFeatureGuide}
      />

      {/* Dynamic Metric Map Scale Bar (zero external APIs, Web Mercator latitude-adjusted) */}
      <div
        data-testid="map-scale-bar"
        aria-label={translations["scale.ariaLabel"]}
        style={
          isMobile
            ? { bottom: "calc(82px + var(--sab, 0px))" }
            : undefined
        }
        className={`pointer-events-none absolute left-3 md:left-4 bottom-2 ${UI_Z_INDEX.FLOATING_PANELS} flex flex-col items-start rounded-md border border-slate-800/70 bg-slate-950/72 px-2 py-1 backdrop-blur-sm`}
      >
        <span className="font-mono text-[10px] font-semibold leading-none text-slate-200">
          {mapScaleBar.label}
        </span>
        <div
          style={{ width: `${mapScaleBar.widthPx}px` }}
          className="mt-1 h-1.5 border-x-2 border-b-2 border-cyan-300/90 transition-[width] duration-150"
        />
      </div>

      {/* Dynamic Compliant Attribution Bar (positioned cleanly above Mobile Peek Sheet on < 768px) */}
      <div
        data-testid="basemap-attribution"
        style={
          isMobile
            ? { bottom: "calc(82px + var(--sab, 0px))" }
            : undefined
        }
        className={`pointer-events-none absolute right-3 md:right-4 bottom-2 ${UI_Z_INDEX.FLOATING_PANELS} max-w-[min(36rem,calc(100vw-8rem))] truncate rounded-md border border-slate-800/70 bg-slate-950/72 px-2 py-0.5 text-[10px] font-medium text-slate-300/90 backdrop-blur-sm`}
      >
        {basemapAttribution}
      </div>
    </div>
  );
}
