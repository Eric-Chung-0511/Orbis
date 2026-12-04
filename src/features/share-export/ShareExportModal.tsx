import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  Download,
  FolderOpen,
  HardDriveDownload,
  Lock,
  Share2,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type {
  BackupImportMode,
  BackupMergePreview,
  ReadOnlySnapshotBundle,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";
import { BackupImportConfirmModal } from "./BackupImportConfirmModal.tsx";

interface ShareExportModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

export function ShareExportModal({ isOpen, onClose }: ShareExportModalProps) {
  const facade = useWorldMapFacade();
  const { locale, translations, workspaces, isSaving, isReadOnly } =
    useWorldMapSnapshot();

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [stripMarkdownNotes, setStripMarkdownNotes] = useState(true);
  const [statsAndCoordinatesOnly, setStatsAndCoordinatesOnly] = useState(false);
  const [previewBundle, setPreviewBundle] =
    useState<ReadOnlySnapshotBundle | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [lastFilesMap, setLastFilesMap] = useState<Readonly<
    Record<string, string>
  > | null>(null);
  const [dataFolderPath, setDataFolderPath] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{
    readonly rawJsonText: string;
    readonly preview: BackupMergePreview;
  } | null>(null);
  const [isImportingBackup, setIsImportingBackup] = useState(false);
  const [backupImportError, setBackupImportError] = useState<string | null>(
    null,
  );
  const importBackupInputRef = useRef<HTMLInputElement | null>(null);

  const handleConfirmBackupImport = async (mode: BackupImportMode) => {
    if (!pendingBackup) {
      return;
    }
    setIsImportingBackup(true);
    setBackupImportError(null);
    setLocalError(null);
    try {
      const res = await facade.importFullBackupJson(pendingBackup.rawJsonText, {
        mode,
      });
      setPendingBackup(null);
      setBackupMessage(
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
    } catch (err) {
      setBackupImportError(
        err instanceof Error ? err.message : translations["backup.invalidFileError"],
      );
    } finally {
      setIsImportingBackup(false);
    }
  };

  useEffect(() => {
    if (!isOpen || isReadOnly) {
      return;
    }
    setExportMessage(null);
    setBackupMessage(null);
    setLocalError(null);
    setPendingBackup(null);
    setBackupImportError(null);
    setLastFilesMap(null);
    setSelectedIds(facade.getDefaultShareableWorkspaceIds());
  }, [isOpen, isReadOnly, facade]);

  useEffect(() => {
    if (!isOpen || isReadOnly || selectedIds.length === 0) {
      setPreviewBundle(null);
      return;
    }

    let cancelled = false;
    void facade
      .previewReadOnlySnapshot({
        workspaceIds: selectedIds,
        stripMarkdownNotes,
        statsAndCoordinatesOnly,
      })
      .then((bundle) => {
        if (!cancelled) {
          setPreviewBundle(bundle);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewBundle(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    isReadOnly,
    selectedIds,
    stripMarkdownNotes,
    statsAndCoordinatesOnly,
    facade,
  ]);

  useEffect(() => {
    if (!isOpen || isReadOnly) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSaving) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isReadOnly, isSaving, onClose]);

  if (!isOpen || isReadOnly || typeof document === "undefined") {
    return null;
  }

  const toggleWorkspaceId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleExport = async () => {
    if (selectedIds.length === 0) {
      return;
    }
    setLocalError(null);
    setExportMessage(null);
    try {
      const result = await facade.exportReadOnlySnapshot({
        workspaceIds: selectedIds,
        stripMarkdownNotes,
        statsAndCoordinatesOnly,
      });
      setLastFilesMap(result.filesMap);
      setExportMessage(
        facade.t("share.exportSuccess", {
          path: result.exportedPath ?? "snapshot/",
        }),
      );
    } catch (error) {
      setLocalError(
        error instanceof Error
          ? error.message
          : translations["editor.validationFailed"],
      );
    }
  };

  const handleDownloadBundleJson = () => {
    if (!lastFilesMap) {
      return;
    }
    const blob = new Blob([JSON.stringify(lastFilesMap, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "orbis_readonly_snapshot.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleShowDataFolder = async () => {
    const folder = await facade.getLocalDataDirectoryPath();
    setDataFolderPath(folder ?? "./data");
  };

  const handleFullBackup = async () => {
    setLocalError(null);
    setBackupMessage(null);
    try {
      const backupDir = await facade.exportFullBackup();
      if (backupDir) {
        setBackupMessage(
          facade.t("share.backupSuccess", { path: backupDir }),
        );
      }
    } catch (error) {
      setLocalError(
        error instanceof Error
          ? error.message
          : translations["editor.validationFailed"],
      );
    }
  };

  return createPortal(
    <div
      className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm`}
      role="dialog"
      aria-modal="true"
      aria-label={translations["share.modalTitle"]}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">
              {translations["share.modalTitle"]}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label={translations["editor.closeAria"]}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Workspace selection */}
          <div className="space-y-2">
            <h3 className="font-semibold text-slate-200">
              {translations["share.selectWorkspaces"]}
            </h3>
            <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
              {workspaces.map((ws) => {
                const checked = selectedIds.includes(ws.id);
                return (
                  <label
                    key={ws.id}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 transition ${
                      checked
                        ? "bg-sky-500/15 text-sky-100 ring-1 ring-sky-400/30"
                        : "text-slate-300 hover:bg-slate-800/70"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleWorkspaceId(ws.id)}
                        className="h-4 w-4 rounded accent-sky-400"
                      />
                      <span>
                        <span className="block font-semibold">
                          {ws.name[locale]}
                        </span>
                        <span className="block text-[11px] text-slate-400">
                          {ws.description[locale]}
                        </span>
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        ws.isShareable
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {ws.isShareable
                        ? translations["share.shareableTag"]
                        : translations["share.privateTag"]}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Privacy Sanitization Controls */}
          <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <h3 className="flex items-center gap-1.5 font-semibold text-slate-200">
              <Lock className="h-3.5 w-3.5 text-amber-400" />
              {translations["share.privacySectionTitle"]}
            </h3>

            <label className="flex cursor-pointer items-start gap-2.5 py-1">
              <input
                type="checkbox"
                checked={stripMarkdownNotes || statsAndCoordinatesOnly}
                disabled={statsAndCoordinatesOnly}
                onChange={(event) => setStripMarkdownNotes(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-amber-400"
              />
              <span>
                <span className="block font-medium text-slate-200">
                  {translations["share.stripNotesLabel"]}
                </span>
                <span className="block text-[11px] text-slate-400">
                  {translations["share.stripNotesHint"]}
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 py-1">
              <input
                type="checkbox"
                checked={statsAndCoordinatesOnly}
                onChange={(event) =>
                  setStatsAndCoordinatesOnly(event.target.checked)
                }
                className="mt-0.5 h-4 w-4 rounded accent-amber-400"
              />
              <span>
                <span className="block font-medium text-slate-200">
                  {translations["share.statsOnlyLabel"]}
                </span>
                <span className="block text-[11px] text-slate-400">
                  {translations["share.statsOnlyHint"]}
                </span>
              </span>
            </label>
          </div>

          {/* Security Notice & Count */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-200">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div className="space-y-1">
                <p className="font-medium">
                  {translations["share.securityNotice"]}
                </p>
                {previewBundle && (
                  <p className="font-mono text-[11px] text-emerald-300">
                    {facade.t("share.summaryLine", {
                      workspaces: previewBundle.exportedWorkspaceCount,
                      points: previewBundle.exportedPlaceCount,
                    })}
                  </p>
                )}
              </div>
            </div>
          </div>

          {localError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-rose-200">
              {localError}
            </div>
          )}

          {exportMessage && (
            <div className="space-y-2 rounded-xl border border-sky-500/40 bg-sky-500/10 p-3 text-sky-200">
              <p className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="h-4 w-4 text-sky-400" />
                {exportMessage}
              </p>
              {lastFilesMap && (
                <button
                  type="button"
                  onClick={handleDownloadBundleJson}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/20 px-3 py-1.5 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/30"
                >
                  <Download className="h-3.5 w-3.5" />
                  {translations["share.downloadBundleAction"]}
                </button>
              )}
            </div>
          )}

          {/* Static Hosting Deploy Guide */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <h3 className="font-semibold text-slate-200">
              {translations["share.deployGuideTitle"]}
            </h3>
            <p className="mt-1 leading-relaxed text-slate-400">
              {translations["share.deployGuideSteps"]}
            </p>
          </div>

          {/* Local Desktop Backup Controls */}
          <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <h3 className="font-semibold text-slate-200">
              {translations["share.desktopDataTitle"]}
            </h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleShowDataFolder()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-800"
              >
                <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
                {translations["share.openDataFolder"]}
              </button>
              <button
                type="button"
                onClick={() => void handleFullBackup()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-800"
              >
                <HardDriveDownload className="h-3.5 w-3.5 text-emerald-400" />
                {translations["share.exportFullBackup"]}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
                  void facade
                    .exportFullBackupJson()
                    .then((res) => {
                      setBackupMessage(
                        facade.t("backup.exportSuccess", {
                          fileName: res.fileName,
                        }),
                      );
                    })
                    .catch((err) => {
                      setLocalError(
                        err instanceof Error ? err.message : String(err),
                      );
                    });
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 font-medium text-emerald-200 hover:bg-emerald-500/20"
              >
                <Download className="h-3.5 w-3.5 text-emerald-400" />
                {translations["backup.exportJsonButton"]}
              </button>
              <button
                type="button"
                onClick={() => importBackupInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 font-medium text-sky-200 hover:bg-sky-500/20"
              >
                <Upload className="h-3.5 w-3.5 text-sky-400" />
                {translations["backup.importJsonButton"]}
              </button>
              <input
                ref={importBackupInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(event: ChangeEvent<HTMLInputElement>) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  setLocalError(null);
                  setBackupImportError(null);
                  void file
                    .text()
                    .then((text) =>
                      facade.previewFullBackupImport(text).then((preview) => {
                        setPendingBackup({ rawJsonText: text, preview });
                      }),
                    )
                    .catch((err) => {
                      setLocalError(
                        err instanceof Error
                          ? err.message
                          : translations["backup.invalidFileError"],
                      );
                    });
                }}
              />
            </div>
            {dataFolderPath && (
              <p className="font-mono text-[11px] text-slate-300">
                {facade.t("share.dataFolderPathLabel", {
                  path: dataFolderPath,
                })}
              </p>
            )}
            {backupMessage && (
              <p className="font-mono text-[11px] text-emerald-300">
                {backupMessage}
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            {translations["editor.cancel"]}
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0 || isSaving}
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-300 disabled:opacity-40"
          >
            <Share2 className="h-3.5 w-3.5" />
            {isSaving
              ? translations["share.exporting"]
              : translations["share.exportAction"]}
          </button>
        </div>
      </div>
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
    </div>,
    document.body,
  );
}
