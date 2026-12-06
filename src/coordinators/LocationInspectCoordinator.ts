import {
  GeodesicGeometryTool,
  findMatchingSavedPlace,
  normalizeLocationCategory,
  type AppMode,
  type Coordinates,
  type GeocodingResult,
  type InspectedLocationState,
  type LocaleCode,
  type MapRenderedFeatureHint,
  type NearbySavedPlaceHint,
  type OsmVenueDetails,
  type PlaceFeature,
  type ReverseGeocodingPrefill,
  type WikipediaSummaryData,
} from "../domain/index.ts";
import {
  OverpassNearbyClient,
  WikipediaSummaryClient,
  type WikipediaFetchOptions,
} from "../services/index.ts";

export interface LocationInspectCoordinatorOptions {
  readonly appMode?: AppMode;
  readonly wikipediaClient?: WikipediaSummaryClient;
  readonly overpassClient?: OverpassNearbyClient;
  readonly geodesicTool?: GeodesicGeometryTool;
}

function pickBestRenderedFeatureName(
  hint: MapRenderedFeatureHint | undefined,
  locale: LocaleCode,
): string | null {
  if (!hint) {
    return null;
  }
  const ordered =
    locale === "zh-TW"
      ? [hint.nameZh, hint.name, hint.nameEn]
      : [hint.nameEn, hint.name, hint.nameZh];
  for (const candidate of ordered) {
    if (candidate && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates ephemeral location inspection state for both global search
 * selections and tap-to-inspect building queries:
 * - Normalizes OSM / MapLibre vector attributes into friendly bilingual category badges
 * - Merges MapLibre vector feature hints with reverse-geocoded addresses
 * - Calculates straight-line distance from the user's on-demand GPS coordinates
 * - Fetches best-effort Wikipedia landmark summaries (gracefully omitted on 404/offline)
 */
export class LocationInspectCoordinator {
  private readonly wikipediaClient: WikipediaSummaryClient;
  private readonly overpassClient: OverpassNearbyClient;
  private readonly geodesicTool: GeodesicGeometryTool;
  private seqCounter = 0;

  public constructor(options: LocationInspectCoordinatorOptions = {}) {
    this.wikipediaClient =
      options.wikipediaClient ??
      new WikipediaSummaryClient({ appMode: options.appMode });
    this.overpassClient =
      options.overpassClient ??
      new OverpassNearbyClient({ appMode: options.appMode });
    this.geodesicTool = options.geodesicTool ?? new GeodesicGeometryTool();
  }

  public computeDistanceKm(
    from: Coordinates | null,
    to: Coordinates,
  ): number | null {
    if (!from) {
      return null;
    }
    const km = this.geodesicTool.haversineDistanceKm(from, to);
    return Number.isFinite(km) ? Number(km.toFixed(2)) : null;
  }

  public createFromSearchResult(
    result: GeocodingResult,
    userGpsLocation: Coordinates | null,
  ): InspectedLocationState {
    const coordinates: Coordinates = [result.lng, result.lat];
    const normalizedCategory = normalizeLocationCategory(
      result.osmKey,
      result.osmValue,
    );
    const address =
      result.address?.trim() ||
      result.subtitle?.trim() ||
      `${result.lat.toFixed(5)}, ${result.lng.toFixed(5)}`;

    return {
      id: `inspect-${++this.seqCounter}`,
      source: "search",
      coordinates,
      title: result.title,
      subtitle: result.subtitle,
      address,
      countryCode: result.countryCode || "TW",
      city: result.city || result.title,
      ...(result.stateOrRegion ? { stateOrRegion: result.stateOrRegion } : {}),
      categoryLabel: normalizedCategory.label,
      suggestedCategory: normalizedCategory.suggestedCategory,
      featureType: result.featureType ?? "poi",
      ...(result.bbox ? { bbox: result.bbox } : {}),
      isResolvingDetails: false,
      isLoadingWiki: true,
      wikipedia: null,
      distanceFromUserKm: this.computeDistanceKm(userGpsLocation, coordinates),
    };
  }

  public createInitialFromMapTap(
    coordinates: Coordinates,
    renderedFeatures: readonly MapRenderedFeatureHint[],
    locale: LocaleCode,
    userGpsLocation: Coordinates | null,
  ): InspectedLocationState {
    const primaryHint = renderedFeatures[0];
    const featureName = pickBestRenderedFeatureName(primaryHint, locale);
    const normalizedCategory = normalizeLocationCategory(
      primaryHint?.isBuilding ? "building" : undefined,
      primaryHint?.subclass,
      primaryHint?.categoryClass,
    );
    const coordText = `${coordinates[1].toFixed(5)}, ${coordinates[0].toFixed(5)}`;

    return {
      id: `inspect-${++this.seqCounter}`,
      source: "map_tap",
      coordinates,
      title: featureName ?? coordText,
      subtitle: "",
      address: "",
      countryCode: "TW",
      city: "",
      categoryLabel: normalizedCategory.label,
      suggestedCategory: normalizedCategory.suggestedCategory,
      featureType: "poi",
      isResolvingDetails: true,
      isLoadingWiki: Boolean(featureName),
      wikipedia: null,
      distanceFromUserKm: this.computeDistanceKm(userGpsLocation, coordinates),
      ...(primaryHint ? { matchedFeatureHint: primaryHint } : {}),
    };
  }

  /**
   * Merges reverse-geocoded street address, district, country, and OSM category
   * with the initial MapLibre vector feature hint. Pure residential buildings
   * without a POI/store name automatically promote their street address to the
   * primary card title.
   */
  public mergeReverseGeocodingResult(
    current: InspectedLocationState,
    prefill: ReverseGeocodingPrefill | null,
    locale: LocaleCode,
  ): InspectedLocationState {
    const featureName = pickBestRenderedFeatureName(
      current.matchedFeatureHint,
      locale,
    );
    const reverseTitle = prefill?.title?.trim() ?? "";
    const reverseAddress = prefill?.address?.trim() ?? "";
    const coordText = `${current.coordinates[1].toFixed(5)}, ${current.coordinates[0].toFixed(5)}`;

    // Prefer named vector POI/building -> reverse geocoder POI/building/street title -> full address -> coordinates
    const resolvedTitle =
      featureName ||
      reverseTitle ||
      reverseAddress.split(",")[0]?.trim() ||
      coordText;

    const resolvedAddress = reverseAddress || reverseTitle || coordText;
    const resolvedCity = (prefill?.city ?? prefill?.district ?? current.city).trim();
    const resolvedCountry = (prefill?.countryCode ?? current.countryCode).trim() || "TW";
    const resolvedState = prefill?.stateOrRegion ?? current.stateOrRegion;

    const normalizedCategory = normalizeLocationCategory(
      prefill?.osmKey ??
        (current.matchedFeatureHint?.isBuilding ? "building" : undefined),
      prefill?.osmValue ?? current.matchedFeatureHint?.subclass,
      current.matchedFeatureHint?.categoryClass,
    );

    const subtitleParts = [
      prefill?.district && prefill.district !== resolvedCity ? prefill.district : "",
      resolvedCity && resolvedCity !== resolvedTitle ? resolvedCity : "",
      resolvedState && resolvedState !== resolvedCity ? resolvedState : "",
    ].filter((part) => part.length > 0);

    return {
      ...current,
      title: resolvedTitle,
      subtitle: subtitleParts.join(", "),
      address: resolvedAddress,
      countryCode: resolvedCountry,
      city: resolvedCity || resolvedTitle,
      ...(resolvedState ? { stateOrRegion: resolvedState } : {}),
      categoryLabel: normalizedCategory.label,
      suggestedCategory: normalizedCategory.suggestedCategory,
      featureType: prefill?.featureType ?? current.featureType,
      isResolvingDetails: false,
    };
  }

  public async fetchWikipediaSummary(
    title: string,
    locale: LocaleCode,
    options?: WikipediaFetchOptions,
  ): Promise<WikipediaSummaryData | null> {
    return this.wikipediaClient.fetchSummary(title, locale, options);
  }

  public async fetchOsmVenueDetails(
    coordinates: Coordinates,
    title: string,
  ): Promise<OsmVenueDetails | null> {
    return this.overpassClient.fetchVenueDetails({ coordinates, title });
  }

  /**
   * Merges enriched OSM venue details (opening hours, website, floor, cuisine,
   * accessibility, and upgraded venue category) into the inspected location.
   */
  public mergeOsmVenueDetails(
    current: InspectedLocationState,
    details: OsmVenueDetails | null,
  ): InspectedLocationState {
    if (!details) {
      return {
        ...current,
        isLoadingOsmDetails: false,
      };
    }

    const isGenericCurrentCategory =
      current.categoryLabel["zh-TW"] === "街道地址" ||
      current.categoryLabel["zh-TW"] === "選取位置" ||
      current.categoryLabel["zh-TW"] === "建築物" ||
      current.categoryLabel["zh-TW"] === "地標";

    const upgradedCategory =
      isGenericCurrentCategory && (details.osmKey || details.osmValue)
        ? normalizeLocationCategory(details.osmKey, details.osmValue)
        : null;

    return {
      ...current,
      isLoadingOsmDetails: false,
      osmDetails: details,
      ...(upgradedCategory
        ? {
            categoryLabel: upgradedCategory.label,
            suggestedCategory: upgradedCategory.suggestedCategory,
          }
        : {}),
    };
  }

  public isTitleEligibleForWikipedia(
    state: InspectedLocationState,
  ): boolean {
    const title = state.title.trim();
    if (title.length < 2) {
      return false;
    }
    // Skip raw coordinates or bare street-number-only addresses
    if (/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(title)) {
      return false;
    }
    if (state.featureType === "address" && /\d/.test(title) && !state.matchedFeatureHint?.isPoi) {
      return false;
    }
    return true;
  }

  public findMatchingSavedPlace(
    state: InspectedLocationState | null,
    places: readonly PlaceFeature[],
  ): PlaceFeature | null {
    if (!state) {
      return null;
    }
    return findMatchingSavedPlace(state.coordinates, state.title, places);
  }

  /**
   * Pure local proximity search returning up to `maxItems` saved places from
   * the user's active workspace within `maxRadiusMeters` (default 2.5 km) of
   * the inspected location, excluding any already-matched duplicate pin.
   */
  public findNearbySavedPlaces(
    state: InspectedLocationState | null,
    places: readonly PlaceFeature[],
    options?: {
      readonly excludePlaceId?: string | null;
      readonly maxRadiusMeters?: number;
      readonly maxItems?: number;
    },
  ): readonly NearbySavedPlaceHint[] {
    if (!state || places.length === 0) {
      return [];
    }
    const maxRadiusMeters = options?.maxRadiusMeters ?? 2_500;
    const maxItems = options?.maxItems ?? 3;
    const excludeId = options?.excludePlaceId ?? null;

    const hints: NearbySavedPlaceHint[] = [];
    for (const place of places) {
      if (excludeId && place.id === excludeId) {
        continue;
      }
      const distKm = this.geodesicTool.haversineDistanceKm(
        state.coordinates,
        place.geometry.coordinates,
      );
      if (!Number.isFinite(distKm)) {
        continue;
      }
      const distanceMeters = Math.max(0, Math.round(distKm * 1000));
      if (distanceMeters <= maxRadiusMeters) {
        hints.push({ place, distanceMeters });
      }
    }

    hints.sort((a, b) => a.distanceMeters - b.distanceMeters);
    return hints.slice(0, maxItems);
  }
}
