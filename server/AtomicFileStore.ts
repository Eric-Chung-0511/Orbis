import { randomUUID } from "node:crypto";
import { access, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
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
  RenameCameraBookmarkInputSchema,
  UpdateLiveWebcamInputSchema,
  WebcamsFileSchema,
  WorldClockItemSchema,
  WorldClocksFileSchema,
  WorkspaceTrackCollectionSchema,
  WorkspaceTrackFeatureSchema,
  type BookmarksFile,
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
  type UpdateLiveWebcamInput,
  type UpdatePlaceInput,
  type WebcamsFile,
  type WorldClockItem,
  type WorldClocksFile,
  type WorkspaceManifest,
  type WorkspaceMetadata,
  type WorkspaceTrackCollection,
  type WorkspaceTrackFeature,
} from "../src/domain/index.ts";
import {
  PERSONAL_TRAVEL_WORKSPACE_ID,
  SeedDataFactory,
  US_DATACENTERS_WORKSPACE_ID,
} from "./SeedDataFactory.ts";

/**
 * Raised when a requested place ID does not exist in the local store.
 */
export class PlaceNotFoundError extends Error {
  public readonly placeId: string;

  public constructor(placeId: string) {
    super(`Place with id "${placeId}" was not found.`);
    this.name = "PlaceNotFoundError";
    this.placeId = placeId;
  }
}

/**
 * Raised when a requested workspace ID does not exist in workspaces.json.
 */
export class WorkspaceNotFoundError extends Error {
  public readonly workspaceId: string;

  public constructor(workspaceId: string) {
    super(`Workspace with id "${workspaceId}" was not found.`);
    this.name = "WorkspaceNotFoundError";
    this.workspaceId = workspaceId;
  }
}

/**
 * Raised when attempting to create a workspace with a duplicate ID or invalid operation.
 */
export class WorkspaceConflictError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "WorkspaceConflictError";
  }
}

/**
 * Raised when reading or persisting local JSON/GeoJSON files fails.
 */
export class StoragePersistenceError extends Error {
  public constructor(message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "StoragePersistenceError";
  }
}

export interface AtomicFileStoreOptions {
  readonly dataDir?: string;
  readonly legacyPlacesPath?: string;
}

/**
 * Layer 3 Server Specialized Tool:
 * Provides serialized, crash-safe atomic persistence for multi-workspace datasets
 * (`data/workspaces.json` and `data/workspaces/<id>.geojson`) with automatic, lossless
 * migration from legacy `data/places.geojson`.
 *
 * Also supports legacy single-file path instantiation for backward-compatible tests.
 */
export class AtomicFileStore {
  private readonly dataDir: string;
  private readonly manifestPath: string;
  private readonly workspacesDir: string;
  private readonly legacyPlacesPath: string;
  private readonly singleFileModePath: string | null;
  private readonly validator: GeoJsonValidator;
  private readonly seedFactory: SeedDataFactory;
  private writeQueue: Promise<void> = Promise.resolve();

  public constructor(
    filePathOrOptions?: string | AtomicFileStoreOptions,
    validator: GeoJsonValidator = new GeoJsonValidator(),
    seedFactory: SeedDataFactory = new SeedDataFactory(validator),
  ) {
    this.validator = validator;
    this.seedFactory = seedFactory;

    if (typeof filePathOrOptions === "string") {
      this.singleFileModePath = filePathOrOptions;
      this.dataDir = path.dirname(filePathOrOptions);
      this.legacyPlacesPath = filePathOrOptions;
      this.manifestPath = path.join(this.dataDir, "workspaces.json");
      this.workspacesDir = path.join(this.dataDir, "workspaces");
    } else {
      this.singleFileModePath = null;
      this.dataDir =
        filePathOrOptions?.dataDir ?? path.resolve(process.cwd(), "data");
      this.legacyPlacesPath =
        filePathOrOptions?.legacyPlacesPath ??
        path.join(this.dataDir, "places.geojson");
      this.manifestPath = path.join(this.dataDir, "workspaces.json");
      this.workspacesDir = path.join(this.dataDir, "workspaces");
    }
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public getManifestPath(): string {
    return this.manifestPath;
  }

  public getBookmarksPath(): string {
    return path.join(this.dataDir, "bookmarks.json");
  }

  public getWorldClocksPath(): string {
    return path.join(this.dataDir, "world-clocks.json");
  }

  public getWebcamsPath(): string {
    return path.join(this.dataDir, "webcams.json");
  }

  public getMediaDir(): string {
    return path.join(this.dataDir, "media");
  }

  public async saveMediaFile(
    fileName: string,
    bytes: Uint8Array,
  ): Promise<{ readonly ref: string; readonly url: string }> {
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(fileName)) {
      throw new StoragePersistenceError(
        `Rejected unsafe media filename "${fileName}".`,
      );
    }

    return this.enqueue(async () => {
      const mediaDir = this.getMediaDir();
      await mkdir(mediaDir, { recursive: true });
      const targetPath = path.join(mediaDir, fileName);
      const tmpPath = `${targetPath}.${randomUUID()}.tmp`;
      const handle = await open(tmpPath, "w");
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmpPath, targetPath);
      return {
        ref: `media/${fileName}`,
        url: `/api/media/${encodeURIComponent(fileName)}`,
      };
    });
  }

  public async readMediaFile(fileName: string): Promise<Buffer | null> {
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(fileName)) {
      throw new StoragePersistenceError(
        `Rejected unsafe media filename "${fileName}".`,
      );
    }
    const targetPath = path.join(this.getMediaDir(), fileName);
    if (!(await this.fileExists(targetPath))) {
      return null;
    }
    return readFile(targetPath);
  }

  public async readBookmarks(): Promise<BookmarksFile> {
    return this.enqueue(async () => this.readBookmarksInsideLock());
  }

  public async createBookmark(
    input: CreateCameraBookmarkInput,
  ): Promise<CameraBookmark> {
    const validated = CreateCameraBookmarkInputSchema.parse(input);
    return this.enqueue(async () => {
      await mkdir(this.dataDir, { recursive: true });
      const current = await this.readBookmarksInsideLock();
      const created = CameraBookmarkSchema.parse({
        ...validated,
        id: randomUUID(),
        createdAt: new Date().toISOString(),
      });
      const next = BookmarksFileSchema.parse({
        version: 1,
        bookmarks: [created, ...current.bookmarks],
      });
      await this.writeJsonAtomically(this.getBookmarksPath(), next);
      return created;
    });
  }

  public async renameBookmark(id: string, name: string): Promise<CameraBookmark> {
    const validated = RenameCameraBookmarkInputSchema.parse({ name });
    return this.enqueue(async () => {
      const current = await this.readBookmarksInsideLock();
      const idx = current.bookmarks.findIndex((item) => item.id === id);
      if (idx === -1) {
        throw new PlaceNotFoundError(id);
      }
      const updated = CameraBookmarkSchema.parse({
        ...current.bookmarks[idx]!,
        name: validated.name,
      });
      const nextList = [...current.bookmarks];
      nextList[idx] = updated;
      await this.writeJsonAtomically(
        this.getBookmarksPath(),
        BookmarksFileSchema.parse({ version: 1, bookmarks: nextList }),
      );
      return updated;
    });
  }

  public async deleteBookmark(id: string): Promise<string> {
    return this.enqueue(async () => {
      const current = await this.readBookmarksInsideLock();
      if (!current.bookmarks.some((item) => item.id === id)) {
        throw new PlaceNotFoundError(id);
      }
      const nextList = current.bookmarks.filter((item) => item.id !== id);
      await this.writeJsonAtomically(
        this.getBookmarksPath(),
        BookmarksFileSchema.parse({ version: 1, bookmarks: nextList }),
      );
      return id;
    });
  }

  private async readBookmarksInsideLock(): Promise<BookmarksFile> {
    const bookmarksPath = this.getBookmarksPath();
    if (!(await this.fileExists(bookmarksPath))) {
      return { version: 1, bookmarks: [] };
    }
    const raw = await readFile(bookmarksPath, "utf8");
    return BookmarksFileSchema.parse(JSON.parse(raw) as unknown);
  }

  public async readWorldClocks(): Promise<WorldClocksFile> {
    return this.enqueue(async () => this.readWorldClocksInsideLock());
  }

  public async createWorldClock(
    input: CreateWorldClockInput,
  ): Promise<WorldClockItem> {
    const validated = CreateWorldClockInputSchema.parse(input);
    return this.enqueue(async () => {
      await mkdir(this.dataDir, { recursive: true });
      const current = await this.readWorldClocksInsideLock();
      const baseId =
        validated.id ??
        `clock_${validated.label.en
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 24)}_${randomUUID().slice(0, 6)}`;
      const created = WorldClockItemSchema.parse({
        ...validated,
        id: baseId,
      });
      const deduplicated = current.clocks.filter((item) => item.id !== created.id);
      const next = WorldClocksFileSchema.parse({
        version: 1,
        clocks: [...deduplicated, created],
      });
      await this.writeJsonAtomically(this.getWorldClocksPath(), next);
      return created;
    });
  }

  public async deleteWorldClock(id: string): Promise<string> {
    return this.enqueue(async () => {
      const current = await this.readWorldClocksInsideLock();
      if (!current.clocks.some((item) => item.id === id)) {
        throw new PlaceNotFoundError(id);
      }
      const nextList = current.clocks.filter((item) => item.id !== id);
      await this.writeJsonAtomically(
        this.getWorldClocksPath(),
        WorldClocksFileSchema.parse({ version: 1, clocks: nextList }),
      );
      return id;
    });
  }

  private async readWorldClocksInsideLock(): Promise<WorldClocksFile> {
    const clocksPath = this.getWorldClocksPath();
    if (!(await this.fileExists(clocksPath))) {
      const seeded = WorldClocksFileSchema.parse({
        version: 1,
        clocks: [...DEFAULT_WORLD_CLOCKS],
      });
      await mkdir(this.dataDir, { recursive: true });
      await this.writeJsonAtomically(clocksPath, seeded);
      return seeded;
    }
    const raw = await readFile(clocksPath, "utf8");
    return WorldClocksFileSchema.parse(JSON.parse(raw) as unknown);
  }

  public async readWebcams(): Promise<WebcamsFile> {
    return this.enqueue(async () => this.readWebcamsInsideLock());
  }

  public async createWebcam(
    input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    const validated = CreateLiveWebcamInputSchema.parse(input);
    return this.enqueue(async () => {
      await mkdir(this.dataDir, { recursive: true });
      const current = await this.readWebcamsInsideLock();
      const baseId =
        validated.id ??
        `cam_custom_${validated.city
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 20)}_${randomUUID().slice(0, 6)}`;
      const created = LiveWebcamItemSchema.parse({
        ...validated,
        id: baseId,
        isCustom: true,
      });
      const deduplicated = current.webcams.filter(
        (item) => item.id !== created.id,
      );
      const next = WebcamsFileSchema.parse({
        version: 1,
        webcams: [...deduplicated, created],
      });
      await this.writeJsonAtomically(this.getWebcamsPath(), next);
      return created;
    });
  }

  public async updateWebcam(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    const validated = UpdateLiveWebcamInputSchema.parse(patch);
    return this.enqueue(async () => {
      const current = await this.readWebcamsInsideLock();
      const index = current.webcams.findIndex((item) => item.id === id);
      if (index === -1) {
        throw new PlaceNotFoundError(id);
      }
      const existing = current.webcams[index]!;
      const updated = LiveWebcamItemSchema.parse({
        ...existing,
        ...validated,
        id: existing.id,
        isCustom: existing.isCustom,
      });
      const nextList = [...current.webcams];
      nextList[index] = updated;
      await this.writeJsonAtomically(
        this.getWebcamsPath(),
        WebcamsFileSchema.parse({ version: 1, webcams: nextList }),
      );
      return updated;
    });
  }

  public async deleteWebcam(id: string): Promise<string> {
    return this.enqueue(async () => {
      const current = await this.readWebcamsInsideLock();
      const target = current.webcams.find((item) => item.id === id);
      if (!target) {
        throw new PlaceNotFoundError(id);
      }
      if (!target.isCustom) {
        throw new WorkspaceConflictError(
          `Built-in public webcam "${id}" cannot be deleted; edit its stream URL instead.`,
        );
      }
      const nextList = current.webcams.filter((item) => item.id !== id);
      await this.writeJsonAtomically(
        this.getWebcamsPath(),
        WebcamsFileSchema.parse({ version: 1, webcams: nextList }),
      );
      return id;
    });
  }

  private async readWebcamsInsideLock(): Promise<WebcamsFile> {
    const webcamsPath = this.getWebcamsPath();
    if (!(await this.fileExists(webcamsPath))) {
      const seeded = WebcamsFileSchema.parse({
        version: 1,
        webcams: [...DEFAULT_LIVE_WEBCAMS],
      });
      await mkdir(this.dataDir, { recursive: true });
      await this.writeJsonAtomically(webcamsPath, seeded);
      return seeded;
    }
    const raw = await readFile(webcamsPath, "utf8");
    return WebcamsFileSchema.parse(JSON.parse(raw) as unknown);
  }

  public getFilePath(): string {
    return this.singleFileModePath ?? this.legacyPlacesPath;
  }

  /**
   * Atomically writes a sanitized read-only snapshot bundle into `<projectRoot>/snapshot/`.
   */
  public async writeSnapshotFiles(
    filesMap: Readonly<Record<string, string>>,
    outputDir: string = path.resolve(this.dataDir, "..", "snapshot"),
  ): Promise<string> {
    return this.enqueue(async () => {
      await mkdir(outputDir, { recursive: true });
      for (const [fileName, content] of Object.entries(filesMap)) {
        if (
          fileName.includes("/") ||
          fileName.includes("\\") ||
          fileName.includes("..")
        ) {
          throw new StoragePersistenceError(
            `Rejected unsafe snapshot filename "${fileName}".`,
          );
        }
        const parsed: unknown = JSON.parse(content);
        if (fileName === "workspaces.json") {
          this.validator.validateWorkspaceManifest(parsed);
        } else if (fileName === "webcams.json") {
          WebcamsFileSchema.parse(parsed);
        } else if (fileName.endsWith(".tracks.geojson")) {
          WorkspaceTrackCollectionSchema.parse(parsed);
        } else if (fileName.endsWith(".geojson")) {
          this.validator.validateCollection(parsed);
        }
        await this.writeJsonAtomically(path.join(outputDir, fileName), parsed);
      }
      return outputDir;
    });
  }

  /**
   * Exports a timestamped full backup of workspaces.json and all workspace GeoJSON files.
   */
  public async exportFullBackup(): Promise<string> {
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupDir = path.join(this.dataDir, "backups", `backup_${stamp}`);
      const backupWsDir = path.join(backupDir, "workspaces");
      await mkdir(backupWsDir, { recursive: true });

      await this.writeJsonAtomically(
        path.join(backupDir, "workspaces.json"),
        manifest,
      );

      for (const ws of manifest.workspaces) {
        const geoPath = this.resolveWorkspaceGeoJsonPath(ws.id);
        if (await this.fileExists(geoPath)) {
          const collection = await this.readCollectionFile(geoPath);
          await this.writeJsonAtomically(
            path.join(backupWsDir, `${ws.id}.geojson`),
            collection,
          );
        }
      }

      return backupDir;
    });
  }

  /**
   * Ensures `data/workspaces.json` and default workspace GeoJSON files exist.
   * If a legacy `data/places.geojson` exists and `workspaces.json` does not, migrates
   * all existing places losslessly into `data/workspaces/personal_travel.geojson`.
   */
  public async ensureWorkspacesInitialized(): Promise<WorkspaceManifest> {
    return this.enqueue(async () => this.ensureWorkspacesInsideLock());
  }

  public async readWorkspaceManifest(): Promise<WorkspaceManifest> {
    return this.ensureWorkspacesInitialized();
  }

  public async createWorkspace(
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    const validated = this.validator.validateCreateWorkspaceInput(input);

    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const now = new Date().toISOString();
      const id =
        validated.id ?? this.generateWorkspaceSlug(validated.name.en, manifest);

      if (manifest.workspaces.some((workspace) => workspace.id === id)) {
        throw new WorkspaceConflictError(
          `Workspace with id "${id}" already exists.`,
        );
      }

      const defaultScheme =
        validated.themeType === "travel"
          ? DEFAULT_TRAVEL_COLOR_SCHEME
          : DEFAULT_ANALYTICS_COLOR_SCHEME;

      const metadata = this.validator.validateWorkspaceMetadata({
        id,
        name: validated.name,
        description: validated.description,
        themeType: validated.themeType,
        defaultVisualMode: validated.defaultVisualMode,
        colorScheme: validated.colorScheme ?? defaultScheme,
        filePath: `data/workspaces/${id}.geojson`,
        metricFields: validated.metricFields,
        dimensionFields: validated.dimensionFields,
        isShareable: validated.isShareable,
        createdAt: now,
        updatedAt: now,
      });

      const initialFeatures: PlaceFeature[] = (validated.initialPlaces ?? []).map(
        (placeInput) => this.buildPlaceFeature(placeInput, now),
      );
      const collection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: initialFeatures,
      });

      const workspaceFilePath = this.resolveWorkspaceGeoJsonPath(metadata.id);
      await this.writeJsonAtomically(workspaceFilePath, collection);

      const nextManifest = this.validator.validateWorkspaceManifest({
        ...manifest,
        workspaces: [...manifest.workspaces, metadata],
      });
      await this.writeJsonAtomically(this.manifestPath, nextManifest);

      return metadata;
    });
  }

  public async deleteWorkspace(workspaceId: string): Promise<string> {
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const target = manifest.workspaces.find((w) => w.id === workspaceId);

      if (!target) {
        throw new WorkspaceNotFoundError(workspaceId);
      }
      if (manifest.workspaces.length <= 1) {
        throw new WorkspaceConflictError(
          "Cannot delete the last remaining workspace.",
        );
      }

      const remaining = manifest.workspaces.filter((w) => w.id !== workspaceId);
      const nextDefaultId =
        manifest.defaultWorkspaceId === workspaceId
          ? remaining[0]!.id
          : manifest.defaultWorkspaceId;

      const nextManifest = this.validator.validateWorkspaceManifest({
        ...manifest,
        defaultWorkspaceId: nextDefaultId,
        workspaces: remaining,
      });

      await this.writeJsonAtomically(this.manifestPath, nextManifest);
      const geoPath = this.resolveWorkspaceGeoJsonPath(workspaceId);
      const tracksPath = this.resolveWorkspaceTracksPath(workspaceId);
      await unlink(geoPath).catch(() => undefined);
      await unlink(tracksPath).catch(() => undefined);

      return workspaceId;
    });
  }

  public async readWorkspaceTracks(
    workspaceId: string,
  ): Promise<WorkspaceTrackCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      if (!manifest.workspaces.some((w) => w.id === workspaceId)) {
        throw new WorkspaceNotFoundError(workspaceId);
      }
      const tracksPath = this.resolveWorkspaceTracksPath(workspaceId);
      if (!(await this.fileExists(tracksPath))) {
        return EMPTY_TRACK_COLLECTION;
      }
      const raw = await readFile(tracksPath, "utf8");
      return WorkspaceTrackCollectionSchema.parse(JSON.parse(raw) as unknown);
    });
  }

  public async importTracksToWorkspace(
    workspaceId: string,
    tracks: readonly WorkspaceTrackFeature[],
    mode: ImportMergeMode = "append",
  ): Promise<WorkspaceTrackCollection> {
    const validatedTracks = tracks.map((track) =>
      WorkspaceTrackFeatureSchema.parse(track),
    );
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      if (!manifest.workspaces.some((w) => w.id === workspaceId)) {
        throw new WorkspaceNotFoundError(workspaceId);
      }
      const tracksPath = this.resolveWorkspaceTracksPath(workspaceId);
      const existing = (await this.fileExists(tracksPath))
        ? WorkspaceTrackCollectionSchema.parse(
            JSON.parse(await readFile(tracksPath, "utf8")) as unknown,
          )
        : EMPTY_TRACK_COLLECTION;
      const nextFeatures =
        mode === "replace"
          ? validatedTracks
          : [...existing.features, ...validatedTracks];
      const nextCollection = WorkspaceTrackCollectionSchema.parse({
        type: "FeatureCollection",
        features: nextFeatures,
      });
      await this.writeJsonAtomically(tracksPath, nextCollection);
      return nextCollection;
    });
  }

  public async clearWorkspaceTracks(
    workspaceId: string,
  ): Promise<WorkspaceTrackCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      if (!manifest.workspaces.some((w) => w.id === workspaceId)) {
        throw new WorkspaceNotFoundError(workspaceId);
      }
      const tracksPath = this.resolveWorkspaceTracksPath(workspaceId);
      await this.writeJsonAtomically(tracksPath, EMPTY_TRACK_COLLECTION);
      return EMPTY_TRACK_COLLECTION;
    });
  }

  public async importPlacesToWorkspace(
    workspaceId: string,
    places: readonly CreatePlaceInput[],
    mode: ImportMergeMode = "append",
  ): Promise<{
    readonly importedCount: number;
    readonly totalCount: number;
    readonly collection: PlacesFeatureCollection;
  }> {
    const validatedPayload = this.validator.validateImportPayload({
      mode,
      places,
    });

    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const workspace = manifest.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) {
        throw new WorkspaceNotFoundError(workspaceId);
      }

      const geoPath = this.resolveWorkspaceGeoJsonPath(workspace.id);
      const existing = (await this.fileExists(geoPath))
        ? await this.readCollectionFile(geoPath)
        : this.validator.validateCollection({
            type: "FeatureCollection",
            features: [],
          });

      const now = new Date().toISOString();
      const importedFeatures = validatedPayload.places.map((input) =>
        this.buildPlaceFeature(input, now),
      );

      const nextFeatures =
        validatedPayload.mode === "replace"
          ? importedFeatures
          : [...existing.features, ...importedFeatures];

      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: nextFeatures,
      });

      await this.writeJsonAtomically(geoPath, nextCollection);

      // Update metricFields / dimensionFields metadata if newly imported places introduce metrics
      const metricSet = new Set(workspace.metricFields);
      const dimSet = new Set(workspace.dimensionFields);
      for (const feat of importedFeatures) {
        for (const metricKey of Object.keys(feat.properties.metrics)) {
          metricSet.add(metricKey);
        }
        if (feat.properties.stateOrRegion) {
          dimSet.add("stateOrRegion");
        }
        for (const attrKey of Object.keys(feat.properties.attributes)) {
          dimSet.add(attrKey);
        }
      }

      const updatedManifest = this.validator.validateWorkspaceManifest({
        ...manifest,
        workspaces: manifest.workspaces.map((item) =>
          item.id === workspace.id
            ? {
                ...item,
                metricFields: Array.from(metricSet).slice(0, 20),
                dimensionFields: Array.from(dimSet).slice(0, 20),
                updatedAt: now,
              }
            : item,
        ),
      });
      await this.writeJsonAtomically(this.manifestPath, updatedManifest);

      return {
        importedCount: importedFeatures.length,
        totalCount: nextCollection.features.length,
        collection: nextCollection,
      };
    });
  }

  public async readWorkspacePlaces(
    workspaceId: string,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const workspace = manifest.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) {
        throw new WorkspaceNotFoundError(workspaceId);
      }

      const geoPath = this.resolveWorkspaceGeoJsonPath(workspace.id);
      if (!(await this.fileExists(geoPath))) {
        const empty = this.validator.validateCollection({
          type: "FeatureCollection",
          features: [],
        });
        await this.writeJsonAtomically(geoPath, empty);
        return empty;
      }

      return this.readCollectionFile(geoPath);
    });
  }

  public async createWorkspacePlace(
    workspaceId: string,
    input: CreatePlaceInput,
  ): Promise<PlaceFeature> {
    const validatedInput = this.validator.validateCreateInput(input);

    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const workspace = manifest.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) {
        throw new WorkspaceNotFoundError(workspaceId);
      }

      const geoPath = this.resolveWorkspaceGeoJsonPath(workspace.id);
      const collection = (await this.fileExists(geoPath))
        ? await this.readCollectionFile(geoPath)
        : this.validator.validateCollection({
            type: "FeatureCollection",
            features: [],
          });

      const feature = this.buildPlaceFeature(validatedInput);
      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: [...collection.features, feature],
      });

      await this.writeJsonAtomically(geoPath, nextCollection);
      return feature;
    });
  }

  public async updateWorkspacePlace(
    workspaceId: string,
    placeId: string,
    input: UpdatePlaceInput,
  ): Promise<PlaceFeature> {
    const validatedInput = this.validator.validateUpdateInput(input);

    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const workspace = manifest.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) {
        throw new WorkspaceNotFoundError(workspaceId);
      }

      const geoPath = this.resolveWorkspaceGeoJsonPath(workspace.id);
      const collection = await this.readCollectionFile(geoPath);
      const targetIndex = collection.features.findIndex((f) => f.id === placeId);
      if (targetIndex === -1) {
        throw new PlaceNotFoundError(placeId);
      }

      const existing = collection.features[targetIndex]!;
      const updatedFeature = this.buildUpdatedFeature(existing, validatedInput);

      const nextFeatures = [...collection.features];
      nextFeatures[targetIndex] = updatedFeature;
      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: nextFeatures,
      });

      await this.writeJsonAtomically(geoPath, nextCollection);
      return updatedFeature;
    });
  }

  public async deleteWorkspacePlace(
    workspaceId: string,
    placeId: string,
  ): Promise<string> {
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const workspace = manifest.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) {
        throw new WorkspaceNotFoundError(workspaceId);
      }

      const geoPath = this.resolveWorkspaceGeoJsonPath(workspace.id);
      const collection = await this.readCollectionFile(geoPath);
      const exists = collection.features.some((f) => f.id === placeId);
      if (!exists) {
        throw new PlaceNotFoundError(placeId);
      }

      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: collection.features.filter((f) => f.id !== placeId),
      });

      await this.writeJsonAtomically(geoPath, nextCollection);
      return placeId;
    });
  }

  public async clearWorkspacePlaces(
    workspaceId: string,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const workspace = manifest.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) {
        throw new WorkspaceNotFoundError(workspaceId);
      }

      const geoPath = this.resolveWorkspaceGeoJsonPath(workspace.id);
      const emptyCollection = this.seedFactory.createEmptyCollection();
      await this.writeJsonAtomically(geoPath, emptyCollection);
      return emptyCollection;
    });
  }

  public async setAllWorkspacePlacesStatus(
    workspaceId: string,
    status: PlaceStatus,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureWorkspacesInsideLock();
      const workspace = manifest.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) {
        throw new WorkspaceNotFoundError(workspaceId);
      }

      const geoPath = this.resolveWorkspaceGeoJsonPath(workspace.id);
      const collection = await this.readCollectionFile(geoPath);
      const now = new Date().toISOString();
      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: collection.features.map((feature) => ({
          ...feature,
          properties: {
            ...feature.properties,
            status,
            updatedAt: now,
          },
        })),
      });

      await this.writeJsonAtomically(geoPath, nextCollection);
      return nextCollection;
    });
  }

  // ---- Backward-compatible single-file / default workspace methods ----

  public async ensureInitialized(): Promise<PlacesFeatureCollection> {
    if (this.singleFileModePath) {
      return this.enqueue(async () => {
        if (!(await this.fileExists(this.singleFileModePath!))) {
          const seeded = this.seedFactory.createSeedCollection();
          await this.writeJsonAtomically(this.singleFileModePath!, seeded);
          return seeded;
        }
        return this.readCollectionFile(this.singleFileModePath!);
      });
    }

    const manifest = await this.ensureWorkspacesInitialized();
    return this.readWorkspacePlaces(manifest.defaultWorkspaceId);
  }

  public async readCollection(): Promise<PlacesFeatureCollection> {
    return this.ensureInitialized();
  }

  public async createPlace(input: CreatePlaceInput): Promise<PlaceFeature> {
    if (this.singleFileModePath) {
      const validatedInput = this.validator.validateCreateInput(input);
      return this.enqueue(async () => {
        const collection = (await this.fileExists(this.singleFileModePath!))
          ? await this.readCollectionFile(this.singleFileModePath!)
          : this.seedFactory.createSeedCollection();
        const feature = this.buildPlaceFeature(validatedInput);
        const nextCollection = this.validator.validateCollection({
          type: "FeatureCollection",
          features: [...collection.features, feature],
        });
        await this.writeJsonAtomically(this.singleFileModePath!, nextCollection);
        return feature;
      });
    }

    const manifest = await this.ensureWorkspacesInitialized();
    return this.createWorkspacePlace(manifest.defaultWorkspaceId, input);
  }

  public async updatePlace(
    id: string,
    input: UpdatePlaceInput,
  ): Promise<PlaceFeature> {
    if (this.singleFileModePath) {
      const validatedInput = this.validator.validateUpdateInput(input);
      return this.enqueue(async () => {
        const collection = await this.readCollectionFile(this.singleFileModePath!);
        const targetIndex = collection.features.findIndex((f) => f.id === id);
        if (targetIndex === -1) {
          throw new PlaceNotFoundError(id);
        }
        const updatedFeature = this.buildUpdatedFeature(
          collection.features[targetIndex]!,
          validatedInput,
        );
        const nextFeatures = [...collection.features];
        nextFeatures[targetIndex] = updatedFeature;
        const nextCollection = this.validator.validateCollection({
          type: "FeatureCollection",
          features: nextFeatures,
        });
        await this.writeJsonAtomically(this.singleFileModePath!, nextCollection);
        return updatedFeature;
      });
    }

    const manifest = await this.ensureWorkspacesInitialized();
    return this.updateWorkspacePlace(manifest.defaultWorkspaceId, id, input);
  }

  public async deletePlace(id: string): Promise<string> {
    if (this.singleFileModePath) {
      return this.enqueue(async () => {
        const collection = await this.readCollectionFile(this.singleFileModePath!);
        if (!collection.features.some((f) => f.id === id)) {
          throw new PlaceNotFoundError(id);
        }
        const nextCollection = this.validator.validateCollection({
          type: "FeatureCollection",
          features: collection.features.filter((f) => f.id !== id),
        });
        await this.writeJsonAtomically(this.singleFileModePath!, nextCollection);
        return id;
      });
    }

    const manifest = await this.ensureWorkspacesInitialized();
    return this.deleteWorkspacePlace(manifest.defaultWorkspaceId, id);
  }

  // ---- Internal helpers ----

  private async ensureWorkspacesInsideLock(): Promise<WorkspaceManifest> {
    if (await this.fileExists(this.manifestPath)) {
      return this.readManifestFile();
    }

    await mkdir(this.workspacesDir, { recursive: true });
    const now = new Date().toISOString();
    const manifest = this.seedFactory.createDefaultWorkspaceManifest(now);

    // Lossless migration: preserve legacy data/places.geojson into personal_travel workspace
    const personalTravelPath = this.resolveWorkspaceGeoJsonPath(
      PERSONAL_TRAVEL_WORKSPACE_ID,
    );
    if (!(await this.fileExists(personalTravelPath))) {
      if (await this.fileExists(this.legacyPlacesPath)) {
        const legacyCollection = await this.readCollectionFile(
          this.legacyPlacesPath,
        );
        await this.writeJsonAtomically(personalTravelPath, legacyCollection);
      } else {
        const emptyTravel =
          this.seedFactory.createDefaultPersonalTravelCollection();
        await this.writeJsonAtomically(personalTravelPath, emptyTravel);
      }
    }

    // Seed built-in US Data Centers analytics sample workspace
    const usDcPath = this.resolveWorkspaceGeoJsonPath(
      US_DATACENTERS_WORKSPACE_ID,
    );
    if (!(await this.fileExists(usDcPath))) {
      const usDcCollection =
        this.seedFactory.createUsDataCentersCollection(now);
      await this.writeJsonAtomically(usDcPath, usDcCollection);
    }

    await this.writeJsonAtomically(this.manifestPath, manifest);
    return manifest;
  }

  private resolveWorkspaceGeoJsonPath(workspaceId: string): string {
    return path.join(this.workspacesDir, `${workspaceId}.geojson`);
  }

  private resolveWorkspaceTracksPath(workspaceId: string): string {
    return path.join(this.workspacesDir, `${workspaceId}.tracks.geojson`);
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
    const prefix = base.length >= 2 ? base : `ws_${randomUUID().slice(0, 6)}`;
    let candidate = prefix;
    let counter = 2;
    const existingIds = new Set(manifest.workspaces.map((w) => w.id));
    while (existingIds.has(candidate)) {
      candidate = `${prefix}_${counter}`;
      counter += 1;
    }
    return candidate;
  }

  private buildPlaceFeature(
    input: CreatePlaceInput,
    timestamp: string = new Date().toISOString(),
  ): PlaceFeature {
    const id = randomUUID();
    return this.validator.validateFeature({
      type: "Feature",
      id,
      geometry: {
        type: "Point",
        coordinates: input.coordinates,
      },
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

  private buildUpdatedFeature(
    existing: PlaceFeature,
    input: UpdatePlaceInput,
  ): PlaceFeature {
    const now = new Date().toISOString();
    return this.validator.validateFeature({
      type: "Feature",
      id: existing.id,
      geometry: {
        type: "Point",
        coordinates: input.coordinates,
      },
      properties: {
        id: existing.id,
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
        createdAt: existing.properties.createdAt,
        updatedAt: now,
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

  private async fileExists(targetPath: string): Promise<boolean> {
    try {
      await access(targetPath);
      return true;
    } catch {
      return false;
    }
  }

  private async readManifestFile(): Promise<WorkspaceManifest> {
    let rawContent: string;
    try {
      rawContent = await readFile(this.manifestPath, "utf8");
    } catch (error) {
      throw new StoragePersistenceError(
        `Failed to read workspace manifest at "${this.manifestPath}".`,
        error,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent) as unknown;
    } catch (error) {
      throw new StoragePersistenceError(
        `Workspace manifest at "${this.manifestPath}" contains malformed JSON.`,
        error,
      );
    }

    try {
      return this.validator.validateWorkspaceManifest(parsed);
    } catch (error) {
      throw new StoragePersistenceError(
        `Workspace manifest at "${this.manifestPath}" failed schema validation.`,
        error,
      );
    }
  }

  private async readCollectionFile(
    targetPath: string,
  ): Promise<PlacesFeatureCollection> {
    let rawContent: string;
    try {
      rawContent = await readFile(targetPath, "utf8");
    } catch (error) {
      throw new StoragePersistenceError(
        `Failed to read GeoJSON file at "${targetPath}".`,
        error,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent) as unknown;
    } catch (error) {
      throw new StoragePersistenceError(
        `GeoJSON file at "${targetPath}" contains malformed JSON.`,
        error,
      );
    }

    try {
      return this.validator.validateCollection(parsed);
    } catch (error) {
      throw new StoragePersistenceError(
        `GeoJSON file at "${targetPath}" failed schema validation.`,
        error,
      );
    }
  }

  private async writeJsonAtomically(
    targetPath: string,
    payload: unknown,
  ): Promise<void> {
    const directory = path.dirname(targetPath);
    const baseName = path.basename(targetPath);
    const tempFilePath = path.join(
      directory,
      `${baseName}.${process.pid}.${randomUUID()}.tmp`,
    );

    await mkdir(directory, { recursive: true });

    let renamed = false;
    try {
      const serialized = `${JSON.stringify(payload, null, 2)}\n`;
      const handle = await open(tempFilePath, "w", 0o644);
      try {
        await handle.writeFile(serialized, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }

      await rename(tempFilePath, targetPath);
      renamed = true;
    } catch (error) {
      throw new StoragePersistenceError(
        `Atomic persistence failed for "${targetPath}".`,
        error,
      );
    } finally {
      if (!renamed) {
        await unlink(tempFilePath).catch(() => undefined);
      }
    }
  }
}
