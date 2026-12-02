import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { UI_Z_INDEX } from "./ui-layout.ts";

interface PortalPopoverProps {
  readonly isOpen: boolean;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly placement?: "bottom" | "top";
  readonly offsetY?: number;
  readonly viewportPadding?: number;
  readonly className?: string;
  readonly role?: string;
  readonly ariaLabel?: string;
  readonly children: ReactNode;
}

interface PopoverPosition {
  readonly top?: number;
  readonly bottom?: number;
  readonly left: number;
  readonly maxWidth: number;
}

/**
 * Renders floating dropdown menus directly into `document.body` via React Portal
 * at `z-50`, escaping any ancestor `overflow` or `backdrop-filter` stacking context.
 * Supports both downward (`placement="bottom"`) and upward (`placement="top"`)
 * opening, and automatically closes on outside clicks and the Escape key.
 */
export function PortalPopover({
  isOpen,
  anchorRef,
  onClose,
  placement = "bottom",
  offsetY = 8,
  viewportPadding = 16,
  className = "",
  role = "dialog",
  ariaLabel,
  children,
}: PortalPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) {
      return;
    }

    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const maxWidth = Math.max(200, viewportWidth - viewportPadding * 2);
    const measuredWidth = popoverRef.current?.offsetWidth ?? 0;

    let left = rect.left;
    if (measuredWidth > 0 && left + measuredWidth > viewportWidth - viewportPadding) {
      left = Math.max(
        viewportPadding,
        viewportWidth - viewportPadding - measuredWidth,
      );
    } else {
      left = Math.max(viewportPadding, left);
    }

    if (placement === "top") {
      const bottom = Math.max(
        viewportPadding,
        Math.round(viewportHeight - rect.top + offsetY),
      );
      setPosition({
        bottom,
        left: Math.round(left),
        maxWidth,
      });
      return;
    }

    const top = Math.round(rect.bottom + offsetY);
    setPosition({
      top,
      left: Math.round(left),
      maxWidth,
    });
  }, [anchorRef, offsetY, placement, viewportPadding]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setPosition(null);
      return;
    }

    updatePosition();
    // Re-measure on the next animation frame once popover width is painted.
    const rafId = window.requestAnimationFrame(updatePosition);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) {
        return;
      }
      if (popoverRef.current?.contains(target)) {
        return;
      }
      if (anchorRef.current?.contains(target)) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("mousedown", handlePointerDown, true);
    document.addEventListener("touchstart", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("mousedown", handlePointerDown, true);
      document.removeEventListener("touchstart", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, anchorRef, onClose, updatePosition]);

  if (!isOpen || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={popoverRef}
      role={role}
      aria-label={ariaLabel}
      className={`fixed ${UI_Z_INDEX.DROPDOWNS} ${className}`}
      style={{
        ...(position?.bottom !== undefined
          ? { bottom: `${position.bottom}px` }
          : { top: position?.top !== undefined ? `${position.top}px` : "-9999px" }),
        left: position ? `${position.left}px` : "-9999px",
        maxWidth: position ? `${position.maxWidth}px` : "calc(100vw - 2rem)",
        visibility: position ? "visible" : "hidden",
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
