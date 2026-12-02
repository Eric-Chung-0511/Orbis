import { useEffect, useState } from "react";
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Link2,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { MarkdownPreview } from "../../components/MarkdownPreview.tsx";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type { StoryPlaybackSpeed } from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

const SPEEDS: readonly StoryPlaybackSpeed[] = ["slow", "normal", "fast"];

/**
 * Cinematic Trip Route / Story Mode overlay (Stage 10B).
 * Ultra-thin React 19 view communicating strictly via WorldMapFacade.
 * Available in both `studio` and `viewer` modes.
 */
export function StoryModeOverlay() {
  const facade = useWorldMapFacade();
  const { story, translations } = useWorldMapSnapshot();
  const [resolvedImages, setResolvedImages] = useState<Record<string, string>>(
    {},
  );
  const [copiedShareToast, setCopiedShareToast] = useState<string | null>(null);

  const currentStop = story.currentStop;
  const currentPlace = currentStop?.place ?? null;

  // Resolve local photo thumbnails for the active stop (when present)
  useEffect(() => {
    const refs = currentPlace?.properties.images ?? [];
    if (!story.isActive || refs.length === 0) {
      setResolvedImages({});
      return;
    }

    let cancelled = false;
    void Promise.all(
      refs
        .slice(0, 4)
        .map(
          async (ref) =>
            [ref, await facade.resolveMediaPreviewUrl(ref)] as const,
        ),
    ).then((entries) => {
      if (cancelled) {
        return;
      }
      const next: Record<string, string> = {};
      for (const [ref, url] of entries) {
        if (url) {
          next[ref] = url;
        }
      }
      setResolvedImages(next);
    });

    return () => {
      cancelled = true;
    };
  }, [facade, story.isActive, currentPlace?.id, currentPlace?.properties.images]);

  // Story keyboard shortcuts: Space (Play/Pause), Left/Right (Prev/Next), Escape (Exit)
  useEffect(() => {
    if (!story.isActive) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        facade.exitStoryMode();
      } else if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        if (story.status === "playing") {
          facade.storyPause();
        } else {
          facade.storyPlay();
        }
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        facade.storyNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        facade.storyPrev();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [facade, story.isActive, story.status]);

  useEffect(() => {
    if (!copiedShareToast) {
      return;
    }
    const timer = setTimeout(() => setCopiedShareToast(null), 2600);
    return () => clearTimeout(timer);
  }, [copiedShareToast]);

  if (!story.isActive || !currentStop || !currentPlace) {
    return null;
  }

  const props = currentPlace.properties;
  const totalStops = story.stops.length;
  const isPlaying = story.status === "playing";
  const isFinished = story.status === "finished";

  const handleCopyShareParams = async () => {
    const query = facade.getStoryShareQueryString();
    const shareText =
      typeof window !== "undefined" &&
      window.location?.origin &&
      window.location.origin !== "null"
        ? `${window.location.origin}${window.location.pathname}${query}`
        : query;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareText);
      }
    } catch {
      // Fallback silently to showing the query toast
    }
    setCopiedShareToast(query);
  };

  return (
    <>
      {/* Floating Story Narrative Card (z-30, docked lower-left so map center stays unobstructed) */}
      <aside
        data-testid="story-narrative-card"
        className={`absolute bottom-24 left-5 ${UI_Z_INDEX.TOP_TOOLBAR} w-[min(23rem,calc(100vw-2.5rem))] rounded-2xl border border-amber-400/40 bg-slate-950/92 p-4 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-bold text-amber-200 ring-1 ring-amber-400/40">
              <Film className="h-3 w-3 text-amber-300" />
              {facade.t("story.stopCounter", {
                current: currentStop.stopNumber,
                total: totalStops,
              })}
            </span>

            {props.tripDay !== undefined && (
              <span className="rounded-full bg-sky-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-200 ring-1 ring-sky-400/35">
                {facade.t("story.dayBadge", { day: props.tripDay })}
              </span>
            )}
          </div>

          {props.visitedDate && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400">
              <Calendar className="h-3 w-3 text-emerald-400" />
              {props.visitedDate}
            </span>
          )}
        </div>

        <h2 className="mt-2.5 text-lg font-bold tracking-tight text-white">
          {props.title}
        </h2>

        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-300">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
          <span className="truncate">
            {props.city}, {facade.getCountryDisplayName(props.countryCode)} (
            {props.countryCode})
          </span>
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-medium text-amber-200">
            <Navigation className="h-3 w-3 text-amber-400" />
            {currentStop.index === 0
              ? translations["story.startStopLabel"]
              : facade.t("story.segmentDistance", {
                  km: currentStop.segmentDistanceKm.toLocaleString(),
                })}
          </span>
          <span className="ml-auto font-mono font-semibold text-cyan-300">
            {facade.t("story.totalDistance", {
              km: currentStop.cumulativeDistanceKm.toLocaleString(),
            })}
          </span>
        </div>

        {props.markdownNote.trim().length > 0 && (
          <div className="mt-3 max-h-28 overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-900/60 p-2.5 text-xs">
            <MarkdownPreview
              content={props.markdownNote}
              emptyMessage=""
            />
          </div>
        )}

        {Object.keys(resolvedImages).length > 0 && (
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {Object.entries(resolvedImages).map(([ref, url]) => (
              <img
                key={ref}
                src={url}
                alt={props.title}
                className="h-16 w-full rounded-lg border border-slate-800 object-cover"
              />
            ))}
          </div>
        )}
      </aside>

      {/* Copied Story Share Link Toast */}
      {copiedShareToast && (
        <div
          className={`pointer-events-none absolute bottom-24 left-1/2 ${UI_Z_INDEX.TOOLTIPS_AND_TOASTS} flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-emerald-400/50 bg-slate-950/95 px-3.5 py-1.5 text-xs font-medium text-emerald-200 shadow-xl backdrop-blur-md`}
        >
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          <span>
            {facade.t("story.shareLinkCopied", { query: copiedShareToast })}
          </span>
        </div>
      )}

      {/* Bottom Story Playback Control Bar (z-30) */}
      <div
        data-testid="story-playback-bar"
        className={`absolute bottom-5 left-1/2 ${UI_Z_INDEX.TOP_TOOLBAR} w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-slate-700/85 bg-slate-950/94 px-4 py-2.5 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Transport controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={story.currentIndex <= 0}
              onClick={() => facade.storyPrev()}
              title={translations["story.prevButton"]}
              aria-label={translations["story.prevButton"]}
              className="rounded-xl border border-slate-700/80 bg-slate-900 p-2 text-slate-200 transition hover:bg-slate-800 hover:text-white disabled:opacity-35"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (isPlaying) {
                  facade.storyPause();
                } else {
                  facade.storyPlay();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950 shadow-lg transition hover:bg-amber-300"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  <span>{translations["story.pauseButton"]}</span>
                </>
              ) : isFinished ? (
                <>
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{translations["story.replayButton"]}</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>{translations["story.playButton"]}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={story.currentIndex >= totalStops - 1}
              onClick={() => facade.storyNext()}
              title={translations["story.nextButton"]}
              aria-label={translations["story.nextButton"]}
              className="rounded-xl border border-slate-700/80 bg-slate-900 p-2 text-slate-200 transition hover:bg-slate-800 hover:text-white disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Clickable Stop Progress Nodes or Scrubber */}
          <div className="flex min-w-[8rem] flex-1 items-center gap-1 overflow-x-auto px-1">
            {totalStops <= 16 ? (
              <div className="flex w-full items-center justify-between gap-1">
                {story.stops.map((stop) => {
                  const isCurrent = stop.index === story.currentIndex;
                  const isVisited = stop.index < story.currentIndex;
                  return (
                    <button
                      key={stop.place.id}
                      type="button"
                      title={`${stop.stopNumber}. ${stop.place.properties.title}`}
                      onClick={() => facade.storyJumpTo(stop.index)}
                      className={`flex h-6 min-w-6 items-center justify-center rounded-full font-mono text-[10px] font-bold transition ${
                        isCurrent
                          ? "scale-110 bg-amber-400 text-slate-950 ring-2 ring-amber-200/70"
                          : isVisited
                            ? "bg-cyan-500/30 text-cyan-200 hover:bg-cyan-500/50"
                            : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white"
                      }`}
                    >
                      {stop.stopNumber}
                    </button>
                  );
                })}
              </div>
            ) : (
              <input
                type="range"
                min={0}
                max={totalStops - 1}
                step={1}
                value={story.currentIndex}
                onChange={(event) =>
                  facade.storyJumpTo(Number(event.target.value))
                }
                aria-label={translations["story.enterButton"]}
                className="h-1.5 w-full cursor-pointer accent-amber-400"
              />
            )}
          </div>

          {/* Speed Selector */}
          <div className="flex items-center rounded-xl border border-slate-700/80 bg-slate-900 p-0.5 text-[11px]">
            {SPEEDS.map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => facade.setStorySpeed(spd)}
                className={`rounded-lg px-2 py-1 font-medium transition ${
                  story.speed === spd
                    ? "bg-amber-500/25 text-amber-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {spd === "slow"
                  ? translations["story.speedSlow"]
                  : spd === "normal"
                    ? translations["story.speedNormal"]
                    : translations["story.speedFast"]}
              </button>
            ))}
          </div>

          {/* Cinema Mode, Copy Share Link & Exit */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => facade.toggleStoryCinemaMode()}
              title={
                story.cinemaMode
                  ? translations["story.cinemaModeOff"]
                  : translations["story.cinemaModeOn"]
              }
              className="rounded-xl border border-slate-700/80 bg-slate-900 p-2 text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              {story.cinemaMode ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleCopyShareParams()}
              title={translations["story.copyShareLink"]}
              className="inline-flex items-center gap-1 rounded-xl border border-sky-400/35 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/25"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span className="hidden md:inline">
                {translations["story.copyShareLink"]}
              </span>
            </button>

            <button
              type="button"
              onClick={() => facade.exitStoryMode()}
              title={translations["story.exitButton"]}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:bg-rose-500/25 hover:text-rose-100"
            >
              <X className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {translations["story.exitButton"]}
              </span>
            </button>
          </div>
        </div>

        <p className="mt-1.5 text-center text-[10px] text-slate-500">
          {translations["story.shortcutsHint"]}
        </p>
      </div>
    </>
  );
}
