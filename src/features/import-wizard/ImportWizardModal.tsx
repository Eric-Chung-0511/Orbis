import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  FileSpreadsheet,
  Loader2,
  MapPin,
  Route,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type {
  CreatePlaceInput,
  ImportColumnMapping,
  ImportMergeMode,
  MultiFormatImportPreview,
  TakeoutGeocodeProgress,
  WorkspaceThemeType,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface ImportWizardModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

export function ImportWizardModal({
  isOpen,
  onClose,
}: ImportWizardModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);
  const facade = useWorldMapFacade();
  const { translations, isSaving } = useWorldMapSnapshot();

  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState("");
  const [fileContent, setFileContent] = useState("");
  const [mapping, setMapping] = useState<ImportColumnMapping>({});
  const [preview, setPreview] = useState<MultiFormatImportPreview | null>(null);
  const [deduplicatePlaces, setDeduplicatePlaces] = useState(true);
  const [includeTrackEndpoints, setIncludeTrackEndpoints] = useState(true);

  const [extraResolvedPlaces, setExtraResolvedPlaces] = useState<
    readonly CreatePlaceInput[]
  >([]);
  const [isGeocoding, setIsGeocoding] = useState(false);
  const [geocodeProgress, setGeocodeProgress] =
    useState<TakeoutGeocodeProgress | null>(null);

  const [targetMode, setTargetMode] = useState<
    "new_workspace" | "append_current" | "replace_current"
  >("append_current");
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceTheme, setWorkspaceTheme] =
    useState<WorkspaceThemeType>("travel");
  const [localError, setLocalError] = useState<string | null>(null);

  const resetAndClose = useCallback(() => {
    geocodeAbortRef.current?.abort();
    geocodeAbortRef.current = null;
    setFileName("");
    setFileContent("");
    setMapping({});
    setPreview(null);
    setExtraResolvedPlaces([]);
    setIsGeocoding(false);
    setGeocodeProgress(null);
    setWorkspaceName("");
    setLocalError(null);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSaving && !isGeocoding) {
        event.preventDefault();
        resetAndClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isSaving, isGeocoding, resetAndClose]);

  if (!isOpen || typeof document === "undefined") {
    return null;
  }

  const refreshPreview = (
    nextFileName: string,
    nextContent: string,
    nextMapping: ImportColumnMapping,
    nextDedupe: boolean,
    nextEndpoints: boolean,
  ) => {
    const result = facade.previewMultiFormatFile(nextFileName, nextContent, {
      mapping: nextMapping,
      deduplicatePlaces: nextDedupe,
      includeTrackEndpointsAsPlaces: nextEndpoints,
    });
    setPreview(result);
    return result;
  };

  const loadFile = async (file: File) => {
    geocodeAbortRef.current?.abort();
    geocodeAbortRef.current = null;
    setLocalError(null);
    setExtraResolvedPlaces([]);
    setIsGeocoding(false);
    setGeocodeProgress(null);

    const text = await file.text();
    const result = refreshPreview(
      file.name,
      text,
      {},
      deduplicatePlaces,
      includeTrackEndpoints,
    );
    setFileName(file.name);
    setFileContent(text);
    setMapping(result.mapping);

    if (
      result.kind === "google_takeout_json" ||
      result.kind === "google_takeout_csv" ||
      result.kind === "gpx" ||
      result.kind === "kml"
    ) {
      setWorkspaceTheme("travel");
    } else {
      setWorkspaceTheme("analytics");
    }

    if (!workspaceName.trim()) {
      setWorkspaceName(
        file.name.replace(/\.(csv|geojson|json|gpx|kml)$/i, ""),
      );
    }
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) {
      await loadFile(dropped);
    }
  };

  const handleMappingChange = (
    key: keyof ImportColumnMapping,
    value: string,
  ) => {
    const nextMapping: ImportColumnMapping = {
      ...mapping,
      [key]: value || undefined,
    };
    setMapping(nextMapping);
    if (fileName && fileContent) {
      refreshPreview(
        fileName,
        fileContent,
        nextMapping,
        deduplicatePlaces,
        includeTrackEndpoints,
      );
    }
  };

  const handleStartTakeoutGeocode = async () => {
    if (!preview || preview.pendingGeocodeItems.length === 0 || isGeocoding) {
      return;
    }
    setLocalError(null);
    const controller = new AbortController();
    geocodeAbortRef.current = controller;
    setIsGeocoding(true);

    try {
      const batch = await facade.resolvePendingTakeoutGeocode(
        preview.pendingGeocodeItems,
        (progress) => setGeocodeProgress(progress),
        controller.signal,
      );
      setExtraResolvedPlaces(batch.resolvedPlaces);
    } catch (error) {
      setLocalError(
        error instanceof Error
          ? error.message
          : translations["editor.validationFailed"],
      );
    } finally {
      setIsGeocoding(false);
      geocodeAbortRef.current = null;
    }
  };

  const handleCancelGeocode = () => {
    geocodeAbortRef.current?.abort();
  };

  const effectivePlaceCount = preview
    ? preview.validPlaces.length +
      (includeTrackEndpoints ? preview.trackEndpointPlaces.length : 0) +
      extraResolvedPlaces.length
    : 0;
  const totalTrackDistanceKm = preview
    ? Number(
        preview.tracks
          .reduce((sum, track) => sum + track.properties.distanceKm, 0)
          .toFixed(1),
      )
    : 0;

  const canCommit =
    Boolean(preview) &&
    (effectivePlaceCount > 0 || (preview?.tracks.length ?? 0) > 0) &&
    !isSaving &&
    !isGeocoding;

  const handleCommit = async () => {
    if (!preview || !canCommit) {
      return;
    }
    setLocalError(null);
    const cleanName =
      workspaceName.trim() ||
      fileName.replace(/\.(csv|geojson|json|gpx|kml)$/i, "");
    const target =
      targetMode === "new_workspace" ? "new_workspace" : "current_workspace";
    const mergeMode: ImportMergeMode =
      targetMode === "replace_current" ? "replace" : "append";

    try {
      await facade.importMultiFormatFile(fileName, fileContent, {
        mapping,
        target,
        mergeMode,
        newWorkspaceName: { "zh-TW": cleanName, en: cleanName },
        newWorkspaceTheme: workspaceTheme,
        extraResolvedPlaces,
        includeTrackEndpointsAsPlaces: includeTrackEndpoints,
        deduplicatePlaces,
      });
      resetAndClose();
    } catch (error) {
      setLocalError(
        error instanceof Error
          ? error.message
          : translations["editor.validationFailed"],
      );
    }
  };

  const renderFormatBadge = (activePreview: MultiFormatImportPreview) => {
    switch (activePreview.kind) {
      case "google_takeout_json":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200">
            <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
            {translations["import.badgeTakeoutJson"]}
          </span>
        );
      case "google_takeout_csv":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-200">
            <Sparkles className="h-3.5 w-3.5 text-sky-300" />
            {translations["import.badgeTakeoutCsv"]}
          </span>
        );
      case "gpx":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/45 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200">
            <Route className="h-3.5 w-3.5 text-cyan-300" />
            {facade.t("import.badgeGpx", {
              tracks: activePreview.tracks.length,
              waypoints: activePreview.validPlaces.length,
            })}
          </span>
        );
      case "kml":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/45 bg-violet-500/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200">
            <Route className="h-3.5 w-3.5 text-violet-300" />
            {facade.t("import.badgeKml", {
              tracks: activePreview.tracks.length,
              waypoints: activePreview.validPlaces.length,
            })}
          </span>
        );
      case "geojson":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200">
            {translations["import.badgeGeoJson"]}
          </span>
        );
      case "csv":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200">
            {translations["import.badgeCsv"]}
          </span>
        );
    }
  };

  return createPortal(
    <div
      className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm`}
      role="dialog"
      aria-modal="true"
      aria-label={translations["import.modalTitle"]}
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">
              {translations["import.modalTitle"]}
            </h2>
          </div>
          <button
            type="button"
            disabled={isSaving || isGeocoding}
            onClick={resetAndClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
            aria-label={translations["editor.closeAria"]}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.geojson,.csv,.gpx,.kml"
            className="hidden"
            onChange={(event) => {
              const selected = event.target.files?.[0];
              if (selected) {
                void loadFile(selected);
              }
            }}
          />

          {!preview ? (
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(event) => void handleDrop(event)}
              className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition ${
                isDragging
                  ? "border-cyan-400 bg-cyan-500/10"
                  : "border-slate-700 bg-slate-950/60 hover:border-slate-600"
              }`}
            >
              <Upload className="h-9 w-9 text-cyan-400" />
              <p className="mt-3 text-sm font-semibold text-slate-100">
                {translations["import.dropzoneTitle"]}
              </p>
              <p className="mt-1 max-w-lg text-xs text-slate-400">
                {translations["import.dropzoneHint"]}
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-1.5 font-mono text-[10px] text-slate-300">
                <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-200">
                  Google Takeout .json / .csv
                </span>
                <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-cyan-200">
                  .gpx
                </span>
                <span className="rounded-md border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-violet-200">
                  .kml
                </span>
                <span className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5">
                  .geojson / .csv
                </span>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 rounded-xl border border-cyan-400/40 bg-cyan-500/20 px-4 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/30"
              >
                {translations["import.chooseFile"]}
              </button>
            </div>
          ) : (
            <>
              {/* Format Detection Badge + File Summary */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/75 p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {renderFormatBadge(preview)}
                  <button
                    type="button"
                    disabled={isGeocoding}
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  >
                    {translations["import.changeFile"]}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="font-medium text-slate-200">
                    {facade.t("import.fileLoaded", {
                      fileName,
                      rows: preview.totalRows,
                    })}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-medium text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {facade.t("import.summaryValid", {
                        count: effectivePlaceCount,
                      })}
                    </span>
                    {preview.tracks.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/15 px-2.5 py-0.5 font-medium text-cyan-200">
                        <Route className="h-3.5 w-3.5" />
                        {facade.t("import.tracksSummary", {
                          count: preview.tracks.length,
                          km: totalTrackDistanceKm,
                        })}
                      </span>
                    )}
                    {preview.rowErrors.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 font-medium text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {facade.t("import.summaryErrors", {
                          count: preview.rowErrors.length,
                        })}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Google Takeout CSV Pending Geocoding Assistant */}
              {preview.kind === "google_takeout_csv" && (
                <div className="space-y-2.5 rounded-xl border border-sky-500/35 bg-sky-500/10 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 font-medium text-emerald-200">
                        <MapPin className="h-3 w-3" />
                        {facade.t("import.takeoutLocatedCount", {
                          count:
                            preview.validPlaces.length +
                            extraResolvedPlaces.length,
                        })}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 font-medium text-amber-200">
                        <Compass className="h-3 w-3" />
                        {facade.t("import.takeoutPendingCount", {
                          count: Math.max(
                            0,
                            preview.pendingGeocodeItems.length -
                              extraResolvedPlaces.length,
                          ),
                        })}
                      </span>
                    </div>

                    {preview.pendingGeocodeItems.length > 0 && (
                      <div className="flex items-center gap-2">
                        {!isGeocoding ? (
                          <button
                            type="button"
                            onClick={() => void handleStartTakeoutGeocode()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/25 px-3 py-1.5 text-[11px] font-semibold text-sky-100 transition hover:bg-sky-500/35"
                          >
                            <Compass className="h-3.5 w-3.5" />
                            {translations["import.takeoutStartGeocode"]}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleCancelGeocode}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/50 bg-rose-500/25 px-3 py-1.5 text-[11px] font-semibold text-rose-100 transition hover:bg-rose-500/35"
                          >
                            <X className="h-3.5 w-3.5" />
                            {translations["import.takeoutCancelGeocode"]}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {preview.pendingGeocodeItems.length > 0 && (
                    <p className="text-[11px] text-sky-200/80">
                      {translations["import.takeoutGeocodeHint"]}
                    </p>
                  )}

                  {geocodeProgress && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-sky-100">
                        <span className="inline-flex items-center gap-1.5 truncate">
                          {isGeocoding && (
                            <Loader2 className="h-3 w-3 animate-spin text-sky-300" />
                          )}
                          {facade.t("import.takeoutGeocodeProgress", {
                            completed: geocodeProgress.completed,
                            total: geocodeProgress.total,
                            title: geocodeProgress.currentTitle || "—",
                            resolved: geocodeProgress.resolvedCount,
                          })}
                        </span>
                        <span className="font-mono">
                          {geocodeProgress.total > 0
                            ? Math.round(
                                (geocodeProgress.completed /
                                  geocodeProgress.total) *
                                  100,
                              )
                            : 0}
                          %
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/90">
                        <div
                          className="h-full rounded-full bg-sky-400 transition-all"
                          style={{
                            width: `${
                              geocodeProgress.total > 0
                                ? Math.round(
                                    (geocodeProgress.completed /
                                      geocodeProgress.total) *
                                      100,
                                  )
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Deduplication & GPX/KML Track Endpoints Options */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
                <label className="flex cursor-pointer items-center gap-2 text-slate-200">
                  <input
                    type="checkbox"
                    checked={deduplicatePlaces}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setDeduplicatePlaces(next);
                      refreshPreview(
                        fileName,
                        fileContent,
                        mapping,
                        next,
                        includeTrackEndpoints,
                      );
                    }}
                    className="h-3.5 w-3.5 rounded accent-cyan-400"
                  />
                  <span>{translations["import.deduplicateLabel"]}</span>
                  {deduplicatePlaces && preview.duplicateCount > 0 && (
                    <span className="ml-auto rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                      {facade.t("import.deduplicateHint", {
                        count: preview.duplicateCount,
                      })}
                    </span>
                  )}
                </label>

                {preview.tracks.length > 0 && (
                  <label className="flex cursor-pointer items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={includeTrackEndpoints}
                      onChange={(event) => {
                        const next = event.target.checked;
                        setIncludeTrackEndpoints(next);
                        refreshPreview(
                          fileName,
                          fileContent,
                          mapping,
                          deduplicatePlaces,
                          next,
                        );
                      }}
                      className="h-3.5 w-3.5 rounded accent-cyan-400"
                    />
                    <span>{translations["import.trackEndpointsLabel"]}</span>
                  </label>
                )}
              </div>

              {localError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {localError}
                </div>
              )}

              {/* Destination & New Workspace Options */}
              <div className="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    {translations["import.targetModeLabel"]}
                  </label>
                  <select
                    value={targetMode}
                    onChange={(event) =>
                      setTargetMode(
                        event.target.value as
                          | "new_workspace"
                          | "append_current"
                          | "replace_current",
                      )
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
                  >
                    <option value="append_current">
                      {translations["import.targetAppendCurrent"]}
                    </option>
                    <option value="new_workspace">
                      {translations["import.targetNewWorkspace"]}
                    </option>
                    <option value="replace_current">
                      {translations["import.targetReplaceCurrent"]}
                    </option>
                  </select>
                </div>

                {targetMode === "new_workspace" && (
                  <>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-300">
                        {translations["import.newWorkspaceThemeLabel"]}
                      </label>
                      <select
                        value={workspaceTheme}
                        onChange={(event) =>
                          setWorkspaceTheme(
                            event.target.value as WorkspaceThemeType,
                          )
                        }
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
                      >
                        <option value="travel">
                          {translations["workspace.themeTravel"]}
                        </option>
                        <option value="analytics">
                          {translations["workspace.themeAnalytics"]}
                        </option>
                        <option value="custom">
                          {translations["workspace.themeCustom"]}
                        </option>
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-300">
                        {translations["import.newWorkspaceNameLabel"]}
                      </label>
                      <input
                        type="text"
                        value={workspaceName}
                        onChange={(event) =>
                          setWorkspaceName(event.target.value)
                        }
                        placeholder={
                          translations["import.newWorkspaceNamePlaceholder"]
                        }
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Standard CSV Column Mapping */}
              {preview.kind === "csv" && preview.headers.length > 0 && (
                <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <h3 className="text-xs font-semibold text-slate-200">
                    {translations["import.mappingTitle"]}
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {(
                      [
                        ["longitude", translations["import.mapLongitude"]],
                        ["latitude", translations["import.mapLatitude"]],
                        ["title", translations["import.mapTitle"]],
                        ["countryCode", translations["import.mapCountry"]],
                        ["city", translations["import.mapCity"]],
                        ["stateOrRegion", translations["import.mapState"]],
                      ] as const
                    ).map(([fieldKey, label]) => (
                      <div key={fieldKey}>
                        <label className="mb-1 block text-[11px] text-slate-400">
                          {label}
                        </label>
                        <select
                          value={(mapping[fieldKey] as string | undefined) ?? ""}
                          onChange={(event) =>
                            handleMappingChange(fieldKey, event.target.value)
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
                        >
                          <option value="">
                            {translations["import.mapNone"]}
                          </option>
                          {preview.headers.map((header) => (
                            <option key={header} value={header}>
                              {header}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 5-Row Preview Table */}
              {preview.previewRows.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-200">
                    {translations["import.previewTitle"]}
                  </h3>
                  <div className="overflow-x-auto rounded-xl border border-slate-800">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-950 text-slate-400">
                        <tr>
                          {preview.headers.slice(0, 7).map((header) => (
                            <th
                              key={header}
                              className="border-b border-slate-800 px-2.5 py-2 font-mono font-medium"
                            >
                              {header}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80 bg-slate-900/60 text-slate-300">
                        {preview.previewRows.map((row, idx) => (
                          <tr key={idx}>
                            {preview.headers.slice(0, 7).map((header) => (
                              <td
                                key={header}
                                className="max-w-36 truncate px-2.5 py-1.5"
                              >
                                {row[header] ?? ""}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Row Error Report */}
              {preview.rowErrors.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
                  <h3 className="font-semibold text-amber-200">
                    {translations["import.rowErrorTitle"]} (
                    {preview.rowErrors.length})
                  </h3>
                  <ul className="mt-1.5 max-h-28 space-y-1 overflow-y-auto text-[11px] text-amber-200/90">
                    {preview.rowErrors.slice(0, 20).map((err, idx) => (
                      <li key={`${err.rowNumber}-${idx}`} className="font-mono">
                        Row {err.rowNumber}: {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/70 px-5 py-3">
          <button
            type="button"
            disabled={isSaving || isGeocoding}
            onClick={resetAndClose}
            className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          >
            {translations["editor.cancel"]}
          </button>
          <button
            type="button"
            disabled={!canCommit}
            onClick={() => void handleCommit()}
            className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:opacity-40"
          >
            {isSaving
              ? translations["import.importing"]
              : preview && preview.tracks.length > 0
                ? facade.t("import.commitTracksAndPlaces", {
                    places: effectivePlaceCount,
                    tracks: preview.tracks.length,
                  })
                : facade.t("import.commitAction", {
                    count: effectivePlaceCount,
                  })}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
