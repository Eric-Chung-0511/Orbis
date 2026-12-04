import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PlacesApiMiddleware } from "../server/PlacesApiMiddleware.ts";
import {
  MapEngineCoordinator,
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
  NATIVE_POI_LABELS_LAYER_ID,
  NativePoiLayerTool,
  type NativePoiMapLike,
  type NativePoiRenderedFeatureLike,
} from "../src/map/index.ts";
import {
  IndexedDbStorageAdapter,
  OVERPASS_CACHE_TTL_MS,
  OVERPASS_COOLDOWN_FAILURE_MS,
  OVERPASS_COOLDOWN_RATE_LIMIT_MS,
  OVERPASS_PERSISTENT_CACHE_MAX_ENTRIES,
  OVERPASS_PERSISTENT_CACHE_STORAGE_KEY,
  OverpassNearbyClient,
  type IndexedDbKeyValueStore,
  type OverpassPersistentStorageLike,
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
  it("builds lightweight Overpass QL queries ([timeout:8], out center 60) for all 7 intent presets", () => {
    const client = new OverpassNearbyClient({ appMode: "pwa" });
    const anchor: [number, number] = [121.5225, 25.103];

    const restaurantQl = client.buildOverpassQuery(anchor, 500, "restaurant");
    expect(restaurantQl).toContain("[out:json][timeout:8];");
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

    // Verify NearbyDiscoveryPanel exposes fallback badge, banner, retry, and 44px touch-target error retry
    const nearbyPanelSrc = readFileSync(
      path.join(ROOT_DIR, "src/features/nearby-radar/NearbyDiscoveryPanel.tsx"),
      "utf8",
    );
    expect(nearbyPanelSrc).toContain('data-testid="nearby-vector-fallback-badge"');
    expect(nearbyPanelSrc).toContain('data-testid="nearby-vector-fallback-banner"');
    expect(nearbyPanelSrc).toContain('data-testid="nearby-vector-fallback-retry"');
    expect(nearbyPanelSrc).toContain('data-testid="nearby-error-retry-button"');
    expect(nearbyPanelSrc).toContain("min-h-[44px]");
  });

  it("enforces per-mirror Circuit Breaker cooldowns (120s for 429, 60s for 504/timeout), sticky healthy mirror preference, and half-open probe when all mirrors cool down", async () => {
    let nowMs = 1_000_000;
    const mirrorBehavior: Record<string, () => Promise<Response>> = {
      [OVERPASS_MIRROR_URLS[0]!]: async () =>
        new Response("Too Many Requests", { status: 429 }),
      [OVERPASS_MIRROR_URLS[1]!]: async () =>
        new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 }),
      [OVERPASS_MIRROR_URLS[2]!]: async () =>
        new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 }),
    };
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      calls.push(url);
      return mirrorBehavior[url]!();
    });

    const client = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      persistentStorage: null,
      nowProvider: () => nowMs,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // 1. Mirror 0 returns 429 (120s cooldown) -> fails over to Mirror 1 and succeeds
    const r1 = await client.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
    });
    expect(r1.errorMessage).toBeNull();
    expect(r1.resolvedMirrorUrl).toBe(OVERPASS_MIRROR_URLS[1]);
    expect(calls).toEqual([OVERPASS_MIRROR_URLS[0], OVERPASS_MIRROR_URLS[1]]);

    // 2. Next distinct query immediately prefers sticky healthy Mirror 1 (skipping cooling Mirror 0)
    calls.length = 0;
    nowMs += 5_000;
    const r2 = await client.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "cafe",
      locale: "zh-TW",
    });
    expect(r2.errorMessage).toBeNull();
    expect(calls).toEqual([OVERPASS_MIRROR_URLS[1]]);

    // 3. Now Mirror 1 returns 504 (60s cooldown) -> skips Mirror 0 (still cooling) and succeeds on Mirror 2
    calls.length = 0;
    mirrorBehavior[OVERPASS_MIRROR_URLS[1]!] = async () =>
      new Response("Gateway Timeout", { status: 504 });
    nowMs += 5_000;
    const r3 = await client.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 1000,
      intent: "mall",
      locale: "zh-TW",
    });
    expect(r3.errorMessage).toBeNull();
    expect(r3.resolvedMirrorUrl).toBe(OVERPASS_MIRROR_URLS[2]);
    expect(calls).toEqual([OVERPASS_MIRROR_URLS[1], OVERPASS_MIRROR_URLS[2]]);

    // 4. Mirror 2 also fails with 503 (60s cooldown) -> now ALL 3 mirrors are cooling down
    calls.length = 0;
    mirrorBehavior[OVERPASS_MIRROR_URLS[2]!] = async () =>
      new Response("Service Unavailable", { status: 503 });
    nowMs += 5_000;
    const r4 = await client.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 1000,
      intent: "park",
      locale: "zh-TW",
    });
    expect(r4.errorMessage).not.toBeNull();
    expect(calls).toEqual([OVERPASS_MIRROR_URLS[2]]);

    // 5. While ALL 3 mirrors are cooling down, a retry probes ONLY the single mirror
    // whose cooldown expires earliest (Mirror 1: failed at t+10s + 60s = t+70s;
    // Mirror 2: t+15s + 60s = t+75s; Mirror 0: t+0 + 120s = t+120s)
    calls.length = 0;
    mirrorBehavior[OVERPASS_MIRROR_URLS[1]!] = async () =>
      new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 });
    nowMs += 5_000;
    const r5 = await client.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 1000,
      intent: "subway",
      locale: "zh-TW",
    });
    expect(r5.errorMessage).toBeNull();
    expect(calls).toEqual([OVERPASS_MIRROR_URLS[1]]);

    // 6. After 120s+ cooldown expires, Mirror 0 recovers cleanly when Mirror 1 fails again
    calls.length = 0;
    mirrorBehavior[OVERPASS_MIRROR_URLS[0]!] = async () =>
      new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 });
    mirrorBehavior[OVERPASS_MIRROR_URLS[1]!] = async () =>
      new Response("Gateway Timeout", { status: 504 });
    nowMs += Math.max(OVERPASS_COOLDOWN_RATE_LIMIT_MS, OVERPASS_COOLDOWN_FAILURE_MS) + 5_000;
    const r6 = await client.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 2000,
      intent: "all",
      locale: "zh-TW",
    });
    expect(r6.errorMessage).toBeNull();
    expect(r6.resolvedMirrorUrl).toBe(OVERPASS_MIRROR_URLS[0]);
    expect(calls).toEqual([
      OVERPASS_MIRROR_URLS[1],
      OVERPASS_MIRROR_URLS[2],
      OVERPASS_MIRROR_URLS[0],
    ]);
  });

  it("persists short-TTL Overpass cache across PWA restarts, enforces 30-entry LRU eviction, expires past 10m TTL, and honors forceRefresh", async () => {
    const rawStorage = new Map<string, string>();
    const mockStorage: OverpassPersistentStorageLike = {
      getItem: (key) => rawStorage.get(key) ?? null,
      setItem: (key, value) => {
        rawStorage.set(key, value);
      },
      removeItem: (key) => {
        rawStorage.delete(key);
      },
    };

    let nowMs = 5_000_000;
    const fetch1 = vi.fn(async () =>
      new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 }),
    );
    const client1 = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      persistentStorage: mockStorage,
      nowProvider: () => nowMs,
      fetchImpl: fetch1 as unknown as typeof fetch,
    });

    const first = await client1.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
    });
    expect(first.isFromCache).toBe(false);
    expect(fetch1).toHaveBeenCalledTimes(1);

    // Simulate PWA reload: brand-new client instance with empty memory cache reads persistent storage
    nowMs += 60_000; // 1 minute later (within 10m TTL)
    const fetch2 = vi.fn(async () =>
      new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 }),
    );
    const client2 = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      persistentStorage: mockStorage,
      nowProvider: () => nowMs,
      fetchImpl: fetch2 as unknown as typeof fetch,
    });

    const hydrated = await client2.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
    });
    expect(hydrated.isFromCache).toBe(true);
    expect(hydrated.items).toHaveLength(3);
    expect(fetch2).not.toHaveBeenCalled();

    // forceRefresh bypasses both memory and persistent cache
    const forced = await client2.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
      forceRefresh: true,
    });
    expect(forced.isFromCache).toBe(false);
    expect(fetch2).toHaveBeenCalledTimes(1);

    // Advancing past 10m TTL expires persistent cache cleanly
    nowMs += OVERPASS_CACHE_TTL_MS + 1_000;
    const fetch3 = vi.fn(async () =>
      new Response(JSON.stringify(SAMPLE_OVERPASS_RESPONSE), { status: 200 }),
    );
    const client3 = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      persistentStorage: mockStorage,
      nowProvider: () => nowMs,
      fetchImpl: fetch3 as unknown as typeof fetch,
    });
    const expired = await client3.searchNearby({
      anchor: [121.5225, 25.103],
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
    });
    expect(expired.isFromCache).toBe(false);
    expect(fetch3).toHaveBeenCalledTimes(1);

    // Verify 30-entry bounded eviction (insert 35 distinct coordinates -> oldest 5 evicted)
    client3.clearCache();
    for (let i = 0; i < 35; i += 1) {
      nowMs += 1_000;
      await client3.searchNearby({
        anchor: [121.5 + i * 0.01, 25.1],
        radiusMeters: 500,
        intent: "restaurant",
        locale: "zh-TW",
      });
    }
    const storedRaw = rawStorage.get(OVERPASS_PERSISTENT_CACHE_STORAGE_KEY);
    expect(storedRaw).toBeDefined();
    const parsedEnvelope = JSON.parse(storedRaw!) as {
      entries: Record<string, { cachedAtMs: number }>;
    };
    const keys = Object.keys(parsedEnvelope.entries);
    expect(keys).toHaveLength(OVERPASS_PERSISTENT_CACHE_MAX_ENTRIES);
    // Oldest key (i = 0 -> 121.500,25.100) must have been evicted, newest (i = 34 -> 121.840,25.100) retained
    expect(keys.some((k) => k.endsWith("121.500,25.100"))).toBe(false);
    expect(keys.some((k) => k.endsWith("121.840,25.100"))).toBe(true);
  });

  it("falls back to loaded native vector map POIs via Facade -> MapEngineCoordinator when Overpass mirrors are busy, while never triggering fallback on offline or aborted requests", async () => {
    const anchor: [number, number] = [121.5225, 25.103];
    const mockVectorFeatures: NativePoiRenderedFeatureLike[] = [
      {
        id: "v1",
        geometry: { type: "Point", coordinates: [121.5229, 25.1034] },
        properties: {
          class: "restaurant",
          subclass: "restaurant",
          "name:zh-Hant": "士林手作烏龍麵",
          name: "Shilin Udon",
        },
      },
      {
        id: "v2",
        geometry: { type: "Point", coordinates: [121.524, 25.1045] },
        properties: {
          class: "fast_food",
          "name:zh-Hant": "天母漢堡專門店",
          name: "Tianmu Burgers",
        },
      },
      {
        // Duplicate title farther away -> must keep nearer v1
        id: "v1-far",
        geometry: { type: "Point", coordinates: [121.525, 25.106] },
        properties: {
          class: "restaurant",
          "name:zh-Hant": "士林手作烏龍麵",
        },
      },
      {
        // Different intent (cafe) -> must be excluded for restaurant query
        id: "v3",
        geometry: { type: "Point", coordinates: [121.5227, 25.1031] },
        properties: {
          class: "cafe",
          "name:zh-Hant": "巷弄黑咖啡",
        },
      },
      {
        // Beyond 500m radius (~1.5km away) -> must be excluded
        id: "v4-far",
        geometry: { type: "Point", coordinates: [121.538, 25.103] },
        properties: {
          class: "restaurant",
          "name:zh-Hant": "超遠餐廳",
        },
      },
    ];

    let mockZoom = 16;
    const mockMap: NativePoiMapLike = {
      getStyle: () => ({
        sources: { openmaptiles: { type: "vector" } },
        layers: [],
      }),
      getSource: (id) => (id === "openmaptiles" ? {} : undefined),
      addSource: vi.fn(),
      getLayer: (id) => (id === NATIVE_POI_LABELS_LAYER_ID ? {} : undefined),
      addLayer: vi.fn(),
      setLayoutProperty: vi.fn(),
      queryRenderedFeatures: () => mockVectorFeatures,
      querySourceFeatures: () => [],
      getZoom: () => mockZoom,
    };

    const nativePoiTool = new NativePoiLayerTool(
      {
        getMap: () => mockMap,
        isStyleReady: () => true,
      },
      { initialLocale: "zh-TW" },
    );

    // Direct Layer 3 verification: filters intent, radius, deduplicates, sorts nearest-first
    const directVectorPois = nativePoiTool.queryVisibleNearbyPois({
      anchor,
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
    });
    expect(directVectorPois).toHaveLength(2);
    expect(directVectorPois[0]!.title).toBe("士林手作烏龍麵");
    expect(directVectorPois[0]!.isNearest).toBe(true);
    expect(directVectorPois[1]!.title).toBe("天母漢堡專門店");
    expect(directVectorPois[1]!.isNearest).toBe(false);
    expect(directVectorPois[0]!.distanceMeters).toBeLessThan(
      directVectorPois[1]!.distanceMeters,
    );

    // End-to-end 3-layer Facade orchestration: Overpass all busy (503) -> vector fallback succeeds
    const mapCoordinator = new MapEngineCoordinator({
      nativePoiTool,
    });
    vi.spyOn(mapCoordinator, "getCurrentZoom").mockImplementation(() => mockZoom);

    const busyClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      persistentStorage: null,
      isOnlineProvider: () => true,
      fetchImpl: (async () =>
        new Response("Service Unavailable", { status: 503 })) as unknown as typeof fetch,
    });
    const nearbyCoordinator = new NearbyDiscoveryCoordinator({
      appMode: "pwa",
      client: busyClient,
      debounceMs: 0,
    });
    const facade = new WorldMapFacade({
      appMode: "pwa",
      mapCoordinator,
      nearbyDiscoveryCoordinator: nearbyCoordinator,
    });

    await facade.setNearbyAnchor({
      coordinates: anchor,
      label: "芝山站",
      source: "search",
    });
    await facade.setNearbyIntent("restaurant", { debounce: false });

    const fallbackSnap = facade.getSnapshot().nearby;
    expect(fallbackSnap.errorMessage).toBeNull();
    expect(fallbackSnap.resultSource).toBe("map_vector_fallback");
    expect(fallbackSnap.fallbackNotice).toContain("已先載入畫面內店家");
    expect(fallbackSnap.results).toHaveLength(2);
    expect(fallbackSnap.results[0]!.title).toBe("士林手作烏龍麵");
    expect(fallbackSnap.results[0]!.isNearest).toBe(true);

    // Anti-repeat Random Pick works seamlessly on vector fallback items
    const pick1 = facade.pickRandomNearbyPoi();
    const pick2 = facade.pickRandomNearbyPoi();
    expect(pick1).not.toBeNull();
    expect(pick2).not.toBeNull();
    expect(pick1!.id).not.toBe(pick2!.id);

    // When zoomed too far out (< 14.5) and 0 vector POIs are loaded, error includes zoom-in guidance
    mockZoom = 11.5;
    mockVectorFeatures.length = 0;
    await facade.setNearbyIntent("cafe", { debounce: false });
    const zoomedOutSnap = facade.getSnapshot().nearby;
    expect(zoomedOutSnap.resultSource).toBeNull();
    expect(zoomedOutSnap.results).toEqual([]);
    expect(zoomedOutSnap.errorMessage).toContain("14.5");

    // Offline device MUST NOT trigger vector fallback (keeps clear offline message)
    mockZoom = 16;
    mockVectorFeatures.push({
      id: "v-online-only",
      geometry: { type: "Point", coordinates: [121.5229, 25.1034] },
      properties: { class: "restaurant", "name:zh-Hant": "離線不該觸發" },
    });
    const offlineClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      persistentStorage: null,
      isOnlineProvider: () => false,
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    const offlineFacade = new WorldMapFacade({
      appMode: "pwa",
      mapCoordinator,
      nearbyDiscoveryCoordinator: new NearbyDiscoveryCoordinator({
        appMode: "pwa",
        client: offlineClient,
        debounceMs: 0,
      }),
    });
    await offlineFacade.setNearbyAnchor({
      coordinates: anchor,
      label: "芝山站",
      source: "search",
    });
    await offlineFacade.setNearbyIntent("restaurant", { debounce: false });
    const offlineSnap = offlineFacade.getSnapshot().nearby;
    expect(offlineSnap.resultSource).toBeNull();
    expect(offlineSnap.results).toEqual([]);
    expect(offlineSnap.errorMessage).toContain("無網路連線");

    // Aborted in-flight request MUST NOT trigger vector fallback
    let rejectSlow!: (err: Error) => void;
    const abortClient = new OverpassNearbyClient({
      appMode: "pwa",
      isTauriRuntime: false,
      persistentStorage: null,
      isOnlineProvider: () => true,
      fetchImpl: (async (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          rejectSlow = reject;
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        })) as unknown as typeof fetch,
    });
    const abortCoord = new NearbyDiscoveryCoordinator({
      appMode: "pwa",
      client: abortClient,
      debounceMs: 0,
    });
    const abortFacade = new WorldMapFacade({
      appMode: "pwa",
      mapCoordinator,
      nearbyDiscoveryCoordinator: abortCoord,
    });
    await abortFacade.setNearbyAnchor({
      coordinates: anchor,
      label: "芝山站",
      source: "search",
    });
    const pendingSearch = abortFacade.setNearbyIntent("restaurant", {
      debounce: false,
    });
    abortFacade.clearNearbyDiscovery();
    rejectSlow?.(new Error("should be ignored"));
    await pendingSearch;
    expect(abortFacade.getSnapshot().nearby.resultSource).toBeNull();
    expect(abortFacade.getSnapshot().nearby.results).toEqual([]);

    facade.dispose();
    offlineFacade.dispose();
    abortFacade.dispose();
  });
});
