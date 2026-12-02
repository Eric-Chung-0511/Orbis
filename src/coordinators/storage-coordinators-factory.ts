import type { AppMode } from "../domain/ReadOnlyModeError.ts";
import { StorageAdapterFactory } from "../services/storage/index.ts";
import { BookmarkCoordinator } from "./BookmarkCoordinator.ts";
import { LiveWebcamCoordinator } from "./LiveWebcamCoordinator.ts";
import { OsintFeedCoordinator } from "./OsintFeedCoordinator.ts";
import { PhotoIngestCoordinator } from "./PhotoIngestCoordinator.ts";
import { PlaceRepositoryManager } from "./PlaceRepositoryManager.ts";
import { SnapshotExportCoordinator } from "./SnapshotExportCoordinator.ts";
import { WorldClockCoordinator } from "./WorldClockCoordinator.ts";
import { WorkspaceDatasetManager } from "./WorkspaceDatasetManager.ts";

export interface StorageBoundCoordinators {
  readonly appMode: AppMode;
  readonly placeRepository: PlaceRepositoryManager;
  readonly workspaceManager: WorkspaceDatasetManager;
  readonly snapshotExportCoordinator: SnapshotExportCoordinator;
  readonly bookmarkCoordinator: BookmarkCoordinator;
  readonly photoIngestCoordinator: PhotoIngestCoordinator;
  readonly osintFeedCoordinator: OsintFeedCoordinator;
  readonly worldClockCoordinator: WorldClockCoordinator;
  readonly liveWebcamCoordinator: LiveWebcamCoordinator;
}

/**
 * Layer 2 Coordinator Wiring Helper:
 * Resolves AppMode & injects a single shared IStorageAdapter across PlaceRepositoryManager,
 * WorkspaceDatasetManager, SnapshotExportCoordinator, BookmarkCoordinator, and PhotoIngestCoordinator
 * so Layer 1 Facade stays strictly decoupled from Layer 3 storage implementations.
 */
export function createStorageBoundCoordinators(
  explicitMode?: AppMode,
): StorageBoundCoordinators {
  const appMode = explicitMode ?? StorageAdapterFactory.resolveAppMode();
  const adapter = StorageAdapterFactory.createAdapter({ appMode });

  return {
    appMode,
    placeRepository: new PlaceRepositoryManager(adapter),
    workspaceManager: new WorkspaceDatasetManager(adapter),
    snapshotExportCoordinator: new SnapshotExportCoordinator(
      adapter,
      undefined,
      appMode,
    ),
    bookmarkCoordinator: new BookmarkCoordinator(adapter, appMode),
    photoIngestCoordinator: new PhotoIngestCoordinator({
      storageAdapter: adapter,
      appMode,
    }),
    osintFeedCoordinator: new OsintFeedCoordinator({
      storageAdapter: adapter,
      appMode,
    }),
    worldClockCoordinator: new WorldClockCoordinator({
      storageAdapter: adapter,
      appMode,
    }),
    liveWebcamCoordinator: new LiveWebcamCoordinator({
      storageAdapter: adapter,
      appMode,
    }),
  };
}
