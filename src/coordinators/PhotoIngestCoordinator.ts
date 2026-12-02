import {
  ReadOnlyModeError,
  type AppMode,
  type PhotoIngestDraft,
} from "../domain/index.ts";
import {
  ExifPhotoParser,
  StorageAdapterFactory,
  type IStorageAdapter,
} from "../services/index.ts";

export interface PhotoIngestCoordinatorOptions {
  readonly storageAdapter?: IStorageAdapter;
  readonly exifParser?: ExifPhotoParser;
  readonly appMode?: AppMode;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates offline EXIF GPS/DateTime extraction (ExifPhotoParser) and
 * local lightweight JPEG thumbnail persistence (`data/media/` via IStorageAdapter).
 * Strictly enforces ReadOnlyModeError in viewer mode.
 */
export class PhotoIngestCoordinator {
  private readonly storageAdapter: IStorageAdapter;
  private readonly exifParser: ExifPhotoParser;
  private readonly appMode: AppMode;
  private readonly previewCache = new Map<string, string>();

  public constructor(options: PhotoIngestCoordinatorOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.storageAdapter =
      options.storageAdapter ??
      StorageAdapterFactory.createAdapter({ appMode: this.appMode });
    this.exifParser = options.exifParser ?? new ExifPhotoParser();
  }

  public async ingestPhotos(
    files: readonly File[],
  ): Promise<readonly PhotoIngestDraft[]> {
    this.assertStudioMode("ingestDroppedPhotos");
    const drafts: PhotoIngestDraft[] = [];

    for (const file of files) {
      const exif = await this.exifParser.parseMetadata(file, file.name);
      const thumb = await this.exifParser.createThumbnail(file);
      const safeStem = exif.fileName
        .replace(/\.[a-z0-9]+$/i, "")
        .replace(/[^a-zA-Z0-9_-]+/g, "_")
        .slice(0, 32);
      const uniqueId =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID().slice(0, 8)
          : String(Date.now()).slice(-6);
      const mediaFileName = `${safeStem || "photo"}_${uniqueId}.jpg`;

      let thumbnailRef = thumb.previewDataUrl;
      if (typeof this.storageAdapter.saveMediaThumbnail === "function") {
        thumbnailRef = await this.storageAdapter.saveMediaThumbnail(
          mediaFileName,
          thumb.jpegBytes,
        );
      }

      this.previewCache.set(thumbnailRef, thumb.previewDataUrl);

      drafts.push({
        id: `photo-${uniqueId}-${drafts.length}`,
        fileName: exif.fileName,
        titleSuggestion: exif.titleSuggestion,
        thumbnailRef,
        previewDataUrl: thumb.previewDataUrl,
        hasGps: exif.hasGps,
        coordinates: exif.coordinates,
        takenDate: exif.takenDate,
      });
    }

    return drafts;
  }

  public async resolveMediaPreviewUrl(mediaRef: string): Promise<string> {
    if (
      mediaRef.startsWith("data:") ||
      mediaRef.startsWith("http://") ||
      mediaRef.startsWith("https://") ||
      mediaRef.startsWith("/api/media/")
    ) {
      return mediaRef;
    }

    const cached = this.previewCache.get(mediaRef);
    if (cached) {
      return cached;
    }

    if (typeof this.storageAdapter.resolveMediaPreviewUrl === "function") {
      const resolved = await this.storageAdapter.resolveMediaPreviewUrl(mediaRef);
      if (resolved) {
        this.previewCache.set(mediaRef, resolved);
        return resolved;
      }
    }

    return mediaRef;
  }

  private assertStudioMode(operation: string): void {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError(operation);
    }
  }
}
