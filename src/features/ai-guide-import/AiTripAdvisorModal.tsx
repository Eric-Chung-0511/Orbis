import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CloudRain,
  ListChecks,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type {
  AiGuideImportCandidate,
  AiGuideProgressEvent,
  AiTripAdviceResult,
  OllamaConnectionStatus,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface AiTripAdvisorModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

/**
 * Local Ollama Itinerary Deep Advisor Modal (Desktop Studio Only):
 * - Analyzes active filtered stops (e.g. #Day 1 / #Day 2) or full workspace
 * - Suggests optimal order & pacing + weather backup guidance
 * - Provides 1-click "Save to Note" for each place's insider detail tip
 * - Offers OSM-grounded nearby gap-fill stops with 1-click "+ Add to Map"
 */
export function AiTripAdvisorModal({
  isOpen,
  onClose,
}: AiTripAdvisorModalProps) {
  const facade = useWorldMapFacade();
  const {
    translations,
    isReadOnly,
    filteredPlaces,
    places,
    filters,
  } = useWorldMapSnapshot();

  const [status, setStatus] = useState<OllamaConnectionStatus | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [selectedModel, setSelectedModel] = useState("");

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState<AiGuideProgressEvent | null>(null);
  const [advice, setAdvice] = useState<AiTripAdviceResult | null>(null);
  const [recCandidates, setRecCandidates] = useState<AiGuideImportCandidate[]>(
    [],
  );
  const [writtenTipIds, setWrittenTipIds] = useState<Record<string, boolean>>(
    {},
  );
  const [writingTipId, setWritingTipId] = useState<string | null>(null);
  const [addedRecIds, setAddedRecIds] = useState<Record<string, boolean>>({});
  const [addingRecId, setAddingRecId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const probeOllama = useCallback(async () => {
    setIsProbing(true);
    setErrorMessage(null);
    try {
      const res = await facade.probeLocalOllama();
      setStatus(res);
      if (res.selectedModel) {
        setSelectedModel(res.selectedModel);
      } else if (res.models[0]?.name) {
        setSelectedModel(res.models[0].name);
      }
    } finally {
      setIsProbing(false);
    }
  }, [facade]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    void probeOllama();
  }, [isOpen, probeOllama]);

  if (
    !isOpen ||
    isReadOnly ||
    !facade.isLocalAiSupported() ||
    typeof document === "undefined"
  ) {
    return null;
  }

  const targetPlaces = filteredPlaces.length > 0 ? filteredPlaces : places;
  const scopeLabel = filters.tag
    ? `#${filters.tag}`
    : filters.countryCode !== "ALL"
      ? facade.getCountryDisplayName(filters.countryCode)
      : translations["status.all"];

  const handleAnalyze = async () => {
    if (!selectedModel || targetPlaces.length === 0) {
      return;
    }
    setIsAnalyzing(true);
    setErrorMessage(null);
    setProgress({ phase: "extracting", completed: 0, total: 1 });
    try {
      const res = await facade.analyzeItineraryWithOllama({
        model: selectedModel,
        places: targetPlaces,
        activeFilterLabel: scopeLabel,
        onProgress: (evt) => setProgress(evt),
      });
      setAdvice(res);
      setRecCandidates([...res.recommendedCandidates]);
      setWrittenTipIds({});
      setAddedRecIds({});
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Local Ollama itinerary review failed.",
      );
    } finally {
      setIsAnalyzing(false);
      setProgress(null);
    }
  };

  const handleWriteTip = async (placeId: string, tip: string) => {
    setWritingTipId(placeId);
    try {
      await facade.appendAiTipToPlaceNote(placeId, tip);
      setWrittenTipIds((prev) => ({ ...prev, [placeId]: true }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to update place note.",
      );
    } finally {
      setWritingTipId(null);
    }
  };

  const handleAddRecommendedStop = async (candidate: AiGuideImportCandidate) => {
    if (candidate.geocodeCandidates.length === 0) {
      return;
    }
    setAddingRecId(candidate.id);
    try {
      // Preserve active Day tag if user is inspecting e.g. #Day 2
      const activeDayMatch = filters.tag?.match(/day\s*(\d+)/i);
      const inferredDay =
        candidate.suggestedDay ??
        (activeDayMatch ? Number.parseInt(activeDayMatch[1]!, 10) : undefined);

      await facade.commitAiGuideImportCandidates([
        {
          ...candidate,
          selected: true,
          ...(inferredDay !== undefined ? { suggestedDay: inferredDay } : {}),
        },
      ]);
      setAddedRecIds((prev) => ({ ...prev, [candidate.id]: true }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to pin recommended stop.",
      );
    } finally {
      setAddingRecId(null);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={translations["aiAdvisor.modalTitle"]}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isAnalyzing) {
          onClose();
        }
      }}
      className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm`}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-violet-400/35 bg-slate-900/98 shadow-2xl ring-1 ring-white/10">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-violet-400/40 bg-violet-500/20 text-violet-300">
                <Sparkles className="h-4 w-4" />
              </div>
              <h2 className="truncate text-sm font-bold text-white">
                {translations["aiAdvisor.modalTitle"]}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {translations["aiAdvisor.modalSubtitle"]}
            </p>
          </div>
          <button
            type="button"
            disabled={isAnalyzing}
            onClick={onClose}
            aria-label={translations["editor.closeAria"]}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Status + Model + Scope Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/60 px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-200">
              {facade.t("aiAdvisor.scopeSummary", {
                scope: scopeLabel,
                count: targetPlaces.length,
              })}
            </span>
            <button
              type="button"
              disabled={isProbing || isAnalyzing}
              onClick={() => void probeOllama()}
              className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:text-white"
              title={translations["aiGuide.refreshModels"]}
            >
              <RefreshCw className={`h-3 w-3 ${isProbing ? "animate-spin" : ""}`} />
            </button>
          </div>

          {status?.available && status.models.length > 0 && (
            <select
              value={selectedModel}
              disabled={isAnalyzing}
              onChange={(event) => {
                setSelectedModel(event.target.value);
                facade.setPreferredOllamaModel(event.target.value);
              }}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-slate-100 outline-none focus:border-violet-400"
            >
              {status.models.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                  {m.parameterSize ? ` (${m.parameterSize})` : ""}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {!status?.available && !isProbing && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>{translations["aiGuide.offlineHelp"]}</span>
            </div>
          )}

          {errorMessage && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/45 bg-rose-500/12 p-3 text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          {isAnalyzing && progress && (
            <div className="flex items-center gap-2.5 rounded-xl border border-violet-400/35 bg-violet-500/12 px-3.5 py-3 text-violet-100">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-300" />
              <span>
                {progress.phase === "extracting"
                  ? facade.t("aiAdvisor.analyzingPhase", {
                      model: selectedModel,
                    })
                  : facade.t("aiAdvisor.geocodingRecsPhase", {
                      completed: Math.min(progress.completed + 1, progress.total),
                      total: progress.total,
                      name: progress.currentItemName ?? "",
                    })}
              </span>
            </div>
          )}

          {!advice && !isAnalyzing && (
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <div className="flex flex-wrap gap-1.5">
                {targetPlaces.map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200"
                  >
                    <MapPin className="h-3 w-3 text-amber-300" />
                    <span>{p.properties.title}</span>
                  </span>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                {translations["aiAdvisor.modalSubtitle"]}
              </p>
            </div>
          )}

          {advice && !isAnalyzing && (
            <div data-testid="ai-trip-advisor-results" className="space-y-4">
              {/* Overview & Pacing */}
              {advice.summary && (
                <div className="rounded-xl border border-violet-400/30 bg-violet-950/25 p-3.5">
                  <h3 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-violet-300">
                    {translations["aiAdvisor.summaryTitle"]}
                  </h3>
                  <p className="leading-relaxed text-slate-100">
                    {advice.summary}
                  </p>
                </div>
              )}

              {advice.scheduleAdvice.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/65 p-3.5">
                  <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                    <ListChecks className="h-3.5 w-3.5" />
                    <span>{translations["aiAdvisor.scheduleTitle"]}</span>
                  </h3>
                  <ol className="space-y-1.5 text-slate-200">
                    {advice.scheduleAdvice.map((line, idx) => (
                      <li key={idx} className="leading-relaxed">
                        <span className="mr-1.5 font-mono font-bold text-sky-400">
                          {idx + 1}.
                        </span>
                        {line}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {advice.weatherAdvice && (
                <div className="flex items-start gap-2.5 rounded-xl border border-cyan-400/30 bg-cyan-950/20 p-3">
                  <CloudRain className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
                  <div>
                    <h3 className="text-[11px] font-bold text-cyan-200">
                      {translations["aiAdvisor.weatherTitle"]}
                    </h3>
                    <p className="mt-0.5 leading-relaxed text-slate-200">
                      {advice.weatherAdvice}
                    </p>
                  </div>
                </div>
              )}

              {/* Per-Place Insider Tips with 1-click Save to Note */}
              {advice.placeTips.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    {translations["aiAdvisor.placeTipsTitle"]}
                  </h3>
                  <ul className="space-y-2">
                    {advice.placeTips.map((item, idx) => {
                      const matchedId = item.matchedPlaceId ?? null;
                      const written = matchedId ? Boolean(writtenTipIds[matchedId]) : false;
                      return (
                        <li
                          key={`${item.placeTitle}-${idx}`}
                          className="rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-white">
                              {item.placeTitle}
                            </span>
                            {matchedId && (
                              <button
                                type="button"
                                data-testid={`ai-advisor-write-tip-${matchedId}`}
                                disabled={written || writingTipId === matchedId}
                                onClick={() =>
                                  void handleWriteTip(matchedId, item.tip)
                                }
                                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition ${
                                  written
                                    ? "border border-emerald-400/40 bg-emerald-500/20 text-emerald-200"
                                    : "border border-emerald-400/40 bg-emerald-500/12 text-emerald-100 hover:bg-emerald-500/25"
                                }`}
                              >
                                {writingTipId === matchedId ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : written ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                <span>
                                  {written
                                    ? translations["aiAdvisor.writtenToNoteBadge"]
                                    : translations["aiAdvisor.writeToNoteAction"]}
                                </span>
                              </button>
                            )}
                          </div>
                          <p className="mt-1 leading-relaxed text-slate-300">
                            {item.tip}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* OSM-Verified Gap-Fill Recommended Stops */}
              {recCandidates.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                    {translations["aiAdvisor.recommendedStopsTitle"]}
                  </h3>
                  <ul className="space-y-2">
                    {recCandidates.map((cand) => {
                      const activeHit =
                        cand.geocodeCandidates[cand.selectedCandidateIndex] ??
                        cand.geocodeCandidates[0] ??
                        null;
                      const isAdded = Boolean(addedRecIds[cand.id]);
                      return (
                        <li
                          key={cand.id}
                          className="space-y-1.5 rounded-xl border border-emerald-500/25 bg-emerald-950/15 p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-white">
                                  {cand.name}
                                </span>
                                {cand.suggestedDay !== undefined && (
                                  <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-mono text-[10px] text-violet-200">
                                    Day {cand.suggestedDay}
                                  </span>
                                )}
                                {cand.duplicatePlaceId && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                                    <CheckCircle2 className="h-3 w-3" />
                                    <span>
                                      {translations["aiGuide.alreadySavedTag"]}
                                    </span>
                                  </span>
                                )}
                              </div>
                              {cand.note && (
                                <p className="mt-0.5 text-[11px] text-slate-300">
                                  {cand.note}
                                </p>
                              )}
                            </div>

                            {activeHit && !cand.duplicatePlaceId && (
                              <button
                                type="button"
                                disabled={isAdded || addingRecId === cand.id}
                                onClick={() =>
                                  void handleAddRecommendedStop(cand)
                                }
                                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                                  isAdded
                                    ? "border border-emerald-400/40 bg-emerald-500/25 text-emerald-100"
                                    : "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                                }`}
                              >
                                {addingRecId === cand.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : isAdded ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                <span>
                                  {isAdded
                                    ? translations["aiAdvisor.addedToTripBadge"]
                                    : translations["aiAdvisor.addToTripAction"]}
                                </span>
                              </button>
                            )}
                          </div>

                          {cand.geocodeCandidates.length > 1 ? (
                            <select
                              value={cand.selectedCandidateIndex}
                              onChange={(event) => {
                                const nextIdx = Number(event.target.value);
                                setRecCandidates((prev) =>
                                  prev.map((c) =>
                                    c.id === cand.id
                                      ? { ...c, selectedCandidateIndex: nextIdx }
                                      : c,
                                  ),
                                );
                              }}
                              className="w-full rounded-lg border border-amber-400/35 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none"
                            >
                              {cand.geocodeCandidates.map((hit, idx) => (
                                <option key={hit.id} value={idx}>
                                  [{hit.countryCode}] {hit.title} —{" "}
                                  {hit.subtitle ||
                                    `${hit.lat.toFixed(4)}, ${hit.lng.toFixed(4)}`}
                                </option>
                              ))}
                            </select>
                          ) : activeHit ? (
                            <p className="flex items-center gap-1 text-[11px] text-slate-400">
                              <MapPin className="h-3 w-3 shrink-0 text-sky-400" />
                              <span className="truncate">
                                [{activeHit.countryCode}] {activeHit.title}
                                {activeHit.subtitle
                                  ? ` · ${activeHit.subtitle}`
                                  : ""}
                              </span>
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-500">
                              {translations["aiGuide.statusNotFound"]}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/80 px-5 py-3">
          <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{translations["aiGuide.privacyFooter"]}</span>
          </span>
          <button
            type="button"
            data-testid="ai-trip-advisor-run-button"
            disabled={
              !status?.available ||
              !selectedModel ||
              isAnalyzing ||
              targetPlaces.length === 0
            }
            onClick={() => void handleAnalyze()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-500 px-4 py-2 text-xs font-semibold text-white shadow-lg transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isAnalyzing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{translations["aiAdvisor.analyzeAction"]}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
