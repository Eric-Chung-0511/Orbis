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
 * Local CJK font fallback stack preventing missing glyph boxes on Traditional Chinese labels.
 */
export const LOCAL_IDEOGRAPH_FONT_FAMILY =
  "'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";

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
