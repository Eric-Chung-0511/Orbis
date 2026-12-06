import { z } from "zod";
import {
  PLACE_CATEGORIES,
  type PlaceCategory,
  type PlaceFeature,
} from "./place-schema.ts";
import type { GeocodingResult } from "./types.ts";

/**
 * Canonical localhost-only Ollama base URL.
 * Strictly zero external network calls, zero paid API keys, and zero cloud uploads.
 */
export const OLLAMA_LOCAL_BASE_URL = "http://localhost:11434";

export const ALLOWED_OLLAMA_LOCAL_PATHS = [
  "/api/tags",
  "/api/show",
  "/api/chat",
] as const;

export type AllowedOllamaLocalPath = (typeof ALLOWED_OLLAMA_LOCAL_PATHS)[number];

const ALLOWED_OLLAMA_PATH_SET: ReadonlySet<string> = new Set(
  ALLOWED_OLLAMA_LOCAL_PATHS,
);

/**
 * Strict local-only allowlist validator for Ollama API paths.
 * Permits ONLY `/api/tags`, `/api/show`, and `/api/chat` on localhost.
 */
export function validateOllamaLocalPath(rawPath: string): AllowedOllamaLocalPath {
  const trimmed = rawPath.trim();
  if (!ALLOWED_OLLAMA_PATH_SET.has(trimmed)) {
    throw new Error(
      `Path blocked by local Ollama allowlist: only /api/tags, /api/show, and /api/chat are permitted (received "${trimmed}").`,
    );
  }
  return trimmed as AllowedOllamaLocalPath;
}

/**
 * Builds and validates a canonical localhost-only Ollama URL.
 */
export function buildOllamaLocalUrl(path: AllowedOllamaLocalPath): string {
  const validatedPath = validateOllamaLocalPath(path);
  return `${OLLAMA_LOCAL_BASE_URL}${validatedPath}`;
}

export interface OllamaModelInfo {
  readonly name: string;
  readonly sizeBytes?: number;
  readonly parameterSize?: string;
  readonly family?: string;
  readonly supportsVision: boolean;
}

export interface OllamaConnectionStatus {
  readonly available: boolean;
  readonly models: readonly OllamaModelInfo[];
  readonly selectedModel: string | null;
  readonly errorMessage?: string;
}

export type AiExtractionConfidence = "high" | "medium" | "low";

export type AiGuideCandidateGeocodeStatus =
  | "matched"
  | "ambiguous"
  | "not_found";

export interface AiExtractedPlaceItem {
  readonly name: string;
  readonly areaHint: string;
  readonly category: PlaceCategory;
  readonly suggestedDay?: number;
  readonly note: string;
  readonly confidence: AiExtractionConfidence;
}

export interface AiGuideExtractionPayload {
  readonly regionContext: string;
  readonly items: readonly AiExtractedPlaceItem[];
}

export interface AiGuideImportCandidate extends AiExtractedPlaceItem {
  readonly id: string;
  readonly selected: boolean;
  readonly geocodeStatus: AiGuideCandidateGeocodeStatus;
  readonly selectedCandidateIndex: number;
  readonly geocodeCandidates: readonly GeocodingResult[];
  readonly duplicatePlaceId: string | null;
}

export interface AiGuideImportResult {
  readonly regionContext: string;
  readonly modelUsed: string;
  readonly candidates: readonly AiGuideImportCandidate[];
}

export interface AiGuideCommitResult {
  readonly createdCount: number;
  readonly skippedCount: number;
  readonly places: readonly PlaceFeature[];
}

export interface AiTripPlaceTip {
  readonly placeTitle: string;
  readonly tip: string;
  readonly matchedPlaceId?: string | null;
}

export interface AiTripRecommendedStop {
  readonly name: string;
  readonly areaHint: string;
  readonly category: PlaceCategory;
  readonly suggestedDay?: number;
  readonly reason: string;
}

export interface AiTripAdvicePayload {
  readonly summary: string;
  readonly scheduleAdvice: readonly string[];
  readonly weatherAdvice?: string;
  readonly placeTips: readonly AiTripPlaceTip[];
  readonly recommendedStops: readonly AiTripRecommendedStop[];
}

export interface AiTripAdviceResult extends AiTripAdvicePayload {
  readonly modelUsed: string;
  readonly regionContext: string;
  readonly recommendedCandidates: readonly AiGuideImportCandidate[];
}

export interface AiPlaceDetailBrief {
  readonly modelUsed?: string;
  readonly overview: string;
  readonly highlights: readonly string[];
  readonly transitAndTimingTip: string;
  readonly nearbyPairingTip: string;
  readonly caveat: string;
}

const VALID_CATEGORY_SET: ReadonlySet<string> = new Set(PLACE_CATEGORIES);

/**
 * Normalizes LLM-suggested category labels (English or Chinese) into Orbis's
 * canonical 5-value `PlaceCategory` enum.
 */
export function normalizeAiPlaceCategory(raw?: unknown): PlaceCategory {
  if (typeof raw !== "string") {
    return "landmark";
  }
  const clean = raw.trim().toLowerCase();
  if (VALID_CATEGORY_SET.has(clean)) {
    return clean as PlaceCategory;
  }
  if (
    /cafe|coffee|food|restaurant|ramen|bar|bakery|dessert|dining|美食|餐廳|拉麵|咖啡|甜點|燒肉|居酒屋|小吃|早餐/.test(
      clean,
    )
  ) {
    return "cafe";
  }
  if (
    /hotel|lodging|station|airport|transit|stay|resort|住宿|飯店|酒店|民宿|車站|交通|旅遊/.test(
      clean,
    )
  ) {
    return "travel";
  }
  if (/tech|office|company|datacenter|campus|科技|公司|辦公/.test(clean)) {
    return "tech_hub";
  }
  if (/personal|home|friend|私人|朋友|家/.test(clean)) {
    return "personal";
  }
  return "landmark";
}

function normalizeConfidence(raw?: unknown): AiExtractionConfidence {
  if (typeof raw !== "string") {
    return "medium";
  }
  const clean = raw.trim().toLowerCase();
  if (clean === "high" || clean === "medium" || clean === "low") {
    return clean;
  }
  return "medium";
}

function normalizeSuggestedDay(raw?: unknown): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 30) {
    return raw;
  }
  if (typeof raw === "string") {
    const match = raw.match(/\d+/);
    if (match) {
      const parsed = Number.parseInt(match[0], 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 30) {
        return parsed;
      }
    }
  }
  return undefined;
}

const RawAiItemSchema = z.object({
  name: z.string().trim().min(1).max(160),
  areaHint: z.string().trim().max(120).optional().catch(undefined),
  area: z.string().trim().max(120).optional().catch(undefined),
  district: z.string().trim().max(120).optional().catch(undefined),
  category: z.unknown().optional(),
  suggestedDay: z.unknown().optional(),
  day: z.unknown().optional(),
  note: z.string().trim().max(400).optional().catch(undefined),
  reason: z.string().trim().max(400).optional().catch(undefined),
  confidence: z.unknown().optional(),
});

const RawAiPayloadSchema = z.object({
  regionContext: z.string().trim().max(120).optional().catch(undefined),
  region: z.string().trim().max(120).optional().catch(undefined),
  items: z.array(z.unknown()).max(40).optional(),
  places: z.array(z.unknown()).max(40).optional(),
});

/**
 * Strips `<think>...</think>` reasoning blocks (used by Qwen3 / DeepSeek models)
 * and markdown code fences, then extracts the JSON payload cleanly.
 */
export function stripModelReasoningAndFences(rawText: string): string {
  let cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

/**
 * Parses and strictly validates structured JSON output from a local Ollama model.
 * Guarantees zero hallucinated coordinates (only venue names, region hints,
 * normalized categories, optional trip day, and recommendation notes are accepted).
 */
export function parseAiGuideExtractionJson(
  rawText: string,
): AiGuideExtractionPayload {
  const jsonSlice = stripModelReasoningAndFences(rawText);
  if (!jsonSlice) {
    throw new Error("Local Ollama model returned an empty extraction payload.");
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonSlice);
  } catch {
    throw new Error(
      "Local Ollama model response was not valid JSON. Please retry or switch models.",
    );
  }

  // Handle top-level array fallback cleanly
  const normalizedContainer = Array.isArray(parsedRaw)
    ? { items: parsedRaw }
    : parsedRaw;

  const containerResult = RawAiPayloadSchema.safeParse(normalizedContainer);
  if (!containerResult.success) {
    throw new Error("Local Ollama extraction payload did not match expected schema.");
  }

  const rawItems =
    containerResult.data.items ?? containerResult.data.places ?? [];
  const regionContext = (
    containerResult.data.regionContext ??
    containerResult.data.region ??
    ""
  ).trim();

  const dedupedNames = new Set<string>();
  const items: AiExtractedPlaceItem[] = [];

  for (const rawEntry of rawItems) {
    const itemResult = RawAiItemSchema.safeParse(rawEntry);
    if (!itemResult.success) {
      continue;
    }
    const data = itemResult.data;
    const cleanName = data.name.trim();
    const dedupeKey = cleanName.toLowerCase();
    if (!cleanName || dedupedNames.has(dedupeKey)) {
      continue;
    }
    dedupedNames.add(dedupeKey);

    const suggestedDay = normalizeSuggestedDay(
      data.suggestedDay ?? data.day,
    );
    items.push({
      name: cleanName,
      areaHint: (data.areaHint ?? data.area ?? data.district ?? "").trim(),
      category: normalizeAiPlaceCategory(data.category),
      ...(suggestedDay !== undefined ? { suggestedDay } : {}),
      note: (data.note ?? data.reason ?? "").trim(),
      confidence: normalizeConfidence(data.confidence),
    });

    if (items.length >= 25) {
      break;
    }
  }

  return {
    regionContext,
    items,
  };
}

const RawTripAdviceSchema = z.object({
  summary: z.string().trim().min(1).max(600).catch(""),
  scheduleAdvice: z.array(z.string().trim().min(1).max(400)).max(12).catch([]),
  weatherAdvice: z.string().trim().max(400).optional().catch(undefined),
  placeTips: z
    .array(
      z.object({
        placeTitle: z.string().trim().min(1).max(160),
        tip: z.string().trim().min(1).max(450),
      }),
    )
    .max(20)
    .catch([]),
  recommendedStops: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        areaHint: z.string().trim().max(120).optional().catch(""),
        category: z.unknown().optional(),
        suggestedDay: z.unknown().optional(),
        reason: z.string().trim().max(400).optional().catch(""),
      }),
    )
    .max(6)
    .catch([]),
});

/**
 * Parses and strictly validates structured JSON returned by local Ollama for
 * trip itinerary analysis & gap-fill recommendations (zero coordinates accepted).
 */
export function parseAiTripAdviceJson(rawText: string): AiTripAdvicePayload {
  const jsonSlice = stripModelReasoningAndFences(rawText);
  if (!jsonSlice) {
    throw new Error("Local Ollama returned an empty itinerary advice response.");
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonSlice);
  } catch {
    throw new Error(
      "Local Ollama itinerary advice response was not valid JSON. Please retry.",
    );
  }

  const result = RawTripAdviceSchema.safeParse(parsedRaw);
  if (!result.success) {
    throw new Error("Local Ollama itinerary advice did not match expected schema.");
  }

  const data = result.data;
  const dedupedRecs = new Set<string>();
  const recommendedStops: AiTripRecommendedStop[] = [];

  for (const stop of data.recommendedStops) {
    const cleanName = stop.name.trim();
    const key = cleanName.toLowerCase();
    if (!cleanName || dedupedRecs.has(key)) {
      continue;
    }
    dedupedRecs.add(key);
    const suggestedDay = normalizeSuggestedDay(stop.suggestedDay);
    recommendedStops.push({
      name: cleanName,
      areaHint: (stop.areaHint ?? "").trim(),
      category: normalizeAiPlaceCategory(stop.category),
      ...(suggestedDay !== undefined ? { suggestedDay } : {}),
      reason: (stop.reason ?? "").trim(),
    });
    if (recommendedStops.length >= 4) {
      break;
    }
  }

  return {
    summary: data.summary,
    scheduleAdvice: data.scheduleAdvice,
    ...(data.weatherAdvice?.trim()
      ? { weatherAdvice: data.weatherAdvice.trim() }
      : {}),
    placeTips: data.placeTips.map((item) => ({
      placeTitle: item.placeTitle.trim(),
      tip: item.tip.trim(),
    })),
    recommendedStops,
  };
}

const RawPlaceDetailBriefSchema = z.object({
  overview: z.string().trim().min(1).max(500).catch(""),
  highlights: z.array(z.string().trim().min(1).max(240)).max(6).catch([]),
  transitAndTimingTip: z.string().trim().max(350).catch(""),
  nearbyPairingTip: z.string().trim().max(350).catch(""),
  caveat: z.string().trim().max(240).optional().catch(undefined),
});

/**
 * Parses and strictly validates structured JSON returned by local Ollama for
 * a single place's travel detail brief.
 */
export function parseAiPlaceDetailBriefJson(
  rawText: string,
  defaultCaveat: string,
): AiPlaceDetailBrief {
  const jsonSlice = stripModelReasoningAndFences(rawText);
  if (!jsonSlice) {
    throw new Error("Local Ollama returned an empty place detail brief.");
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonSlice);
  } catch {
    throw new Error("Local Ollama place detail brief was not valid JSON.");
  }

  const result = RawPlaceDetailBriefSchema.safeParse(parsedRaw);
  if (!result.success) {
    throw new Error("Local Ollama place detail brief did not match expected schema.");
  }

  const data = result.data;
  return {
    overview: data.overview,
    highlights: data.highlights,
    transitAndTimingTip: data.transitAndTimingTip,
    nearbyPairingTip: data.nearbyPairingTip,
    caveat: data.caveat?.trim() || defaultCaveat,
  };
}
