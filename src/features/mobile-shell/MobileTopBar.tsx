import { useRef, useState, type ChangeEvent } from "react";
import {
  BarChart3,
  BookOpen,
  Building2,
  Cable,
  Check,
  ChevronDown,
  Download,
  Eye,
  Film,
  Globe,
  Globe2,
  History,
  Languages,
  Layers,
  Map as MapIcon,
  MoreHorizontal,
  Newspaper,
  Pencil,
  Plane,
  Plus,
  Radar,
  Radio,
  Route,
  Ruler,
  Satellite,
  Search,
  Share2,
  Store,
  SunMedium,
  Upload,
  Video,
  X,
} from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type {
  BackupImportMode,
  BackupMergePreview,
  BasemapMode,
  DeckLensMode,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";
import { BackupImportConfirmModal } from "../share-export/BackupImportConfirmModal.tsx";

interface MobileTopBarProps {
  readonly onOpenSearchModal: () => void;
  readonly onOpenImportModal: () => void;
  readonly onOpenShareModal: () => void;
  readonly onOpenQuickCheckIn: () => void;
  readonly onOpenFeatureGuide: () => void;
}

type MobileToolbarMenu = "none" | "workspace" | "layers" | "more";

/**
 * Compact mobile-only top action bar (`< 768px`) that respects the iPhone
 * top Dynamic Island / Live Activity safe area (`calc(max(env(safe-area-inset-top, 12px), 12px) + 14px)`),
 * keeps overflow visible with vertical padding so button borders and glows never
 * blur or clip, enforces 44x44px touch targets with horizontal safe-area insets,
 * and keeps dropdown popovers on `UI_Z_INDEX.DROPDOWNS` via PortalPopover.
 */
export function MobileTopBar({
  onOpenSearchModal,
  onOpenImportModal,
  onOpenShareModal,
  onOpenQuickCheckIn,
  onOpenFeatureGuide,
}: MobileTopBarProps) {
  const [openMenu, setOpenMenu] = useState<MobileToolbarMenu>("none");
  const [advancedLayersOpen, setAdvancedLayersOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [renamingWorkspaceId, setRenamingWorkspaceId] = useState<string | null>(
    null,
  );
  const [renameDraft, setRenameDraft] = useState("");
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{
    readonly rawJsonText: string;
    readonly preview: BackupMergePreview;
  } | null>(null);
  const [isImportingBackup, setIsImportingBackup] = useState(false);
  const [backupImportError, setBackupImportError] = useState<string | null>(
    null,
  );
  const workspaceTriggerRef = useRef<HTMLButtonElement | null>(null);
  const layersTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  const facade = useWorldMapFacade();
  const {
    isReadOnly,
    storageAdapterName,
    locale,
    translations,
    workspaces,
    activeWorkspace,
    activeWorkspaceId,
    places,
    projection,
    basemapMode,
    buildings3DEnabled,
    nativePoisEnabled,
    wayback,
    deckLens,
    visualMode,
    osint,
    webcams,
    nearby,
    story,
  } = useWorldMapSnapshot();

  const activeWorkspaceName =
    activeWorkspace?.name[locale] ?? translations["app.title"];

  const toggleMenu = (target: MobileToolbarMenu) => {
    setOpenMenu((prev) => (prev === target ? "none" : target));
  };

  const activeOsintCount =
    Object.values(osint.layers).filter((layer) => layer.enabled).length +
    (webcams.enabled ? 1 : 0);

  const advancedActiveCount =
    (deckLens !== "none" ? 1 : 0) +
    (wayback.enabled ? 1 : 0) +
    Object.values(osint.layers).filter((layer) => layer.enabled).length +
    (webcams.enabled ? 1 : 0) +
    (story.isActive ? 1 : 0);

  const handleConfirmBackupImport = async (mode: BackupImportMode) => {
    if (!pendingBackup) {
      return;
    }
    setIsImportingBackup(true);
    setBackupImportError(null);
    try {
      const res = await facade.importFullBackupJson(pendingBackup.rawJsonText, {
        mode,
      });
      setPendingBackup(null);
      setBackupNotice(
        mode === "merge" && res.summary
          ? facade.t("backup.mergeSuccess", {
              added: res.summary.addedPlaces,
              updated: res.summary.updatedPlaces,
              workspaces: res.workspaceCount,
              places: res.placeCount,
            })
          : facade.t("backup.importSuccess", {
              workspaces: res.workspaceCount,
              places: res.placeCount,
            }),
      );
    } catch (error) {
      setBackupImportError(
        error instanceof Error
          ? error.message
          : translations["backup.invalidFileError"],
      );
    } finally {
      setIsImportingBackup(false);
    }
  };

  return (
    <header
      data-testid="mobile-top-bar"
      style={{
        width: "100%",
        maxWidth: "100vw",
        boxSizing: "border-box",
        overflow: "visible",
        paddingTop: "calc(max(env(safe-area-inset-top, 12px), 12px) + 14px)",
        paddingLeft: "calc(max(env(safe-area-inset-left, 0px), 12px))",
        paddingRight: "calc(max(env(safe-area-inset-right, 0px), 12px))",
      }}
      className={`pointer-events-none fixed top-0 right-0 left-0 ${UI_Z_INDEX.TOP_TOOLBAR} overflow-visible pb-2`}
    >
      {/* Subtle non-blocking status-bar scrim strictly beneath toolbar buttons */}
      <div
        aria-hidden="true"
        data-testid="mobile-top-scrim"
        style={{
          height: "calc(max(env(safe-area-inset-top, 12px), 12px) + 10px)",
        }}
        className="pointer-events-none absolute top-0 right-0 left-0 z-0 bg-gradient-to-b from-slate-950/65 to-transparent"
      />

      <div
        style={{ paddingBlock: "4px" }}
        className="pointer-events-auto relative z-10 flex w-full min-w-0 items-center justify-between gap-1.5 overflow-visible"
      >
        {/* Left: Flexible Workspace Picker (single-line ellipsis, never pushes right buttons off-screen) */}
        <button
          ref={workspaceTriggerRef}
          type="button"
          data-testid="mobile-workspace-picker"
          onClick={() => toggleMenu("workspace")}
          aria-expanded={openMenu === "workspace"}
          aria-label={translations["workspace.switchAria"]}
          style={{ flex: "1 1 auto", minWidth: 0 }}
          className="mobile-touch-target inline-flex min-h-[44px] min-w-0 flex-1 items-center gap-1 rounded-2xl border border-slate-600/85 bg-slate-900/94 px-2 text-xs font-semibold text-slate-100 shadow-lg backdrop-blur-md active:bg-slate-800"
        >
          <Globe2 className="h-4 w-4 shrink-0 text-sky-400" />
          <span className="min-w-0 flex-1 truncate text-left">
            {activeWorkspaceName}
          </span>
          {isReadOnly && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
              <Eye className="h-3 w-3" />
              <span>{translations["mobile.readOnlyShort"]}</span>
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
              openMenu === "workspace" ? "rotate-180" : ""
            }`}
          />
        </button>

        {/* Right: Streamlined Essential 44x44 Touch Controls with 6px spacing */}
        <div className="flex shrink-0 items-center gap-[6px] overflow-visible">
          <button
            type="button"
            onClick={() => {
              setOpenMenu("none");
              onOpenSearchModal();
            }}
            aria-label={translations["search.button"]}
            className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-600/85 bg-slate-900/94 text-sky-300 shadow-lg backdrop-blur-md active:bg-slate-800"
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            data-testid="mobile-nearby-radar-button"
            onClick={() => {
              setOpenMenu("none");
              facade.toggleNearbyPanel();
            }}
            aria-label={translations["nearby.title"]}
            title={translations["nearby.title"]}
            className={`mobile-touch-target relative inline-flex h-11 w-11 items-center justify-center rounded-2xl border shadow-lg backdrop-blur-md active:bg-slate-800 ${
              nearby.isOpen || nearby.results.length > 0
                ? "border-sky-400/65 bg-sky-500/25 text-sky-100"
                : "border-slate-600/85 bg-slate-900/94 text-cyan-300"
            }`}
          >
            <Radar className="h-4 w-4" />
            {nearby.results.length > 0 && (
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-400" />
            )}
          </button>

          <button
            ref={layersTriggerRef}
            type="button"
            onClick={() => toggleMenu("layers")}
            aria-expanded={openMenu === "layers"}
            aria-label={translations["mobile.mapControlsAria"]}
            className={`mobile-touch-target relative inline-flex h-11 w-11 items-center justify-center rounded-2xl border shadow-lg backdrop-blur-md active:bg-slate-800 ${
              openMenu === "layers" ||
              basemapMode !== "dark" ||
              deckLens !== "none" ||
              activeOsintCount > 0
                ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-200"
                : "border-slate-600/85 bg-slate-900/94 text-slate-200"
            }`}
          >
            <Layers className="h-4 w-4" />
            {activeOsintCount > 0 && (
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-400" />
            )}
          </button>

          {!isReadOnly && (
            <button
              type="button"
              onClick={() => {
                setOpenMenu("none");
                onOpenQuickCheckIn();
              }}
              aria-label={translations["quickAdd.modalTitle"]}
              className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-400/55 bg-emerald-500/22 text-emerald-200 shadow-lg backdrop-blur-md active:bg-emerald-500/30"
            >
              <Plus className="h-5 w-5" />
            </button>
          )}

          <button
            ref={moreTriggerRef}
            type="button"
            onClick={() => toggleMenu("more")}
            aria-expanded={openMenu === "more"}
            aria-label={translations["mobile.moreToolsAria"]}
            className={`mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-2xl border shadow-lg backdrop-blur-md active:bg-slate-800 ${
              openMenu === "more"
                ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
                : "border-slate-600/85 bg-slate-900/94 text-slate-200"
            }`}
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Workspace Popover (z-50) */}
      <PortalPopover
        isOpen={openMenu === "workspace"}
        anchorRef={workspaceTriggerRef}
        onClose={() => {
          setOpenMenu("none");
          setRenamingWorkspaceId(null);
        }}
        placement="bottom"
        offsetY={8}
        role="menu"
        ariaLabel={translations["workspace.switchAria"]}
        className="w-[min(21rem,calc(100vw-1.5rem))] space-y-2 rounded-2xl border border-slate-700/90 bg-slate-900/98 p-2.5 text-xs shadow-2xl backdrop-blur-xl"
      >
        <div className="max-h-[42dvh] space-y-1 overflow-y-auto">
          {workspaces.map((ws) => {
            const isSelected = ws.id === activeWorkspaceId;
            const isRenaming = renamingWorkspaceId === ws.id;
            return (
              <div
                key={ws.id}
                className={`rounded-xl transition ${
                  isSelected
                    ? "bg-sky-500/20 ring-1 ring-sky-400/40"
                    : "hover:bg-slate-800/80"
                }`}
              >
                {isRenaming ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = renameDraft.trim();
                      if (!clean) return;
                      void facade
                        .renameWorkspace(ws.id, {
                          "zh-TW": clean,
                          en: clean,
                        })
                        .then(() => {
                          setRenamingWorkspaceId(null);
                          setRenameDraft("");
                        });
                    }}
                    className="flex items-center gap-1.5 p-1.5"
                  >
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      placeholder={translations["workspace.renamePlaceholder"]}
                      className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 text-xs text-white focus:border-sky-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label={translations["bookmarks.renameSave"]}
                      className="mobile-touch-target inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/25 text-emerald-200"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu("none");
                        void facade.switchWorkspace(ws.id);
                      }}
                      className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2 text-left text-slate-100"
                    >
                      <span className="truncate font-medium">
                        {ws.name[locale]}
                      </span>
                      <span className="shrink-0 rounded-md bg-slate-950/75 px-1.5 py-0.5 text-[10px] text-slate-400">
                        {ws.themeType === "analytics"
                          ? translations["workspace.themeAnalytics"]
                          : ws.themeType === "travel"
                            ? translations["workspace.themeTravel"]
                            : translations["workspace.themeCustom"]}
                      </span>
                    </button>
                    {!isReadOnly && storageAdapterName === "indexeddb" && (
                      <button
                        type="button"
                        title={translations["workspace.renameTooltip"]}
                        aria-label={translations["workspace.renameTooltip"]}
                        onClick={() => {
                          setRenamingWorkspaceId(ws.id);
                          setRenameDraft(ws.name[locale]);
                        }}
                        className="mobile-touch-target inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-sky-200"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {!isReadOnly && (
          <div className="space-y-2 border-t border-slate-800 pt-2">
            {/* Quick Create Workspace form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = newWorkspaceName.trim();
                if (!clean) return;
                void facade
                  .createWorkspace({
                    name: { "zh-TW": clean, en: clean },
                    description: {
                      "zh-TW": "個人自訂工作區",
                      en: "Personal custom workspace",
                    },
                    themeType: "travel",
                    defaultVisualMode: "both",
                    metricFields: [],
                    dimensionFields: ["countryCode", "category", "status"],
                    isShareable: false,
                  })
                  .then(() => {
                    setNewWorkspaceName("");
                    setOpenMenu("none");
                  });
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={newWorkspaceName}
                onChange={(e) => setNewWorkspaceName(e.target.value)}
                placeholder={translations["workspace.createPlaceholder"]}
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={newWorkspaceName.trim().length === 0}
                className="mobile-touch-target inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-3 font-semibold text-emerald-100 disabled:opacity-45"
              >
                <Plus className="h-4 w-4" />
                <span>{translations["workspace.createButton"]}</span>
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                setOpenMenu("none");
                onOpenImportModal();
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-2 font-semibold text-sky-200 transition active:bg-sky-500/25"
            >
              <Upload className="h-4 w-4" />
              <span>{translations["workspace.importButton"]}</span>
            </button>
          </div>
        )}
      </PortalPopover>

      {/* Map Layers, Projection, Basemap, Lens & OSINT Popover (z-50) */}
      <PortalPopover
        isOpen={openMenu === "layers"}
        anchorRef={layersTriggerRef}
        onClose={() => setOpenMenu("none")}
        placement="bottom"
        offsetY={8}
        role="dialog"
        ariaLabel={translations["mobile.mapControlsAria"]}
        className="w-[min(20.5rem,calc(100vw-1.5rem))] max-h-[70dvh] space-y-2.5 overflow-y-auto rounded-2xl border border-slate-700/90 bg-slate-900/98 p-3 text-xs shadow-2xl backdrop-blur-xl"
      >
        {/* Daily Layers (Always visible for everyday navigation & exploration) */}
        <div data-testid="mobile-daily-layers-section" className="space-y-2">
          <p className="px-0.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            {translations["mobile.layersDailySection"]}
          </p>

          {/* 2D / 3D Projection */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => facade.setProjection("mercator")}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl font-medium ${
                projection === "mercator"
                  ? "bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/50"
                  : "bg-slate-950/70 text-slate-300"
              }`}
            >
              <MapIcon className="h-4 w-4" />
              <span>{translations["map.projection2d"]}</span>
            </button>
            <button
              type="button"
              onClick={() => facade.setProjection("globe")}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl font-medium ${
                projection === "globe"
                  ? "bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/50"
                  : "bg-slate-950/70 text-slate-300"
              }`}
            >
              <Globe className="h-4 w-4" />
              <span>{translations["map.projection3d"]}</span>
            </button>
          </div>

          {/* Basemap Modes */}
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { mode: "dark" as BasemapMode, label: translations["basemap.dark"], icon: MapIcon },
                { mode: "satellite" as BasemapMode, label: translations["basemap.satellite"], icon: Satellite },
                { mode: "hybrid" as BasemapMode, label: translations["basemap.hybrid"], icon: Layers },
              ] as const
            ).map(({ mode, label, icon: Icon }) => (
              <button
                key={mode}
                type="button"
                onClick={() => facade.setBasemapMode(mode)}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-[11px] font-medium ${
                  basemapMode === mode
                    ? "bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/50"
                    : "bg-slate-950/70 text-slate-300"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          {/* Everyday Street POIs, 3D Buildings & Country Choropleth */}
          <div className="space-y-1.5">
            <button
              type="button"
              data-testid="mobile-toggle-native-pois"
              aria-pressed={nativePoisEnabled}
              onClick={() => facade.toggleNativePois()}
              className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                nativePoisEnabled
                  ? "bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/45"
                  : "bg-slate-950/70 text-slate-300"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Store className="h-4 w-4 text-amber-300" />
                {translations["basemap.nativePois"]}
              </span>
              <span
                className={`h-2.5 w-2.5 rounded-full ${nativePoisEnabled ? "bg-amber-400" : "bg-slate-600"}`}
              />
            </button>

            <button
              type="button"
              onClick={() => facade.toggleBuildings3D()}
              className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                buildings3DEnabled
                  ? "bg-indigo-500/20 text-indigo-100 ring-1 ring-indigo-400/45"
                  : "bg-slate-950/70 text-slate-300"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Building2 className="h-4 w-4 text-indigo-300" />
                {translations["basemap.buildings3d"]}
              </span>
              <span
                className={`h-2.5 w-2.5 rounded-full ${buildings3DEnabled ? "bg-indigo-400" : "bg-slate-600"}`}
              />
            </button>

            <button
              type="button"
              onClick={() => {
                facade.setDeckLens("none");
                facade.setVisualMode(visualMode === "choropleth" ? "both" : "choropleth");
              }}
              className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                deckLens === "none" && visualMode === "choropleth"
                  ? "bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400/50"
                  : "bg-slate-950/70 text-slate-300"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Globe2 className="h-4 w-4 text-emerald-300" />
                {translations["lens.choropleth"]}
              </span>
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  deckLens === "none" && visualMode === "choropleth"
                    ? "bg-emerald-400"
                    : "bg-slate-600"
                }`}
              />
            </button>
          </div>
        </div>

        {/* Collapsible Advanced Exploration Layers (Default Collapsed) */}
        <div className="border-t border-slate-800 pt-2">
          <button
            type="button"
            data-testid="mobile-advanced-layers-toggle"
            aria-expanded={advancedLayersOpen}
            onClick={() => setAdvancedLayersOpen((prev) => !prev)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-slate-950/60 px-3 font-semibold text-slate-200 transition active:bg-slate-800"
          >
            <span className="inline-flex items-center gap-2">
              <Layers className="h-4 w-4 text-cyan-300" />
              <span>{translations["mobile.layersAdvancedToggle"]}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              {advancedActiveCount > 0 && (
                <span
                  data-testid="mobile-advanced-layers-badge"
                  className="rounded-full border border-cyan-400/45 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-semibold text-cyan-200"
                >
                  {facade.t("mobile.layersAdvancedActiveBadge", {
                    count: advancedActiveCount,
                  })}
                </span>
              )}
              <ChevronDown
                className={`h-4 w-4 text-slate-400 transition-transform ${
                  advancedLayersOpen ? "rotate-180" : ""
                }`}
              />
            </span>
          </button>

          {advancedLayersOpen && (
            <div
              data-testid="mobile-advanced-layers-content"
              className="mt-2 space-y-2"
            >
              {/* deck.gl 3D Lenses */}
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { lens: "hexagon3d" as DeckLensMode, label: translations["lens.hexagon3d"] },
                    { lens: "heatmap" as DeckLensMode, label: translations["lens.heatmap"] },
                    { lens: "arc" as DeckLensMode, label: translations["lens.arc"] },
                  ] as const
                ).map(({ lens, label }) => (
                  <button
                    key={lens}
                    type="button"
                    onClick={() =>
                      facade.setDeckLens(deckLens === lens ? "none" : lens)
                    }
                    className={`flex min-h-[44px] items-center justify-center rounded-xl px-2 text-center text-[11px] font-medium ${
                      deckLens === lens
                        ? "bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/50"
                        : "bg-slate-950/70 text-slate-300"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Wayback, OSINT, Webcams & Story Mode */}
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu("none");
                    void facade.toggleWayback();
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                    wayback.enabled
                      ? "bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/45"
                      : "bg-slate-950/70 text-slate-300"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <History className="h-4 w-4 text-amber-300" />
                    {translations["wayback.button"]}
                  </span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${wayback.enabled ? "bg-amber-400" : "bg-slate-600"}`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void facade.toggleOsintLayer(
                      "earthquakes",
                      !osint.layers.earthquakes.enabled,
                    );
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                    osint.layers.earthquakes.enabled
                      ? "bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/45"
                      : "bg-slate-950/70 text-slate-300"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Radio className="h-4 w-4 text-amber-400" />
                    {translations["osint.layerEarthquakes"]}
                  </span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${osint.layers.earthquakes.enabled ? "bg-amber-400" : "bg-slate-600"}`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void facade.toggleOsintLayer(
                      "submarine_cables",
                      !osint.layers.submarine_cables.enabled,
                    );
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                    osint.layers.submarine_cables.enabled
                      ? "bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400/45"
                      : "bg-slate-950/70 text-slate-300"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Cable className="h-4 w-4 text-cyan-400" />
                    {translations["osint.layerCables"]}
                  </span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${osint.layers.submarine_cables.enabled ? "bg-cyan-400" : "bg-slate-600"}`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void facade.toggleOsintLayer(
                      "live_flights",
                      !osint.layers.live_flights.enabled,
                    );
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                    osint.layers.live_flights.enabled
                      ? "bg-sky-500/20 text-sky-100 ring-1 ring-sky-400/45"
                      : "bg-slate-950/70 text-slate-300"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Plane className="h-4 w-4 text-sky-400" />
                    {translations["osint.layerFlights"]}
                  </span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${osint.layers.live_flights.enabled ? "bg-sky-400" : "bg-slate-600"}`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void facade.toggleOsintLayer(
                      "solar_terminator",
                      !osint.layers.solar_terminator.enabled,
                    );
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                    osint.layers.solar_terminator.enabled
                      ? "bg-indigo-500/20 text-indigo-100 ring-1 ring-indigo-400/45"
                      : "bg-slate-950/70 text-slate-300"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <SunMedium className="h-4 w-4 text-indigo-300" />
                    {translations["osint.layerSolar"]}
                  </span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${osint.layers.solar_terminator.enabled ? "bg-indigo-400" : "bg-slate-600"}`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    facade.setWebcamsLayerEnabled(!webcams.enabled);
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-medium ${
                    webcams.enabled
                      ? "bg-rose-500/20 text-rose-100 ring-1 ring-rose-400/45"
                      : "bg-slate-950/70 text-slate-300"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Video className="h-4 w-4 text-rose-300" />
                    {translations["webcam.layerTitle"]}
                  </span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${webcams.enabled ? "bg-rose-400" : "bg-slate-600"}`}
                  />
                </button>

                <button
                  type="button"
                  disabled={places.length < 2}
                  onClick={() => {
                    setOpenMenu("none");
                    facade.enterStoryMode();
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 font-semibold ${
                    places.length >= 2
                      ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/45"
                      : "bg-slate-950/50 text-slate-500 opacity-60"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Film className="h-4 w-4 text-amber-300" />
                    {translations["story.enterButton"]}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </PortalPopover>

      {/* More Tools Popover (Language, World Reset, Intel, Share) (z-50) */}
      <PortalPopover
        isOpen={openMenu === "more"}
        anchorRef={moreTriggerRef}
        onClose={() => setOpenMenu("none")}
        placement="bottom"
        offsetY={8}
        role="menu"
        ariaLabel={translations["mobile.moreToolsAria"]}
        className="w-56 space-y-1.5 rounded-2xl border border-slate-700/90 bg-slate-900/98 p-2.5 text-xs shadow-2xl backdrop-blur-xl"
      >
        <button
          type="button"
          data-testid="mobile-feature-guide-button"
          onClick={() => {
            setOpenMenu("none");
            onOpenFeatureGuide();
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 font-semibold text-sky-100 active:bg-sky-500/25"
        >
          <BookOpen className="h-4 w-4 text-sky-300" />
          <span>{translations["guide.mobileMenuLabel"]}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenMenu("none");
            facade.setTripPlannerOpen(true);
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-xl bg-slate-950/70 px-3 font-medium text-emerald-200 active:bg-slate-800"
        >
          <Route className="h-4 w-4 text-emerald-400" />
          <span>{translations["trip.title"]}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenMenu("none");
            facade.setSpatialToolMode("distance_ruler");
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-xl bg-slate-950/70 px-3 font-medium text-amber-200 active:bg-slate-800"
        >
          <Ruler className="h-4 w-4 text-amber-400" />
          <span>{translations["spatial.rulerButton"]}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenMenu("none");
            facade.focusCountry("WORLD");
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-xl bg-slate-950/70 px-3 font-medium text-slate-200 active:bg-slate-800"
        >
          <Globe2 className="h-4 w-4 text-sky-400" />
          <span>{translations["hub.world"]}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenMenu("none");
            facade.setRightDrawerTab("intel");
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-xl bg-slate-950/70 px-3 font-medium text-slate-200 active:bg-slate-800"
        >
          <Newspaper className="h-4 w-4 text-sky-400" />
          <span>{translations["intel.toggleButton"]}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenMenu("none");
            facade.setRightDrawerTab("analytics");
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-xl bg-slate-950/70 px-3 font-medium text-slate-200 active:bg-slate-800"
        >
          <BarChart3 className="h-4 w-4 text-cyan-400" />
          <span>{translations["analytics.toggleButton"]}</span>
        </button>

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/80 p-1">
          <button
            type="button"
            onClick={() => facade.setLocale("zh-TW")}
            className={`flex min-h-[44px] items-center justify-center gap-1 rounded-lg font-semibold ${
              locale === "zh-TW"
                ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/40"
                : "text-slate-400"
            }`}
          >
            <Languages className="h-3.5 w-3.5" />
            <span>{translations["locale.shortZhTw"]}</span>
          </button>
          <button
            type="button"
            onClick={() => facade.setLocale("en")}
            className={`flex min-h-[44px] items-center justify-center gap-1 rounded-lg font-semibold ${
              locale === "en"
                ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/40"
                : "text-slate-400"
            }`}
          >
            <Languages className="h-3.5 w-3.5" />
            <span>{translations["locale.shortEn"]}</span>
          </button>
        </div>

        {!isReadOnly && (
          <div className="space-y-1.5 border-t border-slate-800 pt-1.5">
            <button
              type="button"
              onClick={() => {
                void facade.exportFullBackupJson().then((res) => {
                  setBackupNotice(
                    facade.t("backup.exportSuccess", {
                      fileName: res.fileName,
                    }),
                  );
                });
              }}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 font-semibold text-emerald-200 active:bg-emerald-500/25"
            >
              <Download className="h-4 w-4" />
              <span>{translations["backup.exportJsonButton"]}</span>
            </button>

            <button
              type="button"
              onClick={() => backupFileInputRef.current?.click()}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/75 px-3 font-medium text-slate-200 active:bg-slate-800"
            >
              <Upload className="h-4 w-4 text-sky-400" />
              <span>{translations["backup.importJsonButton"]}</span>
            </button>

            <input
              ref={backupFileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setBackupImportError(null);
                void file
                  .text()
                  .then((text) =>
                    facade.previewFullBackupImport(text).then((preview) => {
                      setOpenMenu("none");
                      setPendingBackup({ rawJsonText: text, preview });
                    }),
                  )
                  .catch((error) => {
                    setBackupNotice(
                      error instanceof Error
                        ? error.message
                        : translations["backup.invalidFileError"],
                    );
                  });
              }}
            />

            {backupNotice && (
              <p className="rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11px] text-emerald-200">
                {backupNotice}
              </p>
            )}

            <button
              type="button"
              onClick={() => {
                setOpenMenu("none");
                onOpenShareModal();
              }}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 font-semibold text-sky-200 active:bg-sky-500/25"
            >
              <Share2 className="h-4 w-4" />
              <span>{translations["share.button"]}</span>
            </button>
          </div>
        )}
      </PortalPopover>

      {backupNotice && openMenu === "none" && (
        <div
          data-testid="mobile-backup-toast"
          className={`pointer-events-auto mx-auto mt-2 flex max-w-sm items-center justify-between gap-2 rounded-xl border border-emerald-400/40 bg-slate-900/95 px-3 py-2 text-[11px] text-emerald-200 shadow-xl backdrop-blur-md ${UI_Z_INDEX.TOOLTIPS_AND_TOASTS}`}
        >
          <span className="leading-snug">{backupNotice}</span>
          <button
            type="button"
            onClick={() => setBackupNotice(null)}
            aria-label={translations["editor.closeAria"]}
            className="shrink-0 rounded-lg p-1 text-emerald-300/80 hover:bg-emerald-500/15 hover:text-emerald-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <BackupImportConfirmModal
        isOpen={pendingBackup !== null}
        preview={pendingBackup?.preview ?? null}
        isImporting={isImportingBackup}
        errorMessage={backupImportError}
        onConfirm={(mode) => void handleConfirmBackupImport(mode)}
        onClose={() => {
          if (!isImportingBackup) {
            setPendingBackup(null);
            setBackupImportError(null);
          }
        }}
      />
    </header>
  );
}
