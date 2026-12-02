import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AtomicFileStore } from "../server/AtomicFileStore.ts";
import {
  LiveWebcamCoordinator,
  WEBCAM_SNAPSHOT_REFRESH_INTERVAL_MS,
} from "../src/coordinators/index.ts";
import {
  DEFAULT_LIVE_WEBCAMS,
  normalizeYoutubeNoCookieEmbedUrl,
  ReadOnlyModeError,
  validatePublicWebcamUrl,
  type CreateLiveWebcamInput,
  type LiveWebcamItem,
  type UpdateLiveWebcamInput,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  WEBCAMS_CIRCLE_LAYER_ID,
  WEBCAMS_SOURCE_ID,
  WebcamLayerRenderer,
} from "../src/map/index.ts";
import {
  StaticSnapshotAdapter,
  type IStorageAdapter,
} from "../src/services/storage/index.ts";

function createInMemoryWebcamStorage(
  initial: readonly LiveWebcamItem[] = DEFAULT_LIVE_WEBCAMS,
  isReadOnly = false,
): IStorageAdapter {
  let store: LiveWebcamItem[] = [...initial];
  return {
    adapterName: isReadOnly ? "static_snapshot" : "http",
    isReadOnly,
    loadWorkspaceManifest: vi.fn(),
    createWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    importPlaces: vi.fn(),
    loadWorkspacePlaces: vi.fn(),
    createPlace: vi.fn(),
    updatePlace: vi.fn(),
    deletePlace: vi.fn(),
    clearWorkspacePlaces: vi.fn(),
    setAllWorkspacePlacesStatus: vi.fn(),
    loadWebcams: async () => [...store],
    createWebcam: async (input: CreateLiveWebcamInput) => {
      if (isReadOnly) throw new ReadOnlyModeError("addCustomWebcam");
      const created: LiveWebcamItem = {
        ...input,
        id: input.id ?? `cam_custom_${store.length + 1}`,
        isCustom: true,
      };
      store = [...store, created];
      return created;
    },
    updateWebcam: async (id: string, patch: UpdateLiveWebcamInput) => {
      if (isReadOnly) throw new ReadOnlyModeError("updateWebcam");
      const target = store.find((item) => item.id === id);
      if (!target) throw new Error(`Webcam "${id}" not found`);
      const updated: LiveWebcamItem = {
        ...target,
        ...patch,
        id: target.id,
        isCustom: target.isCustom,
      };
      store = store.map((item) => (item.id === id ? updated : item));
      return updated;
    },
    deleteWebcam: async (id: string) => {
      if (isReadOnly) throw new ReadOnlyModeError("deleteCustomWebcam");
      store = store.filter((item) => item.id !== id);
      return id;
    },
  };
}

describe("Stage 10C: Legal Public Live City Webcams", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("enforces strict public HTTPS URL validation and blocks private LAN / loopback / non-HTTPS URLs", () => {
    expect(
      validatePublicWebcamUrl("https://www.earthcam.com/usa/newyork/timessquare/"),
    ).toBe("https://www.earthcam.com/usa/newyork/timessquare/");

    const blockedUrls = [
      "http://www.earthcam.com/usa/newyork/timessquare/",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<h1>x</h1>",
      "https://localhost/cam",
      "https://127.0.0.1/stream",
      "https://10.0.0.5/cam.jpg",
      "https://192.168.1.100/cam.jpg",
      "https://172.16.0.8/cam.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://admin:secret@www.earthcam.com/cam",
      "https://intranet/cam",
    ];

    for (const url of blockedUrls) {
      expect(() => validatePublicWebcamUrl(url), `Should reject ${url}`).toThrow();
    }
  });

  it("normalizes YouTube watch/live/short/embed URLs strictly to youtube-nocookie.com/embed/", () => {
    expect(
      normalizeYoutubeNoCookieEmbedUrl(
        "https://www.youtube.com/watch?v=Ndo_8RuefH4",
      ),
    ).toBe("https://www.youtube-nocookie.com/embed/Ndo_8RuefH4?rel=0&modestbranding=1");

    expect(
      normalizeYoutubeNoCookieEmbedUrl("https://www.youtube.com/live/z_fY1pj1VBw"),
    ).toBe("https://www.youtube-nocookie.com/embed/z_fY1pj1VBw?rel=0&modestbranding=1");

    expect(
      normalizeYoutubeNoCookieEmbedUrl("https://youtu.be/j2L_559F0S8"),
    ).toBe("https://www.youtube-nocookie.com/embed/j2L_559F0S8?rel=0&modestbranding=1");

    expect(
      normalizeYoutubeNoCookieEmbedUrl(
        "https://www.youtube-nocookie.com/embed/live_stream?channel=UCGCZAYq5Xxojl_tSXcVJhiQ",
      ),
    ).toBe(
      "https://www.youtube-nocookie.com/embed/live_stream?channel=UCGCZAYq5Xxojl_tSXcVJhiQ&rel=0&modestbranding=1",
    );

    expect(
      normalizeYoutubeNoCookieEmbedUrl("https://www.earthcam.com/usa/newyork/timessquare/"),
    ).toBeNull();
    expect(
      normalizeYoutubeNoCookieEmbedUrl("http://www.youtube.com/watch?v=Ndo_8RuefH4"),
    ).toBeNull();
  });

  it("manages category filtering, 30s snapshot timer lifecycle, and clean disposal in LiveWebcamCoordinator", async () => {
    vi.useFakeTimers();
    const adapter = createInMemoryWebcamStorage();
    const coordinator = new LiveWebcamCoordinator({
      storageAdapter: adapter,
      appMode: "studio",
    });

    await coordinator.loadWebcams();
    expect(coordinator.getState().enabled).toBe(false);
    expect(coordinator.hasActiveSnapshotTimer()).toBe(false);

    coordinator.setEnabled(true);
    expect(coordinator.getState().visibleItems.length).toBe(
      DEFAULT_LIVE_WEBCAMS.length,
    );

    coordinator.setCategoryFilter("harbor");
    expect(
      coordinator.getState().visibleItems.every((c) => c.category === "harbor"),
    ).toBe(true);
    expect(coordinator.getState().visibleItems.length).toBeGreaterThan(0);

    coordinator.setCategoryFilter("all");

    // Add a custom snapshot_image webcam and verify 30s auto-refresh timer lifecycle
    const created = await coordinator.addCustomWebcam({
      name: { "zh-TW": "合歡山公開路況快照", en: "Hehuanshan Public Snapshot" },
      city: "Nantou",
      countryCode: "TW",
      lng: 121.275,
      lat: 24.142,
      category: "scenic",
      feedType: "snapshot_image",
      streamUrl: "https://www.earthcam.com/samples/snapshot.jpg",
      sourcePageUrl: "https://www.earthcam.com/",
      operatorAttribution: "Official Highway Public Snapshot",
    });
    expect(created.isCustom).toBe(true);
    expect(coordinator.hasActiveSnapshotTimer()).toBe(true);

    const tickBefore = coordinator.getState().snapshotTick;
    vi.advanceTimersByTime(WEBCAM_SNAPSHOT_REFRESH_INTERVAL_MS);
    expect(coordinator.getState().snapshotTick).toBe(tickBefore + 1);

    // Pausing stops timer cleanly
    coordinator.setSnapshotPaused(true);
    expect(coordinator.hasActiveSnapshotTimer()).toBe(false);
    vi.advanceTimersByTime(WEBCAM_SNAPSHOT_REFRESH_INTERVAL_MS * 2);
    expect(coordinator.getState().snapshotTick).toBe(tickBefore + 1);

    // Resuming restarts timer; disabling layer or disposing clears it immediately
    coordinator.setSnapshotPaused(false);
    expect(coordinator.hasActiveSnapshotTimer()).toBe(true);
    coordinator.setEnabled(false);
    expect(coordinator.hasActiveSnapshotTimer()).toBe(false);

    // Updating & deleting custom webcam
    const updated = await coordinator.updateWebcam(created.id, {
      operatorAttribution: "Updated Public Highway Bureau",
    });
    expect(updated.operatorAttribution).toBe("Updated Public Highway Bureau");

    const deletedId = await coordinator.deleteCustomWebcam(created.id);
    expect(deletedId).toBe(created.id);
    expect(coordinator.getState().items.some((c) => c.id === created.id)).toBe(
      false,
    );

    coordinator.dispose();
    expect(coordinator.hasActiveSnapshotTimer()).toBe(false);
  });

  it("persists built-in edits and custom webcams atomically in data/webcams.json via AtomicFileStore", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "mwm-webcams-"));
    try {
      const store = new AtomicFileStore({ dataDir: tempDir });
      const seeded = await store.readWebcams();
      expect(seeded.webcams.length).toBe(DEFAULT_LIVE_WEBCAMS.length);

      const added = await store.createWebcam({
        name: { "zh-TW": "淡水漁人碼頭", en: "Tamsui Fisherman's Wharf" },
        city: "New Taipei",
        countryCode: "TW",
        lng: 121.4105,
        lat: 25.1832,
        category: "harbor",
        feedType: "external_portal",
        streamUrl: "https://www.youtube.com/@TaipeiTravelOfficial/streams",
        sourcePageUrl: "https://www.youtube.com/@TaipeiTravelOfficial/streams",
        operatorAttribution: "New Taipei Tourism Bureau",
      });
      expect(added.isCustom).toBe(true);

      const editedBuiltIn = await store.updateWebcam("cam-tw-dadaocheng", {
        streamUrl: "https://www.youtube-nocookie.com/embed/z_fY1pj1VBw?rel=0",
      });
      expect(editedBuiltIn.isCustom).toBe(false);
      expect(editedBuiltIn.streamUrl).toContain("z_fY1pj1VBw");

      // Built-in webcams cannot be deleted
      await expect(store.deleteWebcam("cam-tw-dadaocheng")).rejects.toThrow();

      // Custom webcams can be deleted
      await expect(store.deleteWebcam(added.id)).resolves.toBe(added.id);

      const reloaded = await store.readWebcams();
      expect(
        reloaded.webcams.find((w) => w.id === "cam-tw-dadaocheng")?.streamUrl,
      ).toContain("z_fY1pj1VBw");
      expect(reloaded.webcams.some((w) => w.id === added.id)).toBe(false);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("adds and clears webcam layers cleanly in WebcamLayerRenderer", () => {
    const layers = new Set<string>();
    const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    const mockMap = {
      getSource: (id: string) => sources.get(id),
      addSource: (id: string) => {
        sources.set(id, { setData: vi.fn() });
      },
      removeSource: (id: string) => {
        sources.delete(id);
      },
      getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
      addLayer: (def: { id: string }) => {
        layers.add(def.id);
      },
      removeLayer: (id: string) => {
        layers.delete(id);
      },
      on: vi.fn(),
      off: vi.fn(),
      getCanvas: () => ({ style: { cursor: "" } }),
    };

    const renderer = new WebcamLayerRenderer({
      getMap: () => mockMap,
      isStyleReady: () => true,
    } as never);

    renderer.update({
      enabled: true,
      items: DEFAULT_LIVE_WEBCAMS.slice(0, 3),
      selectedWebcamId: DEFAULT_LIVE_WEBCAMS[0]!.id,
    });

    expect(sources.has(WEBCAMS_SOURCE_ID)).toBe(true);
    expect(layers.has(WEBCAMS_CIRCLE_LAYER_ID)).toBe(true);
    expect(sources.get(WEBCAMS_SOURCE_ID)?.setData).toHaveBeenCalledTimes(1);

    renderer.update({
      enabled: false,
      items: [],
      selectedWebcamId: null,
    });

    expect(sources.has(WEBCAMS_SOURCE_ID)).toBe(false);
    expect(layers.size).toBe(0);
    renderer.detach();
  });

  it("locks all webcam write mutations with ReadOnlyModeError in viewer mode while allowing read-only playback", async () => {
    const staticAdapter = new StaticSnapshotAdapter({
      fetchImpl: vi.fn(async () => new Response("Not Found", { status: 404 })) as unknown as typeof fetch,
    });
    const coordinator = new LiveWebcamCoordinator({
      storageAdapter: staticAdapter,
      appMode: "viewer",
    });
    const facade = new WorldMapFacade({
      appMode: "viewer",
      liveWebcamCoordinator: coordinator,
    });

    // Read-only browsing works in viewer mode
    facade.setWebcamsLayerEnabled(true);
    expect(facade.getSnapshot().webcams.enabled).toBe(true);
    facade.selectWebcam("cam-tw-dadaocheng");
    expect(facade.getSnapshot().webcams.selectedWebcamId).toBe(
      "cam-tw-dadaocheng",
    );

    // Every write method throws ReadOnlyModeError on line 1
    await expect(
      facade.addCustomWebcam({
        name: { "zh-TW": "測試鏡頭", en: "Test Cam" },
        city: "Taipei",
        countryCode: "TW",
        lng: 121.5,
        lat: 25.0,
        category: "city",
        feedType: "external_portal",
        streamUrl: "https://www.earthcam.com/",
        sourcePageUrl: "https://www.earthcam.com/",
        operatorAttribution: "Test Bureau",
      }),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    await expect(
      facade.updateWebcam("cam-tw-dadaocheng", {
        operatorAttribution: "Hacked",
      }),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    await expect(
      facade.deleteCustomWebcam("cam-tw-dadaocheng"),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    expect(() => facade.setWebcamAddModalOpen(true)).toThrow(ReadOnlyModeError);

    facade.dispose();
  });
});
