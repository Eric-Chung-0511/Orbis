import { describe, expect, it, vi } from "vitest";
import {
  FilterSearchCoordinator,
  MapEngineCoordinator,
  PlaceRepositoryManager,
  SpatialToolCoordinator,
} from "../src/coordinators/index.ts";
import {
  ExternalPortalUrlBuilder,
  RandomPlacePicker,
  type PlaceFeature,
  type PlacesFeatureCollection,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import { StaticSnapshotAdapter, type IStorageAdapter } from "../src/services/storage/index.ts";

function makePlace(
  id: string,
  title: string,
  coords: [number, number],
  overrides: Partial<PlaceFeature["properties"]> = {},
): PlaceFeature {
  return {
    type: "Feature",
    id,
    geometry: {
      type: "Point",
      coordinates: coords,
    },
    properties: {
      id,
      title,
      countryCode: "TW",
      city: "Taipei",
      status: "wishlist",
      category: "cafe",
      tags: ["coffee"],
      markdownNote: "",
      images: [],
      attributes: {},
      metrics: {},
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    },
  };
}

function createReadOnlyMockAdapter(
  collection: PlacesFeatureCollection,
): IStorageAdapter {
  return {
    adapterName: "http",
    isReadOnly: false,
    loadWorkspaceManifest: vi.fn(),
    createWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    importPlaces: vi.fn(),
    loadWorkspacePlaces: async () => collection,
    createPlace: vi.fn(),
    updatePlace: vi.fn(),
    deletePlace: vi.fn(),
    clearWorkspacePlaces: vi.fn(),
    setAllWorkspacePlacesStatus: vi.fn(),
  };
}

describe("Random Place Picker & Zero-Fee Official Navigation Portals", () => {
  it("handles 0 items, 1 item, anti-repeat full deck draws, and clean round reset in RandomPlacePicker", () => {
    const picker = new RandomPlacePicker(() => 0);

    // 0 candidates -> null without throwing
    expect(picker.pick([])).toBeNull();
    expect(picker.getDrawnCount()).toBe(0);

    // 1 candidate -> always returns that item
    const solo = makePlace("p1", "Solo Cafe", [121.56, 25.03]);
    expect(picker.pick([solo])?.id).toBe("p1");
    expect(picker.pick([solo])?.id).toBe("p1");

    // 3 candidates -> draws all 3 uniquely before resetting
    picker.reset();
    const candidates = [
      makePlace("a", "Cafe A", [121.51, 25.04]),
      makePlace("b", "Cafe B", [121.54, 25.03]),
      makePlace("c", "Cafe C", [121.56, 25.02]),
    ];

    const round1 = [
      picker.pick(candidates)!.id,
      picker.pick(candidates)!.id,
      picker.pick(candidates)!.id,
    ];
    expect(new Set(round1).size).toBe(3);

    // Next draw starts round 2 and avoids immediately repeating the last drawn item from round 1
    const firstOfRound2 = picker.pick(candidates)!.id;
    expect(firstOfRound2).not.toBe(round1[2]);
    expect(picker.getDrawnCount()).toBe(1);
  });

  it("builds strict zero-fee Google Maps and Apple Maps navigation URLs and validates WGS-84 coordinates", () => {
    const builder = new ExternalPortalUrlBuilder();

    expect(builder.buildGoogleMapsDirectionsUrl([121.5645, 25.0339])).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=25.0339,121.5645",
    );
    expect(builder.buildAppleMapsDirectionsUrl([121.5645, 25.0339])).toBe(
      "https://maps.apple.com/?daddr=25.0339,121.5645",
    );
    expect(builder.buildByKind("google_directions", [139.7006, 35.6595])).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=35.6595,139.7006",
    );
    expect(builder.buildByKind("apple_directions", [139.7006, 35.6595])).toBe(
      "https://maps.apple.com/?daddr=35.6595,139.7006",
    );

    expect(() => builder.buildGoogleMapsDirectionsUrl([181, 25])).toThrow();
    expect(() => builder.buildAppleMapsDirectionsUrl([121, -95])).toThrow();
    expect(() => builder.buildGoogleMapsDirectionsUrl([Number.NaN, 25])).toThrow();
  });

  it("integrates sidebar filters and active spatial radius buffer into WorldMapFacade.pickRandomPlace()", async () => {
    const taipei1 = makePlace("tw-1", "Dadaocheng Coffee", [121.509, 25.056], {
      status: "wishlist",
      category: "cafe",
      tags: ["taipei"],
    });
    const taipei2 = makePlace("tw-2", "Xinyi Ramen", [121.564, 25.033], {
      status: "wishlist",
      category: "travel",
      tags: ["taipei"],
    });
    const kaohsiung = makePlace("tw-3", "Pier-2 Art Center", [120.281, 22.62], {
      status: "wishlist",
      category: "cafe",
      city: "Kaohsiung",
      tags: ["south"],
    });

    const collection: PlacesFeatureCollection = {
      type: "FeatureCollection",
      features: [taipei1, taipei2, kaohsiung],
    };

    const flyToSpy = vi.fn();
    const setSelectedPlaceIdSpy = vi.fn();
    const mapCoordinator = {
      setLocale: vi.fn(),
      setVisualMode: vi.fn(),
      getVisualMode: () => "both",
      setColorScheme: vi.fn(),
      syncPlaces: vi.fn(),
      syncChoropleth: vi.fn(),
      syncTracks: vi.fn(),
      setTracksVisible: vi.fn(),
      syncOverlayPlaces: vi.fn(),
      syncSpatialOverlay: vi.fn(),
      setSpatialToolActive: vi.fn(),
      syncWaybackOverlay: vi.fn(),
      syncOsintOverlay: vi.fn(),
      syncWebcamsOverlay: vi.fn(),
      syncStoryOverlay: vi.fn(),
      setPickCoordinateMode: vi.fn(),
      setSelectedPlaceId: setSelectedPlaceIdSpy,
      flyTo: flyToSpy,
      getDeckLens: () => "none",
      getDeckLensConfig: () => ({
        radiusKm: 50,
        elevationScale: 100,
        weightMetricField: "count",
      }),
      setDeckLensConfig: vi.fn(),
      getProjection: () => "mercator",
      unmount: vi.fn(),
    } as unknown as MapEngineCoordinator;

    const placeRepository = new PlaceRepositoryManager(
      createReadOnlyMockAdapter(collection),
    );
    await placeRepository.loadAll();

    const spatialToolCoordinator = new SpatialToolCoordinator();
    const filterCoordinator = new FilterSearchCoordinator(
      {},
      new RandomPlacePicker(() => 0),
    );

    const facade = new WorldMapFacade({
      appMode: "studio",
      mapCoordinator,
      placeRepository,
      filterCoordinator,
      spatialToolCoordinator,
    });

    // 1. Respects sidebar category filter ("cafe" -> taipei1 & kaohsiung)
    facade.setCategoryFilter("cafe");
    expect(facade.getSnapshot().randomPickCandidateCount).toBe(2);
    expect(facade.getSnapshot().isRandomPickFromRadius).toBe(false);

    const picked1 = facade.pickRandomPlace();
    expect(picked1?.id).toBe("tw-1");
    expect(facade.getSnapshot().selectedPlaceId).toBe("tw-1");
    expect(facade.getSnapshot().lastRandomPickedPlaceId).toBe("tw-1");
    expect(facade.getSnapshot().editorMode).toBe("view");
    expect(setSelectedPlaceIdSpy).toHaveBeenCalledWith("tw-1");
    expect(flyToSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        center: taipei1.geometry.coordinates,
        zoom: 13.5,
        pitch: 45,
      }),
    );

    // 2. When spatial radius buffer is active, restricts random pick strictly to radius pool
    spatialToolCoordinator.setMode("radius_query");
    spatialToolCoordinator.setRadiusKm(30);
    spatialToolCoordinator.handleMapClick([120.281, 22.62]); // centered on Kaohsiung
    spatialToolCoordinator.setRadiusResult({
      center: [120.281, 22.62],
      radiusKm: 30,
      totalPlaces: 1,
      matchingPlaceIds: ["tw-3"],
      uniqueCountries: 1,
      uniqueRegions: 0,
      metricAggregates: [],
      countryBuckets: [],
      regionBuckets: [],
      categoryBuckets: [],
    });

    const pickedRadius = facade.pickRandomPlace();
    expect(pickedRadius?.id).toBe("tw-3");
    expect(facade.getSnapshot().isRandomPickFromRadius).toBe(true);
    expect(facade.getSnapshot().randomPickCandidateCount).toBe(1);

    // 3. When no candidates match, returns null cleanly
    facade.setSearchQuery("nonexistent-place-xyz");
    expect(facade.getSnapshot().randomPickCandidateCount).toBe(0);
    expect(facade.pickRandomPlace()).toBeNull();

    facade.dispose();
  });

  it("allows pickRandomPlace() seamlessly in read-only viewer mode without throwing ReadOnlyModeError", async () => {
    const place = makePlace("v1", "Taipei 101", [121.5645, 25.0339]);
    const staticAdapter = new StaticSnapshotAdapter({
      fetchImpl: vi.fn(async (url: string) => {
        if (url.endsWith("workspaces.json")) {
          return new Response(
            JSON.stringify({
              version: 1,
              defaultWorkspaceId: "public_ws",
              workspaces: [
                {
                  id: "public_ws",
                  name: { "zh-TW": "公開地圖", en: "Public Atlas" },
                  description: { "zh-TW": "公開", en: "Public" },
                  themeType: "travel",
                  defaultVisualMode: "both",
                  colorScheme: {
                    primary: "#34d399",
                    secondary: "#fbbf24",
                    choroplethLow: "#0f766e",
                    choroplethHigh: "#34d399",
                  },
                  filePath: "data/workspaces/public_ws.geojson",
                  metricFields: [],
                  dimensionFields: [],
                  isShareable: true,
                  createdAt: "2026-01-01T00:00:00.000Z",
                  updatedAt: "2026-01-01T00:00:00.000Z",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("public_ws.geojson")) {
          return new Response(
            JSON.stringify({ type: "FeatureCollection", features: [place] }),
            { status: 200 },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as unknown as typeof fetch,
    });

    const placeRepository = new PlaceRepositoryManager(staticAdapter);
    await placeRepository.loadAll("public_ws");

    const viewerFacade = new WorldMapFacade({
      appMode: "viewer",
      placeRepository,
    });

    expect(viewerFacade.isReadOnly()).toBe(true);
    const chosen = viewerFacade.pickRandomPlace();
    expect(chosen?.id).toBe("v1");
    expect(viewerFacade.getSnapshot().selectedPlaceId).toBe("v1");
    expect(viewerFacade.getSnapshot().lastRandomPickedPlaceId).toBe("v1");

    viewerFacade.dispose();
  });
});
