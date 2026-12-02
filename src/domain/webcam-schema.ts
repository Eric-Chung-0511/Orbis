import { z } from "zod";
import { CountryCodeSchema } from "./place-schema.ts";
import { IanaTimeZoneSchema } from "./world-clock-schema.ts";
import { BilingualTextSchema } from "./workspace-schema.ts";

export const WEBCAM_CATEGORIES = [
  "city",
  "scenic",
  "traffic",
  "harbor",
  "nature",
] as const;
export type WebcamCategory = (typeof WEBCAM_CATEGORIES)[number];

export const WEBCAM_FEED_TYPES = [
  "youtube_live",
  "snapshot_image",
  "external_portal",
] as const;
export type WebcamFeedType = (typeof WEBCAM_FEED_TYPES)[number];

export const WebcamCategorySchema = z.enum(WEBCAM_CATEGORIES);
export const WebcamFeedTypeSchema = z.enum(WEBCAM_FEED_TYPES);

const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{16,32}$/;
const IPV4_LITERAL_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * Checks whether a hostname resolves to a loopback, private LAN, link-local,
 * or non-public intranet address to prevent SSRF and local network probing.
 */
function isPrivateOrLocalHostname(rawHostname: string): boolean {
  const normalized = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!normalized) {
    return true;
  }

  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized === "0.0.0.0" ||
    normalized === "::1" ||
    normalized === "::"
  ) {
    return true;
  }

  // Reject IPv6 private (fc00::/7), link-local (fe80::/10), or IPv4-mapped literals.
  if (normalized.includes(":")) {
    if (
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80") ||
      normalized.startsWith("::ffff:") ||
      normalized === "::1" ||
      normalized === "::"
    ) {
      return true;
    }
    // Block raw IPv6 literals altogether for public webcam URLs.
    return true;
  }

  const ipv4Match = IPV4_LITERAL_PATTERN.exec(normalized);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if (
      a > 255 ||
      b > 255 ||
      c > 255 ||
      d > 255 ||
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  // Require at least one dot (public FQDN) to block single-label intranet hosts.
  if (!normalized.includes(".")) {
    return true;
  }

  return false;
}

/**
 * Validates that a webcam stream or source page URL is a safe public HTTPS URL.
 * Rejects non-HTTPS schemes, embedded credentials, control characters, and
 * loopback/private LAN/link-local addresses.
 */
export function validatePublicWebcamUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error("Webcam URL must be a valid HTTPS URL without whitespace.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Webcam URL is malformed.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Webcam URL must strictly use the https:// protocol.");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Webcam URL must not contain embedded credentials.");
  }

  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error(
      "Webcam URL must target a public internet host (private LAN/loopback addresses are blocked).",
    );
  }

  return parsed.toString();
}

/**
 * Normalizes a YouTube watch/live/embed/short URL into a privacy-enhanced
 * `https://www.youtube-nocookie.com/embed/...` URL.
 * Returns null if the URL is not a valid public YouTube live/video embed target.
 */
export function normalizeYoutubeNoCookieEmbedUrl(rawUrl: string): string | null {
  let safeUrl: string;
  try {
    safeUrl = validatePublicWebcamUrl(rawUrl);
  } catch {
    return null;
  }

  const parsed = new URL(safeUrl);
  const host = parsed.hostname.toLowerCase();

  let videoId: string | null = null;
  let channelId: string | null = null;

  if (host === "youtu.be") {
    const candidate = parsed.pathname.replace(/^\/+/, "").split("/")[0] ?? "";
    if (YOUTUBE_VIDEO_ID_PATTERN.test(candidate)) {
      videoId = candidate;
    }
  } else if (
    host === "www.youtube.com" ||
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "www.youtube-nocookie.com" ||
    host === "youtube-nocookie.com"
  ) {
    const pathSegments = parsed.pathname
      .replace(/^\/+/, "")
      .split("/")
      .filter(Boolean);

    if (pathSegments[0] === "watch") {
      const vParam = parsed.searchParams.get("v") ?? "";
      if (YOUTUBE_VIDEO_ID_PATTERN.test(vParam)) {
        videoId = vParam;
      }
    } else if (pathSegments[0] === "live" && pathSegments[1]) {
      if (YOUTUBE_VIDEO_ID_PATTERN.test(pathSegments[1])) {
        videoId = pathSegments[1];
      }
    } else if (pathSegments[0] === "embed" && pathSegments[1]) {
      if (pathSegments[1] === "live_stream") {
        const ch = parsed.searchParams.get("channel") ?? "";
        if (YOUTUBE_CHANNEL_ID_PATTERN.test(ch)) {
          channelId = ch;
        }
      } else if (YOUTUBE_VIDEO_ID_PATTERN.test(pathSegments[1])) {
        videoId = pathSegments[1];
      }
    }
  }

  if (videoId) {
    return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`;
  }
  if (channelId) {
    return `https://www.youtube-nocookie.com/embed/live_stream?channel=${channelId}&rel=0&modestbranding=1`;
  }

  return null;
}

export const PublicHttpsUrlSchema = z
  .string()
  .trim()
  .min(10, "URL is too short.")
  .max(500, "URL exceeds maximum length.")
  .superRefine((value, ctx) => {
    try {
      validatePublicWebcamUrl(value);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          error instanceof Error ? error.message : "Invalid public HTTPS URL.",
      });
    }
  })
  .transform((value) => validatePublicWebcamUrl(value));

export const LiveWebcamItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: BilingualTextSchema,
  city: z.string().trim().min(1).max(80),
  countryCode: CountryCodeSchema,
  lng: z.number().finite().min(-180).max(180),
  lat: z.number().finite().min(-90).max(90),
  category: WebcamCategorySchema,
  feedType: WebcamFeedTypeSchema,
  streamUrl: PublicHttpsUrlSchema,
  sourcePageUrl: PublicHttpsUrlSchema,
  operatorAttribution: z
    .string()
    .trim()
    .min(2, "Operator attribution is mandatory for public webcam compliance.")
    .max(160),
  isCustom: z.boolean(),
  timeZone: IanaTimeZoneSchema.optional(),
});

export const CreateLiveWebcamInputSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  name: BilingualTextSchema,
  city: z.string().trim().min(1).max(80),
  countryCode: CountryCodeSchema,
  lng: z.number().finite().min(-180).max(180),
  lat: z.number().finite().min(-90).max(90),
  category: WebcamCategorySchema,
  feedType: WebcamFeedTypeSchema,
  streamUrl: PublicHttpsUrlSchema,
  sourcePageUrl: PublicHttpsUrlSchema,
  operatorAttribution: z
    .string()
    .trim()
    .min(2, "Operator attribution is mandatory.")
    .max(160),
  timeZone: IanaTimeZoneSchema.optional(),
});

export const UpdateLiveWebcamInputSchema = z.object({
  name: BilingualTextSchema.optional(),
  city: z.string().trim().min(1).max(80).optional(),
  countryCode: CountryCodeSchema.optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  category: WebcamCategorySchema.optional(),
  feedType: WebcamFeedTypeSchema.optional(),
  streamUrl: PublicHttpsUrlSchema.optional(),
  sourcePageUrl: PublicHttpsUrlSchema.optional(),
  operatorAttribution: z.string().trim().min(2).max(160).optional(),
  timeZone: IanaTimeZoneSchema.optional(),
});

export const WebcamsFileSchema = z.object({
  version: z.literal(1),
  webcams: z.array(LiveWebcamItemSchema).max(100),
});

export type LiveWebcamItem = z.infer<typeof LiveWebcamItemSchema>;
export type CreateLiveWebcamInput = z.infer<typeof CreateLiveWebcamInputSchema>;
export type UpdateLiveWebcamInput = z.infer<typeof UpdateLiveWebcamInputSchema>;
export type WebcamsFile = z.infer<typeof WebcamsFileSchema>;

/**
 * Curated catalog of 14 legal, publicly broadcast tourism and landmark webcams
 * across Taiwan and major global cities. All entries strictly reference official
 * public channels/portals with mandatory operator attribution and zero API keys.
 */
export const DEFAULT_LIVE_WEBCAMS: readonly LiveWebcamItem[] = [
  {
    id: "cam-tw-dadaocheng",
    name: { "zh-TW": "台北大稻埕碼頭 4K 實況", en: "Taipei Dadaocheng Wharf 4K" },
    city: "Taipei",
    countryCode: "TW",
    lng: 121.5078,
    lat: 25.0566,
    category: "harbor",
    feedType: "youtube_live",
    streamUrl: "https://www.youtube-nocookie.com/embed/Ndo_8RuefH4?rel=0&modestbranding=1",
    sourcePageUrl: "https://www.youtube.com/@TaipeiTravelOfficial/streams",
    operatorAttribution: "台北市政府觀光傳播局 / Taipei Travel Official",
    isCustom: false,
    timeZone: "Asia/Taipei",
  },
  {
    id: "cam-tw-xiangshan",
    name: { "zh-TW": "台北象山看 101 夜景", en: "Taipei Xiangshan (Taipei 101 View)" },
    city: "Taipei",
    countryCode: "TW",
    lng: 121.5762,
    lat: 25.0273,
    category: "city",
    feedType: "youtube_live",
    streamUrl: "https://www.youtube-nocookie.com/embed/z_fY1pj1VBw?rel=0&modestbranding=1",
    sourcePageUrl: "https://www.youtube.com/@TaipeiTravelOfficial/streams",
    operatorAttribution: "台北市政府觀光傳播局 / Taipei Travel Official",
    isCustom: false,
    timeZone: "Asia/Taipei",
  },
  {
    id: "cam-tw-alishan",
    name: { "zh-TW": "阿里山二延平步道雲海", en: "Alishan Eryanping Trail" },
    city: "Chiayi",
    countryCode: "TW",
    lng: 120.6929,
    lat: 23.4241,
    category: "nature",
    feedType: "youtube_live",
    streamUrl: "https://www.youtube-nocookie.com/embed/j2L_559F0S8?rel=0&modestbranding=1",
    sourcePageUrl: "https://www.youtube.com/@alishannsa/streams",
    operatorAttribution: "交通部觀光署阿里山國家風景區管理處 / Alishan NSA",
    isCustom: false,
    timeZone: "Asia/Taipei",
  },
  {
    id: "cam-tw-sanxiantai",
    name: { "zh-TW": "台東三仙台海岸實況", en: "Taitung Sanxiantai Coast" },
    city: "Taitung",
    countryCode: "TW",
    lng: 121.4167,
    lat: 23.1246,
    category: "scenic",
    feedType: "youtube_live",
    streamUrl: "https://www.youtube-nocookie.com/embed/dQ7f2G3q0_A?rel=0&modestbranding=1",
    sourcePageUrl: "https://www.youtube.com/@eastcoastnsa0501/streams",
    operatorAttribution: "交通部觀光署東部海岸國家風景區管理處 / East Coast NSA",
    isCustom: false,
    timeZone: "Asia/Taipei",
  },
  {
    id: "cam-jp-shibuya",
    name: { "zh-TW": "東京澀谷十字路口", en: "Tokyo Shibuya Scramble Crossing" },
    city: "Tokyo",
    countryCode: "JP",
    lng: 139.7006,
    lat: 35.6595,
    category: "traffic",
    feedType: "youtube_live",
    streamUrl: "https://www.youtube-nocookie.com/embed/live_stream?channel=UCGCZAYq5Xxojl_tSXcVJhiQ&rel=0&modestbranding=1",
    sourcePageUrl: "https://www.youtube.com/@ANNnewsCH/streams",
    operatorAttribution: "ANNnewsCH / Shibuya Live Camera",
    isCustom: false,
    timeZone: "Asia/Tokyo",
  },
  {
    id: "cam-jp-tokyo-shinjuku",
    name: { "zh-TW": "東京新宿歌舞伎町街景", en: "Tokyo Shinjuku Street View" },
    city: "Tokyo",
    countryCode: "JP",
    lng: 139.702,
    lat: 35.6938,
    category: "city",
    feedType: "external_portal",
    streamUrl: "https://www.skylinewebcams.com/en/webcam/japan/kanto/tokyo/shinjuku.html",
    sourcePageUrl: "https://www.skylinewebcams.com/en/webcam/japan/kanto/tokyo/shinjuku.html",
    operatorAttribution: "SkylineWebcams / Tokyo Public Cam",
    isCustom: false,
    timeZone: "Asia/Tokyo",
  },
  {
    id: "cam-us-times-square",
    name: { "zh-TW": "紐約時報廣場", en: "New York Times Square" },
    city: "New York",
    countryCode: "US",
    lng: -73.9855,
    lat: 40.758,
    category: "city",
    feedType: "external_portal",
    streamUrl: "https://www.earthcam.com/usa/newyork/timessquare/?cam=tsrobo1",
    sourcePageUrl: "https://www.earthcam.com/usa/newyork/timessquare/?cam=tsrobo1",
    operatorAttribution: "EarthCam / Times Square Alliance",
    isCustom: false,
    timeZone: "America/New_York",
  },
  {
    id: "cam-gb-abbey-road",
    name: { "zh-TW": "倫敦艾比路斑馬線", en: "London Abbey Road Crossing" },
    city: "London",
    countryCode: "GB",
    lng: -0.1774,
    lat: 51.532,
    category: "traffic",
    feedType: "external_portal",
    streamUrl: "https://www.earthcam.com/world/england/london/abbeyroad/?cam=abbeyroad_uk",
    sourcePageUrl: "https://www.earthcam.com/world/england/london/abbeyroad/?cam=abbeyroad_uk",
    operatorAttribution: "EarthCam / Abbey Road Studios",
    isCustom: false,
    timeZone: "Europe/London",
  },
  {
    id: "cam-it-venice",
    name: { "zh-TW": "威尼斯聖馬可運河口", en: "Venice St. Mark's Basin" },
    city: "Venice",
    countryCode: "IT",
    lng: 12.3396,
    lat: 45.4337,
    category: "harbor",
    feedType: "external_portal",
    streamUrl: "https://www.skylinewebcams.com/en/webcam/italia/veneto/venezia/bacino-san-marco.html",
    sourcePageUrl: "https://www.skylinewebcams.com/en/webcam/italia/veneto/venezia/bacino-san-marco.html",
    operatorAttribution: "SkylineWebcams / Venezia",
    isCustom: false,
    timeZone: "Europe/Rome",
  },
  {
    id: "cam-it-rome-trevi",
    name: { "zh-TW": "羅馬特雷維噴泉", en: "Rome Trevi Fountain" },
    city: "Rome",
    countryCode: "IT",
    lng: 12.4833,
    lat: 41.9009,
    category: "scenic",
    feedType: "external_portal",
    streamUrl: "https://www.skylinewebcams.com/en/webcam/italia/lazio/roma/fontana-di-trevi.html",
    sourcePageUrl: "https://www.skylinewebcams.com/en/webcam/italia/lazio/roma/fontana-di-trevi.html",
    operatorAttribution: "SkylineWebcams / Roma",
    isCustom: false,
    timeZone: "Europe/Rome",
  },
  {
    id: "cam-is-reykjavik",
    name: { "zh-TW": "冰島雷克雅維克港灣", en: "Reykjavik Harbour" },
    city: "Reykjavik",
    countryCode: "IS",
    lng: -21.9426,
    lat: 64.1466,
    category: "harbor",
    feedType: "external_portal",
    streamUrl: "https://www.skylinewebcams.com/en/webcam/iceland/capital-region/reykjavik/reykjavik.html",
    sourcePageUrl: "https://www.skylinewebcams.com/en/webcam/iceland/capital-region/reykjavik/reykjavik.html",
    operatorAttribution: "SkylineWebcams / Reykjavik",
    isCustom: false,
    timeZone: "Atlantic/Reykjavik",
  },
  {
    id: "cam-au-sydney",
    name: { "zh-TW": "雪梨港灣與歌劇院", en: "Sydney Harbour & Opera House" },
    city: "Sydney",
    countryCode: "AU",
    lng: 151.2153,
    lat: -33.8568,
    category: "harbor",
    feedType: "external_portal",
    streamUrl: "https://www.skylinewebcams.com/en/webcam/australia/new-south-wales/sydney/sydney-harbour.html",
    sourcePageUrl: "https://www.skylinewebcams.com/en/webcam/australia/new-south-wales/sydney/sydney-harbour.html",
    operatorAttribution: "SkylineWebcams / Sydney Harbour",
    isCustom: false,
    timeZone: "Australia/Sydney",
  },
  {
    id: "cam-ch-zermatt",
    name: { "zh-TW": "瑞士策馬特馬特洪峰", en: "Zermatt Matterhorn Alps" },
    city: "Zermatt",
    countryCode: "CH",
    lng: 7.7491,
    lat: 46.0207,
    category: "nature",
    feedType: "external_portal",
    streamUrl: "https://www.skylinewebcams.com/en/webcam/switzerland/valais/zermatt/matterhorn.html",
    sourcePageUrl: "https://www.skylinewebcams.com/en/webcam/switzerland/valais/zermatt/matterhorn.html",
    operatorAttribution: "SkylineWebcams / Zermatt Tourism",
    isCustom: false,
    timeZone: "Europe/Zurich",
  },
  {
    id: "cam-ca-niagara",
    name: { "zh-TW": "尼加拉瓜大瀑布", en: "Niagara Falls Live" },
    city: "Niagara Falls",
    countryCode: "CA",
    lng: -79.0742,
    lat: 43.0828,
    category: "nature",
    feedType: "external_portal",
    streamUrl: "https://www.earthcam.com/canada/niagarafalls/?cam=niagarafalls_str",
    sourcePageUrl: "https://www.earthcam.com/canada/niagarafalls/?cam=niagarafalls_str",
    operatorAttribution: "EarthCam / Niagara Parks",
    isCustom: false,
    timeZone: "America/Toronto",
  },
];
