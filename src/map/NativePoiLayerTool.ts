import {
  GeodesicGeometryTool,
  normalizeLocationCategory,
  type Coordinates,
  type LocaleCode,
  type NearbyIntentCategory,
  type NearbyPoiItem,
  type NearbyRadiusMeters,
} from "../domain/index.ts";
import {
  BUILDINGS_3D_FALLBACK_SOURCE_ID,
  BUILDINGS_3D_LAYER_ID,
  OPENFREEMAP_PLANET_SOURCE_URL,
} from "./Building3DLayerTool.ts";
import {
  CHOROPLETH_FILL_LAYER_ID,
  CHOROPLETH_OUTLINE_LAYER_ID,
  CUSTOM_LAYER_ID_PREFIX,
  PLACES_CIRCLE_LAYER_ID,
  PLACES_GLOW_LAYER_ID,
} from "./map-config.ts";
import { SATELLITE_RASTER_LAYER_ID } from "./SatelliteBasemapLayerTool.ts";
import { WAYBACK_RASTER_LAYER_ID } from "./WaybackLayerTool.ts";

export const NATIVE_POI_LABELS_LAYER_ID = "orbis-native-poi-labels";
export const NATIVE_POI_DOTS_LAYER_ID = "orbis-native-poi-dots";
export const NATIVE_POI_SOURCE_LAYER = "poi";
export const NATIVE_POI_MIN_ZOOM = 14.5;

const UNDERLAY_CUSTOM_LAYER_IDS = new Set<string>([
  BUILDINGS_3D_LAYER_ID,
  SATELLITE_RASTER_LAYER_ID,
  WAYBACK_RASTER_LAYER_ID,
  CHOROPLETH_FILL_LAYER_ID,
  CHOROPLETH_OUTLINE_LAYER_ID,
]);

export interface NativePoiStyleLayerLike {
  readonly id: string;
  readonly type: string;
  readonly source?: string;
  readonly "source-layer"?: string;
  readonly minzoom?: number;
  readonly layout?: Record<string, unknown>;
}

export interface NativePoiRenderedFeatureLike {
  readonly id?: string | number;
  readonly geometry?: {
    readonly type?: string;
    readonly coordinates?: unknown;
  };
  readonly properties?: Readonly<Record<string, unknown>> | null;
}

export interface NativePoiMapLike {
  getStyle():
    | {
        readonly sources?: Readonly<Record<string, { readonly type?: string }>>;
        readonly layers?: readonly NativePoiStyleLayerLike[];
      }
    | undefined;
  getSource(id: string): unknown;
  addSource(id: string, source: Record<string, unknown>): void;
  getLayer(id: string): unknown;
  addLayer(layer: Record<string, unknown>, beforeId?: string): void;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
  queryRenderedFeatures?(
    geometry?: unknown,
    options?: { readonly layers?: readonly string[] },
  ): readonly NativePoiRenderedFeatureLike[];
  querySourceFeatures?(
    sourceId: string,
    parameters?: { readonly sourceLayer?: string },
  ): readonly NativePoiRenderedFeatureLike[];
  getZoom?(): number;
  on?(type: string, layerId: string, listener: () => void): void;
  off?(type: string, layerId: string, listener: () => void): void;
  getCanvas?(): { style: { cursor: string } } | null;
}

const INTENT_VECTOR_CLASSES: Readonly<
  Record<Exclude<NearbyIntentCategory, "all">, ReadonlySet<string>>
> = {
  restaurant: new Set([
    "restaurant",
    "fast_food",
    "food_court",
    "food_and_drink",
    "bakery",
    "bar",
    "pub",
    "biergarten",
    "ice_cream",
    "bistro",
    "ramen",
    "sushi",
  ]),
  cafe: new Set([
    "cafe",
    "coffee",
    "coffee_shop",
    "tea",
    "bubble_tea",
    "bakery",
    "ice_cream",
  ]),
  convenience: new Set(["convenience", "grocery", "supermarket"]),
  mall: new Set([
    "mall",
    "department_store",
    "shopping_centre",
    "shopping_mall",
    "marketplace",
  ]),
  subway: new Set([
    "railway",
    "subway",
    "station",
    "subway_entrance",
    "halt",
    "tram_stop",
    "bus_station",
    "bus_stop",
    "ferry_terminal",
  ]),
  park: new Set([
    "park",
    "garden",
    "attraction",
    "viewpoint",
    "museum",
    "monument",
    "castle",
    "zoo",
    "aquarium",
    "theme_park",
    "playground",
    "nature_reserve",
  ]),
};

/**
 * Matches OpenMapTiles `poi` vector tile `class` / `subclass` attributes
 * against an Orbis NearbyDiscovery intent preset.
 */
export function matchesNativePoiIntent(
  rawClass: string,
  rawSubclass: string,
  intent: NearbyIntentCategory,
): boolean {
  const cls = rawClass.trim().toLowerCase();
  const sub = rawSubclass.trim().toLowerCase();
  if (!cls && !sub) {
    return false;
  }

  if (intent === "all") {
    return (
      INTENT_VECTOR_CLASSES.restaurant.has(cls) ||
      INTENT_VECTOR_CLASSES.restaurant.has(sub) ||
      INTENT_VECTOR_CLASSES.cafe.has(cls) ||
      INTENT_VECTOR_CLASSES.cafe.has(sub) ||
      INTENT_VECTOR_CLASSES.mall.has(cls) ||
      INTENT_VECTOR_CLASSES.mall.has(sub) ||
      INTENT_VECTOR_CLASSES.park.has(cls) ||
      INTENT_VECTOR_CLASSES.park.has(sub) ||
      INTENT_VECTOR_CLASSES.convenience.has(cls) ||
      INTENT_VECTOR_CLASSES.convenience.has(sub)
    );
  }

  const allowed = INTENT_VECTOR_CLASSES[intent];
  return allowed.has(cls) || allowed.has(sub);
}

function extractVectorPoiTitle(
  props: Readonly<Record<string, unknown>>,
  locale: LocaleCode,
): string | null {
  const keys =
    locale === "zh-TW"
      ? ["name:zh-Hant", "name:zh-TW", "name:zh", "name", "name:en", "name:latin"]
      : ["name:en", "name:latin", "name", "name:zh-Hant", "name:zh"];

  for (const key of keys) {
    const raw = props[key];
    if (typeof raw === "string" && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return null;
}

function extractPointCoordinates(
  feature: NativePoiRenderedFeatureLike,
): Coordinates | null {
  if (feature.geometry?.type !== "Point") {
    return null;
  }
  const coords = feature.geometry.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) {
    return null;
  }
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    lng < -180 ||
    lng > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return null;
  }
  return [Number(lng.toFixed(5)), Number(lat.toFixed(5))];
}

export interface NativePoiSurfaceLike {
  getMap(): NativePoiMapLike | null;
  isStyleReady(): boolean;
}

/**
 * Builds the localized `text-field` expression for native street POIs.
 * Traditional Chinese (`zh-TW`) prioritizes `name:zh-Hant -> name:zh -> name`;
 * English (`en`) prioritizes `name:en -> name:latin -> name`.
 */
export function buildNativePoiTextFieldExpression(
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

  return [
    "coalesce",
    ["get", "name:zh-Hant"],
    ["get", "name:zh"],
    ["get", "name"],
  ];
}

/**
 * Builds a category-weighted `symbol-sort-key` expression (lower = higher priority)
 * so transit hubs, shopping malls, and major corporate/public buildings win
 * label placement before smaller shops, while still respecting OpenMapTiles `rank`.
 */
export function buildNativePoiSortKeyExpression(): unknown[] {
  const categoryTierExpr = [
    "match",
    ["coalesce", ["get", "class"], ["get", "subclass"], ""],
    ["railway", "subway", "station", "aerodrome", "ferry_terminal"],
    1,
    [
      "mall",
      "department_store",
      "stadium",
      "attraction",
      "museum",
      "castle",
      "monument",
    ],
    2,
    [
      "office",
      "commercial",
      "building",
      "hospital",
      "college",
      "university",
      "park",
      "garden",
      "lodging",
      "hotel",
      "town_hall",
      "library",
    ],
    3,
    [
      "restaurant",
      "cafe",
      "fast_food",
      "food_and_drink",
      "bakery",
      "bar",
      "pub",
      "ice_cream",
      "biergarten",
    ],
    4,
    [
      "shop",
      "grocery",
      "supermarket",
      "convenience",
      "pharmacy",
      "bank",
      "clothing_store",
      "electronics",
      "books",
    ],
    5,
    6,
  ];

  return [
    "+",
    ["*", categoryTierExpr, 100],
    ["to-number", ["coalesce", ["get", "rank"], 50], 50],
  ];
}

/**
 * High-contrast dark-basemap text palette differentiated by POI category.
 */
export function buildNativePoiTextColorExpression(): unknown[] {
  return [
    "match",
    ["coalesce", ["get", "class"], ["get", "subclass"], ""],
    ["railway", "subway", "bus", "station", "ferry_terminal", "aerodrome"],
    "#7dd3fc",
    [
      "restaurant",
      "cafe",
      "fast_food",
      "food_and_drink",
      "bakery",
      "bar",
      "pub",
      "ice_cream",
      "biergarten",
    ],
    "#fde68a",
    [
      "shop",
      "grocery",
      "supermarket",
      "convenience",
      "mall",
      "department_store",
      "pharmacy",
      "bank",
      "clothing_store",
    ],
    "#fed7aa",
    [
      "park",
      "garden",
      "attraction",
      "museum",
      "library",
      "theatre",
      "cinema",
      "zoo",
    ],
    "#a7f3d0",
    "#f1f5f9",
  ];
}

/**
 * Matching subtle micro-dot color palette for street-level POI entrances.
 */
export function buildNativePoiDotColorExpression(): unknown[] {
  return [
    "match",
    ["coalesce", ["get", "class"], ["get", "subclass"], ""],
    ["railway", "subway", "bus", "station", "ferry_terminal", "aerodrome"],
    "#38bdf8",
    [
      "restaurant",
      "cafe",
      "fast_food",
      "food_and_drink",
      "bakery",
      "bar",
      "pub",
      "ice_cream",
      "biergarten",
    ],
    "#f59e0b",
    [
      "shop",
      "grocery",
      "supermarket",
      "convenience",
      "mall",
      "department_store",
      "pharmacy",
      "bank",
      "clothing_store",
    ],
    "#fb923c",
    [
      "park",
      "garden",
      "attraction",
      "museum",
      "library",
      "theatre",
      "cinema",
      "zoo",
    ],
    "#34d399",
    "#cbd5e1",
  ];
}

/**
 * Layer 3 Specialized Map Tool:
 * Unlocks and styles native OpenMapTiles vector `poi` labels (`orbis-native-poi-labels`)
 * and subtle entrance micro-dots (`orbis-native-poi-dots`) at street zoom (>= 14.5),
 * using 100% built-in vector tile data with zero external API calls.
 * Always inserts strictly beneath Orbis user pins and supports Tap-to-Inspect.
 * Only MapEngineCoordinator may invoke this tool.
 */
export class NativePoiLayerTool {
  private readonly surface: NativePoiSurfaceLike;
  private readonly geodesicTool = new GeodesicGeometryTool();
  private enabled: boolean;
  private locale: LocaleCode;
  private cursorListenersBound = false;
  private readonly handleMouseEnter = () => {
    const canvas = this.surface.getMap()?.getCanvas?.();
    if (canvas) {
      canvas.style.cursor = "pointer";
    }
  };
  private readonly handleMouseLeave = () => {
    const canvas = this.surface.getMap()?.getCanvas?.();
    if (canvas) {
      canvas.style.cursor = "";
    }
  };

  public constructor(
    surface: NativePoiSurfaceLike,
    options?: {
      readonly initialEnabled?: boolean;
      readonly initialLocale?: LocaleCode;
    },
  ) {
    this.surface = surface;
    this.enabled = options?.initialEnabled ?? true;
    this.locale = options?.initialLocale ?? "zh-TW";
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.applyToMap();
  }

  public getLocale(): LocaleCode {
    return this.locale;
  }

  public setLocale(locale: LocaleCode): void {
    this.locale = locale;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }
    if (map.getLayer(NATIVE_POI_LABELS_LAYER_ID)) {
      map.setLayoutProperty(
        NATIVE_POI_LABELS_LAYER_ID,
        "text-field",
        buildNativePoiTextFieldExpression(this.locale),
      );
    }
  }

  public reset(): void {
    this.cursorListenersBound = false;
  }

  public initializeLayers(): void {
    this.cursorListenersBound = false;
    this.applyToMap();
  }

  /**
   * Read-only local fallback: extracts already-loaded OpenMapTiles vector `poi`
   * features from the current MapLibre viewport with ZERO network requests,
   * filters by `intent` and `radiusMeters`, deduplicates by name, and returns
   * standard nearest-first `NearbyPoiItem[]`.
   */
  public queryVisibleNearbyPois(params: {
    readonly anchor: Coordinates;
    readonly radiusMeters: NearbyRadiusMeters;
    readonly intent: NearbyIntentCategory;
    readonly locale: LocaleCode;
    readonly maxResults?: number;
  }): NearbyPoiItem[] {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return [];
    }

    const rawFeatures: NativePoiRenderedFeatureLike[] = [];
    const activeLayers = [
      NATIVE_POI_LABELS_LAYER_ID,
      NATIVE_POI_DOTS_LAYER_ID,
    ].filter((id) => Boolean(map.getLayer(id)));

    if (
      activeLayers.length > 0 &&
      typeof map.queryRenderedFeatures === "function"
    ) {
      try {
        rawFeatures.push(
          ...map.queryRenderedFeatures(undefined, { layers: activeLayers }),
        );
      } catch {
        // Ignore transient style queries
      }
    }

    if (typeof map.querySourceFeatures === "function") {
      try {
        const style = map.getStyle();
        const sourceId = this.findExistingPoiVectorSourceId(style);
        if (sourceId && map.getSource(sourceId)) {
          rawFeatures.push(
            ...map.querySourceFeatures(sourceId, {
              sourceLayer: NATIVE_POI_SOURCE_LAYER,
            }),
          );
        }
      } catch {
        // Ignore transient tile query errors
      }
    }

    if (rawFeatures.length === 0) {
      return [];
    }

    const dedupedByTitle = new Map<string, NearbyPoiItem>();
    const maxItems = Math.max(1, params.maxResults ?? 40);

    for (const feature of rawFeatures) {
      const props = feature.properties;
      if (!props) {
        continue;
      }

      const rawClass = typeof props["class"] === "string" ? props["class"] : "";
      const rawSubclass =
        typeof props["subclass"] === "string" ? props["subclass"] : "";
      if (!matchesNativePoiIntent(rawClass, rawSubclass, params.intent)) {
        continue;
      }

      const title = extractVectorPoiTitle(props, params.locale);
      if (!title) {
        continue;
      }

      const coordinates = extractPointCoordinates(feature);
      if (!coordinates) {
        continue;
      }

      const distanceKm = this.geodesicTool.haversineDistanceKm(
        params.anchor,
        coordinates,
      );
      if (!Number.isFinite(distanceKm)) {
        continue;
      }
      const distanceMeters = Math.max(0, Math.round(distanceKm * 1000));
      if (distanceMeters > params.radiusMeters) {
        continue;
      }

      const osmValue = (rawSubclass || rawClass).trim() || undefined;
      const normalized = normalizeLocationCategory(
        undefined,
        osmValue,
        rawClass.trim() || undefined,
      );

      const candidate: NearbyPoiItem = {
        id: `vec-poi-${feature.id ?? `${coordinates[0]}-${coordinates[1]}`}`,
        title,
        coordinates,
        distanceMeters,
        isNearest: false,
        categoryLabel: normalized.label,
        suggestedCategory: normalized.suggestedCategory,
        intent: params.intent,
        ...(osmValue ? { osmValue } : {}),
      };

      const dedupeKey = title.toLowerCase();
      const existing = dedupedByTitle.get(dedupeKey);
      if (!existing || candidate.distanceMeters < existing.distanceMeters) {
        dedupedByTitle.set(dedupeKey, candidate);
      }
    }

    const sorted = [...dedupedByTitle.values()]
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, maxItems);

    return sorted.map((item, idx) => ({
      ...item,
      isNearest: idx === 0,
    }));
  }

  private findExistingPoiVectorSourceId(
    style:
      | {
          readonly sources?: Readonly<
            Record<string, { readonly type?: string }>
          >;
          readonly layers?: readonly NativePoiStyleLayerLike[];
        }
      | undefined,
  ): string | null {
    const existingPoiLayer = style?.layers?.find(
      (layer) =>
        layer["source-layer"] === NATIVE_POI_SOURCE_LAYER &&
        typeof layer.source === "string" &&
        layer.source.length > 0,
    );
    if (existingPoiLayer?.source) {
      return existingPoiLayer.source;
    }
    if (style?.sources?.["openmaptiles"]?.type === "vector") {
      return "openmaptiles";
    }
    if (style?.sources) {
      for (const [id, source] of Object.entries(style.sources)) {
        if (source?.type === "vector") {
          return id;
        }
      }
    }
    return null;
  }

  public applyToMap(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.suppressRawBasemapPoiLayers(map);
    this.ensureNativePoiLayers(map);

    const visibility = this.enabled ? "visible" : "none";
    if (map.getLayer(NATIVE_POI_DOTS_LAYER_ID)) {
      map.setLayoutProperty(NATIVE_POI_DOTS_LAYER_ID, "visibility", visibility);
    }
    if (map.getLayer(NATIVE_POI_LABELS_LAYER_ID)) {
      map.setLayoutProperty(
        NATIVE_POI_LABELS_LAYER_ID,
        "visibility",
        visibility,
      );
      map.setLayoutProperty(
        NATIVE_POI_LABELS_LAYER_ID,
        "text-field",
        buildNativePoiTextFieldExpression(this.locale),
      );
    }

    this.bindPointerCursor(map);
  }

  private ensureNativePoiLayers(map: NativePoiMapLike): void {
    const hasDots = Boolean(map.getLayer(NATIVE_POI_DOTS_LAYER_ID));
    const hasLabels = Boolean(map.getLayer(NATIVE_POI_LABELS_LAYER_ID));
    if (hasDots && hasLabels) {
      return;
    }

    const style = map.getStyle();
    const layers = style?.layers ?? [];
    const sourceId = this.resolvePoiVectorSourceId(map, style);
    const beforeId = this.findInsertionBeforeLayerId(layers);
    const visibility = this.enabled ? "visible" : "none";
    const nameFilter: unknown[] = [
      "any",
      ["has", "name:zh-Hant"],
      ["has", "name:zh-TW"],
      ["has", "name:zh"],
      ["has", "name:en"],
      ["has", "name:latin"],
      ["has", "name"],
    ];

    if (!hasDots) {
      const dotsLayerDef: Record<string, unknown> = {
        id: NATIVE_POI_DOTS_LAYER_ID,
        type: "circle",
        source: sourceId,
        "source-layer": NATIVE_POI_SOURCE_LAYER,
        minzoom: NATIVE_POI_MIN_ZOOM,
        filter: nameFilter,
        layout: {
          visibility,
        },
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            NATIVE_POI_MIN_ZOOM,
            2.2,
            16.5,
            3.2,
            18,
            4,
          ],
          "circle-color": buildNativePoiDotColorExpression(),
          "circle-opacity": [
            "interpolate",
            ["linear"],
            ["zoom"],
            NATIVE_POI_MIN_ZOOM,
            0.72,
            15.5,
            0.92,
          ],
          "circle-stroke-color": "#090d16",
          "circle-stroke-width": 1.2,
        },
      };

      if (beforeId) {
        map.addLayer(dotsLayerDef, beforeId);
      } else {
        map.addLayer(dotsLayerDef);
      }
    }

    if (!hasLabels) {
      const labelsLayerDef: Record<string, unknown> = {
        id: NATIVE_POI_LABELS_LAYER_ID,
        type: "symbol",
        source: sourceId,
        "source-layer": NATIVE_POI_SOURCE_LAYER,
        minzoom: NATIVE_POI_MIN_ZOOM,
        filter: nameFilter,
        layout: {
          visibility,
          "text-field": buildNativePoiTextFieldExpression(this.locale),
          "text-size": [
            "interpolate",
            ["linear"],
            ["zoom"],
            NATIVE_POI_MIN_ZOOM,
            10.5,
            16,
            11.5,
            18,
            13,
          ],
          "text-anchor": "top",
          "text-offset": [0, 0.65],
          "text-max-width": 8.5,
          "text-padding": 4,
          "symbol-sort-key": buildNativePoiSortKeyExpression(),
          "text-allow-overlap": false,
          "text-ignore-placement": false,
          "icon-allow-overlap": false,
        },
        paint: {
          "text-color": buildNativePoiTextColorExpression(),
          "text-halo-color": "#090d16",
          "text-halo-width": 1.6,
          "text-halo-blur": 0.5,
          "text-opacity": [
            "interpolate",
            ["linear"],
            ["zoom"],
            NATIVE_POI_MIN_ZOOM,
            0.85,
            15.5,
            0.98,
          ],
        },
      };

      if (beforeId) {
        map.addLayer(labelsLayerDef, beforeId);
      } else {
        map.addLayer(labelsLayerDef);
      }
    }
  }

  /**
   * Hides raw built-in basemap `poi` layers so our styled `orbis-native-poi-labels`
   * layer controls collision sorting, contrast, and toggle visibility cleanly.
   */
  private suppressRawBasemapPoiLayers(map: NativePoiMapLike): void {
    const layers = map.getStyle()?.layers ?? [];
    for (const layer of layers) {
      if (
        layer.id === NATIVE_POI_LABELS_LAYER_ID ||
        layer.id === NATIVE_POI_DOTS_LAYER_ID ||
        layer.id.startsWith(CUSTOM_LAYER_ID_PREFIX)
      ) {
        continue;
      }
      if (layer["source-layer"] === NATIVE_POI_SOURCE_LAYER) {
        try {
          map.setLayoutProperty(layer.id, "visibility", "none");
        } catch {
          // Ignore non-toggleable style layers safely
        }
      }
    }
  }

  private resolvePoiVectorSourceId(
    map: NativePoiMapLike,
    style:
      | {
          readonly sources?: Readonly<
            Record<string, { readonly type?: string }>
          >;
          readonly layers?: readonly NativePoiStyleLayerLike[];
        }
      | undefined,
  ): string {
    const existingPoiLayer = style?.layers?.find(
      (layer) =>
        layer["source-layer"] === NATIVE_POI_SOURCE_LAYER &&
        typeof layer.source === "string" &&
        layer.source.length > 0,
    );
    if (existingPoiLayer?.source) {
      return existingPoiLayer.source;
    }

    if (style?.sources?.["openmaptiles"]?.type === "vector") {
      return "openmaptiles";
    }

    if (style?.sources) {
      for (const [id, source] of Object.entries(style.sources)) {
        if (source?.type === "vector") {
          return id;
        }
      }
    }

    if (!map.getSource(BUILDINGS_3D_FALLBACK_SOURCE_ID)) {
      map.addSource(BUILDINGS_3D_FALLBACK_SOURCE_ID, {
        type: "vector",
        url: OPENFREEMAP_PLANET_SOURCE_URL,
      });
    }
    return BUILDINGS_3D_FALLBACK_SOURCE_ID;
  }

  /**
   * Inserts native POI layers strictly beneath Orbis interactive overlays and
   * user place pins while staying above satellite imagery and 3D buildings.
   */
  private findInsertionBeforeLayerId(
    layers: readonly NativePoiStyleLayerLike[],
  ): string | undefined {
    for (const layer of layers) {
      if (
        layer.id === PLACES_GLOW_LAYER_ID ||
        layer.id === PLACES_CIRCLE_LAYER_ID
      ) {
        return layer.id;
      }
      if (
        layer.id.startsWith(CUSTOM_LAYER_ID_PREFIX) &&
        !UNDERLAY_CUSTOM_LAYER_IDS.has(layer.id)
      ) {
        return layer.id;
      }
    }
    return undefined;
  }

  private bindPointerCursor(map: NativePoiMapLike): void {
    if (this.cursorListenersBound || typeof map.on !== "function") {
      return;
    }
    this.cursorListenersBound = true;
    map.on("mouseenter", NATIVE_POI_LABELS_LAYER_ID, this.handleMouseEnter);
    map.on("mouseleave", NATIVE_POI_LABELS_LAYER_ID, this.handleMouseLeave);
    map.on("mouseenter", NATIVE_POI_DOTS_LAYER_ID, this.handleMouseEnter);
    map.on("mouseleave", NATIVE_POI_DOTS_LAYER_ID, this.handleMouseLeave);
  }
}
