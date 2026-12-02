/**
 * Pure View-layer layout & minimize-state helpers for Desktop (`>= 768px`)
 * independent panel minimization, Right Edge Floating Dock positioning, and
 * the `H` focus-map keyboard shortcut.
 *
 * Kept framework-agnostic so state transitions and positioning rules are
 * directly unit-testable in Vitest without DOM/MapLibre overhead.
 */

export const DESKTOP_DOCK_BUTTON_SIZE_PX = 44;
export const DESKTOP_EDGE_INSET_PX = 16;
export const DESKTOP_DOCK_GAP_PX = 8;
/** Horizontal clearance reserved when the Right Edge Floating Dock is visible. */
export const DESKTOP_RIGHT_DOCK_CLEARANCE_PX =
  DESKTOP_EDGE_INSET_PX + DESKTOP_DOCK_BUTTON_SIZE_PX + DESKTOP_DOCK_GAP_PX; // 68px

export const DESKTOP_PANEL_WIDTH_DEFAULT_PX = 340;
export const DESKTOP_PANEL_WIDTH_COMPACT_PX = 320;
export const DESKTOP_PANEL_PAIR_GAP_PX = 12;

export interface DesktopPanelsMinimizedState {
  readonly places: boolean;
  readonly analytics: boolean;
  readonly placeEditor: boolean;
}

export interface DesktopPanelsAvailability {
  readonly hasAnalyticsOpen: boolean;
  readonly hasPlaceEditorOpen: boolean;
}

export interface DesktopFocusToggleResult {
  readonly nextMinimized: DesktopPanelsMinimizedState;
  readonly nextRestoreSnapshot: DesktopPanelsMinimizedState | null;
}

export interface DesktopRightPanelsLayout {
  readonly isCompactThreePanelMode: boolean;
  readonly leftPanelWidthPx: number;
  readonly rightPanelWidthPx: number;
  readonly hasRightDock: boolean;
  readonly placeEditorRightOffsetPx: number;
  readonly analyticsRightOffsetPx: number;
}

export const INITIAL_DESKTOP_PANELS_MINIMIZED: DesktopPanelsMinimizedState = {
  places: false,
  analytics: false,
  placeEditor: false,
};

/**
 * Computes whether a keyboard event represents the bare `H` focus-map
 * shortcut while ignoring keystrokes typed inside form fields or contenteditable
 * elements, as well as modified shortcuts (Cmd/Ctrl/Alt + H).
 */
export function shouldHandleFocusMapShortcut(event: {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly target?: EventTarget | null;
}): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  if (event.key.toLowerCase() !== "h") {
    return false;
  }

  const target = event.target as
    | {
        readonly tagName?: string;
        readonly isContentEditable?: boolean;
      }
    | null
    | undefined;

  if (target) {
    const tag = (target.tagName ?? "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      return false;
    }
    if (target.isContentEditable) {
      return false;
    }
  }

  return true;
}

/**
 * Toggles all currently open desktop panels between minimized (map-focus mode)
 * and their previously expanded state when the user presses `H`.
 */
export function toggleAllDesktopPanelsFocus(
  current: DesktopPanelsMinimizedState,
  restoreSnapshot: DesktopPanelsMinimizedState | null,
  availability: DesktopPanelsAvailability,
): DesktopFocusToggleResult {
  const isPlacesExpanded = !current.places;
  const isAnalyticsExpanded =
    availability.hasAnalyticsOpen && !current.analytics;
  const isEditorExpanded =
    availability.hasPlaceEditorOpen && !current.placeEditor;

  const anyExpanded =
    isPlacesExpanded || isAnalyticsExpanded || isEditorExpanded;

  if (anyExpanded) {
    return {
      nextMinimized: {
        places: true,
        analytics: availability.hasAnalyticsOpen ? true : current.analytics,
        placeEditor: availability.hasPlaceEditorOpen
          ? true
          : current.placeEditor,
      },
      nextRestoreSnapshot: { ...current },
    };
  }

  if (restoreSnapshot) {
    return {
      nextMinimized: {
        places: restoreSnapshot.places,
        analytics: availability.hasAnalyticsOpen
          ? restoreSnapshot.analytics
          : false,
        placeEditor: availability.hasPlaceEditorOpen
          ? restoreSnapshot.placeEditor
          : false,
      },
      nextRestoreSnapshot: null,
    };
  }

  return {
    nextMinimized: {
      places: false,
      analytics: false,
      placeEditor: false,
    },
    nextRestoreSnapshot: null,
  };
}

/**
 * Computes non-overlapping desktop widths and right offsets for the three
 * panels and the Right Edge Floating Dock:
 * - When all 3 panels are expanded simultaneously, narrows panel widths to
 *   320px (within 310–340px) to preserve central map viewport visibility.
 * - Whenever either right-side panel is minimized to the Right Edge Floating
 *   Dock, shifts any expanded right panel left by 68px so the 44x44 dock icon
 *   is never occluded.
 */
export function computeDesktopPanelsLayout(
  minimized: DesktopPanelsMinimizedState,
  availability: DesktopPanelsAvailability,
): DesktopRightPanelsLayout {
  const placesExpanded = !minimized.places;
  const analyticsExpanded =
    availability.hasAnalyticsOpen && !minimized.analytics;
  const placeEditorExpanded =
    availability.hasPlaceEditorOpen && !minimized.placeEditor;

  const analyticsMinimized =
    availability.hasAnalyticsOpen && minimized.analytics;
  const placeEditorMinimized =
    availability.hasPlaceEditorOpen && minimized.placeEditor;

  const hasRightDock = analyticsMinimized || placeEditorMinimized;
  const isCompactThreePanelMode =
    placesExpanded && analyticsExpanded && placeEditorExpanded;

  const leftPanelWidthPx = isCompactThreePanelMode
    ? DESKTOP_PANEL_WIDTH_COMPACT_PX
    : DESKTOP_PANEL_WIDTH_COMPACT_PX;
  const rightPanelWidthPx = isCompactThreePanelMode
    ? DESKTOP_PANEL_WIDTH_COMPACT_PX
    : DESKTOP_PANEL_WIDTH_DEFAULT_PX;

  const rightBaseOffsetPx = hasRightDock
    ? DESKTOP_RIGHT_DOCK_CLEARANCE_PX
    : DESKTOP_EDGE_INSET_PX;

  const placeEditorRightOffsetPx = rightBaseOffsetPx;
  const analyticsRightOffsetPx = placeEditorExpanded
    ? placeEditorRightOffsetPx + rightPanelWidthPx + DESKTOP_PANEL_PAIR_GAP_PX
    : rightBaseOffsetPx;

  return {
    isCompactThreePanelMode,
    leftPanelWidthPx,
    rightPanelWidthPx,
    hasRightDock,
    placeEditorRightOffsetPx,
    analyticsRightOffsetPx,
  };
}
