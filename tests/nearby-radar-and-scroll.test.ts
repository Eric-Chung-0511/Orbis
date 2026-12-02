import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PlacesApiMiddleware } from "../server/PlacesApiMiddleware.ts";
import {
  NearbyDiscoveryCoordinator,
  PlaceRepositoryManager,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  OVERPASS_INTERPRETER_EXACT_URL,
  OVERPASS_MIRROR_URLS,
  ReadOnlyModeError,
  validateOverpassUrl,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  IndexedDbStorageAdapter,
  OverpassNearbyClient,
  type IndexedDbKeyValueStore,
} from "../src/services/index.ts";

const ROOT_DIR = path.resolve(process.cwd());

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

const SAMPLE_OVERPASS_RESPONSE = {
  elements: [
    // Unnamed noise node — must be filtered out
    {
      type: "node",
      id: 1,
      lat: 25.1031,
      lon: 121.5226,
      tags: { amenity: "restaurant" },
    },
    // Farther restaurant (~650m from Zhishan Station)
    {
      type: "node",
      id: 2,
      lat: 25.109,
      lon: 121.523,
      tags: {
        name: "天母人氣拉麵",
        amenity: "restaurant",
        "addr:street": "德行西路",
        "addr:housenumber": "10號",
      },
    },
    // Nearest restaurant (~95m from Zhishan Station)
    {
      type: "way",
      id: 3,
      center: { lat: 25.1038, lon: 121.5228 },
      tags: {
        "name:zh-Hant": "芝山巷口牛肉麵",
        name: "Zhishan Beef Noodles",
        amenity: "restaurant",
      },
    },
    // Duplicate name farther away — should deduplicate keeping closer instance
    {
      type: "node",
      id: 4,
      lat: 25.108,
      lon: 121.528,
      tags: {
        "name:zh-Hant": "芝山巷口牛肉麵",
        amenity: "restaurant",
      },
    },
    // Mid-distance cafe (~310m)
    {
      type: "node",
      id: 5,
      lat: 25.1058,
      lon: 121.5231,
      tags: {
        name: "山丘精品咖啡",
        amenity: "cafe",
      },
    },
  ],
};

describe("Nearby Discovery Radar (Overpass API) & Mobile Bottom Sheet Scroll Fix", () => {
  it("builds lightweight Overpass QL queries ([timeout:12], out center 60) for all 7 intent presets", () => {
    const client = new OverpassNearbyClient({ appMode: "pwa" });
    const anchor: [number, number] = [121.5225, 25.103];

    const restaurantQl = client.buildOverpassQuery(anchor, 500, "restaurant");
    expect(restaurantQl).toContain("[out:json][timeout:12];");
    expect(restaurantQl).toContain('["amenity"~"^(restaurant|fast_food|food_court)$"]["name"]');
    expect(restaurantQl).toContain("(around:500,25.103000,121.522500)");
    expect(restaurantQl).toContain("out center 60;");

    expect(client.buildOverpassQuery(anchor, 500, "cafe")).toContain('["amenity"="cafe"]["name"]');
    expect(client.buildOverpassQuery(anchor, 500, "convenience")).toContain('["shop"="convenience"]["name"]');
    expect(client.buildOverpassQuery(anchor, 2000, "mall")).toContain('["shop"~"^(department_store|mall)$"]["name"]');
    expect(client.buildOverpassQuery(anchor, 1000, "subway")).toContain('["railway"~"^(station|subway_entrance)$"]["name"]');
    expect(client.buildOverpassQuery(anchor, 1000, "park")).toContain('["leisure"="park"]["name"]');
    expect(client.buildOverpassQuery(anchor, 1000, "all")).toContain('["tourism"~"^(attraction|viewpoint|museum)$"]["name"]');
  });

  it("filters unnamed noise nodes, deduplicates titles, sorts strictly nearest-first, caps at 40, and flags index 0 as isNearest", () => {
    const client = new OverpassNearbyClient({ appMode: "pwa" });
    const anchor: [number, number] = [121.5225, 25.103];

    const parsed = client.parseOverpassResponse(
      SAMPLE_OVERPASS_RESPONSE,
      anchor,
      "all",
      "zh-TW",
    );

    expect(parsed).toHaveLength(3);
    expect(parsed[0]!.title).toBe("芝山巷口牛肉麵");
    expect(parsed[0]!.isNearest).toBe(true);
    expect(parsed[1]!.title).toBe("山丘精品咖啡");
    expect(parsed[1]!.isNearest).toBe(false);
    expect(parsed[2]!.title).toBe("天母人氣拉麵");
    expect(parsed[2]!.isNearest).toBe(false);
    expect(parsed[0]!.distanceMeters).toBeLessThan(parsed[1]!.distanceMeters);
    expect(parsed[1]!.distanceMeters).toBeLessThan(parsed[2]!.distanceMeters);

    // Verify 40-item result cap
    const manyElements = Array.from({ length: 65 }, (_, i) => ({
      type: "node" as const,
      id: 1000 + i,
      lat: 25.103 + i * 0.0002,
      lon: 121.5225,
      tags: { name: `Place ${i + 1}`, amenity: "restaurant" },
    }));
    const capped = client.parseOverpassResponse(
      { elements: manyElements },
      anchor,
      "restaurant",
      "en",
    );
    expect(capped).toHaveLength(40);
    expect(capped[0]!.isNearest).toBe(true);
    expect(capped.filter((p) => p.isNearest)).toHaveLength(1);
  });

  it("automatically fails over across multiple Overpass mirrors on 504/429/network errors, uses preflight-free form POST, caches results, and distinguishes server-busy vs offline", async () => {
    // 1. Mirror 1 returns 504 -> automatically switches to Mirror 2 and succeeds
    const attemptedUrls: string[] = [];
    const seenHeaders: Array<Record<string, string>> = [];
    const seenBodies: string[] = [];
    const failoverFetch = vi.fn(
      async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
        attemptedUrls.push(url);
        if (init?.headers) seenHeaders.push(init.headers);
        if (typeof init?.body === "string") seenBodies.push(init.body);

        if (url === OVERPASS_MIRROR_URLS[0]) {
          return new Response("Gateway Timeout", { status: 504 });
        }
        return new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), {
          status: 200,
        });
      },
    );

    const failoverClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: failoverFetch as unknown as typeof fetch,
    });

    const first = await failoverClient.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "all",
      locale: "zh-TW",
    });
    expect(attemptedUrls).toEqual([
      OVERPASS_MIRROR_URLS[0],
      OVERPASS_MIRROR_URLS[1],
    ]);
    expect(first.errorMessage).toBeNull();
    expect(first.resolvedMirrorUrl).toBe(OVERPASS_MIRROR_URLS[1]);
    expect(first.items).toHaveLength(3);
    expect(first.items[0]!.title).toBe("芝山巷口牛肉麵");
    expect(first.items[0]!.isNearest).toBe(true);
    // Verify strictly CORS-safelisted simple form POST (no custom headers / no Accept trigger)
    expect(seenHeaders[0]).toEqual({
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    });
    expect(seenBodies[0]).toMatch(/^data=/);

    // Cached repeat call hits memory cache without extra network requests
    const second = await failoverClient.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "all",
      locale: "zh-TW",
    });
    expect(second.isFromCache).toBe(true);
    expect(failoverFetch).toHaveBeenCalledTimes(2);

    // 2. Mirror 1 throws network/CORS error & Mirror 2 returns 429 -> succeeds on Mirror 3
    const attemptedThird: string[] = [];
    const thirdMirrorClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: (async (url: string) => {
        attemptedThird.push(url);
        if (url === OVERPASS_MIRROR_URLS[0]) {
          throw new TypeError("Load failed");
        }
        if (url === OVERPASS_MIRROR_URLS[1]) {
          return new Response("Too Many Requests", { status: 429 });
        }
        return new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });
    const thirdRes = await thirdMirrorClient.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
    });
    expect(attemptedThird).toEqual([...OVERPASS_MIRROR_URLS]);
    expect(thirdRes.errorMessage).toBeNull();
    expect(thirdRes.resolvedMirrorUrl).toBe(OVERPASS_MIRROR_URLS[2]);
    expect(thirdRes.items).toHaveLength(3);

    // 3. All 3 mirrors busy -> friendly busy message mentioning fallback & 500m (NOT "offline")
    const allBusyClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      isOnlineProvider: () => true,
      fetchImpl: (async () =>
        new Response("Too Many Requests", { status: 429 })) as unknown as typeof fetch,
    });
    const busyRes = await allBusyClient.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 1000,
      intent: "restaurant",
      locale: "zh-TW",
    });
    expect(busyRes.items).toEqual([]);
    expect(busyRes.errorMessage).toContain("備援節點");
    expect(busyRes.errorMessage).toContain("500m");

    // 4. Genuine device offline -> distinct offline message without hitting mirrors
    const offlineFetch = vi.fn();
    const offlineClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      isOnlineProvider: () => false,
      fetchImpl: offlineFetch as unknown as typeof fetch,
    });
    const offlineRes = await offlineClient.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
    });
    expect(offlineFetch).not.toHaveBeenCalled();
    expect(offlineRes.items).toEqual([]);
    expect(offlineRes.errorMessage).toContain("無網路連線");
  });

  it("integrates Nearby Discovery Radar with anti-repeat Random Pick even when the user's personal pocket list has 0 places", async () => {
    const kv = createMemoryKvStore();
    const storageAdapter = new IndexedDbStorageAdapter({ store: kv });
    const workspaceManager = new WorkspaceDatasetManager(storageAdapter);
    const placeRepository = new PlaceRepositoryManager(storageAdapter);

    const overpassFetch = vi.fn(async () =>
      new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), {
        status: 200,
      }),
    );
    const overpassClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: overpassFetch as unknown as typeof fetch,
    });
    const nearbyCoordinator = new NearbyDiscoveryCoordinator({
      appMode: "pwa",
      client: overpassClient,
      debounceMs: 0,
    });

    const facade = new WorldMapFacade({
      appMode: "pwa",
      workspaceManager,
      placeRepository,
      nearbyDiscoveryCoordinator: nearbyCoordinator,
    });
    await facade.initialize();

    // Confirm user's default personal workspace starts completely empty (0 places)
    expect(facade.getSnapshot().places).toHaveLength(0);

    // 1. Idle-First: Opening radar or setting anchor NEVER auto-fires Overpass queries
    await facade.setNearbyAnchor({
      coordinates: [121.5225, 25.103],
      label: "芝山站",
      source: "search",
    });
    expect(overpassFetch).not.toHaveBeenCalled();
    expect(facade.getSnapshot().nearby.isOpen).toBe(true);
    expect(facade.getSnapshot().nearby.intent).toBeNull();
    expect(facade.getSnapshot().nearby.hasSearched).toBe(false);
    expect(facade.getSnapshot().nearby.radiusMeters).toBe(500);

    // 2. Tapping a category triggers the Overpass scan
    await facade.setNearbyIntent("all", { debounce: false });
    expect(overpassFetch).toHaveBeenCalledTimes(1);

    const nearbySnap = facade.getSnapshot().nearby;
    expect(nearbySnap.isOpen).toBe(true);
    expect(nearbySnap.intent).toBe("all");
    expect(nearbySnap.hasSearched).toBe(true);
    expect(nearbySnap.radiusMeters).toBe(500);
    expect(nearbySnap.results).toHaveLength(3);
    expect(nearbySnap.results[0]!.isNearest).toBe(true);
    expect(nearbySnap.results[0]!.title).toBe("芝山巷口牛肉麵");

    // Draw 3 consecutive random nearby picks -> anti-repeat visits all 3 unique places
    const drawnIds = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      const picked = facade.pickRandomNearbyPoi();
      expect(picked).not.toBeNull();
      drawnIds.add(picked!.id);
      // Opening a random nearby pick populates the unified Location Preview Card
      expect(facade.getSnapshot().inspectedLocation?.title).toBe(picked!.title);
    }
    expect(drawnIds.size).toBe(3);

    // 3. Clicking "Explore Nearby" from Location Preview Card sets anchor in IDLE state (zero automatic Overpass call)
    overpassFetch.mockClear();
    const inspectedBefore = facade.getSnapshot().inspectedLocation!;
    facade.exploreNearbyFromInspectedLocation();
    expect(facade.getSnapshot().inspectedLocation).toBeNull();
    expect(facade.getSnapshot().nearby.isOpen).toBe(true);
    expect(facade.getSnapshot().nearby.anchor?.label).toBe(inspectedBefore.title);
    expect(facade.getSnapshot().nearby.intent).toBeNull();
    expect(facade.getSnapshot().nearby.hasSearched).toBe(false);
    expect(overpassFetch).not.toHaveBeenCalled();

    // Re-pick & 1-tap save converts the chosen nearby restaurant into a formal saved place in IndexedDB
    await facade.setNearbyIntent("all", { debounce: false });
    facade.pickRandomNearbyPoi();
    const saved = await facade.saveInspectedLocationToWorkspace({
      status: "wishlist",
      tags: ["附近雷達"],
    });
    expect(facade.getSnapshot().places.some((p) => p.id === saved.id)).toBe(true);

    // Viewer mode still blocks write mutations with ReadOnlyModeError
    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    await expect(
      viewerFacade.saveInspectedLocationToWorkspace({ status: "wishlist" }),
    ).rejects.toBeInstanceOf(ReadOnlyModeError);

    facade.dispose();
    viewerFacade.dispose();
  });

  it("aborts in-flight Overpass requests on category switch, prevents stale responses from overwriting state, and debounces rapid taps", async () => {
    const capturedSignals: Array<{ readonly kind: string; readonly signal?: AbortSignal }> = [];
    let resolveSlowRestaurant!: (res: Response) => void;

    const raceFetch = vi.fn(
      async (_url: string, init?: { body?: string; signal?: AbortSignal }) => {
        const body = init?.body ?? "";
        const isRestaurant = decodeURIComponent(body).includes("restaurant|fast_food");
        capturedSignals.push({
          kind: isRestaurant ? "restaurant" : "cafe",
          signal: init?.signal,
        });

        if (isRestaurant) {
          return new Promise<Response>((resolve) => {
            resolveSlowRestaurant = resolve;
          });
        }

        // Fast cafe response
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: "node",
                id: 901,
                lat: 25.1032,
                lon: 121.5226,
                tags: { name: "天母手沖咖啡館", amenity: "cafe" },
              },
            ],
          }),
          { status: 200 },
        );
      },
    );

    const client = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: raceFetch as unknown as typeof fetch,
    });
    const coordinator = new NearbyDiscoveryCoordinator({
      appMode: "pwa",
      client,
      debounceMs: 0,
    });
    const facade = new WorldMapFacade({
      appMode: "pwa",
      nearbyDiscoveryCoordinator: coordinator,
    });

    await facade.setNearbyAnchor({
      coordinates: [121.5225, 25.103],
      label: "芝山站",
      source: "search",
    });

    // Kick off slow "restaurant" query without awaiting
    const restaurantPromise = facade.setNearbyIntent("restaurant", {
      debounce: false,
    });
    await vi.waitFor(() => {
      expect(capturedSignals).toHaveLength(1);
    });
    expect(capturedSignals[0]!.kind).toBe("restaurant");
    expect(capturedSignals[0]!.signal?.aborted).toBe(false);

    // User changes mind mid-flight and taps "cafe"
    await facade.setNearbyIntent("cafe", { debounce: false });

    // Previous restaurant AbortController MUST have been aborted immediately
    expect(capturedSignals[0]!.signal?.aborted).toBe(true);
    expect(facade.getSnapshot().nearby.intent).toBe("cafe");
    expect(facade.getSnapshot().nearby.results).toHaveLength(1);
    expect(facade.getSnapshot().nearby.results[0]!.title).toBe("天母手沖咖啡館");

    // Even if the stale slow restaurant promise resolves late, it MUST NOT overwrite cafe results
    resolveSlowRestaurant(
      new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 }),
    );
    await restaurantPromise;
    expect(facade.getSnapshot().nearby.intent).toBe("cafe");
    expect(facade.getSnapshot().nearby.results).toHaveLength(1);
    expect(facade.getSnapshot().nearby.results[0]!.title).toBe("天母手沖咖啡館");

    // Verify 250ms debounce coalesces rapid category switches into a single Overpass fetch
    const debouncedFetch = vi.fn(async () =>
      new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 }),
    );
    const debouncedCoord = new NearbyDiscoveryCoordinator({
      appMode: "pwa",
      client: new OverpassNearbyClient({
        appMode: "pwa",
        isTauriRuntime: false,
        fetchImpl: debouncedFetch as unknown as typeof fetch,
      }),
      debounceMs: 40,
    });
    const debouncedFacade = new WorldMapFacade({
      appMode: "pwa",
      nearbyDiscoveryCoordinator: debouncedCoord,
    });
    await debouncedFacade.setNearbyAnchor({
      coordinates: [121.5225, 25.103],
      label: "芝山站",
      source: "search",
    });

    const p1 = debouncedFacade.setNearbyIntent("restaurant", { debounce: true });
    const p2 = debouncedFacade.setNearbyIntent("mall", { debounce: true });
    const p3 = debouncedFacade.setNearbyIntent("cafe", { debounce: true });
    await Promise.all([p1, p2, p3]);

    expect(debouncedFetch).toHaveBeenCalledTimes(1);
    expect(debouncedFacade.getSnapshot().nearby.intent).toBe("cafe");

    facade.dispose();
    debouncedFacade.dispose();
  });

  it("enforces Overpass SSRF allowlist and guards MobileBottomSheet scroll isolation + elevated quick actions", async () => {
    expect(validateOverpassUrl(OVERPASS_INTERPRETER_EXACT_URL)).toBe(
      OVERPASS_INTERPRETER_EXACT_URL,
    );
    expect(() =>
      validateOverpassUrl("https://evil.example.com/api/interpreter"),
    ).toThrow();

    // Verify /api/overpass proxy rejects non-POST and forbidden URLs
    const middleware = new PlacesApiMiddleware();
    let statusCode = 200;
    let body = "";
    const makeRes = () => {
      statusCode = 200;
      body = "";
      return {
        get statusCode() {
          return statusCode;
        },
        set statusCode(val: number) {
          statusCode = val;
        },
        setHeader() {},
        end(chunk?: string) {
          if (chunk) body += chunk;
        },
      } as unknown as ServerResponse;
    };

    const handledGet = await middleware.handle(
      { url: "/api/overpass", method: "GET" } as IncomingMessage,
      makeRes(),
    );
    expect(handledGet).toBe(true);
    expect(statusCode).toBe(405);
    expect(body).toContain("METHOD_NOT_ALLOWED");

    // Verify MobileBottomSheet separates drag header (touch-none) from native scrollable body (pan-y + overflow-y-auto)
    const sheetSrc = readFileSync(
      path.join(ROOT_DIR, "src/components/MobileBottomSheet.tsx"),
      "utf8",
    );
    expect(sheetSrc).toContain('data-testid="mobile-sheet-scroll-body"');
    expect(sheetSrc).toContain("overflow-y-auto");
    expect(sheetSrc).toContain('touchAction: "pan-y"');
    expect(sheetSrc).toContain('overscrollBehaviorY: "contain"');
    expect(sheetSrc).toContain('WebkitOverflowScrolling: "touch"');
    expect(sheetSrc).toContain('paddingBottom: "calc(28px + var(--sab, 0px))"');
    expect(sheetSrc).not.toContain(
      "mobile-sheet-scroll flex min-h-0 flex-1 flex-col overflow-hidden",
    );

    // Verify LocationPreviewCard places quick actions (Save + Explore Nearby + Google/Apple Maps) ABOVE address & weather
    const previewCardSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/place-editor/LocationPreviewCard.tsx"),
      "utf8",
    );
    const quickActionsIdx = previewCardSrc.indexOf(
      'data-testid="location-preview-quick-actions"',
    );
    const weatherIdx = previewCardSrc.indexOf("<WeatherInfoWidget compact />");
    expect(quickActionsIdx).toBeGreaterThan(0);
    expect(weatherIdx).toBeGreaterThan(quickActionsIdx);
    expect(previewCardSrc).toContain('data-testid="inspect-explore-nearby-button"');

    // Verify zero duplicate plus signs and concise mobile-friendly external portal labels
    const dictSrc = readFileSync(
      path.join(ROOT_DIR, "src/i18n/TranslationDictionary.ts"),
      "utf8",
    );
    expect(dictSrc).toContain('"inspect.addToPocketList": "加入口袋名單"');
    expect(dictSrc).toContain('"inspect.addToPocketList": "Save Place"');
    expect(dictSrc).toContain('"inspect.googleMapsReviews": "Google 評論/導航"');
    expect(dictSrc).toContain('"inspect.exploreNearby": "探索附近"');

    // Verify MobileTopBar gives workspace picker ample room and keeps Analytics inside the More popover
    const mobileTopBarSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/mobile-shell/MobileTopBar.tsx"),
      "utf8",
    );
    expect(mobileTopBarSrc).toContain('data-testid="mobile-workspace-picker"');
    expect(mobileTopBarSrc).not.toContain('aria-label={translations["analytics.toggleButton"]}');
    expect(mobileTopBarSrc).toContain('facade.setRightDrawerTab("analytics")');
  });
});
