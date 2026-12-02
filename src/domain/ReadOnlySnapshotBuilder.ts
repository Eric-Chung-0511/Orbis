import { GeoJsonValidator } from "./GeoJsonValidator.ts";
import { BookmarksFileSchema, type CameraBookmark } from "./bookmark-schema.ts";
import {
  WorkspaceTrackCollectionSchema,
  type WorkspaceTrackCollection,
} from "./track-schema.ts";
import {
  DEFAULT_WORLD_CLOCKS,
  WorldClocksFileSchema,
  type WorldClockItem,
} from "./world-clock-schema.ts";
import {
  DEFAULT_LIVE_WEBCAMS,
  WebcamsFileSchema,
  type LiveWebcamItem,
} from "./webcam-schema.ts";
import type {
  PlaceFeature,
  PlacesFeatureCollection,
} from "./place-schema.ts";
import type {
  ReadOnlySnapshotBundle,
  SnapshotExportOptions,
} from "./types.ts";
import type {
  WorkspaceManifest,
  WorkspaceMetadata,
} from "./workspace-schema.ts";

/**
 * Layer 3 Specialized Tool:
 * Builds sanitized, zero-leakage read-only snapshot bundles from selected workspaces.
 * Unselected workspaces and opted-out private fields (e.g., personal Markdown notes)
 * are completely removed from the generated manifest and GeoJSON payload.
 * Only SnapshotExportCoordinator is permitted to invoke this tool.
 */
export class ReadOnlySnapshotBuilder {
  private readonly validator: GeoJsonValidator;

  public constructor(validator: GeoJsonValidator = new GeoJsonValidator()) {
    this.validator = validator;
  }

  public buildSnapshot(
    manifest: WorkspaceManifest,
    collectionsByWorkspaceId: Readonly<Record<string, PlacesFeatureCollection>>,
    options: SnapshotExportOptions,
    generatedAt: string = new Date().toISOString(),
    allBookmarks: readonly CameraBookmark[] = [],
    allWorldClocks: readonly WorldClockItem[] = DEFAULT_WORLD_CLOCKS,
    tracksByWorkspaceId: Readonly<Record<string, WorkspaceTrackCollection>> = {},
    allWebcams: readonly LiveWebcamItem[] = DEFAULT_LIVE_WEBCAMS,
  ): ReadOnlySnapshotBundle {
    const selectedSet = new Set(options.workspaceIds);
    const selectedWorkspaces: WorkspaceMetadata[] = manifest.workspaces
      .filter((workspace) => selectedSet.has(workspace.id))
      .map((workspace) =>
        this.validator.validateWorkspaceMetadata({
          ...workspace,
          isShareable: true,
          updatedAt: generatedAt,
        }),
      );

    if (selectedWorkspaces.length === 0) {
      throw new Error(
        "At least one workspace must be selected to build a read-only snapshot.",
      );
    }

    const defaultWorkspaceId = selectedWorkspaces.some(
      (w) => w.id === manifest.defaultWorkspaceId,
    )
      ? manifest.defaultWorkspaceId
      : selectedWorkspaces[0]!.id;

    const sanitizedManifest = this.validator.validateWorkspaceManifest({
      version: 1,
      defaultWorkspaceId,
      workspaces: selectedWorkspaces,
    });

    const files: Record<string, PlacesFeatureCollection> = {};
    const trackFiles: Record<string, WorkspaceTrackCollection> = {};
    let exportedPlaceCount = 0;

    for (const workspace of selectedWorkspaces) {
      const sourceCollection = collectionsByWorkspaceId[workspace.id] ?? {
        type: "FeatureCollection" as const,
        features: [],
      };

      const sanitizedFeatures = sourceCollection.features.map((feature) =>
        this.sanitizeFeature(feature, options),
      );

      const validatedCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: sanitizedFeatures,
      });

      files[`${workspace.id}.geojson`] = validatedCollection;
      exportedPlaceCount += validatedCollection.features.length;

      const sourceTracks = tracksByWorkspaceId[workspace.id];
      if (sourceTracks && sourceTracks.features.length > 0) {
        const sanitizedTracks = WorkspaceTrackCollectionSchema.parse({
          type: "FeatureCollection",
          features: sourceTracks.features.map((track) => ({
            ...track,
            properties: {
              ...track.properties,
              description:
                options.stripMarkdownNotes || options.statsAndCoordinatesOnly
                  ? ""
                  : track.properties.description,
            },
          })),
        });
        trackFiles[`${workspace.id}.tracks.geojson`] = sanitizedTracks;
      }
    }

    const publicBookmarks = BookmarksFileSchema.parse({
      version: 1,
      bookmarks: allBookmarks.filter((bookmark) =>
        selectedSet.has(bookmark.workspaceId),
      ),
    }).bookmarks;

    const publicWorldClocks = WorldClocksFileSchema.parse({
      version: 1,
      clocks: [...allWorldClocks],
    }).clocks;

    const publicWebcams = WebcamsFileSchema.parse({
      version: 1,
      webcams: [...allWebcams],
    }).webcams;

    return {
      manifest: sanitizedManifest,
      files,
      ...(Object.keys(trackFiles).length > 0 ? { trackFiles } : {}),
      bookmarks: publicBookmarks,
      worldClocks: publicWorldClocks,
      webcams: publicWebcams,
      exportedWorkspaceCount: selectedWorkspaces.length,
      exportedPlaceCount,
      generatedAt,
    };
  }

  /**
   * Serializes a ReadOnlySnapshotBundle into a clean filename -> pretty JSON string map
   * ready for static disk export (snapshot/workspaces.json + snapshot/<id>.geojson + optional <id>.tracks.geojson + snapshot/bookmarks.json + snapshot/world-clocks.json + snapshot/webcams.json).
   */
  public serializeToFilesMap(
    bundle: ReadOnlySnapshotBundle,
  ): Record<string, string> {
    const output: Record<string, string> = {
      "workspaces.json": `${JSON.stringify(bundle.manifest, null, 2)}\n`,
      "bookmarks.json": `${JSON.stringify(
        { version: 1, bookmarks: bundle.bookmarks ?? [] },
        null,
        2,
      )}\n`,
      "world-clocks.json": `${JSON.stringify(
        {
          version: 1,
          clocks: bundle.worldClocks ?? [...DEFAULT_WORLD_CLOCKS],
        },
        null,
        2,
      )}\n`,
      "webcams.json": `${JSON.stringify(
        {
          version: 1,
          webcams: bundle.webcams ?? [...DEFAULT_LIVE_WEBCAMS],
        },
        null,
        2,
      )}\n`,
    };

    for (const [fileName, collection] of Object.entries(bundle.files)) {
      output[fileName] = `${JSON.stringify(collection, null, 2)}\n`;
    }

    for (const [fileName, tracks] of Object.entries(bundle.trackFiles ?? {})) {
      output[fileName] = `${JSON.stringify(tracks, null, 2)}\n`;
    }

    return output;
  }

  private sanitizeFeature(
    feature: PlaceFeature,
    options: SnapshotExportOptions,
  ): PlaceFeature {
    const props = feature.properties;

    if (options.statsAndCoordinatesOnly) {
      return this.validator.validateFeature({
        type: "Feature",
        id: feature.id,
        geometry: {
          type: "Point",
          coordinates: [...feature.geometry.coordinates],
        },
        properties: {
          id: props.id,
          title: props.title,
          countryCode: props.countryCode,
          city: props.city,
          ...(props.stateOrRegion !== undefined
            ? { stateOrRegion: props.stateOrRegion }
            : {}),
          status: props.status,
          category: props.category,
          tags: [],
          companions: [],
          visitLogs: [],
          ...(props.tripDay !== undefined ? { tripDay: props.tripDay } : {}),
          ...(props.tripOrder !== undefined
            ? { tripOrder: props.tripOrder }
            : {}),
          markdownNote: "",
          images: [],
          attributes: { ...(props.attributes ?? {}) },
          metrics: { ...(props.metrics ?? {}) },
          createdAt: props.createdAt,
          updatedAt: props.updatedAt,
        },
      });
    }

    if (options.stripMarkdownNotes) {
      return this.validator.validateFeature({
        type: "Feature",
        id: feature.id,
        geometry: {
          type: "Point",
          coordinates: [...feature.geometry.coordinates],
        },
        properties: {
          ...props,
          companions: [],
          visitLogs: [],
          markdownNote: "",
          images: [],
          attributes: { ...(props.attributes ?? {}) },
          metrics: { ...(props.metrics ?? {}) },
        },
      });
    }

    return this.validator.validateFeature({
      type: "Feature",
      id: feature.id,
      geometry: {
        type: "Point",
        coordinates: [...feature.geometry.coordinates],
      },
      properties: {
        ...props,
        attributes: { ...(props.attributes ?? {}) },
        metrics: { ...(props.metrics ?? {}) },
      },
    });
  }
}
