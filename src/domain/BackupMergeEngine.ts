import { CameraBookmarkSchema, type CameraBookmark } from "./bookmark-schema.ts";
import { GeoJsonValidator } from "./GeoJsonValidator.ts";
import {
  findMatchingSavedPlace,
  sortVisitLogsDescending,
} from "./PlaceMemoryMatcher.ts";
import type {
  PlaceAttributes,
  PlaceFeature,
  PlaceMetrics,
  PlacesFeatureCollection,
  VisitLogEntry,
} from "./place-schema.ts";
import {
  WorkspaceTrackCollectionSchema,
  type WorkspaceTrackCollection,
  type WorkspaceTrackFeature,
} from "./track-schema.ts";
import type {
  BackupMergeSummary,
  FullWorkspaceBackupBundle,
} from "./types.ts";
import { LiveWebcamItemSchema, type LiveWebcamItem } from "./webcam-schema.ts";
import { WorldClockItemSchema, type WorldClockItem } from "./world-clock-schema.ts";
import type { WorkspaceMetadata } from "./workspace-schema.ts";

export interface BackupMergeResult {
  readonly mergedBundle: FullWorkspaceBackupBundle;
  readonly summary: BackupMergeSummary;
}

const NOTE_MERGE_SEPARATOR = "\n\n---\n\n";
const EMPTY_PLACE_COLLECTION: PlacesFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

function parseTimestampMs(iso: string | undefined): number {
  if (!iso) {
    return 0;
  }
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareIsoTimestamps(a: string | undefined, b: string | undefined): number {
  const msA = parseTimestampMs(a);
  const msB = parseTimestampMs(b);
  if (msA !== msB) {
    return msA - msB;
  }
  return (a ?? "").localeCompare(b ?? "");
}

function pickEarliestIso(a: string, b: string): string {
  return compareIsoTimestamps(a, b) <= 0 ? a : b;
}

function pickLatestIso(a: string, b: string): string {
  return compareIsoTimestamps(a, b) >= 0 ? a : b;
}

function dedupeStrings(
  primary: readonly string[] | undefined,
  secondary: readonly string[] | undefined,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of [primary ?? [], secondary ?? []]) {
    for (const raw of list) {
      const cleaned = raw.trim();
      if (!cleaned || seen.has(cleaned)) {
        continue;
      }
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function normalizeNoteKey(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function mergeMarkdownNotes(
  localNote: string,
  incomingNote: string,
  incomingIsNewer: boolean,
): string {
  const loc = localNote.trim();
  const inc = incomingNote.trim();
  if (!loc && !inc) {
    return "";
  }
  if (!loc) {
    return inc;
  }
  if (!inc) {
    return loc;
  }

  const normLoc = normalizeNoteKey(loc);
  const normInc = normalizeNoteKey(inc);
  if (normLoc === normInc) {
    return incomingIsNewer ? inc : loc;
  }
  if (normLoc.includes(normInc)) {
    return loc;
  }
  if (normInc.includes(normLoc)) {
    return inc;
  }

  return incomingIsNewer
    ? `${inc}${NOTE_MERGE_SEPARATOR}${loc}`
    : `${loc}${NOTE_MERGE_SEPARATOR}${inc}`;
}

function mergeVisitLogs(
  localLogs: readonly VisitLogEntry[] | undefined,
  incomingLogs: readonly VisitLogEntry[] | undefined,
  incomingIsNewer: boolean,
): { readonly logs: VisitLogEntry[]; readonly addedCount: number } {
  const merged: VisitLogEntry[] = (localLogs ?? []).map((entry) => ({
    ...entry,
    companions: dedupeStrings(entry.companions, []),
  }));
  let addedCount = 0;

  for (const inc of incomingLogs ?? []) {
    const incNoteKey = normalizeNoteKey(inc.note ?? "");
    const existingIndex = merged.findIndex((existing) => {
      if (existing.id === inc.id) {
        return true;
      }
      return (
        existing.date === inc.date &&
        normalizeNoteKey(existing.note ?? "") === incNoteKey
      );
    });

    if (existingIndex === -1) {
      merged.push({
        ...inc,
        companions: dedupeStrings(inc.companions, []),
      });
      addedCount += 1;
      continue;
    }

    const existing = merged[existingIndex]!;
    const mergedCompanions = dedupeStrings(existing.companions, inc.companions);
    const occasion = incomingIsNewer
      ? inc.occasion?.trim() || existing.occasion?.trim()
      : existing.occasion?.trim() || inc.occasion?.trim();
    const rating = incomingIsNewer
      ? (inc.rating ?? existing.rating)
      : (existing.rating ?? inc.rating);
    const note = incomingIsNewer
      ? (inc.note?.trim() || existing.note?.trim() || "")
      : (existing.note?.trim() || inc.note?.trim() || "");

    merged[existingIndex] = {
      id: existing.id,
      date: existing.date,
      companions: mergedCompanions,
      ...(occasion ? { occasion } : {}),
      ...(rating !== undefined ? { rating } : {}),
      note,
    };
  }

  return {
    logs: sortVisitLogsDescending(merged),
    addedCount,
  };
}

function pickPreferredString(
  localValue: string,
  incomingValue: string,
  incomingIsNewer: boolean,
): string {
  const loc = localValue.trim();
  const inc = incomingValue.trim();
  if (incomingIsNewer) {
    return inc || loc;
  }
  return loc || inc;
}

function pickPreferredOptionalString(
  localValue: string | undefined,
  incomingValue: string | undefined,
  incomingIsNewer: boolean,
): string | undefined {
  const loc = localValue?.trim() || undefined;
  const inc = incomingValue?.trim() || undefined;
  if (incomingIsNewer) {
    return inc ?? loc;
  }
  return loc ?? inc;
}

function pickPreferredOptionalNumber(
  localValue: number | undefined,
  incomingValue: number | undefined,
  incomingIsNewer: boolean,
): number | undefined {
  if (incomingIsNewer) {
    return incomingValue ?? localValue;
  }
  return localValue ?? incomingValue;
}

function mergeAttributes(
  localAttrs: PlaceAttributes,
  incomingAttrs: PlaceAttributes,
  incomingIsNewer: boolean,
): PlaceAttributes {
  return incomingIsNewer
    ? { ...localAttrs, ...incomingAttrs }
    : { ...incomingAttrs, ...localAttrs };
}

function mergeMetrics(
  localMetrics: PlaceMetrics,
  incomingMetrics: PlaceMetrics,
  incomingIsNewer: boolean,
): PlaceMetrics {
  return incomingIsNewer
    ? { ...localMetrics, ...incomingMetrics }
    : { ...incomingMetrics, ...localMetrics };
}

function resolveLatestVisitedDate(
  localDate: string | undefined,
  incomingDate: string | undefined,
  mergedLogs: readonly VisitLogEntry[],
): string | undefined {
  const candidates = [localDate, incomingDate, mergedLogs[0]?.date].filter(
    (d): d is string => Boolean(d && d.trim().length > 0),
  );
  if (candidates.length === 0) {
    return undefined;
  }
  return candidates.sort((a, b) => b.localeCompare(a))[0];
}

function serializeSemanticPlace(place: PlaceFeature): string {
  const p = place.properties;
  return JSON.stringify({
    coordinates: place.geometry.coordinates,
    title: p.title,
    countryCode: p.countryCode,
    city: p.city,
    stateOrRegion: p.stateOrRegion ?? null,
    status: p.status,
    category: p.category,
    tags: p.tags,
    companions: p.companions ?? [],
    visitLogs: p.visitLogs ?? [],
    rating: p.rating ?? null,
    visitedDate: p.visitedDate ?? null,
    tripDay: p.tripDay ?? null,
    tripOrder: p.tripOrder ?? null,
    markdownNote: p.markdownNote,
    images: p.images,
    attributes: p.attributes,
    metrics: p.metrics,
  });
}

function mergeSinglePlace(
  localPlace: PlaceFeature,
  incomingPlace: PlaceFeature,
): {
  readonly place: PlaceFeature;
  readonly changed: boolean;
  readonly visitLogsAdded: number;
} {
  const loc = localPlace.properties;
  const inc = incomingPlace.properties;
  const incomingIsNewer = compareIsoTimestamps(inc.updatedAt, loc.updatedAt) > 0;

  const { logs: mergedLogs, addedCount: visitLogsAdded } = mergeVisitLogs(
    loc.visitLogs,
    inc.visitLogs,
    incomingIsNewer,
  );

  const logCompanions = mergedLogs.flatMap((entry) => entry.companions);
  const mergedCompanions = dedupeStrings(
    dedupeStrings(loc.companions, inc.companions),
    logCompanions,
  );
  const mergedTags = dedupeStrings(loc.tags, inc.tags);
  const mergedImages = dedupeStrings(loc.images, inc.images);

  const mergedStatus =
    loc.status === "visited" ||
    inc.status === "visited" ||
    mergedLogs.length > 0
      ? "visited"
      : "wishlist";

  const mergedVisitedDate = resolveLatestVisitedDate(
    loc.visitedDate,
    inc.visitedDate,
    mergedLogs,
  );

  const stateOrRegion = pickPreferredOptionalString(
    loc.stateOrRegion,
    inc.stateOrRegion,
    incomingIsNewer,
  );
  const rating = pickPreferredOptionalNumber(
    loc.rating,
    inc.rating,
    incomingIsNewer,
  );
  const tripDay = pickPreferredOptionalNumber(
    loc.tripDay,
    inc.tripDay,
    incomingIsNewer,
  );
  const tripOrder = pickPreferredOptionalNumber(
    loc.tripOrder,
    inc.tripOrder,
    incomingIsNewer,
  );

  const mergedCoordinates: [number, number] = incomingIsNewer
    ? [incomingPlace.geometry.coordinates[0], incomingPlace.geometry.coordinates[1]]
    : [localPlace.geometry.coordinates[0], localPlace.geometry.coordinates[1]];

  const mergedPlace: PlaceFeature = {
    type: "Feature",
    id: localPlace.id,
    geometry: {
      type: "Point",
      coordinates: mergedCoordinates,
    },
    properties: {
      id: localPlace.id,
      title: pickPreferredString(loc.title, inc.title, incomingIsNewer),
      countryCode: incomingIsNewer ? inc.countryCode : loc.countryCode,
      city: pickPreferredString(loc.city, inc.city, incomingIsNewer),
      ...(stateOrRegion !== undefined ? { stateOrRegion } : {}),
      status: mergedStatus,
      category: incomingIsNewer ? inc.category : loc.category,
      tags: mergedTags,
      companions: mergedCompanions,
      visitLogs: mergedLogs,
      ...(rating !== undefined ? { rating } : {}),
      ...(mergedVisitedDate !== undefined
        ? { visitedDate: mergedVisitedDate }
        : {}),
      ...(tripDay !== undefined ? { tripDay } : {}),
      ...(tripOrder !== undefined ? { tripOrder } : {}),
      markdownNote: mergeMarkdownNotes(
        loc.markdownNote,
        inc.markdownNote,
        incomingIsNewer,
      ),
      images: mergedImages,
      attributes: mergeAttributes(loc.attributes, inc.attributes, incomingIsNewer),
      metrics: mergeMetrics(loc.metrics, inc.metrics, incomingIsNewer),
      createdAt: pickEarliestIso(loc.createdAt, inc.createdAt),
      updatedAt: pickLatestIso(loc.updatedAt, inc.updatedAt),
    },
  };

  const changed =
    serializeSemanticPlace(localPlace) !== serializeSemanticPlace(mergedPlace);
  return {
    place: changed ? mergedPlace : localPlace,
    changed,
    visitLogsAdded,
  };
}

function mergeWorkspaceMetadata(
  localWs: WorkspaceMetadata,
  incomingWs: WorkspaceMetadata,
): { readonly workspace: WorkspaceMetadata; readonly changed: boolean } {
  const incomingIsNewer =
    compareIsoTimestamps(incomingWs.updatedAt, localWs.updatedAt) > 0;
  const primary = incomingIsNewer ? incomingWs : localWs;
  const secondary = incomingIsNewer ? localWs : incomingWs;

  const merged: WorkspaceMetadata = {
    ...primary,
    id: localWs.id,
    filePath: localWs.filePath,
    metricFields: dedupeStrings(primary.metricFields, secondary.metricFields),
    dimensionFields: dedupeStrings(
      primary.dimensionFields,
      secondary.dimensionFields,
    ),
    createdAt: pickEarliestIso(localWs.createdAt, incomingWs.createdAt),
    updatedAt: pickLatestIso(localWs.updatedAt, incomingWs.updatedAt),
  };

  return {
    workspace: merged,
    changed: JSON.stringify(localWs) !== JSON.stringify(merged),
  };
}

function mergeTracksForWorkspace(
  localCollection: WorkspaceTrackCollection | undefined,
  incomingCollection: WorkspaceTrackCollection | undefined,
): {
  readonly collection: WorkspaceTrackCollection;
  readonly addedCount: number;
} {
  const byId = new Map<string, WorkspaceTrackFeature>();
  for (const track of localCollection?.features ?? []) {
    byId.set(track.id, track);
  }
  let addedCount = 0;
  for (const track of incomingCollection?.features ?? []) {
    if (!byId.has(track.id)) {
      addedCount += 1;
    }
    byId.set(track.id, track);
  }

  return {
    collection: WorkspaceTrackCollectionSchema.parse({
      type: "FeatureCollection",
      features: Array.from(byId.values()),
    }),
    addedCount,
  };
}

function mergeById<T extends { readonly id: string }>(
  localItems: readonly T[],
  incomingItems: readonly T[],
  resolveCollision?: (localItem: T, incomingItem: T) => T,
): { readonly items: T[]; readonly addedCount: number } {
  const map = new Map<string, T>();
  for (const item of localItems) {
    map.set(item.id, item);
  }
  let addedCount = 0;
  for (const incoming of incomingItems) {
    const existing = map.get(incoming.id);
    if (!existing) {
      map.set(incoming.id, incoming);
      addedCount += 1;
    } else {
      map.set(
        incoming.id,
        resolveCollision ? resolveCollision(existing, incoming) : incoming,
      );
    }
  }
  return {
    items: Array.from(map.values()),
    addedCount,
  };
}

/**
 * Layer 3 Pure Domain Tool:
 * Deterministic, zero-I/O Smart Merge engine for cross-device `orbis-backup-v1`
 * JSON archives (Mac Studio <-> iPhone PWA). Preserves all local private records,
 * deduplicates matching places by ID or proximity+title, unions visit logs, tags,
 * companions, and photos, and preserves mutually edited Markdown notes.
 */
export class BackupMergeEngine {
  private readonly validator = new GeoJsonValidator();

  public mergeBackupBundles(
    local: FullWorkspaceBackupBundle,
    incoming: FullWorkspaceBackupBundle,
  ): BackupMergeResult {
    let addedWorkspaces = 0;
    let updatedWorkspaces = 0;
    let addedPlaces = 0;
    let updatedPlaces = 0;
    let unchangedPlaces = 0;
    let mergedVisitLogsAdded = 0;
    let addedTracks = 0;

    // 1. Align workspaces by workspace.id without ever deleting local workspaces
    const mergedWorkspaces: WorkspaceMetadata[] = [];
    const localWorkspaceMap = new Map<string, WorkspaceMetadata>();
    const incomingWorkspaceMap = new Map<string, WorkspaceMetadata>();

    for (const ws of local.manifest.workspaces) {
      localWorkspaceMap.set(ws.id, ws);
    }
    for (const ws of incoming.manifest.workspaces) {
      incomingWorkspaceMap.set(ws.id, ws);
    }

    for (const localWs of local.manifest.workspaces) {
      const matchingIncoming = incomingWorkspaceMap.get(localWs.id);
      if (!matchingIncoming) {
        mergedWorkspaces.push(this.validator.validateWorkspaceMetadata(localWs));
      } else {
        const { workspace, changed } = mergeWorkspaceMetadata(
          localWs,
          matchingIncoming,
        );
        mergedWorkspaces.push(this.validator.validateWorkspaceMetadata(workspace));
        if (changed) {
          updatedWorkspaces += 1;
        }
      }
    }

    for (const incomingWs of incoming.manifest.workspaces) {
      if (!localWorkspaceMap.has(incomingWs.id)) {
        mergedWorkspaces.push(
          this.validator.validateWorkspaceMetadata(incomingWs),
        );
        addedWorkspaces += 1;
      }
    }

    const defaultWorkspaceId = mergedWorkspaces.some(
      (ws) => ws.id === local.manifest.defaultWorkspaceId,
    )
      ? local.manifest.defaultWorkspaceId
      : mergedWorkspaces.some(
            (ws) => ws.id === incoming.manifest.defaultWorkspaceId,
          )
        ? incoming.manifest.defaultWorkspaceId
        : (mergedWorkspaces[0]?.id ?? local.manifest.defaultWorkspaceId);

    const mergedManifest = this.validator.validateWorkspaceManifest({
      version: Math.max(local.manifest.version, incoming.manifest.version),
      defaultWorkspaceId,
      workspaces: mergedWorkspaces,
    });

    // 2. Merge places and tracks per workspace
    const mergedPlacesByWorkspace: Record<string, PlacesFeatureCollection> = {};
    const mergedTracksByWorkspace: Record<string, WorkspaceTrackCollection> = {};

    for (const ws of mergedManifest.workspaces) {
      const hasLocal = localWorkspaceMap.has(ws.id);
      const hasIncoming = incomingWorkspaceMap.has(ws.id);
      const localCollection =
        local.placesByWorkspace[ws.id] ?? EMPTY_PLACE_COLLECTION;
      const incomingCollection =
        incoming.placesByWorkspace[ws.id] ?? EMPTY_PLACE_COLLECTION;

      if (hasLocal && !hasIncoming) {
        mergedPlacesByWorkspace[ws.id] =
          this.validator.validateCollection(localCollection);
        unchangedPlaces += localCollection.features.length;
      } else if (!hasLocal && hasIncoming) {
        const validatedIncoming =
          this.validator.validateCollection(incomingCollection);
        mergedPlacesByWorkspace[ws.id] = validatedIncoming;
        addedPlaces += validatedIncoming.features.length;
        for (const feature of validatedIncoming.features) {
          mergedVisitLogsAdded += feature.properties.visitLogs?.length ?? 0;
        }
      } else {
        const mergedFeatures: PlaceFeature[] = localCollection.features.map(
          (f) => ({
            ...f,
            geometry: {
              ...f.geometry,
              coordinates: [
                f.geometry.coordinates[0],
                f.geometry.coordinates[1],
              ] as [number, number],
            },
            properties: {
              ...f.properties,
              tags: [...f.properties.tags],
              companions: [...(f.properties.companions ?? [])],
              visitLogs: [...(f.properties.visitLogs ?? [])],
              images: [...f.properties.images],
              attributes: { ...f.properties.attributes },
              metrics: { ...f.properties.metrics },
            },
          }),
        );
        const localCount = localCollection.features.length;
        const modifiedLocalIndices = new Set<number>();

        for (const incPlace of incomingCollection.features) {
          let matchIdx = mergedFeatures.findIndex(
            (existing) => existing.id === incPlace.id,
          );

          if (matchIdx === -1 && localCount > 0) {
            const localCandidates = mergedFeatures.slice(0, localCount);
            const matchedByMemory = findMatchingSavedPlace(
              incPlace.geometry.coordinates,
              incPlace.properties.title,
              localCandidates,
            );
            if (matchedByMemory) {
              matchIdx = localCandidates.findIndex(
                (existing) => existing.id === matchedByMemory.id,
              );
            }
          }

          if (matchIdx === -1) {
            mergedFeatures.push(this.validator.validateFeature(incPlace));
            addedPlaces += 1;
            mergedVisitLogsAdded += incPlace.properties.visitLogs?.length ?? 0;
          } else {
            const currentLocal = mergedFeatures[matchIdx]!;
            const { place, changed, visitLogsAdded } = mergeSinglePlace(
              currentLocal,
              incPlace,
            );
            mergedFeatures[matchIdx] = this.validator.validateFeature(place);
            mergedVisitLogsAdded += visitLogsAdded;
            if (changed && matchIdx < localCount) {
              modifiedLocalIndices.add(matchIdx);
            }
          }
        }

        updatedPlaces += modifiedLocalIndices.size;
        unchangedPlaces += localCount - modifiedLocalIndices.size;

        mergedPlacesByWorkspace[ws.id] = this.validator.validateCollection({
          type: "FeatureCollection",
          features: mergedFeatures,
        });
      }

      const trackMerge = mergeTracksForWorkspace(
        local.tracksByWorkspace[ws.id],
        incoming.tracksByWorkspace[ws.id],
      );
      mergedTracksByWorkspace[ws.id] = trackMerge.collection;
      addedTracks += trackMerge.addedCount;
    }

    // 3. Merge bookmarks, worldClocks, and webcams by id
    const bookmarksMerge = mergeById<CameraBookmark>(
      local.bookmarks,
      incoming.bookmarks,
      (locBm, incBm) =>
        compareIsoTimestamps(incBm.createdAt, locBm.createdAt) >= 0
          ? incBm
          : locBm,
    );
    const clocksMerge = mergeById<WorldClockItem>(
      local.worldClocks,
      incoming.worldClocks,
    );
    const webcamsMerge = mergeById<LiveWebcamItem>(
      local.webcams,
      incoming.webcams,
    );

    const validatedBookmarks = bookmarksMerge.items.map((item) =>
      CameraBookmarkSchema.parse(item),
    );
    const validatedClocks = clocksMerge.items.map((item) =>
      WorldClockItemSchema.parse(item),
    );
    const validatedWebcams = webcamsMerge.items.map((item) =>
      LiveWebcamItemSchema.parse(item),
    );

    const mergedBundle: FullWorkspaceBackupBundle = {
      format: "orbis-backup-v1",
      exportedAt: pickLatestIso(local.exportedAt, incoming.exportedAt),
      manifest: mergedManifest,
      placesByWorkspace: mergedPlacesByWorkspace,
      tracksByWorkspace: mergedTracksByWorkspace,
      bookmarks: validatedBookmarks,
      worldClocks: validatedClocks,
      webcams: validatedWebcams,
    };

    const summary: BackupMergeSummary = {
      addedWorkspaces,
      updatedWorkspaces,
      addedPlaces,
      updatedPlaces,
      unchangedPlaces,
      mergedVisitLogsAdded,
      addedTracks,
      addedBookmarks: bookmarksMerge.addedCount,
      addedClocks: clocksMerge.addedCount,
      addedWebcams: webcamsMerge.addedCount,
    };

    return { mergedBundle, summary };
  }
}

const DEFAULT_BACKUP_MERGE_ENGINE = new BackupMergeEngine();

/**
 * Pure convenience helper delegating to BackupMergeEngine.mergeBackupBundles().
 */
export function mergeBackupBundles(
  local: FullWorkspaceBackupBundle,
  incoming: FullWorkspaceBackupBundle,
): BackupMergeResult {
  return DEFAULT_BACKUP_MERGE_ENGINE.mergeBackupBundles(local, incoming);
}
