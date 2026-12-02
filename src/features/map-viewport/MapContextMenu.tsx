import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CloudSun,
  Compass,
  Copy,
  Eye,
  MapPinPlus,
  Plane,
  Satellite,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

export interface MapContextMenuProps {
  readonly onCopiedCoordinates?: (coordsText: string) => void;
}

const EDGE_MARGIN_PX = 12;

export function MapContextMenu({ onCopiedCoordinates }: MapContextMenuProps) {
  const facade = useWorldMapFacade();
  const { contextMenu, isReadOnly, translations } = useWorldMapSnapshot();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  useLayoutEffect(() => {
    if (!contextMenu) {
      return;
    }

    const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
    const viewportH = typeof window !== "undefined" ? window.innerHeight : 720;
    const rect = menuRef.current?.getBoundingClientRect();
    const menuW = rect?.width || 244;
    const menuH = rect?.height || (isReadOnly ? 236 : 276);

    const clampedLeft = Math.max(
      EDGE_MARGIN_PX,
      Math.min(contextMenu.screenX, viewportW - menuW - EDGE_MARGIN_PX),
    );
    const clampedTop = Math.max(
      EDGE_MARGIN_PX,
      Math.min(contextMenu.screenY, viewportH - menuH - EDGE_MARGIN_PX),
    );
    setPosition({ left: clampedLeft, top: clampedTop });
  }, [contextMenu, isReadOnly]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        menuRef.current.contains(event.target)
      ) {
        return;
      }
      facade.closeMapContextMenu();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        facade.closeMapContextMenu();
      }
    };

    const handleResize = () => {
      facade.closeMapContextMenu();
    };

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [contextMenu, facade]);

  if (!contextMenu || typeof document === "undefined") {
    return null;
  }

  const [lng, lat] = contextMenu.coordinates;
  const coordsLabel = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  const handleCopyCoordinates = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(coordsLabel);
      }
      onCopiedCoordinates?.(coordsLabel);
    } catch {
      onCopiedCoordinates?.(coordsLabel);
    } finally {
      facade.closeMapContextMenu();
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={translations["contextMenu.title"]}
      style={{ left: `${position.left}px`, top: `${position.top}px` }}
      className={`fixed ${UI_Z_INDEX.DROPDOWNS} w-60 overflow-hidden rounded-xl border border-slate-700/85 bg-slate-900/96 p-1.5 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
    >
      <div className="mb-1 border-b border-slate-800 px-2.5 py-1.5">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-sky-400">
          {translations["contextMenu.title"]}
        </p>
        <p className="mt-0.5 font-mono text-[11px] text-slate-300">
          {coordsLabel}
        </p>
      </div>

      {!isReadOnly && (
        <button
          type="button"
          role="menuitem"
          onClick={() => facade.openCreateDraftFromContextMenu()}
          className="mb-1 flex w-full items-center gap-2 rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-left text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25"
        >
          <MapPinPlus className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span>{translations["contextMenu.addPlaceHere"]}</span>
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void facade.openExternalPortal("google_street_view");
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:bg-slate-800 hover:text-white"
      >
        <Eye className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span>{translations["contextMenu.googleStreetView"]}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void facade.openExternalPortal("google_satellite");
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:bg-slate-800 hover:text-white"
      >
        <Satellite className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
        <span>{translations["contextMenu.googleSatellite"]}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void facade.openExternalPortal("apple_maps");
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:bg-slate-800 hover:text-white"
      >
        <Compass className="h-3.5 w-3.5 shrink-0 text-sky-400" />
        <span>{translations["contextMenu.appleMaps"]}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void facade.openExternalPortal("flightradar24");
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:bg-slate-800 hover:text-white"
      >
        <Plane className="h-3.5 w-3.5 shrink-0 text-violet-400" />
        <span>{translations["contextMenu.flightRadar24"]}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void facade.inspectWeatherFromContextMenu();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:bg-slate-800 hover:text-white"
      >
        <CloudSun className="h-3.5 w-3.5 shrink-0 text-sky-300" />
        <span>{translations["weather.contextMenuAction"]}</span>
      </button>

      <div className="my-1 border-t border-slate-800" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void handleCopyCoordinates();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
      >
        <Copy className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span>{translations["contextMenu.copyCoordinates"]}</span>
      </button>
    </div>,
    document.body,
  );
}
