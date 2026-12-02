import type { LocaleCode } from "../domain/types.ts";
import { CUSTOM_LAYER_ID_PREFIX } from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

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
   * Builds a MapLibre `coalesce` expression prioritizing Traditional Chinese
   * (`name:zh-Hant -> name:zh-TW -> name:zh -> name`) for `zh-TW` and English
   * (`name:en -> name:latin -> name`) for `en`.
   */
  public buildLocalizedTextFieldExpression(locale: LocaleCode): unknown[] {
    if (locale === "zh-TW") {
      return [
        "coalesce",
        ["get", "name:zh-Hant"],
        ["get", "name:zh-TW"],
        ["get", "name:zh"],
        ["get", "name"],
      ];
    }

    return [
      "coalesce",
      ["get", "name:en"],
      ["get", "name:latin"],
      ["get", "name"],
    ];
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
