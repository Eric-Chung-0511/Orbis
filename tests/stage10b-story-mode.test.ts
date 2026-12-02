import { describe, expect, it, vi } from "vitest";
import {
  PlaceRepositoryManager,
  StoryModeCoordinator,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  PlaceFeatureSchema,
  ReadOnlyModeError,
  SeedDataFactory,
  StoryRouteBuilder,
  type CameraTarget,
  type PlaceFeature,
  type StoryOverlayRenderData,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  STORY_ACTIVE_LINE_LAYER_ID,
  STORY_COMPLETED_LINE_LAYER_ID,
  STORY_STOPS_CIRCLE_LAYER_ID,
  StoryPathAnimator,
} from "../src/map/index.ts";
import { StaticSnapshotAdapter } from "../src/services/index.ts";

function makePlace(
  id: string,
  title: string,
  coords: [number, number],
  overrides: Partial<PlaceFeature["properties"]> = {},
): PlaceFeature {
  return PlaceFeatureSchema.parse({
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: coords },
    properties: {
      id,
      title,
      countryCode: "JP",
      city: "Tokyo",
      status: "visited",
      category: "travel",
      tags: ["2026-japan"],
      markdownNote: `Notes for ${title}`,
      images: [],
      attributes: {},
      metrics: {},
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    },
  });
}

describe("Stage 10B: Trip Route / Story Mode", () => {
  it("sorts places by tripDay -> tripOrder -> visitedDate -> createdAt, builds valid great-circle arcs, and supports year/tag sub-story filters", () => {
    const builder = new StoryRouteBuilder();
    const places: PlaceFeature[] = [
      makePlace("p-late-date", "Sapporo", [141.3545, 43.0618], {
        visitedDate: "2026-05-05",
        createdAt: "2026-01-01T00:00:00.000Z",
        tags: ["2026-japan", "north"],
      }),
      makePlace("p-day1-order2", "Shibuya", [139.7016, 35.6595], {
        tripDay: 1,
        tripOrder: 2,
        visitedDate: "2026-05-02",
        tags: ["2026-japan"],
      }),
      makePlace("p-day1-order1", "Narita Airport", [140.3929, 35.772], {
        tripDay: 1,
        tripOrder: 1,
        visitedDate: "2026-05-02",
        tags: ["2026-japan"],
      }),
      makePlace("p-day2-order1", "Kyoto Station", [135.7588, 34.9858], {
        tripDay: 2,
        tripOrder: 1,
        visitedDate: "2026-05-03",
        tags: ["2026-japan"],
      }),
      makePlace("p-2025-other", "Taipei 101", [121.5645, 25.0339], {
        countryCode: "TW",
        city: "Taipei",
        visitedDate: "2025-11-10",
        createdAt: "2025-11-10T00:00:00.000Z",
        tags: ["taiwan"],
      }),
    ];

    const fullPlan = builder.buildRoute(places);
    expect(fullPlan.stops.map((s) => s.place.id)).toEqual([
      "p-day1-order1",
      "p-day1-order2",
      "p-day2-order1",
      "p-2025-other",
      "p-late-date",
    ]);

    expect(fullPlan.segments).toHaveLength(4);
    expect(fullPlan.stops[0]!.segmentDistanceKm).toBe(0);
    expect(fullPlan.stops[0]!.cumulativeDistanceKm).toBe(0);
    expect(fullPlan.totalDistanceKm).toBeGreaterThan(2000);

    // Every great-circle segment has 37 vertices (36 steps) within valid geographic bounds
    for (const seg of fullPlan.segments) {
      expect(seg.coordinates.length).toBe(37);
      for (const [lng, lat] of seg.coordinates) {
        expect(Number.isFinite(lng) && lng >= -180 && lng <= 180).toBe(true);
        expect(Number.isFinite(lat) && lat >= -90 && lat <= 90).toBe(true);
      }
    }

    // Sub-story filter by year + tag
    const japan2026 = builder.buildRoute(places, {
      year: 2026,
      tag: "2026-japan",
    });
    expect(japan2026.stops).toHaveLength(4);
    expect(japan2026.stops.some((s) => s.place.id === "p-2025-other")).toBe(
      false,
    );
  });

  it("manages playback state machine, prev/next/jumpTo bounds, distance-aware camera choreography, deep-link parsing, and strict timer cleanup", () => {
    const places: PlaceFeature[] = [
      makePlace("s1", "Taipei", [121.5645, 25.0339], { tripDay: 1, tripOrder: 1 }),
      makePlace("s2", "Tokyo", [139.7671, 35.6812], { tripDay: 2, tripOrder: 1 }),
      makePlace("s3", "Shinjuku", [139.7006, 35.6896], { tripDay: 2, tripOrder: 2 }),
    ];

    const cameras: CameraTarget[] = [];
    const renders: StoryOverlayRenderData[] = [];
    const coordinator = new StoryModeCoordinator();
    coordinator.bindCallbacks({
      onCameraTarget: (target) => cameras.push(target),
      onRenderData: (data) => renders.push(data),
    });

    // Deep-link URL query parsing
    const parsedLink = coordinator.parseStoryDeepLink(
      "?workspace=us_datacenters_sample&story=1&year=2026&tag=japan&autoplay=1",
    );
    expect(parsedLink).toEqual({
      shouldEnterStory: true,
      workspaceId: "us_datacenters_sample",
      year: 2026,
      tag: "japan",
      autoPlay: true,
    });
    expect(coordinator.parseStoryDeepLink("")).toEqual({
      shouldEnterStory: false,
      workspaceId: null,
      year: null,
      tag: null,
      autoPlay: false,
    });

    // Rejects fewer than 2 places
    expect(coordinator.enter([places[0]!])).toBe(false);

    // Enters story mode at stop 0
    expect(coordinator.enter(places)).toBe(true);
    expect(coordinator.getState().isActive).toBe(true);
    expect(coordinator.getState().status).toBe("paused");
    expect(coordinator.getState().currentIndex).toBe(0);
    expect(cameras[0]?.pitch).toBe(45);

    // Prev at index 0 stays clamped safely at 0
    coordinator.prev();
    expect(coordinator.getState().currentIndex).toBe(0);

    // Camera choreography adapts zoom to distance (Taipei->Tokyo >2000km vs Tokyo->Shinjuku <10km)
    const stops = coordinator.getState().stops;
    const longHaulCam = coordinator.computeCameraTargetForTransition(
      stops[0]!,
      stops[1]!,
    );
    const shortHopCam = coordinator.computeCameraTargetForTransition(
      stops[1]!,
      stops[2]!,
    );
    expect(longHaulCam.zoom).toBeLessThan(shortHopCam.zoom);
    expect(longHaulCam.pitch).toBe(45);
    expect(shortHopCam.pitch).toBe(45);

    // Play schedules dwell timer; pause & exit clean up every timer (zero leak)
    coordinator.play();
    expect(coordinator.getState().status).toBe("playing");
    expect(coordinator.hasActiveTimers()).toBe(true);

    coordinator.pause();
    expect(coordinator.getState().status).toBe("paused");
    expect(coordinator.hasActiveTimers()).toBe(false);

    // Jump to last stop & next clamps cleanly at finished
    coordinator.jumpTo(99);
    expect(coordinator.getState().currentIndex).toBe(2);
    expect(coordinator.getState().status).toBe("finished");

    expect(coordinator.buildShareQueryString("personal_travel")).toBe(
      "?workspace=personal_travel&story=1",
    );

    coordinator.play();
    expect(coordinator.hasActiveTimers()).toBe(true);
    coordinator.exit();
    expect(coordinator.getState().isActive).toBe(false);
    expect(coordinator.getState().status).toBe("idle");
    expect(coordinator.hasActiveTimers()).toBe(false);
    expect(renders[renders.length - 1]?.active).toBe(false);
  });

  it("renders StoryPathAnimator layers cleanly and removes every layer/source upon exit", () => {
    const layers = new Map<string, Record<string, unknown>>();
    const sources = new Map<string, { data: unknown; setData: ReturnType<typeof vi.fn> }>();

    const fakeMap = {
      getLayer: (id: string) => layers.get(id),
      addLayer: (def: Record<string, unknown>) => {
        layers.set(String(def.id), def);
      },
      removeLayer: (id: string) => {
        layers.delete(id);
      },
      getSource: (id: string) => sources.get(id),
      addSource: (id: string, def: { data: unknown }) => {
        sources.set(id, { data: def.data, setData: vi.fn() });
      },
      removeSource: (id: string) => {
        sources.delete(id);
      },
    };

    const animator = new StoryPathAnimator({
      getMap: () => fakeMap,
      isStyleReady: () => true,
    } as never);

    const p1 = makePlace("a", "A", [121.5, 25.0]);
    const p2 = makePlace("b", "B", [139.7, 35.6]);
    animator.update({
      active: true,
      stops: [
        { index: 0, stopNumber: 1, place: p1, segmentDistanceKm: 0, cumulativeDistanceKm: 0 },
        { index: 1, stopNumber: 2, place: p2, segmentDistanceKm: 2100, cumulativeDistanceKm: 2100 },
      ],
      currentIndex: 1,
      completedLineStrings: [[[121.5, 25.0], [139.7, 35.6]]],
      activeLineString: [[121.5, 25.0], [130.0, 30.0]],
      movingHead: [130.0, 30.0],
    });

    expect(layers.has(STORY_COMPLETED_LINE_LAYER_ID)).toBe(true);
    expect(layers.has(STORY_ACTIVE_LINE_LAYER_ID)).toBe(true);
    expect(layers.has(STORY_STOPS_CIRCLE_LAYER_ID)).toBe(true);

    animator.clear();
    expect(layers.size).toBe(0);
    expect(sources.size).toBe(0);
  });

  it("supports full Story Mode playback in read-only viewer mode while keeping all write methods hard-blocked", async () => {
    const seedFactory = new SeedDataFactory();
    const manifest = seedFactory.createDefaultWorkspaceManifest();
    const usPlaces = seedFactory.createUsDataCentersCollection();

    const staticAdapter = new StaticSnapshotAdapter({
      baseUrl: "./snapshot",
      fetchImpl: (async (url: string) => {
        if (url.endsWith("workspaces.json")) {
          return new Response(JSON.stringify(manifest), { status: 200 });
        }
        if (url.endsWith("us_datacenters_sample.geojson")) {
          return new Response(JSON.stringify(usPlaces), { status: 200 });
        }
        if (url.endsWith("personal_travel.geojson")) {
          return new Response(JSON.stringify(usPlaces), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      }) as unknown as typeof fetch,
    });

    const viewerFacade = new WorldMapFacade({
      appMode: "viewer",
      placeRepository: new PlaceRepositoryManager(staticAdapter),
      workspaceManager: new WorkspaceDatasetManager(staticAdapter),
    });

    await viewerFacade.initialize();
    expect(viewerFacade.isReadOnly()).toBe(true);

    // Story Mode works completely in viewer mode
    const entered = viewerFacade.enterStoryMode();
    expect(entered).toBe(true);
    expect(viewerFacade.getSnapshot().story.isActive).toBe(true);
    expect(viewerFacade.getSnapshot().story.stops.length).toBeGreaterThanOrEqual(2);

    viewerFacade.storyNext();
    expect(viewerFacade.getSnapshot().story.currentIndex).toBe(1);
    viewerFacade.setStorySpeed("fast");
    expect(viewerFacade.getSnapshot().story.speed).toBe("fast");
    viewerFacade.toggleStoryCinemaMode(false);
    expect(viewerFacade.getSnapshot().story.cinemaMode).toBe(false);
    viewerFacade.exitStoryMode();
    expect(viewerFacade.getSnapshot().story.isActive).toBe(false);

    // Write methods remain strictly locked with ReadOnlyModeError
    await expect(
      viewerFacade.createPlace({
        coordinates: [121.56, 25.03],
        title: "Blocked",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "travel",
        tags: [],
        markdownNote: "",
        images: [],
        attributes: {},
        metrics: {},
      }),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    viewerFacade.dispose();
  });
});
