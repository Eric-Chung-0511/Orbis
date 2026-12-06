import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ENGLISH_SPEAKING_COUNTRY_CODES,
  NON_ENGLISH_SAME_SPELL_NAMES_ZH_TW,
  SIMPLIFIED_TO_TRADITIONAL_PLACE_OVERRIDES,
  analyzeGeocodingQuery,
  convertSimplifiedToTraditionalZhTw,
  isEnglishSpeakingCountry,
  resolveLocalizedOsmName,
} from "../src/domain/index.ts";
import {
  DEFAULT_BASEMAP_TEXT_FONT,
  LOCAL_IDEOGRAPH_FONT_FAMILY,
  MapLanguageLocalizer,
  PLACE_BOROUGH_LAYER_ID,
  PLACE_QUARTER_LAYER_ID,
  buildLocalizedMapTextFieldExpression,
  buildNativePoiTextFieldExpression,
  resolveBasemapTextFont,
  type LocalizableMapLike,
  type LocalizableStyleLayer,
} from "../src/map/index.ts";
import {
  OverpassNearbyClient,
  PhotonGeocodingClient,
} from "../src/services/index.ts";

/**
 * Minimal deterministic evaluator for the subset of MapLibre GL expressions
 * emitted by `buildLocalizedMapTextFieldExpression` (`case`, `coalesce`,
 * `match`, `in`, `literal`, `all`, `any`, `has`, `==`, `get`).
 */
function evalMapLibreExpression(
  expr: unknown,
  props: Readonly<Record<string, unknown>>,
): unknown {
  if (!Array.isArray(expr)) {
    return expr;
  }
  const [op, ...args] = expr;
  switch (op) {
    case "get": {
      const key = String(args[0]);
      return Object.prototype.hasOwnProperty.call(props, key)
        ? props[key]
        : null;
    }
    case "has": {
      const key = String(args[0]);
      return (
        Object.prototype.hasOwnProperty.call(props, key) &&
        props[key] !== null &&
        props[key] !== undefined
      );
    }
    case "literal":
      return args[0];
    case "==":
      return (
        evalMapLibreExpression(args[0], props) ===
        evalMapLibreExpression(args[1], props)
      );
    case ">=":
      return (
        String(evalMapLibreExpression(args[0], props)) >=
        String(evalMapLibreExpression(args[1], props))
      );
    case "<=":
      return (
        String(evalMapLibreExpression(args[0], props)) <=
        String(evalMapLibreExpression(args[1], props))
      );
    case "<":
      return (
        String(evalMapLibreExpression(args[0], props)) <
        String(evalMapLibreExpression(args[1], props))
      );
    case "all":
      return args.every((a) => Boolean(evalMapLibreExpression(a, props)));
    case "any":
      return args.some((a) => Boolean(evalMapLibreExpression(a, props)));
    case "in": {
      const needle = evalMapLibreExpression(args[0], props);
      const haystack = evalMapLibreExpression(args[1], props);
      if (Array.isArray(haystack)) {
        return haystack.includes(needle);
      }
      if (typeof haystack === "string" && typeof needle === "string") {
        return haystack.includes(needle);
      }
      return false;
    }
    case "coalesce": {
      for (const candidate of args) {
        const val = evalMapLibreExpression(candidate, props);
        if (val !== null && val !== undefined) {
          return val;
        }
      }
      return null;
    }
    case "match": {
      const input = evalMapLibreExpression(args[0], props);
      const fallback = args[args.length - 1];
      for (let i = 1; i < args.length - 1; i += 2) {
        if (args[i] === input) {
          return evalMapLibreExpression(args[i + 1], props);
        }
      }
      return evalMapLibreExpression(fallback, props);
    }
    case "case": {
      for (let i = 0; i < args.length - 1; i += 2) {
        if (Boolean(evalMapLibreExpression(args[i], props))) {
          return evalMapLibreExpression(args[i + 1], props);
        }
      }
      return evalMapLibreExpression(args[args.length - 1], props);
    }
    default:
      throw new Error(`Unsupported test expression operator: ${String(op)}`);
  }
}

describe("Place Name Localization — English Countries Kept, Non-English in Traditional Chinese", () => {
  it("identifies English-speaking countries and converts Simplified Chinese travel/place names to Taiwan Traditional Chinese", () => {
    for (const code of ENGLISH_SPEAKING_COUNTRY_CODES) {
      expect(isEnglishSpeakingCountry(code)).toBe(true);
    }
    expect(isEnglishSpeakingCountry("JP")).toBe(false);
    expect(isEnglishSpeakingCountry("KR")).toBe(false);
    expect(isEnglishSpeakingCountry("FR")).toBe(false);
    expect(isEnglishSpeakingCountry("DE")).toBe(false);
    expect(isEnglishSpeakingCountry("TW")).toBe(false);

    // Simplified -> Taiwan Traditional Chinese conversions
    expect(convertSimplifiedToTraditionalZhTw("东京")).toBe("東京");
    expect(convertSimplifiedToTraditionalZhTw("涩谷区")).toBe("澀谷區");
    expect(convertSimplifiedToTraditionalZhTw("浅草寺")).toBe("淺草寺");
    expect(convertSimplifiedToTraditionalZhTw("首尔特别市")).toBe("首爾特別市");
    expect(convertSimplifiedToTraditionalZhTw("韩国")).toBe("韓國");
    expect(convertSimplifiedToTraditionalZhTw("南韓")).toBe("韓國");
    expect(convertSimplifiedToTraditionalZhTw("法国")).toBe("法國");
    expect(convertSimplifiedToTraditionalZhTw("德国")).toBe("德國");
    expect(convertSimplifiedToTraditionalZhTw("一兰拉面 涩谷店")).toBe(
      "一蘭拉麵 澀谷店",
    );
    expect(convertSimplifiedToTraditionalZhTw("福冈冲绳横滨")).toBe(
      "福岡沖繩橫濱",
    );
    // Preserve context-sensitive characters like `台` and non-food `面`
    expect(convertSimplifiedToTraditionalZhTw("台北市海面")).toBe("台北市海面");
  });

  it("emits valid MapLibre expressions with zero duplicate match labels and evaluates accurately across US/UK/JP/KR/FR/DE/TW", () => {
    const zhExpr = buildLocalizedMapTextFieldExpression("zh-TW");
    expect(buildNativePoiTextFieldExpression("zh-TW")).toEqual(zhExpr);

    // Verify zero duplicate keys in both lookup dictionaries
    expect(
      new Set(Object.keys(NON_ENGLISH_SAME_SPELL_NAMES_ZH_TW)).size,
    ).toBe(Object.keys(NON_ENGLISH_SAME_SPELL_NAMES_ZH_TW).length);
    expect(
      new Set(Object.keys(SIMPLIFIED_TO_TRADITIONAL_PLACE_OVERRIDES)).size,
    ).toBe(Object.keys(SIMPLIFIED_TO_TRADITIONAL_PLACE_OVERRIDES).length);

    // 1. English-speaking countries & cities -> KEEP ENGLISH
    expect(
      evalMapLibreExpression(zhExpr, {
        iso_a2: "US",
        name: "United States",
        "name:en": "United States",
        "name:zh": "美国",
      }),
    ).toBe("United States");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "New York",
        "name:en": "New York",
        "name:zh": "纽约",
      }),
    ).toBe("New York");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "London",
        "name:en": "London",
        "name:zh": "伦敦",
      }),
    ).toBe("London");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "Sydney",
        "name:en": "Sydney",
        "name:zh": "悉尼",
      }),
    ).toBe("Sydney");

    // 2. Japan -> Traditional Chinese (including S2T overrides)
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "東京都",
        "name:en": "Tokyo",
        "name:zh": "东京",
      }),
    ).toBe("東京");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "渋谷区",
        "name:en": "Shibuya",
        "name:zh": "涩谷区",
      }),
    ).toBe("澀谷區");

    // 3. Unique local Japanese shop with NO Chinese tag -> PRESERVE ORIGINAL NAME
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "麺屋 翔 本店",
        "name:en": "Menya Sho",
      }),
    ).toBe("麺屋 翔 本店");

    // 4. Korea -> Traditional Chinese when tagged, readable romanization for Hangul roads/POIs without zh, and original for local-only venues
    expect(
      evalMapLibreExpression(zhExpr, {
        iso_a2: "KR",
        name: "대한민국",
        "name:en": "South Korea",
        "name:zh": "韩国",
      }),
    ).toBe("韓國");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "서울특별시",
        "name:en": "Seoul",
        "name:zh": "首尔",
      }),
    ).toBe("首爾");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "강남순환로",
        "name:en": "Gangnamsunhwan-ro",
        "name:latin": "Gangnamsunhwan-ro",
      }),
    ).toBe("Gangnamsunhwan-ro");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "대항병원",
        "name:en": "Daehang Hospital",
      }),
    ).toBe("Daehang Hospital");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "시온한의원",
      }),
    ).toBe("시온한의원");
    // Non-CJK scripts (Thai/Cyrillic) without zh fall back to English/Latin, while Taiwan & Japan Kanji stay untouched
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "ถนนสุขุมวิท",
        "name:en": "Sukhumvit Road",
      }),
    ).toBe("Sukhumvit Road");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "忠孝東路四段",
        "name:en": "Sec 4, Zhongxiao E Rd",
      }),
    ).toBe("忠孝東路四段");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "明治通り",
        "name:en": "Meiji-dori",
      }),
    ).toBe("明治通り");

    // 5. France & Germany (including same-spell cities Paris & Berlin) -> Traditional Chinese
    expect(
      evalMapLibreExpression(zhExpr, {
        iso_a2: "FR",
        name: "France",
        "name:en": "France",
        "name:zh": "法国",
      }),
    ).toBe("法國");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "Paris",
        "name:en": "Paris",
        "name:zh": "巴黎",
      }),
    ).toBe("巴黎");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "Berlin",
        "name:en": "Berlin",
        "name:zh": "柏林",
      }),
    ).toBe("柏林");
    expect(
      evalMapLibreExpression(zhExpr, {
        name: "München",
        "name:en": "Munich",
        "name:zh": "慕尼黑",
      }),
    ).toBe("慕尼黑");

    // 6. English UI locale remains untouched
    const enExpr = buildLocalizedMapTextFieldExpression("en");
    expect(
      evalMapLibreExpression(enExpr, {
        name: "東京都",
        "name:en": "Tokyo",
        "name:zh": "东京",
      }),
    ).toBe("Tokyo");
  });

  it("localizes OSM / Overpass nearby venues to Traditional Chinese in Japan/Korea while preserving special shop originals and English venues", async () => {
    expect(
      resolveLocalizedOsmName(
        { name: "一蘭 渋谷店", "name:zh": "一兰拉面 涩谷店", "name:en": "Ichiran Shibuya" },
        "zh-TW",
      ),
    ).toBe("一蘭拉麵 澀谷店");

    expect(
      resolveLocalizedOsmName(
        { name: "隠れ家らーめん 匠", "name:en": "Kakurega Ramen Takumi" },
        "zh-TW",
      ),
    ).toBe("隠れ家らーめん 匠");

    expect(
      resolveLocalizedOsmName(
        { name: "Blue Bottle Coffee", "name:en": "Blue Bottle Coffee", "name:zh": "蓝瓶咖啡" },
        "zh-TW",
        { countryCode: "US" },
      ),
    ).toBe("Blue Bottle Coffee");

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: "node",
              id: 1,
              lat: 35.6595,
              lon: 139.7005,
              tags: {
                amenity: "restaurant",
                name: "一蘭 渋谷店",
                "name:zh": "一兰拉面 涩谷店",
                "name:en": "Ichiran Shibuya",
              },
            },
            {
              type: "node",
              id: 2,
              lat: 35.6598,
              lon: 139.7008,
              tags: {
                amenity: "restaurant",
                name: "麺屋 翔",
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const client = new OverpassNearbyClient({
      appMode: "pwa",
      fetchImpl: fetchMock as unknown as typeof fetch,
      persistentStorage: null,
    });
    const result = await client.searchNearby({
      anchor: [139.7005, 35.6595],
      radiusMeters: 500,
      intent: "restaurant",
      locale: "zh-TW",
    });

    expect(result.items).toHaveLength(2);
    expect(result.items[0]!.title).toBe("一蘭拉麵 澀谷店");
    expect(result.items[1]!.title).toBe("麺屋 翔");
  });

  it("upgrades reverse geocoding in Japan to Traditional Chinese via Nominatim while keeping US locations in English", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("photon.komoot.io/reverse") && url.includes("lon=139.7005")) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: "Point", coordinates: [139.7005, 35.6595] },
                properties: {
                  name: "渋谷スクランブル交差点",
                  city: "渋谷区",
                  state: "東京都",
                  country: "日本",
                  countrycode: "JP",
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("nominatim.openstreetmap.org/reverse")) {
        return new Response(
          JSON.stringify({
            place_id: 1001,
            lon: "139.7005",
            lat: "35.6595",
            name: "涩谷全向交叉路口",
            display_name: "涩谷全向交叉路口, 涩谷区, 东京都, 日本",
            address: {
              country_code: "jp",
              country: "日本",
              state: "东京都",
              city: "涩谷区",
            },
          }),
          { status: 200 },
        );
      }
      // US location via Photon -> should NOT call Nominatim
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: { type: "Point", coordinates: [-73.9855, 40.758] },
              properties: {
                name: "Times Square",
                city: "New York",
                state: "New York",
                country: "United States",
                countrycode: "US",
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const client = new PhotonGeocodingClient({
      appMode: "pwa",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // Japan tap in zh-TW -> upgrades through Nominatim + S2T conversion
    const tokyoResult = await client.reverse(139.7005, 35.6595, "zh-TW");
    expect(tokyoResult?.title).toBe("澀谷全向交叉路口");
    expect(tokyoResult?.city).toBe("澀谷區");
    expect(tokyoResult?.stateOrRegion).toBe("東京都");
    expect(
      requestedUrls.some((u) => u.includes("accept-language=zh-TW%2Czh-Hant%2Czh%2Cen")),
    ).toBe(true);

    // US tap in zh-TW -> stays English directly from Photon (zero extra Nominatim call)
    const beforeUsCount = requestedUrls.length;
    const nycResult = await client.reverse(-73.9855, 40.758, "zh-TW");
    expect(nycResult?.title).toBe("Times Square");
    expect(nycResult?.city).toBe("New York");
    expect(requestedUrls.length).toBe(beforeUsCount + 1);
  });

  it("prevents Japanese Kana and Korean Hangul tofu boxes via CJK/JP/KR font stack and basemap text-font inheritance on all custom symbol layers", () => {
    // 1. LOCAL_IDEOGRAPH_FONT_FAMILY covers Japanese (Hiragino Sans / Noto Sans JP),
    // Korean (Apple SD Gothic Neo / Noto Sans KR), and Traditional Chinese
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("Hiragino Sans");
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("PingFang TC");
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("Apple SD Gothic Neo");
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("Noto Sans TC");
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("Noto Sans JP");
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("Microsoft JhengHei");

    // 2. resolveBasemapTextFont inherits basemap font stack while ignoring custom layers
    expect(
      resolveBasemapTextFont({
        getStyle: () => ({
          layers: [
            {
              id: "orbis-native-poi-labels",
              type: "symbol",
              layout: { "text-font": ["Ignored Custom Font"] },
            },
            {
              id: "highway_name_other",
              type: "symbol",
              layout: { "text-font": ["Noto Sans Regular"] },
            },
          ],
        }),
      }),
    ).toEqual(["Noto Sans Regular"]);
    expect(resolveBasemapTextFont(null)).toEqual([...DEFAULT_BASEMAP_TEXT_FONT]);

    // 3. Every custom text symbol layer binds "text-font": resolveBasemapTextFont(map)
    const rootDir = path.resolve(process.cwd());
    const customSymbolFiles = [
      "src/map/MapLanguageLocalizer.ts",
      "src/map/NativePoiLayerTool.ts",
      "src/map/MapLayerRenderer.ts",
      "src/map/NearbyRadarLayerRenderer.ts",
      "src/map/InspectionPinRenderer.ts",
      "src/map/WebcamLayerRenderer.ts",
      "src/map/SpatialOverlayRenderer.ts",
      "src/map/StoryPathAnimator.ts",
      "src/map/TripRouteLayerRenderer.ts",
    ];
    for (const relPath of customSymbolFiles) {
      const content = readFileSync(path.join(rootDir, relPath), "utf8");
      expect(content, `${relPath} must set text-font via resolveBasemapTextFont`).toContain(
        '"text-font": resolveBasemapTextFont(map)',
      );
    }
  });

  it("injects localized borough and quarter place layers when basemap dark style omits them (Seoul districts/dongs & Tokyo quarters)", () => {
    const layers: Array<Record<string, unknown>> = [
      {
        id: "place_suburb",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: ["==", ["get", "class"], "suburb"],
        layout: {
          "text-font": ["Noto Sans Regular"],
          "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]],
        },
      },
      {
        id: "place_city",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: ["==", ["get", "class"], "city"],
        layout: {
          "text-font": ["Noto Sans Regular"],
          "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]],
        },
      },
    ];

    const fakeMap: LocalizableMapLike = {
      getStyle: () => ({
        sources: { openmaptiles: { type: "vector" } },
        layers: layers as unknown as readonly LocalizableStyleLayer[],
      }),
      getLayer: (id) => layers.find((layer) => layer["id"] === id),
      addLayer: (layer, beforeId) => {
        const record = layer as unknown as Record<string, unknown>;
        if (beforeId) {
          const idx = layers.findIndex((existing) => existing["id"] === beforeId);
          if (idx >= 0) {
            layers.splice(idx, 0, record);
            return;
          }
        }
        layers.push(record);
      },
      setLayoutProperty: (layerId, prop, value) => {
        const target = layers.find((layer) => layer["id"] === layerId);
        if (target) {
          const existing =
            (target["layout"] as Record<string, unknown> | undefined) ?? {};
          target["layout"] = { ...existing, [prop]: value };
        }
      },
    };

    const localizer = new MapLanguageLocalizer(
      { getMap: () => fakeMap, isStyleReady: () => true },
      "zh-TW",
    );
    const updated = localizer.applyToMap();
    expect(updated).toBe(2);

    const boroughLayer = fakeMap.getLayer?.(PLACE_BOROUGH_LAYER_ID) as
      | Record<string, unknown>
      | undefined;
    const quarterLayer = fakeMap.getLayer?.(PLACE_QUARTER_LAYER_ID) as
      | Record<string, unknown>
      | undefined;

    expect(boroughLayer).toBeDefined();
    expect(quarterLayer).toBeDefined();
    expect(boroughLayer?.["source-layer"]).toBe("place");
    expect(quarterLayer?.["source-layer"]).toBe("place");
    expect(JSON.stringify(boroughLayer?.["filter"])).toContain('"borough"');
    expect(JSON.stringify(quarterLayer?.["filter"])).toContain('"quarter"');
    expect(
      (boroughLayer?.["layout"] as Record<string, unknown>)["text-font"],
    ).toEqual(["Noto Sans Regular"]);

    // Switching locale to English updates supplemental borough/quarter layers too without duplicating them
    localizer.applyToMap("en");
    expect(layers.filter((l) => l["id"] === PLACE_BOROUGH_LAYER_ID)).toHaveLength(1);
    expect(layers.filter((l) => l["id"] === PLACE_QUARTER_LAYER_ID)).toHaveLength(1);
    expect(
      (boroughLayer?.["layout"] as Record<string, unknown>)["text-field"],
    ).toEqual(buildLocalizedMapTextFieldExpression("en"));
    expect(
      (quarterLayer?.["layout"] as Record<string, unknown>)["text-field"],
    ).toEqual(buildLocalizedMapTextFieldExpression("en"));
  });

  it("normalizes compound Chinese queries (韓國首爾, 新宿Lumine百貨, Lumine百貨) and prevents Taiwan false positives", async () => {
    // 1. "韓國首爾" -> explicit KR target + Seoul bias + clean English/spaced candidates
    const krPlan = analyzeGeocodingQuery("韓國首爾");
    expect(krPlan.targetCountryCode).toBe("KR");
    expect(krPlan.targetBiasCenter).toEqual([126.978, 37.5665]);
    expect(krPlan.candidateQueries[0]).toBe("Seoul, South Korea");

    // 2. "Lumine百貨" -> clean Latin brand first so OSM Tokyo department stores match
    const luminePlan = analyzeGeocodingQuery("Lumine百貨");
    expect(luminePlan.targetCountryCode).toBeUndefined();
    expect(luminePlan.candidateQueries[0]).toBe("Lumine");
    expect(luminePlan.candidateQueries).toContain("Lumine 百貨");

    // 3. "新宿Lumine百貨" -> explicit JP target + Shinjuku anchor + clean brand
    const shinjukuLuminePlan = analyzeGeocodingQuery("新宿Lumine百貨");
    expect(shinjukuLuminePlan.targetCountryCode).toBe("JP");
    expect(shinjukuLuminePlan.candidateQueries[0]).toBe("Lumine Shinjuku");

    // 4. PhotonGeocodingClient discards Taiwan "韓首爾" false positive for "韓國首爾" and resolves Seoul (KR)
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("Seoul")) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: "Point", coordinates: [121.561, 24.987] },
                properties: {
                  osm_id: 101,
                  name: "韓首爾",
                  city: "臺北市",
                  country: "臺灣",
                  countrycode: "TW",
                },
              },
              {
                geometry: { type: "Point", coordinates: [126.978, 37.5665] },
                properties: {
                  osm_id: 202,
                  name: "首尔特别市",
                  country: "韩国",
                  countrycode: "KR",
                  type: "city",
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    });

    const client = new PhotonGeocodingClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // Even when caller passes a Taipei biasCenter, "韓國首爾" overrides it to Seoul & filters out TW false positives
    const krResults = await client.search("韓國首爾", "zh-TW", 6, {
      biasCenter: [121.5645, 25.0339],
    });
    expect(krResults).toHaveLength(1);
    expect(krResults[0]).toMatchObject({
      countryCode: "KR",
      title: "首爾特別市",
    });
    expect(requestedUrls[0]).toContain("lat=37.5665");
    expect(requestedUrls[0]).toContain("lon=126.9780");

    // 5. Searching "Lumine百貨" while viewport is in Tokyo queries "Lumine" biased to Tokyo & ranks Tokyo store #1
    const lumineFetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              geometry: { type: "Point", coordinates: [2.3522, 48.8566] },
              properties: {
                osm_id: 301,
                name: "Lumine Boutique Paris",
                city: "Paris",
                country: "France",
                countrycode: "FR",
              },
            },
            {
              geometry: { type: "Point", coordinates: [139.7006, 35.6897] },
              properties: {
                osm_id: 302,
                name: "LUMINE Shinjuku",
                city: "新宿区",
                country: "日本",
                countrycode: "JP",
                osm_key: "shop",
                osm_value: "department_store",
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const tokyoClient = new PhotonGeocodingClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: lumineFetchMock as unknown as typeof fetch,
    });
    const lumineHits = await tokyoClient.search("Lumine百貨", "zh-TW", 6, {
      biasCenter: [139.7003, 35.6896],
    });
    expect(lumineHits[0]).toMatchObject({
      title: "LUMINE Shinjuku",
      countryCode: "JP",
    });

    // 6. Desktop CameraControlDock includes the direct GPS Locate Me button
    const dockSource = readFileSync(
      path.join(process.cwd(), "src/features/map-viewport/CameraControlDock.tsx"),
      "utf8",
    );
    expect(dockSource).toContain('data-testid="desktop-gps-locate-button"');
  });
});
