import { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  Check,
  Edit3,
  Globe,
  Map as MapIcon,
  Plus,
  Trash2,
} from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface BookmarksMenuProps {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly onClose: () => void;
}

export function BookmarksMenu({
  isOpen,
  onToggle,
  onClose,
}: BookmarksMenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const facade = useWorldMapFacade();
  const { translations, bookmarks, isReadOnly, isSaving } = useWorldMapSnapshot();

  useEffect(() => {
    if (!isOpen) {
      setEditingId(null);
      setEditingName("");
    }
  }, [isOpen]);

  const handleSaveCurrent = async () => {
    const trimmed = newName.trim();
    if (!trimmed) {
      return;
    }
    try {
      await facade.createCameraBookmark(trimmed);
      setNewName("");
    } catch {
      // Error surfaced via WorldMapSnapshot.errorMessage
    }
  };

  const handleRenameSubmit = async (id: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) {
      return;
    }
    try {
      await facade.renameCameraBookmark(id, trimmed);
      setEditingId(null);
      setEditingName("");
    } catch {
      // Error surfaced via snapshot
    }
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="menu"
        onClick={onToggle}
        title={translations["bookmarks.button"]}
        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl transition ${
          isOpen
            ? "border-amber-400/50 bg-amber-500/20 text-amber-100"
            : "border-slate-700/80 bg-slate-900/92 text-slate-200 hover:bg-slate-800"
        }`}
      >
        <Bookmark className="h-3.5 w-3.5 text-amber-400" />
        <span className="hidden 2xl:inline">
          {translations["bookmarks.button"]}
        </span>
        {bookmarks.length > 0 && (
          <span className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-amber-300">
            {bookmarks.length}
          </span>
        )}
      </button>

      <PortalPopover
        isOpen={isOpen}
        anchorRef={triggerRef}
        onClose={onClose}
        role="menu"
        ariaLabel={translations["bookmarks.title"]}
        className="w-80 overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/98 p-2.5 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
      >
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {translations["bookmarks.title"]} ({bookmarks.length})
          </span>
        </div>

        {/* Studio-only Save Current View input */}
        {!isReadOnly && (
          <div className="mb-2.5 flex gap-1.5">
            <input
              type="text"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSaveCurrent();
                }
              }}
              placeholder={translations["bookmarks.saveCurrentPlaceholder"]}
              className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950/90 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-amber-400/60"
            />
            <button
              type="button"
              disabled={!newName.trim() || isSaving}
              onClick={() => void handleSaveCurrent()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-amber-400/40 bg-amber-500/20 px-2.5 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/30 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{translations["bookmarks.saveAction"]}</span>
            </button>
          </div>
        )}

        {bookmarks.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-4 text-center text-[11px] leading-relaxed text-slate-400">
            {translations["bookmarks.empty"]}
          </p>
        ) : (
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {bookmarks.map((bookmark) => {
              const isEditing = editingId === bookmark.id;
              return (
                <li
                  key={bookmark.id}
                  className="rounded-xl border border-slate-800/80 bg-slate-950/55 p-2 transition hover:border-slate-700 hover:bg-slate-800/70"
                >
                  {isEditing ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        autoFocus
                        type="text"
                        value={editingName}
                        onChange={(event) => setEditingName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void handleRenameSubmit(bookmark.id);
                          } else if (event.key === "Escape") {
                            setEditingId(null);
                          }
                        }}
                        className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none focus:border-sky-400"
                      />
                      <button
                        type="button"
                        disabled={!editingName.trim() || isSaving}
                        onClick={() => void handleRenameSubmit(bookmark.id)}
                        className="rounded-lg bg-sky-500/25 p-1.5 text-sky-200 hover:bg-sky-500/35"
                        title={translations["bookmarks.renameSave"]}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        title={translations["bookmarks.applyTooltip"]}
                        onClick={() => {
                          onClose();
                          void facade.applyCameraBookmark(bookmark.id);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="block truncate text-xs font-semibold text-slate-100">
                          {bookmark.name}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
                          <span className="inline-flex items-center gap-0.5 text-sky-300">
                            {bookmark.projection === "globe" ? (
                              <Globe className="h-2.5 w-2.5" />
                            ) : (
                              <MapIcon className="h-2.5 w-2.5" />
                            )}
                            {bookmark.projection === "globe" ? "3D" : "2D"}
                          </span>
                          <span>z{bookmark.zoom.toFixed(1)}</span>
                          {bookmark.activeLens !== "none" && (
                            <span className="rounded bg-cyan-500/15 px-1 text-cyan-300">
                              {bookmark.activeLens}
                            </span>
                          )}
                        </span>
                      </button>

                      {!isReadOnly && (
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            title={translations["bookmarks.renameTooltip"]}
                            onClick={() => {
                              setEditingId(bookmark.id);
                              setEditingName(bookmark.name);
                            }}
                            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-700 hover:text-white"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title={translations["bookmarks.deleteTooltip"]}
                            onClick={() =>
                              void facade.deleteCameraBookmark(bookmark.id)
                            }
                            className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </PortalPopover>
    </div>
  );
}
