import { useRef, useState } from "react";
import { Camera, Download, Loader2 } from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface CapturePngMenuProps {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly onClose: () => void;
}

export function CapturePngMenu({
  isOpen,
  onToggle,
  onClose,
}: CapturePngMenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [includeWatermark, setIncludeWatermark] = useState(true);
  const facade = useWorldMapFacade();
  const { translations, isExportingPng } = useWorldMapSnapshot();

  const handleCapture = async () => {
    onClose();
    await facade.exportCleanMapPng({ includeWatermark });
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        disabled={isExportingPng}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        onClick={onToggle}
        title={translations["capture.button"]}
        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-xl transition disabled:opacity-50 ${
          isOpen
            ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-100"
            : "border-slate-700/80 bg-slate-900/92 text-slate-200 hover:bg-slate-800"
        }`}
      >
        {isExportingPng ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
        ) : (
          <Camera className="h-3.5 w-3.5 text-emerald-400" />
        )}
        <span className="hidden 2xl:inline">
          {isExportingPng
            ? translations["capture.capturing"]
            : translations["capture.button"]}
        </span>
      </button>

      <PortalPopover
        isOpen={isOpen}
        anchorRef={triggerRef}
        onClose={onClose}
        role="menu"
        ariaLabel={translations["capture.button"]}
        className="w-64 overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/98 p-3 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
      >
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {translations["capture.button"]}
        </p>

        <label className="mb-3 flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-2.5 py-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={includeWatermark}
            onChange={(event) => setIncludeWatermark(event.target.checked)}
            className="h-3.5 w-3.5 rounded accent-emerald-400"
          />
          <span className="leading-snug">
            {translations["capture.watermarkToggle"]}
          </span>
        </label>

        <button
          type="button"
          disabled={isExportingPng}
          onClick={() => void handleCapture()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-400 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{translations["capture.exportAction"]}</span>
        </button>
      </PortalPopover>
    </div>
  );
}
