import { describe, expect, it, vi } from "vitest";
import {
  CountryHubRegistry,
  FilterSearchCoordinator,
  LocaleCoordinator,
  MapEngineCoordinator,
  PlaceRepositoryManager,
} from "../src/coordinators/index.ts";
import {
  DomainValidationError,
  GeoJsonValidator,
  type CreatePlaceInput,
  type PlaceFeature,
  type PlacesFeatureCollection,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import { PlaceApiClient } from "../src/services/index.ts";
import { SeedDataFactory } from "../server/SeedDataFactory.ts";

function createFakeApiClient(initial: PlacesFeatureCollection): PlaceApiClient {
  let features = [...initial.features];

  const fetchMock: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();

    if (method === "GET" && url.endsWith("/api/places")) {
      return new Response(
        JSON.stringify({ type: "FeatureCollection", features }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "POST" && url.endsWith("/api/places")) {
      const payload = JSON.parse(String(init?.body)) as CreatePlaceInput;
      const now = new Date().toISOString();
      const created: PlaceFeature = {
        type: "Feature",
        id: `created-${features.length + 1}`,
        geometry: { type: "Point", coordinates: payload.coordinates },
        properties: {
          id: `created-${features.length + 1}`,
          title: payload.title,
          countryCode: payload.countryCode,
          city: payload.city,
          status: payload.status,
          category: payload.category,
          tags: payload.tags ?? [],
          ...(payload.rating !== undefined ? { rating: payload.rating } : {}),
          ...(payload.visitedDate !== undefined
            ? { visitedDate: payload.visitedDate }
            : {}),
          markdownNote: payload.markdownNote ?? "",
          images: payload.images ?? [],
          attributes: payload.attributes ?? {},
          metrics: payload.metrics ?? {},
          createdAt: now,
          updatedAt: now,
        },
      };
      features = [...features, created];
      return new Response(JSON.stringify(created), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "PUT") {
      const id = decodeURIComponent(url.split("/").pop() ?? "");
      const payload = JSON.parse(String(init?.body)) as CreatePlaceInput;
      const existing = features.find((item) => item.id === id);
      if (!existing) {
        return new Response(
          JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }),
          { status: 404 },
        );
      }
      const updated: PlaceFeature = {
        ...existing,
        geometry: { type: "Point", coordinates: payload.coordinates },
        properties: {
          ...existing.properties,
          title: payload.title,
          countryCode: payload.countryCode,
          city: payload.city,
          status: payload.status,
          category: payload.category,
          tags: payload.tags ?? [],
          ...(payload.rating !== undefined ? { rating: payload.rating } : {}),
          ...(payload.visitedDate !== undefined
            ? { visitedDate: payload.visitedDate }
            : {}),
          markdownNote: payload.markdownNote ?? "",
          images: payload.images ?? [],
          updatedAt: new Date().toISOString(),
        },
      };
      features = features.map((item) => (item.id === id ? updated : item));
      return new Response(JSON.stringify(updated), { status: 200 });
    }

    if (method === "DELETE") {
      const id = decodeURIComponent(url.split("/").pop() ?? "");
      features = features.filter((item) => item.id !== id);
      return new Response(JSON.stringify({ deletedId: id }), { status: 200 });
    }

    return new Response("Unhandled", { status: 500 });
  };

  return new PlaceApiClient({
    baseUrl: "http://localhost/api/places",
    fetchImpl: fetchMock,
  });
}

describe("Layer 2 Coordinators & Layer 1 WorldMapFacade", () => {
  const seedCollection = new SeedDataFactory().createSeedCollection(
    "2026-01-01T00:00:00.000Z",
  );

  it("CountryHubRegistry exposes 4 regions (18 curated countries), WORLD view, and global bilingual country search", () => {
    const registry = new CountryHubRegistry();

    expect(registry.getRegions()).toEqual([
      "asia",
      "europe",
      "americas",
      "oceania",
    ]);
    expect(registry.getHubCountriesByRegion("asia").map((c) => c.code)).toEqual([
      "TW",
      "JP",
      "KR",
      "CN",
      "SG",
      "HK",
      "TH",
    ]);
    expect(
      registry.getHubCountriesByRegion("europe").map((c) => c.code),
    ).toEqual(["GB", "FR", "DE", "IT", "CH", "ES", "NL"]);
    expect(
      registry.getHubCountriesByRegion("americas").map((c) => c.code),
    ).toEqual(["US", "CA"]);
    expect(
      registry.getHubCountriesByRegion("oceania").map((c) => c.code),
    ).toEqual(["AU", "NZ"]);

    expect(registry.isHubCountry("cn")).toBe(true);
    expect(registry.isHubCountry("ch")).toBe(true);
    expect(registry.isHubCountry("IS")).toBe(false);
    expect(registry.getCameraTarget("SG").zoom).toBeGreaterThan(10);
    expect(registry.getCameraTarget("WORLD")).toEqual(registry.getWorldView());

    // Bilingual display names & global ISO search
    expect(registry.getCountryDisplayName("CH", "zh-TW")).toBe("瑞士");
    expect(registry.getCountryDisplayName("CH", "en")).toBe("Switzerland");
    expect(registry.getCountryDisplayName("IS", "zh-TW")).toBe("冰島");
    expect(
      registry.searchWorldCountries("瑞士").some((c) => c.code === "CH"),
    ).toBe(true);
    expect(
      registry.searchWorldCountries("iceland").some((c) => c.code === "IS"),
    ).toBe(true);
  });

  it("FilterSearchCoordinator synchronizes status, country, category, tag, and keyword filters", () => {
    const coordinator = new FilterSearchCoordinator();
    const places = seedCollection.features;

    coordinator.setCountryCode("CN");
    expect(coordinator.filterPlaces(places)).toHaveLength(2);

    coordinator.setStatus("visited");
    const cnVisited = coordinator.filterPlaces(places);
    expect(cnVisited).toHaveLength(1);
    expect(cnVisited[0]?.properties.city).toBe("Shanghai");

    coordinator.reset();
    coordinator.setCategory("tech_hub");
    expect(coordinator.filterPlaces(places)).toHaveLength(2);

    coordinator.setSearchQuery("singapore");
    const sgTech = coordinator.filterPlaces(places);
    expect(sgTech).toHaveLength(1);
    expect(sgTech[0]?.properties.countryCode).toBe("SG");

    const stats = coordinator.computeCountryStats(places, [
      "TW",
      "JP",
      "KR",
      "CN",
      "SG",
      "US",
      "AU",
      "GB",
      "FR",
      "CH",
    ]);
    expect(stats["TW"]).toEqual({ total: 2, visited: 1, wishlist: 1 });
    expect(stats["GB"]).toEqual({ total: 1, visited: 1, wishlist: 0 });
    expect(coordinator.computeWorldStats(places)).toEqual({
      total: 16,
      visited: 8,
      wishlist: 8,
    });
  });

  it("PlaceRepositoryManager blocks invalid write payloads before hitting PlaceApiClient", async () => {
    const spyFetch = vi.fn<typeof fetch>();
    const client = new PlaceApiClient({
      baseUrl: "http://localhost/api/places",
      fetchImpl: spyFetch,
    });
    const repo = new PlaceRepositoryManager(client, new GeoJsonValidator());

    await expect(
      repo.create({
        coordinates: [999, 0],
        title: "Invalid Coord",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "travel",
        tags: [],
        markdownNote: "",
        images: [],
      }),
    ).rejects.toThrow(DomainValidationError);

    expect(spyFetch).not.toHaveBeenCalled();
  });

  it("WorldMapFacade orchestrates load, locale switching synced to map, regional hub flyTo, projection toggle, and CRUD", async () => {
    const mapCoordinator = new MapEngineCoordinator();
    const flyToSpy = vi.spyOn(mapCoordinator, "flyTo");
    const syncPlacesSpy = vi.spyOn(mapCoordinator, "syncPlaces");
    const setProjectionSpy = vi.spyOn(mapCoordinator, "setProjection");
    const setMapLocaleSpy = vi.spyOn(mapCoordinator, "setLocale");

    const repo = new PlaceRepositoryManager(
      createFakeApiClient(seedCollection),
      new GeoJsonValidator(),
    );
    const facade = new WorldMapFacade({
      mapCoordinator,
      placeRepository: repo,
      filterCoordinator: new FilterSearchCoordinator(),
      countryHubRegistry: new CountryHubRegistry(),
      localeCoordinator: new LocaleCoordinator({ storage: null }),
    });

    const notifications = vi.fn();
    const unsubscribe = facade.subscribe(notifications);

    // Default locale is zh-TW
    expect(facade.getLocale()).toBe("zh-TW");
    expect(facade.getSnapshot().locale).toBe("zh-TW");
    expect(facade.getCountryDisplayName("FR")).toBe("法國");

    // Switching locale updates snapshot and propagates to MapEngineCoordinator
    facade.setLocale("en");
    expect(facade.getLocale()).toBe("en");
    expect(facade.getSnapshot().locale).toBe("en");
    expect(facade.getCountryDisplayName("FR")).toBe("France");
    expect(setMapLocaleSpy).toHaveBeenCalledWith("en");

    facade.toggleLocale();
    expect(facade.getLocale()).toBe("zh-TW");
    expect(setMapLocaleSpy).toHaveBeenCalledWith("zh-TW");

    await facade.initialize();
    expect(facade.getSnapshot().places).toHaveLength(16);
    expect(facade.getSnapshot().filteredPlaces).toHaveLength(16);
    expect(notifications).toHaveBeenCalled();

    // Regional hub focus triggers flyTo and filters map & list in sync (Europe -> CH)
    facade.focusCountry("CH");
    expect(facade.getSnapshot().activeHubCode).toBe("CH");
    expect(facade.getSnapshot().filteredPlaces).toHaveLength(1);
    expect(flyToSpy).toHaveBeenCalledWith(
      expect.objectContaining({ center: [8.2275, 46.8182] }),
    );
    expect(syncPlacesSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        features: expect.arrayContaining([
          expect.objectContaining({ id: "seed-ch-zurich-lindenhof" }),
        ]),
      }),
    );

    // 2D / 3D projection toggle
    expect(facade.getSnapshot().projection).toBe("globe");
    facade.toggleProjection();
    expect(setProjectionSpy).toHaveBeenCalledWith("mercator");
    expect(facade.getSnapshot().projection).toBe("mercator");

    // Reset filters restores all places and flies back to WORLD view
    facade.resetFilters();
    expect(facade.getSnapshot().filteredPlaces).toHaveLength(16);
    expect(facade.getSnapshot().activeHubCode).toBe("WORLD");

    // Create, update, and delete synchronize across snapshot & map (global ISO-2 country)
    const created = await facade.createPlace({
      coordinates: [-21.9426, 64.1466],
      title: "Hallgrimskirkja",
      countryCode: "IS",
      city: "Reykjavik",
      status: "wishlist",
      category: "landmark",
      tags: ["nordic", "aurora"],
      markdownNote: "Winter aurora trip.",
      images: [],
    });

    expect(facade.getSnapshot().places).toHaveLength(17);
    expect(facade.getSnapshot().selectedPlaceId).toBe(created.id);
    expect(facade.getSnapshot().countryStats["IS"]?.total).toBe(1);

    await facade.updatePlace(created.id, {
      coordinates: [-21.9426, 64.1466],
      title: "Hallgrimskirkja Tower",
      countryCode: "IS",
      city: "Reykjavik",
      status: "visited",
      category: "landmark",
      tags: ["nordic"],
      rating: 5,
      visitedDate: "2026-02-14",
      markdownNote: "Amazing view over snowy rooftops.",
      images: [],
    });
    expect(facade.getSnapshot().selectedPlace?.properties.title).toBe(
      "Hallgrimskirkja Tower",
    );

    await facade.deletePlace(created.id);
    expect(facade.getSnapshot().places).toHaveLength(16);
    expect(facade.getSnapshot().selectedPlaceId).toBeNull();
    expect(facade.getSnapshot().editorMode).toBe("closed");

    // Pick-coordinate mode updates draft coordinates cleanly
    facade.openCreateDraft([2.3522, 48.8566]);
    expect(facade.getSnapshot().editorMode).toBe("create");
    expect(facade.getSnapshot().draftCoordinates).toEqual([2.3522, 48.8566]);
    facade.setPickCoordinateMode(true);
    expect(facade.getSnapshot().isPickCoordinateMode).toBe(true);
    facade.closeEditor();
    expect(facade.getSnapshot().isPickCoordinateMode).toBe(false);

    unsubscribe();
  });
});
