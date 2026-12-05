import { describe, expect, it, vi } from "vitest";
import {
  LocaleCoordinator,
  detectPreferredLocale,
  type LocaleStorageLike,
} from "../src/coordinators/LocaleCoordinator.ts";
import { TranslationDictionary } from "../src/i18n/TranslationDictionary.ts";
import {
  LOCAL_IDEOGRAPH_FONT_FAMILY,
  MAP_BASEMAP_STYLE_URL,
  MapLanguageLocalizer,
  type LocalizableMapLike,
  type LocalizableStyleLayer,
  type LocalizableSurfaceLike,
} from "../src/map/index.ts";

function createMemoryStorage(initial: Record<string, string> = {}): LocaleStorageLike {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe("Bilingual i18n System (TranslationDictionary & LocaleCoordinator)", () => {
  it("provides matching non-empty zh-TW and en translations for every key and supports parameter interpolation", () => {
    const dictionary = new TranslationDictionary();
    const zhDict = dictionary.getDictionary("zh-TW");
    const enDict = dictionary.getDictionary("en");

    expect(Object.keys(zhDict).sort()).toEqual(Object.keys(enDict).sort());

    for (const [key, value] of Object.entries(zhDict)) {
      expect(value.trim().length, `Empty zh-TW value for key "${key}"`).toBeGreaterThan(0);
    }
    for (const [key, value] of Object.entries(enDict)) {
      expect(value.trim().length, `Empty en value for key "${key}"`).toBeGreaterThan(0);
    }

    expect(
      dictionary.get("zh-TW", "filter.showingCount", { filtered: 3, total: 12 }),
    ).toBe("顯示 3 / 共 12 筆點位");
    expect(
      dictionary.get("en", "filter.showingCount", { filtered: 3, total: 12 }),
    ).toBe("Showing 3 of 12 points");
  });

  it("defaults to zh-TW, persists preference in storage, and restores it on reload", () => {
    const storage = createMemoryStorage();
    const coordinator = new LocaleCoordinator({ storage });

    expect(coordinator.getLocale()).toBe("zh-TW");
    expect(coordinator.translate("status.visited")).toBe("已造訪");
    expect(coordinator.translate("status.wishlist")).toBe("想去");

    coordinator.setLocale("en");
    expect(coordinator.getLocale()).toBe("en");
    expect(coordinator.translate("status.visited")).toBe("Visited");
    expect(storage.getItem("my_world_map.locale")).toBe("en");

    // Re-instantiating loads persisted preference
    const reloaded = new LocaleCoordinator({ storage });
    expect(reloaded.getLocale()).toBe("en");

    reloaded.toggleLocale();
    expect(reloaded.getLocale()).toBe("zh-TW");
    expect(storage.getItem("my_world_map.locale")).toBe("zh-TW");
  });

  it("degrades gracefully when storage throws or is unavailable", () => {
    const throwingStorage: LocaleStorageLike = {
      getItem: () => {
        throw new Error("Storage blocked");
      },
      setItem: () => {
        throw new Error("Storage blocked");
      },
    };

    const coordinator = new LocaleCoordinator({ storage: throwingStorage });
    expect(coordinator.getLocale()).toBe("zh-TW");
    expect(() => coordinator.setLocale("en")).not.toThrow();
    expect(coordinator.getLocale()).toBe("en");
  });

  it("auto-detects browser language for first-time visitors while respecting saved preferences", () => {
    expect(detectPreferredLocale(["en-US", "en"])).toBe("en");
    expect(detectPreferredLocale(["ja-JP", "en"])).toBe("en");
    expect(detectPreferredLocale(["fr-FR"])).toBe("en");
    expect(detectPreferredLocale(["zh-TW", "en-US"])).toBe("zh-TW");
    expect(detectPreferredLocale(["zh-Hant-HK"])).toBe("zh-TW");
    expect(detectPreferredLocale(["zh-CN"])).toBe("zh-TW");
    expect(detectPreferredLocale([])).toBe("zh-TW");
    expect(detectPreferredLocale(null)).toBe("zh-TW");

    // International first-time visitor with empty storage gets English automatically
    const enVisitor = new LocaleCoordinator({
      storage: createMemoryStorage(),
      browserLanguages: ["en-US", "en"],
    });
    expect(enVisitor.getLocale()).toBe("en");

    // Chinese first-time visitor gets zh-TW automatically
    const zhVisitor = new LocaleCoordinator({
      storage: createMemoryStorage(),
      browserLanguages: ["zh-TW", "zh-Hant"],
    });
    expect(zhVisitor.getLocale()).toBe("zh-TW");

    // Returning user with saved preference always keeps their saved choice
    const returningZhUser = new LocaleCoordinator({
      storage: createMemoryStorage({ "my_world_map.locale": "zh-TW" }),
      browserLanguages: ["en-US"],
    });
    expect(returningZhUser.getLocale()).toBe("zh-TW");

    // Explicit defaultLocale overrides browser auto-detection when storage is empty
    const explicitDefault = new LocaleCoordinator({
      storage: createMemoryStorage(),
      browserLanguages: ["en-US"],
      defaultLocale: "zh-TW",
    });
    expect(explicitDefault.getLocale()).toBe("zh-TW");
  });
});

describe("OpenFreeMap Dark Vector Basemap & MapLanguageLocalizer", () => {
  it("configures OpenFreeMap Dark vector style and Traditional Chinese local ideograph fallback fonts", () => {
    expect(MAP_BASEMAP_STYLE_URL).toBe("https://tiles.openfreemap.org/styles/dark");
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("PingFang TC");
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("Noto Sans TC");
    expect(LOCAL_IDEOGRAPH_FONT_FAMILY).toContain("Microsoft JhengHei");
  });

  it("builds smart zh-TW expressions preserving English-speaking countries while localizing non-English regions to Traditional Chinese, and English coalesce for en", () => {
    const fakeSurface: LocalizableSurfaceLike = {
      getMap: () => null,
      isStyleReady: () => false,
    };
    const localizer = new MapLanguageLocalizer(fakeSurface);

    const zhExpr = localizer.buildLocalizedTextFieldExpression("zh-TW");
    expect(zhExpr[0]).toBe("case");
    expect(JSON.stringify(zhExpr)).toContain('"US"');
    expect(JSON.stringify(zhExpr)).toContain('"Paris","巴黎"');
    expect(JSON.stringify(zhExpr)).toContain('"东京","東京"');
    expect(JSON.stringify(zhExpr)).toContain('"name:zh-Hant"');
    expect(zhExpr[zhExpr.length - 1]).toEqual(["get", "name"]);

    expect(localizer.buildLocalizedTextFieldExpression("en")).toEqual([
      "coalesce",
      ["get", "name:en"],
      ["get", "name:latin"],
      ["get", "name"],
    ]);
  });

  it("updates eligible basemap symbol label layers while preserving custom place layers and highway shields", () => {
    const styleLayers: LocalizableStyleLayer[] = [
      { id: "background", type: "background" },
      { id: "water", type: "fill" },
      {
        id: "label_country",
        type: "symbol",
        layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]] },
      },
      {
        id: "label_city",
        type: "symbol",
        layout: { "text-field": "{name:latin}" },
      },
      {
        id: "highway_shield",
        type: "symbol",
        layout: { "text-field": ["get", "ref"] },
      },
      {
        id: "my-world-map-places-label",
        type: "symbol",
        layout: { "text-field": ["get", "title"] },
      },
      {
        id: "orbis-native-poi-labels",
        type: "symbol",
        layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]] },
      },
    ];

    const setLayoutProperty = vi.fn();
    const fakeMap: LocalizableMapLike = {
      getStyle: () => ({ layers: styleLayers }),
      setLayoutProperty,
    };
    const fakeSurface: LocalizableSurfaceLike = {
      getMap: () => fakeMap,
      isStyleReady: () => true,
    };

    const localizer = new MapLanguageLocalizer(fakeSurface, "zh-TW");
    const updatedZh = localizer.applyToMap();

    expect(updatedZh).toBe(2);
    expect(setLayoutProperty).toHaveBeenCalledWith(
      "label_country",
      "text-field",
      localizer.buildLocalizedTextFieldExpression("zh-TW"),
    );
    expect(setLayoutProperty).toHaveBeenCalledWith(
      "label_city",
      "text-field",
      localizer.buildLocalizedTextFieldExpression("zh-TW"),
    );
    expect(setLayoutProperty).not.toHaveBeenCalledWith(
      "highway_shield",
      expect.anything(),
      expect.anything(),
    );
    expect(setLayoutProperty).not.toHaveBeenCalledWith(
      "my-world-map-places-label",
      expect.anything(),
      expect.anything(),
    );

    setLayoutProperty.mockClear();
    const updatedEn = localizer.applyToMap("en");
    expect(updatedEn).toBe(2);
    expect(setLayoutProperty).toHaveBeenCalledWith(
      "label_country",
      "text-field",
      localizer.buildLocalizedTextFieldExpression("en"),
    );
    expect(setLayoutProperty).toHaveBeenCalledWith(
      "label_city",
      "text-field",
      localizer.buildLocalizedTextFieldExpression("en"),
    );
  });
});
