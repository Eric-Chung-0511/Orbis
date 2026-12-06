import type { PlaceFeature } from "../../domain/place-schema.ts";
import type { WorldMapSnapshot } from "../../domain/types.ts";
import type { FacadeContext } from "./FacadeContext.ts";

/**
 * Layer 1 Internal Helper:
 * Centralizes immutable WorldMapSnapshot assembly, dynamic legal attribution
 * composition, and random-pick candidate pool resolution.
 */
export class SnapshotAssembler {
  private readonly ctx: FacadeContext;

  public constructor(ctx: FacadeContext) {
    this.ctx = ctx;
  }

  public composeCombinedAttribution(): string {
    const {
      basemapStyleCoordinator,
      osintFeedCoordinator,
      waybackCoordinator,
      weatherCoordinator,
    } = this.ctx.coordinators;

    const parts: string[] = [
      basemapStyleCoordinator.getAttributionText(),
      ...osintFeedCoordinator.getActiveAttributions(),
    ];
    const waybackAttr = waybackCoordinator.getAttributionText();
    if (waybackAttr) {
      parts.push(waybackAttr);
    }
    const weatherAttr = weatherCoordinator.getAttributionText();
    if (weatherAttr) {
      parts.push(weatherAttr);
    }
    return Array.from(new Set(parts)).join(" | ");
  }

  public resolveRandomPickPool(filteredPlaces: readonly PlaceFeature[]): {
    readonly candidates: readonly PlaceFeature[];
    readonly fromRadius: boolean;
  } {
    const spatial = this.ctx.coordinators.spatialToolCoordinator.getState();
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

  public buildSnapshot(): WorldMapSnapshot {
    const { coordinators, state, appMode } = this.ctx;
    const places = coordinators.placeRepository.getAllPlaces();
    const filteredPlaces = coordinators.filterCoordinator.filterPlaces(places);
    const randomPickPool = this.resolveRandomPickPool(filteredPlaces);
    const hubCountries = coordinators.countryHubRegistry.getHubCountries();
    const hubCodes = hubCountries.map((country) => country.code);
    const activeWorkspace = coordinators.workspaceManager.getActiveWorkspace();
    const analytics =
      state.latestEngineAnalytics ??
      coordinators.analyticsCoordinator.computeSummary(
        filteredPlaces,
        activeWorkspace,
      );

    const matchedSavedPlaceForInspection =
      coordinators.locationInspectCoordinator.findMatchingSavedPlace(
        state.inspectedLocation,
        places,
      );
    const nearbySavedPlacesForInspection =
      coordinators.locationInspectCoordinator.findNearbySavedPlaces(
        state.inspectedLocation,
        places,
        {
          excludePlaceId: matchedSavedPlaceForInspection?.id ?? null,
          maxRadiusMeters: 2_500,
          maxItems: 3,
        },
      );

    return {
      appMode,
      isReadOnly: appMode === "viewer",
      storageAdapterName: coordinators.workspaceManager.getStorageAdapterName(),
      locale: coordinators.localeCoordinator.getLocale(),
      translations: coordinators.localeCoordinator.getTranslations(),
      workspaces: coordinators.workspaceManager.getWorkspaces(),
      activeWorkspaceId: coordinators.workspaceManager.getActiveWorkspaceId(),
      activeWorkspace,
      visualMode: coordinators.mapCoordinator.getVisualMode(),
      basemapMode: coordinators.basemapStyleCoordinator.getBasemapMode(),
      basemapAttribution: this.composeCombinedAttribution(),
      buildings3DEnabled:
        coordinators.basemapStyleCoordinator.isBuildings3DEnabled(),
      nativePoisEnabled:
        coordinators.basemapStyleCoordinator.isNativePoisEnabled(),
      currentZoom: state.currentZoom,
      currentCenterLat: state.currentCenterLat,
      mapScaleBar: coordinators.tripPlannerCoordinator.computeScaleBar(
        state.currentZoom,
        state.currentCenterLat,
      ),
      currentPitch: state.currentPitch,
      currentBearing: state.currentBearing,
      contextMenu: state.contextMenu,
      osint: coordinators.osintFeedCoordinator.getState(),
      wayback: coordinators.waybackCoordinator.getState(),
      weather: coordinators.weatherCoordinator.getState(),
      worldClocks: coordinators.worldClockCoordinator.getState(),
      webcams: coordinators.liveWebcamCoordinator.getState(),
      deckLens: coordinators.mapCoordinator.getDeckLens(),
      deckLensConfig: coordinators.mapCoordinator.getDeckLensConfig(),
      deckHoverTooltip: state.deckHoverTooltip,
      overlayWorkspaceIds:
        coordinators.workspaceManager.getOverlayWorkspaceIds(),
      overlayDatasets: state.overlayDatasets,
      overlayComparisons: state.latestOverlayComparisons,
      queryTelemetry: state.latestTelemetry,
      viewportSyncEnabled:
        coordinators.analyticsCoordinator.isViewportSyncEnabled(),
      viewportBounds: coordinators.analyticsCoordinator.getViewportBounds(),
      analytics,
      isAnalyticsOpen: state.isAnalyticsOpen,
      rightDrawerTab: state.rightDrawerTab,
      countryIntel: state.countryIntel,
      bookmarks: coordinators.bookmarkCoordinator.getBookmarks(),
      searchHistory:
        coordinators.geocodingCoordinator.getSearchHistory?.() ?? [],
      draftLocationPrefill: state.draftLocationPrefill,
      isReverseGeocoding: state.isReverseGeocoding,
      isExportingPng: state.isExportingPng,
      lastPngExportMessage: state.lastPngExportMessage,
      spatialTool: coordinators.spatialToolCoordinator.getState(),
      timeline: coordinators.timelineCoordinator.getState(),
      photoIngestDrafts: state.photoIngestDrafts,
      isIngestingPhotos: state.isIngestingPhotos,
      places,
      filteredPlaces,
      randomPickCandidateCount: randomPickPool.candidates.length,
      lastRandomPickedPlaceId: state.lastRandomPickedPlaceId,
      isRandomPickFromRadius: randomPickPool.fromRadius,
      workspaceTracks: coordinators.workspaceManager.getActiveTracks(),
      tracksVisible: state.tracksVisible,
      selectedTrack: state.selectedTrack,
      story: coordinators.storyModeCoordinator.getState(),
      regions: coordinators.countryHubRegistry.getRegions(),
      hubCountries,
      worldCountries: coordinators.countryHubRegistry.getAllWorldCountries(),
      countryStats: coordinators.filterCoordinator.computeCountryStats(
        places,
        hubCodes,
      ),
      worldStats: coordinators.filterCoordinator.computeWorldStats(places),
      availableTags: coordinators.filterCoordinator.extractAvailableTags(places),
      availableCompanions:
        coordinators.filterCoordinator.extractAvailableCompanions(places),
      availableCountries:
        coordinators.filterCoordinator.extractAvailableCountries(
          places,
          hubCodes,
        ),
      filters: coordinators.filterCoordinator.getCriteria(),
      activeHubCode: state.activeHubCode,
      selectedPlaceId: state.selectedPlaceId,
      selectedPlace: state.selectedPlaceId
        ? (coordinators.placeRepository.getById(state.selectedPlaceId) ?? null)
        : null,
      inspectedLocation: state.inspectedLocation,
      matchedSavedPlaceForInspection,
      nearbySavedPlacesForInspection,
      transitLookup:
        coordinators.nearbyDiscoveryCoordinator.getTransitLookupState(),
      tripPlanner: coordinators.tripPlannerCoordinator.buildState(places),
      nearby: coordinators.nearbyDiscoveryCoordinator.getState(),
      userGpsLocation: state.userGpsLocation,
      userGpsAccuracyMeters: state.userGpsAccuracyMeters,
      userLocation: state.userLocation,
      previousCameraState: state.previousCameraState,
      mobileSheetCollapseToken: state.mobileSheetCollapseToken,
      editorMode: state.editorMode,
      draftCoordinates: state.draftCoordinates,
      isPickCoordinateMode: state.isPickCoordinateMode,
      projection: coordinators.mapCoordinator.getProjection(),
      isMapReady: state.isMapReady,
      isLoading: state.isLoading,
      isSaving: state.isSaving,
      errorMessage: state.errorMessage,
      validationIssues: state.validationIssues,
    };
  }
}
