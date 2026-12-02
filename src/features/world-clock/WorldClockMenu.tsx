import { useRef, useState } from "react";
import { Clock, MapPinPlus, Moon, Plus, Sun, X } from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

export interface WorldClockMenuProps {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly onClose: () => void;
}

/**
 * Collapsible top-toolbar World Clock Bookmarks trigger + z-50 PortalPopover bar.
 * Pure client-side Intl.DateTimeFormat clocks with one-click flyTo + live weather.
 */
export function WorldClockMenu({
  isOpen,
  onToggle,
  onClose,
}: WorldClockMenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [showAddPresets, setShowAddPresets] = useState(false);

  const facade = useWorldMapFacade();
  const {
    worldClocks,
    locale,
    isReadOnly,
    selectedPlace,
    translations,
  } = useWorldMapSnapshot();

  const existingIds = new Set(worldClocks.clocks.map((c) => c.item.id));
  const availablePresets = facade
    .getWorldClockPresets()
    .filter((preset) => !existingIds.has(preset.id));

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-label={translations["clock.buttonAria"]}
        title={translations["clock.barTitle"]}
        onClick={() => {
          setShowAddPresets(false);
          onToggle();
        }}
        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl transition ${
          isOpen
            ? "border-amber-400/50 bg-amber-500/20 text-amber-100"
            : "border-slate-700/80 bg-slate-900/92 text-slate-200 hover:border-amber-400/40 hover:bg-slate-800 hover:text-white"
        }`}
      >
        <Clock className="h-3.5 w-3.5 text-amber-300" />
        <span className="font-mono text-[11px]">
          {worldClocks.localTimeText}
        </span>
      </button>

      <PortalPopover
        isOpen={isOpen}
        anchorRef={triggerRef}
        onClose={() => {
          setShowAddPresets(false);
          onClose();
        }}
        role="dialog"
        ariaLabel={translations["clock.barTitle"]}
        className="w-[min(38rem,calc(100vw-2rem))] rounded-2xl border border-slate-700/90 bg-slate-900/98 p-3 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-amber-300" />
            <span className="text-xs font-semibold text-white">
              {translations["clock.barTitle"]}
            </span>
          </div>

          {!isReadOnly && (
            <div className="flex items-center gap-1.5">
              {selectedPlace && (
                <button
                  type="button"
                  onClick={() => {
                    void facade.addSelectedPlaceToWorldClocks().catch(() => {});
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/25"
                >
                  <MapPinPlus className="h-3 w-3" />
                  <span>{translations["clock.addCurrentLocation"]}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAddPresets((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25"
              >
                <Plus className="h-3 w-3" />
                <span>{translations["clock.addButton"]}</span>
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {worldClocks.clocks.map((entry) => (
            <div
              key={entry.item.id}
              className="group relative flex flex-col rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 transition hover:border-amber-400/45 hover:bg-slate-900"
            >
              {!isReadOnly && worldClocks.clocks.length > 1 && (
                <button
                  type="button"
                  aria-label={translations["clock.deleteTooltip"]}
                  title={translations["clock.deleteTooltip"]}
                  onClick={(event) => {
                    event.stopPropagation();
                    void facade.deleteWorldClock(entry.item.id).catch(() => {});
                  }}
                  className="absolute top-1.5 right-1.5 rounded-md p-0.5 text-slate-500 opacity-0 transition hover:bg-slate-800 hover:text-rose-300 group-hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              )}

              <button
                type="button"
                title={translations["clock.flyTooltip"]}
                onClick={() => {
                  facade.focusWorldClock(entry.item.id);
                  onClose();
                }}
                className="flex flex-col items-start text-left"
              >
                <div className="flex w-full items-center gap-1.5 pr-4">
                  {entry.isDaytime ? (
                    <Sun
                      className="h-3.5 w-3.5 shrink-0 text-amber-300"
                      aria-label={translations["clock.dayLabel"]}
                    />
                  ) : (
                    <Moon
                      className="h-3.5 w-3.5 shrink-0 text-indigo-300"
                      aria-label={translations["clock.nightLabel"]}
                    />
                  )}
                  <span className="truncate text-xs font-medium text-slate-200">
                    {entry.item.label[locale]}
                  </span>
                </div>

                <span className="mt-1.5 font-mono text-lg font-bold tracking-tight text-white">
                  {entry.localTimeText}
                </span>

                <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
                  <span>{entry.localDateText}</span>
                  <span
                    className={`rounded px-1 py-0.25 ${
                      entry.dayOffsetLabel === "+0"
                        ? "bg-slate-800 text-slate-300"
                        : "bg-sky-500/20 text-sky-200"
                    }`}
                  >
                    {entry.dayOffsetLabel}
                  </span>
                </div>
              </button>
            </div>
          ))}
        </div>

        {!isReadOnly && showAddPresets && (
          <div className="mt-3 border-t border-slate-800 pt-2.5">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {translations["clock.addPresetHint"]}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {availablePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    void facade.addWorldClock(preset).catch(() => {});
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-200 transition hover:border-emerald-400/50 hover:bg-emerald-500/20 hover:text-white"
                >
                  <Plus className="h-3 w-3 text-emerald-400" />
                  <span>{preset.label[locale]}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </PortalPopover>
    </>
  );
}
