import {
  CreateWorldClockInputSchema,
  DEFAULT_WORLD_CLOCKS,
  ReadOnlyModeError,
  WorldClockItemSchema,
  type AppMode,
  type CreateWorldClockInput,
  type WorldClockDisplayItem,
  type WorldClockItem,
  type WorldClocksState,
} from "../domain/index.ts";
import {
  StorageAdapterFactory,
  type IStorageAdapter,
} from "../services/storage/index.ts";

export const WORLD_CLOCK_REFRESH_INTERVAL_MS = 15_000;

export interface WorldClockCoordinatorOptions {
  readonly storageAdapter?: IStorageAdapter;
  readonly appMode?: AppMode;
  readonly now?: () => Date;
  readonly localTimeZone?: string;
}

/**
 * Layer 2 Coordinator:
 * Manages World Clock Bookmarks (`data/world-clocks.json`) using pure standard
 * JavaScript `Intl.DateTimeFormat` with zero external API calls.
 * Computes local time, date offset (`-1d` / `+0` / `+1d`), and daytime (06:00–17:59)
 * vs nighttime indicator, refreshes on a 15-second interval, and enforces strict
 * ReadOnlyModeError guards on write operations in viewer mode.
 */
export class WorldClockCoordinator {
  private readonly storageAdapter: IStorageAdapter;
  private readonly appMode: AppMode;
  private readonly now: () => Date;
  private readonly localTimeZone: string;

  private items: WorldClockItem[] = [...DEFAULT_WORLD_CLOCKS];
  private isOpen = false;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  public constructor(options: WorldClockCoordinatorOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.storageAdapter =
      options.storageAdapter ??
      StorageAdapterFactory.createAdapter({ appMode: this.appMode });
    this.now = options.now ?? (() => new Date());
    this.localTimeZone =
      options.localTimeZone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC";
  }

  public getItems(): readonly WorldClockItem[] {
    return this.items;
  }

  public getById(id: string): WorldClockItem | undefined {
    return this.items.find((item) => item.id === id);
  }

  public isPanelOpen(): boolean {
    return this.isOpen;
  }

  public setOpen(open: boolean): void {
    this.isOpen = open;
  }

  public toggleOpen(): boolean {
    this.isOpen = !this.isOpen;
    return this.isOpen;
  }

  public startTicker(onTick: () => void): void {
    this.stopTicker();
    this.refreshTimer = setInterval(() => {
      onTick();
    }, WORLD_CLOCK_REFRESH_INTERVAL_MS);
  }

  public stopTicker(): void {
    if (this.refreshTimer !== null) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  public dispose(): void {
    this.stopTicker();
  }

  public async loadClocks(): Promise<readonly WorldClockItem[]> {
    if (typeof this.storageAdapter.loadWorldClocks !== "function") {
      this.items = [...DEFAULT_WORLD_CLOCKS];
      return this.items;
    }
    try {
      const loaded = await this.storageAdapter.loadWorldClocks();
      if (loaded.length === 0) {
        this.items = [...DEFAULT_WORLD_CLOCKS];
      } else {
        this.items = loaded.map((item) => WorldClockItemSchema.parse(item));
      }
      return this.items;
    } catch (error) {
      console.warn(
        "[WorldClockCoordinator] Unable to load world clocks, using defaults:",
        error instanceof Error ? error.message : String(error),
      );
      this.items = [...DEFAULT_WORLD_CLOCKS];
      return this.items;
    }
  }

  public async addClock(input: CreateWorldClockInput): Promise<WorldClockItem> {
    this.assertStudioMode("addWorldClock");
    const validated = CreateWorldClockInputSchema.parse(input);
    if (typeof this.storageAdapter.createWorldClock !== "function") {
      throw new Error(
        "Active storage adapter does not support adding world clocks.",
      );
    }
    const created = WorldClockItemSchema.parse(
      await this.storageAdapter.createWorldClock(validated),
    );
    const filtered = this.items.filter((item) => item.id !== created.id);
    this.items = [...filtered, created];
    return created;
  }

  public async deleteClock(id: string): Promise<string> {
    this.assertStudioMode("deleteWorldClock");
    if (typeof this.storageAdapter.deleteWorldClock !== "function") {
      throw new Error(
        "Active storage adapter does not support deleting world clocks.",
      );
    }
    const deletedId = await this.storageAdapter.deleteWorldClock(id);
    this.items = this.items.filter((item) => item.id !== deletedId);
    return deletedId;
  }

  public getState(): WorldClocksState {
    const referenceDate = this.now();
    const localTimeText = this.formatTime24(referenceDate, this.localTimeZone);
    const localYmd = this.extractYmd(referenceDate, this.localTimeZone);

    const clocks: WorldClockDisplayItem[] = this.items.map((item) =>
      this.buildDisplayItem(item, referenceDate, localYmd),
    );

    return {
      isOpen: this.isOpen,
      localTimeText,
      clocks,
    };
  }

  private buildDisplayItem(
    item: WorldClockItem,
    referenceDate: Date,
    localYmd: { year: number; month: number; day: number },
  ): WorldClockDisplayItem {
    const timeZone = item.timeZone;
    const localTimeText = this.formatTime24(referenceDate, timeZone);
    const targetYmd = this.extractYmd(referenceDate, timeZone);
    const hour24 = this.extractHour24(referenceDate, timeZone);
    const isDaytime = hour24 >= 6 && hour24 < 18;
    const localDateText = `${String(targetYmd.month).padStart(2, "0")}/${String(targetYmd.day).padStart(2, "0")}`;

    const localUtcDay = Date.UTC(localYmd.year, localYmd.month - 1, localYmd.day);
    const targetUtcDay = Date.UTC(
      targetYmd.year,
      targetYmd.month - 1,
      targetYmd.day,
    );
    const diffDays = Math.round((targetUtcDay - localUtcDay) / 86_400_000);
    const dayOffsetLabel =
      diffDays > 0 ? `+${diffDays}d` : diffDays < 0 ? `${diffDays}d` : "+0";

    return {
      item,
      localTimeText,
      localDateText,
      dayOffsetLabel,
      isDaytime,
      hour24,
    };
  }

  private formatTime24(date: Date, timeZone: string): string {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(date);
    } catch {
      return "--:--";
    }
  }

  private extractHour24(date: Date, timeZone: string): number {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "2-digit",
        hourCycle: "h23",
      }).formatToParts(date);
      const hourPart = parts.find((part) => part.type === "hour")?.value;
      const parsed = Number(hourPart);
      return Number.isFinite(parsed) ? parsed % 24 : 12;
    } catch {
      return 12;
    }
  }

  private extractYmd(
    date: Date,
    timeZone: string,
  ): { year: number; month: number; day: number } {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(date);
      const year = Number(
        parts.find((part) => part.type === "year")?.value ?? date.getUTCFullYear(),
      );
      const month = Number(
        parts.find((part) => part.type === "month")?.value ?? date.getUTCMonth() + 1,
      );
      const day = Number(
        parts.find((part) => part.type === "day")?.value ?? date.getUTCDate(),
      );
      return { year, month, day };
    } catch {
      return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
      };
    }
  }

  private assertStudioMode(operation: string): void {
    if (this.appMode === "viewer" || this.storageAdapter.isReadOnly) {
      throw new ReadOnlyModeError(operation);
    }
  }
}
