import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BookmarkCoordinator,
  LiveWebcamCoordinator,
  PlaceRepositoryManager,
  SnapshotExportCoordinator,
  WorldClockCoordinator,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  PERSONAL_TRAVEL_WORKSPACE_ID,
  ReadOnlyModeError,
  US_DATACENTERS_WORKSPACE_ID,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  IndexedDbStorageAdapter,
  StorageAdapterFactory,
  type IndexedDbKeyValueStore,
} from "../src/services/storage/index.ts";

function createMemoryKvStore(): IndexedDbKeyValueStore {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const value = map.get(key);
      return value === undefined ? undefined : (structuredClone(value) as T);
    },
    async set<T>(key: string, value: T): Promise<void> {
      map.set(key, structuredClone(value));
    },
    async delete(key: string): Promise<void> {
      map.delete(key);
    },
    async keys(): Promise<string[]> {
      return Array.from(map.keys());
    },
    async clear(): Promise<void> {
      map.clear();
    },
  };
}

function createPwaFacadeWithStore(store: IndexedDbKeyValueStore): {
  facade: WorldMapFacade;
  adapter: IndexedDbStorageAdapter;
} {
  const adapter = new IndexedDbStorageAdapter({ store });
  const facade = new WorldMapFacade({
    appMode: "pwa",
    placeRepository: new PlaceRepositoryManager(adapter),
    workspaceManager: new WorkspaceDatasetManager(adapter),
    snapshotExportCoordinator: new SnapshotExportCoordinator(
      adapter,
      undefined,
      "pwa",
    ),
    bookmarkCoordinator: new BookmarkCoordinator(adapter, "pwa"),
    worldClockCoordinator: new WorldClockCoordinator({
      storageAdapter: adapter,
      appMode: "pwa",
    }),
    liveWebcamCoordinator: new LiveWebcamCoordinator({
      storageAdapter: adapter,
      appMode: "pwa",
    }),
  });
  return { facade, adapter };
}

describe("Personal Read-Write PWA Mode (IndexedDbStorageAdapter, Backup Sync & On-Demand GPS)", () => {
  it("routes AppMode pwa to IndexedDbStorageAdapter while preserving studio and viewer routing", () => {
    expect(StorageAdapterFactory.resolveAppMode("pwa")).toBe("pwa");
    expect(StorageAdapterFactory.resolveAppMode("viewer")).toBe("viewer");
    expect(StorageAdapterFactory.resolveAppMode("studio")).toBe("studio");
    expect(StorageAdapterFactory.resolveAppMode("")).toBe("studio");

    const pwaAdapter = StorageAdapterFactory.createAdapter({ appMode: "pwa" });
    expect(pwaAdapter.adapterName).toBe("indexeddb");
    expect(pwaAdapter.isReadOnly).toBe(false);

    const viewerAdapter = StorageAdapterFactory.createAdapter({
      appMode: "viewer",
    });
    expect(viewerAdapter.adapterName).toBe("static_snapshot");
    expect(viewerAdapter.isReadOnly).toBe(true);
  });

  it("seeds My Places (empty default) + US Data Centers Sample on first boot and persists full CRUD across workspaces, places, tracks, bookmarks, and clocks", async () => {
    const kv = createMemoryKvStore();
    const adapter = new IndexedDbStorageAdapter({ store: kv });

    // 1. First launch seeds default empty personal workspace + US Data Centers sample
    const manifest = await adapter.loadWorkspaceManifest();
    expect(manifest.defaultWorkspaceId).toBe(PERSONAL_TRAVEL_WORKSPACE_ID);
    expect(manifest.workspaces).toHaveLength(2);
    expect(manifest.workspaces[0]?.name).toEqual({
      "zh-TW": "我的口袋名單",
      en: "My Places",
    });
    expect(manifest.workspaces[1]?.id).toBe(US_DATACENTERS_WORKSPACE_ID);

    const personalPlaces = await adapter.loadWorkspacePlaces(
      PERSONAL_TRAVEL_WORKSPACE_ID,
    );
    expect(personalPlaces.features).toHaveLength(0);

    const dcPlaces = await adapter.loadWorkspacePlaces(
      US_DATACENTERS_WORKSPACE_ID,
    );
    expect(dcPlaces.features.length).toBeGreaterThanOrEqual(24);

    // 2. Rename default workspace & create a custom food workspace
    const renamed = await adapter.renameWorkspace(
      PERSONAL_TRAVEL_WORKSPACE_ID,
      { "zh-TW": "台北美食與口袋名單", en: "Taipei Food & Cafes" },
    );
    expect(renamed.name["zh-TW"]).toBe("台北美食與口袋名單");

    const foodWs = await adapter.createWorkspace({
      name: { "zh-TW": "東京咖啡廳", en: "Tokyo Cafes" },
      description: { "zh-TW": "口袋咖啡廳", en: "Favorite cafes" },
      themeType: "travel",
      defaultVisualMode: "both",
      metricFields: [],
      dimensionFields: ["countryCode", "category", "status"],
      isShareable: false,
    });
    expect((await adapter.loadWorkspaceManifest()).workspaces).toHaveLength(3);

    // 3. Create, update, delete place + tracks + bookmarks + clocks
    const createdPlace = await adapter.createPlace(
      {
        title: "興波咖啡 Simple Kaffa",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "cafe",
        coordinates: [121.5295, 25.0441],
        tags: ["咖啡廳", "美食"],
        markdownNote: "手沖藝伎與皺皺蜂蜜蛋糕必點。",
        images: [],
        attributes: {},
        metrics: {},
      },
      foodWs.id,
    );
    expect(createdPlace.properties.title).toBe("興波咖啡 Simple Kaffa");

    const updatedPlace = await adapter.updatePlace(
      createdPlace.id,
      {
        title: "興波咖啡華山旗艦店",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "cafe",
        coordinates: [121.5295, 25.0441],
        tags: ["咖啡廳", "美食", "必訪"],
        markdownNote: "週末建議提早抽號碼牌。",
        images: [],
        attributes: {},
        metrics: {},
      },
      foodWs.id,
    );
    expect(updatedPlace.properties.title).toBe("興波咖啡華山旗艦店");

    const tracks = await adapter.importWorkspaceTracks(
      foodWs.id,
      [
        {
          type: "Feature",
          id: "track-1",
          geometry: {
            type: "LineString",
            coordinates: [
              [121.52, 25.04],
              [121.53, 25.045],
            ],
          },
          properties: {
            id: "track-1",
            name: "華山散步路線",
            description: "Morning stroll around Huashan",
            sourceFormat: "gpx",
            distanceKm: 1.2,
            elevationGainM: 12,
            pointCount: 2,
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        },
      ],
      "append",
    );
    expect(tracks.features).toHaveLength(1);

    const bookmark = await adapter.createBookmark({
      name: "台北東區",
      lng: 121.55,
      lat: 25.04,
      zoom: 14,
      pitch: 35,
      bearing: 0,
      projection: "mercator",
      activeLens: "none",
      workspaceId: foodWs.id,
    });
    expect((await adapter.loadBookmarks()).map((b) => b.id)).toContain(
      bookmark.id,
    );

    const clock = await adapter.createWorldClock({
      label: { "zh-TW": "首爾", en: "Seoul" },
      timeZone: "Asia/Seoul",
      lng: 126.978,
      lat: 37.5665,
    });
    expect((await adapter.loadWorldClocks()).map((c) => c.id)).toContain(
      clock.id,
    );

    await adapter.deletePlace(createdPlace.id, foodWs.id);
    expect((await adapter.loadWorkspacePlaces(foodWs.id)).features).toHaveLength(
      0,
    );
  });

  it("supports full read-write check-in, Random Pick, and lossless JSON backup export/restore in PWA mode while keeping viewer strictly read-only", async () => {
    const kv = createMemoryKvStore();
    const { facade } = createPwaFacadeWithStore(kv);
    await facade.initialize();

    expect(facade.getAppMode()).toBe("pwa");
    expect(facade.isReadOnly()).toBe(false);
    expect(facade.getSnapshot().storageAdapterName).toBe("indexeddb");

    // Create a food workspace and save two Taipei spots
    const ws = await facade.createWorkspace({
      name: { "zh-TW": "台北美食與口袋名單", en: "Taipei Food List" },
      description: { "zh-TW": "今天吃什麼", en: "Where to eat today" },
      themeType: "travel",
      defaultVisualMode: "both",
      metricFields: [],
      dimensionFields: ["countryCode", "category", "status"],
      isShareable: false,
    });

    await facade.createPlace({
      title: "鼎泰豐信義店",
      countryCode: "TW",
      city: "Taipei",
      status: "wishlist",
      category: "cafe",
      coordinates: [121.5299, 25.0334],
      tags: ["美食", "小籠包"],
      markdownNote: "絲瓜蝦仁小籠包",
      images: [],
      attributes: {},
      metrics: {},
    });
    await facade.createPlace({
      title: "阜杭豆漿",
      countryCode: "TW",
      city: "Taipei",
      status: "wishlist",
      category: "cafe",
      coordinates: [121.5248, 25.0442],
      tags: ["美食", "早餐"],
      markdownNote: "厚餅夾蛋配鹹豆漿",
      images: [],
      attributes: {},
      metrics: {},
    });

    // Random Pick works cleanly on filtered #美食 + wishlist candidates
    facade.setStatusFilter("wishlist");
    facade.setTagFilter("美食");
    const picked = facade.pickRandomPlace();
    expect(picked).not.toBeNull();
    expect(picked?.properties.tags).toContain("美食");

    // Export full JSON backup
    const exported = await facade.exportFullBackupJson();
    expect(exported.bundle.format).toBe("orbis-backup-v1");
    expect(exported.bundle.placesByWorkspace[ws.id]?.features).toHaveLength(2);

    // Restore into a completely fresh IndexedDB store (simulating Mac/iPhone sync)
    const freshKv = createMemoryKvStore();
    const { facade: restoredFacade } = createPwaFacadeWithStore(freshKv);
    await restoredFacade.initialize();
    const restoreStats = await restoredFacade.importFullBackupJson(
      exported.jsonText,
    );
    expect(restoreStats.workspaceCount).toBe(3);
    expect(restoreStats.placeCount).toBeGreaterThanOrEqual(26);

    await restoredFacade.switchWorkspace(ws.id);
    expect(restoredFacade.getSnapshot().places).toHaveLength(2);

    // Verify viewer mode remains 100% locked with ReadOnlyModeError
    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    await expect(
      viewerFacade.renameWorkspace("personal_travel", {
        "zh-TW": "Hack",
        en: "Hack",
      }),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(viewerFacade.exportFullBackupJson()).rejects.toThrow(
      ReadOnlyModeError,
    );
    await expect(
      viewerFacade.importFullBackupJson(exported.jsonText),
    ).rejects.toThrow(ReadOnlyModeError);

    facade.dispose();
    restoredFacade.dispose();
    viewerFacade.dispose();
  });

  it("enforces on-demand GPS only (zero background watchPosition tracking)", () => {
    const rootDir = path.resolve(process.cwd());
    const cameraDockSrc = readFileSync(
      path.join(rootDir, "src/features/map-viewport/CameraControlDock.tsx"),
      "utf8",
    );
    const quickAddSrc = readFileSync(
      path.join(rootDir, "src/features/mobile-shell/MobileQuickCheckInModal.tsx"),
      "utf8",
    );

    expect(cameraDockSrc).toContain("getCurrentPosition");
    expect(quickAddSrc).toContain("getCurrentPosition");
    expect(cameraDockSrc).not.toContain("watchPosition");
    expect(quickAddSrc).not.toContain("watchPosition");
  });
});
