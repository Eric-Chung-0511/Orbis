import {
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
import type { CameraBookmark } from "../domain/bookmark-schema.ts";
import {
  WORLD_CLOCK_HUB_PRESETS,
  type CreateWorldClockInput,
  type WorldClockItem,
} from "../domain/world-clock-schema.ts";
import type {
  CreateLiveWebcamInput,
  LiveWebcamItem,
  UpdateLiveWebcamInput,
} from "../domain/webcam-schema.ts";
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
  BasemapMode,
  CleanMapPngOptions,
  CountryCatalogEntry,
  CountryIntelNewsScope,
  CountryIntelState,
  CountryIntelTimeWindow,
  CountryIntelTopic,
  DeckHoverTooltip,
  DeckLensConfig,
  DeckLensMode,
  EarthquakeFeedId,
  EditorMode,
  ExportSnapshotResult,
  ExternalPortalKind,
  FullWorkspaceBackupBundle,
  GeocodingResult,
  ImportColumnMapping,
  ImportCommitResult,
  ImportDatasetRequest,
  ImportFullBackupResult,
  ImportPreviewResult,
  InspectedLocationState,
  LocaleCode,
  MapContextMenuState,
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
  OverlayComparisonRow,
  OverlayWorkspaceDataset,
  PendingTakeoutGeocodeItem,
  PhotoIngestDraft,
  PlaceCategoryFilter,
  PlaceStatusFilter,
  PreviousCameraState,
  ProjectionMode,
  ReadOnlySnapshotBundle,
  ReverseGeocodingPrefill,
  RightDrawerTab,
  SavedNearbyPlaceItem,
  SelectedTrackInfo,
  SmartViewResetResult,
  SnapshotExportOptions,
  SpatialQueryTelemetry,
  SpatialToolMode,
  StoryPlaybackSpeed,
  StoryRouteBuildOptions,
  TakeoutGeocodeBatchResult,
  TakeoutGeocodeProgress,
  TimelineSpeed,
  TransitLookupState,
  TranslationKey,
  TravelEstimate,
  TripPlannerState,
  TripTravelMode,
  UserLocationState,
  ValidationIssue,
  WaybackListMode,
  WebcamCategoryFilter,
  WorldMapSnapshot,
} from "../domain/types.ts";
import {
  DEFAULT_TRAVEL_COLOR_SCHEME,
  type BilingualText,
  type CreateWorkspaceInput,
  type VisualMode,
  type WorkspaceMetadata,
} from "../domain/workspace-schema.ts";

export interface WorldMapFacadeDependencies {
  readonly appMode?: AppMode;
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
 * Enforces hard AppMode ("studio" | "viewer") security guards on every write method,
 * orchestrates all 8 Layer 2 Coordinators, and broadcasts immutable WorldMapSnapshot
 * updates via Observer/Pub-Sub.
 */
export class WorldMapFacade {
  private readonly appMode: AppMode;
  private readonly mapCoordinator: MapEngineCoordinator;
  private readonly placeRepository: PlaceRepositoryManager;
  private readonly filterCoordinator: FilterSearchCoordinator;
  private readonly countryHubRegistry: CountryHubRegistry;
  private readonly localeCoordinator: LocaleCoordinator;
  private readonly workspaceManager: WorkspaceDatasetManager;
  private readonly analyticsCoordinator: AnalyticsCoordinator;
  private readonly snapshotExportCoordinator: SnapshotExportCoordinator;
  private readonly countryIntelCoordinator: CountryIntelCoordinator;
  private readonly geocodingCoordinator: GeocodingCoordinator;
  private readonly locationInspectCoordinator: LocationInspectCoordinator;
  private readonly nearbyDiscoveryCoordinator: NearbyDiscoveryCoordinator;
  private readonly bookmarkCoordinator: BookmarkCoordinator;
  private readonly spatialToolCoordinator: SpatialToolCoordinator;
  private readonly timelineCoordinator: TimelinePlaybackCoordinator;
  private readonly storyModeCoordinator: StoryModeCoordinator;
  private readonly tripPlannerCoordinator: TripPlannerCoordinator;
  private readonly photoIngestCoordinator: PhotoIngestCoordinator;
  private readonly basemapStyleCoordinator: BasemapStyleCoordinator;
  private readonly osintFeedCoordinator: OsintFeedCoordinator;
  private readonly waybackCoordinator: WaybackCoordinator;
  private readonly weatherCoordinator: WeatherCoordinator;
  private readonly worldClockCoordinator: WorldClockCoordinator;
  private readonly liveWebcamCoordinator: LiveWebcamCoordinator;
  private readonly listeners = new Set<SnapshotListener>();

  private activeHubCode: CountryCode | "WORLD" = "WORLD";
  private selectedPlaceId: string | null = null;
  private inspectedLocation: InspectedLocationState | null = null;
  private inspectionSequence = 0;
  private userGpsLocation: Coordinates | null = null;
  private userGpsAccuracyMeters: number | null = null;
  private userLocation: UserLocationState | null = null;
  private previousCameraState: PreviousCameraState | null = null;
  private previousCameraDismissTimer: ReturnType<typeof setTimeout> | null =
    null;
  private mobileSheetCollapseToken = 0;
  private lastRandomPickedPlaceId: string | null = null;
  private tracksVisible = true;
  private selectedTrack: SelectedTrackInfo | null = null;
  private editorMode: EditorMode = "closed";
  private draftCoordinates: Coordinates | null = null;
  private draftLocationPrefill: ReverseGeocodingPrefill | null = null;
  private isReverseGeocoding = false;
  private reverseGeocodeSequence = 0;
  private isPickCoordinateMode = false;
  private pendingPhotoDraftIdForPick: string | null = null;
  private photoIngestDrafts: PhotoIngestDraft[] = [];
  private isIngestingPhotos = false;
  private radiusQuerySequence = 0;
  private rulerRoadSequence = 0;
  private rulerRoadAbortController: AbortController | null = null;
  private contextMenu: MapContextMenuState | null = null;
  private currentZoom = 1.6;
  private currentCenterLat = 25.0339;
  private currentPitch = 0;
  private currentBearing = 0;
  private isAnalyticsOpen = false;
  private analyticsOpenBeforeStory: boolean | null = null;
  private rightDrawerTab: RightDrawerTab = "analytics";
  private countryIntel: CountryIntelState;
  private countryIntelSequence = 0;
  private countryIntelAbortController: AbortController | null = null;
  private isExportingPng = false;
  private lastPngExportMessage: string | null = null;
  private deckHoverTooltip: DeckHoverTooltip | null = null;
  private overlayCache = new Map<string, readonly PlaceFeature[]>();
  private overlayDatasets: readonly OverlayWorkspaceDataset[] = [];
  private latestEngineAnalytics: AnalyticsSummary | null = null;
  private latestOverlayComparisons: readonly OverlayComparisonRow[] = [];
  private latestTelemetry: SpatialQueryTelemetry;
  private analyticsSequence = 0;

  private isMapReady = false;
  private isLoading = false;
  private isSaving = false;
  private errorMessage: string | null = null;
  private validationIssues: readonly ValidationIssue[] = [];
  private snapshot: WorldMapSnapshot;

  public constructor(deps: WorldMapFacadeDependencies = {}) {
    const storageCoordinators = createStorageBoundCoordinators(deps.appMode);
    this.appMode = deps.appMode ?? storageCoordinators.appMode;

    this.localeCoordinator = deps.localeCoordinator ?? new LocaleCoordinator();
    this.mapCoordinator =
      deps.mapCoordinator ??
      new MapEngineCoordinator({
        initialLocale: this.localeCoordinator.getLocale(),
      });
    this.mapCoordinator.setLocale(this.localeCoordinator.getLocale());
    this.placeRepository =
      deps.placeRepository ?? storageCoordinators.placeRepository;
    this.filterCoordinator =
      deps.filterCoordinator ?? new FilterSearchCoordinator();
    this.countryHubRegistry =
      deps.countryHubRegistry ?? new CountryHubRegistry();
    this.workspaceManager =
      deps.workspaceManager ?? storageCoordinators.workspaceManager;
    this.analyticsCoordinator =
      deps.analyticsCoordinator ?? new AnalyticsCoordinator();
    this.snapshotExportCoordinator =
      deps.snapshotExportCoordinator ??
      storageCoordinators.snapshotExportCoordinator;
    this.countryIntelCoordinator =
      deps.countryIntelCoordinator ??
      new CountryIntelCoordinator({ appMode: this.appMode });
    this.geocodingCoordinator =
      deps.geocodingCoordinator ??
      new GeocodingCoordinator({ appMode: this.appMode });
    this.locationInspectCoordinator =
      deps.locationInspectCoordinator ??
      new LocationInspectCoordinator({ appMode: this.appMode });
    this.nearbyDiscoveryCoordinator =
      deps.nearbyDiscoveryCoordinator ??
      new NearbyDiscoveryCoordinator({ appMode: this.appMode });
    this.bookmarkCoordinator =
      deps.bookmarkCoordinator ?? storageCoordinators.bookmarkCoordinator;
    this.spatialToolCoordinator =
      deps.spatialToolCoordinator ?? new SpatialToolCoordinator();
    this.timelineCoordinator =
      deps.timelineCoordinator ??
      new TimelinePlaybackCoordinator(this.filterCoordinator);
    this.storyModeCoordinator =
      deps.storyModeCoordinator ?? new StoryModeCoordinator();
    this.tripPlannerCoordinator =
      deps.tripPlannerCoordinator ??
      new TripPlannerCoordinator({ appMode: this.appMode });
    this.storyModeCoordinator.bindCallbacks({
      onStateChange: () => {
        this.publish();
      },
      onRenderData: (renderData) => {
        this.mapCoordinator.syncStoryOverlay(renderData);
      },
      onCameraTarget: (target) => {
        this.mapCoordinator.flyTo(target);
      },
    });
    this.photoIngestCoordinator =
      deps.photoIngestCoordinator ?? storageCoordinators.photoIngestCoordinator;
    this.basemapStyleCoordinator =
      deps.basemapStyleCoordinator ?? new BasemapStyleCoordinator();
    this.osintFeedCoordinator =
      deps.osintFeedCoordinator ?? storageCoordinators.osintFeedCoordinator;
    this.waybackCoordinator =
      deps.waybackCoordinator ?? new WaybackCoordinator();
    this.weatherCoordinator =
      deps.weatherCoordinator ?? new WeatherCoordinator();
    this.worldClockCoordinator =
      deps.worldClockCoordinator ?? storageCoordinators.worldClockCoordinator;
    this.liveWebcamCoordinator =
      deps.liveWebcamCoordinator ?? storageCoordinators.liveWebcamCoordinator;
    this.liveWebcamCoordinator.setOnChange(() => {
      this.mapCoordinator.syncWebcamsOverlay(
        this.liveWebcamCoordinator.getOverlayRenderData(),
      );
      this.publish();
    });
    this.osintFeedCoordinator.bindChangeHandler(() => {
      this.mapCoordinator.syncOsintOverlay(
        this.osintFeedCoordinator.getRenderData(),
      );
      this.publish();
    });
    this.timelineCoordinator.bindChangeHandler(() => {
      this.syncMapAndAnalytics();
      void this.runEngineAnalyticsNow();
      this.publish();
    });
    this.countryIntel = this.countryIntelCoordinator.createIdleState("general");

    this.latestTelemetry = this.analyticsCoordinator.getLastTelemetry();
    this.snapshot = this.buildSnapshot();
  }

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
    return this.localeCoordinator.getLocale();
  }

  public setLocale(locale: LocaleCode): void {
    const nextLocale = this.localeCoordinator.setLocale(locale);
    this.mapCoordinator.setLocale(nextLocale);
    if (this.countryIntel.countryCode) {
      void this.fetchCountryIntel(
        this.countryIntel.countryCode,
        this.countryIntel.topic,
        {
          timeWindow: this.countryIntel.timeWindow,
          placeName: this.countryIntel.requestedPlaceName,
          preferPlaceNews: this.countryIntel.newsScope === "place",
        },
      );
    }
    this.publish();
  }

  public toggleLocale(): void {
    const nextLocale = this.localeCoordinator.toggleLocale();
    this.mapCoordinator.setLocale(nextLocale);
    if (this.countryIntel.countryCode) {
      void this.fetchCountryIntel(
        this.countryIntel.countryCode,
        this.countryIntel.topic,
        {
          timeWindow: this.countryIntel.timeWindow,
          placeName: this.countryIntel.requestedPlaceName,
          preferPlaceNews: this.countryIntel.newsScope === "place",
        },
      );
    }
    this.publish();
  }

  public t(
    key: TranslationKey,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return this.localeCoordinator.translate(key, params);
  }

  public getCountryDisplayName(code: string): string {
    return this.countryHubRegistry.getCountryDisplayName(
      code,
      this.localeCoordinator.getLocale(),
    );
  }

  public searchWorldCountries(query: string): readonly CountryCatalogEntry[] {
    return this.countryHubRegistry.searchWorldCountries(query);
  }

  public getDefaultShareableWorkspaceIds(): string[] {
    return this.snapshotExportCoordinator.getDefaultSelectedWorkspaceIds(
      this.workspaceManager.getWorkspaces(),
    );
  }

  public async previewReadOnlySnapshot(
    options: SnapshotExportOptions,
  ): Promise<ReadOnlySnapshotBundle> {
    this.assertStudioMode("previewReadOnlySnapshot");
    const manifest =
      this.workspaceManager.getManifest() ??
      (await this.workspaceManager.loadManifest());
    return this.snapshotExportCoordinator.buildSnapshot(manifest, options);
  }

  public async exportReadOnlySnapshot(
    options: SnapshotExportOptions,
  ): Promise<ExportSnapshotResult> {
    this.assertStudioMode("exportReadOnlySnapshot");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const manifest =
        this.workspaceManager.getManifest() ??
        (await this.workspaceManager.loadManifest());
      return await this.snapshotExportCoordinator.exportSnapshot(
        manifest,
        options,
      );
    } catch (error) {
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public async getLocalDataDirectoryPath(): Promise<string | null> {
    if (this.isReadOnly()) {
      return null;
    }
    return this.snapshotExportCoordinator.getLocalDataDirectoryPath();
  }

  public async exportFullBackup(): Promise<string | null> {
    this.assertStudioMode("exportFullBackup");
    return this.snapshotExportCoordinator.exportFullBackup();
  }

  public async exportFullBackupJson(): Promise<{
    readonly bundle: FullWorkspaceBackupBundle;
    readonly fileName: string;
    readonly jsonText: string;
  }> {
    this.assertStudioMode("exportFullBackupJson");
    const manifest = this.workspaceManager.getManifest();
    if (!manifest) {
      throw new Error("Workspace manifest has not been loaded yet.");
    }
    return this.snapshotExportCoordinator.exportFullBackupJson(manifest);
  }

  public async importFullBackupJson(
    rawJsonText: string,
  ): Promise<ImportFullBackupResult> {
    this.assertStudioMode("importFullBackupJson");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const result =
        await this.snapshotExportCoordinator.importFullBackupJson(rawJsonText);
      const manifest = await this.workspaceManager.loadManifest();
      const targetId = manifest.defaultWorkspaceId;
      this.workspaceManager.setActiveWorkspaceId(targetId);
      const activeWs = this.workspaceManager.getActiveWorkspace();

      await this.placeRepository.loadAll(targetId);
      await this.workspaceManager.loadActiveTracks(targetId);
      await this.bookmarkCoordinator.loadBookmarks();
      await this.worldClockCoordinator.loadClocks();
      await this.liveWebcamCoordinator.loadWebcams();

      this.overlayCache.clear();
      this.rebuildOverlayDatasetsFromCache();
      this.mapCoordinator.syncOverlayPlaces(this.overlayDatasets);

      if (activeWs) {
        this.mapCoordinator.setVisualMode(activeWs.defaultVisualMode);
        this.mapCoordinator.setColorScheme(activeWs.colorScheme);
        this.syncDefaultLensWeightForWorkspace(activeWs);
      }

      this.filterCoordinator.reset();
      this.activeHubCode = "WORLD";
      this.selectedPlaceId = null;
      this.editorMode = "closed";
      this.mapCoordinator.setSelectedPlaceId(null);
      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      this.publish();
      return result;
    } catch (error) {
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  /**
   * Flies smoothly to user-requested on-demand GPS coordinates, renders or
   * updates the persistent high-contrast User Location blue dot + accuracy
   * halo (`15m`–`300m`), and zooms in to at least street walking scale (`16`).
   * Never called automatically or in the background; coordinates remain
   * strictly on-device.
   */
  public flyToCurrentUserLocation(
    lng: number,
    lat: number,
    accuracyMeters?: number | null,
  ): void {
    if (
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      return;
    }

    const coordinates: Coordinates = [lng, lat];
    this.userGpsLocation = coordinates;

    const syncedLocation = this.mapCoordinator.setUserLocation?.(
      coordinates,
      accuracyMeters,
    );
    const fallbackClamped =
      typeof accuracyMeters === "number" &&
      Number.isFinite(accuracyMeters) &&
      accuracyMeters > 0
        ? Math.round(Math.min(300, Math.max(15, accuracyMeters)))
        : 35;
    const resolvedLocation: UserLocationState = syncedLocation ?? {
      coordinates,
      accuracyMeters:
        typeof accuracyMeters === "number" &&
        Number.isFinite(accuracyMeters) &&
        accuracyMeters > 0
          ? Math.round(accuracyMeters)
          : fallbackClamped,
      clampedAccuracyMeters: fallbackClamped,
      updatedAt: new Date().toISOString(),
    };

    this.userLocation = resolvedLocation;
    this.userGpsAccuracyMeters = resolvedLocation.accuracyMeters;

    if (this.inspectedLocation) {
      this.inspectedLocation = {
        ...this.inspectedLocation,
        distanceFromUserKm: this.locationInspectCoordinator.computeDistanceKm(
          this.userGpsLocation,
          this.inspectedLocation.coordinates,
        ),
      };
    }

    const liveZoom = this.mapCoordinator.getCurrentZoom?.();
    const baselineZoom =
      typeof liveZoom === "number" && Number.isFinite(liveZoom)
        ? liveZoom
        : this.currentZoom;
    const targetZoom = Math.max(16, baselineZoom);

    this.mapCoordinator.flyTo({
      center: coordinates,
      zoom: targetZoom,
      pitch: 35,
      durationMs: 1100,
    });
    this.publish();
  }

  /**
   * Opens the standard reverse-geocoded location preview card at the user's
   * active GPS marker so they can 1-tap "Explore Nearby" or "+ Add to Pocket List".
   */
  public inspectCurrentUserLocation(coordinates?: Coordinates): void {
    const target = coordinates ?? this.userGpsLocation;
    if (!target) {
      return;
    }
    this.inspectMapLocation(target, []);
  }

  public async initialize(): Promise<void> {
    this.isLoading = true;
    this.clearErrors();
    this.publish();

    try {
      const deepLink =
        typeof window !== "undefined" && window.location?.search
          ? this.storyModeCoordinator.parseStoryDeepLink(window.location.search)
          : null;

      let workspaceId: string | undefined;
      try {
        const manifest = await this.workspaceManager.loadManifest();
        workspaceId = manifest.defaultWorkspaceId;
        if (
          deepLink?.workspaceId &&
          manifest.workspaces.some((w) => w.id === deepLink.workspaceId)
        ) {
          this.workspaceManager.setActiveWorkspaceId(deepLink.workspaceId);
          workspaceId = deepLink.workspaceId;
        }
        const activeWorkspace = this.workspaceManager.getActiveWorkspace();
        if (activeWorkspace) {
          this.mapCoordinator.setVisualMode(activeWorkspace.defaultVisualMode);
          this.mapCoordinator.setColorScheme(activeWorkspace.colorScheme);
          this.syncDefaultLensWeightForWorkspace(activeWorkspace);
          if (activeWorkspace.themeType === "analytics") {
            this.isAnalyticsOpen = true;
          }
        }
      } catch (manifestError) {
        if (this.workspaceManager.getStorageAdapterName() !== "http") {
          console.error(
            "[WorldMapFacade] Failed to load workspace manifest:",
            manifestError,
          );
          throw manifestError;
        }
        // In HTTP dev/unit-test harnesses that only mock legacy /api/places,
        // fall through to placeRepository.loadAll(undefined).
      }

      await this.placeRepository.loadAll(workspaceId);
      await this.workspaceManager.loadActiveTracks(workspaceId);
      await this.bookmarkCoordinator.loadBookmarks();
      await this.worldClockCoordinator.loadClocks();
      await this.liveWebcamCoordinator.loadWebcams();
      this.worldClockCoordinator.startTicker(() => {
        this.publish();
      });
      this.mapCoordinator.syncTracks(this.workspaceManager.getActiveTracks());
      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();

      if (deepLink?.shouldEnterStory) {
        this.enterStoryMode({
          year: deepLink.year,
          tag: deepLink.tag,
          autoPlay: deepLink.autoPlay,
        });
      }
    } catch (error) {
      console.error("[WorldMapFacade] Initialization failed:", error);
      const normalized = this.placeRepository.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
    } finally {
      this.isLoading = false;
      this.publish();
    }
  }

  public async switchWorkspace(workspaceId: string): Promise<void> {
    this.isLoading = true;
    this.clearErrors();
    this.selectedPlaceId = null;
    this.lastRandomPickedPlaceId = null;
    this.selectedTrack = null;
    this.editorMode = "closed";
    this.draftCoordinates = null;
    this.deckHoverTooltip = null;
    this.setPickCoordinateModeInternal(false);
    this.clearSpatialToolInternal();
    this.storyModeCoordinator.exit();
    this.analyticsOpenBeforeStory = null;
    this.timelineCoordinator.reset();
    this.filterCoordinator.reset();
    this.activeHubCode = "WORLD";
    this.publish();

    try {
      const workspace = this.workspaceManager.setActiveWorkspaceId(workspaceId);
      await this.placeRepository.loadAll(workspace.id);
      await this.workspaceManager.loadActiveTracks(workspace.id);
      this.rebuildOverlayDatasetsFromCache();

      this.mapCoordinator.setSelectedPlaceId(null);
      this.mapCoordinator.setVisualMode(workspace.defaultVisualMode);
      this.mapCoordinator.setColorScheme(workspace.colorScheme);
      this.mapCoordinator.syncOverlayPlaces(this.overlayDatasets);
      this.mapCoordinator.syncTracks(this.workspaceManager.getActiveTracks());
      this.syncDefaultLensWeightForWorkspace(workspace);

      if (workspace.themeType === "analytics") {
        this.isAnalyticsOpen = true;
      }

      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      this.focusCameraForWorkspace(workspace);
    } catch (error) {
      console.error(
        `[WorldMapFacade] Failed to switch to workspace "${workspaceId}":`,
        error,
      );
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
    } finally {
      this.isLoading = false;
      this.publish();
    }
  }

  public async createWorkspace(
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    this.assertStudioMode("createWorkspace");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const created = await this.workspaceManager.createWorkspace(input);
      await this.placeRepository.loadAll(created.id);
      this.filterCoordinator.reset();
      this.activeHubCode = "WORLD";
      this.selectedPlaceId = null;
      this.editorMode = "closed";
      this.mapCoordinator.setSelectedPlaceId(null);
      this.mapCoordinator.setVisualMode(created.defaultVisualMode);
      this.mapCoordinator.setColorScheme(created.colorScheme);
      this.syncDefaultLensWeightForWorkspace(created);
      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      this.focusCameraForWorkspace(created);
      this.publish();
      return created;
    } catch (error) {
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public async renameWorkspace(
    workspaceId: string,
    name: BilingualText,
  ): Promise<WorkspaceMetadata> {
    this.assertStudioMode("renameWorkspace");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const updated = await this.workspaceManager.renameWorkspace(
        workspaceId,
        name,
      );
      this.publish();
      return updated;
    } catch (error) {
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public async deleteWorkspace(workspaceId: string): Promise<string> {
    this.assertStudioMode("deleteWorkspace");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const deletedId = await this.workspaceManager.deleteWorkspace(workspaceId);
      this.overlayCache.delete(deletedId);
      this.rebuildOverlayDatasetsFromCache();
      this.mapCoordinator.syncOverlayPlaces(this.overlayDatasets);

      const nextActive = this.workspaceManager.getActiveWorkspace();
      if (nextActive) {
        await this.placeRepository.loadAll(nextActive.id);
        this.mapCoordinator.setVisualMode(nextActive.defaultVisualMode);
        this.mapCoordinator.setColorScheme(nextActive.colorScheme);
        this.syncDefaultLensWeightForWorkspace(nextActive);
      }
      this.filterCoordinator.reset();
      this.activeHubCode = "WORLD";
      this.selectedPlaceId = null;
      this.editorMode = "closed";
      this.mapCoordinator.setSelectedPlaceId(null);
      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      this.publish();
      return deletedId;
    } catch (error) {
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  /**
   * Clears all places AND any GPX/KML tracks in the specified (or active) workspace,
   * persists the empty collections atomically, and immediately extinguishes all map pins,
   * glowing track lines, and country choropleth highlights.
   */
  public async clearWorkspacePlaces(workspaceId?: string): Promise<void> {
    this.assertStudioMode("clearWorkspacePlaces");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const activeId = this.resolveWorkspaceIdForMutation();
      const targetId = workspaceId ?? activeId;
      const isClearingActive = !targetId || targetId === activeId;

      await this.placeRepository.clearAll(targetId, isClearingActive);
      await this.workspaceManager.clearWorkspaceTracks(
        targetId,
        isClearingActive,
      );

      if (targetId && this.overlayCache.has(targetId)) {
        this.overlayCache.set(targetId, []);
        this.rebuildOverlayDatasetsFromCache();
        this.mapCoordinator.syncOverlayPlaces(this.overlayDatasets);
      }

      if (isClearingActive) {
        this.selectedPlaceId = null;
        this.lastRandomPickedPlaceId = null;
        this.selectedTrack = null;
        this.editorMode = "closed";
        this.draftCoordinates = null;
        this.deckHoverTooltip = null;
        this.clearSpatialToolInternal();
        this.storyModeCoordinator.exit();
        this.analyticsOpenBeforeStory = null;
        this.timelineCoordinator.reset();
        this.filterCoordinator.reset();
        this.activeHubCode = "WORLD";
        this.mapCoordinator.setSelectedPlaceId(null);
        this.mapCoordinator.syncTracks(this.workspaceManager.getActiveTracks());
        this.syncMapAndAnalytics();
        await this.runEngineAnalyticsNow();
      }
      this.publish();
    } catch (error) {
      console.error("[WorldMapFacade] Failed to clear workspace places:", error);
      const normalized = this.placeRepository.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  /**
   * Clears only the GPX / KML tracks in the specified (or active) workspace while
   * keeping all saved places intact. Blocked with ReadOnlyModeError in viewer mode.
   */
  public async clearWorkspaceTracks(workspaceId?: string): Promise<void> {
    this.assertStudioMode("clearWorkspaceTracks");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const activeId = this.resolveWorkspaceIdForMutation();
      const targetId = workspaceId ?? activeId;
      const isClearingActive = !targetId || targetId === activeId;

      await this.workspaceManager.clearWorkspaceTracks(
        targetId,
        isClearingActive,
      );

      if (isClearingActive) {
        this.selectedTrack = null;
        this.mapCoordinator.syncTracks(this.workspaceManager.getActiveTracks());
      }
      this.publish();
    } catch (error) {
      console.error("[WorldMapFacade] Failed to clear workspace tracks:", error);
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  /**
   * Converts every place in the specified (or active) workspace to "wishlist" status
   * so unvisited countries no longer appear as visited.
   */
  public async convertAllWorkspacePlacesToWishlist(
    workspaceId?: string,
  ): Promise<void> {
    this.assertStudioMode("convertAllWorkspacePlacesToWishlist");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const activeId = this.resolveWorkspaceIdForMutation();
      const targetId = workspaceId ?? activeId;
      const isUpdatingActive = !targetId || targetId === activeId;

      const updated = await this.placeRepository.setAllStatus(
        "wishlist",
        targetId,
        isUpdatingActive,
      );

      if (targetId && this.overlayCache.has(targetId)) {
        this.overlayCache.set(targetId, updated.features);
        this.rebuildOverlayDatasetsFromCache();
        this.mapCoordinator.syncOverlayPlaces(this.overlayDatasets);
      }

      if (isUpdatingActive) {
        this.syncMapAndAnalytics();
        await this.runEngineAnalyticsNow();
      }
      this.publish();
    } catch (error) {
      console.error(
        "[WorldMapFacade] Failed to convert workspace places to wishlist:",
        error,
      );
      const normalized = this.placeRepository.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public previewImportFile(
    fileName: string,
    content: string,
    mapping?: ImportColumnMapping,
  ): ImportPreviewResult {
    return this.workspaceManager.previewImport(fileName, content, mapping);
  }

  public previewMultiFormatFile(
    fileName: string,
    content: string,
    options: MultiFormatImportOptions = {},
  ): MultiFormatImportPreview {
    return this.workspaceManager.previewMultiFormatImport(fileName, content, {
      ...options,
      existingPlaces:
        options.existingPlaces ?? this.placeRepository.getAllPlaces(),
    });
  }

  /**
   * Imports Google Takeout (JSON/CSV), GPX, KML, CSV, or GeoJSON files locally,
   * persists both places and GPX/KML tracks, and smoothly frames the imported route.
   */
  public async importMultiFormatFile(
    fileName: string,
    content: string,
    options: Omit<MultiFormatImportCommitRequest, "fileName" | "content"> = {
      target: "current_workspace",
    },
  ): Promise<MultiFormatImportCommitResult> {
    this.assertStudioMode("importMultiFormatFile");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const existingPlaces = this.placeRepository.getAllPlaces();
      const result = await this.workspaceManager.commitMultiFormatImport(
        {
          fileName,
          content,
          ...options,
        },
        existingPlaces,
      );

      this.overlayCache.delete(result.workspaceId);
      const active = this.workspaceManager.getActiveWorkspace();
      await this.placeRepository.loadAll(result.workspaceId);
      await this.workspaceManager.loadActiveTracks(result.workspaceId);
      this.filterCoordinator.reset();
      this.activeHubCode = "WORLD";
      this.selectedPlaceId = null;
      this.selectedTrack = null;
      this.editorMode = "closed";
      this.mapCoordinator.setSelectedPlaceId(null);
      this.mapCoordinator.syncTracks(this.workspaceManager.getActiveTracks());

      if (result.importedTrackCount > 0) {
        this.tracksVisible = true;
        this.mapCoordinator.setTracksVisible(true);
      }

      if (active) {
        this.mapCoordinator.setVisualMode(active.defaultVisualMode);
        this.mapCoordinator.setColorScheme(active.colorScheme);
        this.syncDefaultLensWeightForWorkspace(active);
        if (active.themeType === "analytics" || active.metricFields.length > 0) {
          this.isAnalyticsOpen = true;
        }
      }

      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      if (active) {
        this.focusCameraForWorkspace(active);
      }
      this.publish();
      return result;
    } catch (error) {
      console.error("[WorldMapFacade] Multi-format import failed:", error);
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  /**
   * Low-rate, cancellable free Photon geocoding resolver for Google Takeout CSV
   * rows lacking embedded coordinates. Enforces >= 1100ms delay between requests.
   */
  public async resolvePendingTakeoutGeocode(
    items: readonly PendingTakeoutGeocodeItem[],
    onProgress?: (progress: TakeoutGeocodeProgress) => void,
    signal?: AbortSignal,
    rateLimitMs: number = 1100,
  ): Promise<TakeoutGeocodeBatchResult> {
    this.assertStudioMode("resolvePendingTakeoutGeocode");
    const locale = this.localeCoordinator.getLocale();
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
        const hits = await this.geocodingCoordinator.searchPlaces(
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
    this.tracksVisible = visible;
    this.mapCoordinator.setTracksVisible(visible);
    if (!visible) {
      this.selectedTrack = null;
    }
    this.publish();
  }

  public toggleTracksVisible(): void {
    this.setTracksVisible(!this.tracksVisible);
  }

  public selectTrack(track: SelectedTrackInfo | null): void {
    this.selectedTrack = track;
    this.publish();
  }

  // ---- Stage 10B: Trip Route / Story Mode (100% client-side, Studio + Viewer) ----

  public enterStoryMode(
    options: StoryRouteBuildOptions & { readonly autoPlay?: boolean } = {},
  ): boolean {
    const places = this.placeRepository.getAllPlaces();
    if (places.length < 2) {
      return false;
    }

    if (!this.storyModeCoordinator.getState().isActive) {
      this.analyticsOpenBeforeStory = this.isAnalyticsOpen;
    }
    this.clearSpatialToolInternal();
    this.closeMapContextMenu();
    this.selectedTrack = null;
    this.editorMode = "closed";
    this.selectedPlaceId = null;
    this.mapCoordinator.setSelectedPlaceId(null);

    const entered = this.storyModeCoordinator.enter(places, options);
    if (entered) {
      this.isAnalyticsOpen = false;
      this.publish();
    }
    return entered;
  }

  public exitStoryMode(): void {
    if (!this.storyModeCoordinator.getState().isActive) {
      return;
    }
    this.storyModeCoordinator.exit();
    this.mapCoordinator.clearStoryOverlay();
    if (this.analyticsOpenBeforeStory !== null) {
      this.isAnalyticsOpen = this.analyticsOpenBeforeStory;
      this.analyticsOpenBeforeStory = null;
    }
    this.publish();
  }

  public storyPlay(): void {
    this.storyModeCoordinator.play();
  }

  public storyPause(): void {
    this.storyModeCoordinator.pause();
  }

  public storyNext(): void {
    this.storyModeCoordinator.next();
  }

  public storyPrev(): void {
    this.storyModeCoordinator.prev();
  }

  public storyJumpTo(index: number): void {
    this.storyModeCoordinator.jumpTo(index);
  }

  public setStorySpeed(speed: StoryPlaybackSpeed): void {
    this.storyModeCoordinator.setSpeed(speed);
  }

  public toggleStoryCinemaMode(enabled?: boolean): void {
    if (typeof enabled === "boolean") {
      this.storyModeCoordinator.setCinemaMode(enabled);
    } else {
      this.storyModeCoordinator.toggleCinemaMode();
    }
  }

  public getStoryShareQueryString(): string {
    return this.storyModeCoordinator.buildShareQueryString(
      this.workspaceManager.getActiveWorkspaceId(),
    );
  }

  public async importDataset(
    request: ImportDatasetRequest,
  ): Promise<ImportCommitResult> {
    this.assertStudioMode("importDataset");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const result = await this.workspaceManager.commitImport(request);
      this.overlayCache.delete(result.workspaceId);
      const active = this.workspaceManager.getActiveWorkspace();
      await this.placeRepository.loadAll(result.workspaceId);
      this.filterCoordinator.reset();
      this.activeHubCode = "WORLD";
      this.selectedPlaceId = null;
      this.editorMode = "closed";
      this.mapCoordinator.setSelectedPlaceId(null);

      if (active) {
        this.mapCoordinator.setVisualMode(active.defaultVisualMode);
        this.mapCoordinator.setColorScheme(active.colorScheme);
        this.syncDefaultLensWeightForWorkspace(active);
        if (active.themeType === "analytics" || active.metricFields.length > 0) {
          this.isAnalyticsOpen = true;
        }
      }

      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      if (active) {
        this.focusCameraForWorkspace(active);
      }
      this.publish();
      return result;
    } catch (error) {
      console.error("[WorldMapFacade] Dataset import failed:", error);
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public setDeckLens(mode: DeckLensMode): void {
    this.deckHoverTooltip = null;
    this.mapCoordinator.setDeckLens(mode);
    this.publish();
  }

  public updateDeckLensConfig(patch: Partial<DeckLensConfig>): void {
    const current = this.mapCoordinator.getDeckLensConfig();
    this.mapCoordinator.setDeckLensConfig({
      ...current,
      ...patch,
    });
    this.publish();
  }

  public async toggleOverlayWorkspace(workspaceId: string): Promise<void> {
    const nextIds = this.workspaceManager.toggleOverlayWorkspaceId(workspaceId);
    for (const id of nextIds) {
      if (!this.overlayCache.has(id)) {
        try {
          const places =
            await this.placeRepository.fetchWorkspacePlacesSnapshot(id);
          this.overlayCache.set(id, places);
        } catch (error) {
          const normalized = this.placeRepository.normalizeError(error);
          this.errorMessage = normalized.message;
          this.publish();
          return;
        }
      }
    }

    this.rebuildOverlayDatasetsFromCache();
    this.mapCoordinator.syncOverlayPlaces(this.overlayDatasets);
    await this.runEngineAnalyticsNow();
    this.publish();
  }

  public clearOverlayWorkspaces(): void {
    this.workspaceManager.clearOverlayWorkspaceIds();
    this.overlayDatasets = [];
    this.latestOverlayComparisons = [];
    this.mapCoordinator.syncOverlayPlaces([]);
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public async runSpatialQuery(
    groupByField?: string,
  ): Promise<AnalyticsSummary> {
    await this.runEngineAnalyticsNow(groupByField);
    this.publish();
    return this.snapshot.analytics;
  }

  public setVisualMode(mode: VisualMode): void {
    this.mapCoordinator.setVisualMode(mode);
    this.publish();
  }

  public setViewportSync(enabled: boolean): void {
    this.analyticsCoordinator.setViewportSync(enabled);
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setAnalyticsOpen(open: boolean): void {
    this.isAnalyticsOpen = open;
    this.publish();
  }

  public toggleAnalyticsOpen(): void {
    if (this.isAnalyticsOpen && this.rightDrawerTab === "analytics") {
      this.isAnalyticsOpen = false;
    } else {
      this.rightDrawerTab = "analytics";
      this.isAnalyticsOpen = true;
    }
    this.publish();
  }

  public setRightDrawerTab(tab: RightDrawerTab): void {
    this.rightDrawerTab = tab;
    this.isAnalyticsOpen = true;
    if (
      tab === "intel" &&
      !this.countryIntel.countryCode &&
      this.activeHubCode !== "WORLD"
    ) {
      void this.fetchCountryIntel(this.activeHubCode);
    }
    this.publish();
  }

  public toggleCountryIntelDrawer(): void {
    if (this.isAnalyticsOpen && this.rightDrawerTab === "intel") {
      this.isAnalyticsOpen = false;
      this.publish();
      return;
    }
    this.rightDrawerTab = "intel";
    this.isAnalyticsOpen = true;
    if (!this.countryIntel.countryCode && this.activeHubCode !== "WORLD") {
      void this.fetchCountryIntel(this.activeHubCode);
    }
    this.publish();
  }

  /**
   * Fetches Country Live Intel (representative local time + cached Google News RSS
   * headlines) for the specified ISO-2 country code.
   */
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
    const normalized = countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) {
      return;
    }

    const activeWorkspace = this.workspaceManager.getActiveWorkspace();
    const isSameCountry = this.countryIntel.countryCode === normalized;
    const resolvedTopic: CountryIntelTopic =
      topic ??
      (isSameCountry && activeWorkspace?.themeType === "analytics"
        ? this.countryIntel.topic
        : "general");
    const resolvedTimeWindow: CountryIntelTimeWindow =
      options.timeWindow ?? this.countryIntel.timeWindow ?? "7d";
    const locale = this.localeCoordinator.getLocale();
    const countryName = this.getCountryDisplayName(normalized);

    // Abort any in-flight RSS request so stale responses from a previous country never overwrite
    if (this.countryIntelAbortController) {
      this.countryIntelAbortController.abort();
    }
    const controller = new AbortController();
    this.countryIntelAbortController = controller;
    const seq = ++this.countryIntelSequence;

    if (options.openDrawer) {
      this.rightDrawerTab = "intel";
      this.isAnalyticsOpen = true;
    }

    const request = {
      countryCode: normalized,
      countryName,
      locale,
      topic: resolvedTopic,
      timeWindow: resolvedTimeWindow,
      placeName: options.placeName ?? null,
      preferPlaceNews: options.preferPlaceNews ?? Boolean(options.placeName),
      forceRefresh: options.forceRefresh ?? false,
      signal: controller.signal,
    };

    this.countryIntel = this.countryIntelCoordinator.createLoadingState(request);
    this.publish();

    const result = await this.countryIntelCoordinator.fetchCountryIntel(request);
    if (seq !== this.countryIntelSequence || controller.signal.aborted) {
      return;
    }
    if (this.countryIntelAbortController === controller) {
      this.countryIntelAbortController = null;
    }

    this.countryIntel = result;
    this.publish();
  }

  /**
   * Switches between landmark-focused news and national headlines for the
   * currently active country without losing the active landmark context.
   */
  public async setCountryIntelScope(
    scope: CountryIntelNewsScope,
  ): Promise<void> {
    if (!this.countryIntel.countryCode) {
      return;
    }
    await this.fetchCountryIntel(
      this.countryIntel.countryCode,
      this.countryIntel.topic,
      {
        timeWindow: this.countryIntel.timeWindow,
        placeName: this.countryIntel.requestedPlaceName,
        preferPlaceNews: scope === "place",
      },
    );
  }

  /**
   * Resolves a location's canonical ISO-2 country code (ISO code -> address text
   * with 臺灣/台灣/Taiwan normalization -> coordinate box fallback) and syncs
   * Country Live Intel using the Place-First -> Country Fallback pipeline.
   */
  private syncCountryIntelForLocation(params: {
    readonly countryCode?: string | null;
    readonly address?: string | null;
    readonly countryName?: string | null;
    readonly coordinates?: Coordinates | null;
    readonly placeName?: string | null;
  }): void {
    const resolvedCode =
      this.countryIntelCoordinator.resolveLocationCountryCode({
        countryCode: params.countryCode,
        address: params.address,
        countryName: params.countryName,
        coordinates: params.coordinates,
      });
    if (!resolvedCode) {
      return;
    }
    void this.fetchCountryIntel(resolvedCode, undefined, {
      placeName: params.placeName ?? null,
      preferPlaceNews: Boolean(params.placeName),
    });
  }

  public async setCountryIntelTopic(topic: CountryIntelTopic): Promise<void> {
    if (!this.countryIntel.countryCode) {
      this.countryIntel = {
        ...this.countryIntel,
        topic,
      };
      this.publish();
      return;
    }
    await this.fetchCountryIntel(this.countryIntel.countryCode, topic, {
      timeWindow: this.countryIntel.timeWindow,
      placeName: this.countryIntel.requestedPlaceName,
      preferPlaceNews: this.countryIntel.newsScope === "place",
    });
  }

  public async setCountryIntelTimeWindow(
    timeWindow: CountryIntelTimeWindow,
  ): Promise<void> {
    if (!this.countryIntel.countryCode) {
      this.countryIntel = {
        ...this.countryIntel,
        timeWindow,
      };
      this.publish();
      return;
    }
    await this.fetchCountryIntel(
      this.countryIntel.countryCode,
      this.countryIntel.topic,
      {
        timeWindow,
        placeName: this.countryIntel.requestedPlaceName,
        preferPlaceNews: this.countryIntel.newsScope === "place",
      },
    );
  }

  public refreshCountryLocalTime(): void {
    if (!this.countryIntel.countryCode) {
      return;
    }
    const { timeZone, localTimeText } =
      this.countryIntelCoordinator.formatLocalTime(
        this.countryIntel.countryCode,
        this.localeCoordinator.getLocale(),
      );
    if (
      timeZone !== this.countryIntel.timeZone ||
      localTimeText !== this.countryIntel.localTimeText
    ) {
      this.countryIntel = {
        ...this.countryIntel,
        timeZone,
        localTimeText,
      };
      this.publish();
    }
  }

  public async openExternalUrl(url: string): Promise<void> {
    try {
      await this.countryIntelCoordinator.openExternalUrl(url);
    } catch (error) {
      console.error("[WorldMapFacade] Failed to open external URL:", error);
      this.errorMessage =
        error instanceof Error ? error.message : "Unable to open external link.";
      this.publish();
    }
  }

  // ---- Stage 7A: Global Geocoding (Cmd+K), Camera Bookmarks & Clean PNG Capture ----

  public async searchGlobalPlaces(
    query: string,
    options: {
      readonly debounced?: boolean;
      readonly limit?: number;
      readonly biasCenter?: Coordinates;
    } = {},
  ): Promise<readonly GeocodingResult[]> {
    const locale = this.localeCoordinator.getLocale();
    const limit = options.limit ?? 6;
    const biasCenter = options.biasCenter ?? this.resolveSearchLocationBias(locale);
    if (options.debounced) {
      return this.geocodingCoordinator.searchPlacesDebounced(
        query,
        locale,
        limit,
        { biasCenter },
      );
    }
    return this.geocodingCoordinator.searchPlaces(query, locale, limit, {
      biasCenter,
    });
  }

  private resolveSearchLocationBias(locale: LocaleCode): Coordinates | undefined {
    if (this.userGpsLocation) {
      return this.userGpsLocation;
    }
    const camera = this.mapCoordinator.getLiveCameraState();
    if (Number.isFinite(camera.zoom) && camera.zoom >= 4.5) {
      return [camera.lng, camera.lat];
    }
    // Gentle Taiwan center bias in Traditional Chinese locale when zoomed out to globe view
    if (locale === "zh-TW") {
      return [121.5645, 25.0339];
    }
    return undefined;
  }

  public flyToGeocodingResult(result: GeocodingResult): void {
    this.inspectGeocodingResult(result);
  }

  /**
   * Drops a glowing ephemeral inspection pin on the selected search result,
   * executes Adaptive FlyTo based on feature scale (POI/district/city/country),
   * opens the unified Location Preview Card, and loads local weather + best-effort
   * Wikipedia summary.
   */
  public inspectGeocodingResult(result: GeocodingResult): void {
    this.clearErrors();
    this.closeMapContextMenu();
    this.setPickCoordinateModeInternal(false);
    this.selectedPlaceId = null;
    this.lastRandomPickedPlaceId = null;
    this.selectedTrack = null;
    this.editorMode = "closed";
    this.mapCoordinator.setSelectedPlaceId(null);

    const locale = this.localeCoordinator.getLocale();
    const initial = this.locationInspectCoordinator.createFromSearchResult(
      result,
      this.userGpsLocation,
    );
    const eligibleForWiki =
      this.locationInspectCoordinator.isTitleEligibleForWikipedia(initial);
    this.inspectedLocation = {
      ...initial,
      isLoadingWiki: eligibleForWiki,
    };

    this.recordPreviousCameraBeforeJump();
    const seq = ++this.inspectionSequence;
    this.mapCoordinator.setInspectionPin?.({
      coordinates: initial.coordinates,
      label: initial.title,
    });
    this.mapCoordinator.flyToSearchResult?.(result);

    void this.fetchWeatherForCoordinates(initial.coordinates, {
      targetLabel: initial.title,
      openFloating: false,
    });

    this.syncCountryIntelForLocation({
      countryCode: result.countryCode,
      address: result.address ?? result.subtitle,
      coordinates: initial.coordinates,
      placeName: initial.title,
    });

    if (eligibleForWiki) {
      void this.resolveInspectionWikipedia(seq, initial.title, locale);
    }

    this.publish();
  }

  /**
   * Handles Tap-to-Inspect on any arbitrary building, restaurant, or street:
   * drops an ephemeral pin immediately, smoothly focuses camera to street scale,
   * merges MapLibre vector feature hints with reverse-geocoded house address,
   * and fetches local weather + best-effort Wikipedia summary.
   */
  public inspectMapLocation(
    coordinates: Coordinates,
    renderedFeatures: readonly MapRenderedFeatureHint[] = [],
  ): void {
    if (
      this.isPickCoordinateMode ||
      this.spatialToolCoordinator.isActive() ||
      this.storyModeCoordinator.getState().isActive
    ) {
      return;
    }

    this.clearErrors();
    this.closeMapContextMenu();
    this.selectedPlaceId = null;
    this.lastRandomPickedPlaceId = null;
    this.selectedTrack = null;
    this.editorMode = "closed";
    this.mapCoordinator.setSelectedPlaceId(null);

    const locale = this.localeCoordinator.getLocale();
    const initial = this.locationInspectCoordinator.createInitialFromMapTap(
      coordinates,
      renderedFeatures,
      locale,
      this.userGpsLocation,
    );
    this.inspectedLocation = initial;

    this.recordPreviousCameraBeforeJump();
    const seq = ++this.inspectionSequence;
    this.mapCoordinator.setInspectionPin?.({
      coordinates: initial.coordinates,
      label: initial.title,
    });
    this.mapCoordinator.focusMapTapLocation?.(initial.coordinates);

    void this.fetchWeatherForCoordinates(initial.coordinates, {
      targetLabel: initial.title,
      openFloating: false,
    });

    // Immediately sync Country Intel from coordinates so stale prior-country intel (e.g. BR) never lingers
    this.syncCountryIntelForLocation({
      coordinates: initial.coordinates,
      placeName: initial.matchedFeatureHint
        ? initial.title
        : null,
    });

    this.publish();

    void this.geocodingCoordinator
      .reverseGeocode(coordinates[0], coordinates[1], locale)
      .then((prefill) => {
        if (seq !== this.inspectionSequence || !this.inspectedLocation) {
          return;
        }
        const merged =
          this.locationInspectCoordinator.mergeReverseGeocodingResult(
            this.inspectedLocation,
            prefill,
            locale,
          );
        const eligibleForWiki =
          this.locationInspectCoordinator.isTitleEligibleForWikipedia(merged);
        this.inspectedLocation = {
          ...merged,
          isLoadingWiki: eligibleForWiki,
        };
        this.mapCoordinator.setInspectionPin?.({
          coordinates: merged.coordinates,
          label: merged.title,
        });
        this.syncCountryIntelForLocation({
          countryCode: prefill?.countryCode ?? merged.countryCode,
          address: prefill?.address ?? merged.address,
          coordinates: merged.coordinates,
          placeName: merged.title,
        });
        this.publish();

        if (eligibleForWiki) {
          void this.resolveInspectionWikipedia(seq, merged.title, locale);
        }
      })
      .catch(() => {
        if (seq !== this.inspectionSequence || !this.inspectedLocation) {
          return;
        }
        this.inspectedLocation = {
          ...this.inspectedLocation,
          isResolvingDetails: false,
          isLoadingWiki: false,
        };
        this.publish();
      });
  }

  private async resolveInspectionWikipedia(
    seq: number,
    title: string,
    locale: LocaleCode,
  ): Promise<void> {
    const summary =
      await this.locationInspectCoordinator.fetchWikipediaSummary(title, locale);
    if (seq !== this.inspectionSequence || !this.inspectedLocation) {
      return;
    }
    this.inspectedLocation = {
      ...this.inspectedLocation,
      isLoadingWiki: false,
      wikipedia: summary,
    };
    this.publish();
  }

  public clearInspectedLocation(): void {
    if (!this.inspectedLocation) {
      return;
    }
    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.publish();
  }

  // ---- Nearby Discovery & Inspiration Radar (Overpass API) ----

  public setNearbyPanelOpen(open: boolean): void {
    this.nearbyDiscoveryCoordinator.setOpen(open);
    if (open) {
      this.closeMapContextMenu();
      this.selectedPlaceId = null;
      this.editorMode = "closed";
      this.mapCoordinator.setSelectedPlaceId(null);
      if (this.inspectedLocation) {
        this.inspectionSequence += 1;
        this.inspectedLocation = null;
        this.mapCoordinator.setInspectionPin?.(null);
      }
      // Show radar anchor circle immediately on map in idle state without auto-querying Overpass
      if (!this.nearbyDiscoveryCoordinator.getState().anchor) {
        const coords = this.userGpsLocation ?? this.getCurrentMapCenter();
        const label = this.userGpsLocation
          ? this.t("nearby.useGpsAnchor")
          : this.t("nearby.useMapCenterAnchor");
        this.nearbyDiscoveryCoordinator.setAnchor({
          coordinates: coords,
          label,
          source: this.userGpsLocation ? "gps" : "map_center",
        });
      }
    } else {
      this.nearbyDiscoveryCoordinator.abortInFlight();
    }
    this.syncNearbyOverlayToMap();
    this.publish();
  }

  public toggleNearbyPanel(): void {
    const currentlyOpen = this.nearbyDiscoveryCoordinator.getState().isOpen;
    this.setNearbyPanelOpen(!currentlyOpen);
  }

  /**
   * Locks the currently inspected landmark/building as the Nearby Radar anchor
   * and switches to the Nearby Discovery panel in idle state (zero automatic
   * Overpass requests until the user explicitly chooses a category).
   */
  public exploreNearbyFromInspectedLocation(): void {
    const target = this.inspectedLocation;
    if (!target) {
      return;
    }
    const anchor: NearbyAnchor = {
      coordinates: [...target.coordinates],
      label: target.title,
      source: "search",
    };
    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.selectedPlaceId = null;
    this.editorMode = "closed";
    this.mapCoordinator.setSelectedPlaceId(null);

    this.nearbyDiscoveryCoordinator.setOpen(true);
    this.nearbyDiscoveryCoordinator.setAnchor(anchor);
    const state = this.nearbyDiscoveryCoordinator.getState();
    this.mapCoordinator.focusNearbyRadar?.(
      anchor.coordinates,
      state.radiusMeters,
    );
    this.syncNearbyOverlayToMap();
    this.publish();
  }

  public async setNearbyAnchor(
    anchor: NearbyAnchor,
    options: { readonly autoSearch?: boolean } = {},
  ): Promise<void> {
    if (anchor.source === "gps") {
      this.userGpsLocation = anchor.coordinates;
    }
    this.nearbyDiscoveryCoordinator.setOpen(true);
    this.nearbyDiscoveryCoordinator.setAnchor(anchor);
    const state = this.nearbyDiscoveryCoordinator.getState();
    this.mapCoordinator.focusNearbyRadar?.(anchor.coordinates, state.radiusMeters);
    this.syncNearbyOverlayToMap();
    this.publish();

    // Idle-first default: never auto-fire Overpass unless explicitly requested
    if (options.autoSearch === true && state.intent !== null) {
      await this.searchNearbyPlaces();
    }
  }

  public async setNearbyIntent(
    intent: NearbyIntentCategory,
    options: { readonly debounce?: boolean } = {},
  ): Promise<void> {
    // Auto-anchor to GPS or current map center if user tapped a category pill directly
    if (!this.nearbyDiscoveryCoordinator.getState().anchor) {
      const coords = this.userGpsLocation ?? this.getCurrentMapCenter();
      const label = this.userGpsLocation
        ? this.t("nearby.useGpsAnchor")
        : this.t("nearby.useMapCenterAnchor");
      this.nearbyDiscoveryCoordinator.setAnchor({
        coordinates: coords,
        label,
        source: this.userGpsLocation ? "gps" : "map_center",
      });
      const nextState = this.nearbyDiscoveryCoordinator.getState();
      this.mapCoordinator.focusNearbyRadar?.(coords, nextState.radiusMeters);
    }

    this.nearbyDiscoveryCoordinator.setIntent(intent);
    this.syncNearbyOverlayToMap();
    this.publish();
    await this.searchNearbyPlaces({
      debounce: options.debounce !== false,
    });
  }

  public async setNearbyRadius(radiusMeters: NearbyRadiusMeters): Promise<void> {
    this.nearbyDiscoveryCoordinator.setRadius(radiusMeters);
    const state = this.nearbyDiscoveryCoordinator.getState();
    if (state.anchor) {
      this.mapCoordinator.focusNearbyRadar?.(
        state.anchor.coordinates,
        radiusMeters,
      );
    }
    this.syncNearbyOverlayToMap();
    this.publish();
    // Only re-query Overpass if user already selected a category
    if (state.anchor && state.intent !== null && state.hasSearched) {
      await this.searchNearbyPlaces({ debounce: true });
    }
  }

  public async searchNearbyPlaces(
    options: {
      readonly forceRefresh?: boolean;
      readonly debounce?: boolean;
    } = {},
  ): Promise<void> {
    const state = this.nearbyDiscoveryCoordinator.getState();
    if (!state.anchor || !state.intent) {
      return;
    }
    const locale = this.localeCoordinator.getLocale();
    await this.nearbyDiscoveryCoordinator.executeSearch(locale, {
      forceRefresh: options.forceRefresh,
      debounce: options.debounce,
      onLoadingStart: () => {
        this.publish();
      },
    });
    this.syncNearbyOverlayToMap();
    this.publish();
  }

  public selectNearbyPoi(poiId: string): NearbyPoiItem | null {
    const found = this.nearbyDiscoveryCoordinator.selectPoi(poiId);
    if (!found) {
      return null;
    }
    this.syncNearbyOverlayToMap();
    const locale = this.localeCoordinator.getLocale();
    const asGeocoding = this.nearbyDiscoveryCoordinator.toGeocodingResult(
      found,
      locale,
    );
    this.inspectGeocodingResult(asGeocoding);
    return found;
  }

  /**
   * Anti-repeat random pick directly from active nearby discovery results,
   * allowing spontaneous inspiration even when the user's personal pocket list is empty.
   */
  public pickRandomNearbyPoi(): NearbyPoiItem | null {
    const picked = this.nearbyDiscoveryCoordinator.pickRandomNearby();
    if (!picked) {
      return null;
    }
    this.syncNearbyOverlayToMap();
    const locale = this.localeCoordinator.getLocale();
    const asGeocoding = this.nearbyDiscoveryCoordinator.toGeocodingResult(
      picked,
      locale,
    );
    this.inspectGeocodingResult(asGeocoding);
    return picked;
  }

  public clearNearbyDiscovery(): void {
    this.nearbyDiscoveryCoordinator.clear();
    this.syncNearbyOverlayToMap();
    this.publish();
  }

  private syncNearbyOverlayToMap(): void {
    this.mapCoordinator.syncNearbyOverlay?.(
      this.nearbyDiscoveryCoordinator.getOverlayRenderData(),
    );
  }

  /**
   * 1-tap conversion from the ephemeral Inspection Pin into a persisted place
   * inside the active workspace. Blocked with ReadOnlyModeError in viewer mode.
   */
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
    const target = this.inspectedLocation;
    if (!target) {
      throw new Error("No inspected location is currently active.");
    }

    const title = (input.title?.trim() || target.title).trim();
    const noteBody = (input.markdownNote ?? "").trim();
    const addressLine = target.address ? target.address : "";
    const combinedNote =
      noteBody ||
      (addressLine && addressLine !== title ? addressLine : "");

    const cleanCompanions = Array.from(
      new Set(
        (input.companions ?? [])
          .map((c) => c.trim())
          .filter((c) => c.length > 0),
      ),
    );
    const cleanOccasion = input.occasion?.trim() || undefined;
    const resolvedVisitedDate =
      input.visitedDate?.trim() ||
      (input.status === "visited"
        ? this.filterCoordinator.getLocalIsoDate(0)
        : undefined);

    let attachedImages: string[] = [];
    if (input.photoFiles && input.photoFiles.length > 0) {
      const drafts = await this.photoIngestCoordinator.ingestPhotos(
        input.photoFiles,
      );
      attachedImages = drafts.map((d) => d.thumbnailRef);
    }

    const initialVisitLogs: VisitLogEntry[] =
      input.status === "visited" &&
      resolvedVisitedDate &&
      (cleanCompanions.length > 0 ||
        Boolean(cleanOccasion) ||
        noteBody.length > 0 ||
        input.rating !== undefined)
        ? [
            {
              id: `visit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              date: resolvedVisitedDate,
              companions: cleanCompanions,
              ...(cleanOccasion ? { occasion: cleanOccasion } : {}),
              ...(input.rating !== undefined ? { rating: input.rating } : {}),
              note: noteBody,
            },
          ]
        : [];

    const mergedTags = Array.from(
      new Set([
        ...(input.tags ?? []),
        ...(cleanOccasion ? [cleanOccasion] : []),
      ]),
    );

    const created = await this.createPlace({
      title,
      countryCode: target.countryCode || "TW",
      city: target.city || title,
      ...(target.stateOrRegion ? { stateOrRegion: target.stateOrRegion } : {}),
      status: input.status,
      category: input.category ?? target.suggestedCategory,
      coordinates: target.coordinates,
      tags: mergedTags,
      companions: cleanCompanions,
      visitLogs: initialVisitLogs,
      ...(input.rating !== undefined ? { rating: input.rating } : {}),
      ...(resolvedVisitedDate ? { visitedDate: resolvedVisitedDate } : {}),
      markdownNote: combinedNote,
      images: attachedImages,
      attributes: addressLine ? { address: addressLine } : {},
      metrics: {},
    });

    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.publish();
    return created;
  }

  /**
   * Opens an already-saved place directly from the inspected location card,
   * clearing the temporary inspection pin so the user views or appends memories.
   */
  public openMatchedSavedPlace(placeId: string): void {
    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.selectPlace(placeId);
  }

  /**
   * Appends a structured visit journal entry (date, companions, occasion, rating,
   * note, and optional local compressed photos) to an existing saved place.
   */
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
    const existing = this.placeRepository.getById(placeId);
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
      const drafts = await this.photoIngestCoordinator.ingestPhotos(photoFiles);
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

  /**
   * Removes a single visit log entry from an existing saved place.
   */
  public async removeVisitLog(
    placeId: string,
    logId: string,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("removeVisitLog");
    const existing = this.placeRepository.getById(placeId);
    if (!existing) {
      throw new Error(`Place "${placeId}" was not found.`);
    }

    const nextLogs = (existing.properties.visitLogs ?? []).filter(
      (log) => log.id !== logId,
    );
    const latestRemainingDate = [...nextLogs]
      .sort((a, b) => b.date.localeCompare(a.date))[0]?.date;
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

  /**
   * Detaches a single local memory photo reference from an existing saved place.
   */
  public async removePhotoFromPlace(
    placeId: string,
    mediaRef: string,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("removePhotoFromPlace");
    const existing = this.placeRepository.getById(placeId);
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

  /**
   * Opens the full PlaceEditorDrawer prefilled with the currently inspected
   * location's coordinates, title, city, and address.
   */
  public openFullEditorFromInspectedLocation(): void {
    this.assertStudioMode("openFullEditorFromInspectedLocation");
    const target = this.inspectedLocation;
    if (!target) {
      return;
    }
    this.clearErrors();
    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.selectedPlaceId = null;
    this.mapCoordinator.setSelectedPlaceId(null);
    this.editorMode = "create";
    this.draftCoordinates = [...target.coordinates];
    this.draftLocationPrefill = {
      title: target.title,
      address: target.address,
      countryCode: target.countryCode,
      city: target.city,
      stateOrRegion: target.stateOrRegion,
      lng: target.coordinates[0],
      lat: target.coordinates[1],
    };
    this.isReverseGeocoding = false;
    this.setPickCoordinateModeInternal(false);
    this.publish();
  }

  public openCreateDraftFromGeocodingResult(result: GeocodingResult): void {
    this.assertStudioMode("openCreateDraftFromGeocodingResult");
    this.clearErrors();
    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.selectedPlaceId = null;
    this.mapCoordinator.setSelectedPlaceId(null);
    this.editorMode = "create";
    this.draftCoordinates = [result.lng, result.lat];
    this.draftLocationPrefill = {
      title: result.title,
      address: result.address,
      countryCode: result.countryCode,
      city: result.city,
      stateOrRegion: result.stateOrRegion,
      lng: result.lng,
      lat: result.lat,
    };
    this.isReverseGeocoding = false;
    this.setPickCoordinateModeInternal(false);
    this.mapCoordinator.flyToSearchResult(result);
    this.publish();
  }

  public async createCameraBookmark(name: string): Promise<CameraBookmark> {
    this.assertStudioMode("createCameraBookmark");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const camera = this.mapCoordinator.getLiveCameraState();
      const created = await this.bookmarkCoordinator.createBookmark({
        name: name.trim(),
        lng: camera.lng,
        lat: camera.lat,
        zoom: camera.zoom,
        pitch: camera.pitch,
        bearing: camera.bearing,
        projection: camera.projection,
        activeLens: this.mapCoordinator.getDeckLens(),
        workspaceId: this.workspaceManager.getActiveWorkspaceId(),
      });
      this.publish();
      return created;
    } catch (error) {
      console.error("[WorldMapFacade] Failed to create camera bookmark:", error);
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public async renameCameraBookmark(
    id: string,
    name: string,
  ): Promise<CameraBookmark> {
    this.assertStudioMode("renameCameraBookmark");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const updated = await this.bookmarkCoordinator.renameBookmark(id, name);
      this.publish();
      return updated;
    } catch (error) {
      console.error("[WorldMapFacade] Failed to rename camera bookmark:", error);
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public async deleteCameraBookmark(id: string): Promise<string> {
    this.assertStudioMode("deleteCameraBookmark");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const deletedId = await this.bookmarkCoordinator.deleteBookmark(id);
      this.publish();
      return deletedId;
    } catch (error) {
      console.error("[WorldMapFacade] Failed to delete camera bookmark:", error);
      const normalized = this.workspaceManager.normalizeError(error);
      this.errorMessage = normalized.message;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public async applyCameraBookmark(id: string): Promise<void> {
    const bookmark = this.bookmarkCoordinator.getById(id);
    if (!bookmark) {
      return;
    }

    const activeWorkspaceId = this.workspaceManager.getActiveWorkspaceId();
    const hasTargetWorkspace = this.workspaceManager
      .getWorkspaces()
      .some((w) => w.id === bookmark.workspaceId);

    if (hasTargetWorkspace && bookmark.workspaceId !== activeWorkspaceId) {
      await this.switchWorkspace(bookmark.workspaceId);
    }

    this.mapCoordinator.setProjection(bookmark.projection);
    this.mapCoordinator.setDeckLens(bookmark.activeLens);
    this.mapCoordinator.flyTo({
      center: [bookmark.lng, bookmark.lat],
      zoom: bookmark.zoom,
      pitch: bookmark.pitch,
      bearing: bookmark.bearing,
      durationMs: 1200,
    });
    this.publish();
  }

  public async exportCleanMapPng(
    options: CleanMapPngOptions = {},
  ): Promise<string | null> {
    this.isExportingPng = true;
    this.lastPngExportMessage = null;
    this.clearErrors();
    this.publish();

    try {
      const activeWorkspace = this.workspaceManager.getActiveWorkspace();
      const locale = this.localeCoordinator.getLocale();
      const workspaceTitle =
        activeWorkspace?.name[locale] ?? this.t("app.title");

      const captured = await this.mapCoordinator.captureCleanPng({
        includeWatermark: options.includeWatermark ?? true,
        workspaceTitle,
        colorScheme: activeWorkspace?.colorScheme,
        basemapMode: this.basemapStyleCoordinator.getBasemapMode(),
        attributionText: this.composeCombinedAttribution(),
        forceAttribution:
          this.basemapStyleCoordinator.isSatelliteActive() ||
          this.osintFeedCoordinator.getActiveAttributions().length > 0 ||
          Boolean(this.waybackCoordinator.getAttributionText()) ||
          Boolean(this.weatherCoordinator.getAttributionText()),
      });

      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      const slug = activeWorkspace?.id ?? "world_map";
      const fileName = options.fileName ?? `orbis_${slug}_${stamp}.png`;
      const savedPath = await this.snapshotExportCoordinator.savePngSnapshot(
        fileName,
        captured.pngBytes,
      );

      if (savedPath) {
        this.lastPngExportMessage = this.t("capture.successToast", {
          path: savedPath,
        });
      }
      this.publish();
      return savedPath;
    } catch (error) {
      console.error("[WorldMapFacade] Clean PNG snapshot export failed:", error);
      this.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to capture clean PNG map snapshot.";
      this.publish();
      return null;
    } finally {
      this.isExportingPng = false;
      this.publish();
    }
  }

  public clearPngExportMessage(): void {
    this.lastPngExportMessage = null;
    this.publish();
  }

  // ---- Stage 8A: Basemap Modes, 3D Buildings & Sky-Eye Context Menu ----

  public setBasemapMode(mode: BasemapMode): void {
    const nextMode = this.basemapStyleCoordinator.setBasemapMode(mode);
    this.mapCoordinator.setBasemapMode(nextMode);
    if (nextMode === "dark" && this.waybackCoordinator.getState().enabled) {
      void this.waybackCoordinator.setEnabled(false);
      this.syncWaybackToMap();
    }
    this.publish();
  }

  public setBuildings3DEnabled(enabled: boolean): void {
    const nextEnabled =
      this.basemapStyleCoordinator.setBuildings3DEnabled(enabled);
    this.mapCoordinator.setBuildings3DEnabled(nextEnabled);
    this.publish();
  }

  public toggleBuildings3D(): void {
    this.setBuildings3DEnabled(
      !this.basemapStyleCoordinator.isBuildings3DEnabled(),
    );
  }

  public setNativePoisEnabled(enabled: boolean): void {
    const nextEnabled =
      this.basemapStyleCoordinator.setNativePoisEnabled(enabled);
    this.mapCoordinator.setNativePoisEnabled?.(nextEnabled);
    this.publish();
  }

  public toggleNativePois(): void {
    this.setNativePoisEnabled(
      !this.basemapStyleCoordinator.isNativePoisEnabled(),
    );
  }

  public flyToBuildings3DPreview(): void {
    if (!this.basemapStyleCoordinator.isBuildings3DEnabled()) {
      this.basemapStyleCoordinator.setBuildings3DEnabled(true);
      this.mapCoordinator.setBuildings3DEnabled(true);
    }
    this.mapCoordinator.flyToBuildings3DPreview();
    this.publish();
  }

  public setCameraPitch(pitch: number): void {
    this.mapCoordinator.setPitch(pitch);
    this.currentPitch = Math.max(0, Math.min(85, Math.round(pitch)));
    this.publish();
  }

  public resetCameraNorth(): void {
    this.mapCoordinator.resetNorth();
    this.currentBearing = 0;
    this.publish();
  }

  /**
   * Two-stage Smart View Reset:
   * - Stage 1: Fits all places in the active workspace (`bearing: 0, pitch: 0`),
   *   or flies to the north-up Taiwan overview (`[120.96, 23.75], zoom: 6.8`)
   *   when the workspace is empty.
   * - Stage 2: When already near the overview (or pressed again shortly after),
   *   smoothly zooms out to the full north-up 3D Globe (`zoom: 1.5`).
   * Also clears ephemeral inspection pins and collapses the mobile bottom sheet
   * to peek height so the overview is unobstructed.
   */
  public smartResetView(): SmartViewResetResult {
    this.clearErrors();
    this.closeMapContextMenu();
    this.setPickCoordinateModeInternal(false);
    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.selectedPlaceId = null;
    this.lastRandomPickedPlaceId = null;
    this.selectedTrack = null;
    this.editorMode = "closed";
    this.mapCoordinator.setSelectedPlaceId?.(null);
    this.nearbyDiscoveryCoordinator.setOpen(false);
    this.mobileSheetCollapseToken += 1;

    const places = this.placeRepository.getAllPlaces();
    const result = this.mapCoordinator.smartResetView(places, {
      userGpsLocation: this.userGpsLocation,
    });
    this.previousCameraState =
      this.mapCoordinator.getPreviousCameraState?.() ?? null;
    if (this.previousCameraState) {
      this.armPreviousCameraDismissTimer();
    }
    this.currentBearing = 0;
    this.currentPitch = 0;
    this.publish();
    return result;
  }

  /**
   * Smoothly flies back to the pre-jump camera snapshot captured before the
   * latest map tap, search selection, random pick, or Smart View Reset.
   */
  public restorePreviousCamera(): boolean {
    this.clearPreviousCameraDismissTimer();
    const restored = this.mapCoordinator.restorePreviousCameraState?.() ?? null;
    this.previousCameraState = null;
    if (restored) {
      this.currentBearing = Math.round(restored.bearing);
      this.currentPitch = Math.round(restored.pitch);
    }
    this.publish();
    return restored !== null;
  }

  /**
   * Dismisses the "Back to previous view" pill without moving the camera.
   */
  public dismissPreviousCameraUndo(): void {
    this.clearPreviousCameraDismissTimer();
    this.mapCoordinator.clearPreviousCameraState?.();
    if (this.previousCameraState !== null) {
      this.previousCameraState = null;
      this.publish();
    }
  }

  private recordPreviousCameraBeforeJump(): void {
    const captured = this.mapCoordinator.capturePreviousCameraState?.() ?? null;
    if (!captured) {
      return;
    }
    this.previousCameraState = captured;
    this.armPreviousCameraDismissTimer();
  }

  private armPreviousCameraDismissTimer(): void {
    this.clearPreviousCameraDismissTimer();
    this.previousCameraDismissTimer = setTimeout(() => {
      this.previousCameraDismissTimer = null;
      this.mapCoordinator.clearPreviousCameraState?.();
      if (this.previousCameraState !== null) {
        this.previousCameraState = null;
        this.publish();
      }
    }, 12_000);
  }

  private clearPreviousCameraDismissTimer(): void {
    if (this.previousCameraDismissTimer !== null) {
      clearTimeout(this.previousCameraDismissTimer);
      this.previousCameraDismissTimer = null;
    }
  }

  public zoomInCamera(): void {
    this.mapCoordinator.zoomIn();
  }

  public zoomOutCamera(): void {
    this.mapCoordinator.zoomOut();
  }

  public openMapContextMenu(
    coordinates: Coordinates,
    screenX: number,
    screenY: number,
  ): void {
    try {
      const portals =
        this.basemapStyleCoordinator.buildExternalPortals(coordinates);
      this.contextMenu = {
        coordinates,
        screenX,
        screenY,
        portals,
      };
      this.publish();
    } catch (error) {
      console.warn(
        "[WorldMapFacade] Ignored context menu for invalid coordinates:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  public closeMapContextMenu(): void {
    if (!this.contextMenu) {
      return;
    }
    this.contextMenu = null;
    this.publish();
  }

  public async openExternalPortal(
    kind: ExternalPortalKind,
    coordinates?: Coordinates,
    placeName?: string,
  ): Promise<void> {
    const targetCoords = coordinates ?? this.contextMenu?.coordinates;
    if (!targetCoords) {
      return;
    }
    const url = this.basemapStyleCoordinator.buildExternalPortalUrl(
      kind,
      targetCoords,
      placeName,
    );
    this.contextMenu = null;
    this.publish();
    await this.openExternalUrl(url);
  }

  /**
   * Opens zero-fee official turn-by-turn navigation or landmark reviews
   * (Google Maps or Apple Maps) in the system browser / native Maps app.
   * Works in studio, pwa, and viewer modes.
   */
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
    const url = this.basemapStyleCoordinator.buildExternalPortalUrl(
      kind,
      coordinates,
      placeName,
    );
    await this.openExternalUrl(url);
  }

  public flyToCoordinates(coordinates: Coordinates, zoom = 16): void {
    this.mapCoordinator.flyTo({
      center: coordinates,
      zoom,
      pitch: 32,
      durationMs: 850,
    });
  }

  public openCreateDraftFromContextMenu(): void {
    this.assertStudioMode("openCreateDraftFromContextMenu");
    if (!this.contextMenu) {
      return;
    }
    const coords = this.contextMenu.coordinates;
    this.contextMenu = null;
    this.handleCoordinatePicked(coords);
  }

  // ---- Stage 8B: Live OSINT Overlays ----

  public async toggleOsintLayer(
    layerId: OsintLayerId,
    enabled: boolean,
  ): Promise<void> {
    await this.osintFeedCoordinator.toggleLayer(layerId, enabled);
    this.mapCoordinator.syncOsintOverlay(
      this.osintFeedCoordinator.getRenderData(),
    );
    this.publish();
  }

  public async setEarthquakeFeed(feed: EarthquakeFeedId): Promise<void> {
    await this.osintFeedCoordinator.setEarthquakeFeed(feed);
    this.mapCoordinator.syncOsintOverlay(
      this.osintFeedCoordinator.getRenderData(),
    );
    this.publish();
  }

  public setLiveFlightsPaused(paused: boolean): void {
    this.osintFeedCoordinator.setFlightsPaused(paused);
    this.publish();
  }

  public async refreshLiveFlights(): Promise<void> {
    await this.osintFeedCoordinator.refreshFlights();
    this.mapCoordinator.syncOsintOverlay(
      this.osintFeedCoordinator.getRenderData(),
    );
    this.publish();
  }

  public selectOsintFeature(feature: OsintSelectedFeature | null): void {
    this.osintFeedCoordinator.selectFeature(feature);
    this.publish();
  }

  public async openLocalNewsForCoordinates(
    coordinates: Coordinates,
  ): Promise<void> {
    const [lng, lat] = coordinates;
    try {
      const prefill = await this.geocodingCoordinator.reverseGeocode(
        lng,
        lat,
        this.localeCoordinator.getLocale(),
      );
      if (prefill?.countryCode) {
        await this.fetchCountryIntel(prefill.countryCode, undefined, {
          openDrawer: true,
        });
        return;
      }
    } catch {
      // Fallback gracefully if geocoding is unreachable offline.
    }
    this.setRightDrawerTab("intel");
  }

  // ---- Stage 9: Esri Wayback Time Machine, Open-Meteo Live Weather & World Clocks ----

  public async setWaybackEnabled(enabled: boolean): Promise<void> {
    if (enabled && this.basemapStyleCoordinator.getBasemapMode() === "dark") {
      const nextMode = this.basemapStyleCoordinator.setBasemapMode("hybrid");
      this.mapCoordinator.setBasemapMode(nextMode);
    }
    this.publish();
    await this.waybackCoordinator.setEnabled(enabled);
    this.syncWaybackToMap();
    this.publish();
  }

  public async toggleWayback(): Promise<void> {
    await this.setWaybackEnabled(!this.waybackCoordinator.getState().enabled);
  }

  public selectWaybackRelease(releaseNum: number): void {
    this.waybackCoordinator.selectRelease(releaseNum);
    this.syncWaybackToMap();
    this.publish();
  }

  public setWaybackListMode(mode: WaybackListMode): void {
    this.waybackCoordinator.setListMode(mode);
    this.syncWaybackToMap();
    this.publish();
  }

  public setWaybackOpacityPct(opacityPct: number): void {
    this.waybackCoordinator.setOpacityPct(opacityPct);
    this.syncWaybackToMap();
    this.publish();
  }

  public setWaybackPeekLatest(peeking: boolean): void {
    this.waybackCoordinator.setPeekingLatest(peeking);
    this.syncWaybackToMap();
    this.publish();
  }

  public async fetchWeatherForCoordinates(
    coordinates: Coordinates,
    options: {
      readonly targetLabel?: string | null;
      readonly openFloating?: boolean;
      readonly forceRefresh?: boolean;
    } = {},
  ): Promise<void> {
    const fetchPromise = this.weatherCoordinator.fetchWeather(
      coordinates,
      options,
    );
    this.publish();
    await fetchPromise;
    this.publish();
  }

  public async inspectWeatherFromContextMenu(): Promise<void> {
    if (!this.contextMenu) {
      return;
    }
    const coords = this.contextMenu.coordinates;
    this.contextMenu = null;
    const label = `${coords[1].toFixed(2)}°, ${coords[0].toFixed(2)}°`;
    await this.fetchWeatherForCoordinates(coords, {
      targetLabel: label,
      openFloating: true,
    });
  }

  public closeWeatherFloatingCard(): void {
    this.weatherCoordinator.closeFloating();
    this.publish();
  }

  public toggleWorldClocksOpen(): void {
    this.worldClockCoordinator.toggleOpen();
    this.publish();
  }

  public setWorldClocksOpen(open: boolean): void {
    this.worldClockCoordinator.setOpen(open);
    this.publish();
  }

  public focusWorldClock(clockId: string): void {
    const clock = this.worldClockCoordinator.getById(clockId);
    if (!clock) {
      return;
    }
    const locale = this.localeCoordinator.getLocale();
    this.mapCoordinator.flyTo({
      center: [clock.lng, clock.lat],
      zoom: 10.2,
      pitch: 35,
      durationMs: 1200,
    });
    void this.fetchWeatherForCoordinates([clock.lng, clock.lat], {
      targetLabel: clock.label[locale],
      openFloating: true,
    });
    this.publish();
  }

  public getWorldClockPresets(): readonly WorldClockItem[] {
    return WORLD_CLOCK_HUB_PRESETS;
  }

  public async addWorldClock(
    input: CreateWorldClockInput,
  ): Promise<WorldClockItem> {
    this.assertStudioMode("addWorldClock");
    this.clearErrors();
    try {
      const created = await this.worldClockCoordinator.addClock(input);
      this.publish();
      return created;
    } catch (error) {
      this.errorMessage =
        error instanceof Error ? error.message : "Failed to add world clock.";
      this.publish();
      throw error;
    }
  }

  public async addSelectedPlaceToWorldClocks(): Promise<WorldClockItem | null> {
    this.assertStudioMode("addWorldClock");
    const selected = this.selectedPlaceId
      ? this.placeRepository.getById(this.selectedPlaceId)
      : null;
    if (!selected) {
      return null;
    }
    const [lng, lat] = selected.geometry.coordinates;
    const resolvedTimeZone =
      this.weatherCoordinator.getState().data?.timeZone ||
      this.countryIntelCoordinator.formatLocalTime(
        selected.properties.countryCode,
        this.localeCoordinator.getLocale(),
      ).timeZone ||
      "UTC";
    const labelText = selected.properties.city.trim() || selected.properties.title;
    return this.addWorldClock({
      label: {
        "zh-TW": labelText,
        en: labelText,
      },
      timeZone: resolvedTimeZone,
      lng,
      lat,
    });
  }

  public async deleteWorldClock(id: string): Promise<string> {
    this.assertStudioMode("deleteWorldClock");
    this.clearErrors();
    try {
      const deletedId = await this.worldClockCoordinator.deleteClock(id);
      this.publish();
      return deletedId;
    } catch (error) {
      this.errorMessage =
        error instanceof Error ? error.message : "Failed to delete world clock.";
      this.publish();
      throw error;
    }
  }

  // ---- Stage 10C: Legal Public Live City Webcams ----

  public setWebcamsLayerEnabled(enabled: boolean): void {
    this.liveWebcamCoordinator.setEnabled(enabled);
  }

  public setWebcamCategoryFilter(category: WebcamCategoryFilter): void {
    this.liveWebcamCoordinator.setCategoryFilter(category);
  }

  public selectWebcam(id: string | null): void {
    const selected = this.liveWebcamCoordinator.selectWebcam(id);
    if (selected) {
      this.mapCoordinator.flyTo({
        center: [selected.lng, selected.lat],
        zoom: 11.5,
        pitch: 35,
        durationMs: 1100,
      });
    }
  }

  public refreshWebcamSnapshot(): void {
    this.liveWebcamCoordinator.refreshSnapshotNow();
  }

  public setWebcamSnapshotPaused(paused: boolean): void {
    this.liveWebcamCoordinator.setSnapshotPaused(paused);
  }

  public setWebcamAddModalOpen(open: boolean): void {
    if (open) {
      this.assertStudioMode("addCustomWebcam");
    }
    this.liveWebcamCoordinator.setAddModalOpen(open);
  }

  public formatWebcamLocalTime(webcam: LiveWebcamItem): string {
    return this.liveWebcamCoordinator.formatWebcamLocalTime(
      webcam,
      this.localeCoordinator.getLocale(),
    );
  }

  public getCurrentMapCenter(): Coordinates {
    const live = this.mapCoordinator.getLiveCameraState();
    return [live.lng, live.lat];
  }

  public async addCustomWebcam(
    input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    this.assertStudioMode("addCustomWebcam");
    this.clearErrors();
    try {
      const created = await this.liveWebcamCoordinator.addCustomWebcam(input);
      this.mapCoordinator.flyTo({
        center: [created.lng, created.lat],
        zoom: 11.5,
        pitch: 35,
        durationMs: 1100,
      });
      return created;
    } catch (error) {
      this.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to add custom public webcam.";
      this.publish();
      throw error;
    }
  }

  public async updateWebcam(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    this.assertStudioMode("updateWebcam");
    this.clearErrors();
    try {
      return await this.liveWebcamCoordinator.updateWebcam(id, patch);
    } catch (error) {
      this.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to update public webcam.";
      this.publish();
      throw error;
    }
  }

  public async deleteCustomWebcam(id: string): Promise<string> {
    this.assertStudioMode("deleteCustomWebcam");
    this.clearErrors();
    try {
      return await this.liveWebcamCoordinator.deleteCustomWebcam(id);
    } catch (error) {
      this.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to delete custom public webcam.";
      this.publish();
      throw error;
    }
  }

  // ---- Stage 7B: Spatial Radius Buffer, Distance Ruler, Timeline & Photo EXIF ----

  public setSpatialToolMode(mode: SpatialToolMode): void {
    if (mode !== "none") {
      this.setPickCoordinateModeInternal(false);
      this.pendingPhotoDraftIdForPick = null;
    }
    this.spatialToolCoordinator.setMode(mode);
    this.syncSpatialOverlayToMap();
    this.publish();
  }

  public setSpatialRadiusKm(km: number): void {
    this.spatialToolCoordinator.setRadiusKm(km);
    this.syncSpatialOverlayToMap();
    this.publish();
    if (
      this.spatialToolCoordinator.getMode() === "radius_query" &&
      this.spatialToolCoordinator.getState().radiusCenter
    ) {
      void this.runRadiusQueryNow();
    }
  }

  public clearSpatialTool(): void {
    this.clearSpatialToolInternal();
    this.publish();
  }

  public resetDistanceRuler(): void {
    this.abortDistanceRulerRoadRoute();
    this.spatialToolCoordinator.resetRuler();
    this.syncSpatialOverlayToMap();
    this.publish();
  }

  /**
   * Sets either the origin ("start") or destination ("end") of the Distance Ruler
   * from a searched landmark, saved place, or current GPS location. Automatically
   * frames both points and fetches the real street-following OSRM route when complete.
   */
  public setDistanceRulerEndpoint(
    which: "start" | "end",
    coordinates: Coordinates,
    label?: string | null,
  ): void {
    const state = this.spatialToolCoordinator.setRulerEndpoint(
      which,
      coordinates,
      label,
    );
    this.syncSpatialOverlayToMap();
    this.publish();

    if (state.ruler.start && state.ruler.end) {
      this.mapCoordinator.fitToCoordinates?.(
        [state.ruler.start, state.ruler.end],
        { maxZoom: 15.5, padding: 110, durationMs: 850 },
      );
      void this.runDistanceRulerRoadRoute(state.ruler.start, state.ruler.end);
    } else {
      this.abortDistanceRulerRoadRoute();
      this.mapCoordinator.flyTo({
        center: coordinates,
        zoom: 15.5,
        pitch: 25,
        durationMs: 750,
      });
    }
  }

  public swapDistanceRulerEndpoints(): void {
    const state = this.spatialToolCoordinator.swapRulerEndpoints();
    this.syncSpatialOverlayToMap();
    this.publish();
    if (state.ruler.start && state.ruler.end) {
      void this.runDistanceRulerRoadRoute(state.ruler.start, state.ruler.end);
    } else {
      this.abortDistanceRulerRoadRoute();
    }
  }

  public setTimelineOpen(open: boolean): void {
    this.timelineCoordinator.setOpen(open);
    if (!open) {
      this.timelineCoordinator.reset();
      this.syncMapAndAnalytics();
      void this.runEngineAnalyticsNow();
    }
    this.publish();
  }

  public toggleTimelineOpen(): void {
    const nextOpen = !this.timelineCoordinator.getState().isOpen;
    this.setTimelineOpen(nextOpen);
  }

  public setTimelineYear(year: number | null): void {
    this.timelineCoordinator.setCutoffYear(year);
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public playTimeline(): void {
    this.timelineCoordinator.play();
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public pauseTimeline(): void {
    this.timelineCoordinator.pause();
    this.publish();
  }

  public resetTimeline(): void {
    this.timelineCoordinator.reset();
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setTimelineSpeed(speed: TimelineSpeed): void {
    this.timelineCoordinator.setSpeed(speed);
    this.publish();
  }

  public async ingestDroppedPhotos(
    files: readonly File[],
  ): Promise<readonly PhotoIngestDraft[]> {
    this.assertStudioMode("ingestDroppedPhotos");
    if (files.length === 0) {
      return [];
    }

    this.isIngestingPhotos = true;
    this.clearErrors();
    this.publish();

    try {
      const drafts = await this.photoIngestCoordinator.ingestPhotos(files);
      this.photoIngestDrafts = [...drafts, ...this.photoIngestDrafts];
      this.publish();
      return drafts;
    } catch (error) {
      console.error("[WorldMapFacade] Photo EXIF ingest failed:", error);
      this.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to parse dropped photo files.";
      this.publish();
      throw error;
    } finally {
      this.isIngestingPhotos = false;
      this.publish();
    }
  }

  public startPickCoordinateForPhotoDraft(draftId: string): void {
    this.assertStudioMode("startPickCoordinateForPhotoDraft");
    if (!this.photoIngestDrafts.some((d) => d.id === draftId)) {
      return;
    }
    this.clearSpatialToolInternal();
    this.pendingPhotoDraftIdForPick = draftId;
    this.setPickCoordinateModeInternal(true);
    this.publish();
  }

  public async pinIngestedPhoto(
    draftId: string,
    overrideCoordinates?: Coordinates,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("pinIngestedPhoto");
    const draft = this.photoIngestDrafts.find((item) => item.id === draftId);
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
      this.activeHubCode !== "WORLD" ? this.activeHubCode : "TW";
    let city = "Photo Location";
    let stateOrRegion: string | undefined;

    try {
      const prefill = await Promise.race([
        this.geocodingCoordinator.reverseGeocode(
          lng,
          lat,
          this.localeCoordinator.getLocale(),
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

    this.photoIngestDrafts = this.photoIngestDrafts.filter(
      (item) => item.id !== draftId,
    );
    if (this.pendingPhotoDraftIdForPick === draftId) {
      this.pendingPhotoDraftIdForPick = null;
    }
    this.publish();
    return created;
  }

  public async attachIngestedPhotoToPlace(
    draftId: string,
    placeId: string,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("attachIngestedPhotoToPlace");
    const draft = this.photoIngestDrafts.find((item) => item.id === draftId);
    if (!draft) {
      throw new Error(`Photo ingest draft "${draftId}" was not found.`);
    }
    const existing = this.placeRepository.getById(placeId);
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

    this.photoIngestDrafts = this.photoIngestDrafts.filter(
      (item) => item.id !== draftId,
    );
    this.publish();
    return updated;
  }

  public async attachPhotoToPlace(
    placeId: string,
    files: readonly File[],
  ): Promise<PlaceFeature> {
    this.assertStudioMode("attachPhotoToPlace");
    const existing = this.placeRepository.getById(placeId);
    if (!existing) {
      throw new Error(`Place "${placeId}" was not found.`);
    }
    const drafts = await this.photoIngestCoordinator.ingestPhotos(files);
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
    this.photoIngestDrafts = this.photoIngestDrafts.filter(
      (item) => item.id !== draftId,
    );
    if (this.pendingPhotoDraftIdForPick === draftId) {
      this.pendingPhotoDraftIdForPick = null;
      this.setPickCoordinateModeInternal(false);
    }
    this.publish();
  }

  public clearPhotoIngestDrafts(): void {
    this.photoIngestDrafts = [];
    if (this.pendingPhotoDraftIdForPick) {
      this.pendingPhotoDraftIdForPick = null;
      this.setPickCoordinateModeInternal(false);
    }
    this.publish();
  }

  public async resolveMediaPreviewUrl(mediaRef: string): Promise<string> {
    return this.photoIngestCoordinator.resolveMediaPreviewUrl(mediaRef);
  }

  public setDimensionFilter(field: string | null, value: string | null): void {
    if (!field || !value) {
      this.filterCoordinator.setDimensionFilter(null);
    } else if (field === "countryCode") {
      const current = this.filterCoordinator.getCriteria().countryCode;
      this.setCountryFilter(current === value ? "ALL" : value);
      return;
    } else {
      this.filterCoordinator.setDimensionFilter({ field, value });
    }
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public mountMap(container: HTMLElement): void {
    this.isMapReady = false;
    this.mapCoordinator.setLocale(this.localeCoordinator.getLocale());
    this.mapCoordinator.mount(
      container,
      {
        onPlaceSelect: (placeId) => {
          this.closeMapContextMenu();
          if (
            this.isPickCoordinateMode ||
            this.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.selectedTrack = null;
          this.selectPlace(placeId, { flyTo: true });
        },
        onTrackSelect: (track) => {
          this.closeMapContextMenu();
          if (
            this.isPickCoordinateMode ||
            this.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.selectTrack(track);
        },
        onCountrySelect: (countryCode, coordinates) => {
          this.closeMapContextMenu();
          if (
            this.isPickCoordinateMode ||
            this.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.handleGlobeCountryClick(countryCode, coordinates);
        },
        onCoordinatePick: (coordinates) => {
          this.closeMapContextMenu();
          if (this.isReadOnly() || this.spatialToolCoordinator.isActive()) {
            return;
          }
          this.handleCoordinatePicked(coordinates);
        },
        onSpatialToolClick: (coordinates) => {
          this.closeMapContextMenu();
          this.handleSpatialToolMapClick(coordinates);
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
            this.isPickCoordinateMode ||
            this.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.selectNearbyPoi(poiId);
        },
        onOsintFeatureSelect: (feature) => {
          this.closeMapContextMenu();
          if (
            this.isPickCoordinateMode ||
            this.spatialToolCoordinator.isActive()
          ) {
            return;
          }
          this.selectOsintFeature(feature);
        },
        onWebcamSelect: (webcamId) => {
          this.closeMapContextMenu();
          if (
            this.isPickCoordinateMode ||
            this.spatialToolCoordinator.isActive()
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
          this.analyticsCoordinator.setViewportBounds(bounds);
          const liveZoom = this.mapCoordinator.getCurrentZoom();
          const zoomChanged =
            liveZoom !== null && Math.abs(liveZoom - this.currentZoom) >= 0.05;
          if (liveZoom !== null) {
            this.currentZoom = liveZoom;
          }
          this.osintFeedCoordinator.updateViewport(bounds, liveZoom);
          if (this.analyticsCoordinator.isViewportSyncEnabled()) {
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
            Math.abs(centerLat - this.currentCenterLat) >= 0.15;
          const changed =
            Math.abs(zoom - this.currentZoom) >= 0.05 ||
            Math.abs(pitch - this.currentPitch) >= 0.5 ||
            Math.abs(bearing - this.currentBearing) >= 0.5 ||
            latChanged;
          if (changed) {
            this.currentZoom = zoom;
            this.currentPitch = pitch;
            this.currentBearing = bearing;
            if (centerLat !== undefined) {
              this.currentCenterLat = centerLat;
            }
            this.publish();
          }
        },
        onDeckHover: (tooltip) => {
          this.deckHoverTooltip = tooltip;
          this.publish();
        },
        onMapReady: () => {
          this.isMapReady = true;
          const initialZoom = this.mapCoordinator.getCurrentZoom();
          if (initialZoom !== null) {
            this.currentZoom = initialZoom;
          }
          this.mapCoordinator.setLocale(this.localeCoordinator.getLocale());
          this.mapCoordinator.setNativePoisEnabled?.(
            this.basemapStyleCoordinator.isNativePoisEnabled(),
          );
          this.mapCoordinator.syncOverlayPlaces(this.overlayDatasets);
          this.mapCoordinator.syncTracks(this.workspaceManager.getActiveTracks());
          this.mapCoordinator.setTracksVisible(this.tracksVisible);
          this.syncMapAndAnalytics();
          this.syncSpatialOverlayToMap();
          this.syncWaybackToMap();
          this.mapCoordinator.syncStoryOverlay(
            this.storyModeCoordinator.getRenderData(),
          );
          if (this.storyModeCoordinator.getState().isActive) {
            const currentStop = this.storyModeCoordinator.getState().currentStop;
            if (currentStop) {
              this.mapCoordinator.flyTo(
                this.storyModeCoordinator.computeCameraTargetForTransition(
                  null,
                  currentStop,
                ),
              );
            }
          }
          this.mapCoordinator.syncOsintOverlay(
            this.osintFeedCoordinator.getRenderData(),
          );
          this.mapCoordinator.syncWebcamsOverlay(
            this.liveWebcamCoordinator.getOverlayRenderData(),
          );
          this.syncNearbyOverlayToMap();
          this.syncTripOverlayToMap();
          this.mapCoordinator.setSelectedPlaceId(this.selectedPlaceId);
          this.mapCoordinator.setInspectionPin?.(
            this.inspectedLocation
              ? {
                  coordinates: this.inspectedLocation.coordinates,
                  label: this.inspectedLocation.title,
                }
              : null,
          );
          this.publish();
        },
        onMapError: (error) => {
          this.errorMessage = error.message;
          this.publish();
        },
      },
      this.countryHubRegistry.getWorldView(),
    );
    this.syncMapAndAnalytics();
    this.publish();
  }

  public unmountMap(): void {
    this.isMapReady = false;
    this.deckHoverTooltip = null;
    this.clearPreviousCameraDismissTimer();
    this.mapCoordinator.unmount();
  }

  public dispose(): void {
    this.countryIntelAbortController?.abort();
    this.countryIntelAbortController = null;
    this.nearbyDiscoveryCoordinator.abortInFlight();
    this.timelineCoordinator.dispose();
    this.storyModeCoordinator.dispose();
    this.osintFeedCoordinator.dispose();
    this.worldClockCoordinator.dispose();
    this.liveWebcamCoordinator.dispose();
    this.unmountMap();
    void this.analyticsCoordinator.dispose();
    this.listeners.clear();
  }

  public async createPlace(input: CreatePlaceInput): Promise<PlaceFeature> {
    this.assertStudioMode("createPlace");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const workspaceId = this.resolveWorkspaceIdForMutation();
      const created = await this.placeRepository.create(input, workspaceId);
      this.selectedPlaceId = created.id;
      this.editorMode = "view";
      this.draftCoordinates = null;
      this.setPickCoordinateModeInternal(false);

      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      this.mapCoordinator.setSelectedPlaceId(created.id);
      this.mapCoordinator.flyTo({
        center: created.geometry.coordinates,
        zoom: 11,
        pitch: 25,
        durationMs: 1100,
      });

      this.publish();
      return created;
    } catch (error) {
      const normalized = this.placeRepository.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public async updatePlace(
    id: string,
    input: UpdatePlaceInput,
  ): Promise<PlaceFeature> {
    this.assertStudioMode("updatePlace");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const workspaceId = this.resolveWorkspaceIdForMutation();
      const updated = await this.placeRepository.update(id, input, workspaceId);
      this.selectedPlaceId = updated.id;
      this.editorMode = "view";
      this.draftCoordinates = null;
      this.setPickCoordinateModeInternal(false);

      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      this.mapCoordinator.setSelectedPlaceId(updated.id);
      this.mapCoordinator.flyTo({
        center: updated.geometry.coordinates,
        zoom: 11,
        pitch: 25,
        durationMs: 1000,
      });

      this.publish();
      return updated;
    } catch (error) {
      const normalized = this.placeRepository.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public async deletePlace(id: string): Promise<string> {
    this.assertStudioMode("deletePlace");
    this.isSaving = true;
    this.clearErrors();
    this.publish();

    try {
      const workspaceId = this.resolveWorkspaceIdForMutation();
      const deletedId = await this.placeRepository.remove(id, workspaceId);
      if (this.selectedPlaceId === deletedId) {
        this.selectedPlaceId = null;
        this.editorMode = "closed";
        this.mapCoordinator.setSelectedPlaceId(null);
      }

      this.syncMapAndAnalytics();
      await this.runEngineAnalyticsNow();
      this.publish();
      return deletedId;
    } catch (error) {
      const normalized = this.placeRepository.normalizeError(error);
      this.errorMessage = normalized.message;
      this.validationIssues = normalized.issues;
      this.publish();
      throw error;
    } finally {
      this.isSaving = false;
      this.publish();
    }
  }

  public selectPlace(
    placeId: string | null,
    options: { readonly flyTo?: boolean } = {},
  ): void {
    this.clearErrors();
    this.setPickCoordinateModeInternal(false);

    if (placeId === null) {
      this.selectedPlaceId = null;
      this.lastRandomPickedPlaceId = null;
      this.editorMode = "closed";
      this.mapCoordinator.setSelectedPlaceId(null);
      this.publish();
      return;
    }

    const found = this.placeRepository.getById(placeId);
    if (!found) {
      return;
    }

    this.selectedPlaceId = found.id;
    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.lastRandomPickedPlaceId = null;
    this.editorMode = "view";
    this.draftCoordinates = null;
    this.mapCoordinator.setSelectedPlaceId(found.id);

    if (options.flyTo !== false) {
      this.mapCoordinator.flyTo({
        center: found.geometry.coordinates,
        zoom: 10.5,
        pitch: 25,
        durationMs: 1100,
      });
    }

    void this.fetchWeatherForCoordinates(found.geometry.coordinates, {
      targetLabel: found.properties.title,
      openFloating: false,
    });

    this.syncCountryIntelForLocation({
      countryCode: found.properties.countryCode,
      address: found.properties.city,
      coordinates: found.geometry.coordinates,
      placeName: found.properties.title,
    });

    this.publish();
  }

  /**
   * Randomly picks a place from the currently active candidate pool (inheriting all
   * sidebar filters, and prioritizing the active spatial radius buffer when enabled).
   * Pure read-only operation — available in both studio and viewer modes.
   */
  public pickRandomPlace(): PlaceFeature | null {
    this.clearErrors();
    this.setPickCoordinateModeInternal(false);

    const allPlaces = this.placeRepository.getAllPlaces();
    const filtered = this.filterCoordinator.filterPlaces(allPlaces);
    const { candidates } = this.resolveRandomPickPool(filtered);
    const chosen = this.filterCoordinator.pickRandomPlace(candidates);

    if (!chosen) {
      return null;
    }

    this.recordPreviousCameraBeforeJump();
    this.selectedPlaceId = chosen.id;
    this.inspectionSequence += 1;
    this.inspectedLocation = null;
    this.mapCoordinator.setInspectionPin?.(null);
    this.lastRandomPickedPlaceId = chosen.id;
    this.editorMode = "view";
    this.draftCoordinates = null;
    this.mapCoordinator.setSelectedPlaceId(chosen.id);
    this.mapCoordinator.flyTo({
      center: chosen.geometry.coordinates,
      zoom: 13.5,
      pitch: 45,
      durationMs: 1200,
    });

    void this.fetchWeatherForCoordinates(chosen.geometry.coordinates, {
      targetLabel: chosen.properties.title,
      openFloating: false,
    });

    this.syncCountryIntelForLocation({
      countryCode: chosen.properties.countryCode,
      address: chosen.properties.city,
      coordinates: chosen.geometry.coordinates,
      placeName: chosen.properties.title,
    });

    this.publish();
    return chosen;
  }

  public openCreateDraft(initialCoordinates?: Coordinates): void {
    if (this.isReadOnly()) {
      return;
    }
    this.clearErrors();
    this.selectedPlaceId = null;
    this.mapCoordinator.setSelectedPlaceId(null);
    this.editorMode = "create";
    this.draftCoordinates = initialCoordinates ?? null;
    this.draftLocationPrefill = null;
    this.isReverseGeocoding = false;
    this.setPickCoordinateModeInternal(false);
    this.publish();
  }

  public openEditDraft(placeId: string): void {
    if (this.isReadOnly()) {
      return;
    }
    const found = this.placeRepository.getById(placeId);
    if (!found) {
      return;
    }
    this.clearErrors();
    this.selectedPlaceId = found.id;
    this.editorMode = "edit";
    this.draftCoordinates = [...found.geometry.coordinates];
    this.draftLocationPrefill = null;
    this.isReverseGeocoding = false;
    this.setPickCoordinateModeInternal(false);
    this.mapCoordinator.setSelectedPlaceId(found.id);
    this.publish();
  }

  public closeEditor(): void {
    this.clearErrors();
    this.editorMode = "closed";
    this.selectedPlaceId = null;
    this.lastRandomPickedPlaceId = null;
    this.draftCoordinates = null;
    this.draftLocationPrefill = null;
    this.isReverseGeocoding = false;
    this.setPickCoordinateModeInternal(false);
    this.mapCoordinator.setSelectedPlaceId(null);
    this.publish();
  }

  public setPickCoordinateMode(enabled: boolean): void {
    if (this.isReadOnly() && enabled) {
      return;
    }
    this.setPickCoordinateModeInternal(enabled);
    this.publish();
  }

  public focusCountry(countryCode: CountryCode | "WORLD"): void {
    this.activeHubCode = countryCode;
    this.filterCoordinator.setCountryCode(
      countryCode === "WORLD" ? "ALL" : countryCode,
    );
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.mapCoordinator.flyTo(
      this.countryHubRegistry.getCameraTarget(countryCode),
    );
    if (countryCode !== "WORLD") {
      void this.fetchCountryIntel(countryCode, undefined, {
        openDrawer: true,
      });
    }
    this.publish();
  }

  /**
   * Handles clicking any of the 177 countries on the macro 3D globe / map
   * (`zoom < 6.5`): records previous camera for 1-tap undo, smoothly flies to
   * the country's hub camera (or clicked coordinates for non-hub countries)
   * without mutating workspace place filters, and loads country live intel.
   */
  public handleGlobeCountryClick(
    countryCode: CountryCode,
    clickCoordinates?: Coordinates,
  ): void {
    const normalized = countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) {
      return;
    }

    this.recordPreviousCameraBeforeJump();

    if (this.countryHubRegistry.isHubCountry(normalized)) {
      this.mapCoordinator.flyTo(
        this.countryHubRegistry.getCameraTarget(normalized),
      );
    } else if (
      clickCoordinates &&
      Number.isFinite(clickCoordinates[0]) &&
      Number.isFinite(clickCoordinates[1])
    ) {
      this.mapCoordinator.flyTo({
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
    this.mapCoordinator.setProjection(mode);
    this.publish();
  }

  public toggleProjection(): void {
    const next: ProjectionMode =
      this.mapCoordinator.getProjection() === "globe" ? "mercator" : "globe";
    this.setProjection(next);
  }

  public setStatusFilter(status: PlaceStatusFilter): void {
    this.filterCoordinator.setStatus(status);
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setCountryFilter(countryCode: string | "ALL"): void {
    this.filterCoordinator.setCountryCode(countryCode);
    if (countryCode === "ALL") {
      this.activeHubCode = "WORLD";
    } else if (this.countryHubRegistry.isHubCountry(countryCode)) {
      this.activeHubCode = countryCode.toUpperCase();
      this.mapCoordinator.flyTo(
        this.countryHubRegistry.getCameraTarget(this.activeHubCode),
      );
    } else {
      this.activeHubCode = countryCode.toUpperCase();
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
    this.filterCoordinator.setCategory(category);
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setTagFilter(tag: string | null): void {
    const current = this.filterCoordinator.getCriteria().tag;
    this.filterCoordinator.setTag(current === tag ? null : tag);
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public setCompanionFilter(companion: string | null): void {
    const current = this.filterCoordinator.getCriteria().companion ?? null;
    this.filterCoordinator.setCompanion(
      current === companion ? null : companion,
    );
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public getPlaceCompanions(place: PlaceFeature): string[] {
    return this.filterCoordinator.getPlaceCompanions(place);
  }

  public getPlaceVisitCount(place: PlaceFeature): number {
    return this.filterCoordinator.getPlaceVisitCount(place);
  }

  public getSortedVisitLogs(place: PlaceFeature): VisitLogEntry[] {
    return this.filterCoordinator.getSortedVisitLogs(place);
  }

  public getLocalIsoDate(daysOffset = 0): string {
    return this.filterCoordinator.getLocalIsoDate(daysOffset);
  }

  // ---- Distance ETA, Nearest Transit Lookup, Saved Proximity Radar & Day-Trip Optimizer ----

  public getTravelEstimateForKm(km: number): TravelEstimate {
    return this.tripPlannerCoordinator.estimateTravelForKm(km);
  }

  public getTravelEstimateFromRoadKm(roadKm: number): TravelEstimate {
    return this.tripPlannerCoordinator.estimateTravelFromRoadKm(roadKm);
  }

  public getTravelEstimateBetween(
    from: Coordinates,
    to: Coordinates,
  ): TravelEstimate {
    return this.tripPlannerCoordinator.estimateTravelBetween(from, to);
  }

  public async fetchRealRoadEstimate(
    from: Coordinates,
    to: Coordinates,
    travelMode: TripTravelMode = "walk",
  ): Promise<TravelEstimate | null> {
    const result = await this.tripPlannerCoordinator.fetchTwoPointRoadRoute(
      from,
      to,
      travelMode,
    );
    return result?.estimate ?? null;
  }

  public async lookupNearestTransitStops(
    coordinates: Coordinates,
  ): Promise<TransitLookupState> {
    const locale = this.localeCoordinator.getLocale();
    return this.nearbyDiscoveryCoordinator.lookupNearestTransitStops(
      coordinates,
      locale,
      () => {
        this.publish();
      },
    );
  }

  public clearTransitLookup(): void {
    this.nearbyDiscoveryCoordinator.clearTransitLookup();
    this.publish();
  }

  public getSavedNearbyPlaces(
    anchor: Coordinates,
    radiusMeters: number,
    statusFilter: PlaceStatusFilter = "all",
  ): SavedNearbyPlaceItem[] {
    return this.tripPlannerCoordinator.computeSavedNearbyPlaces(
      this.placeRepository.getAllPlaces(),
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
    const items = this.getSavedNearbyPlaces(anchor, radiusMeters, statusFilter);
    const inRadius = items
      .filter((item) => item.withinRadius)
      .map((item) => item.place);
    const pool =
      inRadius.length > 0 ? inRadius : items.map((item) => item.place);
    const picked = this.filterCoordinator.pickRandomPlace(pool);
    if (!picked) {
      return null;
    }
    this.recordPreviousCameraBeforeJump();
    this.nearbyDiscoveryCoordinator.setOpen(false);
    this.lastRandomPickedPlaceId = picked.id;
    this.selectPlace(picked.id);
    return picked;
  }

  public setTripPlannerOpen(open: boolean): void {
    this.tripPlannerCoordinator.setOpen(open);
    if (open) {
      this.nearbyDiscoveryCoordinator.setOpen(false);
      this.inspectedLocation = null;
      this.mapCoordinator.setInspectionPin?.(null);
      this.editorMode = "closed";
    }
    this.syncTripOverlayToMap();
    this.publish();
  }

  public toggleTripPlannerStop(placeId: string): void {
    this.tripPlannerCoordinator.toggleStop(placeId);
    this.syncTripOverlayToMap();
    this.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public removeTripPlannerStop(placeId: string): void {
    this.tripPlannerCoordinator.removeStop(placeId);
    this.syncTripOverlayToMap();
    this.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public moveTripPlannerStop(
    placeId: string,
    direction: "up" | "down",
  ): void {
    this.tripPlannerCoordinator.moveStop(placeId, direction);
    this.syncTripOverlayToMap();
    this.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public setTripPlannerTravelMode(mode: TripTravelMode): void {
    this.tripPlannerCoordinator.setTravelMode(mode);
    this.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public optimizeTripPlannerOrder(): void {
    const allPlaces = this.placeRepository.getAllPlaces();
    const optimized = this.tripPlannerCoordinator.optimizeOrder(allPlaces);
    this.syncTripOverlayToMap();
    if (optimized.length >= 2) {
      this.mapCoordinator.fitToFeatures(optimized, {
        maxZoom: 15.5,
        pitch: 30,
        durationMs: 900,
      });
    }
    this.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public clearTripPlanner(): void {
    this.tripPlannerCoordinator.clear();
    this.syncTripOverlayToMap();
    this.publish();
  }

  private async refreshTripPlannerRoadRoute(): Promise<void> {
    const allPlaces = this.placeRepository.getAllPlaces();
    await this.tripPlannerCoordinator.refreshRoadRoute(allPlaces, () => {
      this.syncTripOverlayToMap();
      this.publish();
    });
  }

  public startStoryFromTripPlan(): boolean {
    const allPlaces = this.placeRepository.getAllPlaces();
    const planState: TripPlannerState =
      this.tripPlannerCoordinator.buildState(allPlaces);
    if (planState.stops.length < 2) {
      return false;
    }

    const sequencedStops: PlaceFeature[] = planState.stops.map(
      (stop, index) => ({
        ...stop,
        properties: {
          ...stop.properties,
          tripDay: 1,
          tripOrder: index + 1,
        },
      }),
    );

    if (!this.storyModeCoordinator.getState().isActive) {
      this.analyticsOpenBeforeStory = this.isAnalyticsOpen;
    }
    this.tripPlannerCoordinator.setOpen(false);
    this.clearSpatialToolInternal();
    this.closeMapContextMenu();
    this.selectedTrack = null;
    this.editorMode = "closed";
    this.selectedPlaceId = null;
    this.mapCoordinator.setSelectedPlaceId(null);
    this.isAnalyticsOpen = false;

    const entered = this.storyModeCoordinator.enter(sequencedStops, {});
    if (entered) {
      this.mapCoordinator.syncStoryOverlay(
        this.storyModeCoordinator.getRenderData(),
      );
      const firstStop = this.storyModeCoordinator.getState().currentStop;
      if (firstStop) {
        this.mapCoordinator.flyTo(
          this.storyModeCoordinator.computeCameraTargetForTransition(
            null,
            firstStop,
          ),
        );
      }
    }
    this.publish();
    return entered;
  }

  private syncTripOverlayToMap(): void {
    const allPlaces = this.placeRepository.getAllPlaces();
    this.tripPlannerCoordinator.pruneMissingStops(allPlaces);
    this.mapCoordinator.syncTripOverlay?.(
      this.tripPlannerCoordinator.buildOverlayRenderData(allPlaces),
    );
  }

  public setSearchQuery(query: string): void {
    this.filterCoordinator.setSearchQuery(query);
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.publish();
  }

  public resetFilters(): void {
    this.filterCoordinator.reset();
    this.activeHubCode = "WORLD";
    this.syncMapAndAnalytics();
    void this.runEngineAnalyticsNow();
    this.mapCoordinator.flyTo(this.countryHubRegistry.getWorldView());
    this.publish();
  }

  public clearError(): void {
    this.clearErrors();
    this.publish();
  }

  /**
   * Unbypassable Layer 1 security fence: immediately blocks all write operations in viewer mode.
   */
  private assertStudioMode(operation: string): void {
    if (this.appMode === "viewer") {
      throw new ReadOnlyModeError(operation);
    }
  }

  private syncDefaultLensWeightForWorkspace(workspace: WorkspaceMetadata): void {
    const current = this.mapCoordinator.getDeckLensConfig();
    const preferredField = workspace.metricFields[0] ?? "count";
    this.mapCoordinator.setDeckLensConfig({
      ...current,
      weightMetricField: preferredField,
    });
  }

  private rebuildOverlayDatasetsFromCache(): void {
    const ids = this.workspaceManager.getOverlayWorkspaceIds();
    const workspaces = this.workspaceManager.getWorkspaces();
    const datasets: OverlayWorkspaceDataset[] = [];

    ids.forEach((id, index) => {
      const meta = workspaces.find((w) => w.id === id);
      const places = this.overlayCache.get(id);
      if (meta && places) {
        datasets.push({
          workspaceId: meta.id,
          name: meta.name,
          color: this.workspaceManager.getOverlayColorForIndex(index),
          places,
        });
      }
    });

    this.overlayDatasets = datasets;
  }

  private async runEngineAnalyticsNow(customGroupByField?: string): Promise<void> {
    const seq = ++this.analyticsSequence;
    const allPlaces = this.placeRepository.getAllPlaces();
    const filtered = this.filterCoordinator.filterPlaces(allPlaces);
    const activeWorkspace = this.workspaceManager.getActiveWorkspace();

    try {
      const result = await this.analyticsCoordinator.runEngineAnalytics(
        filtered,
        activeWorkspace,
        this.overlayDatasets,
        customGroupByField,
      );
      if (seq !== this.analyticsSequence) {
        return;
      }
      this.latestEngineAnalytics = result.summary;
      this.latestOverlayComparisons = result.overlayComparisons;
      this.latestTelemetry = result.telemetry;
      this.publish();
    } catch (error) {
      console.warn(
        "[WorldMapFacade] Spatial engine analytics refresh failed:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private resolveWorkspaceIdForMutation(): string | undefined {
    const workspaces = this.workspaceManager.getWorkspaces();
    return workspaces.length > 0
      ? this.workspaceManager.getActiveWorkspaceId()
      : undefined;
  }

  private focusCameraForWorkspace(_workspace: WorkspaceMetadata): void {
    const places = this.placeRepository.getAllPlaces();
    const tracks = this.workspaceManager.getActiveTracks().features;
    if (places.length === 0 && tracks.length === 0) {
      this.mapCoordinator.flyTo(this.countryHubRegistry.getWorldView());
      return;
    }

    const activePitch =
      this.mapCoordinator.getDeckLens() === "hexagon3d"
        ? 48
        : this.mapCoordinator.getDeckLens() === "arc"
          ? 30
          : 0;

    if (tracks.length > 0) {
      this.mapCoordinator.fitToPlacesAndTracks(places, tracks, {
        maxZoom: 12,
        pitch: activePitch,
        durationMs: 1200,
      });
      return;
    }

    this.mapCoordinator.fitToFeatures(places, {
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

  private clearSpatialToolInternal(): void {
    this.spatialToolCoordinator.clear();
    this.syncSpatialOverlayToMap();
  }

  private syncSpatialOverlayToMap(): void {
    this.mapCoordinator.setSpatialToolActive(
      this.spatialToolCoordinator.isActive(),
    );
    this.mapCoordinator.syncSpatialOverlay(
      this.spatialToolCoordinator.buildOverlayGeoJson(),
    );
  }

  private handleSpatialToolMapClick(coordinates: Coordinates): void {
    const { state, needsRadiusQuery } =
      this.spatialToolCoordinator.handleMapClick(coordinates);
    this.syncSpatialOverlayToMap();
    this.publish();
    if (needsRadiusQuery) {
      this.rightDrawerTab = "analytics";
      this.isAnalyticsOpen = true;
      this.publish();
      void this.runRadiusQueryNow();
      return;
    }

    if (
      state.mode === "distance_ruler" &&
      state.ruler.start &&
      state.ruler.end
    ) {
      void this.runDistanceRulerRoadRoute(state.ruler.start, state.ruler.end);
    } else {
      this.abortDistanceRulerRoadRoute();
    }
  }

  private abortDistanceRulerRoadRoute(): void {
    this.rulerRoadSequence += 1;
    if (this.rulerRoadAbortController) {
      try {
        this.rulerRoadAbortController.abort();
      } catch {
        // Ignore abort errors
      }
      this.rulerRoadAbortController = null;
    }
  }

  private async runDistanceRulerRoadRoute(
    start: Coordinates,
    end: Coordinates,
  ): Promise<void> {
    this.abortDistanceRulerRoadRoute();
    const seq = ++this.rulerRoadSequence;
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    this.rulerRoadAbortController = controller;

    this.spatialToolCoordinator.setRulerLoadingRoad(true);
    this.publish();

    const result = await this.tripPlannerCoordinator.fetchTwoPointRoadRoute(
      start,
      end,
      "walk",
      controller?.signal,
    );

    if (seq !== this.rulerRoadSequence) {
      return;
    }
    if (this.rulerRoadAbortController === controller) {
      this.rulerRoadAbortController = null;
    }

    if (result) {
      this.spatialToolCoordinator.setRulerRoadRoute(
        result.route.totalDistanceKm,
        result.route.geometry,
      );
    } else {
      this.spatialToolCoordinator.setRulerRoadRoute(null, null);
    }
    this.syncSpatialOverlayToMap();
    this.publish();
  }

  private async runRadiusQueryNow(): Promise<void> {
    const state = this.spatialToolCoordinator.getState();
    if (state.mode !== "radius_query" || !state.radiusCenter) {
      return;
    }

    const seq = ++this.radiusQuerySequence;
    const allPlaces = this.placeRepository.getAllPlaces();
    const filtered = this.filterCoordinator.filterPlaces(allPlaces);
    const activeWorkspace = this.workspaceManager.getActiveWorkspace();
    const [centerLng, centerLat] = state.radiusCenter;

    try {
      const result = await this.analyticsCoordinator.queryWithinRadius(
        filtered,
        activeWorkspace,
        centerLng,
        centerLat,
        state.radiusKm,
      );
      if (seq !== this.radiusQuerySequence) {
        return;
      }
      this.spatialToolCoordinator.setRadiusResult(result);
      this.latestTelemetry = this.analyticsCoordinator.getLastTelemetry();
      this.publish();
    } catch (error) {
      console.warn(
        "[WorldMapFacade] Radius buffer spatial query failed:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private handleCoordinatePicked(coordinates: Coordinates): void {
    if (this.pendingPhotoDraftIdForPick) {
      const targetDraftId = this.pendingPhotoDraftIdForPick;
      this.pendingPhotoDraftIdForPick = null;
      this.setPickCoordinateModeInternal(false);
      void this.pinIngestedPhoto(targetDraftId, coordinates);
      return;
    }

    this.draftCoordinates = coordinates;
    this.draftLocationPrefill = null;
    if (this.editorMode === "closed" || this.editorMode === "view") {
      this.editorMode = "create";
      this.selectedPlaceId = null;
      this.mapCoordinator.setSelectedPlaceId(null);
    }
    this.setPickCoordinateModeInternal(false);

    if (!this.isReadOnly()) {
      const seq = ++this.reverseGeocodeSequence;
      this.isReverseGeocoding = true;
      this.publish();

      const [lng, lat] = coordinates;
      const locale = this.localeCoordinator.getLocale();
      void this.geocodingCoordinator
        .reverseGeocode(lng, lat, locale)
        .then((prefill) => {
          if (seq !== this.reverseGeocodeSequence) {
            return;
          }
          this.isReverseGeocoding = false;
          if (
            prefill &&
            (this.editorMode === "create" || this.editorMode === "edit")
          ) {
            this.draftLocationPrefill = prefill;
          }
          this.publish();
        })
        .catch(() => {
          if (seq !== this.reverseGeocodeSequence) {
            return;
          }
          this.isReverseGeocoding = false;
          this.publish();
        });
      return;
    }

    this.publish();
  }

  private setPickCoordinateModeInternal(enabled: boolean): void {
    this.isPickCoordinateMode = enabled;
    this.mapCoordinator.setPickCoordinateMode(enabled);
  }

  private syncMapAndAnalytics(): void {
    const allPlaces = this.placeRepository.getAllPlaces();
    this.timelineCoordinator.syncPlaces(allPlaces);
    const filtered = this.filterCoordinator.filterPlaces(allPlaces);
    const collection = this.filterCoordinator.toFeatureCollection(filtered);
    this.mapCoordinator.syncPlaces(collection);

    const activeWorkspace = this.workspaceManager.getActiveWorkspace();
    const summary = this.analyticsCoordinator.computeSummary(
      filtered,
      activeWorkspace,
    );
    this.latestEngineAnalytics = summary;
    this.mapCoordinator.syncChoropleth(
      summary.choroplethByCountry,
      activeWorkspace?.themeType ?? "travel",
      activeWorkspace?.colorScheme ?? DEFAULT_TRAVEL_COLOR_SCHEME,
    );

    const spatialState = this.spatialToolCoordinator.getState();
    if (spatialState.mode === "radius_query" && spatialState.radiusCenter) {
      void this.runRadiusQueryNow();
    }
  }

  private clearErrors(): void {
    this.errorMessage = null;
    this.validationIssues = [];
  }

  private syncWaybackToMap(): void {
    const state = this.waybackCoordinator.getState();
    this.mapCoordinator.syncWaybackOverlay({
      enabled: state.enabled,
      tileUrl: state.selectedRelease?.tileUrl ?? null,
      opacity: this.waybackCoordinator.getEffectiveOpacity(),
    });
  }

  private composeCombinedAttribution(): string {
    const parts: string[] = [
      this.basemapStyleCoordinator.getAttributionText(),
      ...this.osintFeedCoordinator.getActiveAttributions(),
    ];
    const waybackAttr = this.waybackCoordinator.getAttributionText();
    if (waybackAttr) {
      parts.push(waybackAttr);
    }
    const weatherAttr = this.weatherCoordinator.getAttributionText();
    if (weatherAttr) {
      parts.push(weatherAttr);
    }
    return Array.from(new Set(parts)).join(" | ");
  }

  private resolveRandomPickPool(filteredPlaces: readonly PlaceFeature[]): {
    readonly candidates: readonly PlaceFeature[];
    readonly fromRadius: boolean;
  } {
    const spatial = this.spatialToolCoordinator.getState();
    if (spatial.mode === "radius_query" && spatial.radiusResult !== null) {
      const matchingIds = new Set(spatial.radiusResult.matchingPlaceIds);
      return {
        candidates: filteredPlaces.filter((place) => matchingIds.has(place.id)),
        fromRadius: true,
      };
    }
    return {
      candidates: filteredPlaces,
      fromRadius: false,
    };
  }

  private buildSnapshot(): WorldMapSnapshot {
    const places = this.placeRepository.getAllPlaces();
    const filteredPlaces = this.filterCoordinator.filterPlaces(places);
    const randomPickPool = this.resolveRandomPickPool(filteredPlaces);
    const hubCountries = this.countryHubRegistry.getHubCountries();
    const hubCodes = hubCountries.map((country) => country.code);
    const activeWorkspace = this.workspaceManager.getActiveWorkspace();
    const analytics =
      this.latestEngineAnalytics ??
      this.analyticsCoordinator.computeSummary(filteredPlaces, activeWorkspace);

    return {
      appMode: this.appMode,
      isReadOnly: this.appMode === "viewer",
      storageAdapterName: this.workspaceManager.getStorageAdapterName(),
      locale: this.localeCoordinator.getLocale(),
      translations: this.localeCoordinator.getTranslations(),
      workspaces: this.workspaceManager.getWorkspaces(),
      activeWorkspaceId: this.workspaceManager.getActiveWorkspaceId(),
      activeWorkspace,
      visualMode: this.mapCoordinator.getVisualMode(),
      basemapMode: this.basemapStyleCoordinator.getBasemapMode(),
      basemapAttribution: this.composeCombinedAttribution(),
      buildings3DEnabled: this.basemapStyleCoordinator.isBuildings3DEnabled(),
      nativePoisEnabled: this.basemapStyleCoordinator.isNativePoisEnabled(),
      currentZoom: this.currentZoom,
      currentCenterLat: this.currentCenterLat,
      mapScaleBar: this.tripPlannerCoordinator.computeScaleBar(
        this.currentZoom,
        this.currentCenterLat,
      ),
      currentPitch: this.currentPitch,
      currentBearing: this.currentBearing,
      contextMenu: this.contextMenu,
      osint: this.osintFeedCoordinator.getState(),
      wayback: this.waybackCoordinator.getState(),
      weather: this.weatherCoordinator.getState(),
      worldClocks: this.worldClockCoordinator.getState(),
      webcams: this.liveWebcamCoordinator.getState(),
      deckLens: this.mapCoordinator.getDeckLens(),
      deckLensConfig: this.mapCoordinator.getDeckLensConfig(),
      deckHoverTooltip: this.deckHoverTooltip,
      overlayWorkspaceIds: this.workspaceManager.getOverlayWorkspaceIds(),
      overlayDatasets: this.overlayDatasets,
      overlayComparisons: this.latestOverlayComparisons,
      queryTelemetry: this.latestTelemetry,
      viewportSyncEnabled: this.analyticsCoordinator.isViewportSyncEnabled(),
      viewportBounds: this.analyticsCoordinator.getViewportBounds(),
      analytics,
      isAnalyticsOpen: this.isAnalyticsOpen,
      rightDrawerTab: this.rightDrawerTab,
      countryIntel: this.countryIntel,
      bookmarks: this.bookmarkCoordinator.getBookmarks(),
      draftLocationPrefill: this.draftLocationPrefill,
      isReverseGeocoding: this.isReverseGeocoding,
      isExportingPng: this.isExportingPng,
      lastPngExportMessage: this.lastPngExportMessage,
      spatialTool: this.spatialToolCoordinator.getState(),
      timeline: this.timelineCoordinator.getState(),
      photoIngestDrafts: this.photoIngestDrafts,
      isIngestingPhotos: this.isIngestingPhotos,
      places,
      filteredPlaces,
      randomPickCandidateCount: randomPickPool.candidates.length,
      lastRandomPickedPlaceId: this.lastRandomPickedPlaceId,
      isRandomPickFromRadius: randomPickPool.fromRadius,
      workspaceTracks: this.workspaceManager.getActiveTracks(),
      tracksVisible: this.tracksVisible,
      selectedTrack: this.selectedTrack,
      story: this.storyModeCoordinator.getState(),
      regions: this.countryHubRegistry.getRegions(),
      hubCountries,
      worldCountries: this.countryHubRegistry.getAllWorldCountries(),
      countryStats: this.filterCoordinator.computeCountryStats(places, hubCodes),
      worldStats: this.filterCoordinator.computeWorldStats(places),
      availableTags: this.filterCoordinator.extractAvailableTags(places),
      availableCompanions:
        this.filterCoordinator.extractAvailableCompanions(places),
      availableCountries: this.filterCoordinator.extractAvailableCountries(
        places,
        hubCodes,
      ),
      filters: this.filterCoordinator.getCriteria(),
      activeHubCode: this.activeHubCode,
      selectedPlaceId: this.selectedPlaceId,
      selectedPlace: this.selectedPlaceId
        ? (this.placeRepository.getById(this.selectedPlaceId) ?? null)
        : null,
      inspectedLocation: this.inspectedLocation,
      matchedSavedPlaceForInspection:
        this.locationInspectCoordinator.findMatchingSavedPlace(
          this.inspectedLocation,
          places,
        ),
      transitLookup: this.nearbyDiscoveryCoordinator.getTransitLookupState(),
      tripPlanner: this.tripPlannerCoordinator.buildState(places),
      nearby: this.nearbyDiscoveryCoordinator.getState(),
      userGpsLocation: this.userGpsLocation,
      userGpsAccuracyMeters: this.userGpsAccuracyMeters,
      userLocation: this.userLocation,
      previousCameraState: this.previousCameraState,
      mobileSheetCollapseToken: this.mobileSheetCollapseToken,
      editorMode: this.editorMode,
      draftCoordinates: this.draftCoordinates,
      isPickCoordinateMode: this.isPickCoordinateMode,
      projection: this.mapCoordinator.getProjection(),
      isMapReady: this.isMapReady,
      isLoading: this.isLoading,
      isSaving: this.isSaving,
      errorMessage: this.errorMessage,
      validationIssues: this.validationIssues,
    };
  }

  private publish(): void {
    this.snapshot = this.buildSnapshot();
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
