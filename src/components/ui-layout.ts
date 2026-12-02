/**
 * UI Layout & Z-Index Layer Constants for the ultra-thin React 19 View layer.
 * Keeps macOS Tauri safe-area sizing and stacking hierarchy consistent across
 * all floating controls without touching Layer 1-3 architecture logic.
 */

export const MACOS_TITLEBAR_SAFE_HEIGHT_PX = 32;
export const MACOS_TOOLBAR_TOP_PX = 42;
export const WEB_TOOLBAR_TOP_PX = 16;
export const PANEL_TOOLBAR_GAP_PX = 16;
export const DEFAULT_TOOLBAR_ROW_HEIGHT_PX = 42;

/**
 * Responsive breakpoint & touch target sizing for Stage 11 Mobile Bottom Sheet
 * and iPhone PWA support. Desktop layout (`>= 768px`) remains completely unchanged.
 */
export const MOBILE_BREAKPOINT_PX = 768;
export const MOBILE_MIN_TOUCH_TARGET_PX = 44;

export const MOBILE_SHEET_SNAP_POINTS = ["peek", "half", "expanded"] as const;
export type MobileSheetSnap = (typeof MOBILE_SHEET_SNAP_POINTS)[number];

export const MOBILE_SHEET_PEEK_BASE_PX = 76;
export const MOBILE_SHEET_HALF_DVH = 48;
export const MOBILE_SHEET_EXPANDED_DVH = 84;

/**
 * Unified bottom safe inset (in px) reserved below all left/right floating panels
 * and cards so they never overlap the centered bottom toolbar or the bottom-right
 * 3D CameraControlDock + attribution bar.
 */
export const PANEL_BOTTOM_SAFE_OFFSET_PX = 116;

/**
 * Canonical Z-Index layering scale documented in ARCHITECTURE.md.
 * Every floating UI layer must adhere to these strata to eliminate occlusion.
 */
export const UI_Z_INDEX = {
  MAP_CANVAS: "z-0",
  FLOATING_PANELS: "z-20",
  TOP_TOOLBAR: "z-30",
  TOOLTIPS_AND_TOASTS: "z-40",
  DROPDOWNS: "z-50",
  MODALS: "z-60",
} as const;

/**
 * Detects whether the frontend is executing inside the Tauri v2 macOS desktop
 * WebView where `titleBarStyle: "Overlay"` places native window traffic-light
 * controls over the top 32px of the viewport.
 *
 * Returns `false` in standard Web browsers (Chrome / Safari / Firefox / Viewer
 * static hosting) so no unnecessary top margin is reserved.
 */
export function isTauriMacDesktop(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  const hasTauriRuntime =
    "__TAURI_INTERNALS__" in window || "__TAURI__" in window;
  if (!hasTauriRuntime) {
    return false;
  }

  const nav = window.navigator as Navigator & {
    readonly userAgentData?: { readonly platform?: string };
  };
  const platformString =
    nav.userAgentData?.platform ?? nav.platform ?? nav.userAgent ?? "";

  return /mac/i.test(platformString);
}

/**
 * Computes the top offset (in px) for side panels and collapsed panel toggles
 * so they always sit cleanly below the top navigation toolbar with breathing room.
 */
export function computePanelTopOffset(
  isTauriMac: boolean,
  measuredToolbarHeightPx?: number,
): number {
  const toolbarTop = isTauriMac ? MACOS_TOOLBAR_TOP_PX : WEB_TOOLBAR_TOP_PX;
  const toolbarHeight =
    measuredToolbarHeightPx && measuredToolbarHeightPx > 0
      ? Math.ceil(measuredToolbarHeightPx)
      : DEFAULT_TOOLBAR_ROW_HEIGHT_PX;
  return toolbarTop + toolbarHeight + PANEL_TOOLBAR_GAP_PX;
}

/**
 * Returns the CSS height expression for a Mobile Bottom Sheet snap point,
 * respecting the iPhone Home Indicator safe area (`--sab`) in peek mode.
 */
export function getMobileSheetHeightCss(snap: MobileSheetSnap): string {
  switch (snap) {
    case "peek":
      return `calc(${MOBILE_SHEET_PEEK_BASE_PX}px + var(--sab, 0px))`;
    case "half":
      return `${MOBILE_SHEET_HALF_DVH}dvh`;
    case "expanded":
      return `${MOBILE_SHEET_EXPANDED_DVH}dvh`;
  }
}

/**
 * Resolves the target Mobile Bottom Sheet snap point after a vertical drag
 * gesture. Negative `deltaY` means dragging upward (expanding); positive
 * `deltaY` means dragging downward (collapsing).
 */
export function resolveMobileSheetSnapAfterDrag(
  currentSnap: MobileSheetSnap,
  deltaY: number,
  viewportHeightPx: number,
): MobileSheetSnap {
  const safeViewport = Math.max(320, viewportHeightPx);
  const stepThresholdPx = Math.max(40, Math.min(84, safeViewport * 0.08));
  const jumpThresholdPx = Math.max(150, safeViewport * 0.28);

  if (Math.abs(deltaY) < stepThresholdPx) {
    return currentSnap;
  }

  // Dragging upward (negative deltaY) -> expand
  if (deltaY < 0) {
    if (currentSnap === "peek") {
      return Math.abs(deltaY) >= jumpThresholdPx ? "expanded" : "half";
    }
    return "expanded";
  }

  // Dragging downward (positive deltaY) -> collapse
  if (currentSnap === "expanded") {
    return deltaY >= jumpThresholdPx ? "peek" : "half";
  }
  return "peek";
}
