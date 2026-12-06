import type {
  AiGuideImportCoordinator,
  AnalyticsCoordinator,
  BasemapStyleCoordinator,
  BookmarkCoordinator,
  CountryHubRegistry,
  CountryIntelCoordinator,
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
} from "../../coordinators/index.ts";
import type {
  Coordinates,
  CountryCode,
  CreatePlaceInput,
  PlaceFeature,
  UpdatePlaceInput,
} from "../../domain/place-schema.ts";
import type { AppMode } from "../../domain/ReadOnlyModeError.ts";
import type {
  AnalyticsSummary,
  CountryIntelState,
  CountryIntelTimeWindow,
  CountryIntelTopic,
  DeckHoverTooltip,
  EditorMode,
  InspectedLocationState,
  MapContextMenuState,
  OverlayComparisonRow,
  OverlayWorkspaceDataset,
  PhotoIngestDraft,
  PreviousCameraState,
  ReverseGeocodingPrefill,
  RightDrawerTab,
  SelectedTrackInfo,
  SpatialQueryTelemetry,
  StoryRouteBuildOptions,
  TranslationKey,
  UserLocationState,
  ValidationIssue,
} from "../../domain/types.ts";
import type { WorkspaceMetadata } from "../../domain/workspace-schema.ts";

/**
 * Strongly-typed container holding all 25 Layer 2 Coordinator instances
 * orchestrated by WorldMapFacade.
 */
export interface FacadeCoordinators {
  readonly aiGuideImportCoordinator: AiGuideImportCoordinator;
  readonly mapCoordinator: MapEngineCoordinator;
  readonly placeRepository: PlaceRepositoryManager;
  readonly filterCoordinator: FilterSearchCoordinator;
  readonly countryHubRegistry: CountryHubRegistry;
  readonly localeCoordinator: LocaleCoordinator;
  readonly workspaceManager: WorkspaceDatasetManager;
  readonly analyticsCoordinator: AnalyticsCoordinator;
  readonly snapshotExportCoordinator: SnapshotExportCoordinator;
  readonly countryIntelCoordinator: CountryIntelCoordinator;
  readonly geocodingCoordinator: GeocodingCoordinator;
  readonly locationInspectCoordinator: LocationInspectCoordinator;
  readonly nearbyDiscoveryCoordinator: NearbyDiscoveryCoordinator;
  readonly bookmarkCoordinator: BookmarkCoordinator;
  readonly spatialToolCoordinator: SpatialToolCoordinator;
  readonly timelineCoordinator: TimelinePlaybackCoordinator;
  readonly storyModeCoordinator: StoryModeCoordinator;
  readonly tripPlannerCoordinator: TripPlannerCoordinator;
  readonly photoIngestCoordinator: PhotoIngestCoordinator;
  readonly basemapStyleCoordinator: BasemapStyleCoordinator;
  readonly osintFeedCoordinator: OsintFeedCoordinator;
  readonly waybackCoordinator: WaybackCoordinator;
  readonly weatherCoordinator: WeatherCoordinator;
  readonly worldClockCoordinator: WorldClockCoordinator;
  readonly liveWebcamCoordinator: LiveWebcamCoordinator;
}

/**
 * Shared mutable runtime state owned by WorldMapFacade and accessed across
 * internal domain controllers.
 */
export interface FacadeMutableState {
  activeHubCode: CountryCode | "WORLD";
  selectedPlaceId: string | null;
  inspectedLocation: InspectedLocationState | null;
  inspectionSequence: number;
  userGpsLocation: Coordinates | null;
  userGpsAccuracyMeters: number | null;
  userLocation: UserLocationState | null;
  previousCameraState: PreviousCameraState | null;
  previousCameraDismissTimer: ReturnType<typeof setTimeout> | null;
  mobileSheetCollapseToken: number;
  lastRandomPickedPlaceId: string | null;
  tracksVisible: boolean;
  selectedTrack: SelectedTrackInfo | null;
  editorMode: EditorMode;
  draftCoordinates: Coordinates | null;
  draftLocationPrefill: ReverseGeocodingPrefill | null;
  isReverseGeocoding: boolean;
  reverseGeocodeSequence: number;
  isPickCoordinateMode: boolean;
  pendingPhotoDraftIdForPick: string | null;
  photoIngestDrafts: PhotoIngestDraft[];
  isIngestingPhotos: boolean;
  radiusQuerySequence: number;
  rulerRoadSequence: number;
  rulerRoadAbortController: AbortController | null;
  contextMenu: MapContextMenuState | null;
  currentZoom: number;
  currentCenterLat: number;
  currentPitch: number;
  currentBearing: number;
  isAnalyticsOpen: boolean;
  analyticsOpenBeforeStory: boolean | null;
  rightDrawerTab: RightDrawerTab;
  countryIntel: CountryIntelState;
  countryIntelSequence: number;
  countryIntelAbortController: AbortController | null;
  isExportingPng: boolean;
  lastPngExportMessage: string | null;
  deckHoverTooltip: DeckHoverTooltip | null;
  overlayCache: Map<string, readonly PlaceFeature[]>;
  overlayDatasets: readonly OverlayWorkspaceDataset[];
  latestEngineAnalytics: AnalyticsSummary | null;
  latestOverlayComparisons: readonly OverlayComparisonRow[];
  latestTelemetry: SpatialQueryTelemetry;
  analyticsSequence: number;
  isMapReady: boolean;
  isLoading: boolean;
  isSaving: boolean;
  errorMessage: string | null;
  validationIssues: readonly ValidationIssue[];
}

export function createInitialFacadeState(
  countryIntelCoordinator: CountryIntelCoordinator,
  analyticsCoordinator: AnalyticsCoordinator,
): FacadeMutableState {
  return {
    activeHubCode: "WORLD",
    selectedPlaceId: null,
    inspectedLocation: null,
    inspectionSequence: 0,
    userGpsLocation: null,
    userGpsAccuracyMeters: null,
    userLocation: null,
    previousCameraState: null,
    previousCameraDismissTimer: null,
    mobileSheetCollapseToken: 0,
    lastRandomPickedPlaceId: null,
    tracksVisible: true,
    selectedTrack: null,
    editorMode: "closed",
    draftCoordinates: null,
    draftLocationPrefill: null,
    isReverseGeocoding: false,
    reverseGeocodeSequence: 0,
    isPickCoordinateMode: false,
    pendingPhotoDraftIdForPick: null,
    photoIngestDrafts: [],
    isIngestingPhotos: false,
    radiusQuerySequence: 0,
    rulerRoadSequence: 0,
    rulerRoadAbortController: null,
    contextMenu: null,
    currentZoom: 1.6,
    currentCenterLat: 25.0339,
    currentPitch: 0,
    currentBearing: 0,
    isAnalyticsOpen: false,
    analyticsOpenBeforeStory: null,
    rightDrawerTab: "analytics",
    countryIntel: countryIntelCoordinator.createIdleState("general"),
    countryIntelSequence: 0,
    countryIntelAbortController: null,
    isExportingPng: false,
    lastPngExportMessage: null,
    deckHoverTooltip: null,
    overlayCache: new Map<string, readonly PlaceFeature[]>(),
    overlayDatasets: [],
    latestEngineAnalytics: null,
    latestOverlayComparisons: [],
    latestTelemetry: analyticsCoordinator.getLastTelemetry(),
    analyticsSequence: 0,
    isMapReady: false,
    isLoading: false,
    isSaving: false,
    errorMessage: null,
    validationIssues: [],
  };
}

/**
 * Shared internal orchestration contract passed to every Layer 1 internal
 * controller inside `src/facade/internal/`.
 */
export interface FacadeContext {
  readonly appMode: AppMode;
  readonly coordinators: FacadeCoordinators;
  readonly state: FacadeMutableState;
  isReadOnly(): boolean;
  assertStudioMode(operation: string): void;
  publish(): void;
  clearErrors(): void;
  t(
    key: TranslationKey,
    params?: Readonly<Record<string, string | number>>,
  ): string;
  getCountryDisplayName(code: string): string;
  composeCombinedAttribution(): string;
  syncMapAndAnalytics(): void;
  runEngineAnalyticsNow(customGroupByField?: string): Promise<void>;
  setPickCoordinateModeInternal(enabled: boolean): void;
  clearSpatialToolInternal(): void;
  syncSpatialOverlayToMap(): void;
  syncWaybackToMap(): void;
  syncNearbyOverlayToMap(): void;
  syncTripOverlayToMap(): void;
  rebuildOverlayDatasetsFromCache(): void;
  syncDefaultLensWeightForWorkspace(workspace: WorkspaceMetadata): void;
  focusCameraForWorkspace(workspace: WorkspaceMetadata): void;
  resolveWorkspaceIdForMutation(): string | undefined;
  recordPreviousCameraBeforeJump(): void;
  armPreviousCameraDismissTimer(): void;
  clearPreviousCameraDismissTimer(): void;
  closeMapContextMenu(): void;
  openExternalUrl(url: string): Promise<void>;
  fetchWeatherForCoordinates(
    coordinates: Coordinates,
    options?: {
      readonly targetLabel?: string | null;
      readonly openFloating?: boolean;
      readonly forceRefresh?: boolean;
    },
  ): Promise<void>;
  fetchCountryIntel(
    countryCode: CountryCode,
    topic?: CountryIntelTopic,
    options?: {
      readonly forceRefresh?: boolean;
      readonly openDrawer?: boolean;
      readonly timeWindow?: CountryIntelTimeWindow;
      readonly placeName?: string | null;
      readonly preferPlaceNews?: boolean;
    },
  ): Promise<void>;
  syncCountryIntelForLocation(params: {
    readonly countryCode?: string | null;
    readonly address?: string | null;
    readonly countryName?: string | null;
    readonly coordinates?: Coordinates | null;
    readonly placeName?: string | null;
  }): void;
  setRightDrawerTab(tab: RightDrawerTab): void;
  selectPlace(
    placeId: string | null,
    options?: { readonly flyTo?: boolean },
  ): void;
  createPlace(input: CreatePlaceInput): Promise<PlaceFeature>;
  updatePlace(id: string, input: UpdatePlaceInput): Promise<PlaceFeature>;
  switchWorkspace(workspaceId: string): Promise<void>;
  enterStoryMode(
    options?: StoryRouteBuildOptions & { readonly autoPlay?: boolean },
  ): boolean;
  pinIngestedPhoto(
    draftId: string,
    overrideCoordinates?: Coordinates,
  ): Promise<PlaceFeature>;
  handleCoordinatePicked(coordinates: Coordinates): void;
  runRadiusQueryNow(): Promise<void>;
  abortDistanceRulerRoadRoute(): void;
  runDistanceRulerRoadRoute(
    start: Coordinates,
    end: Coordinates,
  ): Promise<void>;
  resolveRandomPickPool(filteredPlaces: readonly PlaceFeature[]): {
    readonly candidates: readonly PlaceFeature[];
    readonly fromRadius: boolean;
  };
}
