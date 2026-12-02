import {
  DomainValidationError,
  GeoJsonValidator,
  ReadOnlyModeError,
  type CreatePlaceInput,
  type PlaceFeature,
  type PlacesFeatureCollection,
  type PlaceStatus,
  type UpdatePlaceInput,
  type ValidationIssue,
} from "../domain/index.ts";
import {
  ApiClientError,
  HttpStorageAdapter,
  PlaceApiClient,
  StorageAdapterFactory,
  type IStorageAdapter,
} from "../services/index.ts";

export interface NormalizedRepositoryError {
  readonly message: string;
  readonly issues: readonly ValidationIssue[];
}

function isStorageAdapter(
  value: IStorageAdapter | PlaceApiClient | undefined,
): value is IStorageAdapter {
  return Boolean(
    value &&
      typeof value === "object" &&
      "adapterName" in value &&
      "loadWorkspacePlaces" in value,
  );
}

/**
 * Layer 2 Coordinator:
 * Manages canonical in-memory place state for the active workspace, pre-flight & response
 * validation via GeoJsonValidator, and CRUD synchronization via IStorageAdapter.
 */
export class PlaceRepositoryManager {
  private readonly storageAdapter: IStorageAdapter;
  private readonly validator: GeoJsonValidator;
  private places: PlaceFeature[] = [];

  public constructor(
    adapterOrApiClient?: IStorageAdapter | PlaceApiClient,
    validator: GeoJsonValidator = new GeoJsonValidator(),
  ) {
    this.validator = validator;
    if (isStorageAdapter(adapterOrApiClient)) {
      this.storageAdapter = adapterOrApiClient;
    } else if (adapterOrApiClient instanceof PlaceApiClient) {
      this.storageAdapter = new HttpStorageAdapter({
        placeApiClient: adapterOrApiClient,
        validator,
      });
    } else {
      this.storageAdapter = StorageAdapterFactory.createAdapter();
    }
  }

  public async loadAll(workspaceId?: string): Promise<PlacesFeatureCollection> {
    const collection =
      await this.storageAdapter.loadWorkspacePlaces(workspaceId);
    const validated = this.validator.validateCollection(collection);
    this.places = [...validated.features];
    return validated;
  }

  /**
   * Fetches places for an auxiliary overlay workspace without replacing primary workspace state.
   */
  public async fetchWorkspacePlacesSnapshot(
    workspaceId: string,
  ): Promise<PlaceFeature[]> {
    const collection =
      await this.storageAdapter.loadWorkspacePlaces(workspaceId);
    const validated = this.validator.validateCollection(collection);
    return [...validated.features];
  }

  public async create(
    input: CreatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature> {
    const validatedInput = this.validator.validateCreateInput(input);
    const created = await this.storageAdapter.createPlace(
      validatedInput,
      workspaceId,
    );
    const verified = this.validator.validateFeature(created);
    this.places = [...this.places, verified];
    return verified;
  }

  public async update(
    id: string,
    input: UpdatePlaceInput,
    workspaceId?: string,
  ): Promise<PlaceFeature> {
    const validatedInput = this.validator.validateUpdateInput(input);
    const updated = await this.storageAdapter.updatePlace(
      id,
      validatedInput,
      workspaceId,
    );
    const verified = this.validator.validateFeature(updated);
    const exists = this.places.some((item) => item.id === verified.id);
    this.places = exists
      ? this.places.map((item) => (item.id === verified.id ? verified : item))
      : [...this.places, verified];
    return verified;
  }

  public async remove(id: string, workspaceId?: string): Promise<string> {
    const deletedId = await this.storageAdapter.deletePlace(id, workspaceId);
    this.places = this.places.filter((item) => item.id !== deletedId);
    return deletedId;
  }

  public async clearAll(
    workspaceId?: string,
    updateActiveState = true,
  ): Promise<PlacesFeatureCollection> {
    const cleared = await this.storageAdapter.clearWorkspacePlaces(workspaceId);
    const validated = this.validator.validateCollection(cleared);
    if (updateActiveState) {
      this.places = [...validated.features];
    }
    return validated;
  }

  public async setAllStatus(
    status: PlaceStatus,
    workspaceId?: string,
    updateActiveState = true,
  ): Promise<PlacesFeatureCollection> {
    const updated = await this.storageAdapter.setAllWorkspacePlacesStatus(
      status,
      workspaceId,
    );
    const validated = this.validator.validateCollection(updated);
    if (updateActiveState) {
      this.places = [...validated.features];
    }
    return validated;
  }

  public getAllPlaces(): readonly PlaceFeature[] {
    return this.places;
  }

  public getById(id: string): PlaceFeature | undefined {
    return this.places.find((item) => item.id === id);
  }

  public getFeatureCollection(): PlacesFeatureCollection {
    return {
      type: "FeatureCollection",
      features: [...this.places],
    };
  }

  public normalizeError(error: unknown): NormalizedRepositoryError {
    if (error instanceof ReadOnlyModeError) {
      return { message: error.message, issues: [] };
    }
    if (error instanceof DomainValidationError) {
      return { message: error.message, issues: error.issues };
    }
    if (error instanceof ApiClientError) {
      return { message: error.message, issues: error.details };
    }
    if (error instanceof Error) {
      return { message: error.message, issues: [] };
    }
    return {
      message: "An unexpected error occurred while syncing places.",
      issues: [],
    };
  }
}
