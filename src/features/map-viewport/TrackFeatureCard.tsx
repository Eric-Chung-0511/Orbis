import { Mountain, Route, X } from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

/**
 * Floating compact detail card shown when clicking a GPX / KML track
 * rendered on the `workspace-tracks-layer`.
 */
export function TrackFeatureCard() {
  const facade = useWorldMapFacade();
  const { selectedTrack, translations } = useWorldMapSnapshot();

  if (!selectedTrack) {
    return null;
  }

  return (
    <div
      data-testid="track-feature-card"
      style={{ top: "var(--panel-top-offset, 76px)" }}
      className={`absolute left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} w-[min(22rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-cyan-400/45 bg-slate-900/95 p-3.5 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Route className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
              {translations["tracks.detailTitle"]}
            </span>
            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-cyan-200">
              {selectedTrack.sourceFormat}
            </span>
          </div>
          <h3 className="mt-1 truncate text-sm font-semibold text-white">
            {selectedTrack.name}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => facade.selectTrack(null)}
          aria-label={translations["editor.closeAria"]}
          className="rounded-lg bg-slate-800 p-1 text-slate-300 transition hover:bg-slate-700 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-center">
        <div>
          <span className="block text-[10px] text-slate-400">
            {translations["tracks.distanceLabel"]}
          </span>
          <span className="mt-0.5 block font-mono text-sm font-bold text-cyan-200">
            {selectedTrack.distanceKm.toFixed(2)} km
          </span>
        </div>

        <div>
          <span className="block text-[10px] text-slate-400">
            {translations["tracks.elevationGainLabel"]}
          </span>
          <span className="mt-0.5 inline-flex items-center justify-center gap-0.5 font-mono text-sm font-bold text-emerald-300">
            {selectedTrack.elevationGainM !== undefined ? (
              <>
                <Mountain className="h-3 w-3" />+{selectedTrack.elevationGainM} m
              </>
            ) : (
              "—"
            )}
          </span>
        </div>

        <div>
          <span className="block text-[10px] text-slate-400">
            {translations["tracks.pointsLabel"]}
          </span>
          <span className="mt-0.5 block font-mono text-sm font-bold text-slate-200">
            {selectedTrack.pointCount.toLocaleString()}
          </span>
        </div>
      </div>

      {selectedTrack.description && (
        <p className="mt-2 line-clamp-3 text-xs text-slate-300">
          {selectedTrack.description}
        </p>
      )}
    </div>
  );
}
