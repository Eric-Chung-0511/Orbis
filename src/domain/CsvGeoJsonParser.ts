import {
  DomainValidationError,
  GeoJsonValidator,
} from "./GeoJsonValidator.ts";
import {
  PLACE_CATEGORIES,
  PLACE_STATUSES,
  type CreatePlaceInput,
  type PlaceAttributeValue,
  type PlaceCategory,
  type PlaceStatus,
} from "./place-schema.ts";
import type {
  ImportColumnMapping,
  ImportPreviewResult,
  ImportRowError,
} from "./types.ts";

export interface ParsedCsvTable {
  readonly headers: readonly string[];
  readonly rows: readonly Readonly<Record<string, string>>[];
}

const LNG_CANDIDATES = ["lng", "lon", "long", "longitude", "x", "coord_lng"];
const LAT_CANDIDATES = ["lat", "latitude", "y", "coord_lat"];
const TITLE_CANDIDATES = ["title", "name", "place", "facility", "site", "label"];
const COUNTRY_CANDIDATES = ["countrycode", "country_code", "country", "iso", "iso2", "iso_a2"];
const CITY_CANDIDATES = ["city", "town", "municipality", "metro", "location"];
const STATE_CANDIDATES = ["stateorregion", "state_or_region", "state", "region", "province", "prefecture"];
const STATUS_CANDIDATES = ["status", "visit_status"];
const CATEGORY_CANDIDATES = ["category", "type", "kind"];
const TAGS_CANDIDATES = ["tags", "keywords"];
const RATING_CANDIDATES = ["rating", "score", "stars"];
const DATE_CANDIDATES = ["visiteddate", "visited_date", "date"];
const NOTE_CANDIDATES = ["markdownnote", "note", "notes", "description", "comment"];

/**
 * Layer 3 Specialized Tool:
 * Pure OOP CSV and GeoJSON parser with automatic header detection, flexible column mapping,
 * strict GeoJsonValidator enforcement, and resilient row-numbered error reporting.
 * Only WorkspaceDatasetManager is permitted to invoke this tool.
 */
export class CsvGeoJsonParser {
  private readonly validator: GeoJsonValidator;

  public constructor(validator: GeoJsonValidator = new GeoJsonValidator()) {
    this.validator = validator;
  }

  public detectFormat(fileName: string, content: string): "csv" | "geojson" {
    const lowerName = fileName.trim().toLowerCase();
    if (lowerName.endsWith(".geojson") || lowerName.endsWith(".json")) {
      return "geojson";
    }
    const trimmed = content.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      return "geojson";
    }
    return "csv";
  }

  /**
   * Parses RFC 4180 CSV text (supporting quoted commas, escaped quotes, and CRLF/LF).
   */
  public parseCsvTable(content: string): ParsedCsvTable {
    const cleaned = content.replace(/^\uFEFF/, "");
    const rawRows: string[][] = [];
    let currentRow: string[] = [];
    let currentCell = "";
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i]!;
      const next = cleaned[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          currentCell += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          currentCell += ch;
        }
        continue;
      }

      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        currentRow.push(currentCell.trim());
        currentCell = "";
      } else if (ch === "\r" && next === "\n") {
        currentRow.push(currentCell.trim());
        rawRows.push(currentRow);
        currentRow = [];
        currentCell = "";
        i += 1;
      } else if (ch === "\n" || ch === "\r") {
        currentRow.push(currentCell.trim());
        rawRows.push(currentRow);
        currentRow = [];
        currentCell = "";
      } else {
        currentCell += ch;
      }
    }

    if (currentCell.length > 0 || currentRow.length > 0) {
      currentRow.push(currentCell.trim());
      rawRows.push(currentRow);
    }

    const nonEmptyRows = rawRows.filter((row) =>
      row.some((cell) => cell.length > 0),
    );
    if (nonEmptyRows.length === 0) {
      return { headers: [], rows: [] };
    }

    const headers = nonEmptyRows[0]!.map((header, idx) =>
      header.length > 0 ? header : `column_${idx + 1}`,
    );

    const rows = nonEmptyRows.slice(1).map((cells) => {
      const record: Record<string, string> = {};
      headers.forEach((header, idx) => {
        record[header] = cells[idx] ?? "";
      });
      return record;
    });

    return { headers, rows };
  }

  public suggestMapping(
    headers: readonly string[],
    sampleRows: readonly Readonly<Record<string, string>>[] = [],
  ): ImportColumnMapping {
    const findHeader = (candidates: readonly string[]): string | undefined => {
      const lowerMap = new Map(
        headers.map((header) => [header.toLowerCase().replace(/\s+/g, "_"), header]),
      );
      for (const candidate of candidates) {
        const direct = lowerMap.get(candidate);
        if (direct) {
          return direct;
        }
      }
      return headers.find((header) => {
        const normalized = header.toLowerCase().replace(/\s+/g, "_");
        return candidates.some((c) => normalized.includes(c));
      });
    };

    const longitude = findHeader(LNG_CANDIDATES);
    const latitude = findHeader(LAT_CANDIDATES);
    const title = findHeader(TITLE_CANDIDATES);
    const countryCode = findHeader(COUNTRY_CANDIDATES);
    const city = findHeader(CITY_CANDIDATES);
    const stateOrRegion = findHeader(STATE_CANDIDATES);
    const status = findHeader(STATUS_CANDIDATES);
    const category = findHeader(CATEGORY_CANDIDATES);
    const tags = findHeader(TAGS_CANDIDATES);
    const rating = findHeader(RATING_CANDIDATES);
    const visitedDate = findHeader(DATE_CANDIDATES);
    const markdownNote = findHeader(NOTE_CANDIDATES);

    const reserved = new Set(
      [
        longitude,
        latitude,
        title,
        countryCode,
        city,
        stateOrRegion,
        status,
        category,
        tags,
        rating,
        visitedDate,
        markdownNote,
      ].filter((value): value is string => Boolean(value)),
    );

    const metricFields: string[] = [];
    const dimensionFields: string[] = [];

    for (const header of headers) {
      if (reserved.has(header)) {
        continue;
      }
      const values = sampleRows
        .map((row) => (row[header] ?? "").trim())
        .filter((val) => val.length > 0);
      if (values.length === 0) {
        continue;
      }
      const allNumeric = values.every((val) => Number.isFinite(Number(val)));
      if (allNumeric) {
        metricFields.push(header);
      } else {
        dimensionFields.push(header);
      }
    }

    return {
      ...(longitude ? { longitude } : {}),
      ...(latitude ? { latitude } : {}),
      ...(title ? { title } : {}),
      ...(countryCode ? { countryCode } : {}),
      ...(city ? { city } : {}),
      ...(stateOrRegion ? { stateOrRegion } : {}),
      ...(status ? { status } : {}),
      ...(category ? { category } : {}),
      ...(tags ? { tags } : {}),
      ...(rating ? { rating } : {}),
      ...(visitedDate ? { visitedDate } : {}),
      ...(markdownNote ? { markdownNote } : {}),
      metricFields,
      dimensionFields,
    };
  }

  public parseAndValidate(
    fileName: string,
    content: string,
    customMapping?: ImportColumnMapping,
  ): ImportPreviewResult {
    const format = this.detectFormat(fileName, content);
    if (format === "geojson") {
      return this.parseGeoJson(content);
    }
    return this.parseCsv(content, customMapping);
  }

  private parseCsv(
    content: string,
    customMapping?: ImportColumnMapping,
  ): ImportPreviewResult {
    const table = this.parseCsvTable(content);
    const suggested = this.suggestMapping(table.headers, table.rows.slice(0, 20));
    const mapping: ImportColumnMapping = {
      ...suggested,
      ...customMapping,
    };

    if (table.headers.length === 0 || table.rows.length === 0) {
      return {
        format: "csv",
        headers: table.headers,
        mapping,
        totalRows: 0,
        previewRows: [],
        validPlaces: [],
        rowErrors: [
          {
            rowNumber: 1,
            message: "CSV file contains no data rows.",
          },
        ],
        detectedMetricFields: mapping.metricFields ?? [],
        detectedDimensionFields: mapping.dimensionFields ?? [],
      };
    }

    const validPlaces: CreatePlaceInput[] = [];
    const rowErrors: ImportRowError[] = [];
    const metricSet = new Set(mapping.metricFields ?? []);
    const dimensionSet = new Set(mapping.dimensionFields ?? []);
    const coreColumns = new Set(
      [
        mapping.longitude,
        mapping.latitude,
        mapping.title,
        mapping.countryCode,
        mapping.city,
        mapping.stateOrRegion,
        mapping.status,
        mapping.category,
        mapping.tags,
        mapping.rating,
        mapping.visitedDate,
        mapping.markdownNote,
      ].filter((col): col is string => Boolean(col)),
    );

    table.rows.forEach((row, index) => {
      const rowNumber = index + 2; // 1-based line number including header row
      try {
        const lngRaw = mapping.longitude ? row[mapping.longitude] : "";
        const latRaw = mapping.latitude ? row[mapping.latitude] : "";
        const lng = Number(lngRaw);
        const lat = Number(latRaw);

        if (!lngRaw || !latRaw || !Number.isFinite(lng) || !Number.isFinite(lat)) {
          throw new Error(
            `Missing or invalid coordinates (lng="${lngRaw ?? ""}", lat="${latRaw ?? ""}").`,
          );
        }

        const title = (mapping.title ? row[mapping.title] : "")?.trim() || "";
        const countryCode = (
          mapping.countryCode ? row[mapping.countryCode] : "US"
        )
          ?.trim()
          .toUpperCase();
        const city =
          (mapping.city ? row[mapping.city] : "")?.trim() ||
          (mapping.stateOrRegion ? row[mapping.stateOrRegion] : "")?.trim() ||
          "Unknown";
        const stateOrRegion = mapping.stateOrRegion
          ? row[mapping.stateOrRegion]?.trim() || undefined
          : undefined;

        const rawStatus = (mapping.status ? row[mapping.status] : "")
          ?.trim()
          .toLowerCase();
        const status: PlaceStatus = (PLACE_STATUSES as readonly string[]).includes(
          rawStatus ?? "",
        )
          ? (rawStatus as PlaceStatus)
          : "visited";

        const rawCategory = (mapping.category ? row[mapping.category] : "")
          ?.trim()
          .toLowerCase();
        const category: PlaceCategory = (
          PLACE_CATEGORIES as readonly string[]
        ).includes(rawCategory ?? "")
          ? (rawCategory as PlaceCategory)
          : "travel";

        const tags = (mapping.tags ? row[mapping.tags] : "")
          ?.split(/[;|,]/)
          .map((t) => t.trim())
          .filter((t) => t.length > 0) ?? [];

        const ratingRaw = mapping.rating ? row[mapping.rating]?.trim() : "";
        const rating =
          ratingRaw && Number.isFinite(Number(ratingRaw))
            ? Math.round(Number(ratingRaw))
            : undefined;

        const visitedDate = mapping.visitedDate
          ? row[mapping.visitedDate]?.trim() || undefined
          : undefined;

        const markdownNote =
          (mapping.markdownNote ? row[mapping.markdownNote] : "") ?? "";

        const metrics: Record<string, number> = {};
        const attributes: Record<string, PlaceAttributeValue> = {};

        for (const header of table.headers) {
          if (coreColumns.has(header)) {
            continue;
          }
          const cellValue = (row[header] ?? "").trim();
          if (cellValue.length === 0) {
            continue;
          }
          if (metricSet.has(header)) {
            const numeric = Number(cellValue);
            if (!Number.isFinite(numeric)) {
              throw new Error(
                `Metric column "${header}" must be numeric, got "${cellValue}".`,
              );
            }
            metrics[header] = numeric;
          } else {
            attributes[header] = this.coerceAttributeValue(cellValue);
            dimensionSet.add(header);
          }
        }

        const candidate: CreatePlaceInput = this.validator.validateCreateInput({
          coordinates: [lng, lat],
          title,
          countryCode,
          city,
          ...(stateOrRegion ? { stateOrRegion } : {}),
          status,
          category,
          tags,
          ...(rating !== undefined ? { rating } : {}),
          ...(visitedDate ? { visitedDate } : {}),
          markdownNote,
          images: [],
          attributes,
          metrics,
        });

        validPlaces.push(candidate);
      } catch (error) {
        rowErrors.push({
          rowNumber,
          message: this.formatRowError(error),
          rawSnippet: Object.values(row).slice(0, 4).join(", ").slice(0, 120),
        });
      }
    });

    const detectedDimensionFields = Array.from(
      new Set([
        ...(mapping.stateOrRegion ? ["stateOrRegion"] : []),
        ...dimensionSet,
        "category",
        "status",
      ]),
    );

    return {
      format: "csv",
      headers: table.headers,
      mapping,
      totalRows: table.rows.length,
      previewRows: table.rows.slice(0, 5),
      validPlaces,
      rowErrors,
      detectedMetricFields: Array.from(metricSet),
      detectedDimensionFields,
    };
  }

  private parseGeoJson(content: string): ImportPreviewResult {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content) as unknown;
    } catch {
      return {
        format: "geojson",
        headers: [],
        mapping: {},
        totalRows: 0,
        previewRows: [],
        validPlaces: [],
        rowErrors: [
          {
            rowNumber: 1,
            message: "File is not valid JSON / GeoJSON.",
          },
        ],
        detectedMetricFields: [],
        detectedDimensionFields: [],
      };
    }

    const rawFeatures: unknown[] = [];
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "type" in parsed &&
      (parsed as { type: unknown }).type === "FeatureCollection" &&
      "features" in parsed &&
      Array.isArray((parsed as { features: unknown }).features)
    ) {
      rawFeatures.push(...(parsed as { features: unknown[] }).features);
    } else if (
      typeof parsed === "object" &&
      parsed !== null &&
      "type" in parsed &&
      (parsed as { type: unknown }).type === "Feature"
    ) {
      rawFeatures.push(parsed);
    } else {
      return {
        format: "geojson",
        headers: [],
        mapping: {},
        totalRows: 0,
        previewRows: [],
        validPlaces: [],
        rowErrors: [
          {
            rowNumber: 1,
            message:
              'GeoJSON root must be a "FeatureCollection" or "Feature" object.',
          },
        ],
        detectedMetricFields: [],
        detectedDimensionFields: [],
      };
    }

    const validPlaces: CreatePlaceInput[] = [];
    const rowErrors: ImportRowError[] = [];
    const previewRows: Record<string, string>[] = [];
    const metricSet = new Set<string>();
    const dimensionSet = new Set<string>();
    const headerSet = new Set<string>([
      "title",
      "countryCode",
      "city",
      "longitude",
      "latitude",
    ]);

    rawFeatures.forEach((rawFeature, index) => {
      const rowNumber = index + 1;
      try {
        if (typeof rawFeature !== "object" || rawFeature === null) {
          throw new Error("Feature entry must be an object.");
        }
        const candidateObj = rawFeature as {
          geometry?: { type?: unknown; coordinates?: unknown };
          properties?: Record<string, unknown>;
        };
        if (
          candidateObj.geometry?.type !== "Point" ||
          !Array.isArray(candidateObj.geometry.coordinates) ||
          candidateObj.geometry.coordinates.length < 2
        ) {
          throw new Error("Feature geometry must be a GeoJSON Point with [lng, lat].");
        }

        const lng = Number(candidateObj.geometry.coordinates[0]);
        const lat = Number(candidateObj.geometry.coordinates[1]);
        const props = candidateObj.properties ?? {};

        const title = String(props["title"] ?? props["name"] ?? "").trim();
        const countryCode = String(
          props["countryCode"] ?? props["country_code"] ?? props["country"] ?? "US",
        )
          .trim()
          .toUpperCase();
        const city = String(props["city"] ?? props["stateOrRegion"] ?? "Unknown").trim();
        const stateOrRegion =
          typeof props["stateOrRegion"] === "string" &&
          props["stateOrRegion"].trim().length > 0
            ? props["stateOrRegion"].trim()
            : typeof props["state"] === "string" && props["state"].trim().length > 0
              ? props["state"].trim()
              : undefined;

        const rawStatus = String(props["status"] ?? "visited").toLowerCase();
        const status: PlaceStatus = (PLACE_STATUSES as readonly string[]).includes(
          rawStatus,
        )
          ? (rawStatus as PlaceStatus)
          : "visited";

        const rawCategory = String(props["category"] ?? "travel").toLowerCase();
        const category: PlaceCategory = (
          PLACE_CATEGORIES as readonly string[]
        ).includes(rawCategory)
          ? (rawCategory as PlaceCategory)
          : "travel";

        const tags = Array.isArray(props["tags"])
          ? props["tags"].map((item) => String(item).trim()).filter(Boolean)
          : [];

        const metrics: Record<string, number> = {};
        if (typeof props["metrics"] === "object" && props["metrics"] !== null) {
          for (const [k, v] of Object.entries(
            props["metrics"] as Record<string, unknown>,
          )) {
            const num = Number(v);
            if (Number.isFinite(num)) {
              metrics[k] = num;
              metricSet.add(k);
              headerSet.add(k);
            }
          }
        }

        const attributes: Record<string, PlaceAttributeValue> = {};
        if (
          typeof props["attributes"] === "object" &&
          props["attributes"] !== null
        ) {
          for (const [k, v] of Object.entries(
            props["attributes"] as Record<string, unknown>,
          )) {
            if (
              typeof v === "string" ||
              typeof v === "number" ||
              typeof v === "boolean" ||
              v === null
            ) {
              attributes[k] = v;
              dimensionSet.add(k);
              headerSet.add(k);
            }
          }
        }

        const reservedKeys = new Set([
          "id",
          "title",
          "name",
          "countryCode",
          "country_code",
          "country",
          "city",
          "stateOrRegion",
          "state",
          "status",
          "category",
          "tags",
          "rating",
          "visitedDate",
          "markdownNote",
          "images",
          "attributes",
          "metrics",
          "createdAt",
          "updatedAt",
        ]);

        for (const [key, value] of Object.entries(props)) {
          if (reservedKeys.has(key) || value === undefined || value === null) {
            continue;
          }
          if (typeof value === "number" && Number.isFinite(value)) {
            metrics[key] = value;
            metricSet.add(key);
            headerSet.add(key);
          } else if (typeof value === "string" && value.trim().length > 0) {
            attributes[key] = value.trim();
            dimensionSet.add(key);
            headerSet.add(key);
          } else if (typeof value === "boolean") {
            attributes[key] = value;
            dimensionSet.add(key);
            headerSet.add(key);
          }
        }

        const validated = this.validator.validateCreateInput({
          coordinates: [lng, lat],
          title,
          countryCode,
          city,
          ...(stateOrRegion ? { stateOrRegion } : {}),
          status,
          category,
          tags,
          ...(typeof props["rating"] === "number"
            ? { rating: props["rating"] }
            : {}),
          ...(typeof props["visitedDate"] === "string" &&
          props["visitedDate"].trim().length > 0
            ? { visitedDate: props["visitedDate"].trim() }
            : {}),
          markdownNote:
            typeof props["markdownNote"] === "string" ? props["markdownNote"] : "",
          images: Array.isArray(props["images"])
            ? props["images"].map((img) => String(img)).filter(Boolean)
            : [],
          attributes,
          metrics,
        });

        validPlaces.push(validated);

        if (previewRows.length < 5) {
          previewRows.push({
            title: validated.title,
            countryCode: validated.countryCode,
            city: validated.city,
            longitude: String(validated.coordinates[0]),
            latitude: String(validated.coordinates[1]),
          });
        }
      } catch (error) {
        rowErrors.push({
          rowNumber,
          message: this.formatRowError(error),
        });
      }
    });

    return {
      format: "geojson",
      headers: Array.from(headerSet),
      mapping: {},
      totalRows: rawFeatures.length,
      previewRows,
      validPlaces,
      rowErrors,
      detectedMetricFields: Array.from(metricSet),
      detectedDimensionFields: Array.from(
        new Set([...dimensionSet, "stateOrRegion", "category", "status"]),
      ),
    };
  }

  private coerceAttributeValue(value: string): PlaceAttributeValue {
    const lower = value.toLowerCase();
    if (lower === "true") {
      return true;
    }
    if (lower === "false") {
      return false;
    }
    return value;
  }

  private formatRowError(error: unknown): string {
    if (error instanceof DomainValidationError) {
      return error.issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("; ");
    }
    if (error instanceof Error) {
      return error.message;
    }
    return "Row failed validation.";
  }
}
