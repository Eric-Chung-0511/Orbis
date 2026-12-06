import type { AiGuideProgressEvent } from "../../coordinators/index.ts";
import type {
  AiGuideCommitResult,
  AiGuideImportCandidate,
  AiGuideImportResult,
  AiPlaceDetailBrief,
  AiTripAdviceResult,
  OllamaConnectionStatus,
} from "../../domain/ai-guide-schema.ts";
import type { CameraBookmark } from "../../domain/bookmark-schema.ts";
import type {
  Coordinates,
  PlaceCategory,
  PlaceFeature,
  PlaceStatus,
  VisitLogEntry,
} from "../../domain/place-schema.ts";
import type {
  ExternalPortalKind,
  GeocodingResult,
  LocaleCode,
  MapRenderedFeatureHint,
  NearbyAnchor,
  NearbyIntentCategory,
  NearbyPoiItem,
  NearbyRadiusMeters,
  PlaceStatusFilter,
  SavedNearbyPlaceItem,
  SmartViewResetResult,
  SpatialToolMode,
  TransitLookupState,
  TravelEstimate,
  TripPlannerState,
  TripTravelMode,
  UserLocationState,
} from "../../domain/types.ts";
import type { FacadeContext } from "./FacadeContext.ts";

/**
 * Layer 1 Internal Controller:
 * Owns user GPS location, location tap/search inspection, Nearby Discovery
 * radar & nearest transit lookup, Smart Day-Trip Optimizer, spatial radius
 * buffer & street-network distance ruler, random place picker, camera
 * bookmarks, two-stage Smart View Reset / Undo camera, and Sky-Eye portals.
 */
export class OutingExplorationController {
  private readonly ctx: FacadeContext;

  public constructor(ctx: FacadeContext) {
    this.ctx = ctx;
  }

  // ---- On-Demand User GPS Location ----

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

    const { coordinators, state } = this.ctx;
    const coordinates: Coordinates = [lng, lat];
    state.userGpsLocation = coordinates;

    const syncedLocation = coordinators.mapCoordinator.setUserLocation?.(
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

    state.userLocation = resolvedLocation;
    state.userGpsAccuracyMeters = resolvedLocation.accuracyMeters;

    if (state.inspectedLocation) {
      state.inspectedLocation = {
        ...state.inspectedLocation,
        distanceFromUserKm:
          coordinators.locationInspectCoordinator.computeDistanceKm(
            state.userGpsLocation,
            state.inspectedLocation.coordinates,
          ),
      };
    }

    const liveZoom = coordinators.mapCoordinator.getCurrentZoom?.();
    const baselineZoom =
      typeof liveZoom === "number" && Number.isFinite(liveZoom)
        ? liveZoom
        : state.currentZoom;
    const targetZoom = Math.max(16, baselineZoom);

    coordinators.mapCoordinator.flyTo({
      center: coordinates,
      zoom: targetZoom,
      pitch: 35,
      durationMs: 1100,
    });
    this.ctx.publish();
  }

  public inspectCurrentUserLocation(coordinates?: Coordinates): void {
    const target = coordinates ?? this.ctx.state.userGpsLocation;
    if (!target) {
      return;
    }
    this.inspectMapLocation(target, []);
  }

  // ---- Global Search & Location Inspection ----

  public async searchGlobalPlaces(
    query: string,
    options: {
      readonly debounced?: boolean;
      readonly limit?: number;
      readonly biasCenter?: Coordinates;
      readonly scope?: "viewport" | "global";
    } = {},
  ): Promise<readonly GeocodingResult[]> {
    const { localeCoordinator, geocodingCoordinator } = this.ctx.coordinators;
    const locale = localeCoordinator.getLocale();
    const limit = options.limit ?? 6;
    const biasCenter =
      options.scope === "global"
        ? undefined
        : (options.biasCenter ?? this.resolveSearchLocationBias());
    if (options.debounced) {
      return geocodingCoordinator.searchPlacesDebounced(query, locale, limit, {
        biasCenter,
      });
    }
    return geocodingCoordinator.searchPlaces(query, locale, limit, {
      biasCenter,
    });
  }

  private resolveSearchLocationBias(): Coordinates | undefined {
    const { coordinators, state } = this.ctx;
    // Current map viewport takes precedence whenever zoomed into a country/city
    // so flying to Tokyo and searching "Lumine百貨" biases to Tokyo, not home GPS.
    const camera = coordinators.mapCoordinator.getLiveCameraState();
    if (Number.isFinite(camera.zoom) && camera.zoom >= 4.5) {
      return [camera.lng, camera.lat];
    }
    if (state.userGpsLocation) {
      return state.userGpsLocation;
    }
    return undefined;
  }

  public flyToGeocodingResult(result: GeocodingResult, query?: string): void {
    this.ctx.coordinators.geocodingCoordinator.recordSearchHistory?.(
      result,
      query,
    );
    this.inspectGeocodingResult(result);
  }

  public removeSearchHistoryItem(id: string): void {
    this.ctx.coordinators.geocodingCoordinator.removeSearchHistoryItem?.(id);
    this.ctx.publish();
  }

  public clearSearchHistory(): void {
    this.ctx.coordinators.geocodingCoordinator.clearSearchHistory?.();
    this.ctx.publish();
  }

  public inspectGeocodingResult(result: GeocodingResult): void {
    const { coordinators, state } = this.ctx;
    this.ctx.clearErrors();
    this.closeMapContextMenu();
    this.ctx.setPickCoordinateModeInternal(false);
    state.selectedPlaceId = null;
    state.lastRandomPickedPlaceId = null;
    state.selectedTrack = null;
    state.editorMode = "closed";
    coordinators.mapCoordinator.setSelectedPlaceId(null);

    const locale = coordinators.localeCoordinator.getLocale();
    const initial = coordinators.locationInspectCoordinator.createFromSearchResult(
      result,
      state.userGpsLocation,
    );
    const eligibleForWiki =
      coordinators.locationInspectCoordinator.isTitleEligibleForWikipedia(
        initial,
      );
    state.inspectedLocation = {
      ...initial,
      isLoadingWiki: eligibleForWiki,
      isLoadingOsmDetails: true,
    };

    this.recordPreviousCameraBeforeJump();
    const seq = ++state.inspectionSequence;
    coordinators.mapCoordinator.setInspectionPin?.({
      coordinates: initial.coordinates,
      label: initial.title,
    });
    coordinators.mapCoordinator.flyToSearchResult?.(result);

    void this.ctx.fetchWeatherForCoordinates(initial.coordinates, {
      targetLabel: initial.title,
      openFloating: false,
    });

    this.ctx.syncCountryIntelForLocation({
      countryCode: result.countryCode,
      address: result.address ?? result.subtitle,
      coordinates: initial.coordinates,
      placeName: initial.title,
    });

    if (eligibleForWiki) {
      void this.resolveInspectionWikipedia(
        seq,
        initial.title,
        locale,
        result.countryCode,
      );
    }
    void this.resolveInspectionOsmDetails(
      seq,
      initial.coordinates,
      initial.title,
      locale,
      result.countryCode,
    );

    this.ctx.publish();
  }

  public inspectMapLocation(
    coordinates: Coordinates,
    renderedFeatures: readonly MapRenderedFeatureHint[] = [],
  ): void {
    const { coordinators, state } = this.ctx;
    if (
      state.isPickCoordinateMode ||
      coordinators.spatialToolCoordinator.isActive() ||
      coordinators.storyModeCoordinator.getState().isActive
    ) {
      return;
    }

    this.ctx.clearErrors();
    this.closeMapContextMenu();
    state.selectedPlaceId = null;
    state.lastRandomPickedPlaceId = null;
    state.selectedTrack = null;
    state.editorMode = "closed";
    coordinators.mapCoordinator.setSelectedPlaceId(null);

    const locale = coordinators.localeCoordinator.getLocale();
    const initial =
      coordinators.locationInspectCoordinator.createInitialFromMapTap(
        coordinates,
        renderedFeatures,
        locale,
        state.userGpsLocation,
      );
    state.inspectedLocation = initial;

    this.recordPreviousCameraBeforeJump();
    const seq = ++state.inspectionSequence;
    coordinators.mapCoordinator.setInspectionPin?.({
      coordinates: initial.coordinates,
      label: initial.title,
    });
    coordinators.mapCoordinator.focusMapTapLocation?.(initial.coordinates);

    void this.ctx.fetchWeatherForCoordinates(initial.coordinates, {
      targetLabel: initial.title,
      openFloating: false,
    });

    this.ctx.syncCountryIntelForLocation({
      coordinates: initial.coordinates,
      placeName: initial.matchedFeatureHint ? initial.title : null,
    });

    this.ctx.publish();

    void coordinators.geocodingCoordinator
      .reverseGeocode(coordinates[0], coordinates[1], locale)
      .then((prefill) => {
        if (seq !== state.inspectionSequence || !state.inspectedLocation) {
          return;
        }
        const merged =
          coordinators.locationInspectCoordinator.mergeReverseGeocodingResult(
            state.inspectedLocation,
            prefill,
            locale,
          );
        const eligibleForWiki =
          coordinators.locationInspectCoordinator.isTitleEligibleForWikipedia(
            merged,
          );
        state.inspectedLocation = {
          ...merged,
          isLoadingWiki: eligibleForWiki,
          isLoadingOsmDetails: true,
        };
        coordinators.mapCoordinator.setInspectionPin?.({
          coordinates: merged.coordinates,
          label: merged.title,
        });
        this.ctx.syncCountryIntelForLocation({
          countryCode: prefill?.countryCode ?? merged.countryCode,
          address: prefill?.address ?? merged.address,
          coordinates: merged.coordinates,
          placeName: merged.title,
        });
        this.ctx.publish();

        if (eligibleForWiki) {
          void this.resolveInspectionWikipedia(
            seq,
            merged.title,
            locale,
            merged.countryCode,
          );
        }
        void this.resolveInspectionOsmDetails(
          seq,
          merged.coordinates,
          merged.title,
          locale,
          merged.countryCode,
        );
      })
      .catch(() => {
        if (seq !== state.inspectionSequence || !state.inspectedLocation) {
          return;
        }
        state.inspectedLocation = {
          ...state.inspectedLocation,
          isResolvingDetails: false,
          isLoadingWiki: false,
          isLoadingOsmDetails: false,
        };
        this.ctx.publish();
      });
  }

  private async resolveInspectionWikipedia(
    seq: number,
    title: string,
    locale: LocaleCode,
    countryCode?: string,
    osmWikipediaTag?: string,
  ): Promise<void> {
    const { coordinators, state } = this.ctx;
    const summary =
      await coordinators.locationInspectCoordinator.fetchWikipediaSummary(
        title,
        locale,
        { countryCode, osmWikipediaTag },
      );
    if (seq !== state.inspectionSequence || !state.inspectedLocation) {
      return;
    }
    state.inspectedLocation = {
      ...state.inspectedLocation,
      isLoadingWiki: false,
      wikipedia: summary ?? state.inspectedLocation.wikipedia,
    };
    this.ctx.publish();
  }

  private async resolveInspectionOsmDetails(
    seq: number,
    coordinates: Coordinates,
    title: string,
    locale: LocaleCode,
    countryCode?: string,
  ): Promise<void> {
    const { coordinators, state } = this.ctx;
    try {
      const details =
        await coordinators.locationInspectCoordinator.fetchOsmVenueDetails(
          coordinates,
          title,
        );
      if (seq !== state.inspectionSequence || !state.inspectedLocation) {
        return;
      }
      const enriched =
        coordinators.locationInspectCoordinator.mergeOsmVenueDetails(
          state.inspectedLocation,
          details,
        );
      state.inspectedLocation = enriched;
      this.ctx.publish();

      // If OSM carries an explicit wikipedia tag (e.g. `ja:ルミネ`) and we don't
      // have a summary/cover photo yet, trigger a targeted Wikipedia lookup!
      if (
        details?.osmWikipediaTag &&
        !enriched.wikipedia &&
        !enriched.isLoadingWiki
      ) {
        state.inspectedLocation = {
          ...state.inspectedLocation,
          isLoadingWiki: true,
        };
        this.ctx.publish();
        void this.resolveInspectionWikipedia(
          seq,
          enriched.title,
          locale,
          countryCode ?? enriched.countryCode,
          details.osmWikipediaTag,
        );
      }
    } catch {
      if (seq !== state.inspectionSequence || !state.inspectedLocation) {
        return;
      }
      state.inspectedLocation = {
        ...state.inspectedLocation,
        isLoadingOsmDetails: false,
      };
      this.ctx.publish();
    }
  }

  public clearInspectedLocation(): void {
    const { coordinators, state } = this.ctx;
    if (!state.inspectedLocation) {
      return;
    }
    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    this.ctx.publish();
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
    this.ctx.assertStudioMode("saveInspectedLocationToWorkspace");
    const { coordinators, state } = this.ctx;
    const target = state.inspectedLocation;
    if (!target) {
      throw new Error("No inspected location is currently active.");
    }

    const title = (input.title?.trim() || target.title).trim();
    const noteBody = (input.markdownNote ?? "").trim();
    const addressLine = target.address ? target.address : "";
    const combinedNote =
      noteBody || (addressLine && addressLine !== title ? addressLine : "");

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
        ? coordinators.filterCoordinator.getLocalIsoDate(0)
        : undefined);

    let attachedImages: string[] = [];
    if (input.photoFiles && input.photoFiles.length > 0) {
      const drafts = await coordinators.photoIngestCoordinator.ingestPhotos(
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

    const created = await this.ctx.createPlace({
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

    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    this.ctx.publish();
    return created;
  }

  public openMatchedSavedPlace(placeId: string): void {
    const { coordinators, state } = this.ctx;
    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    this.ctx.selectPlace(placeId);
  }

  public openFullEditorFromInspectedLocation(): void {
    this.ctx.assertStudioMode("openFullEditorFromInspectedLocation");
    const { coordinators, state } = this.ctx;
    const target = state.inspectedLocation;
    if (!target) {
      return;
    }
    this.ctx.clearErrors();
    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    state.selectedPlaceId = null;
    coordinators.mapCoordinator.setSelectedPlaceId(null);
    state.editorMode = "create";
    state.draftCoordinates = [...target.coordinates];
    state.draftLocationPrefill = {
      title: target.title,
      address: target.address,
      countryCode: target.countryCode,
      city: target.city,
      stateOrRegion: target.stateOrRegion,
      lng: target.coordinates[0],
      lat: target.coordinates[1],
    };
    state.isReverseGeocoding = false;
    this.ctx.setPickCoordinateModeInternal(false);
    this.ctx.publish();
  }

  public openCreateDraftFromGeocodingResult(
    result: GeocodingResult,
    query?: string,
  ): void {
    this.ctx.assertStudioMode("openCreateDraftFromGeocodingResult");
    const { coordinators, state } = this.ctx;
    coordinators.geocodingCoordinator.recordSearchHistory?.(result, query);
    this.ctx.clearErrors();
    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    state.selectedPlaceId = null;
    coordinators.mapCoordinator.setSelectedPlaceId(null);
    state.editorMode = "create";
    state.draftCoordinates = [result.lng, result.lat];
    state.draftLocationPrefill = {
      title: result.title,
      address: result.address,
      countryCode: result.countryCode,
      city: result.city,
      stateOrRegion: result.stateOrRegion,
      lng: result.lng,
      lat: result.lat,
    };
    state.isReverseGeocoding = false;
    this.ctx.setPickCoordinateModeInternal(false);
    coordinators.mapCoordinator.flyToSearchResult(result);
    this.ctx.publish();
  }

  // ---- Nearby Discovery Radar & Nearest Transit ----

  public setNearbyPanelOpen(open: boolean): void {
    const { coordinators, state } = this.ctx;
    coordinators.nearbyDiscoveryCoordinator.setOpen(open);
    if (open) {
      this.closeMapContextMenu();
      state.selectedPlaceId = null;
      state.editorMode = "closed";
      coordinators.mapCoordinator.setSelectedPlaceId(null);
      if (state.inspectedLocation) {
        state.inspectionSequence += 1;
        state.inspectedLocation = null;
        coordinators.mapCoordinator.setInspectionPin?.(null);
      }
      if (!coordinators.nearbyDiscoveryCoordinator.getState().anchor) {
        const live = coordinators.mapCoordinator.getLiveCameraState();
        const coords: Coordinates = state.userGpsLocation ?? [live.lng, live.lat];
        const label = state.userGpsLocation
          ? this.ctx.t("nearby.useGpsAnchor")
          : this.ctx.t("nearby.useMapCenterAnchor");
        coordinators.nearbyDiscoveryCoordinator.setAnchor({
          coordinates: coords,
          label,
          source: state.userGpsLocation ? "gps" : "map_center",
        });
      }
    } else {
      coordinators.nearbyDiscoveryCoordinator.abortInFlight();
    }
    this.syncNearbyOverlayToMap();
    this.ctx.publish();
  }

  public toggleNearbyPanel(): void {
    const currentlyOpen =
      this.ctx.coordinators.nearbyDiscoveryCoordinator.getState().isOpen;
    this.setNearbyPanelOpen(!currentlyOpen);
  }

  public exploreNearbyFromInspectedLocation(): void {
    const { coordinators, state } = this.ctx;
    const target = state.inspectedLocation;
    if (!target) {
      return;
    }
    const anchor: NearbyAnchor = {
      coordinates: [...target.coordinates],
      label: target.title,
      source: "search",
    };
    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    state.selectedPlaceId = null;
    state.editorMode = "closed";
    coordinators.mapCoordinator.setSelectedPlaceId(null);

    coordinators.nearbyDiscoveryCoordinator.setOpen(true);
    coordinators.nearbyDiscoveryCoordinator.setAnchor(anchor);
    const nearbyState = coordinators.nearbyDiscoveryCoordinator.getState();
    coordinators.mapCoordinator.focusNearbyRadar?.(
      anchor.coordinates,
      nearbyState.radiusMeters,
    );
    this.syncNearbyOverlayToMap();
    this.ctx.publish();
  }

  public async setNearbyAnchor(
    anchor: NearbyAnchor,
    options: { readonly autoSearch?: boolean } = {},
  ): Promise<void> {
    const { coordinators, state } = this.ctx;
    if (anchor.source === "gps") {
      state.userGpsLocation = anchor.coordinates;
    }
    coordinators.nearbyDiscoveryCoordinator.setOpen(true);
    coordinators.nearbyDiscoveryCoordinator.setAnchor(anchor);
    const nearbyState = coordinators.nearbyDiscoveryCoordinator.getState();
    coordinators.mapCoordinator.focusNearbyRadar?.(
      anchor.coordinates,
      nearbyState.radiusMeters,
    );
    this.syncNearbyOverlayToMap();
    this.ctx.publish();

    if (options.autoSearch === true && nearbyState.intent !== null) {
      await this.searchNearbyPlaces();
    }
  }

  public async setNearbyIntent(
    intent: NearbyIntentCategory,
    options: { readonly debounce?: boolean } = {},
  ): Promise<void> {
    const { coordinators, state } = this.ctx;
    if (!coordinators.nearbyDiscoveryCoordinator.getState().anchor) {
      const live = coordinators.mapCoordinator.getLiveCameraState();
      const coords: Coordinates = state.userGpsLocation ?? [live.lng, live.lat];
      const label = state.userGpsLocation
        ? this.ctx.t("nearby.useGpsAnchor")
        : this.ctx.t("nearby.useMapCenterAnchor");
      coordinators.nearbyDiscoveryCoordinator.setAnchor({
        coordinates: coords,
        label,
        source: state.userGpsLocation ? "gps" : "map_center",
      });
      const nextState = coordinators.nearbyDiscoveryCoordinator.getState();
      coordinators.mapCoordinator.focusNearbyRadar?.(
        coords,
        nextState.radiusMeters,
      );
    }

    coordinators.nearbyDiscoveryCoordinator.setIntent(intent);
    this.syncNearbyOverlayToMap();
    this.ctx.publish();
    await this.searchNearbyPlaces({
      debounce: options.debounce !== false,
    });
  }

  public async setNearbyRadius(
    radiusMeters: NearbyRadiusMeters,
  ): Promise<void> {
    const { coordinators } = this.ctx;
    coordinators.nearbyDiscoveryCoordinator.setRadius(radiusMeters);
    const nearbyState = coordinators.nearbyDiscoveryCoordinator.getState();
    if (nearbyState.anchor) {
      coordinators.mapCoordinator.focusNearbyRadar?.(
        nearbyState.anchor.coordinates,
        radiusMeters,
      );
    }
    this.syncNearbyOverlayToMap();
    this.ctx.publish();
    if (
      nearbyState.anchor &&
      nearbyState.intent !== null &&
      nearbyState.hasSearched
    ) {
      await this.searchNearbyPlaces({ debounce: true });
    }
  }

  public async searchNearbyPlaces(
    options: {
      readonly forceRefresh?: boolean;
      readonly debounce?: boolean;
    } = {},
  ): Promise<void> {
    const {
      nearbyDiscoveryCoordinator,
      localeCoordinator,
      mapCoordinator,
    } = this.ctx.coordinators;
    const nearbyState = nearbyDiscoveryCoordinator.getState();
    if (!nearbyState.anchor || !nearbyState.intent) {
      return;
    }
    const locale = localeCoordinator.getLocale();
    await nearbyDiscoveryCoordinator.executeSearch(locale, {
      forceRefresh: options.forceRefresh,
      debounce: options.debounce,
      onLoadingStart: () => {
        this.ctx.publish();
      },
    });

    const outcome = nearbyDiscoveryCoordinator.getLastSearchOutcome();
    const afterState = nearbyDiscoveryCoordinator.getState();
    if (
      outcome.hadError &&
      !outcome.aborted &&
      !outcome.isOffline &&
      afterState.anchor &&
      afterState.intent &&
      outcome.requestId === afterState.activeRequestId
    ) {
      const vectorFallbackItems =
        mapCoordinator.queryVisibleNearbyPois?.({
          anchor: afterState.anchor.coordinates,
          radiusMeters: afterState.radiusMeters,
          intent: afterState.intent,
          locale,
        }) ?? [];

      if (vectorFallbackItems.length > 0) {
        nearbyDiscoveryCoordinator.applyVectorFallbackResults(
          vectorFallbackItems,
          this.ctx.t("nearby.vectorFallbackNotice"),
          outcome.requestId,
        );
      } else {
        const liveZoom = mapCoordinator.getCurrentZoom?.();
        const effectiveZoom =
          typeof liveZoom === "number" && Number.isFinite(liveZoom)
            ? liveZoom
            : this.ctx.state.currentZoom;
        if (effectiveZoom < 13.5) {
          nearbyDiscoveryCoordinator.appendZoomInGuidance(
            this.ctx.t("nearby.zoomInForFallbackHint"),
            outcome.requestId,
          );
        }
      }
    }

    this.syncNearbyOverlayToMap();
    this.ctx.publish();
  }

  public selectNearbyPoi(poiId: string): NearbyPoiItem | null {
    const { nearbyDiscoveryCoordinator, localeCoordinator } =
      this.ctx.coordinators;
    const found = nearbyDiscoveryCoordinator.selectPoi(poiId);
    if (!found) {
      return null;
    }
    this.syncNearbyOverlayToMap();
    const locale = localeCoordinator.getLocale();
    const asGeocoding = nearbyDiscoveryCoordinator.toGeocodingResult(
      found,
      locale,
    );
    this.inspectGeocodingResult(asGeocoding);
    return found;
  }

  public pickRandomNearbyPoi(): NearbyPoiItem | null {
    const { nearbyDiscoveryCoordinator, localeCoordinator } =
      this.ctx.coordinators;
    const picked = nearbyDiscoveryCoordinator.pickRandomNearby();
    if (!picked) {
      return null;
    }
    this.syncNearbyOverlayToMap();
    const locale = localeCoordinator.getLocale();
    const asGeocoding = nearbyDiscoveryCoordinator.toGeocodingResult(
      picked,
      locale,
    );
    this.inspectGeocodingResult(asGeocoding);
    return picked;
  }

  public clearNearbyDiscovery(): void {
    this.ctx.coordinators.nearbyDiscoveryCoordinator.clear();
    this.syncNearbyOverlayToMap();
    this.ctx.publish();
  }

  public syncNearbyOverlayToMap(): void {
    this.ctx.coordinators.mapCoordinator.syncNearbyOverlay?.(
      this.ctx.coordinators.nearbyDiscoveryCoordinator.getOverlayRenderData(),
    );
  }

  public async lookupNearestTransitStops(
    coordinates: Coordinates,
  ): Promise<TransitLookupState> {
    const { nearbyDiscoveryCoordinator, localeCoordinator } =
      this.ctx.coordinators;
    const locale = localeCoordinator.getLocale();
    return nearbyDiscoveryCoordinator.lookupNearestTransitStops(
      coordinates,
      locale,
      () => {
        this.ctx.publish();
      },
    );
  }

  public clearTransitLookup(): void {
    this.ctx.coordinators.nearbyDiscoveryCoordinator.clearTransitLookup();
    this.ctx.publish();
  }

  // ---- Travel Estimates, Saved Proximity Radar & Random Pick ----

  public getTravelEstimateForKm(km: number): TravelEstimate {
    return this.ctx.coordinators.tripPlannerCoordinator.estimateTravelForKm(km);
  }

  public getTravelEstimateFromRoadKm(roadKm: number): TravelEstimate {
    return this.ctx.coordinators.tripPlannerCoordinator.estimateTravelFromRoadKm(
      roadKm,
    );
  }

  public getTravelEstimateBetween(
    from: Coordinates,
    to: Coordinates,
  ): TravelEstimate {
    return this.ctx.coordinators.tripPlannerCoordinator.estimateTravelBetween(
      from,
      to,
    );
  }

  public async fetchRealRoadEstimate(
    from: Coordinates,
    to: Coordinates,
    travelMode: TripTravelMode = "walk",
  ): Promise<TravelEstimate | null> {
    const result =
      await this.ctx.coordinators.tripPlannerCoordinator.fetchTwoPointRoadRoute(
        from,
        to,
        travelMode,
      );
    return result?.estimate ?? null;
  }

  public getSavedNearbyPlaces(
    anchor: Coordinates,
    radiusMeters: number,
    statusFilter: PlaceStatusFilter = "all",
  ): SavedNearbyPlaceItem[] {
    return this.ctx.coordinators.tripPlannerCoordinator.computeSavedNearbyPlaces(
      this.ctx.coordinators.placeRepository.getAllPlaces(),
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
    const { coordinators, state } = this.ctx;
    const items = this.getSavedNearbyPlaces(anchor, radiusMeters, statusFilter);
    const inRadius = items
      .filter((item) => item.withinRadius)
      .map((item) => item.place);
    const pool =
      inRadius.length > 0 ? inRadius : items.map((item) => item.place);
    const picked = coordinators.filterCoordinator.pickRandomPlace(pool);
    if (!picked) {
      return null;
    }
    this.recordPreviousCameraBeforeJump();
    coordinators.nearbyDiscoveryCoordinator.setOpen(false);
    state.lastRandomPickedPlaceId = picked.id;
    this.ctx.selectPlace(picked.id);
    return picked;
  }

  public pickRandomPlace(): PlaceFeature | null {
    const { coordinators, state } = this.ctx;
    this.ctx.clearErrors();
    this.ctx.setPickCoordinateModeInternal(false);

    const allPlaces = coordinators.placeRepository.getAllPlaces();
    const filtered = coordinators.filterCoordinator.filterPlaces(allPlaces);
    const { candidates } = this.ctx.resolveRandomPickPool(filtered);
    const chosen = coordinators.filterCoordinator.pickRandomPlace(candidates);

    if (!chosen) {
      return null;
    }

    this.recordPreviousCameraBeforeJump();
    state.selectedPlaceId = chosen.id;
    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    state.lastRandomPickedPlaceId = chosen.id;
    state.editorMode = "view";
    state.draftCoordinates = null;
    coordinators.mapCoordinator.setSelectedPlaceId(chosen.id);
    coordinators.mapCoordinator.flyTo({
      center: chosen.geometry.coordinates,
      zoom: 13.5,
      pitch: 45,
      durationMs: 1200,
    });

    void this.ctx.fetchWeatherForCoordinates(chosen.geometry.coordinates, {
      targetLabel: chosen.properties.title,
      openFloating: false,
    });

    this.ctx.syncCountryIntelForLocation({
      countryCode: chosen.properties.countryCode,
      address: chosen.properties.city,
      coordinates: chosen.geometry.coordinates,
      placeName: chosen.properties.title,
    });

    this.ctx.publish();
    return chosen;
  }

  // ---- Smart Day-Trip Optimizer ----

  public setTripPlannerOpen(open: boolean): void {
    const { coordinators, state } = this.ctx;
    coordinators.tripPlannerCoordinator.setOpen(open);
    if (open) {
      coordinators.nearbyDiscoveryCoordinator.setOpen(false);
      state.inspectedLocation = null;
      coordinators.mapCoordinator.setInspectionPin?.(null);
      state.editorMode = "closed";
    }
    this.syncTripOverlayToMap();
    this.ctx.publish();
  }

  public toggleTripPlannerStop(placeId: string): void {
    this.ctx.coordinators.tripPlannerCoordinator.toggleStop(placeId);
    this.syncTripOverlayToMap();
    this.ctx.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public removeTripPlannerStop(placeId: string): void {
    this.ctx.coordinators.tripPlannerCoordinator.removeStop(placeId);
    this.syncTripOverlayToMap();
    this.ctx.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public moveTripPlannerStop(
    placeId: string,
    direction: "up" | "down",
  ): void {
    this.ctx.coordinators.tripPlannerCoordinator.moveStop(placeId, direction);
    this.syncTripOverlayToMap();
    this.ctx.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public setTripPlannerTravelMode(mode: TripTravelMode): void {
    this.ctx.coordinators.tripPlannerCoordinator.setTravelMode(mode);
    this.ctx.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public optimizeTripPlannerOrder(): void {
    const { placeRepository, tripPlannerCoordinator, mapCoordinator } =
      this.ctx.coordinators;
    const allPlaces = placeRepository.getAllPlaces();
    const optimized = tripPlannerCoordinator.optimizeOrder(allPlaces);
    this.syncTripOverlayToMap();
    if (optimized.length >= 2) {
      mapCoordinator.fitToFeatures(optimized, {
        maxZoom: 15.5,
        pitch: 30,
        durationMs: 900,
      });
    }
    this.ctx.publish();
    void this.refreshTripPlannerRoadRoute();
  }

  public clearTripPlanner(): void {
    this.ctx.coordinators.tripPlannerCoordinator.clear();
    this.syncTripOverlayToMap();
    this.ctx.publish();
  }

  private async refreshTripPlannerRoadRoute(): Promise<void> {
    const { placeRepository, tripPlannerCoordinator } = this.ctx.coordinators;
    const allPlaces = placeRepository.getAllPlaces();
    await tripPlannerCoordinator.refreshRoadRoute(allPlaces, () => {
      this.syncTripOverlayToMap();
      this.ctx.publish();
    });
  }

  public startStoryFromTripPlan(): boolean {
    const { coordinators, state } = this.ctx;
    const allPlaces = coordinators.placeRepository.getAllPlaces();
    const planState: TripPlannerState =
      coordinators.tripPlannerCoordinator.buildState(allPlaces);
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

    if (!coordinators.storyModeCoordinator.getState().isActive) {
      state.analyticsOpenBeforeStory = state.isAnalyticsOpen;
    }
    coordinators.tripPlannerCoordinator.setOpen(false);
    this.clearSpatialToolInternal();
    this.closeMapContextMenu();
    state.selectedTrack = null;
    state.editorMode = "closed";
    state.selectedPlaceId = null;
    coordinators.mapCoordinator.setSelectedPlaceId(null);
    state.isAnalyticsOpen = false;

    const entered = coordinators.storyModeCoordinator.enter(sequencedStops, {});
    if (entered) {
      coordinators.mapCoordinator.syncStoryOverlay(
        coordinators.storyModeCoordinator.getRenderData(),
      );
      const firstStop = coordinators.storyModeCoordinator.getState().currentStop;
      if (firstStop) {
        coordinators.mapCoordinator.flyTo(
          coordinators.storyModeCoordinator.computeCameraTargetForTransition(
            null,
            firstStop,
          ),
        );
      }
    }
    this.ctx.publish();
    return entered;
  }

  public syncTripOverlayToMap(): void {
    const { placeRepository, tripPlannerCoordinator, mapCoordinator } =
      this.ctx.coordinators;
    const allPlaces = placeRepository.getAllPlaces();
    tripPlannerCoordinator.pruneMissingStops(allPlaces);
    mapCoordinator.syncTripOverlay?.(
      tripPlannerCoordinator.buildOverlayRenderData(allPlaces),
    );
  }

  // ---- Spatial Radius Buffer & Street-Network Distance Ruler ----

  public setSpatialToolMode(mode: SpatialToolMode): void {
    if (mode !== "none") {
      this.ctx.setPickCoordinateModeInternal(false);
      this.ctx.state.pendingPhotoDraftIdForPick = null;
    }
    this.ctx.coordinators.spatialToolCoordinator.setMode(mode);
    this.syncSpatialOverlayToMap();
    this.ctx.publish();
  }

  public setSpatialRadiusKm(km: number): void {
    const { spatialToolCoordinator } = this.ctx.coordinators;
    spatialToolCoordinator.setRadiusKm(km);
    this.syncSpatialOverlayToMap();
    this.ctx.publish();
    if (
      spatialToolCoordinator.getMode() === "radius_query" &&
      spatialToolCoordinator.getState().radiusCenter
    ) {
      void this.runRadiusQueryNow();
    }
  }

  public clearSpatialTool(): void {
    this.clearSpatialToolInternal();
    this.ctx.publish();
  }

  public clearSpatialToolInternal(): void {
    this.ctx.coordinators.spatialToolCoordinator.clear();
    this.syncSpatialOverlayToMap();
  }

  public syncSpatialOverlayToMap(): void {
    const { mapCoordinator, spatialToolCoordinator } = this.ctx.coordinators;
    mapCoordinator.setSpatialToolActive(spatialToolCoordinator.isActive());
    mapCoordinator.syncSpatialOverlay(
      spatialToolCoordinator.buildOverlayGeoJson(),
    );
  }

  public resetDistanceRuler(): void {
    this.abortDistanceRulerRoadRoute();
    this.ctx.coordinators.spatialToolCoordinator.resetRuler();
    this.syncSpatialOverlayToMap();
    this.ctx.publish();
  }

  public setDistanceRulerEndpoint(
    which: "start" | "end",
    coordinates: Coordinates,
    label?: string | null,
  ): void {
    const { spatialToolCoordinator, mapCoordinator } = this.ctx.coordinators;
    const rulerState = spatialToolCoordinator.setRulerEndpoint(
      which,
      coordinates,
      label,
    );
    this.syncSpatialOverlayToMap();
    this.ctx.publish();

    if (rulerState.ruler.start && rulerState.ruler.end) {
      mapCoordinator.fitToCoordinates?.(
        [rulerState.ruler.start, rulerState.ruler.end],
        { maxZoom: 15.5, padding: 110, durationMs: 850 },
      );
      void this.runDistanceRulerRoadRoute(
        rulerState.ruler.start,
        rulerState.ruler.end,
      );
    } else {
      this.abortDistanceRulerRoadRoute();
      mapCoordinator.flyTo({
        center: coordinates,
        zoom: 15.5,
        pitch: 25,
        durationMs: 750,
      });
    }
  }

  public swapDistanceRulerEndpoints(): void {
    const rulerState =
      this.ctx.coordinators.spatialToolCoordinator.swapRulerEndpoints();
    this.syncSpatialOverlayToMap();
    this.ctx.publish();
    if (rulerState.ruler.start && rulerState.ruler.end) {
      void this.runDistanceRulerRoadRoute(
        rulerState.ruler.start,
        rulerState.ruler.end,
      );
    } else {
      this.abortDistanceRulerRoadRoute();
    }
  }

  public handleSpatialToolMapClick(coordinates: Coordinates): void {
    const { state: toolState, needsRadiusQuery } =
      this.ctx.coordinators.spatialToolCoordinator.handleMapClick(coordinates);
    this.syncSpatialOverlayToMap();
    this.ctx.publish();
    if (needsRadiusQuery) {
      this.ctx.state.rightDrawerTab = "analytics";
      this.ctx.state.isAnalyticsOpen = true;
      this.ctx.publish();
      void this.runRadiusQueryNow();
      return;
    }

    if (
      toolState.mode === "distance_ruler" &&
      toolState.ruler.start &&
      toolState.ruler.end
    ) {
      void this.runDistanceRulerRoadRoute(
        toolState.ruler.start,
        toolState.ruler.end,
      );
    } else {
      this.abortDistanceRulerRoadRoute();
    }
  }

  public abortDistanceRulerRoadRoute(): void {
    const { state } = this.ctx;
    state.rulerRoadSequence += 1;
    if (state.rulerRoadAbortController) {
      try {
        state.rulerRoadAbortController.abort();
      } catch {
        // Ignore abort errors
      }
      state.rulerRoadAbortController = null;
    }
  }

  public async runDistanceRulerRoadRoute(
    start: Coordinates,
    end: Coordinates,
  ): Promise<void> {
    const { coordinators, state } = this.ctx;
    this.abortDistanceRulerRoadRoute();
    const seq = ++state.rulerRoadSequence;
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    state.rulerRoadAbortController = controller;

    coordinators.spatialToolCoordinator.setRulerLoadingRoad(true);
    this.ctx.publish();

    const result =
      await coordinators.tripPlannerCoordinator.fetchTwoPointRoadRoute(
        start,
        end,
        "walk",
        controller?.signal,
      );

    if (seq !== state.rulerRoadSequence) {
      return;
    }
    if (state.rulerRoadAbortController === controller) {
      state.rulerRoadAbortController = null;
    }

    if (result) {
      coordinators.spatialToolCoordinator.setRulerRoadRoute(
        result.route.totalDistanceKm,
        result.route.geometry,
      );
    } else {
      coordinators.spatialToolCoordinator.setRulerRoadRoute(null, null);
    }
    this.syncSpatialOverlayToMap();
    this.ctx.publish();
  }

  public async runRadiusQueryNow(): Promise<void> {
    const { coordinators, state } = this.ctx;
    const toolState = coordinators.spatialToolCoordinator.getState();
    if (toolState.mode !== "radius_query" || !toolState.radiusCenter) {
      return;
    }

    const seq = ++state.radiusQuerySequence;
    const allPlaces = coordinators.placeRepository.getAllPlaces();
    const filtered = coordinators.filterCoordinator.filterPlaces(allPlaces);
    const activeWorkspace = coordinators.workspaceManager.getActiveWorkspace();
    const [centerLng, centerLat] = toolState.radiusCenter;

    try {
      const result = await coordinators.analyticsCoordinator.queryWithinRadius(
        filtered,
        activeWorkspace,
        centerLng,
        centerLat,
        toolState.radiusKm,
      );
      if (seq !== state.radiusQuerySequence) {
        return;
      }
      coordinators.spatialToolCoordinator.setRadiusResult(result);
      state.latestTelemetry = coordinators.analyticsCoordinator.getLastTelemetry();
      this.ctx.publish();
    } catch (error) {
      console.warn(
        "[WorldMapFacade] Radius buffer spatial query failed:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  // ---- Camera Bookmarks, Smart Reset & Undo Camera ----

  public async createCameraBookmark(name: string): Promise<CameraBookmark> {
    this.ctx.assertStudioMode("createCameraBookmark");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const camera = coordinators.mapCoordinator.getLiveCameraState();
      const created = await coordinators.bookmarkCoordinator.createBookmark({
        name: name.trim(),
        lng: camera.lng,
        lat: camera.lat,
        zoom: camera.zoom,
        pitch: camera.pitch,
        bearing: camera.bearing,
        projection: camera.projection,
        activeLens: coordinators.mapCoordinator.getDeckLens(),
        workspaceId: coordinators.workspaceManager.getActiveWorkspaceId(),
      });
      this.ctx.publish();
      return created;
    } catch (error) {
      console.error("[WorldMapFacade] Failed to create camera bookmark:", error);
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async renameCameraBookmark(
    id: string,
    name: string,
  ): Promise<CameraBookmark> {
    this.ctx.assertStudioMode("renameCameraBookmark");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const updated = await coordinators.bookmarkCoordinator.renameBookmark(
        id,
        name,
      );
      this.ctx.publish();
      return updated;
    } catch (error) {
      console.error("[WorldMapFacade] Failed to rename camera bookmark:", error);
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async deleteCameraBookmark(id: string): Promise<string> {
    this.ctx.assertStudioMode("deleteCameraBookmark");
    const { coordinators, state } = this.ctx;
    state.isSaving = true;
    this.ctx.clearErrors();
    this.ctx.publish();

    try {
      const deletedId =
        await coordinators.bookmarkCoordinator.deleteBookmark(id);
      this.ctx.publish();
      return deletedId;
    } catch (error) {
      console.error("[WorldMapFacade] Failed to delete camera bookmark:", error);
      const normalized = coordinators.workspaceManager.normalizeError(error);
      state.errorMessage = normalized.message;
      this.ctx.publish();
      throw error;
    } finally {
      state.isSaving = false;
      this.ctx.publish();
    }
  }

  public async applyCameraBookmark(id: string): Promise<void> {
    const { bookmarkCoordinator, workspaceManager, mapCoordinator } =
      this.ctx.coordinators;
    const bookmark = bookmarkCoordinator.getById(id);
    if (!bookmark) {
      return;
    }

    const activeWorkspaceId = workspaceManager.getActiveWorkspaceId();
    const hasTargetWorkspace = workspaceManager
      .getWorkspaces()
      .some((w) => w.id === bookmark.workspaceId);

    if (hasTargetWorkspace && bookmark.workspaceId !== activeWorkspaceId) {
      await this.ctx.switchWorkspace(bookmark.workspaceId);
    }

    mapCoordinator.setProjection(bookmark.projection);
    mapCoordinator.setDeckLens(bookmark.activeLens);
    mapCoordinator.flyTo({
      center: [bookmark.lng, bookmark.lat],
      zoom: bookmark.zoom,
      pitch: bookmark.pitch,
      bearing: bookmark.bearing,
      durationMs: 1200,
    });
    this.ctx.publish();
  }

  public smartResetView(): SmartViewResetResult {
    const { coordinators, state } = this.ctx;
    this.ctx.clearErrors();
    this.closeMapContextMenu();
    this.ctx.setPickCoordinateModeInternal(false);
    state.inspectionSequence += 1;
    state.inspectedLocation = null;
    coordinators.mapCoordinator.setInspectionPin?.(null);
    state.selectedPlaceId = null;
    state.lastRandomPickedPlaceId = null;
    state.selectedTrack = null;
    state.editorMode = "closed";
    coordinators.mapCoordinator.setSelectedPlaceId?.(null);
    coordinators.nearbyDiscoveryCoordinator.setOpen(false);
    state.mobileSheetCollapseToken += 1;

    const places = coordinators.placeRepository.getAllPlaces();
    const result = coordinators.mapCoordinator.smartResetView(places, {
      userGpsLocation: state.userGpsLocation,
    });
    state.previousCameraState =
      coordinators.mapCoordinator.getPreviousCameraState?.() ?? null;
    if (state.previousCameraState) {
      this.armPreviousCameraDismissTimer();
    }
    state.currentBearing = 0;
    state.currentPitch = 0;
    this.ctx.publish();
    return result;
  }

  public restorePreviousCamera(): boolean {
    const { coordinators, state } = this.ctx;
    this.clearPreviousCameraDismissTimer();
    const restored =
      coordinators.mapCoordinator.restorePreviousCameraState?.() ?? null;
    state.previousCameraState = null;
    if (restored) {
      state.currentBearing = Math.round(restored.bearing);
      state.currentPitch = Math.round(restored.pitch);
    }
    this.ctx.publish();
    return restored !== null;
  }

  public dismissPreviousCameraUndo(): void {
    const { coordinators, state } = this.ctx;
    this.clearPreviousCameraDismissTimer();
    coordinators.mapCoordinator.clearPreviousCameraState?.();
    if (state.previousCameraState !== null) {
      state.previousCameraState = null;
      this.ctx.publish();
    }
  }

  public recordPreviousCameraBeforeJump(): void {
    const { coordinators, state } = this.ctx;
    const captured =
      coordinators.mapCoordinator.capturePreviousCameraState?.() ?? null;
    if (!captured) {
      return;
    }
    state.previousCameraState = captured;
    this.armPreviousCameraDismissTimer();
  }

  public armPreviousCameraDismissTimer(): void {
    const { coordinators, state } = this.ctx;
    this.clearPreviousCameraDismissTimer();
    state.previousCameraDismissTimer = setTimeout(() => {
      state.previousCameraDismissTimer = null;
      coordinators.mapCoordinator.clearPreviousCameraState?.();
      if (state.previousCameraState !== null) {
        state.previousCameraState = null;
        this.ctx.publish();
      }
    }, 12_000);
  }

  public clearPreviousCameraDismissTimer(): void {
    const { state } = this.ctx;
    if (state.previousCameraDismissTimer !== null) {
      clearTimeout(state.previousCameraDismissTimer);
      state.previousCameraDismissTimer = null;
    }
  }

  // ---- Sky-Eye Context Menu & External Portals ----

  public openMapContextMenu(
    coordinates: Coordinates,
    screenX: number,
    screenY: number,
  ): void {
    try {
      const portals =
        this.ctx.coordinators.basemapStyleCoordinator.buildExternalPortals(
          coordinates,
        );
      this.ctx.state.contextMenu = {
        coordinates,
        screenX,
        screenY,
        portals,
      };
      this.ctx.publish();
    } catch (error) {
      console.warn(
        "[WorldMapFacade] Ignored context menu for invalid coordinates:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  public closeMapContextMenu(): void {
    if (!this.ctx.state.contextMenu) {
      return;
    }
    this.ctx.state.contextMenu = null;
    this.ctx.publish();
  }

  public async openExternalPortal(
    kind: ExternalPortalKind,
    coordinates?: Coordinates,
    placeName?: string,
  ): Promise<void> {
    const { coordinators, state } = this.ctx;
    const targetCoords = coordinates ?? state.contextMenu?.coordinates;
    if (!targetCoords) {
      return;
    }
    const url = coordinators.basemapStyleCoordinator.buildExternalPortalUrl(
      kind,
      targetCoords,
      placeName,
    );
    state.contextMenu = null;
    this.ctx.publish();
    await this.ctx.openExternalUrl(url);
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
    const url =
      this.ctx.coordinators.basemapStyleCoordinator.buildExternalPortalUrl(
        kind,
        coordinates,
        placeName,
      );
    await this.ctx.openExternalUrl(url);
  }

  public openCreateDraftFromContextMenu(): void {
    this.ctx.assertStudioMode("openCreateDraftFromContextMenu");
    const { state } = this.ctx;
    if (!state.contextMenu) {
      return;
    }
    const coords = state.contextMenu.coordinates;
    state.contextMenu = null;
    this.ctx.handleCoordinatePicked(coords);
  }

  // ---- Optional Local Ollama AI Guide Import (Desktop Studio Only) ----

  public isLocalAiSupported(): boolean {
    return (
      this.ctx.appMode === "studio" &&
      this.ctx.coordinators.aiGuideImportCoordinator.isSupportedRuntime()
    );
  }

  public async probeLocalOllama(): Promise<OllamaConnectionStatus> {
    if (!this.isLocalAiSupported()) {
      return {
        available: false,
        models: [],
        selectedModel: null,
        errorMessage:
          "Local Ollama AI integration is only available in desktop Studio mode.",
      };
    }
    return this.ctx.coordinators.aiGuideImportCoordinator.probeLocalOllama();
  }

  public setPreferredOllamaModel(modelName: string): void {
    this.ctx.coordinators.aiGuideImportCoordinator.setPreferredModel(modelName);
  }

  public async extractTravelGuideWithOllama(input: {
    readonly model: string;
    readonly text: string;
    readonly imagesBase64?: readonly string[];
    readonly regionHint?: string;
    readonly onProgress?: (event: AiGuideProgressEvent) => void;
  }): Promise<AiGuideImportResult> {
    this.ctx.assertStudioMode("extractTravelGuideWithOllama");
    const { coordinators } = this.ctx;
    const locale = coordinators.localeCoordinator.getLocale();
    const existingPlaces = coordinators.placeRepository.getAllPlaces();
    const camera = coordinators.mapCoordinator.getLiveCameraState();
    const viewportCenter: Coordinates | undefined =
      Number.isFinite(camera.zoom) && camera.zoom >= 4.5
        ? [camera.lng, camera.lat]
        : undefined;

    return coordinators.aiGuideImportCoordinator.extractAndGeocodeGuide({
      model: input.model,
      text: input.text,
      imagesBase64: input.imagesBase64,
      locale,
      existingPlaces,
      viewportCenter,
      regionHint: input.regionHint,
      searchPlaces: (query, loc, limit, biasCenter) =>
        coordinators.geocodingCoordinator.searchPlaces(query, loc, limit, {
          biasCenter,
        }),
      onProgress: input.onProgress,
    });
  }

  public async retryAiGuideCandidateGeocode(
    queryText: string,
    regionContext?: string,
  ): Promise<readonly GeocodingResult[]> {
    const { coordinators } = this.ctx;
    const locale = coordinators.localeCoordinator.getLocale();
    const camera = coordinators.mapCoordinator.getLiveCameraState();
    const viewportCenter: Coordinates | undefined =
      Number.isFinite(camera.zoom) && camera.zoom >= 4.5
        ? [camera.lng, camera.lat]
        : undefined;

    return coordinators.aiGuideImportCoordinator.retryGeocodeCandidate({
      queryText,
      regionContext,
      viewportCenter,
      locale,
      searchPlaces: (query, loc, limit, biasCenter) =>
        coordinators.geocodingCoordinator.searchPlaces(query, loc, limit, {
          biasCenter,
        }),
    });
  }

  public async commitAiGuideImportCandidates(
    candidates: readonly AiGuideImportCandidate[],
  ): Promise<AiGuideCommitResult> {
    this.ctx.assertStudioMode("commitAiGuideImportCandidates");
    const created: PlaceFeature[] = [];
    let skippedCount = 0;

    for (const candidate of candidates) {
      if (!candidate.selected) {
        skippedCount += 1;
        continue;
      }
      const chosenHit =
        candidate.geocodeCandidates[candidate.selectedCandidateIndex] ??
        candidate.geocodeCandidates[0];
      if (!chosenHit) {
        skippedCount += 1;
        continue;
      }

      const tags: string[] = ["AI攻略匯入"];
      if (candidate.suggestedDay !== undefined) {
        tags.push(`Day ${candidate.suggestedDay}`);
      }
      if (candidate.areaHint) {
        tags.push(candidate.areaHint);
      }

      const noteLines = [
        candidate.note.trim(),
        chosenHit.address && chosenHit.address !== candidate.name
          ? chosenHit.address
          : "",
      ].filter((line) => line.length > 0);

      try {
        const place = await this.ctx.createPlace({
          title: candidate.name.trim() || chosenHit.title,
          coordinates: [chosenHit.lng, chosenHit.lat],
          status: "wishlist",
          category: candidate.category,
          countryCode: chosenHit.countryCode || "JP",
          city: chosenHit.city || candidate.areaHint || chosenHit.title,
          ...(chosenHit.stateOrRegion
            ? { stateOrRegion: chosenHit.stateOrRegion }
            : {}),
          ...(candidate.suggestedDay !== undefined
            ? { tripDay: candidate.suggestedDay }
            : {}),
          tags: Array.from(new Set(tags)),
          markdownNote: noteLines.join("\n"),
          images: [],
        });
        created.push(place);
      } catch {
        skippedCount += 1;
      }
    }

    if (created.length === 1) {
      this.ctx.coordinators.mapCoordinator.flyTo({
        center: created[0]!.geometry.coordinates,
        zoom: 15.5,
        pitch: 38,
        durationMs: 1100,
      });
    } else if (created.length > 1) {
      this.ctx.coordinators.mapCoordinator.fitToFeatures(created, {
        maxZoom: 15,
        padding: 90,
        durationMs: 1200,
      });
    }

    return {
      createdCount: created.length,
      skippedCount,
      places: created,
    };
  }

  public async analyzeItineraryWithOllama(input: {
    readonly model?: string;
    readonly places?: readonly PlaceFeature[];
    readonly activeFilterLabel?: string;
    readonly onProgress?: (event: AiGuideProgressEvent) => void;
  } = {}): Promise<AiTripAdviceResult> {
    this.ctx.assertStudioMode("analyzeItineraryWithOllama");
    const { coordinators } = this.ctx;
    const locale = coordinators.localeCoordinator.getLocale();
    const allPlaces = coordinators.placeRepository.getAllPlaces();
    const filteredPlaces = coordinators.filterCoordinator.filterPlaces(allPlaces);
    const targetPlaces =
      input.places && input.places.length > 0
        ? input.places
        : filteredPlaces.length > 0
          ? filteredPlaces
          : allPlaces;

    const weatherState = coordinators.weatherCoordinator.getState();
    let weatherSummary: string | undefined;
    if (weatherState.data && weatherState.data.forecast.length > 0) {
      const days = weatherState.data.forecast
        .slice(0, 3)
        .map(
          (d) =>
            `${d.date}: ${Math.round(d.tempMinC)}~${Math.round(d.tempMaxC)}°C (rain ${d.precipitationProbabilityPct ?? 0}%)`,
        )
        .join("; ");
      weatherSummary = `${weatherState.targetLabel ?? ""} ${Math.round(weatherState.data.temperatureC)}°C | ${days}`.trim();
    }

    const activeTag = coordinators.filterCoordinator.getCriteria().tag;
    const resolvedLabel =
      input.activeFilterLabel ?? (activeTag ? `#${activeTag}` : undefined);

    return coordinators.aiGuideImportCoordinator.adviseTripItinerary({
      model: input.model,
      targetPlaces,
      existingPlaces: allPlaces,
      activeFilterLabel: resolvedLabel,
      weatherSummary,
      locale,
      searchPlaces: (query, loc, limit, biasCenter) =>
        coordinators.geocodingCoordinator.searchPlaces(query, loc, limit, {
          biasCenter,
        }),
      onProgress: input.onProgress,
    });
  }

  public async appendAiTipToPlaceNote(
    placeId: string,
    tipText: string,
  ): Promise<PlaceFeature> {
    this.ctx.assertStudioMode("appendAiTipToPlaceNote");
    const existing = this.ctx.coordinators.placeRepository.getById(placeId);
    if (!existing) {
      throw new Error(`Place "${placeId}" was not found in the active workspace.`);
    }
    const cleanTip = tipText.trim();
    if (!cleanTip) {
      return existing;
    }
    const currentNote = existing.properties.markdownNote.trim();
    if (currentNote.includes(cleanTip)) {
      return existing;
    }
    const nextNote = currentNote
      ? `${currentNote}\n\n[AI 補充] ${cleanTip}`
      : `[AI 補充] ${cleanTip}`;
    const props = existing.properties;
    return this.ctx.updatePlace(placeId, {
      coordinates: existing.geometry.coordinates,
      title: props.title,
      countryCode: props.countryCode,
      city: props.city,
      ...(props.stateOrRegion !== undefined
        ? { stateOrRegion: props.stateOrRegion }
        : {}),
      status: props.status,
      category: props.category,
      tags: [...props.tags],
      companions: [...(props.companions ?? [])],
      visitLogs: [...(props.visitLogs ?? [])],
      ...(props.rating !== undefined ? { rating: props.rating } : {}),
      ...(props.visitedDate !== undefined
        ? { visitedDate: props.visitedDate }
        : {}),
      ...(props.tripDay !== undefined ? { tripDay: props.tripDay } : {}),
      ...(props.tripOrder !== undefined ? { tripOrder: props.tripOrder } : {}),
      markdownNote: nextNote,
      images: [...props.images],
      attributes: { ...props.attributes },
      metrics: { ...props.metrics },
    });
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
    this.ctx.assertStudioMode("enrichPlaceWithOllama");
    const { coordinators } = this.ctx;
    const locale = coordinators.localeCoordinator.getLocale();

    let nearbySavedTitles: string[] = [];
    if (input.coordinates) {
      const allPlaces = coordinators.placeRepository.getAllPlaces();
      const syntheticState = {
        id: "tmp",
        source: "search" as const,
        coordinates: input.coordinates,
        title: input.title,
        subtitle: "",
        address: input.address ?? "",
        countryCode: input.countryCode ?? "JP",
        city: input.city ?? "",
        categoryLabel: { "zh-TW": "", en: "" },
        suggestedCategory: input.category ?? ("landmark" as const),
        featureType: "poi" as const,
        isResolvingDetails: false,
        isLoadingWiki: false,
        wikipedia: null,
        distanceFromUserKm: null,
      };
      const nearby = coordinators.locationInspectCoordinator.findNearbySavedPlaces(
        syntheticState,
        allPlaces,
        { maxRadiusMeters: 2_500, maxItems: 4 },
      );
      nearbySavedTitles = nearby
        .map((n) => n.place.properties.title)
        .filter((t) => t.trim().toLowerCase() !== input.title.trim().toLowerCase());
    }

    return coordinators.aiGuideImportCoordinator.enrichSinglePlaceDetail({
      model: input.model,
      title: input.title,
      address: input.address,
      city: input.city,
      countryCode: input.countryCode,
      category: input.category,
      existingNote: input.existingNote,
      nearbySavedTitles,
      locale,
      forceRefresh: input.forceRefresh,
    });
  }
}
