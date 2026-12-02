import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  ChevronDown,
  Compass,
  Database,
  Trash2,
  Upload,
} from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import type { WorkspaceMetadata } from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface WorkspaceSwitcherProps {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly onClose: () => void;
  readonly onOpenImportModal: () => void;
}

export function WorkspaceSwitcher({
  isOpen,
  onToggle,
  onClose,
  onOpenImportModal,
}: WorkspaceSwitcherProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const facade = useWorldMapFacade();
  const { locale, translations, workspaces, activeWorkspace, isSaving, isReadOnly } =
    useWorldMapSnapshot();

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteId(null);
    }
  }, [isOpen]);

  const getWorkspaceName = (workspace: WorkspaceMetadata | null): string => {
    if (!workspace) {
      return translations["app.title"];
    }
    return workspace.name[locale];
  };

  const renderThemeIcon = (themeType: WorkspaceMetadata["themeType"]) => {
    if (themeType === "analytics") {
      return <BarChart3 className="h-3.5 w-3.5 text-cyan-400" />;
    }
    if (themeType === "travel") {
      return <Compass className="h-3.5 w-3.5 text-emerald-400" />;
    }
    return <Database className="h-3.5 w-3.5 text-violet-400" />;
  };

  return (
    <div className="relative flex items-center gap-1.5">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="menu"
        onClick={() => {
          onToggle();
          setConfirmDeleteId(null);
        }}
        aria-label={translations["workspace.switchAria"]}
        className={`flex items-center gap-2 rounded-2xl border px-3 py-2 text-xs font-semibold text-slate-100 shadow-2xl backdrop-blur-xl transition ${
          isOpen
            ? "border-sky-400/60 bg-slate-800/95 ring-1 ring-sky-400/30"
            : "border-slate-700/80 bg-slate-900/92 hover:border-slate-600 hover:bg-slate-800/95"
        }`}
      >
        {renderThemeIcon(activeWorkspace?.themeType ?? "travel")}
        <span className="max-w-44 truncate">
          {getWorkspaceName(activeWorkspace)}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
            isOpen ? "rotate-180 text-sky-300" : ""
          }`}
        />
      </button>

      {!isReadOnly && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenImportModal();
          }}
          className="inline-flex items-center gap-1.5 rounded-2xl border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 shadow-xl backdrop-blur-xl transition hover:bg-cyan-500/25 hover:text-white"
        >
          <Upload className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">
            {translations["workspace.importButton"]}
          </span>
        </button>
      )}

      <PortalPopover
        isOpen={isOpen}
        anchorRef={triggerRef}
        onClose={onClose}
        role="menu"
        ariaLabel={translations["workspace.switchAria"]}
        className="w-80 overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/98 p-2 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
      >
        <div className="mb-1.5 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          {translations["workspace.label"]} ({workspaces.length})
        </div>

        <ul className="max-h-[65vh] space-y-1 overflow-y-auto">
          {workspaces.map((workspace) => {
            const isActive = activeWorkspace?.id === workspace.id;
            const isCustom =
              workspace.id !== "personal_travel" &&
              workspace.id !== "us_datacenters_sample";
            const isConfirming = confirmDeleteId === workspace.id;

            return (
              <li
                key={workspace.id}
                className={`rounded-xl border transition ${
                  isActive
                    ? "border-sky-400/40 bg-sky-500/12"
                    : "border-transparent hover:bg-slate-800/80"
                }`}
              >
                <div className="flex items-start gap-2 p-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      setConfirmDeleteId(null);
                      void facade.switchWorkspace(workspace.id);
                    }}
                    className="flex flex-1 items-start gap-2.5 text-left"
                  >
                    <span className="mt-0.5 shrink-0">
                      {renderThemeIcon(workspace.themeType)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-slate-100">
                        {workspace.name[locale]}
                      </span>
                      <span className="mt-0.5 line-clamp-2 block text-[11px] text-slate-400">
                        {workspace.description[locale]}
                      </span>
                    </span>
                  </button>

                  {!isReadOnly && isCustom && workspaces.length > 1 && (
                    <button
                      type="button"
                      title={translations["workspace.deleteTooltip"]}
                      onClick={() =>
                        setConfirmDeleteId(isConfirming ? null : workspace.id)
                      }
                      className="rounded-lg p-1 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {isConfirming && (
                  <div className="border-t border-slate-800 px-2.5 py-2 text-[11px]">
                    <p className="text-rose-300">
                      {facade.t("workspace.deleteConfirm", {
                        name: workspace.name[locale],
                      })}
                    </p>
                    <div className="mt-1.5 flex gap-1.5">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={async () => {
                          try {
                            await facade.deleteWorkspace(workspace.id);
                            setConfirmDeleteId(null);
                            onClose();
                          } catch {
                            // Error surfaced in snapshot
                          }
                        }}
                        className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                      >
                        {translations["editor.confirmDeleteAction"]}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
                      >
                        {translations["editor.cancel"]}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </PortalPopover>
    </div>
  );
}
