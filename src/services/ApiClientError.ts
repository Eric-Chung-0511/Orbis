import type { ValidationIssue } from "../domain/types.ts";

/**
 * Structured client error raised by PlaceApiClient on network or non-2xx HTTP responses.
 */
export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details: readonly ValidationIssue[];

  public constructor(
    message: string,
    status: number,
    code: string,
    details: readonly ValidationIssue[] = [],
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
