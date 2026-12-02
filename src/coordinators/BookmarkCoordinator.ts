import {
  CameraBookmarkSchema,
  CreateCameraBookmarkInputSchema,
  ReadOnlyModeError,
  RenameCameraBookmarkInputSchema,
  type AppMode,
  type CameraBookmark,
  type CreateCameraBookmarkInput,
} from "../domain/index.ts";
import {
  StorageAdapterFactory,
  type IStorageAdapter,
} from "../services/storage/index.ts";

/**
 * Layer 2 Coordinator:
 * Manages Camera Bookmarks (`data/bookmarks.json`) across Studio and Viewer modes.
 * Enforces strict ReadOnlyModeError guards on all write mutations in viewer mode.
 */
export class BookmarkCoordinator {
  private readonly storageAdapter: IStorageAdapter;
  private readonly appMode: AppMode;
  private bookmarks: CameraBookmark[] = [];

  public constructor(
    storageAdapter?: IStorageAdapter,
    appMode: AppMode = StorageAdapterFactory.resolveAppMode(),
  ) {
    this.appMode = appMode;
    this.storageAdapter =
      storageAdapter ?? StorageAdapterFactory.createAdapter({ appMode });
  }

  public getBookmarks(): readonly CameraBookmark[] {
    return this.bookmarks;
  }

  public getById(id: string): CameraBookmark | undefined {
    return this.bookmarks.find((item) => item.id === id);
  }

  public async loadBookmarks(): Promise<readonly CameraBookmark[]> {
    if (typeof this.storageAdapter.loadBookmarks !== "function") {
      this.bookmarks = [];
      return this.bookmarks;
    }
    try {
      const loaded = await this.storageAdapter.loadBookmarks();
      this.bookmarks = loaded.map((item) => CameraBookmarkSchema.parse(item));
      return this.bookmarks;
    } catch (error) {
      console.warn(
        "[BookmarkCoordinator] Unable to load camera bookmarks:",
        error instanceof Error ? error.message : String(error),
      );
      this.bookmarks = [];
      return this.bookmarks;
    }
  }

  public async createBookmark(
    input: CreateCameraBookmarkInput,
  ): Promise<CameraBookmark> {
    this.assertStudioMode("createCameraBookmark");
    const validated = CreateCameraBookmarkInputSchema.parse(input);
    if (typeof this.storageAdapter.createBookmark !== "function") {
      throw new Error("Active storage adapter does not support creating bookmarks.");
    }
    const created = CameraBookmarkSchema.parse(
      await this.storageAdapter.createBookmark(validated),
    );
    this.bookmarks = [created, ...this.bookmarks];
    return created;
  }

  public async renameBookmark(id: string, name: string): Promise<CameraBookmark> {
    this.assertStudioMode("renameCameraBookmark");
    const validated = RenameCameraBookmarkInputSchema.parse({ name });
    if (typeof this.storageAdapter.renameBookmark !== "function") {
      throw new Error("Active storage adapter does not support renaming bookmarks.");
    }
    const updated = CameraBookmarkSchema.parse(
      await this.storageAdapter.renameBookmark(id, validated.name),
    );
    this.bookmarks = this.bookmarks.map((item) =>
      item.id === updated.id ? updated : item,
    );
    return updated;
  }

  public async deleteBookmark(id: string): Promise<string> {
    this.assertStudioMode("deleteCameraBookmark");
    if (typeof this.storageAdapter.deleteBookmark !== "function") {
      throw new Error("Active storage adapter does not support deleting bookmarks.");
    }
    const deletedId = await this.storageAdapter.deleteBookmark(id);
    this.bookmarks = this.bookmarks.filter((item) => item.id !== deletedId);
    return deletedId;
  }

  private assertStudioMode(operation: string): void {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError(operation);
    }
  }
}
