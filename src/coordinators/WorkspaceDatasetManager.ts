import {
  CsvGeoJsonParser,
  DomainValidationError,
  EMPTY_TRACK_COLLECTION,
  GeoJsonValidator,
  ReadOnlyModeError,
  type BilingualText,
  type CreatePlaceInput,
  type CreateWorkspaceInput,
  type ImportColumnMapping,
  type ImportCommitResult,
  type ImportDatasetRequest,
  type ImportPreviewResult,
  type MultiFormatImportCommitRequest,
  type MultiFormatImportCommitResult,
  type MultiFormatImportOptions,
  type MultiFormatImportPreview,
  type PlaceFeature,
  type StorageAdapterName,
  type WorkspaceManifest,
  type WorkspaceMetadata,
  type WorkspaceTrackCollection,
} from "../domain/index.ts";
import {
  ApiClientError,
  GoogleTakeoutParser,
  GpxKmlParser,
  HttpStorageAdapter,
  StorageAdapterFactory,
  WorkspaceApiClient,
  type IStorageAdapter,
} from "../services/index.ts";
import type { NormalizedRepositoryError } from "./PlaceRepositoryManager.ts";

const MAX_OVERLAY_WORKSPACES = 2;
const OVERLAY_PALETTE = ["#a78bfa", "#fb7185"] as const;

function isStorageAdapter(
  value: IStorageAdapter | WorkspaceApiClient | undefined,
): value is IStorageAdapter {
  return Boolean(
    value &&
      typeof value === "object" &&
      "adapterName" in value &&
      "loadWorkspaceManifest" in value,
  );
}

/**
 * Layer 2 Coordinator:
 * Manages workspace manifest loading, active workspace switching, multi-workspace overlay
 * selection (up to 2 auxiliary datasets), workspace creation/deletion, and universal
 * CSV/GeoJSON dataset import via IStorageAdapter, CsvGeoJsonParser, and GeoJsonValidator.
 */
export class WorkspaceDatasetManager {
  private readonly storageAdapter: IStorageAdapter;
  private readonly parser: CsvGeoJsonParser;
  private readonly takeoutParser: GoogleTakeoutParser;
  private readonly gpxKmlParser: GpxKmlParser;
  private readonly validator: GeoJsonValidator;
  private manifest: WorkspaceManifest | null = null;
  private workspaces: WorkspaceMetadata[] = [];
  private activeWorkspaceId = "personal_travel";
  private overlayWorkspaceIds: string[] = [];
  private activeTracks: WorkspaceTrackCollection = EMPTY_TRACK_COLLECTION;

  public constructor(
    adapterOrApiClient?: IStorageAdapter | WorkspaceApiClient,
    parser: CsvGeoJsonParser = new CsvGeoJsonParser(),
    validator: GeoJsonValidator = new GeoJsonValidator(),
    takeoutParser?: GoogleTakeoutParser,
    gpxKmlParser?: GpxKmlParser,
  ) {
    this.validator = validator;
    this.parser = parser;
    this.takeoutParser =
      takeoutParser ?? new GoogleTakeoutParser(validator, parser);
    this.gpxKmlParser = gpxKmlParser ?? new GpxKmlParser(validator);

    if (isStorageAdapter(adapterOrApiClient)) {
      this.storageAdapter = adapterOrApiClient;
    } else if (adapterOrApiClient instanceof WorkspaceApiClient) {
      this.storageAdapter = new HttpStorageAdapter({
        workspaceApiClient: adapterOrApiClient,
        validator,
      });
    } else {
      this.storageAdapter = StorageAdapterFactory.createAdapter();
    }
  }

  public getStorageAdapterName(): StorageAdapterName {
    return this.storageAdapter.adapterName;
  }

  public getManifest(): WorkspaceManifest | null {
    return this.manifest;
  }

  public async loadManifest(): Promise<WorkspaceManifest> {
    const manifest = await this.storageAdapter.loadWorkspaceManifest();
    const validated = this.validator.validateWorkspaceManifest(manifest);
    this.manifest = validated;
    this.workspaces = [...validated.workspaces];

    if (!this.workspaces.some((w) => w.id === this.activeWorkspaceId)) {
      this.activeWorkspaceId = validated.defaultWorkspaceId;
    }

    return validated;
  }

  public getWorkspaces(): readonly WorkspaceMetadata[] {
    return this.workspaces;
  }

  public getActiveWorkspaceId(): string {
    return this.activeWorkspaceId;
  }

  public getActiveWorkspace(): WorkspaceMetadata | null {
    return (
      this.workspaces.find((w) => w.id === this.activeWorkspaceId) ??
      this.workspaces[0] ??
      null
    );
  }

  public setActiveWorkspaceId(workspaceId: string): WorkspaceMetadata {
    const found = this.workspaces.find((w) => w.id === workspaceId);
    if (!found) {
      throw new Error(`Workspace "${workspaceId}" is not loaded in manifest.`);
    }
    this.activeWorkspaceId = found.id;
    this.overlayWorkspaceIds = this.overlayWorkspaceIds.filter(
      (id) => id !== found.id,
    );
    return found;
  }

  public getOverlayWorkspaceIds(): readonly string[] {
    return this.overlayWorkspaceIds;
  }

  public getOverlayColorForIndex(index: number): string {
    return OVERLAY_PALETTE[index % OVERLAY_PALETTE.length]!;
  }

  public toggleOverlayWorkspaceId(workspaceId: string): readonly string[] {
    if (workspaceId === this.activeWorkspaceId) {
      return this.overlayWorkspaceIds;
    }
    if (!this.workspaces.some((w) => w.id === workspaceId)) {
      return this.overlayWorkspaceIds;
    }

    if (this.overlayWorkspaceIds.includes(workspaceId)) {
      this.overlayWorkspaceIds = this.overlayWorkspaceIds.filter(
        (id) => id !== workspaceId,
      );
      return this.overlayWorkspaceIds;
    }

    const next = [...this.overlayWorkspaceIds, workspaceId];
    this.overlayWorkspaceIds =
      next.length > MAX_OVERLAY_WORKSPACES
        ? next.slice(next.length - MAX_OVERLAY_WORKSPACES)
        : next;
    return this.overlayWorkspaceIds;
  }

  public clearOverlayWorkspaceIds(): void {
    this.overlayWorkspaceIds = [];
  }

  public async createWorkspace(
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceMetadata> {
    const validated = this.validator.validateCreateWorkspaceInput(input);
    const created = await this.storageAdapter.createWorkspace(validated);
    const verified = this.validator.validateWorkspaceMetadata(created);
    this.workspaces = [...this.workspaces, verified];
    this.activeWorkspaceId = verified.id;
    if (this.manifest) {
      this.manifest = {
        ...this.manifest,
        workspaces: [...this.workspaces],
      };
    }
    return verified;
  }

  public async renameWorkspace(
    workspaceId: string,
    name: BilingualText,
  ): Promise<WorkspaceMetadata> {
    if (typeof this.storageAdapter.renameWorkspace !== "function") {
      throw new Error(
        `Renaming workspaces is not supported by storage adapter "${this.storageAdapter.adapterName}".`,
      );
    }
    const updated = await this.storageAdapter.renameWorkspace(
      workspaceId,
      name,
    );
    const verified = this.validator.validateWorkspaceMetadata(updated);
    this.workspaces = this.workspaces.map((ws) =>
      ws.id === verified.id ? verified : ws,
    );
    if (this.manifest) {
      this.manifest = {
        ...this.manifest,
        workspaces: [...this.workspaces],
      };
    }
    return verified;
  }

  public async deleteWorkspace(workspaceId: string): Promise<string> {
    const deletedId = await this.storageAdapter.deleteWorkspace(workspaceId);
    this.workspaces = this.workspaces.filter((w) => w.id !== deletedId);
    this.overlayWorkspaceIds = this.overlayWorkspaceIds.filter(
      (id) => id !== deletedId,
    );
    if (this.activeWorkspaceId === deletedId && this.workspaces[0]) {
      this.activeWorkspaceId = this.workspaces[0].id;
    }
    if (this.manifest && this.workspaces[0]) {
      this.manifest = {
        ...this.manifest,
        defaultWorkspaceId:
          this.manifest.defaultWorkspaceId === deletedId
            ? this.workspaces[0].id
            : this.manifest.defaultWorkspaceId,
        workspaces: [...this.workspaces],
      };
    }
    return deletedId;
  }

  public previewImport(
    fileName: string,
    content: string,
    mapping?: ImportColumnMapping,
  ): ImportPreviewResult {
    return this.parser.parseAndValidate(fileName, content, mapping);
  }

  public getActiveTracks(): WorkspaceTrackCollection {
    return this.activeTracks;
  }

  public async loadActiveTracks(
    workspaceId?: string,
  ): Promise<WorkspaceTrackCollection> {
    const targetId = workspaceId ?? this.activeWorkspaceId;
    if (typeof this.storageAdapter.loadWorkspaceTracks !== "function") {
      this.activeTracks = EMPTY_TRACK_COLLECTION;
      return this.activeTracks;
    }
    try {
      this.activeTracks =
        await this.storageAdapter.loadWorkspaceTracks(targetId);
      return this.activeTracks;
    } catch {
      this.activeTracks = EMPTY_TRACK_COLLECTION;
      return this.activeTracks;
    }
  }

  public async clearWorkspaceTracks(
    workspaceId?: string,
    updateActiveCache = true,
  ): Promise<WorkspaceTrackCollection> {
    const targetId = workspaceId ?? this.activeWorkspaceId;
    if (typeof this.storageAdapter.clearWorkspaceTracks === "function") {
      await this.storageAdapter.clearWorkspaceTracks(targetId);
    }
    if (updateActiveCache || targetId === this.activeWorkspaceId) {
      this.activeTracks = EMPTY_TRACK_COLLECTION;
    }
    return EMPTY_TRACK_COLLECTION;
  }

  public previewMultiFormatImport(
    fileName: string,
    content: string,
    options: MultiFormatImportOptions = {},
  ): MultiFormatImportPreview {
    const xmlFormat = this.gpxKmlParser.detectXmlFormat(fileName, content);
    let preview: MultiFormatImportPreview;

    if (xmlFormat) {
      preview = this.gpxKmlParser.parse(fileName, content, xmlFormat);
    } else {
      const lowerName = fileName.trim().toLowerCase();
      const trimmed = content.trim();
      const looksJson =
        lowerName.endsWith(".json") ||
        lowerName.endsWith(".geojson") ||
        trimmed.startsWith("{") ||
        trimmed.startsWith("[");

      if (looksJson) {
        let parsedJson: unknown = null;
        try {
          parsedJson = JSON.parse(trimmed) as unknown;
        } catch {
          parsedJson = null;
        }

        if (parsedJson && this.takeoutParser.isGoogleTakeoutJson(parsedJson)) {
          preview = this.takeoutParser.parseTakeoutGeoJson(fileName, parsedJson);
        } else {
          const base = this.parser.parseAndValidate(
            fileName,
            content,
            options.mapping,
          );
          preview = {
            kind: "geojson",
            fileName,
            headers: base.headers,
            mapping: base.mapping,
            totalRows: base.totalRows,
            previewRows: base.previewRows,
            validPlaces: base.validPlaces,
            pendingGeocodeItems: [],
            tracks: [],
            trackEndpointPlaces: [],
            rowErrors: base.rowErrors,
            detectedMetricFields: base.detectedMetricFields,
            detectedDimensionFields: base.detectedDimensionFields,
            duplicateCount: 0,
          };
        }
      } else {
        const csvTable = this.parser.parseCsvTable(content);
        if (this.takeoutParser.isGoogleTakeoutCsv(csvTable.headers)) {
          preview = this.takeoutParser.parseTakeoutCsv(fileName, content);
        } else {
          const base = this.parser.parseAndValidate(
            fileName,
            content,
            options.mapping,
          );
          preview = {
            kind: "csv",
            fileName,
            headers: base.headers,
            mapping: base.mapping,
            totalRows: base.totalRows,
            previewRows: base.previewRows,
            validPlaces: base.validPlaces,
            pendingGeocodeItems: [],
            tracks: [],
            trackEndpointPlaces: [],
            rowErrors: base.rowErrors,
            detectedMetricFields: base.detectedMetricFields,
            detectedDimensionFields: base.detectedDimensionFields,
            duplicateCount: 0,
          };
        }
      }
    }

    const candidatePlaces: CreatePlaceInput[] = [
      ...preview.validPlaces,
      ...(options.includeTrackEndpointsAsPlaces
        ? preview.trackEndpointPlaces
        : []),
    ];

    if (options.deduplicatePlaces) {
      const deduped = this.takeoutParser.deduplicatePlaces(
        candidatePlaces,
        options.existingPlaces ?? [],
        50,
      );
      return {
        ...preview,
        duplicateCount: deduped.skippedCount,
      };
    }

    return preview;
  }

  public async commitMultiFormatImport(
    request: MultiFormatImportCommitRequest,
    existingPlaces: readonly PlaceFeature[] = [],
  ): Promise<MultiFormatImportCommitResult> {
    const preview = this.previewMultiFormatImport(
      request.fileName,
      request.content,
      {
        mapping: request.mapping,
        includeTrackEndpointsAsPlaces: request.includeTrackEndpointsAsPlaces,
      },
    );

    const combinedPlaces: CreatePlaceInput[] = [
      ...preview.validPlaces,
      ...(request.includeTrackEndpointsAsPlaces
        ? preview.trackEndpointPlaces
        : []),
      ...(request.extraResolvedPlaces ?? []),
    ];

    const dedupeBase =
      request.target === "current_workspace" && request.mergeMode !== "replace"
        ? existingPlaces
        : [];
    const dedupeResult = request.deduplicatePlaces
      ? this.takeoutParser.deduplicatePlaces(combinedPlaces, dedupeBase, 50)
      : { uniquePlaces: combinedPlaces, skippedCount: 0 };

    const placesToWrite = dedupeResult.uniquePlaces;
    const tracksToWrite = preview.tracks;

    if (placesToWrite.length === 0 && tracksToWrite.length === 0) {
      throw new DomainValidationError(
        "No valid places or tracks were found to import.",
        preview.rowErrors.map((err) => ({
          path: `row ${err.rowNumber}`,
          message: err.message,
        })),
      );
    }

    const mergeMode = request.mergeMode ?? "append";

    if (request.target === "new_workspace") {
      const baseTitle =
        request.newWorkspaceName?.["zh-TW"]?.trim() ||
        request.newWorkspaceName?.en?.trim() ||
        request.fileName.replace(/\.(csv|geojson|json|gpx|kml)$/i, "");
      const enTitle = request.newWorkspaceName?.en?.trim() || baseTitle;
      const zhTitle = request.newWorkspaceName?.["zh-TW"]?.trim() || baseTitle;
      const defaultTheme =
        preview.kind === "google_takeout_json" ||
        preview.kind === "google_takeout_csv" ||
        preview.kind === "gpx" ||
        preview.kind === "kml"
          ? "travel"
          : preview.detectedMetricFields.length > 0
            ? "analytics"
            : "custom";
      const themeType = request.newWorkspaceTheme ?? defaultTheme;

      const created = await this.createWorkspace({
        name: { "zh-TW": zhTitle, en: enTitle },
        description: {
          "zh-TW": `由 ${request.fileName} 匯入之空間資料集`,
          en: `Spatial dataset imported from ${request.fileName}`,
        },
        themeType,
        defaultVisualMode: "both",
        metricFields: [...preview.detectedMetricFields],
        dimensionFields: [...preview.detectedDimensionFields],
        isShareable: true,
        initialPlaces: [...placesToWrite],
      });

      if (
        tracksToWrite.length > 0 &&
        typeof this.storageAdapter.importWorkspaceTracks === "function"
      ) {
        this.activeTracks = await this.storageAdapter.importWorkspaceTracks(
          created.id,
          tracksToWrite,
          "replace",
        );
      } else {
        this.activeTracks = EMPTY_TRACK_COLLECTION;
      }

      return {
        workspaceId: created.id,
        importedPlaceCount: placesToWrite.length,
        importedTrackCount: tracksToWrite.length,
        skippedDuplicateCount: dedupeResult.skippedCount,
        skippedErrorCount: preview.rowErrors.length,
      };
    }

    const targetId = this.activeWorkspaceId;
    if (placesToWrite.length > 0) {
      await this.storageAdapter.importPlaces(targetId, placesToWrite, mergeMode);
    }
    if (
      tracksToWrite.length > 0 &&
      typeof this.storageAdapter.importWorkspaceTracks === "function"
    ) {
      this.activeTracks = await this.storageAdapter.importWorkspaceTracks(
        targetId,
        tracksToWrite,
        mergeMode,
      );
    }
    await this.loadManifest();

    return {
      workspaceId: targetId,
      importedPlaceCount: placesToWrite.length,
      importedTrackCount: tracksToWrite.length,
      skippedDuplicateCount: dedupeResult.skippedCount,
      skippedErrorCount: preview.rowErrors.length,
    };
  }

  public async commitImport(
    request: ImportDatasetRequest,
  ): Promise<ImportCommitResult> {
    const preview = this.parser.parseAndValidate(
      request.fileName,
      request.content,
      request.mapping,
    );

    if (preview.validPlaces.length === 0) {
      throw new DomainValidationError(
        "No valid rows were found to import.",
        preview.rowErrors.map((err) => ({
          path: `row ${err.rowNumber}`,
          message: err.message,
        })),
      );
    }

    if (request.target === "new_workspace") {
      const baseTitle =
        request.newWorkspaceName?.["zh-TW"]?.trim() ||
        request.newWorkspaceName?.en?.trim() ||
        request.fileName.replace(/\.(csv|geojson|json)$/i, "");
      const enTitle = request.newWorkspaceName?.en?.trim() || baseTitle;
      const zhTitle = request.newWorkspaceName?.["zh-TW"]?.trim() || baseTitle;
      const themeType =
        request.newWorkspaceTheme ??
        (preview.detectedMetricFields.length > 0 ? "analytics" : "custom");

      const created = await this.createWorkspace({
        name: { "zh-TW": zhTitle, en: enTitle },
        description: {
          "zh-TW": `由 ${request.fileName} 匯入之空間資料集`,
          en: `Spatial dataset imported from ${request.fileName}`,
        },
        themeType,
        defaultVisualMode: "both",
        metricFields: [...preview.detectedMetricFields],
        dimensionFields: [...preview.detectedDimensionFields],
        isShareable: true,
        initialPlaces: [...preview.validPlaces],
      });

      return {
        workspaceId: created.id,
        importedCount: preview.validPlaces.length,
        skippedErrorCount: preview.rowErrors.length,
      };
    }

    const targetId = this.activeWorkspaceId;
    const mergeMode = request.mergeMode ?? "append";
    await this.storageAdapter.importPlaces(
      targetId,
      preview.validPlaces,
      mergeMode,
    );
    await this.loadManifest();

    return {
      workspaceId: targetId,
      importedCount: preview.validPlaces.length,
      skippedErrorCount: preview.rowErrors.length,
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
      message: "An unexpected error occurred while managing workspaces.",
      issues: [],
    };
  }
}
