import type { CameraTarget, ProjectionMode } from "../domain/types.ts";

/**
 * Free, open-source vector basemap style (no API key required) with full multilingual
 * OpenStreetMap name attributes and 2D/3D Globe support.
 */
export const MAP_BASEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/dark";

/**
 * Bundled offline world country boundaries GeoJSON served from public/geo/.
 */
export const WORLD_COUNTRIES_GEOJSON_URL = "/geo/world-countries.geojson";

/**
 * Local CJK/Japanese/Korean font fallback stack preventing missing glyph tofu
 * boxes on Traditional Chinese, Japanese Hiragana/Katakana, and Korean Hangul
 * labels across macOS/iOS WKWebView, Safari, Chrome, and Windows.
 */
export const LOCAL_IDEOGRAPH_FONT_FAMILY =
  "'Hiragino Sans', 'PingFang TC', 'Apple SD Gothic Neo', 'Noto Sans TC', 'Noto Sans JP', 'Noto Sans KR', 'Microsoft JhengHei', sans-serif";

/**
 * Canonical glyph font stack hosted by OpenFreeMap styles (`tiles.openfreemap.org`).
 */
export const DEFAULT_BASEMAP_TEXT_FONT: readonly string[] = [
  "Noto Sans Regular",
];

/**
 * Resolves the active basemap's hosted symbol `text-font` stack so custom symbol
 * layers avoid MapLibre's unhosted default (`Open Sans Regular`) and inherit the
 * basemap's native macOS/iOS CJK+Kana+Hangul fallback cascade.
 */
export function resolveBasemapTextFont(
  map:
    | {
        getStyle?: () =>
          | {
              readonly layers?: ReadonlyArray<{
                readonly id: string;
                readonly type: string;
                readonly layout?: Readonly<Record<string, unknown>>;
              }>;
            }
          | undefined;
      }
    | null
    | undefined,
): string[] {
  const layers = map?.getStyle?.()?.layers ?? [];
  for (const layer of layers) {
    if (
      layer.type !== "symbol" ||
      layer.id.startsWith(CUSTOM_LAYER_ID_PREFIX) ||
      layer.id.startsWith("orbis-")
    ) {
      continue;
    }
    const rawFont = layer.layout?.["text-font"];
    if (
      Array.isArray(rawFont) &&
      rawFont.length > 0 &&
      rawFont.every(
        (entry): entry is string =>
          typeof entry === "string" && entry.trim().length > 0,
      )
    ) {
      return [...rawFont];
    }
  }
  return [...DEFAULT_BASEMAP_TEXT_FONT];
}

export const DEFAULT_PROJECTION_MODE: ProjectionMode = "globe";

export const DEFAULT_WORLD_CAMERA: CameraTarget = {
  center: [15.0, 22.0],
  zoom: 1.6,
  pitch: 0,
  bearing: 0,
  durationMs: 1200,
};

export const CUSTOM_LAYER_ID_PREFIX = "my-world-map-";
export const CHOROPLETH_SOURCE_ID = "my-world-map-countries-choropleth";
export const CHOROPLETH_FILL_LAYER_ID = "my-world-map-countries-fill";
export const CHOROPLETH_OUTLINE_LAYER_ID = "my-world-map-countries-outline";

export const PLACES_SOURCE_ID = "my-world-map-places";
export const PLACES_GLOW_LAYER_ID = "my-world-map-places-glow";
export const PLACES_CIRCLE_LAYER_ID = "my-world-map-places-circle";
export const PLACES_SELECTED_RING_LAYER_ID = "my-world-map-places-selected-ring";
export const PLACES_LABEL_LAYER_ID = "my-world-map-places-label";

export const WORKSPACE_TRACKS_SOURCE_ID = "my-world-map-workspace-tracks";
export const WORKSPACE_TRACKS_GLOW_LAYER_ID = "workspace-tracks-glow-layer";
export const WORKSPACE_TRACKS_LAYER_ID = "workspace-tracks-layer";

export const PLACE_COLORS = {
  visited: "#34d399",
  wishlist: "#fbbf24",
  stroke: "#020617",
  selectedRing: "#38bdf8",
  labelText: "#e2e8f0",
  labelHalo: "#020617",
} as const;
