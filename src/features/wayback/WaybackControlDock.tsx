import { Eye, History, Loader2, X } from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

/**
 * Floating glassmorphic Esri World Imagery Wayback control dock (Stage 9).
 * Ultra-thin React view communicating strictly through WorldMapFacade.
 */
export function WaybackControlDock() {
  const facade = useWorldMapFacade();
  const { wayback, translations } = useWorldMapSnapshot();

  if (!wayback.enabled) {
    return null;
  }

  const activeList =
    wayback.listMode === "yearly"
      ? wayback.yearlyReleases
      : wayback.allReleases;

  return (
    <div
      data-testid="wayback-control-dock"
      className={`absolute bottom-20 left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} w-[min(42rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-amber-400/45 bg-slate-900/95 px-4 py-3 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-amber-400" />
          <span className="text-xs font-semibold text-amber-100">
            {translations["wayback.title"]}
          </span>
          {wayback.selectedRelease && (
            <span className="rounded-md bg-amber-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200 ring-1 ring-amber-400/40">
              {wayback.selectedRelease.releaseDate}
            </span>
          )}
          {activeList.length > 0 && (
            <span className="text-[10px] text-slate-400">
              {facade.t("wayback.releaseCount", { count: activeList.length })}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-slate-700/80 bg-slate-950/80 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => facade.setWaybackListMode("yearly")}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                wayback.listMode === "yearly"
                  ? "bg-amber-500/25 text-amber-200"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {translations["wayback.modeYearly"]}
            </button>
            <button
              type="button"
              onClick={() => facade.setWaybackListMode("all")}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                wayback.listMode === "all"
                  ? "bg-amber-500/25 text-amber-200"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {translations["wayback.modeAll"]}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              void facade.setWaybackEnabled(false);
            }}
            aria-label={translations["editor.closeAria"]}
            className="rounded-lg bg-slate-800 p-1 text-slate-300 transition hover:bg-slate-700 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {wayback.isLoading ? (
        <div className="mt-2.5 flex items-center gap-2 text-xs text-slate-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
          <span>{translations["wayback.loading"]}</span>
        </div>
      ) : wayback.errorMessage ? (
        <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          {translations["wayback.offlineError"]}
        </p>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          <select
            aria-label={translations["wayback.title"]}
            value={wayback.selectedReleaseNum ?? ""}
            onChange={(event) => {
              const num = Number(event.target.value);
              if (Number.isFinite(num) && num > 0) {
                facade.selectWaybackRelease(num);
              }
            }}
            className="min-w-[11rem] rounded-lg border border-slate-700/80 bg-slate-950/90 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
          >
            {activeList.map((release) => (
              <option key={release.releaseNum} value={release.releaseNum}>
                {release.releaseDate} (#{release.releaseNum})
              </option>
            ))}
          </select>

          <label className="flex min-w-[10rem] flex-1 items-center gap-2 text-[11px] text-slate-300">
            <span className="shrink-0 text-slate-400">
              {translations["wayback.opacityLabel"]}
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={wayback.opacityPct}
              onChange={(event) =>
                facade.setWaybackOpacityPct(Number(event.target.value))
              }
              className="h-1.5 w-full cursor-pointer accent-amber-400"
            />
            <span className="w-9 shrink-0 text-right font-mono text-amber-200">
              {wayback.opacityPct}%
            </span>
          </label>

          <button
            type="button"
            onPointerDown={() => facade.setWaybackPeekLatest(true)}
            onPointerUp={() => facade.setWaybackPeekLatest(false)}
            onPointerLeave={() => facade.setWaybackPeekLatest(false)}
            onPointerCancel={() => facade.setWaybackPeekLatest(false)}
            className={`inline-flex shrink-0 select-none items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              wayback.isPeekingLatest
                ? "border-cyan-400/70 bg-cyan-500/25 text-cyan-100"
                : "border-slate-700 bg-slate-800/90 text-slate-200 hover:border-amber-400/50 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>
              {wayback.isPeekingLatest
                ? translations["wayback.peekingLatest"]
                : translations["wayback.peekLatest"]}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
