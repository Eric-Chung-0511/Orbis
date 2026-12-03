import { Undo2, X } from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface UndoCameraJumpPillProps {
  readonly isMobile: boolean;
}

/**
 * Lightweight, non-intrusive floating pill (`Back / 回到剛才位置`) that appears
 * after programmatic camera jumps (map tap, search, random pick, or Smart View
 * Reset) and auto-dismisses after 12 seconds of inactivity.
 */
export function UndoCameraJumpPill({ isMobile }: UndoCameraJumpPillProps) {
  const facade = useWorldMapFacade();
  const { previousCameraState, translations, story, spatialTool } =
    useWorldMapSnapshot();

  if (
    !previousCameraState ||
    story.isActive ||
    spatialTool.mode !== "none"
  ) {
    return null;
  }

  return (
    <div
      data-testid="undo-camera-jump-pill"
      style={
        isMobile
          ? {
              top: "calc(max(env(safe-area-inset-top, 12px), 12px) + 74px)",
            }
          : {
              bottom: "84px",
            }
      }
      className={`pointer-events-auto absolute left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-sky-400/50 bg-slate-900/90 py-1 pr-1.5 pl-2.5 text-xs font-medium text-sky-100 shadow-xl backdrop-blur-md`}
    >
      <button
        type="button"
        data-testid="undo-camera-jump-button"
        onClick={() => facade.restorePreviousCamera()}
        aria-label={translations["camera.undoJumpAria"]}
        title={translations["camera.undoJumpAria"]}
        className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-1.5 text-sky-100 transition hover:text-white active:opacity-80"
      >
        <Undo2 className="h-3.5 w-3.5 shrink-0 text-sky-300" />
        <span className="whitespace-nowrap">
          {translations["camera.undoJumpLabel"]}
        </span>
      </button>

      <button
        type="button"
        data-testid="undo-camera-jump-dismiss"
        onClick={() => facade.dismissPreviousCameraUndo()}
        aria-label={translations["camera.undoJumpDismissAria"]}
        title={translations["camera.undoJumpDismissAria"]}
        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 active:bg-slate-700"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
