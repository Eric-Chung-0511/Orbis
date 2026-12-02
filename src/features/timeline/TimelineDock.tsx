import { Pause, Play, RotateCcw, X } from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type { TimelineSpeed } from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

const SPEED_OPTIONS: readonly TimelineSpeed[] = [1, 2, 4];

export function TimelineDock() {
  const facade = useWorldMapFacade();
  const { timeline, filteredPlaces, translations } = useWorldMapSnapshot();

  if (!timeline.isOpen) {
    return null;
  }

  const minYear = timeline.minYear ?? 2012;
  const maxYear = timeline.maxYear ?? new Date().getFullYear();
  const sliderValue = timeline.currentYear ?? maxYear;

  return (
    <div
      className={`absolute bottom-20 left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-slate-700/80 bg-slate-900/94 px-4 py-3 shadow-2xl backdrop-blur-xl`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-100">
            {translations["timeline.title"]}
          </span>
          <span className="rounded-full bg-sky-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-200">
            {timeline.currentYear === null
              ? translations["timeline.allYears"]
              : facade.t("timeline.upToYear", { year: timeline.currentYear })}
          </span>
          <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
            {facade.t("timeline.pointsVisible", {
              count: filteredPlaces.length.toLocaleString(),
            })}
          </span>
        </div>

        <button
          type="button"
          onClick={() => facade.setTimelineOpen(false)}
          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          aria-label={translations["editor.closeAria"]}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {!timeline.hasTemporalData ? (
        <p className="py-1 text-xs text-slate-400">
          {translations["timeline.noTemporalData"]}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1">
            {timeline.isPlaying ? (
              <button
                type="button"
                onClick={() => facade.pauseTimeline()}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-xs font-semibold text-amber-200 ring-1 ring-amber-400/40 transition hover:bg-amber-500/30"
              >
                <Pause className="h-3.5 w-3.5" />
                {translations["timeline.pause"]}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => facade.playTimeline()}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1.5 text-xs font-semibold text-sky-200 ring-1 ring-sky-400/40 transition hover:bg-sky-500/30"
              >
                <Play className="h-3.5 w-3.5" />
                {translations["timeline.play"]}
              </button>
            )}

            <button
              type="button"
              onClick={() => facade.resetTimeline()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1.5 text-xs text-slate-300 transition hover:bg-slate-700 hover:text-white"
              title={translations["timeline.reset"]}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex min-w-[10rem] flex-1 items-center gap-2">
            <span className="font-mono text-[11px] text-slate-400">
              {minYear}
            </span>
            <input
              type="range"
              min={minYear}
              max={maxYear}
              step={1}
              value={sliderValue}
              onChange={(event) =>
                facade.setTimelineYear(Number(event.target.value))
              }
              className="h-1.5 flex-1 cursor-pointer accent-sky-400"
              aria-label={translations["timeline.title"]}
            />
            <span className="font-mono text-[11px] text-slate-400">
              {maxYear}
            </span>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-950/80 p-0.5">
            {SPEED_OPTIONS.map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => facade.setTimelineSpeed(spd)}
                className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold transition ${
                  timeline.speed === spd
                    ? "bg-sky-500/25 text-sky-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
