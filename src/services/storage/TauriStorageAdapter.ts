import {
  BookmarksFileSchema,
  CameraBookmarkSchema,
  CreateCameraBookmarkInputSchema,
  CreateLiveWebcamInputSchema,
  CreateWorldClockInputSchema,
  DEFAULT_ANALYTICS_COLOR_SCHEME,
  DEFAULT_LIVE_WEBCAMS,
  DEFAULT_TRAVEL_COLOR_SCHEME,
  DEFAULT_WORLD_CLOCKS,
  EMPTY_TRACK_COLLECTION,
  GeoJsonValidator,
  LiveWebcamItemSchema,
  PERSONAL_TRAVEL_WORKSPACE_ID,
  RenameCameraBookmarkInputSchema,
  SeedDataFactory,
  UpdateLiveWebcamInputSchema,
  US_DATACENTERS_WORKSPACE_ID,
  WebcamsFileSchema,
  WorldClockItemSchema,
  WorldClocksFileSchema,
  WorkspaceTrackCollectionSchema,
  WorkspaceTrackFeatureSchema,
  type CameraBookmark,
  type CreateCameraBookmarkInput,
  type CreateLiveWebcamInput,
  type CreatePlaceInput,
  type CreateWorldClockInput,
  type CreateWorkspaceInput,
  type ImportMergeMode,
  type LiveWebcamItem,
  type PlaceFeature,
  type PlacesFeatureCollection,
  type PlaceStatus,
  type ReadOnlySnapshotBundle,
  type StorageAdapterName,
  type UpdateLiveWebcamInput,
  type UpdatePlaceInput,
  type WorldClockItem,
  type WorkspaceManifest,
  type WorkspaceMetadata,
  type WorkspaceTrackCollection,
  type WorkspaceTrackFeature,
} from "../../domain/index.ts";
import type { IStorageAdapter } from "./IStorageAdapter.ts";

export interface TauriFsBridge {
  exists(path: string): Promise<boolean>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  readTextFile(path: string): Promise<string>;
  readFile?(path: string): Promise<Uint8Array>;
  writeTextFile(path: string, data: string): Promise<void>;
  writeFile?(path: string, data: Uint8Array): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface TauriPathBridge {
  appDataDir(): Promise<string>;
  join(...paths: string[]): Promise<string>;
}

export interface TauriDialogBridge {
  open(options: {
    directory?: boolean;
    multiple?: boolean;
    title?: string;
  }): Promise<string | string[] | null>;
  save?(options: {
    defaultPath?: string;
    title?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }): Promise<string | null>;
}

export interface TauriStorageRuntime {
  readonly fs: TauriFsBridge;
  readonly path: TauriPathBridge;
  readonly dialog: TauriDialogBridge;
}

export interface TauriStorageAdapterOptions {
  readonly validator?: GeoJsonValidator;
  readonly seedFactory?: SeedDataFactory;
  readonly runtime?: TauriStorageRuntime;
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/**
 * Layer 3 Storage Adapter (macOS Native Tauri v2 Studio Mode):
 * Persists workspaces directly inside the macOS application data directory
 * (`$APPDATA/data/`) using `@tauri-apps/plugin-fs` with crash-safe atomic
 * write-to-tmp + rename, automatic built-in seed healing, and strict error reporting.
 */
export class TauriStorageAdapter implements IStorageAdapter {
  public readonly adapterName: StorageAdapterName = "tauri";
  public readonly isReadOnly = false;

  private readonly validator: GeoJsonValidator;
  private readonly seedFactory: SeedDataFactory;
  private readonly injectedRuntime?: TauriStorageRuntime;
  private cachedRuntime: TauriStorageRuntime | null = null;
  private hasCompletedInitialHeal = false;
  private writeQueue: Promise<void> = Promise.resolve();

  public constructor(options: TauriStorageAdapterOptions = {}) {
    this.validator = options.validator ?? new GeoJsonValidator();
    this.seedFactory = options.seedFactory ?? new SeedDataFactory(this.validator);
    this.injectedRuntime = options.runtime;
  }

  public async loadWorkspaceManifest(): Promise<WorkspaceManifest> {
    return this.enqueue(async () => this.ensureInitializedInsideLock());
  }

  public async createWorkspace(
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    const validated = this.validator.validateCreateWorkspaceInput(input);

    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const now = new Date().toISOString();
      const id =
        validated.id ??
        this.generateWorkspaceSlug(validated.name.en, manifest);

      if (manifest.workspaces.some((w) => w.id === id)) {
        throw new Error(`Workspace with id "${id}" already exists.`);
      }

      const scheme =
        validated.themeType === "travel"
          ? DEFAULT_TRAVEL_COLOR_SCHEME
          : DEFAULT_ANALYTICS_COLOR_SCHEME;

      const metadata = this.validator.validateWorkspaceMetadata({
        id,
        name: validated.name,
        description: validated.description,
        themeType: validated.themeType,
        defaultVisualMode: validated.defaultVisualMode,
        colorScheme: validated.colorScheme ?? scheme,
        filePath: `data/workspaces/${id}.geojson`,
        metricFields: validated.metricFields,
        dimensionFields: validated.dimensionFields,
        isShareable: validated.isShareable,
        createdAt: now,
        updatedAt: now,
      });

      const initialFeatures = (validated.initialPlaces ?? []).map((place) =>
        this.buildFeature(place, now),
      );
      const collection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: initialFeatures,
      });

      const wsPath = await this.getWorkspaceGeoPath(metadata.id);
      await this.writeAtomicJson(wsPath, collection);

      const nextManifest = this.validator.validateWorkspaceManifest({
        ...manifest,
        workspaces: [...manifest.workspaces, metadata],
      });
      await this.writeAtomicJson(await this.getManifestPath(), nextManifest);

      return metadata;
    });
  }

  public async deleteWorkspace(workspaceId: string): Promise<string> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      if (!manifest.workspaces.some((w) => w.id === workspaceId)) {
        throw new Error(`Workspace "${workspaceId}" was not found.`);
      }
      if (manifest.workspaces.length <= 1) {
        throw new Error("Cannot delete the last remaining workspace.");
      }

      const remaining = manifest.workspaces.filter((w) => w.id !== workspaceId);
      const nextManifest = this.validator.validateWorkspaceManifest({
        ...manifest,
        defaultWorkspaceId:
          manifest.defaultWorkspaceId === workspaceId
            ? remaining[0]!.id
            : manifest.defaultWorkspaceId,
        workspaces: remaining,
      });

      await this.writeAtomicJson(await this.getManifestPath(), nextManifest);

      const runtime = await this.getRuntime();
      const geoPath = await this.getWorkspaceGeoPath(workspaceId);
      if (await runtime.fs.exists(geoPath)) {
        await runtime.fs.remove(geoPath);
      }
      const tracksPath = await this.getWorkspaceTracksPath(workspaceId);
      if (await runtime.fs.exists(tracksPath)) {
        await runtime.fs.remove(tracksPath);
      }
      return workspaceId;
    });
  }

  public async loadWorkspaceTracks(
    workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = workspaceId ?? manifest.defaultWorkspaceId;
      const tracksPath = await this.getWorkspaceTracksPath(targetId);
      if (!(await this.safeExists(tracksPath))) {
        return EMPTY_TRACK_COLLECTION;
      }
      const runtime = await this.getRuntime();
      const raw = await runtime.fs.readTextFile(tracksPath);
      return WorkspaceTrackCollectionSchema.parse(JSON.parse(raw) as unknown);
    });
  }

  public async importWorkspaceTracks(
    workspaceId: string,
    tracks: readonly WorkspaceTrackFeature[],
    mode: ImportMergeMode,
  ): Promise<WorkspaceTrackCollection> {
    const validatedTracks = tracks.map((track) =>
      WorkspaceTrackFeatureSchema.parse(track),
    );
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      if (!manifest.workspaces.some((w) => w.id === workspaceId)) {
        throw new Error(`Workspace "${workspaceId}" was not found.`);
      }
      const tracksPath = await this.getWorkspaceTracksPath(workspaceId);
      let existing = EMPTY_TRACK_COLLECTION;
      if (await this.safeExists(tracksPath)) {
        const runtime = await this.getRuntime();
        const raw = await runtime.fs.readTextFile(tracksPath);
        existing = WorkspaceTrackCollectionSchema.parse(
          JSON.parse(raw) as unknown,
        );
      }
      const nextCollection = WorkspaceTrackCollectionSchema.parse({
        type: "FeatureCollection",
        features:
          mode === "replace"
            ? validatedTracks
            : [...existing.features, ...validatedTracks],
      });
      await this.writeAtomicJson(tracksPath, nextCollection);
      return nextCollection;
    });
  }

  public async clearWorkspaceTracks(
    workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = workspaceId ?? manifest.defaultWorkspaceId;
      const tracksPath = await this.getWorkspaceTracksPath(targetId);
      await this.writeAtomicJson(tracksPath, EMPTY_TRACK_COLLECTION);
      return EMPTY_TRACK_COLLECTION;
    });
  }

  public async importPlaces(
    workspaceId: string,
    places: readonly CreatePlaceInput[],
    mode: ImportMergeMode,
  ): Promise<PlacesFeatureCollection> {
    const validatedPayload = this.validator.validateImportPayload({
      mode,
      places,
    });

    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const workspace = manifest.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) {
        throw new Error(`Workspace "${workspaceId}" was not found.`);
      }

      const geoPath = await this.getWorkspaceGeoPath(workspaceId);
      const existing = await this.readCollectionStrict(workspaceId, geoPath);
      const now = new Date().toISOString();
      const imported = validatedPayload.places.map((p) =>
        this.buildFeature(p, now),
      );

      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features:
          validatedPayload.mode === "replace"
            ? imported
            : [...existing.features, ...imported],
      });

      await this.writeAtomicJson(geoPath, nextCollection);
      return nextCollection;
    });
  }

  public async loadWorkspacePlaces(
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = workspaceId ?? manifest.defaultWorkspaceId;
      const geoPath = await this.getWorkspaceGeoPath(targetId);
      return this.readCollectionStrict(targetId, geoPath);
    });
  }

  public async createPlace(
    input: CreatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature> {
    const validated = this.validator.validateCreateInput(input);
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = workspaceId ?? manifest.defaultWorkspaceId;
      const geoPath = await this.getWorkspaceGeoPath(targetId);
      const existing = await this.readCollectionStrict(targetId, geoPath);
      const created = this.buildFeature(validated);
      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: [...existing.features, created],
      });
      await this.writeAtomicJson(geoPath, nextCollection);
      return created;
    });
  }

  public async updatePlace(
    id: string,
    input: UpdatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature> {
    const validated = this.validator.validateUpdateInput(input);
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = workspaceId ?? manifest.defaultWorkspaceId;
      const geoPath = await this.getWorkspaceGeoPath(targetId);
      const existing = await this.readCollectionStrict(targetId, geoPath);
      const idx = existing.features.findIndex((f) => f.id === id);
      if (idx === -1) {
        throw new Error(`Place "${id}" was not found.`);
      }
      const prev = existing.features[idx]!;
      const now = new Date().toISOString();
      const updated = this.validator.validateFeature({
        type: "Feature",
        id: prev.id,
        geometry: { type: "Point", coordinates: validated.coordinates },
        properties: {
          id: prev.id,
          title: validated.title,
          countryCode: validated.countryCode,
          city: validated.city,
          ...(validated.stateOrRegion !== undefined
            ? { stateOrRegion: validated.stateOrRegion }
            : {}),
          status: validated.status,
          category: validated.category,
          tags: validated.tags,
          companions: validated.companions ?? [],
          visitLogs: validated.visitLogs ?? [],
          ...(validated.rating !== undefined ? { rating: validated.rating } : {}),
          ...(validated.visitedDate !== undefined
            ? { visitedDate: validated.visitedDate }
            : {}),
          ...(validated.tripDay !== undefined
            ? { tripDay: validated.tripDay }
            : {}),
          ...(validated.tripOrder !== undefined
            ? { tripOrder: validated.tripOrder }
            : {}),
          markdownNote: validated.markdownNote,
          images: validated.images,
          attributes: validated.attributes ?? {},
          metrics: validated.metrics ?? {},
          createdAt: prev.properties.createdAt,
          updatedAt: now,
        },
      });
      const nextFeatures = [...existing.features];
      nextFeatures[idx] = updated;
      await this.writeAtomicJson(
        geoPath,
        this.validator.validateCollection({
          type: "FeatureCollection",
          features: nextFeatures,
        }),
      );
      return updated;
    });
  }

  public async deletePlace(id: string, workspaceId?: string): Promise<string> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = workspaceId ?? manifest.defaultWorkspaceId;
      const geoPath = await this.getWorkspaceGeoPath(targetId);
      const existing = await this.readCollectionStrict(targetId, geoPath);
      if (!existing.features.some((f) => f.id === id)) {
        throw new Error(`Place "${id}" was not found.`);
      }
      await this.writeAtomicJson(
        geoPath,
        this.validator.validateCollection({
          type: "FeatureCollection",
          features: existing.features.filter((f) => f.id !== id),
        }),
      );
      return id;
    });
  }

  public async clearWorkspacePlaces(
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = workspaceId ?? manifest.defaultWorkspaceId;
      if (!manifest.workspaces.some((w) => w.id === targetId)) {
        throw new Error(`Workspace "${targetId}" was not found.`);
      }
      const geoPath = await this.getWorkspaceGeoPath(targetId);
      const emptyCollection = this.seedFactory.createEmptyCollection();
      await this.writeAtomicJson(geoPath, emptyCollection);
      return emptyCollection;
    });
  }

  public async setAllWorkspacePlacesStatus(
    status: PlaceStatus,
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = workspaceId ?? manifest.defaultWorkspaceId;
      if (!manifest.workspaces.some((w) => w.id === targetId)) {
        throw new Error(`Workspace "${targetId}" was not found.`);
      }
      const geoPath = await this.getWorkspaceGeoPath(targetId);
      const existing = await this.readCollectionStrict(targetId, geoPath);
      const now = new Date().toISOString();
      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: existing.features.map((feature) => ({
          ...feature,
          properties: {
            ...feature.properties,
            status,
            updatedAt: now,
          },
        })),
      });
      await this.writeAtomicJson(geoPath, nextCollection);
      return nextCollection;
    });
  }

  public async getDataDirectoryPath(): Promise<string | null> {
    return this.getDataRootDir();
  }

  public async loadBookmarks(): Promise<readonly CameraBookmark[]> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      return this.readBookmarksFile();
    });
  }

  public async createBookmark(
    input: CreateCameraBookmarkInput,
  ): Promise<CameraBookmark> {
    const validated = CreateCameraBookmarkInputSchema.parse(input);
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const existing = await this.readBookmarksFile();
      const id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `bm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const created = CameraBookmarkSchema.parse({
        ...validated,
        id,
        createdAt: new Date().toISOString(),
      });
      const next = BookmarksFileSchema.parse({
        version: 1,
        bookmarks: [created, ...existing],
      });
      await this.writeAtomicJson(await this.getBookmarksPath(), next);
      return created;
    });
  }

  public async renameBookmark(id: string, name: string): Promise<CameraBookmark> {
    const validated = RenameCameraBookmarkInputSchema.parse({ name });
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const existing = await this.readBookmarksFile();
      const idx = existing.findIndex((item) => item.id === id);
      if (idx === -1) {
        throw new Error(`Camera bookmark "${id}" was not found.`);
      }
      const updated = CameraBookmarkSchema.parse({
        ...existing[idx]!,
        name: validated.name,
      });
      const nextList = [...existing];
      nextList[idx] = updated;
      await this.writeAtomicJson(
        await this.getBookmarksPath(),
        BookmarksFileSchema.parse({ version: 1, bookmarks: nextList }),
      );
      return updated;
    });
  }

  public async deleteBookmark(id: string): Promise<string> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const existing = await this.readBookmarksFile();
      if (!existing.some((item) => item.id === id)) {
        throw new Error(`Camera bookmark "${id}" was not found.`);
      }
      const nextList = existing.filter((item) => item.id !== id);
      await this.writeAtomicJson(
        await this.getBookmarksPath(),
        BookmarksFileSchema.parse({ version: 1, bookmarks: nextList }),
      );
      return id;
    });
  }

  public async loadWorldClocks(): Promise<readonly WorldClockItem[]> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      return this.readWorldClocksFile();
    });
  }

  public async createWorldClock(
    input: CreateWorldClockInput,
  ): Promise<WorldClockItem> {
    const validated = CreateWorldClockInputSchema.parse(input);
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const existing = await this.readWorldClocksFile();
      const suffix =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID().slice(0, 6)
          : Date.now().toString(36).slice(-6);
      const id =
        validated.id ??
        `clock_${validated.label.en
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 24)}_${suffix}`;
      const created = WorldClockItemSchema.parse({
        ...validated,
        id,
      });
      const deduplicated = existing.filter((item) => item.id !== created.id);
      const next = WorldClocksFileSchema.parse({
        version: 1,
        clocks: [...deduplicated, created],
      });
      await this.writeAtomicJson(await this.getWorldClocksPath(), next);
      return created;
    });
  }

  public async deleteWorldClock(id: string): Promise<string> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const existing = await this.readWorldClocksFile();
      if (!existing.some((item) => item.id === id)) {
        throw new Error(`World clock "${id}" was not found.`);
      }
      const nextList = existing.filter((item) => item.id !== id);
      await this.writeAtomicJson(
        await this.getWorldClocksPath(),
        WorldClocksFileSchema.parse({ version: 1, clocks: nextList }),
      );
      return id;
    });
  }

  public async loadWebcams(): Promise<readonly LiveWebcamItem[]> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      return this.readWebcamsFile();
    });
  }

  public async createWebcam(
    input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    const validated = CreateLiveWebcamInputSchema.parse(input);
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const existing = await this.readWebcamsFile();
      const suffix =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID().slice(0, 6)
          : Date.now().toString(36).slice(-6);
      const id =
        validated.id ??
        `cam_custom_${validated.city
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 20)}_${suffix}`;
      const created = LiveWebcamItemSchema.parse({
        ...validated,
        id,
        isCustom: true,
      });
      const deduplicated = existing.filter((item) => item.id !== created.id);
      const next = WebcamsFileSchema.parse({
        version: 1,
        webcams: [...deduplicated, created],
      });
      await this.writeAtomicJson(await this.getWebcamsPath(), next);
      return created;
    });
  }

  public async updateWebcam(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    const validated = UpdateLiveWebcamInputSchema.parse(patch);
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const existing = await this.readWebcamsFile();
      const index = existing.findIndex((item) => item.id === id);
      if (index === -1) {
        throw new Error(`Public webcam "${id}" was not found.`);
      }
      const current = existing[index]!;
      const updated = LiveWebcamItemSchema.parse({
        ...current,
        ...validated,
        id: current.id,
        isCustom: current.isCustom,
      });
      const nextList = [...existing];
      nextList[index] = updated;
      await this.writeAtomicJson(
        await this.getWebcamsPath(),
        WebcamsFileSchema.parse({ version: 1, webcams: nextList }),
      );
      return updated;
    });
  }

  public async deleteWebcam(id: string): Promise<string> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const existing = await this.readWebcamsFile();
      const target = existing.find((item) => item.id === id);
      if (!target) {
        throw new Error(`Public webcam "${id}" was not found.`);
      }
      if (!target.isCustom) {
        throw new Error(
          `Built-in public webcam "${id}" cannot be deleted; edit its URL instead.`,
        );
      }
      const nextList = existing.filter((item) => item.id !== id);
      await this.writeAtomicJson(
        await this.getWebcamsPath(),
        WebcamsFileSchema.parse({ version: 1, webcams: nextList }),
      );
      return id;
    });
  }

  public async savePngSnapshot(
    suggestedFileName: string,
    pngBytes: Uint8Array,
  ): Promise<string | null> {
    try {
      const runtime = await this.getRuntime();
      const chosen = runtime.dialog.save
        ? await runtime.dialog.save({
            defaultPath: suggestedFileName,
            title: "Save Clean Map PNG Snapshot",
            filters: [{ name: "PNG Image", extensions: ["png"] }],
          })
        : null;

      if (!chosen) {
        return null;
      }

      const targetPath = chosen.toLowerCase().endsWith(".png")
        ? chosen
        : `${chosen}.png`;

      if (runtime.fs.writeFile) {
        await runtime.fs.writeFile(targetPath, pngBytes);
      } else {
        const fsMod = await import("@tauri-apps/plugin-fs");
        await fsMod.writeFile(targetPath, pngBytes);
      }
      return targetPath;
    } catch (error) {
      console.error("[TauriStorageAdapter] Failed to save PNG snapshot:", error);
      throw new Error(
        `Failed to save PNG snapshot: ${formatErrorMessage(error)}`,
      );
    }
  }

  public async saveMediaThumbnail(
    fileName: string,
    jpegBytes: Uint8Array,
  ): Promise<string> {
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(fileName)) {
      throw new Error(`Rejected unsafe media filename "${fileName}".`);
    }

    return this.enqueue(async () => {
      const runtime = await this.getRuntime();
      const mediaDir = await this.getMediaDir();
      await runtime.fs.mkdir(mediaDir, { recursive: true });
      const targetPath = await runtime.path.join(mediaDir, fileName);

      if (runtime.fs.writeFile) {
        await runtime.fs.writeFile(targetPath, jpegBytes);
      } else {
        const fsMod = await import("@tauri-apps/plugin-fs");
        await fsMod.writeFile(targetPath, jpegBytes);
      }
      return `media/${fileName}`;
    });
  }

  public async resolveMediaPreviewUrl(mediaRef: string): Promise<string | null> {
    if (!mediaRef.startsWith("media/")) {
      return mediaRef;
    }
    const fileName = mediaRef.slice("media/".length);
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(fileName)) {
      return null;
    }

    try {
      const runtime = await this.getRuntime();
      const mediaPath = await runtime.path.join(
        await this.getMediaDir(),
        fileName,
      );
      if (!(await this.safeExists(mediaPath))) {
        return null;
      }
      const bytes = runtime.fs.readFile
        ? await runtime.fs.readFile(mediaPath)
        : await (await import("@tauri-apps/plugin-fs")).readFile(mediaPath);

      let binary = "";
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const mime = fileName.toLowerCase().endsWith(".png")
        ? "image/png"
        : "image/jpeg";
      return `data:${mime};base64,${btoa(binary)}`;
    } catch (error) {
      console.error(
        `[TauriStorageAdapter] Failed to read media thumbnail "${mediaRef}":`,
        error,
      );
      return null;
    }
  }

  public async readCacheJson<T = unknown>(
    cacheFileName: string,
  ): Promise<T | null> {
    if (!/^[a-zA-Z0-9_-]+\.json$/.test(cacheFileName)) {
      return null;
    }
    try {
      const runtime = await this.getRuntime();
      const cachePath = await runtime.path.join(
        await this.getCacheDir(),
        cacheFileName,
      );
      if (!(await this.safeExists(cachePath))) {
        return null;
      }
      const raw = await runtime.fs.readTextFile(cachePath);
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  public async writeCacheJson(
    cacheFileName: string,
    payload: unknown,
  ): Promise<void> {
    if (!/^[a-zA-Z0-9_-]+\.json$/.test(cacheFileName)) {
      throw new Error(`Rejected unsafe cache filename "${cacheFileName}".`);
    }
    return this.enqueue(async () => {
      const runtime = await this.getRuntime();
      const cacheDir = await this.getCacheDir();
      await runtime.fs.mkdir(cacheDir, { recursive: true });
      const targetPath = await runtime.path.join(cacheDir, cacheFileName);
      await this.writeAtomicJson(targetPath, payload);
    });
  }

  public async writeSnapshotToDirectory(
    _bundle: ReadOnlySnapshotBundle,
    filesMap: Readonly<Record<string, string>>,
  ): Promise<string | null> {
    try {
      const runtime = await this.getRuntime();
      const chosen = await runtime.dialog.open({
        directory: true,
        multiple: false,
        title: "Select destination folder for Read-Only Snapshot",
      });

      const baseDir =
        typeof chosen === "string" && chosen.length > 0
          ? chosen
          : await runtime.path.join(await runtime.path.appDataDir(), "snapshot");

      const snapshotDir = await runtime.path.join(baseDir, "snapshot");
      await runtime.fs.mkdir(snapshotDir, { recursive: true });

      for (const [fileName, content] of Object.entries(filesMap)) {
        const targetPath = await runtime.path.join(snapshotDir, fileName);
        await this.writeAtomicText(targetPath, content);
      }

      return snapshotDir;
    } catch (error) {
      console.error(
        "[TauriStorageAdapter] Failed to export read-only snapshot:",
        error,
      );
      throw new Error(
        `Failed to export read-only snapshot: ${formatErrorMessage(error)}`,
      );
    }
  }

  public async exportFullBackup(): Promise<string | null> {
    try {
      const runtime = await this.getRuntime();
      const manifest = await this.loadWorkspaceManifest();
      const chosen = await runtime.dialog.open({
        directory: true,
        multiple: false,
        title: "Select folder for full local database backup",
      });

      const baseDir =
        typeof chosen === "string" && chosen.length > 0
          ? chosen
          : await runtime.path.join(await runtime.path.appDataDir(), "backups");

      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupDir = await runtime.path.join(
        baseDir,
        `my_world_map_backup_${stamp}`,
      );
      const wsDir = await runtime.path.join(backupDir, "workspaces");
      await runtime.fs.mkdir(wsDir, { recursive: true });

      await this.writeAtomicText(
        await runtime.path.join(backupDir, "workspaces.json"),
        `${JSON.stringify(manifest, null, 2)}\n`,
      );

      for (const ws of manifest.workspaces) {
        const collection = await this.loadWorkspacePlaces(ws.id);
        await this.writeAtomicText(
          await runtime.path.join(wsDir, `${ws.id}.geojson`),
          `${JSON.stringify(collection, null, 2)}\n`,
        );
      }

      return backupDir;
    } catch (error) {
      console.error(
        "[TauriStorageAdapter] Failed to export full local backup:",
        error,
      );
      throw new Error(
        `Failed to export full local backup: ${formatErrorMessage(error)}`,
      );
    }
  }

  private async ensureInitializedInsideLock(): Promise<WorkspaceManifest> {
    const runtime = await this.getRuntime();
    const wsDir = await this.getWorkspacesDir();
    const manifestPath = await this.getManifestPath();

    try {
      await runtime.fs.mkdir(wsDir, { recursive: true });
    } catch (error) {
      console.error(
        `[TauriStorageAdapter] Failed to create workspaces directory "${wsDir}":`,
        error,
      );
      throw new Error(
        `Local storage directory creation failed (${wsDir}): ${formatErrorMessage(error)}`,
      );
    }

    let manifest: WorkspaceManifest;
    const manifestExists = await this.safeExists(manifestPath);

    if (manifestExists) {
      try {
        const raw = await runtime.fs.readTextFile(manifestPath);
        manifest = this.validator.validateWorkspaceManifest(
          JSON.parse(raw) as unknown,
        );
      } catch (error) {
        console.error(
          `[TauriStorageAdapter] Failed to read or parse workspace manifest "${manifestPath}":`,
          error,
        );
        throw new Error(
          `Failed to load workspace manifest (${manifestPath}): ${formatErrorMessage(error)}`,
        );
      }
    } else {
      manifest = this.seedFactory.createDefaultWorkspaceManifest();
      await this.writeAtomicJson(manifestPath, manifest);
    }

    if (!this.hasCompletedInitialHeal) {
      await this.healBuiltInWorkspaces(manifest);
      this.hasCompletedInitialHeal = true;
    }

    return manifest;
  }

  /**
   * Ensures built-in workspaces have valid on-disk GeoJSON files:
   * - `personal_travel`: initialized as an empty 0-place collection ONLY when missing;
   *   never auto-reseeded when empty so cleared user travel maps stay cleanly empty.
   * - `us_datacenters_sample`: auto-seeded/auto-healed with 24 US data centers if missing
   *   or left as a 0-feature placeholder from an earlier failed launch.
   */
  private async healBuiltInWorkspaces(
    manifest: WorkspaceManifest,
  ): Promise<void> {
    if (
      manifest.workspaces.some((ws) => ws.id === PERSONAL_TRAVEL_WORKSPACE_ID)
    ) {
      const personalPath = await this.getWorkspaceGeoPath(
        PERSONAL_TRAVEL_WORKSPACE_ID,
      );
      if (!(await this.safeExists(personalPath))) {
        await this.writeAtomicJson(
          personalPath,
          this.seedFactory.createDefaultPersonalTravelCollection(),
        );
      }
    }

    if (
      manifest.workspaces.some((ws) => ws.id === US_DATACENTERS_WORKSPACE_ID)
    ) {
      const usPath = await this.getWorkspaceGeoPath(US_DATACENTERS_WORKSPACE_ID);
      const exists = await this.safeExists(usPath);
      let needsReseed = !exists;

      if (exists) {
        try {
          const runtime = await this.getRuntime();
          const raw = await runtime.fs.readTextFile(usPath);
          const parsed = this.validator.validateCollection(
            JSON.parse(raw) as unknown,
          );
          if (parsed.features.length === 0) {
            needsReseed = true;
          }
        } catch (error) {
          console.error(
            `[TauriStorageAdapter] Failed to inspect built-in workspace "${US_DATACENTERS_WORKSPACE_ID}" at "${usPath}":`,
            error,
          );
          throw new Error(
            `Failed to read workspace "${US_DATACENTERS_WORKSPACE_ID}" (${usPath}): ${formatErrorMessage(error)}`,
          );
        }
      }

      if (needsReseed) {
        const seeded = this.seedFactory.createUsDataCentersCollection();
        await this.writeAtomicJson(usPath, seeded);
      }
    }
  }

  private buildBuiltInSeedCollection(
    workspaceId: string,
  ): PlacesFeatureCollection | null {
    if (workspaceId === PERSONAL_TRAVEL_WORKSPACE_ID) {
      return this.seedFactory.createDefaultPersonalTravelCollection();
    }
    if (workspaceId === US_DATACENTERS_WORKSPACE_ID) {
      return this.seedFactory.createUsDataCentersCollection();
    }
    return null;
  }

  private async readCollectionStrict(
    workspaceId: string,
    geoPath: string,
  ): Promise<PlacesFeatureCollection> {
    const runtime = await this.getRuntime();
    const exists = await this.safeExists(geoPath);

    if (!exists) {
      const builtInSeed = this.buildBuiltInSeedCollection(workspaceId);
      if (builtInSeed) {
        await this.writeAtomicJson(geoPath, builtInSeed);
        return builtInSeed;
      }
      const missingError = new Error(
        `Workspace data file for "${workspaceId}" was not found at "${geoPath}".`,
      );
      console.error("[TauriStorageAdapter] Missing workspace data file:", missingError);
      throw missingError;
    }

    try {
      const raw = await runtime.fs.readTextFile(geoPath);
      return this.validator.validateCollection(JSON.parse(raw) as unknown);
    } catch (error) {
      console.error(
        `[TauriStorageAdapter] Failed to read workspace "${workspaceId}" from "${geoPath}":`,
        error,
      );
      throw new Error(
        `Failed to load places for workspace "${workspaceId}" (${geoPath}): ${formatErrorMessage(error)}`,
      );
    }
  }

  private async safeExists(targetPath: string): Promise<boolean> {
    const runtime = await this.getRuntime();
    try {
      return await runtime.fs.exists(targetPath);
    } catch (error) {
      console.error(
        `[TauriStorageAdapter] Permission or I/O error checking "${targetPath}":`,
        error,
      );
      throw new Error(
        `Storage access denied while checking "${targetPath}": ${formatErrorMessage(error)}`,
      );
    }
  }

  private async writeAtomicJson(
    targetPath: string,
    payload: unknown,
  ): Promise<void> {
    await this.writeAtomicText(
      targetPath,
      `${JSON.stringify(payload, null, 2)}\n`,
    );
  }

  private async writeAtomicText(
    targetPath: string,
    text: string,
  ): Promise<void> {
    const runtime = await this.getRuntime();
    const uniqueSuffix =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : String(Date.now());
    const tmpPath = `${targetPath}.${uniqueSuffix}.tmp`;

    try {
      await runtime.fs.writeTextFile(tmpPath, text);
      await runtime.fs.rename(tmpPath, targetPath);
    } catch (error) {
      console.error(
        `[TauriStorageAdapter] Atomic write failed for "${targetPath}":`,
        error,
      );
      await runtime.fs.remove(tmpPath).catch(() => undefined);
      throw new Error(
        `Local storage write failed (${targetPath}): ${formatErrorMessage(error)}`,
      );
    }
  }

  private async getRuntime(): Promise<TauriStorageRuntime> {
    if (this.injectedRuntime) {
      return this.injectedRuntime;
    }
    if (this.cachedRuntime) {
      return this.cachedRuntime;
    }

    const [fsMod, pathMod, dialogMod] = await Promise.all([
      import("@tauri-apps/plugin-fs"),
      import("@tauri-apps/api/path"),
      import("@tauri-apps/plugin-dialog"),
    ]);

    this.cachedRuntime = {
      fs: fsMod,
      path: pathMod,
      dialog: dialogMod,
    };
    return this.cachedRuntime;
  }

  private async getDataRootDir(): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(await runtime.path.appDataDir(), "data");
  }

  private async getWorkspacesDir(): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(await this.getDataRootDir(), "workspaces");
  }

  private async getManifestPath(): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(await this.getDataRootDir(), "workspaces.json");
  }

  private async getBookmarksPath(): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(await this.getDataRootDir(), "bookmarks.json");
  }

  private async getWorldClocksPath(): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(await this.getDataRootDir(), "world-clocks.json");
  }

  private async getWebcamsPath(): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(await this.getDataRootDir(), "webcams.json");
  }

  private async getMediaDir(): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(await this.getDataRootDir(), "media");
  }

  private async getCacheDir(): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(await runtime.path.appDataDir(), "cache");
  }

  private async readBookmarksFile(): Promise<CameraBookmark[]> {
    const runtime = await this.getRuntime();
    const bookmarksPath = await this.getBookmarksPath();
    if (!(await this.safeExists(bookmarksPath))) {
      return [];
    }
    try {
      const raw = await runtime.fs.readTextFile(bookmarksPath);
      const parsed = BookmarksFileSchema.parse(JSON.parse(raw) as unknown);
      return [...parsed.bookmarks];
    } catch (error) {
      console.error(
        `[TauriStorageAdapter] Failed to read bookmarks from "${bookmarksPath}":`,
        error,
      );
      return [];
    }
  }

  private async readWorldClocksFile(): Promise<WorldClockItem[]> {
    const runtime = await this.getRuntime();
    const clocksPath = await this.getWorldClocksPath();
    if (!(await this.safeExists(clocksPath))) {
      const seeded = WorldClocksFileSchema.parse({
        version: 1,
        clocks: [...DEFAULT_WORLD_CLOCKS],
      });
      await this.writeAtomicJson(clocksPath, seeded);
      return [...seeded.clocks];
    }
    try {
      const raw = await runtime.fs.readTextFile(clocksPath);
      const parsed = WorldClocksFileSchema.parse(JSON.parse(raw) as unknown);
      return [...parsed.clocks];
    } catch (error) {
      console.error(
        `[TauriStorageAdapter] Failed to read world clocks from "${clocksPath}":`,
        error,
      );
      return [...DEFAULT_WORLD_CLOCKS];
    }
  }

  private async readWebcamsFile(): Promise<LiveWebcamItem[]> {
    const runtime = await this.getRuntime();
    const webcamsPath = await this.getWebcamsPath();
    if (!(await this.safeExists(webcamsPath))) {
      const seeded = WebcamsFileSchema.parse({
        version: 1,
        webcams: [...DEFAULT_LIVE_WEBCAMS],
      });
      await this.writeAtomicJson(webcamsPath, seeded);
      return [...seeded.webcams];
    }
    try {
      const raw = await runtime.fs.readTextFile(webcamsPath);
      const parsed = WebcamsFileSchema.parse(JSON.parse(raw) as unknown);
      return [...parsed.webcams];
    } catch (error) {
      console.error(
        `[TauriStorageAdapter] Failed to read webcams from "${webcamsPath}":`,
        error,
      );
      return [...DEFAULT_LIVE_WEBCAMS];
    }
  }

  private async getWorkspaceGeoPath(workspaceId: string): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(
      await this.getWorkspacesDir(),
      `${workspaceId}.geojson`,
    );
  }

  private async getWorkspaceTracksPath(workspaceId: string): Promise<string> {
    const runtime = await this.getRuntime();
    return runtime.path.join(
      await this.getWorkspacesDir(),
      `${workspaceId}.tracks.geojson`,
    );
  }

  private generateWorkspaceSlug(
    englishName: string,
    manifest: WorkspaceManifest,
  ): string {
    const base = englishName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40);
    const prefix = base.length >= 2 ? base : `ws_${Date.now().toString(36)}`;
    let candidate = prefix;
    let counter = 2;
    const used = new Set(manifest.workspaces.map((w) => w.id));
    while (used.has(candidate)) {
      candidate = `${prefix}_${counter}`;
      counter += 1;
    }
    return candidate;
  }

  private buildFeature(
    input: CreatePlaceInput,
    timestamp: string = new Date().toISOString(),
  ): PlaceFeature {
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `place-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    return this.validator.validateFeature({
      type: "Feature",
      id,
      geometry: { type: "Point", coordinates: input.coordinates },
      properties: {
        id,
        title: input.title,
        countryCode: input.countryCode,
        city: input.city,
        ...(input.stateOrRegion !== undefined
          ? { stateOrRegion: input.stateOrRegion }
          : {}),
        status: input.status,
        category: input.category,
        tags: input.tags,
        companions: input.companions ?? [],
        visitLogs: input.visitLogs ?? [],
        ...(input.rating !== undefined ? { rating: input.rating } : {}),
        ...(input.visitedDate !== undefined
          ? { visitedDate: input.visitedDate }
          : {}),
        ...(input.tripDay !== undefined ? { tripDay: input.tripDay } : {}),
        ...(input.tripOrder !== undefined
          ? { tripOrder: input.tripOrder }
          : {}),
        markdownNote: input.markdownNote,
        images: input.images,
        attributes: input.attributes ?? {},
        metrics: input.metrics ?? {},
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(operation, operation);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
