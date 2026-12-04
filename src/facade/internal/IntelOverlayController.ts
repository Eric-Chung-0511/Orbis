import type {
  Coordinates,
  CountryCode,
} from "../../domain/place-schema.ts";
import type {
  CountryIntelNewsScope,
  CountryIntelTimeWindow,
  CountryIntelTopic,
  EarthquakeFeedId,
  OsintLayerId,
  OsintSelectedFeature,
  RightDrawerTab,
  StoryPlaybackSpeed,
  StoryRouteBuildOptions,
  TimelineSpeed,
  WaybackListMode,
  WebcamCategoryFilter,
} from "../../domain/types.ts";
import type {
  CreateLiveWebcamInput,
  LiveWebcamItem,
  UpdateLiveWebcamInput,
} from "../../domain/webcam-schema.ts";
import {
  WORLD_CLOCK_HUB_PRESETS,
  type CreateWorldClockInput,
  type WorldClockItem,
} from "../../domain/world-clock-schema.ts";
import type { FacadeContext } from "./FacadeContext.ts";

/**
 * Layer 1 Internal Controller:
 * Owns live country/landmark news intelligence, OSINT overlays, Esri Wayback
 * historical satellite imagery, Open-Meteo live weather, World Clock bookmarks,
 * legal public city webcams, timeline playback, and 3D Trip Story Mode.
 */
export class IntelOverlayController {
  private readonly ctx: FacadeContext;

  public constructor(ctx: FacadeContext) {
    this.ctx = ctx;
  }

  // ---- Country & Landmark Live Intel ----

  public setRightDrawerTab(tab: RightDrawerTab): void {
    const { state } = this.ctx;
    state.rightDrawerTab = tab;
    state.isAnalyticsOpen = true;
    if (
      tab === "intel" &&
      !state.countryIntel.countryCode &&
      state.activeHubCode !== "WORLD"
    ) {
      void this.fetchCountryIntel(state.activeHubCode);
    }
    this.ctx.publish();
  }

  public toggleCountryIntelDrawer(): void {
    const { state } = this.ctx;
    if (state.isAnalyticsOpen && state.rightDrawerTab === "intel") {
      state.isAnalyticsOpen = false;
      this.ctx.publish();
      return;
    }
    state.rightDrawerTab = "intel";
    state.isAnalyticsOpen = true;
    if (!state.countryIntel.countryCode && state.activeHubCode !== "WORLD") {
      void this.fetchCountryIntel(state.activeHubCode);
    }
    this.ctx.publish();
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
    const normalized = countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) {
      return;
    }

    const { coordinators, state } = this.ctx;
    const activeWorkspace = coordinators.workspaceManager.getActiveWorkspace();
    const isSameCountry = state.countryIntel.countryCode === normalized;
    const resolvedTopic: CountryIntelTopic =
      topic ??
      (isSameCountry && activeWorkspace?.themeType === "analytics"
        ? state.countryIntel.topic
        : "general");
    const resolvedTimeWindow: CountryIntelTimeWindow =
      options.timeWindow ?? state.countryIntel.timeWindow ?? "7d";
    const locale = coordinators.localeCoordinator.getLocale();
    const countryName = this.ctx.getCountryDisplayName(normalized);

    if (state.countryIntelAbortController) {
      state.countryIntelAbortController.abort();
    }
    const controller = new AbortController();
    state.countryIntelAbortController = controller;
    const seq = ++state.countryIntelSequence;

    if (options.openDrawer) {
      state.rightDrawerTab = "intel";
      state.isAnalyticsOpen = true;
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

    state.countryIntel =
      coordinators.countryIntelCoordinator.createLoadingState(request);
    this.ctx.publish();

    const result =
      await coordinators.countryIntelCoordinator.fetchCountryIntel(request);
    if (seq !== state.countryIntelSequence || controller.signal.aborted) {
      return;
    }
    if (state.countryIntelAbortController === controller) {
      state.countryIntelAbortController = null;
    }

    state.countryIntel = result;
    this.ctx.publish();
  }

  public async setCountryIntelScope(
    scope: CountryIntelNewsScope,
  ): Promise<void> {
    const { countryIntel } = this.ctx.state;
    if (!countryIntel.countryCode) {
      return;
    }
    await this.fetchCountryIntel(countryIntel.countryCode, countryIntel.topic, {
      timeWindow: countryIntel.timeWindow,
      placeName: countryIntel.requestedPlaceName,
      preferPlaceNews: scope === "place",
    });
  }

  public syncCountryIntelForLocation(params: {
    readonly countryCode?: string | null;
    readonly address?: string | null;
    readonly countryName?: string | null;
    readonly coordinates?: Coordinates | null;
    readonly placeName?: string | null;
  }): void {
    const resolvedCode =
      this.ctx.coordinators.countryIntelCoordinator.resolveLocationCountryCode({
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
    const { state } = this.ctx;
    if (!state.countryIntel.countryCode) {
      state.countryIntel = {
        ...state.countryIntel,
        topic,
      };
      this.ctx.publish();
      return;
    }
    await this.fetchCountryIntel(state.countryIntel.countryCode, topic, {
      timeWindow: state.countryIntel.timeWindow,
      placeName: state.countryIntel.requestedPlaceName,
      preferPlaceNews: state.countryIntel.newsScope === "place",
    });
  }

  public async setCountryIntelTimeWindow(
    timeWindow: CountryIntelTimeWindow,
  ): Promise<void> {
    const { state } = this.ctx;
    if (!state.countryIntel.countryCode) {
      state.countryIntel = {
        ...state.countryIntel,
        timeWindow,
      };
      this.ctx.publish();
      return;
    }
    await this.fetchCountryIntel(
      state.countryIntel.countryCode,
      state.countryIntel.topic,
      {
        timeWindow,
        placeName: state.countryIntel.requestedPlaceName,
        preferPlaceNews: state.countryIntel.newsScope === "place",
      },
    );
  }

  public refreshCountryLocalTime(): void {
    const { coordinators, state } = this.ctx;
    if (!state.countryIntel.countryCode) {
      return;
    }
    const { timeZone, localTimeText } =
      coordinators.countryIntelCoordinator.formatLocalTime(
        state.countryIntel.countryCode,
        coordinators.localeCoordinator.getLocale(),
      );
    if (
      timeZone !== state.countryIntel.timeZone ||
      localTimeText !== state.countryIntel.localTimeText
    ) {
      state.countryIntel = {
        ...state.countryIntel,
        timeZone,
        localTimeText,
      };
      this.ctx.publish();
    }
  }

  public async openExternalUrl(url: string): Promise<void> {
    try {
      await this.ctx.coordinators.countryIntelCoordinator.openExternalUrl(url);
    } catch (error) {
      console.error("[WorldMapFacade] Failed to open external URL:", error);
      this.ctx.state.errorMessage =
        error instanceof Error ? error.message : "Unable to open external link.";
      this.ctx.publish();
    }
  }

  public async openLocalNewsForCoordinates(
    coordinates: Coordinates,
  ): Promise<void> {
    const { geocodingCoordinator, localeCoordinator } = this.ctx.coordinators;
    const [lng, lat] = coordinates;
    try {
      const prefill = await geocodingCoordinator.reverseGeocode(
        lng,
        lat,
        localeCoordinator.getLocale(),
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

  // ---- Live OSINT Overlays ----

  public async toggleOsintLayer(
    layerId: OsintLayerId,
    enabled: boolean,
  ): Promise<void> {
    const { osintFeedCoordinator, mapCoordinator } = this.ctx.coordinators;
    await osintFeedCoordinator.toggleLayer(layerId, enabled);
    mapCoordinator.syncOsintOverlay(osintFeedCoordinator.getRenderData());
    this.ctx.publish();
  }

  public async setEarthquakeFeed(feed: EarthquakeFeedId): Promise<void> {
    const { osintFeedCoordinator, mapCoordinator } = this.ctx.coordinators;
    await osintFeedCoordinator.setEarthquakeFeed(feed);
    mapCoordinator.syncOsintOverlay(osintFeedCoordinator.getRenderData());
    this.ctx.publish();
  }

  public setLiveFlightsPaused(paused: boolean): void {
    this.ctx.coordinators.osintFeedCoordinator.setFlightsPaused(paused);
    this.ctx.publish();
  }

  public async refreshLiveFlights(): Promise<void> {
    const { osintFeedCoordinator, mapCoordinator } = this.ctx.coordinators;
    await osintFeedCoordinator.refreshFlights();
    mapCoordinator.syncOsintOverlay(osintFeedCoordinator.getRenderData());
    this.ctx.publish();
  }

  public selectOsintFeature(feature: OsintSelectedFeature | null): void {
    this.ctx.coordinators.osintFeedCoordinator.selectFeature(feature);
    this.ctx.publish();
  }

  // ---- Esri Wayback Historical Satellite ----

  public syncWaybackToMap(): void {
    const { waybackCoordinator, mapCoordinator } = this.ctx.coordinators;
    const state = waybackCoordinator.getState();
    mapCoordinator.syncWaybackOverlay({
      enabled: state.enabled,
      tileUrl: state.selectedRelease?.tileUrl ?? null,
      opacity: waybackCoordinator.getEffectiveOpacity(),
    });
  }

  public async setWaybackEnabled(enabled: boolean): Promise<void> {
    const { basemapStyleCoordinator, mapCoordinator, waybackCoordinator } =
      this.ctx.coordinators;
    if (enabled && basemapStyleCoordinator.getBasemapMode() === "dark") {
      const nextMode = basemapStyleCoordinator.setBasemapMode("hybrid");
      mapCoordinator.setBasemapMode(nextMode);
    }
    this.ctx.publish();
    await waybackCoordinator.setEnabled(enabled);
    this.syncWaybackToMap();
    this.ctx.publish();
  }

  public async toggleWayback(): Promise<void> {
    await this.setWaybackEnabled(
      !this.ctx.coordinators.waybackCoordinator.getState().enabled,
    );
  }

  public selectWaybackRelease(releaseNum: number): void {
    this.ctx.coordinators.waybackCoordinator.selectRelease(releaseNum);
    this.syncWaybackToMap();
    this.ctx.publish();
  }

  public setWaybackListMode(mode: WaybackListMode): void {
    this.ctx.coordinators.waybackCoordinator.setListMode(mode);
    this.syncWaybackToMap();
    this.ctx.publish();
  }

  public setWaybackOpacityPct(opacityPct: number): void {
    this.ctx.coordinators.waybackCoordinator.setOpacityPct(opacityPct);
    this.syncWaybackToMap();
    this.ctx.publish();
  }

  public setWaybackPeekLatest(peeking: boolean): void {
    this.ctx.coordinators.waybackCoordinator.setPeekingLatest(peeking);
    this.syncWaybackToMap();
    this.ctx.publish();
  }

  // ---- Open-Meteo Live Weather ----

  public async fetchWeatherForCoordinates(
    coordinates: Coordinates,
    options: {
      readonly targetLabel?: string | null;
      readonly openFloating?: boolean;
      readonly forceRefresh?: boolean;
    } = {},
  ): Promise<void> {
    const fetchPromise = this.ctx.coordinators.weatherCoordinator.fetchWeather(
      coordinates,
      options,
    );
    this.ctx.publish();
    await fetchPromise;
    this.ctx.publish();
  }

  public async inspectWeatherFromContextMenu(): Promise<void> {
    const { state } = this.ctx;
    if (!state.contextMenu) {
      return;
    }
    const coords = state.contextMenu.coordinates;
    state.contextMenu = null;
    const label = `${coords[1].toFixed(2)}°, ${coords[0].toFixed(2)}°`;
    await this.fetchWeatherForCoordinates(coords, {
      targetLabel: label,
      openFloating: true,
    });
  }

  public closeWeatherFloatingCard(): void {
    this.ctx.coordinators.weatherCoordinator.closeFloating();
    this.ctx.publish();
  }

  // ---- World Clock Bookmarks ----

  public toggleWorldClocksOpen(): void {
    this.ctx.coordinators.worldClockCoordinator.toggleOpen();
    this.ctx.publish();
  }

  public setWorldClocksOpen(open: boolean): void {
    this.ctx.coordinators.worldClockCoordinator.setOpen(open);
    this.ctx.publish();
  }

  public focusWorldClock(clockId: string): void {
    const { worldClockCoordinator, localeCoordinator, mapCoordinator } =
      this.ctx.coordinators;
    const clock = worldClockCoordinator.getById(clockId);
    if (!clock) {
      return;
    }
    const locale = localeCoordinator.getLocale();
    mapCoordinator.flyTo({
      center: [clock.lng, clock.lat],
      zoom: 10.2,
      pitch: 35,
      durationMs: 1200,
    });
    void this.fetchWeatherForCoordinates([clock.lng, clock.lat], {
      targetLabel: clock.label[locale],
      openFloating: true,
    });
    this.ctx.publish();
  }

  public getWorldClockPresets(): readonly WorldClockItem[] {
    return WORLD_CLOCK_HUB_PRESETS;
  }

  public async addWorldClock(
    input: CreateWorldClockInput,
  ): Promise<WorldClockItem> {
    this.ctx.assertStudioMode("addWorldClock");
    this.ctx.clearErrors();
    try {
      const created =
        await this.ctx.coordinators.worldClockCoordinator.addClock(input);
      this.ctx.publish();
      return created;
    } catch (error) {
      this.ctx.state.errorMessage =
        error instanceof Error ? error.message : "Failed to add world clock.";
      this.ctx.publish();
      throw error;
    }
  }

  public async addSelectedPlaceToWorldClocks(): Promise<WorldClockItem | null> {
    this.ctx.assertStudioMode("addWorldClock");
    const { coordinators, state } = this.ctx;
    const selected = state.selectedPlaceId
      ? coordinators.placeRepository.getById(state.selectedPlaceId)
      : null;
    if (!selected) {
      return null;
    }
    const [lng, lat] = selected.geometry.coordinates;
    const resolvedTimeZone =
      coordinators.weatherCoordinator.getState().data?.timeZone ||
      coordinators.countryIntelCoordinator.formatLocalTime(
        selected.properties.countryCode,
        coordinators.localeCoordinator.getLocale(),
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
    this.ctx.assertStudioMode("deleteWorldClock");
    this.ctx.clearErrors();
    try {
      const deletedId =
        await this.ctx.coordinators.worldClockCoordinator.deleteClock(id);
      this.ctx.publish();
      return deletedId;
    } catch (error) {
      this.ctx.state.errorMessage =
        error instanceof Error ? error.message : "Failed to delete world clock.";
      this.ctx.publish();
      throw error;
    }
  }

  // ---- Legal Public Live City Webcams ----

  public setWebcamsLayerEnabled(enabled: boolean): void {
    this.ctx.coordinators.liveWebcamCoordinator.setEnabled(enabled);
  }

  public setWebcamCategoryFilter(category: WebcamCategoryFilter): void {
    this.ctx.coordinators.liveWebcamCoordinator.setCategoryFilter(category);
  }

  public selectWebcam(id: string | null): void {
    const { liveWebcamCoordinator, mapCoordinator } = this.ctx.coordinators;
    const selected = liveWebcamCoordinator.selectWebcam(id);
    if (selected) {
      mapCoordinator.flyTo({
        center: [selected.lng, selected.lat],
        zoom: 11.5,
        pitch: 35,
        durationMs: 1100,
      });
    }
  }

  public refreshWebcamSnapshot(): void {
    this.ctx.coordinators.liveWebcamCoordinator.refreshSnapshotNow();
  }

  public setWebcamSnapshotPaused(paused: boolean): void {
    this.ctx.coordinators.liveWebcamCoordinator.setSnapshotPaused(paused);
  }

  public setWebcamAddModalOpen(open: boolean): void {
    if (open) {
      this.ctx.assertStudioMode("addCustomWebcam");
    }
    this.ctx.coordinators.liveWebcamCoordinator.setAddModalOpen(open);
  }

  public formatWebcamLocalTime(webcam: LiveWebcamItem): string {
    return this.ctx.coordinators.liveWebcamCoordinator.formatWebcamLocalTime(
      webcam,
      this.ctx.coordinators.localeCoordinator.getLocale(),
    );
  }

  public async addCustomWebcam(
    input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    this.ctx.assertStudioMode("addCustomWebcam");
    this.ctx.clearErrors();
    const { liveWebcamCoordinator, mapCoordinator } = this.ctx.coordinators;
    try {
      const created = await liveWebcamCoordinator.addCustomWebcam(input);
      mapCoordinator.flyTo({
        center: [created.lng, created.lat],
        zoom: 11.5,
        pitch: 35,
        durationMs: 1100,
      });
      return created;
    } catch (error) {
      this.ctx.state.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to add custom public webcam.";
      this.ctx.publish();
      throw error;
    }
  }

  public async updateWebcam(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    this.ctx.assertStudioMode("updateWebcam");
    this.ctx.clearErrors();
    try {
      return await this.ctx.coordinators.liveWebcamCoordinator.updateWebcam(
        id,
        patch,
      );
    } catch (error) {
      this.ctx.state.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to update public webcam.";
      this.ctx.publish();
      throw error;
    }
  }

  public async deleteCustomWebcam(id: string): Promise<string> {
    this.ctx.assertStudioMode("deleteCustomWebcam");
    this.ctx.clearErrors();
    try {
      return await this.ctx.coordinators.liveWebcamCoordinator.deleteCustomWebcam(
        id,
      );
    } catch (error) {
      this.ctx.state.errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to delete custom public webcam.";
      this.ctx.publish();
      throw error;
    }
  }

  // ---- Timeline Playback ----

  public setTimelineOpen(open: boolean): void {
    const { timelineCoordinator } = this.ctx.coordinators;
    timelineCoordinator.setOpen(open);
    if (!open) {
      timelineCoordinator.reset();
      this.ctx.syncMapAndAnalytics();
      void this.ctx.runEngineAnalyticsNow();
    }
    this.ctx.publish();
  }

  public toggleTimelineOpen(): void {
    const nextOpen =
      !this.ctx.coordinators.timelineCoordinator.getState().isOpen;
    this.setTimelineOpen(nextOpen);
  }

  public setTimelineYear(year: number | null): void {
    this.ctx.coordinators.timelineCoordinator.setCutoffYear(year);
    this.ctx.syncMapAndAnalytics();
    void this.ctx.runEngineAnalyticsNow();
    this.ctx.publish();
  }

  public playTimeline(): void {
    this.ctx.coordinators.timelineCoordinator.play();
    this.ctx.syncMapAndAnalytics();
    void this.ctx.runEngineAnalyticsNow();
    this.ctx.publish();
  }

  public pauseTimeline(): void {
    this.ctx.coordinators.timelineCoordinator.pause();
    this.ctx.publish();
  }

  public resetTimeline(): void {
    this.ctx.coordinators.timelineCoordinator.reset();
    this.ctx.syncMapAndAnalytics();
    void this.ctx.runEngineAnalyticsNow();
    this.ctx.publish();
  }

  public setTimelineSpeed(speed: TimelineSpeed): void {
    this.ctx.coordinators.timelineCoordinator.setSpeed(speed);
    this.ctx.publish();
  }

  // ---- Trip Route / Story Mode ----

  public enterStoryMode(
    options: StoryRouteBuildOptions & { readonly autoPlay?: boolean } = {},
  ): boolean {
    const { coordinators, state } = this.ctx;
    const places = coordinators.placeRepository.getAllPlaces();
    if (places.length < 2) {
      return false;
    }

    if (!coordinators.storyModeCoordinator.getState().isActive) {
      state.analyticsOpenBeforeStory = state.isAnalyticsOpen;
    }
    this.ctx.clearSpatialToolInternal();
    this.ctx.closeMapContextMenu();
    state.selectedTrack = null;
    state.editorMode = "closed";
    state.selectedPlaceId = null;
    coordinators.mapCoordinator.setSelectedPlaceId(null);

    const entered = coordinators.storyModeCoordinator.enter(places, options);
    if (entered) {
      state.isAnalyticsOpen = false;
      this.ctx.publish();
    }
    return entered;
  }

  public exitStoryMode(): void {
    const { coordinators, state } = this.ctx;
    if (!coordinators.storyModeCoordinator.getState().isActive) {
      return;
    }
    coordinators.storyModeCoordinator.exit();
    coordinators.mapCoordinator.clearStoryOverlay();
    if (state.analyticsOpenBeforeStory !== null) {
      state.isAnalyticsOpen = state.analyticsOpenBeforeStory;
      state.analyticsOpenBeforeStory = null;
    }
    this.ctx.publish();
  }

  public storyPlay(): void {
    this.ctx.coordinators.storyModeCoordinator.play();
  }

  public storyPause(): void {
    this.ctx.coordinators.storyModeCoordinator.pause();
  }

  public storyNext(): void {
    this.ctx.coordinators.storyModeCoordinator.next();
  }

  public storyPrev(): void {
    this.ctx.coordinators.storyModeCoordinator.prev();
  }

  public storyJumpTo(index: number): void {
    this.ctx.coordinators.storyModeCoordinator.jumpTo(index);
  }

  public setStorySpeed(speed: StoryPlaybackSpeed): void {
    this.ctx.coordinators.storyModeCoordinator.setSpeed(speed);
  }

  public toggleStoryCinemaMode(enabled?: boolean): void {
    if (typeof enabled === "boolean") {
      this.ctx.coordinators.storyModeCoordinator.setCinemaMode(enabled);
    } else {
      this.ctx.coordinators.storyModeCoordinator.toggleCinemaMode();
    }
  }

  public getStoryShareQueryString(): string {
    return this.ctx.coordinators.storyModeCoordinator.buildShareQueryString(
      this.ctx.coordinators.workspaceManager.getActiveWorkspaceId(),
    );
  }
}
