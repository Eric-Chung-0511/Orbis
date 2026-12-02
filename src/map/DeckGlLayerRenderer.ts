import type { Color, Layer, PickingInfo } from "@deck.gl/core";
import { HeatmapLayer, HexagonLayer } from "@deck.gl/aggregation-layers";
import { ArcLayer, ScatterplotLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import type { IControl } from "maplibre-gl";
import type { Coordinates, PlaceFeature } from "../domain/place-schema.ts";
import type {
  DeckHoverTooltip,
  DeckLensConfig,
  DeckLensMode,
  OverlayWorkspaceDataset,
} from "../domain/types.ts";
import type { MapSurface } from "./MapSurface.ts";

export interface ArcSegment {
  readonly id: string;
  readonly groupKey: string;
  readonly source: Coordinates;
  readonly target: Coordinates;
  readonly sourceTitle: string;
  readonly targetTitle: string;
}

export const DEFAULT_DECK_LENS_CONFIG: DeckLensConfig = {
  radiusKm: 120,
  elevationScale: 250,
  weightMetricField: "count",
};

const HEXAGON_COLOR_RANGE: Color[] = [
  [14, 116, 144, 210],
  [6, 182, 212, 225],
  [56, 189, 248, 235],
  [52, 211, 153, 240],
  [250, 204, 21, 245],
  [249, 115, 22, 255],
];

const HEATMAP_COLOR_RANGE: Color[] = [
  [14, 116, 144, 40],
  [6, 182, 212, 120],
  [56, 189, 248, 170],
  [52, 211, 153, 210],
  [250, 204, 21, 235],
  [244, 63, 94, 255],
];

function hexToRgba(hex: string, alpha = 225): Color {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b, alpha];
    }
  }
  return [167, 139, 250, alpha];
}

/**
 * Layer 3 Specialized Tool:
 * Sole module integrating deck.gl (`MapboxOverlay`, `HexagonLayer`, `HeatmapLayer`,
 * `ArcLayer`, and multi-workspace overlay `ScatterplotLayer`) with MapLibre GL JS v5.
 * Only MapEngineCoordinator is permitted to invoke this tool.
 */
export class DeckGlLayerRenderer {
  private readonly surface: MapSurface;
  private overlay: MapboxOverlay | null = null;
  private lensMode: DeckLensMode = "none";
  private lensConfig: DeckLensConfig = { ...DEFAULT_DECK_LENS_CONFIG };
  private primaryPlaces: readonly PlaceFeature[] = [];
  private dataVersion = 0;
  private overlayDatasets: readonly OverlayWorkspaceDataset[] = [];
  private hoverHandler: ((tooltip: DeckHoverTooltip | null) => void) | null =
    null;

  public constructor(surface: MapSurface) {
    this.surface = surface;
  }

  public attachToMap(): void {
    const map = this.surface.getMap();
    if (!map) {
      return;
    }

    if (!this.overlay) {
      this.overlay = new MapboxOverlay({
        interleaved: false,
        layers: [],
      });
      map.addControl(this.overlay as unknown as IControl);
    }

    this.renderLayers();
  }

  /**
   * Forces MapboxOverlay to re-read MapLibre's active projection (2D Mercator vs. 3D Globe)
   * and refresh all active deck.gl layers immediately.
   */
  public syncProjection(): void {
    this.renderLayers();
  }

  /**
   * Returns the underlying deck.gl WebGL canvas element for clean high-DPI PNG compositing.
   */
  public getCanvas(): HTMLCanvasElement | null {
    return this.overlay?.getCanvas() ?? null;
  }

  public bindHoverHandler(
    handler: (tooltip: DeckHoverTooltip | null) => void,
  ): void {
    this.hoverHandler = handler;
  }

  public getLensMode(): DeckLensMode {
    return this.lensMode;
  }

  public setLensMode(mode: DeckLensMode): void {
    this.lensMode = mode;
    if (mode !== "hexagon3d") {
      this.hoverHandler?.(null);
    }
    this.renderLayers();
  }

  public getLensConfig(): DeckLensConfig {
    return this.lensConfig;
  }

  public setLensConfig(config: DeckLensConfig): void {
    this.lensConfig = { ...config };
    this.renderLayers();
  }

  public updatePrimaryPlaces(places: readonly PlaceFeature[]): void {
    this.primaryPlaces = places;
    this.dataVersion += 1;
    this.renderLayers();
  }

  public getDataVersion(): number {
    return this.dataVersion;
  }

  public updateOverlayDatasets(
    datasets: readonly OverlayWorkspaceDataset[],
  ): void {
    this.overlayDatasets = datasets;
    this.renderLayers();
  }

  /**
   * Builds 3D trajectory arc segments grouped by `tripId` / `groupId` attributes
   * or ordered chronologically by `visitedDate`.
   */
  public buildArcSegments(places: readonly PlaceFeature[]): ArcSegment[] {
    if (places.length < 2) {
      return [];
    }

    const grouped = new Map<string, PlaceFeature[]>();
    let hasExplicitGroups = false;

    for (const feature of places) {
      const attrs = feature.properties.attributes ?? {};
      const groupVal = attrs["tripId"] ?? attrs["groupId"];
      if (groupVal !== undefined && groupVal !== null && String(groupVal).trim()) {
        hasExplicitGroups = true;
        const key = String(groupVal).trim();
        const bucket = grouped.get(key) ?? [];
        bucket.push(feature);
        grouped.set(key, bucket);
      }
    }

    const segments: ArcSegment[] = [];

    if (hasExplicitGroups) {
      for (const [groupKey, groupPlaces] of grouped.entries()) {
        const sorted = [...groupPlaces].sort((a, b) =>
          (a.properties.visitedDate ?? a.properties.createdAt).localeCompare(
            b.properties.visitedDate ?? b.properties.createdAt,
          ),
        );
        for (let i = 0; i < sorted.length - 1; i += 1) {
          const src = sorted[i]!;
          const dst = sorted[i + 1]!;
          segments.push({
            id: `${groupKey}-${src.id}-${dst.id}`,
            groupKey,
            source: src.geometry.coordinates,
            target: dst.geometry.coordinates,
            sourceTitle: src.properties.title,
            targetTitle: dst.properties.title,
          });
        }
      }
      return segments;
    }

    const dated = places.filter((f) => Boolean(f.properties.visitedDate));
    const ordered =
      dated.length >= 2
        ? [...dated].sort((a, b) =>
            (a.properties.visitedDate ?? "").localeCompare(
              b.properties.visitedDate ?? "",
            ),
          )
        : [...places].slice(0, 60);

    for (let i = 0; i < ordered.length - 1; i += 1) {
      const src = ordered[i]!;
      const dst = ordered[i + 1]!;
      segments.push({
        id: `chronological-${src.id}-${dst.id}`,
        groupKey: "chronological",
        source: src.geometry.coordinates,
        target: dst.geometry.coordinates,
        sourceTitle: src.properties.title,
        targetTitle: dst.properties.title,
      });
    }

    return segments;
  }

  /**
   * Constructs the active stack of deck.gl layers (unit-testable without WebGL context).
   */
  public buildLayers(): Layer[] {
    const layers: Layer[] = [];
    const weightField = this.lensConfig.weightMetricField || "count";
    const metricField = weightField !== "count" ? weightField : null;
    const radiusMeters = Math.max(5, this.lensConfig.radiusKm) * 1000;
    const elevationScale = Math.max(1, this.lensConfig.elevationScale);
    const dataSnapshot = [...this.primaryPlaces];

    const getPointWeight = (feature: PlaceFeature): number => {
      if (!metricField) {
        return 1;
      }
      const value = feature.properties.metrics?.[metricField];
      return typeof value === "number" && Number.isFinite(value) && value > 0
        ? value
        : 1;
    };

    if (this.lensMode === "hexagon3d" && dataSnapshot.length > 0) {
      layers.push(
        new HexagonLayer<PlaceFeature>({
          id: "my-world-map-deck-hexagon3d",
          data: dataSnapshot,
          // CPU aggregation guarantees deterministic rendering across macOS WKWebView
          // (Tauri) and ensures `info.object.points` is populated for hover tooltips.
          gpuAggregation: false,
          getPosition: (d) => d.geometry.coordinates,
          getElevationWeight: getPointWeight,
          getColorWeight: getPointWeight,
          elevationAggregation: "SUM",
          colorAggregation: "SUM",
          radius: radiusMeters,
          elevationRange: [0, 1000],
          elevationScale,
          extruded: true,
          coverage: 0.86,
          upperPercentile: 100,
          colorRange: HEXAGON_COLOR_RANGE,
          pickable: true,
          autoHighlight: true,
          updateTriggers: {
            getPosition: [this.dataVersion],
            getElevationWeight: [weightField, this.dataVersion],
            getColorWeight: [weightField, this.dataVersion],
          },
          onHover: (info) => {
            this.hoverHandler?.(this.extractHoverTooltip(info));
            return false;
          },
        }),
      );
    } else if (this.lensMode === "heatmap" && dataSnapshot.length > 0) {
      layers.push(
        new HeatmapLayer<PlaceFeature>({
          id: "my-world-map-deck-heatmap",
          data: dataSnapshot,
          getPosition: (d) => d.geometry.coordinates,
          getWeight: getPointWeight,
          radiusPixels: Math.max(
            24,
            Math.min(96, Math.round(this.lensConfig.radiusKm * 0.45)),
          ),
          intensity: 1.5,
          threshold: 0.04,
          colorRange: HEATMAP_COLOR_RANGE,
          updateTriggers: {
            getPosition: [this.dataVersion],
            getWeight: [weightField, this.dataVersion],
          },
        }),
      );
    } else if (this.lensMode === "arc") {
      const segments = this.buildArcSegments(dataSnapshot);
      if (segments.length > 0) {
        layers.push(
          new ArcLayer<ArcSegment>({
            id: "my-world-map-deck-arc",
            data: segments,
            getSourcePosition: (d) => d.source,
            getTargetPosition: (d) => d.target,
            getSourceColor: [56, 189, 248, 220],
            getTargetColor: [251, 191, 36, 235],
            getWidth: 2.5,
            greatCircle: true,
            pickable: false,
          }),
        );
      }
    }

    // Render overlaid secondary workspaces with distinct color rings
    for (const overlay of this.overlayDatasets) {
      if (overlay.places.length === 0) {
        continue;
      }
      const strokeColor = hexToRgba(overlay.color, 245);
      const fillColor = hexToRgba(overlay.color, 130);
      layers.push(
        new ScatterplotLayer<PlaceFeature>({
          id: `my-world-map-deck-overlay-${overlay.workspaceId}`,
          data: overlay.places as PlaceFeature[],
          getPosition: (d) => d.geometry.coordinates,
          getFillColor: fillColor,
          getLineColor: strokeColor,
          stroked: true,
          filled: true,
          lineWidthMinPixels: 2,
          radiusMinPixels: 6,
          radiusMaxPixels: 14,
          getRadius: 24000,
          pickable: false,
        }),
      );
    }

    return layers;
  }

  /**
   * Extracts structured hover tooltip metadata from a deck.gl HexagonLayer PickingInfo object.
   */
  public extractHoverTooltip(info: PickingInfo): DeckHoverTooltip | null {
    if (!info.picked || !info.object) {
      return null;
    }

    const bin = info.object as {
      points?: ReadonlyArray<{ source?: PlaceFeature } | PlaceFeature>;
      count?: number;
      elevationValue?: number;
      colorValue?: number;
    };

    const rawPoints = Array.isArray(bin.points) ? bin.points : [];
    const features: PlaceFeature[] = rawPoints
      .map((entry) =>
        entry && "source" in entry && entry.source
          ? entry.source
          : (entry as PlaceFeature),
      )
      .filter(
        (feat): feat is PlaceFeature =>
          Boolean(feat && feat.properties && typeof feat.properties.title === "string"),
      );

    const pointCount =
      features.length > 0
        ? features.length
        : typeof bin.count === "number" && bin.count > 0
          ? bin.count
          : 0;

    if (pointCount === 0) {
      return null;
    }

    const metricField =
      this.lensConfig.weightMetricField !== "count"
        ? this.lensConfig.weightMetricField
        : null;

    const metricSum = metricField
      ? features.length > 0
        ? Number(
            features
              .reduce(
                (sum, feat) =>
                  sum + (feat.properties.metrics?.[metricField] ?? 0),
                0,
              )
              .toFixed(2),
          )
        : Number((bin.elevationValue ?? 0).toFixed(2))
      : pointCount;

    return {
      x: Math.round(info.x),
      y: Math.round(info.y),
      count: pointCount,
      metricField,
      metricSum,
      sampleTitles: features.slice(0, 4).map((feat) => feat.properties.title),
    };
  }

  public dispose(): void {
    const map = this.surface.getMap();
    if (this.overlay) {
      if (map) {
        try {
          map.removeControl(this.overlay as unknown as IControl);
        } catch {
          // Map may already be destroyed during unmount.
        }
      }
      this.overlay.finalize();
      this.overlay = null;
    }
    this.hoverHandler?.(null);
  }

  private renderLayers(): void {
    if (!this.overlay) {
      return;
    }
    this.overlay.setProps({ layers: this.buildLayers() });
  }
}
