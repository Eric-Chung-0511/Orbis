import {
  BilingualTextSchema,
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
  type BilingualText,
  type CameraBookmark,
  type CreateCameraBookmarkInput,
  type CreateLiveWebcamInput,
  type CreatePlaceInput,
  type CreateWorldClockInput,
  type CreateWorkspaceInput,
  type FullWorkspaceBackupBundle,
  type ImportMergeMode,
  type LiveWebcamItem,
  type PlaceFeature,
  type PlacesFeatureCollection,
  type PlaceStatus,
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

export interface IndexedDbKeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

export interface IndexedDbStorageAdapterOptions {
  readonly dbName?: string;
  readonly storeName?: string;
  readonly store?: IndexedDbKeyValueStore;
  readonly validator?: GeoJsonValidator;
  readonly seedFactory?: SeedDataFactory;
}

const DEFAULT_DB_NAME = "orbis_pwa_storage_v1";
const DEFAULT_STORE_NAME = "kv";

const KEY_MANIFEST = "manifest";
const KEY_BOOKMARKS = "bookmarks";
const KEY_WORLD_CLOCKS = "world_clocks";
const KEY_WEBCAMS = "webcams";
const PREFIX_PLACES = "places:";
const PREFIX_TRACKS = "tracks:";
const PREFIX_MEDIA = "media:";
const PREFIX_CACHE = "cache:";

/**
 * Zero-dependency wrapper over the standard browser IndexedDB API.
 */
class BrowserIndexedDbStore implements IndexedDbKeyValueStore {
  private readonly dbName: string;
  private readonly storeName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;

  public constructor(dbName: string, storeName: string) {
    this.dbName = dbName;
    this.storeName = storeName;
  }

  public async get<T>(key: string): Promise<T | undefined> {
    const db = await this.openDb();
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readonly");
      const req = tx.objectStore(this.storeName).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () =>
        reject(req.error ?? new Error(`IndexedDB get("${key}") failed.`));
    });
  }

  public async set<T>(key: string, value: T): Promise<void> {
    const db = await this.openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error(`IndexedDB set("${key}") failed.`));
      tx.onabort = () =>
        reject(tx.error ?? new Error(`IndexedDB set("${key}") aborted.`));
    });
  }

  public async delete(key: string): Promise<void> {
    const db = await this.openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error(`IndexedDB delete("${key}") failed.`));
    });
  }

  public async keys(): Promise<string[]> {
    const db = await this.openDb();
    return new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readonly");
      const req = tx.objectStore(this.storeName).getAllKeys();
      req.onsuccess = () =>
        resolve((req.result ?? []).map((item) => String(item)));
      req.onerror = () =>
        reject(req.error ?? new Error("IndexedDB getAllKeys() failed."));
    });
  }

  public async clear(): Promise<void> {
    const db = await this.openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error("IndexedDB clear() failed."));
    });
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }
    if (typeof indexedDB === "undefined") {
      return Promise.reject(
        new Error("Browser IndexedDB API is unavailable in this runtime."),
      );
    }

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.dbName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error("Unable to open IndexedDB database."));
    });

    return this.dbPromise;
  }
}

function generateId(prefix: string): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeWorkspaceId(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
    .slice(0, 48);
  if (/^[a-z0-9][a-z0-9_-]{1,63}$/.test(slug)) {
    return slug;
  }
  return `ws_${Date.now().toString(36)}`;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Layer 3 Storage Adapter (Installable Personal PWA Mode):
 * Zero-dependency browser IndexedDB persistence layer implementing
 * `IStorageAdapter` for full read-write usage on iPhone Safari / PWA without
 * requiring a running Mac server. All personal data stays 100% on-device.
 */
export class IndexedDbStorageAdapter implements IStorageAdapter {
  public readonly adapterName: StorageAdapterName = "indexeddb";
  public readonly isReadOnly = false;

  private readonly store: IndexedDbKeyValueStore;
  private readonly validator: GeoJsonValidator;
  private readonly seedFactory: SeedDataFactory;
  private writeQueue: Promise<void> = Promise.resolve();

  public constructor(options: IndexedDbStorageAdapterOptions = {}) {
    this.validator = options.validator ?? new GeoJsonValidator();
    this.seedFactory =
      options.seedFactory ?? new SeedDataFactory(this.validator);
    this.store =
      options.store ??
      new BrowserIndexedDbStore(
        options.dbName ?? DEFAULT_DB_NAME,
        options.storeName ?? DEFAULT_STORE_NAME,
      );
  }

  public async loadWorkspaceManifest(): Promise<WorkspaceManifest> {
    return this.enqueue(() => this.ensureInitializedInsideLock());
  }

  public async createWorkspace(
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const validated = this.validator.validateCreateWorkspaceInput(input);
      const baseId = validated.id
        ? validated.id
        : sanitizeWorkspaceId(validated.name.en || validated.name["zh-TW"]);

      let uniqueId = baseId;
      let suffix = 2;
      while (manifest.workspaces.some((w) => w.id === uniqueId)) {
        uniqueId = `${baseId.slice(0, 56)}_${suffix}`;
        suffix += 1;
      }

      const now = new Date().toISOString();
      const colorScheme =
        validated.themeType === "analytics"
          ? DEFAULT_ANALYTICS_COLOR_SCHEME
          : DEFAULT_TRAVEL_COLOR_SCHEME;

      const created: WorkspaceMetadata =
        this.validator.validateWorkspaceMetadata({
          id: uniqueId,
          name: validated.name,
          description: validated.description ?? {
            "zh-TW": "個人自訂地圖工作區",
            en: "Custom personal map workspace",
          },
          themeType: validated.themeType,
          defaultVisualMode: validated.defaultVisualMode ?? "both",
          colorScheme: validated.colorScheme ?? colorScheme,
          filePath: `data/workspaces/${uniqueId}.geojson`,
          metricFields: validated.metricFields ?? [],
          dimensionFields: validated.dimensionFields ?? [
            "countryCode",
            "category",
            "status",
          ],
          isShareable: validated.isShareable ?? false,
          createdAt: now,
          updatedAt: now,
        });

      const nextManifest = this.validator.validateWorkspaceManifest({
        ...manifest,
        workspaces: [...manifest.workspaces, created],
      });

      await this.store.set(
        `${PREFIX_PLACES}${created.id}`,
        this.seedFactory.createEmptyCollection(),
      );
      await this.store.set(
        `${PREFIX_TRACKS}${created.id}`,
        EMPTY_TRACK_COLLECTION,
      );
      await this.store.set(KEY_MANIFEST, nextManifest);
      return created;
    });
  }

  public async renameWorkspace(
    workspaceId: string,
    name: BilingualText,
  ): Promise<WorkspaceMetadata> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const validatedName = BilingualTextSchema.parse(name);
      const index = manifest.workspaces.findIndex((w) => w.id === workspaceId);
      if (index === -1) {
        throw new Error(`Workspace "${workspaceId}" was not found.`);
      }

      const existing = manifest.workspaces[index]!;
      const updated = this.validator.validateWorkspaceMetadata({
        ...existing,
        name: validatedName,
        updatedAt: new Date().toISOString(),
      });

      const nextWorkspaces = [...manifest.workspaces];
      nextWorkspaces[index] = updated;
      const nextManifest = this.validator.validateWorkspaceManifest({
        ...manifest,
        workspaces: nextWorkspaces,
      });

      await this.store.set(KEY_MANIFEST, nextManifest);
      return updated;
    });
  }

  public async deleteWorkspace(workspaceId: string): Promise<string> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      if (manifest.workspaces.length <= 1) {
        throw new Error("Cannot delete the last remaining workspace.");
      }
      if (!manifest.workspaces.some((w) => w.id === workspaceId)) {
        throw new Error(`Workspace "${workspaceId}" was not found.`);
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

      await this.store.set(KEY_MANIFEST, nextManifest);
      await this.store.delete(`${PREFIX_PLACES}${workspaceId}`);
      await this.store.delete(`${PREFIX_TRACKS}${workspaceId}`);
      return workspaceId;
    });
  }

  public async loadWorkspacePlaces(
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      return this.readPlacesInsideLock(targetId);
    });
  }

  public async createPlace(
    input: CreatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      const validated = this.validator.validateCreateInput(input);
      const collection = await this.readPlacesInsideLock(targetId);

      const now = new Date().toISOString();
      const id = generateId("place");
      const feature = this.validator.validateFeature({
        type: "Feature",
        id,
        geometry: {
          type: "Point",
          coordinates: validated.coordinates,
        },
        properties: {
          id,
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
          attributes: validated.attributes,
          metrics: validated.metrics,
          createdAt: now,
          updatedAt: now,
        },
      });

      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: [...collection.features, feature],
      });
      await this.store.set(`${PREFIX_PLACES}${targetId}`, nextCollection);
      return feature;
    });
  }

  public async updatePlace(
    id: string,
    input: UpdatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      const validated = this.validator.validateUpdateInput(input);
      const collection = await this.readPlacesInsideLock(targetId);

      const index = collection.features.findIndex((f) => f.id === id);
      if (index === -1) {
        throw new Error(`Place "${id}" was not found in workspace "${targetId}".`);
      }

      const existing = collection.features[index]!;
      const updated = this.validator.validateFeature({
        type: "Feature",
        id: existing.id,
        geometry: {
          type: "Point",
          coordinates: validated.coordinates,
        },
        properties: {
          id: existing.properties.id,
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
          attributes: validated.attributes,
          metrics: validated.metrics,
          createdAt: existing.properties.createdAt,
          updatedAt: new Date().toISOString(),
        },
      });

      const nextFeatures = [...collection.features];
      nextFeatures[index] = updated;
      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: nextFeatures,
      });
      await this.store.set(`${PREFIX_PLACES}${targetId}`, nextCollection);
      return updated;
    });
  }

  public async deletePlace(id: string, workspaceId?: string): Promise<string> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      const collection = await this.readPlacesInsideLock(targetId);

      if (!collection.features.some((f) => f.id === id)) {
        throw new Error(`Place "${id}" was not found in workspace "${targetId}".`);
      }

      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: collection.features.filter((f) => f.id !== id),
      });
      await this.store.set(`${PREFIX_PLACES}${targetId}`, nextCollection);
      return id;
    });
  }

  public async importPlaces(
    workspaceId: string,
    places: readonly CreatePlaceInput[],
    mode: ImportMergeMode,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      const existing =
        mode === "replace"
          ? this.seedFactory.createEmptyCollection()
          : await this.readPlacesInsideLock(targetId);

      const now = new Date().toISOString();
      const importedFeatures: PlaceFeature[] = places.map((raw) => {
        const validated = this.validator.validateCreateInput(raw);
        const id = generateId("place");
        return this.validator.validateFeature({
          type: "Feature",
          id,
          geometry: {
            type: "Point",
            coordinates: validated.coordinates,
          },
          properties: {
            id,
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
            attributes: validated.attributes,
            metrics: validated.metrics,
            createdAt: now,
            updatedAt: now,
          },
        });
      });

      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: [...existing.features, ...importedFeatures],
      });
      await this.store.set(`${PREFIX_PLACES}${targetId}`, nextCollection);
      return nextCollection;
    });
  }

  public async clearWorkspacePlaces(
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      const empty = this.seedFactory.createEmptyCollection();
      await this.store.set(`${PREFIX_PLACES}${targetId}`, empty);
      return empty;
    });
  }

  public async setAllWorkspacePlacesStatus(
    status: PlaceStatus,
    workspaceId?: string,
  ): Promise<PlacesFeatureCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      const collection = await this.readPlacesInsideLock(targetId);
      const now = new Date().toISOString();
      const nextCollection = this.validator.validateCollection({
        type: "FeatureCollection",
        features: collection.features.map((feat) => ({
          ...feat,
          properties: {
            ...feat.properties,
            status,
            updatedAt: now,
          },
        })),
      });
      await this.store.set(`${PREFIX_PLACES}${targetId}`, nextCollection);
      return nextCollection;
    });
  }

  public async loadWorkspaceTracks(
    workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      const stored = await this.store.get<unknown>(`${PREFIX_TRACKS}${targetId}`);
      if (!stored) {
        return EMPTY_TRACK_COLLECTION;
      }
      return WorkspaceTrackCollectionSchema.parse(stored);
    });
  }

  public async importWorkspaceTracks(
    workspaceId: string,
    tracks: readonly WorkspaceTrackFeature[],
    mode: ImportMergeMode,
  ): Promise<WorkspaceTrackCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      const existingRaw =
        mode === "replace"
          ? EMPTY_TRACK_COLLECTION
          : await this.store.get<unknown>(`${PREFIX_TRACKS}${targetId}`);
      const existing = existingRaw
        ? WorkspaceTrackCollectionSchema.parse(existingRaw)
        : EMPTY_TRACK_COLLECTION;

      const validatedIncoming = tracks.map((t) =>
        WorkspaceTrackFeatureSchema.parse(t),
      );
      const next = WorkspaceTrackCollectionSchema.parse({
        type: "FeatureCollection",
        features: [...existing.features, ...validatedIncoming],
      });
      await this.store.set(`${PREFIX_TRACKS}${targetId}`, next);
      return next;
    });
  }

  public async clearWorkspaceTracks(
    workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    return this.enqueue(async () => {
      const manifest = await this.ensureInitializedInsideLock();
      const targetId = this.resolveWorkspaceId(manifest, workspaceId);
      await this.store.set(`${PREFIX_TRACKS}${targetId}`, EMPTY_TRACK_COLLECTION);
      return EMPTY_TRACK_COLLECTION;
    });
  }

  public async loadBookmarks(): Promise<readonly CameraBookmark[]> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const stored = await this.store.get<unknown>(KEY_BOOKMARKS);
      if (!stored) {
        return [];
      }
      return BookmarksFileSchema.parse(stored).bookmarks;
    });
  }

  public async createBookmark(
    input: CreateCameraBookmarkInput,
  ): Promise<CameraBookmark> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const validated = CreateCameraBookmarkInputSchema.parse(input);
      const current = await this.readBookmarksInsideLock();
      const created = CameraBookmarkSchema.parse({
        id: generateId("bm"),
        ...validated,
        createdAt: new Date().toISOString(),
      });
      await this.store.set(KEY_BOOKMARKS, {
        version: 1,
        bookmarks: [...current, created],
      });
      return created;
    });
  }

  public async renameBookmark(
    id: string,
    name: string,
  ): Promise<CameraBookmark> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const { name: cleanName } = RenameCameraBookmarkInputSchema.parse({ name });
      const current = await this.readBookmarksInsideLock();
      const idx = current.findIndex((item) => item.id === id);
      if (idx === -1) {
        throw new Error(`Bookmark "${id}" was not found.`);
      }
      const updated = CameraBookmarkSchema.parse({
        ...current[idx]!,
        name: cleanName,
      });
      const next = [...current];
      next[idx] = updated;
      await this.store.set(KEY_BOOKMARKS, { version: 1, bookmarks: next });
      return updated;
    });
  }

  public async deleteBookmark(id: string): Promise<string> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const current = await this.readBookmarksInsideLock();
      await this.store.set(KEY_BOOKMARKS, {
        version: 1,
        bookmarks: current.filter((item) => item.id !== id),
      });
      return id;
    });
  }

  public async loadWorldClocks(): Promise<readonly WorldClockItem[]> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      return this.readWorldClocksInsideLock();
    });
  }

  public async createWorldClock(
    input: CreateWorldClockInput,
  ): Promise<WorldClockItem> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const validated = CreateWorldClockInputSchema.parse(input);
      const current = await this.readWorldClocksInsideLock();
      const created = WorldClockItemSchema.parse({
        id: generateId("clock"),
        ...validated,
        createdAt: new Date().toISOString(),
      });
      await this.store.set(KEY_WORLD_CLOCKS, {
        version: 1,
        clocks: [...current, created],
      });
      return created;
    });
  }

  public async deleteWorldClock(id: string): Promise<string> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const current = await this.readWorldClocksInsideLock();
      await this.store.set(KEY_WORLD_CLOCKS, {
        version: 1,
        clocks: current.filter((item) => item.id !== id),
      });
      return id;
    });
  }

  public async loadWebcams(): Promise<readonly LiveWebcamItem[]> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      return this.readWebcamsInsideLock();
    });
  }

  public async createWebcam(
    input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const validated = CreateLiveWebcamInputSchema.parse(input);
      const current = await this.readWebcamsInsideLock();
      const created = LiveWebcamItemSchema.parse({
        id: generateId("cam"),
        ...validated,
        isCustom: true,
      });
      await this.store.set(KEY_WEBCAMS, {
        version: 1,
        webcams: [...current, created],
      });
      return created;
    });
  }

  public async updateWebcam(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const validated = UpdateLiveWebcamInputSchema.parse(patch);
      const current = await this.readWebcamsInsideLock();
      const idx = current.findIndex((cam) => cam.id === id);
      if (idx === -1) {
        throw new Error(`Webcam "${id}" was not found.`);
      }
      const updated = LiveWebcamItemSchema.parse({
        ...current[idx]!,
        ...validated,
      });
      const next = [...current];
      next[idx] = updated;
      await this.store.set(KEY_WEBCAMS, { version: 1, webcams: next });
      return updated;
    });
  }

  public async deleteWebcam(id: string): Promise<string> {
    return this.enqueue(async () => {
      await this.ensureInitializedInsideLock();
      const current = await this.readWebcamsInsideLock();
      await this.store.set(KEY_WEBCAMS, {
        version: 1,
        webcams: current.filter((cam) => cam.id !== id),
      });
      return id;
    });
  }

  public async saveMediaThumbnail(
    fileName: string,
    jpegBytes: Uint8Array,
  ): Promise<string> {
    return this.enqueue(async () => {
      const cleanName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
      const mediaRef = `media/${cleanName}`;
      const dataUrl = `data:image/jpeg;base64,${uint8ArrayToBase64(jpegBytes)}`;
      await this.store.set(`${PREFIX_MEDIA}${mediaRef}`, dataUrl);
      return mediaRef;
    });
  }

  public async resolveMediaPreviewUrl(mediaRef: string): Promise<string | null> {
    if (mediaRef.startsWith("data:") || mediaRef.startsWith("https://")) {
      return mediaRef;
    }
    const stored = await this.store.get<string>(`${PREFIX_MEDIA}${mediaRef}`);
    return typeof stored === "string" ? stored : null;
  }

  public async readCacheJson<T = unknown>(
    cacheFileName: string,
  ): Promise<T | null> {
    const stored = await this.store.get<T>(`${PREFIX_CACHE}${cacheFileName}`);
    return stored === undefined ? null : stored;
  }

  public async writeCacheJson(
    cacheFileName: string,
    payload: unknown,
  ): Promise<void> {
    await this.enqueue(async () => {
      await this.store.set(`${PREFIX_CACHE}${cacheFileName}`, payload);
    });
  }

  public async restoreFullBackup(
    bundle: FullWorkspaceBackupBundle,
  ): Promise<void> {
    await this.enqueue(async () => {
      const validatedManifest = this.validator.validateWorkspaceManifest(
        bundle.manifest,
      );

      // Clear stale workspace entries before writing validated archive
      const allKeys = await this.store.keys();
      for (const key of allKeys) {
        if (key.startsWith(PREFIX_PLACES) || key.startsWith(PREFIX_TRACKS)) {
          await this.store.delete(key);
        }
      }

      for (const ws of validatedManifest.workspaces) {
        const rawPlaces =
          bundle.placesByWorkspace[ws.id] ??
          this.seedFactory.createEmptyCollection();
        const validatedPlaces = this.validator.validateCollection(rawPlaces);
        await this.store.set(`${PREFIX_PLACES}${ws.id}`, validatedPlaces);

        const rawTracks =
          bundle.tracksByWorkspace[ws.id] ?? EMPTY_TRACK_COLLECTION;
        const validatedTracks = WorkspaceTrackCollectionSchema.parse(rawTracks);
        await this.store.set(`${PREFIX_TRACKS}${ws.id}`, validatedTracks);
      }

      const validatedBookmarks = bundle.bookmarks.map((bm) =>
        CameraBookmarkSchema.parse(bm),
      );
      const validatedClocks = bundle.worldClocks.map((clock) =>
        WorldClockItemSchema.parse(clock),
      );
      const validatedWebcams = bundle.webcams.map((cam) =>
        LiveWebcamItemSchema.parse(cam),
      );

      await this.store.set(KEY_BOOKMARKS, {
        version: 1,
        bookmarks: validatedBookmarks,
      });
      await this.store.set(KEY_WORLD_CLOCKS, {
        version: 1,
        clocks:
          validatedClocks.length > 0 ? validatedClocks : DEFAULT_WORLD_CLOCKS,
      });
      await this.store.set(KEY_WEBCAMS, {
        version: 1,
        webcams:
          validatedWebcams.length > 0 ? validatedWebcams : DEFAULT_LIVE_WEBCAMS,
      });
      await this.store.set(KEY_MANIFEST, validatedManifest);
    });
  }

  public async getDataDirectoryPath(): Promise<string | null> {
    return "Browser IndexedDB (On-Device)";
  }

  private async ensureInitializedInsideLock(): Promise<WorkspaceManifest> {
    const existing = await this.store.get<unknown>(KEY_MANIFEST);
    if (existing) {
      return this.validator.validateWorkspaceManifest(existing);
    }

    const now = new Date().toISOString();
    const defaultManifest = this.seedFactory.createDefaultWorkspaceManifest(now);

    // Customize default personal workspace name for PWA mobile pocket-list usage
    const pwaWorkspaces = defaultManifest.workspaces.map((ws) =>
      ws.id === PERSONAL_TRAVEL_WORKSPACE_ID
        ? {
            ...ws,
            name: {
              "zh-TW": "我的口袋名單",
              en: "My Places",
            },
            description: {
              "zh-TW": "隨身記錄美食、咖啡廳、景點與想去清單（100% 儲存在本機瀏覽器）。",
              en: "Personal restaurants, cafes, landmarks, and wishlist stored 100% on-device.",
            },
          }
        : ws,
    );

    const pwaManifest = this.validator.validateWorkspaceManifest({
      ...defaultManifest,
      defaultWorkspaceId: PERSONAL_TRAVEL_WORKSPACE_ID,
      workspaces: pwaWorkspaces,
    });

    await this.store.set(
      `${PREFIX_PLACES}${PERSONAL_TRAVEL_WORKSPACE_ID}`,
      this.seedFactory.createEmptyCollection(),
    );
    await this.store.set(
      `${PREFIX_TRACKS}${PERSONAL_TRAVEL_WORKSPACE_ID}`,
      EMPTY_TRACK_COLLECTION,
    );
    await this.store.set(
      `${PREFIX_PLACES}${US_DATACENTERS_WORKSPACE_ID}`,
      this.seedFactory.createUsDataCentersCollection(now),
    );
    await this.store.set(
      `${PREFIX_TRACKS}${US_DATACENTERS_WORKSPACE_ID}`,
      EMPTY_TRACK_COLLECTION,
    );
    await this.store.set(KEY_BOOKMARKS, { version: 1, bookmarks: [] });
    await this.store.set(KEY_WORLD_CLOCKS, {
      version: 1,
      clocks: DEFAULT_WORLD_CLOCKS,
    });
    await this.store.set(KEY_WEBCAMS, {
      version: 1,
      webcams: DEFAULT_LIVE_WEBCAMS,
    });
    await this.store.set(KEY_MANIFEST, pwaManifest);

    return pwaManifest;
  }

  private resolveWorkspaceId(
    manifest: WorkspaceManifest,
    workspaceId?: string,
  ): string {
    if (!workspaceId) {
      return manifest.defaultWorkspaceId;
    }
    if (!manifest.workspaces.some((w) => w.id === workspaceId)) {
      throw new Error(`Workspace "${workspaceId}" was not found.`);
    }
    return workspaceId;
  }

  private async readPlacesInsideLock(
    workspaceId: string,
  ): Promise<PlacesFeatureCollection> {
    const stored = await this.store.get<unknown>(
      `${PREFIX_PLACES}${workspaceId}`,
    );
    if (!stored) {
      return this.seedFactory.createEmptyCollection();
    }
    return this.validator.validateCollection(stored);
  }

  private async readBookmarksInsideLock(): Promise<readonly CameraBookmark[]> {
    const stored = await this.store.get<unknown>(KEY_BOOKMARKS);
    if (!stored) {
      return [];
    }
    return BookmarksFileSchema.parse(stored).bookmarks;
  }

  private async readWorldClocksInsideLock(): Promise<readonly WorldClockItem[]> {
    const stored = await this.store.get<unknown>(KEY_WORLD_CLOCKS);
    if (!stored) {
      return DEFAULT_WORLD_CLOCKS;
    }
    return WorldClocksFileSchema.parse(stored).clocks;
  }

  private async readWebcamsInsideLock(): Promise<readonly LiveWebcamItem[]> {
    const stored = await this.store.get<unknown>(KEY_WEBCAMS);
    if (!stored) {
      return DEFAULT_LIVE_WEBCAMS;
    }
    return WebcamsFileSchema.parse(stored).webcams;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
