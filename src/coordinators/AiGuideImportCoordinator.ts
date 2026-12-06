import {
  analyzeGeocodingQuery,
  findMatchingSavedPlace,
  type AiGuideImportCandidate,
  type AiGuideImportResult,
  type AiPlaceDetailBrief,
  type AiTripAdviceResult,
  type AppMode,
  type Coordinates,
  type GeocodingResult,
  type LocaleCode,
  type OllamaConnectionStatus,
  type OllamaModelInfo,
  type PlaceCategory,
  type PlaceFeature,
} from "../domain/index.ts";
import { OllamaLocalClient } from "../services/index.ts";

export const OLLAMA_MODEL_STORAGE_KEY = "orbis.ollama.preferredModel.v1";

export interface OllamaModelStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface AiGuideProgressEvent {
  readonly phase: "extracting" | "geocoding";
  readonly completed: number;
  readonly total: number;
  readonly currentItemName?: string;
}

export interface AiGuideImportCoordinatorOptions {
  readonly appMode?: AppMode;
  readonly ollamaClient?: OllamaLocalClient;
  readonly storage?: OllamaModelStorageLike | null;
  readonly geocodeSpacingMs?: number;
}

function resolveDefaultStorage(): OllamaModelStorageLike | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const ls = window.localStorage;
    if (ls && typeof ls.getItem === "function" && typeof ls.setItem === "function") {
      return ls;
    }
  } catch {
    // Ignore restricted private browsing storage access
  }
  return null;
}

function chooseDefaultModel(
  models: readonly OllamaModelInfo[],
  preferred: string | null,
): string | null {
  if (models.length === 0) {
    return null;
  }
  if (preferred && models.some((m) => m.name === preferred)) {
    return preferred;
  }
  // Prefer vision-capable models first (e.g. qwen3.8:27b / qwen2.5vl / gemma3)
  const visionQwen = models.find(
    (m) => m.supportsVision && /qwen/i.test(m.name),
  );
  if (visionQwen) {
    return visionQwen.name;
  }
  const anyVision = models.find((m) => m.supportsVision);
  if (anyVision) {
    return anyVision.name;
  }
  const anyQwen = models.find((m) => /qwen/i.test(m.name));
  if (anyQwen) {
    return anyQwen.name;
  }
  return models[0]!.name;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates optional Desktop Studio local Ollama travel-guide extraction
 * (pasted text + screenshots) followed by deterministic OSM/Photon geocoding
 * grounding and workspace duplicate checks. Zero hallucinated coordinates,
 * zero external AI calls, strictly disabled in `viewer` and `pwa` modes.
 */
export class AiGuideImportCoordinator {
  private readonly ollamaClient: OllamaLocalClient;
  private readonly storage: OllamaModelStorageLike | null;
  private readonly geocodeSpacingMs: number;
  private preferredModel: string | null;
  private candidateSeq = 0;
  private readonly placeBriefCache = new Map<
    string,
    { readonly brief: AiPlaceDetailBrief; readonly cachedAtMs: number }
  >();

  public constructor(options: AiGuideImportCoordinatorOptions = {}) {
    this.ollamaClient =
      options.ollamaClient ?? new OllamaLocalClient({ appMode: options.appMode });
    this.storage =
      options.storage !== undefined ? options.storage : resolveDefaultStorage();
    this.geocodeSpacingMs = options.geocodeSpacingMs ?? 120;
    this.preferredModel = this.readStoredModel();
  }

  public isSupportedRuntime(): boolean {
    return this.ollamaClient.isSupportedRuntime();
  }

  public getPreferredModel(): string | null {
    return this.preferredModel;
  }

  public setPreferredModel(modelName: string): void {
    const clean = modelName.trim();
    if (!clean) {
      return;
    }
    this.preferredModel = clean;
    if (this.storage) {
      try {
        this.storage.setItem(OLLAMA_MODEL_STORAGE_KEY, clean);
      } catch {
        // Ignore storage quota errors
      }
    }
  }

  public async probeLocalOllama(): Promise<OllamaConnectionStatus> {
    if (!this.ollamaClient.isSupportedRuntime()) {
      return {
        available: false,
        models: [],
        selectedModel: null,
        errorMessage:
          "Local Ollama AI integration is only available in desktop Studio mode.",
      };
    }

    try {
      const models = await this.ollamaClient.listInstalledModels();
      const selectedModel = chooseDefaultModel(models, this.preferredModel);
      if (selectedModel && selectedModel !== this.preferredModel) {
        this.setPreferredModel(selectedModel);
      }
      return {
        available: true,
        models,
        selectedModel,
      };
    } catch (error) {
      return {
        available: false,
        models: [],
        selectedModel: this.preferredModel,
        errorMessage:
          error instanceof Error
            ? error.message
            : "Unable to connect to local Ollama on localhost:11434.",
      };
    }
  }

  /**
   * Stage 1 (Local Ollama structured JSON extraction) + Stage 2 (Deterministic
   * OSM/Photon geocoding grounding + existing workspace duplicate detection).
   */
  public async extractAndGeocodeGuide(params: {
    readonly model: string;
    readonly text: string;
    readonly imagesBase64?: readonly string[];
    readonly locale: LocaleCode;
    readonly existingPlaces: readonly PlaceFeature[];
    readonly viewportCenter?: Coordinates;
    readonly regionHint?: string;
    readonly searchPlaces: (
      query: string,
      locale: LocaleCode,
      limit: number,
      biasCenter?: Coordinates,
    ) => Promise<readonly GeocodingResult[]>;
    readonly onProgress?: (event: AiGuideProgressEvent) => void;
  }): Promise<AiGuideImportResult> {
    const model = params.model.trim();
    if (model) {
      this.setPreferredModel(model);
    }

    params.onProgress?.({
      phase: "extracting",
      completed: 0,
      total: 1,
    });

    const extracted = await this.ollamaClient.extractTravelGuidePlaces({
      model,
      text: params.text,
      imagesBase64: params.imagesBase64,
      locale: params.locale,
      regionHint: params.regionHint,
    });

    const regionContext = extracted.regionContext || params.regionHint?.trim() || "";
    const regionPlan = regionContext
      ? analyzeGeocodingQuery(regionContext)
      : null;
    const regionBias = regionPlan?.targetBiasCenter ?? params.viewportCenter;

    const candidates: AiGuideImportCandidate[] = [];
    const total = extracted.items.length;

    for (let index = 0; index < total; index += 1) {
      const item = extracted.items[index]!;
      params.onProgress?.({
        phase: "geocoding",
        completed: index,
        total,
        currentItemName: item.name,
      });

      const hits = await this.geocodeExtractedItem(
        item.name,
        item.areaHint,
        regionContext,
        regionBias,
        params.locale,
        params.searchPlaces,
      );

      const primaryHit = hits[0] ?? null;
      const duplicateMatch = primaryHit
        ? findMatchingSavedPlace(
            [primaryHit.lng, primaryHit.lat],
            item.name,
            params.existingPlaces,
          )
        : null;

      const geocodeStatus: AiGuideImportCandidate["geocodeStatus"] =
        hits.length === 0
          ? "not_found"
          : hits.length === 1
            ? "matched"
            : "ambiguous";

      candidates.push({
        ...item,
        id: `ai-cand-${++this.candidateSeq}-${index}`,
        selected: hits.length > 0 && duplicateMatch === null,
        geocodeStatus,
        selectedCandidateIndex: 0,
        geocodeCandidates: hits,
        duplicatePlaceId: duplicateMatch?.id ?? null,
      });

      if (this.geocodeSpacingMs > 0 && index < total - 1) {
        await new Promise((resolve) => setTimeout(resolve, this.geocodeSpacingMs));
      }
    }

    params.onProgress?.({
      phase: "geocoding",
      completed: total,
      total,
    });

    return {
      regionContext,
      modelUsed: model,
      candidates,
    };
  }

  public async retryGeocodeCandidate(params: {
    readonly queryText: string;
    readonly regionContext?: string;
    readonly viewportCenter?: Coordinates;
    readonly locale: LocaleCode;
    readonly searchPlaces: (
      query: string,
      locale: LocaleCode,
      limit: number,
      biasCenter?: Coordinates,
    ) => Promise<readonly GeocodingResult[]>;
  }): Promise<readonly GeocodingResult[]> {
    const cleanQuery = params.queryText.trim();
    if (!cleanQuery) {
      return [];
    }
    const regionPlan = params.regionContext?.trim()
      ? analyzeGeocodingQuery(params.regionContext.trim())
      : null;
    const bias = regionPlan?.targetBiasCenter ?? params.viewportCenter;
    return this.geocodeExtractedItem(
      cleanQuery,
      "",
      params.regionContext?.trim() ?? "",
      bias,
      params.locale,
      params.searchPlaces,
    );
  }

  /**
   * Resolves an explicit or cached/auto-discovered local Ollama model name.
   */
  public async resolveActiveModel(explicitModel?: string): Promise<string> {
    const clean = explicitModel?.trim();
    if (clean) {
      this.setPreferredModel(clean);
      return clean;
    }
    if (this.preferredModel) {
      return this.preferredModel;
    }
    const status = await this.probeLocalOllama();
    if (!status.available || !status.selectedModel) {
      throw new Error(
        status.errorMessage ??
          "No local Ollama model available on localhost:11434.",
      );
    }
    return status.selectedModel;
  }

  /**
   * Analyzes the active itinerary (e.g. Day 1 / Day 2 or full workspace) via
   * local Ollama, maps insider tips back to saved place IDs for 1-click note
   * appending, and deterministically geocodes AI-recommended gap-fill stops.
   */
  public async adviseTripItinerary(params: {
    readonly model?: string;
    readonly targetPlaces: readonly PlaceFeature[];
    readonly existingPlaces: readonly PlaceFeature[];
    readonly activeFilterLabel?: string;
    readonly weatherSummary?: string;
    readonly locale: LocaleCode;
    readonly searchPlaces: (
      query: string,
      locale: LocaleCode,
      limit: number,
      biasCenter?: Coordinates,
    ) => Promise<readonly GeocodingResult[]>;
    readonly onProgress?: (event: AiGuideProgressEvent) => void;
  }): Promise<AiTripAdviceResult> {
    if (params.targetPlaces.length === 0) {
      throw new Error("No places in the active itinerary to analyze.");
    }

    const model = await this.resolveActiveModel(params.model);
    params.onProgress?.({
      phase: "extracting",
      completed: 0,
      total: 1,
    });

    const advice = await this.ollamaClient.generateTripAdvice({
      model,
      places: params.targetPlaces.map((place) => ({
        title: place.properties.title,
        city: place.properties.city,
        countryCode: place.properties.countryCode,
        category: place.properties.category,
        ...(place.properties.tripDay !== undefined
          ? { tripDay: place.properties.tripDay }
          : {}),
        tags: place.properties.tags,
        note: place.properties.markdownNote,
      })),
      activeFilterLabel: params.activeFilterLabel,
      weatherSummary: params.weatherSummary,
      locale: params.locale,
    });

    // Compute itinerary geographic centroid so recommended gap-fill stops ground locally
    let sumLng = 0;
    let sumLat = 0;
    for (const p of params.targetPlaces) {
      sumLng += p.geometry.coordinates[0];
      sumLat += p.geometry.coordinates[1];
    }
    const centroid: Coordinates = [
      sumLng / params.targetPlaces.length,
      sumLat / params.targetPlaces.length,
    ];
    const firstCity = params.targetPlaces[0]!.properties.city;
    const regionContext = params.activeFilterLabel
      ? `${firstCity} (${params.activeFilterLabel})`
      : firstCity;

    // Map each place tip back to the user's saved PlaceFeature ID
    const mappedTips = advice.placeTips.map((tipItem) => {
      const normTipTitle = tipItem.placeTitle.trim().toLowerCase();
      const matched =
        params.targetPlaces.find(
          (p) => p.properties.title.trim().toLowerCase() === normTipTitle,
        ) ??
        params.targetPlaces.find((p) => {
          const t = p.properties.title.trim().toLowerCase();
          return t.includes(normTipTitle) || normTipTitle.includes(t);
        }) ??
        null;
      return {
        ...tipItem,
        matchedPlaceId: matched?.id ?? null,
      };
    });

    // Deterministically geocode AI-recommended gap-fill stops (zero hallucinated coords!)
    const recommendedCandidates: AiGuideImportCandidate[] = [];
    const totalRecs = advice.recommendedStops.length;
    for (let i = 0; i < totalRecs; i += 1) {
      const stop = advice.recommendedStops[i]!;
      params.onProgress?.({
        phase: "geocoding",
        completed: i,
        total: totalRecs,
        currentItemName: stop.name,
      });

      const hits = await this.geocodeExtractedItem(
        stop.name,
        stop.areaHint || firstCity,
        firstCity,
        centroid,
        params.locale,
        params.searchPlaces,
      );
      const primaryHit = hits[0] ?? null;
      const duplicateMatch = primaryHit
        ? findMatchingSavedPlace(
            [primaryHit.lng, primaryHit.lat],
            stop.name,
            params.existingPlaces,
          )
        : null;

      recommendedCandidates.push({
        id: `ai-rec-${++this.candidateSeq}-${i}`,
        name: stop.name,
        areaHint: stop.areaHint || firstCity,
        category: stop.category,
        ...(stop.suggestedDay !== undefined
          ? { suggestedDay: stop.suggestedDay }
          : {}),
        note: stop.reason,
        confidence: "high",
        selected: hits.length > 0 && duplicateMatch === null,
        geocodeStatus:
          hits.length === 0
            ? "not_found"
            : hits.length === 1
              ? "matched"
              : "ambiguous",
        selectedCandidateIndex: 0,
        geocodeCandidates: hits,
        duplicatePlaceId: duplicateMatch?.id ?? null,
      });

      if (this.geocodeSpacingMs > 0 && i < totalRecs - 1) {
        await new Promise((resolve) => setTimeout(resolve, this.geocodeSpacingMs));
      }
    }

    params.onProgress?.({
      phase: "geocoding",
      completed: totalRecs,
      total: totalRecs,
    });

    return {
      ...advice,
      placeTips: mappedTips,
      modelUsed: model,
      regionContext,
      recommendedCandidates,
    };
  }

  /**
   * Generates a concise single-place travel detail brief via local Ollama
   * (cached in memory for 15 minutes per model + place).
   */
  public async enrichSinglePlaceDetail(params: {
    readonly model?: string;
    readonly title: string;
    readonly address?: string;
    readonly city?: string;
    readonly countryCode?: string;
    readonly category?: PlaceCategory;
    readonly existingNote?: string;
    readonly nearbySavedTitles?: readonly string[];
    readonly locale: LocaleCode;
    readonly forceRefresh?: boolean;
  }): Promise<AiPlaceDetailBrief> {
    const model = await this.resolveActiveModel(params.model);
    const cacheKey = `${model}:${params.locale}:${params.countryCode ?? ""}:${params.title.trim().toLowerCase()}`;
    const now = Date.now();
    if (!params.forceRefresh) {
      const cached = this.placeBriefCache.get(cacheKey);
      if (cached && now - cached.cachedAtMs < 15 * 60 * 1000) {
        return cached.brief;
      }
    }

    const brief = await this.ollamaClient.generatePlaceDetailBrief({
      model,
      title: params.title,
      address: params.address,
      city: params.city,
      countryCode: params.countryCode,
      category: params.category,
      existingNote: params.existingNote,
      nearbySavedTitles: params.nearbySavedTitles,
      locale: params.locale,
    });

    this.placeBriefCache.set(cacheKey, { brief, cachedAtMs: Date.now() });
    return brief;
  }

  private async geocodeExtractedItem(
    name: string,
    areaHint: string,
    regionContext: string,
    regionBias: Coordinates | undefined,
    locale: LocaleCode,
    searchPlaces: (
      query: string,
      locale: LocaleCode,
      limit: number,
      biasCenter?: Coordinates,
    ) => Promise<readonly GeocodingResult[]>,
  ): Promise<readonly GeocodingResult[]> {
    const areaPlan = areaHint ? analyzeGeocodingQuery(areaHint) : null;
    const effectiveBias = areaPlan?.targetBiasCenter ?? regionBias;

    const queryAttempts: string[] = [];
    const pushAttempt = (q: string) => {
      const clean = q.replace(/\s+/g, " ").trim();
      if (
        clean.length >= 2 &&
        !queryAttempts.some((existing) => existing.toLowerCase() === clean.toLowerCase())
      ) {
        queryAttempts.push(clean);
      }
    };

    if (areaHint && !name.toLowerCase().includes(areaHint.toLowerCase())) {
      pushAttempt(`${areaHint} ${name}`);
    } else if (
      regionContext &&
      !name.toLowerCase().includes(regionContext.toLowerCase())
    ) {
      pushAttempt(`${regionContext} ${name}`);
    }
    pushAttempt(name);

    for (const attempt of queryAttempts) {
      try {
        const hits = await searchPlaces(attempt, locale, 5, effectiveBias);
        if (hits.length > 0) {
          return hits;
        }
      } catch {
        // Continue to next candidate query gracefully
      }
    }

    return [];
  }

  private readStoredModel(): string | null {
    if (!this.storage) {
      return null;
    }
    try {
      const raw = this.storage.getItem(OLLAMA_MODEL_STORAGE_KEY);
      return raw && raw.trim().length > 0 ? raw.trim() : null;
    } catch {
      return null;
    }
  }
}
