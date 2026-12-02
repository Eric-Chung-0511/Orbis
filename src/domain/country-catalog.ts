import type { CountryCode } from "./place-schema.ts";
import type { CountryCatalogEntry, LocaleCode } from "./types.ts";

/**
 * Comprehensive global ISO 3166-1 alpha-2 country & territory catalog with
 * Traditional Chinese and English display names for global place tagging.
 */
export const WORLD_COUNTRY_CATALOG: readonly CountryCatalogEntry[] = [
  // Asia
  { code: "TW", nameEn: "Taiwan", nameZhTw: "台灣", region: "asia" },
  { code: "JP", nameEn: "Japan", nameZhTw: "日本", region: "asia" },
  { code: "KR", nameEn: "South Korea", nameZhTw: "韓國", region: "asia" },
  { code: "CN", nameEn: "China", nameZhTw: "中國", region: "asia" },
  { code: "SG", nameEn: "Singapore", nameZhTw: "新加坡", region: "asia" },
  { code: "HK", nameEn: "Hong Kong", nameZhTw: "香港", region: "asia" },
  { code: "MO", nameEn: "Macao", nameZhTw: "澳門", region: "asia" },
  { code: "TH", nameEn: "Thailand", nameZhTw: "泰國", region: "asia" },
  { code: "VN", nameEn: "Vietnam", nameZhTw: "越南", region: "asia" },
  { code: "MY", nameEn: "Malaysia", nameZhTw: "馬來西亞", region: "asia" },
  { code: "ID", nameEn: "Indonesia", nameZhTw: "印尼", region: "asia" },
  { code: "PH", nameEn: "Philippines", nameZhTw: "菲律賓", region: "asia" },
  { code: "IN", nameEn: "India", nameZhTw: "印度", region: "asia" },
  { code: "KH", nameEn: "Cambodia", nameZhTw: "柬埔寨", region: "asia" },
  { code: "LA", nameEn: "Laos", nameZhTw: "寮國", region: "asia" },
  { code: "MM", nameEn: "Myanmar", nameZhTw: "緬甸", region: "asia" },
  { code: "NP", nameEn: "Nepal", nameZhTw: "尼泊爾", region: "asia" },
  { code: "LK", nameEn: "Sri Lanka", nameZhTw: "斯里蘭卡", region: "asia" },
  { code: "MV", nameEn: "Maldives", nameZhTw: "馬爾地夫", region: "asia" },
  { code: "MN", nameEn: "Mongolia", nameZhTw: "蒙古", region: "asia" },
  { code: "KZ", nameEn: "Kazakhstan", nameZhTw: "哈薩克", region: "asia" },
  { code: "UZ", nameEn: "Uzbekistan", nameZhTw: "烏茲別克", region: "asia" },
  { code: "AE", nameEn: "United Arab Emirates", nameZhTw: "阿拉伯聯合大公國", region: "asia" },
  { code: "QA", nameEn: "Qatar", nameZhTw: "卡達", region: "asia" },
  { code: "SA", nameEn: "Saudi Arabia", nameZhTw: "沙烏地阿拉伯", region: "asia" },
  { code: "IL", nameEn: "Israel", nameZhTw: "以色列", region: "asia" },
  { code: "JO", nameEn: "Jordan", nameZhTw: "約旦", region: "asia" },
  { code: "TR", nameEn: "Turkey", nameZhTw: "土耳其", region: "asia" },
  { code: "GE", nameEn: "Georgia", nameZhTw: "喬治亞", region: "asia" },
  { code: "AM", nameEn: "Armenia", nameZhTw: "亞美尼亞", region: "asia" },
  { code: "BH", nameEn: "Bahrain", nameZhTw: "巴林", region: "asia" },
  { code: "OM", nameEn: "Oman", nameZhTw: "阿曼", region: "asia" },
  { code: "KW", nameEn: "Kuwait", nameZhTw: "科威特", region: "asia" },
  { code: "BD", nameEn: "Bangladesh", nameZhTw: "孟加拉", region: "asia" },
  { code: "PK", nameEn: "Pakistan", nameZhTw: "巴基斯坦", region: "asia" },
  { code: "BT", nameEn: "Bhutan", nameZhTw: "不丹", region: "asia" },
  { code: "BN", nameEn: "Brunei", nameZhTw: "汶萊", region: "asia" },

  // Europe
  { code: "GB", nameEn: "United Kingdom", nameZhTw: "英國", region: "europe" },
  { code: "FR", nameEn: "France", nameZhTw: "法國", region: "europe" },
  { code: "DE", nameEn: "Germany", nameZhTw: "德國", region: "europe" },
  { code: "IT", nameEn: "Italy", nameZhTw: "義大利", region: "europe" },
  { code: "CH", nameEn: "Switzerland", nameZhTw: "瑞士", region: "europe" },
  { code: "ES", nameEn: "Spain", nameZhTw: "西班牙", region: "europe" },
  { code: "NL", nameEn: "Netherlands", nameZhTw: "荷蘭", region: "europe" },
  { code: "BE", nameEn: "Belgium", nameZhTw: "比利時", region: "europe" },
  { code: "AT", nameEn: "Austria", nameZhTw: "奧地利", region: "europe" },
  { code: "PT", nameEn: "Portugal", nameZhTw: "葡萄牙", region: "europe" },
  { code: "IE", nameEn: "Ireland", nameZhTw: "愛爾蘭", region: "europe" },
  { code: "SE", nameEn: "Sweden", nameZhTw: "瑞典", region: "europe" },
  { code: "NO", nameEn: "Norway", nameZhTw: "挪威", region: "europe" },
  { code: "DK", nameEn: "Denmark", nameZhTw: "丹麥", region: "europe" },
  { code: "FI", nameEn: "Finland", nameZhTw: "芬蘭", region: "europe" },
  { code: "IS", nameEn: "Iceland", nameZhTw: "冰島", region: "europe" },
  { code: "CZ", nameEn: "Czechia", nameZhTw: "捷克", region: "europe" },
  { code: "PL", nameEn: "Poland", nameZhTw: "波蘭", region: "europe" },
  { code: "HU", nameEn: "Hungary", nameZhTw: "匈牙利", region: "europe" },
  { code: "GR", nameEn: "Greece", nameZhTw: "希臘", region: "europe" },
  { code: "HR", nameEn: "Croatia", nameZhTw: "克羅埃西亞", region: "europe" },
  { code: "SI", nameEn: "Slovenia", nameZhTw: "斯洛維尼亞", region: "europe" },
  { code: "SK", nameEn: "Slovakia", nameZhTw: "斯洛伐克", region: "europe" },
  { code: "RO", nameEn: "Romania", nameZhTw: "羅馬尼亞", region: "europe" },
  { code: "BG", nameEn: "Bulgaria", nameZhTw: "保加利亞", region: "europe" },
  { code: "RS", nameEn: "Serbia", nameZhTw: "塞爾維亞", region: "europe" },
  { code: "EE", nameEn: "Estonia", nameZhTw: "愛沙尼亞", region: "europe" },
  { code: "LV", nameEn: "Latvia", nameZhTw: "拉脫維亞", region: "europe" },
  { code: "LT", nameEn: "Lithuania", nameZhTw: "立陶宛", region: "europe" },
  { code: "LU", nameEn: "Luxembourg", nameZhTw: "盧森堡", region: "europe" },
  { code: "MC", nameEn: "Monaco", nameZhTw: "摩納哥", region: "europe" },
  { code: "MT", nameEn: "Malta", nameZhTw: "馬爾他", region: "europe" },
  { code: "CY", nameEn: "Cyprus", nameZhTw: "賽普勒斯", region: "europe" },
  { code: "UA", nameEn: "Ukraine", nameZhTw: "烏克蘭", region: "europe" },
  { code: "RU", nameEn: "Russia", nameZhTw: "俄羅斯", region: "europe" },
  { code: "LI", nameEn: "Liechtenstein", nameZhTw: "列支敦斯登", region: "europe" },
  { code: "AD", nameEn: "Andorra", nameZhTw: "安道爾", region: "europe" },
  { code: "VA", nameEn: "Vatican City", nameZhTw: "梵蒂岡", region: "europe" },

  // Americas
  { code: "US", nameEn: "United States", nameZhTw: "美國", region: "americas" },
  { code: "CA", nameEn: "Canada", nameZhTw: "加拿大", region: "americas" },
  { code: "MX", nameEn: "Mexico", nameZhTw: "墨西哥", region: "americas" },
  { code: "BR", nameEn: "Brazil", nameZhTw: "巴西", region: "americas" },
  { code: "AR", nameEn: "Argentina", nameZhTw: "阿根廷", region: "americas" },
  { code: "CL", nameEn: "Chile", nameZhTw: "智利", region: "americas" },
  { code: "PE", nameEn: "Peru", nameZhTw: "秘魯", region: "americas" },
  { code: "CO", nameEn: "Colombia", nameZhTw: "哥倫比亞", region: "americas" },
  { code: "EC", nameEn: "Ecuador", nameZhTw: "厄瓜多", region: "americas" },
  { code: "BO", nameEn: "Bolivia", nameZhTw: "玻利維亞", region: "americas" },
  { code: "UY", nameEn: "Uruguay", nameZhTw: "烏拉圭", region: "americas" },
  { code: "CR", nameEn: "Costa Rica", nameZhTw: "哥斯大黎加", region: "americas" },
  { code: "PA", nameEn: "Panama", nameZhTw: "巴拿馬", region: "americas" },
  { code: "CU", nameEn: "Cuba", nameZhTw: "古巴", region: "americas" },
  { code: "JM", nameEn: "Jamaica", nameZhTw: "牙買加", region: "americas" },
  { code: "DO", nameEn: "Dominican Republic", nameZhTw: "多明尼加", region: "americas" },
  { code: "GT", nameEn: "Guatemala", nameZhTw: "瓜地馬拉", region: "americas" },

  // Oceania
  { code: "AU", nameEn: "Australia", nameZhTw: "澳洲", region: "oceania" },
  { code: "NZ", nameEn: "New Zealand", nameZhTw: "紐西蘭", region: "oceania" },
  { code: "FJ", nameEn: "Fiji", nameZhTw: "斐濟", region: "oceania" },
  { code: "PG", nameEn: "Papua New Guinea", nameZhTw: "巴布亞紐幾內亞", region: "oceania" },
  { code: "PF", nameEn: "French Polynesia", nameZhTw: "法屬玻里尼西亞", region: "oceania" },
  { code: "GU", nameEn: "Guam", nameZhTw: "關島", region: "oceania" },
  { code: "PW", nameEn: "Palau", nameZhTw: "帛琉", region: "oceania" },

  // Africa
  { code: "EG", nameEn: "Egypt", nameZhTw: "埃及" },
  { code: "MA", nameEn: "Morocco", nameZhTw: "摩洛哥" },
  { code: "ZA", nameEn: "South Africa", nameZhTw: "南非" },
  { code: "KE", nameEn: "Kenya", nameZhTw: "肯亞" },
  { code: "TZ", nameEn: "Tanzania", nameZhTw: "坦尚尼亞" },
  { code: "NA", nameEn: "Namibia", nameZhTw: "納米比亞" },
  { code: "BW", nameEn: "Botswana", nameZhTw: "波札那" },
  { code: "ET", nameEn: "Ethiopia", nameZhTw: "衣索比亞" },
  { code: "NG", nameEn: "Nigeria", nameZhTw: "奈及利亞" },
  { code: "GH", nameEn: "Ghana", nameZhTw: "迦納" },
  { code: "TN", nameEn: "Tunisia", nameZhTw: "突尼西亞" },
  { code: "MU", nameEn: "Mauritius", nameZhTw: "模里西斯" },
  { code: "SC", nameEn: "Seychelles", nameZhTw: "塞席爾" },
  { code: "MG", nameEn: "Madagascar", nameZhTw: "馬達加斯加" },
  { code: "RW", nameEn: "Rwanda", nameZhTw: "盧安達" },
];

const COUNTRY_CATALOG_BY_CODE: ReadonlyMap<string, CountryCatalogEntry> =
  new Map(WORLD_COUNTRY_CATALOG.map((entry) => [entry.code, entry]));

const ISO_ALPHA2_PATTERN = /^[A-Z]{2}$/;
const displayNamesCache = new Map<LocaleCode, Intl.DisplayNames | null>();

function getRegionDisplayNames(locale: LocaleCode): Intl.DisplayNames | null {
  if (displayNamesCache.has(locale)) {
    return displayNamesCache.get(locale) ?? null;
  }
  try {
    const intlLocale = locale === "zh-TW" ? "zh-Hant-TW" : "en";
    const instance = new Intl.DisplayNames([intlLocale], { type: "region" });
    displayNamesCache.set(locale, instance);
    return instance;
  } catch {
    displayNamesCache.set(locale, null);
    return null;
  }
}

/**
 * Resolves a full localized country name (Traditional Chinese or English) from
 * an ISO 3166-1 alpha-2 country code using the curated catalog and standard
 * `Intl.DisplayNames`, ensuring bare two-letter codes like `SD` or `US` are
 * never returned when a full name exists.
 */
export function resolveFullCountryName(
  countryCode: string,
  locale: LocaleCode,
  fallbackDisplayName?: string,
): string | null {
  const normalizedCode = countryCode.trim().toUpperCase();
  if (ISO_ALPHA2_PATTERN.test(normalizedCode)) {
    const catalogEntry = COUNTRY_CATALOG_BY_CODE.get(normalizedCode);
    if (catalogEntry) {
      return locale === "zh-TW" ? catalogEntry.nameZhTw : catalogEntry.nameEn;
    }

    const regionNames = getRegionDisplayNames(locale);
    if (regionNames) {
      try {
        const resolved = regionNames.of(normalizedCode)?.trim();
        if (
          resolved &&
          resolved.length > 0 &&
          !ISO_ALPHA2_PATTERN.test(resolved.toUpperCase())
        ) {
          return resolved;
        }
      } catch {
        // Ignore unsupported region code and continue to fallback
      }
    }
  }

  const trimmedFallback = fallbackDisplayName?.trim() ?? "";
  if (
    trimmedFallback.length > 0 &&
    !ISO_ALPHA2_PATTERN.test(trimmedFallback.toUpperCase())
  ) {
    return trimmedFallback;
  }

  return null;
}

const COUNTRY_NAME_ALIASES: ReadonlyArray<{
  readonly code: CountryCode;
  readonly tokens: readonly string[];
}> = [
  {
    code: "TW",
    tokens: [
      "臺灣",
      "台灣",
      "中華民國",
      "taiwan",
      "republic of china",
      "臺北市",
      "台北市",
      "新北市",
      "桃園市",
      "臺中市",
      "台中市",
      "臺南市",
      "台南市",
      "高雄市",
      "新竹市",
      "新竹縣",
      "基隆市",
      "嘉義市",
      "taipei",
      "kaohsiung",
      "taichung",
      "tainan",
      "hsinchu",
    ],
  },
  {
    code: "JP",
    tokens: ["日本", "japan", "tokyo", "osaka", "kyoto", "東京都", "大阪府", "京都府"],
  },
  {
    code: "US",
    tokens: ["美國", "美国", "united states", "u.s.a.", "usa"],
  },
  {
    code: "KR",
    tokens: ["韓國", "南韓", "韩国", "south korea", "republic of korea", "seoul"],
  },
  {
    code: "HK",
    tokens: ["香港", "hong kong"],
  },
  {
    code: "SG",
    tokens: ["新加坡", "singapore"],
  },
  {
    code: "GB",
    tokens: ["英國", "英国", "united kingdom", "great britain", "england", "london"],
  },
  {
    code: "BR",
    tokens: ["巴西", "brazil", "brasil"],
  },
  {
    code: "FR",
    tokens: ["法國", "法国", "france", "paris"],
  },
  {
    code: "DE",
    tokens: ["德國", "德国", "germany", "deutschland", "berlin"],
  },
  {
    code: "AU",
    tokens: ["澳洲", "澳大利亞", "australia", "sydney", "melbourne"],
  },
  {
    code: "CA",
    tokens: ["加拿大", "canada", "toronto", "vancouver"],
  },
  {
    code: "TH",
    tokens: ["泰國", "泰国", "thailand", "bangkok"],
  },
  {
    code: "MY",
    tokens: ["馬來西亞", "马来西亚", "malaysia", "kuala lumpur"],
  },
  {
    code: "VN",
    tokens: ["越南", "vietnam", "viet nam"],
  },
  {
    code: "CN",
    tokens: ["中國", "中国", "china", "people's republic of china"],
  },
];

const COORDINATE_COUNTRY_BOXES: ReadonlyArray<{
  readonly code: CountryCode;
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}> = [
  // Taiwan (main island + Penghu + Kinmen + Matsu)
  { code: "TW", west: 118.2, south: 21.8, east: 122.2, north: 26.4 },
  // Hong Kong
  { code: "HK", west: 113.8, south: 22.15, east: 114.45, north: 22.58 },
  // Singapore
  { code: "SG", west: 103.6, south: 1.15, east: 104.1, north: 1.48 },
  // South Korea
  { code: "KR", west: 125.0, south: 33.0, east: 130.0, north: 38.65 },
  // Japan
  { code: "JP", west: 128.0, south: 30.0, east: 146.0, north: 45.6 },
  // United Kingdom
  { code: "GB", west: -8.6, south: 49.8, east: 1.8, north: 60.9 },
  // Germany
  { code: "DE", west: 5.8, south: 47.2, east: 15.1, north: 55.1 },
  // France (Metropolitan)
  { code: "FR", west: -5.2, south: 41.3, east: 9.6, north: 51.1 },
  // Brazil
  { code: "BR", west: -73.99, south: -33.75, east: -34.79, north: 5.27 },
  // Continental US
  { code: "US", west: -125.0, south: 24.4, east: -66.9, north: 49.4 },
];

/**
 * Resolves a canonical ISO 3166-1 alpha-2 country code from structured geocoding
 * metadata with multi-tier fallback:
 *   1. Explicit ISO-2 `countryCode` (when valid)
 *   2. Normalized address / country text matching (handling variants like 臺灣/台灣/Taiwan -> TW)
 *   3. Curated catalog name match across all catalogued nations
 *   4. Coarse geographic bounding-box fallback for offline coordinate taps
 */
export function resolveCountryCodeFromLocation(params: {
  readonly countryCode?: string | null;
  readonly address?: string | null;
  readonly countryName?: string | null;
  readonly coordinates?: readonly [number, number] | null;
}): CountryCode | null {
  const rawCode = params.countryCode?.trim().toUpperCase() ?? "";
  if (ISO_ALPHA2_PATTERN.test(rawCode)) {
    return rawCode;
  }

  const combinedText = [params.countryName ?? "", params.address ?? ""]
    .join(" ")
    .trim();

  if (combinedText.length > 0) {
    const lowerText = combinedText.toLowerCase();

    for (const entry of COUNTRY_NAME_ALIASES) {
      for (const token of entry.tokens) {
        const lowerToken = token.toLowerCase();
        if (/^[a-z.\s]+$/.test(lowerToken)) {
          const escaped = lowerToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (new RegExp(`\\b${escaped}\\b`, "i").test(lowerText)) {
            return entry.code;
          }
        } else if (combinedText.includes(token)) {
          return entry.code;
        }
      }
    }

    for (const entry of WORLD_COUNTRY_CATALOG) {
      if (
        combinedText.includes(entry.nameZhTw) ||
        lowerText.includes(entry.nameEn.toLowerCase())
      ) {
        return entry.code;
      }
    }
  }

  const coords = params.coordinates;
  if (
    coords &&
    coords.length >= 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1])
  ) {
    const [lng, lat] = coords;
    for (const box of COORDINATE_COUNTRY_BOXES) {
      if (
        lng >= box.west &&
        lng <= box.east &&
        lat >= box.south &&
        lat <= box.north
      ) {
        return box.code;
      }
    }
  }

  return null;
}
