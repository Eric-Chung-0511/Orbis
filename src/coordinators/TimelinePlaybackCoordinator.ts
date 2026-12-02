import type {
  PlaceFeature,
  TimelineSpeed,
  TimelineState,
} from "../domain/index.ts";
import type { FilterSearchCoordinator } from "./FilterSearchCoordinator.ts";

const BASE_STEP_INTERVAL_MS = 900;

/**
 * Layer 2 Coordinator:
 * Orchestrates cumulative Timeline Playback across any workspace with either
 * `visitedDate` (travel footprints) or `attributes.commissionedYear`/`year`
 * (analytics datasets).
 */
export class TimelinePlaybackCoordinator {
  private readonly filterCoordinator: FilterSearchCoordinator;
  private isOpen = false;
  private isPlaying = false;
  private speed: TimelineSpeed = 1;
  private minYear: number | null = null;
  private maxYear: number | null = null;
  private currentYear: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onChangeCallback: ((yearCutoff: number | null) => void) | null = null;

  public constructor(filterCoordinator: FilterSearchCoordinator) {
    this.filterCoordinator = filterCoordinator;
  }

  public bindChangeHandler(
    handler: (yearCutoff: number | null) => void,
  ): void {
    this.onChangeCallback = handler;
  }

  public getState(): TimelineState {
    return {
      isOpen: this.isOpen,
      isPlaying: this.isPlaying,
      speed: this.speed,
      minYear: this.minYear,
      maxYear: this.maxYear,
      currentYear: this.currentYear,
      hasTemporalData: this.minYear !== null && this.maxYear !== null,
    };
  }

  public syncPlaces(places: readonly PlaceFeature[]): TimelineState {
    let min: number | null = null;
    let max: number | null = null;

    for (const feature of places) {
      const year = this.filterCoordinator.extractFeatureYear(feature);
      if (year === null) {
        continue;
      }
      if (min === null || year < min) min = year;
      if (max === null || year > max) max = year;
    }

    this.minYear = min;
    this.maxYear = max;

    if (min === null || max === null) {
      this.stopTimer();
      this.isPlaying = false;
      this.currentYear = null;
      this.filterCoordinator.setTimelineYearCutoff(null);
    } else if (
      this.currentYear !== null &&
      (this.currentYear < min || this.currentYear > max)
    ) {
      this.currentYear = max;
      this.filterCoordinator.setTimelineYearCutoff(null);
    }

    return this.getState();
  }

  public setOpen(open: boolean): TimelineState {
    this.isOpen = open;
    if (!open) {
      this.pause();
    }
    return this.getState();
  }

  public setCutoffYear(year: number | null): TimelineState {
    if (this.minYear === null || this.maxYear === null || year === null) {
      this.currentYear = null;
      this.filterCoordinator.setTimelineYearCutoff(null);
      return this.getState();
    }
    const clamped = Math.max(
      this.minYear,
      Math.min(this.maxYear, Math.trunc(year)),
    );
    this.currentYear = clamped;
    this.filterCoordinator.setTimelineYearCutoff(clamped);
    return this.getState();
  }

  public setSpeed(speed: TimelineSpeed): TimelineState {
    this.speed = speed;
    if (this.isPlaying) {
      this.restartTimer();
    }
    return this.getState();
  }

  public play(): TimelineState {
    if (this.minYear === null || this.maxYear === null) {
      return this.getState();
    }
    if (this.currentYear === null || this.currentYear >= this.maxYear) {
      this.currentYear = this.minYear;
      this.filterCoordinator.setTimelineYearCutoff(this.currentYear);
    }
    this.isOpen = true;
    this.isPlaying = true;
    this.restartTimer();
    return this.getState();
  }

  public pause(): TimelineState {
    this.stopTimer();
    this.isPlaying = false;
    return this.getState();
  }

  public reset(): TimelineState {
    this.stopTimer();
    this.isPlaying = false;
    this.currentYear = null;
    this.filterCoordinator.setTimelineYearCutoff(null);
    return this.getState();
  }

  public dispose(): void {
    this.stopTimer();
    this.isPlaying = false;
  }

  private restartTimer(): void {
    this.stopTimer();
    const intervalMs = Math.max(180, Math.round(BASE_STEP_INTERVAL_MS / this.speed));
    this.timer = setInterval(() => {
      if (
        this.minYear === null ||
        this.maxYear === null ||
        this.currentYear === null
      ) {
        this.pause();
        return;
      }

      if (this.currentYear >= this.maxYear) {
        this.pause();
        this.onChangeCallback?.(this.currentYear);
        return;
      }

      this.currentYear += 1;
      this.filterCoordinator.setTimelineYearCutoff(this.currentYear);
      this.onChangeCallback?.(this.currentYear);
    }, intervalMs);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
