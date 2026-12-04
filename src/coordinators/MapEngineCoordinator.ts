import {
  DEFAULT_TAIWAN_OVERVIEW_CAMERA,
  GLOBAL_3D_RESET_CAMERA,
  resolveBrowserTimeZone,
  resolveGlobeResetCamera,
  resolveRegionalOverviewFromTimeZone,
} from "../domain/regional-overview.ts";
import type {
  Coordinates,
  CountryCode,
  PlaceFeature,
  PlacesFeatureCollection,
} from "../domain/place-schema.ts";
import type {
  WorkspaceTrackCollection,
  WorkspaceTrackFeature,
} from "../domain/track-schema.ts";
import type {
  BasemapMode,
  CameraTarget,
  CountryChoroplethDatum,
  DeckHoverTooltip,
  DeckLensConfig,
  DeckLensMode,
  GeocodingResult,
  LiveCameraState,
  LocaleCode,
  NearbyIntentCategory,
  NearbyOverlayRenderData,
  NearbyPoiItem,
  NearbyRadiusMeters,
  OsintOverlayRenderData,
  OsintSelectedFeature,
  OverlayWorkspaceDataset,
  PreviousCameraState,
  ProjectionMode,
  SelectedTrackInfo,
  SmartViewResetResult,
  SpatialOverlayFeatureCollection,
  StoryOverlayRenderData,
  TripOverlayRenderData,
  UserLocationState,
  ViewportBounds,
  WebcamsOverlayRenderData,
} from "../domain/types.ts";
import type {
  VisualMode,
  WorkspaceColorScheme,
  WorkspaceThemeType,
} from "../domain/workspace-schema.ts";
import {
  Building3DLayerTool,
  CameraController,
  CountryChoroplethRenderer,
  DeckGlLayerRenderer,
  InspectionPinRenderer,
  MapLanguageLocalizer,
  MapLayerRenderer,
  MapSnapshotExporter,
  MapSurface,
  NativePoiLayerTool,
  NearbyRadarLayerRenderer,
  OsintLayerRenderer,
  SatelliteBasemapLayerTool,
  SpatialOverlayRenderer,
  StoryPathAnimator,
  TripRouteLayerRenderer,
  UserLocationLayerRenderer,
  WaybackLayerTool,
  WebcamLayerRenderer,
  type CameraOrientationSnapshot,
  type CapturedMapPng,
  type CaptureMapPngParams,
  type FitToFeaturesOptions,
  type InspectionPinData,
  type MapLayerPlugin,
  type MapLocationInspectEvent,
  type WaybackOverlaySyncParams,
} from "../map/index.ts";

export interface MapInteractionCallbacks {
  readonly onPlaceSelect: (placeId: string) => void;
  readonly onTrackSelect?: (track: SelectedTrackInfo) => void;
  readonly onCountrySelect?: (
    countryCode: CountryCode,
    coordinates?: Coordinates,
  ) => void;
  readonly onCoordinatePick: (coordinates: Coordinates) => void;
  readonly onSpatialToolClick?: (coordinates: Coordinates) => void;
  readonly onMapLocationInspect?: (event: MapLocationInspectEvent) => void;
  readonly onUserLocationSelect?: (coordinates: Coordinates) => void;
  readonly onNearbyPoiSelect?: (poiId: string) => void;
  readonly onOsintFeatureSelect?: (feature: OsintSelectedFeature) => void;
  readonly onWebcamSelect?: (webcamId: string) => void;
  readonly onContextMenu?: (payload: {
    readonly coordinates: Coordinates;
    readonly screenX: number;
    readonly screenY: number;
  }) => void;
  readonly onViewportBoundsChange?: (bounds: ViewportBounds) => void;
  readonly onCameraOrientationChange?: (
    orientation: CameraOrientationSnapshot,
  ) => void;
  readonly onDeckHover?: (tooltip: DeckHoverTooltip | null) => void;
  readonly onMapReady: () => void;
  readonly onMapError: (error: Error) => void;
}

export interface MapEngineCoordinatorDeps {
  readonly surface?: MapSurface;
  readonly layerRenderer?: MapLayerRenderer;
  readonly cameraController?: CameraController;
  readonly languageLocalizer?: MapLanguageLocalizer;
  readonly choroplethRenderer?: CountryChoroplethRenderer;
  readonly deckRenderer?: DeckGlLayerRenderer;
  readonly snapshotExporter?: MapSnapshotExporter;
  readonly spatialOverlayRenderer?: SpatialOverlayRenderer;
  readonly satelliteBasemapTool?: SatelliteBasemapLayerTool;
  readonly waybackLayerTool?: WaybackLayerTool;
  readonly building3DTool?: Building3DLayerTool;
  readonly nativePoiTool?: NativePoiLayerTool;
  readonly osintLayerRenderer?: OsintLayerRenderer;
  readonly storyPathAnimator?: StoryPathAnimator;
  readonly tripRouteRenderer?: TripRouteLayerRenderer;
  readonly webcamLayerRenderer?: WebcamLayerRenderer;
  readonly inspectionPinRenderer?: InspectionPinRenderer;
  readonly nearbyRadarRenderer?: NearbyRadarLayerRenderer;
  readonly userLocationRenderer?: UserLocationLayerRenderer;
  readonly initialLocale?: LocaleCode;
}

export { DEFAULT_TAIWAN_OVERVIEW_CAMERA, GLOBAL_3D_RESET_CAMERA };

export const SMART_RESET_DOUBLE_TAP_WINDOW_MS = 6_000;
export const SMART_RESET_GPS_CITY_ZOOM = 11.5;

export interface SmartResetViewOptions {
  readonly nowMs?: number;
  readonly userGpsLocation?: Coordinates | null;
  readonly timeZone?: string | null;
}

function normalizeBearingDeltaDeg(bearing: number): number {
  const normalized = (((bearing % 360) + 540) % 360) - 180;
  return Math.abs(normalized);
}

/**
 * Layer 2 Coordinator:
 * Orchestrates MapLibre initialization, 2D data layers, offline country choropleth,
 * deck.gl 3D visual lenses (hexagon3d, heatmap, arc) + multi-workspace overlays,
 * camera transitions, viewport bbox reporting, and basemap label localization.
 */
export class MapEngineCoordinator {
  private readonly surface: MapSurface;
  private readonly layerRenderer: MapLayerRenderer;
  private readonly cameraController: CameraController;
  private readonly languageLocalizer: MapLanguageLocalizer;
  private readonly choroplethRenderer: CountryChoroplethRenderer;
  private readonly deckRenderer: DeckGlLayerRenderer;
  private readonly snapshotExporter: MapSnapshotExporter;
  private readonly spatialOverlayRenderer: SpatialOverlayRenderer;
  private readonly satelliteBasemapTool: SatelliteBasemapLayerTool;
  private readonly waybackLayerTool: WaybackLayerTool;
  private readonly building3DTool: Building3DLayerTool;
  private readonly nativePoiTool: NativePoiLayerTool;
  private readonly osintLayerRenderer: OsintLayerRenderer;
  private readonly storyPathAnimator: StoryPathAnimator;
  private readonly tripRouteRenderer: TripRouteLayerRenderer;
  private readonly webcamLayerRenderer: WebcamLayerRenderer;
  private readonly inspectionPinRenderer: InspectionPinRenderer;
  private readonly nearbyRadarRenderer: NearbyRadarLayerRenderer;
  private readonly userLocationRenderer: UserLocationLayerRenderer;
  private pendingCollection: PlacesFeatureCollection = {
    type: "FeatureCollection",
    features: [],
  };
  private visualMode: VisualMode = "both";
  private ready = false;
  private previousCameraState: PreviousCameraState | null = null;
  private lastSmartResetOverviewAtMs = 0;

  public constructor(deps: MapEngineCoordinatorDeps = {}) {
    this.surface = deps.surface ?? new MapSurface();
    this.layerRenderer = deps.layerRenderer ?? new MapLayerRenderer(this.surface);
    this.cameraController =
      deps.cameraController ?? new CameraController(this.surface);
    this.languageLocalizer =
      deps.languageLocalizer ??
      new MapLanguageLocalizer(this.surface, deps.initialLocale ?? "zh-TW");
    this.choroplethRenderer =
      deps.choroplethRenderer ?? new CountryChoroplethRenderer(this.surface);
    this.deckRenderer =
      deps.deckRenderer ?? new DeckGlLayerRenderer(this.surface);
    this.snapshotExporter =
      deps.snapshotExporter ??
      new MapSnapshotExporter(this.surface, this.deckRenderer);
    this.spatialOverlayRenderer =
      deps.spatialOverlayRenderer ?? new SpatialOverlayRenderer(this.surface);
    this.satelliteBasemapTool =
      deps.satelliteBasemapTool ??
      new SatelliteBasemapLayerTool(this.surface as never);
    this.waybackLayerTool =
      deps.waybackLayerTool ?? new WaybackLayerTool(this.surface as never);
    this.building3DTool =
      deps.building3DTool ?? new Building3DLayerTool(this.surface as never);
    this.nativePoiTool =
      deps.nativePoiTool ??
      new NativePoiLayerTool(this.surface as never, {
        initialLocale: deps.initialLocale ?? "zh-TW",
      });
    this.osintLayerRenderer =
      deps.osintLayerRenderer ?? new OsintLayerRenderer(this.surface);
    this.storyPathAnimator =
      deps.storyPathAnimator ?? new StoryPathAnimator(this.surface);
    this.tripRouteRenderer =
      deps.tripRouteRenderer ?? new TripRouteLayerRenderer(this.surface);
    this.webcamLayerRenderer =
      deps.webcamLayerRenderer ?? new WebcamLayerRenderer(this.surface);
    this.inspectionPinRenderer =
      deps.inspectionPinRenderer ?? new InspectionPinRenderer(this.surface);
    this.nearbyRadarRenderer =
      deps.nearbyRadarRenderer ?? new NearbyRadarLayerRenderer(this.surface);
    this.userLocationRenderer =
      deps.userLocationRenderer ??
      new UserLocationLayerRenderer(this.surface as never, {
        initialLocale: deps.initialLocale ?? "zh-TW",
      });
  }

  public mount(
    container: HTMLElement,
    callbacks: MapInteractionCallbacks,
    initialCamera?: CameraTarget,
  ): void {
    this.ready = false;
    this.languageLocalizer.resetTrackedLayers();
    this.satelliteBasemapTool.reset();
    this.waybackLayerTool.reset();
    this.nativePoiTool.reset();
    this.layerRenderer.bindPlaceClickHandler(callbacks.onPlaceSelect);
    if (callbacks.onTrackSelect) {
      this.layerRenderer.bindTrackClickHandler(callbacks.onTrackSelect);
    }
    if (callbacks.onCountrySelect) {
      this.choroplethRenderer.bindCountryClickHandler(callbacks.onCountrySelect);
    }
    this.cameraController.bindCoordinatePickHandler(callbacks.onCoordinatePick);
    if (callbacks.onSpatialToolClick) {
      this.cameraController.bindSpatialToolClickHandler(
        callbacks.onSpatialToolClick,
      );
    }
    if (callbacks.onMapLocationInspect) {
      this.cameraController.bindMapLocationInspectHandler(
        callbacks.onMapLocationInspect,
      );
    }
    if (callbacks.onUserLocationSelect) {
      this.userLocationRenderer.bindClickHandler(callbacks.onUserLocationSelect);
    }
    if (callbacks.onNearbyPoiSelect) {
      this.nearbyRadarRenderer.bindPoiClickHandler(callbacks.onNearbyPoiSelect);
    }
    if (callbacks.onOsintFeatureSelect) {
      this.osintLayerRenderer.bindFeatureSelectHandler(
        callbacks.onOsintFeatureSelect,
      );
    }
    if (callbacks.onWebcamSelect) {
      this.webcamLayerRenderer.bindWebcamClickHandler(callbacks.onWebcamSelect);
    }
    if (callbacks.onContextMenu) {
      this.cameraController.bindContextMenuHandler(callbacks.onContextMenu);
    }
    if (callbacks.onViewportBoundsChange) {
      this.cameraController.bindViewportBoundsHandler(
        callbacks.onViewportBoundsChange,
      );
    }
    if (callbacks.onCameraOrientationChange) {
      this.cameraController.bindCameraOrientationHandler(
        callbacks.onCameraOrientationChange,
      );
    }
    if (callbacks.onDeckHover) {
      this.deckRenderer.bindHoverHandler(callbacks.onDeckHover);
    }

    this.surface.mount(
      container,
      {
        onStyleReady: () => {
          this.ready = true;
          this.languageLocalizer.resetTrackedLayers();
          this.languageLocalizer.applyToMap();
          this.choroplethRenderer.initializeLayers();
          this.satelliteBasemapTool.initializeLayers();
          this.waybackLayerTool.initializeLayers();
          this.building3DTool.initializeLayers();
          this.nativePoiTool.initializeLayers();
          this.cameraController.applyPendingState();
          this.layerRenderer.initializeLayers(this.pendingCollection);
          this.spatialOverlayRenderer.initializeLayers();
          this.osintLayerRenderer.initializeLayers();
          this.webcamLayerRenderer.initializeLayers();
          this.storyPathAnimator.initializeLayers();
          this.tripRouteRenderer.initializeLayers();
          this.nearbyRadarRenderer.initializeLayers();
          this.inspectionPinRenderer.initializeLayers();
          this.userLocationRenderer.initializeLayers();
          this.deckRenderer.attachToMap();
          this.deckRenderer.updatePrimaryPlaces(this.pendingCollection.features);
          this.applyVisualMode();
          this.applyPinOpacityForActiveLens();
          callbacks.onMapReady();
        },
        onError: (error) => {
          callbacks.onMapError(error);
        },
      },
      initialCamera,
    );
  }

  public unmount(): void {
    this.dispose();
  }

  public dispose(): void {
    this.ready = false;
    this.languageLocalizer.resetTrackedLayers();
    this.satelliteBasemapTool.reset();
    this.waybackLayerTool.reset();
    this.nativePoiTool.reset();
    this.deckRenderer.dispose();
    this.storyPathAnimator.detach();
    this.tripRouteRenderer.detach();
    this.nearbyRadarRenderer.detach();
    this.inspectionPinRenderer.detach();
    this.userLocationRenderer.detach();
    this.webcamLayerRenderer.detach();
    this.osintLayerRenderer.detach();
    this.spatialOverlayRenderer.detach();
    this.choroplethRenderer.detach();
    this.layerRenderer.detach();
    this.cameraController.detach();
    this.surface.destroy();
  }

  public syncOsintOverlay(data: OsintOverlayRenderData): void {
    this.osintLayerRenderer.updateData(data);
  }

  public syncWebcamsOverlay(data: WebcamsOverlayRenderData): void {
    this.webcamLayerRenderer.update(data);
  }

  public syncNearbyOverlay(data: NearbyOverlayRenderData): void {
    this.nearbyRadarRenderer.update(data);
  }

  public focusNearbyRadar(anchor: Coordinates, radiusMeters: number): void {
    const targetZoom =
      radiusMeters <= 500 ? 15.6 : radiusMeters <= 1000 ? 14.6 : 13.6;
    this.cameraController.flyTo({
      center: anchor,
      zoom: targetZoom,
      pitch: 28,
      durationMs: 950,
    });
  }

  public syncStoryOverlay(data: StoryOverlayRenderData): void {
    this.storyPathAnimator.update(data);
  }

  public syncTripOverlay(data: TripOverlayRenderData): void {
    this.tripRouteRenderer.update(data);
  }

  public clearStoryOverlay(): void {
    this.storyPathAnimator.clear();
  }

  public getCurrentZoom(): number | null {
    return this.cameraController.getZoom();
  }

  public setBasemapMode(mode: BasemapMode): void {
    this.satelliteBasemapTool.setMode(mode);
    this.userLocationRenderer.ensureOverlayIntegrity();
  }

  public setUserLocation(
    coordinates: Coordinates,
    accuracyMeters?: number | null,
  ): UserLocationState | null {
    return this.userLocationRenderer.setUserLocation(coordinates, accuracyMeters);
  }

  public clearUserLocation(): void {
    this.userLocationRenderer.clear();
  }

  public getUserLocation(): UserLocationState | null {
    return this.userLocationRenderer.getUserLocation();
  }

  public syncWaybackOverlay(params: WaybackOverlaySyncParams): void {
    this.waybackLayerTool.sync(params);
  }

  public getBasemapMode(): BasemapMode {
    return this.satelliteBasemapTool.getMode();
  }

  public setBuildings3DEnabled(enabled: boolean): void {
    this.building3DTool.setEnabled(enabled);
    if (enabled) {
      const zoom = this.cameraController.getZoom();
      const pitch = this.cameraController.getPitch();
      if (zoom !== null && zoom >= 14.2) {
        if (pitch === null || pitch < 10) {
          this.cameraController.setPitch(45, 750);
        }
      } else if (zoom !== null && zoom >= 8) {
        if (typeof this.cameraController.easeToZoomAndPitch === "function") {
          this.cameraController.easeToZoomAndPitch(15.2, 50, 950);
        } else {
          this.cameraController.setPitch(45, 750);
        }
      }
    }
  }

  public flyToBuildings3DPreview(): void {
    const zoom = this.cameraController.getZoom();
    if (zoom !== null && zoom >= 5) {
      if (typeof this.cameraController.easeToZoomAndPitch === "function") {
        this.cameraController.easeToZoomAndPitch(15.5, 52, 1100);
        return;
      }
    }
    this.cameraController.flyTo({
      center: [121.5645, 25.0339],
      zoom: 15.8,
      pitch: 55,
      bearing: -20,
      durationMs: 1300,
    });
  }

  public isBuildings3DEnabled(): boolean {
    return this.building3DTool.isEnabled();
  }

  public setNativePoisEnabled(enabled: boolean): void {
    this.nativePoiTool.setEnabled(enabled);
  }

  public isNativePoisEnabled(): boolean {
    return this.nativePoiTool.isEnabled();
  }

  /**
   * Queries already-loaded OpenMapTiles vector POIs from the active MapLibre
   * viewport (zero network requests) as a local fallback when public Overpass
   * mirrors are temporarily busy.
   */
  public queryVisibleNearbyPois(params: {
    readonly anchor: Coordinates;
    readonly radiusMeters: NearbyRadiusMeters;
    readonly intent: NearbyIntentCategory;
    readonly locale: LocaleCode;
    readonly maxResults?: number;
  }): NearbyPoiItem[] {
    return this.nativePoiTool.queryVisibleNearbyPois(params);
  }

  public syncSpatialOverlay(collection: SpatialOverlayFeatureCollection): void {
    this.spatialOverlayRenderer.updateOverlay(collection);
  }

  public setSpatialToolActive(active: boolean): void {
    this.cameraController.setSpatialToolActive(active);
  }

  public syncPlaces(collection: PlacesFeatureCollection): void {
    this.pendingCollection = collection;
    this.layerRenderer.updatePlaces(collection);
    this.deckRenderer.updatePrimaryPlaces(collection.features);
  }

  public syncTracks(collection: WorkspaceTrackCollection): void {
    this.layerRenderer.updateTracks(collection);
  }

  public setTracksVisible(visible: boolean): void {
    this.layerRenderer.setTracksVisible(visible);
  }

  public fitToPlacesAndTracks(
    places: readonly PlaceFeature[],
    tracks: readonly WorkspaceTrackFeature[],
    options?: FitToFeaturesOptions,
  ): boolean {
    const coords: Coordinates[] = places.map((p) => p.geometry.coordinates);
    for (const track of tracks) {
      if (track.geometry.type === "LineString") {
        for (const pt of track.geometry.coordinates) {
          coords.push([pt[0]!, pt[1]!]);
        }
      } else {
        for (const seg of track.geometry.coordinates) {
          for (const pt of seg) {
            coords.push([pt[0]!, pt[1]!]);
          }
        }
      }
    }
    if (coords.length === 0) {
      return false;
    }
    return this.cameraController.fitToCoordinates(coords, options);
  }

  public syncOverlayPlaces(datasets: readonly OverlayWorkspaceDataset[]): void {
    this.deckRenderer.updateOverlayDatasets(datasets);
  }

  public syncChoropleth(
    data: Readonly<Record<string, CountryChoroplethDatum>>,
    themeType: WorkspaceThemeType,
    colorScheme: WorkspaceColorScheme,
  ): void {
    this.choroplethRenderer.updateCountryData(data, themeType, colorScheme);
  }

  public setDeckLens(mode: DeckLensMode): void {
    this.deckRenderer.setLensMode(mode);
    this.applyPinOpacityForActiveLens();

    if (mode === "hexagon3d") {
      const features = this.pendingCollection.features;
      const currentZoom = this.cameraController.getZoom();
      const hasVisiblePoints =
        features.length === 0 ||
        this.cameraController.hasVisibleFeaturesInViewport(features);
      const isTooCloseStreetLevel = currentZoom !== null && currentZoom > 8.5;

      if (features.length > 0 && (!hasVisiblePoints || isTooCloseStreetLevel)) {
        this.cameraController.fitToFeatures(features, {
          pitch: 48,
          maxZoom: 6.5,
          durationMs: 950,
        });
      } else {
        this.cameraController.setPitch(48, 700);
      }
    } else if (mode === "arc") {
      this.cameraController.setPitch(30, 650);
    }
  }

  public getDeckLens(): DeckLensMode {
    return this.deckRenderer.getLensMode();
  }

  public setDeckLensConfig(config: DeckLensConfig): void {
    this.deckRenderer.setLensConfig(config);
  }

  public getDeckLensConfig(): DeckLensConfig {
    return this.deckRenderer.getLensConfig();
  }

  public getPinOpacity(): number {
    return this.layerRenderer.getPinOpacity();
  }

  public setColorScheme(colorScheme: WorkspaceColorScheme): void {
    this.layerRenderer.setColorScheme(colorScheme);
  }

  public setVisualMode(mode: VisualMode): void {
    this.visualMode = mode;
    this.applyVisualMode();
  }

  public getVisualMode(): VisualMode {
    return this.visualMode;
  }

  public setSelectedPlaceId(placeId: string | null): void {
    this.layerRenderer.setSelectedPlaceId(placeId);
  }

  public flyTo(target: CameraTarget): void {
    this.cameraController.flyTo(target);
  }

  /**
   * Sets or clears the ephemeral glowing amber-gold inspection pin for search
   * selections and map-tap building inspections.
   */
  public setInspectionPin(pin: InspectionPinData | null): void {
    this.inspectionPinRenderer.setPin(pin);
  }

  public getInspectionPin(): InspectionPinData | null {
    return this.inspectionPinRenderer.getActivePin();
  }

  /**
   * Adaptive FlyTo for geocoding search results:
   * - POI / department store / restaurant / street address -> zoom 16.5, pitch 45
   * - District / suburb -> zoom 13.5, pitch 25
   * - City / country -> fit bounding box (with sensible zoom fallback when bbox is absent)
   */
  public flyToSearchResult(result: GeocodingResult): void {
    const type = result.featureType ?? "poi";
    if (type === "poi" || type === "address") {
      this.cameraController.flyTo({
        center: [result.lng, result.lat],
        zoom: 16.5,
        pitch: 45,
        durationMs: 1200,
      });
      return;
    }

    if (type === "district") {
      this.cameraController.flyTo({
        center: [result.lng, result.lat],
        zoom: 13.5,
        pitch: 25,
        durationMs: 1150,
      });
      return;
    }

    if (result.bbox) {
      const fitted = this.cameraController.fitToBounds(result.bbox, {
        maxZoom: type === "country" ? 6.5 : 12.5,
        pitch: 15,
        durationMs: 1200,
      });
      if (fitted) {
        return;
      }
    }

    this.cameraController.flyTo({
      center: [result.lng, result.lat],
      zoom: type === "country" ? 5.2 : 11.5,
      pitch: 15,
      durationMs: 1200,
    });
  }

  /**
   * Smart camera transition when the user taps an arbitrary building or street
   * on the map: smoothly centers and zooms in to at least zoom 16 when currently
   * below 15.5, or preserves the current close-up zoom (>= 16) without zooming out.
   */
  public focusMapTapLocation(coordinates: Coordinates): void {
    const currentZoom = this.cameraController.getZoom();
    const currentPitch = this.cameraController.getPitch() ?? 0;

    if (currentZoom === null || currentZoom < 15.5) {
      this.cameraController.flyTo({
        center: coordinates,
        zoom: 16,
        pitch: Math.max(currentPitch, 42),
        durationMs: 900,
      });
      return;
    }

    this.cameraController.flyTo({
      center: coordinates,
      zoom: Math.max(currentZoom, 16),
      pitch: currentPitch,
      durationMs: 650,
    });
  }

  public fitToFeatures(
    features: readonly PlaceFeature[],
    options?: FitToFeaturesOptions,
  ): boolean {
    return this.cameraController.fitToFeatures(features, options);
  }

  public fitToCoordinates(
    coordinates: readonly Coordinates[],
    options?: FitToFeaturesOptions,
  ): boolean {
    return this.cameraController.fitToCoordinates(coordinates, options);
  }

  public getLiveCameraState(): LiveCameraState {
    return this.cameraController.getLiveCameraState();
  }

  /**
   * Captures the current live camera orientation before a programmatic jump
   * (`flyTo` / `fitBounds`) so the user can return with a single tap.
   */
  public capturePreviousCameraState(
    nowMs = Date.now(),
  ): PreviousCameraState {
    const live = this.cameraController.getLiveCameraState();
    this.previousCameraState = {
      center: [live.lng, live.lat],
      zoom: live.zoom,
      bearing: live.bearing,
      pitch: live.pitch,
      capturedAtMs: nowMs,
    };
    return this.previousCameraState;
  }

  public getPreviousCameraState(): PreviousCameraState | null {
    return this.previousCameraState;
  }

  public clearPreviousCameraState(): void {
    this.previousCameraState = null;
  }

  /**
   * Smoothly flies back to the captured pre-jump camera snapshot and clears it.
   */
  public restorePreviousCameraState(): PreviousCameraState | null {
    if (!this.previousCameraState) {
      return null;
    }
    const target = this.previousCameraState;
    this.previousCameraState = null;
    this.cameraController.flyTo({
      center: target.center,
      zoom: target.zoom,
      bearing: target.bearing,
      pitch: target.pitch,
      durationMs: 950,
    });
    return target;
  }

  /**
   * Two-stage globally-aware Smart View Reset (zero API calls, zero tracking):
   * - Stage 1 ("overview"):
   *   1. Workspace has `>= 1` places -> `fitBounds` framing all places (`bearing: 0, pitch: 0`).
   *   2. Workspace has `0` places + active on-device `userGpsLocation` -> returns
   *      to the user's current city overview (`zoom: 11.5, bearing: 0, pitch: 0`).
   *   3. Workspace has `0` places + no GPS -> offline IANA timezone regional overview
   *      (e.g., Taiwan, Japan, US, Europe, Australia).
   * - Stage 2 ("globe"): When already near the Stage 1 overview (or tapped a
   *   second time within the double-tap window), smoothly zooms out to the full
   *   north-up 3D Globe (`zoom: 1.5, bearing: 0, pitch: 0`) oriented toward the
   *   user's hemisphere.
   */
  public smartResetView(
    places: readonly PlaceFeature[],
    optionsOrNowMs?: number | SmartResetViewOptions,
  ): SmartViewResetResult {
    const opts: SmartResetViewOptions =
      typeof optionsOrNowMs === "number"
        ? { nowMs: optionsOrNowMs }
        : (optionsOrNowMs ?? {});
    const nowMs = opts.nowMs ?? Date.now();
    const userGpsLocation = opts.userGpsLocation ?? null;
    const resolvedTimeZone =
      opts.timeZone !== undefined ? opts.timeZone : resolveBrowserTimeZone();

    const live = this.cameraController.getLiveCameraState();
    this.capturePreviousCameraState(nowMs);

    const isFlatNorthUp =
      normalizeBearingDeltaDeg(live.bearing) <= 10 && live.pitch <= 12;

    let isNearOverview = false;
    let overviewTarget: CameraTarget =
      resolveRegionalOverviewFromTimeZone(resolvedTimeZone);

    if (places.length >= 1) {
      let minLng = Infinity;
      let maxLng = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (const place of places) {
        const [lng, lat] = place.geometry.coordinates;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      const midLng = Number(((minLng + maxLng) / 2).toFixed(5));
      const midLat = Number(((minLat + maxLat) / 2).toFixed(5));
      overviewTarget = {
        center: [midLng, midLat],
        zoom: places.length === 1 ? 10 : 8,
        bearing: 0,
        pitch: 0,
        durationMs: 1100,
      };
      const span = Math.max(maxLng - minLng, maxLat - minLat);
      const centerTol = Math.max(0.18, span * 0.45);
      isNearOverview =
        isFlatNorthUp &&
        live.zoom > 2.4 &&
        Math.abs(live.lng - midLng) <= centerTol &&
        Math.abs(live.lat - midLat) <= centerTol;
    } else if (userGpsLocation) {
      overviewTarget = {
        center: userGpsLocation,
        zoom: SMART_RESET_GPS_CITY_ZOOM,
        bearing: 0,
        pitch: 0,
        durationMs: 1100,
      };
      isNearOverview =
        isFlatNorthUp &&
        Math.abs(live.lng - userGpsLocation[0]) <= 0.15 &&
        Math.abs(live.lat - userGpsLocation[1]) <= 0.15 &&
        Math.abs(live.zoom - SMART_RESET_GPS_CITY_ZOOM) <= 1.5;
    } else {
      isNearOverview =
        isFlatNorthUp &&
        Math.abs(live.lng - overviewTarget.center[0]) <= 2.2 &&
        Math.abs(live.lat - overviewTarget.center[1]) <= 2.2 &&
        Math.abs(live.zoom - overviewTarget.zoom) <= 1.2;
    }

    const withinDoubleTapWindow =
      this.lastSmartResetOverviewAtMs > 0 &&
      nowMs - this.lastSmartResetOverviewAtMs <= SMART_RESET_DOUBLE_TAP_WINDOW_MS;

    if ((isNearOverview || withinDoubleTapWindow) && live.zoom > 2.2) {
      this.lastSmartResetOverviewAtMs = 0;
      const globeTarget = resolveGlobeResetCamera(overviewTarget.center[0]);
      this.cameraController.flyTo(globeTarget);
      this.userLocationRenderer.updateZoomScale(globeTarget.zoom);
      return {
        stage: "globe",
        target: globeTarget,
        usedFitBounds: false,
      };
    }

    this.lastSmartResetOverviewAtMs = nowMs;

    if (places.length >= 1) {
      this.cameraController.fitToFeatures(places, {
        padding: { top: 96, bottom: 132, left: 48, right: 64 },
        bearing: 0,
        pitch: 0,
        maxZoom: 14,
        durationMs: 1100,
      });
      this.userLocationRenderer.updateZoomScale(overviewTarget.zoom);
      return {
        stage: "overview",
        target: overviewTarget,
        usedFitBounds: true,
      };
    }

    this.cameraController.flyTo(overviewTarget);
    this.userLocationRenderer.updateZoomScale(overviewTarget.zoom);
    return {
      stage: "overview",
      target: overviewTarget,
      usedFitBounds: false,
    };
  }

  public async captureCleanPng(
    params?: CaptureMapPngParams,
  ): Promise<CapturedMapPng> {
    return this.snapshotExporter.captureCleanPng(params);
  }

  public setPitch(pitch: number): void {
    this.cameraController.setPitch(pitch);
  }

  public resetNorth(): void {
    this.cameraController.resetNorth();
  }

  public zoomIn(): void {
    this.cameraController.zoomIn();
  }

  public zoomOut(): void {
    this.cameraController.zoomOut();
  }

  public setProjection(mode: ProjectionMode): void {
    this.cameraController.setProjection(mode);
    this.deckRenderer.syncProjection();
  }

  public getProjection(): ProjectionMode {
    return this.cameraController.getProjection();
  }

  public setLocale(locale: LocaleCode): void {
    this.languageLocalizer.setLocale(locale);
    this.languageLocalizer.applyToMap(locale);
    this.nativePoiTool.setLocale(locale);
    this.userLocationRenderer.setLocale(locale);
  }

  public getLocale(): LocaleCode {
    return this.languageLocalizer.getLocale();
  }

  public setPickCoordinateMode(enabled: boolean): void {
    this.cameraController.setPickCoordinateMode(enabled);
  }

  public registerLayerPlugin(plugin: MapLayerPlugin): void {
    this.layerRenderer.registerPlugin(plugin);
  }

  public isReady(): boolean {
    return this.ready;
  }

  private applyVisualMode(): void {
    const showPins = this.visualMode === "pins" || this.visualMode === "both";
    const showChoropleth =
      this.visualMode === "choropleth" || this.visualMode === "both";
    this.layerRenderer.setPinsVisible(showPins);
    this.choroplethRenderer.setVisible(showChoropleth);
  }

  private applyPinOpacityForActiveLens(): void {
    const lens = this.deckRenderer.getLensMode();
    if (lens === "hexagon3d") {
      this.layerRenderer.setPinOpacity(0.22);
    } else if (lens === "heatmap") {
      this.layerRenderer.setPinOpacity(0.35);
    } else if (lens === "arc") {
      this.layerRenderer.setPinOpacity(0.85);
    } else {
      this.layerRenderer.setPinOpacity(1);
    }
  }
}
