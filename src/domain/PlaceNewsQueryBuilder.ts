export interface PlaceNewsQueryPlan {
  readonly originalName: string;
  readonly coreQuery: string;
  readonly strippedSuffix: string | null;
}

const GENERIC_PLACE_NAMES = new Set<string>([
  "建築物",
  "建筑物",
  "未命名地點",
  "未命名地点",
  "選取位置",
  "选取位置",
  "地點",
  "地点",
  "住宅",
  "大樓",
  "大廈",
  "公寓",
  "街道",
  "道路",
  "巷弄",
  "building",
  "unnamed",
  "unnamed place",
  "selected location",
  "location",
  "place",
  "house",
  "apartments",
  "residential",
  "street",
  "road",
  "park",
]);

/**
 * Pure street/house address patterns that should skip landmark news lookup
 * and fall straight through to regional/country headlines.
 */
const CJK_ADDRESS_PATTERN =
  /^.{0,18}(?:市|縣|區|鄉|鎮)?[^，,\s]{1,12}(?:路|街|大道|巷|弄)(?:[一二三四五六七八九十\d]+段)?[\s\d之\-]*[號号]?$/;

const LATIN_ADDRESS_PATTERN =
  /^\d+[A-Za-z]?(?:-\d+)?\s+[A-Za-z0-9.\s'-]+(?:st|street|rd|road|ave|avenue|blvd|boulevard|ln|lane|dr|drive|way|ct|court|pl|place|sec|section)\.?$/i;

const COORDINATE_PATTERN = /^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/;
const PURE_NUMBER_OR_PUNCT_PATTERN = /^[\d\s\-.,#/號号樓楼F]+$/i;

/**
 * Ordered longest-first so compound suffixes (e.g. "集團大樓" vs "大樓") match
 * cleanly without stripping core entity words like "集團".
 */
const CJK_FACILITY_SUFFIXES = [
  "總部辦公大樓",
  "企業辦公大樓",
  "商業辦公大樓",
  "商辦大樓",
  "辦公大樓",
  "商業大樓",
  "企業大樓",
  "科技大樓",
  "金融大樓",
  "營運總部",
  "企業總部",
  "研發大樓",
  "研發中心",
  "商業大廈",
  "辦公大廈",
  "旗艦門市",
  "旗艦店",
  "大樓",
  "大廈",
  "總部",
  "園區",
  "分店",
  "門市",
  "分行",
] as const;

const LATIN_FACILITY_SUFFIXES = [
  "office building",
  "headquarters",
  "building",
  "tower",
  "campus",
  "branch",
  "office",
  "hq",
] as const;

function stripFacilitySuffix(name: string): {
  readonly coreQuery: string;
  readonly strippedSuffix: string | null;
} {
  for (const suffix of CJK_FACILITY_SUFFIXES) {
    if (name.endsWith(suffix)) {
      const candidate = name.slice(0, name.length - suffix.length).trim();
      if (candidate.length >= 2) {
        return { coreQuery: candidate, strippedSuffix: suffix };
      }
    }
  }

  const lower = name.toLowerCase();
  for (const suffix of LATIN_FACILITY_SUFFIXES) {
    const token = ` ${suffix}`;
    if (lower.endsWith(token)) {
      const candidate = name.slice(0, name.length - token.length).trim();
      if (candidate.length >= 2) {
        return { coreQuery: candidate, strippedSuffix: suffix };
      }
    }
  }

  return { coreQuery: name, strippedSuffix: null };
}

/**
 * Layer 3 Specialized Domain Tool (zero framework dependencies):
 * Validates whether a selected place/landmark title represents a meaningful
 * named entity for news lookup (rejecting bare street addresses, coordinates,
 * numbers, and generic words) and normalizes architectural/facility suffixes
 * (e.g., "中鼎集團大樓" -> "中鼎集團") while keeping suffix-free landmarks
 * (e.g., "大葉高島屋", "台北 101") intact.
 */
export class PlaceNewsQueryBuilder {
  public build(rawPlaceName?: string | null): PlaceNewsQueryPlan | null {
    if (typeof rawPlaceName !== "string") {
      return null;
    }

    const cleaned = rawPlaceName
      .trim()
      .replace(/\s+/g, " ")
      .replace(/[「」『』"'()（）]/g, "")
      .trim();

    if (cleaned.length < 2) {
      return null;
    }

    if (GENERIC_PLACE_NAMES.has(cleaned.toLowerCase())) {
      return null;
    }

    if (
      COORDINATE_PATTERN.test(cleaned) ||
      PURE_NUMBER_OR_PUNCT_PATTERN.test(cleaned)
    ) {
      return null;
    }

    // Reject pure street addresses such as "中山北路六段 89 號" or "123 Main St"
    if (
      CJK_ADDRESS_PATTERN.test(cleaned) ||
      LATIN_ADDRESS_PATTERN.test(cleaned)
    ) {
      return null;
    }

    // Also reject strings with house numbers combined with road tokens (e.g., "忠誠路二段 55號")
    if (/(?:路|街|大道|巷|弄).*\d+\s*[號号]/.test(cleaned)) {
      return null;
    }

    const { coreQuery, strippedSuffix } = stripFacilitySuffix(cleaned);
    if (
      coreQuery.length < 2 ||
      GENERIC_PLACE_NAMES.has(coreQuery.toLowerCase())
    ) {
      return null;
    }

    return {
      originalName: cleaned,
      coreQuery,
      strippedSuffix,
    };
  }
}
