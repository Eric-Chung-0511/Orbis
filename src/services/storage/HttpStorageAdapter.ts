import {
  BookmarksFileSchema,
  CameraBookmarkSchema,
  DEFAULT_LIVE_WEBCAMS,
  DEFAULT_WORLD_CLOCKS,
  EMPTY_TRACK_COLLECTION,
  GeoJsonValidator,
  LiveWebcamItemSchema,
  WebcamsFileSchema,
  WorldClockItemSchema,
  WorldClocksFileSchema,
  WorkspaceTrackCollectionSchema,
  type CameraBookmark,
  type CreateCameraBookmarkInput,
  type CreateLiveWebcamInput,
  type CreatePlaceInput,
  type CreateWorldClockInput,
  type CreateWorkspaceInput,
  type ImportMergeMode,
  type LiveWebcamItem,
  type PlaceFeature,
  type PlacesFeatureCollection,
  type PlaceStatus,
  type ReadOnlySnapshotBundle,
  type StorageAdapterName,
  type UpdateLiveWebcamInput,
  type UpdatePlaceInput,
  type WorldClockItem,
  type WorkspaceManifest,
  type WorkspaceMetadata,
  type WorkspaceTrackCollection,
  type WorkspaceTrackFeature,
} from "../../domain/index.ts";
import { ApiClientError } from "../ApiClientError.ts";
import { PlaceApiClient } from "../PlaceApiClient.ts";
import { WorkspaceApiClient } from "../WorkspaceApiClient.ts";
import type { IStorageAdapter } from "./IStorageAdapter.ts";

export interface HttpStorageAdapterOptions {
  readonly placeApiClient?: PlaceApiClient;
  readonly workspaceApiClient?: WorkspaceApiClient;
  readonly validator?: GeoJsonValidator;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Layer 3 Storage Adapter (Web Dev Studio Mode):
 * Routes all workspace and place operations through the local Vite Dev Server Middleware API.
 */
export class HttpStorageAdapter implements IStorageAdapter {
  public readonly adapterName: StorageAdapterName = "http";
  public readonly isReadOnly = false;

  private readonly placeApiClient: PlaceApiClient;
  private readonly workspaceApiClient: WorkspaceApiClient;
  private readonly validator: GeoJsonValidator;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: HttpStorageAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.placeApiClient =
      options.placeApiClient ??
      new PlaceApiClient({ fetchImpl: this.fetchImpl });
    this.workspaceApiClient =
      options.workspaceApiClient ??
      new WorkspaceApiClient({ fetchImpl: this.fetchImpl });
    this.validator = options.validator ?? new GeoJsonValidator();
  }

  public async loadWorkspaceManifest(): Promise<WorkspaceManifest> {
    const raw = await this.workspaceApiClient.fetchWorkspaces();
    return this.validator.validateWorkspaceManifest(raw);
  }

  public async createWorkspace(
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    const validated = this.validator.validateCreateWorkspaceInput(input);
    const raw = await this.workspaceApiClient.createWorkspace(validated);
    return this.validator.validateWorkspaceMetadata(raw);
  }

  public async deleteWorkspace(workspaceId: string): Promise<string> {
    const { deletedId } =
      await this.workspaceApiClient.deleteWorkspace(workspaceId);
    return deletedId;
  }

  public async importPlaces(
    workspaceId: string,
    places: readonly CreatePlaceInput[],
    mode: ImportMergeMode,
  ): Promise<PlacesFeatureCollection> {
    const raw = await this.workspaceApiClient.importPlaces(
      workspaceId,
      places,
      mode,
    );
    if (
      typeof raw === "object" &&
      raw !== null &&
      "collection" in raw
    ) {
      return this.validator.validateCollection(
        (raw as { collection: unknown }).collection,
      );
    }
    return this.loadWorkspacePlaces(workspaceId);
  }

  public async loadWorkspacePlaces(
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    const raw = await this.placeApiClient.fetchPlaces(workspaceId);
    return this.validator.validateCollection(raw);
  }

  public async createPlace(
    input: CreatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature> {
    const validated = this.validator.validateCreateInput(input);
    const raw = await this.placeApiClient.createPlace(validated, workspaceId);
    return this.validator.validateFeature(raw);
  }

  public async updatePlace(
    id: string,
    input: UpdatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature> {
    const validated = this.validator.validateUpdateInput(input);
    const raw = await this.placeApiClient.updatePlace(
      id,
      validated,
      workspaceId,
    );
    return this.validator.validateFeature(raw);
  }

  public async deletePlace(id: string, workspaceId?: string): Promise<string> {
    const { deletedId } = await this.placeApiClient.deletePlace(
      id,
      workspaceId,
    );
    return deletedId;
  }

  public async clearWorkspacePlaces(
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    const targetId =
      workspaceId ?? (await this.loadWorkspaceManifest()).defaultWorkspaceId;
    const raw = await this.workspaceApiClient.clearWorkspacePlaces(targetId);
    return this.validator.validateCollection(raw);
  }

  public async setAllWorkspacePlacesStatus(
    status: PlaceStatus,
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    const targetId =
      workspaceId ?? (await this.loadWorkspaceManifest()).defaultWorkspaceId;
    const raw = await this.workspaceApiClient.setAllWorkspacePlacesStatus(
      targetId,
      status,
    );
    return this.validator.validateCollection(raw);
  }

  public async loadWorkspaceTracks(
    workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    try {
      const targetId =
        workspaceId ?? (await this.loadWorkspaceManifest()).defaultWorkspaceId;
      const response = await this.fetchImpl(
        `/api/workspaces/${encodeURIComponent(targetId)}/tracks`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
        },
      );
      if (!response.ok) {
        return EMPTY_TRACK_COLLECTION;
      }
      return WorkspaceTrackCollectionSchema.parse(await response.json());
    } catch {
      return EMPTY_TRACK_COLLECTION;
    }
  }

  public async importWorkspaceTracks(
    workspaceId: string,
    tracks: readonly WorkspaceTrackFeature[],
    mode: ImportMergeMode,
  ): Promise<WorkspaceTrackCollection> {
    const response = await this.fetchImpl(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/tracks`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ tracks, mode }),
      },
    );
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to import workspace tracks (HTTP ${response.status}).`,
        response.status,
        "TRACKS_IMPORT_ERROR",
      );
    }
    return WorkspaceTrackCollectionSchema.parse(await response.json());
  }

  public async clearWorkspaceTracks(
    workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    const targetId =
      workspaceId ?? (await this.loadWorkspaceManifest()).defaultWorkspaceId;
    const response = await this.fetchImpl(
      `/api/workspaces/${encodeURIComponent(targetId)}/tracks`,
      {
        method: "DELETE",
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to clear workspace tracks (HTTP ${response.status}).`,
        response.status,
        "TRACKS_CLEAR_ERROR",
      );
    }
    return WorkspaceTrackCollectionSchema.parse(await response.json());
  }

  public async writeSnapshotToDirectory(
    _bundle: ReadOnlySnapshotBundle,
    filesMap: Readonly<Record<string, string>>,
  ): Promise<string | null> {
    const response = await this.fetchImpl("/api/snapshot/export", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ files: filesMap }),
    });

    if (!response.ok) {
      throw new ApiClientError(
        `Failed to write read-only snapshot to local workspace (HTTP ${response.status}).`,
        response.status,
        "SNAPSHOT_EXPORT_ERROR",
      );
    }

    const payload = (await response.json()) as { outputDir?: string };
    return payload.outputDir ?? "snapshot/";
  }

  public async getDataDirectoryPath(): Promise<string | null> {
    try {
      const response = await this.fetchImpl("/api/storage/info", {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        return null;
      }
      const payload = (await response.json()) as { dataDir?: string };
      return payload.dataDir ?? null;
    } catch {
      return null;
    }
  }

  public async exportFullBackup(): Promise<string | null> {
    const response = await this.fetchImpl("/api/storage/backup", {
      method: "POST",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to export local backup (HTTP ${response.status}).`,
        response.status,
        "BACKUP_ERROR",
      );
    }
    const payload = (await response.json()) as { backupDir?: string };
    return payload.backupDir ?? null;
  }

  public async loadBookmarks(): Promise<readonly CameraBookmark[]> {
    try {
      const response = await this.fetchImpl("/api/bookmarks", {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        return [];
      }
      const parsed = BookmarksFileSchema.parse(await response.json());
      return parsed.bookmarks;
    } catch {
      return [];
    }
  }

  public async createBookmark(
    input: CreateCameraBookmarkInput,
  ): Promise<CameraBookmark> {
    const response = await this.fetchImpl("/api/bookmarks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to create camera bookmark (HTTP ${response.status}).`,
        response.status,
        "BOOKMARK_CREATE_ERROR",
      );
    }
    return CameraBookmarkSchema.parse(await response.json());
  }

  public async renameBookmark(id: string, name: string): Promise<CameraBookmark> {
    const response = await this.fetchImpl(
      `/api/bookmarks/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name }),
      },
    );
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to rename camera bookmark (HTTP ${response.status}).`,
        response.status,
        "BOOKMARK_RENAME_ERROR",
      );
    }
    return CameraBookmarkSchema.parse(await response.json());
  }

  public async deleteBookmark(id: string): Promise<string> {
    const response = await this.fetchImpl(
      `/api/bookmarks/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to delete camera bookmark (HTTP ${response.status}).`,
        response.status,
        "BOOKMARK_DELETE_ERROR",
      );
    }
    const payload = (await response.json()) as { deletedId?: string };
    return payload.deletedId ?? id;
  }

  public async loadWorldClocks(): Promise<readonly WorldClockItem[]> {
    try {
      const response = await this.fetchImpl("/api/world-clocks", {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        return [...DEFAULT_WORLD_CLOCKS];
      }
      const parsed = WorldClocksFileSchema.parse(await response.json());
      return parsed.clocks;
    } catch {
      return [...DEFAULT_WORLD_CLOCKS];
    }
  }

  public async createWorldClock(
    input: CreateWorldClockInput,
  ): Promise<WorldClockItem> {
    const response = await this.fetchImpl("/api/world-clocks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to create world clock (HTTP ${response.status}).`,
        response.status,
        "WORLD_CLOCK_CREATE_ERROR",
      );
    }
    return WorldClockItemSchema.parse(await response.json());
  }

  public async deleteWorldClock(id: string): Promise<string> {
    const response = await this.fetchImpl(
      `/api/world-clocks/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to delete world clock (HTTP ${response.status}).`,
        response.status,
        "WORLD_CLOCK_DELETE_ERROR",
      );
    }
    const payload = (await response.json()) as { deletedId?: string };
    return payload.deletedId ?? id;
  }

  public async loadWebcams(): Promise<readonly LiveWebcamItem[]> {
    try {
      const response = await this.fetchImpl("/api/webcams", {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        return [...DEFAULT_LIVE_WEBCAMS];
      }
      const parsed = WebcamsFileSchema.parse(await response.json());
      return parsed.webcams;
    } catch {
      return [...DEFAULT_LIVE_WEBCAMS];
    }
  }

  public async createWebcam(
    input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    const response = await this.fetchImpl("/api/webcams", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to create public webcam (HTTP ${response.status}).`,
        response.status,
        "WEBCAM_CREATE_ERROR",
      );
    }
    return LiveWebcamItemSchema.parse(await response.json());
  }

  public async updateWebcam(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    const response = await this.fetchImpl(
      `/api/webcams/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(patch),
      },
    );
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to update public webcam (HTTP ${response.status}).`,
        response.status,
        "WEBCAM_UPDATE_ERROR",
      );
    }
    return LiveWebcamItemSchema.parse(await response.json());
  }

  public async deleteWebcam(id: string): Promise<string> {
    const response = await this.fetchImpl(
      `/api/webcams/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) {
      throw new ApiClientError(
        `Failed to delete public webcam (HTTP ${response.status}).`,
        response.status,
        "WEBCAM_DELETE_ERROR",
      );
    }
    const payload = (await response.json()) as { deletedId?: string };
    return payload.deletedId ?? id;
  }

  public async savePngSnapshot(
    suggestedFileName: string,
    pngBytes: Uint8Array,
  ): Promise<string | null> {
    if (typeof document === "undefined" || typeof URL === "undefined") {
      return suggestedFileName;
    }
    const blobBytes = new Uint8Array(pngBytes);
    const blob = new Blob([blobBytes], { type: "image/png" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = suggestedFileName.toLowerCase().endsWith(".png")
      ? suggestedFileName
      : `${suggestedFileName}.png`;
    link.click();
    URL.revokeObjectURL(url);
    return link.download;
  }

  public async saveMediaThumbnail(
    fileName: string,
    jpegBytes: Uint8Array,
  ): Promise<string> {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < jpegBytes.length; i += chunkSize) {
      binary += String.fromCharCode(...jpegBytes.subarray(i, i + chunkSize));
    }
    const base64 = btoa(binary);

    const response = await this.fetchImpl("/api/media", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ fileName, base64 }),
    });

    if (!response.ok) {
      throw new ApiClientError(
        `Failed to save media thumbnail "${fileName}" (HTTP ${response.status}).`,
        response.status,
        "MEDIA_SAVE_ERROR",
      );
    }

    const payload = (await response.json()) as { ref?: string; url?: string };
    return payload.ref ?? payload.url ?? `media/${fileName}`;
  }

  public async resolveMediaPreviewUrl(mediaRef: string): Promise<string | null> {
    if (mediaRef.startsWith("media/")) {
      const fileName = mediaRef.slice("media/".length);
      return `/api/media/${encodeURIComponent(fileName)}`;
    }
    return mediaRef;
  }
}
