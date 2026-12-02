import type { CreatePlaceInput, UpdatePlaceInput } from "../domain/place-schema.ts";
import type { ApiErrorPayload, ValidationIssue } from "../domain/types.ts";
import { ApiClientError } from "./ApiClientError.ts";

export interface PlaceApiClientOptions {
  readonly baseUrl?: string;
  readonly workspacesBaseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Layer 3 Specialized Tool:
 * Encapsulates HTTP transport for workspace-scoped /api/workspaces/:id/places
 * and backward-compatible /api/places REST endpoints.
 * Only PlaceRepositoryManager is permitted to call this tool.
 */
export class PlaceApiClient {
  private readonly baseUrl: string;
  private readonly workspacesBaseUrl: string;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: PlaceApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "/api/places").replace(/\/+$/, "");
    this.workspacesBaseUrl = (
      options.workspacesBaseUrl ?? "/api/workspaces"
    ).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  public async fetchPlaces(workspaceId?: string): Promise<unknown> {
    return this.requestJson(this.resolvePlacesEndpoint(workspaceId), {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  }

  public async createPlace(
    input: CreatePlaceInput,
    workspaceId?: string,
  ): Promise<unknown> {
    return this.requestJson(this.resolvePlacesEndpoint(workspaceId), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(input),
    });
  }

  public async updatePlace(
    id: string,
    input: UpdatePlaceInput,
    workspaceId?: string,
  ): Promise<unknown> {
    return this.requestJson(
      `${this.resolvePlacesEndpoint(workspaceId)}/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(input),
      },
    );
  }

  public async deletePlace(
    id: string,
    workspaceId?: string,
  ): Promise<{ deletedId: string }> {
    const data = await this.requestJson(
      `${this.resolvePlacesEndpoint(workspaceId)}/${encodeURIComponent(id)}`,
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
      "Unexpected response payload from DELETE places endpoint.",
      500,
      "INVALID_RESPONSE",
    );
  }

  private resolvePlacesEndpoint(workspaceId?: string): string {
    if (workspaceId && workspaceId.trim().length > 0) {
      return `${this.workspacesBaseUrl}/${encodeURIComponent(workspaceId)}/places`;
    }
    return this.baseUrl;
  }

  private async requestJson(url: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Unknown network failure";
      throw new ApiClientError(
        `Unable to reach local places API: ${reason}`,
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
            "Local places API returned malformed JSON.",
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
      `Local places API request failed with HTTP status ${status}.`,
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
