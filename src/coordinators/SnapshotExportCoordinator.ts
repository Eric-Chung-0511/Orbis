import {
  BackupMergeEngine,
  CameraBookmarkSchema,
  EMPTY_TRACK_COLLECTION,
  GeoJsonValidator,
  LiveWebcamItemSchema,
  ReadOnlyModeError,
  ReadOnlySnapshotBuilder,
  WorldClockItemSchema,
  WorkspaceTrackCollectionSchema,
  type AppMode,
  type BackupImportMode,
  type BackupMergePreview,
  type BackupMergeSummary,
  type CreatePlaceInput,
  type ExportSnapshotResult,
  type FullWorkspaceBackupBundle,
  type ImportFullBackupResult,
  type PlaceFeature,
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

function toCreatePlaceInput(feature: PlaceFeature): CreatePlaceInput {
  const p = feature.properties;
  return {
    title: p.title,
    countryCode: p.countryCode,
    city: p.city,
    ...(p.stateOrRegion !== undefined ? { stateOrRegion: p.stateOrRegion } : {}),
    status: p.status,
    category: p.category,
    coordinates: feature.geometry.coordinates,
    tags: p.tags,
    companions: p.companions ?? [],
    visitLogs: p.visitLogs ?? [],
    ...(p.rating !== undefined ? { rating: p.rating } : {}),
    ...(p.visitedDate !== undefined ? { visitedDate: p.visitedDate } : {}),
    ...(p.tripDay !== undefined ? { tripDay: p.tripDay } : {}),
    ...(p.tripOrder !== undefined ? { tripOrder: p.tripOrder } : {}),
    markdownNote: p.markdownNote,
    images: p.images,
    attributes: p.attributes,
    metrics: p.metrics,
  };
}

function countBundlePlaces(bundle: FullWorkspaceBackupBundle): number {
  let total = 0;
  for (const ws of bundle.manifest.workspaces) {
    total += bundle.placesByWorkspace[ws.id]?.features.length ?? 0;
  }
  return total;
}

function countBundleTracks(bundle: FullWorkspaceBackupBundle): number {
  let total = 0;
  for (const ws of bundle.manifest.workspaces) {
    total += bundle.tracksByWorkspace[ws.id]?.features.length ?? 0;
  }
  return total;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates selective read-only snapshot building, privacy sanitization,
 * local directory export, and cross-device Smart Merge / full-database backups
 * via ReadOnlySnapshotBuilder, BackupMergeEngine, and IStorageAdapter.
 */
export class SnapshotExportCoordinator {
  private readonly storageAdapter: IStorageAdapter;
  private readonly snapshotBuilder: ReadOnlySnapshotBuilder;
  private readonly validator: GeoJsonValidator;
  private readonly backupMergeEngine: BackupMergeEngine;
  private readonly appMode: AppMode;

  public constructor(
    storageAdapter?: IStorageAdapter,
    snapshotBuilder: ReadOnlySnapshotBuilder = new ReadOnlySnapshotBuilder(),
    appMode: AppMode = StorageAdapterFactory.resolveAppMode(),
    validator: GeoJsonValidator = new GeoJsonValidator(),
    backupMergeEngine: BackupMergeEngine = new BackupMergeEngine(),
  ) {
    this.appMode = appMode;
    this.storageAdapter =
      storageAdapter ?? StorageAdapterFactory.createAdapter({ appMode });
    this.snapshotBuilder = snapshotBuilder;
    this.validator = validator;
    this.backupMergeEngine = backupMergeEngine;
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
   * Parses and strictly validates an incoming `orbis-backup-v1` JSON string
   * without writing anything to storage.
   */
  public parseAndValidateBackupJson(
    rawJsonText: string,
  ): FullWorkspaceBackupBundle {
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

    for (const ws of manifest.workspaces) {
      placesByWorkspace[ws.id] = rawPlacesMap[ws.id]
        ? this.validator.validateCollection(rawPlacesMap[ws.id])
        : this.validator.validateCollection({
            type: "FeatureCollection",
            features: [],
          });

      tracksByWorkspace[ws.id] = rawTracksMap[ws.id]
        ? WorkspaceTrackCollectionSchema.parse(rawTracksMap[ws.id])
        : EMPTY_TRACK_COLLECTION;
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

    return {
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
  }

  /**
   * Computes a read-only Smart Merge preview diff between the active local
   * storage and an incoming `orbis-backup-v1` JSON file. Zero storage writes.
   */
  public async previewFullBackupImport(
    currentManifest: WorkspaceManifest | null,
    rawJsonText: string,
  ): Promise<BackupMergePreview> {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError("previewFullBackupImport");
    }

    const incomingBundle = this.parseAndValidateBackupJson(rawJsonText);
    const resolvedManifest =
      currentManifest ?? (await this.storageAdapter.loadWorkspaceManifest());
    const localBundle = await this.buildFullBackupBundle(resolvedManifest);
    const { mergedBundle, summary } = this.backupMergeEngine.mergeBackupBundles(
      localBundle,
      incomingBundle,
    );

    return {
      incomingExportedAt: incomingBundle.exportedAt,
      incomingWorkspaceCount: incomingBundle.manifest.workspaces.length,
      incomingPlaceCount: countBundlePlaces(incomingBundle),
      incomingTrackCount: countBundleTracks(incomingBundle),
      incomingBookmarkCount: incomingBundle.bookmarks.length,
      incomingClockCount: incomingBundle.worldClocks.length,
      incomingWebcamCount: incomingBundle.webcams.length,
      localWorkspaceCount: localBundle.manifest.workspaces.length,
      localPlaceCount: countBundlePlaces(localBundle),
      mergeSummary: summary,
      resultingWorkspaceCount: mergedBundle.manifest.workspaces.length,
      resultingPlaceCount: countBundlePlaces(mergedBundle),
    };
  }

  /**
   * Validates and imports a full `orbis-backup-v1` JSON archive into the active
   * storage adapter (`pwa` IndexedDB or `studio` HTTP / Tauri).
   * Defaults to non-destructive Smart Merge (`mode: "merge"`), and supports
   * explicit full overwrite (`mode: "replace"`). Blocked in `viewer` mode.
   */
  public async importFullBackupJson(
    rawJsonText: string,
    options: {
      readonly mode?: BackupImportMode;
      readonly currentManifest?: WorkspaceManifest | null;
    } = {},
  ): Promise<ImportFullBackupResult> {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError("importFullBackupJson");
    }

    const mode: BackupImportMode = options.mode ?? "merge";
    const incomingBundle = this.parseAndValidateBackupJson(rawJsonText);

    let targetBundle: FullWorkspaceBackupBundle = incomingBundle;
    let mergeSummary: BackupMergeSummary | undefined;

    if (mode === "merge") {
      const resolvedManifest =
        options.currentManifest ??
        (await this.storageAdapter.loadWorkspaceManifest());
      const localBundle = await this.buildFullBackupBundle(resolvedManifest);
      const merged = this.backupMergeEngine.mergeBackupBundles(
        localBundle,
        incomingBundle,
      );
      targetBundle = merged.mergedBundle;
      mergeSummary = merged.summary;
    }

    if (typeof this.storageAdapter.restoreFullBackup === "function") {
      await this.storageAdapter.restoreFullBackup(targetBundle);
    } else {
      await this.syncBundleToStudioAdapter(targetBundle, mode);
    }

    return {
      workspaceCount: targetBundle.manifest.workspaces.length,
      placeCount: countBundlePlaces(targetBundle),
      trackCount: countBundleTracks(targetBundle),
      bookmarkCount: targetBundle.bookmarks.length,
      clockCount: targetBundle.worldClocks.length,
      webcamCount: targetBundle.webcams.length,
      mode,
      ...(mergeSummary ? { summary: mergeSummary } : {}),
    };
  }

  private async syncBundleToStudioAdapter(
    targetBundle: FullWorkspaceBackupBundle,
    mode: BackupImportMode,
  ): Promise<void> {
    const existingManifest = await this.storageAdapter.loadWorkspaceManifest();
    const existingById = new Map(
      existingManifest.workspaces.map((ws) => [ws.id, ws]),
    );
    const targetIds = new Set(targetBundle.manifest.workspaces.map((ws) => ws.id));

    for (const ws of targetBundle.manifest.workspaces) {
      const existingWs = existingById.get(ws.id);
      if (!existingWs) {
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
      } else if (
        (existingWs.name["zh-TW"] !== ws.name["zh-TW"] ||
          existingWs.name.en !== ws.name.en) &&
        typeof this.storageAdapter.renameWorkspace === "function"
      ) {
        await this.storageAdapter.renameWorkspace(ws.id, ws.name);
      }

      const targetFeatures = targetBundle.placesByWorkspace[ws.id]?.features ?? [];
      if (mode === "replace" || !existingWs) {
        const placeInputs = targetFeatures.map((feature) =>
          toCreatePlaceInput(feature),
        );
        await this.storageAdapter.importPlaces(ws.id, placeInputs, "replace");
      } else {
        const currentCollection = await this.storageAdapter.loadWorkspacePlaces(
          ws.id,
        );
        const currentById = new Map(
          currentCollection.features.map((feature) => [feature.id, feature]),
        );
        for (const feature of targetFeatures) {
          const existingFeature = currentById.get(feature.id);
          if (!existingFeature) {
            await this.storageAdapter.createPlace(
              toCreatePlaceInput(feature),
              ws.id,
            );
          } else if (
            JSON.stringify(existingFeature) !== JSON.stringify(feature)
          ) {
            await this.storageAdapter.updatePlace(
              feature.id,
              toCreatePlaceInput(feature),
              ws.id,
            );
          }
        }
      }

      const tracks = targetBundle.tracksByWorkspace[ws.id]?.features ?? [];
      if (
        tracks.length > 0 &&
        typeof this.storageAdapter.importWorkspaceTracks === "function"
      ) {
        await this.storageAdapter.importWorkspaceTracks(ws.id, tracks, "replace");
      } else if (
        mode === "replace" &&
        tracks.length === 0 &&
        typeof this.storageAdapter.clearWorkspaceTracks === "function"
      ) {
        await this.storageAdapter.clearWorkspaceTracks(ws.id);
      }
    }

    if (mode === "replace") {
      for (const existingWs of existingManifest.workspaces) {
        if (!targetIds.has(existingWs.id)) {
          await this.storageAdapter
            .deleteWorkspace(existingWs.id)
            .catch(() => undefined);
        }
      }
    }

    // Sync bookmarks
    if (
      typeof this.storageAdapter.loadBookmarks === "function" &&
      typeof this.storageAdapter.createBookmark === "function"
    ) {
      const existingBookmarks = await this.storageAdapter
        .loadBookmarks()
        .catch(() => []);
      const existingBookmarkIds = new Set(existingBookmarks.map((b) => b.id));
      const targetBookmarkIds = new Set(
        targetBundle.bookmarks.map((b) => b.id),
      );

      for (const bm of targetBundle.bookmarks) {
        if (!existingBookmarkIds.has(bm.id)) {
          await this.storageAdapter
            .createBookmark({
              name: bm.name,
              lng: bm.lng,
              lat: bm.lat,
              zoom: bm.zoom,
              pitch: bm.pitch,
              bearing: bm.bearing,
              projection: bm.projection,
              activeLens: bm.activeLens,
              workspaceId: bm.workspaceId,
            })
            .catch(() => undefined);
        } else {
          const prev = existingBookmarks.find((item) => item.id === bm.id);
          if (
            prev &&
            prev.name !== bm.name &&
            typeof this.storageAdapter.renameBookmark === "function"
          ) {
            await this.storageAdapter
              .renameBookmark(bm.id, bm.name)
              .catch(() => undefined);
          }
        }
      }

      if (
        mode === "replace" &&
        typeof this.storageAdapter.deleteBookmark === "function"
      ) {
        for (const existing of existingBookmarks) {
          if (!targetBookmarkIds.has(existing.id)) {
            await this.storageAdapter
              .deleteBookmark(existing.id)
              .catch(() => undefined);
          }
        }
      }
    }

    // Sync world clocks
    if (
      typeof this.storageAdapter.loadWorldClocks === "function" &&
      typeof this.storageAdapter.createWorldClock === "function"
    ) {
      const existingClocks = await this.storageAdapter
        .loadWorldClocks()
        .catch(() => []);
      const existingClockKeys = new Set(
        existingClocks.map((c) => `${c.id}|${c.timeZone}`),
      );
      const existingClockIds = new Set(existingClocks.map((c) => c.id));
      const targetClockIds = new Set(targetBundle.worldClocks.map((c) => c.id));

      for (const clock of targetBundle.worldClocks) {
        if (
          !existingClockIds.has(clock.id) &&
          !existingClockKeys.has(`${clock.id}|${clock.timeZone}`)
        ) {
          await this.storageAdapter
            .createWorldClock({
              id: clock.id,
              label: clock.label,
              timeZone: clock.timeZone,
              lng: clock.lng,
              lat: clock.lat,
            })
            .catch(() => undefined);
        }
      }

      if (
        mode === "replace" &&
        typeof this.storageAdapter.deleteWorldClock === "function"
      ) {
        for (const existing of existingClocks) {
          if (!targetClockIds.has(existing.id)) {
            await this.storageAdapter
              .deleteWorldClock(existing.id)
              .catch(() => undefined);
          }
        }
      }
    }

    // Sync webcams
    if (
      typeof this.storageAdapter.loadWebcams === "function" &&
      typeof this.storageAdapter.createWebcam === "function"
    ) {
      const existingWebcams = await this.storageAdapter
        .loadWebcams()
        .catch(() => []);
      const existingWebcamById = new Map(
        existingWebcams.map((cam) => [cam.id, cam]),
      );
      const targetWebcamIds = new Set(targetBundle.webcams.map((c) => c.id));

      for (const cam of targetBundle.webcams) {
        const prev = existingWebcamById.get(cam.id);
        if (!prev) {
          await this.storageAdapter
            .createWebcam({
              id: cam.id,
              name: cam.name,
              city: cam.city,
              countryCode: cam.countryCode,
              lng: cam.lng,
              lat: cam.lat,
              category: cam.category,
              feedType: cam.feedType,
              streamUrl: cam.streamUrl,
              sourcePageUrl: cam.sourcePageUrl,
              operatorAttribution: cam.operatorAttribution,
              ...(cam.timeZone ? { timeZone: cam.timeZone } : {}),
            })
            .catch(() => undefined);
        } else if (
          JSON.stringify(prev) !== JSON.stringify(cam) &&
          typeof this.storageAdapter.updateWebcam === "function"
        ) {
          await this.storageAdapter
            .updateWebcam(cam.id, {
              name: cam.name,
              city: cam.city,
              countryCode: cam.countryCode,
              lng: cam.lng,
              lat: cam.lat,
              category: cam.category,
              feedType: cam.feedType,
              streamUrl: cam.streamUrl,
              sourcePageUrl: cam.sourcePageUrl,
              operatorAttribution: cam.operatorAttribution,
              ...(cam.timeZone ? { timeZone: cam.timeZone } : {}),
            })
            .catch(() => undefined);
        }
      }

      if (
        mode === "replace" &&
        typeof this.storageAdapter.deleteWebcam === "function"
      ) {
        for (const existing of existingWebcams) {
          if (!targetWebcamIds.has(existing.id)) {
            await this.storageAdapter
              .deleteWebcam(existing.id)
              .catch(() => undefined);
          }
        }
      }
    }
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
