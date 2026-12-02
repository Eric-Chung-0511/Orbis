import {
  CsvGeoJsonParser,
  GeoJsonValidator,
  GeodesicGeometryTool,
  sanitizeExternalHttpsUrl,
  type Coordinates,
  type CreatePlaceInput,
  type ImportRowError,
  type MultiFormatImportPreview,
  type PendingTakeoutGeocodeItem,
  type PlaceAttributeValue,
  type PlaceFeature,
  type PlaceStatus,
} from "../../domain/index.ts";

const AT_COORDS_PATTERN = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:[,/]|$)/;
const BANG_3D4D_PATTERN = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/;
const QUERY_Q_COORDS_PATTERN = /[?&](?:q|ll|center)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/;
const ISO_DATE_PREFIX_PATTERN = /^(\d{4}-\d{2}-\d{2})/;

export interface DeduplicatePlacesResult {
  readonly uniquePlaces: readonly CreatePlaceInput[];
  readonly skippedCount: number;
}

/**
 * Layer 3 Specialized Import Tool (100% local offline parsing):
 * Parses Google Takeout Saved Places GeoJSON (legacy & modern schema variants)
 * and Google Takeout Saved List CSVs (Want to go, Favorites, Starred places)
 * with regex coordinate extraction from Google Maps URLs, pending-geocoding
 * flagging, and geodesic 50m duplicate filtering.
 */
export class GoogleTakeoutParser {
  private readonly csvParser: CsvGeoJsonParser;
  private readonly validator: GeoJsonValidator;
  private readonly geodesicTool: GeodesicGeometryTool;

  public constructor(
    validator: GeoJsonValidator = new GeoJsonValidator(),
    csvParser: CsvGeoJsonParser = new CsvGeoJsonParser(validator),
    geodesicTool: GeodesicGeometryTool = new GeodesicGeometryTool(),
  ) {
    this.validator = validator;
    this.csvParser = csvParser;
    this.geodesicTool = geodesicTool;
  }

  /**
   * Detects whether a parsed JSON payload matches Google Takeout Saved Places
   * GeoJSON (legacy Title/Location/Published or modern location/date variants).
   */
  public isGoogleTakeoutJson(raw: unknown): boolean {
    if (typeof raw !== "object" || raw === null) {
      return false;
    }
    const obj = raw as { type?: unknown; features?: unknown };
    if (obj.type !== "FeatureCollection" || !Array.isArray(obj.features)) {
      return false;
    }
    if (obj.features.length === 0) {
      return false;
    }

    return obj.features.some((feature) => {
      if (typeof feature !== "object" || feature === null) {
        return false;
      }
      const props = (feature as { properties?: Record<string, unknown> })
        .properties;
      if (!props || typeof props !== "object") {
        return false;
      }
      return (
        "Location" in props ||
        "Google Maps URL" in props ||
        "google_maps_url" in props ||
        ("location" in props &&
          typeof props["location"] === "object" &&
          props["location"] !== null) ||
        ("Title" in props && "Published" in props)
      );
    });
  }

  /**
   * Detects whether CSV headers match Google Takeout Saved List CSV exports
   * (e.g., Title, Note, URL, Tags, Comment without explicit lat/lng columns).
   */
  public isGoogleTakeoutCsv(headers: readonly string[]): boolean {
    const normalized = new Set(headers.map((h) => h.trim().toLowerCase()));
    const hasTitle = normalized.has("title");
    const hasUrl = normalized.has("url");
    if (!hasTitle || !hasUrl) {
      return false;
    }
    const hasExplicitCoords =
      (normalized.has("lat") || normalized.has("latitude")) &&
      (normalized.has("lng") ||
        normalized.has("lon") ||
        normalized.has("longitude"));
    if (hasExplicitCoords) {
      return false;
    }
    return (
      normalized.has("note") ||
      normalized.has("comment") ||
      normalized.has("tags") ||
      headers.length <= 6
    );
  }

  /**
   * Extracts [lng, lat] coordinates embedded in a Google Maps URL using
   * `!3dlat!4dlng`, `@lat,lng`, or `?q=lat,lng` patterns.
   */
  public extractCoordinatesFromUrl(rawUrl: string): Coordinates | null {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      return null;
    }

    // Prefer exact pin marker `!3dLAT!4dLNG` over viewport center `@LAT,LNG`
    const bangMatch = BANG_3D4D_PATTERN.exec(trimmed);
    if (bangMatch?.[1] && bangMatch[2]) {
      const lat = Number(bangMatch[1]);
      const lng = Number(bangMatch[2]);
      if (this.isValidCoordinatePair(lng, lat)) {
        return [lng, lat];
      }
    }

    const atMatch = AT_COORDS_PATTERN.exec(trimmed);
    if (atMatch?.[1] && atMatch[2]) {
      const lat = Number(atMatch[1]);
      const lng = Number(atMatch[2]);
      if (this.isValidCoordinatePair(lng, lat)) {
        return [lng, lat];
      }
    }

    const qMatch = QUERY_Q_COORDS_PATTERN.exec(trimmed);
    if (qMatch?.[1] && qMatch[2]) {
      const lat = Number(qMatch[1]);
      const lng = Number(qMatch[2]);
      if (this.isValidCoordinatePair(lng, lat)) {
        return [lng, lat];
      }
    }

    return null;
  }

  /**
   * Parses Format A: Google Takeout Saved Places GeoJSON (legacy and modern schemas).
   */
  public parseTakeoutGeoJson(
    fileName: string,
    raw: unknown,
  ): MultiFormatImportPreview {
    const collection = raw as { features?: unknown[] };
    const features = Array.isArray(collection?.features)
      ? collection.features
      : [];
    const inferredStatus = this.inferStatusFromFileName(fileName);

    const validPlaces: CreatePlaceInput[] = [];
    const rowErrors: ImportRowError[] = [];
    const previewRows: Record<string, string>[] = [];

    features.forEach((entry, index) => {
      const rowNumber = index + 1;
      if (typeof entry !== "object" || entry === null) {
        rowErrors.push({
          rowNumber,
          message: "Feature entry is not an object.",
        });
        return;
      }

      const feature = entry as {
        geometry?: { type?: unknown; coordinates?: unknown };
        properties?: Record<string, unknown>;
      };
      const props = feature.properties ?? {};
      const legacyLocation = this.asRecord(props["Location"]);
      const modernLocation = this.asRecord(props["location"]);

      const coords = this.extractTakeoutJsonCoordinates(
        feature.geometry,
        legacyLocation,
        modernLocation,
      );
      if (!coords) {
        rowErrors.push({
          rowNumber,
          message: "Missing valid [longitude, latitude] coordinates.",
        });
        return;
      }

      const title =
        this.firstNonEmptyString([
          props["Title"],
          props["title"],
          props["name"],
          legacyLocation?.["Business Name"],
          modernLocation?.["name"],
          legacyLocation?.["Address"],
          modernLocation?.["address"],
        ]) ?? `Saved Place #${rowNumber}`;

      const address =
        this.firstNonEmptyString([
          legacyLocation?.["Address"],
          modernLocation?.["address"],
        ]) ?? "";

      const rawCountryCode =
        this.firstNonEmptyString([
          legacyLocation?.["Country Code"],
          modernLocation?.["country_code"],
          props["countryCode"],
        ]) ?? "XX";
      const countryCode = /^[A-Za-z]{2}$/.test(rawCountryCode)
        ? rawCountryCode.toUpperCase()
        : "XX";

      const city =
        this.extractCityFromAddress(address) ??
        this.firstNonEmptyString([
          legacyLocation?.["City"],
          modernLocation?.["city"],
        ]) ??
        "Unknown";

      const rawDate = this.firstNonEmptyString([
        props["Published"],
        props["date"],
        props["Updated"],
      ]);
      const visitedDate = this.extractIsoDate(rawDate);

      const comment =
        this.firstNonEmptyString([
          props["Comment"],
          props["comment"],
          props["Note"],
          props["note"],
        ]) ?? "";

      const rawSourceUrl = this.firstNonEmptyString([
        props["Google Maps URL"],
        props["google_maps_url"],
        props["url"],
        props["URL"],
      ]);
      const sourceUrl = rawSourceUrl
        ? this.safeHttpsUrl(rawSourceUrl)
        : undefined;

      const attributes: Record<string, PlaceAttributeValue> = {
        importSource: "google_takeout_json",
      };
      if (sourceUrl) {
        attributes["sourceUrl"] = sourceUrl;
      }
      if (address) {
        attributes["address"] = address;
      }

      const markdownParts: string[] = [];
      if (comment) {
        markdownParts.push(comment);
      }
      if (address) {
        markdownParts.push(`Address: ${address}`);
      }

      try {
        const validated = this.validator.validateCreateInput({
          coordinates: coords,
          title: title.slice(0, 140),
          countryCode,
          city: city.slice(0, 100),
          status: inferredStatus,
          category: "travel",
          tags: ["google-takeout"],
          ...(visitedDate ? { visitedDate } : {}),
          markdownNote: markdownParts.join("\n\n").slice(0, 5000),
          images: [],
          attributes,
          metrics: {},
        });
        validPlaces.push(validated);

        if (previewRows.length < 5) {
          previewRows.push({
            Title: validated.title,
            Country: validated.countryCode,
            City: validated.city,
            Coordinates: `${coords[1].toFixed(4)}, ${coords[0].toFixed(4)}`,
            Date: visitedDate ?? "",
          });
        }
      } catch (error) {
        rowErrors.push({
          rowNumber,
          message:
            error instanceof Error
              ? error.message
              : "Failed to validate Google Takeout feature.",
        });
      }
    });

    return {
      kind: "google_takeout_json",
      fileName,
      headers: ["Title", "Country", "City", "Coordinates", "Date"],
      mapping: {},
      totalRows: features.length,
      previewRows,
      validPlaces,
      pendingGeocodeItems: [],
      tracks: [],
      trackEndpointPlaces: [],
      rowErrors,
      detectedMetricFields: [],
      detectedDimensionFields: ["importSource"],
      duplicateCount: 0,
    };
  }

  /**
   * Parses Format B: Google Takeout Saved List CSV (Want to go, Favorites, Starred).
   * Rows with URL-embedded coordinates are added to `validPlaces`; rows without
   * embedded coordinates are returned in `pendingGeocodeItems` with `needsGeocoding: true`.
   */
  public parseTakeoutCsv(
    fileName: string,
    content: string,
  ): MultiFormatImportPreview {
    const table = this.csvParser.parseCsvTable(content);
    const inferredStatus = this.inferStatusFromFileName(fileName);
    const titleCol = this.findHeader(table.headers, ["title", "name"]);
    const urlCol = this.findHeader(table.headers, ["url", "google maps url"]);
    const noteCol = this.findHeader(table.headers, ["note", "notes"]);
    const commentCol = this.findHeader(table.headers, ["comment", "description"]);
    const tagsCol = this.findHeader(table.headers, ["tags", "tag"]);

    const validPlaces: CreatePlaceInput[] = [];
    const pendingGeocodeItems: PendingTakeoutGeocodeItem[] = [];
    const rowErrors: ImportRowError[] = [];

    table.rows.forEach((row, index) => {
      const rowNumber = index + 2; // 1-based header + row offset
      const title = (titleCol ? row[titleCol] : "")?.trim() ?? "";
      const rawUrl = (urlCol ? row[urlCol] : "")?.trim() ?? "";
      const note = (noteCol ? row[noteCol] : "")?.trim() ?? "";
      const comment = (commentCol ? row[commentCol] : "")?.trim() ?? "";
      const rawTags = (tagsCol ? row[tagsCol] : "")?.trim() ?? "";

      if (!title && !rawUrl) {
        return;
      }

      const resolvedTitle = (title || `Saved Place #${index + 1}`).slice(0, 140);
      const sourceUrl = rawUrl ? this.safeHttpsUrl(rawUrl) : undefined;
      const combinedNote = [note, comment]
        .filter((part) => part.length > 0)
        .join("\n\n");
      const tags = Array.from(
        new Set([
          "google-takeout",
          ...rawTags
            .split(/[;,|]/)
            .map((t) => t.trim())
            .filter((t) => t.length > 0),
        ]),
      ).slice(0, 16);

      const coords = this.extractCoordinatesFromUrl(rawUrl);
      if (!coords) {
        pendingGeocodeItems.push({
          id: `takeout-pending-${rowNumber}`,
          rowNumber,
          title: resolvedTitle,
          note: combinedNote,
          tags,
          ...(sourceUrl ? { sourceUrl } : {}),
          status: inferredStatus,
          needsGeocoding: true,
        });
        return;
      }

      const attributes: Record<string, PlaceAttributeValue> = {
        importSource: "google_takeout_csv",
      };
      if (sourceUrl) {
        attributes["sourceUrl"] = sourceUrl;
      }

      try {
        const validated = this.validator.validateCreateInput({
          coordinates: coords,
          title: resolvedTitle,
          countryCode: "XX",
          city: "Unknown",
          status: inferredStatus,
          category: "travel",
          tags,
          markdownNote: combinedNote.slice(0, 5000),
          images: [],
          attributes,
          metrics: {},
        });
        validPlaces.push(validated);
      } catch (error) {
        rowErrors.push({
          rowNumber,
          message:
            error instanceof Error
              ? error.message
              : "Failed to validate Google Takeout CSV row.",
        });
      }
    });

    return {
      kind: "google_takeout_csv",
      fileName,
      headers: table.headers,
      mapping: {},
      totalRows: table.rows.length,
      previewRows: table.rows.slice(0, 5),
      validPlaces,
      pendingGeocodeItems,
      tracks: [],
      trackEndpointPlaces: [],
      rowErrors,
      detectedMetricFields: [],
      detectedDimensionFields: ["importSource"],
      duplicateCount: 0,
    };
  }

  /**
   * Filters out duplicate places sharing the same normalized title within
   * `thresholdMeters` (default 50m) of any existing or already-accepted place.
   */
  public deduplicatePlaces(
    incoming: readonly CreatePlaceInput[],
    existing: readonly PlaceFeature[] = [],
    thresholdMeters = 50,
  ): DeduplicatePlacesResult {
    const thresholdKm = Math.max(0.001, thresholdMeters / 1000);
    const seen: Array<{ readonly titleKey: string; readonly coords: Coordinates }> =
      existing.map((place) => ({
        titleKey: place.properties.title.trim().toLowerCase(),
        coords: place.geometry.coordinates,
      }));

    const uniquePlaces: CreatePlaceInput[] = [];
    let skippedCount = 0;

    for (const candidate of incoming) {
      const titleKey = candidate.title.trim().toLowerCase();
      const isDuplicate = seen.some(
        (item) =>
          item.titleKey === titleKey &&
          this.geodesicTool.haversineDistanceKm(
            item.coords,
            candidate.coordinates,
          ) <= thresholdKm,
      );

      if (isDuplicate) {
        skippedCount += 1;
        continue;
      }

      seen.push({ titleKey, coords: candidate.coordinates });
      uniquePlaces.push(candidate);
    }

    return { uniquePlaces, skippedCount };
  }

  private extractTakeoutJsonCoordinates(
    geometry: { type?: unknown; coordinates?: unknown } | undefined,
    legacyLocation: Record<string, unknown> | null,
    modernLocation: Record<string, unknown> | null,
  ): Coordinates | null {
    if (
      geometry?.type === "Point" &&
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length >= 2
    ) {
      const lng = Number(geometry.coordinates[0]);
      const lat = Number(geometry.coordinates[1]);
      if (this.isValidCoordinatePair(lng, lat) && !(lng === 0 && lat === 0)) {
        return [lng, lat];
      }
    }

    const legacyGeo = this.asRecord(legacyLocation?.["Geo Coordinates"]);
    if (legacyGeo) {
      const lat = Number(legacyGeo["Latitude"]);
      const lng = Number(legacyGeo["Longitude"]);
      if (this.isValidCoordinatePair(lng, lat) && !(lng === 0 && lat === 0)) {
        return [lng, lat];
      }
    }

    if (modernLocation) {
      const lat = Number(modernLocation["latitude"]);
      const lng = Number(modernLocation["longitude"]);
      if (this.isValidCoordinatePair(lng, lat) && !(lng === 0 && lat === 0)) {
        return [lng, lat];
      }
    }

    return null;
  }

  private inferStatusFromFileName(fileName: string): PlaceStatus {
    const lower = fileName.toLowerCase();
    if (
      lower.includes("want to go") ||
      lower.includes("want_to_go") ||
      lower.includes("wishlist") ||
      lower.includes("想去")
    ) {
      return "wishlist";
    }
    return "visited";
  }

  private extractCityFromAddress(address: string): string | null {
    if (!address) {
      return null;
    }
    const parts = address
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (parts.length >= 3) {
      return parts[parts.length - 3] ?? null;
    }
    if (parts.length === 2) {
      return parts[0] ?? null;
    }
    return null;
  }

  private extractIsoDate(raw: string | null): string | undefined {
    if (!raw) {
      return undefined;
    }
    const match = ISO_DATE_PREFIX_PATTERN.exec(raw.trim());
    return match?.[1];
  }

  private safeHttpsUrl(rawUrl: string): string | undefined {
    try {
      return sanitizeExternalHttpsUrl(rawUrl) ?? undefined;
    } catch {
      return undefined;
    }
  }

  private findHeader(
    headers: readonly string[],
    candidates: readonly string[],
  ): string | undefined {
    const lowered = new Set(candidates.map((c) => c.toLowerCase()));
    return headers.find((header) => lowered.has(header.trim().toLowerCase()));
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    return null;
  }

  private firstNonEmptyString(values: readonly unknown[]): string | null {
    for (const val of values) {
      if (typeof val === "string" && val.trim().length > 0) {
        return val.trim();
      }
    }
    return null;
  }

  private isValidCoordinatePair(lng: number, lat: number): boolean {
    return (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90
    );
  }
}
