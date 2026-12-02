import type {
  CameraBookmark,
  CreateCameraBookmarkInput,
} from "../../domain/bookmark-schema.ts";
import type {
  CreateWorldClockInput,
  WorldClockItem,
} from "../../domain/world-clock-schema.ts";
import type {
  CreateLiveWebcamInput,
  LiveWebcamItem,
  UpdateLiveWebcamInput,
} from "../../domain/webcam-schema.ts";
import type {
  WorkspaceTrackCollection,
  WorkspaceTrackFeature,
} from "../../domain/track-schema.ts";
import type {
  CreatePlaceInput,
  PlaceFeature,
  PlacesFeatureCollection,
  PlaceStatus,
  UpdatePlaceInput,
} from "../../domain/place-schema.ts";
import type {
  FullWorkspaceBackupBundle,
  ReadOnlySnapshotBundle,
  StorageAdapterName,
} from "../../domain/types.ts";
import type {
  BilingualText,
  CreateWorkspaceInput,
  ImportMergeMode,
  WorkspaceManifest,
  WorkspaceMetadata,
} from "../../domain/workspace-schema.ts";

/**
 * Layer 3 Storage Adapter Contract (Adapter Pattern):
 * Unifies persistence across Web Dev HTTP API, macOS Tauri Native FS,
 * and Read-Only Static Snapshot hosting without leaking runtime details upward.
 */
export interface IStorageAdapter {
  readonly adapterName: StorageAdapterName;
  readonly isReadOnly: boolean;

  loadWorkspaceManifest(): Promise<WorkspaceManifest>;
  createWorkspace(input: CreateWorkspaceInput): Promise<WorkspaceMetadata>;
  renameWorkspace?(
    workspaceId: string,
    name: BilingualText,
  ): Promise<WorkspaceMetadata>;
  deleteWorkspace(workspaceId: string): Promise<string>;
  importPlaces(
    workspaceId: string,
    places: readonly CreatePlaceInput[],
    mode: ImportMergeMode,
  ): Promise<PlacesFeatureCollection>;

  loadWorkspacePlaces(workspaceId?: string): Promise<PlacesFeatureCollection>;
  createPlace(
    input: CreatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature>;
  updatePlace(
    id: string,
    input: UpdatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature>;
  deletePlace(id: string, workspaceId?: string): Promise<string>;
  clearWorkspacePlaces(workspaceId?: string): Promise<PlacesFeatureCollection>;
  setAllWorkspacePlacesStatus(
    status: PlaceStatus,
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection>;

  loadWorkspaceTracks?(workspaceId?: string): Promise<WorkspaceTrackCollection>;
  importWorkspaceTracks?(
    workspaceId: string,
    tracks: readonly WorkspaceTrackFeature[],
    mode: ImportMergeMode,
  ): Promise<WorkspaceTrackCollection>;
  clearWorkspaceTracks?(workspaceId?: string): Promise<WorkspaceTrackCollection>;

  loadBookmarks?(): Promise<readonly CameraBookmark[]>;
  createBookmark?(input: CreateCameraBookmarkInput): Promise<CameraBookmark>;
  renameBookmark?(id: string, name: string): Promise<CameraBookmark>;
  deleteBookmark?(id: string): Promise<string>;

  loadWorldClocks?(): Promise<readonly WorldClockItem[]>;
  createWorldClock?(input: CreateWorldClockInput): Promise<WorldClockItem>;
  deleteWorldClock?(id: string): Promise<string>;

  loadWebcams?(): Promise<readonly LiveWebcamItem[]>;
  createWebcam?(input: CreateLiveWebcamInput): Promise<LiveWebcamItem>;
  updateWebcam?(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem>;
  deleteWebcam?(id: string): Promise<string>;

  savePngSnapshot?(
    suggestedFileName: string,
    pngBytes: Uint8Array,
  ): Promise<string | null>;

  saveMediaThumbnail?(
    fileName: string,
    jpegBytes: Uint8Array,
  ): Promise<string>;
  resolveMediaPreviewUrl?(mediaRef: string): Promise<string | null>;

  readCacheJson?<T = unknown>(cacheFileName: string): Promise<T | null>;
  writeCacheJson?(cacheFileName: string, payload: unknown): Promise<void>;

  writeSnapshotToDirectory?(
    bundle: ReadOnlySnapshotBundle,
    filesMap: Readonly<Record<string, string>>,
  ): Promise<string | null>;
  getDataDirectoryPath?(): Promise<string | null>;
  exportFullBackup?(): Promise<string | null>;
  restoreFullBackup?(bundle: FullWorkspaceBackupBundle): Promise<void>;
}
