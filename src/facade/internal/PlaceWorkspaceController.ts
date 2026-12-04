import type {
  Coordinates,
  CountryCode,
  CreatePlaceInput,
  PlaceFeature,
  UpdatePlaceInput,
  VisitLogEntry,
} from "../../domain/place-schema.ts";
import type {
  BackupImportMode,
  BackupMergePreview,
  CleanMapPngOptions,
  ExportSnapshotResult,
  FullWorkspaceBackupBundle,
  ImportColumnMapping,
  ImportCommitResult,
  ImportDatasetRequest,
  ImportFullBackupResult,
  ImportPreviewResult,
  MultiFormatImportCommitRequest,
  MultiFormatImportCommitResult,
  MultiFormatImportOptions,
  MultiFormatImportPreview,
  OverlayWorkspaceDataset,
  PendingTakeoutGeocodeItem,
  PhotoIngestDraft,
  ReadOnlySnapshotBundle,
  SelectedTrackInfo,
  SnapshotExportOptions,
  TakeoutGeocodeBatchResult,
  TakeoutGeocodeProgress,
} from "../../domain/types.ts";
import type {
  BilingualText,
  CreateWorkspaceInput,
  WorkspaceMetadata,
} from "../../domain/workspace-schema.ts";
import type { FacadeContext } from "./FacadeContext.ts";

/**
 * Layer 1 Internal Controller:
 * Owns workspace lifecycle, multi-format dataset import, place CRUD,
 * personal memory visit logs, EXIF photo ingest, full backup/restore,
 * read-only snapshot export, and clean PNG capture.
 */
export class PlaceWorkspaceController {
  private readonly ctx: FacadeContext;

  public constructor(ctx: FacadeContext) {
    this.ctx = ctx;
  }

  public async initialize(): Promise<void> {
    const { coordinators, state } = this.ctx;
    state.isLoading = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const deepLink =
        typeof window !== "undefined" && window.location?.search
          ? coordinators.storyModeCoordinator.parseStoryDeepLink(
              window.location.search,
            )
          : null;

      let workspaceId: string | undefined;
      try {
        const manifest = await coordinators.workspaceManager.loadManifest();
        workspaceId = manifest.defaultWorkspaceId;
        if (
          deepLink?.workspaceId &&
          manifest.workspaces.some((w) => w.id === deepLink.workspaceId)
        ) {
          coordinators.workspaceManager.setActiveWorkspaceId(
            deepLink.workspaceId,
          );
          workspaceId = deepLink.workspaceId;
        }
        const activeWorkspace =
          coordinators.workspaceManager.getActiveWorkspace();
        if (activeWorkspace) {
          coordinators.mapCoordinator.setVisualMode(
            activeWorkspace.defaultVisualMode,
          );
          coordinators.mapCoordinator.setColorScheme(
            activeWorkspace.colorScheme,
          );
          this.syncDefaultLensWeightForWorkspace(activeWorkspace);
          if (activeWorkspace.themeType === "analytics") {
            state.isAnalyticsOpen = true;
          }
        }
      } catch (manifestError) {
        if (coordinators.workspaceManager.getStorageAdapterName() !== "http") {
          console.error(
            "[WorldMapFacade] Failed to load workspace manifest:",
            manifestError,
          );
          throw manifestError;
        }
        // In HTTP dev/unit-test harnesses that only mock legacy /api/places,
        // fall through to placeRepository.loadAll(undefined).
      }

      await coordinators.placeRepository.loadAll(workspaceId);
      await coordinators.workspaceManager.loadActiveTracks(workspaceId);
      await coordinators.bookmarkCoordinator.loadBookmarks();
      await coordinators.worldClockCoordinator.loadClocks();
      await coordinators.liveWebcamCoordinator.loadWebcams();
      coordinators.worldClockCoordinator.startTicker(() => {
        this.ctx.publish();
      });
      coordinators.mapCoordinator.syncTracks(
        coordinators.workspaceManager.getActiveTracks(),
      );
      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();

      if (deepLink?.shouldEnterStory) {
        this.ctx.enterStoryMode({
          year: deepLink.year,
          tag: deepLink.tag,
          autoPlay: deepLink.autoPlay,
        });
      }
    } catch (error) {
      console.error("[WorldMapFacade] Initialization failed:", error);
      const normalized = coordinators.placeRepository.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
    } finally {
      state.isLoading = false;
      this.ctx.publish();
    }
  }

  public getDefaultShareableWorkspaceIds(): string[] {
    return this.ctx.coordinators.snapshotExportCoordinator.getDefaultSelectedWorkspaceIds(
      this.ctx.coordinators.workspaceManager.getWorkspaces(),
    );
  }

  public async previewReadOnlySnapshot(
    options: SnapshotExportOptions,
  ): Promise<ReadOnlySnapshotBundle> {
    this.ctx.assertStudioMode("previewReadOnlySnapshot");
    const { workspaceManager, snapshotExportCoordinator } =
      this.ctx.coordinators;
    const manifest =
      workspaceManager.getManifest() ??
      (await workspaceManager.loadManifest());
    return snapshotExportCoordinator.buildSnapshot(manifest, options);
  }

  public async exportReadOnlySnapshot(
    options: SnapshotExportOptions,
  ): Promise<ExportSnapshotResult> {
    this.ctx.assertStudioMode("exportReadOnlySnapshot");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const manifest =
        coordinators.workspaceManager.getManifest() ??
        (await coordinators.workspaceManager.loadManifest());
      return await coordinators.snapshotExportCoordinator.exportSnapshot(
        manifest,
        options,
      );
    } catch (error) {
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async getLocalDataDirectoryPath(): Promise<string | null> {
    if (this.ctx.isReadOnly()) {
      return null;
    }
    return this.ctx.coordinators.snapshotExportCoordinator.getLocalDataDirectoryPath();
  }

  public async exportFullBackup(): Promise<string | null> {
    this.ctx.assertStudioMode("exportFullBackup");
    return this.ctx.coordinators.snapshotExportCoordinator.exportFullBackup();
  }

  public async exportFullBackupJson(): Promise<{
    readonly bundle: FullWorkspaceBackupBundle;
    readonly fileName: string;
    readonly jsonText: string;
  }> {
    this.ctx.assertStudioMode("exportFullBackupJson");
    const manifest = this.ctx.coordinators.workspaceManager.getManifest();
    if (!manifest) {
      throw new Error("Workspace manifest has not been loaded yet.");
    }
    return this.ctx.coordinators.snapshotExportCoordinator.exportFullBackupJson(
      manifest,
    );
  }

  public async previewFullBackupImport(
    rawJsonText: string,
  ): Promise<BackupMergePreview> {
    this.ctx.assertStudioMode("previewFullBackupImport");
    const manifest =
      this.ctx.coordinators.workspaceManager.getManifest() ??
      (await this.ctx.coordinators.workspaceManager.loadManifest());
    return this.ctx.coordinators.snapshotExportCoordinator.previewFullBackupImport(
      manifest,
      rawJsonText,
    );
  }

  public async importFullBackupJson(
    rawJsonText: string,
    options: { readonly mode?: BackupImportMode } = {},
  ): Promise<ImportFullBackupResult> {
    this.ctx.assertStudioMode("importFullBackupJson");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const currentManifest = coordinators.workspaceManager.getManifest();
      const result =
        await coordinators.snapshotExportCoordinator.importFullBackupJson(
          rawJsonText,
          {
            mode: options.mode ?? "merge",
            currentManifest,
          },
        );
      const manifest = await coordinators.workspaceManager.loadManifest();
      const previousActiveId =
        coordinators.workspaceManager.getActiveWorkspaceId();
      const targetId = manifest.workspaces.some(
        (ws) => ws.id === previousActiveId,
      )
        ? previousActiveId
        : manifest.defaultWorkspaceId;
      coordinators.workspaceManager.setActiveWorkspaceId(targetId);
      const activeWs = coordinators.workspaceManager.getActiveWorkspace();

      await coordinators.placeRepository.loadAll(targetId);
      await coordinators.workspaceManager.loadActiveTracks(targetId);
      await coordinators.bookmarkCoordinator.loadBookmarks();
      await coordinators.worldClockCoordinator.loadClocks();
      await coordinators.liveWebcamCoordinator.loadWebcams();

      state.overlayCache.clear();
      this.rebuildOverlayDatasetsFromCache();
      coordinators.mapCoordinator.syncOverlayPlaces(state.overlayDatasets);

      if (activeWs) {
        coordinators.mapCoordinator.setVisualMode(activeWs.defaultVisualMode);
        coordinators.mapCoordinator.setColorScheme(activeWs.colorScheme);
        this.syncDefaultLensWeightForWorkspace(activeWs);
      }

      coordinators.filterCoordinator.reset();
      state.activeHubCode = "WORLD";
      state.selectedPlaceId = null;
      state.editorMode = "closed";
      coordinators.mapCoordinator.setSelectedPlaceId(null);
      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      this.ctx.publish();
      return result;
    } catch (error) {
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async switchWorkspace(workspaceId: string): Promise<void> {
    const { coordinators, state } = this.ctx;
    state.isLoading = true;
    this.ctx.clearErrors();
    state.selectedPlaceId = null;
    state.lastRandomPickedPlaceId = null;
    state.selectedTrack = null;
    state.editorMode = "closed";
    state.draftCoordinates = null;
    state.deckHoverTooltip = null;
    this.ctx.setPickCoordinateModeInternal(false);
    this.ctx.clearSpatialToolInternal();
    coordinators.storyModeCoordinator.exit();
    state.analyticsOpenBeforeStory = null;
    coordinators.timelineCoordinator.reset();
    coordinators.filterCoordinator.reset();
    state.activeHubCode = "WORLD";
    this.ctx.publish();

    try {
      const workspace =
        coordinators.workspaceManager.setActiveWorkspaceId(workspaceId);
      await coordinators.placeRepository.loadAll(workspace.id);
      await coordinators.workspaceManager.loadActiveTracks(workspace.id);
      this.rebuildOverlayDatasetsFromCache();

      coordinators.mapCoordinator.setSelectedPlaceId(null);
      coordinators.mapCoordinator.setVisualMode(workspace.defaultVisualMode);
      coordinators.mapCoordinator.setColorScheme(workspace.colorScheme);
      coordinators.mapCoordinator.syncOverlayPlaces(state.overlayDatasets);
      coordinators.mapCoordinator.syncTracks(
        coordinators.workspaceManager.getActiveTracks(),
      );
      this.syncDefaultLensWeightForWorkspace(workspace);

      if (workspace.themeType === "analytics") {
        state.isAnalyticsOpen = true;
      }

      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      this.focusCameraForWorkspace(workspace);
    } catch (error) {
      console.error(
        `[WorldMapFacade] Failed to switch to workspace "${workspaceId}":`,
        error,
      );
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
    } finally {
      state.isLoading = false;
      this.ctx.publish();
    }
  }

  public async createWorkspace(
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    this.ctx.assertStudioMode("createWorkspace");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const created = await coordinators.workspaceManager.createWorkspace(input);
      await coordinators.placeRepository.loadAll(created.id);
      coordinators.filterCoordinator.reset();
      state.activeHubCode = "WORLD";
      state.selectedPlaceId = null;
      state.editorMode = "closed";
      coordinators.mapCoordinator.setSelectedPlaceId(null);
      coordinators.mapCoordinator.setVisualMode(created.defaultVisualMode);
      coordinators.mapCoordinator.setColorScheme(created.colorScheme);
      this.syncDefaultLensWeightForWorkspace(created);
      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      this.focusCameraForWorkspace(created);
      this.ctx.publish();
      return created;
    } catch (error) {
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async renameWorkspace(
    workspaceId: string,
    name: BilingualText,
  ): Promise<WorkspaceMetadata> {
    this.ctx.assertStudioMode("renameWorkspace");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const updated = await coordinators.workspaceManager.renameWorkspace(
        workspaceId,
        name,
      );
      this.ctx.publish();
      return updated;
    } catch (error) {
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async deleteWorkspace(workspaceId: string): Promise<string> {
    this.ctx.assertStudioMode("deleteWorkspace");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const deletedId =
        await coordinators.workspaceManager.deleteWorkspace(workspaceId);
      state.overlayCache.delete(deletedId);
      this.rebuildOverlayDatasetsFromCache();
      coordinators.mapCoordinator.syncOverlayPlaces(state.overlayDatasets);

      const nextActive = coordinators.workspaceManager.getActiveWorkspace();
      if (nextActive) {
        await coordinators.placeRepository.loadAll(nextActive.id);
        coordinators.mapCoordinator.setVisualMode(nextActive.defaultVisualMode);
        coordinators.mapCoordinator.setColorScheme(nextActive.colorScheme);
        this.syncDefaultLensWeightForWorkspace(nextActive);
      }
      coordinators.filterCoordinator.reset();
      state.activeHubCode = "WORLD";
      state.selectedPlaceId = null;
      state.editorMode = "closed";
      coordinators.mapCoordinator.setSelectedPlaceId(null);
      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      this.ctx.publish();
      return deletedId;
    } catch (error) {
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async clearWorkspacePlaces(workspaceId?: string): Promise<void> {
    this.ctx.assertStudioMode("clearWorkspacePlaces");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const activeId = this.resolveWorkspaceIdForMutation();
      const targetId = workspaceId ?? activeId;
      const isClearingActive = !targetId || targetId === activeId;

      await coordinators.placeRepository.clearAll(targetId, isClearingActive);
      await coordinators.workspaceManager.clearWorkspaceTracks(
        targetId,
        isClearingActive,
      );

      if (targetId && state.overlayCache.has(targetId)) {
        state.overlayCache.set(targetId, []);
        this.rebuildOverlayDatasetsFromCache();
        coordinators.mapCoordinator.syncOverlayPlaces(state.overlayDatasets);
      }

      if (isClearingActive) {
        state.selectedPlaceId = null;
        state.lastRandomPickedPlaceId = null;
        state.selectedTrack = null;
        state.editorMode = "closed";
        state.draftCoordinates = null;
        state.deckHoverTooltip = null;
        this.ctx.clearSpatialToolInternal();
        coordinators.storyModeCoordinator.exit();
        state.analyticsOpenBeforeStory = null;
        coordinators.timelineCoordinator.reset();
        coordinators.filterCoordinator.reset();
        state.activeHubCode = "WORLD";
        coordinators.mapCoordinator.setSelectedPlaceId(null);
        coordinators.mapCoordinator.syncTracks(
          coordinators.workspaceManager.getActiveTracks(),
        );
        this.ctx.syncMapAndAnalytics();
        await this.ctx.runEngineAnalyticsNow();
      }
      this.ctx.publish();
    } catch (error) {
      console.error("[WorldMapFacade] Failed to clear workspace places:", error);
      const normalized = coordinators.placeRepository.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async clearWorkspaceTracks(workspaceId?: string): Promise<void> {
    this.ctx.assertStudioMode("clearWorkspaceTracks");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const activeId = this.resolveWorkspaceIdForMutation();
      const targetId = workspaceId ?? activeId;
      const isClearingActive = !targetId || targetId === activeId;

      await coordinators.workspaceManager.clearWorkspaceTracks(
        targetId,
        isClearingActive,
      );

      if (isClearingActive) {
        state.selectedTrack = null;
        coordinators.mapCoordinator.syncTracks(
          coordinators.workspaceManager.getActiveTracks(),
        );
      }
      this.ctx.publish();
    } catch (error) {
      console.error("[WorldMapFacade] Failed to clear workspace tracks:", error);
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async convertAllWorkspacePlacesToWishlist(
    workspaceId?: string,
  ): Promise<void> {
    this.ctx.assertStudioMode("convertAllWorkspacePlacesToWishlist");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const activeId = this.resolveWorkspaceIdForMutation();
      const targetId = workspaceId ?? activeId;
      const isUpdatingActive = !targetId || targetId === activeId;

      const updated = await coordinators.placeRepository.setAllStatus(
        "wishlist",
        targetId,
        isUpdatingActive,
      );

      if (targetId && state.overlayCache.has(targetId)) {
        state.overlayCache.set(targetId, updated.features);
        this.rebuildOverlayDatasetsFromCache();
        coordinators.mapCoordinator.syncOverlayPlaces(state.overlayDatasets);
      }

      if (isUpdatingActive) {
        this.ctx.syncMapAndAnalytics();
        await this.ctx.runEngineAnalyticsNow();
      }
      this.ctx.publish();
    } catch (error) {
      console.error(
        "[WorldMapFacade] Failed to convert workspace places to wishlist:",
        error,
      );
      const normalized = coordinators.placeRepository.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public previewImportFile(
    fileName: string,
    content: string,
    mapping?: ImportColumnMapping,
  ): ImportPreviewResult {
    return this.ctx.coordinators.workspaceManager.previewImport(
      fileName,
      content,
      mapping,
    );
  }

  public previewMultiFormatFile(
    fileName: string,
    content: string,
    options: MultiFormatImportOptions = {},
  ): MultiFormatImportPreview {
    return this.ctx.coordinators.workspaceManager.previewMultiFormatImport(
      fileName,
      content,
      {
        ...options,
        existingPlaces:
          options.existingPlaces ??
          this.ctx.coordinators.placeRepository.getAllPlaces(),
      },
    );
  }

  public async importMultiFormatFile(
    fileName: string,
    content: string,
    options: Omit<MultiFormatImportCommitRequest, "fileName" | "content"> = {
      target: "current_workspace",
    },
  ): Promise<MultiFormatImportCommitResult> {
    this.ctx.assertStudioMode("importMultiFormatFile");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const existingPlaces = coordinators.placeRepository.getAllPlaces();
      const result = await coordinators.workspaceManager.commitMultiFormatImport(
        {
          fileName,
          content,
          ...options,
        },
        existingPlaces,
      );

      state.overlayCache.delete(result.workspaceId);
      const active = coordinators.workspaceManager.getActiveWorkspace();
      await coordinators.placeRepository.loadAll(result.workspaceId);
      await coordinators.workspaceManager.loadActiveTracks(result.workspaceId);
      coordinators.filterCoordinator.reset();
      state.activeHubCode = "WORLD";
      state.selectedPlaceId = null;
      state.selectedTrack = null;
      state.editorMode = "closed";
      coordinators.mapCoordinator.setSelectedPlaceId(null);
      coordinators.mapCoordinator.syncTracks(
        coordinators.workspaceManager.getActiveTracks(),
      );

      if (result.importedTrackCount > 0) {
        state.tracksVisible = true;
        coordinators.mapCoordinator.setTracksVisible(true);
      }

      if (active) {
        coordinators.mapCoordinator.setVisualMode(active.defaultVisualMode);
        coordinators.mapCoordinator.setColorScheme(active.colorScheme);
        this.syncDefaultLensWeightForWorkspace(active);
        if (active.themeType === "analytics" || active.metricFields.length > 0) {
          state.isAnalyticsOpen = true;
        }
      }

      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      if (active) {
        this.focusCameraForWorkspace(active);
      }
      this.ctx.publish();
      return result;
    } catch (error) {
      console.error("[WorldMapFacade] Multi-format import failed:", error);
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async resolvePendingTakeoutGeocode(
    items: readonly PendingTakeoutGeocodeItem[],
    onProgress?: (progress: TakeoutGeocodeProgress) => void,
    signal?: AbortSignal,
    rateLimitMs: number = 1100,
  ): Promise<TakeoutGeocodeBatchResult> {
    this.ctx.assertStudioMode("resolvePendingTakeoutGeocode");
    const { localeCoordinator, geocodingCoordinator } = this.ctx.coordinators;
    const locale = localeCoordinator.getLocale();
    const resolvedPlaces: CreatePlaceInput[] = [];
    const unresolvedItems: PendingTakeoutGeocodeItem[] = [];
    const total = items.length;
    let completed = 0;
    let failedCount = 0;
    let cancelled = false;

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index]!;
      if (signal?.aborted) {
        cancelled = true;
        unresolvedItems.push(...items.slice(index));
        break;
      }

      onProgress?.({
        completed,
        total,
        resolvedCount: resolvedPlaces.length,
        failedCount,
        currentTitle: item.title,
        cancelled: false,
      });

      if (index > 0 && rateLimitMs > 0) {
        const abortedDuringWait = await this.waitWithAbort(rateLimitMs, signal);
        if (abortedDuringWait) {
          cancelled = true;
          unresolvedItems.push(...items.slice(index));
          break;
        }
      }

      try {
        const hits = await geocodingCoordinator.searchPlaces(
          item.title,
          locale,
          1,
        );
        const top = hits[0];
        if (top) {
          resolvedPlaces.push({
            coordinates: [top.lng, top.lat],
            title: item.title,
            countryCode: top.countryCode,
            city: top.city || "Unknown",
            ...(top.stateOrRegion ? { stateOrRegion: top.stateOrRegion } : {}),
            status: item.status,
            category: "travel",
            tags: [...item.tags],
            markdownNote: item.note,
            images: [],
            attributes: {
              importSource: "google_takeout_csv",
              ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
              geocodedBy: top.provider,
            },
            metrics: {},
          });
        } else {
          failedCount += 1;
          unresolvedItems.push(item);
        }
      } catch {
        failedCount += 1;
        unresolvedItems.push(item);
      }

      completed += 1;
      onProgress?.({
        completed,
        total,
        resolvedCount: resolvedPlaces.length,
        failedCount,
        currentTitle: item.title,
        cancelled: false,
      });
    }

    if (cancelled) {
      onProgress?.({
        completed,
        total,
        resolvedCount: resolvedPlaces.length,
        failedCount,
        currentTitle: "",
        cancelled: true,
      });
    }

    return {
      resolvedPlaces,
      unresolvedItems,
      cancelled,
    };
  }

  public setTracksVisible(visible: boolean): void {
    this.ctx.state.tracksVisible = visible;
    this.ctx.coordinators.mapCoordinator.setTracksVisible(visible);
    if (!visible) {
      this.ctx.state.selectedTrack = null;
    }
    this.ctx.publish();
  }

  public toggleTracksVisible(): void {
    this.setTracksVisible(!this.ctx.state.tracksVisible);
  }

  public selectTrack(track: SelectedTrackInfo | null): void {
    this.ctx.state.selectedTrack = track;
    this.ctx.publish();
  }

  public async importDataset(
    request: ImportDatasetRequest,
  ): Promise<ImportCommitResult> {
    this.ctx.assertStudioMode("importDataset");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const result = await coordinators.workspaceManager.commitImport(request);
      state.overlayCache.delete(result.workspaceId);
      const active = coordinators.workspaceManager.getActiveWorkspace();
      await coordinators.placeRepository.loadAll(result.workspaceId);
      coordinators.filterCoordinator.reset();
      state.activeHubCode = "WORLD";
      state.selectedPlaceId = null;
      state.editorMode = "closed";
      coordinators.mapCoordinator.setSelectedPlaceId(null);

      if (active) {
        coordinators.mapCoordinator.setVisualMode(active.defaultVisualMode);
        coordinators.mapCoordinator.setColorScheme(active.colorScheme);
        this.syncDefaultLensWeightForWorkspace(active);
        if (active.themeType === "analytics" || active.metricFields.length > 0) {
          state.isAnalyticsOpen = true;
        }
      }

      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      if (active) {
        this.focusCameraForWorkspace(active);
      }
      this.ctx.publish();
      return result;
    } catch (error) {
      console.error("[WorldMapFacade] Dataset import failed:", error);
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async toggleOverlayWorkspace(workspaceId: string): Promise<void> {
    const { coordinators, state } = this.ctx;
    const nextIds =
      coordinators.workspaceManager.toggleOverlayWorkspaceId(workspaceId);
    for (const id of nextIds) {
      if (!state.overlayCache.has(id)) {
        try {
          const places =
            await coordinators.placeRepository.fetchWorkspacePlacesSnapshot(id);
          state.overlayCache.set(id, places);
        } catch (error) {
          const normalized = coordinators.placeRepository.normalizeError(error);
          state.errorMessage = normalized.message;
          this.ctx.publish();
          return;
        }
      }
    }

    this.rebuildOverlayDatasetsFromCache();
    coordinators.mapCoordinator.syncOverlayPlaces(state.overlayDatasets);
    await this.ctx.runEngineAnalyticsNow();
    this.ctx.publish();
  }

  public clearOverlayWorkspaces(): void {
    const { coordinators, state } = this.ctx;
    coordinators.workspaceManager.clearOverlayWorkspaceIds();
    state.overlayDatasets = [];
    state.latestOverlayComparisons = [];
    coordinators.mapCoordinator.syncOverlayPlaces([]);
    void this.ctx.runEngineAnalyticsNow();
    this.ctx.publish();
  }

  public async createPlace(input: CreatePlaceInput): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("createPlace");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const workspaceId = this.resolveWorkspaceIdForMutation();
      const created = await coordinators.placeRepository.create(
        input,
        workspaceId,
      );
      state.selectedPlaceId = created.id;
      state.editorMode = "view";
      state.draftCoordinates = null;
      this.ctx.setPickCoordinateModeInternal(false);

      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      coordinators.mapCoordinator.setSelectedPlaceId(created.id);
      coordinators.mapCoordinator.flyTo({
        center: created.geometry.coordinates,
        zoom: 11,
        pitch: 25,
        durationMs: 1100,
      });

      this.ctx.publish();
      return created;
    } catch (error) {
      const normalized = coordinators.placeRepository.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async updatePlace(
    id: string,
    input: UpdatePlaceInput,
  ): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("updatePlace");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const workspaceId = this.resolveWorkspaceIdForMutation();
      const updated = await coordinators.placeRepository.update(
        id,
        input,
        workspaceId,
      );
      state.selectedPlaceId = updated.id;
      state.editorMode = "view";
      state.draftCoordinates = null;
      this.ctx.setPickCoordinateModeInternal(false);

      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      coordinators.mapCoordinator.setSelectedPlaceId(updated.id);
      coordinators.mapCoordinator.flyTo({
        center: updated.geometry.coordinates,
        zoom: 11,
        pitch: 25,
        durationMs: 1000,
      });

      this.ctx.publish();
      return updated;
    } catch (error) {
      const normalized = coordinators.placeRepository.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async deletePlace(id: string): Promise<string> {
    this.ctx.assertStudioMode("deletePlace");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const workspaceId = this.resolveWorkspaceIdForMutation();
      const deletedId = await coordinators.placeRepository.remove(
        id,
        workspaceId,
      );
      if (state.selectedPlaceId === deletedId) {
        state.selectedPlaceId = null;
        state.editorMode = "closed";
        coordinators.mapCoordinator.setSelectedPlaceId(null);
      }

      this.ctx.syncMapAndAnalytics();
      await this.ctx.runEngineAnalyticsNow();
      this.ctx.publish();
      return deletedId;
    } catch (error) {
      const normalized = coordinators.placeRepository.normalizeError(error);
      state.errorMessage = normalized.message;
      state.validationIssues = normalized.issues;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public selectPlace(
    placeId: string | null,
    options: { readonly flyTo?: boolean } = {},
  ): void {
    const { coordinators, state } = this.ctx;
    this.ctx.clearErrors();
    this.ctx.setPickCoordinateModeInternal(false);

    if (placeId === null) {
      state.selectedPlaceId = null;
      state.lastRandomPickedPlaceId = null;
      state.editorMode = "closed";
      coordinators.mapCoordinator.setSelectedPlaceId(null);
      this.ctx.publish();
      return;
    }

    const found = coordinators.placeRepository.getById(placeId);
    if (!found) {
      return;
    }

    state.selectedPlaceId = found.id;
    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    state.lastRandomPickedPlaceId = null;
    state.editorMode = "view";
    state.draftCoordinates = null;
    coordinators.mapCoordinator.setSelectedPlaceId(found.id);

    if (options.flyTo !== false) {
      coordinators.mapCoordinator.flyTo({
        center: found.geometry.coordinates,
        zoom: 10.5,
        pitch: 25,
        durationMs: 1100,
      });
    }

    void this.ctx.fetchWeatherForCoordinates(found.geometry.coordinates, {
      targetLabel: found.properties.title,
      openFloating: false,
    });

    this.ctx.syncCountryIntelForLocation({
      countryCode: found.properties.countryCode,
      address: found.properties.city,
      coordinates: found.geometry.coordinates,
      placeName: found.properties.title,
    });

    this.ctx.publish();
  }

  public openCreateDraft(initialCoordinates?: Coordinates): void {
    if (this.ctx.isReadOnly()) {
      return;
    }
    const { coordinators, state } = this.ctx;
    this.ctx.clearErrors();
    state.selectedPlaceId = null;
    coordinators.mapCoordinator.setSelectedPlaceId(null);
    state.editorMode = "create";
    state.draftCoordinates = initialCoordinates ?? null;
    state.draftLocationPrefill = null;
    state.isReverseGeocoding = false;
    this.ctx.setPickCoordinateModeInternal(false);
    this.ctx.publish();
  }

  public openEditDraft(placeId: string): void {
    if (this.ctx.isReadOnly()) {
      return;
    }
    const { coordinators, state } = this.ctx;
    const found = coordinators.placeRepository.getById(placeId);
    if (!found) {
      return;
    }
    this.ctx.clearErrors();
    state.selectedPlaceId = found.id;
    state.editorMode = "edit";
    state.draftCoordinates = [...found.geometry.coordinates];
    state.draftLocationPrefill = null;
    state.isReverseGeocoding = false;
    this.ctx.setPickCoordinateModeInternal(false);
    coordinators.mapCoordinator.setSelectedPlaceId(found.id);
    this.ctx.publish();
  }

  public closeEditor(): void {
    const { coordinators, state } = this.ctx;
    this.ctx.clearErrors();
    state.editorMode = "closed";
    state.selectedPlaceId = null;
    state.lastRandomPickedPlaceId = null;
    state.draftCoordinates = null;
    state.draftLocationPrefill = null;
    state.isReverseGeocoding = false;
    this.ctx.setPickCoordinateModeInternal(false);
    coordinators.mapCoordinator.setSelectedPlaceId(null);
    this.ctx.publish();
  }

  public setPickCoordinateMode(enabled: boolean): void {
    if (this.ctx.isReadOnly() && enabled) {
      return;
    }
    this.ctx.setPickCoordinateModeInternal(enabled);
    this.ctx.publish();
  }

  public handleCoordinatePicked(coordinates: Coordinates): void {
    const { coordinators, state } = this.ctx;
    if (state.pendingPhotoDraftIdForPick) {
      const targetDraftId = state.pendingPhotoDraftIdForPick;
      state.pendingPhotoDraftIdForPick = null;
      this.ctx.setPickCoordinateModeInternal(false);
      void this.pinIngestedPhoto(targetDraftId, coordinates);
      return;
    }

    state.draftCoordinates = coordinates;
    state.draftLocationPrefill = null;
    if (state.editorMode === "closed" || state.editorMode === "view") {
      state.editorMode = "create";
      state.selectedPlaceId = null;
      coordinators.mapCoordinator.setSelectedPlaceId(null);
    }
    this.ctx.setPickCoordinateModeInternal(false);

    if (!this.ctx.isReadOnly()) {
      const seq = ++state.reverseGeocodeSequence;
      state.isReverseGeocoding = true;
      this.ctx.publish();

      const [lng, lat] = coordinates;
      const locale = coordinators.localeCoordinator.getLocale();
      void coordinators.geocodingCoordinator
        .reverseGeocode(lng, lat, locale)
        .then((prefill) => {
          if (seq !== state.reverseGeocodeSequence) {
            return;
          }
          state.isReverseGeocoding = false;
          if (
            prefill &&
            (state.editorMode === "create" || state.editorMode === "edit")
          ) {
            state.draftLocationPrefill = prefill;
          }
          this.ctx.publish();
        })
        .catch(() => {
          if (seq !== state.reverseGeocodeSequence) {
            return;
          }
          state.isReverseGeocoding = false;
          this.ctx.publish();
        });
      return;
    }

    this.ctx.publish();
  }

  public async addVisitLog(
    placeId: string,
    entry: {
      readonly date: string;
      readonly companions?: readonly string[];
      readonly occasion?: string;
      readonly rating?: number;
      readonly note?: string;
    },
    photoFiles?: readonly File[],
  ): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("addVisitLog");
    const { placeRepository, photoIngestCoordinator } = this.ctx.coordinators;
    const existing = placeRepository.getById(placeId);
    if (!existing) {
      throw new Error(`Place "${placeId}" was not found.`);
    }

    const cleanCompanions = Array.from(
      new Set(
        (entry.companions ?? [])
          .map((name) => name.trim())
          .filter((name) => name.length > 0),
      ),
    );
    const cleanOccasion = entry.occasion?.trim() || undefined;
    const cleanNote = (entry.note ?? "").trim();

    let nextImages = [...existing.properties.images];
    if (photoFiles && photoFiles.length > 0) {
      const drafts = await photoIngestCoordinator.ingestPhotos(photoFiles);
      nextImages = Array.from(
        new Set([...nextImages, ...drafts.map((d) => d.thumbnailRef)]),
      );
    }

    const newLog: VisitLogEntry = {
      id: `visit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: entry.date.trim(),
      companions: cleanCompanions,
      ...(cleanOccasion ? { occasion: cleanOccasion } : {}),
      ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
      note: cleanNote,
    };

    const nextLogs = [...(existing.properties.visitLogs ?? []), newLog].sort(
      (a, b) => b.date.localeCompare(a.date),
    );
    const mergedCompanions = Array.from(
      new Set([...(existing.properties.companions ?? []), ...cleanCompanions]),
    );
    const latestDate = nextLogs[0]?.date ?? entry.date.trim();
    const resolvedVisitedDate =
      existing.properties.visitedDate &&
      existing.properties.visitedDate > latestDate
        ? existing.properties.visitedDate
        : latestDate;

    return this.updatePlace(placeId, {
      title: existing.properties.title,
      countryCode: existing.properties.countryCode,
      city: existing.properties.city,
      ...(existing.properties.stateOrRegion !== undefined
        ? { stateOrRegion: existing.properties.stateOrRegion }
        : {}),
      coordinates: existing.geometry.coordinates,
      status: "visited",
      category: existing.properties.category,
      tags: [...existing.properties.tags],
      companions: mergedCompanions,
      visitLogs: nextLogs,
      ...(existing.properties.rating !== undefined
        ? { rating: existing.properties.rating }
        : entry.rating !== undefined
          ? { rating: entry.rating }
          : {}),
      visitedDate: resolvedVisitedDate,
      ...(existing.properties.tripDay !== undefined
        ? { tripDay: existing.properties.tripDay }
        : {}),
      ...(existing.properties.tripOrder !== undefined
        ? { tripOrder: existing.properties.tripOrder }
        : {}),
      markdownNote: existing.properties.markdownNote,
      images: nextImages,
      attributes: { ...existing.properties.attributes },
      metrics: { ...existing.properties.metrics },
    });
  }

  public async removeVisitLog(
    placeId: string,
    logId: string,
  ): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("removeVisitLog");
    const existing = this.ctx.coordinators.placeRepository.getById(placeId);
    if (!existing) {
      throw new Error(`Place "${placeId}" was not found.`);
    }

    const nextLogs = (existing.properties.visitLogs ?? []).filter(
      (log) => log.id !== logId,
    );
    const latestRemainingDate = [...nextLogs].sort((a, b) =>
      b.date.localeCompare(a.date),
    )[0]?.date;
    const resolvedVisitedDate =
      latestRemainingDate ?? existing.properties.visitedDate;

    return this.updatePlace(placeId, {
      title: existing.properties.title,
      countryCode: existing.properties.countryCode,
      city: existing.properties.city,
      ...(existing.properties.stateOrRegion !== undefined
        ? { stateOrRegion: existing.properties.stateOrRegion }
        : {}),
      coordinates: existing.geometry.coordinates,
      status: existing.properties.status,
      category: existing.properties.category,
      tags: [...existing.properties.tags],
      companions: [...(existing.properties.companions ?? [])],
      visitLogs: nextLogs,
      ...(existing.properties.rating !== undefined
        ? { rating: existing.properties.rating }
        : {}),
      ...(resolvedVisitedDate !== undefined
        ? { visitedDate: resolvedVisitedDate }
        : {}),
      ...(existing.properties.tripDay !== undefined
        ? { tripDay: existing.properties.tripDay }
        : {}),
      ...(existing.properties.tripOrder !== undefined
        ? { tripOrder: existing.properties.tripOrder }
        : {}),
      markdownNote: existing.properties.markdownNote,
      images: [...existing.properties.images],
      attributes: { ...existing.properties.attributes },
      metrics: { ...existing.properties.metrics },
    });
  }

  public async removePhotoFromPlace(
    placeId: string,
    mediaRef: string,
  ): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("removePhotoFromPlace");
    const existing = this.ctx.coordinators.placeRepository.getById(placeId);
    if (!existing) {
      throw new Error(`Place "${placeId}" was not found.`);
    }

    const nextImages = existing.properties.images.filter(
      (ref) => ref !== mediaRef,
    );

    return this.updatePlace(placeId, {
      title: existing.properties.title,
      countryCode: existing.properties.countryCode,
      city: existing.properties.city,
      ...(existing.properties.stateOrRegion !== undefined
        ? { stateOrRegion: existing.properties.stateOrRegion }
        : {}),
      coordinates: existing.geometry.coordinates,
      status: existing.properties.status,
      category: existing.properties.category,
      tags: [...existing.properties.tags],
      companions: [...(existing.properties.companions ?? [])],
      visitLogs: [...(existing.properties.visitLogs ?? [])],
      ...(existing.properties.rating !== undefined
        ? { rating: existing.properties.rating }
        : {}),
      ...(existing.properties.visitedDate !== undefined
        ? { visitedDate: existing.properties.visitedDate }
        : {}),
      ...(existing.properties.tripDay !== undefined
        ? { tripDay: existing.properties.tripDay }
        : {}),
      ...(existing.properties.tripOrder !== undefined
        ? { tripOrder: existing.properties.tripOrder }
        : {}),
      markdownNote: existing.properties.markdownNote,
      images: nextImages,
      attributes: { ...existing.properties.attributes },
      metrics: { ...existing.properties.metrics },
    });
  }

  public async ingestDroppedPhotos(
    files: readonly File[],
  ): Promise<readonly PhotoIngestDraft[]> {
    this.ctx.assertStudioMode("ingestDroppedPhotos");
    if (files.length === 0) {
      return [];
    }

    const { coordinators, state } = this.ctx;
    state.isIngestingPhotos = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const drafts = await coordinators.photoIngestCoordinator.ingestPhotos(files);
      state.photoIngestDrafts = [...drafts, ...state.photoIngestDrafts];
      this.ctx.publish();
      return drafts;
    } catch (error) {
      console.error("[WorldMapFacade] Photo EXIF ingest failed:", error);
      state.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to parse dropped photo files.";
      this.ctx.publish();
      throw error;
    } finally {
      state.isIngestingPhotos = false;
      this.ctx.publish();
    }
  }

  public startPickCoordinateForPhotoDraft(draftId: string): void {
    this.ctx.assertStudioMode("startPickCoordinateForPhotoDraft");
    const { state } = this.ctx;
    if (!state.photoIngestDrafts.some((d) => d.id === draftId)) {
      return;
    }
    this.ctx.clearSpatialToolInternal();
    state.pendingPhotoDraftIdForPick = draftId;
    this.ctx.setPickCoordinateModeInternal(true);
    this.ctx.publish();
  }

  public async pinIngestedPhoto(
    draftId: string,
    overrideCoordinates?: Coordinates,
  ): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("pinIngestedPhoto");
    const { coordinators, state } = this.ctx;
    const draft = state.photoIngestDrafts.find((item) => item.id === draftId);
    if (!draft) {
      throw new Error(`Photo ingest draft "${draftId}" was not found.`);
    }

    const coordinates = overrideCoordinates ?? draft.coordinates;
    if (!coordinates) {
      throw new Error(
        `Photo "${draft.fileName}" has no GPS coordinates; please pick a point on the map.`,
      );
    }

    const [lng, lat] = coordinates;
    let countryCode: CountryCode =
      state.activeHubCode !== "WORLD" ? state.activeHubCode : "TW";
    let city = "Photo Location";
    let stateOrRegion: string | undefined;

    try {
      const prefill = await Promise.race([
        coordinators.geocodingCoordinator.reverseGeocode(
          lng,
          lat,
          coordinators.localeCoordinator.getLocale(),
        ),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (prefill) {
        if (prefill.countryCode) {
          countryCode = prefill.countryCode;
        }
        if (prefill.city) {
          city = prefill.city;
        }
        if (prefill.stateOrRegion) {
          stateOrRegion = prefill.stateOrRegion;
        }
      }
    } catch {
      // Offline or rate-limited reverse geocoding gracefully keeps default country/city.
    }

    const created = await this.createPlace({
      title: draft.titleSuggestion || draft.fileName,
      countryCode,
      city,
      ...(stateOrRegion ? { stateOrRegion } : {}),
      coordinates,
      status: "visited",
      category: "landmark",
      tags: ["photo"],
      ...(draft.takenDate ? { visitedDate: draft.takenDate } : {}),
      markdownNote: `Pinned from local photo **${draft.fileName}**.`,
      images: [draft.thumbnailRef],
      attributes: {},
      metrics: {},
    });

    state.photoIngestDrafts = state.photoIngestDrafts.filter(
      (item) => item.id !== draftId,
    );
    if (state.pendingPhotoDraftIdForPick === draftId) {
      state.pendingPhotoDraftIdForPick = null;
    }
    this.ctx.publish();
    return created;
  }

  public async attachIngestedPhotoToPlace(
    draftId: string,
    placeId: string,
  ): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("attachIngestedPhotoToPlace");
    const { coordinators, state } = this.ctx;
    const draft = state.photoIngestDrafts.find((item) => item.id === draftId);
    if (!draft) {
      throw new Error(`Photo ingest draft "${draftId}" was not found.`);
    }
    const existing = coordinators.placeRepository.getById(placeId);
    if (!existing) {
      throw new Error(`Place "${placeId}" was not found.`);
    }

    const nextImages = existing.properties.images.includes(draft.thumbnailRef)
      ? [...existing.properties.images]
      : [...existing.properties.images, draft.thumbnailRef];

    const updated = await this.updatePlace(placeId, {
      title: existing.properties.title,
      countryCode: existing.properties.countryCode,
      city: existing.properties.city,
      ...(existing.properties.stateOrRegion !== undefined
        ? { stateOrRegion: existing.properties.stateOrRegion }
        : {}),
      coordinates: existing.geometry.coordinates,
      status: existing.properties.status,
      category: existing.properties.category,
      tags: [...existing.properties.tags],
      companions: [...(existing.properties.companions ?? [])],
      visitLogs: [...(existing.properties.visitLogs ?? [])],
      ...(existing.properties.rating !== undefined
        ? { rating: existing.properties.rating }
        : {}),
      ...(existing.properties.visitedDate !== undefined
        ? { visitedDate: existing.properties.visitedDate }
        : draft.takenDate
          ? { visitedDate: draft.takenDate }
          : {}),
      ...(existing.properties.tripDay !== undefined
        ? { tripDay: existing.properties.tripDay }
        : {}),
      ...(existing.properties.tripOrder !== undefined
        ? { tripOrder: existing.properties.tripOrder }
        : {}),
      markdownNote: existing.properties.markdownNote,
      images: nextImages,
      attributes: { ...existing.properties.attributes },
      metrics: { ...existing.properties.metrics },
    });

    state.photoIngestDrafts = state.photoIngestDrafts.filter(
      (item) => item.id !== draftId,
    );
    this.ctx.publish();
    return updated;
  }

  public async attachPhotoToPlace(
    placeId: string,
    files: readonly File[],
  ): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("attachPhotoToPlace");
    const { placeRepository, photoIngestCoordinator } = this.ctx.coordinators;
    const existing = placeRepository.getById(placeId);
    if (!existing) {
      throw new Error(`Place "${placeId}" was not found.`);
    }
    const drafts = await photoIngestCoordinator.ingestPhotos(files);
    const addedRefs = drafts.map((d) => d.thumbnailRef);
    const firstDate = drafts.find((d) => d.takenDate)?.takenDate;
    const nextImages = Array.from(
      new Set([...existing.properties.images, ...addedRefs]),
    );

    return this.updatePlace(placeId, {
      title: existing.properties.title,
      countryCode: existing.properties.countryCode,
      city: existing.properties.city,
      ...(existing.properties.stateOrRegion !== undefined
        ? { stateOrRegion: existing.properties.stateOrRegion }
        : {}),
      coordinates: existing.geometry.coordinates,
      status: existing.properties.status,
      category: existing.properties.category,
      tags: [...existing.properties.tags],
      companions: [...(existing.properties.companions ?? [])],
      visitLogs: [...(existing.properties.visitLogs ?? [])],
      ...(existing.properties.rating !== undefined
        ? { rating: existing.properties.rating }
        : {}),
      ...(existing.properties.visitedDate !== undefined
        ? { visitedDate: existing.properties.visitedDate }
        : firstDate
          ? { visitedDate: firstDate }
          : {}),
      ...(existing.properties.tripDay !== undefined
        ? { tripDay: existing.properties.tripDay }
        : {}),
      ...(existing.properties.tripOrder !== undefined
        ? { tripOrder: existing.properties.tripOrder }
        : {}),
      markdownNote: existing.properties.markdownNote,
      images: nextImages,
      attributes: { ...existing.properties.attributes },
      metrics: { ...existing.properties.metrics },
    });
  }

  public dismissPhotoIngestDraft(draftId: string): void {
    const { state } = this.ctx;
    state.photoIngestDrafts = state.photoIngestDrafts.filter(
      (item) => item.id !== draftId,
    );
    if (state.pendingPhotoDraftIdForPick === draftId) {
      state.pendingPhotoDraftIdForPick = null;
      this.ctx.setPickCoordinateModeInternal(false);
    }
    this.ctx.publish();
  }

  public clearPhotoIngestDrafts(): void {
    const { state } = this.ctx;
    state.photoIngestDrafts = [];
    if (state.pendingPhotoDraftIdForPick) {
      state.pendingPhotoDraftIdForPick = null;
      this.ctx.setPickCoordinateModeInternal(false);
    }
    this.ctx.publish();
  }

  public async resolveMediaPreviewUrl(mediaRef: string): Promise<string> {
    return this.ctx.coordinators.photoIngestCoordinator.resolveMediaPreviewUrl(
      mediaRef,
    );
  }

  public async exportCleanMapPng(
    options: CleanMapPngOptions = {},
  ): Promise<string | null> {
    const { coordinators, state } = this.ctx;
    state.isExportingPng = true;
    state.lastPngExportMessage = null;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const activeWorkspace = coordinators.workspaceManager.getActiveWorkspace();
      const locale = coordinators.localeCoordinator.getLocale();
      const workspaceTitle =
        activeWorkspace?.name[locale] ?? this.ctx.t("app.title");

      const captured = await coordinators.mapCoordinator.captureCleanPng({
        includeWatermark: options.includeWatermark ?? true,
        workspaceTitle,
        colorScheme: activeWorkspace?.colorScheme,
        basemapMode: coordinators.basemapStyleCoordinator.getBasemapMode(),
        attributionText: this.ctx.composeCombinedAttribution(),
        forceAttribution:
          coordinators.basemapStyleCoordinator.isSatelliteActive() ||
          coordinators.osintFeedCoordinator.getActiveAttributions().length > 0 ||
          Boolean(coordinators.waybackCoordinator.getAttributionText()) ||
          Boolean(coordinators.weatherCoordinator.getAttributionText()),
      });

      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      const slug = activeWorkspace?.id ?? "world_map";
      const fileName = options.fileName ?? `orbis_${slug}_${stamp}.png`;
      const savedPath =
        await coordinators.snapshotExportCoordinator.savePngSnapshot(
          fileName,
          captured.pngBytes,
        );

      if (savedPath) {
        state.lastPngExportMessage = this.ctx.t("capture.successToast", {
          path: savedPath,
        });
      }
      this.ctx.publish();
      return savedPath;
    } catch (error) {
      console.error("[WorldMapFacade] Clean PNG snapshot export failed:", error);
      state.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to capture clean PNG map snapshot.";
      this.ctx.publish();
      return null;
    } finally {
      state.isExportingPng = false;
      this.ctx.publish();
    }
  }

  public clearPngExportMessage(): void {
    this.ctx.state.lastPngExportMessage = null;
    this.ctx.publish();
  }

  public syncDefaultLensWeightForWorkspace(workspace: WorkspaceMetadata): void {
    const { mapCoordinator } = this.ctx.coordinators;
    const current = mapCoordinator.getDeckLensConfig();
    const preferredField = workspace.metricFields[0] ?? "count";
    mapCoordinator.setDeckLensConfig({
      ...current,
      weightMetricField: preferredField,
    });
  }

  public rebuildOverlayDatasetsFromCache(): void {
    const { workspaceManager } = this.ctx.coordinators;
    const { state } = this.ctx;
    const ids = workspaceManager.getOverlayWorkspaceIds();
    const workspaces = workspaceManager.getWorkspaces();
    const datasets: OverlayWorkspaceDataset[] = [];

    ids.forEach((id, index) => {
      const meta = workspaces.find((w) => w.id === id);
      const places = state.overlayCache.get(id);
      if (meta && places) {
        datasets.push({
          workspaceId: meta.id,
          name: meta.name,
          color: workspaceManager.getOverlayColorForIndex(index),
          places,
        });
      }
    });

    state.overlayDatasets = datasets;
  }

  public resolveWorkspaceIdForMutation(): string | undefined {
    const { workspaceManager } = this.ctx.coordinators;
    const workspaces = workspaceManager.getWorkspaces();
    return workspaces.length > 0
      ? workspaceManager.getActiveWorkspaceId()
      : undefined;
  }

  public focusCameraForWorkspace(_workspace: WorkspaceMetadata): void {
    const { placeRepository, workspaceManager, countryHubRegistry, mapCoordinator } =
      this.ctx.coordinators;
    const places = placeRepository.getAllPlaces();
    const tracks = workspaceManager.getActiveTracks().features;
    if (places.length === 0 && tracks.length === 0) {
      mapCoordinator.flyTo(countryHubRegistry.getWorldView());
      return;
    }

    const activePitch =
      mapCoordinator.getDeckLens() === "hexagon3d"
        ? 48
        : mapCoordinator.getDeckLens() === "arc"
          ? 30
          : 0;

    if (tracks.length > 0) {
      mapCoordinator.fitToPlacesAndTracks(places, tracks, {
        maxZoom: 12,
        pitch: activePitch,
        durationMs: 1200,
      });
      return;
    }

    mapCoordinator.fitToFeatures(places, {
      maxZoom: 10,
      pitch: activePitch,
      durationMs: 1200,
    });
  }

  private waitWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve(false);
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve(true);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}
