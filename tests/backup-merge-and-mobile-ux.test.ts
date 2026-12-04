import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BackupMergeEngine,
  DEFAULT_TRAVEL_COLOR_SCHEME,
  EMPTY_TRACK_COLLECTION,
  ReadOnlyModeError,
  type CameraBookmark,
  type CreatePlaceInput,
  type FullWorkspaceBackupBundle,
  type LiveWebcamItem,
  type PlaceFeature,
  type PlacesFeatureCollection,
  type WorldClockItem,
  type WorkspaceManifest,
  type WorkspaceMetadata,
  type WorkspaceTrackCollection,
} from "../src/domain/index.ts";
import {
  BookmarkCoordinator,
  LiveWebcamCoordinator,
  PlaceRepositoryManager,
  SnapshotExportCoordinator,
  WorldClockCoordinator,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import { WorldMapFacade } from "../src/facade/WorldMapFacade.ts";
import { TranslationDictionary } from "../src/i18n/TranslationDictionary.ts";
import {
  IndexedDbStorageAdapter,
  type IndexedDbKeyValueStore,
  type IStorageAdapter,
} from "../src/services/storage/index.ts";

const ROOT_DIR = path.resolve(process.cwd());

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

function makeWorkspace(
  id: string,
  nameZh: string,
  nameEn: string,
  updatedAt: string,
): WorkspaceMetadata {
  return {
    id,
    name: { "zh-TW": nameZh, en: nameEn },
    description: { "zh-TW": nameZh, en: nameEn },
    themeType: "travel",
    defaultVisualMode: "both",
    colorScheme: DEFAULT_TRAVEL_COLOR_SCHEME,
    filePath: `data/workspaces/${id}.geojson`,
    metricFields: [],
    dimensionFields: ["countryCode", "category", "status"],
    isShareable: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt,
  };
}

function makePlace(
  overrides: Partial<PlaceFeature["properties"]> & {
    readonly id: string;
    readonly title: string;
    readonly coordinates: [number, number];
  },
): PlaceFeature {
  return {
    type: "Feature",
    id: overrides.id,
    geometry: {
      type: "Point",
      coordinates: overrides.coordinates,
    },
    properties: {
      id: overrides.id,
      title: overrides.title,
      countryCode: overrides.countryCode ?? "TW",
      city: overrides.city ?? "Taipei",
      ...(overrides.stateOrRegion !== undefined
        ? { stateOrRegion: overrides.stateOrRegion }
        : {}),
      status: overrides.status ?? "wishlist",
      category: overrides.category ?? "cafe",
      tags: overrides.tags ?? [],
      companions: overrides.companions ?? [],
      visitLogs: overrides.visitLogs ?? [],
      ...(overrides.rating !== undefined ? { rating: overrides.rating } : {}),
      ...(overrides.visitedDate !== undefined
        ? { visitedDate: overrides.visitedDate }
        : {}),
      ...(overrides.tripDay !== undefined ? { tripDay: overrides.tripDay } : {}),
      ...(overrides.tripOrder !== undefined
        ? { tripOrder: overrides.tripOrder }
        : {}),
      markdownNote: overrides.markdownNote ?? "",
      images: overrides.images ?? [],
      attributes: overrides.attributes ?? {},
      metrics: overrides.metrics ?? {},
      createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
      updatedAt: overrides.updatedAt ?? "2026-01-01T00:00:00.000Z",
    },
  };
}

function makeBundle(
  workspaces: WorkspaceMetadata[],
  placesByWorkspace: Record<string, PlaceFeature[]>,
  extras: {
    readonly exportedAt?: string;
    readonly tracksByWorkspace?: Record<string, WorkspaceTrackCollection>;
    readonly bookmarks?: CameraBookmark[];
    readonly worldClocks?: WorldClockItem[];
    readonly webcams?: LiveWebcamItem[];
  } = {},
): FullWorkspaceBackupBundle {
  const collections: Record<string, PlacesFeatureCollection> = {};
  const tracks: Record<string, WorkspaceTrackCollection> = {};
  for (const ws of workspaces) {
    collections[ws.id] = {
      type: "FeatureCollection",
      features: placesByWorkspace[ws.id] ?? [],
    };
    tracks[ws.id] = extras.tracksByWorkspace?.[ws.id] ?? EMPTY_TRACK_COLLECTION;
  }

  return {
    format: "orbis-backup-v1",
    exportedAt: extras.exportedAt ?? "2026-06-01T00:00:00.000Z",
    manifest: {
      version: 1,
      defaultWorkspaceId: workspaces[0]!.id,
      workspaces,
    },
    placesByWorkspace: collections,
    tracksByWorkspace: tracks,
    bookmarks: extras.bookmarks ?? [],
    worldClocks: extras.worldClocks ?? [],
    webcams: extras.webcams ?? [],
  };
}

function createPwaFacade(kv: IndexedDbKeyValueStore): WorldMapFacade {
  const adapter = new IndexedDbStorageAdapter({ store: kv });
  return new WorldMapFacade({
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
}

/**
 * In-memory Studio IStorageAdapter stub (without restoreFullBackup) to test the
 * Studio HTTP/Tauri sync path end-to-end across workspaces, places, tracks,
 * bookmarks, worldClocks, and webcams.
 */
function createMockStudioAdapter(initialBundle: FullWorkspaceBackupBundle): {
  readonly adapter: IStorageAdapter;
  readonly getState: () => {
    manifest: WorkspaceManifest;
    places: Record<string, PlacesFeatureCollection>;
    tracks: Record<string, WorkspaceTrackCollection>;
    bookmarks: CameraBookmark[];
    clocks: WorldClockItem[];
    webcams: LiveWebcamItem[];
  };
} {
  let manifest: WorkspaceManifest = structuredClone(initialBundle.manifest);
  const places: Record<string, PlacesFeatureCollection> = structuredClone(
    initialBundle.placesByWorkspace,
  );
  const tracks: Record<string, WorkspaceTrackCollection> = structuredClone(
    initialBundle.tracksByWorkspace,
  );
  let bookmarks: CameraBookmark[] = structuredClone([...initialBundle.bookmarks]);
  let clocks: WorldClockItem[] = structuredClone([...initialBundle.worldClocks]);
  let webcams: LiveWebcamItem[] = structuredClone([...initialBundle.webcams]);
  let idSeq = 1;

  const adapter: IStorageAdapter = {
    adapterName: "http",
    isReadOnly: false,
    async loadWorkspaceManifest() {
      return structuredClone(manifest);
    },
    async createWorkspace(input) {
      const id = input.id ?? `ws_${idSeq++}`;
      const now = new Date().toISOString();
      const ws: WorkspaceMetadata = {
        id,
        name: input.name,
        description: input.description ?? { "zh-TW": "", en: "" },
        themeType: input.themeType ?? "travel",
        defaultVisualMode: input.defaultVisualMode ?? "both",
        colorScheme: input.colorScheme ?? DEFAULT_TRAVEL_COLOR_SCHEME,
        filePath: `data/workspaces/${id}.geojson`,
        metricFields: [...(input.metricFields ?? [])],
        dimensionFields: [...(input.dimensionFields ?? [])],
        isShareable: input.isShareable ?? false,
        createdAt: now,
        updatedAt: now,
      };
      manifest = {
        ...manifest,
        workspaces: [...manifest.workspaces, ws],
      };
      places[id] = { type: "FeatureCollection", features: [] };
      tracks[id] = EMPTY_TRACK_COLLECTION;
      return structuredClone(ws);
    },
    async renameWorkspace(workspaceId, name) {
      const idx = manifest.workspaces.findIndex((w) => w.id === workspaceId);
      if (idx === -1) throw new Error(`Missing workspace ${workspaceId}`);
      const updated = {
        ...manifest.workspaces[idx]!,
        name,
        updatedAt: new Date().toISOString(),
      };
      const next = [...manifest.workspaces];
      next[idx] = updated;
      manifest = { ...manifest, workspaces: next };
      return structuredClone(updated);
    },
    async deleteWorkspace(workspaceId) {
      manifest = {
        ...manifest,
        workspaces: manifest.workspaces.filter((w) => w.id !== workspaceId),
      };
      delete places[workspaceId];
      delete tracks[workspaceId];
      return workspaceId;
    },
    async loadWorkspacePlaces(workspaceId) {
      const target = workspaceId ?? manifest.defaultWorkspaceId;
      return structuredClone(
        places[target] ?? { type: "FeatureCollection", features: [] },
      );
    },
    async createPlace(input: CreatePlaceInput, workspaceId?: string) {
      const target = workspaceId ?? manifest.defaultWorkspaceId;
      const now = new Date().toISOString();
      const id = `studio_place_${idSeq++}`;
      const normalizedLogs = (input.visitLogs ?? []).map((log) => ({
        ...log,
        companions: [...(log.companions ?? [])],
        note: log.note ?? "",
      }));
      const feature = makePlace({
        ...input,
        visitLogs: normalizedLogs,
        id,
        createdAt: now,
        updatedAt: now,
      });
      const prev = places[target]?.features ?? [];
      places[target] = { type: "FeatureCollection", features: [...prev, feature] };
      return structuredClone(feature);
    },
    async updatePlace(id, input, workspaceId) {
      const target = workspaceId ?? manifest.defaultWorkspaceId;
      const prev = places[target]?.features ?? [];
      const idx = prev.findIndex((f) => f.id === id);
      if (idx === -1) throw new Error(`Missing place ${id}`);
      const existing = prev[idx]!;
      const normalizedLogs = (
        input.visitLogs ?? existing.properties.visitLogs ?? []
      ).map((log) => ({
        ...log,
        companions: [...(log.companions ?? [])],
        note: log.note ?? "",
      }));
      const updated = makePlace({
        ...existing.properties,
        ...input,
        visitLogs: normalizedLogs,
        id,
        coordinates: input.coordinates ?? existing.geometry.coordinates,
        createdAt: existing.properties.createdAt,
        updatedAt: new Date().toISOString(),
      });
      const next = [...prev];
      next[idx] = updated;
      places[target] = { type: "FeatureCollection", features: next };
      return structuredClone(updated);
    },
    async deletePlace(id, workspaceId) {
      const target = workspaceId ?? manifest.defaultWorkspaceId;
      const prev = places[target]?.features ?? [];
      places[target] = {
        type: "FeatureCollection",
        features: prev.filter((f) => f.id !== id),
      };
      return id;
    },
    async importPlaces(workspaceId, inputs, mode) {
      const now = new Date().toISOString();
      const created = inputs.map((input) =>
        makePlace({
          ...input,
          visitLogs: (input.visitLogs ?? []).map((log) => ({
            ...log,
            companions: [...(log.companions ?? [])],
            note: log.note ?? "",
          })),
          id: `studio_imp_${idSeq++}`,
          createdAt: now,
          updatedAt: now,
        }),
      );
      const prev = places[workspaceId]?.features ?? [];
      places[workspaceId] = {
        type: "FeatureCollection",
        features: mode === "replace" ? created : [...prev, ...created],
      };
      return structuredClone(places[workspaceId]!);
    },
    async clearWorkspacePlaces(workspaceId) {
      const target = workspaceId ?? manifest.defaultWorkspaceId;
      places[target] = { type: "FeatureCollection", features: [] };
      return structuredClone(places[target]!);
    },
    async setAllWorkspacePlacesStatus(status, workspaceId) {
      const target = workspaceId ?? manifest.defaultWorkspaceId;
      const prev = places[target]?.features ?? [];
      places[target] = {
        type: "FeatureCollection",
        features: prev.map((f) => ({
          ...f,
          properties: { ...f.properties, status },
        })),
      };
      return structuredClone(places[target]!);
    },
    async loadWorkspaceTracks(workspaceId) {
      const target = workspaceId ?? manifest.defaultWorkspaceId;
      return structuredClone(tracks[target] ?? EMPTY_TRACK_COLLECTION);
    },
    async importWorkspaceTracks(workspaceId, incomingTracks, mode) {
      const prev = tracks[workspaceId]?.features ?? [];
      tracks[workspaceId] = {
        type: "FeatureCollection",
        features:
          mode === "replace" ? [...incomingTracks] : [...prev, ...incomingTracks],
      };
      return structuredClone(tracks[workspaceId]!);
    },
    async clearWorkspaceTracks(workspaceId) {
      const target = workspaceId ?? manifest.defaultWorkspaceId;
      tracks[target] = EMPTY_TRACK_COLLECTION;
      return EMPTY_TRACK_COLLECTION;
    },
    async loadBookmarks() {
      return structuredClone(bookmarks);
    },
    async createBookmark(input) {
      const item: CameraBookmark = {
        id: `studio_bm_${idSeq++}`,
        ...input,
        createdAt: new Date().toISOString(),
      };
      bookmarks = [...bookmarks, item];
      return structuredClone(item);
    },
    async renameBookmark(id, name) {
      bookmarks = bookmarks.map((b) => (b.id === id ? { ...b, name } : b));
      return structuredClone(bookmarks.find((b) => b.id === id)!);
    },
    async deleteBookmark(id) {
      bookmarks = bookmarks.filter((b) => b.id !== id);
      return id;
    },
    async loadWorldClocks() {
      return structuredClone(clocks);
    },
    async createWorldClock(input) {
      const item: WorldClockItem = {
        id: input.id ?? `studio_clock_${idSeq++}`,
        label: input.label,
        timeZone: input.timeZone,
        lng: input.lng,
        lat: input.lat,
      };
      clocks = [...clocks, item];
      return structuredClone(item);
    },
    async deleteWorldClock(id) {
      clocks = clocks.filter((c) => c.id !== id);
      return id;
    },
    async loadWebcams() {
      return structuredClone(webcams);
    },
    async createWebcam(input) {
      const item: LiveWebcamItem = {
        id: input.id ?? `studio_cam_${idSeq++}`,
        name: input.name,
        city: input.city,
        countryCode: input.countryCode,
        lng: input.lng,
        lat: input.lat,
        category: input.category,
        feedType: input.feedType,
        streamUrl: input.streamUrl,
        sourcePageUrl: input.sourcePageUrl,
        operatorAttribution: input.operatorAttribution,
        ...(input.timeZone ? { timeZone: input.timeZone } : {}),
        isCustom: true,
      };
      webcams = [...webcams, item];
      return structuredClone(item);
    },
    async updateWebcam(id, patch) {
      webcams = webcams.map((cam) => (cam.id === id ? { ...cam, ...patch } : cam));
      return structuredClone(webcams.find((cam) => cam.id === id)!);
    },
    async deleteWebcam(id) {
      webcams = webcams.filter((cam) => cam.id !== id);
      return id;
    },
  };

  return {
    adapter,
    getState: () => ({ manifest, places, tracks, bookmarks, clocks, webcams }),
  };
}

describe("Phase 3 — BackupMergeEngine Pure Domain Logic", () => {
  const engine = new BackupMergeEngine();

  it("merges unique workspaces, deduplicates places by ID and proximity+title, unions visit logs/tags/companions/photos, and preserves mutually edited Markdown notes", () => {
    const wsLocal = makeWorkspace(
      "personal_travel",
      "我的口袋名單",
      "My Places",
      "2026-05-01T10:00:00.000Z",
    );
    const wsLocalOnly = makeWorkspace(
      "mac_only_ws",
      "Mac 專屬工作區",
      "Mac Only",
      "2026-05-01T10:00:00.000Z",
    );
    const wsIncomingUpdated = makeWorkspace(
      "personal_travel",
      "台北美食口袋名單",
      "Taipei Food List",
      "2026-06-02T10:00:00.000Z",
    );
    const wsPhoneOnly = makeWorkspace(
      "iphone_only_ws",
      "iPhone 隨手記",
      "iPhone Quick Pins",
      "2026-06-02T10:00:00.000Z",
    );

    const localSameId = makePlace({
      id: "place_same_id",
      title: "興波咖啡 Simple Kaffa",
      coordinates: [121.5295, 25.0442],
      status: "wishlist",
      tags: ["咖啡廳", "台北"],
      companions: ["小明"],
      images: ["media/local-1.jpg"],
      rating: 4,
      markdownNote: "Mac 筆記：一定要點西西里咖啡",
      attributes: { roast: "light", seat: "window" },
      metrics: { budget: 250, localMetric: 1 },
      visitLogs: [
        {
          id: "log_shared",
          date: "2026-04-10",
          companions: ["小明"],
          note: "第一次喝手沖",
        },
      ],
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-05-01T00:00:00.000Z",
    });

    const incomingSameId = makePlace({
      id: "place_same_id",
      title: "興波咖啡 旗艦店",
      coordinates: [121.5296, 25.0443],
      status: "visited",
      tags: ["咖啡廳", "必訪"],
      companions: ["家人"],
      images: ["media/local-1.jpg", "media/phone-2.jpg"],
      rating: 5,
      tripDay: 1,
      markdownNote: "iPhone 筆記：週末早上 10 點去不用排隊",
      attributes: { roast: "medium", wifi: true },
      metrics: { budget: 320, phoneMetric: 2 },
      visitLogs: [
        {
          id: "log_dup_same_date_note",
          date: "2026-04-10",
          companions: ["小華"],
          note: "第一次喝手沖",
        },
        {
          id: "log_new_phone",
          date: "2026-06-01",
          companions: ["家人"],
          rating: 5,
          note: "二訪點了皺皺蛋糕",
        },
      ],
      createdAt: "2026-03-15T00:00:00.000Z",
      updatedAt: "2026-06-02T00:00:00.000Z",
    });

    // Cross-device same venue with DIFFERENT IDs (~20m apart, overlapping title)
    const localCrossDevice = makePlace({
      id: "mac_dintaifung",
      title: "鼎泰豐信義店",
      coordinates: [121.5299, 25.0334],
      status: "wishlist",
      tags: ["小籠包"],
      markdownNote: "想吃絲瓜蝦仁",
      updatedAt: "2026-05-02T00:00:00.000Z",
    });
    const incomingCrossDevice = makePlace({
      id: "iphone_dintaifung",
      title: "鼎泰豐信義店 本店",
      coordinates: [121.53005, 25.03345],
      status: "visited",
      tags: ["排隊名店"],
      visitedDate: "2026-05-20",
      markdownNote: "想吃絲瓜蝦仁\n現場候位 25 分鐘",
      updatedAt: "2026-05-21T00:00:00.000Z",
    });

    const localUnchanged = makePlace({
      id: "mac_only_place",
      title: "大稻埕碼頭",
      coordinates: [121.5078, 25.0568],
      status: "visited",
      updatedAt: "2026-05-01T00:00:00.000Z",
    });

    const incomingNewPlace = makePlace({
      id: "iphone_new_place",
      title: "阜杭豆漿",
      coordinates: [121.5248, 25.0442],
      status: "wishlist",
      tags: ["早餐"],
      updatedAt: "2026-06-02T00:00:00.000Z",
    });

    const localBundle = makeBundle(
      [wsLocal, wsLocalOnly],
      {
        personal_travel: [localSameId, localCrossDevice, localUnchanged],
        mac_only_ws: [
          makePlace({
            id: "mac_ws_pin",
            title: "陽明山冷水坑",
            coordinates: [121.564, 25.166],
          }),
        ],
      },
      {
        bookmarks: [
          {
            id: "bm_mac",
            name: "Taipei Overview",
            lng: 121.55,
            lat: 25.05,
            zoom: 12,
            pitch: 0,
            bearing: 0,
            projection: "mercator",
            activeLens: "none",
            workspaceId: "personal_travel",
            createdAt: "2026-05-01T00:00:00.000Z",
          },
        ],
      },
    );

    const incomingBundle = makeBundle(
      [wsIncomingUpdated, wsPhoneOnly],
      {
        personal_travel: [incomingSameId, incomingCrossDevice, incomingNewPlace],
        iphone_only_ws: [
          makePlace({
            id: "phone_ws_pin",
            title: "天母古道",
            coordinates: [121.531, 25.125],
            visitLogs: [
              {
                id: "vlog_hike",
                date: "2026-06-01",
                companions: [],
                note: "早起爬山",
              },
            ],
          }),
        ],
      },
      {
        bookmarks: [
          {
            id: "bm_phone",
            name: "Tianmu",
            lng: 121.53,
            lat: 25.12,
            zoom: 14,
            pitch: 20,
            bearing: 0,
            projection: "mercator",
            activeLens: "none",
            workspaceId: "personal_travel",
            createdAt: "2026-06-01T00:00:00.000Z",
          },
        ],
        worldClocks: [
          {
            id: "clock_tokyo",
            label: { "zh-TW": "東京", en: "Tokyo" },
            timeZone: "Asia/Tokyo",
            lng: 139.767,
            lat: 35.681,
          },
        ],
      },
    );

    const { mergedBundle, summary } = engine.mergeBackupBundles(
      localBundle,
      incomingBundle,
    );

    // Workspaces: 2 local + 1 phone-only = 3 total, personal_travel metadata updated
    expect(mergedBundle.manifest.workspaces.map((w) => w.id)).toEqual([
      "personal_travel",
      "mac_only_ws",
      "iphone_only_ws",
    ]);
    expect(mergedBundle.manifest.workspaces[0]!.name["zh-TW"]).toBe(
      "台北美食口袋名單",
    );
    expect(summary.addedWorkspaces).toBe(1);
    expect(summary.updatedWorkspaces).toBe(1);

    // Places in personal_travel: 3 local + 1 genuinely new = 4 (cross-device deduped!)
    const travelPlaces = mergedBundle.placesByWorkspace["personal_travel"]!.features;
    expect(travelPlaces).toHaveLength(4);

    // Check place matched by ID
    const kaffa = travelPlaces.find((p) => p.id === "place_same_id")!;
    expect(kaffa.properties.title).toBe("興波咖啡 旗艦店"); // newer updatedAt won
    expect(kaffa.properties.status).toBe("visited"); // promoted from wishlist
    expect(kaffa.properties.rating).toBe(5);
    expect(kaffa.properties.tripDay).toBe(1);
    expect(kaffa.properties.createdAt).toBe("2026-03-15T00:00:00.000Z"); // earliest
    expect(kaffa.properties.updatedAt).toBe("2026-06-02T00:00:00.000Z"); // latest
    expect(kaffa.properties.tags).toEqual(["咖啡廳", "台北", "必訪"]);
    expect(kaffa.properties.companions).toEqual(["小明", "家人", "小華"]);
    expect(kaffa.properties.images).toEqual([
      "media/local-1.jpg",
      "media/phone-2.jpg",
    ]);
    // Visit logs deduplicated (same date+note collapsed, new visit log added, sorted desc)
    expect(kaffa.properties.visitLogs).toHaveLength(2);
    expect(kaffa.properties.visitLogs?.[0]?.date).toBe("2026-06-01");
    expect(kaffa.properties.visitLogs?.[1]?.date).toBe("2026-04-10");
    expect(kaffa.properties.visitedDate).toBe("2026-06-01");
    // Mutually edited Markdown notes preserved with clear separator (newer first)
    expect(kaffa.properties.markdownNote).toContain("iPhone 筆記");
    expect(kaffa.properties.markdownNote).toContain("---");
    expect(kaffa.properties.markdownNote).toContain("Mac 筆記");
    // Attributes & metrics shallow merged with newer winning on collision
    expect(kaffa.properties.attributes).toEqual({
      roast: "medium",
      seat: "window",
      wifi: true,
    });
    expect(kaffa.properties.metrics).toEqual({
      budget: 320,
      localMetric: 1,
      phoneMetric: 2,
    });

    // Check place matched cross-device by proximity + overlapping title
    const dtf = travelPlaces.find((p) => p.id === "mac_dintaifung")!;
    expect(dtf.properties.status).toBe("visited");
    expect(dtf.properties.tags).toEqual(["小籠包", "排隊名店"]);
    // Incoming note contains local note -> no duplicate concatenation!
    expect(dtf.properties.markdownNote).toBe("想吃絲瓜蝦仁\n現場候位 25 分鐘");

    // Local-only workspace & places strictly preserved
    expect(mergedBundle.placesByWorkspace["mac_only_ws"]!.features).toHaveLength(1);
    expect(mergedBundle.placesByWorkspace["iphone_only_ws"]!.features).toHaveLength(1);

    // Bookmarks & clocks unioned
    expect(mergedBundle.bookmarks).toHaveLength(2);
    expect(mergedBundle.worldClocks).toHaveLength(1);

    // Summary verification
    expect(summary.addedPlaces).toBe(2); // 阜杭豆漿 + 天母古道
    expect(summary.updatedPlaces).toBe(2); // 興波咖啡 + 鼎泰豐
    expect(summary.unchangedPlaces).toBe(2); // 大稻埕碼頭 + 陽明山冷水坑
    expect(summary.mergedVisitLogsAdded).toBe(2); // log_new_phone + vlog_hike
    expect(summary.addedBookmarks).toBe(1);
    expect(summary.addedClocks).toBe(1);
  });

  it("is idempotent when re-merging an already-merged bundle (zero duplicate notes or logs)", () => {
    const ws = makeWorkspace(
      "personal_travel",
      "我的口袋名單",
      "My Places",
      "2026-06-01T00:00:00.000Z",
    );
    const place = makePlace({
      id: "p1",
      title: "阿宗麵線",
      coordinates: [121.5074, 25.0434],
      status: "visited",
      tags: ["西門町"],
      companions: ["朋友"],
      visitedDate: "2026-05-01",
      markdownNote: "加辣加醋超讚",
      visitLogs: [
        { id: "v1", date: "2026-05-01", companions: ["朋友"], note: "排隊五分鐘" },
      ],
      updatedAt: "2026-06-01T00:00:00.000Z",
    });
    const bundle = makeBundle([ws], { personal_travel: [place] });

    const { mergedBundle, summary } = engine.mergeBackupBundles(bundle, bundle);
    expect(summary.addedWorkspaces).toBe(0);
    expect(summary.addedPlaces).toBe(0);
    expect(summary.updatedPlaces).toBe(0);
    expect(summary.unchangedPlaces).toBe(1);
    expect(summary.mergedVisitLogsAdded).toBe(0);
    expect(
      mergedBundle.placesByWorkspace["personal_travel"]!.features[0]!.properties
        .markdownNote,
    ).toBe("加辣加醋超讚");
  });
});

describe("Phase 3 — SnapshotExportCoordinator & WorldMapFacade Backup Sync", () => {
  it("supports read-only preview, default Smart Merge, and explicit Replace on PWA IndexedDB mode, while locking Viewer mode", async () => {
    // Device A (Mac / PWA store A)
    const kvA = createMemoryKvStore();
    const facadeA = createPwaFacade(kvA);
    await facadeA.initialize();
    await facadeA.createPlace({
      title: "Mac 新增的咖啡廳",
      countryCode: "TW",
      city: "Taipei",
      status: "wishlist",
      category: "cafe",
      coordinates: [121.531, 25.041],
      tags: ["Mac"],
      markdownNote: "Mac 端筆記",
      images: [],
      attributes: {},
      metrics: {},
    });
    const sharedOnA = await facadeA.createPlace({
      title: "老王牛肉麵",
      countryCode: "TW",
      city: "Taipei",
      status: "wishlist",
      category: "cafe",
      coordinates: [121.522, 25.035],
      tags: ["牛肉麵"],
      markdownNote: "Mac 筆記：紅燒湯頭",
      images: [],
      attributes: {},
      metrics: {},
    });

    // Device B (iPhone / PWA store B)
    const kvB = createMemoryKvStore();
    const facadeB = createPwaFacade(kvB);
    await facadeB.initialize();
    await facadeB.createPlace({
      title: "iPhone 新增的拉麵店",
      countryCode: "TW",
      city: "Taipei",
      status: "visited",
      category: "cafe",
      coordinates: [121.545, 25.048],
      tags: ["iPhone"],
      markdownNote: "iPhone 端新增",
      images: [],
      attributes: {},
      metrics: {},
    });
    const sameVenueOnB = await facadeB.createPlace({
      title: "老王牛肉麵",
      countryCode: "TW",
      city: "Taipei",
      status: "visited",
      category: "cafe",
      coordinates: [121.52205, 25.03505], // ~7m from Mac pin -> cross-device dedup!
      tags: ["必吃"],
      markdownNote: "iPhone 筆記：半筋半肉讚",
      images: [],
      attributes: {},
      metrics: {},
    });
    await facadeB.addVisitLog(sameVenueOnB.id, {
      date: "2026-06-10",
      companions: ["家人"],
      note: "週末午餐",
    });

    const exportedFromB = await facadeB.exportFullBackupJson();

    // 1. Preview on Device A performs zero writes
    const countBeforePreview = facadeA.getSnapshot().places.length;
    const preview = await facadeA.previewFullBackupImport(
      exportedFromB.jsonText,
    );
    expect(facadeA.getSnapshot().places.length).toBe(countBeforePreview);
    expect(preview.mergeSummary.addedPlaces).toBe(1); // iPhone 拉麵店
    expect(preview.mergeSummary.updatedPlaces).toBe(1); // 老王牛肉麵 deduped & merged
    expect(preview.mergeSummary.mergedVisitLogsAdded).toBe(1);

    // 2. Default import (mode: "merge") keeps Device A's pin, adds Device B's pin, and merges shared venue
    const mergeResult = await facadeA.importFullBackupJson(
      exportedFromB.jsonText,
    );
    expect(mergeResult.mode).toBe("merge");
    expect(mergeResult.summary?.addedPlaces).toBe(1);
    expect(mergeResult.summary?.updatedPlaces).toBe(1);

    const mergedPlaces = facadeA.getSnapshot().places;
    expect(mergedPlaces).toHaveLength(3); // Mac cafe + iPhone ramen + merged 老王牛肉麵
    const mergedNoodle = mergedPlaces.find((p) => p.id === sharedOnA.id)!;
    expect(mergedNoodle.properties.status).toBe("visited");
    expect(mergedNoodle.properties.tags).toEqual(["牛肉麵", "必吃"]);
    expect(mergedNoodle.properties.visitLogs).toHaveLength(1);
    expect(mergedNoodle.properties.markdownNote).toContain("Mac 筆記");
    expect(mergedNoodle.properties.markdownNote).toContain("iPhone 筆記");

    // 3. Explicit Replace mode overwrites local Device A data cleanly
    const replaceResult = await facadeA.importFullBackupJson(
      exportedFromB.jsonText,
      { mode: "replace" },
    );
    expect(replaceResult.mode).toBe("replace");
    expect(replaceResult.summary).toBeUndefined();
    const replacedPlaces = facadeA.getSnapshot().places;
    expect(replacedPlaces).toHaveLength(2);
    expect(
      replacedPlaces.some((p) => p.properties.title === "Mac 新增的咖啡廳"),
    ).toBe(false);

    // 4. Viewer mode strictly rejects both previewFullBackupImport and importFullBackupJson
    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    await expect(
      viewerFacade.previewFullBackupImport(exportedFromB.jsonText),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerFacade.importFullBackupJson(exportedFromB.jsonText, {
        mode: "merge",
      }),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerFacade.importFullBackupJson(exportedFromB.jsonText, {
        mode: "replace",
      }),
    ).rejects.toThrow(ReadOnlyModeError);

    const viewerCoordinator = new SnapshotExportCoordinator(
      undefined,
      undefined,
      "viewer",
    );
    await expect(
      viewerCoordinator.previewFullBackupImport(null, exportedFromB.jsonText),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerCoordinator.importFullBackupJson(exportedFromB.jsonText),
    ).rejects.toThrow(ReadOnlyModeError);

    facadeA.dispose();
    facadeB.dispose();
    viewerFacade.dispose();
  });

  it("persists Smart Merge and Replace cleanly across Studio storage adapters (workspaces, places, tracks, bookmarks, clocks, webcams)", async () => {
    const wsBase = makeWorkspace(
      "personal_travel",
      "我的地圖",
      "My Map",
      "2026-05-01T00:00:00.000Z",
    );
    const localPlace = makePlace({
      id: "studio_p1",
      title: "Studio 本地景點",
      coordinates: [121.56, 25.03],
      markdownNote: "Studio 原筆記",
      updatedAt: "2026-05-01T00:00:00.000Z",
    });
    const localBundle = makeBundle([wsBase], { personal_travel: [localPlace] });

    const { adapter, getState } = createMockStudioAdapter(localBundle);
    const coordinator = new SnapshotExportCoordinator(
      adapter,
      undefined,
      "studio",
    );

    const phoneWs = makeWorkspace(
      "phone_food",
      "手機美食",
      "Phone Food",
      "2026-06-05T00:00:00.000Z",
    );
    const incomingBundle = makeBundle(
      [wsBase, phoneWs],
      {
        personal_travel: [
          makePlace({
            id: "studio_p1",
            title: "Studio 本地景點（更新）",
            coordinates: [121.56, 25.03],
            status: "visited",
            markdownNote: "手機新增補充",
            updatedAt: "2026-06-05T00:00:00.000Z",
          }),
          makePlace({
            id: "phone_p2",
            title: "士林夜市",
            coordinates: [121.524, 25.088],
          }),
        ],
        phone_food: [
          makePlace({
            id: "phone_p3",
            title: "天母豆漿",
            coordinates: [121.532, 25.119],
          }),
        ],
      },
      {
        bookmarks: [
          {
            id: "bm_new",
            name: "Shilin",
            lng: 121.524,
            lat: 25.088,
            zoom: 15,
            pitch: 0,
            bearing: 0,
            projection: "mercator",
            activeLens: "none",
            workspaceId: "personal_travel",
            createdAt: "2026-06-05T00:00:00.000Z",
          },
        ],
        worldClocks: [
          {
            id: "clk_london",
            label: { "zh-TW": "倫敦", en: "London" },
            timeZone: "Europe/London",
            lng: -0.127,
            lat: 51.507,
          },
        ],
      },
    );

    const mergeRes = await coordinator.importFullBackupJson(
      JSON.stringify(incomingBundle),
      { mode: "merge" },
    );
    expect(mergeRes.mode).toBe("merge");
    expect(mergeRes.workspaceCount).toBe(2);
    expect(mergeRes.placeCount).toBe(3);

    const afterMerge = getState();
    expect(afterMerge.manifest.workspaces.map((w) => w.id)).toEqual([
      "personal_travel",
      "phone_food",
    ]);
    expect(afterMerge.places["personal_travel"]!.features).toHaveLength(2);
    const updatedLocal = afterMerge.places["personal_travel"]!.features.find(
      (f) => f.id === "studio_p1",
    )!;
    expect(updatedLocal.properties.title).toBe("Studio 本地景點（更新）");
    expect(updatedLocal.properties.markdownNote).toContain("Studio 原筆記");
    expect(updatedLocal.properties.markdownNote).toContain("手機新增補充");
    expect(afterMerge.bookmarks).toHaveLength(1);
    expect(afterMerge.clocks).toHaveLength(1);

    // Replace mode with single-workspace bundle deletes extra workspace
    const replaceBundle = makeBundle([wsBase], {
      personal_travel: [localPlace],
    });
    const replaceRes = await coordinator.importFullBackupJson(
      JSON.stringify(replaceBundle),
      { mode: "replace" },
    );
    expect(replaceRes.mode).toBe("replace");
    expect(getState().manifest.workspaces).toHaveLength(1);
    expect(getState().bookmarks).toHaveLength(0);
    expect(getState().clocks).toHaveLength(0);
  });
});

describe("Phase 3 — Mobile Daily UX Refinement & Bilingual Dictionary Guards", () => {
  it("uses compact single-row vector fallback bar with non-ambiguous wording (no '重新向伺服器查詢')", () => {
    const dictSrc = readFileSync(
      path.join(ROOT_DIR, "src/i18n/TranslationDictionary.ts"),
      "utf8",
    );
    const nearbyPanelSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/nearby-radar/NearbyDiscoveryPanel.tsx"),
      "utf8",
    );

    // Strictly avoid misleading wording "重新向伺服器查詢"
    expect(dictSrc).not.toContain("重新向伺服器查詢");
    expect(nearbyPanelSrc).not.toContain("重新向伺服器查詢");
    expect(dictSrc).toContain('"nearby.vectorFallbackNotice": "已先載入畫面內店家"');
    expect(dictSrc).toContain('"nearby.vectorFallbackRetryButton": "重試伺服器"');
    expect(dictSrc).toContain('"nearby.vectorFallbackNotice": "Showing map venues"');
    expect(dictSrc).toContain('"nearby.vectorFallbackRetryButton": "Retry server"');

    // Compact single-row flex bar + full 44px error retry preserved
    expect(nearbyPanelSrc).toContain('data-testid="nearby-vector-fallback-banner"');
    expect(nearbyPanelSrc).toContain('data-testid="nearby-vector-fallback-retry"');
    expect(nearbyPanelSrc).toContain("flex items-center justify-between gap-2 rounded-lg");
    expect(nearbyPanelSrc).toContain('data-testid="nearby-error-retry-button"');
    expect(nearbyPanelSrc).toContain("min-h-[44px]");
  });

  it("enforces Mobile Layers Progressive Disclosure (Daily Layers visible, Advanced Layers collapsed by default with active count badge)", () => {
    const mobileTopBarSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/mobile-shell/MobileTopBar.tsx"),
      "utf8",
    );

    expect(mobileTopBarSrc).toContain("useState(false)");
    expect(mobileTopBarSrc).toContain('data-testid="mobile-daily-layers-section"');
    expect(mobileTopBarSrc).toContain('data-testid="mobile-advanced-layers-toggle"');
    expect(mobileTopBarSrc).toContain('data-testid="mobile-advanced-layers-badge"');
    expect(mobileTopBarSrc).toContain('data-testid="mobile-advanced-layers-content"');
    expect(mobileTopBarSrc).toContain("BackupImportConfirmModal");
    expect(mobileTopBarSrc).toContain("facade.previewFullBackupImport");
    expect(mobileTopBarSrc).toContain("UI_Z_INDEX.TOOLTIPS_AND_TOASTS");

    // Ensure Daily Layers appear before the collapsible Advanced section
    const dailyIdx = mobileTopBarSrc.indexOf('data-testid="mobile-daily-layers-section"');
    const advancedIdx = mobileTopBarSrc.indexOf('data-testid="mobile-advanced-layers-toggle"');
    expect(dailyIdx).toBeGreaterThan(0);
    expect(advancedIdx).toBeGreaterThan(dailyIdx);
  });

  it("wires BackupImportConfirmModal with createPortal + UI_Z_INDEX.MODALS and merge default in both mobile and desktop", () => {
    const modalSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/share-export/BackupImportConfirmModal.tsx"),
      "utf8",
    );
    const shareModalSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/share-export/ShareExportModal.tsx"),
      "utf8",
    );

    expect(modalSrc).toContain("createPortal");
    expect(modalSrc).toContain("UI_Z_INDEX.MODALS");
    expect(modalSrc).toContain('useState<BackupImportMode>("merge")');
    expect(modalSrc).toContain('data-testid="backup-mode-option-merge"');
    expect(modalSrc).toContain('data-testid="backup-mode-option-replace"');
    expect(modalSrc).toContain('data-testid="backup-confirm-import-button"');
    expect(shareModalSrc).toContain("BackupImportConfirmModal");
    expect(shareModalSrc).toContain("facade.previewFullBackupImport");
  });

  it("keeps zh-TW and en TranslationDictionary key sets 100% aligned with non-empty values", () => {
    const dict = new TranslationDictionary();
    const zh = dict.getDictionary("zh-TW");
    const en = dict.getDictionary("en");

    const zhKeys = Object.keys(zh).sort();
    const enKeys = Object.keys(en).sort();
    expect(zhKeys).toEqual(enKeys);

    for (const key of zhKeys) {
      expect(zh[key as keyof typeof zh].trim().length).toBeGreaterThan(0);
      expect(en[key as keyof typeof en].trim().length).toBeGreaterThan(0);
    }
  });
});
