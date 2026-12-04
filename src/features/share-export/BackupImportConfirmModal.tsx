import { useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  GitMerge,
  Loader2,
  Replace,
  ShieldCheck,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type {
  BackupImportMode,
  BackupMergePreview,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

export interface BackupImportConfirmModalProps {
  readonly isOpen: boolean;
  readonly preview: BackupMergePreview | null;
  readonly isImporting: boolean;
  readonly errorMessage: string | null;
  readonly onConfirm: (mode: BackupImportMode) => void;
  readonly onClose: () => void;
}

/**
 * Shared Backup Import Preview & Mode Choice Modal (used by both MobileTopBar
 * and desktop ShareExportModal). Defaults to non-destructive Smart Merge and
 * explicitly warns when Full Overwrite Restore is selected.
 */
export function BackupImportConfirmModal({
  isOpen,
  preview,
  isImporting,
  errorMessage,
  onConfirm,
  onClose,
}: BackupImportConfirmModalProps) {
  const facade = useWorldMapFacade();
  const { translations } = useWorldMapSnapshot();
  const [selectedMode, setSelectedMode] = useState<BackupImportMode>("merge");

  if (!isOpen || !preview || typeof document === "undefined") {
    return null;
  }

  const { mergeSummary } = preview;
  const hasAnyMergeDelta =
    mergeSummary.addedWorkspaces > 0 ||
    mergeSummary.addedPlaces > 0 ||
    mergeSummary.updatedPlaces > 0 ||
    mergeSummary.mergedVisitLogsAdded > 0 ||
    mergeSummary.addedTracks > 0 ||
    mergeSummary.addedBookmarks > 0 ||
    mergeSummary.addedClocks > 0 ||
    mergeSummary.addedWebcams > 0;

  const hasExtras =
    mergeSummary.addedTracks > 0 ||
    mergeSummary.addedBookmarks > 0 ||
    mergeSummary.addedClocks > 0 ||
    mergeSummary.addedWebcams > 0;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={translations["backup.previewModalTitle"]}
      data-testid="backup-import-confirm-modal"
      className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isImporting) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 text-slate-100 shadow-2xl ring-1 ring-white/10">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-400/35 bg-sky-500/15 text-sky-300">
              <GitMerge className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-white">
                {translations["backup.previewModalTitle"]}
              </h2>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="truncate">
                  {translations["backup.previewSubtitle"]}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isImporting}
            onClick={onClose}
            aria-label={translations["editor.closeAria"]}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5 text-xs">
          {/* Incoming file summary */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/75 px-3 py-2.5">
            <p className="font-medium text-slate-200">
              {facade.t("backup.previewIncomingLabel", {
                workspaces: preview.incomingWorkspaceCount,
                places: preview.incomingPlaceCount,
              })}
            </p>
            <p className="mt-1 text-[11px] font-semibold text-sky-300">
              {translations["backup.previewMergeChangesTitle"]}
            </p>
            {hasAnyMergeDelta ? (
              <div
                data-testid="backup-preview-merge-stats"
                className="mt-2 flex flex-wrap gap-1.5"
              >
                {mergeSummary.addedWorkspaces > 0 && (
                  <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                    {facade.t("backup.previewStatAddedWorkspaces", {
                      count: mergeSummary.addedWorkspaces,
                    })}
                  </span>
                )}
                {mergeSummary.addedPlaces > 0 && (
                  <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                    {facade.t("backup.previewStatAddedPlaces", {
                      count: mergeSummary.addedPlaces,
                    })}
                  </span>
                )}
                {mergeSummary.updatedPlaces > 0 && (
                  <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-200">
                    {facade.t("backup.previewStatUpdatedPlaces", {
                      count: mergeSummary.updatedPlaces,
                    })}
                  </span>
                )}
                {mergeSummary.mergedVisitLogsAdded > 0 && (
                  <span className="rounded-full border border-violet-400/40 bg-violet-500/15 px-2 py-0.5 text-[11px] font-semibold text-violet-200">
                    {facade.t("backup.previewStatVisitLogs", {
                      count: mergeSummary.mergedVisitLogsAdded,
                    })}
                  </span>
                )}
                <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300">
                  {facade.t("backup.previewStatUnchangedPlaces", {
                    count: mergeSummary.unchangedPlaces,
                  })}
                </span>
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-400">
                {translations["backup.previewNoNewChanges"]}
              </p>
            )}
            {hasExtras && (
              <p className="mt-2 text-[10px] text-slate-400">
                {facade.t("backup.previewStatExtras", {
                  tracks: mergeSummary.addedTracks,
                  bookmarks: mergeSummary.addedBookmarks,
                  clocks: mergeSummary.addedClocks,
                  webcams: mergeSummary.addedWebcams,
                })}
              </p>
            )}
          </div>

          {/* Import Mode Choice */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
              {translations["backup.modeLabel"]}
            </p>

            {/* Option 1: Smart Merge (default recommended) */}
            <button
              type="button"
              data-testid="backup-mode-option-merge"
              aria-pressed={selectedMode === "merge"}
              onClick={() => setSelectedMode("merge")}
              className={`flex min-h-[44px] w-full items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                selectedMode === "merge"
                  ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-50 ring-1 ring-emerald-400/35"
                  : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
              }`}
            >
              <GitMerge
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  selectedMode === "merge"
                    ? "text-emerald-300"
                    : "text-slate-400"
                }`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">
                  {translations["backup.modeMergeTitle"]}
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300/90">
                  {translations["backup.modeMergeDesc"]}
                </p>
              </div>
            </button>

            {/* Option 2: Full Overwrite Restore (destructive warning) */}
            <button
              type="button"
              data-testid="backup-mode-option-replace"
              aria-pressed={selectedMode === "replace"}
              onClick={() => setSelectedMode("replace")}
              className={`flex min-h-[44px] w-full items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                selectedMode === "replace"
                  ? "border-rose-400/65 bg-rose-500/15 text-rose-50 ring-1 ring-rose-400/35"
                  : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
              }`}
            >
              {selectedMode === "replace" ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              ) : (
                <Replace className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">
                  {translations["backup.modeReplaceTitle"]}
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300/90">
                  {translations["backup.modeReplaceDesc"]}
                </p>
              </div>
            </button>
          </div>

          {errorMessage && (
            <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              {errorMessage}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/75 px-4 py-3">
          <button
            type="button"
            disabled={isImporting}
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-40"
          >
            {translations["backup.cancelButton"]}
          </button>
          <button
            type="button"
            data-testid="backup-confirm-import-button"
            disabled={isImporting}
            onClick={() => onConfirm(selectedMode)}
            className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
              selectedMode === "replace"
                ? "bg-rose-500 text-white hover:bg-rose-400"
                : "bg-emerald-400 text-slate-950 hover:bg-emerald-300"
            }`}
          >
            {isImporting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>
              {selectedMode === "replace"
                ? translations["backup.confirmReplaceButton"]
                : translations["backup.confirmMergeButton"]}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
