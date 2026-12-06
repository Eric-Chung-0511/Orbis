import {
  AiGuideImportCoordinator,
  AnalyticsCoordinator,
  BasemapStyleCoordinator,
  BookmarkCoordinator,
  CountryHubRegistry,
  CountryIntelCoordinator,
  createStorageBoundCoordinators,
  FilterSearchCoordinator,
  GeocodingCoordinator,
  LiveWebcamCoordinator,
  LocaleCoordinator,
  LocationInspectCoordinator,
  MapEngineCoordinator,
  NearbyDiscoveryCoordinator,
  OsintFeedCoordinator,
  PhotoIngestCoordinator,
  PlaceRepositoryManager,
  SnapshotExportCoordinator,
  SpatialToolCoordinator,
  StoryModeCoordinator,
  TimelinePlaybackCoordinator,
  TripPlannerCoordinator,
  WaybackCoordinator,
  WeatherCoordinator,
  WorldClockCoordinator,
  WorkspaceDatasetManager,
} from "../coordinators/index.ts";
import type {
  AiGuideCommitResult,
  AiGuideImportCandidate,
  AiGuideImportResult,
  AiPlaceDetailBrief,
  AiTripAdviceResult,
  OllamaConnectionStatus,
} from "../domain/ai-guide-schema.ts";
import type {
  AiGuideProgressEvent,
} from "../coordinators/index.ts";
import type { CameraBookmark } from "../domain/bookmark-schema.ts";
import type {
  Coordinates,
  CountryCode,
  CreatePlaceInput,
  PlaceCategory,
  PlaceFeature,
  PlaceStatus,
  UpdatePlaceInput,
  VisitLogEntry,
} from "../domain/place-schema.ts";
import {
  ReadOnlyModeError,
  type AppMode,
} from "../domain/ReadOnlyModeError.ts";
import type {
  AnalyticsSummary,
  BackupImportMode,
  BackupMergePreview,
  BasemapMode,
  CleanMapPngOptions,
  CountryCatalogEntry,
  CountryIntelNewsScope,
  CountryIntelTimeWindow,
  CountryIntelTopic,
  DeckLensConfig,
  DeckLensMode,
  EarthquakeFeedId,
  ExportSnapshotResult,
  ExternalPortalKind,
  FullWorkspaceBackupBundle,
  GeocodingResult,
  ImportColumnMapping,
  ImportCommitResult,
  ImportDatasetRequest,
  ImportFullBackupResult,
  ImportPreviewResult,
  LocaleCode,
  MapRenderedFeatureHint,
  MultiFormatImportCommitRequest,
  MultiFormatImportCommitResult,
  MultiFormatImportOptions,
  MultiFormatImportPreview,
  NearbyAnchor,
  NearbyIntentCategory,
  NearbyPoiItem,
  NearbyRadiusMeters,
  OsintLayerId,
  OsintSelectedFeature,
  PendingTakeoutGeocodeItem,
  PhotoIngestDraft,
  PlaceCategoryFilter,
  PlaceStatusFilter,
  ProjectionMode,
  ReadOnlySnapshotBundle,
  RightDrawerTab,
  SavedNearbyPlaceItem,
  SelectedTrackInfo,
  SmartViewResetResult,
  SnapshotExportOptions,
  SpatialToolMode,
  StoryPlaybackSpeed,
  StoryRouteBuildOptions,
  TakeoutGeocodeBatchResult,
  TakeoutGeocodeProgress,
  TimelineSpeed,
  TransitLookupState,
  TranslationKey,
  TravelEstimate,
  TripTravelMode,
  WaybackListMode,
  WebcamCategoryFilter,
  WorldMapSnapshot,
} from "../domain/types.ts";
import type {
  CreateLiveWebcamInput,
  LiveWebcamItem,
  UpdateLiveWebcamInput,
} from "../domain/webcam-schema.ts";
import type {
  CreateWorldClockInput,
  WorldClockItem,
} from "../domain/world-clock-schema.ts";
import {
  DEFAULT_TRAVEL_COLOR_SCHEME,
  type BilingualText,
  type CreateWorkspaceInput,
  type VisualMode,
  type WorkspaceMetadata,
} from "../domain/workspace-schema.ts";
import {
  createInitialFacadeState,
  type FacadeContext,
  type FacadeCoordinators,
  type FacadeMutableState,
} from "./internal/FacadeContext.ts";
import { IntelOverlayController } from "./internal/IntelOverlayController.ts";
import { OutingExplorationController } from "./internal/OutingExplorationController.ts";
import { PlaceWorkspaceController } from "./internal/PlaceWorkspaceController.ts";
import { SnapshotAssembler } from "./internal/SnapshotAssembler.ts";

export interface WorldMapFacadeDependencies {
  readonly appMode?: AppMode;
  readonly aiGuideImportCoordinator?: AiGuideImportCoordinator;
  readonly mapCoordinator?: MapEngineCoordinator;
  readonly placeRepository?: PlaceRepositoryManager;
  readonly filterCoordinator?: FilterSearchCoordinator;
  readonly countryHubRegistry?: CountryHubRegistry;
  readonly localeCoordinator?: LocaleCoordinator;
  readonly workspaceManager?: WorkspaceDatasetManager;
  readonly analyticsCoordinator?: AnalyticsCoordinator;
  readonly snapshotExportCoordinator?: SnapshotExportCoordinator;
  readonly countryIntelCoordinator?: CountryIntelCoordinator;
  readonly geocodingCoordinator?: GeocodingCoordinator;
  readonly locationInspectCoordinator?: LocationInspectCoordinator;
  readonly nearbyDiscoveryCoordinator?: NearbyDiscoveryCoordinator;
  readonly bookmarkCoordinator?: BookmarkCoordinator;
  readonly spatialToolCoordinator?: SpatialToolCoordinator;
  readonly timelineCoordinator?: TimelinePlaybackCoordinator;
  readonly storyModeCoordinator?: StoryModeCoordinator;
  readonly tripPlannerCoordinator?: TripPlannerCoordinator;
  readonly photoIngestCoordinator?: PhotoIngestCoordinator;
  readonly basemapStyleCoordinator?: BasemapStyleCoordinator;
  readonly osintFeedCoordinator?: OsintFeedCoordinator;
  readonly waybackCoordinator?: WaybackCoordinator;
  readonly weatherCoordinator?: WeatherCoordinator;
  readonly worldClockCoordinator?: WorldClockCoordinator;
  readonly liveWebcamCoordinator?: LiveWebcamCoordinator;
}

type SnapshotListener = () => void;

/**
 * Layer 1 Facade:
 * Single unified entry point exposed to the ultra-thin React 19 View layer.
 * Enforces hard AppMode ("studio" | "pwa" | "viewer") security guards on every
 * write method, composes all 24 Layer 2 Coordinators via modular internal
 * controllers, and broadcasts immutable WorldMapSnapshot updates via Pub-Sub.
 */
export class WorldMapFacade {
  private readonly appMode: AppMode;
  private readonly coordinators: FacadeCoordinators;
  private readonly state: FacadeMutableState;
  private readonly listeners = new Set<SnapshotListener>();

  private readonly snapshotAssembler: SnapshotAssembler;
  private readonly placeWorkspace: PlaceWorkspaceController;
  private readonly outingExploration: OutingExplorationController;
  private readonly intelOverlay: IntelOverlayController;

  private snapshot: WorldMapSnapshot;

  public constructor(deps: WorldMapFacadeDependencies = {}) {
    const storageCoordinators = createStorageBoundCoordinators(deps.appMode);
    this.appMode = deps.appMode ?? storageCoordinators.appMode;

    const localeCoordinator = deps.localeCoordinator ?? new LocaleCoordinator();
    const mapCoordinator =
      deps.mapCoordinator ??
      new MapEngineCoordinator({
        initialLocale: localeCoordinator.getLocale(),
      });
    mapCoordinator.setLocale(localeCoordinator.getLocale());
    const filterCoordinator =
      deps.filterCoordinator ?? new FilterSearchCoordinator();
    const countryIntelCoordinator =
      deps.countryIntelCoordinator ??
      new CountryIntelCoordinator({ appMode: this.appMode });
    const analyticsCoordinator =
      deps.analyticsCoordinator ?? new AnalyticsCoordinator();

    this.coordinators = {
      aiGuideImportCoordinator:
        deps.aiGuideImportCoordinator ??
        new AiGuideImportCoordinator({ appMode: this.appMode }),
      mapCoordinator,
      placeRepository:
        deps.placeRepository ?? storageCoordinators.placeRepository,
      filterCoordinator,
      countryHubRegistry: deps.countryHubRegistry ?? new CountryHubRegistry(),
      localeCoordinator,
      workspaceManager:
        deps.workspaceManager ?? storageCoordinators.workspaceManager,
      analyticsCoordinator,
      snapshotExportCoordinator:
        deps.snapshotExportCoordinator ??
        storageCoordinators.snapshotExportCoordinator,
      countryIntelCoordinator,
      geocodingCoordinator:
        deps.geocodingCoordinator ??
        new GeocodingCoordinator({ appMode: this.appMode }),
      locationInspectCoordinator:
        deps.locationInspectCoordinator ??
        new LocationInspectCoordinator({ appMode: this.appMode }),
      nearbyDiscoveryCoordinator:
        deps.nearbyDiscoveryCoordinator ??
        new NearbyDiscoveryCoordinator({ appMode: this.appMode }),
      bookmarkCoordinator:
        deps.bookmarkCoordinator ?? storageCoordinators.bookmarkCoordinator,
      spatialToolCoordinator:
        deps.spatialToolCoordinator ?? new SpatialToolCoordinator(),
      timelineCoordinator:
        deps.timelineCoordinator ??
        new TimelinePlaybackCoordinator(filterCoordinator),
      storyModeCoordinator:
        deps.storyModeCoordinator ?? new StoryModeCoordinator(),
      tripPlannerCoordinator:
        deps.tripPlannerCoordinator ??
        new TripPlannerCoordinator({ appMode: this.appMode }),
      photoIngestCoordinator:
        deps.photoIngestCoordinator ??
        storageCoordinators.photoIngestCoordinator,
      basemapStyleCoordinator:
        deps.basemapStyleCoordinator ?? new BasemapStyleCoordinator(),
      osintFeedCoordinator:
        deps.osintFeedCoordinator ?? storageCoordinators.osintFeedCoordinator,
      waybackCoordinator: deps.waybackCoordinator ?? new WaybackCoordinator(),
      weatherCoordinator: deps.weatherCoordinator ?? new WeatherCoordinator(),
      worldClockCoordinator:
        deps.worldClockCoordinator ??
        storageCoordinators.worldClockCoordinator,
      liveWebcamCoordinator:
        deps.liveWebcamCoordinator ??
        storageCoordinators.liveWebcamCoordinator,
    };

    this.state = createInitialFacadeState(
      this.coordinators.countryIntelCoordinator,
      this.coordinators.analyticsCoordinator,
    );

    const ctx: FacadeContext = {
      appMode: this.appMode,
      coordinators: this.coordinators,
      state: this.state,
      isReadOnly: () => this.isReadOnly(),
      assertStudioMode: (op) => this.assertStudioMode(op),
      publish: () => this.publish(),
      clearErrors: () => this.clearErrors(),
      t: (key, params) => this.t(key, params),
      getCountryDisplayName: (code) => this.getCountryDisplayName(code),
      composeCombinedAttribution: () =>
        this.snapshotAssembler.composeCombinedAttribution(),
      syncMapAndAnalytics: () => this.syncMapAndAnalytics(),
      runEngineAnalyticsNow: (field) => this.runEngineAnalyticsNow(field),
      setPickCoordinateModeInternal: (enabled) =>
        this.setPickCoordinateModeInternal(enabled),
      clearSpatialToolInternal: () =>
        this.outingExploration.clearSpatialToolInternal(),
      syncSpatialOverlayToMap: () =>
        this.outingExploration.syncSpatialOverlayToMap(),
      syncWaybackToMap: () => this.intelOverlay.syncWaybackToMap(),
      syncNearbyOverlayToMap: () =>
        this.outingExploration.syncNearbyOverlayToMap(),
      syncTripOverlayToMap: () => this.outingExploration.syncTripOverlayToMap(),
      rebuildOverlayDatasetsFromCache: () =>
        this.placeWorkspace.rebuildOverlayDatasetsFromCache(),
      syncDefaultLensWeightForWorkspace: (ws) =>
        this.placeWorkspace.syncDefaultLensWeightForWorkspace(ws),
      focusCameraForWorkspace: (ws) =>
        this.placeWorkspace.focusCameraForWorkspace(ws),
      resolveWorkspaceIdForMutation: () =>
        this.placeWorkspace.resolveWorkspaceIdForMutation(),
      recordPreviousCameraBeforeJump: () =>
        this.outingExploration.recordPreviousCameraBeforeJump(),
      armPreviousCameraDismissTimer: () =>
        this.outingExploration.armPreviousCameraDismissTimer(),
      clearPreviousCameraDismissTimer: () =>
        this.outingExploration.clearPreviousCameraDismissTimer(),
      closeMapContextMenu: () => this.outingExploration.closeMapContextMenu(),
      openExternalUrl: (url) => this.intelOverlay.openExternalUrl(url),
      fetchWeatherForCoordinates: (coords, opts) =>
        this.intelOverlay.fetchWeatherForCoordinates(coords, opts),
      fetchCountryIntel: (code, topic, opts) =>
        this.intelOverlay.fetchCountryIntel(code, topic, opts),
      syncCountryIntelForLocation: (params) =>
        this.intelOverlay.syncCountryIntelForLocation(params),
      setRightDrawerTab: (tab) => this.intelOverlay.setRightDrawerTab(tab),
      selectPlace: (id, opts) => this.placeWorkspace.selectPlace(id, opts),
      createPlace: (input) => this.placeWorkspace.createPlace(input),
      updatePlace: (id, input) => this.placeWorkspace.updatePlace(id, input),
      switchWorkspace: (id) => this.placeWorkspace.switchWorkspace(id),
      enterStoryMode: (opts) => this.intelOverlay.enterStoryMode(opts),
      pinIngestedPhoto: (draftId, coords) =>
        this.placeWorkspace.pinIngestedPhoto(draftId, coords),
      handleCoordinatePicked: (coords) =>
        this.placeWorkspace.handleCoordinatePicked(coords),
      runRadiusQueryNow: () => this.outingExploration.runRadiusQueryNow(),
      abortDistanceRulerRoadRoute: () =>
        this.outingExploration.abortDistanceRulerRoadRoute(),
      runDistanceRulerRoadRoute: (start, end) =>
        this.outingExploration.runDistanceRulerRoadRoute(start, end),
      resolveRandomPickPool: (filtered) =>
        this.snapshotAssembler.resolveRandomPickPool(filtered),
    };

    this.snapshotAssembler = new SnapshotAssembler(ctx);
    this.placeWorkspace = new PlaceWorkspaceController(ctx);
    this.outingExploration = new OutingExplorationController(ctx);
    this.intelOverlay = new IntelOverlayController(ctx);

    this.coordinators.storyModeCoordinator.bindCallbacks({
      onStateChange: () => {
        this.publish();
      },
      onRenderData: (renderData) => {
        this.coordinators.mapCoordinator.syncStoryOverlay(renderData);
      },
      onCameraTarget: (target) => {
        this.coordinators.mapCoordinator.flyTo(target);
      },
    });
    this.coordinators.liveWebcamCoordinator.setOnChange(() => {
      this.coordinators.mapCoordinator.syncWebcamsOverlay(
        this.coordinators.liveWebcamCoordinator.getOverlayRenderData(),
      );
      this.publish();
    });
    this.coordinators.osintFeedCoordinator.bindChangeHandler(() => {
      this.coordinators.mapCoordinator.syncOsintOverlay(
        this.coordinators.osintFeedCoordinator.getRenderData(),
      );
      this.publish();
    });
    this.coordinators.timelineCoordinator.bindChangeHandler(() => {
      this.syncMapAndAnalytics();
      void this.runEngineAnalyticsNow();
      this.publish();
    });

    this.snapshot = this.snapshotAssembler.buildSnapshot();
  }

  // ---- Mode, Snapshot Subscription & Locale ----

  public getAppMode(): AppMode {
    return this.appMode;
  }

  public isReadOnly(): boolean {
    return this.appMode === "viewer";
  }

  public subscribe = (listener: SnapshotListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): WorldMapSnapshot => {
    return this.snapshot;
  };

  public getLocale(): LocaleCode {
    return this.coordinators.localeCoordinator.getLocale();
  }

  public setLocale(locale: LocaleCode): void {
    const nextLocale = this.coordinators.localeCoordinator.setLocale(locale);
    this.coordinators.mapCoordinator.setLocale(nextLocale);
    if (this.state.countryIntel.countryCode) {
      void this.fetchCountryIntel(
        this.state.countryIntel.countryCode,
        this.state.countryIntel.topic,
        {
          timeWindow: this.state.countryIntel.timeWindow,
          placeName: this.state.countryIntel.requestedPlaceName,
          preferPlaceNews: this.state.countryIntel.newsScope === "place",
        },
      );
    }
    this.publish();
  }

  public toggleLocale(): void {
    const nextLocale = this.coordinators.localeCoordinator.toggleLocale();
    this.coordinators.mapCoordinator.setLocale(nextLocale);
    if (this.state.countryIntel.countryCode) {
      void this.fetchCountryIntel(
        this.state.countryIntel.countryCode,
        this.state.countryIntel.topic,
        {
          timeWindow: this.state.countryIntel.timeWindow,
          placeName: this.state.countryIntel.requestedPlaceName,
          preferPlaceNews: this.state.countryIntel.newsScope === "place",
        },
      );
    }
    this.publish();
  }

  public t(
    key: TranslationKey,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return this.coordinators.localeCoordinator.translate(key, params);
  }

  public getCountryDisplayName(code: string): string {
    return this.coordinators.countryHubRegistry.getCountryDisplayName(
      code,
      this.coordinators.localeCoordinator.getLocale(),
    );
  }

  public searchWorldCountries(query: string): readonly CountryCatalogEntry[] {
    return this.coordinators.countryHubRegistry.searchWorldCountries(query);
  }

  // ---- Snapshot Export & Full Backup ----

  public getDefaultShareableWorkspaceIds(): string[] {
    return this.placeWorkspace.getDefaultShareableWorkspaceIds();
  }

  public async previewReadOnlySnapshot(
    options: SnapshotExportOptions,
  ): Promise<ReadOnlySnapshotBundle> {
    this.assertStudioMode("previewReadOnlySnapshot");
    return this.placeWorkspace.previewReadOnlySnapshot(options);
  }

  public async exportReadOnlySnapshot(
    options: SnapshotExportOptions,
  ): Promise<ExportSnapshotResult> {
    this.assertStudioMode("exportReadOnlySnapshot");
    return this.placeWorkspace.exportReadOnlySnapshot(options);
  }

  public async getLocalDataDirectoryPath(): Promise<string | null> {
    return this.placeWorkspace.getLocalDataDirectoryPath();
  }

  public async exportFullBackup(): Promise<string | null> {
    this.assertStudioMode("exportFullBackup");
    return this.placeWorkspace.exportFullBackup();
  }

  public async exportFullBackupJson(): Promise<{
    readonly bundle: FullWorkspaceBackupBundle;
    readonly fileName: string;
    readonly jsonText: string;
  }> {
    this.assertStudioMode("exportFullBackupJson");
    return this.placeWorkspace.exportFullBackupJson();
  }

  public async previewFullBackupImport(
    rawJsonText: string,
  ): Promise<BackupMergePreview> {
    this.assertStudioMode("previewFullBackupImport");
    return this.placeWorkspace.previewFullBackupImport(rawJsonText);
  }

  public async importFullBackupJson(
    rawJsonText: string,
    options: { readonly mode?: BackupImportMode } = {},
  ): Promise<ImportFullBackupResult> {
    this.assertStudioMode("importFullBackupJson");
    return this.placeWorkspace.importFullBackupJson(rawJsonText, options);
  }

  // ---- User GPS Location ----

  public flyToCurrentUserLocation(
    lng: number,
    lat: number,
    accuracyMeters?: number | null,
  ): void {
    this.outingExploration.flyToCurrentUserLocation(lng, lat, accuracyMeters);
  }

  public inspectCurrentUserLocation(coordinates?: Coordinates): void {
    this.outingExploration.inspectCurrentUserLocation(coordinates);
  }

  // ---- Workspace Lifecycle, Multi-Format Import & Tracks ----

  public async initialize(): Promise<void> {
    return this.placeWorkspace.initialize();
  }

  public async switchWorkspace(workspaceId: string): Promise<void> {
    return this.placeWorkspace.switchWorkspace(workspaceId);
  }

  public async createWorkspace(
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    this.assertStudioMode("createWorkspace");
    return this.placeWorkspace.createWorkspace(input);
  }

  public async renameWorkspace(
    workspaceId: string,
    name: BilingualText,
  ): Promise<WorkspaceMetadata> {
    this.assertStudioMode("renameWorkspace");
    return this.placeWorkspace.renameWorkspace(workspaceId, name);
  }

  public async deleteWorkspace(workspaceId: string): Promise<string> {
    this.assertStudioMode("deleteWorkspace");
    return this.placeWorkspace.deleteWorkspace(workspaceId);
  }

  public async clearWorkspacePlaces(workspaceId?: string): Promise<void> {
    this.assertStudioMode("clearWorkspacePlaces");
    return this.placeWorkspace.clearWorkspacePlaces(workspaceId);
  }

  public async clearWorkspaceTracks(workspaceId?: string): Promise<void> {
    this.assertStudioMode("clearWorkspaceTracks");
    return this.placeWorkspace.clearWorkspaceTracks(workspaceId);
  }

  public async convertAllWorkspacePlacesToWishlist(
    workspaceId?: string,
  ): Promise<void> {
    this.assertStudioMode("convertAllWorkspacePlacesToWishlist");
    return this.placeWorkspace.convertAllWorkspacePlacesToWishlist(workspaceId);
  }

  public previewImportFile(
    fileName: string,
    content: string,
    mapping?: ImportColumnMapping,
  ): ImportPreviewResult {
    return this.placeWorkspace.previewImportFile(fileName, content, mapping);
  }

  public previewMultiFormatFile(
    fileName: string,
    content: string,
    options: MultiFormatImportOptions = {},
  ): MultiFormatImportPreview {
    return this.placeWorkspace.previewMultiFormatFile(
      fileName,
      content,
      options,
    );
  }

  public async importMultiFormatFile(
    fileName: string,
    content: string,
    options: Omit<MultiFormatImportCommitRequest, "fileName" | "content"> = {
      target: "current_workspace",
    },
  ): Promise<MultiFormatImportCommitResult> {
    this.assertStudioMode("importMultiFormatFile");
    return this.placeWorkspace.importMultiFormatFile(
      fileName,
      content,
      options,
    );
  }

  public async resolvePendingTakeoutGeocode(
    items: readonly PendingTakeoutGeocodeItem[],
    onProgress?: (progress: TakeoutGeocodeProgress) => void,
    signal?: AbortSignal,
    rateLimitMs: number = 1100,
  ): Promise<TakeoutGeocodeBatchResult> {
    this.assertStudioMode("resolvePendingTakeoutGeocode");
    return this.placeWorkspace.resolvePendingTakeoutGeocode(
      items,
      onProgress,
      signal,
      rateLimitMs,
    );
  }

  public setTracksVisible(visible: boolean): void {
    this.placeWorkspace.setTracksVisible(visible);
  }

  public toggleTracksVisible(): void {
    this.placeWorkspace.toggleTracksVisible();
  }

  public selectTrack(track: SelectedTrackInfo | null): void {
    this.placeWorkspace.selectTrack(track);
  }

  public async importDataset(
    request: ImportDatasetRequest,
  ): Promise<ImportCommitResult> {
    this.assertStudioMode("importDataset");
    return this.placeWorkspace.importDataset(request);
  }

  // ---- Story Mode ----

  public enterStoryMode(
    options: StoryRouteBuildOptions & { readonly autoPlay?: boolean } = {},
  ): boolean {
    return this.intelOverlay.enterStoryMode(options);
  }

  public exitStoryMode(): void {
    this.intelOverlay.exitStoryMode();
  }

  public storyPlay(): void {
    this.intelOverlay.storyPlay();
  }

  public storyPause(): void {
    this.intelOverlay.storyPause();
  }

  public storyNext(): void {
    this.intelOverlay.storyNext();
  }

  public storyPrev(): void {
    this.intelOverlay.storyPrev();
  }

  public storyJumpTo(index: number): void {
    this.intelOverlay.storyJumpTo(index);
  }

  public setStorySpeed(speed: StoryPlaybackSpeed): void {
    this.intelOverlay.setStorySpeed(speed);
  }

  public toggleStoryCinemaMode(enabled?: boolean): void {
    this.intelOverlay.toggleStoryCinemaMode(enabled);
  }

  public getStoryShareQueryString(): string {
    return this.intelOverlay.getStoryShareQueryString();
  }

  // ---- 3D Lenses, Overlays & Analytics ----

  public setDeckLens(mode: DeckLensMode): void {
    this.state.deckHoverTooltip = null;
    this.coordinators.mapCoordinator.setDeckLens(mode);
    this.publish();
  }

  public updateDeckLensConfig(patch: Partial<DeckLensConfig>): void {
    const current = this.coordinators.mapCoordinator.getDeckLensConfig();
    this.coordinators.mapCoordinator.setDeckLensConfig({
      ...current,
      ...patch,
    });
    this.publish();
  }

  public async toggleOverlayWorkspace(workspaceId: string): Promise<void> {
    return this.placeWorkspace.toggleOverlayWorkspace(workspaceId);
  }

  public clearOverlayWorkspaces(): void {
    this.placeWorkspace.clearOverlayWorkspaces();
  }

  public async runSpatialQuery(
    groupByField?: string,
  ): Promise<AnalyticsSummary> {
    await this.runEngineAnalyticsNow(groupByField);
    this.publish();
    return this.snapshot.analytics;
  }

  public setVisualMode(mode: VisualMode): void {
    this.coordinators.mapCoordinator.setVisualMode(mode);
    this.publish();
  }

  public setViewportSync(enabled: boolean): void {
    this.coordinators.analyticsCoordinator.setViewportSync(enabled);
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setAnalyticsOpen(open: boolean): void {
    this.state.isAnalyticsOpen = open;
    this.publish();
  }

  public toggleAnalyticsOpen(): void {
    if (this.state.isAnalyticsOpen && this.state.rightDrawerTab === "analytics") {
      this.state.isAnalyticsOpen = false;
    } else {
      this.state.rightDrawerTab = "analytics";
      this.state.isAnalyticsOpen = true;
    }
    this.publish();
  }

  // ---- Country & Landmark Live Intel ----

  public setRightDrawerTab(tab: RightDrawerTab): void {
    this.intelOverlay.setRightDrawerTab(tab);
  }

  public toggleCountryIntelDrawer(): void {
    this.intelOverlay.toggleCountryIntelDrawer();
  }

  public async fetchCountryIntel(
    countryCode: CountryCode,
    topic?: CountryIntelTopic,
    options: {
      readonly forceRefresh?: boolean;
      readonly openDrawer?: boolean;
      readonly timeWindow?: CountryIntelTimeWindow;
      readonly placeName?: string | null;
      readonly preferPlaceNews?: boolean;
    } = {},
  ): Promise<void> {
    return this.intelOverlay.fetchCountryIntel(countryCode, topic, options);
  }

  public async setCountryIntelScope(
    scope: CountryIntelNewsScope,
  ): Promise<void> {
    return this.intelOverlay.setCountryIntelScope(scope);
  }

  public async setCountryIntelTopic(topic: CountryIntelTopic): Promise<void> {
    return this.intelOverlay.setCountryIntelTopic(topic);
  }

  public async setCountryIntelTimeWindow(
    timeWindow: CountryIntelTimeWindow,
  ): Promise<void> {
    return this.intelOverlay.setCountryIntelTimeWindow(timeWindow);
  }

  public refreshCountryLocalTime(): void {
    this.intelOverlay.refreshCountryLocalTime();
  }

  public async openExternalUrl(url: string): Promise<void> {
    return this.intelOverlay.openExternalUrl(url);
  }

  // ---- Global Search, Location Inspection & Nearby Radar ----

  public async searchGlobalPlaces(
    query: string,
    options: {
      readonly debounced?: boolean;
      readonly limit?: number;
      readonly biasCenter?: Coordinates;
      readonly scope?: "viewport" | "global";
    } = {},
  ): Promise<readonly GeocodingResult[]> {
    return this.outingExploration.searchGlobalPlaces(query, options);
  }

  public flyToGeocodingResult(result: GeocodingResult, query?: string): void {
    this.outingExploration.flyToGeocodingResult(result, query);
  }

  public removeSearchHistoryItem(id: string): void {
    this.outingExploration.removeSearchHistoryItem(id);
  }

  public clearSearchHistory(): void {
    this.outingExploration.clearSearchHistory();
  }

  // ---- Optional Local Ollama AI Guide Import (Desktop Studio Only) ----

  public isLocalAiSupported(): boolean {
    return this.outingExploration.isLocalAiSupported();
  }

  public async probeLocalOllama(): Promise<OllamaConnectionStatus> {
    return this.outingExploration.probeLocalOllama();
  }

  public setPreferredOllamaModel(modelName: string): void {
    this.outingExploration.setPreferredOllamaModel(modelName);
  }

  public async extractTravelGuideWithOllama(input: {
    readonly model: string;
    readonly text: string;
    readonly imagesBase64?: readonly string[];
    readonly regionHint?: string;
    readonly onProgress?: (event: AiGuideProgressEvent) => void;
  }): Promise<AiGuideImportResult> {
    this.assertStudioMode("extractTravelGuideWithOllama");
    return this.outingExploration.extractTravelGuideWithOllama(input);
  }

  public async retryAiGuideCandidateGeocode(
    queryText: string,
    regionContext?: string,
  ): Promise<readonly GeocodingResult[]> {
    return this.outingExploration.retryAiGuideCandidateGeocode(
      queryText,
      regionContext,
    );
  }

  public async commitAiGuideImportCandidates(
    candidates: readonly AiGuideImportCandidate[],
  ): Promise<AiGuideCommitResult> {
    this.assertStudioMode("commitAiGuideImportCandidates");
    return this.outingExploration.commitAiGuideImportCandidates(candidates);
  }

  public async analyzeItineraryWithOllama(input?: {
    readonly model?: string;
    readonly places?: readonly PlaceFeature[];
    readonly activeFilterLabel?: string;
    readonly onProgress?: (event: AiGuideProgressEvent) => void;
  }): Promise<AiTripAdviceResult> {
    this.assertStudioMode("analyzeItineraryWithOllama");
    return this.outingExploration.analyzeItineraryWithOllama(input);
  }

  public async appendAiTipToPlaceNote(
    placeId: string,
    tipText: string,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("appendAiTipToPlaceNote");
    return this.outingExploration.appendAiTipToPlaceNote(placeId, tipText);
  }

  public async enrichPlaceWithOllama(input: {
    readonly model?: string;
    readonly title: string;
    readonly address?: string;
    readonly city?: string;
    readonly countryCode?: string;
    readonly category?: PlaceCategory;
    readonly existingNote?: string;
    readonly coordinates?: Coordinates;
    readonly forceRefresh?: boolean;
  }): Promise<AiPlaceDetailBrief> {
    this.assertStudioMode("enrichPlaceWithOllama");
    return this.outingExploration.enrichPlaceWithOllama(input);
  }

  public inspectGeocodingResult(result: GeocodingResult): void {
    this.outingExploration.inspectGeocodingResult(result);
  }

  public inspectMapLocation(
    coordinates: Coordinates,
    renderedFeatures: readonly MapRenderedFeatureHint[] = [],
  ): void {
    this.outingExploration.inspectMapLocation(coordinates, renderedFeatures);
  }

  public clearInspectedLocation(): void {
    this.outingExploration.clearInspectedLocation();
  }

  public setNearbyPanelOpen(open: boolean): void {
    this.outingExploration.setNearbyPanelOpen(open);
  }

  public toggleNearbyPanel(): void {
    this.outingExploration.toggleNearbyPanel();
  }

  public exploreNearbyFromInspectedLocation(): void {
    this.outingExploration.exploreNearbyFromInspectedLocation();
  }

  public async setNearbyAnchor(
    anchor: NearbyAnchor,
    options: { readonly autoSearch?: boolean } = {},
  ): Promise<void> {
    return this.outingExploration.setNearbyAnchor(anchor, options);
  }

  public async setNearbyIntent(
    intent: NearbyIntentCategory,
    options: { readonly debounce?: boolean } = {},
  ): Promise<void> {
    return this.outingExploration.setNearbyIntent(intent, options);
  }

  public async setNearbyRadius(
    radiusMeters: NearbyRadiusMeters,
  ): Promise<void> {
    return this.outingExploration.setNearbyRadius(radiusMeters);
  }

  public async searchNearbyPlaces(
    options: {
      readonly forceRefresh?: boolean;
      readonly debounce?: boolean;
    } = {},
  ): Promise<void> {
    return this.outingExploration.searchNearbyPlaces(options);
  }

  public selectNearbyPoi(poiId: string): NearbyPoiItem | null {
    return this.outingExploration.selectNearbyPoi(poiId);
  }

  public pickRandomNearbyPoi(): NearbyPoiItem | null {
    return this.outingExploration.pickRandomNearbyPoi();
  }

  public clearNearbyDiscovery(): void {
    this.outingExploration.clearNearbyDiscovery();
  }

  public async saveInspectedLocationToWorkspace(input: {
    readonly title?: string;
    readonly status: PlaceStatus;
    readonly category?: PlaceCategory;
    readonly tags?: readonly string[];
    readonly companions?: readonly string[];
    readonly visitedDate?: string;
    readonly rating?: number;
    readonly occasion?: string;
    readonly markdownNote?: string;
    readonly photoFiles?: readonly File[];
  }): Promise<PlaceFeature> {
    this.assertStudioMode("saveInspectedLocationToWorkspace");
    return this.outingExploration.saveInspectedLocationToWorkspace(input);
  }

  public openMatchedSavedPlace(placeId: string): void {
    this.outingExploration.openMatchedSavedPlace(placeId);
  }

  // ---- Personal Memory Visit Logs & Place Drafts ----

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
    this.assertStudioMode("addVisitLog");
    return this.placeWorkspace.addVisitLog(placeId, entry, photoFiles);
  }

  public async removeVisitLog(
    placeId: string,
    logId: string,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("removeVisitLog");
    return this.placeWorkspace.removeVisitLog(placeId, logId);
  }

  public async removePhotoFromPlace(
    placeId: string,
    mediaRef: string,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("removePhotoFromPlace");
    return this.placeWorkspace.removePhotoFromPlace(placeId, mediaRef);
  }

  public openFullEditorFromInspectedLocation(): void {
    this.assertStudioMode("openFullEditorFromInspectedLocation");
    this.outingExploration.openFullEditorFromInspectedLocation();
  }

  public openCreateDraftFromGeocodingResult(
    result: GeocodingResult,
    query?: string,
  ): void {
    this.assertStudioMode("openCreateDraftFromGeocodingResult");
    this.outingExploration.openCreateDraftFromGeocodingResult(result, query);
  }

  // ---- Camera Bookmarks & Clean PNG Capture ----

  public async createCameraBookmark(name: string): Promise<CameraBookmark> {
    this.assertStudioMode("createCameraBookmark");
    return this.outingExploration.createCameraBookmark(name);
  }

  public async renameCameraBookmark(
    id: string,
    name: string,
  ): Promise<CameraBookmark> {
    this.assertStudioMode("renameCameraBookmark");
    return this.outingExploration.renameCameraBookmark(id, name);
  }

  public async deleteCameraBookmark(id: string): Promise<string> {
    this.assertStudioMode("deleteCameraBookmark");
    return this.outingExploration.deleteCameraBookmark(id);
  }

  public async applyCameraBookmark(id: string): Promise<void> {
    return this.outingExploration.applyCameraBookmark(id);
  }

  public async exportCleanMapPng(
    options: CleanMapPngOptions = {},
  ): Promise<string | null> {
    return this.placeWorkspace.exportCleanMapPng(options);
  }

  public clearPngExportMessage(): void {
    this.placeWorkspace.clearPngExportMessage();
  }

  // ---- Basemap Modes, 3D Buildings, Camera Controls & Sky-Eye Context Menu ----

  public setBasemapMode(mode: BasemapMode): void {
    const nextMode =
      this.coordinators.basemapStyleCoordinator.setBasemapMode(mode);
    this.coordinators.mapCoordinator.setBasemapMode(nextMode);
    if (
      nextMode === "dark" &&
      this.coordinators.waybackCoordinator.getState().enabled
    ) {
      void this.coordinators.waybackCoordinator.setEnabled(false);
      this.intelOverlay.syncWaybackToMap();
    }
    this.publish();
  }

  public setBuildings3DEnabled(enabled: boolean): void {
    const nextEnabled =
      this.coordinators.basemapStyleCoordinator.setBuildings3DEnabled(enabled);
    this.coordinators.mapCoordinator.setBuildings3DEnabled(nextEnabled);
    this.publish();
  }

  public toggleBuildings3D(): void {
    this.setBuildings3DEnabled(
      !this.coordinators.basemapStyleCoordinator.isBuildings3DEnabled(),
    );
  }

  public setNativePoisEnabled(enabled: boolean): void {
    const nextEnabled =
      this.coordinators.basemapStyleCoordinator.setNativePoisEnabled(enabled);
    this.coordinators.mapCoordinator.setNativePoisEnabled?.(nextEnabled);
    this.publish();
  }

  public toggleNativePois(): void {
    this.setNativePoisEnabled(
      !this.coordinators.basemapStyleCoordinator.isNativePoisEnabled(),
    );
  }

  public flyToBuildings3DPreview(): void {
    if (!this.coordinators.basemapStyleCoordinator.isBuildings3DEnabled()) {
      this.coordinators.basemapStyleCoordinator.setBuildings3DEnabled(true);
      this.coordinators.mapCoordinator.setBuildings3DEnabled(true);
    }
    this.coordinators.mapCoordinator.flyToBuildings3DPreview();
    this.publish();
  }

  public setCameraPitch(pitch: number): void {
    this.coordinators.mapCoordinator.setPitch(pitch);
    this.state.currentPitch = Math.max(0, Math.min(85, Math.round(pitch)));
    this.publish();
  }

  public resetCameraNorth(): void {
    this.coordinators.mapCoordinator.resetNorth();
    this.state.currentBearing = 0;
    this.publish();
  }

  public smartResetView(): SmartViewResetResult {
    return this.outingExploration.smartResetView();
  }

  public restorePreviousCamera(): boolean {
    return this.outingExploration.restorePreviousCamera();
  }

  public dismissPreviousCameraUndo(): void {
    this.outingExploration.dismissPreviousCameraUndo();
  }

  public zoomInCamera(): void {
    this.coordinators.mapCoordinator.zoomIn();
  }

  public zoomOutCamera(): void {
    this.coordinators.mapCoordinator.zoomOut();
  }

  public openMapContextMenu(
    coordinates: Coordinates,
    screenX: number,
    screenY: number,
  ): void {
    this.outingExploration.openMapContextMenu(coordinates, screenX, screenY);
  }

  public closeMapContextMenu(): void {
    this.outingExploration.closeMapContextMenu();
  }

  public async openExternalPortal(
    kind: ExternalPortalKind,
    coordinates?: Coordinates,
    placeName?: string,
  ): Promise<void> {
    return this.outingExploration.openExternalPortal(
      kind,
      coordinates,
      placeName,
    );
  }

  public async openNavigationPortal(
    kind:
      | "google_directions"
      | "google_place_search"
      | "apple_directions"
      | "google_transit"
      | "apple_transit",
    coordinates: Coordinates,
    placeName?: string,
  ): Promise<void> {
    return this.outingExploration.openNavigationPortal(
      kind,
      coordinates,
      placeName,
    );
  }

  public flyToCoordinates(coordinates: Coordinates, zoom = 16): void {
    this.coordinators.mapCoordinator.flyTo({
      center: coordinates,
      zoom,
      pitch: 32,
      durationMs: 850,
    });
  }

  public openCreateDraftFromContextMenu(): void {
    this.assertStudioMode("openCreateDraftFromContextMenu");
    this.outingExploration.openCreateDraftFromContextMenu();
  }

  // ---- OSINT, Wayback, Weather, World Clocks & Live City Webcams ----

  public async toggleOsintLayer(
    layerId: OsintLayerId,
    enabled: boolean,
  ): Promise<void> {
    return this.intelOverlay.toggleOsintLayer(layerId, enabled);
  }

  public async setEarthquakeFeed(feed: EarthquakeFeedId): Promise<void> {
    return this.intelOverlay.setEarthquakeFeed(feed);
  }

  public setLiveFlightsPaused(paused: boolean): void {
    this.intelOverlay.setLiveFlightsPaused(paused);
  }

  public async refreshLiveFlights(): Promise<void> {
    return this.intelOverlay.refreshLiveFlights();
  }

  public selectOsintFeature(feature: OsintSelectedFeature | null): void {
    this.intelOverlay.selectOsintFeature(feature);
  }

  public async openLocalNewsForCoordinates(
    coordinates: Coordinates,
  ): Promise<void> {
    return this.intelOverlay.openLocalNewsForCoordinates(coordinates);
  }

  public async setWaybackEnabled(enabled: boolean): Promise<void> {
    return this.intelOverlay.setWaybackEnabled(enabled);
  }

  public async toggleWayback(): Promise<void> {
    return this.intelOverlay.toggleWayback();
  }

  public selectWaybackRelease(releaseNum: number): void {
    this.intelOverlay.selectWaybackRelease(releaseNum);
  }

  public setWaybackListMode(mode: WaybackListMode): void {
    this.intelOverlay.setWaybackListMode(mode);
  }

  public setWaybackOpacityPct(opacityPct: number): void {
    this.intelOverlay.setWaybackOpacityPct(opacityPct);
  }

  public setWaybackPeekLatest(peeking: boolean): void {
    this.intelOverlay.setWaybackPeekLatest(peeking);
  }

  public async fetchWeatherForCoordinates(
    coordinates: Coordinates,
    options: {
      readonly targetLabel?: string | null;
      readonly openFloating?: boolean;
      readonly forceRefresh?: boolean;
    } = {},
  ): Promise<void> {
    return this.intelOverlay.fetchWeatherForCoordinates(coordinates, options);
  }

  public async inspectWeatherFromContextMenu(): Promise<void> {
    return this.intelOverlay.inspectWeatherFromContextMenu();
  }

  public closeWeatherFloatingCard(): void {
    this.intelOverlay.closeWeatherFloatingCard();
  }

  public toggleWorldClocksOpen(): void {
    this.intelOverlay.toggleWorldClocksOpen();
  }

  public setWorldClocksOpen(open: boolean): void {
    this.intelOverlay.setWorldClocksOpen(open);
  }

  public focusWorldClock(clockId: string): void {
    this.intelOverlay.focusWorldClock(clockId);
  }

  public getWorldClockPresets(): readonly WorldClockItem[] {
    return this.intelOverlay.getWorldClockPresets();
  }

  public async addWorldClock(
    input: CreateWorldClockInput,
  ): Promise<WorldClockItem> {
    this.assertStudioMode("addWorldClock");
    return this.intelOverlay.addWorldClock(input);
  }

  public async addSelectedPlaceToWorldClocks(): Promise<WorldClockItem | null> {
    this.assertStudioMode("addWorldClock");
    return this.intelOverlay.addSelectedPlaceToWorldClocks();
  }

  public async deleteWorldClock(id: string): Promise<string> {
    this.assertStudioMode("deleteWorldClock");
    return this.intelOverlay.deleteWorldClock(id);
  }

  public setWebcamsLayerEnabled(enabled: boolean): void {
    this.intelOverlay.setWebcamsLayerEnabled(enabled);
  }

  public setWebcamCategoryFilter(category: WebcamCategoryFilter): void {
    this.intelOverlay.setWebcamCategoryFilter(category);
  }

  public selectWebcam(id: string | null): void {
    this.intelOverlay.selectWebcam(id);
  }

  public refreshWebcamSnapshot(): void {
    this.intelOverlay.refreshWebcamSnapshot();
  }

  public setWebcamSnapshotPaused(paused: boolean): void {
    this.intelOverlay.setWebcamSnapshotPaused(paused);
  }

  public setWebcamAddModalOpen(open: boolean): void {
    if (open) {
      this.assertStudioMode("addCustomWebcam");
    }
    this.intelOverlay.setWebcamAddModalOpen(open);
  }

  public formatWebcamLocalTime(webcam: LiveWebcamItem): string {
    return this.intelOverlay.formatWebcamLocalTime(webcam);
  }

  public getCurrentMapCenter(): Coordinates {
    const live = this.coordinators.mapCoordinator.getLiveCameraState();
    return [live.lng, live.lat];
  }

  public async addCustomWebcam(
    input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    this.assertStudioMode("addCustomWebcam");
    return this.intelOverlay.addCustomWebcam(input);
  }

  public async updateWebcam(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    this.assertStudioMode("updateWebcam");
    return this.intelOverlay.updateWebcam(id, patch);
  }

  public async deleteCustomWebcam(id: string): Promise<string> {
    this.assertStudioMode("deleteCustomWebcam");
    return this.intelOverlay.deleteCustomWebcam(id);
  }

  // ---- Spatial Tools, Timeline & Photo EXIF ----

  public setSpatialToolMode(mode: SpatialToolMode): void {
    this.outingExploration.setSpatialToolMode(mode);
  }

  public setSpatialRadiusKm(km: number): void {
    this.outingExploration.setSpatialRadiusKm(km);
  }

  public clearSpatialTool(): void {
    this.outingExploration.clearSpatialTool();
  }

  public resetDistanceRuler(): void {
    this.outingExploration.resetDistanceRuler();
  }

  public setDistanceRulerEndpoint(
    which: "start" | "end",
    coordinates: Coordinates,
    label?: string | null,
  ): void {
    this.outingExploration.setDistanceRulerEndpoint(which, coordinates, label);
  }

  public swapDistanceRulerEndpoints(): void {
    this.outingExploration.swapDistanceRulerEndpoints();
  }

  public setTimelineOpen(open: boolean): void {
    this.intelOverlay.setTimelineOpen(open);
  }

  public toggleTimelineOpen(): void {
    this.intelOverlay.toggleTimelineOpen();
  }

  public setTimelineYear(year: number | null): void {
    this.intelOverlay.setTimelineYear(year);
  }

  public playTimeline(): void {
    this.intelOverlay.playTimeline();
  }

  public pauseTimeline(): void {
    this.intelOverlay.pauseTimeline();
  }

  public resetTimeline(): void {
    this.intelOverlay.resetTimeline();
  }

  public setTimelineSpeed(speed: TimelineSpeed): void {
    this.intelOverlay.setTimelineSpeed(speed);
  }

  public async ingestDroppedPhotos(
    files: readonly File[],
  ): Promise<readonly PhotoIngestDraft[]> {
    this.assertStudioMode("ingestDroppedPhotos");
    return this.placeWorkspace.ingestDroppedPhotos(files);
  }

  public startPickCoordinateForPhotoDraft(draftId: string): void {
    this.assertStudioMode("startPickCoordinateForPhotoDraft");
    this.placeWorkspace.startPickCoordinateForPhotoDraft(draftId);
  }

  public async pinIngestedPhoto(
    draftId: string,
    overrideCoordinates?: Coordinates,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("pinIngestedPhoto");
    return this.placeWorkspace.pinIngestedPhoto(draftId, overrideCoordinates);
  }

  public async attachIngestedPhotoToPlace(
    draftId: string,
    placeId: string,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("attachIngestedPhotoToPlace");
    return this.placeWorkspace.attachIngestedPhotoToPlace(draftId, placeId);
  }

  public async attachPhotoToPlace(
    placeId: string,
    files: readonly File[],
  ): Promise<PlaceFeature> {
    this.assertStudioMode("attachPhotoToPlace");
    return this.placeWorkspace.attachPhotoToPlace(placeId, files);
  }

  public dismissPhotoIngestDraft(draftId: string): void {
    this.placeWorkspace.dismissPhotoIngestDraft(draftId);
  }

  public clearPhotoIngestDrafts(): void {
    this.placeWorkspace.clearPhotoIngestDrafts();
  }

  public async resolveMediaPreviewUrl(mediaRef: string): Promise<string> {
    return this.placeWorkspace.resolveMediaPreviewUrl(mediaRef);
  }

  // ---- Map Mount, Unmount & Dispose ----

  public mountMap(container: HTMLElement): void {
    const { coordinators, state } = this;
    state.isMapReady = false;
    coordinators.mapCoordinator.setLocale(
      coordinators.localeCoordinator.getLocale(),
    );
    coordinators.mapCoordinator.mount(
      container,
      {
        onPlaceSelect: (placeId) => {
          this.closeMapContextMenu();
          if (
            state.isPickCoordinateMode ||
            coordinators.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          state.selectedTrack = null;
          this.selectPlace(placeId, { flyTo: true });
        },
        onTrackSelect: (track) => {
          this.closeMapContextMenu();
          if (
            state.isPickCoordinateMode ||
            coordinators.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.selectTrack(track);
        },
        onCountrySelect: (countryCode, coordinates) => {
          this.closeMapContextMenu();
          if (
            state.isPickCoordinateMode ||
            coordinators.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.handleGlobeCountryClick(countryCode, coordinates);
        },
        onCoordinatePick: (coordinates) => {
          this.closeMapContextMenu();
          if (
            this.isReadOnly() ||
            coordinators.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.placeWorkspace.handleCoordinatePicked(coordinates);
        },
        onSpatialToolClick: (coordinates) => {
          this.closeMapContextMenu();
          this.outingExploration.handleSpatialToolMapClick(coordinates);
        },
        onMapLocationInspect: ({ coordinates, renderedFeatures }) => {
          this.inspectMapLocation(coordinates, renderedFeatures);
        },
        onUserLocationSelect: (coordinates) => {
          this.inspectCurrentUserLocation(coordinates);
        },
        onNearbyPoiSelect: (poiId) => {
          this.closeMapContextMenu();
          if (
            state.isPickCoordinateMode ||
            coordinators.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.selectNearbyPoi(poiId);
        },
        onOsintFeatureSelect: (feature) => {
          this.closeMapContextMenu();
          if (
            state.isPickCoordinateMode ||
            coordinators.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.selectOsintFeature(feature);
        },
        onWebcamSelect: (webcamId) => {
          this.closeMapContextMenu();
          if (
            state.isPickCoordinateMode ||
            coordinators.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.selectWebcam(webcamId);
        },
        onContextMenu: ({ coordinates, screenX, screenY }) => {
          this.openMapContextMenu(coordinates, screenX, screenY);
        },
        onViewportBoundsChange: (bounds) => {
          this.closeMapContextMenu();
          coordinators.analyticsCoordinator.setViewportBounds(bounds);
          const liveZoom = coordinators.mapCoordinator.getCurrentZoom();
          const zoomChanged =
            liveZoom !== null && Math.abs(liveZoom - state.currentZoom) >= 0.05;
          if (liveZoom !== null) {
            state.currentZoom = liveZoom;
          }
          coordinators.osintFeedCoordinator.updateViewport(bounds, liveZoom);
          if (coordinators.analyticsCoordinator.isViewportSyncEnabled()) {
            this.syncMapAndAnalytics();
            void this.runEngineAnalyticsNow();
            this.publish();
          } else if (zoomChanged) {
            this.publish();
          }
        },
        onCameraOrientationChange: ({ zoom, pitch, bearing, centerLat }) => {
          const latChanged =
            centerLat !== undefined &&
            Math.abs(centerLat - state.currentCenterLat) >= 0.15;
          const changed =
            Math.abs(zoom - state.currentZoom) >= 0.05 ||
            Math.abs(pitch - state.currentPitch) >= 0.5 ||
            Math.abs(bearing - state.currentBearing) >= 0.5 ||
            latChanged;
          if (changed) {
            state.currentZoom = zoom;
            state.currentPitch = pitch;
            state.currentBearing = bearing;
            if (centerLat !== undefined) {
              state.currentCenterLat = centerLat;
            }
            this.publish();
          }
        },
        onDeckHover: (tooltip) => {
          state.deckHoverTooltip = tooltip;
          this.publish();
        },
        onMapReady: () => {
          state.isMapReady = true;
          const initialZoom = coordinators.mapCoordinator.getCurrentZoom();
          if (initialZoom !== null) {
            state.currentZoom = initialZoom;
          }
          coordinators.mapCoordinator.setLocale(
            coordinators.localeCoordinator.getLocale(),
          );
          coordinators.mapCoordinator.setNativePoisEnabled?.(
            coordinators.basemapStyleCoordinator.isNativePoisEnabled(),
          );
          coordinators.mapCoordinator.syncOverlayPlaces(state.overlayDatasets);
          coordinators.mapCoordinator.syncTracks(
            coordinators.workspaceManager.getActiveTracks(),
          );
          coordinators.mapCoordinator.setTracksVisible(state.tracksVisible);
          this.syncMapAndAnalytics();
          this.outingExploration.syncSpatialOverlayToMap();
          this.intelOverlay.syncWaybackToMap();
          coordinators.mapCoordinator.syncStoryOverlay(
            coordinators.storyModeCoordinator.getRenderData(),
          );
          if (coordinators.storyModeCoordinator.getState().isActive) {
            const currentStop =
              coordinators.storyModeCoordinator.getState().currentStop;
            if (currentStop) {
              coordinators.mapCoordinator.flyTo(
                coordinators.storyModeCoordinator.computeCameraTargetForTransition(
                  null,
                  currentStop,
                ),
              );
            }
          }
          coordinators.mapCoordinator.syncOsintOverlay(
            coordinators.osintFeedCoordinator.getRenderData(),
          );
          coordinators.mapCoordinator.syncWebcamsOverlay(
            coordinators.liveWebcamCoordinator.getOverlayRenderData(),
          );
          this.outingExploration.syncNearbyOverlayToMap();
          this.outingExploration.syncTripOverlayToMap();
          coordinators.mapCoordinator.setSelectedPlaceId(state.selectedPlaceId);
          coordinators.mapCoordinator.setInspectionPin?.(
            state.inspectedLocation
              ? {
                  coordinates: state.inspectedLocation.coordinates,
                  label: state.inspectedLocation.title,
                }
              : null,
          );
          this.publish();
        },
        onMapError: (error) => {
          state.errorMessage = error.message;
          this.publish();
        },
      },
      coordinators.countryHubRegistry.getWorldView(),
    );
    this.syncMapAndAnalytics();
    this.publish();
  }

  public unmountMap(): void {
    this.state.isMapReady = false;
    this.state.deckHoverTooltip = null;
    this.outingExploration.clearPreviousCameraDismissTimer();
    this.coordinators.mapCoordinator.unmount();
  }

  public dispose(): void {
    this.state.countryIntelAbortController?.abort();
    this.state.countryIntelAbortController = null;
    this.outingExploration.abortDistanceRulerRoadRoute();
    this.coordinators.nearbyDiscoveryCoordinator.abortInFlight();
    this.coordinators.timelineCoordinator.dispose();
    this.coordinators.storyModeCoordinator.dispose();
    this.coordinators.osintFeedCoordinator.dispose();
    this.coordinators.worldClockCoordinator.dispose();
    this.coordinators.liveWebcamCoordinator.dispose();
    this.unmountMap();
    void this.coordinators.analyticsCoordinator.dispose();
    this.listeners.clear();
  }

  // ---- Place CRUD, Selection, Editor Drafts & Random Pick ----

  public async createPlace(input: CreatePlaceInput): Promise<PlaceFeature> {
    this.assertStudioMode("createPlace");
    return this.placeWorkspace.createPlace(input);
  }

  public async updatePlace(
    id: string,
    input: UpdatePlaceInput,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("updatePlace");
    return this.placeWorkspace.updatePlace(id, input);
  }

  public async deletePlace(id: string): Promise<string> {
    this.assertStudioMode("deletePlace");
    return this.placeWorkspace.deletePlace(id);
  }

  public selectPlace(
    placeId: string | null,
    options: { readonly flyTo?: boolean } = {},
  ): void {
    this.placeWorkspace.selectPlace(placeId, options);
  }

  public pickRandomPlace(): PlaceFeature | null {
    return this.outingExploration.pickRandomPlace();
  }

  public openCreateDraft(initialCoordinates?: Coordinates): void {
    this.placeWorkspace.openCreateDraft(initialCoordinates);
  }

  public openEditDraft(placeId: string): void {
    this.placeWorkspace.openEditDraft(placeId);
  }

  public closeEditor(): void {
    this.placeWorkspace.closeEditor();
  }

  public setPickCoordinateMode(enabled: boolean): void {
    this.placeWorkspace.setPickCoordinateMode(enabled);
  }

  // ---- Country Hubs, Projection & Filtering ----

  public focusCountry(countryCode: CountryCode | "WORLD"): void {
    this.state.activeHubCode = countryCode;
    this.coordinators.filterCoordinator.setCountryCode(
      countryCode === "WORLD" ? "ALL" : countryCode,
    );
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.coordinators.mapCoordinator.flyTo(
      this.coordinators.countryHubRegistry.getCameraTarget(countryCode),
    );
    if (countryCode !== "WORLD") {
      void this.fetchCountryIntel(countryCode, undefined, {
        openDrawer: true,
      });
    }
    this.publish();
  }

  public handleGlobeCountryClick(
    countryCode: CountryCode,
    clickCoordinates?: Coordinates,
  ): void {
    const normalized = countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) {
      return;
    }

    this.outingExploration.recordPreviousCameraBeforeJump();

    if (this.coordinators.countryHubRegistry.isHubCountry(normalized)) {
      this.coordinators.mapCoordinator.flyTo(
        this.coordinators.countryHubRegistry.getCameraTarget(normalized),
      );
    } else if (
      clickCoordinates &&
      Number.isFinite(clickCoordinates[0]) &&
      Number.isFinite(clickCoordinates[1])
    ) {
      this.coordinators.mapCoordinator.flyTo({
        center: clickCoordinates,
        zoom: 5.0,
        pitch: 15,
        bearing: 0,
        durationMs: 1150,
      });
    }

    void this.fetchCountryIntel(normalized, undefined, {
      openDrawer: true,
    });
    this.publish();
  }

  public setProjection(mode: ProjectionMode): void {
    this.coordinators.mapCoordinator.setProjection(mode);
    this.publish();
  }

  public toggleProjection(): void {
    const next: ProjectionMode =
      this.coordinators.mapCoordinator.getProjection() === "globe"
        ? "mercator"
        : "globe";
    this.setProjection(next);
  }

  public setDimensionFilter(field: string | null, value: string | null): void {
    if (!field || !value) {
      this.coordinators.filterCoordinator.setDimensionFilter(null);
    } else if (field === "countryCode") {
      const current = this.coordinators.filterCoordinator.getCriteria().countryCode;
      this.setCountryFilter(current === value ? "ALL" : value);
      return;
    } else {
      this.coordinators.filterCoordinator.setDimensionFilter({ field, value });
    }
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setStatusFilter(status: PlaceStatusFilter): void {
    this.coordinators.filterCoordinator.setStatus(status);
    this.reconcileSelectionWithFilteredPlaces();
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setCountryFilter(countryCode: string | "ALL"): void {
    this.coordinators.filterCoordinator.setCountryCode(countryCode);
    if (countryCode === "ALL") {
      this.state.activeHubCode = "WORLD";
    } else if (this.coordinators.countryHubRegistry.isHubCountry(countryCode)) {
      this.state.activeHubCode = countryCode.toUpperCase();
      this.coordinators.mapCoordinator.flyTo(
        this.coordinators.countryHubRegistry.getCameraTarget(
          this.state.activeHubCode,
        ),
      );
    } else {
      this.state.activeHubCode = countryCode.toUpperCase();
    }
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    if (countryCode !== "ALL") {
      void this.fetchCountryIntel(countryCode.toUpperCase(), undefined, {
        openDrawer: true,
      });
    }
    this.publish();
  }

  public setCategoryFilter(category: PlaceCategoryFilter): void {
    this.coordinators.filterCoordinator.setCategory(category);
    this.reconcileSelectionWithFilteredPlaces();
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setTagFilter(tag: string | null): void {
    const current = this.coordinators.filterCoordinator.getCriteria().tag;
    const nextTag = current === tag ? null : tag;
    this.coordinators.filterCoordinator.setTag(nextTag);
    this.reconcileSelectionWithFilteredPlaces({ fitCamera: nextTag !== null });
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setCompanionFilter(companion: string | null): void {
    const current =
      this.coordinators.filterCoordinator.getCriteria().companion ?? null;
    const nextCompanion = current === companion ? null : companion;
    this.coordinators.filterCoordinator.setCompanion(nextCompanion);
    this.reconcileSelectionWithFilteredPlaces({
      fitCamera: nextCompanion !== null,
    });
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  private reconcileSelectionWithFilteredPlaces(options?: {
    readonly fitCamera?: boolean;
  }): void {
    const filtered = this.coordinators.filterCoordinator.filterPlaces(
      this.coordinators.placeRepository.getAllPlaces(),
    );

    if (
      this.state.selectedPlaceId &&
      !filtered.some((place) => place.id === this.state.selectedPlaceId)
    ) {
      this.state.selectedPlaceId = null;
      if (this.state.editorMode === "view") {
        this.state.editorMode = "closed";
      }
      this.coordinators.mapCoordinator.setSelectedPlaceId?.(null);
    }

    if (options?.fitCamera && filtered.length > 0) {
      if (filtered.length === 1) {
        this.coordinators.mapCoordinator.flyTo?.({
          center: filtered[0]!.geometry.coordinates,
          zoom: 15.2,
          pitch: 35,
          durationMs: 900,
        });
      } else {
        this.coordinators.mapCoordinator.fitToFeatures?.(filtered, {
          maxZoom: 14.5,
          padding: 90,
          durationMs: 1000,
        });
      }
    }
  }

  public getPlaceCompanions(place: PlaceFeature): string[] {
    return this.coordinators.filterCoordinator.getPlaceCompanions(place);
  }

  public getPlaceVisitCount(place: PlaceFeature): number {
    return this.coordinators.filterCoordinator.getPlaceVisitCount(place);
  }

  public getSortedVisitLogs(place: PlaceFeature): VisitLogEntry[] {
    return this.coordinators.filterCoordinator.getSortedVisitLogs(place);
  }

  public getLocalIsoDate(daysOffset = 0): string {
    return this.coordinators.filterCoordinator.getLocalIsoDate(daysOffset);
  }

  public setSearchQuery(query: string): void {
    this.coordinators.filterCoordinator.setSearchQuery(query);
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public resetFilters(): void {
    this.coordinators.filterCoordinator.reset();
    this.state.activeHubCode = "WORLD";
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.coordinators.mapCoordinator.flyTo(
      this.coordinators.countryHubRegistry.getWorldView(),
    );
    this.publish();
  }

  public clearError(): void {
    this.clearErrors();
    this.publish();
  }

  // ---- Travel ETA, Nearest Transit, Saved Proximity Radar & Day-Trip Optimizer ----

  public getTravelEstimateForKm(km: number): TravelEstimate {
    return this.outingExploration.getTravelEstimateForKm(km);
  }

  public getTravelEstimateFromRoadKm(roadKm: number): TravelEstimate {
    return this.outingExploration.getTravelEstimateFromRoadKm(roadKm);
  }

  public getTravelEstimateBetween(
    from: Coordinates,
    to: Coordinates,
  ): TravelEstimate {
    return this.outingExploration.getTravelEstimateBetween(from, to);
  }

  public async fetchRealRoadEstimate(
    from: Coordinates,
    to: Coordinates,
    travelMode: TripTravelMode = "walk",
  ): Promise<TravelEstimate | null> {
    return this.outingExploration.fetchRealRoadEstimate(from, to, travelMode);
  }

  public async lookupNearestTransitStops(
    coordinates: Coordinates,
  ): Promise<TransitLookupState> {
    return this.outingExploration.lookupNearestTransitStops(coordinates);
  }

  public clearTransitLookup(): void {
    this.outingExploration.clearTransitLookup();
  }

  public getSavedNearbyPlaces(
    anchor: Coordinates,
    radiusMeters: number,
    statusFilter: PlaceStatusFilter = "all",
  ): SavedNearbyPlaceItem[] {
    return this.outingExploration.getSavedNearbyPlaces(
      anchor,
      radiusMeters,
      statusFilter,
    );
  }

  public pickRandomSavedNearbyPlace(
    anchor: Coordinates,
    radiusMeters: number,
    statusFilter: PlaceStatusFilter = "all",
  ): PlaceFeature | null {
    return this.outingExploration.pickRandomSavedNearbyPlace(
      anchor,
      radiusMeters,
      statusFilter,
    );
  }

  public setTripPlannerOpen(open: boolean): void {
    this.outingExploration.setTripPlannerOpen(open);
  }

  public toggleTripPlannerStop(placeId: string): void {
    this.outingExploration.toggleTripPlannerStop(placeId);
  }

  public removeTripPlannerStop(placeId: string): void {
    this.outingExploration.removeTripPlannerStop(placeId);
  }

  public moveTripPlannerStop(
    placeId: string,
    direction: "up" | "down",
  ): void {
    this.outingExploration.moveTripPlannerStop(placeId, direction);
  }

  public setTripPlannerTravelMode(mode: TripTravelMode): void {
    this.outingExploration.setTripPlannerTravelMode(mode);
  }

  public optimizeTripPlannerOrder(): void {
    this.outingExploration.optimizeTripPlannerOrder();
  }

  public clearTripPlanner(): void {
    this.outingExploration.clearTripPlanner();
  }

  public startStoryFromTripPlan(): boolean {
    return this.outingExploration.startStoryFromTripPlan();
  }

  // ---- Core Internal Guards & Synchronization ----

  /**
   * Unbypassable Layer 1 security fence: immediately blocks all write operations in viewer mode.
   */
  private assertStudioMode(operation: string): void {
    if (this.appMode === "viewer") {
      throw new ReadOnlyModeError(operation);
    }
  }

  private setPickCoordinateModeInternal(enabled: boolean): void {
    this.state.isPickCoordinateMode = enabled;
    this.coordinators.mapCoordinator.setPickCoordinateMode(enabled);
  }

  private clearErrors(): void {
    this.state.errorMessage = null;
    this.state.validationIssues = [];
  }

  private syncMapAndAnalytics(): void {
    const { coordinators } = this;
    const allPlaces = coordinators.placeRepository.getAllPlaces();
    coordinators.timelineCoordinator.syncPlaces(allPlaces);
    const filtered = coordinators.filterCoordinator.filterPlaces(allPlaces);
    const collection =
      coordinators.filterCoordinator.toFeatureCollection(filtered);
    coordinators.mapCoordinator.syncPlaces(collection);

    const activeWorkspace = coordinators.workspaceManager.getActiveWorkspace();
    const summary = coordinators.analyticsCoordinator.computeSummary(
      filtered,
      activeWorkspace,
    );
    this.state.latestEngineAnalytics = summary;
    coordinators.mapCoordinator.syncChoropleth(
      summary.choroplethByCountry,
      activeWorkspace?.themeType ?? "travel",
      activeWorkspace?.colorScheme ?? DEFAULT_TRAVEL_COLOR_SCHEME,
    );

    const spatialState = coordinators.spatialToolCoordinator.getState();
    if (spatialState.mode === "radius_query" && spatialState.radiusCenter) {
      void this.outingExploration.runRadiusQueryNow();
    }
  }

  private async runEngineAnalyticsNow(
    customGroupByField?: string,
  ): Promise<void> {
    const { coordinators, state } = this;
    const seq = ++state.analyticsSequence;
    const allPlaces = coordinators.placeRepository.getAllPlaces();
    const filtered = coordinators.filterCoordinator.filterPlaces(allPlaces);
    const activeWorkspace = coordinators.workspaceManager.getActiveWorkspace();

    try {
      const result = await coordinators.analyticsCoordinator.runEngineAnalytics(
        filtered,
        activeWorkspace,
        state.overlayDatasets,
        customGroupByField,
      );
      if (seq !== state.analyticsSequence) {
        return;
      }
      state.latestEngineAnalytics = result.summary;
      state.latestOverlayComparisons = result.overlayComparisons;
      state.latestTelemetry = result.telemetry;
      this.publish();
    } catch (error) {
      console.warn(
        "[WorldMapFacade] Spatial engine analytics refresh failed:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private publish(): void {
    this.snapshot = this.snapshotAssembler.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/**
 * Factory helper for creating the root WorldMapFacade instance.
 */
export function createWorldMapFacade(
  deps?: WorldMapFacadeDependencies,
): WorldMapFacade {
  return new WorldMapFacade(deps);
}
