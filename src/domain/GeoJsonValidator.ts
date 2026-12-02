import type { ZodError, ZodType, ZodTypeDef } from "zod";
import {
  CreatePlaceInputSchema,
  PlaceFeatureSchema,
  PlacesFeatureCollectionSchema,
  UpdatePlaceInputSchema,
  type CreatePlaceInput,
  type PlaceFeature,
  type PlacesFeatureCollection,
  type UpdatePlaceInput,
} from "./place-schema.ts";
import {
  CreateWorkspaceInputSchema,
  ImportPlacesPayloadSchema,
  WorkspaceManifestSchema,
  WorkspaceMetadataSchema,
  type CreateWorkspaceInput,
  type ImportPlacesPayload,
  type WorkspaceManifest,
  type WorkspaceMetadata,
} from "./workspace-schema.ts";
import type { ValidationIssue } from "./types.ts";

/**
 * Structured validation error thrown by GeoJsonValidator when input fails Zod checks.
 */
export class DomainValidationError extends Error {
  public readonly issues: readonly ValidationIssue[];

  public constructor(message: string, issues: readonly ValidationIssue[]) {
    super(message);
    this.name = "DomainValidationError";
    this.issues = issues;
  }
}

/**
 * Layer 3 Specialized Tool:
 * Authoritative OOP wrapper around Zod schemas for validating GeoJSON collections,
 * individual place features, workspace manifests, and write/import DTOs across
 * frontend, server, and CLI sensors.
 */
export class GeoJsonValidator {
  public validateCollection(data: unknown): PlacesFeatureCollection {
    return this.parseWithSchema(
      PlacesFeatureCollectionSchema,
      data,
      "Invalid GeoJSON FeatureCollection payload.",
    );
  }

  public validateFeature(data: unknown): PlaceFeature {
    return this.parseWithSchema(
      PlaceFeatureSchema,
      data,
      "Invalid GeoJSON PlaceFeature payload.",
    );
  }

  public validateCreateInput(data: unknown): CreatePlaceInput {
    return this.parseWithSchema(
      CreatePlaceInputSchema,
      data,
      "Invalid create place payload.",
    );
  }

  public validateUpdateInput(data: unknown): UpdatePlaceInput {
    return this.parseWithSchema(
      UpdatePlaceInputSchema,
      data,
      "Invalid update place payload.",
    );
  }

  public validateWorkspaceManifest(data: unknown): WorkspaceManifest {
    return this.parseWithSchema(
      WorkspaceManifestSchema,
      data,
      "Invalid workspace manifest payload.",
    );
  }

  public validateWorkspaceMetadata(data: unknown): WorkspaceMetadata {
    return this.parseWithSchema(
      WorkspaceMetadataSchema,
      data,
      "Invalid workspace metadata payload.",
    );
  }

  public validateCreateWorkspaceInput(data: unknown): CreateWorkspaceInput {
    return this.parseWithSchema(
      CreateWorkspaceInputSchema,
      data,
      "Invalid create workspace payload.",
    );
  }

  public validateImportPayload(data: unknown): ImportPlacesPayload {
    return this.parseWithSchema(
      ImportPlacesPayloadSchema,
      data,
      "Invalid batch import places payload.",
    );
  }

  public formatZodError(error: ZodError): ValidationIssue[] {
    return error.issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.join(".") : "root",
      message: issue.message,
    }));
  }

  private parseWithSchema<T>(
    schema: ZodType<T, ZodTypeDef, unknown>,
    data: unknown,
    errorMessage: string,
  ): T {
    const result = schema.safeParse(data);
    if (!result.success) {
      throw new DomainValidationError(
        errorMessage,
        this.formatZodError(result.error),
      );
    }
    return result.data;
  }
}
