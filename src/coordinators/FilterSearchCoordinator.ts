import {
  collectPlaceCompanions,
  formatLocalIsoDate,
  getEffectiveVisitCount,
  sortVisitLogsDescending,
} from "../domain/PlaceMemoryMatcher.ts";
import { RandomPlacePicker } from "../domain/RandomPlacePicker.ts";
import type {
  CountryCode,
  PlaceFeature,
  PlacesFeatureCollection,
  VisitLogEntry,
} from "../domain/place-schema.ts";
import type {
  CountryPlaceStats,
  DimensionFilter,
  FilterCriteria,
  PlaceCategoryFilter,
  PlaceStatusFilter,
} from "../domain/types.ts";

const DEFAULT_FILTER_CRITERIA: FilterCriteria = {
  status: "all",
  countryCode: "ALL",
  category: "all",
  tag: null,
  companion: null,
  searchQuery: "",
  dimensionFilter: null,
  timelineYearCutoff: null,
};

/**
 * Layer 2 Coordinator:
 * Coordinates multi-dimensional filtering (status, country, category, tag, keyword search,
 * and analytics cross-filtering by any dimension/attribute) and computes country/world stats.
 */
export class FilterSearchCoordinator {
  private criteria: FilterCriteria;
  private readonly randomPicker: RandomPlacePicker;

  public constructor(
    initialCriteria: Partial<FilterCriteria> = {},
    randomPicker: RandomPlacePicker = new RandomPlacePicker(),
  ) {
    this.criteria = {
      ...DEFAULT_FILTER_CRITERIA,
      ...initialCriteria,
    };
    this.randomPicker = randomPicker;
  }

  public getCriteria(): FilterCriteria {
    return this.criteria;
  }

  public setStatus(status: PlaceStatusFilter): FilterCriteria {
    this.criteria = { ...this.criteria, status };
    return this.criteria;
  }

  public setCountryCode(countryCode: string | "ALL"): FilterCriteria {
    const normalized =
      countryCode === "ALL" ? "ALL" : countryCode.trim().toUpperCase();
    this.criteria = { ...this.criteria, countryCode: normalized };
    return this.criteria;
  }

  public setCategory(category: PlaceCategoryFilter): FilterCriteria {
    this.criteria = { ...this.criteria, category };
    return this.criteria;
  }

  public setTag(tag: string | null): FilterCriteria {
    const normalized = tag && tag.trim().length > 0 ? tag.trim() : null;
    this.criteria = { ...this.criteria, tag: normalized };
    return this.criteria;
  }

  public setCompanion(companion: string | null): FilterCriteria {
    const normalized =
      companion && companion.trim().length > 0 ? companion.trim() : null;
    this.criteria = { ...this.criteria, companion: normalized };
    return this.criteria;
  }

  public setSearchQuery(searchQuery: string): FilterCriteria {
    this.criteria = { ...this.criteria, searchQuery };
    return this.criteria;
  }

  public setDimensionFilter(filter: DimensionFilter | null): FilterCriteria {
    if (
      filter &&
      this.criteria.dimensionFilter &&
      this.criteria.dimensionFilter.field === filter.field &&
      this.criteria.dimensionFilter.value === filter.value
    ) {
      this.criteria = { ...this.criteria, dimensionFilter: null };
      return this.criteria;
    }

    this.criteria = { ...this.criteria, dimensionFilter: filter };
    return this.criteria;
  }

  public setTimelineYearCutoff(yearCutoff: number | null): FilterCriteria {
    this.criteria = { ...this.criteria, timelineYearCutoff: yearCutoff };
    return this.criteria;
  }

  /**
   * Extracts a calendar year (YYYY) from either `visitedDate` (travel points)
   * or `attributes.commissionedYear` / `attributes.year` (analytics datasets).
   */
  public extractFeatureYear(feature: PlaceFeature): number | null {
    const props = feature.properties;
    if (props.visitedDate && /^\d{4}-\d{2}-\d{2}$/.test(props.visitedDate)) {
      const parsed = Number.parseInt(props.visitedDate.slice(0, 4), 10);
      if (Number.isFinite(parsed) && parsed >= 1900 && parsed <= 2100) {
        return parsed;
      }
    }

    if (props.visitLogs && props.visitLogs.length > 0) {
      let latestYear: number | null = null;
      for (const log of props.visitLogs) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(log.date)) {
          const parsed = Number.parseInt(log.date.slice(0, 4), 10);
          if (
            Number.isFinite(parsed) &&
            parsed >= 1900 &&
            parsed <= 2100 &&
            (latestYear === null || parsed > latestYear)
          ) {
            latestYear = parsed;
          }
        }
      }
      if (latestYear !== null) {
        return latestYear;
      }
    }

    const attrs = props.attributes ?? {};
    for (const key of ["commissionedYear", "year", "openedYear", "builtYear"]) {
      const candidate = attrs[key];
      if (typeof candidate === "number" && Number.isFinite(candidate)) {
        const rounded = Math.trunc(candidate);
        if (rounded >= 1900 && rounded <= 2100) {
          return rounded;
        }
      }
      if (typeof candidate === "string" && /^\d{4}/.test(candidate.trim())) {
        const parsed = Number.parseInt(candidate.trim().slice(0, 4), 10);
        if (Number.isFinite(parsed) && parsed >= 1900 && parsed <= 2100) {
          return parsed;
        }
      }
    }

    return null;
  }

  public reset(): FilterCriteria {
    this.criteria = { ...DEFAULT_FILTER_CRITERIA };
    this.randomPicker.reset();
    return this.criteria;
  }

  public pickRandomPlace(
    candidates: readonly PlaceFeature[],
  ): PlaceFeature | null {
    return this.randomPicker.pick(candidates);
  }

  public resetRandomPickHistory(): void {
    this.randomPicker.reset();
  }

  public filterPlaces(places: readonly PlaceFeature[]): PlaceFeature[] {
    const {
      status,
      countryCode,
      category,
      tag,
      companion,
      searchQuery,
      dimensionFilter,
      timelineYearCutoff,
    } = this.criteria;
    const normalizedQuery = searchQuery.trim().toLowerCase();

    return places.filter((feature) => {
      const props = feature.properties;

      if (status !== "all" && props.status !== status) {
        return false;
      }

      if (countryCode !== "ALL" && props.countryCode !== countryCode) {
        return false;
      }

      if (category !== "all" && props.category !== category) {
        return false;
      }

      if (tag !== null && !props.tags.includes(tag)) {
        return false;
      }

      if (companion !== null && companion !== undefined) {
        const placeCompanions = collectPlaceCompanions(feature);
        if (!placeCompanions.includes(companion)) {
          return false;
        }
      }

      if (dimensionFilter !== null) {
        const actualValue = this.getFieldValue(feature, dimensionFilter.field);
        if (actualValue !== dimensionFilter.value) {
          return false;
        }
      }

      if (timelineYearCutoff !== null && timelineYearCutoff !== undefined) {
        const featureYear = this.extractFeatureYear(feature);
        if (featureYear === null || featureYear > timelineYearCutoff) {
          return false;
        }
      }

      if (normalizedQuery.length > 0) {
        const attributeValues = Object.values(props.attributes ?? {}).map((v) =>
          v === null ? "" : String(v),
        );
        const visitLogTokens = (props.visitLogs ?? []).flatMap((log) => [
          log.date,
          log.note,
          log.occasion ?? "",
          ...(log.companions ?? []),
        ]);
        const searchable = [
          props.title,
          props.city,
          props.stateOrRegion ?? "",
          props.countryCode,
          props.category,
          props.markdownNote,
          ...props.tags,
          ...(props.companions ?? []),
          ...visitLogTokens,
          ...attributeValues,
        ]
          .join(" ")
          .toLowerCase();

        if (!searchable.includes(normalizedQuery)) {
          return false;
        }
      }

      return true;
    });
  }

  public toFeatureCollection(
    places: readonly PlaceFeature[],
  ): PlacesFeatureCollection {
    return {
      type: "FeatureCollection",
      features: [...places],
    };
  }

  public computeCountryStats(
    places: readonly PlaceFeature[],
    hubCodes: readonly string[],
  ): Record<string, CountryPlaceStats> {
    const stats: Record<
      string,
      { total: number; visited: number; wishlist: number }
    > = {};

    for (const code of hubCodes) {
      stats[code] = { total: 0, visited: 0, wishlist: 0 };
    }

    for (const feature of places) {
      const code = feature.properties.countryCode;
      if (!stats[code]) {
        stats[code] = { total: 0, visited: 0, wishlist: 0 };
      }
      stats[code].total += 1;
      if (feature.properties.status === "visited") {
        stats[code].visited += 1;
      } else {
        stats[code].wishlist += 1;
      }
    }

    return stats;
  }

  public computeWorldStats(places: readonly PlaceFeature[]): CountryPlaceStats {
    let visited = 0;
    let wishlist = 0;

    for (const feature of places) {
      if (feature.properties.status === "visited") {
        visited += 1;
      } else {
        wishlist += 1;
      }
    }

    return {
      total: places.length,
      visited,
      wishlist,
    };
  }

  public extractAvailableTags(places: readonly PlaceFeature[]): string[] {
    const counts = new Map<string, number>();
    for (const feature of places) {
      for (const tag of feature.properties.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }

  public extractAvailableCompanions(
    places: readonly PlaceFeature[],
  ): string[] {
    const counts = new Map<string, number>();
    for (const feature of places) {
      for (const companion of collectPlaceCompanions(feature)) {
        counts.set(companion, (counts.get(companion) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);
  }

  public getPlaceCompanions(place: PlaceFeature): string[] {
    return collectPlaceCompanions(place);
  }

  public getPlaceVisitCount(place: PlaceFeature): number {
    return getEffectiveVisitCount(place);
  }

  public getSortedVisitLogs(place: PlaceFeature): VisitLogEntry[] {
    return sortVisitLogsDescending(place.properties.visitLogs ?? []);
  }

  public getLocalIsoDate(daysOffset = 0): string {
    return formatLocalIsoDate(daysOffset);
  }

  public extractAvailableCountries(
    places: readonly PlaceFeature[],
    hubCodes: readonly CountryCode[],
  ): CountryCode[] {
    const set = new Set<CountryCode>(hubCodes);
    for (const feature of places) {
      set.add(feature.properties.countryCode);
    }
    return Array.from(set);
  }

  private getFieldValue(feature: PlaceFeature, field: string): string | null {
    const props = feature.properties;
    switch (field) {
      case "countryCode":
        return props.countryCode;
      case "city":
        return props.city;
      case "stateOrRegion":
        return props.stateOrRegion ?? null;
      case "category":
        return props.category;
      case "status":
        return props.status;
      default: {
        const value = props.attributes?.[field];
        return value === undefined || value === null ? null : String(value);
      }
    }
  }
}
