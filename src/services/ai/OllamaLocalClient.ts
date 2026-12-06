import {
  buildOllamaLocalUrl,
  parseAiGuideExtractionJson,
  parseAiPlaceDetailBriefJson,
  parseAiTripAdviceJson,
  validateOllamaLocalPath,
  type AiGuideExtractionPayload,
  type AiPlaceDetailBrief,
  type AiTripAdvicePayload,
  type AllowedOllamaLocalPath,
  type AppMode,
  type LocaleCode,
  type OllamaModelInfo,
  type PlaceCategory,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

export interface OllamaLocalClientOptions {
  readonly appMode?: AppMode;
  readonly isTauriRuntime?: boolean;
  readonly proxyEndpoint?: string;
  readonly probeTimeoutMs?: number;
  readonly inferenceTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
}

interface OllamaTagModelRaw {
  readonly name?: string;
  readonly size?: number;
  readonly details?: {
    readonly family?: string;
    readonly families?: readonly string[];
    readonly parameter_size?: string;
  };
}

interface OllamaTagsResponseRaw {
  readonly models?: readonly OllamaTagModelRaw[];
}

interface OllamaShowResponseRaw {
  readonly capabilities?: readonly string[];
  readonly details?: {
    readonly family?: string;
    readonly families?: readonly string[];
    readonly parameter_size?: string;
  };
  readonly model_info?: Readonly<Record<string, unknown>>;
}

interface OllamaChatResponseRaw {
  readonly message?: {
    readonly role?: string;
    readonly content?: string;
  };
  readonly response?: string;
}

const VISION_MODEL_NAME_HINT_REGEX =
  /(?:^|[-_.:/])(vl|vision|llava|minicpm-v|pixtral|moondream|bakllava|internvl|qwen2\.5vl|qwen3-vl|qwen3\.5|qwen3\.8|gemma3|mistral-small3\.1)/i;

function inferVisionSupportFromMetadata(
  name: string,
  details?: {
    readonly family?: string;
    readonly families?: readonly string[];
  },
  showData?: OllamaShowResponseRaw | null,
): boolean {
  if (Array.isArray(showData?.capabilities)) {
    if (
      showData.capabilities.some(
        (cap) => typeof cap === "string" && cap.toLowerCase() === "vision",
      )
    ) {
      return true;
    }
  }
  if (showData?.model_info && typeof showData.model_info === "object") {
    const infoKeys = Object.keys(showData.model_info);
    if (infoKeys.some((k) => k.includes("vision") || k.includes("mmproj"))) {
      return true;
    }
  }
  const families = [
    ...(details?.families ?? []),
    ...(showData?.details?.families ?? []),
    details?.family ?? "",
    showData?.details?.family ?? "",
  ]
    .join(" ")
    .toLowerCase();
  if (/(clip|mllama|qwen25vl|qwen3vl|vision|siglip|gemma3)/.test(families)) {
    return true;
  }
  return VISION_MODEL_NAME_HINT_REGEX.test(name);
}

/**
 * Layer 3 Specialized Service Tool:
 * Strictly localhost-only (`http://localhost:11434`) Ollama client for desktop
 * Studio mode. Routes through Tauri Rust IPC (`ollama_local_request`) in desktop
 * builds (eliminating macOS CORS / OLLAMA_ORIGINS friction) or Vite Dev Server
 * `/api/ollama` local proxy in Web Dev studio mode. Permanently disabled in
 * `viewer` and `pwa` modes; zero external network requests, zero paid API keys.
 */
export class OllamaLocalClient {
  private readonly appMode: AppMode;
  private readonly isTauriRuntimeOverride?: boolean;
  private readonly proxyEndpoint: string;
  private readonly probeTimeoutMs: number;
  private readonly inferenceTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;

  public constructor(options: OllamaLocalClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.isTauriRuntimeOverride = options.isTauriRuntime;
    this.proxyEndpoint = options.proxyEndpoint ?? "/api/ollama";
    this.probeTimeoutMs = options.probeTimeoutMs ?? 4_000;
    this.inferenceTimeoutMs = options.inferenceTimeoutMs ?? 180_000;
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tauriInvokeImpl = options.tauriInvokeImpl;
  }

  public isSupportedRuntime(): boolean {
    return this.appMode === "studio";
  }

  public async listInstalledModels(): Promise<readonly OllamaModelInfo[]> {
    if (!this.isSupportedRuntime()) {
      throw new Error(
        "Local Ollama AI integration is only available in desktop Studio mode.",
      );
    }

    const raw = (await this.requestLocalOllama(
      "/api/tags",
      "GET",
      undefined,
      this.probeTimeoutMs,
    )) as OllamaTagsResponseRaw;

    const rawModels = Array.isArray(raw?.models) ? raw.models : [];
    const results: OllamaModelInfo[] = [];

    for (const entry of rawModels) {
      const name = typeof entry?.name === "string" ? entry.name.trim() : "";
      if (!name) {
        continue;
      }

      let showData: OllamaShowResponseRaw | null = null;
      try {
        showData = (await this.requestLocalOllama(
          "/api/show",
          "POST",
          { name },
          this.probeTimeoutMs,
        )) as OllamaShowResponseRaw;
      } catch {
        showData = null;
      }

      const supportsVision = inferVisionSupportFromMetadata(
        name,
        entry.details,
        showData,
      );
      results.push({
        name,
        ...(typeof entry.size === "number" && Number.isFinite(entry.size)
          ? { sizeBytes: entry.size }
          : {}),
        ...(entry.details?.parameter_size
          ? { parameterSize: entry.details.parameter_size }
          : {}),
        ...(entry.details?.family ? { family: entry.details.family } : {}),
        supportsVision,
      });
    }

    return results;
  }

  public async extractTravelGuidePlaces(params: {
    readonly model: string;
    readonly text: string;
    readonly imagesBase64?: readonly string[];
    readonly locale: LocaleCode;
    readonly regionHint?: string;
  }): Promise<AiGuideExtractionPayload> {
    if (!this.isSupportedRuntime()) {
      throw new Error(
        "Local Ollama AI integration is only available in desktop Studio mode.",
      );
    }

    const cleanModel = params.model.trim();
    if (!cleanModel) {
      throw new Error("Please select an installed local Ollama model first.");
    }

    const cleanText = params.text.trim();
    const images = (params.imagesBase64 ?? [])
      .map((img) => img.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").trim())
      .filter((img) => img.length > 0)
      .slice(0, 4);

    if (cleanText.length === 0 && images.length === 0) {
      throw new Error(
        "Provide travel guide text or at least one screenshot before extracting places.",
      );
    }

    const systemPrompt = [
      "You are Orbis Local Travel Guide Extractor.",
      "Extract real, mappable travel places (shops, malls, restaurants, cafes, landmarks, shrines, museums, stations, hotels) from the user's travel notes and/or screenshots.",
      "RULES:",
      "1. Output ONLY strict valid JSON matching this schema:",
      '   {"regionContext": "Country City District", "items": [{"name": "Venue Name", "areaHint": "District/City", "category": "landmark|cafe|travel|tech_hub|personal", "suggestedDay": 1, "note": "Concise tip", "confidence": "high|medium|low"}]}',
      "2. NEVER output or invent latitude/longitude coordinates.",
      "3. Keep venue names searchable on OpenStreetMap (preserve official brand/store name + branch if mentioned; do not invent branch names).",
      "4. Category mapping: restaurants/ramen/cafes/bars/desserts -> 'cafe'; malls/shops/shrines/parks/museums/landmarks -> 'landmark'; hotels/stations/airports -> 'travel'.",
      params.locale === "zh-TW"
        ? "5. Write `regionContext` and `note` concisely in Taiwan Traditional Chinese (繁體中文). Omit `suggestedDay` if no day number is mentioned."
        : "5. Write `regionContext` and `note` concisely in English. Omit `suggestedDay` if no day number is mentioned.",
      "6. If an image shows only unlabeled food or scenery with no recognizable venue name or landmark, return an empty items array [].",
    ].join("\n");

    const userPromptParts: string[] = [];
    if (params.regionHint?.trim()) {
      userPromptParts.push(`Current map region hint: ${params.regionHint.trim()}`);
    }
    if (cleanText) {
      userPromptParts.push(`Travel guide text:\n${cleanText.slice(0, 8_000)}`);
    } else {
      userPromptParts.push(
        "Extract every recognizable venue, restaurant, shop, or landmark from the attached screenshot(s) into the required JSON format.",
      );
    }

    const payload = {
      model: cleanModel,
      stream: false,
      format: "json",
      options: {
        temperature: 0.1,
      },
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: userPromptParts.join("\n\n"),
          ...(images.length > 0 ? { images } : {}),
        },
      ],
    };

    const raw = (await this.requestLocalOllama(
      "/api/chat",
      "POST",
      payload,
      this.inferenceTimeoutMs,
    )) as OllamaChatResponseRaw;

    const rawContent = raw?.message?.content ?? raw?.response ?? "";
    return parseAiGuideExtractionJson(rawContent);
  }

  public async generateTripAdvice(params: {
    readonly model: string;
    readonly places: ReadonlyArray<{
      readonly title: string;
      readonly city: string;
      readonly countryCode: string;
      readonly category: PlaceCategory;
      readonly tripDay?: number;
      readonly tags: readonly string[];
      readonly note: string;
    }>;
    readonly activeFilterLabel?: string;
    readonly weatherSummary?: string;
    readonly locale: LocaleCode;
  }): Promise<AiTripAdvicePayload> {
    if (!this.isSupportedRuntime()) {
      throw new Error(
        "Local Ollama AI integration is only available in desktop Studio mode.",
      );
    }
    const cleanModel = params.model.trim();
    if (!cleanModel) {
      throw new Error("Please select an installed local Ollama model first.");
    }
    if (params.places.length === 0) {
      throw new Error("Add at least one place before running itinerary advice.");
    }

    const langRule =
      params.locale === "zh-TW"
        ? "Write ALL natural-language fields in Taiwan Traditional Chinese (繁體中文) tailored for Taiwanese travelers."
        : "Write ALL natural-language fields concisely in English.";

    const systemPrompt = [
      "You are Orbis Local Travel Itinerary Advisor.",
      "Analyze the user's real saved trip spots and provide actionable route pacing, weather backup tips, insider notes per stop, and 2-4 real nearby gap-fill recommendations (e.g., lunch/cafe/scenic stop along the same corridor).",
      "RULES:",
      "1. Output ONLY strict valid JSON matching this schema:",
      '   {"summary": "...", "scheduleAdvice": ["...", "..."], "weatherAdvice": "...", "placeTips": [{"placeTitle": "Exact Title From Input", "tip": "..."}], "recommendedStops": [{"name": "Real OSM-Searchable Venue Name", "areaHint": "District/City", "category": "cafe|landmark|travel", "suggestedDay": 1, "reason": "..."}]}',
      "2. NEVER fabricate coordinates, exact current store prices, or uncertain live business hours.",
      "3. In `placeTips`, reuse the exact `placeTitle` from the user's itinerary list so tips map cleanly back to their saved pins.",
      "4. In `recommendedStops`, recommend ONLY famous, real, verifiable venues located along the same neighborhood/corridor as the user's itinerary (do NOT repeat places already in their list).",
      `5. ${langRule}`,
    ].join("\n");

    const itineraryLines = params.places.slice(0, 20).map((p, idx) => {
      const dayLabel = p.tripDay ? `Day ${p.tripDay}` : "";
      const tagsText = p.tags.length > 0 ? ` [${p.tags.join(", ")}]` : "";
      const noteText = p.note.trim() ? ` — Note: ${p.note.trim().slice(0, 120)}` : "";
      return `${idx + 1}. ${p.title} (${p.city}, ${p.countryCode}, ${p.category}${dayLabel ? `, ${dayLabel}` : ""})${tagsText}${noteText}`;
    });

    const userPromptParts = [
      params.activeFilterLabel
        ? `Active Itinerary View: ${params.activeFilterLabel}`
        : "Active Itinerary View: Full Workspace",
      `Saved Stops:\n${itineraryLines.join("\n")}`,
    ];
    if (params.weatherSummary?.trim()) {
      userPromptParts.push(`Forecast Context: ${params.weatherSummary.trim()}`);
    }

    const raw = (await this.requestLocalOllama(
      "/api/chat",
      "POST",
      {
        model: cleanModel,
        stream: false,
        format: "json",
        options: { temperature: 0.25 },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPromptParts.join("\n\n") },
        ],
      },
      this.inferenceTimeoutMs,
    )) as OllamaChatResponseRaw;

    const rawContent = raw?.message?.content ?? raw?.response ?? "";
    return parseAiTripAdviceJson(rawContent);
  }

  public async generatePlaceDetailBrief(params: {
    readonly model: string;
    readonly title: string;
    readonly address?: string;
    readonly city?: string;
    readonly countryCode?: string;
    readonly category?: PlaceCategory;
    readonly existingNote?: string;
    readonly nearbySavedTitles?: readonly string[];
    readonly locale: LocaleCode;
  }): Promise<AiPlaceDetailBrief> {
    if (!this.isSupportedRuntime()) {
      throw new Error(
        "Local Ollama AI integration is only available in desktop Studio mode.",
      );
    }
    const cleanModel = params.model.trim();
    if (!cleanModel) {
      throw new Error("Please select an installed local Ollama model first.");
    }

    const defaultCaveat =
      params.locale === "zh-TW"
        ? "由本機 Ollama AI 整理供旅遊參考，最新營業時間與公休日請以官網或 Google 地圖為準。"
        : "Generated locally by Ollama for travel reference; verify live hours via official site or Google Maps.";

    const langRule =
      params.locale === "zh-TW"
        ? "Write ALL fields concisely in Taiwan Traditional Chinese (繁體中文) tailored for Taiwanese travelers."
        : "Write ALL fields concisely in English.";

    const systemPrompt = [
      "You are Orbis Local Travel Concierge.",
      "Generate a concise, high-signal travel detail brief for a single venue/landmark.",
      "RULES:",
      "1. Output ONLY strict valid JSON matching this schema:",
      '   {"overview": "1-2 sentence orientation", "highlights": ["highlight 1", "highlight 2", "highlight 3"], "transitAndTimingTip": "Best time to go, crowd avoidance, exit/access tip", "nearbyPairingTip": "How to pair with nearby areas or user saved spots", "caveat": "Short accuracy caveat"}',
      "2. Be honest if it is a small local venue; focus on neighborhood vibe, access, and practical tips rather than inventing fake floor numbers or prices.",
      `3. ${langRule}`,
    ].join("\n");

    const lines = [
      `Place: ${params.title}`,
      params.city || params.countryCode
        ? `Location: ${[params.city, params.countryCode].filter(Boolean).join(", ")}`
        : "",
      params.address ? `Address: ${params.address}` : "",
      params.category ? `Category: ${params.category}` : "",
      params.existingNote?.trim()
        ? `User's existing note: ${params.existingNote.trim().slice(0, 200)}`
        : "",
      params.nearbySavedTitles && params.nearbySavedTitles.length > 0
        ? `User's nearby saved spots: ${params.nearbySavedTitles.join(", ")}`
        : "",
    ].filter(Boolean);

    const raw = (await this.requestLocalOllama(
      "/api/chat",
      "POST",
      {
        model: cleanModel,
        stream: false,
        format: "json",
        options: { temperature: 0.25 },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: lines.join("\n") },
        ],
      },
      this.inferenceTimeoutMs,
    )) as OllamaChatResponseRaw;

    const rawContent = raw?.message?.content ?? raw?.response ?? "";
    const parsed = parseAiPlaceDetailBriefJson(rawContent, defaultCaveat);
    return {
      ...parsed,
      modelUsed: cleanModel,
    };
  }

  private isTauriEnvironment(): boolean {
    return (
      this.isTauriRuntimeOverride ?? StorageAdapterFactory.isTauriEnvironment()
    );
  }

  private async resolveTauriInvoke(): Promise<
    <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>
  > {
    if (this.tauriInvokeImpl) {
      return this.tauriInvokeImpl;
    }
    const core = await import("@tauri-apps/api/core");
    return core.invoke;
  }

  private async requestLocalOllama(
    rawPath: AllowedOllamaLocalPath,
    method: "GET" | "POST",
    body: unknown,
    timeoutMs: number,
  ): Promise<unknown> {
    const validatedPath = validateOllamaLocalPath(rawPath);
    // Double-verify canonical localhost URL construction
    buildOllamaLocalUrl(validatedPath);

    if (this.isTauriEnvironment()) {
      const invoke = await this.resolveTauriInvoke();
      const bodyJson = body !== undefined ? JSON.stringify(body) : null;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        setTimeout(() => {
          reject(
            new Error(
              "Local Ollama request timed out. Ensure Ollama is running on localhost:11434.",
            ),
          );
        }, timeoutMs);
      });
      const text = await Promise.race([
        invoke<string>("ollama_local_request", {
          path: validatedPath,
          method,
          body: bodyJson,
        }),
        timeoutPromise,
      ]);
      return JSON.parse(text) as unknown;
    }

    const requestUrl = `${this.proxyEndpoint}?path=${encodeURIComponent(validatedPath)}`;
    if (
      !this.hasCustomFetch &&
      requestUrl.startsWith("/") &&
      typeof window === "undefined"
    ) {
      throw new Error(
        "Relative /api/ollama proxy is unavailable in headless Node runtime.",
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(requestUrl, {
        method,
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        ...(method === "POST" && body !== undefined
          ? { body: JSON.stringify(body) }
          : {}),
        signal: controller.signal,
      });
      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        throw new Error(
          errBody.trim() || `Local Ollama proxy returned HTTP ${response.status}.`,
        );
      }
      return (await response.json()) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }
}
