import {
  Activity,
  ExternalLink,
  Newspaper,
  Plane,
  Waves,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

export function OsintFeatureCard() {
  const facade = useWorldMapFacade();
  const { osint, translations, locale } = useWorldMapSnapshot();

  const selected = osint.selectedFeature;
  if (!selected) {
    return null;
  }

  return (
    <aside
      style={{ top: "var(--panel-top-offset, 76px)" }}
      className={`absolute left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} w-[min(23rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-2xl border border-slate-700/85 bg-slate-900/95 shadow-2xl backdrop-blur-xl`}
    >
      {selected.kind === "earthquake" && (
        <div className="p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`rounded-lg px-2 py-0.5 font-mono text-xs font-bold ${
                  selected.data.magnitude >= 6
                    ? "bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/40"
                    : selected.data.magnitude >= 4.5
                      ? "bg-orange-500/25 text-orange-200 ring-1 ring-orange-400/40"
                      : "bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/40"
                }`}
              >
                M {selected.data.magnitude.toFixed(1)}
              </span>
              <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-300">
                <Activity className="h-3.5 w-3.5 text-orange-400" />
                {translations["osint.detailEqTitle"]}
              </span>
            </div>
            <button
              type="button"
              onClick={() => facade.selectOsintFeature(null)}
              aria-label={translations["editor.closeAria"]}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <h4 className="mt-2 text-sm font-semibold text-white">
            {selected.data.place}
          </h4>

          <dl className="mt-2.5 grid grid-cols-2 gap-2 rounded-xl bg-slate-950/75 p-2.5 text-xs">
            <div>
              <dt className="text-[10px] text-slate-500">
                {translations["osint.detailEqDepth"]}
              </dt>
              <dd className="font-mono font-semibold text-slate-200">
                {selected.data.depthKm} km
              </dd>
            </div>
            <div>
              <dt className="text-[10px] text-slate-500">
                {translations["osint.detailEqMagnitude"]}
              </dt>
              <dd className="font-mono font-semibold text-orange-300">
                M {selected.data.magnitude.toFixed(1)}
              </dd>
            </div>
            <div className="col-span-2 border-t border-slate-800/80 pt-1.5">
              <dt className="text-[10px] text-slate-500">
                {translations["osint.detailEqTime"]}
              </dt>
              <dd className="font-mono text-[11px] text-slate-300">
                {new Date(selected.data.timeIso).toLocaleString(locale)}
              </dd>
            </div>
          </dl>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                void facade.openExternalUrl(selected.data.url);
              }}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-orange-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-orange-200 ring-1 ring-orange-400/40 transition hover:bg-orange-500/30"
            >
              <ExternalLink className="h-3 w-3" />
              {translations["osint.detailEqOpenUsgs"]}
            </button>
            <button
              type="button"
              onClick={() => {
                void facade.openLocalNewsForCoordinates(
                  selected.data.coordinates,
                );
              }}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 ring-1 ring-sky-400/40 transition hover:bg-sky-500/30"
            >
              <Newspaper className="h-3 w-3" />
              {translations["osint.detailEqLocalNews"]}
            </button>
          </div>
        </div>
      )}

      {selected.kind === "flight" && (
        <div className="p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Plane className="h-4 w-4 text-yellow-300" />
              <span className="font-mono text-sm font-bold text-white">
                {selected.data.callsign}
              </span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                {selected.data.icao24.toUpperCase()}
              </span>
            </div>
            <button
              type="button"
              onClick={() => facade.selectOsintFeature(null)}
              aria-label={translations["editor.closeAria"]}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <dl className="mt-2.5 grid grid-cols-2 gap-2 rounded-xl bg-slate-950/75 p-2.5 text-xs">
            <div>
              <dt className="text-[10px] text-slate-500">
                {translations["osint.detailFlightCountry"]}
              </dt>
              <dd className="truncate font-medium text-slate-200">
                {selected.data.originCountry}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] text-slate-500">
                {translations["osint.detailFlightHeading"]}
              </dt>
              <dd className="font-mono font-semibold text-yellow-300">
                {Math.round(selected.data.trueTrackDeg)}°
              </dd>
            </div>
            <div>
              <dt className="text-[10px] text-slate-500">
                {translations["osint.detailFlightAltitude"]}
              </dt>
              <dd className="font-mono text-slate-200">
                {selected.data.baroAltitudeM !== null
                  ? `${selected.data.baroAltitudeM.toLocaleString()} m`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] text-slate-500">
                {translations["osint.detailFlightSpeed"]}
              </dt>
              <dd className="font-mono text-slate-200">
                {selected.data.velocityMs !== null
                  ? `${Math.round(selected.data.velocityMs * 3.6)} km/h`
                  : "—"}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {(selected.kind === "cable" || selected.kind === "landing_point") && (
        <div className="p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Waves className="h-4 w-4 text-cyan-400" />
              <span className="text-xs font-semibold text-cyan-200">
                {selected.kind === "cable"
                  ? translations["osint.detailCableTitle"]
                  : translations["osint.detailLandingTitle"]}
              </span>
            </div>
            <button
              type="button"
              onClick={() => facade.selectOsintFeature(null)}
              aria-label={translations["editor.closeAria"]}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1.5 text-sm font-semibold text-white">
            {selected.data.name}
          </p>
          {selected.kind === "landing_point" && (
            <p className="mt-1 font-mono text-[11px] text-slate-400">
              {selected.data.coordinates[1].toFixed(4)},{" "}
              {selected.data.coordinates[0].toFixed(4)}
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
