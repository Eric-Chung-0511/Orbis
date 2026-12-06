import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { PlacesApiMiddleware } from "../server/PlacesApiMiddleware.ts";
import {
  AiGuideImportCoordinator,
  GeocodingCoordinator,
  MapEngineCoordinator,
  PlaceRepositoryManager,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  OLLAMA_LOCAL_BASE_URL,
  ReadOnlyModeError,
  buildOllamaLocalUrl,
  parseAiGuideExtractionJson,
  parseAiPlaceDetailBriefJson,
  parseAiTripAdviceJson,
  validateOllamaLocalPath,
  type GeocodingResult,
  type PlaceFeature,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  CountryChoroplethRenderer,
  type ChoroplethSurfaceLike,
} from "../src/map/CountryChoroplethRenderer.ts";
import {
  IndexedDbStorageAdapter,
  OllamaLocalClient,
  type IndexedDbKeyValueStore,
} from "../src/services/index.ts";

function createMemoryKvStore(): IndexedDbKeyValueStore {
  const store = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return store.get(key) as T | undefined;
    },
    async set<T>(key: string, value: T): Promise<void> {
      store.set(key, value);
    },
    async delete(key: string): Promise<void> {
      store.delete(key);
    },
    async keys(): Promise<string[]> {
      return Array.from(store.keys());
    },
    async clear(): Promise<void> {
      store.clear();
    },
  };
}

describe("Module A — Local Ollama Travel Guide & Screenshot Importer", () => {
  it("enforces strict localhost-only Ollama allowlist and parses Qwen3 thinking JSON safely without hallucinated coordinates", () => {
    expect(validateOllamaLocalPath("/api/tags")).toBe("/api/tags");
    expect(validateOllamaLocalPath("/api/show")).toBe("/api/show");
    expect(validateOllamaLocalPath("/api/chat")).toBe("/api/chat");
    expect(buildOllamaLocalUrl("/api/chat")).toBe(`${OLLAMA_LOCAL_BASE_URL}/api/chat`);

    expect(() => validateOllamaLocalPath("/api/delete")).toThrow();
    expect(() => validateOllamaLocalPath("/api/pull")).toThrow();
    expect(() => validateOllamaLocalPath("../etc/passwd")).toThrow();
    expect(() => validateOllamaLocalPath("https://evil.example.com/api/chat")).toThrow();

    // Qwen3-style <think> block + markdown fence + Chinese categories + hallucinated coords ignored
    const rawQwenResponse = `<think>
Let me extract the Tokyo places mentioned in the screenshot.
</think>
\`\`\`json
{
  "regionContext": "日本 東京 新宿",
  "items": [
    {
      "name": "LUMINE EST 新宿",
      "areaHint": "新宿",
      "category": "百貨商場",
      "suggestedDay": 1,
      "note": "JR新宿站東口直結，年輕流行品牌齊全",
      "confidence": "high",
      "lat": 99.999,
      "lng": 99.999
    },
    {
      "name": "AFURI 柚子鹽拉麵",
      "areaHint": "新宿 LUMINE 1",
      "category": "美食",
      "suggestedDay": "Day 1",
      "note": "招牌柚子鹽拉麵清爽必吃",
      "confidence": "high"
    },
    {
      "name": "AFURI 柚子鹽拉麵",
      "areaHint": "新宿",
      "category": "美食",
      "note": "duplicate entry should be dropped"
    }
  ]
}
\`\`\``;

    const parsed = parseAiGuideExtractionJson(rawQwenResponse);
    expect(parsed.regionContext).toBe("日本 東京 新宿");
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toEqual({
      name: "LUMINE EST 新宿",
      areaHint: "新宿",
      category: "landmark",
      suggestedDay: 1,
      note: "JR新宿站東口直結，年輕流行品牌齊全",
      confidence: "high",
    });
    expect(parsed.items[1]).toEqual({
      name: "AFURI 柚子鹽拉麵",
      areaHint: "新宿 LUMINE 1",
      category: "cafe",
      suggestedDay: 1,
      note: "招牌柚子鹽拉麵清爽必吃",
      confidence: "high",
    });
    expect("lat" in parsed.items[0]!).toBe(false);
    expect("lng" in parsed.items[0]!).toBe(false);
  });

  it("OllamaLocalClient probes models via Tauri IPC, detects vision capability, and blocks non-studio modes", async () => {
    const pwaClient = new OllamaLocalClient({ appMode: "pwa", isTauriRuntime: false });
    expect(pwaClient.isSupportedRuntime()).toBe(false);
    await expect(pwaClient.listInstalledModels()).rejects.toThrow(/Studio/i);

    const viewerClient = new OllamaLocalClient({ appMode: "viewer", isTauriRuntime: false });
    expect(viewerClient.isSupportedRuntime()).toBe(false);

    const invokeMock = vi.fn(async (_cmd: string, args?: Record<string, unknown>) => {
      const path = String(args?.["path"] ?? "");
      if (path === "/api/tags") {
        return JSON.stringify({
          models: [
            {
              name: "qwen3.8:27b",
              size: 18_500_000_000,
              details: { parameter_size: "27B", family: "qwen3" },
            },
          ],
        });
      }
      if (path === "/api/show") {
        return JSON.stringify({
          capabilities: ["completion", "vision", "tools"],
          details: { parameter_size: "27B", family: "qwen3" },
        });
      }
      if (path === "/api/chat") {
        const body = JSON.parse(String(args?.["body"] ?? "{}")) as {
          messages?: Array<{ images?: string[] }>;
        };
        expect(body.messages?.[1]?.images).toEqual(["RAW_BASE64_SCREENSHOT"]);
        return JSON.stringify({
          message: {
            role: "assistant",
            content: JSON.stringify({
              regionContext: "日本 東京",
              items: [
                {
                  name: "LUMINE 1",
                  areaHint: "新宿",
                  category: "landmark",
                  suggestedDay: 1,
                  note: "共構車站百貨",
                  confidence: "high",
                },
              ],
            }),
          },
        });
      }
      throw new Error(`Unexpected IPC path: ${path}`);
    });

    const studioClient = new OllamaLocalClient({
      appMode: "studio",
      isTauriRuntime: true,
      tauriInvokeImpl: invokeMock as unknown as <T>(
        cmd: string,
        args?: Record<string, unknown>,
      ) => Promise<T>,
    });

    const models = await studioClient.listInstalledModels();
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      name: "qwen3.8:27b",
      parameterSize: "27B",
      supportsVision: true,
    });

    const extracted = await studioClient.extractTravelGuidePlaces({
      model: "qwen3.8:27b",
      text: "",
      imagesBase64: ["data:image/jpeg;base64,RAW_BASE64_SCREENSHOT"],
      locale: "zh-TW",
    });
    expect(extracted.items).toHaveLength(1);
    expect(extracted.items[0]!.name).toBe("LUMINE 1");
  });

  it("AiGuideImportCoordinator grounds extracted venues via deterministic geocoding, flags duplicates, and handles ambiguous/not_found states", async () => {
    const fakeOllama = {
      isSupportedRuntime: () => true,
      listInstalledModels: vi.fn(async () => [
        { name: "qwen3.8:27b", supportsVision: true, parameterSize: "27B" },
      ]),
      extractTravelGuidePlaces: vi.fn(async () => ({
        regionContext: "日本 東京 新宿",
        items: [
          {
            name: "LUMINE新宿",
            areaHint: "新宿",
            category: "landmark" as const,
            suggestedDay: 1,
            note: "逛街首選",
            confidence: "high" as const,
          },
          {
            name: "一蘭拉麵",
            areaHint: "新宿",
            category: "cafe" as const,
            suggestedDay: 1,
            note: "經典豚骨",
            confidence: "medium" as const,
          },
          {
            name: "不存在的神秘小店",
            areaHint: "新宿",
            category: "cafe" as const,
            note: "",
            confidence: "low" as const,
          },
        ],
      })),
    } as unknown as OllamaLocalClient;

    const coordinator = new AiGuideImportCoordinator({
      appMode: "studio",
      ollamaClient: fakeOllama,
      storage: null,
      geocodeSpacingMs: 0,
    });

    const existingPlaces: PlaceFeature[] = [
      {
        type: "Feature",
        id: "existing-lumine",
        geometry: { type: "Point", coordinates: [139.69956, 35.68901] },
        properties: {
          id: "existing-lumine",
          title: "LUMINE新宿",
          status: "wishlist",
          category: "landmark",
          countryCode: "JP",
          city: "新宿區",
          tags: [],
          markdownNote: "",
          images: [],
          attributes: {},
          metrics: {},
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      },
    ];

    const searchPlaces = vi.fn(
      async (query: string): Promise<readonly GeocodingResult[]> => {
        if (query.includes("LUMINE")) {
          return [
            {
              id: "g-lumine",
              title: "LUMINE新宿",
              subtitle: "新宿區, 東京都, 日本",
              countryCode: "JP",
              city: "新宿區",
              lng: 139.69956,
              lat: 35.68901,
              provider: "photon",
            },
          ];
        }
        if (query.includes("一蘭")) {
          return [
            {
              id: "g-ichiran-1",
              title: "一蘭 新宿中央東口店",
              subtitle: "新宿區, 東京都, 日本",
              countryCode: "JP",
              city: "新宿區",
              lng: 139.7021,
              lat: 35.6907,
              provider: "photon",
            },
            {
              id: "g-ichiran-2",
              title: "一蘭 新宿歌舞伎町店",
              subtitle: "新宿區, 東京都, 日本",
              countryCode: "JP",
              city: "新宿區",
              lng: 139.7012,
              lat: 35.6941,
              provider: "photon",
            },
          ];
        }
        return [];
      },
    );

    const result = await coordinator.extractAndGeocodeGuide({
      model: "qwen3.8:27b",
      text: "Day 1 新宿逛 LUMINE新宿、吃一蘭拉麵",
      locale: "zh-TW",
      existingPlaces,
      searchPlaces,
    });

    expect(result.candidates).toHaveLength(3);
    // 1. Matched but duplicate -> unchecked by default
    expect(result.candidates[0]).toMatchObject({
      geocodeStatus: "matched",
      duplicatePlaceId: "existing-lumine",
      selected: false,
    });
    // 2. Multiple branches -> ambiguous & checked by default
    expect(result.candidates[1]).toMatchObject({
      geocodeStatus: "ambiguous",
      duplicatePlaceId: null,
      selected: true,
    });
    expect(result.candidates[1]!.geocodeCandidates).toHaveLength(2);
    // 3. Not found -> unchecked, never fabricates coordinates
    expect(result.candidates[2]).toMatchObject({
      geocodeStatus: "not_found",
      selected: false,
    });
  });

  it("enforces ReadOnlyModeError in viewer mode and commits selected candidates cleanly in studio mode", async () => {
    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    expect(viewerFacade.isLocalAiSupported()).toBe(false);
    await expect(
      viewerFacade.extractTravelGuideWithOllama({
        model: "qwen3.8:27b",
        text: "東京新宿",
      }),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerFacade.commitAiGuideImportCandidates([]),
    ).rejects.toThrow(ReadOnlyModeError);
    viewerFacade.dispose();

    // Studio mode commit persists places with tripDay, tags, and notes
    const adapter = new IndexedDbStorageAdapter({
      store: createMemoryKvStore(),
    });
    const workspaceManager = new WorkspaceDatasetManager(adapter);
    const placeRepository = new PlaceRepositoryManager(adapter);
    const studioFacade = new WorldMapFacade({
      appMode: "studio",
      workspaceManager,
      placeRepository,
      geocodingCoordinator: {
        searchPlaces: vi.fn(async () => []),
      } as unknown as GeocodingCoordinator,
    });
    await studioFacade.initialize();

    const commitRes = await studioFacade.commitAiGuideImportCandidates([
      {
        id: "cand-1",
        name: "AFURI 新宿",
        areaHint: "新宿",
        category: "cafe",
        suggestedDay: 1,
        note: "柚子鹽拉麵必吃",
        confidence: "high",
        selected: true,
        geocodeStatus: "matched",
        selectedCandidateIndex: 0,
        duplicatePlaceId: null,
        geocodeCandidates: [
          {
            id: "hit-afuri",
            title: "AFURI",
            subtitle: "新宿區, 東京都, 日本",
            address: "LUMINE 1 B2, Nishi-Shinjuku, Tokyo",
            countryCode: "JP",
            city: "新宿區",
            lng: 139.69955,
            lat: 35.68902,
            provider: "photon",
          },
        ],
      },
      {
        id: "cand-2",
        name: "未勾選項目",
        areaHint: "新宿",
        category: "landmark",
        note: "",
        confidence: "low",
        selected: false,
        geocodeStatus: "not_found",
        selectedCandidateIndex: 0,
        duplicatePlaceId: null,
        geocodeCandidates: [],
      },
    ]);

    expect(commitRes.createdCount).toBe(1);
    expect(commitRes.skippedCount).toBe(1);
    expect(commitRes.places[0]!.properties).toMatchObject({
      title: "AFURI 新宿",
      status: "wishlist",
      category: "cafe",
      countryCode: "JP",
      tripDay: 1,
    });
    expect(commitRes.places[0]!.properties.tags).toContain("AI攻略匯入");
    expect(commitRes.places[0]!.properties.tags).toContain("Day 1");
    expect(commitRes.places[0]!.properties.markdownNote).toContain("柚子鹽拉麵必吃");
    studioFacade.dispose();
  });

  it("enforces strict /api/ollama path and method allowlist in Vite dev middleware", async () => {
    const middleware = new PlacesApiMiddleware();
    let body = "";
    const res = {
      statusCode: 200,
      setHeader() {},
      end(chunk?: string) {
        if (chunk) body += chunk;
      },
    } as unknown as ServerResponse;

    const blocked = await middleware.handle(
      { url: "/api/ollama?path=%2Fapi%2Fdelete", method: "POST" } as IncomingMessage,
      res,
    );
    expect(blocked).toBe(true);
    expect(res.statusCode).toBe(403);
    expect(body).toContain("FORBIDDEN_URL");

    let methodBody = "";
    const methodRes = {
      statusCode: 200,
      setHeader() {},
      end(chunk?: string) {
        if (chunk) methodBody += chunk;
      },
    } as unknown as ServerResponse;
    const wrongMethod = await middleware.handle(
      { url: "/api/ollama?path=%2Fapi%2Fchat", method: "GET" } as IncomingMessage,
      methodRes,
    );
    expect(wrongMethod).toBe(true);
    expect(methodRes.statusCode).toBe(405);
    expect(methodBody).toContain("METHOD_NOT_ALLOWED");
  });

  it("parses Trip AI Advisor and Single-Place AI Brief JSON safely from Qwen3 <think> responses", () => {
    const rawAdvice = `<think>Analyzing Tokyo Day 2 shopping & ramen route...</think>
\`\`\`json
{
  "summary": "Day 2 以澀谷到表參道為主，動線順暢但下午建議預留休息時間。",
  "scheduleAdvice": ["建議上午先逛表參道，傍晚再回澀谷看夜景", "表參道與原宿可步行串聯"],
  "weatherAdvice": "午後有陣雨機率，優先安排百貨室內行程。",
  "placeTips": [
    {
      "placeTitle": "SHIBUYA SKY",
      "tip": "務必提前 2-4 週線上預約日落時段門票，現場幾乎買不到。",
      "recommendedTime": "16:30-18:00"
    }
  ],
  "recommendedStops": [
    {
      "name": "BLUE BOTTLE 青山店",
      "areaHint": "表參道",
      "category": "咖啡",
      "reason": "距離表參道站步行 3 分鐘，適合逛街中途補咖啡休息",
      "suggestedDay": 2,
      "lat": 35.999,
      "lng": 139.999
    },
    {
      "name": "BLUE BOTTLE 青山店",
      "areaHint": "表參道",
      "category": "咖啡",
      "reason": "duplicate should be dropped"
    }
  ]
}
\`\`\``;

    const advice = parseAiTripAdviceJson(rawAdvice);
    expect(advice.summary).toContain("澀谷");
    expect(advice.scheduleAdvice).toHaveLength(2);
    expect(advice.weatherAdvice).toContain("陣雨");
    expect(advice.placeTips).toHaveLength(1);
    expect(advice.placeTips[0]).toMatchObject({
      placeTitle: "SHIBUYA SKY",
      tip: expect.stringContaining("預約日落時段"),
    });
    expect(advice.recommendedStops).toHaveLength(1);
    expect(advice.recommendedStops[0]).toMatchObject({
      name: "BLUE BOTTLE 青山店",
      category: "cafe",
      suggestedDay: 2,
    });
    expect("lat" in advice.recommendedStops[0]!).toBe(false);

    const rawBrief = `<think>Summarizing LUMINE EST...</think>
{
  "overview": "JR新宿東口直結的潮流百貨地標",
  "highlights": ["年輕日系服飾品牌極齊全", "B1/7-8F 餐廳選擇多", "雨天不淋雨直通車站"],
  "transitAndTimingTip": "平日 11:00 開門後或傍晚前最舒適，週末午後人潮多。",
  "nearbyPairingTip": "可順路逛對面的 NEWoMan 或新宿高島屋。"
}`;
    const brief = parseAiPlaceDetailBriefJson(
      rawBrief,
      "實際營業時間請以官網為準。",
    );
    expect(brief.overview).toContain("新宿");
    expect(brief.highlights).toHaveLength(3);
    expect(brief.transitAndTimingTip).toContain("11:00");
    expect(brief.nearbyPairingTip).toContain("NEWoMan");
    expect(brief.caveat).toContain("官網為準");
  });

  it("adviseTripItinerary maps tips to existing places, grounds gap-fill stops, and enrichSinglePlaceDetail caches results", async () => {
    const generateTripAdvice = vi.fn(async () => ({
      summary: "動線緊湊，適合上午表參道、傍晚澀谷。",
      scheduleAdvice: ["依北向南步行最省體力"],
      weatherAdvice: "晴朗適合戶外觀景台。",
      placeTips: [
        {
          placeTitle: "SHIBUYA SKY",
          tip: "記得先上網訂日落場次。",
        },
      ],
      recommendedStops: [
        {
          name: "表參道 Hills",
          areaHint: "表參道",
          category: "landmark" as const,
          reason: "安藤忠雄建築地標，順路室內逛街備案",
          suggestedDay: 2,
        },
      ],
    }));

    const generatePlaceDetailBrief = vi.fn(async () => ({
      overview: "新宿車站共構潮流百貨",
      highlights: ["交通極方便", "年輕日牌多"],
      transitAndTimingTip: "平日上午最不擁擠",
      nearbyPairingTip: "順路去新宿御苑",
      caveat: "依現場營業公告為準",
    }));

    const fakeOllama = {
      isSupportedRuntime: () => true,
      listInstalledModels: vi.fn(async () => [
        { name: "qwen3.8:27b", supportsVision: true, parameterSize: "27B" },
      ]),
      generateTripAdvice,
      generatePlaceDetailBrief,
    } as unknown as OllamaLocalClient;

    const coordinator = new AiGuideImportCoordinator({
      appMode: "studio",
      ollamaClient: fakeOllama,
      storage: null,
      geocodeSpacingMs: 0,
    });

    const shibuyaSky: PlaceFeature = {
      type: "Feature",
      id: "place-shibuya-sky",
      geometry: { type: "Point", coordinates: [139.7022, 35.6585] },
      properties: {
        id: "place-shibuya-sky",
        title: "SHIBUYA SKY",
        status: "wishlist",
        category: "landmark",
        countryCode: "JP",
        city: "澀谷區",
        tripDay: 2,
        tags: ["Day 2"],
        markdownNote: "",
        images: [],
        attributes: {},
        metrics: {},
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    };

    const searchPlaces = vi.fn(async (): Promise<readonly GeocodingResult[]> => [
      {
        id: "hit-omotesando-hills",
        title: "表參道 Hills",
        subtitle: "澀谷區, 東京都, 日本",
        countryCode: "JP",
        city: "澀谷區",
        lng: 139.7089,
        lat: 35.6673,
        provider: "photon",
      },
    ]);

    const adviceRes = await coordinator.adviseTripItinerary({
      targetPlaces: [shibuyaSky],
      existingPlaces: [shibuyaSky],
      activeFilterLabel: "#Day 2",
      locale: "zh-TW",
      searchPlaces,
    });

    expect(adviceRes.modelUsed).toBe("qwen3.8:27b");
    expect(adviceRes.placeTips[0]!.matchedPlaceId).toBe("place-shibuya-sky");
    expect(adviceRes.recommendedCandidates).toHaveLength(1);
    expect(adviceRes.recommendedCandidates[0]).toMatchObject({
      name: "表參道 Hills",
      geocodeStatus: "matched",
      duplicatePlaceId: null,
    });

    // Second call with same title + city + country should hit memory cache
    const brief1 = await coordinator.enrichSinglePlaceDetail({
      title: "LUMINE EST 新宿",
      city: "新宿區",
      countryCode: "JP",
      locale: "zh-TW",
    });
    const brief2 = await coordinator.enrichSinglePlaceDetail({
      title: "LUMINE EST 新宿",
      city: "新宿區",
      countryCode: "JP",
      locale: "zh-TW",
    });
    expect(brief1.overview).toContain("新宿");
    expect(brief2).toEqual(brief1);
    expect(generatePlaceDetailBrief).toHaveBeenCalledTimes(1);
  });

  it("enforces ReadOnlyModeError on AI advisor/brief/appendNote in viewer mode, appends AI notes idempotently, and auto-syncs selection + camera on tag filter", async () => {
    const viewerFacade = new WorldMapFacade({ appMode: "viewer" });
    await expect(viewerFacade.analyzeItineraryWithOllama()).rejects.toThrow(
      ReadOnlyModeError,
    );
    await expect(
      viewerFacade.appendAiTipToPlaceNote("p1", "tip"),
    ).rejects.toThrow(ReadOnlyModeError);
    await expect(
      viewerFacade.enrichPlaceWithOllama({ title: "LUMINE EST" }),
    ).rejects.toThrow(ReadOnlyModeError);
    viewerFacade.dispose();

    const adapter = new IndexedDbStorageAdapter({
      store: createMemoryKvStore(),
    });
    const workspaceManager = new WorkspaceDatasetManager(adapter);
    const placeRepository = new PlaceRepositoryManager(adapter);
    const fitToFeatures = vi.fn();
    const mapCoordinator = new MapEngineCoordinator();
    vi.spyOn(mapCoordinator, "fitToFeatures").mockImplementation(fitToFeatures);

    const studioFacade = new WorldMapFacade({
      appMode: "studio",
      workspaceManager,
      placeRepository,
      mapCoordinator,
      geocodingCoordinator: {
        searchPlaces: vi.fn(async () => []),
      } as unknown as GeocodingCoordinator,
    });
    await studioFacade.initialize();

    const day1Place = await studioFacade.createPlace({
      title: "LUMINE EST 新宿",
      status: "wishlist",
      category: "landmark",
      countryCode: "JP",
      city: "新宿區",
      coordinates: [139.7005, 35.6909],
      tags: ["Day 1"],
      markdownNote: "原始備註：想去逛B1",
    });
    const day2Place = await studioFacade.createPlace({
      title: "SHIBUYA SKY",
      status: "wishlist",
      category: "landmark",
      countryCode: "JP",
      city: "澀谷區",
      coordinates: [139.7022, 35.6585],
      tags: ["Day 2"],
      markdownNote: "",
    });
    const day2Second = await studioFacade.createPlace({
      title: "表參道 Hills",
      status: "wishlist",
      category: "landmark",
      countryCode: "JP",
      city: "澀谷區",
      coordinates: [139.7089, 35.6673],
      tags: ["Day 2"],
      markdownNote: "",
    });

    // 1. Append AI tip preserves original note and is idempotent
    const updated1 = await studioFacade.appendAiTipToPlaceNote(
      day1Place.id,
      "平日早上人比較少 (11:00-13:00)",
    );
    expect(updated1.properties.markdownNote).toContain("原始備註：想去逛B1");
    expect(updated1.properties.markdownNote).toContain(
      "[AI 補充] 平日早上人比較少 (11:00-13:00)",
    );

    const updated2 = await studioFacade.appendAiTipToPlaceNote(
      day1Place.id,
      "平日早上人比較少 (11:00-13:00)",
    );
    expect(updated2.properties.markdownNote).toBe(updated1.properties.markdownNote);

    // 2. Selecting Day 1 place then switching tag filter to "Day 2" clears stale Day 1 drawer & fits camera to Day 2 places
    studioFacade.selectPlace(day1Place.id);
    expect(studioFacade.getSnapshot().selectedPlaceId).toBe(day1Place.id);
    expect(studioFacade.getSnapshot().editorMode).toBe("view");

    fitToFeatures.mockClear();
    studioFacade.setTagFilter("Day 2");
    const afterDay2Filter = studioFacade.getSnapshot();
    expect(afterDay2Filter.selectedPlaceId).toBeNull();
    expect(afterDay2Filter.editorMode).toBe("closed");
    expect(afterDay2Filter.filteredPlaces.map((p) => p.id).sort()).toEqual(
      [day2Place.id, day2Second.id].sort(),
    );
    expect(fitToFeatures).toHaveBeenCalledTimes(1);
    expect(fitToFeatures.mock.calls[0]![0]).toHaveLength(2);

    studioFacade.dispose();
  });

  it("CountryChoroplethRenderer fades country fills out at city/street zoom so wishlist pins stay visible", () => {
    const renderer = new CountryChoroplethRenderer({
      getMap: () => null,
      isStyleReady: () => false,
    } as ChoroplethSurfaceLike);

    const opacityExpr = renderer.buildFillOpacityExpression({
      JP: {
        countryCode: "JP",
        totalCount: 5,
        visitedCount: 0,
        wishlistCount: 5,
        metricSum: 0,
        intensity: 1,
      },
    }) as unknown[];

    expect(opacityExpr[0]).toBe("interpolate");
    expect(opacityExpr[1]).toEqual(["linear"]);
    expect(opacityExpr[2]).toEqual(["zoom"]);
    expect(opacityExpr[3]).toBe(6.0);
    expect(Array.isArray(opacityExpr[4])).toBe(true);
    expect((opacityExpr[4] as unknown[])[0]).toBe("match");
    expect(opacityExpr[5]).toBe(8.8);
    expect(opacityExpr[6]).toBe(0);
  });
});
