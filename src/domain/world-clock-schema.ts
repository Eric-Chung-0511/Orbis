import { z } from "zod";
import { BilingualTextSchema } from "./workspace-schema.ts";

/**
 * Validates an IANA time zone identifier using the runtime Intl API.
 */
export function isValidIanaTimeZone(timeZone: string): boolean {
  const trimmed = timeZone.trim();
  if (!trimmed) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export const IanaTimeZoneSchema = z
  .string()
  .trim()
  .min(2, "Time zone cannot be empty.")
  .max(80, "Time zone exceeds maximum length.")
  .refine(isValidIanaTimeZone, {
    message: "Must be a valid IANA time zone (e.g. Asia/Taipei, America/New_York).",
  });

export const WorldClockItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: BilingualTextSchema,
  timeZone: IanaTimeZoneSchema,
  lng: z.number().finite().min(-180).max(180),
  lat: z.number().finite().min(-90).max(90),
});

export const CreateWorldClockInputSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  label: BilingualTextSchema,
  timeZone: IanaTimeZoneSchema,
  lng: z.number().finite().min(-180).max(180),
  lat: z.number().finite().min(-90).max(90),
});

export const WorldClocksFileSchema = z.object({
  version: z.literal(1),
  clocks: z.array(WorldClockItemSchema).max(24),
});

export type WorldClockItem = z.infer<typeof WorldClockItemSchema>;
export type CreateWorldClockInput = z.infer<typeof CreateWorldClockInputSchema>;
export type WorldClocksFile = z.infer<typeof WorldClocksFileSchema>;

/**
 * Built-in default World Clock hubs seeded on first initialization.
 */
export const DEFAULT_WORLD_CLOCKS: readonly WorldClockItem[] = [
  {
    id: "clock-taipei",
    label: { "zh-TW": "台北", en: "Taipei" },
    timeZone: "Asia/Taipei",
    lng: 121.5645,
    lat: 25.0339,
  },
  {
    id: "clock-tokyo",
    label: { "zh-TW": "東京", en: "Tokyo" },
    timeZone: "Asia/Tokyo",
    lng: 139.7671,
    lat: 35.6812,
  },
  {
    id: "clock-ashburn",
    label: { "zh-TW": "美東 Ashburn", en: "Ashburn (US-East)" },
    timeZone: "America/New_York",
    lng: -77.4874,
    lat: 39.0438,
  },
  {
    id: "clock-frankfurt",
    label: { "zh-TW": "法蘭克福", en: "Frankfurt" },
    timeZone: "Europe/Berlin",
    lng: 8.6821,
    lat: 50.1109,
  },
];

/**
 * Curated global hub presets for one-click addition in Studio mode.
 */
export const WORLD_CLOCK_HUB_PRESETS: readonly WorldClockItem[] = [
  ...DEFAULT_WORLD_CLOCKS,
  {
    id: "clock-singapore",
    label: { "zh-TW": "新加坡", en: "Singapore" },
    timeZone: "Asia/Singapore",
    lng: 103.8198,
    lat: 1.3521,
  },
  {
    id: "clock-seoul",
    label: { "zh-TW": "首爾", en: "Seoul" },
    timeZone: "Asia/Seoul",
    lng: 126.978,
    lat: 37.5665,
  },
  {
    id: "clock-london",
    label: { "zh-TW": "倫敦", en: "London" },
    timeZone: "Europe/London",
    lng: -0.1276,
    lat: 51.5072,
  },
  {
    id: "clock-zurich",
    label: { "zh-TW": "蘇黎世", en: "Zurich" },
    timeZone: "Europe/Zurich",
    lng: 8.5417,
    lat: 47.3769,
  },
  {
    id: "clock-san-francisco",
    label: { "zh-TW": "舊金山", en: "San Francisco" },
    timeZone: "America/Los_Angeles",
    lng: -122.4194,
    lat: 37.7749,
  },
  {
    id: "clock-sydney",
    label: { "zh-TW": "雪梨", en: "Sydney" },
    timeZone: "Australia/Sydney",
    lng: 151.2093,
    lat: -33.8688,
  },
];
