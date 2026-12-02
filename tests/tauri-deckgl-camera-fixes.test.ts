import { describe, expect, it, vi } from "vitest";
import {
  MapEngineCoordinator,
  PlaceRepositoryManager,
  SnapshotExportCoordinator,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  PERSONAL_TRAVEL_WORKSPACE_ID,
  SeedDataFactory,
  US_DATACENTERS_WORKSPACE_ID,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  CameraController,
  DeckGlLayerRenderer,
  MapSurface,
} from "../src/map/index.ts";
import {
  TauriStorageAdapter,
  type TauriStorageRuntime,
} from "../src/services/storage/TauriStorageAdapter.ts";

function createInMemoryTauriRuntime(
  initialFiles: Record<string, string> = {},
  options: { readonly denyWrites?: boolean } = {},
): { runtime: TauriStorageRuntime; files: Map<string, string>; dirs: Set<string> } {
  const files = new Map<string, string>(Object.entries(initialFiles));
  const dirs = new Set<string>(["/mock-appdata"]);

  const runtime: TauriStorageRuntime = {
    path: {
      appDataDir: async () => "/mock-appdata",
      join: async (...parts: string[]) => parts.join("/").replace(/\/+/g, "/"),
    },
    dialog: {
      open: async () => null,
    },
    fs: {
      exists: async (targetPath: string) =>
        files.has(targetPath) || dirs.has(targetPath),
      mkdir: async (targetPath: string) => {
        if (options.denyWrites) {
          throw new Error(`forbidden path: ${targetPath}`);
        }
        dirs.add(targetPath);
      },
      readTextFile: async (targetPath: string) => {
        const content = files.get(targetPath);
        if (content === undefined) {
          throw new Error(`ENOENT: ${targetPath}`);
        }
        return content;
      },
      writeTextFile: async (targetPath: string, data: string) => {
        if (options.denyWrites) {
          throw new Error(`forbidden path: ${targetPath}`);
        }
        files.set(targetPath, data);
      },
      rename: async (oldPath: string, newPath: string) => {
        if (options.denyWrites) {
          throw new Error(`forbidden path: ${newPath}`);
        }
        const content = files.get(oldPath);
        if (content === undefined) {
          throw new Error(`ENOENT rename source: ${oldPath}`);
        }
        files.delete(oldPath);
        files.set(newPath, content);
      },
      remove: async (targetPath: string) => {
        files.delete(targetPath);
      },
    },
  };

  return { runtime, files, dirs };
}

describe("Tauri Storage Auto-Seeding, Deck.gl Hexagon Updates & Smart Camera", () => {
  const seedFactory = new SeedDataFactory();

  it("TauriStorageAdapter creates data/workspaces with empty personal_travel (0 places) and seeded us_datacenters_sample (24 places)", async () => {
    const { runtime, dirs } = createInMemoryTauriRuntime();
    const adapter = new TauriStorageAdapter({ runtime, seedFactory });

    const manifest = await adapter.loadWorkspaceManifest();
    expect(dirs.has("/mock-appdata/data/workspaces")).toBe(true);
    expect(manifest.workspaces.map((w) => w.id)).toEqual([
      PERSONAL_TRAVEL_WORKSPACE_ID,
      US_DATACENTERS_WORKSPACE_ID,
    ]);

    const travel = await adapter.loadWorkspacePlaces(PERSONAL_TRAVEL_WORKSPACE_ID);
    const dataCenters = await adapter.loadWorkspacePlaces(
      US_DATACENTERS_WORKSPACE_ID,
    );

    expect(travel.features).toHaveLength(0);
    expect(dataCenters.features).toHaveLength(24);
  });

  it("never auto-reseeds empty personal_travel on restart while auto-healing missing us_datacenters_sample", async () => {
    const existingManifest = seedFactory.createDefaultWorkspaceManifest(
      "2026-01-01T00:00:00.000Z",
    );
    const { runtime } = createInMemoryTauriRuntime({
      "/mock-appdata/data/workspaces.json": JSON.stringify(existingManifest),
      // User intentionally cleared personal_travel to 0 places; us_datacenters_sample missing
      "/mock-appdata/data/workspaces/personal_travel.geojson": JSON.stringify({
        type: "FeatureCollection",
        features: [],
      }),
    });

    const adapter = new TauriStorageAdapter({ runtime, seedFactory });
    const travel = await adapter.loadWorkspacePlaces(PERSONAL_TRAVEL_WORKSPACE_ID);
    const dataCenters = await adapter.loadWorkspacePlaces(
      US_DATACENTERS_WORKSPACE_ID,
    );

    expect(travel.features).toHaveLength(0);
    expect(dataCenters.features).toHaveLength(24);
  });

  it("WorldMapFacade.clearWorkspacePlaces extinguishes all places and country highlights and stays empty after restart", async () => {
    const existingManifest = seedFactory.createDefaultWorkspaceManifest(
      "2026-01-01T00:00:00.000Z",
    );
    const legacySeededTravel = seedFactory.createSeedCollection(
      "2026-01-01T00:00:00.000Z",
    );
    const { runtime } = createInMemoryTauriRuntime({
      "/mock-appdata/data/workspaces.json": JSON.stringify(existingManifest),
      "/mock-appdata/data/workspaces/personal_travel.geojson":
        JSON.stringify(legacySeededTravel),
    });

    const adapter = new TauriStorageAdapter({ runtime, seedFactory });
    const mapCoordinator = new MapEngineCoordinator();
    const choroplethSpy = vi.spyOn(mapCoordinator, "syncChoropleth");

    const facade = new WorldMapFacade({
      appMode: "studio",
      mapCoordinator,
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      snapshotExportCoordinator: new SnapshotExportCoordinator(adapter),
    });

    await facade.initialize();
    expect(facade.getSnapshot().places).toHaveLength(16);

    await facade.clearWorkspacePlaces(PERSONAL_TRAVEL_WORKSPACE_ID);
    const afterClear = facade.getSnapshot();
    expect(afterClear.places).toHaveLength(0);
    expect(afterClear.filteredPlaces).toHaveLength(0);
    expect(afterClear.analytics.choroplethByCountry).toEqual({});
    expect(choroplethSpy).toHaveBeenLastCalledWith(
      {},
      expect.any(String),
      expect.any(Object),
    );

    // Simulate full app restart with a fresh TauriStorageAdapter instance
    const restartedAdapter = new TauriStorageAdapter({ runtime, seedFactory });
    const reloaded = await restartedAdapter.loadWorkspacePlaces(
      PERSONAL_TRAVEL_WORKSPACE_ID,
    );
    expect(reloaded.features).toHaveLength(0);
  });

  it("WorldMapFacade.convertAllWorkspacePlacesToWishlist converts all visited places to wishlist", async () => {
    const existingManifest = seedFactory.createDefaultWorkspaceManifest(
      "2026-01-01T00:00:00.000Z",
    );
    const legacySeededTravel = seedFactory.createSeedCollection(
      "2026-01-01T00:00:00.000Z",
    );
    const { runtime } = createInMemoryTauriRuntime({
      "/mock-appdata/data/workspaces.json": JSON.stringify(existingManifest),
      "/mock-appdata/data/workspaces/personal_travel.geojson":
        JSON.stringify(legacySeededTravel),
    });

    const adapter = new TauriStorageAdapter({ runtime, seedFactory });
    const facade = new WorldMapFacade({
      appMode: "studio",
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      snapshotExportCoordinator: new SnapshotExportCoordinator(adapter),
    });

    await facade.initialize();
    expect(
      facade
        .getSnapshot()
        .places.some((feature) => feature.properties.status === "visited"),
    ).toBe(true);

    await facade.convertAllWorkspacePlacesToWishlist(
      PERSONAL_TRAVEL_WORKSPACE_ID,
    );
    const updated = facade.getSnapshot();
    expect(updated.places).toHaveLength(16);
    expect(
      updated.places.every(
        (feature) => feature.properties.status === "wishlist",
      ),
    ).toBe(true);
    expect(
      Object.values(updated.analytics.choroplethByCountry).every(
        (datum) => datum.visitedCount === 0,
      ),
    ).toBe(true);
  });

  it("surfaces Tauri storage permission failures into WorldMapFacade errorMessage instead of silently returning 0/0", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { runtime } = createInMemoryTauriRuntime({}, { denyWrites: true });
      const adapter = new TauriStorageAdapter({ runtime, seedFactory });
      const facade = new WorldMapFacade({
        appMode: "studio",
        workspaceManager: new WorkspaceDatasetManager(adapter),
        placeRepository: new PlaceRepositoryManager(adapter),
        snapshotExportCoordinator: new SnapshotExportCoordinator(adapter),
      });

      await facade.initialize();
      const snapshot = facade.getSnapshot();

      expect(snapshot.errorMessage).toBeTruthy();
      expect(snapshot.errorMessage).toMatch(/forbidden path|failed/i);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("DeckGlLayerRenderer updates HexagonLayer radius (meters), elevationScale, and updateTriggers [weightField, dataVersion]", () => {
    const surface = new MapSurface();
    const renderer = new DeckGlLayerRenderer(surface);
    const usPlaces = seedFactory.createUsDataCentersCollection().features;

    renderer.setLensMode("hexagon3d");
    renderer.updatePrimaryPlaces(usPlaces);
    renderer.setLensConfig({
      radiusKm: 150,
      elevationScale: 320,
      weightMetricField: "count",
    });

    const firstLayers = renderer.buildLayers();
    expect(firstLayers).toHaveLength(1);
    const firstHexProps = firstLayers[0]!.props as unknown as {
      radius: number;
      elevationScale: number;
      extruded: boolean;
      gpuAggregation: boolean;
      updateTriggers: {
        getElevationWeight: unknown[];
        getColorWeight: unknown[];
      };
    };

    expect(firstHexProps.radius).toBe(150_000);
    expect(firstHexProps.elevationScale).toBe(320);
    expect(firstHexProps.extruded).toBe(true);
    expect(firstHexProps.gpuAggregation).toBe(false);
    expect(firstHexProps.updateTriggers.getElevationWeight).toEqual(["count", 1]);

    // Update slider values & switch weight metric field to powerMW
    renderer.setLensConfig({
      radiusKm: 80,
      elevationScale: 700,
      weightMetricField: "powerMW",
    });
    renderer.updatePrimaryPlaces(usPlaces.slice(0, 10));

    const updatedLayers = renderer.buildLayers();
    const updatedHexProps = updatedLayers[0]!.props as unknown as {
      radius: number;
      elevationScale: number;
      updateTriggers: {
        getElevationWeight: unknown[];
        getColorWeight: unknown[];
      };
    };

    expect(updatedHexProps.radius).toBe(80_000);
    expect(updatedHexProps.elevationScale).toBe(700);
    expect(updatedHexProps.updateTriggers.getElevationWeight).toEqual([
      "powerMW",
      2,
    ]);
    expect(updatedHexProps.updateTriggers.getColorWeight).toEqual([
      "powerMW",
      2,
    ]);
  });

  it("CameraController.fitToFeatures frames regional datasets via fitBounds and MapEngineCoordinator auto-tilts + frames on hexagon3d", () => {
    const fitBoundsMock = vi.fn();
    const flyToMock = vi.fn();
    const easeToMock = vi.fn();

    const fakeMap = {
      fitBounds: fitBoundsMock,
      flyTo: flyToMock,
      easeTo: easeToMock,
      getSource: () => undefined,
      getLayer: () => undefined,
      setPaintProperty: vi.fn(),
      getZoom: () => 13, // Street-level zoom (e.g., Taipei Xinyi)
      getBounds: () => ({
        getWest: () => 121.5,
        getSouth: () => 25.0,
        getEast: () => 121.6,
        getNorth: () => 25.1,
      }),
      getContainer: () => ({ clientWidth: 1440, clientHeight: 900 }),
    };

    const fakeSurface = {
      getMap: () => fakeMap,
      isStyleReady: () => true,
    } as unknown as MapSurface;

    const camera = new CameraController(fakeSurface);
    const coordinator = new MapEngineCoordinator({
      surface: fakeSurface,
      cameraController: camera,
    });

    const usCollection = seedFactory.createUsDataCentersCollection();
    coordinator.syncPlaces(usCollection);

    // Enabling hexagon3d while stuck in Taipei street-level zoom should auto-frame US data + tilt 48 deg
    coordinator.setDeckLens("hexagon3d");
    expect(fitBoundsMock).toHaveBeenCalledTimes(1);
    const [boundsArg, optionsArg] = fitBoundsMock.mock.calls[0]!;
    expect(boundsArg[0][0]).toBeLessThan(-120); // West Coast US
    expect(boundsArg[1][0]).toBeGreaterThan(-80); // East Coast US
    expect(optionsArg.pitch).toBe(48);
  });

  it("WorldMapFacade.switchWorkspace triggers mapCoordinator.fitToFeatures for the target workspace", async () => {
    const { runtime } = createInMemoryTauriRuntime();
    const adapter = new TauriStorageAdapter({ runtime, seedFactory });
    const mapCoordinator = new MapEngineCoordinator();
    const fitSpy = vi
      .spyOn(mapCoordinator, "fitToFeatures")
      .mockReturnValue(true);

    const facade = new WorldMapFacade({
      appMode: "studio",
      mapCoordinator,
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      snapshotExportCoordinator: new SnapshotExportCoordinator(adapter),
    });

    await facade.initialize();
    await facade.switchWorkspace(US_DATACENTERS_WORKSPACE_ID);

    expect(fitSpy).toHaveBeenCalledTimes(1);
    const [fittedFeatures] = fitSpy.mock.calls[0]!;
    expect(fittedFeatures).toHaveLength(24);
  });
});
