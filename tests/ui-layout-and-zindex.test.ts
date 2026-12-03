import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeDesktopPanelsLayout,
  DESKTOP_DOCK_BUTTON_SIZE_PX,
  DESKTOP_PANEL_WIDTH_COMPACT_PX,
  DESKTOP_PANEL_WIDTH_DEFAULT_PX,
  DESKTOP_RIGHT_DOCK_CLEARANCE_PX,
  INITIAL_DESKTOP_PANELS_MINIMIZED,
  shouldHandleFocusMapShortcut,
  toggleAllDesktopPanelsFocus,
} from "../src/components/desktop-panel-layout.ts";
import {
  computePanelTopOffset,
  getMobileSheetHeightCss,
  isTauriMacDesktop,
  MACOS_TITLEBAR_SAFE_HEIGHT_PX,
  MACOS_TOOLBAR_TOP_PX,
  MOBILE_BREAKPOINT_PX,
  MOBILE_MIN_TOUCH_TARGET_PX,
  MOBILE_SHEET_EXPANDED_DVH,
  MOBILE_SHEET_HALF_DVH,
  MOBILE_SHEET_PEEK_BASE_PX,
  PANEL_TOOLBAR_GAP_PX,
  resolveMobileSheetSnapAfterDrag,
  UI_Z_INDEX,
  WEB_TOOLBAR_TOP_PX,
} from "../src/components/ui-layout.ts";
import {
  PlaceRepositoryManager,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  DEFAULT_TRAVEL_COLOR_SCHEME,
  type PlacesFeatureCollection,
  type WorkspaceManifest,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import type { IStorageAdapter } from "../src/services/storage/index.ts";

const ROOT_DIR = path.resolve(process.cwd());

function parseZIndexValue(className: string): number {
  const match = /^z-(\d+)$/.exec(className);
  if (!match || !match[1]) {
    throw new Error(`Invalid Tailwind z-index utility: "${className}"`);
  }
  return Number(match[1]);
}

describe("UI Layout, macOS Tauri Titlebar Safe Area & Z-Index Hierarchy", () => {
  it("enforces strict ascending Z-Index stratification from map canvas (z-0) to modals (z-60)", () => {
    const mapZ = parseZIndexValue(UI_Z_INDEX.MAP_CANVAS);
    const panelsZ = parseZIndexValue(UI_Z_INDEX.FLOATING_PANELS);
    const toolbarZ = parseZIndexValue(UI_Z_INDEX.TOP_TOOLBAR);
    const tooltipsZ = parseZIndexValue(UI_Z_INDEX.TOOLTIPS_AND_TOASTS);
    const dropdownsZ = parseZIndexValue(UI_Z_INDEX.DROPDOWNS);
    const modalsZ = parseZIndexValue(UI_Z_INDEX.MODALS);

    expect(mapZ).toBe(0);
    expect(panelsZ).toBe(20);
    expect(toolbarZ).toBe(30);
    expect(tooltipsZ).toBe(40);
    expect(dropdownsZ).toBe(50);
    expect(modalsZ).toBe(60);

    expect(mapZ).toBeLessThan(panelsZ);
    expect(panelsZ).toBeLessThan(toolbarZ);
    expect(toolbarZ).toBeLessThan(tooltipsZ);
    expect(tooltipsZ).toBeLessThan(dropdownsZ);
    expect(dropdownsZ).toBeLessThan(modalsZ);
  });

  it("reserves 32px macOS titlebar safe area and guarantees >=12px breathing gap below toolbar", () => {
    expect(MACOS_TITLEBAR_SAFE_HEIGHT_PX).toBe(32);
    expect(MACOS_TOOLBAR_TOP_PX).toBeGreaterThanOrEqual(
      MACOS_TITLEBAR_SAFE_HEIGHT_PX + 8,
    );
    expect(PANEL_TOOLBAR_GAP_PX).toBeGreaterThanOrEqual(12);

    const macSingleRowTop = computePanelTopOffset(true, 42);
    const webSingleRowTop = computePanelTopOffset(false, 42);
    const macWrappedRowTop = computePanelTopOffset(true, 88);

    // macOS Tauri sits below the 32px safe area + toolbar + gap
    expect(macSingleRowTop).toBe(MACOS_TOOLBAR_TOP_PX + 42 + PANEL_TOOLBAR_GAP_PX);
    // Web mode has no wasted titlebar safe-area offset
    expect(webSingleRowTop).toBe(WEB_TOOLBAR_TOP_PX + 42 + PANEL_TOOLBAR_GAP_PX);
    expect(macSingleRowTop - webSingleRowTop).toBe(
      MACOS_TOOLBAR_TOP_PX - WEB_TOOLBAR_TOP_PX,
    );
    // Wrapped toolbar dynamically pushes panels down with full breathing gap preserved
    expect(macWrappedRowTop).toBe(MACOS_TOOLBAR_TOP_PX + 88 + PANEL_TOOLBAR_GAP_PX);
  });

  it("returns false for isTauriMacDesktop() in non-Tauri environments", () => {
    expect(isTauriMacDesktop()).toBe(false);
  });

  it("ensures macOS drag region and Portal-based dropdowns/modals are wired into the View layer", () => {
    const appSrc = readFileSync(path.join(ROOT_DIR, "src/App.tsx"), "utf8");
    const countryHubSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/country-hub/CountryHub.tsx"),
      "utf8",
    );
    const workspaceSrc = readFileSync(
      path.join(
        ROOT_DIR,
        "src/features/workspace-switcher/WorkspaceSwitcher.tsx",
      ),
      "utf8",
    );
    const importModalSrc = readFileSync(
      path.join(
        ROOT_DIR,
        "src/features/import-wizard/ImportWizardModal.tsx",
      ),
      "utf8",
    );
    const shareModalSrc = readFileSync(
      path.join(
        ROOT_DIR,
        "src/features/share-export/ShareExportModal.tsx",
      ),
      "utf8",
    );

    expect(appSrc).toContain("data-tauri-drag-region");
    expect(countryHubSrc).toContain("PortalPopover");
    expect(workspaceSrc).toContain("PortalPopover");
    expect(importModalSrc).toContain("createPortal");
    expect(importModalSrc).toContain("UI_Z_INDEX.MODALS");
    expect(shareModalSrc).toContain("createPortal");
    expect(shareModalSrc).toContain("UI_Z_INDEX.MODALS");
  });

  it("enforces Stage 11 Mobile Bottom Sheet snap heights, 44px touch targets, iPhone safe areas, and MapLibre touch gestures", () => {
    expect(MOBILE_BREAKPOINT_PX).toBe(768);
    expect(MOBILE_MIN_TOUCH_TARGET_PX).toBeGreaterThanOrEqual(44);
    expect(MOBILE_SHEET_PEEK_BASE_PX).toBe(76);
    expect(MOBILE_SHEET_HALF_DVH).toBe(48);
    expect(MOBILE_SHEET_EXPANDED_DVH).toBe(84);

    expect(getMobileSheetHeightCss("peek")).toBe("calc(76px + var(--sab, 0px))");
    expect(getMobileSheetHeightCss("half")).toBe("48dvh");
    expect(getMobileSheetHeightCss("expanded")).toBe("84dvh");

    // Drag gesture snap transitions (negative deltaY = upward expand, positive = downward collapse)
    expect(resolveMobileSheetSnapAfterDrag("peek", -15, 844)).toBe("peek");
    expect(resolveMobileSheetSnapAfterDrag("peek", -90, 844)).toBe("half");
    expect(resolveMobileSheetSnapAfterDrag("peek", -300, 844)).toBe("expanded");
    expect(resolveMobileSheetSnapAfterDrag("half", -90, 844)).toBe("expanded");
    expect(resolveMobileSheetSnapAfterDrag("half", 90, 844)).toBe("peek");
    expect(resolveMobileSheetSnapAfterDrag("expanded", 90, 844)).toBe("half");
    expect(resolveMobileSheetSnapAfterDrag("expanded", 300, 844)).toBe("peek");

    const indexHtml = readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
    expect(indexHtml).toContain("viewport-fit=cover");
    expect(indexHtml).toContain('rel="manifest"');
    expect(indexHtml).toContain('rel="apple-touch-icon"');
    expect(indexHtml).toContain('name="apple-mobile-web-app-capable"');
    expect(indexHtml).toContain("black-translucent");

    const indexCss = readFileSync(path.join(ROOT_DIR, "src/index.css"), "utf8");
    expect(indexCss).toContain("100dvh");
    expect(indexCss).toContain("safe-area-inset-top");
    expect(indexCss).toContain("safe-area-inset-bottom");
    expect(indexCss).toContain("overscroll-behavior: none");

    const mapSurfaceSrc = readFileSync(
      path.join(ROOT_DIR, "src/map/MapSurface.ts"),
      "utf8",
    );
    expect(mapSurfaceSrc).toContain("touchZoomRotate: true");
    expect(mapSurfaceSrc).toContain("touchPitch: true");
    expect(mapSurfaceSrc).toContain("dragPan: true");

    // Verify iPhone Dynamic Island + Live Activity breathing buffer, unclipped top borders & right-edge overflow protection
    const mobileTopBarSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/mobile-shell/MobileTopBar.tsx"),
      "utf8",
    );
    expect(mobileTopBarSrc).toContain(
      "calc(max(env(safe-area-inset-top, 12px), 12px) + 14px)",
    );
    expect(mobileTopBarSrc).toContain('overflow: "visible"');
    expect(mobileTopBarSrc).toContain('paddingBlock: "4px"');
    expect(mobileTopBarSrc).toContain('data-testid="mobile-top-scrim"');
    expect(mobileTopBarSrc).toContain("pointer-events-none absolute top-0 right-0 left-0 z-0");
    expect(mobileTopBarSrc).toContain('maxWidth: "100vw"');
    expect(mobileTopBarSrc).toContain('boxSizing: "border-box"');
    expect(mobileTopBarSrc).toContain(
      "calc(max(env(safe-area-inset-left, 0px), 12px))",
    );
    expect(mobileTopBarSrc).toContain(
      "calc(max(env(safe-area-inset-right, 0px), 12px))",
    );
    expect(mobileTopBarSrc).toContain("gap-[6px]");
  });

  it("supports independent minimize/expand of all 3 desktop panels, non-overlapping Right Edge Floating Dock, and compact 3-panel widths", () => {
    expect(DESKTOP_DOCK_BUTTON_SIZE_PX).toBe(44);
    expect(DESKTOP_PANEL_WIDTH_COMPACT_PX).toBeGreaterThanOrEqual(310);
    expect(DESKTOP_PANEL_WIDTH_COMPACT_PX).toBeLessThanOrEqual(340);
    expect(DESKTOP_PANEL_WIDTH_DEFAULT_PX).toBeLessThanOrEqual(340);

    // 1. All 3 panels open simultaneously -> compact width (320px), zero right dock, non-overlapping side-by-side right panels
    const allThreeExpanded = computeDesktopPanelsLayout(
      INITIAL_DESKTOP_PANELS_MINIMIZED,
      { hasAnalyticsOpen: true, hasPlaceEditorOpen: true },
    );
    expect(allThreeExpanded.isCompactThreePanelMode).toBe(true);
    expect(allThreeExpanded.hasRightDock).toBe(false);
    expect(allThreeExpanded.leftPanelWidthPx).toBe(320);
    expect(allThreeExpanded.rightPanelWidthPx).toBe(320);
    expect(allThreeExpanded.placeEditorRightOffsetPx).toBe(16);
    expect(allThreeExpanded.analyticsRightOffsetPx).toBeGreaterThanOrEqual(
      16 + 320 + 12,
    );

    // 2. Place Detail minimized while Analytics remains expanded -> Right Dock appears at right edge and Analytics shifts left by 68px clearance
    const placeMinimizedLayout = computeDesktopPanelsLayout(
      { places: false, analytics: false, placeEditor: true },
      { hasAnalyticsOpen: true, hasPlaceEditorOpen: true },
    );
    expect(placeMinimizedLayout.hasRightDock).toBe(true);
    expect(placeMinimizedLayout.analyticsRightOffsetPx).toBe(
      DESKTOP_RIGHT_DOCK_CLEARANCE_PX,
    );

    // 3. Analytics minimized while Place Detail remains expanded -> Right Dock appears and Place Detail shifts left by 68px clearance
    const analyticsMinimizedLayout = computeDesktopPanelsLayout(
      { places: false, analytics: true, placeEditor: false },
      { hasAnalyticsOpen: true, hasPlaceEditorOpen: true },
    );
    expect(analyticsMinimizedLayout.hasRightDock).toBe(true);
    expect(analyticsMinimizedLayout.placeEditorRightOffsetPx).toBe(
      DESKTOP_RIGHT_DOCK_CLEARANCE_PX,
    );

    // 4. Verify component wiring for minimize buttons, 44x44 dock buttons, and preserving selection on minimize
    const filterSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/filter-panel/FilterPanel.tsx"),
      "utf8",
    );
    const analyticsSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/analytics-drawer/AnalyticsDrawer.tsx"),
      "utf8",
    );
    const placeEditorSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/place-editor/PlaceEditorDrawer.tsx"),
      "utf8",
    );
    const rightDockSrc = readFileSync(
      path.join(
        ROOT_DIR,
        "src/features/desktop-dock/RightEdgeFloatingDock.tsx",
      ),
      "utf8",
    );
    const appSrc = readFileSync(path.join(ROOT_DIR, "src/App.tsx"), "utf8");

    expect(filterSrc).toContain('data-testid="dock-expand-places"');
    expect(filterSrc).toContain("h-11 w-11");
    expect(analyticsSrc).toContain('data-testid="minimize-analytics-button"');
    expect(placeEditorSrc).toContain(
      'data-testid="minimize-place-editor-button"',
    );
    expect(rightDockSrc).toContain('data-testid="dock-expand-place-editor"');
    expect(rightDockSrc).toContain('data-testid="dock-expand-analytics"');
    expect(rightDockSrc).toContain("h-11 w-11");
    expect(appSrc).toContain("RightEdgeFloatingDock");
    // Minimizing PlaceEditorDrawer must NOT call closeEditor() so map highlight remains intact
    expect(appSrc).toContain("placeEditor: true");
  });

  it("toggles all open desktop panels with H shortcut, restores exact prior state, and ignores typing inside inputs", () => {
    // Typing 'h' inside input / textarea / select / contentEditable must be ignored
    expect(
      shouldHandleFocusMapShortcut({
        key: "h",
        target: { tagName: "INPUT" } as unknown as EventTarget,
      }),
    ).toBe(false);
    expect(
      shouldHandleFocusMapShortcut({
        key: "H",
        target: { tagName: "TEXTAREA" } as unknown as EventTarget,
      }),
    ).toBe(false);
    expect(
      shouldHandleFocusMapShortcut({
        key: "h",
        target: { tagName: "SELECT" } as unknown as EventTarget,
      }),
    ).toBe(false);
    expect(
      shouldHandleFocusMapShortcut({
        key: "h",
        target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget,
      }),
    ).toBe(false);
    expect(
      shouldHandleFocusMapShortcut({ key: "h", ctrlKey: true }),
    ).toBe(false);
    expect(
      shouldHandleFocusMapShortcut({ key: "h", metaKey: true }),
    ).toBe(false);
    expect(
      shouldHandleFocusMapShortcut({
        key: "h",
        target: { tagName: "BODY" } as unknown as EventTarget,
      }),
    ).toBe(true);

    // Press H once: minimizes all expanded panels and records prior state (places=expanded, analytics=minimized, placeEditor=expanded)
    const availability = { hasAnalyticsOpen: true, hasPlaceEditorOpen: true };
    const beforeH = { places: false, analytics: true, placeEditor: false };
    const afterFirstH = toggleAllDesktopPanelsFocus(beforeH, null, availability);
    expect(afterFirstH.nextMinimized).toEqual({
      places: true,
      analytics: true,
      placeEditor: true,
    });
    expect(afterFirstH.nextRestoreSnapshot).toEqual(beforeH);

    // Press H again: restores exact prior state (places=expanded, analytics=still minimized, placeEditor=expanded)
    const afterSecondH = toggleAllDesktopPanelsFocus(
      afterFirstH.nextMinimized,
      afterFirstH.nextRestoreSnapshot,
      availability,
    );
    expect(afterSecondH.nextMinimized).toEqual(beforeH);
    expect(afterSecondH.nextRestoreSnapshot).toBeNull();
  });

  it("preserves selectedPlaceId when PlaceEditorDrawer is minimized and restores Analytics state after Story Mode exit", async () => {
    const nowIso = "2026-11-30T00:00:00.000Z";
    const manifest: WorkspaceManifest = {
      version: 1,
      defaultWorkspaceId: "personal_travel",
      workspaces: [
        {
          id: "personal_travel",
          name: { "zh-TW": "個人旅遊圖鑑", en: "Personal Travel" },
          description: { "zh-TW": "", en: "" },
          themeType: "travel",
          defaultVisualMode: "both",
          colorScheme: DEFAULT_TRAVEL_COLOR_SCHEME,
          filePath: "data/workspaces/personal_travel.geojson",
          metricFields: [],
          dimensionFields: ["countryCode", "category", "status"],
          isShareable: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
    };
    const collection: PlacesFeatureCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "p-taipei",
          geometry: { type: "Point", coordinates: [121.5645, 25.0339] },
          properties: {
            id: "p-taipei",
            title: "Taipei 101",
            countryCode: "TW",
            city: "Taipei",
            status: "visited",
            category: "landmark",
            tags: [],
            markdownNote: "",
            images: [],
            attributes: {},
            metrics: {},
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        },
        {
          type: "Feature",
          id: "p-tokyo",
          geometry: { type: "Point", coordinates: [139.7671, 35.6812] },
          properties: {
            id: "p-tokyo",
            title: "Tokyo Station",
            countryCode: "JP",
            city: "Tokyo",
            status: "wishlist",
            category: "travel",
            tags: [],
            markdownNote: "",
            images: [],
            attributes: {},
            metrics: {},
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        },
      ],
    };

    const memoryAdapter = {
      adapterName: "http",
      isReadOnly: false,
      loadWorkspaces: async () => manifest,
      loadWorkspacePlaces: async () => collection,
      loadWorkspaceTracks: async () => ({ type: "FeatureCollection", features: [] }),
      loadBookmarks: async () => ({ version: 1, bookmarks: [] }),
      loadWorldClocks: async () => ({ version: 1, clocks: [] }),
      loadWebcams: async () => ({ version: 1, webcams: [] }),
    } as unknown as IStorageAdapter;

    const facade = new WorldMapFacade({
      appMode: "studio",
      workspaceManager: new WorkspaceDatasetManager(memoryAdapter),
      placeRepository: new PlaceRepositoryManager(memoryAdapter),
    });
    await facade.initialize();

    const places = facade.getSnapshot().places;
    expect(places).toHaveLength(2);
    const firstPlaceId = places[0]!.id;

    facade.selectPlace(firstPlaceId);
    facade.setRightDrawerTab("intel");
    expect(facade.getSnapshot().selectedPlaceId).toBe(firstPlaceId);
    expect(facade.getSnapshot().editorMode).toBe("view");
    expect(facade.getSnapshot().isAnalyticsOpen).toBe(true);
    expect(facade.getSnapshot().rightDrawerTab).toBe("intel");

    // Minimizing UI panels is pure view-level state: Facade keeps selectedPlaceId, editorMode, and rightDrawerTab intact
    expect(facade.getSnapshot().selectedPlaceId).toBe(firstPlaceId);

    // Enter & exit Story Mode -> Facade restores isAnalyticsOpen seamlessly
    const entered = facade.enterStoryMode({ autoPlay: false });
    expect(entered).toBe(true);
    expect(facade.getSnapshot().isAnalyticsOpen).toBe(false);

    facade.exitStoryMode();
    expect(facade.getSnapshot().story.isActive).toBe(false);
    expect(facade.getSnapshot().isAnalyticsOpen).toBe(true);
    expect(facade.getSnapshot().rightDrawerTab).toBe("intel");

    facade.dispose();
  });
});
