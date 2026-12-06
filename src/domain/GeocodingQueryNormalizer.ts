import type { Coordinates } from "./place-schema.ts";

export interface GeocodingQueryPlan {
  readonly originalQuery: string;
  readonly candidateQueries: readonly string[];
  readonly targetCountryCode?: string;
  readonly targetBiasCenter?: Coordinates;
}

interface DestinationAlias {
  readonly alias: string;
  readonly english: string;
  readonly countryCode: string;
  readonly countryEnglish: string;
  readonly center: Coordinates;
  readonly isCountry: boolean;
}

const DESTINATION_ALIASES: readonly DestinationAlias[] = [
  // ---- Countries (Traditional / Simplified Chinese) ----
  { alias: "大韓民國", english: "South Korea", countryCode: "KR", countryEnglish: "South Korea", center: [127.7669, 35.9078], isCountry: true },
  { alias: "大韩民国", english: "South Korea", countryCode: "KR", countryEnglish: "South Korea", center: [127.7669, 35.9078], isCountry: true },
  { alias: "韓國", english: "South Korea", countryCode: "KR", countryEnglish: "South Korea", center: [127.7669, 35.9078], isCountry: true },
  { alias: "南韓", english: "South Korea", countryCode: "KR", countryEnglish: "South Korea", center: [127.7669, 35.9078], isCountry: true },
  { alias: "韩国", english: "South Korea", countryCode: "KR", countryEnglish: "South Korea", center: [127.7669, 35.9078], isCountry: true },
  { alias: "日本", english: "Japan", countryCode: "JP", countryEnglish: "Japan", center: [138.2529, 36.2048], isCountry: true },
  { alias: "台灣", english: "Taiwan", countryCode: "TW", countryEnglish: "Taiwan", center: [120.9605, 23.6978], isCountry: true },
  { alias: "臺灣", english: "Taiwan", countryCode: "TW", countryEnglish: "Taiwan", center: [120.9605, 23.6978], isCountry: true },
  { alias: "台湾", english: "Taiwan", countryCode: "TW", countryEnglish: "Taiwan", center: [120.9605, 23.6978], isCountry: true },
  { alias: "澳大利亞", english: "Australia", countryCode: "AU", countryEnglish: "Australia", center: [133.7751, -25.2744], isCountry: true },
  { alias: "澳大利亚", english: "Australia", countryCode: "AU", countryEnglish: "Australia", center: [133.7751, -25.2744], isCountry: true },
  { alias: "澳洲", english: "Australia", countryCode: "AU", countryEnglish: "Australia", center: [133.7751, -25.2744], isCountry: true },
  { alias: "紐西蘭", english: "New Zealand", countryCode: "NZ", countryEnglish: "New Zealand", center: [174.886, -40.9006], isCountry: true },
  { alias: "新西兰", english: "New Zealand", countryCode: "NZ", countryEnglish: "New Zealand", center: [174.886, -40.9006], isCountry: true },
  { alias: "美國", english: "United States", countryCode: "US", countryEnglish: "United States", center: [-98.5795, 39.8283], isCountry: true },
  { alias: "美国", english: "United States", countryCode: "US", countryEnglish: "United States", center: [-98.5795, 39.8283], isCountry: true },
  { alias: "英國", english: "United Kingdom", countryCode: "GB", countryEnglish: "United Kingdom", center: [-3.436, 55.3781], isCountry: true },
  { alias: "英国", english: "United Kingdom", countryCode: "GB", countryEnglish: "United Kingdom", center: [-3.436, 55.3781], isCountry: true },
  { alias: "法國", english: "France", countryCode: "FR", countryEnglish: "France", center: [2.2137, 46.2276], isCountry: true },
  { alias: "法国", english: "France", countryCode: "FR", countryEnglish: "France", center: [2.2137, 46.2276], isCountry: true },
  { alias: "德國", english: "Germany", countryCode: "DE", countryEnglish: "Germany", center: [10.4515, 51.1657], isCountry: true },
  { alias: "德国", english: "Germany", countryCode: "DE", countryEnglish: "Germany", center: [10.4515, 51.1657], isCountry: true },
  { alias: "義大利", english: "Italy", countryCode: "IT", countryEnglish: "Italy", center: [12.5674, 41.8719], isCountry: true },
  { alias: "意大利", english: "Italy", countryCode: "IT", countryEnglish: "Italy", center: [12.5674, 41.8719], isCountry: true },
  { alias: "西班牙", english: "Spain", countryCode: "ES", countryEnglish: "Spain", center: [-3.7492, 40.4637], isCountry: true },
  { alias: "瑞士", english: "Switzerland", countryCode: "CH", countryEnglish: "Switzerland", center: [8.2275, 46.8182], isCountry: true },
  { alias: "荷蘭", english: "Netherlands", countryCode: "NL", countryEnglish: "Netherlands", center: [5.2913, 52.1326], isCountry: true },
  { alias: "荷兰", english: "Netherlands", countryCode: "NL", countryEnglish: "Netherlands", center: [5.2913, 52.1326], isCountry: true },
  { alias: "奧地利", english: "Austria", countryCode: "AT", countryEnglish: "Austria", center: [14.5501, 47.5162], isCountry: true },
  { alias: "加拿大", english: "Canada", countryCode: "CA", countryEnglish: "Canada", center: [-106.3468, 56.1304], isCountry: true },
  { alias: "泰國", english: "Thailand", countryCode: "TH", countryEnglish: "Thailand", center: [100.9925, 15.87], isCountry: true },
  { alias: "泰国", english: "Thailand", countryCode: "TH", countryEnglish: "Thailand", center: [100.9925, 15.87], isCountry: true },
  { alias: "新加坡", english: "Singapore", countryCode: "SG", countryEnglish: "Singapore", center: [103.8198, 1.3521], isCountry: true },
  { alias: "香港", english: "Hong Kong", countryCode: "HK", countryEnglish: "Hong Kong", center: [114.1694, 22.3193], isCountry: true },
  { alias: "澳門", english: "Macau", countryCode: "MO", countryEnglish: "Macau", center: [113.5439, 22.1987], isCountry: true },
  { alias: "越南", english: "Vietnam", countryCode: "VN", countryEnglish: "Vietnam", center: [108.2772, 14.0583], isCountry: true },
  { alias: "馬來西亞", english: "Malaysia", countryCode: "MY", countryEnglish: "Malaysia", center: [101.9758, 4.2105], isCountry: true },
  { alias: "印尼", english: "Indonesia", countryCode: "ID", countryEnglish: "Indonesia", center: [113.9213, -0.7893], isCountry: true },

  // ---- South Korea Cities & Districts ----
  { alias: "首爾特別市", english: "Seoul", countryCode: "KR", countryEnglish: "South Korea", center: [126.978, 37.5665], isCountry: false },
  { alias: "首爾", english: "Seoul", countryCode: "KR", countryEnglish: "South Korea", center: [126.978, 37.5665], isCountry: false },
  { alias: "首尔", english: "Seoul", countryCode: "KR", countryEnglish: "South Korea", center: [126.978, 37.5665], isCountry: false },
  { alias: "釜山", english: "Busan", countryCode: "KR", countryEnglish: "South Korea", center: [129.0756, 35.1796], isCountry: false },
  { alias: "濟州島", english: "Jeju Island", countryCode: "KR", countryEnglish: "South Korea", center: [126.5312, 33.4996], isCountry: false },
  { alias: "濟州", english: "Jeju", countryCode: "KR", countryEnglish: "South Korea", center: [126.5312, 33.4996], isCountry: false },
  { alias: "济州", english: "Jeju", countryCode: "KR", countryEnglish: "South Korea", center: [126.5312, 33.4996], isCountry: false },
  { alias: "仁川", english: "Incheon", countryCode: "KR", countryEnglish: "South Korea", center: [126.7052, 37.4563], isCountry: false },
  { alias: "大邱", english: "Daegu", countryCode: "KR", countryEnglish: "South Korea", center: [128.6014, 35.8714], isCountry: false },
  { alias: "明洞", english: "Myeongdong", countryCode: "KR", countryEnglish: "South Korea", center: [126.9849, 37.5636], isCountry: false },
  { alias: "弘大", english: "Hongdae", countryCode: "KR", countryEnglish: "South Korea", center: [126.9245, 37.5563], isCountry: false },
  { alias: "江南", english: "Gangnam", countryCode: "KR", countryEnglish: "South Korea", center: [127.0276, 37.4979], isCountry: false },
  { alias: "東大門", english: "Dongdaemun", countryCode: "KR", countryEnglish: "South Korea", center: [127.0095, 37.5714], isCountry: false },
  { alias: "聖水洞", english: "Seongsu-dong", countryCode: "KR", countryEnglish: "South Korea", center: [127.0557, 37.5446], isCountry: false },
  { alias: "梨泰院", english: "Itaewon", countryCode: "KR", countryEnglish: "South Korea", center: [126.9945, 37.5345], isCountry: false },

  // ---- Japan Cities & Popular Districts ----
  { alias: "東京都", english: "Tokyo", countryCode: "JP", countryEnglish: "Japan", center: [139.6917, 35.6895], isCountry: false },
  { alias: "東京", english: "Tokyo", countryCode: "JP", countryEnglish: "Japan", center: [139.6917, 35.6895], isCountry: false },
  { alias: "东京", english: "Tokyo", countryCode: "JP", countryEnglish: "Japan", center: [139.6917, 35.6895], isCountry: false },
  { alias: "大阪", english: "Osaka", countryCode: "JP", countryEnglish: "Japan", center: [135.5023, 34.6937], isCountry: false },
  { alias: "京都", english: "Kyoto", countryCode: "JP", countryEnglish: "Japan", center: [135.7681, 35.0116], isCountry: false },
  { alias: "北海道", english: "Hokkaido", countryCode: "JP", countryEnglish: "Japan", center: [141.3469, 43.0642], isCountry: false },
  { alias: "札幌", english: "Sapporo", countryCode: "JP", countryEnglish: "Japan", center: [141.3545, 43.0618], isCountry: false },
  { alias: "福岡", english: "Fukuoka", countryCode: "JP", countryEnglish: "Japan", center: [130.4017, 33.5904], isCountry: false },
  { alias: "福冈", english: "Fukuoka", countryCode: "JP", countryEnglish: "Japan", center: [130.4017, 33.5904], isCountry: false },
  { alias: "沖繩", english: "Okinawa", countryCode: "JP", countryEnglish: "Japan", center: [127.6809, 26.2124], isCountry: false },
  { alias: "冲绳", english: "Okinawa", countryCode: "JP", countryEnglish: "Japan", center: [127.6809, 26.2124], isCountry: false },
  { alias: "那霸", english: "Naha", countryCode: "JP", countryEnglish: "Japan", center: [127.6809, 26.2124], isCountry: false },
  { alias: "橫濱", english: "Yokohama", countryCode: "JP", countryEnglish: "Japan", center: [139.638, 35.4437], isCountry: false },
  { alias: "横滨", english: "Yokohama", countryCode: "JP", countryEnglish: "Japan", center: [139.638, 35.4437], isCountry: false },
  { alias: "名古屋", english: "Nagoya", countryCode: "JP", countryEnglish: "Japan", center: [136.9066, 35.1815], isCountry: false },
  { alias: "神戶", english: "Kobe", countryCode: "JP", countryEnglish: "Japan", center: [135.1955, 34.6901], isCountry: false },
  { alias: "奈良", english: "Nara", countryCode: "JP", countryEnglish: "Japan", center: [135.8048, 34.6851], isCountry: false },
  { alias: "廣島", english: "Hiroshima", countryCode: "JP", countryEnglish: "Japan", center: [132.4553, 34.3853], isCountry: false },
  { alias: "仙台", english: "Sendai", countryCode: "JP", countryEnglish: "Japan", center: [140.8694, 38.2682], isCountry: false },
  { alias: "輕井澤", english: "Karuizawa", countryCode: "JP", countryEnglish: "Japan", center: [138.6347, 36.3489], isCountry: false },
  { alias: "鎌倉", english: "Kamakura", countryCode: "JP", countryEnglish: "Japan", center: [139.5467, 35.3192], isCountry: false },
  { alias: "箱根", english: "Hakone", countryCode: "JP", countryEnglish: "Japan", center: [139.1069, 35.2324], isCountry: false },
  { alias: "新宿", english: "Shinjuku", countryCode: "JP", countryEnglish: "Japan", center: [139.7003, 35.6896], isCountry: false },
  { alias: "澀谷", english: "Shibuya", countryCode: "JP", countryEnglish: "Japan", center: [139.7016, 35.658], isCountry: false },
  { alias: "涩谷", english: "Shibuya", countryCode: "JP", countryEnglish: "Japan", center: [139.7016, 35.658], isCountry: false },
  { alias: "涉谷", english: "Shibuya", countryCode: "JP", countryEnglish: "Japan", center: [139.7016, 35.658], isCountry: false },
  { alias: "原宿", english: "Harajuku", countryCode: "JP", countryEnglish: "Japan", center: [139.7027, 35.6702], isCountry: false },
  { alias: "表參道", english: "Omotesando", countryCode: "JP", countryEnglish: "Japan", center: [139.7126, 35.6652], isCountry: false },
  { alias: "銀座", english: "Ginza", countryCode: "JP", countryEnglish: "Japan", center: [139.7666, 35.6717], isCountry: false },
  { alias: "银座", english: "Ginza", countryCode: "JP", countryEnglish: "Japan", center: [139.7666, 35.6717], isCountry: false },
  { alias: "秋葉原", english: "Akihabara", countryCode: "JP", countryEnglish: "Japan", center: [139.7731, 35.6984], isCountry: false },
  { alias: "淺草", english: "Asakusa", countryCode: "JP", countryEnglish: "Japan", center: [139.7966, 35.7148], isCountry: false },
  { alias: "上野", english: "Ueno", countryCode: "JP", countryEnglish: "Japan", center: [139.7774, 35.7141], isCountry: false },
  { alias: "池袋", english: "Ikebukuro", countryCode: "JP", countryEnglish: "Japan", center: [139.7109, 35.7295], isCountry: false },
  { alias: "六本木", english: "Roppongi", countryCode: "JP", countryEnglish: "Japan", center: [139.7314, 35.6628], isCountry: false },
  { alias: "心齋橋", english: "Shinsaibashi", countryCode: "JP", countryEnglish: "Japan", center: [135.5013, 34.6723], isCountry: false },
  { alias: "難波", english: "Namba", countryCode: "JP", countryEnglish: "Japan", center: [135.5011, 34.6659], isCountry: false },
  { alias: "梅田", english: "Umeda", countryCode: "JP", countryEnglish: "Japan", center: [135.4959, 34.7025], isCountry: false },

  // ---- Australia & New Zealand Cities ----
  { alias: "雪梨", english: "Sydney", countryCode: "AU", countryEnglish: "Australia", center: [151.2093, -33.8688], isCountry: false },
  { alias: "悉尼", english: "Sydney", countryCode: "AU", countryEnglish: "Australia", center: [151.2093, -33.8688], isCountry: false },
  { alias: "墨爾本", english: "Melbourne", countryCode: "AU", countryEnglish: "Australia", center: [144.9631, -37.8136], isCountry: false },
  { alias: "墨尔本", english: "Melbourne", countryCode: "AU", countryEnglish: "Australia", center: [144.9631, -37.8136], isCountry: false },
  { alias: "布里斯本", english: "Brisbane", countryCode: "AU", countryEnglish: "Australia", center: [153.0251, -27.4698], isCountry: false },
  { alias: "布里斯班", english: "Brisbane", countryCode: "AU", countryEnglish: "Australia", center: [153.0251, -27.4698], isCountry: false },
  { alias: "伯斯", english: "Perth", countryCode: "AU", countryEnglish: "Australia", center: [115.8605, -31.9505], isCountry: false },
  { alias: "黃金海岸", english: "Gold Coast", countryCode: "AU", countryEnglish: "Australia", center: [153.4, -28.0167], isCountry: false },
  { alias: "坎培拉", english: "Canberra", countryCode: "AU", countryEnglish: "Australia", center: [149.13, -35.2809], isCountry: false },
  { alias: "奧克蘭", english: "Auckland", countryCode: "NZ", countryEnglish: "New Zealand", center: [174.7633, -36.8485], isCountry: false },
  { alias: "皇后鎮", english: "Queenstown", countryCode: "NZ", countryEnglish: "New Zealand", center: [168.6626, -45.0312], isCountry: false },

  // ---- Europe / Americas / SE Asia Major Cities ----
  { alias: "巴黎", english: "Paris", countryCode: "FR", countryEnglish: "France", center: [2.3522, 48.8566], isCountry: false },
  { alias: "倫敦", english: "London", countryCode: "GB", countryEnglish: "United Kingdom", center: [-0.1276, 51.5072], isCountry: false },
  { alias: "伦敦", english: "London", countryCode: "GB", countryEnglish: "United Kingdom", center: [-0.1276, 51.5072], isCountry: false },
  { alias: "柏林", english: "Berlin", countryCode: "DE", countryEnglish: "Germany", center: [13.405, 52.52], isCountry: false },
  { alias: "慕尼黑", english: "Munich", countryCode: "DE", countryEnglish: "Germany", center: [11.582, 48.1351], isCountry: false },
  { alias: "法蘭克福", english: "Frankfurt", countryCode: "DE", countryEnglish: "Germany", center: [8.6821, 50.1109], isCountry: false },
  { alias: "羅馬", english: "Rome", countryCode: "IT", countryEnglish: "Italy", center: [12.4964, 41.9028], isCountry: false },
  { alias: "米蘭", english: "Milan", countryCode: "IT", countryEnglish: "Italy", center: [9.19, 45.4642], isCountry: false },
  { alias: "威尼斯", english: "Venice", countryCode: "IT", countryEnglish: "Italy", center: [12.3155, 45.4408], isCountry: false },
  { alias: "巴塞隆納", english: "Barcelona", countryCode: "ES", countryEnglish: "Spain", center: [2.1734, 41.3851], isCountry: false },
  { alias: "馬德里", english: "Madrid", countryCode: "ES", countryEnglish: "Spain", center: [-3.7038, 40.4168], isCountry: false },
  { alias: "阿姆斯特丹", english: "Amsterdam", countryCode: "NL", countryEnglish: "Netherlands", center: [4.9041, 52.3676], isCountry: false },
  { alias: "蘇黎世", english: "Zurich", countryCode: "CH", countryEnglish: "Switzerland", center: [8.5417, 47.3769], isCountry: false },
  { alias: "維也納", english: "Vienna", countryCode: "AT", countryEnglish: "Austria", center: [16.3738, 48.2082], isCountry: false },
  { alias: "紐約", english: "New York", countryCode: "US", countryEnglish: "United States", center: [-74.006, 40.7128], isCountry: false },
  { alias: "纽约", english: "New York", countryCode: "US", countryEnglish: "United States", center: [-74.006, 40.7128], isCountry: false },
  { alias: "洛杉磯", english: "Los Angeles", countryCode: "US", countryEnglish: "United States", center: [-118.2437, 34.0522], isCountry: false },
  { alias: "舊金山", english: "San Francisco", countryCode: "US", countryEnglish: "United States", center: [-122.4194, 37.7749], isCountry: false },
  { alias: "西雅圖", english: "Seattle", countryCode: "US", countryEnglish: "United States", center: [-122.3321, 47.6062], isCountry: false },
  { alias: "溫哥華", english: "Vancouver", countryCode: "CA", countryEnglish: "Canada", center: [-123.1207, 49.2827], isCountry: false },
  { alias: "多倫多", english: "Toronto", countryCode: "CA", countryEnglish: "Canada", center: [-79.3832, 43.6532], isCountry: false },
  { alias: "曼谷", english: "Bangkok", countryCode: "TH", countryEnglish: "Thailand", center: [100.5018, 13.7563], isCountry: false },
  { alias: "清邁", english: "Chiang Mai", countryCode: "TH", countryEnglish: "Thailand", center: [98.9853, 18.7883], isCountry: false },
  { alias: "峇里島", english: "Bali", countryCode: "ID", countryEnglish: "Indonesia", center: [115.1889, -8.4095], isCountry: false },
  { alias: "吉隆坡", english: "Kuala Lumpur", countryCode: "MY", countryEnglish: "Malaysia", center: [101.6869, 3.139], isCountry: false },

  // ---- Taiwan Major Cities ----
  { alias: "台北", english: "Taipei", countryCode: "TW", countryEnglish: "Taiwan", center: [121.5654, 25.033], isCountry: false },
  { alias: "臺北", english: "Taipei", countryCode: "TW", countryEnglish: "Taiwan", center: [121.5654, 25.033], isCountry: false },
  { alias: "新北", english: "New Taipei", countryCode: "TW", countryEnglish: "Taiwan", center: [121.4628, 25.012], isCountry: false },
  { alias: "桃園", english: "Taoyuan", countryCode: "TW", countryEnglish: "Taiwan", center: [121.301, 24.9936], isCountry: false },
  { alias: "台中", english: "Taichung", countryCode: "TW", countryEnglish: "Taiwan", center: [120.6736, 24.1477], isCountry: false },
  { alias: "臺中", english: "Taichung", countryCode: "TW", countryEnglish: "Taiwan", center: [120.6736, 24.1477], isCountry: false },
  { alias: "台南", english: "Tainan", countryCode: "TW", countryEnglish: "Taiwan", center: [120.227, 22.9997], isCountry: false },
  { alias: "臺南", english: "Tainan", countryCode: "TW", countryEnglish: "Taiwan", center: [120.227, 22.9997], isCountry: false },
  { alias: "高雄", english: "Kaohsiung", countryCode: "TW", countryEnglish: "Taiwan", center: [120.3014, 22.6273], isCountry: false },
];

// Sort longest-first so compound names (e.g. "首爾特別市", "澳大利亞", "聖水洞") match before substrings
const COUNTRY_ALIASES_BY_LENGTH: readonly DestinationAlias[] = DESTINATION_ALIASES.filter(
  (entry) => entry.isCountry,
).sort((a, b) => b.alias.length - a.alias.length);

const PLACE_ALIASES_BY_LENGTH: readonly DestinationAlias[] = DESTINATION_ALIASES.filter(
  (entry) => !entry.isCountry,
).sort((a, b) => b.alias.length - a.alias.length);

const TRAILING_CATEGORY_SUFFIXES: readonly string[] = [
  "百貨公司",
  "購物中心",
  "購物廣場",
  "專賣店",
  "百貨",
  "商場",
  "廣場",
  "門市",
  "分店",
  "商店",
  "咖啡廳",
  "咖啡館",
  "咖啡",
  "餐廳",
  "拉麵店",
  "拉麵",
  "飯店",
  "酒店",
  "車站",
];

function pushUnique(target: string[], candidate: string): void {
  const clean = candidate.replace(/\s+/g, " ").trim();
  if (!clean) {
    return;
  }
  const lower = clean.toLowerCase();
  if (!target.some((existing) => existing.toLowerCase() === lower)) {
    target.push(clean);
  }
}

/**
 * Inserts a space between adjacent Latin/digit tokens and CJK characters
 * (e.g. "Lumine百貨" -> "Lumine 百貨", "新宿Lumine" -> "新宿 Lumine").
 */
export function separateCjkAndLatinTokens(input: string): string {
  return input
    .replace(/([A-Za-z0-9])([\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af])/g, "$1 $2")
    .replace(/([\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af])([A-Za-z0-9])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTrailingVenueSuffix(text: string): {
  readonly stripped: string;
  readonly hadSuffix: boolean;
  readonly isLatinCore: boolean;
} {
  const trimmed = text.trim();
  for (const suffix of TRAILING_CATEGORY_SUFFIXES) {
    if (trimmed.endsWith(suffix) && trimmed.length > suffix.length) {
      const core = trimmed.slice(0, trimmed.length - suffix.length).trim();
      if (core.length >= 2) {
        const isLatinCore = /^[A-Za-z0-9&'.\-\s]+$/.test(core);
        return { stripped: core, hadSuffix: true, isLatinCore };
      }
    }
  }
  return {
    stripped: trimmed,
    hadSuffix: false,
    isLatinCore: /^[A-Za-z0-9&'.\-\s]+$/.test(trimmed),
  };
}

function matchPrefixAlias(
  text: string,
  aliases: readonly DestinationAlias[],
): { readonly match: DestinationAlias; readonly remainder: string } | null {
  for (const entry of aliases) {
    if (text.startsWith(entry.alias)) {
      const remainder = text
        .slice(entry.alias.length)
        .replace(/^[\s,，、·/-]+/, "")
        .trim();
      return { match: entry, remainder };
    }
  }
  return null;
}

/**
 * Pure domain query analyzer that resolves:
 * 1. Unspaced Chinese country+city compound queries (e.g. "韓國首爾" ->
 *    "Seoul, South Korea" with KR target country + Seoul anchor so Taiwan
 *    restaurants like "韓首爾" never hijack the search).
 * 2. Mixed Latin + Chinese category queries (e.g. "Lumine百貨" -> "Lumine",
 *    "新宿Lumine百貨" -> "Lumine Shinjuku") so OSM/Photon finds department
 *    stores & landmarks seamlessly inside the active country viewport.
 */
export function analyzeGeocodingQuery(rawQuery: string): GeocodingQueryPlan {
  const originalQuery = rawQuery.trim();
  if (!originalQuery) {
    return { originalQuery: "", candidateQueries: [] };
  }

  let working = originalQuery;
  let countryMatch: DestinationAlias | null = null;
  let placeMatch: DestinationAlias | null = null;

  const countryPrefix = matchPrefixAlias(working, COUNTRY_ALIASES_BY_LENGTH);
  if (countryPrefix) {
    countryMatch = countryPrefix.match;
    working = countryPrefix.remainder;
  }

  if (working.length > 0) {
    const placePrefix = matchPrefixAlias(working, PLACE_ALIASES_BY_LENGTH);
    if (
      placePrefix &&
      (!countryMatch || placePrefix.match.countryCode === countryMatch.countryCode)
    ) {
      placeMatch = placePrefix.match;
      working = placePrefix.remainder;
    }
  }

  const targetCountryCode =
    placeMatch?.countryCode ?? countryMatch?.countryCode;
  const targetBiasCenter = placeMatch?.center ?? countryMatch?.center;
  const candidates: string[] = [];

  // Case A: Explicit country/city detected (e.g. "韓國首爾", "日本東京", "東京Lumine百貨")
  if (countryMatch || placeMatch) {
    if (working.length === 0) {
      // Pure destination query (e.g. "韓國首爾", "韓國", "首爾", "日本東京")
      if (placeMatch) {
        pushUnique(
          candidates,
          `${placeMatch.english}, ${placeMatch.countryEnglish}`,
        );
        if (countryMatch) {
          pushUnique(candidates, `${placeMatch.alias} ${countryMatch.alias}`);
        }
        pushUnique(candidates, placeMatch.alias);
      } else if (countryMatch) {
        pushUnique(candidates, countryMatch.english);
        pushUnique(candidates, countryMatch.alias);
      }
      pushUnique(candidates, originalQuery);
    } else {
      // Destination + specific venue/district (e.g. "新宿Lumine百貨", "首爾樂天世界")
      const { stripped, hadSuffix, isLatinCore } =
        stripTrailingVenueSuffix(working);
      const spacedRemainder = separateCjkAndLatinTokens(working);
      const placeAnchorEn = placeMatch?.english ?? countryMatch?.english ?? "";
      const placeAnchorZh = placeMatch?.alias ?? countryMatch?.alias ?? "";

      if (hadSuffix && isLatinCore) {
        pushUnique(candidates, `${stripped} ${placeAnchorEn}`);
        pushUnique(candidates, `${placeAnchorZh} ${stripped}`);
      } else if (isLatinCore) {
        pushUnique(candidates, `${working} ${placeAnchorEn}`);
        pushUnique(candidates, `${placeAnchorZh} ${working}`);
      } else {
        pushUnique(candidates, `${placeAnchorZh} ${spacedRemainder}`);
        if (hadSuffix) {
          pushUnique(candidates, `${placeAnchorZh} ${stripped}`);
        }
        pushUnique(candidates, `${spacedRemainder} ${placeAnchorEn}`);
      }
      pushUnique(candidates, originalQuery);
    }

    return {
      originalQuery,
      candidateQueries: candidates,
      ...(targetCountryCode ? { targetCountryCode } : {}),
      ...(targetBiasCenter ? { targetBiasCenter } : {}),
    };
  }

  // Case B: Local / generic venue query (e.g. "Lumine百貨", "一蘭拉麵", "大葉高島屋")
  const spaced = separateCjkAndLatinTokens(originalQuery);
  const { stripped, hadSuffix, isLatinCore } =
    stripTrailingVenueSuffix(originalQuery);

  if (hadSuffix && isLatinCore) {
    // Latin brand + Chinese category suffix (e.g. "Lumine百貨", "Isetan百貨"):
    // OSM stores rarely combine English + "百貨", so search the clean brand first!
    pushUnique(candidates, stripped);
    pushUnique(candidates, spaced);
    pushUnique(candidates, originalQuery);
  } else {
    pushUnique(candidates, originalQuery);
    if (spaced !== originalQuery) {
      pushUnique(candidates, spaced);
    }
    if (hadSuffix && stripped !== originalQuery) {
      pushUnique(candidates, stripped);
    }
  }

  return {
    originalQuery,
    candidateQueries: candidates,
  };
}
