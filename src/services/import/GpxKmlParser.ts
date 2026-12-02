import { gpx as parseGpxDom, kml as parseKmlDom } from "@tmcw/togeojson";
import { DOMParser } from "@xmldom/xmldom";
import {
  GeoJsonValidator,
  GeodesicGeometryTool,
  WorkspaceTrackFeatureSchema,
  type Coordinates,
  type CreatePlaceInput,
  type ImportRowError,
  type MultiFormatImportPreview,
  type TrackCoordinate,
  type WorkspaceTrackFeature,
} from "../../domain/index.ts";

const ISO_DATE_PREFIX_PATTERN = /^(\d{4}-\d{2}-\d{2})/;

interface GeoJsonFeatureLike {
  readonly type?: unknown;
  readonly geometry?: {
    readonly type?: unknown;
    readonly coordinates?: unknown;
  } | null;
  readonly properties?: Record<string, unknown> | null;
}

/**
 * Layer 3 Specialized Import Tool (100% local offline parsing):
 * Uses `@tmcw/togeojson` + `@xmldom/xmldom` to parse `.gpx` and `.kml` files
 * identically across browser WebViews and Vitest Node environments.
 *
 * - Converts `Point` waypoints/placemarks into standard `CreatePlaceInput` items
 *   (preserving elevation in `metrics.elevationM` and timestamp in `visitedDate`).
 * - Converts `LineString` & `MultiLineString` routes into validated
 *   `WorkspaceTrackFeature` entries with geodesic distance (`distanceKm`) and
 *   cumulative positive elevation gain (`elevationGainM`).
 * - Generates optional Start / End waypoint places for each parsed track.
 */
export class GpxKmlParser {
  private readonly validator: GeoJsonValidator;
  private readonly geodesicTool: GeodesicGeometryTool;

  public constructor(
    validator: GeoJsonValidator = new GeoJsonValidator(),
    geodesicTool: GeodesicGeometryTool = new GeodesicGeometryTool(),
  ) {
    this.validator = validator;
    this.geodesicTool = geodesicTool;
  }

  public detectXmlFormat(
    fileName: string,
    content: string,
  ): "gpx" | "kml" | null {
    const lowerName = fileName.trim().toLowerCase();
    if (lowerName.endsWith(".gpx")) {
      return "gpx";
    }
    if (lowerName.endsWith(".kml")) {
      return "kml";
    }
    const sample = content.slice(0, 600).toLowerCase();
    if (sample.includes("<gpx")) {
      return "gpx";
    }
    if (sample.includes("<kml")) {
      return "kml";
    }
    return null;
  }

  public parse(
    fileName: string,
    content: string,
    explicitFormat?: "gpx" | "kml",
  ): MultiFormatImportPreview {
    const format =
      explicitFormat ?? this.detectXmlFormat(fileName, content) ?? "gpx";

    const domParser = new DOMParser({
      onError: () => {
        // Tolerate mildly non-strict real-world GPX/KML XML from GPS devices
      },
    });
    const xmlDoc = domParser.parseFromString(content, "text/xml");

    const geoJson = (
      format === "gpx"
        ? parseGpxDom(xmlDoc as unknown as Document)
        : parseKmlDom(xmlDoc as unknown as Document)
    ) as { features?: GeoJsonFeatureLike[] };

    const rawFeatures = Array.isArray(geoJson?.features)
      ? geoJson.features
      : [];

    const validPlaces: CreatePlaceInput[] = [];
    const tracks: WorkspaceTrackFeature[] = [];
    const trackEndpointPlaces: CreatePlaceInput[] = [];
    const rowErrors: ImportRowError[] = [];
    const previewRows: Record<string, string>[] = [];
    const detectedMetrics = new Set<string>();
    const nowIso = new Date().toISOString();

    rawFeatures.forEach((feature, index) => {
      const rowNumber = index + 1;
      const geom = feature?.geometry;
      const props = feature?.properties ?? {};
      if (!geom || typeof geom.type !== "string") {
        return;
      }

      if (geom.type === "Point") {
        const parsedPlace = this.buildWaypointPlace(
          geom.coordinates,
          props,
          format,
          rowNumber,
          rowErrors,
        );
        if (parsedPlace) {
          validPlaces.push(parsedPlace);
          if ("elevationM" in (parsedPlace.metrics ?? {})) {
            detectedMetrics.add("elevationM");
          }
          if (previewRows.length < 5) {
            previewRows.push({
              Type: "Waypoint",
              Name: parsedPlace.title,
              Details: `${parsedPlace.coordinates[1].toFixed(4)}, ${parsedPlace.coordinates[0].toFixed(4)}`,
              Elevation:
                parsedPlace.metrics?.["elevationM"] !== undefined
                  ? `${parsedPlace.metrics["elevationM"]} m`
                  : "—",
            });
          }
        }
        return;
      }

      if (geom.type === "LineString" || geom.type === "MultiLineString") {
        const track = this.buildTrackFeature(
          geom.type,
          geom.coordinates,
          props,
          format,
          tracks.length + 1,
          nowIso,
          rowNumber,
          rowErrors,
        );
        if (track) {
          tracks.push(track);
          const endpoints = this.buildTrackEndpoints(track);
          trackEndpointPlaces.push(...endpoints);
          if (previewRows.length < 5) {
            previewRows.push({
              Type: "Track",
              Name: track.properties.name,
              Details: `${track.properties.distanceKm.toFixed(2)} km (${track.properties.pointCount} pts)`,
              Elevation:
                track.properties.elevationGainM !== undefined
                  ? `+${track.properties.elevationGainM} m`
                  : "—",
            });
          }
        }
      }
    });

    return {
      kind: format,
      fileName,
      headers: ["Type", "Name", "Details", "Elevation"],
      mapping: {},
      totalRows: rawFeatures.length,
      previewRows,
      validPlaces,
      pendingGeocodeItems: [],
      tracks,
      trackEndpointPlaces,
      rowErrors,
      detectedMetricFields: Array.from(detectedMetrics),
      detectedDimensionFields: ["importSource"],
      duplicateCount: 0,
    };
  }

  private buildWaypointPlace(
    rawCoordinates: unknown,
    props: Record<string, unknown>,
    format: "gpx" | "kml",
    rowNumber: number,
    rowErrors: ImportRowError[],
  ): CreatePlaceInput | null {
    if (!Array.isArray(rawCoordinates) || rawCoordinates.length < 2) {
      rowErrors.push({
        rowNumber,
        message: "Waypoint missing valid coordinates.",
      });
      return null;
    }

    const lng = Number(rawCoordinates[0]);
    const lat = Number(rawCoordinates[1]);
    const ele =
      rawCoordinates.length >= 3 ? Number(rawCoordinates[2]) : Number.NaN;

    if (!this.isValidLngLat(lng, lat)) {
      rowErrors.push({
        rowNumber,
        message: "Waypoint coordinates out of geographic bounds.",
      });
      return null;
    }

    const title =
      this.extractString(props["name"]) ?? `Waypoint #${rowNumber}`;
    const desc =
      this.extractString(props["desc"]) ??
      this.extractString(props["description"]) ??
      this.extractString(props["cmt"]) ??
      "";
    const visitedDate = this.extractIsoDate(this.extractString(props["time"]));
    const metrics: Record<string, number> = {};
    if (Number.isFinite(ele)) {
      metrics["elevationM"] = Number(ele.toFixed(1));
    }

    try {
      return this.validator.validateCreateInput({
        coordinates: [lng, lat],
        title: title.slice(0, 140),
        countryCode: "XX",
        city: "Unknown",
        status: "visited",
        category: "travel",
        tags: [format],
        ...(visitedDate ? { visitedDate } : {}),
        markdownNote: desc.slice(0, 5000),
        images: [],
        attributes: {
          importSource: format,
        },
        metrics,
      });
    } catch (error) {
      rowErrors.push({
        rowNumber,
        message:
          error instanceof Error
            ? error.message
            : "Failed to validate GPX/KML waypoint.",
      });
      return null;
    }
  }

  private buildTrackFeature(
    geometryType: "LineString" | "MultiLineString",
    rawCoordinates: unknown,
    props: Record<string, unknown>,
    format: "gpx" | "kml",
    trackIndex: number,
    nowIso: string,
    rowNumber: number,
    rowErrors: ImportRowError[],
  ): WorkspaceTrackFeature | null {
    const segments: TrackCoordinate[][] = [];

    if (geometryType === "LineString" && Array.isArray(rawCoordinates)) {
      const cleaned = this.sanitizeLineSegment(rawCoordinates);
      if (cleaned.length >= 2) {
        segments.push(cleaned);
      }
    } else if (
      geometryType === "MultiLineString" &&
      Array.isArray(rawCoordinates)
    ) {
      for (const part of rawCoordinates) {
        if (Array.isArray(part)) {
          const cleaned = this.sanitizeLineSegment(part);
          if (cleaned.length >= 2) {
            segments.push(cleaned);
          }
        }
      }
    }

    if (segments.length === 0) {
      rowErrors.push({
        rowNumber,
        message: "Track geometry has fewer than 2 valid coordinate points.",
      });
      return null;
    }

    let distanceKm = 0;
    let elevationGainM = 0;
    let hasElevation = false;
    let pointCount = 0;

    for (const seg of segments) {
      pointCount += seg.length;
      for (let i = 1; i < seg.length; i += 1) {
        const prev = seg[i - 1]!;
        const curr = seg[i]!;
        distanceKm += this.geodesicTool.haversineDistanceKm(
          [prev[0]!, prev[1]!],
          [curr[0]!, curr[1]!],
        );
        if (
          prev.length >= 3 &&
          curr.length >= 3 &&
          Number.isFinite(prev[2]) &&
          Number.isFinite(curr[2])
        ) {
          hasElevation = true;
          const delta = curr[2]! - prev[2]!;
          if (delta > 0) {
            elevationGainM += delta;
          }
        }
      }
    }

    const name =
      this.extractString(props["name"]) ??
      `${format.toUpperCase()} Track #${trackIndex}`;
    const description =
      this.extractString(props["desc"]) ??
      this.extractString(props["description"]) ??
      this.extractString(props["cmt"]) ??
      "";
    const startedAt = this.extractIsoDate(this.extractString(props["time"]));
    const id = `track-${format}-${Date.now().toString(36)}-${trackIndex}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;

    const geometry =
      segments.length === 1
        ? { type: "LineString" as const, coordinates: segments[0]! }
        : { type: "MultiLineString" as const, coordinates: segments };

    try {
      return WorkspaceTrackFeatureSchema.parse({
        type: "Feature",
        id,
        geometry,
        properties: {
          id,
          name: name.slice(0, 200),
          sourceFormat: format,
          distanceKm: Number(distanceKm.toFixed(2)),
          ...(hasElevation
            ? { elevationGainM: Number(elevationGainM.toFixed(1)) }
            : {}),
          pointCount,
          ...(startedAt ? { startedAt } : {}),
          description: description.slice(0, 4000),
          createdAt: nowIso,
        },
      });
    } catch (error) {
      rowErrors.push({
        rowNumber,
        message:
          error instanceof Error
            ? error.message
            : "Failed to validate parsed track geometry.",
      });
      return null;
    }
  }

  private buildTrackEndpoints(
    track: WorkspaceTrackFeature,
  ): readonly CreatePlaceInput[] {
    const firstCoord =
      track.geometry.type === "LineString"
        ? track.geometry.coordinates[0]
        : track.geometry.coordinates[0]?.[0];
    const lastSegment =
      track.geometry.type === "LineString"
        ? track.geometry.coordinates
        : track.geometry.coordinates[track.geometry.coordinates.length - 1];
    const lastCoord = lastSegment?.[lastSegment.length - 1];

    if (!firstCoord || !lastCoord) {
      return [];
    }

    const startPoint: Coordinates = [firstCoord[0]!, firstCoord[1]!];
    const endPoint: Coordinates = [lastCoord[0]!, lastCoord[1]!];

    const startMetrics: Record<string, number> = {
      distanceKm: track.properties.distanceKm,
    };
    if (firstCoord.length >= 3 && Number.isFinite(firstCoord[2])) {
      startMetrics["elevationM"] = Number(firstCoord[2]!.toFixed(1));
    }

    const endpoints: CreatePlaceInput[] = [
      this.validator.validateCreateInput({
        coordinates: startPoint,
        title: `${track.properties.name} (Start)`.slice(0, 140),
        countryCode: "XX",
        city: "Unknown",
        status: "visited",
        category: "travel",
        tags: [track.properties.sourceFormat, "track-start"],
        ...(track.properties.startedAt
          ? { visitedDate: track.properties.startedAt }
          : {}),
        markdownNote: track.properties.description,
        images: [],
        attributes: {
          importSource: track.properties.sourceFormat,
          trackId: track.id,
        },
        metrics: startMetrics,
      }),
    ];

    if (
      this.geodesicTool.haversineDistanceKm(startPoint, endPoint) > 0.02
    ) {
      const endMetrics: Record<string, number> = {
        distanceKm: track.properties.distanceKm,
      };
      if (lastCoord.length >= 3 && Number.isFinite(lastCoord[2])) {
        endMetrics["elevationM"] = Number(lastCoord[2]!.toFixed(1));
      }
      if (track.properties.elevationGainM !== undefined) {
        endMetrics["elevationGainM"] = track.properties.elevationGainM;
      }

      endpoints.push(
        this.validator.validateCreateInput({
          coordinates: endPoint,
          title: `${track.properties.name} (End)`.slice(0, 140),
          countryCode: "XX",
          city: "Unknown",
          status: "visited",
          category: "travel",
          tags: [track.properties.sourceFormat, "track-end"],
          ...(track.properties.startedAt
            ? { visitedDate: track.properties.startedAt }
            : {}),
          markdownNote: track.properties.description,
          images: [],
          attributes: {
            importSource: track.properties.sourceFormat,
            trackId: track.id,
          },
          metrics: endMetrics,
        }),
      );
    }

    return endpoints;
  }

  private sanitizeLineSegment(raw: readonly unknown[]): TrackCoordinate[] {
    const cleaned: TrackCoordinate[] = [];
    for (const entry of raw) {
      if (!Array.isArray(entry) || entry.length < 2) {
        continue;
      }
      const lng = Number(entry[0]);
      const lat = Number(entry[1]);
      if (!this.isValidLngLat(lng, lat)) {
        continue;
      }
      const ele = entry.length >= 3 ? Number(entry[2]) : Number.NaN;
      if (Number.isFinite(ele)) {
        cleaned.push([
          Number(lng.toFixed(6)),
          Number(lat.toFixed(6)),
          Number(ele.toFixed(1)),
        ]);
      } else {
        cleaned.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
      }
    }
    return cleaned;
  }

  private extractString(value: unknown): string | null {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
    if (
      typeof value === "object" &&
      value !== null &&
      "value" in value &&
      typeof (value as { value?: unknown }).value === "string"
    ) {
      const v = ((value as { value: string }).value ?? "").trim();
      return v.length > 0 ? v : null;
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

  private isValidLngLat(lng: number, lat: number): boolean {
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
