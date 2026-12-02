import {
  BookmarksFileSchema,
  DEFAULT_LIVE_WEBCAMS,
  DEFAULT_WORLD_CLOCKS,
  EMPTY_TRACK_COLLECTION,
  GeoJsonValidator,
  ReadOnlyModeError,
  WebcamsFileSchema,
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
import type { IStorageAdapter } from "./IStorageAdapter.ts";

export interface StaticSnapshotAdapterOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly validator?: GeoJsonValidator;
}

/**
 * Layer 3 Storage Adapter (Public Read-Only Viewer Mode):
 * Loads static workspaces.json and workspace GeoJSON files from ./snapshot/.
 * Every write method unconditionally throws ReadOnlyModeError.
 */
export class StaticSnapshotAdapter implements IStorageAdapter {
  public readonly adapterName: StorageAdapterName = "static_snapshot";
  public readonly isReadOnly = true;

  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly validator: GeoJsonValidator;

  public constructor(options: StaticSnapshotAdapterOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "./snapshot").replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.validator = options.validator ?? new GeoJsonValidator();
  }

  public async loadWorkspaceManifest(): Promise<WorkspaceManifest> {
    const raw = await this.fetchStaticJson(`${this.baseUrl}/workspaces.json`);
    return this.validator.validateWorkspaceManifest(raw);
  }

  public async loadWorkspacePlaces(
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    const resolvedId = workspaceId?.trim();
    if (!resolvedId) {
      const manifest = await this.loadWorkspaceManifest();
      return this.loadWorkspacePlaces(manifest.defaultWorkspaceId);
    }

    const raw = await this.fetchStaticJson(
      `${this.baseUrl}/${encodeURIComponent(resolvedId)}.geojson`,
    );
    return this.validator.validateCollection(raw);
  }

  public async createWorkspace(
    _input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    throw new ReadOnlyModeError("createWorkspace");
  }

  public async deleteWorkspace(_workspaceId: string): Promise<string> {
    throw new ReadOnlyModeError("deleteWorkspace");
  }

  public async importPlaces(
    _workspaceId: string,
    _places: readonly CreatePlaceInput[],
    _mode: ImportMergeMode,
  ): Promise<PlacesFeatureCollection> {
    throw new ReadOnlyModeError("importPlaces");
  }

  public async createPlace(
    _input: CreatePlaceInput,
    _workspaceId?: string,
  ): Promise<PlaceFeature> {
    throw new ReadOnlyModeError("createPlace");
  }

  public async updatePlace(
    _id: string,
    _input: UpdatePlaceInput,
    _workspaceId?: string,
  ): Promise<PlaceFeature> {
    throw new ReadOnlyModeError("updatePlace");
  }

  public async deletePlace(_id: string, _workspaceId?: string): Promise<string> {
    throw new ReadOnlyModeError("deletePlace");
  }

  public async clearWorkspacePlaces(
    _workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    throw new ReadOnlyModeError("clearWorkspacePlaces");
  }

  public async setAllWorkspacePlacesStatus(
    _status: PlaceStatus,
    _workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    throw new ReadOnlyModeError("setAllWorkspacePlacesStatus");
  }

  public async loadWorkspaceTracks(
    workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    const resolvedId = workspaceId?.trim();
    if (!resolvedId) {
      const manifest = await this.loadWorkspaceManifest();
      return this.loadWorkspaceTracks(manifest.defaultWorkspaceId);
    }
    try {
      const raw = await this.fetchStaticJson(
        `${this.baseUrl}/${encodeURIComponent(resolvedId)}.tracks.geojson`,
      );
      return WorkspaceTrackCollectionSchema.parse(raw);
    } catch {
      return EMPTY_TRACK_COLLECTION;
    }
  }

  public async importWorkspaceTracks(
    _workspaceId: string,
    _tracks: readonly WorkspaceTrackFeature[],
    _mode: ImportMergeMode,
  ): Promise<WorkspaceTrackCollection> {
    throw new ReadOnlyModeError("importWorkspaceTracks");
  }

  public async clearWorkspaceTracks(
    _workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    throw new ReadOnlyModeError("clearWorkspaceTracks");
  }

  public async loadBookmarks(): Promise<readonly CameraBookmark[]> {
    try {
      const raw = await this.fetchStaticJson(`${this.baseUrl}/bookmarks.json`);
      return BookmarksFileSchema.parse(raw).bookmarks;
    } catch {
      return [];
    }
  }

  public async createBookmark(
    _input: CreateCameraBookmarkInput,
  ): Promise<CameraBookmark> {
    throw new ReadOnlyModeError("createCameraBookmark");
  }

  public async renameBookmark(
    _id: string,
    _name: string,
  ): Promise<CameraBookmark> {
    throw new ReadOnlyModeError("renameCameraBookmark");
  }

  public async deleteBookmark(_id: string): Promise<string> {
    throw new ReadOnlyModeError("deleteCameraBookmark");
  }

  public async loadWorldClocks(): Promise<readonly WorldClockItem[]> {
    try {
      const raw = await this.fetchStaticJson(`${this.baseUrl}/world-clocks.json`);
      return WorldClocksFileSchema.parse(raw).clocks;
    } catch {
      return [...DEFAULT_WORLD_CLOCKS];
    }
  }

  public async createWorldClock(
    _input: CreateWorldClockInput,
  ): Promise<WorldClockItem> {
    throw new ReadOnlyModeError("createWorldClock");
  }

  public async deleteWorldClock(_id: string): Promise<string> {
    throw new ReadOnlyModeError("deleteWorldClock");
  }

  public async loadWebcams(): Promise<readonly LiveWebcamItem[]> {
    try {
      const raw = await this.fetchStaticJson(`${this.baseUrl}/webcams.json`);
      return WebcamsFileSchema.parse(raw).webcams;
    } catch {
      return [...DEFAULT_LIVE_WEBCAMS];
    }
  }

  public async createWebcam(
    _input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    throw new ReadOnlyModeError("addCustomWebcam");
  }

  public async updateWebcam(
    _id: string,
    _patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    throw new ReadOnlyModeError("updateWebcam");
  }

  public async deleteWebcam(_id: string): Promise<string> {
    throw new ReadOnlyModeError("deleteCustomWebcam");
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
    _fileName: string,
    _jpegBytes: Uint8Array,
  ): Promise<string> {
    throw new ReadOnlyModeError("saveMediaThumbnail");
  }

  public async resolveMediaPreviewUrl(mediaRef: string): Promise<string | null> {
    if (
      mediaRef.startsWith("http://") ||
      mediaRef.startsWith("https://") ||
      mediaRef.startsWith("data:")
    ) {
      return mediaRef;
    }
    return null;
  }

  private async fetchStaticJson(url: string): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Network error";
      throw new ApiClientError(
        `Unable to load read-only snapshot asset "${url}": ${reason}`,
        0,
        "SNAPSHOT_FETCH_ERROR",
      );
    }

    if (!response.ok) {
      throw new ApiClientError(
        `Read-only snapshot asset "${url}" returned HTTP ${response.status}.`,
        response.status,
        "SNAPSHOT_NOT_FOUND",
      );
    }

    return (await response.json()) as unknown;
  }
}
