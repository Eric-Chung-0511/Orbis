import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TRAVEL_COLOR_SCHEME,
  GeoJsonValidator,
  PlaceFeatureSchema,
  ReadOnlyModeError,
  ReadOnlySnapshotBuilder,
  collectPlaceCompanions,
  findMatchingSavedPlace,
  formatLocalIsoDate,
  getEffectiveVisitCount,
  type CreatePlaceInput,
  type PlaceFeature,
  type PlacesFeatureCollection,
  type UpdatePlaceInput,
  type WorkspaceManifest,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  PlaceRepositoryManager,
  PhotoIngestCoordinator,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import type { IStorageAdapter } from "../src/services/index.ts";

function createInMemoryAdapter(
  initialPlaces: PlaceFeature[] = [],
  options?: { readonly isReadOnly?: boolean },
): {
  readonly adapter: IStorageAdapter;
  readonly getPlaces: () => PlaceFeature[];
} {
  const validator = new GeoJsonValidator();
  let places: PlaceFeature[] = [...initialPlaces];
  let seq = 1;
  const manifest: WorkspaceManifest = {
    version: 1,
    defaultWorkspaceId: "personal_travel",
    workspaces: [
      {
        id: "personal_travel",
        name: { "zh-TW": "我的口袋名單", en: "My Pocket List" },
        description: { "zh-TW": "個人回憶", en: "Personal memories" },
        themeType: "travel",
        defaultVisualMode: "both",
        colorScheme: DEFAULT_TRAVEL_COLOR_SCHEME,
        filePath: "data/workspaces/personal_travel.geojson",
        metricFields: [],
        dimensionFields: ["countryCode", "category", "status"],
        isShareable: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };

  const adapter: IStorageAdapter = {
    adapterName: options?.isReadOnly ? "static_snapshot" : "indexeddb",
    isReadOnly: options?.isReadOnly ?? false,
    loadWorkspaceManifest: async () => manifest,
    createWorkspace: async () => {
      throw new Error("Not implemented");
    },
    renameWorkspace: async () => {
      throw new Error("Not implemented");
    },
    deleteWorkspace: async () => {
      throw new Error("Not implemented");
    },
    loadWorkspacePlaces: async () => ({
      type: "FeatureCollection",
      features: [...places],
    }),
    createPlace: async (input: CreatePlaceInput) => {
      const validated = validator.validateCreateInput(input);
      const id = `place-${seq++}`;
      const now = "2026-12-02T10:00:00.000Z";
      const created = validator.validateFeature({
        type: "Feature",
        id,
        geometry: { type: "Point", coordinates: validated.coordinates },
        properties: {
          id,
          title: validated.title,
          countryCode: validated.countryCode,
          city: validated.city,
          ...(validated.stateOrRegion !== undefined
            ? { stateOrRegion: validated.stateOrRegion }
            : {}),
          status: validated.status,
          category: validated.category,
          tags: validated.tags,
          companions: validated.companions,
          visitLogs: validated.visitLogs,
          ...(validated.rating !== undefined ? { rating: validated.rating } : {}),
          ...(validated.visitedDate !== undefined
            ? { visitedDate: validated.visitedDate }
            : {}),
          ...(validated.tripDay !== undefined
            ? { tripDay: validated.tripDay }
            : {}),
          ...(validated.tripOrder !== undefined
            ? { tripOrder: validated.tripOrder }
            : {}),
          markdownNote: validated.markdownNote,
          images: validated.images,
          attributes: validated.attributes,
          metrics: validated.metrics,
          createdAt: now,
          updatedAt: now,
        },
      });
      places = [...places, created];
      return created;
    },
    updatePlace: async (id: string, input: UpdatePlaceInput) => {
      const validated = validator.validateUpdateInput(input);
      const existing = places.find((p) => p.id === id);
      if (!existing) {
        throw new Error(`Not found: ${id}`);
      }
      const updated = validator.validateFeature({
        type: "Feature",
        id,
        geometry: { type: "Point", coordinates: validated.coordinates },
        properties: {
          id,
          title: validated.title,
          countryCode: validated.countryCode,
          city: validated.city,
          ...(validated.stateOrRegion !== undefined
            ? { stateOrRegion: validated.stateOrRegion }
            : {}),
          status: validated.status,
          category: validated.category,
          tags: validated.tags,
          companions: validated.companions,
          visitLogs: validated.visitLogs,
          ...(validated.rating !== undefined ? { rating: validated.rating } : {}),
          ...(validated.visitedDate !== undefined
            ? { visitedDate: validated.visitedDate }
            : {}),
          ...(validated.tripDay !== undefined
            ? { tripDay: validated.tripDay }
            : {}),
          ...(validated.tripOrder !== undefined
            ? { tripOrder: validated.tripOrder }
            : {}),
          markdownNote: validated.markdownNote,
          images: validated.images,
          attributes: validated.attributes,
          metrics: validated.metrics,
          createdAt: existing.properties.createdAt,
          updatedAt: "2026-12-02T11:00:00.000Z",
        },
      });
      places = places.map((p) => (p.id === id ? updated : p));
      return updated;
    },
    deletePlace: async (id: string) => {
      places = places.filter((p) => p.id !== id);
      return id;
    },
    importPlaces: async () => ({ type: "FeatureCollection", features: places }),
    clearWorkspacePlaces: async () => {
      places = [];
      return { type: "FeatureCollection", features: [] };
    },
    setAllWorkspacePlacesStatus: async () => ({
      type: "FeatureCollection",
      features: places,
    }),
    loadWorkspaceTracks: async () => ({
      type: "FeatureCollection",
      features: [],
    }),
    importWorkspaceTracks: async () => ({
      type: "FeatureCollection",
      features: [],
    }),
    clearWorkspaceTracks: async () => ({
      type: "FeatureCollection",
      features: [],
    }),
    loadBookmarks: async () => [],
    createBookmark: async () => {
      throw new Error("Not implemented");
    },
    renameBookmark: async () => {
      throw new Error("Not implemented");
    },
    deleteBookmark: async () => "",
    loadWorldClocks: async () => [],
    createWorldClock: async () => {
      throw new Error("Not implemented");
    },
    deleteWorldClock: async () => "",
    loadWebcams: async () => [],
    createWebcam: async () => {
      throw new Error("Not implemented");
    },
    updateWebcam: async () => {
      throw new Error("Not implemented");
    },
    deleteWebcam: async () => "",
    saveMediaThumbnail: async (fileName: string) => `media/${fileName}`,
    resolveMediaPreviewUrl: async (ref: string) => `data:image/jpeg;base64,TEST_${ref}`,
  };

  return { adapter, getPlaces: () => places };
}

function createMapStub() {
  return {
    getVisualMode: () => "both" as const,
    getDeckLens: () => "none" as const,
    getDeckLensConfig: () => ({
      radiusKm: 60,
      elevationScale: 1,
      weightField: null,
    }),
    getProjection: () => "mercator" as const,
    setLocale: vi.fn(),
    setNativePoisEnabled: vi.fn(),
    syncPlaces: vi.fn(),
    syncChoropleth: vi.fn(),
    syncTracks: vi.fn(),
    setTracksVisible: vi.fn(),
    setColorScheme: vi.fn(),
    setVisualMode: vi.fn(),
    setSelectedPlaceId: vi.fn(),
    setPickCoordinateMode: vi.fn(),
    setInspectionPin: vi.fn(),
    focusMapTapLocation: vi.fn(),
    flyTo: vi.fn(),
    fitToFeatures: vi.fn(),
    fitToPlacesAndTracks: vi.fn(),
  };
}

describe("Personal Memory Journal (Visit Logs, Companions, Duplicate Detection & Local Photos)", () => {
  it("keeps 100% backward compatibility with legacy GeoJSON records missing companions & visitLogs", () => {
    const legacyFeature = PlaceFeatureSchema.parse({
      type: "Feature",
      id: "legacy-1",
      geometry: { type: "Point", coordinates: [121.5645, 25.0339] },
      properties: {
        id: "legacy-1",
        title: "台北 101",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "landmark",
        tags: ["skyline"],
        markdownNote: "Great view",
        images: [],
        createdAt: "2025-10-12T00:00:00.000Z",
        updatedAt: "2025-10-12T00:00:00.000Z",
      },
    });

    expect(collectPlaceCompanions(legacyFeature)).toEqual([]);
    expect(legacyFeature.properties.visitLogs ?? []).toEqual([]);
    expect(getEffectiveVisitCount(legacyFeature)).toBe(1);
    expect(formatLocalIsoDate(0, new Date(2026, 11, 2))).toBe("2026-12-02");
    expect(formatLocalIsoDate(-1, new Date(2026, 11, 2))).toBe("2026-12-01");
  });

  it("supports logging multiple chronological visits, merging companions, and removing a visit log", async () => {
    const { adapter } = createInMemoryAdapter();
    const facade = new WorldMapFacade({
      appMode: "pwa",
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      photoIngestCoordinator: new PhotoIngestCoordinator({
        appMode: "pwa",
        storageAdapter: adapter,
        exifParser: {
          parseMetadata: async (_file: Blob, fileName: string) => ({
            fileName,
            titleSuggestion: "Dinner Photo",
            hasGps: false,
            coordinates: null,
            takenDate: "2026-12-02",
          }),
          createThumbnail: async () => ({
            jpegBytes: new Uint8Array([1, 2, 3]),
            previewDataUrl: "data:image/jpeg;base64,AQID",
          }),
        } as never,
      }),
      mapCoordinator: createMapStub() as never,
    });

    await facade.initialize();

    const place = await facade.createPlace({
      title: "大葉高島屋",
      countryCode: "TW",
      city: "Taipei",
      status: "wishlist",
      category: "landmark",
      coordinates: [121.5315, 25.1119],
      tags: ["百貨"],
      markdownNote: "",
      images: [],
      attributes: {},
      metrics: {},
    });

    expect(facade.getPlaceVisitCount(place)).toBe(0);

    const afterFirst = await facade.addVisitLog(place.id, {
      date: "2026-12-02",
      companions: ["家人"],
      occasion: "聚餐",
      rating: 4,
      note: "B1 水族箱看魚 + 吃晚餐",
    });

    expect(afterFirst.properties.status).toBe("visited");
    expect(afterFirst.properties.visitedDate).toBe("2026-12-02");
    expect(afterFirst.properties.visitLogs).toHaveLength(1);
    expect(facade.getPlaceCompanions(afterFirst)).toEqual(["家人"]);

    const fakePhoto = new File([new Uint8Array([1, 2, 3])], "cake.jpg", {
      type: "image/jpeg",
    });
    const afterSecond = await facade.addVisitLog(
      place.id,
      {
        date: "2026-12-15",
        companions: ["小明", "阿華"],
        occasion: "慶生",
        rating: 5,
        note: "買生日蛋糕慶祝",
      },
      [fakePhoto],
    );

    expect(afterSecond.properties.visitedDate).toBe("2026-12-15");
    expect(facade.getPlaceVisitCount(afterSecond)).toBe(2);
    expect(facade.getSortedVisitLogs(afterSecond).map((l) => l.date)).toEqual([
      "2026-12-15",
      "2026-12-02",
    ]);
    expect(facade.getPlaceCompanions(afterSecond)).toEqual([
      "家人",
      "小明",
      "阿華",
    ]);
    expect(afterSecond.properties.images).toHaveLength(1);

    // Detach photo while keeping visitLogs & companions intact
    const afterPhotoRemoval = await facade.removePhotoFromPlace(
      place.id,
      afterSecond.properties.images[0]!,
    );
    expect(afterPhotoRemoval.properties.images).toEqual([]);
    expect(afterPhotoRemoval.properties.visitLogs).toHaveLength(2);
    expect(afterPhotoRemoval.properties.companions).toEqual([
      "家人",
      "小明",
      "阿華",
    ]);

    // Remove the newest visit log
    const newestLogId = facade.getSortedVisitLogs(afterPhotoRemoval)[0]!.id;
    const afterRemoveLog = await facade.removeVisitLog(place.id, newestLogId);
    expect(afterRemoveLog.properties.visitLogs).toHaveLength(1);
    expect(afterRemoveLog.properties.visitedDate).toBe("2026-12-02");
  });

  it("filters places by companion ('Went With') and searches inside visit log notes", async () => {
    const { adapter } = createInMemoryAdapter();
    const facade = new WorldMapFacade({
      appMode: "pwa",
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      mapCoordinator: createMapStub() as never,
    });
    await facade.initialize();

    await facade.createPlace({
      title: "鼎泰豐天母店",
      countryCode: "TW",
      city: "Taipei",
      status: "visited",
      category: "personal",
      coordinates: [121.525, 25.103],
      tags: ["美食"],
      companions: ["家人"],
      visitLogs: [
        {
          id: "v-1",
          date: "2026-12-02",
          companions: ["家人", "小明"],
          occasion: "聚餐",
          note: "小籠包與排骨炒飯超好吃",
        },
      ],
      markdownNote: "",
      images: [],
      attributes: {},
      metrics: {},
    });

    await facade.createPlace({
      title: "中鼎集團大樓",
      countryCode: "TW",
      city: "Taipei",
      status: "visited",
      category: "tech_hub",
      coordinates: [121.523, 25.107],
      tags: ["工作"],
      companions: ["同事"],
      visitLogs: [],
      markdownNote: "",
      images: [],
      attributes: {},
      metrics: {},
    });

    expect(facade.getSnapshot().availableCompanions).toContain("小明");
    expect(facade.getSnapshot().availableCompanions).toContain("家人");
    expect(facade.getSnapshot().availableCompanions).toContain("同事");

    // Reverse-lookup by companion "小明"
    facade.setCompanionFilter("小明");
    expect(facade.getSnapshot().filteredPlaces).toHaveLength(1);
    expect(facade.getSnapshot().filteredPlaces[0]?.properties.title).toBe(
      "鼎泰豐天母店",
    );

    // Toggle off companion filter
    facade.setCompanionFilter("小明");
    expect(facade.getSnapshot().filteredPlaces).toHaveLength(2);

    // Keyword search matches inside visitLog note
    facade.setSearchQuery("排骨炒飯");
    expect(facade.getSnapshot().filteredPlaces).toHaveLength(1);
    expect(facade.getSnapshot().filteredPlaces[0]?.properties.title).toBe(
      "鼎泰豐天母店",
    );
  });

  it("detects already-saved places on map tap to prevent duplicate pins", async () => {
    const { adapter } = createInMemoryAdapter();
    const facade = new WorldMapFacade({
      appMode: "pwa",
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      geocodingCoordinator: {
        reverseGeocode: async () => null,
      } as never,
      mapCoordinator: createMapStub() as never,
    });
    await facade.initialize();

    const saved = await facade.createPlace({
      title: "星巴克天母門市",
      countryCode: "TW",
      city: "Taipei",
      status: "visited",
      category: "cafe",
      coordinates: [121.5315, 25.1119],
      tags: ["咖啡廳"],
      companions: ["朋友"],
      visitLogs: [
        {
          id: "v-sb",
          date: "2026-12-01",
          companions: ["朋友"],
          note: "喝燕麥拿鐵",
        },
      ],
      markdownNote: "",
      images: [],
      attributes: {},
      metrics: {},
    });

    // Tapping ~15m away matches the saved venue
    const matchNear = findMatchingSavedPlace(
      [121.5316, 25.11195],
      "星巴克",
      [saved],
    );
    expect(matchNear?.id).toBe(saved.id);

    // Tapping 2km away does not match
    const matchFar = findMatchingSavedPlace(
      [121.555, 25.1119],
      "其他咖啡廳",
      [saved],
    );
    expect(matchFar).toBeNull();

    // Facade surfaces matchedSavedPlaceForInspection automatically
    facade.inspectMapLocation([121.53155, 25.11192], [
      {
        layerId: "orbis-native-poi-labels",
        sourceLayer: "poi",
        nameZh: "星巴克天母門市",
        isPoi: true,
      },
    ]);
    expect(facade.getSnapshot().matchedSavedPlaceForInspection?.id).toBe(
      saved.id,
    );

    // Opening matched saved place clears inspection pin and enters PlaceEditorDrawer view
    facade.openMatchedSavedPlace(saved.id);
    expect(facade.getSnapshot().inspectedLocation).toBeNull();
    expect(facade.getSnapshot().selectedPlaceId).toBe(saved.id);
    expect(facade.getSnapshot().editorMode).toBe("view");
  });

  it("enforces ReadOnlyModeError in viewer mode and strips companions & visitLogs in ReadOnlySnapshotBuilder", async () => {
    const { adapter } = createInMemoryAdapter([], { isReadOnly: true });
    const viewerFacade = new WorldMapFacade({
      appMode: "viewer",
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      mapCoordinator: createMapStub() as never,
    });

    await expect(
      viewerFacade.addVisitLog("any-id", { date: "2026-12-02", note: "test" }),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerFacade.removeVisitLog("any-id", "log-1"),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerFacade.removePhotoFromPlace("any-id", "media/a.jpg"),
    ).rejects.toThrow(ReadOnlyModeError);

    // Privacy sanitizer must strip companions, visitLogs, markdownNote, and images
    const builder = new ReadOnlySnapshotBuilder();
    const manifest: WorkspaceManifest = {
      version: 1,
      defaultWorkspaceId: "personal_travel",
      workspaces: [
        {
          id: "personal_travel",
          name: { "zh-TW": "私人回憶", en: "Memories" },
          description: { "zh-TW": "私人回憶", en: "Memories" },
          themeType: "travel",
          defaultVisualMode: "both",
          colorScheme: DEFAULT_TRAVEL_COLOR_SCHEME,
          filePath: "data/workspaces/personal_travel.geojson",
          metricFields: [],
          dimensionFields: ["countryCode", "category", "status"],
          isShareable: true,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };

    const collection: PlacesFeatureCollection = {
      type: "FeatureCollection",
      features: [
        PlaceFeatureSchema.parse({
          type: "Feature",
          id: "secret-1",
          geometry: { type: "Point", coordinates: [121.5645, 25.0339] },
          properties: {
            id: "secret-1",
            title: "秘密基地",
            countryCode: "TW",
            city: "Taipei",
            status: "visited",
            category: "personal",
            tags: ["約會"],
            companions: ["秘密對象"],
            visitLogs: [
              {
                id: "v-secret",
                date: "2026-12-02",
                companions: ["秘密對象"],
                occasion: "約會",
                note: "私人回憶內容不可外洩",
              },
            ],
            markdownNote: "私人筆記",
            images: ["media/private.jpg"],
            createdAt: "2026-12-02T00:00:00.000Z",
            updatedAt: "2026-12-02T00:00:00.000Z",
          },
        }),
      ],
    };

    const strippedBundle = builder.buildSnapshot(
      manifest,
      { personal_travel: collection },
      {
        workspaceIds: ["personal_travel"],
        stripMarkdownNotes: true,
        statsAndCoordinatesOnly: false,
      },
    );

    const exportedProps =
      strippedBundle.files["personal_travel.geojson"]!.features[0]!.properties;
    expect(exportedProps.markdownNote).toBe("");
    expect(exportedProps.images).toEqual([]);
    expect(exportedProps.companions).toEqual([]);
    expect(exportedProps.visitLogs).toEqual([]);
  });
});
