import type {
  MapScaleBarSpec,
  RecommendedTravelMode,
  TravelEstimate,
  TripTravelMode,
} from "./TravelEstimateCalculator.ts";
import type { TripPlanLeg } from "./TripItineraryOptimizer.ts";

export type {
  MapScaleBarSpec,
  RecommendedTravelMode,
  TravelEstimate,
  TripTravelMode,
  TripPlanLeg,
};
import type {
  Coordinates,
  CountryCode,
  CreatePlaceInput,
  HubCountryCode,
  HubRegion,
  PlaceCategory,
  PlaceFeature,
  PlacesFeatureCollection,
  PlaceStatus,
} from "./place-schema.ts";
import type { AppMode } from "./ReadOnlyModeError.ts";
import type { CameraBookmark } from "./bookmark-schema.ts";
import type {
  WorkspaceTrackCollection,
  WorkspaceTrackFeature,
} from "./track-schema.ts";
import type { WorldClockItem } from "./world-clock-schema.ts";
import type { LiveWebcamItem, WebcamCategory } from "./webcam-schema.ts";
import type {
  BilingualText,
  ImportMergeMode,
  VisualMode,
  WorkspaceManifest,
  WorkspaceMetadata,
  WorkspaceThemeType,
} from "./workspace-schema.ts";

/**
 * Supported UI and map label locales.
 */
export const SUPPORTED_LOCALES = ["zh-TW", "en"] as const;
export type LocaleCode = (typeof SUPPORTED_LOCALES)[number];

/**
 * Strongly-typed translation keys shared across TranslationDictionary,
 * LocaleCoordinator, WorldMapFacade, and the thin React View layer.
 */
export type TranslationKey =
  | "app.title"
  | "app.mapAriaLabel"
  | "app.loadingBasemap"
  | "app.loadingPlaces"
  | "app.dismissError"
  | "locale.switchToEn"
  | "locale.switchToZhTw"
  | "locale.shortZhTw"
  | "locale.shortEn"
  | "map.projection2d"
  | "map.projection3d"
  | "map.pickBanner"
  | "map.legendVisited"
  | "map.legendWishlist"
  | "map.visualPins"
  | "map.visualChoropleth"
  | "map.visualBoth"
  | "hub.world"
  | "hub.addPlace"
  | "hub.collapseRegions"
  | "hub.expandRegions"
  | "hub.countryTooltip"
  | "region.asia"
  | "region.europe"
  | "region.americas"
  | "region.oceania"
  | "status.all"
  | "status.visited"
  | "status.wishlist"
  | "category.all"
  | "category.travel"
  | "category.cafe"
  | "category.tech_hub"
  | "category.landmark"
  | "category.personal"
  | "filter.placesCount"
  | "filter.showingCount"
  | "filter.searchPlaceholder"
  | "filter.allCountries"
  | "filter.allCategories"
  | "filter.countrySelectAria"
  | "filter.categorySelectAria"
  | "filter.resetTooltip"
  | "filter.collapseTooltip"
  | "filter.expandAria"
  | "filter.emptyState"
  | "filter.clearFilters"
  | "filter.activeDimensionBadge"
  | "filter.clearWorkspaceButton"
  | "filter.clearWorkspaceConfirmTitle"
  | "filter.clearWorkspaceConfirmBody"
  | "filter.clearWorkspaceConfirmAction"
  | "filter.markAllWishlistButton"
  | "filter.markAllWishlistConfirmTitle"
  | "filter.markAllWishlistConfirmBody"
  | "filter.markAllWishlistConfirmAction"
  | "filter.processingAction"
  | "editor.titleView"
  | "editor.titleCreate"
  | "editor.titleEdit"
  | "editor.closeAria"
  | "editor.coordinatesLabel"
  | "editor.ratingLabel"
  | "editor.unrated"
  | "editor.visitedOn"
  | "editor.fieldNotes"
  | "editor.emptyNotes"
  | "editor.updatedLabel"
  | "editor.editButton"
  | "editor.deleteButton"
  | "editor.confirmDeletePrompt"
  | "editor.confirmDeleteAction"
  | "editor.deleting"
  | "editor.cancel"
  | "editor.validationFailed"
  | "editor.formTitleLabel"
  | "editor.formTitlePlaceholder"
  | "editor.formCountryLabel"
  | "editor.formCountrySearchPlaceholder"
  | "editor.formCountryNoMatches"
  | "editor.formCityLabel"
  | "editor.formCityPlaceholder"
  | "editor.formStateLabel"
  | "editor.formStatePlaceholder"
  | "editor.formStatusLabel"
  | "editor.formCategoryLabel"
  | "editor.formCoordinatesLabel"
  | "editor.pickOnMap"
  | "editor.pickingOnMap"
  | "editor.longitudePlaceholder"
  | "editor.latitudePlaceholder"
  | "editor.formRatingLabel"
  | "editor.ratingNone"
  | "editor.rating5"
  | "editor.rating4"
  | "editor.rating3"
  | "editor.rating2"
  | "editor.rating1"
  | "editor.formVisitedDateLabel"
  | "editor.formTagsLabel"
  | "editor.formTagsPlaceholder"
  | "editor.formMarkdownNoteLabel"
  | "editor.noteTabWrite"
  | "editor.noteTabPreview"
  | "editor.formMarkdownPlaceholder"
  | "editor.attributesSection"
  | "editor.metricsSection"
  | "editor.saving"
  | "editor.saveChanges"
  | "editor.createPlace"
  | "workspace.label"
  | "workspace.switchAria"
  | "workspace.importButton"
  | "workspace.deleteTooltip"
  | "workspace.deleteConfirm"
  | "workspace.themeTravel"
  | "workspace.themeAnalytics"
  | "workspace.themeCustom"
  | "import.modalTitle"
  | "import.dropzoneTitle"
  | "import.dropzoneHint"
  | "import.chooseFile"
  | "import.fileLoaded"
  | "import.changeFile"
  | "import.targetModeLabel"
  | "import.targetNewWorkspace"
  | "import.targetAppendCurrent"
  | "import.targetReplaceCurrent"
  | "import.newWorkspaceNameLabel"
  | "import.newWorkspaceNamePlaceholder"
  | "import.newWorkspaceThemeLabel"
  | "import.mappingTitle"
  | "import.mapLongitude"
  | "import.mapLatitude"
  | "import.mapTitle"
  | "import.mapCountry"
  | "import.mapCity"
  | "import.mapState"
  | "import.mapNone"
  | "import.previewTitle"
  | "import.summaryValid"
  | "import.summaryErrors"
  | "import.rowErrorTitle"
  | "import.commitAction"
  | "import.importing"
  | "analytics.toggleButton"
  | "analytics.title"
  | "analytics.syncViewport"
  | "analytics.syncViewportHint"
  | "analytics.kpiTotalPoints"
  | "analytics.kpiCountries"
  | "analytics.kpiRegions"
  | "analytics.kpiMetricSum"
  | "analytics.kpiMetricAvg"
  | "analytics.chartRegionsTitle"
  | "analytics.chartCountriesTitle"
  | "analytics.chartDimensionTitle"
  | "analytics.crossFilterHint"
  | "analytics.clearCrossFilter"
  | "analytics.noData"
  | "analytics.overlayCompareTitle"
  | "analytics.overlayPrimaryCol"
  | "analytics.overlaySecondaryCol"
  | "analytics.telemetryEngine"
  | "lens.pins"
  | "lens.choropleth"
  | "lens.hexagon3d"
  | "lens.heatmap"
  | "lens.arc"
  | "lens.controlsTitle"
  | "lens.radiusKm"
  | "lens.elevationScale"
  | "lens.weightField"
  | "lens.weightCount"
  | "lens.tooltipPoints"
  | "lens.tooltipMetricSum"
  | "lens.tooltipSamples"
  | "overlay.sectionTitle"
  | "overlay.hint"
  | "overlay.emptyHint"
  | "overlay.clearAll"
  | "viewer.readOnlyBadge"
  | "share.button"
  | "share.modalTitle"
  | "share.selectWorkspaces"
  | "share.privateTag"
  | "share.shareableTag"
  | "share.privacySectionTitle"
  | "share.stripNotesLabel"
  | "share.stripNotesHint"
  | "share.statsOnlyLabel"
  | "share.statsOnlyHint"
  | "share.securityNotice"
  | "share.summaryLine"
  | "share.exportAction"
  | "share.exporting"
  | "share.exportSuccess"
  | "share.downloadBundleAction"
  | "share.deployGuideTitle"
  | "share.deployGuideSteps"
  | "share.desktopDataTitle"
  | "share.openDataFolder"
  | "share.exportFullBackup"
  | "share.dataFolderPathLabel"
  | "share.backupSuccess"
  | "intel.tabLabel"
  | "intel.analyticsTabLabel"
  | "intel.toggleButton"
  | "intel.title"
  | "intel.selectCountryHint"
  | "intel.localTimeLabel"
  | "intel.topicGeneral"
  | "intel.topicInfrastructure"
  | "intel.window1d"
  | "intel.window7d"
  | "intel.window30d"
  | "intel.windowRelaxedTo7d"
  | "intel.scopePlaceBadge"
  | "intel.scopeCountryBadge"
  | "intel.scopeCountryButton"
  | "intel.scopePlaceButton"
  | "intel.placeFallbackNotice"
  | "intel.timeWindowAria"
  | "intel.refreshButton"
  | "intel.cachedBadge"
  | "intel.liveBadge"
  | "intel.viewerModeNotice"
  | "intel.cloudProxyBlockedNotice"
  | "intel.openGoogleNewsButton"
  | "intel.openGoogleNewsCompact"
  | "intel.emptyHeadlines"
  | "intel.offlineError"
  | "intel.retryButton"
  | "intel.openArticleAria"
  | "intel.justNow"
  | "intel.minutesAgo"
  | "intel.hoursAgo"
  | "intel.daysAgo"
  | "search.button"
  | "search.shortcutHint"
  | "search.modalAria"
  | "search.placeholder"
  | "search.searching"
  | "search.emptyHint"
  | "search.noResults"
  | "search.offlineError"
  | "search.flyHere"
  | "search.addAsPlace"
  | "search.keyboardHint"
  | "search.recentTitle"
  | "search.clearHistory"
  | "search.removeHistoryItemAria"
  | "search.scopeViewport"
  | "search.scopeGlobal"
  | "search.scopeViewportHint"
  | "search.scopeGlobalHint"
  | "editor.autoFillingAddress"
  | "bookmarks.button"
  | "bookmarks.title"
  | "bookmarks.empty"
  | "bookmarks.saveCurrentPlaceholder"
  | "bookmarks.saveAction"
  | "bookmarks.renameTooltip"
  | "bookmarks.deleteTooltip"
  | "bookmarks.renameSave"
  | "bookmarks.applyTooltip"
  | "capture.button"
  | "capture.capturing"
  | "capture.watermarkToggle"
  | "capture.exportAction"
  | "capture.successToast"
  | "spatial.radiusButton"
  | "spatial.rulerButton"
  | "spatial.radiusPickHint"
  | "spatial.rulerPickStartHint"
  | "spatial.rulerPickEndHint"
  | "spatial.radiusTitle"
  | "spatial.radiusSliderLabel"
  | "spatial.radiusSummaryPoints"
  | "spatial.radiusDrawerBanner"
  | "spatial.radiusClearButton"
  | "spatial.rulerDistanceLabel"
  | "spatial.rulerResetButton"
  | "spatial.exitHint"
  | "timeline.toggleButton"
  | "timeline.title"
  | "timeline.play"
  | "timeline.pause"
  | "timeline.reset"
  | "timeline.allYears"
  | "timeline.upToYear"
  | "timeline.noTemporalData"
  | "timeline.pointsVisible"
  | "photo.dropOverlayTitle"
  | "photo.dropOverlayHint"
  | "photo.addPhotoButton"
  | "photo.ingesting"
  | "photo.cardTitle"
  | "photo.gpsDetected"
  | "photo.noGpsNotice"
  | "photo.pinOnMapAction"
  | "photo.pickMapLocationAction"
  | "photo.attachToSelectedAction"
  | "photo.dismissAction"
  | "photo.galleryTitle"
  | "photo.lightboxCloseAria"
  | "basemap.dark"
  | "basemap.satellite"
  | "basemap.hybrid"
  | "basemap.buildings3d"
  | "basemap.buildings3dZoomHint"
  | "basemap.buildings3dPreviewButton"
  | "basemap.nativePois"
  | "basemap.ariaGroup"
  | "contextMenu.title"
  | "contextMenu.addPlaceHere"
  | "contextMenu.googleStreetView"
  | "contextMenu.googleSatellite"
  | "contextMenu.appleMaps"
  | "contextMenu.flightRadar24"
  | "contextMenu.copyCoordinates"
  | "contextMenu.copiedToast"
  | "osint.button"
  | "osint.panelTitle"
  | "osint.nonCommercialFooter"
  | "osint.layerSolar"
  | "osint.layerSolarDesc"
  | "osint.layerEarthquakes"
  | "osint.layerEarthquakesDesc"
  | "osint.layerCables"
  | "osint.layerCablesDesc"
  | "osint.layerFlights"
  | "osint.layerFlightsDesc"
  | "osint.eqFeed45Day"
  | "osint.eqFeed25Day"
  | "osint.eqFeedSignificantMonth"
  | "osint.countBadge"
  | "osint.loading"
  | "osint.updatedAt"
  | "osint.desktopOnlyNotice"
  | "osint.flightsZoomHint"
  | "osint.flightsRateLimit"
  | "osint.flightsPause"
  | "osint.flightsResume"
  | "osint.flightsRefresh"
  | "osint.detailEqTitle"
  | "osint.detailEqMagnitude"
  | "osint.detailEqDepth"
  | "osint.detailEqTime"
  | "osint.detailEqOpenUsgs"
  | "osint.detailEqLocalNews"
  | "osint.detailFlightTitle"
  | "osint.detailFlightCountry"
  | "osint.detailFlightAltitude"
  | "osint.detailFlightSpeed"
  | "osint.detailFlightHeading"
  | "osint.detailCableTitle"
  | "osint.detailLandingTitle"
  | "camera.compassResetAria"
  | "camera.resetViewAria"
  | "camera.resetViewShort"
  | "camera.undoJumpLabel"
  | "camera.undoJumpAria"
  | "camera.undoJumpDismissAria"
  | "guide.openButtonAria"
  | "guide.mobileMenuLabel"
  | "guide.openFullFromDock"
  | "guide.modalTitle"
  | "guide.modalSubtitle"
  | "guide.closeAria"
  | "guide.tabQuickStart"
  | "guide.tabOuting"
  | "guide.tabJournal"
  | "guide.tabAdvanced"
  | "guide.heroDesc"
  | "guide.trySampleTitle"
  | "guide.trySampleDesc"
  | "guide.trySampleAction"
  | "guide.tryRulerTitle"
  | "guide.tryRulerDesc"
  | "guide.tryRulerAction"
  | "guide.pwaCardTitle"
  | "guide.pwaCardDesc"
  | "guide.pwaIosStep"
  | "guide.pwaAndroidStep"
  | "guide.pwaPrivacyNote"
  | "guide.outingPoiTitle"
  | "guide.outingPoiDesc"
  | "guide.outingGpsTitle"
  | "guide.outingGpsDesc"
  | "guide.outingRulerTitle"
  | "guide.outingRulerDesc"
  | "guide.outingRadarTitle"
  | "guide.outingRadarDesc"
  | "guide.journalVisitsTitle"
  | "guide.journalVisitsDesc"
  | "guide.journalCheckInTitle"
  | "guide.journalCheckInDesc"
  | "guide.journalImportTitle"
  | "guide.journalImportDesc"
  | "guide.journalShareTitle"
  | "guide.journalShareDesc"
  | "guide.adv3dTitle"
  | "guide.adv3dDesc"
  | "guide.advStoryTitle"
  | "guide.advStoryDesc"
  | "guide.advIntelTitle"
  | "guide.advIntelDesc"
  | "guide.advControlsTitle"
  | "guide.advControlsDesktop"
  | "guide.advControlsMobile"
  | "camera.pitchTopDown"
  | "camera.pitch3d"
  | "camera.pitchLow"
  | "camera.zoomInAria"
  | "camera.zoomOutAria"
  | "camera.helpAria"
  | "camera.helpTitle"
  | "camera.helpPan"
  | "camera.helpRotate"
  | "camera.helpContext"
  | "camera.helpShortcuts"
  | "wayback.button"
  | "wayback.title"
  | "wayback.modeYearly"
  | "wayback.modeAll"
  | "wayback.opacityLabel"
  | "wayback.peekLatest"
  | "wayback.peekingLatest"
  | "wayback.loading"
  | "wayback.offlineError"
  | "wayback.releaseCount"
  | "weather.title"
  | "weather.contextMenuAction"
  | "weather.loading"
  | "weather.cachedBadge"
  | "weather.feelsLike"
  | "weather.humidity"
  | "weather.wind"
  | "weather.forecastTitle"
  | "weather.offlineError"
  | "weather.rateLimited"
  | "weather.attribution"
  | "clock.buttonAria"
  | "clock.barTitle"
  | "clock.addButton"
  | "clock.addPresetHint"
  | "clock.addCurrentLocation"
  | "clock.deleteTooltip"
  | "clock.dayLabel"
  | "clock.nightLabel"
  | "clock.flyTooltip"
  | "import.badgeTakeoutJson"
  | "import.badgeTakeoutCsv"
  | "import.badgeGpx"
  | "import.badgeKml"
  | "import.badgeGeoJson"
  | "import.badgeCsv"
  | "import.takeoutLocatedCount"
  | "import.takeoutPendingCount"
  | "import.takeoutStartGeocode"
  | "import.takeoutCancelGeocode"
  | "import.takeoutGeocodeProgress"
  | "import.takeoutGeocodeHint"
  | "import.takeoutSkipUnlocated"
  | "import.deduplicateLabel"
  | "import.deduplicateHint"
  | "import.trackEndpointsLabel"
  | "import.tracksSummary"
  | "import.commitTracksAndPlaces"
  | "tracks.toggleVisible"
  | "tracks.detailTitle"
  | "tracks.distanceLabel"
  | "tracks.elevationGainLabel"
  | "tracks.pointsLabel"
  | "tracks.formatLabel"
  | "tracks.countBadge"
  | "tracks.loadedSummary"
  | "tracks.clearButton"
  | "tracks.clearConfirmTitle"
  | "tracks.clearConfirmBody"
  | "tracks.clearConfirmAction"
  | "editor.formTripDayLabel"
  | "editor.formTripOrderLabel"
  | "editor.tripDayBadge"
  | "story.enterButton"
  | "story.needTwoPlacesHint"
  | "story.exitButton"
  | "story.playButton"
  | "story.pauseButton"
  | "story.replayButton"
  | "story.prevButton"
  | "story.nextButton"
  | "story.speedSlow"
  | "story.speedNormal"
  | "story.speedFast"
  | "story.cinemaModeOn"
  | "story.cinemaModeOff"
  | "story.stopCounter"
  | "story.dayBadge"
  | "story.segmentDistance"
  | "story.totalDistance"
  | "story.startStopLabel"
  | "story.copyShareLink"
  | "story.shareLinkCopied"
  | "story.shortcutsHint"
  | "story.filterAll"
  | "webcam.layerTitle"
  | "webcam.layerDesc"
  | "webcam.categoryAll"
  | "webcam.categoryCity"
  | "webcam.categoryScenic"
  | "webcam.categoryTraffic"
  | "webcam.categoryHarbor"
  | "webcam.categoryNature"
  | "webcam.openOfficialBrowser"
  | "webcam.fallbackHint"
  | "webcam.attributionLabel"
  | "webcam.complianceNotice"
  | "webcam.localTimeLabel"
  | "webcam.snapshotAutoRefresh"
  | "webcam.snapshotRefreshNow"
  | "webcam.snapshotPause"
  | "webcam.snapshotResume"
  | "webcam.portalNotice"
  | "webcam.editUrlButton"
  | "webcam.addCustomButton"
  | "webcam.deleteCustomButton"
  | "webcam.customBadge"
  | "webcam.saveButton"
  | "webcam.cancelButton"
  | "webcam.formTitleAdd"
  | "webcam.formTitleEdit"
  | "webcam.formNameZh"
  | "webcam.formNameEn"
  | "webcam.formCity"
  | "webcam.formCountry"
  | "webcam.formCategory"
  | "webcam.formFeedType"
  | "webcam.formStreamUrl"
  | "webcam.formSourcePageUrl"
  | "webcam.formAttribution"
  | "webcam.formLng"
  | "webcam.formLat"
  | "webcam.formUseMapCenter"
  | "webcam.feedYoutube"
  | "webcam.feedSnapshot"
  | "webcam.feedExternalPortal"
  | "webcam.closeAria"
  | "randomPick.button"
  | "randomPick.emptyTooltip"
  | "randomPick.radiusScopeHint"
  | "randomPick.pickedBanner"
  | "randomPick.pickAgain"
  | "nav.googleMapsDirections"
  | "nav.appleMapsDirections"
  | "mobile.sheetAria"
  | "mobile.dragHandleAria"
  | "mobile.expandSheet"
  | "mobile.collapseSheet"
  | "mobile.moreToolsAria"
  | "mobile.mapControlsAria"
  | "mobile.placesTitle"
  | "mobile.placesCountShort"
  | "mobile.readOnlyShort"
  | "mobile.layersDailySection"
  | "mobile.layersAdvancedToggle"
  | "mobile.layersAdvancedActiveBadge"
  | "panel.minimizeButton"
  | "panel.expandPlacesTooltip"
  | "panel.expandAnalyticsTooltip"
  | "panel.expandIntelTooltip"
  | "panel.expandIntelWithCountryTooltip"
  | "panel.expandPlaceDetailTooltip"
  | "panel.expandPlaceEditorTooltip"
  | "panel.rightDockAria"
  | "gps.locateAria"
  | "gps.locating"
  | "gps.unavailableError"
  | "gps.permissionDeniedError"
  | "gps.youAreHere"
  | "gps.markerAria"
  | "quickAdd.buttonShort"
  | "quickAdd.modalTitle"
  | "quickAdd.tabGps"
  | "quickAdd.tabSearch"
  | "quickAdd.useCurrentGps"
  | "quickAdd.searchPlaceholder"
  | "quickAdd.nameLabel"
  | "quickAdd.namePlaceholder"
  | "quickAdd.tagsQuickLabel"
  | "quickAdd.tagsPlaceholder"
  | "quickAdd.noteLabel"
  | "quickAdd.notePlaceholder"
  | "quickAdd.submitButton"
  | "quickAdd.openFullEditor"
  | "workspace.createButton"
  | "workspace.createPlaceholder"
  | "workspace.renameTooltip"
  | "workspace.renamePlaceholder"
  | "backup.sectionTitle"
  | "backup.exportJsonButton"
  | "backup.importJsonButton"
  | "backup.exportSuccess"
  | "backup.importSuccess"
  | "backup.mergeSuccess"
  | "backup.previewModalTitle"
  | "backup.previewSubtitle"
  | "backup.previewIncomingLabel"
  | "backup.previewMergeChangesTitle"
  | "backup.previewNoNewChanges"
  | "backup.previewStatAddedWorkspaces"
  | "backup.previewStatAddedPlaces"
  | "backup.previewStatUpdatedPlaces"
  | "backup.previewStatUnchangedPlaces"
  | "backup.previewStatVisitLogs"
  | "backup.previewStatExtras"
  | "backup.modeLabel"
  | "backup.modeMergeTitle"
  | "backup.modeMergeDesc"
  | "backup.modeReplaceTitle"
  | "backup.modeReplaceDesc"
  | "backup.confirmMergeButton"
  | "backup.confirmReplaceButton"
  | "backup.cancelButton"
  | "backup.invalidFileError"
  | "inspect.cardAria"
  | "inspect.sourceSearch"
  | "inspect.sourceMapTap"
  | "inspect.resolvingAddress"
  | "inspect.addressLabel"
  | "inspect.coordinatesLabel"
  | "inspect.distanceApprox"
  | "inspect.wikiTitle"
  | "inspect.wikiSource"
  | "inspect.wikiReadMore"
  | "inspect.addToPocketList"
  | "inspect.quickSaveTitle"
  | "inspect.quickSaveButton"
  | "inspect.savedSuccess"
  | "inspect.googleMapsReviews"
  | "inspect.appleMapsNav"
  | "inspect.exploreNearby"
  | "inspect.expandPreviewTooltip"
  | "inspect.unknownBuilding"
  | "inspect.streetView"
  | "inspect.openingHours"
  | "inspect.level"
  | "inspect.cuisine"
  | "inspect.wheelchair"
  | "inspect.wheelchairYes"
  | "inspect.wheelchairLimited"
  | "inspect.wheelchairNo"
  | "inspect.website"
  | "inspect.coverAttribution"
  | "inspect.nearbySavedTitle"
  | "inspect.nearbySavedEmptyTip"
  | "aiGuide.toolbarButton"
  | "aiGuide.modalTitle"
  | "aiGuide.modalSubtitle"
  | "aiGuide.statusConnected"
  | "aiGuide.statusOffline"
  | "aiGuide.refreshModels"
  | "aiGuide.modelLabel"
  | "aiGuide.visionBadge"
  | "aiGuide.textOnlyBadge"
  | "aiGuide.offlineHelp"
  | "aiGuide.textLabel"
  | "aiGuide.textPlaceholder"
  | "aiGuide.imagesLabel"
  | "aiGuide.imagesDropHint"
  | "aiGuide.imagesVisionWarn"
  | "aiGuide.regionHintLabel"
  | "aiGuide.regionHintPlaceholder"
  | "aiGuide.extractAction"
  | "aiGuide.extractingPhase"
  | "aiGuide.geocodingPhase"
  | "aiGuide.backToInput"
  | "aiGuide.detectedRegion"
  | "aiGuide.statusMatched"
  | "aiGuide.statusAmbiguous"
  | "aiGuide.statusNotFound"
  | "aiGuide.alreadySavedTag"
  | "aiGuide.retrySearchPlaceholder"
  | "aiGuide.retrySearchAction"
  | "aiGuide.emptyExtraction"
  | "aiGuide.commitAction"
  | "aiGuide.committingAction"
  | "aiGuide.privacyFooter"
  | "aiAdvisor.triggerButton"
  | "aiAdvisor.modalTitle"
  | "aiAdvisor.modalSubtitle"
  | "aiAdvisor.scopeSummary"
  | "aiAdvisor.analyzeAction"
  | "aiAdvisor.analyzingPhase"
  | "aiAdvisor.geocodingRecsPhase"
  | "aiAdvisor.summaryTitle"
  | "aiAdvisor.scheduleTitle"
  | "aiAdvisor.weatherTitle"
  | "aiAdvisor.placeTipsTitle"
  | "aiAdvisor.writeToNoteAction"
  | "aiAdvisor.writtenToNoteBadge"
  | "aiAdvisor.recommendedStopsTitle"
  | "aiAdvisor.addToTripAction"
  | "aiAdvisor.addedToTripBadge"
  | "aiPlaceBrief.triggerButton"
  | "aiPlaceBrief.loading"
  | "aiPlaceBrief.title"
  | "aiPlaceBrief.highlightsLabel"
  | "aiPlaceBrief.timingLabel"
  | "aiPlaceBrief.pairingLabel"
  | "aiPlaceBrief.saveToNoteAction"
  | "aiPlaceBrief.savedToNoteBadge"
  | "aiPlaceBrief.refreshAction"
  | "nearby.button"
  | "nearby.title"
  | "nearby.subtitle"
  | "nearby.anchorSection"
  | "nearby.useGpsAnchor"
  | "nearby.useMapCenterAnchor"
  | "nearby.anchorSearchPlaceholder"
  | "nearby.anchorCurrentLabel"
  | "nearby.intentAll"
  | "nearby.intentRestaurant"
  | "nearby.intentCafe"
  | "nearby.intentConvenience"
  | "nearby.intentMall"
  | "nearby.intentSubway"
  | "nearby.intentPark"
  | "nearby.radius500m"
  | "nearby.radius1km"
  | "nearby.radius2km"
  | "nearby.randomPickButton"
  | "nearby.randomPickAgain"
  | "nearby.nearestBadge"
  | "nearby.resultsCount"
  | "nearby.searching"
  | "nearby.searchingCategory"
  | "nearby.idlePrompt"
  | "nearby.emptyPrompt"
  | "nearby.noResults"
  | "nearby.retryButton"
  | "nearby.clearButton"
  | "nearby.backToRadar"
  | "nearby.cachedBadge"
  | "nearby.vectorFallbackBadge"
  | "nearby.vectorFallbackNotice"
  | "nearby.vectorFallbackRetryButton"
  | "nearby.zoomInForFallbackHint"
  | "nearby.attribution"
  | "memory.visitLogsTitle"
  | "memory.visitCountBadge"
  | "memory.addVisitButton"
  | "memory.addVisitFormTitle"
  | "memory.visitDateLabel"
  | "memory.dateToday"
  | "memory.dateYesterday"
  | "memory.companionsLabel"
  | "memory.companionsPlaceholder"
  | "memory.occasionLabel"
  | "memory.visitNoteLabel"
  | "memory.visitNotePlaceholder"
  | "memory.visitRatingLabel"
  | "memory.attachPhotosLabel"
  | "memory.photosSelectedCount"
  | "memory.saveVisitAction"
  | "memory.emptyVisitLogs"
  | "memory.deleteVisitAria"
  | "memory.removePhotoAria"
  | "memory.companionsSectionTitle"
  | "memory.filterByCompanionLabel"
  | "memory.clearCompanionFilter"
  | "memory.alreadySavedTitle"
  | "memory.alreadySavedVisited"
  | "memory.alreadySavedWishlist"
  | "memory.viewSavedMemories"
  | "memory.logRevisitHere"
  | "memory.saveAsNewAnyway"
  | "memory.quickCheckInTitle"
  | "memory.revisitSavedToast"
  | "transit.sectionTitle"
  | "transit.findStopsButton"
  | "transit.searchingStops"
  | "transit.railLabel"
  | "transit.busLabel"
  | "transit.noStopsFound"
  | "transit.walkMins"
  | "transit.bikeMins"
  | "transit.driveMins"
  | "transit.recommendWalk"
  | "transit.recommendBikeOrBus"
  | "transit.recommendTransitOrDrive"
  | "transit.googleTransitBtn"
  | "transit.appleTransitBtn"
  | "nearby.tabDiscover"
  | "nearby.tabSaved"
  | "nearby.savedFilterAll"
  | "nearby.savedFilterWishlist"
  | "nearby.savedFilterVisited"
  | "nearby.savedEmpty"
  | "nearby.savedSummary"
  | "nearby.savedRandomPick"
  | "trip.toggleButton"
  | "trip.title"
  | "trip.subtitle"
  | "trip.modeWalk"
  | "trip.modeBike"
  | "trip.modeDrive"
  | "trip.optimizeButton"
  | "trip.optimizedToast"
  | "trip.applyStoryButton"
  | "trip.clearButton"
  | "trip.addStopButton"
  | "trip.inPlanBadge"
  | "trip.totalSummary"
  | "trip.emptyHint"
  | "trip.pickSavedTitle"
  | "trip.startStopBadge"
  | "scale.ariaLabel"
  | "road.badgeExact"
  | "road.badgeEstimated"
  | "road.calculating"
  | "road.walkDistanceLabel"
  | "road.fetchExactButton"
  | "spatial.rulerStartPlaceholder"
  | "spatial.rulerEndPlaceholder"
  | "spatial.rulerSwapAria"
  | "spatial.rulerUseMyGps"
  | "spatial.rulerClickMapHint"
  | "spatial.rulerSavedBadge";

/**
 * Map projection modes supported by MapLibre GL JS v5+.
 */
export type ProjectionMode = "mercator" | "globe";

/**
 * Geographic bounding box representing the current visible map viewport.
 */
export interface ViewportBounds {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/**
 * Camera view target used for country navigation and place focusing.
 */
export interface CameraTarget {
  readonly center: Coordinates;
  readonly zoom: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly durationMs?: number;
}

/**
 * Catalog entry for any ISO 3166-1 alpha-2 country worldwide.
 */
export interface CountryCatalogEntry {
  readonly code: CountryCode;
  readonly nameEn: string;
  readonly nameZhTw: string;
  readonly region?: HubRegion;
}

/**
 * Static definition for a curated Country Hub destination grouped by region.
 */
export interface CountryHubDefinition {
  readonly code: HubCountryCode;
  readonly region: HubRegion;
  readonly nameEn: string;
  readonly nameZhTw: string;
  readonly camera: CameraTarget;
}

/**
 * Aggregated place counts for a country or the world.
 */
export interface CountryPlaceStats {
  readonly total: number;
  readonly visited: number;
  readonly wishlist: number;
}

export type PlaceStatusFilter = PlaceStatus | "all";
export type PlaceCategoryFilter = PlaceCategory | "all";

/**
 * Cross-filtering predicate applied when clicking an analytics bar.
 */
export interface DimensionFilter {
  readonly field: string;
  readonly value: string;
}

/**
 * Multi-dimensional filter criteria managed by FilterSearchCoordinator.
 */
export interface FilterCriteria {
  readonly status: PlaceStatusFilter;
  readonly countryCode: string | "ALL";
  readonly category: PlaceCategoryFilter;
  readonly tag: string | null;
  readonly companion?: string | null;
  readonly searchQuery: string;
  readonly dimensionFilter: DimensionFilter | null;
  readonly timelineYearCutoff?: number | null;
}

/**
 * Per-country shading metric fed to CountryChoroplethRenderer.
 */
export interface CountryChoroplethDatum {
  readonly countryCode: string;
  readonly totalCount: number;
  readonly visitedCount: number;
  readonly wishlistCount: number;
  readonly metricSum: number;
  readonly intensity: number;
}

/**
 * Aggregated summary statistics for a single numeric metric field.
 */
export interface MetricAggregate {
  readonly field: string;
  readonly count: number;
  readonly sum: number;
  readonly avg: number;
  readonly min: number;
  readonly max: number;
}

/**
 * Single ranked bar in an analytics breakdown chart.
 */
export interface DimensionBucket {
  readonly key: string;
  readonly count: number;
  readonly percentage: number;
  readonly metricSum: number;
}

/**
 * Computed analytics payload broadcast to AnalyticsDrawer & CountryChoroplethRenderer.
 */
export interface AnalyticsSummary {
  readonly totalPlaces: number;
  readonly uniqueCountries: number;
  readonly uniqueRegions: number;
  readonly primaryMetricField: string | null;
  readonly metricAggregates: readonly MetricAggregate[];
  readonly topCountries: readonly DimensionBucket[];
  readonly topRegions: readonly DimensionBucket[];
  readonly primaryDimensionField: string;
  readonly primaryDimensionBuckets: readonly DimensionBucket[];
  readonly choroplethByCountry: Readonly<Record<string, CountryChoroplethDatum>>;
  readonly isViewportClipped: boolean;
}

/**
 * User-configurable column mapping for CSV/GeoJSON universal import.
 */
export interface ImportColumnMapping {
  readonly longitude?: string;
  readonly latitude?: string;
  readonly title?: string;
  readonly countryCode?: string;
  readonly city?: string;
  readonly stateOrRegion?: string;
  readonly status?: string;
  readonly category?: string;
  readonly tags?: string;
  readonly rating?: string;
  readonly visitedDate?: string;
  readonly markdownNote?: string;
  readonly metricFields?: readonly string[];
  readonly dimensionFields?: readonly string[];
}

/**
 * Single row-level validation failure returned by CsvGeoJsonParser without aborting valid rows.
 */
export interface ImportRowError {
  readonly rowNumber: number;
  readonly message: string;
  readonly rawSnippet?: string;
}

/**
 * Preview & validation result produced by CsvGeoJsonParser for the Import Wizard UI.
 */
export interface ImportPreviewResult {
  readonly format: "csv" | "geojson";
  readonly headers: readonly string[];
  readonly mapping: ImportColumnMapping;
  readonly totalRows: number;
  readonly previewRows: readonly Readonly<Record<string, string>>[];
  readonly validPlaces: readonly CreatePlaceInput[];
  readonly rowErrors: readonly ImportRowError[];
  readonly detectedMetricFields: readonly string[];
  readonly detectedDimensionFields: readonly string[];
}

/**
 * Request dispatched to WorldMapFacade.importDataset().
 */
export interface ImportDatasetRequest {
  readonly fileName: string;
  readonly content: string;
  readonly mapping?: ImportColumnMapping;
  readonly target: "new_workspace" | "current_workspace";
  readonly mergeMode?: ImportMergeMode;
  readonly newWorkspaceName?: BilingualText;
  readonly newWorkspaceTheme?: WorkspaceThemeType;
}

/**
 * Result returned after committing an import to disk via server API.
 */
export interface ImportCommitResult {
  readonly workspaceId: string;
  readonly importedCount: number;
  readonly skippedErrorCount: number;
}

/**
 * Drawer mode for inspecting, creating, or editing a place.
 */
export type EditorMode = "closed" | "view" | "create" | "edit";

/**
 * Structured field-level validation issue returned by GeoJsonValidator or API.
 */
export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

/**
 * Structured API error envelope returned by the local REST middleware.
 */
export interface ApiErrorPayload {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: readonly ValidationIssue[];
  };
}

/**
 * Advanced deck.gl 3D visual lens modes.
 */
export const DECK_LENS_MODES = ["none", "hexagon3d", "heatmap", "arc"] as const;
export type DeckLensMode = (typeof DECK_LENS_MODES)[number];

/**
 * Interactive parameters controlling 3D Hexagon / Heatmap lenses.
 */
export interface DeckLensConfig {
  readonly radiusKm: number;
  readonly elevationScale: number;
  readonly weightMetricField: string | "count";
}

/**
 * Hover tooltip information surfaced from deck.gl picking events (e.g., 3D hexagon bins).
 */
export interface DeckHoverTooltip {
  readonly x: number;
  readonly y: number;
  readonly count: number;
  readonly metricField: string | null;
  readonly metricSum: number;
  readonly sampleTitles: readonly string[];
}

/**
 * Secondary workspace dataset overlaid onto the map for cross-dataset visual comparison.
 */
export interface OverlayWorkspaceDataset {
  readonly workspaceId: string;
  readonly name: BilingualText;
  readonly color: string;
  readonly places: readonly PlaceFeature[];
}

/**
 * Active spatial query execution backend identifier.
 */
export type SpatialEngineName =
  | "DuckDB-WASM"
  | "InMemoryFallback"
  | "LightweightAnalytics";

/**
 * Row comparing primary workspace vs. overlaid workspace(s) per geographic region/country.
 */
export interface OverlayComparisonRow {
  readonly key: string;
  readonly primaryCount: number;
  readonly overlayCount: number;
  readonly primaryMetricSum: number;
  readonly overlayMetricSum: number;
}

/**
 * Geographic proximity match between a primary point and a nearby overlay point.
 */
export interface ProximityMatch {
  readonly primaryId: string;
  readonly primaryTitle: string;
  readonly overlayId: string;
  readonly overlayTitle: string;
  readonly overlayWorkspaceId: string;
  readonly distanceKm: number;
}

/**
 * Minimal execution telemetry surfaced at the bottom of the Analytics Drawer.
 */
export interface SpatialQueryTelemetry {
  readonly engineName: SpatialEngineName;
  readonly durationMs: number;
  readonly analyzedCount: number;
}

/**
 * Storage adapter runtime identifier.
 */
export type StorageAdapterName =
  | "http"
  | "tauri"
  | "static_snapshot"
  | "indexeddb";

/**
 * Full lossless JSON backup archive for syncing personal workspaces between
 * installable PWA (IndexedDB) and desktop Studio (disk).
 */
export interface FullWorkspaceBackupBundle {
  readonly format: "orbis-backup-v1";
  readonly exportedAt: string;
  readonly manifest: WorkspaceManifest;
  readonly placesByWorkspace: Readonly<Record<string, PlacesFeatureCollection>>;
  readonly tracksByWorkspace: Readonly<
    Record<string, WorkspaceTrackCollection>
  >;
  readonly bookmarks: readonly CameraBookmark[];
  readonly worldClocks: readonly WorldClockItem[];
  readonly webcams: readonly LiveWebcamItem[];
}

export type BackupImportMode = "merge" | "replace";

export interface BackupMergeSummary {
  readonly addedWorkspaces: number;
  readonly updatedWorkspaces: number;
  readonly addedPlaces: number;
  readonly updatedPlaces: number;
  readonly unchangedPlaces: number;
  readonly mergedVisitLogsAdded: number;
  readonly addedTracks: number;
  readonly addedBookmarks: number;
  readonly addedClocks: number;
  readonly addedWebcams: number;
}

export interface BackupMergePreview {
  readonly incomingExportedAt: string;
  readonly incomingWorkspaceCount: number;
  readonly incomingPlaceCount: number;
  readonly incomingTrackCount: number;
  readonly incomingBookmarkCount: number;
  readonly incomingClockCount: number;
  readonly incomingWebcamCount: number;
  readonly localWorkspaceCount: number;
  readonly localPlaceCount: number;
  readonly mergeSummary: BackupMergeSummary;
  readonly resultingWorkspaceCount: number;
  readonly resultingPlaceCount: number;
}

export interface ImportFullBackupResult {
  readonly workspaceCount: number;
  readonly placeCount: number;
  readonly trackCount: number;
  readonly bookmarkCount: number;
  readonly clockCount: number;
  readonly webcamCount?: number;
  readonly mode?: BackupImportMode;
  readonly summary?: BackupMergeSummary;
}

/**
 * Privacy & workspace selection options for building a read-only shareable snapshot.
 */
export interface SnapshotExportOptions {
  readonly workspaceIds: readonly string[];
  readonly stripMarkdownNotes: boolean;
  readonly statsAndCoordinatesOnly: boolean;
}

/**
 * Sanitized read-only snapshot package ready for static hosting (viewer mode).
 */
export interface ReadOnlySnapshotBundle {
  readonly manifest: WorkspaceManifest;
  readonly files: Readonly<Record<string, PlacesFeatureCollection>>;
  readonly trackFiles?: Readonly<Record<string, WorkspaceTrackCollection>>;
  readonly bookmarks?: readonly CameraBookmark[];
  readonly worldClocks?: readonly WorldClockItem[];
  readonly webcams?: readonly LiveWebcamItem[];
  readonly exportedWorkspaceCount: number;
  readonly exportedPlaceCount: number;
  readonly generatedAt: string;
}

export type GeocodingFeatureType =
  | "poi"
  | "address"
  | "district"
  | "city"
  | "country";

/**
 * Normalized global geocoding hit returned by PhotonGeocodingClient / GeocodingCoordinator.
 */
export interface GeocodingResult {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly address?: string;
  readonly countryCode: CountryCode;
  readonly city: string;
  readonly stateOrRegion?: string;
  readonly lng: number;
  readonly lat: number;
  readonly osmKey?: string;
  readonly osmValue?: string;
  readonly featureType?: GeocodingFeatureType;
  readonly bbox?: readonly [number, number, number, number];
  readonly provider: "photon" | "nominatim";
}

/**
 * Local-only recent place search history item (capped at 10 entries on-device).
 */
export interface SearchHistoryEntry {
  readonly id: string;
  readonly query: string;
  readonly result: GeocodingResult;
  readonly searchedAtIso: string;
}

/**
 * Auto-filled address fields obtained via background reverse geocoding
 * when picking coordinates on the map or inspecting any building.
 */
export interface ReverseGeocodingPrefill {
  readonly title?: string;
  readonly address?: string;
  readonly countryCode?: CountryCode;
  readonly city?: string;
  readonly district?: string;
  readonly stateOrRegion?: string;
  readonly osmKey?: string;
  readonly osmValue?: string;
  readonly featureType?: GeocodingFeatureType;
  readonly lng: number;
  readonly lat: number;
}

/**
 * Lightweight hint extracted from MapLibre `queryRenderedFeatures` when the user
 * taps an arbitrary building, restaurant, or POI on the basemap.
 */
export interface MapRenderedFeatureHint {
  readonly name?: string;
  readonly nameZh?: string;
  readonly nameEn?: string;
  readonly layerId: string;
  readonly sourceLayer?: string;
  readonly categoryClass?: string;
  readonly subclass?: string;
  readonly isBuilding?: boolean;
  readonly isPoi?: boolean;
}

export type InspectedLocationSource = "search" | "map_tap";

/**
 * Best-effort public Wikipedia summary & Wikimedia Commons cover thumbnail
 * returned from zero-key Wikimedia REST v1 API (`zh` / `en` / `ja` / `ko`).
 */
export interface WikipediaSummaryData {
  readonly title: string;
  readonly extract: string;
  readonly pageUrl?: string;
  readonly thumbnailUrl?: string;
  readonly lang: "zh" | "en" | "ja" | "ko";
}

/**
 * Best-effort OpenStreetMap venue metadata enriched on-demand via Overpass
 * (zero API key, cached locally) for the Location Preview Card.
 */
export interface OsmVenueDetails {
  readonly openingHours?: string;
  readonly website?: string;
  readonly phone?: string;
  readonly level?: string;
  readonly cuisine?: string;
  readonly wheelchair?: "yes" | "limited" | "no";
  readonly osmKey?: string;
  readonly osmValue?: string;
  readonly osmWikipediaTag?: string;
  readonly brand?: string;
}

/**
 * Nearby place from the user's own active workspace within walking/transit
 * distance of the currently inspected location (computed 100% locally).
 */
export interface NearbySavedPlaceHint {
  readonly place: PlaceFeature;
  readonly distanceMeters: number;
}

/**
 * Ephemeral inspection state displayed on the map (glowing amber-gold pin) and
 * in the unified Search & Map-Tap Location Preview Card.
 */
export interface InspectedLocationState {
  readonly id: string;
  readonly source: InspectedLocationSource;
  readonly coordinates: Coordinates;
  readonly title: string;
  readonly subtitle: string;
  readonly address: string;
  readonly countryCode: CountryCode;
  readonly city: string;
  readonly stateOrRegion?: string;
  readonly categoryLabel: BilingualText;
  readonly suggestedCategory: PlaceCategory;
  readonly featureType: GeocodingFeatureType;
  readonly bbox?: readonly [number, number, number, number];
  readonly isResolvingDetails: boolean;
  readonly isLoadingWiki: boolean;
  readonly isLoadingOsmDetails?: boolean;
  readonly wikipedia: WikipediaSummaryData | null;
  readonly osmDetails?: OsmVenueDetails | null;
  readonly distanceFromUserKm: number | null;
  readonly matchedFeatureHint?: MapRenderedFeatureHint;
}

export const NEARBY_INTENT_CATEGORIES = [
  "all",
  "restaurant",
  "cafe",
  "convenience",
  "mall",
  "subway",
  "park",
] as const;
export type NearbyIntentCategory = (typeof NEARBY_INTENT_CATEGORIES)[number];

export const NEARBY_RADIUS_METERS = [500, 1000, 2000] as const;
export type NearbyRadiusMeters = (typeof NEARBY_RADIUS_METERS)[number];

export type NearbyAnchorSource = "gps" | "search" | "map_center";

export interface NearbyAnchor {
  readonly coordinates: Coordinates;
  readonly label: string;
  readonly source: NearbyAnchorSource;
}

export interface NearbyPoiItem {
  readonly id: string;
  readonly title: string;
  readonly coordinates: Coordinates;
  readonly distanceMeters: number;
  readonly isNearest: boolean;
  readonly categoryLabel: BilingualText;
  readonly suggestedCategory: PlaceCategory;
  readonly intent: NearbyIntentCategory;
  readonly address?: string;
  readonly osmKey?: string;
  readonly osmValue?: string;
  readonly openingHours?: string;
}

export type NearbyResultSource = "overpass" | "map_vector_fallback" | null;

export interface NearbyDiscoveryState {
  readonly isOpen: boolean;
  readonly anchor: NearbyAnchor | null;
  readonly intent: NearbyIntentCategory | null;
  readonly hasSearched: boolean;
  readonly activeRequestId: number;
  readonly radiusMeters: NearbyRadiusMeters;
  readonly results: readonly NearbyPoiItem[];
  readonly resultSource: NearbyResultSource;
  readonly fallbackNotice: string | null;
  readonly isLoading: boolean;
  readonly errorMessage: string | null;
  readonly isFromCache: boolean;
  readonly selectedNearbyId: string | null;
  readonly lastRandomPickedId: string | null;
  readonly lastUpdatedAt: string | null;
}

export interface NearbyOverlayRenderData {
  readonly isVisible: boolean;
  readonly anchor: Coordinates | null;
  readonly anchorLabel: string;
  readonly radiusMeters: number;
  readonly radiusPolygon: {
    readonly type: "Polygon";
    readonly coordinates: readonly (readonly Coordinates[])[];
  } | null;
  readonly items: readonly NearbyPoiItem[];
  readonly selectedNearbyId: string | null;
}

/**
 * Options for exporting a clean high-DPI PNG map snapshot.
 */
export interface CleanMapPngOptions {
  readonly includeWatermark?: boolean;
  readonly fileName?: string;
}

/**
 * Live camera state snapshot used when capturing Camera Bookmarks.
 */
export interface LiveCameraState {
  readonly lng: number;
  readonly lat: number;
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
  readonly projection: ProjectionMode;
}

/**
 * Interactive spatial analysis tool modes (available in both studio and viewer).
 */
export type SpatialToolMode = "none" | "radius_query" | "distance_ruler";

/**
 * Result produced by SpatialQueryEngine.queryWithinRadius().
 */
export interface RadiusQueryResult {
  readonly center: Coordinates;
  readonly radiusKm: number;
  readonly totalPlaces: number;
  readonly matchingPlaceIds: readonly string[];
  readonly uniqueCountries: number;
  readonly uniqueRegions: number;
  readonly metricAggregates: readonly MetricAggregate[];
  readonly countryBuckets: readonly DimensionBucket[];
  readonly regionBuckets: readonly DimensionBucket[];
  readonly categoryBuckets: readonly DimensionBucket[];
}

/**
 * Two-point great-circle distance measurement state.
 */
export interface DistanceRulerState {
  readonly start: Coordinates | null;
  readonly end: Coordinates | null;
  readonly startLabel?: string | null;
  readonly endLabel?: string | null;
  readonly distanceKm: number | null;
  readonly distanceMiles: number | null;
  readonly roadDistanceKm?: number | null;
  readonly isLoadingRoad?: boolean;
  readonly isExactRoad?: boolean;
}

/**
 * Unified UI state for spatial interactive tools (Radius Buffer + Distance Ruler).
 */
export interface SpatialToolState {
  readonly mode: SpatialToolMode;
  readonly radiusCenter: Coordinates | null;
  readonly radiusKm: number;
  readonly radiusResult: RadiusQueryResult | null;
  readonly ruler: DistanceRulerState;
}

export interface SpatialOverlayFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: ReadonlyArray<{
    readonly type: "Feature";
    readonly geometry:
      | {
          readonly type: "Polygon";
          readonly coordinates: readonly (readonly Coordinates[])[];
        }
      | {
          readonly type: "LineString";
          readonly coordinates: readonly Coordinates[];
        }
      | { readonly type: "Point"; readonly coordinates: Coordinates };
    readonly properties: Readonly<Record<string, string | number>>;
  }>;
}

export type TimelineSpeed = 1 | 2 | 4;

/**
 * UI state for the collapsible Timeline Playback dock.
 */
export interface TimelineState {
  readonly isOpen: boolean;
  readonly isPlaying: boolean;
  readonly speed: TimelineSpeed;
  readonly minYear: number | null;
  readonly maxYear: number | null;
  readonly currentYear: number | null;
  readonly hasTemporalData: boolean;
}

/**
 * Pending preview card created when a user drops local photos onto the map (Studio only).
 */
export interface PhotoIngestDraft {
  readonly id: string;
  readonly fileName: string;
  readonly titleSuggestion: string;
  readonly thumbnailRef: string;
  readonly previewDataUrl: string;
  readonly hasGps: boolean;
  readonly coordinates: Coordinates | null;
  readonly takenDate: string | null;
  readonly countryCode?: CountryCode;
  readonly city?: string;
  readonly stateOrRegion?: string;
}

/**
 * Result returned after exporting a read-only snapshot via SnapshotExportCoordinator.
 */
export interface ExportSnapshotResult {
  readonly bundle: ReadOnlySnapshotBundle;
  readonly exportedPath: string | null;
  readonly filesMap: Readonly<Record<string, string>>;
}

export type RightDrawerTab = "analytics" | "intel";

export type CountryIntelTopic = "general" | "infrastructure";

export const COUNTRY_INTEL_TIME_WINDOWS = ["1d", "7d", "30d"] as const;
export type CountryIntelTimeWindow =
  (typeof COUNTRY_INTEL_TIME_WINDOWS)[number];

/**
 * Single sanitized RSS headline parsed by RssXmlParser.
 */
export interface NewsHeadlineItem {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly link: string;
  readonly publishedAtIso: string | null;
}

export type CountryIntelNewsScope = "country" | "place";

/**
 * UI-ready state for Country Live Intel (local time + cached Google News RSS headlines),
 * supporting landmark-first news queries with graceful automatic fallback to country headlines.
 */
export interface CountryIntelState {
  readonly countryCode: CountryCode | null;
  readonly countryName: string;
  readonly timeZone: string;
  readonly localTimeText: string;
  readonly topic: CountryIntelTopic;
  readonly timeWindow: CountryIntelTimeWindow;
  readonly effectiveTimeWindow: CountryIntelTimeWindow;
  readonly relaxedFromTimeWindow: CountryIntelTimeWindow | null;
  readonly newsScope: CountryIntelNewsScope;
  readonly requestedPlaceName: string | null;
  readonly activePlaceQuery: string | null;
  readonly fallbackFromPlaceName: string | null;
  readonly headlines: readonly NewsHeadlineItem[];
  readonly isLoading: boolean;
  readonly isFromCache: boolean;
  readonly isAvailable: boolean;
  readonly isUpstreamBlocked?: boolean;
  readonly externalNewsUrl: string | null;
  readonly externalNewsTargetLabel: string;
  readonly fetchedAtIso: string | null;
  readonly errorMessage: string | null;
}

/**
 * Basemap display modes supported without calling map.setStyle().
 */
export const BASEMAP_MODES = ["dark", "satellite", "hybrid"] as const;
export type BasemapMode = (typeof BASEMAP_MODES)[number];

/**
 * Supported zero-fee external sky-eye portal destinations.
 */
export type ExternalPortalKind =
  | "google_street_view"
  | "google_satellite"
  | "apple_maps"
  | "flightradar24"
  | "google_directions"
  | "google_place_search"
  | "apple_directions"
  | "google_transit"
  | "apple_transit";

export interface TransitStopItem {
  readonly id: string;
  readonly name: string;
  readonly kind: "rail" | "bus";
  readonly coordinates: Coordinates;
  readonly distanceMeters: number;
  readonly walkDistanceMeters?: number;
  readonly walkMinutes: number;
}

export interface TransitLookupState {
  readonly targetKey: string | null;
  readonly coordinates: Coordinates | null;
  readonly isLoading: boolean;
  readonly railStops: readonly TransitStopItem[];
  readonly busStops: readonly TransitStopItem[];
  readonly errorMessage: string | null;
  readonly isFromCache: boolean;
}

export interface SavedNearbyPlaceItem {
  readonly place: PlaceFeature;
  readonly distanceMeters: number;
  readonly walkDistanceMeters: number;
  readonly estimate: TravelEstimate;
  readonly withinRadius: boolean;
}

export interface TripPlannerState {
  readonly isOpen: boolean;
  readonly stopIds: readonly string[];
  readonly stops: readonly PlaceFeature[];
  readonly travelMode: TripTravelMode;
  readonly legs: readonly TripPlanLeg[];
  readonly totalDistanceKm: number;
  readonly totalDurationMinutes: number;
  readonly isOptimized: boolean;
  readonly isExactRoad: boolean;
  readonly isLoadingRoad: boolean;
}

export interface TripOverlayRenderData {
  readonly stops: readonly {
    readonly id: string;
    readonly order: number;
    readonly title: string;
    readonly coordinates: Coordinates;
  }[];
  readonly routeCoordinates?: readonly Coordinates[];
  readonly isExactRoad?: boolean;
}

/**
 * Generated official HTTPS portal URLs for a right-clicked coordinate.
 */
export interface ExternalPortalLinks {
  readonly googleStreetView: string;
  readonly googleSatellite: string;
  readonly appleMaps: string;
  readonly flightRadar24: string;
}

/**
 * Active right-click map context menu state stored inside WorldMapFacade.
 */
export interface MapContextMenuState {
  readonly coordinates: Coordinates;
  readonly screenX: number;
  readonly screenY: number;
  readonly portals: ExternalPortalLinks;
}

/**
 * Live OSINT overlay layer identifiers (Stage 8B).
 */
export const OSINT_LAYER_IDS = [
  "solar_terminator",
  "earthquakes",
  "submarine_cables",
  "live_flights",
] as const;
export type OsintLayerId = (typeof OSINT_LAYER_IDS)[number];

/**
 * USGS Real-Time Earthquake GeoJSON feed options.
 */
export const EARTHQUAKE_FEED_IDS = [
  "4.5_day",
  "2.5_day",
  "significant_month",
] as const;
export type EarthquakeFeedId = (typeof EARTHQUAKE_FEED_IDS)[number];

export interface OsintEarthquakeItem {
  readonly id: string;
  readonly title: string;
  readonly place: string;
  readonly magnitude: number;
  readonly depthKm: number;
  readonly timeIso: string;
  readonly coordinates: Coordinates;
  readonly url: string;
  readonly tsunami: boolean;
}

export interface OsintFlightItem {
  readonly icao24: string;
  readonly callsign: string;
  readonly originCountry: string;
  readonly coordinates: Coordinates;
  readonly baroAltitudeM: number | null;
  readonly velocityMs: number | null;
  readonly trueTrackDeg: number;
  readonly onGround: boolean;
}

export type OsintSelectedFeature =
  | { readonly kind: "earthquake"; readonly data: OsintEarthquakeItem }
  | { readonly kind: "flight"; readonly data: OsintFlightItem }
  | {
      readonly kind: "cable";
      readonly data: {
        readonly id: string;
        readonly name: string;
        readonly color?: string;
      };
    }
  | {
      readonly kind: "landing_point";
      readonly data: {
        readonly id: string;
        readonly name: string;
        readonly coordinates: Coordinates;
      };
    };

export interface OsintLayerRuntimeState {
  readonly enabled: boolean;
  readonly isLoading: boolean;
  readonly count: number;
  readonly lastUpdatedIso: string | null;
  readonly errorMessage: string | null;
  readonly isDesktopOnlyNotice: boolean;
}

export interface OsintState {
  readonly layers: Readonly<Record<OsintLayerId, OsintLayerRuntimeState>>;
  readonly earthquakeFeed: EarthquakeFeedId;
  readonly flightsPaused: boolean;
  readonly flightsViewportTooLarge: boolean;
  readonly flightsRateLimitRemainingSec: number;
  readonly activeAttributions: readonly string[];
  readonly selectedFeature: OsintSelectedFeature | null;
}

export interface OsintOverlayRenderData {
  readonly enabled: Readonly<Record<OsintLayerId, boolean>>;
  readonly solarTerminator: {
    readonly nightPolygon: {
      readonly type: "Polygon";
      readonly coordinates: readonly (readonly Coordinates[])[];
    };
    readonly terminatorLine: {
      readonly type: "LineString";
      readonly coordinates: readonly Coordinates[];
    };
  } | null;
  readonly earthquakes: readonly OsintEarthquakeItem[];
  readonly submarineCablesGeoJson: Record<string, unknown> | null;
  readonly landingPointsGeoJson: Record<string, unknown> | null;
  readonly flights: readonly OsintFlightItem[];
}

/**
 * Single parsed Esri World Imagery Wayback historical release (Stage 9).
 */
export interface WaybackReleaseItem {
  readonly releaseNum: number;
  readonly releaseDate: string; // YYYY-MM-DD
  readonly year: number;
  readonly title: string;
  readonly tileUrl: string; // MapLibre XYZ `{z}/{y}/{x}`
}

export type WaybackListMode = "yearly" | "all";

export interface WaybackState {
  readonly enabled: boolean;
  readonly isLoading: boolean;
  readonly listMode: WaybackListMode;
  readonly allReleases: readonly WaybackReleaseItem[];
  readonly yearlyReleases: readonly WaybackReleaseItem[];
  readonly selectedReleaseNum: number | null;
  readonly selectedRelease: WaybackReleaseItem | null;
  readonly opacityPct: number; // 0..100
  readonly isPeekingLatest: boolean;
  readonly errorMessage: string | null;
  readonly attributionText: string | null;
}

export type WeatherIconKind =
  | "clear"
  | "partly_cloudy"
  | "cloudy"
  | "fog"
  | "drizzle"
  | "rain"
  | "snow"
  | "thunderstorm";

export interface WeatherForecastDay {
  readonly date: string; // YYYY-MM-DD
  readonly weatherCode: number;
  readonly icon: WeatherIconKind;
  readonly descriptionZhTw: string;
  readonly descriptionEn: string;
  readonly tempMaxC: number;
  readonly tempMinC: number;
  readonly precipitationProbabilityPct: number | null;
}

export interface WeatherCurrentData {
  readonly roundedLat: number;
  readonly roundedLng: number;
  readonly timeZone: string;
  readonly temperatureC: number;
  readonly apparentTemperatureC: number;
  readonly humidityPct: number;
  readonly windSpeedKmh: number;
  readonly precipitationMm: number;
  readonly isDay: boolean;
  readonly weatherCode: number;
  readonly icon: WeatherIconKind;
  readonly descriptionZhTw: string;
  readonly descriptionEn: string;
  readonly observedAtIso: string;
  readonly forecast: readonly WeatherForecastDay[];
}

export interface WeatherState {
  readonly isFloatingOpen: boolean;
  readonly targetLabel: string | null;
  readonly coordinates: Coordinates | null;
  readonly isLoading: boolean;
  readonly isFromCache: boolean;
  readonly data: WeatherCurrentData | null;
  readonly errorMessage: string | null;
  readonly attributionText: string | null;
}

export interface WorldClockDisplayItem {
  readonly item: WorldClockItem;
  readonly localTimeText: string;
  readonly localDateText: string;
  readonly dayOffsetLabel: string;
  readonly isDaytime: boolean;
  readonly hour24: number;
}

export interface WorldClocksState {
  readonly isOpen: boolean;
  readonly localTimeText: string;
  readonly clocks: readonly WorldClockDisplayItem[];
}

/**
 * Stage 10A: Multi-Format Import (Google Takeout JSON/CSV + GPX / KML + CSV / GeoJSON)
 */
export type MultiFormatImportKind =
  | "google_takeout_json"
  | "google_takeout_csv"
  | "gpx"
  | "kml"
  | "csv"
  | "geojson";

export interface PendingTakeoutGeocodeItem {
  readonly id: string;
  readonly rowNumber: number;
  readonly title: string;
  readonly note: string;
  readonly tags: readonly string[];
  readonly sourceUrl?: string;
  readonly status: PlaceStatus;
  readonly needsGeocoding: true;
}

export interface TakeoutGeocodeProgress {
  readonly completed: number;
  readonly total: number;
  readonly resolvedCount: number;
  readonly failedCount: number;
  readonly currentTitle: string;
  readonly cancelled: boolean;
}

export interface TakeoutGeocodeBatchResult {
  readonly resolvedPlaces: readonly CreatePlaceInput[];
  readonly unresolvedItems: readonly PendingTakeoutGeocodeItem[];
  readonly cancelled: boolean;
}

export interface MultiFormatImportOptions {
  readonly mapping?: ImportColumnMapping;
  readonly includeTrackEndpointsAsPlaces?: boolean;
  readonly existingPlaces?: readonly PlaceFeature[];
  readonly deduplicatePlaces?: boolean;
}

export interface MultiFormatImportPreview {
  readonly kind: MultiFormatImportKind;
  readonly fileName: string;
  readonly headers: readonly string[];
  readonly mapping: ImportColumnMapping;
  readonly totalRows: number;
  readonly previewRows: readonly Readonly<Record<string, string>>[];
  readonly validPlaces: readonly CreatePlaceInput[];
  readonly pendingGeocodeItems: readonly PendingTakeoutGeocodeItem[];
  readonly tracks: readonly WorkspaceTrackFeature[];
  readonly trackEndpointPlaces: readonly CreatePlaceInput[];
  readonly rowErrors: readonly ImportRowError[];
  readonly detectedMetricFields: readonly string[];
  readonly detectedDimensionFields: readonly string[];
  readonly duplicateCount: number;
}

export interface MultiFormatImportCommitRequest {
  readonly fileName: string;
  readonly content: string;
  readonly target: "new_workspace" | "current_workspace";
  readonly mergeMode?: ImportMergeMode;
  readonly mapping?: ImportColumnMapping;
  readonly newWorkspaceName?: BilingualText;
  readonly newWorkspaceTheme?: WorkspaceThemeType;
  readonly extraResolvedPlaces?: readonly CreatePlaceInput[];
  readonly includeTrackEndpointsAsPlaces?: boolean;
  readonly deduplicatePlaces?: boolean;
}

export interface MultiFormatImportCommitResult {
  readonly workspaceId: string;
  readonly importedPlaceCount: number;
  readonly importedTrackCount: number;
  readonly skippedDuplicateCount: number;
  readonly skippedErrorCount: number;
}

export interface SelectedTrackInfo {
  readonly id: string;
  readonly name: string;
  readonly sourceFormat: "gpx" | "kml";
  readonly distanceKm: number;
  readonly elevationGainM?: number;
  readonly pointCount: number;
  readonly startedAt?: string;
  readonly description: string;
}

/**
 * Stage 10B: Trip Route / Story Mode Domain Types
 */
export type StoryPlaybackStatus = "idle" | "playing" | "paused" | "finished";
export type StoryPlaybackSpeed = "slow" | "normal" | "fast";

export interface StoryRouteBuildOptions {
  readonly year?: number | null;
  readonly tag?: string | null;
  readonly stepsPerSegment?: number;
}

export interface StoryRouteStop {
  readonly index: number;
  readonly stopNumber: number;
  readonly place: PlaceFeature;
  readonly segmentDistanceKm: number;
  readonly cumulativeDistanceKm: number;
}

export interface StoryRouteSegment {
  readonly fromIndex: number;
  readonly toIndex: number;
  readonly fromPlaceId: string;
  readonly toPlaceId: string;
  readonly distanceKm: number;
  readonly coordinates: readonly Coordinates[];
}

export interface StoryRoutePlan {
  readonly stops: readonly StoryRouteStop[];
  readonly segments: readonly StoryRouteSegment[];
  readonly totalDistanceKm: number;
  readonly filterYear: number | null;
  readonly filterTag: string | null;
}

export interface StoryDeepLinkParams {
  readonly shouldEnterStory: boolean;
  readonly workspaceId: string | null;
  readonly year: number | null;
  readonly tag: string | null;
  readonly autoPlay: boolean;
}

export interface StoryOverlayRenderData {
  readonly active: boolean;
  readonly stops: readonly StoryRouteStop[];
  readonly currentIndex: number;
  readonly completedLineStrings: readonly (readonly Coordinates[])[];
  readonly activeLineString: readonly Coordinates[] | null;
  readonly movingHead: Coordinates | null;
}

export interface StoryModeState {
  readonly isActive: boolean;
  readonly status: StoryPlaybackStatus;
  readonly speed: StoryPlaybackSpeed;
  readonly cinemaMode: boolean;
  readonly stops: readonly StoryRouteStop[];
  readonly currentIndex: number;
  readonly currentStop: StoryRouteStop | null;
  readonly segmentProgress: number; // 0..1 along the active transition arc
  readonly totalDistanceKm: number;
  readonly filterYear: number | null;
  readonly filterTag: string | null;
}

/**
 * Stage 10C: Legal Public Live City Webcams
 */
export type WebcamCategoryFilter = "all" | WebcamCategory;

export interface LiveWebcamsState {
  readonly enabled: boolean;
  readonly categoryFilter: WebcamCategoryFilter;
  readonly items: readonly LiveWebcamItem[];
  readonly visibleItems: readonly LiveWebcamItem[];
  readonly selectedWebcamId: string | null;
  readonly selectedWebcam: LiveWebcamItem | null;
  readonly snapshotTick: number;
  readonly snapshotPaused: boolean;
  readonly lastSnapshotRefreshIso: string | null;
  readonly isAddModalOpen: boolean;
}

export interface WebcamsOverlayRenderData {
  readonly enabled: boolean;
  readonly items: readonly LiveWebcamItem[];
  readonly selectedWebcamId: string | null;
}

/**
 * Immutable UI snapshot broadcast by WorldMapFacade to React subscribers.
 */
export interface UserLocationState {
  readonly coordinates: Coordinates;
  readonly accuracyMeters: number;
  readonly clampedAccuracyMeters: number;
  readonly updatedAt: string;
}

export interface PreviousCameraState {
  readonly center: Coordinates;
  readonly zoom: number;
  readonly bearing: number;
  readonly pitch: number;
  readonly capturedAtMs: number;
}

export type SmartViewResetStage = "overview" | "globe";

export interface SmartViewResetResult {
  readonly stage: SmartViewResetStage;
  readonly target: CameraTarget;
  readonly usedFitBounds: boolean;
}

export interface WorldMapSnapshot {
  readonly appMode: AppMode;
  readonly isReadOnly: boolean;
  readonly storageAdapterName: StorageAdapterName;
  readonly locale: LocaleCode;
  readonly translations: Readonly<Record<TranslationKey, string>>;
  readonly workspaces: readonly WorkspaceMetadata[];
  readonly activeWorkspaceId: string;
  readonly activeWorkspace: WorkspaceMetadata | null;
  readonly visualMode: VisualMode;
  readonly basemapMode: BasemapMode;
  readonly basemapAttribution: string;
  readonly buildings3DEnabled: boolean;
  readonly nativePoisEnabled: boolean;
  readonly currentZoom: number;
  readonly currentCenterLat: number;
  readonly mapScaleBar: MapScaleBarSpec;
  readonly currentPitch: number;
  readonly currentBearing: number;
  readonly contextMenu: MapContextMenuState | null;
  readonly osint: OsintState;
  readonly wayback: WaybackState;
  readonly weather: WeatherState;
  readonly worldClocks: WorldClocksState;
  readonly webcams: LiveWebcamsState;
  readonly deckLens: DeckLensMode;
  readonly deckLensConfig: DeckLensConfig;
  readonly deckHoverTooltip: DeckHoverTooltip | null;
  readonly overlayWorkspaceIds: readonly string[];
  readonly overlayDatasets: readonly OverlayWorkspaceDataset[];
  readonly overlayComparisons: readonly OverlayComparisonRow[];
  readonly queryTelemetry: SpatialQueryTelemetry;
  readonly viewportSyncEnabled: boolean;
  readonly viewportBounds: ViewportBounds | null;
  readonly analytics: AnalyticsSummary;
  readonly isAnalyticsOpen: boolean;
  readonly rightDrawerTab: RightDrawerTab;
  readonly countryIntel: CountryIntelState;
  readonly bookmarks: readonly CameraBookmark[];
  readonly searchHistory: readonly SearchHistoryEntry[];
  readonly draftLocationPrefill: ReverseGeocodingPrefill | null;
  readonly isReverseGeocoding: boolean;
  readonly isExportingPng: boolean;
  readonly lastPngExportMessage: string | null;
  readonly spatialTool: SpatialToolState;
  readonly timeline: TimelineState;
  readonly photoIngestDrafts: readonly PhotoIngestDraft[];
  readonly isIngestingPhotos: boolean;
  readonly places: readonly PlaceFeature[];
  readonly filteredPlaces: readonly PlaceFeature[];
  readonly randomPickCandidateCount: number;
  readonly lastRandomPickedPlaceId: string | null;
  readonly isRandomPickFromRadius: boolean;
  readonly workspaceTracks: WorkspaceTrackCollection;
  readonly tracksVisible: boolean;
  readonly selectedTrack: SelectedTrackInfo | null;
  readonly story: StoryModeState;
  readonly regions: readonly HubRegion[];
  readonly hubCountries: readonly CountryHubDefinition[];
  readonly worldCountries: readonly CountryCatalogEntry[];
  readonly countryStats: Readonly<Record<string, CountryPlaceStats>>;
  readonly worldStats: CountryPlaceStats;
  readonly availableTags: readonly string[];
  readonly availableCompanions: readonly string[];
  readonly availableCountries: readonly CountryCode[];
  readonly filters: FilterCriteria;
  readonly activeHubCode: CountryCode | "WORLD";
  readonly selectedPlaceId: string | null;
  readonly selectedPlace: PlaceFeature | null;
  readonly inspectedLocation: InspectedLocationState | null;
  readonly matchedSavedPlaceForInspection: PlaceFeature | null;
  readonly nearbySavedPlacesForInspection: readonly NearbySavedPlaceHint[];
  readonly transitLookup: TransitLookupState;
  readonly tripPlanner: TripPlannerState;
  readonly nearby: NearbyDiscoveryState;
  readonly userGpsLocation: Coordinates | null;
  readonly userGpsAccuracyMeters: number | null;
  readonly userLocation: UserLocationState | null;
  readonly previousCameraState: PreviousCameraState | null;
  readonly mobileSheetCollapseToken: number;
  readonly editorMode: EditorMode;
  readonly draftCoordinates: Coordinates | null;
  readonly isPickCoordinateMode: boolean;
  readonly projection: ProjectionMode;
  readonly isMapReady: boolean;
  readonly isLoading: boolean;
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly validationIssues: readonly ValidationIssue[];
}
