import { BarChart3, MapPin, Newspaper } from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface RightEdgeFloatingDockProps {
  readonly isAnalyticsMinimized: boolean;
  readonly isPlaceEditorMinimized: boolean;
  readonly onExpandAnalytics: () => void;
  readonly onExpandPlaceEditor: () => void;
}

/**
 * Desktop-only (`>= 768px`) Right Edge Floating Dock rendering 44x44 frosted
 * glass icon buttons for minimized right-hand panels (Analytics / Country Intel
 * and Place Detail / Editor). Stacked vertically below the top toolbar and well
 * above the bottom-right 3D CameraControlDock so nothing ever overlaps.
 */
export function RightEdgeFloatingDock({
  isAnalyticsMinimized,
  isPlaceEditorMinimized,
  onExpandAnalytics,
  onExpandPlaceEditor,
}: RightEdgeFloatingDockProps) {
  const facade = useWorldMapFacade();
  const {
    translations,
    isAnalyticsOpen,
    rightDrawerTab,
    countryIntel,
    activeWorkspace,
    editorMode,
    selectedPlace,
    inspectedLocation,
  } = useWorldMapSnapshot();

  const showAnalyticsButton = isAnalyticsOpen && isAnalyticsMinimized;
  const showPlaceButton =
    (editorMode !== "closed" || inspectedLocation !== null) &&
    isPlaceEditorMinimized;

  if (!showAnalyticsButton && !showPlaceButton) {
    return null;
  }

  const isAnalyticsTheme = activeWorkspace?.themeType === "analytics";

  const analyticsTooltip =
    rightDrawerTab === "intel"
      ? countryIntel.countryName
        ? facade.t("panel.expandIntelWithCountryTooltip", {
            country: countryIntel.countryName,
          })
        : translations["panel.expandIntelTooltip"]
      : translations["panel.expandAnalyticsTooltip"];

  const placeTooltip =
    editorMode === "closed" && inspectedLocation
      ? facade.t("inspect.expandPreviewTooltip", {
          title: inspectedLocation.title,
        })
      : selectedPlace && editorMode === "view"
        ? facade.t("panel.expandPlaceDetailTooltip", {
            title: selectedPlace.properties.title,
          })
        : translations["panel.expandPlaceEditorTooltip"];

  const placeStatusDotClass =
    editorMode === "closed" && inspectedLocation
      ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.95)]"
      : editorMode === "create" || editorMode === "edit"
        ? "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]"
        : selectedPlace?.properties.status === "visited"
          ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
          : "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]";

  return (
    <div
      role="region"
      aria-label={translations["panel.rightDockAria"]}
      data-testid="right-edge-floating-dock"
      style={{ top: "var(--panel-top-offset, 76px)" }}
      className={`absolute right-4 ${UI_Z_INDEX.FLOATING_PANELS} flex flex-col items-end gap-2`}
    >
      {showPlaceButton && (
        <div className="group relative flex items-center">
          <span
            role="tooltip"
            className="pointer-events-none mr-2 hidden max-w-[14rem] truncate rounded-lg border border-slate-700/80 bg-slate-950/95 px-2.5 py-1 text-[11px] font-medium text-slate-100 shadow-xl backdrop-blur-md group-hover:inline-block"
          >
            {placeTooltip}
          </span>
          <button
            type="button"
            onClick={onExpandPlaceEditor}
            title={placeTooltip}
            aria-label={placeTooltip}
            data-testid="dock-expand-place-editor"
            className="relative flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-700/80 bg-slate-900/90 text-slate-100 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl transition hover:border-emerald-400/50 hover:bg-slate-800/95 hover:text-white"
          >
            <MapPin className="h-4 w-4 text-emerald-400" />
            <span
              className={`absolute top-2 right-2 h-2 w-2 rounded-full ${placeStatusDotClass}`}
            />
          </button>
        </div>
      )}

      {showAnalyticsButton && (
        <div className="group relative flex items-center">
          <span
            role="tooltip"
            className="pointer-events-none mr-2 hidden max-w-[14rem] truncate rounded-lg border border-slate-700/80 bg-slate-950/95 px-2.5 py-1 text-[11px] font-medium text-slate-100 shadow-xl backdrop-blur-md group-hover:inline-block"
          >
            {analyticsTooltip}
          </span>
          <button
            type="button"
            onClick={onExpandAnalytics}
            title={analyticsTooltip}
            aria-label={analyticsTooltip}
            data-testid="dock-expand-analytics"
            className={`relative flex h-11 w-11 items-center justify-center rounded-2xl border bg-slate-900/90 text-slate-100 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl transition hover:bg-slate-800/95 hover:text-white ${
              rightDrawerTab === "intel"
                ? "border-sky-400/45 hover:border-sky-400/75"
                : "border-cyan-400/45 hover:border-cyan-400/75"
            }`}
          >
            {rightDrawerTab === "intel" ? (
              <>
                <Newspaper className="h-4 w-4 text-sky-400" />
                {countryIntel.countryCode && (
                  <span className="absolute -bottom-1 -left-1 rounded-md border border-slate-700 bg-slate-950 px-1 py-0.25 font-mono text-[9px] font-bold text-sky-300 shadow">
                    {countryIntel.countryCode}
                  </span>
                )}
              </>
            ) : (
              <>
                <BarChart3
                  className={`h-4 w-4 ${isAnalyticsTheme ? "text-cyan-400" : "text-emerald-400"}`}
                />
                <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]" />
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
