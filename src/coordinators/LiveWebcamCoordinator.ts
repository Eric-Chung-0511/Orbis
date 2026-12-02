import {
  CreateLiveWebcamInputSchema,
  DEFAULT_LIVE_WEBCAMS,
  getCountryRepresentativeTimeZone,
  LiveWebcamItemSchema,
  ReadOnlyModeError,
  UpdateLiveWebcamInputSchema,
  validatePublicWebcamUrl,
  type AppMode,
  type CreateLiveWebcamInput,
  type LiveWebcamItem,
  type LiveWebcamsState,
  type LocaleCode,
  type UpdateLiveWebcamInput,
  type WebcamCategoryFilter,
  type WebcamsOverlayRenderData,
} from "../domain/index.ts";
import {
  StorageAdapterFactory,
  type IStorageAdapter,
} from "../services/storage/index.ts";

export const WEBCAM_SNAPSHOT_REFRESH_INTERVAL_MS = 30_000;

export interface LiveWebcamCoordinatorOptions {
  readonly storageAdapter?: IStorageAdapter;
  readonly appMode?: AppMode;
  readonly now?: () => Date;
  readonly onChange?: () => void;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates the legal Public Live City Webcams layer (OFF by default for zero startup load):
 * - Loads curated + user custom public webcams from IStorageAdapter (`data/webcams.json`)
 * - Filters by category (`city`, `scenic`, `traffic`, `harbor`, `nature`)
 * - Manages a strictly bounded 30-second refresh timer for `snapshot_image` feeds
 * - Enforces public HTTPS URL validation and ReadOnlyModeError in viewer mode
 */
export class LiveWebcamCoordinator {
  private readonly storageAdapter: IStorageAdapter;
  private readonly appMode: AppMode;
  private readonly now: () => Date;
  private onChangeCallback: (() => void) | null;

  private enabled = false;
  private categoryFilter: WebcamCategoryFilter = "all";
  private items: LiveWebcamItem[] = [...DEFAULT_LIVE_WEBCAMS];
  private selectedWebcamId: string | null = null;
  private snapshotTick = 0;
  private snapshotPaused = false;
  private lastSnapshotRefreshIso: string | null = null;
  private isAddModalOpen = false;
  private snapshotTimer: ReturnType<typeof setInterval> | null = null;

  public constructor(options: LiveWebcamCoordinatorOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.storageAdapter =
      options.storageAdapter ??
      StorageAdapterFactory.createAdapter({ appMode: this.appMode });
    this.now = options.now ?? (() => new Date());
    this.onChangeCallback = options.onChange ?? null;
  }

  public setOnChange(handler: (() => void) | null): void {
    this.onChangeCallback = handler;
  }

  public async loadWebcams(): Promise<readonly LiveWebcamItem[]> {
    if (typeof this.storageAdapter.loadWebcams !== "function") {
      this.items = [...DEFAULT_LIVE_WEBCAMS];
      return this.items;
    }
    try {
      const loaded = await this.storageAdapter.loadWebcams();
      if (loaded.length === 0) {
        this.items = [...DEFAULT_LIVE_WEBCAMS];
      } else {
        this.items = loaded.map((item) => LiveWebcamItemSchema.parse(item));
      }
      return this.items;
    } catch (error) {
      console.warn(
        "[LiveWebcamCoordinator] Unable to load webcams catalog, falling back to curated defaults:",
        error instanceof Error ? error.message : String(error),
      );
      this.items = [...DEFAULT_LIVE_WEBCAMS];
      return this.items;
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) {
      return;
    }
    this.enabled = enabled;
    if (!enabled) {
      this.selectedWebcamId = null;
      this.isAddModalOpen = false;
      this.stopSnapshotTimer();
    } else {
      this.syncSnapshotTimer();
    }
    this.emitChange();
  }

  public setCategoryFilter(category: WebcamCategoryFilter): void {
    if (this.categoryFilter === category) {
      return;
    }
    this.categoryFilter = category;
    if (this.selectedWebcamId) {
      const stillVisible = this.getVisibleItems().some(
        (item) => item.id === this.selectedWebcamId,
      );
      if (!stillVisible) {
        this.selectedWebcamId = null;
        this.stopSnapshotTimer();
      }
    }
    this.emitChange();
  }

  public selectWebcam(id: string | null): LiveWebcamItem | null {
    if (id === null) {
      this.selectedWebcamId = null;
      this.stopSnapshotTimer();
      this.emitChange();
      return null;
    }

    const found = this.items.find((item) => item.id === id) ?? null;
    if (!found) {
      return null;
    }

    this.enabled = true;
    this.selectedWebcamId = found.id;
    this.snapshotPaused = false;
    this.snapshotTick += 1;
    this.lastSnapshotRefreshIso = this.now().toISOString();
    this.syncSnapshotTimer();
    this.emitChange();
    return found;
  }

  public refreshSnapshotNow(): void {
    this.snapshotTick += 1;
    this.lastSnapshotRefreshIso = this.now().toISOString();
    this.emitChange();
  }

  public setSnapshotPaused(paused: boolean): void {
    if (this.snapshotPaused === paused) {
      return;
    }
    this.snapshotPaused = paused;
    this.syncSnapshotTimer();
    this.emitChange();
  }

  public setAddModalOpen(open: boolean): void {
    if (open) {
      this.assertStudioMode("addCustomWebcam");
    }
    this.isAddModalOpen = open;
    this.emitChange();
  }

  public async addCustomWebcam(
    input: CreateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    this.assertStudioMode("addCustomWebcam");

    // Pre-validate URLs explicitly for clear domain error reporting.
    validatePublicWebcamUrl(input.streamUrl);
    validatePublicWebcamUrl(input.sourcePageUrl);

    const validated = CreateLiveWebcamInputSchema.parse(input);
    if (typeof this.storageAdapter.createWebcam !== "function") {
      throw new Error(
        "Active storage adapter does not support adding custom public webcams.",
      );
    }

    const created = LiveWebcamItemSchema.parse(
      await this.storageAdapter.createWebcam(validated),
    );
    const deduplicated = this.items.filter((item) => item.id !== created.id);
    this.items = [...deduplicated, created];
    this.enabled = true;
    this.selectedWebcamId = created.id;
    this.isAddModalOpen = false;
    this.snapshotTick += 1;
    this.lastSnapshotRefreshIso = this.now().toISOString();
    this.syncSnapshotTimer();
    this.emitChange();
    return created;
  }

  public async updateWebcam(
    id: string,
    patch: UpdateLiveWebcamInput,
  ): Promise<LiveWebcamItem> {
    this.assertStudioMode("updateWebcam");

    if (patch.streamUrl !== undefined) {
      validatePublicWebcamUrl(patch.streamUrl);
    }
    if (patch.sourcePageUrl !== undefined) {
      validatePublicWebcamUrl(patch.sourcePageUrl);
    }

    const validated = UpdateLiveWebcamInputSchema.parse(patch);
    if (typeof this.storageAdapter.updateWebcam !== "function") {
      throw new Error(
        "Active storage adapter does not support updating public webcams.",
      );
    }

    const updated = LiveWebcamItemSchema.parse(
      await this.storageAdapter.updateWebcam(id, validated),
    );
    this.items = this.items.map((item) =>
      item.id === updated.id ? updated : item,
    );
    this.snapshotTick += 1;
    this.lastSnapshotRefreshIso = this.now().toISOString();
    this.syncSnapshotTimer();
    this.emitChange();
    return updated;
  }

  public async deleteCustomWebcam(id: string): Promise<string> {
    this.assertStudioMode("deleteCustomWebcam");

    const target = this.items.find((item) => item.id === id);
    if (target && !target.isCustom) {
      throw new Error(
        `Built-in public webcam "${id}" cannot be deleted; edit its URL instead.`,
      );
    }

    if (typeof this.storageAdapter.deleteWebcam !== "function") {
      throw new Error(
        "Active storage adapter does not support deleting custom public webcams.",
      );
    }

    const deletedId = await this.storageAdapter.deleteWebcam(id);
    this.items = this.items.filter((item) => item.id !== deletedId);
    if (this.selectedWebcamId === deletedId) {
      this.selectedWebcamId = null;
      this.stopSnapshotTimer();
    }
    this.emitChange();
    return deletedId;
  }

  public formatWebcamLocalTime(
    webcam: LiveWebcamItem,
    locale: LocaleCode,
  ): string {
    const timeZone =
      webcam.timeZone ?? getCountryRepresentativeTimeZone(webcam.countryCode);
    try {
      return new Intl.DateTimeFormat(locale === "zh-TW" ? "zh-TW" : "en-US", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(this.now());
    } catch {
      return "--:--";
    }
  }

  public getVisibleItems(): readonly LiveWebcamItem[] {
    if (this.categoryFilter === "all") {
      return this.items;
    }
    return this.items.filter((item) => item.category === this.categoryFilter);
  }

  public getSelectedWebcam(): LiveWebcamItem | null {
    if (!this.selectedWebcamId) {
      return null;
    }
    return (
      this.items.find((item) => item.id === this.selectedWebcamId) ?? null
    );
  }

  public getState(): LiveWebcamsState {
    const visibleItems = this.getVisibleItems();
    const selectedWebcam = this.getSelectedWebcam();
    return {
      enabled: this.enabled,
      categoryFilter: this.categoryFilter,
      items: [...this.items],
      visibleItems,
      selectedWebcamId: selectedWebcam ? selectedWebcam.id : null,
      selectedWebcam,
      snapshotTick: this.snapshotTick,
      snapshotPaused: this.snapshotPaused,
      lastSnapshotRefreshIso: this.lastSnapshotRefreshIso,
      isAddModalOpen: this.isAddModalOpen,
    };
  }

  public getOverlayRenderData(): WebcamsOverlayRenderData {
    return {
      enabled: this.enabled,
      items: this.enabled ? this.getVisibleItems() : [],
      selectedWebcamId: this.selectedWebcamId,
    };
  }

  public hasActiveSnapshotTimer(): boolean {
    return this.snapshotTimer !== null;
  }

  public dispose(): void {
    this.stopSnapshotTimer();
    this.onChangeCallback = null;
  }

  private syncSnapshotTimer(): void {
    const selected = this.getSelectedWebcam();
    const shouldTick =
      this.enabled &&
      selected !== null &&
      selected.feedType === "snapshot_image" &&
      !this.snapshotPaused;

    if (!shouldTick) {
      this.stopSnapshotTimer();
      return;
    }

    if (this.snapshotTimer !== null) {
      return;
    }

    this.snapshotTimer = setInterval(() => {
      this.snapshotTick += 1;
      this.lastSnapshotRefreshIso = this.now().toISOString();
      this.emitChange();
    }, WEBCAM_SNAPSHOT_REFRESH_INTERVAL_MS);
  }

  private stopSnapshotTimer(): void {
    if (this.snapshotTimer !== null) {
      clearInterval(this.snapshotTimer);
      this.snapshotTimer = null;
    }
  }

  private emitChange(): void {
    this.onChangeCallback?.();
  }

  private assertStudioMode(operation: string): void {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError(operation);
    }
  }
}
