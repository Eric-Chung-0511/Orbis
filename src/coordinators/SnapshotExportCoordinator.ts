import {
  CameraBookmarkSchema,
  EMPTY_TRACK_COLLECTION,
  GeoJsonValidator,
  LiveWebcamItemSchema,
  ReadOnlyModeError,
  ReadOnlySnapshotBuilder,
  WorldClockItemSchema,
  WorkspaceTrackCollectionSchema,
  type AppMode,
  type ExportSnapshotResult,
  type FullWorkspaceBackupBundle,
  type ImportFullBackupResult,
  type PlacesFeatureCollection,
  type ReadOnlySnapshotBundle,
  type SnapshotExportOptions,
  type WorkspaceManifest,
  type WorkspaceMetadata,
  type WorkspaceTrackCollection,
} from "../domain/index.ts";
import {
  StorageAdapterFactory,
  type IStorageAdapter,
} from "../services/storage/index.ts";

/**
 * Layer 2 Coordinator:
 * Orchestrates selective read-only snapshot building, privacy sanitization,
 * local directory export, and desktop full-database backups via ReadOnlySnapshotBuilder
 * and IStorageAdapter.
 */
export class SnapshotExportCoordinator {
  private readonly storageAdapter: IStorageAdapter;
  private readonly snapshotBuilder: ReadOnlySnapshotBuilder;
  private readonly validator: GeoJsonValidator;
  private readonly appMode: AppMode;

  public constructor(
    storageAdapter?: IStorageAdapter,
    snapshotBuilder: ReadOnlySnapshotBuilder = new ReadOnlySnapshotBuilder(),
    appMode: AppMode = StorageAdapterFactory.resolveAppMode(),
    validator: GeoJsonValidator = new GeoJsonValidator(),
  ) {
    this.appMode = appMode;
    this.storageAdapter =
      storageAdapter ?? StorageAdapterFactory.createAdapter({ appMode });
    this.snapshotBuilder = snapshotBuilder;
    this.validator = validator;
  }

  public getDefaultSelectedWorkspaceIds(
    workspaces: readonly WorkspaceMetadata[],
  ): string[] {
    const shareable = workspaces
      .filter((workspace) => workspace.isShareable)
      .map((workspace) => workspace.id);
    if (shareable.length > 0) {
      return shareable;
    }
    return workspaces[0] ? [workspaces[0].id] : [];
  }

  public async buildSnapshot(
    manifest: WorkspaceManifest,
    options: SnapshotExportOptions,
  ): Promise<ReadOnlySnapshotBundle> {
    const collectionsByWorkspaceId: Record<string, PlacesFeatureCollection> =
      {};
    const tracksByWorkspaceId: Record<string, WorkspaceTrackCollection> = {};

    for (const workspaceId of options.workspaceIds) {
      if (manifest.workspaces.some((w) => w.id === workspaceId)) {
        collectionsByWorkspaceId[workspaceId] =
          await this.storageAdapter.loadWorkspacePlaces(workspaceId);
        if (typeof this.storageAdapter.loadWorkspaceTracks === "function") {
          const tracks = await this.storageAdapter
            .loadWorkspaceTracks(workspaceId)
            .catch(() => null);
          if (tracks && tracks.features.length > 0) {
            tracksByWorkspaceId[workspaceId] = tracks;
          }
        }
      }
    }

    const allBookmarks =
      typeof this.storageAdapter.loadBookmarks === "function"
        ? await this.storageAdapter.loadBookmarks().catch(() => [])
        : [];

    const allWorldClocks =
      typeof this.storageAdapter.loadWorldClocks === "function"
        ? await this.storageAdapter.loadWorldClocks().catch(() => undefined)
        : undefined;

    const allWebcams =
      typeof this.storageAdapter.loadWebcams === "function"
        ? await this.storageAdapter.loadWebcams().catch(() => undefined)
        : undefined;

    return this.snapshotBuilder.buildSnapshot(
      manifest,
      collectionsByWorkspaceId,
      options,
      new Date().toISOString(),
      allBookmarks,
      allWorldClocks,
      tracksByWorkspaceId,
      allWebcams,
    );
  }

  public async exportSnapshot(
    manifest: WorkspaceManifest,
    options: SnapshotExportOptions,
  ): Promise<ExportSnapshotResult> {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError("exportReadOnlySnapshot");
    }

    const bundle = await this.buildSnapshot(manifest, options);
    const filesMap = this.snapshotBuilder.serializeToFilesMap(bundle);

    let exportedPath: string | null = null;
    if (typeof this.storageAdapter.writeSnapshotToDirectory === "function") {
      exportedPath = await this.storageAdapter.writeSnapshotToDirectory(
        bundle,
        filesMap,
      );
    }

    return {
      bundle,
      exportedPath,
      filesMap,
    };
  }

  public async getLocalDataDirectoryPath(): Promise<string | null> {
    if (typeof this.storageAdapter.getDataDirectoryPath === "function") {
      return this.storageAdapter.getDataDirectoryPath();
    }
    return null;
  }

  public async exportFullBackup(): Promise<string | null> {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError("exportFullBackup");
    }
    if (typeof this.storageAdapter.exportFullBackup === "function") {
      return this.storageAdapter.exportFullBackup();
    }
    return null;
  }

  /**
   * Builds a lossless full JSON backup archive containing all workspaces,
   * places, tracks, bookmarks, world clocks, and webcams for on-device export
   * and Mac/iPhone sync. Blocked in read-only `viewer` mode.
   */
  public async buildFullBackupBundle(
    manifest: WorkspaceManifest,
  ): Promise<FullWorkspaceBackupBundle> {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError("exportFullBackupJson");
    }

    const validatedManifest = this.validator.validateWorkspaceManifest(manifest);
    const placesByWorkspace: Record<string, PlacesFeatureCollection> = {};
    const tracksByWorkspace: Record<string, WorkspaceTrackCollection> = {};

    for (const ws of validatedManifest.workspaces) {
      placesByWorkspace[ws.id] = await this.storageAdapter.loadWorkspacePlaces(
        ws.id,
      );
      if (typeof this.storageAdapter.loadWorkspaceTracks === "function") {
        tracksByWorkspace[ws.id] = await this.storageAdapter
          .loadWorkspaceTracks(ws.id)
          .catch(() => EMPTY_TRACK_COLLECTION);
      } else {
        tracksByWorkspace[ws.id] = EMPTY_TRACK_COLLECTION;
      }
    }

    const bookmarks =
      typeof this.storageAdapter.loadBookmarks === "function"
        ? await this.storageAdapter.loadBookmarks().catch(() => [])
        : [];
    const worldClocks =
      typeof this.storageAdapter.loadWorldClocks === "function"
        ? await this.storageAdapter.loadWorldClocks().catch(() => [])
        : [];
    const webcams =
      typeof this.storageAdapter.loadWebcams === "function"
        ? await this.storageAdapter.loadWebcams().catch(() => [])
        : [];

    return {
      format: "orbis-backup-v1",
      exportedAt: new Date().toISOString(),
      manifest: validatedManifest,
      placesByWorkspace,
      tracksByWorkspace,
      bookmarks,
      worldClocks,
      webcams,
    };
  }

  public async exportFullBackupJson(manifest: WorkspaceManifest): Promise<{
    readonly bundle: FullWorkspaceBackupBundle;
    readonly fileName: string;
    readonly jsonText: string;
  }> {
    const bundle = await this.buildFullBackupBundle(manifest);
    const jsonText = JSON.stringify(bundle, null, 2);
    const dateStamp = bundle.exportedAt.slice(0, 10);
    const fileName = `orbis-backup-${dateStamp}.json`;

    if (typeof document !== "undefined" && typeof URL !== "undefined") {
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
    }

    return { bundle, fileName, jsonText };
  }

  /**
   * Validates and restores a full `orbis-backup-v1` JSON archive into the
   * active storage adapter (IndexedDB in PWA mode, or workspace-by-workspace
   * sync in Studio mode). Blocked in read-only `viewer` mode.
   */
  public async importFullBackupJson(
    rawJsonText: string,
  ): Promise<ImportFullBackupResult> {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError("importFullBackupJson");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJsonText);
    } catch {
      throw new Error("Backup file is not valid JSON.");
    }

    if (!parsed || typeof parsed !== "object") {
      throw new Error("Backup file must be a JSON object.");
    }

    const raw = parsed as Record<string, unknown>;
    if (raw["format"] !== "orbis-backup-v1") {
      throw new Error(
        'Unsupported backup format. Expected "orbis-backup-v1".',
      );
    }

    const manifest = this.validator.validateWorkspaceManifest(raw["manifest"]);
    const rawPlacesMap = (raw["placesByWorkspace"] ?? {}) as Record<
      string,
      unknown
    >;
    const rawTracksMap = (raw["tracksByWorkspace"] ?? {}) as Record<
      string,
      unknown
    >;

    const placesByWorkspace: Record<string, PlacesFeatureCollection> = {};
    const tracksByWorkspace: Record<string, WorkspaceTrackCollection> = {};
    let totalPlaces = 0;
    let totalTracks = 0;

    for (const ws of manifest.workspaces) {
      const placesCollection = rawPlacesMap[ws.id]
        ? this.validator.validateCollection(rawPlacesMap[ws.id])
        : this.validator.validateCollection({
            type: "FeatureCollection",
            features: [],
          });
      placesByWorkspace[ws.id] = placesCollection;
      totalPlaces += placesCollection.features.length;

      const trackCollection = rawTracksMap[ws.id]
        ? WorkspaceTrackCollectionSchema.parse(rawTracksMap[ws.id])
        : EMPTY_TRACK_COLLECTION;
      tracksByWorkspace[ws.id] = trackCollection;
      totalTracks += trackCollection.features.length;
    }

    const bookmarks = Array.isArray(raw["bookmarks"])
      ? raw["bookmarks"].map((bm) => CameraBookmarkSchema.parse(bm))
      : [];
    const worldClocks = Array.isArray(raw["worldClocks"])
      ? raw["worldClocks"].map((clock) => WorldClockItemSchema.parse(clock))
      : [];
    const webcams = Array.isArray(raw["webcams"])
      ? raw["webcams"].map((cam) => LiveWebcamItemSchema.parse(cam))
      : [];

    const validatedBundle: FullWorkspaceBackupBundle = {
      format: "orbis-backup-v1",
      exportedAt:
        typeof raw["exportedAt"] === "string"
          ? raw["exportedAt"]
          : new Date().toISOString(),
      manifest,
      placesByWorkspace,
      tracksByWorkspace,
      bookmarks,
      worldClocks,
      webcams,
    };

    if (typeof this.storageAdapter.restoreFullBackup === "function") {
      await this.storageAdapter.restoreFullBackup(validatedBundle);
    } else {
      // Cross-device sync path for Studio HTTP / Tauri adapters
      const existingManifest =
        await this.storageAdapter.loadWorkspaceManifest();
      const existingIds = new Set(
        existingManifest.workspaces.map((ws) => ws.id),
      );

      for (const ws of manifest.workspaces) {
        if (!existingIds.has(ws.id)) {
          await this.storageAdapter.createWorkspace({
            id: ws.id,
            name: ws.name,
            description: ws.description,
            themeType: ws.themeType,
            defaultVisualMode: ws.defaultVisualMode,
            colorScheme: ws.colorScheme,
            metricFields: ws.metricFields,
            dimensionFields: ws.dimensionFields,
            isShareable: ws.isShareable,
          });
        }
        const features = placesByWorkspace[ws.id]?.features ?? [];
        const placeInputs = features.map((f) => ({
          title: f.properties.title,
          countryCode: f.properties.countryCode,
          city: f.properties.city,
          ...(f.properties.stateOrRegion !== undefined
            ? { stateOrRegion: f.properties.stateOrRegion }
            : {}),
          status: f.properties.status,
          category: f.properties.category,
          coordinates: f.geometry.coordinates,
          tags: f.properties.tags,
          companions: f.properties.companions ?? [],
          visitLogs: f.properties.visitLogs ?? [],
          ...(f.properties.rating !== undefined
            ? { rating: f.properties.rating }
            : {}),
          ...(f.properties.visitedDate !== undefined
            ? { visitedDate: f.properties.visitedDate }
            : {}),
          ...(f.properties.tripDay !== undefined
            ? { tripDay: f.properties.tripDay }
            : {}),
          ...(f.properties.tripOrder !== undefined
            ? { tripOrder: f.properties.tripOrder }
            : {}),
          markdownNote: f.properties.markdownNote,
          images: f.properties.images,
          attributes: f.properties.attributes,
          metrics: f.properties.metrics,
        }));
        await this.storageAdapter.importPlaces(ws.id, placeInputs, "replace");

        const tracks = tracksByWorkspace[ws.id]?.features ?? [];
        if (
          tracks.length > 0 &&
          typeof this.storageAdapter.importWorkspaceTracks === "function"
        ) {
          await this.storageAdapter.importWorkspaceTracks(
            ws.id,
            tracks,
            "replace",
          );
        }
      }
    }

    return {
      workspaceCount: manifest.workspaces.length,
      placeCount: totalPlaces,
      trackCount: totalTracks,
      bookmarkCount: bookmarks.length,
      clockCount: worldClocks.length,
    };
  }

  public async savePngSnapshot(
    suggestedFileName: string,
    pngBytes: Uint8Array,
  ): Promise<string | null> {
    if (typeof this.storageAdapter.savePngSnapshot === "function") {
      return this.storageAdapter.savePngSnapshot(suggestedFileName, pngBytes);
    }

    if (typeof document !== "undefined" && typeof URL !== "undefined") {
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

    return suggestedFileName;
  }
}
