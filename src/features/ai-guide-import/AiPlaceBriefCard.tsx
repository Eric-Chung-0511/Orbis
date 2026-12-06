import { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  Compass,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import type {
  AiPlaceDetailBrief,
  Coordinates,
  PlaceCategory,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

export interface AiPlaceBriefCardProps {
  readonly placeId?: string | null;
  readonly title: string;
  readonly address?: string;
  readonly city?: string;
  readonly countryCode?: string;
  readonly category?: PlaceCategory;
  readonly existingNote?: string;
  readonly coordinates?: Coordinates;
}

/**
 * Ultra-thin on-demand single-place Local Ollama AI Travel Detail widget.
 * Strictly hidden in read-only (`viewer`) and mobile (`pwa`) modes.
 */
export function AiPlaceBriefCard({
  placeId,
  title,
  address,
  city,
  countryCode,
  category,
  existingNote,
  coordinates,
}: AiPlaceBriefCardProps) {
  const facade = useWorldMapFacade();
  const { isReadOnly, translations } = useWorldMapSnapshot();

  const [brief, setBrief] = useState<AiPlaceDetailBrief | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [savedToNote, setSavedToNote] = useState(false);

  // Reset card state whenever the user switches to a different place
  useEffect(() => {
    setBrief(null);
    setErrorMessage(null);
    setSavedToNote(false);
  }, [placeId, title]);

  if (isReadOnly || !facade.isLocalAiSupported() || !title.trim()) {
    return null;
  }

  const handleGenerate = async (forceRefresh = false) => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const result = await facade.enrichPlaceWithOllama({
        title,
        address,
        city,
        countryCode,
        category,
        existingNote,
        coordinates,
        forceRefresh,
      });
      setBrief(result);
      setSavedToNote(false);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to connect to local Ollama on localhost:11434.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveToNote = async () => {
    if (!placeId || !brief) {
      return;
    }
    setIsSavingNote(true);
    try {
      const summaryLines = [
        brief.overview,
        ...brief.highlights.map((h) => `• ${h}`),
        brief.transitAndTimingTip ? `交通／時段：${brief.transitAndTimingTip}` : "",
        brief.nearbyPairingTip ? `順遊建議：${brief.nearbyPairingTip}` : "",
      ].filter((line) => line.length > 0);
      await facade.appendAiTipToPlaceNote(placeId, summaryLines.join("\n"));
      setSavedToNote(true);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to save note.",
      );
    } finally {
      setIsSavingNote(false);
    }
  };

  if (!brief && !isLoading) {
    return (
      <div className="space-y-1.5">
        <button
          type="button"
          data-testid="ai-place-brief-trigger"
          onClick={() => void handleGenerate(false)}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-violet-400/40 bg-violet-500/12 px-3 py-2 text-xs font-semibold text-violet-100 transition hover:border-violet-400/65 hover:bg-violet-500/22 hover:text-white"
        >
          <Sparkles className="h-3.5 w-3.5 text-violet-300" />
          <span>{translations["aiPlaceBrief.triggerButton"]}</span>
        </button>
        {errorMessage && (
          <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="ai-place-brief-card"
      className="space-y-2.5 rounded-xl border border-violet-400/35 bg-violet-950/25 p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-violet-200">
          <Sparkles className="h-3.5 w-3.5 text-violet-300" />
          <span>{translations["aiPlaceBrief.title"]}</span>
          {brief?.modelUsed && (
            <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-mono text-[9px] text-violet-200">
              {brief.modelUsed}
            </span>
          )}
        </span>
        {!isLoading && (
          <button
            type="button"
            onClick={() => void handleGenerate(true)}
            title={translations["aiPlaceBrief.refreshAction"]}
            className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 py-2 text-violet-200">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" />
          <span>{translations["aiPlaceBrief.loading"]}</span>
        </div>
      ) : brief ? (
        <div className="space-y-2 text-[11px] leading-relaxed text-slate-200">
          {brief.overview && <p>{brief.overview}</p>}

          {brief.highlights.length > 0 && (
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                {translations["aiPlaceBrief.highlightsLabel"]}
              </span>
              <ul className="mt-1 space-y-0.5 text-slate-200">
                {brief.highlights.map((item, idx) => (
                  <li key={idx}>• {item}</li>
                ))}
              </ul>
            </div>
          )}

          {brief.transitAndTimingTip && (
            <div className="flex items-start gap-1.5 rounded-lg bg-slate-950/60 px-2.5 py-1.5 text-slate-300">
              <Clock className="mt-0.5 h-3 w-3 shrink-0 text-sky-400" />
              <div>
                <span className="font-semibold text-sky-200">
                  {translations["aiPlaceBrief.timingLabel"]}：
                </span>
                {brief.transitAndTimingTip}
              </div>
            </div>
          )}

          {brief.nearbyPairingTip && (
            <div className="flex items-start gap-1.5 rounded-lg bg-slate-950/60 px-2.5 py-1.5 text-slate-300">
              <Compass className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
              <div>
                <span className="font-semibold text-emerald-200">
                  {translations["aiPlaceBrief.pairingLabel"]}：
                </span>
                {brief.nearbyPairingTip}
              </div>
            </div>
          )}

          {placeId && (
            <button
              type="button"
              data-testid="ai-place-brief-save-note"
              disabled={isSavingNote || savedToNote}
              onClick={() => void handleSaveToNote()}
              className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                savedToNote
                  ? "border border-emerald-400/40 bg-emerald-500/20 text-emerald-200"
                  : "border border-emerald-400/40 bg-emerald-500/15 text-emerald-100 hover:bg-emerald-500/25"
              }`}
            >
              {isSavingNote ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : savedToNote ? (
                <Check className="h-3 w-3" />
              ) : (
                <Plus className="h-3 w-3" />
              )}
              <span>
                {savedToNote
                  ? translations["aiPlaceBrief.savedToNoteBadge"]
                  : translations["aiPlaceBrief.saveToNoteAction"]}
              </span>
            </button>
          )}

          <p className="text-[10px] text-slate-400">{brief.caveat}</p>
        </div>
      ) : null}

      {errorMessage && (
        <p className="text-[11px] text-rose-300">{errorMessage}</p>
      )}
    </div>
  );
}
