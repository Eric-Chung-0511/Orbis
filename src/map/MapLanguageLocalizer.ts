import type { AddLayerObject, FilterSpecification } from "maplibre-gl";
import {
  ENGLISH_SPEAKING_COUNTRY_CODES,
  NON_ENGLISH_SAME_SPELL_NAMES_ZH_TW,
  SIMPLIFIED_TO_TRADITIONAL_PLACE_OVERRIDES,
  type LocaleCode,
} from "../domain/index.ts";
import { CUSTOM_LAYER_ID_PREFIX, resolveBasemapTextFont } from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export const PLACE_BOROUGH_LAYER_ID = "orbis-place-borough";
export const PLACE_QUARTER_LAYER_ID = "orbis-place-quarter";

const SAME_SPELL_NON_ENGLISH_KEYS: readonly string[] = Object.keys(
  NON_ENGLISH_SAME_SPELL_NAMES_ZH_TW,
);

const SAME_SPELL_NON_ENGLISH_MATCH_PAIRS: readonly string[] = Object.entries(
  NON_ENGLISH_SAME_SPELL_NAMES_ZH_TW,
).flat();

const SIMPLIFIED_TO_TRADITIONAL_MATCH_PAIRS: readonly string[] = Object.entries(
  SIMPLIFIED_TO_TRADITIONAL_PLACE_OVERRIDES,
).flat();

/**
 * Shared MapLibre GL `text-field` expression builder for basemap labels and
 * native street POIs:
 * - `en`: English (`name:en -> name:latin -> name`).
 * - `zh-TW`:
 *   1. English-speaking countries (`iso_a2` in US/GB/CA/AU/NZ/IE) stay in English.
 *   2. Non-English cities/countries whose local `name` equals `name:en`
 *      (e.g. Paris, Berlin, Madrid, France) map directly to Traditional Chinese.
 *   3. Features whose local official `name` equals `name:en` (English-speaking
 *      cities, states, streets, and venues) remain in English.
 *   4. Non-English features with Chinese tags display Traditional Chinese
 *      (`name:zh-Hant -> name:zh-TW -> S2T(name:zh)`).
 *   5. Features in non-CJK, non-Latin scripts without Chinese tags (e.g. Korean
 *      Hangul roads/POIs, Thai, Arabic, Cyrillic, Greek) fall back to readable
 *      English/romanized labels (`name:en -> name:latin`) when available, while
 *      Taiwanese/Chinese, Japanese Kanji/Kana, and unique local venues without
 *      English tags preserve their original `name`.
 */
export function buildLocalizedMapTextFieldExpression(
  locale: LocaleCode,
): unknown[] {
  if (locale === "en") {
    return [
      "coalesce",
      ["get", "name:en"],
      ["get", "name:latin"],
      ["get", "name"],
    ];
  }

  const rawZhExpr = [
    "coalesce",
    ["get", "name:zh-Hant"],
    ["get", "name:zh-TW"],
    ["get", "name:zh"],
  ];

  const traditionalZhExpr = [
    "match",
    ["coalesce", rawZhExpr, ""],
    ...SIMPLIFIED_TO_TRADITIONAL_MATCH_PAIRS,
    rawZhExpr,
  ];

  const sameSpellZhExpr = [
    "match",
    ["coalesce", ["get", "name"], ""],
    ...SAME_SPELL_NON_ENGLISH_MATCH_PAIRS,
    ["coalesce", ["get", "name"], ""],
  ];

  const nameStrExpr = ["coalesce", ["get", "name"], ""];
  const isNonCjkNonLatinScriptExpr = [
    "any",
    ["all", [">=", nameStrExpr, "\uac00"], ["<=", nameStrExpr, "\ud7af"]],
    ["all", [">=", nameStrExpr, "\u0370"], ["<", nameStrExpr, "\u3000"]],
  ];

  return [
    "case",
    [
      "in",
      ["coalesce", ["get", "iso_a2"], ""],
      ["literal", [...ENGLISH_SPEAKING_COUNTRY_CODES]],
    ],
    ["coalesce", ["get", "name:en"], ["get", "name"]],
    [
      "in",
      ["coalesce", ["get", "name"], ""],
      ["literal", [...SAME_SPELL_NON_ENGLISH_KEYS]],
    ],
    sameSpellZhExpr,
    [
      "all",
      ["has", "name:en"],
      ["==", ["get", "name"], ["get", "name:en"]],
    ],
    ["coalesce", ["get", "name:en"], ["get", "name"]],
    [
      "any",
      ["has", "name:zh-Hant"],
      ["has", "name:zh-TW"],
      ["has", "name:zh"],
    ],
    ["coalesce", traditionalZhExpr, ["get", "name"]],
    [
      "all",
      isNonCjkNonLatinScriptExpr,
      ["any", ["has", "name:en"], ["has", "name:latin"]],
    ],
    ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]],
    ["get", "name"],
  ];
}

export interface LocalizableStyleLayer {
  readonly id: string;
  readonly type: string;
  readonly source?: string;
  readonly "source-layer"?: string;
  readonly filter?: unknown;
  readonly layout?: Record<string, unknown>;
}

export interface LocalizableMapLike {
  getStyle():
    | {
        readonly sources?: Readonly<Record<string, { readonly type?: string }>>;
        readonly layers?: readonly LocalizableStyleLayer[];
      }
    | undefined;
  getLayer?(layerId: string): unknown;
  addLayer?(layer: AddLayerObject, beforeId?: string): unknown;
  getLayoutProperty?(layerId: string, name: string): unknown;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
}

export interface LocalizableSurfaceLike {
  getMap(): LocalizableMapLike | null;
  isStyleReady(): boolean;
}

/**
 * Layer 3 Specialized Tool:
 * Dynamically rewrites vector basemap symbol layer `text-field` expressions so
 * geographic labels follow the active locale (Traditional Chinese or English),
 * and supplements missing OpenMapTiles `borough` / `quarter` place layers
 * (critical for Seoul districts/dongs and Tokyo neighborhoods).
 * Only MapEngineCoordinator is permitted to invoke this tool.
 */
export class MapLanguageLocalizer {
  private readonly surface: LocalizableSurfaceLike;
  private locale: LocaleCode;
  private localizedLayerIds: string[] | null = null;

  public constructor(
    surface: MapSurface | LocalizableSurfaceLike,
    initialLocale: LocaleCode = "zh-TW",
  ) {
    this.surface = surface;
    this.locale = initialLocale;
  }

  public getLocale(): LocaleCode {
    return this.locale;
  }

  public setLocale(locale: LocaleCode): void {
    this.locale = locale;
  }

  public resetTrackedLayers(): void {
    this.localizedLayerIds = null;
  }

  /**
   * Builds a MapLibre GL `text-field` expression keeping English-speaking
   * countries in English while converting non-English regions (Japan, Korea,
   * France, Germany, etc.) to Traditional Chinese (`zh-TW`) with readable
   * romanized fallback for non-CJK scripts and original-name preservation for
   * unique local venues.
   */
  public buildLocalizedTextFieldExpression(locale: LocaleCode): unknown[] {
    return buildLocalizedMapTextFieldExpression(locale);
  }

  /**
   * Applies the active (or provided) locale expression to all eligible basemap
   * symbol layers and ensures supplemental `borough` / `quarter` place layers
   * are mounted and localized. Returns the count of updated basemap layers.
   */
  public applyToMap(locale?: LocaleCode): number {
    if (locale) {
      this.locale = locale;
    }

    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return 0;
    }

    this.ensureSupplementalPlaceLayers(map);

    if (this.localizedLayerIds === null) {
      this.localizedLayerIds = this.discoverEligibleLabelLayers(map);
    }

    const expression = this.buildLocalizedTextFieldExpression(this.locale);
    let updatedCount = 0;

    for (const layerId of this.localizedLayerIds) {
      try {
        map.setLayoutProperty(layerId, "text-field", expression);
        updatedCount += 1;
      } catch (error) {
        console.warn(
          `Unable to localize map layer "${layerId}":`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    for (const supplementalId of [
      PLACE_BOROUGH_LAYER_ID,
      PLACE_QUARTER_LAYER_ID,
    ]) {
      if (typeof map.getLayer === "function" && map.getLayer(supplementalId)) {
        try {
          map.setLayoutProperty(supplementalId, "text-field", expression);
        } catch (error) {
          console.warn(
            `Unable to localize supplemental place layer "${supplementalId}":`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    }

    return updatedCount;
  }

  /**
   * OpenFreeMap `styles/dark` renders `suburb` and `neighbourhood` but omits
   * OpenMapTiles `place` classes `borough` (e.g. Seoul districts: 中區, 鍾路區, 江南區)
   * and `quarter` (e.g. Seoul dongs & Tokyo neighborhoods: 明洞, 黃鶴洞, 新橋, 銀座).
   * This injects lightweight localized symbol layers beneath major place labels
   * whenever the active vector style lacks them.
   */
  private ensureSupplementalPlaceLayers(map: LocalizableMapLike): void {
    if (
      typeof map.addLayer !== "function" ||
      typeof map.getLayer !== "function"
    ) {
      return;
    }

    const style = map.getStyle();
    const layers = style?.layers ?? [];
    const sourceId = this.resolvePlaceVectorSourceId(style, layers);
    if (!sourceId) {
      return;
    }

    const hasBasemapBorough = this.hasExistingPlaceClassLayer(layers, "borough");
    const hasBasemapQuarter = this.hasExistingPlaceClassLayer(layers, "quarter");
    const beforeId = this.findPlaceInsertionBeforeLayerId(layers);
    const expression = this.buildLocalizedTextFieldExpression(this.locale);

    if (!hasBasemapQuarter && !map.getLayer(PLACE_QUARTER_LAYER_ID)) {
      const quarterLayer: AddLayerObject = {
        id: PLACE_QUARTER_LAYER_ID,
        type: "symbol",
        source: sourceId,
        "source-layer": "place",
        minzoom: 12,
        maxzoom: 16,
        filter: [
          "all",
          ["match", ["geometry-type"], ["MultiPoint", "Point"], true, false],
          ["==", ["get", "class"], "quarter"],
        ] as FilterSpecification,
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": expression as never,
          "text-size": [
            "interpolate",
            ["linear"],
            ["zoom"],
            12,
            10.5,
            14,
            12,
            16,
            13,
          ],
          "text-max-width": 8,
          "text-padding": 5,
        },
        paint: {
          "text-color": "#b8c4d9",
          "text-halo-color": "rgba(10, 14, 24, 0.88)",
          "text-halo-width": 1.4,
          "text-halo-blur": 0.5,
        },
      };
      if (beforeId) {
        map.addLayer(quarterLayer, beforeId);
      } else {
        map.addLayer(quarterLayer);
      }
    }

    if (!hasBasemapBorough && !map.getLayer(PLACE_BOROUGH_LAYER_ID)) {
      const boroughLayer: AddLayerObject = {
        id: PLACE_BOROUGH_LAYER_ID,
        type: "symbol",
        source: sourceId,
        "source-layer": "place",
        minzoom: 10,
        maxzoom: 15.5,
        filter: [
          "all",
          ["match", ["geometry-type"], ["MultiPoint", "Point"], true, false],
          ["==", ["get", "class"], "borough"],
        ] as FilterSpecification,
        layout: {
          "text-font": resolveBasemapTextFont(map),
          "text-field": expression as never,
          "text-size": [
            "interpolate",
            ["linear"],
            ["zoom"],
            10,
            11.5,
            13,
            13.5,
            15,
            15,
          ],
          "text-max-width": 8,
          "text-padding": 4,
        },
        paint: {
          "text-color": "#d4dbe8",
          "text-halo-color": "rgba(10, 14, 24, 0.9)",
          "text-halo-width": 1.5,
          "text-halo-blur": 0.5,
        },
      };
      if (beforeId) {
        map.addLayer(boroughLayer, beforeId);
      } else {
        map.addLayer(boroughLayer);
      }
    }
  }

  private resolvePlaceVectorSourceId(
    style:
      | {
          readonly sources?: Readonly<Record<string, { readonly type?: string }>>;
        }
      | undefined,
    layers: readonly LocalizableStyleLayer[],
  ): string | null {
    const existingPlaceLayer = layers.find(
      (layer) =>
        layer["source-layer"] === "place" &&
        typeof layer.source === "string" &&
        layer.source.length > 0,
    );
    if (existingPlaceLayer?.source) {
      return existingPlaceLayer.source;
    }
    if (style?.sources?.["openmaptiles"]?.type === "vector") {
      return "openmaptiles";
    }
    return null;
  }

  private hasExistingPlaceClassLayer(
    layers: readonly LocalizableStyleLayer[],
    placeClass: "borough" | "quarter",
  ): boolean {
    const token = `"${placeClass}"`;
    return layers.some((layer) => {
      if (
        layer.type !== "symbol" ||
        layer["source-layer"] !== "place" ||
        layer.id.startsWith("orbis-")
      ) {
        return false;
      }
      if (!layer.filter) {
        return false;
      }
      try {
        return JSON.stringify(layer.filter).includes(token);
      } catch {
        return false;
      }
    });
  }

  private findPlaceInsertionBeforeLayerId(
    layers: readonly LocalizableStyleLayer[],
  ): string | undefined {
    const preferredAnchorIds = [
      "place_suburb",
      "place_city",
      "place_city_large",
      "place_state",
    ];
    for (const anchorId of preferredAnchorIds) {
      if (layers.some((layer) => layer.id === anchorId)) {
        return anchorId;
      }
    }
    const firstPlaceLayer = layers.find(
      (layer) =>
        layer.type === "symbol" &&
        layer["source-layer"] === "place" &&
        !layer.id.startsWith("orbis-"),
    );
    return firstPlaceLayer?.id;
  }

  private discoverEligibleLabelLayers(map: LocalizableMapLike): string[] {
    const style = map.getStyle();
    const layers = style?.layers ?? [];
    const eligible: string[] = [];

    for (const layer of layers) {
      if (layer.type !== "symbol") {
        continue;
      }
      if (
        layer.id.startsWith(CUSTOM_LAYER_ID_PREFIX) ||
        layer.id.startsWith("orbis-")
      ) {
        continue;
      }

      const textField =
        layer.layout?.["text-field"] ??
        (typeof map.getLayoutProperty === "function"
          ? map.getLayoutProperty(layer.id, "text-field")
          : undefined);

      if (this.isNameLabelField(textField)) {
        eligible.push(layer.id);
      }
    }

    return eligible;
  }

  private isNameLabelField(textField: unknown): boolean {
    if (textField === undefined || textField === null) {
      return false;
    }
    const serialized =
      typeof textField === "string" ? textField : JSON.stringify(textField);
    if (!serialized) {
      return false;
    }

    // Match layers referencing geographic names (e.g., name, name:latin, name:en, {name})
    // while leaving pure numeric shields (ref, housenumber, ele) untouched.
    return /\bname\b|name:|name_|\{name/i.test(serialized);
  }
}
