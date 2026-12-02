import { describe, expect, it } from "vitest";
import { InMemoryFallbackBackend, SpatialQueryEngine } from "../src/analytics/index.ts";
import {
  AnalyticsCoordinator,
  CountryHubRegistry,
  FilterSearchCoordinator,
  LocaleCoordinator,
  MapEngineCoordinator,
  PlaceRepositoryManager,
  SnapshotExportCoordinator,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  CsvGeoJsonParser,
  GeoJsonValidator,
  MetricsAggregator,
  ReadOnlyModeError,
  ReadOnlySnapshotBuilder,
  type PlacesFeatureCollection,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  HttpStorageAdapter,
  StaticSnapshotAdapter,
  StorageAdapterFactory,
  TauriStorageAdapter,
} from "../src/services/storage/index.ts";
import {
  PERSONAL_TRAVEL_WORKSPACE_ID,
  SeedDataFactory,
  US_DATACENTERS_WORKSPACE_ID,
} from "../server/SeedDataFactory.ts";

describe("Stage 6 Security Fence: WorldMapFacade Read-Only Viewer Mode", () => {
  const factory = new SeedDataFactory();
  const manifest = factory.createDefaultWorkspaceManifest();
  const travel = factory.createSeedCollection();
  const usDcs = factory.createUsDataCentersCollection();

  function createViewerFacade(): WorldMapFacade {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/workspaces.json")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.endsWith(`/${US_DATACENTERS_WORKSPACE_ID}.geojson`)) {
        return new Response(JSON.stringify(usDcs), { status: 200 });
      }
      return new Response(JSON.stringify(travel), { status: 200 });
    };

    const staticAdapter = new StaticSnapshotAdapter({
      baseUrl: "http://localhost/snapshot",
      fetchImpl: mockFetch,
    });

    return new WorldMapFacade({
      appMode: "viewer",
      mapCoordinator: new MapEngineCoordinator(),
      placeRepository: new PlaceRepositoryManager(staticAdapter),
      workspaceManager: new WorkspaceDatasetManager(
        staticAdapter,
        new CsvGeoJsonParser(),
        new GeoJsonValidator(),
      ),
      snapshotExportCoordinator: new SnapshotExportCoordinator(
        staticAdapter,
        new ReadOnlySnapshotBuilder(),
        "viewer",
      ),
      analyticsCoordinator: new AnalyticsCoordinator(
        new MetricsAggregator(),
        new SpatialQueryEngine({ backend: new InMemoryFallbackBackend() }),
      ),
      filterCoordinator: new FilterSearchCoordinator(),
      countryHubRegistry: new CountryHubRegistry(),
      localeCoordinator: new LocaleCoordinator({ storage: null }),
    });
  }

  it("blocks EVERY write & export method on WorldMapFacade with ReadOnlyModeError in viewer mode", async () => {
    const facade = createViewerFacade();
    await facade.initialize();

    expect(facade.getAppMode()).toBe("viewer");
    expect(facade.isReadOnly()).toBe(true);
    expect(facade.getSnapshot().isReadOnly).toBe(true);
    expect(facade.getSnapshot().storageAdapterName).toBe("static_snapshot");

    const sampleInput = {
      coordinates: [121.5645, 25.0339] as [number, number],
      title: "Unauthorized Write",
      countryCode: "TW",
      city: "Taipei",
      status: "visited" as const,
      category: "travel" as const,
      tags: [],
      markdownNote: "",
      images: [],
    };

    await expect(facade.createPlace(sampleInput)).rejects.toThrow(
      ReadOnlyModeError,
    );
    await expect(
      facade.updatePlace("seed-tw-taipei-101", sampleInput),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(facade.deletePlace("seed-tw-taipei-101")).rejects.toThrow(
      ReadOnlyModeError,
    );
    await expect(
      facade.clearWorkspacePlaces(US_DATACENTERS_WORKSPACE_ID),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      facade.convertAllWorkspacePlacesToWishlist(US_DATACENTERS_WORKSPACE_ID),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      facade.createWorkspace({
        name: { "zh-TW": "未授權", en: "Unauthorized" },
      }),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      facade.deleteWorkspace(US_DATACENTERS_WORKSPACE_ID),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      facade.importDataset({
        fileName: "test.csv",
        content: "title,lat,lng\nA,25,121",
        target: "current_workspace",
      }),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      facade.exportReadOnlySnapshot({
        workspaceIds: [US_DATACENTERS_WORKSPACE_ID],
        stripMarkdownNotes: true,
        statsAndCoordinatesOnly: false,
      }),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(facade.exportFullBackup()).rejects.toThrow(ReadOnlyModeError);

    // UI draft/edit/pick triggers are also no-ops in viewer mode
    facade.openCreateDraft([121.5, 25.0]);
    expect(facade.getSnapshot().editorMode).toBe("closed");
    facade.openEditDraft("seed-tw-taipei-101");
    expect(facade.getSnapshot().editorMode).toBe("closed");
    facade.setPickCoordinateMode(true);
    expect(facade.getSnapshot().isPickCoordinateMode).toBe(false);

    // Read-only exploration & analytics remain 100% functional
    await facade.switchWorkspace(US_DATACENTERS_WORKSPACE_ID);
    expect(facade.getSnapshot().places).toHaveLength(24);
    facade.setDeckLens("hexagon3d");
    expect(facade.getSnapshot().deckLens).toBe("hexagon3d");
    facade.setLocale("en");
    expect(facade.getLocale()).toBe("en");

    facade.dispose();
  });
});

describe("Stage 6 Zero-Leakage Privacy Sanitization (ReadOnlySnapshotBuilder)", () => {
  it("completely excludes unselected private workspaces and strips private notes & images from output JSON", () => {
    const factory = new SeedDataFactory();
    const manifest = factory.createDefaultWorkspaceManifest();
    const travel = factory.createSeedCollection();
    const usDcs = factory.createUsDataCentersCollection();

    const privateMarker = "TOP_SECRET_HOME_ADDRESS_99999";
    const sensitiveNote = "INTERNAL_CONFIDENTIAL_CAPACITY_NOTE_777";
    const sensitiveImage = "private/my_passport_scan.jpg";

    const poisonedTravel: PlacesFeatureCollection = {
      ...travel,
      features: travel.features.map((feat, idx) =>
        idx === 0
          ? {
              ...feat,
              properties: {
                ...feat.properties,
                title: privateMarker,
                markdownNote: privateMarker,
                images: [sensitiveImage],
              },
            }
          : feat,
      ),
    };

    const poisonedDcs: PlacesFeatureCollection = {
      ...usDcs,
      features: usDcs.features.map((feat, idx) =>
        idx === 0
          ? {
              ...feat,
              properties: {
                ...feat.properties,
                markdownNote: sensitiveNote,
                images: [sensitiveImage],
                rating: 5,
                visitedDate: "2026-01-15",
              },
            }
          : feat,
      ),
    };

    const builder = new ReadOnlySnapshotBuilder();

    // 1. Selective workspace + stripMarkdownNotes
    const bundle = builder.buildSnapshot(
      manifest,
      {
        [PERSONAL_TRAVEL_WORKSPACE_ID]: poisonedTravel,
        [US_DATACENTERS_WORKSPACE_ID]: poisonedDcs,
      },
      {
        workspaceIds: [US_DATACENTERS_WORKSPACE_ID],
        stripMarkdownNotes: true,
        statsAndCoordinatesOnly: false,
      },
    );

    const filesMap = builder.serializeToFilesMap(bundle);
    const serializedAll = JSON.stringify(filesMap);

    expect(Object.keys(filesMap).sort()).toEqual([
      "bookmarks.json",
      `${US_DATACENTERS_WORKSPACE_ID}.geojson`,
      "webcams.json",
      "workspaces.json",
      "world-clocks.json",
    ]);
    expect(bundle.manifest.defaultWorkspaceId).toBe(US_DATACENTERS_WORKSPACE_ID);
    expect(bundle.exportedWorkspaceCount).toBe(1);
    expect(bundle.exportedPlaceCount).toBe(24);

    // Zero leakage assertions
    expect(serializedAll).not.toContain(PERSONAL_TRAVEL_WORKSPACE_ID);
    expect(serializedAll).not.toContain(privateMarker);
    expect(serializedAll).not.toContain(sensitiveNote);
    expect(serializedAll).not.toContain(sensitiveImage);

    // 2. statsAndCoordinatesOnly also clears tags, rating, visitedDate while retaining metrics/attributes
    const statsOnlyBundle = builder.buildSnapshot(
      manifest,
      {
        [US_DATACENTERS_WORKSPACE_ID]: poisonedDcs,
      },
      {
        workspaceIds: [US_DATACENTERS_WORKSPACE_ID],
        stripMarkdownNotes: true,
        statsAndCoordinatesOnly: true,
      },
    );

    const firstFeature =
      statsOnlyBundle.files[`${US_DATACENTERS_WORKSPACE_ID}.geojson`]!
        .features[0]!;
    expect(firstFeature.properties.markdownNote).toBe("");
    expect(firstFeature.properties.images).toEqual([]);
    expect(firstFeature.properties.tags).toEqual([]);
    expect(firstFeature.properties.rating).toBeUndefined();
    expect(firstFeature.properties.visitedDate).toBeUndefined();
    expect(firstFeature.properties.metrics["powerMW"]).toBeGreaterThan(0);
    expect(firstFeature.properties.attributes["operator"]).toBe("AWS");
  });
});

describe("Stage 6 StorageAdapterFactory & StaticSnapshotAdapter", () => {
  it("routes accurately to StaticSnapshotAdapter, TauriStorageAdapter, or HttpStorageAdapter", async () => {
    expect(StorageAdapterFactory.resolveAppMode("viewer")).toBe("viewer");
    expect(StorageAdapterFactory.resolveAppMode("studio")).toBe("studio");
    expect(StorageAdapterFactory.resolveAppMode(undefined)).toBe("studio");

    const viewerAdapter = StorageAdapterFactory.createAdapter({
      appMode: "viewer",
      isTauriRuntime: true,
    });
    expect(viewerAdapter).toBeInstanceOf(StaticSnapshotAdapter);
    expect(viewerAdapter.adapterName).toBe("static_snapshot");
    expect(viewerAdapter.isReadOnly).toBe(true);

    // Verify StaticSnapshotAdapter also enforces ReadOnlyModeError directly
    await expect(
      viewerAdapter.deletePlace("any-id"),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerAdapter.deleteWorkspace("any-ws"),
    ).rejects.toThrow(ReadOnlyModeError);

    const tauriAdapter = StorageAdapterFactory.createAdapter({
      appMode: "studio",
      isTauriRuntime: true,
    });
    expect(tauriAdapter).toBeInstanceOf(TauriStorageAdapter);
    expect(tauriAdapter.adapterName).toBe("tauri");
    expect(tauriAdapter.isReadOnly).toBe(false);

    const httpAdapter = StorageAdapterFactory.createAdapter({
      appMode: "studio",
      isTauriRuntime: false,
    });
    expect(httpAdapter).toBeInstanceOf(HttpStorageAdapter);
    expect(httpAdapter.adapterName).toBe("http");
    expect(httpAdapter.isReadOnly).toBe(false);
  });
});
