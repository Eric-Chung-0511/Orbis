import {
  ENGLISH_SPEAKING_COUNTRY_CODES,
  NON_ENGLISH_SAME_SPELL_NAMES_ZH_TW,
  SIMPLIFIED_TO_TRADITIONAL_PLACE_OVERRIDES,
  type LocaleCode,
} from "../domain/index.ts";
import { CUSTOM_LAYER_ID_PREFIX } from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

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
 *   4. All other non-English places (Japan, Korea, France, Germany, Taiwan, etc.)
 *      display Traditional Chinese (`name:zh-Hant -> name:zh-TW -> S2T(name:zh)`),
 *      preserving the original local `name` for unique shops without Chinese tags.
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
    ["get", "name"],
  ];
}

export interface LocalizableStyleLayer {
  readonly id: string;
  readonly type: string;
  readonly layout?: Record<string, unknown>;
}

export interface LocalizableMapLike {
  getStyle(): { readonly layers?: readonly LocalizableStyleLayer[] } | undefined;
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
 * geographic labels follow the active locale (Traditional Chinese or English).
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
   * France, Germany, etc.) to Traditional Chinese (`zh-TW`) with original-name
   * fallback for unique local venues.
   */
  public buildLocalizedTextFieldExpression(locale: LocaleCode): unknown[] {
    return buildLocalizedMapTextFieldExpression(locale);
  }

  /**
   * Applies the active (or provided) locale expression to all eligible basemap symbol layers.
   * Returns the count of updated layers.
   */
  public applyToMap(locale?: LocaleCode): number {
    if (locale) {
      this.locale = locale;
    }

    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return 0;
    }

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

    return updatedCount;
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
