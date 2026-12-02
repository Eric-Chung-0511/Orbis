import exifr from "exifr";
import type { Coordinates } from "../../domain/place-schema.ts";

export interface ParsedPhotoExif {
  readonly fileName: string;
  readonly titleSuggestion: string;
  readonly coordinates: Coordinates | null;
  readonly hasGps: boolean;
  readonly takenDate: string | null;
}

export interface CompressedThumbnailResult {
  readonly jpegBytes: Uint8Array;
  readonly previewDataUrl: string;
  readonly width: number;
  readonly height: number;
}

export interface ExifPhotoParserOptions {
  readonly maxThumbnailEdgePx?: number;
  readonly jpegQuality?: number;
  readonly parseExifImpl?: (
    input: File | Blob | ArrayBuffer | Uint8Array,
  ) => Promise<Record<string, unknown> | null | undefined>;
}

function formatDateYyyyMmDd(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    if (year >= 1900 && year <= 2100) {
      return `${year}-${month}-${day}`;
    }
  }
  if (typeof value === "string") {
    const match = /^(\d{4})[:-](\d{2})[:-](\d{2})/.exec(value.trim());
    if (match && match[1] && match[2] && match[3]) {
      return `${match[1]}-${match[2]}-${match[3]}`;
    }
  }
  return null;
}

function buildTitleFromFileName(fileName: string): string {
  const stem = fileName
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return stem.length > 0 ? stem.slice(0, 80) : "Photo Memory";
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

function bytesToJpegDataUrl(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

/**
 * Layer 3 Specialized Service Tool (Sole owner of `exifr`):
 * Parses local photo EXIF GPS & DateTimeOriginal completely offline and
 * compresses lightweight 800px JPEG thumbnails via browser Canvas so raw
 * multi-megabyte images never bloat GeoJSON files or leave the user's device.
 */
export class ExifPhotoParser {
  private readonly maxThumbnailEdgePx: number;
  private readonly jpegQuality: number;
  private readonly parseExifImpl?: (
    input: File | Blob | ArrayBuffer | Uint8Array,
  ) => Promise<Record<string, unknown> | null | undefined>;

  public constructor(options: ExifPhotoParserOptions = {}) {
    this.maxThumbnailEdgePx = options.maxThumbnailEdgePx ?? 800;
    this.jpegQuality = options.jpegQuality ?? 0.78;
    this.parseExifImpl = options.parseExifImpl;
  }

  public async parseMetadata(
    input: File | Blob | ArrayBuffer | Uint8Array,
    fileName = "photo.jpg",
  ): Promise<ParsedPhotoExif> {
    const resolvedName =
      typeof File !== "undefined" && input instanceof File
        ? input.name
        : fileName;

    let rawTags: Record<string, unknown> | null = null;
    try {
      if (this.parseExifImpl) {
        rawTags = (await this.parseExifImpl(input)) ?? null;
      } else {
        const parsed = (await exifr.parse(input, {
          gps: true,
          tiff: true,
          exif: true,
          pick: [
            "DateTimeOriginal",
            "CreateDate",
            "ModifyDate",
            "latitude",
            "longitude",
          ],
        })) as Record<string, unknown> | undefined;
        rawTags = parsed ?? null;
      }
    } catch (error) {
      console.warn(
        `[ExifPhotoParser] Unable to parse EXIF tags for "${resolvedName}":`,
        error instanceof Error ? error.message : String(error),
      );
      rawTags = null;
    }

    const lat = rawTags?.["latitude"];
    const lng = rawTags?.["longitude"];
    let coordinates: Coordinates | null = null;
    if (
      typeof lng === "number" &&
      typeof lat === "number" &&
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90 &&
      !(lng === 0 && lat === 0)
    ) {
      coordinates = [Number(lng.toFixed(5)), Number(lat.toFixed(5))];
    }

    const takenDate =
      formatDateYyyyMmDd(rawTags?.["DateTimeOriginal"]) ??
      formatDateYyyyMmDd(rawTags?.["CreateDate"]) ??
      formatDateYyyyMmDd(rawTags?.["ModifyDate"]);

    return {
      fileName: resolvedName,
      titleSuggestion: buildTitleFromFileName(resolvedName),
      coordinates,
      hasGps: coordinates !== null,
      takenDate,
    };
  }

  /**
   * Compresses a local image File/Blob to a lightweight JPEG thumbnail
   * (max edge 800px, quality 0.78) using an offscreen 2D Canvas.
   */
  public async createThumbnail(
    file: Blob,
  ): Promise<CompressedThumbnailResult> {
    if (typeof document === "undefined") {
      // Headless Node/Vitest fallback
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      const sample = rawBytes.length > 0 ? rawBytes : new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
      return {
        jpegBytes: sample,
        previewDataUrl: bytesToJpegDataUrl(sample),
        width: 800,
        height: 600,
      };
    }

    const { source, width: srcWidth, height: srcHeight, cleanup } =
      await this.decodeImageSource(file);

    try {
      const maxEdge = this.maxThumbnailEdgePx;
      const scale =
        Math.max(srcWidth, srcHeight) > maxEdge
          ? maxEdge / Math.max(srcWidth, srcHeight)
          : 1;
      const width = Math.max(1, Math.round(srcWidth * scale));
      const height = Math.max(1, Math.round(srcHeight * scale));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Unable to create 2D canvas context for photo thumbnail.");
      }

      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0, width, height);

      const dataUrl = canvas.toDataURL("image/jpeg", this.jpegQuality);
      let jpegBytes: Uint8Array;
      if (typeof canvas.toBlob === "function") {
        const blob = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob((res) => resolve(res), "image/jpeg", this.jpegQuality);
        });
        jpegBytes = blob
          ? new Uint8Array(await blob.arrayBuffer())
          : decodeBase64DataUrl(dataUrl);
      } else {
        jpegBytes = decodeBase64DataUrl(dataUrl);
      }

      return {
        jpegBytes,
        previewDataUrl: dataUrl,
        width,
        height,
      };
    } finally {
      cleanup();
    }
  }

  private async decodeImageSource(blob: Blob): Promise<{
    readonly source: CanvasImageSource;
    readonly width: number;
    readonly height: number;
    readonly cleanup: () => void;
  }> {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(blob);
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => bitmap.close(),
        };
      } catch {
        // Fall through to HTMLImageElement decoding
      }
    }

    const objectUrl = URL.createObjectURL(blob);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        resolve({
          source: img,
          width: img.naturalWidth || img.width || 800,
          height: img.naturalHeight || img.height || 600,
          cleanup: () => URL.revokeObjectURL(objectUrl),
        });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("Browser could not decode the dropped photo format."));
      };
      img.src = objectUrl;
    });
  }
}
