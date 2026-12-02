import type {
  WaybackListMode,
  WaybackReleaseItem,
  WaybackState,
} from "../domain/index.ts";
import { WaybackCatalogClient } from "../services/wayback/WaybackCatalogClient.ts";

export const WAYBACK_CATALOG_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface WaybackCoordinatorOptions {
  readonly catalogClient?: WaybackCatalogClient;
  readonly now?: () => number;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates Esri World Imagery Wayback historical satellite state, 24-hour
 * in-memory catalog caching, yearly/all release selection, opacity blending,
 * "Hold to Peek Latest" toggling, and dynamic Esri legal attribution strings.
 */
export class WaybackCoordinator {
  private readonly catalogClient: WaybackCatalogClient;
  private readonly now: () => number;

  private enabled = false;
  private isLoading = false;
  private listMode: WaybackListMode = "yearly";
  private allReleases: readonly WaybackReleaseItem[] = [];
  private yearlyReleases: readonly WaybackReleaseItem[] = [];
  private selectedReleaseNum: number | null = null;
  private opacityPct = 100;
  private isPeekingLatest = false;
  private errorMessage: string | null = null;
  private catalogFetchedAtMs: number | null = null;

  public constructor(options: WaybackCoordinatorOptions = {}) {
    this.catalogClient = options.catalogClient ?? new WaybackCatalogClient();
    this.now = options.now ?? (() => Date.now());
  }

  public getState(): WaybackState {
    const selectedRelease = this.getSelectedRelease();
    return {
      enabled: this.enabled,
      isLoading: this.isLoading,
      listMode: this.listMode,
      allReleases: this.allReleases,
      yearlyReleases: this.yearlyReleases,
      selectedReleaseNum: this.selectedReleaseNum,
      selectedRelease,
      opacityPct: this.opacityPct,
      isPeekingLatest: this.isPeekingLatest,
      errorMessage: this.errorMessage,
      attributionText: this.getAttributionText(),
    };
  }

  public getSelectedRelease(): WaybackReleaseItem | null {
    if (this.selectedReleaseNum === null) {
      return null;
    }
    return (
      this.allReleases.find(
        (item) => item.releaseNum === this.selectedReleaseNum,
      ) ?? null
    );
  }

  public getEffectiveOpacity(): number {
    if (!this.enabled || this.isPeekingLatest) {
      return 0;
    }
    return Math.max(0, Math.min(1, this.opacityPct / 100));
  }

  public getAttributionText(): string | null {
    if (!this.enabled || this.isPeekingLatest) {
      return null;
    }
    const selected = this.getSelectedRelease();
    if (!selected) {
      return null;
    }
    return `Powered by Esri (World Imagery Wayback - ${selected.releaseDate})`;
  }

  public async setEnabled(enabled: boolean): Promise<WaybackState> {
    this.enabled = enabled;
    this.isPeekingLatest = false;
    this.errorMessage = null;

    if (enabled) {
      await this.ensureCatalogLoaded();
    }

    return this.getState();
  }

  public async ensureCatalogLoaded(forceRefresh = false): Promise<void> {
    const isFresh =
      !forceRefresh &&
      this.catalogFetchedAtMs !== null &&
      this.allReleases.length > 0 &&
      this.now() - this.catalogFetchedAtMs < WAYBACK_CATALOG_CACHE_TTL_MS;

    if (isFresh) {
      this.ensureDefaultReleaseSelected();
      return;
    }

    this.isLoading = true;
    this.errorMessage = null;
    try {
      const releases = await this.catalogClient.fetchCatalog();
      this.allReleases = releases;
      this.yearlyReleases =
        this.catalogClient.selectYearlyRepresentative(releases);
      this.catalogFetchedAtMs = this.now();
      this.ensureDefaultReleaseSelected();
    } catch (error) {
      console.error(
        "[WaybackCoordinator] Failed to load Esri Wayback catalog:",
        error,
      );
      this.errorMessage =
        error instanceof Error
          ? error.message
          : "Unable to load Esri Wayback catalog.";
    } finally {
      this.isLoading = false;
    }
  }

  public selectRelease(releaseNum: number): WaybackState {
    if (this.allReleases.some((item) => item.releaseNum === releaseNum)) {
      this.selectedReleaseNum = releaseNum;
      this.isPeekingLatest = false;
    }
    return this.getState();
  }

  public setListMode(mode: WaybackListMode): WaybackState {
    this.listMode = mode;
    const activeList =
      mode === "yearly" ? this.yearlyReleases : this.allReleases;
    if (
      activeList.length > 0 &&
      !activeList.some((item) => item.releaseNum === this.selectedReleaseNum)
    ) {
      this.selectedReleaseNum = activeList[0]!.releaseNum;
    }
    return this.getState();
  }

  public setOpacityPct(opacityPct: number): WaybackState {
    if (Number.isFinite(opacityPct)) {
      this.opacityPct = Math.max(0, Math.min(100, Math.round(opacityPct)));
    }
    return this.getState();
  }

  public setPeekingLatest(peeking: boolean): WaybackState {
    this.isPeekingLatest = this.enabled && peeking;
    return this.getState();
  }

  private ensureDefaultReleaseSelected(): void {
    if (
      this.selectedReleaseNum !== null &&
      this.allReleases.some(
        (item) => item.releaseNum === this.selectedReleaseNum,
      )
    ) {
      return;
    }
    const preferredList =
      this.listMode === "yearly" && this.yearlyReleases.length > 0
        ? this.yearlyReleases
        : this.allReleases;
    // Pick an older historical release (~2018 or oldest available if fewer than 4 releases)
    // so enabling Wayback immediately demonstrates a clear historical time jump.
    if (preferredList.length >= 2) {
      const targetIndex = Math.min(preferredList.length - 1, Math.floor(preferredList.length / 2));
      this.selectedReleaseNum = preferredList[targetIndex]!.releaseNum;
    } else if (preferredList.length === 1) {
      this.selectedReleaseNum = preferredList[0]!.releaseNum;
    }
  }
}
