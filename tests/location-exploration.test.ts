import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { PlacesApiMiddleware } from "../server/PlacesApiMiddleware.ts";
import {
  GeocodingCoordinator,
  LocationInspectCoordinator,
  MapEngineCoordinator,
  PlaceRepositoryManager,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  ExternalPortalUrlBuilder,
  ReadOnlyModeError,
  normalizeLocationCategory,
  validateWikipediaSummaryUrl,
  type GeocodingResult,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  CHOROPLETH_FILL_LAYER_ID,
  CameraController,
  CountryChoroplethRenderer,
  INSPECTION_PIN_CORE_LAYER_ID,
  INSPECTION_PIN_SOURCE_ID,
  InspectionPinRenderer,
  PLACES_CIRCLE_LAYER_ID,
  extractRenderedFeatureHints,
} from "../src/map/index.ts";
import {
  IndexedDbStorageAdapter,
  OverpassNearbyClient,
  PhotonGeocodingClient,
  WikipediaSummaryClient,
  type IndexedDbKeyValueStore,
} from "../src/services/index.ts";

function createMemoryKvStore(): IndexedDbKeyValueStore {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return map.get(key) as T | undefined;
    },
    async set<T>(key: string, value: T): Promise<void> {
      map.set(key, structuredClone(value));
    },
    async delete(key: string): Promise<void> {
      map.delete(key);
    },
    async keys(): Promise<string[]> {
      return [...map.keys()];
    },
    async clear(): Promise<void> {
      map.clear();
    },
  };
}

function createFakeMapForCamera(options: {
  zoom?: number;
  pitch?: number;
  existingLayers?: readonly string[];
  queryHitsByLayer?: Readonly<Record<string, unknown[]>>;
  unfilteredRenderedFeatures?: readonly unknown[];
} = {}) {
  let currentZoom = options.zoom ?? 12;
  let currentPitch = options.pitch ?? 0;
  const listeners = new Map<string, Array<(evt: unknown) => void>>();
  const sources = new Map<string, { data: unknown; setData: (d: unknown) => void }>();
  const layers = new Set<string>(options.existingLayers ?? []);

  const flyToCalls: unknown[] = [];
  const fitBoundsCalls: unknown[] = [];

  const map = {
    flyTo: vi.fn((opts: { zoom?: number; pitch?: number }) => {
      flyToCalls.push(opts);
      if (typeof opts.zoom === "number") currentZoom = opts.zoom;
      if (typeof opts.pitch === "number") currentPitch = opts.pitch;
    }),
    fitBounds: vi.fn((bounds: unknown, opts: unknown) => {
      fitBoundsCalls.push({ bounds, opts });
    }),
    easeTo: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    setProjection: vi.fn(),
    getZoom: () => currentZoom,
    getPitch: () => currentPitch,
    getBearing: () => 0,
    getCenter: () => ({ lng: 121.5313, lat: 25.1119 }),
    getBounds: () => ({
      getWest: () => 121.4,
      getSouth: () => 25.0,
      getEast: () => 121.7,
      getNorth: () => 25.2,
    }),
    getCanvas: () => ({
      style: { cursor: "" },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }),
    }),
    getContainer: () => ({ clientWidth: 1000, clientHeight: 800 }),
    getStyle: () => ({
      layers: [...layers].map((id) => ({ id, type: "circle" })),
    }),
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    addLayer: vi.fn((layer: { id: string }) => {
      layers.add(layer.id);
    }),
    getSource: (id: string) => sources.get(id),
    addSource: vi.fn((id: string, spec: { data: unknown }) => {
      const entry = {
        data: spec.data,
        setData: vi.fn((next: unknown) => {
          entry.data = next;
        }),
      };
      sources.set(id, entry);
    }),
    setPaintProperty: vi.fn(),
    setLayoutProperty: vi.fn(),
    queryRenderedFeatures: vi.fn(
      (_pointOrBox: unknown, opts?: { layers?: string[] }) => {
        if (opts?.layers) {
          const hits: unknown[] = [];
          for (const layerId of opts.layers) {
            const matched = options.queryHitsByLayer?.[layerId];
            if (matched) {
              hits.push(...matched);
            }
          }
          return hits;
        }
        return options.unfilteredRenderedFeatures ?? [];
      },
    ),
    on: vi.fn((event: string, arg2: unknown, arg3?: unknown) => {
      const handler = (typeof arg2 === "function" ? arg2 : arg3) as (
        evt: unknown,
      ) => void;
      const key = typeof arg2 === "string" ? `${event}:${arg2}` : event;
      const list = listeners.get(key) ?? [];
      list.push(handler);
      listeners.set(key, list);
    }),
    off: vi.fn(),
  };

  const surface = {
    getMap: () => map,
    isStyleReady: () => true,
  };

  return {
    map,
    surface,
    flyToCalls,
    fitBoundsCalls,
    sources,
    layers,
    setZoom: (z: number) => {
      currentZoom = z;
    },
    emitClick: (lng: number, lat: number, x = 500, y = 400) => {
      const evt = {
        lngLat: { lng, lat, wrap: () => ({ lng, lat }) },
        point: { x, y },
      };
      for (const handler of listeners.get("click") ?? []) {
        handler(evt);
      }
      for (const handler of listeners.get(`click:${CHOROPLETH_FILL_LAYER_ID}`) ?? []) {
        handler({
          ...evt,
          features: [{ properties: { ISO_A2: "TW" } }],
        });
      }
    },
  };
}

describe("Location Exploration: Ephemeral Pin, Adaptive FlyTo, Tap-to-Inspect & Preview Card", () => {
  it("applies viewport location bias for Taiwan landmarks in Photon & Nominatim URLs", () => {
    const client = new PhotonGeocodingClient({ appMode: "pwa" });
    const taipeiCenter: [number, number] = [121.5313, 25.1119];

    const photonUrl = client.buildPhotonSearchUrl(
      "大葉高島屋",
      "zh-TW",
      6,
      taipeiCenter,
    );
    expect(photonUrl).toContain("https://photon.komoot.io/api?");
    expect(photonUrl).toContain("lat=25.1119");
    expect(photonUrl).toContain("lon=121.5313");

    const nominatimUrl = client.buildNominatimSearchUrl(
      "大葉高島屋",
      "zh-TW",
      6,
      taipeiCenter,
    );
    expect(nominatimUrl).toContain("https://nominatim.openstreetmap.org/search?");
    expect(nominatimUrl).toContain("viewbox=");

    const parsed = client.parsePhotonResponse({
      features: [
        {
          geometry: { type: "Point", coordinates: [121.53131, 25.11192] },
          properties: {
            osm_id: 99001,
            osm_key: "shop",
            osm_value: "department_store",
            name: "大葉高島屋",
            street: "忠誠路二段",
            housenumber: "55號",
            district: "士林區",
            city: "臺北市",
            country: "臺灣",
            countrycode: "tw",
          },
        },
      ],
    });

    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.title).toBe("大葉高島屋");
    expect(parsed[0]!.featureType).toBe("poi");
    expect(parsed[0]!.osmKey).toBe("shop");
    expect(parsed[0]!.osmValue).toBe("department_store");
    expect(parsed[0]!.address).toContain("忠誠路二段 55號");

    const normalized = normalizeLocationCategory(
      parsed[0]!.osmKey,
      parsed[0]!.osmValue,
    );
    expect(normalized.label["zh-TW"]).toBe("百貨商場");
    expect(normalized.label.en).toBe("Shopping Mall");
  });

  it("performs Adaptive FlyTo (POI 16.5/45deg, district 13.5, city/country bbox) and smart tap zoom", () => {
    const fake = createFakeMapForCamera({ zoom: 11, pitch: 0 });
    const cameraController = new CameraController(fake.surface as never);
    const pinRenderer = new InspectionPinRenderer(fake.surface as never);
    const mapCoordinator = new MapEngineCoordinator({
      surface: fake.surface as never,
      cameraController,
      inspectionPinRenderer: pinRenderer,
    });

    // 1. POI -> zoom 16.5, pitch 45
    const poiHit: GeocodingResult = {
      id: "poi-1",
      title: "大葉高島屋",
      subtitle: "士林區, 臺北市",
      countryCode: "TW",
      city: "臺北市",
      lng: 121.53131,
      lat: 25.11192,
      featureType: "poi",
      provider: "photon",
    };
    mapCoordinator.flyToSearchResult(poiHit);
    expect(fake.flyToCalls.at(-1)).toMatchObject({
      center: [121.53131, 25.11192],
      zoom: 16.5,
      pitch: 45,
    });

    // 2. District -> zoom 13.5
    mapCoordinator.flyToSearchResult({
      ...poiHit,
      id: "dist-1",
      title: "士林區",
      featureType: "district",
    });
    expect(fake.flyToCalls.at(-1)).toMatchObject({
      zoom: 13.5,
      pitch: 25,
    });

    // 3. City with bbox -> fitBounds
    mapCoordinator.flyToSearchResult({
      ...poiHit,
      id: "city-1",
      title: "臺北市",
      featureType: "city",
      bbox: [121.45, 24.96, 121.67, 25.21],
    });
    expect(fake.fitBoundsCalls).toHaveLength(1);

    // 4. Map tap when zoom < 15.5 -> zooms in to 16
    fake.setZoom(13.0);
    mapCoordinator.focusMapTapLocation([121.5313, 25.1119]);
    expect(fake.flyToCalls.at(-1)).toMatchObject({
      center: [121.5313, 25.1119],
      zoom: 16,
    });

    // 5. Map tap when already zoomed in at 17.5 -> keeps 17.5 (never zooms out)
    fake.setZoom(17.5);
    mapCoordinator.focusMapTapLocation([121.5315, 25.112]);
    expect(fake.flyToCalls.at(-1)).toMatchObject({
      center: [121.5315, 25.112],
      zoom: 17.5,
    });

    // 6. Ephemeral amber-gold inspection pin renders and clears cleanly
    pinRenderer.initializeLayers();
    mapCoordinator.setInspectionPin({
      coordinates: [121.53131, 25.11192],
      label: "大葉高島屋",
    });
    expect(fake.layers.has(INSPECTION_PIN_CORE_LAYER_ID)).toBe(true);
    const pinSource = fake.sources.get(INSPECTION_PIN_SOURCE_ID);
    expect(
      (pinSource?.data as { features: Array<{ properties: { label: string } }> })
        .features[0]?.properties.label,
    ).toBe("大葉高島屋");

    mapCoordinator.setInspectionPin(null);
    expect(
      (pinSource?.data as { features: unknown[] }).features,
    ).toHaveLength(0);
  });

  it("prevents Tap-to-Inspect conflicts with saved pins, clusters, spatial tools, and macro country clicks", () => {
    const inspectSpy = vi.fn();
    const spatialSpy = vi.fn();
    const countrySpy = vi.fn();

    // Case A: Click hits an existing saved place pin -> must NOT trigger building inspection
    const fakeSavedPinHit = createFakeMapForCamera({
      zoom: 16,
      existingLayers: [PLACES_CIRCLE_LAYER_ID, "places-cluster-circle"],
      queryHitsByLayer: {
        [PLACES_CIRCLE_LAYER_ID]: [{ properties: { id: "saved-1" } }],
      },
    });
    const controllerA = new CameraController(fakeSavedPinHit.surface as never);
    controllerA.bindMapLocationInspectHandler(inspectSpy);
    controllerA.applyPendingState();
    fakeSavedPinHit.emitClick(121.5313, 25.1119);
    expect(inspectSpy).not.toHaveBeenCalled();

    // Case B: Click hits a cluster circle -> must NOT trigger building inspection
    const fakeClusterHit = createFakeMapForCamera({
      zoom: 12,
      existingLayers: [PLACES_CIRCLE_LAYER_ID, "my-world-map-places-cluster"],
      queryHitsByLayer: {
        "my-world-map-places-cluster": [{ properties: { cluster: true } }],
      },
    });
    const controllerB = new CameraController(fakeClusterHit.surface as never);
    controllerB.bindMapLocationInspectHandler(inspectSpy);
    controllerB.applyPendingState();
    fakeClusterHit.emitClick(121.5313, 25.1119);
    expect(inspectSpy).not.toHaveBeenCalled();

    // Case C: Spatial radius tool is active -> routes to spatial tool, NOT building inspection
    const fakeSpatial = createFakeMapForCamera({ zoom: 16 });
    const controllerC = new CameraController(fakeSpatial.surface as never);
    controllerC.bindSpatialToolClickHandler(spatialSpy);
    controllerC.bindMapLocationInspectHandler(inspectSpy);
    controllerC.setSpatialToolActive(true);
    controllerC.applyPendingState();
    fakeSpatial.emitClick(121.5313, 25.1119);
    expect(spatialSpy).toHaveBeenCalledWith([121.5313, 25.1119]);
    expect(inspectSpy).not.toHaveBeenCalled();

    // Case D: Pure click on a rendered street-level building -> triggers building inspection, NOT country news
    const fakeBuilding = createFakeMapForCamera({
      zoom: 16,
      existingLayers: [CHOROPLETH_FILL_LAYER_ID],
      queryHitsByLayer: {
        [CHOROPLETH_FILL_LAYER_ID]: [{ properties: { ISO_A2: "TW" } }],
      },
      unfilteredRenderedFeatures: [
        {
          layer: { id: "poi_label", type: "symbol" },
          sourceLayer: "poi",
          properties: {
            "name:zh-Hant": "大葉高島屋",
            class: "shop",
            subclass: "department_store",
          },
        },
      ],
    });
    const choropleth = new CountryChoroplethRenderer(fakeBuilding.surface as never);
    choropleth.bindCountryClickHandler(countrySpy);
    choropleth.initializeLayers();

    const controllerD = new CameraController(fakeBuilding.surface as never);
    controllerD.bindMapLocationInspectHandler(inspectSpy);
    controllerD.applyPendingState();
    fakeBuilding.emitClick(121.5313, 25.1119);

    expect(countrySpy).not.toHaveBeenCalled();
    expect(inspectSpy).toHaveBeenCalledTimes(1);
    expect(inspectSpy.mock.calls[0]![0].renderedFeatures[0]).toMatchObject({
      nameZh: "大葉高島屋",
      isPoi: true,
    });

    // Case E: Macro zoom (< 6.5) click on country polygon -> triggers Country Intel, NOT building inspection
    inspectSpy.mockClear();
    fakeBuilding.setZoom(3.5);
    fakeBuilding.emitClick(121.5313, 25.1119);
    expect(countrySpy).toHaveBeenCalledWith("TW", [121.5313, 25.1119]);
    expect(inspectSpy).not.toHaveBeenCalled();

    // Pure rendered feature extraction ignores custom Orbis overlay layers
    const extracted = extractRenderedFeatureHints([
      {
        layer: { id: "my-world-map-places-circle", type: "circle" },
        properties: { name: "Should Ignore" },
      },
      {
        layer: { id: "building-3d", type: "fill-extrusion" },
        sourceLayer: "building",
        properties: { name: "Taipei 101" },
      },
    ]);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]!.name).toBe("Taipei 101");
  });

  it("supports full Search/Map-Tap inspection, Wikipedia best-effort, GPS distance, external portals, and 1-tap save to IndexedDB", async () => {
    const kv = createMemoryKvStore();
    const storageAdapter = new IndexedDbStorageAdapter({ store: kv });
    const workspaceManager = new WorkspaceDatasetManager(storageAdapter);
    const placeRepository = new PlaceRepositoryManager(storageAdapter);

    const mockGeocodeFetch = vi.fn(async (url: string) => {
      if (url.includes("reverse")) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: "Point", coordinates: [121.532, 25.113] },
                properties: {
                  osm_key: "building",
                  osm_value: "apartments",
                  street: "天母東路",
                  housenumber: "88號",
                  district: "士林區",
                  city: "臺北市",
                  country: "臺灣",
                  countrycode: "tw",
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    });

    const mockWikiFetch = vi.fn(async (url: string) => {
      if (url.includes(encodeURIComponent("大葉高島屋"))) {
        return new Response(
          JSON.stringify({
            type: "standard",
            title: "大葉高島屋",
            extract:
              "大葉高島屋是一間位於臺灣臺北市士林區天母地區的大型百貨公司，由大葉集團與日本高島屋合作設立。",
            content_urls: {
              desktop: {
                page: "https://zh.wikipedia.org/wiki/%E5%A4%A7%E8%91%89%E9%AB%98%E5%B3%B6%E5%B1%8B",
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ found: false }), { status: 404 });
    });

    const geocodingCoordinator = new GeocodingCoordinator({
      appMode: "pwa",
      client: new PhotonGeocodingClient({
        appMode: "pwa",
        isTauriRuntime: false,
        fetchImpl: mockGeocodeFetch as unknown as typeof fetch,
      }),
    });
    const locationInspectCoordinator = new LocationInspectCoordinator({
      appMode: "pwa",
      wikipediaClient: new WikipediaSummaryClient({
        appMode: "pwa",
        isTauriRuntime: false,
        fetchImpl: mockWikiFetch as unknown as typeof fetch,
      }),
    });

    const facade = new WorldMapFacade({
      appMode: "pwa",
      workspaceManager,
      placeRepository,
      geocodingCoordinator,
      locationInspectCoordinator,
    });
    await facade.initialize();

    // User taps GPS locate near Taipei Main Station
    facade.flyToCurrentUserLocation(121.517, 25.0478);

    // 1. User selects "大葉高島屋" from Global Search
    facade.flyToGeocodingResult({
      id: "search-takashimaya",
      title: "大葉高島屋",
      subtitle: "士林區, 臺北市, 臺灣",
      address: "忠誠路二段 55號, 士林區, 臺北市, 臺灣",
      countryCode: "TW",
      city: "臺北市",
      lng: 121.53131,
      lat: 25.11192,
      osmKey: "shop",
      osmValue: "department_store",
      featureType: "poi",
      provider: "photon",
    });

    await vi.waitFor(() => {
      expect(facade.getSnapshot().inspectedLocation?.isLoadingWiki).toBe(false);
    });

    const inspected = facade.getSnapshot().inspectedLocation!;
    expect(inspected.title).toBe("大葉高島屋");
    expect(inspected.categoryLabel["zh-TW"]).toBe("百貨商場");
    expect(inspected.distanceFromUserKm).toBeGreaterThan(5);
    expect(inspected.distanceFromUserKm).toBeLessThan(10);
    expect(inspected.wikipedia?.extract).toContain("臺北市士林區天母");

    // 2. Named Google Maps Reviews & Apple Maps Navigation URLs
    const portalBuilder = new ExternalPortalUrlBuilder();
    const googleReviewsUrl = portalBuilder.buildGoogleMapsPlaceSearchUrl(
      inspected.coordinates,
      inspected.title,
    );
    expect(googleReviewsUrl).toContain("https://www.google.com/maps/search/?api=1&query=");
    expect(googleReviewsUrl).toContain(encodeURIComponent("大葉高島屋"));

    const appleNavUrl = portalBuilder.buildAppleMapsDirectionsUrl(
      inspected.coordinates,
      inspected.title,
    );
    expect(appleNavUrl).toContain("https://maps.apple.com/?daddr=25.11192,121.53131");
    expect(appleNavUrl).toContain(encodeURIComponent("大葉高島屋"));

    // 3. 1-tap Save to Pocket List converts ephemeral pin -> formal saved place pin
    const saved = await facade.saveInspectedLocationToWorkspace({
      title: "大葉高島屋",
      status: "wishlist",
      category: "landmark",
      tags: ["百貨", "天母"],
      markdownNote: "週末去逛逛地下美食街",
    });
    expect(saved.properties.title).toBe("大葉高島屋");
    expect(facade.getSnapshot().inspectedLocation).toBeNull();
    expect(facade.getSnapshot().places.some((p) => p.id === saved.id)).toBe(true);

    // 4. Tap-to-Inspect an unnamed residential building -> promotes street address to main title & gracefully omits missing Wikipedia
    facade.inspectMapLocation([121.532, 25.113], [
      { layerId: "building-3d", sourceLayer: "building", isBuilding: true },
    ]);
    await vi.waitFor(() => {
      expect(
        facade.getSnapshot().inspectedLocation?.isResolvingDetails,
      ).toBe(false);
    });
    const residential = facade.getSnapshot().inspectedLocation!;
    expect(residential.title).toContain("天母東路 88號");
    expect(residential.categoryLabel["zh-TW"]).toBe("建築物");
    expect(residential.wikipedia).toBeNull();

    // 5. Viewer mode enforces ReadOnlyModeError on saveInspectedLocationToWorkspace
    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    await expect(
      viewerFacade.saveInspectedLocationToWorkspace({ status: "wishlist" }),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    facade.dispose();
    viewerFacade.dispose();
  });

  it("enforces strict Wikipedia SSRF allowlist in both validator and /api/wiki middleware", async () => {
    expect(
      validateWikipediaSummaryUrl(
        "https://zh.wikipedia.org/api/rest_v1/page/summary/%E5%8F%B0%E5%8C%97101",
      ),
    ).toContain("zh.wikipedia.org/api/rest_v1/page/summary/");
    expect(
      validateWikipediaSummaryUrl(
        "https://en.wikipedia.org/api/rest_v1/page/summary/Taipei_101",
      ),
    ).toContain("en.wikipedia.org/api/rest_v1/page/summary/");
    expect(
      validateWikipediaSummaryUrl(
        "https://ja.wikipedia.org/api/rest_v1/page/summary/%E3%83%AB%E3%83%9F%E3%83%8D",
      ),
    ).toContain("ja.wikipedia.org/api/rest_v1/page/summary/");
    expect(
      validateWikipediaSummaryUrl(
        "https://ko.wikipedia.org/api/rest_v1/page/summary/%EB%AA%85%EB%8F%99",
      ),
    ).toContain("ko.wikipedia.org/api/rest_v1/page/summary/");

    expect(() =>
      validateWikipediaSummaryUrl("https://evil.example.com/api/rest_v1/page/summary/X"),
    ).toThrow();
    expect(() =>
      validateWikipediaSummaryUrl("https://zh.wikipedia.org/api/rest_v1/page/summary/../secret"),
    ).toThrow();

    const middleware = new PlacesApiMiddleware();
    let body = "";
    const res = {
      statusCode: 200,
      setHeader() {},
      end(chunk?: string) {
        if (chunk) body += chunk;
      },
    } as unknown as ServerResponse;

    const handled = await middleware.handle(
      {
        url: "/api/wiki?url=https%3A%2F%2F169.254.169.254%2Flatest",
        method: "GET",
      } as IncomingMessage,
      res,
    );
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(403);
    expect(body).toContain("FORBIDDEN_URL");
  });

  it("enriches inspected venues with Wikimedia cover photo, ja/ko/OSM-tag Wikipedia fallback, OSM opening hours/category upgrade, and nearby saved places", async () => {
    // 1. WikipediaSummaryClient resolves OSM `ja:ルミネ` tag + Wikimedia Commons thumbnail + rejects non-Wikimedia thumbnail hosts
    const wikiFetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("ja.wikipedia.org") && url.includes("%E3%83%AB%E3%83%9F%E3%83%8D")) {
        return new Response(
          JSON.stringify({
            type: "standard",
            title: "ルミネ",
            extract: "株式会社ルミネは、東日本旅客鉄道グループの駅ビル・ショッピングセンター運営会社。",
            thumbnail: {
              source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Lumine_Shinjuku.jpg/640px-Lumine_Shinjuku.jpg",
            },
            content_urls: {
              desktop: { page: "https://ja.wikipedia.org/wiki/%E3%83%AB%E3%83%9F%E3%83%8D" },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ type: "https://mediawiki.org/wiki/HyperSwitch/errors/not_found" }), { status: 404 });
    });

    const wikiClient = new WikipediaSummaryClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: wikiFetchMock as unknown as typeof fetch,
    });
    const wikiResult = await wikiClient.fetchSummary("LUMINE新宿", "zh-TW", {
      countryCode: "JP",
      osmWikipediaTag: "ja:ルミネ",
    });
    expect(wikiResult).not.toBeNull();
    expect(wikiResult?.lang).toBe("ja");
    expect(wikiResult?.thumbnailUrl).toContain("https://upload.wikimedia.org/");

    // 2. OverpassNearbyClient.fetchVenueDetails parses opening hours, floor, website, wheelchair, and upgrades generic category
    const overpassFetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: "way",
              id: 9001,
              center: { lat: 35.68902, lon: 139.69955 },
              tags: {
                name: "LUMINE新宿",
                shop: "department_store",
                opening_hours: "Mo-Fr 11:00-21:00; Sa-Su 10:30-21:00",
                website: "https://www.lumine.ne.jp/shinjuku/",
                level: "B2-7F",
                wheelchair: "yes",
                wikipedia: "ja:ルミネ",
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const overpassClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      persistentStorage: null,
      fetchImpl: overpassFetchMock as unknown as typeof fetch,
    });

    const inspectCoordinator = new LocationInspectCoordinator({
      appMode: "pwa",
      wikipediaClient: wikiClient,
      overpassClient,
    });

    const initial = inspectCoordinator.createFromSearchResult(
      {
        id: "lumine-shinjuku",
        title: "LUMINE新宿",
        subtitle: "新宿區, 東京都, 日本",
        address: "LUMINE 1, Nishi-Shinjuku 1, 新宿區, 日本",
        countryCode: "JP",
        city: "新宿區",
        lng: 139.69956,
        lat: 35.68901,
        featureType: "address",
        provider: "photon",
      },
      null,
    );

    const details = await inspectCoordinator.fetchOsmVenueDetails(
      initial.coordinates,
      initial.title,
    );
    expect(details).toMatchObject({
      openingHours: "Mo-Fr 11:00-21:00; Sa-Su 10:30-21:00",
      website: "https://www.lumine.ne.jp/shinjuku/",
      level: "B2-7F",
      wheelchair: "yes",
      osmKey: "shop",
      osmValue: "department_store",
      osmWikipediaTag: "ja:ルミネ",
    });

    const enriched = inspectCoordinator.mergeOsmVenueDetails(initial, details);
    expect(enriched.osmDetails?.openingHours).toContain("11:00-21:00");
    expect(enriched.categoryLabel["zh-TW"]).not.toBe("街道地址");

    // 3. Local nearby saved places returns workspace places within 2.5 km sorted by distance
    const nearbySaved = inspectCoordinator.findNearbySavedPlaces(
      enriched,
      [
        {
          type: "Feature",
          id: "saved-far",
          geometry: { type: "Point", coordinates: [139.7966, 35.7148] },
          properties: {
            id: "saved-far",
            title: "淺草寺",
            status: "wishlist",
            category: "landmark",
            countryCode: "JP",
            city: "東京",
            tags: [],
            markdownNote: "",
            images: [],
            attributes: {},
            metrics: {},
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        },
        {
          type: "Feature",
          id: "saved-near-1",
          geometry: { type: "Point", coordinates: [139.7016, 35.6908] },
          properties: {
            id: "saved-near-1",
            title: "新宿一蘭拉麵",
            status: "wishlist",
            category: "cafe",
            countryCode: "JP",
            city: "東京",
            tags: [],
            markdownNote: "",
            images: [],
            attributes: {},
            metrics: {},
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        },
      ],
      { maxRadiusMeters: 2_500, maxItems: 3 },
    );
    expect(nearbySaved).toHaveLength(1);
    expect(nearbySaved[0]!.place.properties.title).toBe("新宿一蘭拉麵");
    expect(nearbySaved[0]!.distanceMeters).toBeLessThan(400);
  });
});
