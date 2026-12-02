import type { PlaceCategory } from "./place-schema.ts";
import type { GeocodingFeatureType } from "./types.ts";
import type { BilingualText } from "./workspace-schema.ts";

export interface NormalizedLocationCategory {
  readonly label: BilingualText;
  readonly suggestedCategory: PlaceCategory;
}

const VALUE_RULES: ReadonlyArray<{
  readonly match: readonly string[];
  readonly zh: string;
  readonly en: string;
  readonly suggestedCategory: PlaceCategory;
}> = [
  {
    match: ["department_store", "mall", "shopping_centre", "shopping_mall"],
    zh: "百貨商場",
    en: "Shopping Mall",
    suggestedCategory: "landmark",
  },
  {
    match: ["restaurant", "food_court", "bistro", "ramen", "sushi", "bbq"],
    zh: "餐廳",
    en: "Restaurant",
    suggestedCategory: "cafe",
  },
  {
    match: ["fast_food", "street_food", "noodle", "bakery", "ice_cream", "pub", "bar", "izakaya"],
    zh: "餐飲美食",
    en: "Dining & Food",
    suggestedCategory: "cafe",
  },
  {
    match: ["cafe", "coffee", "coffee_shop", "tea", "bubble_tea"],
    zh: "咖啡館",
    en: "Cafe",
    suggestedCategory: "cafe",
  },
  {
    match: ["hotel", "hostel", "motel", "guest_house", "resort", "chalet"],
    zh: "旅宿飯店",
    en: "Hotel & Stay",
    suggestedCategory: "travel",
  },
  {
    match: ["museum", "gallery", "artwork", "monument", "memorial", "castle", "temple", "shrine", "church", "attraction", "viewpoint", "theme_park", "zoo", "aquarium"],
    zh: "地標景點",
    en: "Landmark & Attraction",
    suggestedCategory: "landmark",
  },
  {
    match: ["park", "garden", "nature_reserve", "playground", "recreation_ground", "forest", "beach"],
    zh: "公園綠地",
    en: "Park & Nature",
    suggestedCategory: "travel",
  },
  {
    match: ["station", "subway_entrance", "halt", "tram_stop", "bus_station", "bus_stop", "ferry_terminal", "aerodrome", "airport", "terminal"],
    zh: "交通站點",
    en: "Transit Hub",
    suggestedCategory: "travel",
  },
  {
    match: ["hospital", "clinic", "pharmacy", "doctors", "dentist"],
    zh: "醫療機構",
    en: "Medical",
    suggestedCategory: "personal",
  },
  {
    match: ["school", "university", "college", "library", "kindergarten"],
    zh: "學校文教",
    en: "Education",
    suggestedCategory: "landmark",
  },
  {
    match: ["supermarket", "convenience", "clothes", "books", "electronics", "furniture", "marketplace", "shop", "retail", "commercial"],
    zh: "商店零售",
    en: "Shop & Retail",
    suggestedCategory: "personal",
  },
  {
    match: ["office", "company", "industrial", "data_center", "it", "research", "technology"],
    zh: "商辦科技",
    en: "Office & Tech",
    suggestedCategory: "tech_hub",
  },
  {
    match: ["cinema", "theatre", "stadium", "sports_centre", "fitness_centre", "gym"],
    zh: "休閒娛樂",
    en: "Entertainment",
    suggestedCategory: "travel",
  },
  {
    match: ["apartments", "residential", "house", "detached", "dormitory", "building", "yes"],
    zh: "建築物",
    en: "Building",
    suggestedCategory: "personal",
  },
  {
    match: ["suburb", "district", "borough", "quarter", "neighbourhood", "neighborhood", "locality", "village"],
    zh: "行政街區",
    en: "District",
    suggestedCategory: "travel",
  },
  {
    match: ["city", "town", "municipality", "county", "state", "province", "region"],
    zh: "城市區域",
    en: "City / Region",
    suggestedCategory: "travel",
  },
  {
    match: ["country"],
    zh: "國家／地區",
    en: "Country / Territory",
    suggestedCategory: "travel",
  },
  {
    match: ["highway", "road", "street", "primary", "secondary", "tertiary", "pedestrian", "footway"],
    zh: "街道地址",
    en: "Street & Address",
    suggestedCategory: "personal",
  },
];

const KEY_FALLBACKS: Readonly<Record<string, NormalizedLocationCategory>> = {
  shop: {
    label: { "zh-TW": "商店零售", en: "Shop & Retail" },
    suggestedCategory: "personal",
  },
  amenity: {
    label: { "zh-TW": "生活設施", en: "Amenity" },
    suggestedCategory: "personal",
  },
  tourism: {
    label: { "zh-TW": "地標景點", en: "Landmark" },
    suggestedCategory: "landmark",
  },
  leisure: {
    label: { "zh-TW": "公園休閒", en: "Leisure & Park" },
    suggestedCategory: "travel",
  },
  building: {
    label: { "zh-TW": "建築物", en: "Building" },
    suggestedCategory: "personal",
  },
  office: {
    label: { "zh-TW": "商辦機構", en: "Office" },
    suggestedCategory: "tech_hub",
  },
  railway: {
    label: { "zh-TW": "交通站點", en: "Transit Station" },
    suggestedCategory: "travel",
  },
  public_transport: {
    label: { "zh-TW": "交通站點", en: "Transit Hub" },
    suggestedCategory: "travel",
  },
  aeroway: {
    label: { "zh-TW": "航空設施", en: "Airport" },
    suggestedCategory: "travel",
  },
  healthcare: {
    label: { "zh-TW": "醫療機構", en: "Medical" },
    suggestedCategory: "personal",
  },
  highway: {
    label: { "zh-TW": "街道地址", en: "Street" },
    suggestedCategory: "personal",
  },
  place: {
    label: { "zh-TW": "行政區域", en: "Area" },
    suggestedCategory: "travel",
  },
  boundary: {
    label: { "zh-TW": "行政區域", en: "Administrative Area" },
    suggestedCategory: "travel",
  },
};

const POI_OSM_KEYS = new Set<string>([
  "shop",
  "amenity",
  "tourism",
  "leisure",
  "building",
  "office",
  "craft",
  "healthcare",
  "railway",
  "public_transport",
  "aeroway",
  "historic",
  "man_made",
  "sport",
  "club",
]);

const DISTRICT_OSM_VALUES = new Set<string>([
  "suburb",
  "district",
  "borough",
  "quarter",
  "neighbourhood",
  "neighborhood",
  "locality",
  "village",
  "hamlet",
  "city_district",
  "township",
]);

const CITY_OSM_VALUES = new Set<string>([
  "city",
  "town",
  "municipality",
  "county",
  "state",
  "province",
  "region",
  "prefecture",
  "metropolis",
  "administrative",
]);

/**
 * Classifies OSM / MapLibre vector attributes into a friendly bilingual category
 * badge and suggested Orbis PlaceCategory for 1-tap saving.
 */
export function normalizeLocationCategory(
  osmKey?: string,
  osmValue?: string,
  rawClass?: string,
): NormalizedLocationCategory {
  const candidates = [osmValue, rawClass, osmKey]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase());

  for (const candidate of candidates) {
    for (const rule of VALUE_RULES) {
      if (rule.match.includes(candidate)) {
        return {
          label: { "zh-TW": rule.zh, en: rule.en },
          suggestedCategory: rule.suggestedCategory,
        };
      }
    }
  }

  const normalizedKey = osmKey?.trim().toLowerCase() ?? "";
  if (normalizedKey && KEY_FALLBACKS[normalizedKey]) {
    return KEY_FALLBACKS[normalizedKey]!;
  }

  const normalizedClass = rawClass?.trim().toLowerCase() ?? "";
  if (normalizedClass && KEY_FALLBACKS[normalizedClass]) {
    return KEY_FALLBACKS[normalizedClass]!;
  }

  return {
    label: { "zh-TW": "建築物／地點", en: "Building / Place" },
    suggestedCategory: "landmark",
  };
}

/**
 * Classifies a geocoding hit into a semantic feature scale for Adaptive FlyTo
 * (`poi` / `address` -> zoom 16.5 pitch 45, `district` -> zoom 13.5, `city`/`country` -> bbox fit).
 */
export function classifyGeocodingFeatureType(params: {
  readonly osmKey?: string;
  readonly osmValue?: string;
  readonly photonType?: string;
  readonly hasHouseNumber?: boolean;
  readonly hasStreet?: boolean;
  readonly bbox?: readonly [number, number, number, number];
}): GeocodingFeatureType {
  const key = params.osmKey?.trim().toLowerCase() ?? "";
  const value = params.osmValue?.trim().toLowerCase() ?? "";
  const photonType = params.photonType?.trim().toLowerCase() ?? "";

  if (value === "country" || photonType === "country") {
    return "country";
  }

  if (POI_OSM_KEYS.has(key)) {
    return "poi";
  }

  if (params.hasHouseNumber || photonType === "house") {
    return "address";
  }

  if (DISTRICT_OSM_VALUES.has(value) || photonType === "district") {
    return "district";
  }

  if (
    CITY_OSM_VALUES.has(value) ||
    photonType === "city" ||
    photonType === "state" ||
    photonType === "county"
  ) {
    // Distinguish country-sized administrative boundaries from cities if bbox is huge
    if (params.bbox) {
      const lngSpan = Math.abs(params.bbox[2] - params.bbox[0]);
      const latSpan = Math.abs(params.bbox[3] - params.bbox[1]);
      if (lngSpan > 8 || latSpan > 8) {
        return "country";
      }
    }
    return "city";
  }

  if (params.hasStreet || key === "highway" || photonType === "street") {
    return "address";
  }

  // Fallback: if bbox is tiny (< 0.02 deg ~ 2 km) treat as POI; if medium (< 0.25 deg) treat as district
  if (params.bbox) {
    const span = Math.max(
      Math.abs(params.bbox[2] - params.bbox[0]),
      Math.abs(params.bbox[3] - params.bbox[1]),
    );
    if (span <= 0.02) {
      return "poi";
    }
    if (span <= 0.25) {
      return "district";
    }
    if (span <= 5) {
      return "city";
    }
    return "country";
  }

  return "poi";
}
