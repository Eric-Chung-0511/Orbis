import {
  ESRI_WAYBACK_CONFIG_EXACT_URL,
  validateWaybackConfigUrl,
  validateWaybackTileUrl,
  type AppMode,
  type WaybackReleaseItem,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

interface RawWaybackEntry {
  readonly itemURL?: unknown;
  readonly itemTitle?: unknown;
}

interface TauriOsintResponse {
  readonly status: number;
  readonly body: string;
  readonly retryAfterSeconds: number | null;
}

export interface WaybackCatalogClientOptions {
  readonly appMode?: AppMode;
  readonly fetchImpl?: typeof fetch;
  readonly invokeTauri?: (
    cmd: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  readonly isTauri?: () => boolean;
}

const RELEASE_DATE_PATTERN = /(\d{4}-\d{2}-\d{2})/;

/**
 * Layer 3 Specialized Service Tool:
 * Fetches and parses the official Esri World Imagery Wayback catalog JSON from
 * the exact allowlisted S3 URL (`waybackconfig.json`), converts `{level}/{row}/{col}`
 * templates to MapLibre XYZ `{z}/{y}/{x}`, validates every tile URL against the
 * Esri Wayback domain allowlist, and derives yearly representative snapshots.
 */
export class WaybackCatalogClient {
  private readonly appMode: AppMode;
  private readonly fetchImpl: typeof fetch;
  private readonly invokeTauri?: (
    cmd: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  private readonly isTauri: () => boolean;

  public constructor(options: WaybackCatalogClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.invokeTauri = options.invokeTauri;
    this.isTauri =
      options.isTauri ?? (() => StorageAdapterFactory.isTauriEnvironment());
  }

  /**
   * Fetches and parses all valid Esri World Imagery Wayback releases sorted newest-first.
   */
  public async fetchCatalog(): Promise<readonly WaybackReleaseItem[]> {
    const validatedUrl = validateWaybackConfigUrl(ESRI_WAYBACK_CONFIG_EXACT_URL);
    const rawJson = await this.fetchCatalogJson(validatedUrl);
    return this.parseCatalog(rawJson);
  }

  /**
   * Pure parser converting Esri `waybackconfig.json` into validated, newest-first
   * `WaybackReleaseItem` records with MapLibre `{z}/{y}/{x}` tile templates.
   */
  public parseCatalog(raw: unknown): readonly WaybackReleaseItem[] {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return [];
    }

    const entries = Object.entries(raw as Record<string, unknown>);
    const parsed: WaybackReleaseItem[] = [];

    for (const [key, value] of entries) {
      const releaseNum = Number(key);
      if (!Number.isInteger(releaseNum) || releaseNum <= 0) {
        continue;
      }
      if (typeof value !== "object" || value === null) {
        continue;
      }

      const entry = value as RawWaybackEntry;
      if (
        typeof entry.itemURL !== "string" ||
        typeof entry.itemTitle !== "string"
      ) {
        continue;
      }

      const dateMatch = RELEASE_DATE_PATTERN.exec(entry.itemTitle);
      if (!dateMatch?.[1]) {
        continue;
      }

      const releaseDate = dateMatch[1];
      const year = Number(releaseDate.slice(0, 4));
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        continue;
      }

      const xyzTileUrl = entry.itemURL
        .trim()
        .replace(/\{level\}/gi, "{z}")
        .replace(/\{row\}/gi, "{y}")
        .replace(/\{col\}/gi, "{x}");

      try {
        const validatedTileUrl = validateWaybackTileUrl(xyzTileUrl);
        parsed.push({
          releaseNum,
          releaseDate,
          year,
          title: entry.itemTitle.trim(),
          tileUrl: validatedTileUrl,
        });
      } catch {
        // Silently skip any non-allowlisted or malformed tile entry
      }
    }

    parsed.sort((a, b) => {
      const dateCmp = b.releaseDate.localeCompare(a.releaseDate);
      if (dateCmp !== 0) {
        return dateCmp;
      }
      return b.releaseNum - a.releaseNum;
    });

    return parsed;
  }

  /**
   * Picks one representative release per calendar year (2014 to latest), preferring
   * the latest release in each year so users can quickly scrub historical change.
   */
  public selectYearlyRepresentative(
    allReleases: readonly WaybackReleaseItem[],
  ): readonly WaybackReleaseItem[] {
    const byYear = new Map<number, WaybackReleaseItem>();
    for (const release of allReleases) {
      if (release.year < 2014) {
        continue;
      }
      if (!byYear.has(release.year)) {
        byYear.set(release.year, release);
      }
    }
    return Array.from(byYear.values()).sort((a, b) => b.year - a.year);
  }

  private async fetchCatalogJson(validatedUrl: string): Promise<unknown> {
    if (this.isTauri()) {
      const response = (await this.callTauriInvoke("fetch_osint_json", {
        url: validatedUrl,
      })) as TauriOsintResponse;
      if (response.status < 200 || response.status >= 300) {
        throw new Error(
          `Esri Wayback catalog returned HTTP ${response.status}.`,
        );
      }
      return JSON.parse(response.body) as unknown;
    }

    const requestUrl =
      this.appMode === "viewer" || this.appMode === "pwa"
        ? validatedUrl
        : `/api/osint?url=${encodeURIComponent(validatedUrl)}`;

    const response = await this.fetchImpl(requestUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(
        `Esri Wayback catalog request failed with HTTP ${response.status}.`,
      );
    }

    return (await response.json()) as unknown;
  }

  private async callTauriInvoke(
    cmd: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (this.invokeTauri) {
      return this.invokeTauri(cmd, args);
    }
    const core = await import("@tauri-apps/api/core");
    return core.invoke(cmd, args);
  }
}
