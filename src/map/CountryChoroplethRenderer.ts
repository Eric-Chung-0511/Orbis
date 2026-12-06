import type {
  AddLayerObject,
  MapLayerMouseEvent,
  PointLike,
  SourceSpecification,
} from "maplibre-gl";
import type { Coordinates, CountryCode } from "../domain/place-schema.ts";
import type { CountryChoroplethDatum } from "../domain/types.ts";
import {
  DEFAULT_TRAVEL_COLOR_SCHEME,
  type WorkspaceColorScheme,
  type WorkspaceThemeType,
} from "../domain/workspace-schema.ts";
import {
  CHOROPLETH_FILL_LAYER_ID,
  CHOROPLETH_OUTLINE_LAYER_ID,
  CHOROPLETH_SOURCE_ID,
  PLACES_CIRCLE_LAYER_ID,
  WORLD_COUNTRIES_GEOJSON_URL,
} from "./map-config.ts";
import type { MapSurface } from "./MapSurface.ts";

export interface ChoroplethMapLike {
  getStyle():
    | {
        readonly layers?: ReadonlyArray<{
          readonly id: string;
          readonly type: string;
        }>;
      }
    | undefined;
  getSource(id: string): unknown;
  addSource(id: string, source: SourceSpecification): void;
  getLayer(id: string): unknown;
  addLayer(layer: AddLayerObject, beforeId?: string): void;
  setPaintProperty(layerId: string, name: string, value: unknown): void;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
  queryRenderedFeatures?: (
    point: PointLike,
    options?: { layers?: string[] },
  ) => ReadonlyArray<{ readonly properties?: Record<string, unknown> }>;
  getZoom?: () => number;
  on?: (
    event: string,
    layerId: string,
    listener: (event: MapLayerMouseEvent) => void,
  ) => void;
  off?: (
    event: string,
    layerId: string,
    listener: (event: MapLayerMouseEvent) => void,
  ) => void;
}

export interface ChoroplethSurfaceLike {
  getMap(): ChoroplethMapLike | null;
  isStyleReady(): boolean;
}

/**
 * Layer 3 Specialized Tool:
 * Renders offline country polygon highlighting (choropleth) below the basemap's
 * first symbol label layer so Traditional Chinese / English labels remain crisp and readable.
 * Only MapEngineCoordinator is permitted to invoke this tool.
 */
export class CountryChoroplethRenderer {
  private readonly surface: ChoroplethSurfaceLike;
  private readonly geoJsonUrl: string;
  private visible = true;
  private themeType: WorkspaceThemeType = "travel";
  private colorScheme: WorkspaceColorScheme = DEFAULT_TRAVEL_COLOR_SCHEME;
  private countryData: Readonly<Record<string, CountryChoroplethDatum>> = {};
  private countryClickHandler:
    | ((countryCode: CountryCode, coordinates?: Coordinates) => void)
    | null = null;
  private boundClickListener: ((event: MapLayerMouseEvent) => void) | null =
    null;

  public constructor(
    surface: MapSurface | ChoroplethSurfaceLike,
    geoJsonUrl: string = WORLD_COUNTRIES_GEOJSON_URL,
  ) {
    this.surface = surface;
    this.geoJsonUrl = geoJsonUrl;
  }

  public bindCountryClickHandler(
    handler: (countryCode: CountryCode, coordinates?: Coordinates) => void,
  ): void {
    this.countryClickHandler = handler;
  }

  public detach(): void {
    const map = this.surface.getMap();
    if (map && map.off && this.boundClickListener) {
      map.off("click", CHOROPLETH_FILL_LAYER_ID, this.boundClickListener);
    }
    this.boundClickListener = null;
  }

  public initializeLayers(): void {
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    if (!map.getSource(CHOROPLETH_SOURCE_ID)) {
      map.addSource(CHOROPLETH_SOURCE_ID, {
        type: "geojson",
        data: this.geoJsonUrl,
      });
    }

    const beforeLayerId = this.findFirstSymbolLayerId(map);
    const fillColor = this.buildFillColorExpression(
      this.countryData,
      this.themeType,
      this.colorScheme,
    );
    const fillOpacity = this.buildFillOpacityExpression(this.countryData);
    const outlineColor = this.buildOutlineColorExpression(
      this.countryData,
      this.themeType,
      this.colorScheme,
    );
    const visibility = this.visible ? "visible" : "none";

    if (!map.getLayer(CHOROPLETH_FILL_LAYER_ID)) {
      map.addLayer(
        {
          id: CHOROPLETH_FILL_LAYER_ID,
          type: "fill",
          source: CHOROPLETH_SOURCE_ID,
          layout: { visibility },
          paint: {
            "fill-color": fillColor as string,
            "fill-opacity": fillOpacity as number,
          },
        } as AddLayerObject,
        beforeLayerId,
      );
    }

    if (!map.getLayer(CHOROPLETH_OUTLINE_LAYER_ID)) {
      map.addLayer(
        {
          id: CHOROPLETH_OUTLINE_LAYER_ID,
          type: "line",
          source: CHOROPLETH_SOURCE_ID,
          layout: { visibility },
          paint: {
            "line-color": outlineColor as string,
            "line-width": 1.1,
            "line-opacity": [
              "interpolate",
              ["linear"],
              ["zoom"],
              6.5,
              0.75,
              9.5,
              0,
            ],
          },
        } as AddLayerObject,
        beforeLayerId,
      );
    }

    this.applyPaintToMap(map);
    this.attachClickListener(map);
  }

  private attachClickListener(map: ChoroplethMapLike): void {
    if (!map.on) {
      return;
    }
    if (map.off && this.boundClickListener) {
      map.off("click", CHOROPLETH_FILL_LAYER_ID, this.boundClickListener);
    }

    this.boundClickListener = (event: MapLayerMouseEvent) => {
      if (!this.countryClickHandler) {
        return;
      }
      // At city/street scale (>= 6.5), clicks inspect buildings/locations instead of opening country news.
      if (typeof map.getZoom === "function") {
        const zoom = map.getZoom();
        if (Number.isFinite(zoom) && zoom >= 6.5) {
          return;
        }
      }
      // Do not trigger country selection when the user clicked directly on a place pin.
      if (map.queryRenderedFeatures && map.getLayer(PLACES_CIRCLE_LAYER_ID)) {
        const pinHits = map.queryRenderedFeatures(event.point, {
          layers: [PLACES_CIRCLE_LAYER_ID],
        });
        if (pinHits.length > 0) {
          return;
        }
      }
      const feature = event.features?.[0];
      const rawIso = feature?.properties?.["ISO_A2"];
      if (
        typeof rawIso === "string" &&
        /^[A-Z]{2}$/.test(rawIso.trim().toUpperCase())
      ) {
        let clickCoords: Coordinates | undefined;
        if (event.lngLat) {
          const wrapped =
            typeof event.lngLat.wrap === "function"
              ? event.lngLat.wrap()
              : event.lngLat;
          if (
            Number.isFinite(wrapped.lng) &&
            Number.isFinite(wrapped.lat)
          ) {
            clickCoords = [
              Number(wrapped.lng.toFixed(5)),
              Number(wrapped.lat.toFixed(5)),
            ];
          }
        }
        this.countryClickHandler(rawIso.trim().toUpperCase(), clickCoords);
      }
    };

    map.on("click", CHOROPLETH_FILL_LAYER_ID, this.boundClickListener);
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    const visibility = visible ? "visible" : "none";
    if (map.getLayer(CHOROPLETH_FILL_LAYER_ID)) {
      map.setLayoutProperty(CHOROPLETH_FILL_LAYER_ID, "visibility", visibility);
    }
    if (map.getLayer(CHOROPLETH_OUTLINE_LAYER_ID)) {
      map.setLayoutProperty(CHOROPLETH_OUTLINE_LAYER_ID, "visibility", visibility);
    }
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public updateCountryData(
    countryData: Readonly<Record<string, CountryChoroplethDatum>>,
    themeType: WorkspaceThemeType,
    colorScheme: WorkspaceColorScheme,
  ): void {
    this.countryData = countryData;
    this.themeType = themeType;
    this.colorScheme = colorScheme;

    const map = this.surface.getMap();
    if (!map || !this.surface.isStyleReady()) {
      return;
    }

    this.applyPaintToMap(map);
  }

  /**
   * Finds the first basemap `symbol` layer ID so choropleth polygons always render underneath
   * Traditional Chinese and English geographic labels.
   */
  public findFirstSymbolLayerId(map: ChoroplethMapLike): string | undefined {
    const layers = map.getStyle()?.layers ?? [];
    for (const layer of layers) {
      if (layer.type === "symbol") {
        return layer.id;
      }
    }
    return undefined;
  }

  /**
   * Builds a MapLibre `match` expression mapping each country's `ISO_A2` code to a
   * theme-aware highlight color (emerald/amber for travel, electric blue/cyan ramp for analytics).
   */
  public buildFillColorExpression(
    countryData: Readonly<Record<string, CountryChoroplethDatum>>,
    themeType: WorkspaceThemeType,
    colorScheme: WorkspaceColorScheme,
  ): unknown {
    const entries = Object.values(countryData).filter(
      (datum) => datum.totalCount > 0,
    );
    if (entries.length === 0) {
      return "rgba(0, 0, 0, 0)";
    }

    const expr: unknown[] = ["match", ["get", "ISO_A2"]];
    for (const datum of entries) {
      expr.push(
        datum.countryCode,
        this.resolveCountryFillColor(datum, themeType, colorScheme),
      );
    }
    expr.push("rgba(0, 0, 0, 0)");
    return expr;
  }

  public buildFillOpacityExpression(
    countryData: Readonly<Record<string, CountryChoroplethDatum>>,
  ): unknown {
    const entries = Object.values(countryData).filter(
      (datum) => datum.totalCount > 0,
    );
    if (entries.length === 0) {
      return 0;
    }

    const countryOpacityExpr: unknown[] = ["match", ["get", "ISO_A2"]];
    for (const datum of entries) {
      const opacity = Number((0.18 + datum.intensity * 0.34).toFixed(2));
      countryOpacityExpr.push(datum.countryCode, opacity);
    }
    countryOpacityExpr.push(0);

    // Smoothly fade country choropleth fills out between zoom 6.0 and 8.8 so
    // street-level city views stay crisp dark obsidian and yellow/emerald place
    // pins remain high-contrast instead of blending into a bright country fill.
    return [
      "interpolate",
      ["linear"],
      ["zoom"],
      6.0,
      countryOpacityExpr,
      8.8,
      0,
    ];
  }

  public buildOutlineColorExpression(
    countryData: Readonly<Record<string, CountryChoroplethDatum>>,
    themeType: WorkspaceThemeType,
    colorScheme: WorkspaceColorScheme,
  ): unknown {
    const entries = Object.values(countryData).filter(
      (datum) => datum.totalCount > 0,
    );
    if (entries.length === 0) {
      return "rgba(0, 0, 0, 0)";
    }

    const expr: unknown[] = ["match", ["get", "ISO_A2"]];
    for (const datum of entries) {
      const color =
        themeType === "travel" && datum.visitedCount === 0
          ? colorScheme.secondary
          : colorScheme.primary;
      expr.push(datum.countryCode, color);
    }
    expr.push("rgba(0, 0, 0, 0)");
    return expr;
  }

  private resolveCountryFillColor(
    datum: CountryChoroplethDatum,
    themeType: WorkspaceThemeType,
    colorScheme: WorkspaceColorScheme,
  ): string {
    if (themeType === "travel") {
      if (datum.visitedCount > 0) {
        return datum.intensity >= 0.6
          ? colorScheme.choroplethHigh
          : colorScheme.primary;
      }
      return colorScheme.secondary;
    }

    // Analytics & custom themes: smooth stepped ramp from choroplethLow -> primary -> choroplethHigh
    if (datum.intensity >= 0.7) {
      return colorScheme.choroplethHigh;
    }
    if (datum.intensity >= 0.35) {
      return colorScheme.primary;
    }
    return colorScheme.choroplethLow;
  }

  private applyPaintToMap(map: ChoroplethMapLike): void {
    if (map.getLayer(CHOROPLETH_FILL_LAYER_ID)) {
      map.setPaintProperty(
        CHOROPLETH_FILL_LAYER_ID,
        "fill-color",
        this.buildFillColorExpression(
          this.countryData,
          this.themeType,
          this.colorScheme,
        ),
      );
      map.setPaintProperty(
        CHOROPLETH_FILL_LAYER_ID,
        "fill-opacity",
        this.buildFillOpacityExpression(this.countryData),
      );
    }

    if (map.getLayer(CHOROPLETH_OUTLINE_LAYER_ID)) {
      map.setPaintProperty(
        CHOROPLETH_OUTLINE_LAYER_ID,
        "line-color",
        this.buildOutlineColorExpression(
          this.countryData,
          this.themeType,
          this.colorScheme,
        ),
      );
    }
  }
}
