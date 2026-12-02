import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import {
  getMobileSheetHeightCss,
  resolveMobileSheetSnapAfterDrag,
  UI_Z_INDEX,
  type MobileSheetSnap,
} from "./ui-layout.ts";

export interface MobileBottomSheetProps {
  readonly snap: MobileSheetSnap;
  readonly onSnapChange: (nextSnap: MobileSheetSnap) => void;
  readonly peekContent: ReactNode;
  readonly expandedHeader?: ReactNode;
  readonly onClose?: () => void;
  readonly children: ReactNode;
  readonly ariaLabel: string;
  readonly expandAriaLabel: string;
  readonly collapseAriaLabel: string;
  readonly closeAriaLabel: string;
  readonly dragHandleAriaLabel: string;
  readonly zIndexClass?: string;
}

/**
 * Reusable three-state Mobile Bottom Sheet (`peek` / `half` / `expanded`) for
 * viewports `< 768px`. Supports touch-friendly vertical drag-to-snap gestures,
 * 44px minimum touch targets, and iPhone Home Indicator safe-area padding.
 */
export function MobileBottomSheet({
  snap,
  onSnapChange,
  peekContent,
  expandedHeader,
  onClose,
  children,
  ariaLabel,
  expandAriaLabel,
  collapseAriaLabel,
  closeAriaLabel,
  dragHandleAriaLabel,
  zIndexClass = UI_Z_INDEX.FLOATING_PANELS,
}: MobileBottomSheetProps) {
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const handleDragStart = (event: PointerEvent<HTMLDivElement>) => {
    // Allow direct taps on nested buttons inside the header without starting drag
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea")) {
      return;
    }

    activePointerIdRef.current = event.pointerId;
    dragStartYRef.current = event.clientY;
    setIsDragging(true);
    setDragOffsetPx(0);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic environments without pointer capture
    }
  };

  const handleDragMove = (event: PointerEvent<HTMLDivElement>) => {
    if (
      !isDragging ||
      dragStartYRef.current === null ||
      activePointerIdRef.current !== event.pointerId
    ) {
      return;
    }
    const deltaY = event.clientY - dragStartYRef.current;
    // Clamp rubber-band drag preview for smooth visual feedback
    const clamped = Math.max(-220, Math.min(240, deltaY));
    setDragOffsetPx(clamped);
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!isDragging || dragStartYRef.current === null) {
      return;
    }
    const deltaY = event.clientY - dragStartYRef.current;
    const viewportHeight =
      typeof window !== "undefined" ? window.innerHeight : 844;
    const nextSnap = resolveMobileSheetSnapAfterDrag(
      snap,
      deltaY,
      viewportHeight,
    );

    dragStartYRef.current = null;
    activePointerIdRef.current = null;
    setIsDragging(false);
    setDragOffsetPx(0);

    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic environments without pointer capture
    }

    if (nextSnap !== snap) {
      onSnapChange(nextSnap);
    }
  };

  const baseHeightCss = getMobileSheetHeightCss(snap);
  const liveHeightCss =
    isDragging && dragOffsetPx !== 0
      ? `clamp(calc(72px + var(--sab, 0px)), calc(${baseHeightCss} - ${dragOffsetPx}px), 90dvh)`
      : baseHeightCss;

  const isPeek = snap === "peek";

  const handleCycleHeight = () => {
    if (snap === "peek") {
      onSnapChange("half");
    } else if (snap === "half") {
      onSnapChange("expanded");
    } else {
      onSnapChange("half");
    }
  };

  return (
    <section
      role="region"
      aria-label={ariaLabel}
      data-testid="mobile-bottom-sheet"
      data-sheet-snap={snap}
      style={{
        height: liveHeightCss,
        paddingBottom: "var(--sab, 0px)",
      }}
      className={`fixed right-0 bottom-0 left-0 ${zIndexClass} flex flex-col overflow-hidden rounded-t-3xl border-t border-slate-700/85 bg-slate-900/96 shadow-[0_-12px_40px_rgba(2,6,23,0.72)] backdrop-blur-xl ${
        isDragging ? "" : "transition-[height] duration-200 ease-out"
      }`}
    >
      {/* Drag Handle Bar + Header */}
      <div
        onPointerDown={handleDragStart}
        onPointerMove={handleDragMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className="shrink-0 touch-none select-none"
      >
        <div
          aria-label={dragHandleAriaLabel}
          className="flex w-full cursor-grab items-center justify-center pt-2.5 pb-1 active:cursor-grabbing"
          onClick={() => {
            if (!isDragging) {
              onSnapChange(isPeek ? "half" : snap === "half" ? "expanded" : "peek");
            }
          }}
        >
          <span className="h-1.5 w-11 rounded-full bg-slate-600/90" />
        </div>

        {isPeek ? (
          <div className="flex min-h-[48px] items-center justify-between gap-2 px-3.5 pb-2">
            {peekContent}
          </div>
        ) : (
          <div className="flex min-h-[46px] items-center justify-between gap-2 border-b border-slate-800 px-3.5 pb-2">
            <div className="min-w-0 flex-1">{expandedHeader}</div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={handleCycleHeight}
                aria-label={
                  snap === "expanded" ? collapseAriaLabel : expandAriaLabel
                }
                className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-300 transition hover:bg-slate-800 hover:text-white active:bg-slate-700"
              >
                {snap === "expanded" ? (
                  <ChevronDown className="h-5 w-5" />
                ) : (
                  <ChevronUp className="h-5 w-5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onClose) {
                    onClose();
                  } else {
                    onSnapChange("peek");
                  }
                }}
                aria-label={closeAriaLabel}
                className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-300 transition hover:bg-slate-800 hover:text-white active:bg-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Sheet Body — isolated native vertical scroll */}
      {!isPeek && (
        <div
          data-testid="mobile-sheet-scroll-body"
          style={{
            WebkitOverflowScrolling: "touch",
            touchAction: "pan-y",
            overscrollBehaviorY: "contain",
            paddingBottom: "calc(28px + var(--sab, 0px))",
          }}
          className="mobile-sheet-scroll min-h-0 flex-1 overflow-y-auto"
        >
          {children}
        </div>
      )}
    </section>
  );
}
