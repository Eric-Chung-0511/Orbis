import type { CreatePlaceInput, PlaceStatus } from "../domain/place-schema.ts";
import type { ApiErrorPayload, ValidationIssue } from "../domain/types.ts";
import type {
  CreateWorkspaceInput,
  ImportMergeMode,
} from "../domain/workspace-schema.ts";
import { ApiClientError } from "./ApiClientError.ts";

export interface WorkspaceApiClientOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Layer 3 Specialized Tool:
 * Encapsulates HTTP transport for /api/workspaces manifest, creation, deletion, and batch import.
 * Only WorkspaceDatasetManager is permitted to call this tool.
 */
export class WorkspaceApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: WorkspaceApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "/api/workspaces").replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  public async fetchWorkspaces(): Promise<unknown> {
    return this.requestJson(this.baseUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  }

  public async createWorkspace(input: CreateWorkspaceInput): Promise<unknown> {
    return this.requestJson(this.baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(input),
    });
  }

  public async deleteWorkspace(id: string): Promise<{ deletedId: string }> {
    const data = await this.requestJson(
      `${this.baseUrl}/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { Accept: "application/json" },
      },
    );

    if (
      typeof data === "object" &&
      data !== null &&
      "deletedId" in data &&
      typeof (data as { deletedId: unknown }).deletedId === "string"
    ) {
      return { deletedId: (data as { deletedId: string }).deletedId };
    }

    throw new ApiClientError(
      "Unexpected response payload from DELETE /api/workspaces endpoint.",
      500,
      "INVALID_RESPONSE",
    );
  }

  public async importPlaces(
    workspaceId: string,
    places: readonly CreatePlaceInput[],
    mode: ImportMergeMode = "append",
  ): Promise<unknown> {
    return this.requestJson(
      `${this.baseUrl}/${encodeURIComponent(workspaceId)}/import`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ mode, places }),
      },
    );
  }

  public async clearWorkspacePlaces(workspaceId: string): Promise<unknown> {
    return this.requestJson(
      `${this.baseUrl}/${encodeURIComponent(workspaceId)}/places`,
      {
        method: "DELETE",
        headers: { Accept: "application/json" },
      },
    );
  }

  public async setAllWorkspacePlacesStatus(
    workspaceId: string,
    status: PlaceStatus,
  ): Promise<unknown> {
    return this.requestJson(
      `${this.baseUrl}/${encodeURIComponent(workspaceId)}/places/status`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ status }),
      },
    );
  }

  private async requestJson(url: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Unknown network failure";
      throw new ApiClientError(
        `Unable to reach local workspaces API: ${reason}`,
        0,
        "NETWORK_ERROR",
      );
    }

    let parsedBody: unknown = null;
    const rawText = await response.text();
    if (rawText.length > 0) {
      try {
        parsedBody = JSON.parse(rawText) as unknown;
      } catch {
        if (response.ok) {
          throw new ApiClientError(
            "Local workspaces API returned malformed JSON.",
            response.status,
            "INVALID_JSON_RESPONSE",
          );
        }
      }
    }

    if (!response.ok) {
      throw this.createErrorFromResponse(response.status, parsedBody);
    }

    return parsedBody;
  }

  private createErrorFromResponse(
    status: number,
    body: unknown,
  ): ApiClientError {
    if (this.isApiErrorPayload(body)) {
      const details = Array.isArray(body.error.details)
        ? body.error.details.filter(this.isValidationIssue)
        : [];
      return new ApiClientError(
        body.error.message,
        status,
        body.error.code,
        details,
      );
    }

    return new ApiClientError(
      `Local workspaces API request failed with HTTP status ${status}.`,
      status,
      "HTTP_ERROR",
    );
  }

  private isApiErrorPayload(value: unknown): value is ApiErrorPayload {
    if (typeof value !== "object" || value === null || !("error" in value)) {
      return false;
    }
    const candidate = (value as { error: unknown }).error;
    return (
      typeof candidate === "object" &&
      candidate !== null &&
      "code" in candidate &&
      "message" in candidate &&
      typeof (candidate as { code: unknown }).code === "string" &&
      typeof (candidate as { message: unknown }).message === "string"
    );
  }

  private isValidationIssue(value: unknown): value is ValidationIssue {
    return (
      typeof value === "object" &&
      value !== null &&
      "path" in value &&
      "message" in value &&
      typeof (value as { path: unknown }).path === "string" &&
      typeof (value as { message: unknown }).message === "string"
    );
  }
}
