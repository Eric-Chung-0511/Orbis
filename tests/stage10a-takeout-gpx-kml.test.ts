import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AtomicFileStore } from "../server/AtomicFileStore.ts";
import {
  GeocodingCoordinator,
  PlaceRepositoryManager,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  EMPTY_TRACK_COLLECTION,
  ReadOnlyModeError,
  ReadOnlySnapshotBuilder,
  SeedDataFactory,
  type PlaceFeature,
  type TakeoutGeocodeProgress,
  type WorkspaceTrackCollection,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  GoogleTakeoutParser,
  GpxKmlParser,
  StaticSnapshotAdapter,
  type IStorageAdapter,
} from "../src/services/index.ts";

const LEGACY_AND_MODERN_TAKEOUT_JSON = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [121.5645, 25.0339],
      },
      properties: {
        Title: "Taipei 101",
        Published: "2024-05-18T10:20:30Z",
        "Google Maps URL": "https://www.google.com/maps/place/Taipei+101/@25.0339,121.5645,17z",
        Comment: "Amazing sunset view from the observatory.",
        Location: {
          Address: "No. 7, Section 5, Xinyi Rd, Xinyi District, Taipei City, 110, Taiwan",
          "Country Code": "TW",
          "Business Name": "Taipei 101",
        },
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [139.7454, 35.6586],
      },
      properties: {
        date: "2025-03-11T08:00:00Z",
        google_maps_url: "https://www.google.com/maps/place/Tokyo+Tower/@35.6586,139.7454,16z",
        comment: "Night illumination",
        location: {
          name: "Tokyo Tower",
          address: "4 Chome-2-8 Shibakoen, Minato City, Tokyo, Japan",
          country_code: "JP",
        },
      },
    },
  ],
};

const TAKEOUT_CSV_CONTENT = [
  "Title,Note,URL,Tags,Comment",
  'Shibuya Sky,"Sunset rooftop","https://www.google.com/maps/place/Shibuya+Sky/@35.6584,139.7022,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d35.65842!4d139.70221","tokyo;rooftop","Book in advance"',
  'Mount Fuji 5th Station,"Bus stop","https://www.google.com/maps/search/?api=1&query=Mount+Fuji/@35.3948,138.7333,14z","fuji",""',
  'Kiyomizu-dera Temple,"Must visit in autumn","https://www.google.com/maps/place/?q=cid:1234567890","kyoto","No embedded coords"',
].join("\n");

const SAMPLE_GPX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="my_world_map_test" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="25.1700" lon="121.5500">
    <ele>720.5</ele>
    <time>2026-04-10T07:30:00Z</time>
    <name>Qixing Trailhead</name>
    <desc>Main entrance parking</desc>
  </wpt>
  <trk>
    <name>Qixing Mountain Loop</name>
    <desc>Yangmingshan volcanic summit hike</desc>
    <trkseg>
      <trkpt lat="25.1700" lon="121.5500"><ele>720</ele><time>2026-04-10T07:35:00Z</time></trkpt>
      <trkpt lat="25.1708" lon="121.5532"><ele>950</ele><time>2026-04-10T08:10:00Z</time></trkpt>
      <trkpt lat="25.1707" lon="121.5534"><ele>1120</ele><time>2026-04-10T08:45:00Z</time></trkpt>
      <trkpt lat="25.1670" lon="121.5600"><ele>860</ele><time>2026-04-10T09:30:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>`;

const SAMPLE_KML_XML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Alps Scenic Drive</name>
    <Placemark>
      <name>Grindelwald First</name>
      <description>Alpine lookout point</description>
      <Point><coordinates>8.0550,46.6606,2168</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Interlaken to Grindelwald</name>
      <description>Valley drive</description>
      <LineString>
        <coordinates>
          7.8632,46.6863,568
          7.9510,46.6710,790
          8.0414,46.6242,1034
        </coordinates>
      </LineString>
    </Placemark>
  </Document>
</kml>`;

describe("Stage 10A: Google Takeout (JSON/CSV) & GPX/KML Local Import + Track Rendering", () => {
  it("parses legacy & modern Google Takeout Saved Places.json preserving sourceUrl, countryCode, date, and comments", () => {
    const parser = new GoogleTakeoutParser();
    expect(parser.isGoogleTakeoutJson(LEGACY_AND_MODERN_TAKEOUT_JSON)).toBe(
      true,
    );

    const preview = parser.parseTakeoutGeoJson(
      "Saved Places.json",
      LEGACY_AND_MODERN_TAKEOUT_JSON,
    );
    expect(preview.kind).toBe("google_takeout_json");
    expect(preview.validPlaces).toHaveLength(2);
    expect(preview.rowErrors).toHaveLength(0);

    const taipei = preview.validPlaces[0]!;
    expect(taipei.title).toBe("Taipei 101");
    expect(taipei.countryCode).toBe("TW");
    expect(taipei.visitedDate).toBe("2024-05-18");
    expect(taipei.attributes?.["sourceUrl"]).toContain("www.google.com/maps");
    expect(taipei.markdownNote).toContain("Amazing sunset view");

    const tokyo = preview.validPlaces[1]!;
    expect(tokyo.title).toBe("Tokyo Tower");
    expect(tokyo.countryCode).toBe("JP");
    expect(tokyo.visitedDate).toBe("2025-03-11");
    expect(tokyo.attributes?.["sourceUrl"]).toContain("Tokyo+Tower");
  });

  it("parses Google Takeout CSV (@lat,lng and !3d!4d) and flags coordinate-less rows as needsGeocoding", () => {
    const parser = new GoogleTakeoutParser();
    const preview = parser.parseTakeoutCsv("Want to go.csv", TAKEOUT_CSV_CONTENT);

    expect(preview.kind).toBe("google_takeout_csv");
    expect(preview.validPlaces).toHaveLength(2);
    expect(preview.pendingGeocodeItems).toHaveLength(1);

    // !3d35.65842!4d139.70221 takes precedence over @35.6584,139.7022
    const shibuya = preview.validPlaces[0]!;
    expect(shibuya.title).toBe("Shibuya Sky");
    expect(shibuya.status).toBe("wishlist");
    expect(shibuya.coordinates).toEqual([139.70221, 35.65842]);
    expect(shibuya.tags).toContain("tokyo");

    const fuji = preview.validPlaces[1]!;
    expect(fuji.coordinates).toEqual([138.7333, 35.3948]);

    const pending = preview.pendingGeocodeItems[0]!;
    expect(pending.title).toBe("Kiyomizu-dera Temple");
    expect(pending.needsGeocoding).toBe(true);
    expect(pending.status).toBe("wishlist");
  });

  it("parses real .gpx and .kml files into waypoints, geodesic tracks with distance & elevation gain, and optional endpoints", () => {
    const parser = new GpxKmlParser();

    const gpxPreview = parser.parse("qixing.gpx", SAMPLE_GPX_XML);
    expect(gpxPreview.kind).toBe("gpx");
    expect(gpxPreview.validPlaces).toHaveLength(1);
    expect(gpxPreview.validPlaces[0]!.title).toBe("Qixing Trailhead");
    expect(gpxPreview.validPlaces[0]!.metrics?.["elevationM"]).toBe(720.5);
    expect(gpxPreview.validPlaces[0]!.visitedDate).toBe("2026-04-10");

    expect(gpxPreview.tracks).toHaveLength(1);
    const gpxTrack = gpxPreview.tracks[0]!;
    expect(gpxTrack.properties.name).toBe("Qixing Mountain Loop");
    expect(gpxTrack.properties.sourceFormat).toBe("gpx");
    expect(gpxTrack.properties.distanceKm).toBeGreaterThan(0.8);
    expect(gpxTrack.properties.distanceKm).toBeLessThan(3);
    // Positive elevation deltas: (950-720) + (1120-950) = 400m (descent 1120->860 ignored)
    expect(gpxTrack.properties.elevationGainM).toBe(400);
    expect(gpxPreview.trackEndpointPlaces).toHaveLength(2);
    expect(gpxPreview.trackEndpointPlaces[0]!.title).toContain("(Start)");
    expect(gpxPreview.trackEndpointPlaces[1]!.title).toContain("(End)");

    const kmlPreview = parser.parse("alps.kml", SAMPLE_KML_XML);
    expect(kmlPreview.kind).toBe("kml");
    expect(kmlPreview.validPlaces).toHaveLength(1);
    expect(kmlPreview.validPlaces[0]!.title).toBe("Grindelwald First");
    expect(kmlPreview.validPlaces[0]!.metrics?.["elevationM"]).toBe(2168);
    expect(kmlPreview.tracks).toHaveLength(1);
    expect(kmlPreview.tracks[0]!.properties.name).toBe(
      "Interlaken to Grindelwald",
    );
    expect(kmlPreview.tracks[0]!.properties.distanceKm).toBeGreaterThan(10);
    expect(kmlPreview.tracks[0]!.properties.elevationGainM).toBe(466);
  });

  it("deduplicates places sharing the same title within 50 meters while preserving farther or differently-named places", () => {
    const parser = new GoogleTakeoutParser();
    const existing: PlaceFeature[] = [
      {
        type: "Feature",
        id: "existing-1",
        geometry: { type: "Point", coordinates: [121.5645, 25.0339] },
        properties: {
          id: "existing-1",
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
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    ];

    const incoming = [
      // ~11 meters away with identical case-insensitive title -> duplicate!
      {
        coordinates: [121.5646, 25.03395] as [number, number],
        title: "  taipei 101 ",
        countryCode: "TW",
        city: "Taipei",
        status: "visited" as const,
        category: "travel" as const,
        tags: [],
        markdownNote: "",
        images: [],
        attributes: {},
        metrics: {},
      },
      // ~200 meters away with same title -> NOT duplicate
      {
        coordinates: [121.5665, 25.0339] as [number, number],
        title: "Taipei 101",
        countryCode: "TW",
        city: "Taipei",
        status: "visited" as const,
        category: "travel" as const,
        tags: [],
        markdownNote: "",
        images: [],
        attributes: {},
        metrics: {},
      },
      // Same location, different title -> NOT duplicate
      {
        coordinates: [121.5645, 25.0339] as [number, number],
        title: "Din Tai Fung 101",
        countryCode: "TW",
        city: "Taipei",
        status: "visited" as const,
        category: "cafe" as const,
        tags: [],
        markdownNote: "",
        images: [],
        attributes: {},
        metrics: {},
      },
    ];

    const deduped = parser.deduplicatePlaces(incoming, existing, 50);
    expect(deduped.skippedCount).toBe(1);
    expect(deduped.uniquePlaces).toHaveLength(2);
  });

  it("persists workspace tracks atomically, bundles them in ReadOnlySnapshotBuilder, and enforces ReadOnlyModeError in viewer mode", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "mwm-tracks-"));
    try {
      const store = new AtomicFileStore({ dataDir: tmpDir });
      await store.ensureWorkspacesInitialized();

      const gpxParser = new GpxKmlParser();
      const parsed = gpxParser.parse("qixing.gpx", SAMPLE_GPX_XML);
      const savedTracks = await store.importTracksToWorkspace(
        "us_datacenters_sample",
        parsed.tracks,
        "replace",
      );
      expect(savedTracks.features).toHaveLength(1);

      const reloaded = await store.readWorkspaceTracks("us_datacenters_sample");
      expect(reloaded.features).toHaveLength(1);
      expect(reloaded.features[0]!.properties.name).toBe("Qixing Mountain Loop");

      // Snapshot builder bundles <workspaceId>.tracks.geojson
      const seedFactory = new SeedDataFactory();
      const manifest = seedFactory.createDefaultWorkspaceManifest();
      const builder = new ReadOnlySnapshotBuilder();
      const bundle = builder.buildSnapshot(
        manifest,
        { us_datacenters_sample: seedFactory.createUsDataCentersCollection() },
        {
          workspaceIds: ["us_datacenters_sample"],
          stripMarkdownNotes: true,
          statsAndCoordinatesOnly: false,
        },
        new Date().toISOString(),
        [],
        undefined,
        { us_datacenters_sample: reloaded },
      );
      const filesMap = builder.serializeToFilesMap(bundle);
      expect(filesMap["us_datacenters_sample.tracks.geojson"]).toBeDefined();

      // StaticSnapshotAdapter reads tracks cleanly and blocks all track writes
      const staticAdapter = new StaticSnapshotAdapter({
        baseUrl: "./snapshot",
        fetchImpl: (async (url: string) => {
          if (url.endsWith("us_datacenters_sample.tracks.geojson")) {
            return new Response(
              filesMap["us_datacenters_sample.tracks.geojson"]!,
              { status: 200 },
            );
          }
          return new Response("Not Found", { status: 404 });
        }) as unknown as typeof fetch,
      });
      const viewerTracks = await staticAdapter.loadWorkspaceTracks(
        "us_datacenters_sample",
      );
      expect(viewerTracks.features).toHaveLength(1);
      await expect(
        staticAdapter.importWorkspaceTracks(
          "us_datacenters_sample",
          parsed.tracks,
          "append",
        ),
      ).rejects.toBeInstanceOf(ReadOnlyModeError);

      // WorldMapFacade viewer mode blocks importMultiFormatFile, resolvePendingTakeoutGeocode & clearWorkspaceTracks
      const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
      await expect(
        viewerFacade.importMultiFormatFile("qixing.gpx", SAMPLE_GPX_XML, {
          target: "current_workspace",
        }),
      ).rejects.toBeInstanceOf(ReadOnlyModeError);
      await expect(
        viewerFacade.resolvePendingTakeoutGeocode([]),
      ).rejects.toBeInstanceOf(ReadOnlyModeError);
      await expect(
        viewerFacade.clearWorkspaceTracks("us_datacenters_sample"),
      ).rejects.toBeInstanceOf(ReadOnlyModeError);
      viewerFacade.dispose();
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("resolves pending Google Takeout CSV items via GeocodingCoordinator with progress and AbortSignal cancellation", async () => {
    const searchSpy = vi.fn(async (query: string) => [
      {
        id: `hit-${query}`,
        title: query,
        subtitle: "Kyoto, Japan",
        countryCode: "JP",
        city: "Kyoto",
        lng: 135.785,
        lat: 34.9949,
        provider: "photon" as const,
      },
    ]);
    const geocodingCoordinator = {
      searchPlaces: searchSpy,
    } as unknown as GeocodingCoordinator;

    const facade = new WorldMapFacade({
      appMode: "studio",
      geocodingCoordinator,
    });

    const controller = new AbortController();
    const progressEvents: TakeoutGeocodeProgress[] = [];

    const result = await facade.resolvePendingTakeoutGeocode(
      [
        {
          id: "p1",
          rowNumber: 2,
          title: "Kiyomizu-dera",
          note: "Autumn leaves",
          tags: ["kyoto"],
          status: "wishlist",
          needsGeocoding: true,
        },
        {
          id: "p2",
          rowNumber: 3,
          title: "Fushimi Inari",
          note: "Torii gates",
          tags: ["kyoto"],
          status: "wishlist",
          needsGeocoding: true,
        },
      ],
      (progress) => {
        progressEvents.push(progress);
        if (progress.completed === 1) {
          controller.abort();
        }
      },
      controller.signal,
      10,
    );

    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(result.cancelled).toBe(true);
    expect(result.resolvedPlaces).toHaveLength(1);
    expect(result.resolvedPlaces[0]!.countryCode).toBe("JP");
    expect(result.unresolvedItems).toHaveLength(1);
    expect(progressEvents.some((p) => p.cancelled)).toBe(true);
    facade.dispose();
  });

  it("synchronously clears GPX/KML tracks on clearWorkspacePlaces and supports standalone clearWorkspaceTracks without deleting places", async () => {
    const gpxParser = new GpxKmlParser();
    const parsedGpx = gpxParser.parse("qixing.gpx", SAMPLE_GPX_XML, "gpx");
    const seedFactory = new SeedDataFactory();
    const manifest = seedFactory.createDefaultWorkspaceManifest();
    let storedPlaces = seedFactory.createUsDataCentersCollection();
    let storedTracks: WorkspaceTrackCollection = {
      type: "FeatureCollection",
      features: [...parsedGpx.tracks],
    };

    const clearTracksSpy = vi.fn(async () => {
      storedTracks = EMPTY_TRACK_COLLECTION;
      return storedTracks;
    });
    const clearPlacesSpy = vi.fn(async () => {
      storedPlaces = { type: "FeatureCollection", features: [] };
      return storedPlaces;
    });

    const adapter: IStorageAdapter = {
      adapterName: "http",
      isReadOnly: false,
      loadWorkspaceManifest: async () => manifest,
      createWorkspace: vi.fn(),
      deleteWorkspace: vi.fn(),
      importPlaces: vi.fn(),
      loadWorkspacePlaces: async () => storedPlaces,
      createPlace: vi.fn(),
      updatePlace: vi.fn(),
      deletePlace: vi.fn(),
      clearWorkspacePlaces: clearPlacesSpy,
      setAllWorkspacePlacesStatus: vi.fn(),
      loadWorkspaceTracks: async () => storedTracks,
      importWorkspaceTracks: async (_wsId, tracks) => {
        storedTracks = { type: "FeatureCollection", features: [...tracks] };
        return storedTracks;
      },
      clearWorkspaceTracks: clearTracksSpy,
    };

    const workspaceManager = new WorkspaceDatasetManager(adapter);
    const placeRepository = new PlaceRepositoryManager(adapter);
    const facade = new WorldMapFacade({
      appMode: "studio",
      workspaceManager,
      placeRepository,
    });

    await facade.initialize();
    expect(facade.getSnapshot().places.length).toBeGreaterThan(0);
    expect(facade.getSnapshot().workspaceTracks.features).toHaveLength(1);

    // 1. Standalone clearWorkspaceTracks removes only tracks and preserves places
    const initialPlaceCount = facade.getSnapshot().places.length;
    await facade.clearWorkspaceTracks(manifest.defaultWorkspaceId);
    expect(clearTracksSpy).toHaveBeenCalledTimes(1);
    expect(facade.getSnapshot().workspaceTracks.features).toHaveLength(0);
    expect(facade.getSnapshot().places.length).toBe(initialPlaceCount);

    // Re-seed tracks in storage and reload active tracks
    storedTracks = {
      type: "FeatureCollection",
      features: [...parsedGpx.tracks],
    };
    await workspaceManager.loadActiveTracks(manifest.defaultWorkspaceId);
    expect(workspaceManager.getActiveTracks().features).toHaveLength(1);

    // 2. clearWorkspacePlaces clears BOTH places and tracks synchronously
    await facade.clearWorkspacePlaces(manifest.defaultWorkspaceId);
    expect(clearPlacesSpy).toHaveBeenCalledTimes(1);
    expect(clearTracksSpy).toHaveBeenCalledTimes(2);
    expect(facade.getSnapshot().places).toHaveLength(0);
    expect(facade.getSnapshot().workspaceTracks.features).toHaveLength(0);
    expect(facade.getSnapshot().selectedTrack).toBeNull();

    facade.dispose();
  });
});
