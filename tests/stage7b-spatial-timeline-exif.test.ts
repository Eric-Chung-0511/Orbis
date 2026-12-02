import { describe, expect, it, vi } from "vitest";
import { SpatialQueryEngine } from "../src/analytics/index.ts";
import {
  FilterSearchCoordinator,
  PhotoIngestCoordinator,
  SpatialToolCoordinator,
  TimelinePlaybackCoordinator,
} from "../src/coordinators/index.ts";
import {
  GeodesicGeometryTool,
  ReadOnlyModeError,
  SeedDataFactory,
  type PlaceFeature,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  ExifPhotoParser,
  StaticSnapshotAdapter,
  type IStorageAdapter,
} from "../src/services/index.ts";

function createTestPlace(overrides: {
  id: string;
  title: string;
  lng: number;
  lat: number;
  countryCode?: string;
  city?: string;
  visitedDate?: string;
  attributes?: Record<string, string | number | boolean | null>;
  metrics?: Record<string, number>;
}): PlaceFeature {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    type: "Feature",
    id: overrides.id,
    geometry: {
      type: "Point",
      coordinates: [overrides.lng, overrides.lat],
    },
    properties: {
      id: overrides.id,
      title: overrides.title,
      countryCode: overrides.countryCode ?? "TW",
      city: overrides.city ?? "Taipei",
      status: "visited",
      category: "travel",
      tags: [],
      ...(overrides.visitedDate ? { visitedDate: overrides.visitedDate } : {}),
      markdownNote: "",
      images: [],
      attributes: overrides.attributes ?? {},
      metrics: overrides.metrics ?? {},
      createdAt: now,
      updatedAt: now,
    },
  };
}

describe("Stage 7B: GeodesicGeometryTool & SpatialToolCoordinator", () => {
  it("computes accurate Haversine distances, 64-vertex circle polygons, and great-circle arcs", () => {
    const tool = new GeodesicGeometryTool();

    // Taipei 101 to Tokyo Station (~2,100 km)
    const tpeToTyoKm = tool.haversineDistanceKm(
      [121.5645, 25.0339],
      [139.7671, 35.6812],
    );
    expect(tpeToTyoKm).toBeGreaterThan(2080);
    expect(tpeToTyoKm).toBeLessThan(2130);

    // Miles conversion
    const miles = tool.kmToMiles(100);
    expect(miles).toBeCloseTo(62.137, 2);

    // 64-vertex closed circle Polygon (65 coordinates where first === last)
    const circle = tool.createCirclePolygon([-77.4874, 39.0438], 100, 64);
    expect(circle.type).toBe("Polygon");
    expect(circle.coordinates[0]!.length).toBe(65);
    expect(circle.coordinates[0]![0]).toEqual(circle.coordinates[0]![64]);

    // Every vertex sits ~100 km from center
    const sampleVertex = circle.coordinates[0]![16]!;
    const edgeDistance = tool.haversineDistanceKm(
      [-77.4874, 39.0438],
      sampleVertex,
    );
    expect(edgeDistance).toBeGreaterThan(99);
    expect(edgeDistance).toBeLessThan(101);

    // 64-segment Great-Circle LineString (65 vertices)
    const arc = tool.createGreatCircleLineString(
      [121.5645, 25.0339],
      [-122.4194, 37.7749],
      64,
    );
    expect(arc.type).toBe("LineString");
    expect(arc.coordinates.length).toBe(65);
    expect(arc.coordinates[0]![0]).toBeCloseTo(121.5645, 3);
    expect(arc.coordinates[64]![0]).toBeCloseTo(-122.4194, 3);
  });

  it("queries points within a 100 km radius and accurately sums metrics in SpatialQueryEngine", async () => {
    const seedFactory = new SeedDataFactory();
    const usCollection = seedFactory.createUsDataCentersCollection();

    const engine = new SpatialQueryEngine({ preferWasm: false });
    await engine.syncPrimaryPlaces(usCollection.features);

    // Ashburn, Virginia center (-77.4874, 39.0438), 100 km radius
    const result = await engine.queryWithinRadius(-77.4874, 39.0438, 100, [
      "powerMW",
      "rackCount",
    ]);

    expect(result.data.totalPlaces).toBeGreaterThanOrEqual(3);
    expect(result.data.totalPlaces).toBeLessThan(usCollection.features.length);
    expect(result.data.matchingPlaceIds.length).toBe(result.data.totalPlaces);

    const powerMetric = result.data.metricAggregates.find(
      (m) => m.field === "powerMW",
    );
    expect(powerMetric).toBeDefined();

    // Cross-check exact sum against GeodesicGeometryTool
    const geo = new GeodesicGeometryTool();
    const expectedMatches = usCollection.features.filter(
      (f) =>
        geo.haversineDistanceKm([-77.4874, 39.0438], f.geometry.coordinates) <=
        100,
    );
    const expectedPowerSum = expectedMatches.reduce(
      (acc, f) => acc + (f.properties.metrics.powerMW ?? 0),
      0,
    );

    expect(result.data.totalPlaces).toBe(expectedMatches.length);
    expect(powerMetric!.sum).toBeCloseTo(expectedPowerSum, 1);

    await engine.dispose();
  });

  it("manages radius_query and distance_ruler overlay states cleanly in SpatialToolCoordinator", () => {
    const coordinator = new SpatialToolCoordinator();

    coordinator.setMode("distance_ruler");
    expect(coordinator.isActive()).toBe(true);

    // Point A
    const step1 = coordinator.handleMapClick([121.5645, 25.0339]);
    expect(step1.needsRadiusQuery).toBe(false);
    expect(step1.state.ruler.start).toEqual([121.5645, 25.0339]);
    expect(step1.state.ruler.end).toBeNull();

    // Point B -> great-circle distance computed
    const step2 = coordinator.handleMapClick([139.7671, 35.6812]);
    expect(step2.state.ruler.distanceKm).toBeGreaterThan(2080);
    expect(step2.state.ruler.distanceMiles).toBeGreaterThan(1290);

    const overlay = coordinator.buildOverlayGeoJson();
    expect(overlay.features.some((f) => f.properties.kind === "ruler_line")).toBe(
      true,
    );
    expect(
      overlay.features.some((f) => f.properties.kind === "ruler_midpoint"),
    ).toBe(true);

    // Switch to radius_query and click center
    coordinator.setMode("radius_query");
    coordinator.setRadiusKm(300);
    const radiusClick = coordinator.handleMapClick([-77.4874, 39.0438]);
    expect(radiusClick.needsRadiusQuery).toBe(true);
    const radiusOverlay = coordinator.buildOverlayGeoJson();
    expect(
      radiusOverlay.features.some((f) => f.properties.kind === "radius_circle"),
    ).toBe(true);

    // Clearing exits tool mode and empties overlay
    coordinator.clear();
    expect(coordinator.isActive()).toBe(false);
    expect(coordinator.buildOverlayGeoJson().features).toHaveLength(0);
  });
});

describe("Stage 7B: TimelinePlaybackCoordinator & Cumulative Temporal Filtering", () => {
  it("filters cumulatively by both visitedDate and attributes.commissionedYear", () => {
    const filter = new FilterSearchCoordinator();
    const timeline = new TimelinePlaybackCoordinator(filter);

    const mixedPlaces: PlaceFeature[] = [
      createTestPlace({
        id: "p-2016",
        title: "Kyoto Trip",
        lng: 135.7681,
        lat: 35.0116,
        countryCode: "JP",
        visitedDate: "2016-04-12",
      }),
      createTestPlace({
        id: "p-2020",
        title: "Ashburn Campus",
        lng: -77.4874,
        lat: 39.0438,
        countryCode: "US",
        attributes: { commissionedYear: 2020 },
      }),
      createTestPlace({
        id: "p-2024",
        title: "Zurich Summit",
        lng: 8.5417,
        lat: 47.3769,
        countryCode: "CH",
        visitedDate: "2024-09-01",
      }),
      createTestPlace({
        id: "p-nodate",
        title: "Undated Wishlist",
        lng: 121.5,
        lat: 25.0,
      }),
    ];

    const synced = timeline.syncPlaces(mixedPlaces);
    expect(synced.hasTemporalData).toBe(true);
    expect(synced.minYear).toBe(2016);
    expect(synced.maxYear).toBe(2024);

    // Cutoff at 2016 -> only 2016 record
    timeline.setCutoffYear(2016);
    expect(filter.filterPlaces(mixedPlaces).map((p) => p.id)).toEqual([
      "p-2016",
    ]);

    // Cutoff at 2020 -> 2016 + 2020 (attributes.commissionedYear)
    timeline.setCutoffYear(2020);
    expect(filter.filterPlaces(mixedPlaces).map((p) => p.id)).toEqual([
      "p-2016",
      "p-2020",
    ]);

    // Cutoff at 2024 -> all 3 dated records (undated excluded while scrubbing)
    timeline.setCutoffYear(2024);
    expect(filter.filterPlaces(mixedPlaces).map((p) => p.id)).toEqual([
      "p-2016",
      "p-2020",
      "p-2024",
    ]);

    // Reset restores all records including undated
    timeline.reset();
    expect(filter.filterPlaces(mixedPlaces)).toHaveLength(4);
    timeline.dispose();
  });

  it("supports cumulative playback across the 24 seeded US Data Centers (2012–2025)", () => {
    const seedFactory = new SeedDataFactory();
    const usCollection = seedFactory.createUsDataCentersCollection();
    const filter = new FilterSearchCoordinator();
    const timeline = new TimelinePlaybackCoordinator(filter);

    const state = timeline.syncPlaces(usCollection.features);
    expect(state.hasTemporalData).toBe(true);
    expect(state.minYear).toBeLessThanOrEqual(2015);
    expect(state.maxYear).toBeGreaterThanOrEqual(2024);

    timeline.setCutoffYear(2016);
    const count2016 = filter.filterPlaces(usCollection.features).length;
    timeline.setCutoffYear(2022);
    const count2022 = filter.filterPlaces(usCollection.features).length;
    timeline.setCutoffYear(state.maxYear!);
    const countMax = filter.filterPlaces(usCollection.features).length;

    expect(count2016).toBeGreaterThan(0);
    expect(count2022).toBeGreaterThan(count2016);
    expect(countMax).toBe(usCollection.features.length);

    timeline.dispose();
  });
});

describe("Stage 7B: Local Photo EXIF Parsing, Thumbnail Persistence & Viewer Security Guard", () => {
  it("extracts GPS coordinates & DateTimeOriginal and gracefully handles photos without GPS", async () => {
    const parserWithGps = new ExifPhotoParser({
      parseExifImpl: async () => ({
        latitude: 35.681236,
        longitude: 139.767125,
        DateTimeOriginal: new Date(2025, 3, 18, 10, 30, 0),
      }),
    });

    const gpsBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], {
      type: "image/jpeg",
    });
    const parsedGps = await parserWithGps.parseMetadata(
      gpsBlob,
      "Tokyo_Station_Sunset.jpg",
    );
    expect(parsedGps.hasGps).toBe(true);
    expect(parsedGps.coordinates![0]).toBeCloseTo(139.767125, 4);
    expect(parsedGps.coordinates![1]).toBeCloseTo(35.681236, 4);
    expect(parsedGps.takenDate).toBe("2025-04-18");
    expect(parsedGps.titleSuggestion).toBe("Tokyo Station Sunset");

    // No-GPS photo gracefully degrades without throwing
    const parserNoGps = new ExifPhotoParser({
      parseExifImpl: async () => ({
        Make: "Apple",
      }),
    });
    const parsedNoGps = await parserNoGps.parseMetadata(
      gpsBlob,
      "Indoor_Cafe.jpg",
    );
    expect(parsedNoGps.hasGps).toBe(false);
    expect(parsedNoGps.coordinates).toBeNull();
    expect(parsedNoGps.takenDate).toBeNull();
  });

  it("saves lightweight thumbnails via IStorageAdapter in studio mode and blocks viewer mode with ReadOnlyModeError", async () => {
    const savedFiles: Array<{ fileName: string; size: number }> = [];
    const mockStudioAdapter = {
      adapterName: "http",
      isReadOnly: false,
      saveMediaThumbnail: vi.fn(async (fileName: string, bytes: Uint8Array) => {
        savedFiles.push({ fileName, size: bytes.byteLength });
        return `media/${fileName}`;
      }),
      resolveMediaPreviewUrl: vi.fn(async (ref: string) => `/api/${ref}`),
    } as unknown as IStorageAdapter;

    const parser = new ExifPhotoParser({
      parseExifImpl: async () => ({
        latitude: 25.0339,
        longitude: 121.5645,
        DateTimeOriginal: "2026:02:14 16:45:00",
      }),
    });

    const studioCoordinator = new PhotoIngestCoordinator({
      storageAdapter: mockStudioAdapter,
      exifParser: parser,
      appMode: "studio",
    });

    const mockFile = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9])],
      "Taipei_101.jpg",
      { type: "image/jpeg" },
    );

    const drafts = await studioCoordinator.ingestPhotos([mockFile]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.hasGps).toBe(true);
    expect(drafts[0]!.coordinates).toEqual([121.5645, 25.0339]);
    expect(drafts[0]!.takenDate).toBe("2026-02-14");
    expect(drafts[0]!.thumbnailRef).toMatch(/^media\/Taipei_101_[a-z0-9-]+\.jpg$/i);
    expect(savedFiles).toHaveLength(1);

    // Viewer mode hard ReadOnlyModeError fence at Layer 1 (WorldMapFacade), Layer 2, and Layer 3
    const viewerAdapter = new StaticSnapshotAdapter();
    await expect(
      viewerAdapter.saveMediaThumbnail("blocked.jpg", new Uint8Array([1, 2, 3])),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    const viewerCoordinator = new PhotoIngestCoordinator({
      storageAdapter: viewerAdapter,
      exifParser: parser,
      appMode: "viewer",
    });
    await expect(
      viewerCoordinator.ingestPhotos([mockFile]),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    await expect(
      viewerFacade.ingestDroppedPhotos([mockFile]),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);
    await expect(
      viewerFacade.pinIngestedPhoto("any-id"),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);
    await expect(
      viewerFacade.attachIngestedPhotoToPlace("any-id", "place-1"),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);
    await expect(
      viewerFacade.attachPhotoToPlace("place-1", [mockFile]),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);
    expect(() =>
      viewerFacade.startPickCoordinateForPhotoDraft("any-id"),
    ).toThrow(ReadOnlyModeError);
  });
});
