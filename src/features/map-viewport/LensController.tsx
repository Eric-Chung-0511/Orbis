import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronUp,
  Flame,
  Hexagon,
  Layers,
  MapPin,
  SlidersHorizontal,
  Spline,
} from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface LensControllerProps {
  readonly isOpen?: boolean;
  readonly onToggle?: () => void;
  readonly onClose?: () => void;
}

export function LensController({
  isOpen: controlledOpen,
  onToggle,
  onClose,
}: LensControllerProps = {}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const facade = useWorldMapFacade();
  const {
    translations,
    visualMode,
    deckLens,
    deckLensConfig,
    deckHoverTooltip,
    activeWorkspace,
  } = useWorldMapSnapshot();

  const isOpen = controlledOpen ?? internalOpen;
  const handleToggle = onToggle ?? (() => setInternalOpen((prev) => !prev));
  const handleClose = onClose ?? (() => setInternalOpen(false));

  const metricFields = activeWorkspace?.metricFields ?? [];

  const isPinsOnly = deckLens === "none" && visualMode === "pins";
  const isChoropleth =
    deckLens === "none" &&
    (visualMode === "choropleth" || visualMode === "both");

  const activeTriggerMeta =
    deckLens === "hexagon3d"
      ? {
          icon: Hexagon,
          label: translations["lens.hexagon3d"],
          accentClass: "border-cyan-400/50 bg-cyan-500/20 text-cyan-100",
        }
      : deckLens === "heatmap"
        ? {
            icon: Flame,
            label: translations["lens.heatmap"],
            accentClass: "border-amber-400/50 bg-amber-500/20 text-amber-100",
          }
        : deckLens === "arc"
          ? {
              icon: Spline,
              label: translations["lens.arc"],
              accentClass: "border-sky-400/50 bg-sky-500/20 text-sky-100",
            }
          : isPinsOnly
            ? {
                icon: MapPin,
                label: translations["lens.pins"],
                accentClass:
                  "border-emerald-400/40 bg-emerald-500/15 text-emerald-100",
              }
            : {
                icon: Layers,
                label: translations["lens.choropleth"],
                accentClass:
                  "border-emerald-400/40 bg-emerald-500/15 text-emerald-100",
              };

  const ActiveIcon = activeTriggerMeta.icon;

  return (
    <>
      {/* Interactive deck.gl Hexagon Hover Tooltip rendered via Portal at z-40 */}
      {deckHoverTooltip &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={`pointer-events-none fixed ${UI_Z_INDEX.TOOLTIPS_AND_TOASTS} w-60 rounded-xl border border-cyan-400/40 bg-slate-900/95 p-3 text-xs text-slate-100 shadow-2xl backdrop-blur-xl`}
            style={{
              left: Math.min(deckHoverTooltip.x + 14, window.innerWidth - 260),
              top: Math.max(16, deckHoverTooltip.y - 12),
            }}
          >
            <p className="font-semibold text-cyan-200">
              {facade.t("lens.tooltipPoints", {
                count: deckHoverTooltip.count,
              })}
            </p>
            {deckHoverTooltip.metricField && (
              <p className="mt-0.5 font-mono text-[11px] text-emerald-300">
                {facade.t("lens.tooltipMetricSum", {
                  field: deckHoverTooltip.metricField,
                  sum: deckHoverTooltip.metricSum.toLocaleString(),
                })}
              </p>
            )}
            {deckHoverTooltip.sampleTitles.length > 0 && (
              <div className="mt-2 border-t border-slate-800 pt-1.5">
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                  {translations["lens.tooltipSamples"]}
                </span>
                <ul className="mt-1 space-y-0.5 text-[11px] text-slate-300">
                  {deckHoverTooltip.sampleTitles.map((title, idx) => (
                    <li key={`${title}-${idx}`} className="truncate">
                      • {title}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>,
          document.body,
        )}

      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        onClick={handleToggle}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
          isOpen
            ? "border-cyan-400/60 bg-cyan-500/25 text-white"
            : activeTriggerMeta.accentClass
        }`}
      >
        <ActiveIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="whitespace-nowrap">{activeTriggerMeta.label}</span>
        <ChevronUp
          className={`h-3 w-3 opacity-75 transition-transform ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      <PortalPopover
        isOpen={isOpen}
        anchorRef={triggerRef}
        onClose={handleClose}
        placement="top"
        offsetY={10}
        role="dialog"
        ariaLabel={translations["lens.controlsTitle"]}
        className="w-72 rounded-2xl border border-slate-700/90 bg-slate-900/98 p-3 text-xs shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
      >
        {/* 2D Display Modes */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              facade.setDeckLens("none");
              facade.setVisualMode("pins");
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              isPinsOnly
                ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/45"
                : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            {translations["lens.pins"]}
          </button>

          <button
            type="button"
            onClick={() => {
              facade.setDeckLens("none");
              facade.setVisualMode(
                visualMode === "choropleth" ? "both" : "choropleth",
              );
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              isChoropleth
                ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/45"
                : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            {translations["lens.choropleth"]}
          </button>
        </div>

        <div className="my-2.5 h-px bg-slate-800" />

        {/* 3D deck.gl Lenses */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() =>
              facade.setDeckLens(
                deckLens === "hexagon3d" ? "none" : "hexagon3d",
              )
            }
            className={`inline-flex flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-medium transition ${
              deckLens === "hexagon3d"
                ? "bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50"
                : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Hexagon className="h-3.5 w-3.5" />
            <span className="truncate">{translations["lens.hexagon3d"]}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              facade.setDeckLens(deckLens === "heatmap" ? "none" : "heatmap")
            }
            className={`inline-flex flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-medium transition ${
              deckLens === "heatmap"
                ? "bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50"
                : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            <span className="truncate">{translations["lens.heatmap"]}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              facade.setDeckLens(deckLens === "arc" ? "none" : "arc")
            }
            className={`inline-flex flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-medium transition ${
              deckLens === "arc"
                ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50"
                : "bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <Spline className="h-3.5 w-3.5" />
            <span className="truncate">{translations["lens.arc"]}</span>
          </button>
        </div>

        {/* 3D Hexagon Sliders integrated cleanly inside the popover */}
        {deckLens === "hexagon3d" && (
          <div className="mt-3 space-y-2.5 border-t border-slate-800 pt-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-200">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{translations["lens.controlsTitle"]}</span>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-slate-300">
                  {translations["lens.radiusKm"]}
                </span>
                <span className="font-mono text-cyan-300">
                  {deckLensConfig.radiusKm} km
                </span>
              </div>
              <input
                type="range"
                min={20}
                max={400}
                step={10}
                value={deckLensConfig.radiusKm}
                onChange={(event) =>
                  facade.updateDeckLensConfig({
                    radiusKm: Number(event.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-cyan-400"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-slate-300">
                  {translations["lens.elevationScale"]}
                </span>
                <span className="font-mono text-cyan-300">
                  {deckLensConfig.elevationScale}x
                </span>
              </div>
              <input
                type="range"
                min={20}
                max={1000}
                step={20}
                value={deckLensConfig.elevationScale}
                onChange={(event) =>
                  facade.updateDeckLensConfig({
                    elevationScale: Number(event.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-cyan-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-slate-300">
                {translations["lens.weightField"]}
              </label>
              <select
                value={deckLensConfig.weightMetricField}
                onChange={(event) =>
                  facade.updateDeckLensConfig({
                    weightMetricField: event.target.value,
                  })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-400"
              >
                <option value="count">{translations["lens.weightCount"]}</option>
                {metricFields.map((field) => (
                  <option key={field} value={field}>
                    {field}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </PortalPopover>
    </>
  );
}
