import type { BasemapMode } from "../domain/types.ts";
import type { WorkspaceColorScheme } from "../domain/workspace-schema.ts";
import type { DeckGlLayerRenderer } from "./DeckGlLayerRenderer.ts";
import type { MapSurface } from "./MapSurface.ts";

export interface CaptureMapPngParams {
  readonly includeWatermark?: boolean;
  readonly workspaceTitle?: string;
  readonly primaryLabel?: string;
  readonly secondaryLabel?: string;
  readonly colorScheme?: WorkspaceColorScheme;
  readonly basemapMode?: BasemapMode;
  readonly attributionText?: string;
  readonly forceAttribution?: boolean;
}

export interface CapturedMapPng {
  readonly pngBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

function decodeBase64DataUrl(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(",");
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Layer 3 Specialized Map Tool:
 * Composites the MapLibre GL JS WebGL canvas and the deck.gl overlay WebGL canvas
 * onto an offscreen high-DPI 2D canvas (excluding all UI controls), with optional
 * minimal bottom-right title & legend watermark.
 * Only MapEngineCoordinator is permitted to invoke this tool.
 */
export class MapSnapshotExporter {
  private readonly surface: MapSurface;
  private readonly deckRenderer: DeckGlLayerRenderer;

  public constructor(surface: MapSurface, deckRenderer: DeckGlLayerRenderer) {
    this.surface = surface;
    this.deckRenderer = deckRenderer;
  }

  public async captureCleanPng(
    params: CaptureMapPngParams = {},
  ): Promise<CapturedMapPng> {
    const map = this.surface.getMap();
    if (!map) {
      throw new Error("Map engine is not mounted; cannot capture PNG snapshot.");
    }

    // Trigger a fresh synchronized frame on both MapLibre and deck.gl canvases.
    this.deckRenderer.syncProjection();
    await this.waitForNextMapRender(map);

    const mapCanvas = map.getCanvas();
    const deckCanvas = this.deckRenderer.getCanvas();
    const width = mapCanvas.width || Math.max(1, mapCanvas.clientWidth);
    const height = mapCanvas.height || Math.max(1, mapCanvas.clientHeight);

    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = width;
    outputCanvas.height = height;
    const ctx = outputCanvas.getContext("2d");
    if (!ctx) {
      throw new Error("Unable to initialize 2D compositing context for PNG capture.");
    }

    // Deep dark backdrop prevents transparent space around 3D Globe edges.
    ctx.fillStyle = "#020617";
    ctx.fillRect(0, 0, width, height);

    // 1. Base MapLibre canvas (basemap, country choropleth, 2D pins)
    ctx.drawImage(mapCanvas, 0, 0, width, height);

    // 2. deck.gl overlay canvas (3D hexagon pillars, heatmap, 3D arcs, overlay rings)
    if (deckCanvas && deckCanvas.width > 0 && deckCanvas.height > 0) {
      ctx.drawImage(deckCanvas, 0, 0, width, height);
    }

    const dpr =
      mapCanvas.clientWidth > 0
        ? width / mapCanvas.clientWidth
        : typeof window !== "undefined"
          ? window.devicePixelRatio || 1
          : 1;

    const requiresMandatoryAttribution =
      Boolean(params.forceAttribution) ||
      params.basemapMode === "satellite" ||
      params.basemapMode === "hybrid";
    let attributionReserveHeight = 0;

    // 3. Mandatory legal attribution when Satellite / Hybrid basemap is active
    if (requiresMandatoryAttribution) {
      const legalText =
        params.attributionText?.trim() ||
        "Powered by Esri (Esri, Maxar, Earthstar Geographics)";
      attributionReserveHeight = this.drawMandatoryAttributionBadge(
        ctx,
        width,
        height,
        dpr,
        legalText,
      );
    }

    // 4. Optional subtle corner watermark (workspace title + color legend)
    if (params.includeWatermark) {
      this.drawMinimalWatermark(
        ctx,
        width,
        height,
        dpr,
        params,
        attributionReserveHeight,
      );
    }

    const pngBytes = await this.encodeCanvasToPngBytes(outputCanvas);
    return { pngBytes, width, height };
  }

  private waitForNextMapRender(map: {
    once: (type: string, listener: () => void) => void;
    triggerRepaint: () => void;
  }): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const fallbackTimer = setTimeout(done, 180);
      map.once("render", () => {
        clearTimeout(fallbackTimer);
        done();
      });
      map.triggerRepaint();
    });
  }

  private drawMandatoryAttributionBadge(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
    attributionText: string,
  ): number {
    const scale = Math.max(1, Math.min(3, dpr));
    const margin = Math.round(14 * scale);
    const padX = Math.round(10 * scale);
    const boxHeight = Math.round(22 * scale);

    ctx.save();
    ctx.font = `500 ${Math.round(9.5 * scale)}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
    const textWidth = ctx.measureText(attributionText).width;
    const boxWidth = Math.ceil(textWidth + padX * 2);
    const x = Math.max(margin, width - boxWidth - margin);
    const y = Math.max(margin, height - boxHeight - margin);
    const radius = Math.round(6 * scale);

    ctx.fillStyle = "rgba(2, 6, 23, 0.72)";
    ctx.strokeStyle = "rgba(148, 163, 184, 0.24)";
    ctx.lineWidth = Math.max(1, scale * 0.75);
    ctx.beginPath();
    ctx.roundRect(x, y, boxWidth, boxHeight, radius);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "rgba(226, 232, 240, 0.9)";
    ctx.textBaseline = "middle";
    ctx.fillText(attributionText, x + padX, y + boxHeight / 2);
    ctx.restore();

    return boxHeight + Math.round(8 * scale);
  }

  private drawMinimalWatermark(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
    params: CaptureMapPngParams,
    bottomOffsetPx = 0,
  ): void {
    const scale = Math.max(1, Math.min(3, dpr));
    const margin = Math.round(18 * scale);
    const padX = Math.round(14 * scale);
    const padY = Math.round(9 * scale);
    const title = params.workspaceTitle?.trim() || "Orbis";
    const stamp = new Date().toISOString().slice(0, 10);
    const primaryColor = params.colorScheme?.primary ?? "#34d399";
    const secondaryColor = params.colorScheme?.secondary ?? "#fbbf24";

    ctx.save();
    ctx.font = `600 ${Math.round(12 * scale)}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
    const titleWidth = ctx.measureText(title).width;

    ctx.font = `500 ${Math.round(10 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const metaText = `Orbis · ${stamp}`;
    const metaWidth = ctx.measureText(metaText).width;

    const dotRadius = Math.round(3.5 * scale);
    const dotsReserve = Math.round(28 * scale);
    const boxWidth = Math.ceil(
      Math.max(titleWidth + dotsReserve, metaWidth) + padX * 2,
    );
    const boxHeight = Math.ceil(40 * scale + padY);
    const x = Math.max(margin, width - boxWidth - margin);
    const y = Math.max(margin, height - boxHeight - margin - bottomOffsetPx);
    const radius = Math.round(10 * scale);

    ctx.fillStyle = "rgba(2, 6, 23, 0.78)";
    ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
    ctx.lineWidth = Math.max(1, scale);
    ctx.beginPath();
    ctx.roundRect(x, y, boxWidth, boxHeight, radius);
    ctx.fill();
    ctx.stroke();

    // Accent legend dots
    const dotY = y + padY + Math.round(7 * scale);
    ctx.fillStyle = primaryColor;
    ctx.beginPath();
    ctx.arc(x + padX + dotRadius, dotY, dotRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = secondaryColor;
    ctx.beginPath();
    ctx.arc(
      x + padX + dotRadius * 3 + Math.round(4 * scale),
      dotY,
      dotRadius,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    // Title
    ctx.fillStyle = "rgba(241, 245, 249, 0.96)";
    ctx.font = `600 ${Math.round(12 * scale)}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText(title, x + padX + dotsReserve, dotY);

    // Subtle footer line
    ctx.fillStyle = "rgba(148, 163, 184, 0.85)";
    ctx.font = `500 ${Math.round(10 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText(metaText, x + padX, y + boxHeight - padY - Math.round(4 * scale));

    ctx.restore();
  }

  private async encodeCanvasToPngBytes(
    canvas: HTMLCanvasElement,
  ): Promise<Uint8Array> {
    if (typeof canvas.toBlob === "function") {
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), "image/png");
      });
      if (blob) {
        return new Uint8Array(await blob.arrayBuffer());
      }
    }
    return decodeBase64DataUrl(canvas.toDataURL("image/png"));
  }
}
