import {
  StoryRouteBuilder,
  type CameraTarget,
  type Coordinates,
  type PlaceFeature,
  type StoryDeepLinkParams,
  type StoryModeState,
  type StoryOverlayRenderData,
  type StoryPlaybackSpeed,
  type StoryPlaybackStatus,
  type StoryRouteBuildOptions,
  type StoryRoutePlan,
  type StoryRouteSegment,
  type StoryRouteStop,
} from "../domain/index.ts";

interface SpeedTiming {
  readonly arcDurationMs: number;
  readonly dwellDurationMs: number;
}

const SPEED_TIMINGS: Readonly<Record<StoryPlaybackSpeed, SpeedTiming>> = {
  slow: { arcDurationMs: 2200, dwellDurationMs: 4800 },
  normal: { arcDurationMs: 1500, dwellDurationMs: 3200 },
  fast: { arcDurationMs: 900, dwellDurationMs: 1800 },
};

export interface StoryModeCallbacks {
  readonly onStateChange?: () => void;
  readonly onRenderData?: (data: StoryOverlayRenderData) => void;
  readonly onCameraTarget?: (target: CameraTarget) => void;
}

export interface StoryModeCoordinatorOptions {
  readonly routeBuilder?: StoryRouteBuilder;
  readonly now?: () => number;
}

/**
 * Layer 2 Pure Coordinator:
 * Orchestrates Trip Route / Story Mode playback state machine (`idle | playing | paused | finished`),
 * distance-aware camera choreography, progressive great-circle light trail animation,
 * URL `?story=1` deep-link parsing, and strict timer/RAF cleanup.
 */
export class StoryModeCoordinator {
  private readonly routeBuilder: StoryRouteBuilder;
  private readonly now: () => number;

  private isActive = false;
  private status: StoryPlaybackStatus = "idle";
  private speed: StoryPlaybackSpeed = "normal";
  private cinemaMode = true;
  private plan: StoryRoutePlan = {
    stops: [],
    segments: [],
    totalDistanceKm: 0,
    filterYear: null,
    filterTag: null,
  };
  private currentIndex = 0;
  private segmentProgress = 1; // 0..1 along the leg ending at currentIndex
  private activeTransitionSegment: StoryRouteSegment | null = null;

  private callbacks: StoryModeCallbacks = {};
  private rafId: number | null = null;
  private dwellTimerId: ReturnType<typeof setTimeout> | null = null;
  private animationStepTimerId: ReturnType<typeof setTimeout> | null = null;

  public constructor(options: StoryModeCoordinatorOptions = {}) {
    this.routeBuilder = options.routeBuilder ?? new StoryRouteBuilder();
    this.now = options.now ?? (() => Date.now());
  }

  public bindCallbacks(callbacks: StoryModeCallbacks): void {
    this.callbacks = callbacks;
  }

  public getState(): StoryModeState {
    const currentStop = this.plan.stops[this.currentIndex] ?? null;
    return {
      isActive: this.isActive,
      status: this.status,
      speed: this.speed,
      cinemaMode: this.cinemaMode,
      stops: this.plan.stops,
      currentIndex: this.currentIndex,
      currentStop,
      segmentProgress: this.segmentProgress,
      totalDistanceKm: this.plan.totalDistanceKm,
      filterYear: this.plan.filterYear,
      filterTag: this.plan.filterTag,
    };
  }

  public getRenderData(): StoryOverlayRenderData {
    if (!this.isActive || this.plan.stops.length === 0) {
      return {
        active: false,
        stops: [],
        currentIndex: 0,
        completedLineStrings: [],
        activeLineString: null,
        movingHead: null,
      };
    }

    const isMidTransition =
      this.activeTransitionSegment !== null && this.segmentProgress < 1;
    const completedSegmentLimit = isMidTransition
      ? Math.max(0, this.currentIndex - 1)
      : this.currentIndex;

    const completedLineStrings: Array<readonly Coordinates[]> = [];
    for (let i = 0; i < completedSegmentLimit; i += 1) {
      const seg = this.plan.segments[i];
      if (seg) {
        completedLineStrings.push(seg.coordinates);
      }
    }

    let activeLineString: readonly Coordinates[] | null = null;
    let movingHead: Coordinates | null = null;

    if (this.activeTransitionSegment && this.segmentProgress > 0) {
      const sliced = this.sliceCoordinatesByProgress(
        this.activeTransitionSegment.coordinates,
        this.segmentProgress,
      );
      activeLineString = sliced;
      movingHead = sliced[sliced.length - 1] ?? null;
    }

    return {
      active: true,
      stops: this.plan.stops,
      currentIndex: this.currentIndex,
      completedLineStrings,
      activeLineString,
      movingHead,
    };
  }

  public hasActiveTimers(): boolean {
    return (
      this.rafId !== null ||
      this.dwellTimerId !== null ||
      this.animationStepTimerId !== null
    );
  }

  /**
   * Parses URL search parameters for Deep-Link Story playback (e.g. `?story=1&workspace=us_datacenters_sample`).
   */
  public parseStoryDeepLink(search: string): StoryDeepLinkParams {
    const cleaned = search.startsWith("?") ? search.slice(1) : search;
    const params = new URLSearchParams(cleaned);
    const storyFlag = (params.get("story") ?? "").trim().toLowerCase();
    const shouldEnterStory = storyFlag === "1" || storyFlag === "true";

    const rawWorkspace = params.get("workspace")?.trim() ?? "";
    const workspaceId = rawWorkspace.length > 0 ? rawWorkspace : null;

    const rawYear = params.get("year")?.trim() ?? "";
    const parsedYear = Number(rawYear);
    const year =
      rawYear.length === 4 && Number.isInteger(parsedYear) ? parsedYear : null;

    const rawTag = params.get("tag")?.trim() ?? "";
    const tag = rawTag.length > 0 ? rawTag : null;

    const autoPlayFlag = (params.get("autoplay") ?? "").trim().toLowerCase();
    const autoPlay = autoPlayFlag === "1" || autoPlayFlag === "true";

    return {
      shouldEnterStory,
      workspaceId,
      year,
      tag,
      autoPlay,
    };
  }

  public buildShareQueryString(workspaceId: string): string {
    const params = new URLSearchParams();
    if (workspaceId.trim().length > 0) {
      params.set("workspace", workspaceId.trim());
    }
    params.set("story", "1");
    if (this.plan.filterYear !== null) {
      params.set("year", String(this.plan.filterYear));
    }
    if (this.plan.filterTag !== null) {
      params.set("tag", this.plan.filterTag);
    }
    return `?${params.toString()}`;
  }

  public enter(
    places: readonly PlaceFeature[],
    options: StoryRouteBuildOptions & { readonly autoPlay?: boolean } = {},
  ): boolean {
    this.cancelActiveTimers();
    const nextPlan = this.routeBuilder.buildRoute(places, options);
    if (nextPlan.stops.length < 2) {
      this.isActive = false;
      this.status = "idle";
      this.plan = nextPlan;
      this.currentIndex = 0;
      this.segmentProgress = 1;
      this.activeTransitionSegment = null;
      this.emitAll();
      return false;
    }

    this.plan = nextPlan;
    this.isActive = true;
    this.cinemaMode = true;
    this.currentIndex = 0;
    this.segmentProgress = 1;
    this.activeTransitionSegment = null;
    this.status = "paused";

    const firstStop = this.plan.stops[0]!;
    this.callbacks.onCameraTarget?.(
      this.computeCameraTargetForTransition(null, firstStop),
    );
    this.emitAll();

    if (options.autoPlay) {
      this.play();
    }
    return true;
  }

  public exit(): void {
    this.cancelActiveTimers();
    this.isActive = false;
    this.status = "idle";
    this.currentIndex = 0;
    this.segmentProgress = 1;
    this.activeTransitionSegment = null;
    this.callbacks.onRenderData?.(this.getRenderData());
    this.callbacks.onStateChange?.();
  }

  public play(): void {
    if (!this.isActive || this.plan.stops.length < 2) {
      return;
    }
    this.cancelActiveTimers();

    if (
      this.status === "finished" ||
      this.currentIndex >= this.plan.stops.length - 1
    ) {
      this.currentIndex = 0;
      this.segmentProgress = 1;
      this.activeTransitionSegment = null;
      this.callbacks.onCameraTarget?.(
        this.computeCameraTargetForTransition(null, this.plan.stops[0]!),
      );
    }

    this.status = "playing";
    this.emitAll();
    this.scheduleNextDwellStep();
  }

  public pause(): void {
    if (!this.isActive) {
      return;
    }
    this.cancelActiveTimers();
    if (this.status === "playing") {
      this.status = "paused";
      this.segmentProgress = 1;
      this.activeTransitionSegment = null;
      this.emitAll();
    }
  }

  public next(): void {
    if (!this.isActive || this.plan.stops.length === 0) {
      return;
    }
    if (this.currentIndex >= this.plan.stops.length - 1) {
      this.cancelActiveTimers();
      this.status = "finished";
      this.emitAll();
      return;
    }

    const wasPlaying = this.status === "playing";
    this.cancelActiveTimers();
    this.transitionToIndex(this.currentIndex + 1, wasPlaying);
  }

  public prev(): void {
    if (!this.isActive || this.plan.stops.length === 0) {
      return;
    }
    if (this.currentIndex <= 0) {
      return;
    }

    const wasPlaying = this.status === "playing";
    this.cancelActiveTimers();
    const targetIndex = this.currentIndex - 1;
    this.currentIndex = targetIndex;
    this.segmentProgress = 1;
    this.activeTransitionSegment = null;
    if (this.status === "finished") {
      this.status = "paused";
    }

    const stop = this.plan.stops[targetIndex]!;
    this.callbacks.onCameraTarget?.(
      this.computeCameraTargetForTransition(null, stop),
    );
    this.emitAll();

    if (wasPlaying) {
      this.scheduleNextDwellStep();
    }
  }

  public jumpTo(index: number): void {
    if (!this.isActive || this.plan.stops.length === 0) {
      return;
    }
    const clamped = Math.max(0, Math.min(this.plan.stops.length - 1, index));
    const wasPlaying = this.status === "playing";
    this.cancelActiveTimers();

    if (clamped === this.currentIndex + 1) {
      this.transitionToIndex(clamped, wasPlaying);
      return;
    }

    this.currentIndex = clamped;
    this.segmentProgress = 1;
    this.activeTransitionSegment = null;
    if (clamped === this.plan.stops.length - 1 && !wasPlaying) {
      this.status = "finished";
    } else if (!wasPlaying) {
      this.status = "paused";
    }

    const stop = this.plan.stops[clamped]!;
    this.callbacks.onCameraTarget?.(
      this.computeCameraTargetForTransition(null, stop),
    );
    this.emitAll();

    if (wasPlaying) {
      if (clamped >= this.plan.stops.length - 1) {
        this.status = "finished";
        this.emitAll();
      } else {
        this.scheduleNextDwellStep();
      }
    }
  }

  public setSpeed(speed: StoryPlaybackSpeed): void {
    this.speed = speed;
    this.callbacks.onStateChange?.();
  }

  public setCinemaMode(enabled: boolean): void {
    this.cinemaMode = enabled;
    this.callbacks.onStateChange?.();
  }

  public toggleCinemaMode(): boolean {
    this.cinemaMode = !this.cinemaMode;
    this.callbacks.onStateChange?.();
    return this.cinemaMode;
  }

  public dispose(): void {
    this.cancelActiveTimers();
    this.isActive = false;
    this.status = "idle";
    this.callbacks = {};
  }

  /**
   * Computes optimal distance-aware camera choreography (zoom, 45° pitch, duration)
   * when flying from `fromStop` to `toStop`.
   */
  public computeCameraTargetForTransition(
    fromStop: StoryRouteStop | null,
    toStop: StoryRouteStop,
  ): CameraTarget {
    const destCoords = toStop.place.geometry.coordinates;
    if (!fromStop) {
      return {
        center: destCoords,
        zoom: 10.5,
        pitch: 45,
        bearing: 0,
        durationMs: 1200,
      };
    }

    const distKm = toStop.segmentDistanceKm;
    const timing = SPEED_TIMINGS[this.speed];
    const baseDuration = timing.arcDurationMs;

    if (distKm >= 2000) {
      return {
        center: destCoords,
        zoom: 5.5,
        pitch: 45,
        bearing: 12,
        durationMs: Math.round(baseDuration * 1.15),
      };
    }
    if (distKm >= 400) {
      return {
        center: destCoords,
        zoom: 7.8,
        pitch: 45,
        bearing: 8,
        durationMs: baseDuration,
      };
    }
    if (distKm >= 30) {
      return {
        center: destCoords,
        zoom: 10.4,
        pitch: 45,
        bearing: 5,
        durationMs: Math.round(baseDuration * 0.9),
      };
    }
    return {
      center: destCoords,
      zoom: 13.0,
      pitch: 45,
      bearing: 0,
      durationMs: Math.round(baseDuration * 0.8),
    };
  }

  private transitionToIndex(nextIndex: number, continuePlayback: boolean): void {
    const prevStop = this.plan.stops[this.currentIndex] ?? null;
    const nextStop = this.plan.stops[nextIndex];
    if (!nextStop) {
      return;
    }

    const segment = this.plan.segments[nextIndex - 1] ?? null;
    this.currentIndex = nextIndex;
    this.activeTransitionSegment = segment;
    this.segmentProgress = segment ? 0 : 1;

    this.callbacks.onCameraTarget?.(
      this.computeCameraTargetForTransition(prevStop, nextStop),
    );
    this.emitAll();

    if (!segment) {
      this.finishTransition(continuePlayback);
      return;
    }

    const startTime = this.now();
    const durationMs = SPEED_TIMINGS[this.speed].arcDurationMs;

    const step = () => {
      if (!this.isActive) {
        this.cancelActiveTimers();
        return;
      }
      const elapsed = this.now() - startTime;
      const rawProgress = Math.min(1, Math.max(0, elapsed / durationMs));
      // Smooth cubic ease-out for cinematic light trail progression
      const eased = 1 - Math.pow(1 - rawProgress, 3);
      this.segmentProgress = eased;
      this.callbacks.onRenderData?.(this.getRenderData());

      if (rawProgress < 1) {
        this.scheduleAnimationFrame(step);
      } else {
        this.rafId = null;
        this.animationStepTimerId = null;
        this.finishTransition(continuePlayback);
      }
    };

    this.scheduleAnimationFrame(step);
  }

  private finishTransition(continuePlayback: boolean): void {
    this.segmentProgress = 1;
    this.activeTransitionSegment = null;

    if (this.currentIndex >= this.plan.stops.length - 1) {
      this.status = "finished";
      this.emitAll();
      return;
    }

    this.emitAll();
    if (continuePlayback && this.status === "playing") {
      this.scheduleNextDwellStep();
    }
  }

  private scheduleNextDwellStep(): void {
    this.cancelActiveTimers();
    if (!this.isActive || this.status !== "playing") {
      return;
    }
    if (this.currentIndex >= this.plan.stops.length - 1) {
      this.status = "finished";
      this.emitAll();
      return;
    }

    const dwellMs = SPEED_TIMINGS[this.speed].dwellDurationMs;
    this.dwellTimerId = setTimeout(() => {
      this.dwellTimerId = null;
      if (!this.isActive || this.status !== "playing") {
        return;
      }
      this.transitionToIndex(this.currentIndex + 1, true);
    }, dwellMs);
  }

  private scheduleAnimationFrame(fn: () => void): void {
    if (typeof requestAnimationFrame === "function") {
      this.rafId = requestAnimationFrame(fn);
    } else {
      this.animationStepTimerId = setTimeout(fn, 16);
    }
  }

  private cancelActiveTimers(): void {
    if (this.rafId !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this.rafId);
      }
      this.rafId = null;
    }
    if (this.dwellTimerId !== null) {
      clearTimeout(this.dwellTimerId);
      this.dwellTimerId = null;
    }
    if (this.animationStepTimerId !== null) {
      clearTimeout(this.animationStepTimerId);
      this.animationStepTimerId = null;
    }
  }

  private sliceCoordinatesByProgress(
    coords: readonly Coordinates[],
    progress: number,
  ): Coordinates[] {
    if (coords.length <= 1) {
      return [...coords];
    }
    const clamped = Math.max(0, Math.min(1, progress));
    if (clamped >= 1) {
      return [...coords];
    }
    const maxIndex = coords.length - 1;
    const exactPos = clamped * maxIndex;
    const baseIdx = Math.floor(exactPos);
    const frac = exactPos - baseIdx;
    const result: Coordinates[] = coords.slice(0, baseIdx + 1);
    const p1 = coords[baseIdx];
    const p2 = coords[Math.min(maxIndex, baseIdx + 1)];
    if (p1 && p2 && frac > 0) {
      result.push([
        Number((p1[0] + (p2[0] - p1[0]) * frac).toFixed(5)),
        Number((p1[1] + (p2[1] - p1[1]) * frac).toFixed(5)),
      ]);
    }
    return result;
  }

  private emitAll(): void {
    this.callbacks.onRenderData?.(this.getRenderData());
    this.callbacks.onStateChange?.();
  }
}
