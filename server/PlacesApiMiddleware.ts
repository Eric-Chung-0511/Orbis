import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CreateCameraBookmarkInputSchema,
  CreateLiveWebcamInputSchema,
  CreateWorldClockInputSchema,
  DomainValidationError,
  GeoJsonValidator,
  ImportMergeModeSchema,
  PlaceStatusSchema,
  RenameCameraBookmarkInputSchema,
  UpdateLiveWebcamInputSchema,
  WorkspaceTrackFeatureSchema,
  OVERPASS_INTERPRETER_EXACT_URL,
  buildOllamaLocalUrl,
  validateGeocodingUrl,
  validateGoogleNewsRssUrl,
  validateOllamaLocalPath,
  validateOsintUrl,
  validateOverpassUrl,
  validateWikipediaSummaryUrl,
  type ApiErrorPayload,
  type ValidationIssue,
} from "../src/domain/index.ts";
import {
  AtomicFileStore,
  PlaceNotFoundError,
  StoragePersistenceError,
  WorkspaceConflictError,
  WorkspaceNotFoundError,
} from "./AtomicFileStore.ts";

const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB limit supporting CSV/GeoJSON batch imports
const PLACES_PREFIX = "/api/places";
const WORKSPACES_PREFIX = "/api/workspaces";
const SNAPSHOT_EXPORT_PATH = "/api/snapshot/export";
const STORAGE_INFO_PATH = "/api/storage/info";
const STORAGE_BACKUP_PATH = "/api/storage/backup";
const NEWS_PROXY_PATH = "/api/news";
const GEOCODE_PROXY_PATH = "/api/geocode";
const WIKI_PROXY_PATH = "/api/wiki";
const OVERPASS_PROXY_PATH = "/api/overpass";
const OSINT_PROXY_PATH = "/api/osint";
const OLLAMA_PROXY_PATH = "/api/ollama";
const MAX_OLLAMA_BODY_BYTES = 16 * 1024 * 1024; // 16 MB for local VLM base64 screenshots
const BOOKMARKS_PREFIX = "/api/bookmarks";
const WORLD_CLOCKS_PREFIX = "/api/world-clocks";
const WEBCAMS_PREFIX = "/api/webcams";
const MEDIA_PREFIX = "/api/media";

class PayloadTooLargeError extends Error {
  public constructor() {
    super("Request payload exceeds the 5 MB limit.");
    this.name = "PayloadTooLargeError";
  }
}

class InvalidJsonBodyError extends Error {
  public constructor() {
    super("Request body must be valid JSON.");
    this.name = "InvalidJsonBodyError";
  }
}

/**
 * Local REST API middleware handling multi-workspace endpoints (/api/workspaces*)
 * as well as backward-compatible /api/places endpoints.
 */
export class PlacesApiMiddleware {
  private readonly store: AtomicFileStore;
  private readonly validator: GeoJsonValidator;

  public constructor(
    store: AtomicFileStore = new AtomicFileStore(),
    validator: GeoJsonValidator = new GeoJsonValidator(),
  ) {
    this.store = store;
    this.validator = validator;
  }

  public async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<boolean> {
    const rawUrl = req.url ?? "";
    const pathname = new URL(rawUrl, "http://localhost").pathname;
    const method = (req.method ?? "GET").toUpperCase();

    if (pathname === SNAPSHOT_EXPORT_PATH) {
      try {
        if (method !== "POST") {
          this.sendError(
            res,
            405,
            "METHOD_NOT_ALLOWED",
            `HTTP method "${method}" is not allowed for "${SNAPSHOT_EXPORT_PATH}".`,
          );
          return true;
        }
        const body = (await this.readJsonBody(req)) as {
          files?: Record<string, string>;
        };
        if (!body || typeof body.files !== "object" || body.files === null) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            'Snapshot export body must contain a "files" map.',
          );
          return true;
        }
        const outputDir = await this.store.writeSnapshotFiles(body.files);
        this.sendJson(res, 200, { outputDir });
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (pathname === STORAGE_INFO_PATH) {
      if (method === "GET") {
        this.sendJson(res, 200, { dataDir: this.store.getDataDir() });
        return true;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${STORAGE_INFO_PATH}".`,
      );
      return true;
    }

    if (pathname === STORAGE_BACKUP_PATH) {
      try {
        if (method !== "POST") {
          this.sendError(
            res,
            405,
            "METHOD_NOT_ALLOWED",
            `HTTP method "${method}" is not allowed for "${STORAGE_BACKUP_PATH}".`,
          );
          return true;
        }
        const backupDir = await this.store.exportFullBackup();
        this.sendJson(res, 200, { backupDir });
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (pathname === NEWS_PROXY_PATH) {
      try {
        await this.handleNewsProxyRoute(req, res, rawUrl, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (pathname === GEOCODE_PROXY_PATH) {
      try {
        await this.handleGeocodeProxyRoute(req, res, rawUrl, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (pathname === WIKI_PROXY_PATH) {
      try {
        await this.handleWikipediaSummaryProxyRoute(req, res, rawUrl, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (pathname === OVERPASS_PROXY_PATH) {
      try {
        await this.handleOverpassProxyRoute(req, res, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (pathname === OSINT_PROXY_PATH) {
      try {
        await this.handleOsintProxyRoute(req, res, rawUrl, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (pathname === OLLAMA_PROXY_PATH) {
      try {
        await this.handleOllamaLocalProxyRoute(req, res, rawUrl, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (
      pathname === BOOKMARKS_PREFIX ||
      pathname.startsWith(`${BOOKMARKS_PREFIX}/`)
    ) {
      try {
        await this.handleBookmarksRoute(req, res, pathname, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (
      pathname === WORLD_CLOCKS_PREFIX ||
      pathname.startsWith(`${WORLD_CLOCKS_PREFIX}/`)
    ) {
      try {
        await this.handleWorldClocksRoute(req, res, pathname, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (
      pathname === WEBCAMS_PREFIX ||
      pathname.startsWith(`${WEBCAMS_PREFIX}/`)
    ) {
      try {
        await this.handleWebcamsRoute(req, res, pathname, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (
      pathname === MEDIA_PREFIX ||
      pathname.startsWith(`${MEDIA_PREFIX}/`)
    ) {
      try {
        await this.handleMediaRoute(req, res, pathname, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (
      pathname === WORKSPACES_PREFIX ||
      pathname.startsWith(`${WORKSPACES_PREFIX}/`)
    ) {
      try {
        await this.handleWorkspacesRoute(req, res, pathname, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    if (
      pathname === PLACES_PREFIX ||
      pathname.startsWith(`${PLACES_PREFIX}/`)
    ) {
      try {
        await this.handleLegacyPlacesRoute(req, res, pathname, method);
      } catch (error) {
        this.handleRouteError(res, error);
      }
      return true;
    }

    return false;
  }

  private async handleNewsProxyRoute(
    _req: IncomingMessage,
    res: ServerResponse,
    rawUrl: string,
    method: string,
  ): Promise<void> {
    if (method !== "GET") {
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${NEWS_PROXY_PATH}".`,
      );
      return;
    }

    const parsedUrl = new URL(rawUrl, "http://localhost");
    const targetUrl = parsedUrl.searchParams.get("url") ?? "";

    let validatedUrl: string;
    try {
      validatedUrl = validateGoogleNewsRssUrl(targetUrl);
    } catch (error) {
      this.sendError(
        res,
        403,
        "FORBIDDEN_URL",
        error instanceof Error
          ? error.message
          : "Requested URL is not permitted by the Google News RSS allowlist.",
      );
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const upstream = await fetch(validatedUrl, {
        method: "GET",
        headers: {
          "User-Agent": "Orbis/1.0 (personal-non-commercial)",
          Accept: "application/rss+xml, application/xml, text/xml",
        },
        signal: controller.signal,
      });

      if (!upstream.ok) {
        this.sendError(
          res,
          502,
          "UPSTREAM_ERROR",
          `Google News RSS upstream responded with HTTP ${upstream.status}.`,
        );
        return;
      }

      const xml = await upstream.text();
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/xml; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=300");
      res.end(xml);
    } catch (error) {
      console.error("[PlacesApiMiddleware] News RSS proxy fetch failed:", error);
      this.sendError(
        res,
        502,
        "UPSTREAM_FETCH_ERROR",
        error instanceof Error
          ? error.message
          : "Failed to fetch Google News RSS upstream.",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async handleGeocodeProxyRoute(
    _req: IncomingMessage,
    res: ServerResponse,
    rawUrl: string,
    method: string,
  ): Promise<void> {
    if (method !== "GET") {
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${GEOCODE_PROXY_PATH}".`,
      );
      return;
    }

    const parsedUrl = new URL(rawUrl, "http://localhost");
    const targetUrl = parsedUrl.searchParams.get("url") ?? "";

    let validatedUrl: string;
    try {
      validatedUrl = validateGeocodingUrl(targetUrl);
    } catch (error) {
      this.sendError(
        res,
        403,
        "FORBIDDEN_URL",
        error instanceof Error
          ? error.message
          : "Requested URL is not permitted by the geocoding allowlist.",
      );
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const upstream = await fetch(validatedUrl, {
        method: "GET",
        headers: {
          "User-Agent": "Orbis/1.0 (personal-non-commercial)",
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      if (!upstream.ok) {
        this.sendError(
          res,
          502,
          "UPSTREAM_ERROR",
          `Geocoding upstream responded with HTTP ${upstream.status}.`,
        );
        return;
      }

      const jsonText = await upstream.text();
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=180");
      res.end(jsonText);
    } catch (error) {
      console.error("[PlacesApiMiddleware] Geocode proxy fetch failed:", error);
      this.sendError(
        res,
        502,
        "UPSTREAM_FETCH_ERROR",
        error instanceof Error
          ? error.message
          : "Failed to fetch geocoding upstream.",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async handleOllamaLocalProxyRoute(
    req: IncomingMessage,
    res: ServerResponse,
    rawUrl: string,
    method: string,
  ): Promise<void> {
    const parsedUrl = new URL(rawUrl, "http://localhost");
    const rawPath = parsedUrl.searchParams.get("path") ?? "";

    let targetUrl: string;
    let validatedPath: ReturnType<typeof validateOllamaLocalPath>;
    try {
      validatedPath = validateOllamaLocalPath(rawPath);
      targetUrl = buildOllamaLocalUrl(validatedPath);
    } catch (error) {
      this.sendError(
        res,
        403,
        "FORBIDDEN_URL",
        error instanceof Error
          ? error.message
          : "Requested Ollama path is not permitted.",
      );
      return;
    }

    if (
      (validatedPath === "/api/tags" && method !== "GET") ||
      (validatedPath !== "/api/tags" && method !== "POST")
    ) {
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for Ollama "${validatedPath}".`,
      );
      return;
    }

    let rawBody: string | undefined;
    if (method === "POST") {
      rawBody = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        req.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_OLLAMA_BODY_BYTES) {
            reject(new PayloadTooLargeError());
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
      });
    }

    const timeoutMs = validatedPath === "/api/chat" ? 180_000 : 5_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const upstream = await fetch(targetUrl, {
        method,
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        ...(method === "POST" && rawBody !== undefined ? { body: rawBody } : {}),
        signal: controller.signal,
      });

      const bodyText = await upstream.text();
      res.statusCode = upstream.status;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(bodyText);
    } catch (error) {
      this.sendError(
        res,
        503,
        "OLLAMA_UNAVAILABLE",
        error instanceof Error
          ? `Unable to reach local Ollama at localhost:11434: ${error.message}`
          : "Unable to reach local Ollama at localhost:11434.",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async handleWikipediaSummaryProxyRoute(
    _req: IncomingMessage,
    res: ServerResponse,
    rawUrl: string,
    method: string,
  ): Promise<void> {
    if (method !== "GET") {
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${WIKI_PROXY_PATH}".`,
      );
      return;
    }

    const parsedUrl = new URL(rawUrl, "http://localhost");
    const targetUrl = parsedUrl.searchParams.get("url") ?? "";

    let validatedUrl: string;
    try {
      validatedUrl = validateWikipediaSummaryUrl(targetUrl);
    } catch (error) {
      this.sendError(
        res,
        403,
        "FORBIDDEN_URL",
        error instanceof Error
          ? error.message
          : "Requested URL is not permitted by the Wikipedia summary allowlist.",
      );
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const upstream = await fetch(validatedUrl, {
        method: "GET",
        headers: {
          "User-Agent": "Orbis/1.0 (personal-non-commercial)",
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      if (upstream.status === 404) {
        res.statusCode = 404;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ found: false }));
        return;
      }

      if (!upstream.ok) {
        this.sendError(
          res,
          502,
          "UPSTREAM_ERROR",
          `Wikipedia upstream responded with HTTP ${upstream.status}.`,
        );
        return;
      }

      const jsonText = await upstream.text();
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=900");
      res.end(jsonText);
    } catch (error) {
      console.error("[PlacesApiMiddleware] Wikipedia summary fetch failed:", error);
      this.sendError(
        res,
        502,
        "UPSTREAM_FETCH_ERROR",
        error instanceof Error
          ? error.message
          : "Failed to fetch Wikipedia summary.",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async handleOverpassProxyRoute(
    req: IncomingMessage,
    res: ServerResponse,
    method: string,
  ): Promise<void> {
    if (method !== "POST") {
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${OVERPASS_PROXY_PATH}".`,
      );
      return;
    }

    const body = (await this.readJsonBody(req)) as {
      readonly url?: string;
      readonly query?: string;
    };
    const rawUrl =
      typeof body?.url === "string" && body.url.trim().length > 0
        ? body.url
        : OVERPASS_INTERPRETER_EXACT_URL;
    const query = typeof body?.query === "string" ? body.query.trim() : "";

    let validatedUrl: string;
    try {
      validatedUrl = validateOverpassUrl(rawUrl);
    } catch (error) {
      this.sendError(
        res,
        403,
        "FORBIDDEN_URL",
        error instanceof Error
          ? error.message
          : "Requested URL is not permitted by the Overpass allowlist.",
      );
      return;
    }

    if (query.length === 0 || query.length > 4000) {
      this.sendError(
        res,
        400,
        "VALIDATION_ERROR",
        "Overpass query must be between 1 and 4000 characters.",
      );
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16_000);
    try {
      const upstream = await fetch(validatedUrl, {
        method: "POST",
        headers: {
          "User-Agent": "Orbis/1.0 (personal-non-commercial)",
          "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
          Accept: "application/json",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });

      if (upstream.status === 429 || upstream.status === 504) {
        this.sendError(
          res,
          upstream.status,
          "UPSTREAM_BUSY",
          `Overpass API is currently busy (HTTP ${upstream.status}).`,
        );
        return;
      }

      if (!upstream.ok) {
        this.sendError(
          res,
          502,
          "UPSTREAM_ERROR",
          `Overpass upstream responded with HTTP ${upstream.status}.`,
        );
        return;
      }

      const jsonText = await upstream.text();
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=300");
      res.end(jsonText);
    } catch (error) {
      console.error("[PlacesApiMiddleware] Overpass proxy fetch failed:", error);
      this.sendError(
        res,
        504,
        "UPSTREAM_TIMEOUT",
        error instanceof Error
          ? error.message
          : "Overpass query timed out or failed.",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async handleOsintProxyRoute(
    _req: IncomingMessage,
    res: ServerResponse,
    rawUrl: string,
    method: string,
  ): Promise<void> {
    if (method !== "GET") {
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${OSINT_PROXY_PATH}".`,
      );
      return;
    }

    const parsedUrl = new URL(rawUrl, "http://localhost");
    const targetUrl = parsedUrl.searchParams.get("url") ?? "";

    let validatedUrl: string;
    try {
      validatedUrl = validateOsintUrl(targetUrl);
    } catch (error) {
      this.sendError(
        res,
        403,
        "FORBIDDEN_URL",
        error instanceof Error
          ? error.message
          : "Requested URL is not permitted by the OSINT allowlist.",
      );
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const upstream = await fetch(validatedUrl, {
        method: "GET",
        headers: {
          "User-Agent": "Orbis/1.0 (personal-non-commercial)",
          Accept: "application/json, application/geo+json",
        },
        signal: controller.signal,
      });

      const retryAfter =
        upstream.headers.get("x-rate-limit-retry-after-seconds") ??
        upstream.headers.get("retry-after");
      const bodyText = await upstream.text();

      res.statusCode = upstream.status;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      if (retryAfter) {
        res.setHeader("X-Rate-Limit-Retry-After-Seconds", retryAfter);
      }
      res.end(bodyText);
    } catch (error) {
      console.error("[PlacesApiMiddleware] OSINT proxy fetch failed:", error);
      this.sendError(
        res,
        502,
        "UPSTREAM_FETCH_ERROR",
        error instanceof Error
          ? error.message
          : "Failed to fetch OSINT upstream.",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async handleBookmarksRoute(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    method: string,
  ): Promise<void> {
    const suffix = pathname.slice(BOOKMARKS_PREFIX.length).replace(/^\/+/, "");
    const segments = suffix.length > 0 ? suffix.split("/") : [];

    if (segments.length === 0) {
      if (method === "GET") {
        const file = await this.store.readBookmarks();
        this.sendJson(res, 200, file);
        return;
      }
      if (method === "POST") {
        const body = await this.readJsonBody(req);
        const parsed = CreateCameraBookmarkInputSchema.safeParse(body);
        if (!parsed.success) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            "Invalid camera bookmark payload.",
          );
          return;
        }
        const created = await this.store.createBookmark(parsed.data);
        this.sendJson(res, 201, created);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${BOOKMARKS_PREFIX}".`,
      );
      return;
    }

    if (segments.length === 1) {
      const id = decodeURIComponent(segments[0]!).trim();
      if (!id) {
        this.sendError(res, 400, "VALIDATION_ERROR", "Bookmark id cannot be empty.");
        return;
      }
      if (method === "PATCH") {
        const body = await this.readJsonBody(req);
        const parsed = RenameCameraBookmarkInputSchema.safeParse(body);
        if (!parsed.success) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            "Invalid bookmark rename payload.",
          );
          return;
        }
        const updated = await this.store.renameBookmark(id, parsed.data.name);
        this.sendJson(res, 200, updated);
        return;
      }
      if (method === "DELETE") {
        const deletedId = await this.store.deleteBookmark(id);
        this.sendJson(res, 200, { deletedId });
        return;
      }
    }

    this.sendError(
      res,
      405,
      "METHOD_NOT_ALLOWED",
      `HTTP method "${method}" is not allowed for "${pathname}".`,
    );
  }

  private async handleWorldClocksRoute(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    method: string,
  ): Promise<void> {
    const suffix = pathname
      .slice(WORLD_CLOCKS_PREFIX.length)
      .replace(/^\/+/, "");
    const segments = suffix.length > 0 ? suffix.split("/") : [];

    if (segments.length === 0) {
      if (method === "GET") {
        const file = await this.store.readWorldClocks();
        this.sendJson(res, 200, file);
        return;
      }
      if (method === "POST") {
        const body = await this.readJsonBody(req);
        const parsed = CreateWorldClockInputSchema.safeParse(body);
        if (!parsed.success) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            "Invalid world clock payload.",
          );
          return;
        }
        const created = await this.store.createWorldClock(parsed.data);
        this.sendJson(res, 201, created);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${WORLD_CLOCKS_PREFIX}".`,
      );
      return;
    }

    if (segments.length === 1) {
      const id = decodeURIComponent(segments[0]!).trim();
      if (!id) {
        this.sendError(
          res,
          400,
          "VALIDATION_ERROR",
          "World clock id cannot be empty.",
        );
        return;
      }
      if (method === "DELETE") {
        const deletedId = await this.store.deleteWorldClock(id);
        this.sendJson(res, 200, { deletedId });
        return;
      }
    }

    this.sendError(
      res,
      405,
      "METHOD_NOT_ALLOWED",
      `HTTP method "${method}" is not allowed for "${pathname}".`,
    );
  }

  private async handleWebcamsRoute(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    method: string,
  ): Promise<void> {
    const suffix = pathname
      .slice(WEBCAMS_PREFIX.length)
      .replace(/^\/+/, "");
    const segments = suffix.length > 0 ? suffix.split("/") : [];

    if (segments.length === 0) {
      if (method === "GET") {
        const file = await this.store.readWebcams();
        this.sendJson(res, 200, file);
        return;
      }
      if (method === "POST") {
        const body = await this.readJsonBody(req);
        const parsed = CreateLiveWebcamInputSchema.safeParse(body);
        if (!parsed.success) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            parsed.error.issues[0]?.message ?? "Invalid public webcam payload.",
          );
          return;
        }
        const created = await this.store.createWebcam(parsed.data);
        this.sendJson(res, 201, created);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${WEBCAMS_PREFIX}".`,
      );
      return;
    }

    if (segments.length === 1) {
      const id = decodeURIComponent(segments[0]!).trim();
      if (!id) {
        this.sendError(
          res,
          400,
          "VALIDATION_ERROR",
          "Webcam id cannot be empty.",
        );
        return;
      }
      if (method === "PATCH") {
        const body = await this.readJsonBody(req);
        const parsed = UpdateLiveWebcamInputSchema.safeParse(body);
        if (!parsed.success) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            parsed.error.issues[0]?.message ??
              "Invalid public webcam update payload.",
          );
          return;
        }
        const updated = await this.store.updateWebcam(id, parsed.data);
        this.sendJson(res, 200, updated);
        return;
      }
      if (method === "DELETE") {
        const deletedId = await this.store.deleteWebcam(id);
        this.sendJson(res, 200, { deletedId });
        return;
      }
    }

    this.sendError(
      res,
      405,
      "METHOD_NOT_ALLOWED",
      `HTTP method "${method}" is not allowed for "${pathname}".`,
    );
  }

  private async handleMediaRoute(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    method: string,
  ): Promise<void> {
    const suffix = pathname.slice(MEDIA_PREFIX.length).replace(/^\/+/, "");

    if (!suffix) {
      if (method !== "POST") {
        this.sendError(
          res,
          405,
          "METHOD_NOT_ALLOWED",
          `HTTP method "${method}" is not allowed for "${MEDIA_PREFIX}".`,
        );
        return;
      }

      const body = (await this.readJsonBody(req)) as {
        fileName?: unknown;
        base64?: unknown;
      };
      if (
        typeof body?.fileName !== "string" ||
        typeof body?.base64 !== "string" ||
        body.fileName.trim().length === 0 ||
        body.base64.trim().length === 0
      ) {
        this.sendError(
          res,
          400,
          "VALIDATION_ERROR",
          'Media upload requires non-empty "fileName" and "base64" fields.',
        );
        return;
      }

      const bytes = Buffer.from(body.base64, "base64");
      const saved = await this.store.saveMediaFile(body.fileName.trim(), bytes);
      this.sendJson(res, 201, saved);
      return;
    }

    if (method !== "GET") {
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${pathname}".`,
      );
      return;
    }

    const fileName = decodeURIComponent(suffix).trim();
    const bytes = await this.store.readMediaFile(fileName);
    if (!bytes) {
      this.sendError(res, 404, "NOT_FOUND", `Media file "${fileName}" not found.`);
      return;
    }

    const lower = fileName.toLowerCase();
    const contentType = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".webp")
        ? "image/webp"
        : "image/jpeg";
    res.statusCode = 200;
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.end(bytes);
  }

  private async handleWorkspacesRoute(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    method: string,
  ): Promise<void> {
    const suffix = pathname.slice(WORKSPACES_PREFIX.length).replace(/^\/+/, "");
    const segments = suffix.length > 0 ? suffix.split("/") : [];

    // GET /api/workspaces | POST /api/workspaces
    if (segments.length === 0) {
      if (method === "GET") {
        const manifest = await this.store.readWorkspaceManifest();
        this.sendJson(res, 200, manifest);
        return;
      }
      if (method === "POST") {
        const body = await this.readJsonBody(req);
        const validated = this.validator.validateCreateWorkspaceInput(body);
        const created = await this.store.createWorkspace(validated);
        this.sendJson(res, 201, created);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${WORKSPACES_PREFIX}".`,
      );
      return;
    }

    const workspaceId = decodeURIComponent(segments[0]!).trim();
    if (!workspaceId) {
      this.sendError(
        res,
        400,
        "VALIDATION_ERROR",
        "Workspace id path parameter cannot be empty.",
      );
      return;
    }

    // DELETE /api/workspaces/:id
    if (segments.length === 1) {
      if (method === "DELETE") {
        const deletedId = await this.store.deleteWorkspace(workspaceId);
        this.sendJson(res, 200, { deletedId });
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${WORKSPACES_PREFIX}/:id".`,
      );
      return;
    }

    // POST /api/workspaces/:id/import
    if (segments.length === 2 && segments[1] === "import") {
      if (method === "POST") {
        const body = await this.readJsonBody(req);
        const validated = this.validator.validateImportPayload(body);
        const result = await this.store.importPlacesToWorkspace(
          workspaceId,
          validated.places,
          validated.mode,
        );
        this.sendJson(res, 200, result);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for import endpoint.`,
      );
      return;
    }

    // GET / POST / DELETE /api/workspaces/:id/tracks
    if (segments.length === 2 && segments[1] === "tracks") {
      if (method === "GET") {
        const tracks = await this.store.readWorkspaceTracks(workspaceId);
        this.sendJson(res, 200, tracks);
        return;
      }
      if (method === "POST") {
        const body = (await this.readJsonBody(req)) as {
          tracks?: unknown;
          mode?: unknown;
        };
        if (!Array.isArray(body?.tracks)) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            'Body must contain a "tracks" array.',
          );
          return;
        }
        const modeParsed = ImportMergeModeSchema.safeParse(
          body.mode ?? "append",
        );
        if (!modeParsed.success) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            'Invalid merge mode ("append" | "replace").',
          );
          return;
        }
        const parsedTracks = body.tracks.map((item) =>
          WorkspaceTrackFeatureSchema.parse(item),
        );
        const updated = await this.store.importTracksToWorkspace(
          workspaceId,
          parsedTracks,
          modeParsed.data,
        );
        this.sendJson(res, 200, updated);
        return;
      }
      if (method === "DELETE") {
        const cleared = await this.store.clearWorkspaceTracks(workspaceId);
        this.sendJson(res, 200, cleared);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for workspace tracks endpoint.`,
      );
      return;
    }

    // GET / POST / DELETE /api/workspaces/:id/places
    if (segments.length === 2 && segments[1] === "places") {
      if (method === "GET") {
        const collection = await this.store.readWorkspacePlaces(workspaceId);
        this.sendJson(res, 200, collection);
        return;
      }
      if (method === "POST") {
        const body = await this.readJsonBody(req);
        const validated = this.validator.validateCreateInput(body);
        const created = await this.store.createWorkspacePlace(
          workspaceId,
          validated,
        );
        this.sendJson(res, 201, created);
        return;
      }
      if (method === "DELETE") {
        const emptyCollection =
          await this.store.clearWorkspacePlaces(workspaceId);
        this.sendJson(res, 200, emptyCollection);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for workspace places endpoint.`,
      );
      return;
    }

    // PATCH /api/workspaces/:id/places/status
    if (
      segments.length === 3 &&
      segments[1] === "places" &&
      segments[2] === "status"
    ) {
      if (method === "PATCH") {
        const body = (await this.readJsonBody(req)) as { status?: unknown };
        const parsed = PlaceStatusSchema.safeParse(body?.status);
        if (!parsed.success) {
          this.sendError(
            res,
            400,
            "VALIDATION_ERROR",
            'Body must provide a valid status ("visited" | "wishlist").',
          );
          return;
        }
        const updated = await this.store.setAllWorkspacePlacesStatus(
          workspaceId,
          parsed.data,
        );
        this.sendJson(res, 200, updated);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for bulk status endpoint.`,
      );
      return;
    }

    // PUT / DELETE /api/workspaces/:id/places/:placeId
    if (segments.length === 3 && segments[1] === "places") {
      const placeId = decodeURIComponent(segments[2]!).trim();
      if (!placeId) {
        this.sendError(
          res,
          400,
          "VALIDATION_ERROR",
          "Place id path parameter cannot be empty.",
        );
        return;
      }

      if (method === "PUT") {
        const body = await this.readJsonBody(req);
        const validated = this.validator.validateUpdateInput(body);
        const updated = await this.store.updateWorkspacePlace(
          workspaceId,
          placeId,
          validated,
        );
        this.sendJson(res, 200, updated);
        return;
      }

      if (method === "DELETE") {
        const deletedId = await this.store.deleteWorkspacePlace(
          workspaceId,
          placeId,
        );
        this.sendJson(res, 200, { deletedId });
        return;
      }

      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for workspace place item endpoint.`,
      );
      return;
    }

    this.sendError(res, 404, "NOT_FOUND", `Route "${pathname}" does not exist.`);
  }

  private async handleLegacyPlacesRoute(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    method: string,
  ): Promise<void> {
    const idSegment =
      pathname.length > PLACES_PREFIX.length
        ? pathname.slice(PLACES_PREFIX.length + 1)
        : "";

    if (idSegment === "") {
      if (method === "GET") {
        const collection = await this.store.readCollection();
        this.sendJson(res, 200, collection);
        return;
      }
      if (method === "POST") {
        const body = await this.readJsonBody(req);
        const validatedInput = this.validator.validateCreateInput(body);
        const created = await this.store.createPlace(validatedInput);
        this.sendJson(res, 201, created);
        return;
      }
      this.sendError(
        res,
        405,
        "METHOD_NOT_ALLOWED",
        `HTTP method "${method}" is not allowed for "${PLACES_PREFIX}".`,
      );
      return;
    }

    if (idSegment.includes("/")) {
      this.sendError(
        res,
        404,
        "NOT_FOUND",
        `Route "${pathname}" does not exist.`,
      );
      return;
    }

    const placeId = decodeURIComponent(idSegment).trim();
    if (!placeId) {
      this.sendError(
        res,
        400,
        "VALIDATION_ERROR",
        "Place id path parameter cannot be empty.",
      );
      return;
    }

    if (method === "PUT") {
      const body = await this.readJsonBody(req);
      const validatedInput = this.validator.validateUpdateInput(body);
      const updated = await this.store.updatePlace(placeId, validatedInput);
      this.sendJson(res, 200, updated);
      return;
    }

    if (method === "DELETE") {
      const deletedId = await this.store.deletePlace(placeId);
      this.sendJson(res, 200, { deletedId });
      return;
    }

    this.sendError(
      res,
      405,
      "METHOD_NOT_ALLOWED",
      `HTTP method "${method}" is not allowed for "${PLACES_PREFIX}/:id".`,
    );
  }

  private handleRouteError(res: ServerResponse, error: unknown): void {
    if (error instanceof PayloadTooLargeError) {
      this.sendError(res, 413, "PAYLOAD_TOO_LARGE", error.message);
      return;
    }

    if (error instanceof InvalidJsonBodyError) {
      this.sendError(res, 400, "INVALID_JSON", error.message);
      return;
    }

    if (error instanceof DomainValidationError) {
      this.sendError(
        res,
        400,
        "VALIDATION_ERROR",
        error.message,
        error.issues,
      );
      return;
    }

    if (
      error instanceof PlaceNotFoundError ||
      error instanceof WorkspaceNotFoundError
    ) {
      this.sendError(res, 404, "NOT_FOUND", error.message);
      return;
    }

    if (error instanceof WorkspaceConflictError) {
      this.sendError(res, 409, "CONFLICT", error.message);
      return;
    }

    if (error instanceof StoragePersistenceError) {
      console.error("[PlacesApiMiddleware] Storage error:", error);
      this.sendError(res, 500, "STORAGE_ERROR", error.message);
      return;
    }

    console.error("[PlacesApiMiddleware] Unexpected error:", error);
    this.sendError(
      res,
      500,
      "INTERNAL_SERVER_ERROR",
      "An unexpected error occurred while processing the API request.",
    );
  }

  private async readJsonBody(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        throw new PayloadTooLargeError();
      }
      chunks.push(buffer);
    }

    const raw = Buffer.concat(chunks).toString("utf8").trim();
    if (!raw) {
      throw new InvalidJsonBodyError();
    }

    try {
      return JSON.parse(raw) as unknown;
    } catch {
      throw new InvalidJsonBodyError();
    }
  }

  private sendJson(
    res: ServerResponse,
    statusCode: number,
    payload: unknown,
  ): void {
    res.statusCode = statusCode;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(payload));
  }

  private sendError(
    res: ServerResponse,
    statusCode: number,
    code: string,
    message: string,
    details?: readonly ValidationIssue[],
  ): void {
    const payload: ApiErrorPayload = {
      error: {
        code,
        message,
        ...(details && details.length > 0 ? { details } : {}),
      },
    };
    this.sendJson(res, statusCode, payload);
  }
}
