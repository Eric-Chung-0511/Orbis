import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { PlacesApiMiddleware } from "../server/PlacesApiMiddleware.ts";
import {
  BookmarkCoordinator,
  GeocodingCoordinator,
  MapEngineCoordinator,
  PlaceRepositoryManager,
  SnapshotExportCoordinator,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  ReadOnlyModeError,
  ReadOnlySnapshotBuilder,
  SeedDataFactory,
  US_DATACENTERS_WORKSPACE_ID,
  validateGeocodingUrl,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  PhotonGeocodingClient,
  StaticSnapshotAdapter,
  TauriStorageAdapter,
} from "../src/services/index.ts";
import type { TauriStorageRuntime } from "../src/services/storage/TauriStorageAdapter.ts";

const SAMPLE_PHOTON_SEARCH = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [139.76712, 35.68124] },
      properties: {
        osm_id: 101,
        name: "Tokyo Station",
        city: "Tokyo",
        state: "Tokyo",
        country: "Japan",
        countrycode: "jp",
      },
    },
  ],
};

const SAMPLE_NOMINATIM_REVERSE = {
  place_id: 202,
  lon: "-77.4875",
  lat: "39.0438",
  name: "Ashburn",
  display_name: "Ashburn, Loudoun County, Virginia, United States",
  address: {
    country_code: "us",
    country: "United States",
    state: "Virginia",
    town: "Ashburn",
  },
};

function createMockMiddlewareResponse() {
  let body = "";
  const res = {
    statusCode: 200,
    setHeader() {},
    end(chunk?: string) {
      if (chunk) {
        body += chunk;
      }
    },
  } as unknown as ServerResponse;

  return {
    res,
    getStatus: () => res.statusCode,
    getBody: () => body,
  };
}

function createInMemoryTauriRuntime(): {
  runtime: TauriStorageRuntime;
  files: Map<string, string>;
  binaryFiles: Map<string, Uint8Array>;
} {
  const files = new Map<string, string>();
  const binaryFiles = new Map<string, Uint8Array>();
  const dirs = new Set<string>(["/mock-appdata"]);

  const runtime: TauriStorageRuntime = {
    path: {
      appDataDir: async () => "/mock-appdata",
      join: async (...parts: string[]) => parts.join("/").replace(/\/+/g, "/"),
    },
    dialog: {
      open: async () => null,
      save: async () => "/mock-desktop/my_world_map_capture.png",
    },
    fs: {
      exists: async (targetPath: string) =>
        files.has(targetPath) || dirs.has(targetPath),
      mkdir: async (targetPath: string) => {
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
        files.set(targetPath, data);
      },
      writeFile: async (targetPath: string, data: Uint8Array) => {
        binaryFiles.set(targetPath, data);
      },
      rename: async (oldPath: string, newPath: string) => {
        const content = files.get(oldPath);
        if (content === undefined) {
          throw new Error(`ENOENT: ${oldPath}`);
        }
        files.delete(oldPath);
        files.set(newPath, content);
      },
      remove: async (targetPath: string) => {
        files.delete(targetPath);
      },
    },
  };

  return { runtime, files, binaryFiles };
}

describe("Stage 7A: Geocoding (Cmd+K), Camera Bookmarks & Clean PNG Capture", () => {
  it("enforces strict geocoding SSRF allowlist on validator and /api/geocode proxy", async () => {
    expect(
      validateGeocodingUrl("https://photon.komoot.io/api?q=Tokyo&limit=6"),
    ).toContain("https://photon.komoot.io/api");
    expect(
      validateGeocodingUrl(
        "https://nominatim.openstreetmap.org/reverse?lon=121.5&lat=25.0&format=jsonv2",
      ),
    ).toContain("https://nominatim.openstreetmap.org/reverse");

    expect(() =>
      validateGeocodingUrl("http://photon.komoot.io/api?q=Tokyo"),
    ).toThrow(/allowlist|HTTPS/i);
    expect(() =>
      validateGeocodingUrl("https://169.254.169.254/latest/meta-data"),
    ).toThrow(/allowlist/i);
    expect(() =>
      validateGeocodingUrl("https://photon.komoot.io/@evil.com/api"),
    ).toThrow(/allowlist|credentials/i);
    expect(() =>
      validateGeocodingUrl("https://photon.komoot.io/../etc/passwd"),
    ).toThrow(/allowlist/i);

    const middleware = new PlacesApiMiddleware();
    const mockRes = createMockMiddlewareResponse();
    const handled = await middleware.handle(
      {
        method: "GET",
        url: "/api/geocode?url=https%3A%2F%2Fevil.example.com%2Fapi",
      } as IncomingMessage,
      mockRes.res,
    );
    expect(handled).toBe(true);
    expect(mockRes.getStatus()).toBe(403);
    expect(mockRes.getBody()).toContain("FORBIDDEN_URL");
  });

  it("PhotonGeocodingClient normalizes Photon search, falls back to Nominatim on reverse, and uses Tauri IPC", async () => {
    const invokeMock = vi.fn(async (_cmd: string, args?: Record<string, unknown>) => {
      const url = String(args?.["url"] ?? "");
      if (url.startsWith("https://photon.komoot.io/api")) {
        return JSON.stringify(SAMPLE_PHOTON_SEARCH);
      }
      if (url.startsWith("https://photon.komoot.io/reverse")) {
        throw new Error("Photon reverse unavailable");
      }
      if (url.startsWith("https://nominatim.openstreetmap.org/reverse")) {
        return JSON.stringify(SAMPLE_NOMINATIM_REVERSE);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const client = new PhotonGeocodingClient({
        appMode: "studio",
        isTauriRuntime: true,
        tauriInvokeImpl: invokeMock as unknown as <T>(
          cmd: string,
          args?: Record<string, unknown>,
        ) => Promise<T>,
      });

      const results = await client.search("Tokyo Station", "en", 6);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        title: "Tokyo Station",
        countryCode: "JP",
        city: "Tokyo",
        stateOrRegion: "Tokyo",
        lng: 139.76712,
        lat: 35.68124,
        provider: "photon",
      });

      const reversed = await client.reverse(-77.4875, 39.0438, "en");
      expect(reversed).toMatchObject({
        countryCode: "US",
        city: "Ashburn",
        stateOrRegion: "Virginia",
      });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("GeocodingCoordinator caches repeated queries and degrades gracefully when offline", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(SAMPLE_PHOTON_SEARCH), { status: 200 }),
    );
    const client = new PhotonGeocodingClient({
      appMode: "studio",
      isTauriRuntime: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const coordinator = new GeocodingCoordinator({
      client,
      debounceMs: 10,
    });

    const first = await coordinator.searchPlaces("Tokyo", "en");
    const second = await coordinator.searchPlaces("tokyo", "en");
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Offline reverse geocode returns null instead of throwing
    const offlineClient = new PhotonGeocodingClient({
      appMode: "studio",
      isTauriRuntime: false,
      fetchImpl: vi.fn(async () => {
        throw new Error("Offline");
      }) as unknown as typeof fetch,
    });
    const offlineCoord = new GeocodingCoordinator({ client: offlineClient });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await offlineCoord.reverseGeocode(121.5, 25.0, "zh-TW")).toBeNull();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("BookmarkCoordinator & WorldMapFacade persist bookmarks in studio mode, filter public bookmarks in snapshots, and block writes in viewer mode", async () => {
    const { runtime, binaryFiles } = createInMemoryTauriRuntime();
    const seedFactory = new SeedDataFactory();
    const adapter = new TauriStorageAdapter({ runtime, seedFactory });
    const mapCoordinator = new MapEngineCoordinator();
    const flyToSpy = vi.spyOn(mapCoordinator, "flyTo").mockImplementation(() => {});
    const setProjSpy = vi.spyOn(mapCoordinator, "setProjection");
    const setLensSpy = vi.spyOn(mapCoordinator, "setDeckLens");
    vi.spyOn(mapCoordinator, "captureCleanPng").mockResolvedValue({
      pngBytes: new Uint8Array([137, 80, 78, 71]),
      width: 2880,
      height: 1800,
    });

    const facade = new WorldMapFacade({
      appMode: "studio",
      mapCoordinator,
      workspaceManager: new WorkspaceDatasetManager(adapter),
      placeRepository: new PlaceRepositoryManager(adapter),
      snapshotExportCoordinator: new SnapshotExportCoordinator(adapter, undefined, "studio"),
      bookmarkCoordinator: new BookmarkCoordinator(adapter, "studio"),
    });

    await facade.initialize();

    // Save bookmark on private personal_travel workspace
    const privateBm = await facade.createCameraBookmark("Taipei Home View");
    expect(facade.getSnapshot().bookmarks).toHaveLength(1);

    // Switch to public US Data Centers workspace & save a 3D Hexagon bookmark
    await facade.switchWorkspace(US_DATACENTERS_WORKSPACE_ID);
    facade.setProjection("globe");
    facade.setDeckLens("hexagon3d");
    const publicBm = await facade.createCameraBookmark("US East 3D Hubs");

    const renamed = await facade.renameCameraBookmark(
      publicBm.id,
      "US Hyperscale 3D",
    );
    expect(renamed.name).toBe("US Hyperscale 3D");

    // Verify ReadOnlySnapshotBuilder exports ONLY public workspace bookmarks (zero private leakage)
    const builder = new ReadOnlySnapshotBuilder();
    const manifest = await adapter.loadWorkspaceManifest();
    const usCol = await adapter.loadWorkspacePlaces(US_DATACENTERS_WORKSPACE_ID);
    const allBookmarks = await adapter.loadBookmarks();
    const bundle = builder.buildSnapshot(
      manifest,
      { [US_DATACENTERS_WORKSPACE_ID]: usCol },
      {
        workspaceIds: [US_DATACENTERS_WORKSPACE_ID],
        stripMarkdownNotes: true,
        statsAndCoordinatesOnly: false,
      },
      "2026-11-29T00:00:00.000Z",
      allBookmarks,
    );
    expect(bundle.bookmarks?.map((b) => b.id)).toEqual([publicBm.id]);
    expect(bundle.bookmarks?.some((b) => b.id === privateBm.id)).toBe(false);

    // Apply bookmark restores projection, deckLens, and flies smoothly
    flyToSpy.mockClear();
    await facade.applyCameraBookmark(publicBm.id);
    expect(setProjSpy).toHaveBeenCalledWith("globe");
    expect(setLensSpy).toHaveBeenCalledWith("hexagon3d");
    expect(flyToSpy).toHaveBeenCalled();

    // Clean PNG capture saves binary PNG bytes through TauriStorageAdapter
    const savedPngPath = await facade.exportCleanMapPng({ includeWatermark: true });
    expect(savedPngPath).toBe("/mock-desktop/my_world_map_capture.png");
    expect(binaryFiles.get("/mock-desktop/my_world_map_capture.png")).toEqual(
      new Uint8Array([137, 80, 78, 71]),
    );

    // Delete bookmark
    await facade.deleteCameraBookmark(privateBm.id);
    expect(facade.getSnapshot().bookmarks).toHaveLength(1);

    // Viewer mode strictly blocks ALL bookmark mutations with ReadOnlyModeError
    const staticAdapter = new StaticSnapshotAdapter({
      fetchImpl: vi.fn(async () => new Response("{}", { status: 404 })) as unknown as typeof fetch,
    });
    const viewerFacade = new WorldMapFacade({
      appMode: "viewer",
      workspaceManager: new WorkspaceDatasetManager(staticAdapter),
      placeRepository: new PlaceRepositoryManager(staticAdapter),
      snapshotExportCoordinator: new SnapshotExportCoordinator(staticAdapter, undefined, "viewer"),
      bookmarkCoordinator: new BookmarkCoordinator(staticAdapter, "viewer"),
    });

    await expect(viewerFacade.createCameraBookmark("Blocked")).rejects.toThrow(
      ReadOnlyModeError,
    );
    await expect(
      viewerFacade.renameCameraBookmark(publicBm.id, "Blocked"),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerFacade.deleteCameraBookmark(publicBm.id),
    ).rejects.toThrow(ReadOnlyModeError);
  });
});
