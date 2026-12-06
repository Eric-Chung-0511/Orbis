import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  ImagePlus,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type {
  AiGuideImportCandidate,
  AiGuideProgressEvent,
  OllamaConnectionStatus,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface AiGuideImportModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

interface AttachedScreenshot {
  readonly id: string;
  readonly name: string;
  readonly previewUrl: string;
  readonly base64: string;
}

const MAX_ATTACHED_IMAGES = 4;
const MAX_IMAGE_EDGE_PX = 1600;

/**
 * Resizes large screenshots locally in the browser canvas (max 1600px) so
 * local VLM inference stays fast while preserving sharp CJK/Latin typography.
 */
async function encodeScreenshotForLocalVlm(
  file: File,
): Promise<{ readonly previewUrl: string; readonly base64: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });

  if (typeof Image === "undefined" || typeof document === "undefined") {
    const base64 = dataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
    return { previewUrl: dataUrl, base64 };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const longest = Math.max(img.width, img.height);
      const scale = longest > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / longest : 1;
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        const rawBase64 = dataUrl.replace(
          /^data:image\/[a-zA-Z0-9.+-]+;base64,/,
          "",
        );
        resolve({ previewUrl: dataUrl, base64: rawBase64 });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const jpegUrl = canvas.toDataURL("image/jpeg", 0.88);
      const base64 = jpegUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      resolve({ previewUrl: jpegUrl, base64 });
    };
    img.onerror = () => {
      const rawBase64 = dataUrl.replace(
        /^data:image\/[a-zA-Z0-9.+-]+;base64,/,
        "",
      );
      resolve({ previewUrl: dataUrl, base64: rawBase64 });
    };
    img.src = dataUrl;
  });
}

export function AiGuideImportModal({
  isOpen,
  onClose,
}: AiGuideImportModalProps) {
  const facade = useWorldMapFacade();
  const { translations, isReadOnly } = useWorldMapSnapshot();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<"input" | "review">("input");
  const [status, setStatus] = useState<OllamaConnectionStatus | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>("");

  const [guideText, setGuideText] = useState("");
  const [regionHint, setRegionHint] = useState("");
  const [screenshots, setScreenshots] = useState<AttachedScreenshot[]>([]);

  const [isExtracting, setIsExtracting] = useState(false);
  const [progress, setProgress] = useState<AiGuideProgressEvent | null>(null);
  const [detectedRegion, setDetectedRegion] = useState("");
  const [candidates, setCandidates] = useState<AiGuideImportCandidate[]>([]);
  const [retryInputs, setRetryInputs] = useState<Record<string, string>>({});
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const [isCommitting, setIsCommitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const probeOllama = useCallback(async () => {
    setIsProbing(true);
    setErrorMessage(null);
    try {
      const result = await facade.probeLocalOllama();
      setStatus(result);
      if (result.selectedModel) {
        setSelectedModel(result.selectedModel);
      } else if (result.models[0]?.name) {
        setSelectedModel(result.models[0].name);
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

  const appendImageFiles = useCallback(async (files: readonly File[]) => {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) {
      return;
    }
    setErrorMessage(null);
    const nextItems: AttachedScreenshot[] = [];
    for (const file of imageFiles.slice(0, MAX_ATTACHED_IMAGES)) {
      try {
        const encoded = await encodeScreenshotForLocalVlm(file);
        nextItems.push({
          id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name || "screenshot.jpg",
          previewUrl: encoded.previewUrl,
          base64: encoded.base64,
        });
      } catch {
        // Ignore unreadable image entries safely
      }
    }
    setScreenshots((prev) =>
      [...prev, ...nextItems].slice(0, MAX_ATTACHED_IMAGES),
    );
  }, []);

  if (!isOpen || isReadOnly || !facade.isLocalAiSupported() || typeof document === "undefined") {
    return null;
  }

  const activeModelInfo =
    status?.models.find((m) => m.name === selectedModel) ?? null;

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    void appendImageFiles(files);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files ?? []);
    void appendImageFiles(files);
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          pastedImages.push(file);
        }
      }
    }
    if (pastedImages.length > 0) {
      event.preventDefault();
      void appendImageFiles(pastedImages);
    }
  };

  const handleExtract = async () => {
    if (!selectedModel || (!guideText.trim() && screenshots.length === 0)) {
      return;
    }
    setIsExtracting(true);
    setErrorMessage(null);
    setProgress({ phase: "extracting", completed: 0, total: 1 });

    try {
      const result = await facade.extractTravelGuideWithOllama({
        model: selectedModel,
        text: guideText,
        imagesBase64: screenshots.map((s) => s.base64),
        regionHint: regionHint.trim() || undefined,
        onProgress: (evt) => setProgress(evt),
      });
      setDetectedRegion(result.regionContext);
      setCandidates([...result.candidates]);
      const initialRetryMap: Record<string, string> = {};
      for (const item of result.candidates) {
        initialRetryMap[item.id] = item.areaHint
          ? `${item.areaHint} ${item.name}`
          : item.name;
      }
      setRetryInputs(initialRetryMap);
      setStep("review");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Local Ollama extraction failed. Please check Ollama status and retry.",
      );
    } finally {
      setIsExtracting(false);
      setProgress(null);
    }
  };

  const handleRetryGeocode = async (candidateId: string) => {
    const queryText = (retryInputs[candidateId] ?? "").trim();
    if (!queryText) {
      return;
    }
    setRetryingId(candidateId);
    try {
      const hits = await facade.retryAiGuideCandidateGeocode(
        queryText,
        detectedRegion || regionHint.trim() || undefined,
      );
      setCandidates((prev) =>
        prev.map((item) => {
          if (item.id !== candidateId) {
            return item;
          }
          const geocodeStatus =
            hits.length === 0
              ? "not_found"
              : hits.length === 1
                ? "matched"
                : "ambiguous";
          return {
            ...item,
            geocodeStatus,
            geocodeCandidates: hits,
            selectedCandidateIndex: 0,
            selected: hits.length > 0,
          };
        }),
      );
    } finally {
      setRetryingId(null);
    }
  };

  const handleCommit = async () => {
    setIsCommitting(true);
    setErrorMessage(null);
    try {
      await facade.commitAiGuideImportCandidates(candidates);
      setStep("input");
      setGuideText("");
      setScreenshots([]);
      setCandidates([]);
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to save places.",
      );
    } finally {
      setIsCommitting(false);
    }
  };

  const selectedReadyCount = candidates.filter(
    (item) => item.selected && item.geocodeCandidates.length > 0,
  ).length;
  const matchedCount = candidates.filter(
    (item) => item.geocodeStatus === "matched",
  ).length;
  const ambiguousCount = candidates.filter(
    (item) => item.geocodeStatus === "ambiguous",
  ).length;
  const notFoundCount = candidates.filter(
    (item) => item.geocodeStatus === "not_found",
  ).length;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={translations["aiGuide.modalTitle"]}
      onPaste={handlePaste}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isExtracting && !isCommitting) {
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
                {translations["aiGuide.modalTitle"]}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {translations["aiGuide.modalSubtitle"]}
            </p>
          </div>
          <button
            type="button"
            disabled={isExtracting || isCommitting}
            onClick={onClose}
            aria-label={translations["editor.closeAria"]}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Local Ollama Connection & Model Selector Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/60 px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span
              data-testid="ai-guide-ollama-status"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                status?.available
                  ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                  : "border-amber-400/40 bg-amber-500/15 text-amber-200"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  status?.available ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              <span>
                {status?.available
                  ? translations["aiGuide.statusConnected"]
                  : translations["aiGuide.statusOffline"]}
              </span>
            </span>
            <button
              type="button"
              disabled={isProbing || isExtracting}
              onClick={() => void probeOllama()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${isProbing ? "animate-spin" : ""}`}
              />
              <span>{translations["aiGuide.refreshModels"]}</span>
            </button>
          </div>

          {status?.available && status.models.length > 0 && (
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-slate-400">
                {translations["aiGuide.modelLabel"]}
              </label>
              <select
                data-testid="ai-guide-model-select"
                value={selectedModel}
                disabled={isExtracting}
                onChange={(event) => {
                  const nextModel = event.target.value;
                  setSelectedModel(nextModel);
                  facade.setPreferredOllamaModel(nextModel);
                }}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-slate-100 outline-none focus:border-violet-400"
              >
                {status.models.map((model) => (
                  <option key={model.name} value={model.name}>
                    {model.name}
                    {model.parameterSize ? ` (${model.parameterSize})` : ""}
                  </option>
                ))}
              </select>
              {activeModelInfo && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                    activeModelInfo.supportsVision
                      ? "bg-violet-500/20 text-violet-200"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {activeModelInfo.supportsVision && (
                    <Eye className="h-3 w-3 text-violet-300" />
                  )}
                  <span>
                    {activeModelInfo.supportsVision
                      ? translations["aiGuide.visionBadge"]
                      : translations["aiGuide.textOnlyBadge"]}
                  </span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Main Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!status?.available && !isProbing && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <p>{translations["aiGuide.offlineHelp"]}</p>
                {status?.errorMessage && (
                  <p className="font-mono text-[10px] text-amber-300/80">
                    {status.errorMessage}
                  </p>
                )}
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/45 bg-rose-500/12 p-3 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          {step === "input" ? (
            <div className="space-y-4">
              {/* Optional Region Hint */}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["aiGuide.regionHintLabel"]}
                </label>
                <input
                  type="text"
                  value={regionHint}
                  disabled={isExtracting}
                  onChange={(event) => setRegionHint(event.target.value)}
                  placeholder={translations["aiGuide.regionHintPlaceholder"]}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-violet-400"
                />
              </div>

              {/* Guide Textarea */}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["aiGuide.textLabel"]}
                </label>
                <textarea
                  rows={5}
                  data-testid="ai-guide-text-input"
                  value={guideText}
                  disabled={isExtracting}
                  onChange={(event) => setGuideText(event.target.value)}
                  placeholder={translations["aiGuide.textPlaceholder"]}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2.5 text-xs leading-relaxed text-slate-100 placeholder-slate-500 outline-none focus:border-violet-400"
                />
              </div>

              {/* Screenshot Dropzone + Cmd+V Paste */}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["aiGuide.imagesLabel"]}
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleFileChange}
                  className="hidden"
                />
                <div
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-700 bg-slate-950/60 px-4 py-5 text-center transition hover:border-violet-400/60 hover:bg-violet-500/5"
                >
                  <ImagePlus className="h-5 w-5 text-violet-300" />
                  <p className="text-xs text-slate-300">
                    {translations["aiGuide.imagesDropHint"]}
                  </p>
                </div>

                {screenshots.length > 0 && (
                  <div className="mt-2.5 grid grid-cols-4 gap-2">
                    {screenshots.map((shot) => (
                      <div
                        key={shot.id}
                        className="group relative overflow-hidden rounded-lg border border-slate-700 bg-slate-950"
                      >
                        <img
                          src={shot.previewUrl}
                          alt={shot.name}
                          className="h-20 w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setScreenshots((prev) =>
                              prev.filter((item) => item.id !== shot.id),
                            );
                          }}
                          className="absolute top-1 right-1 rounded-full bg-slate-950/85 p-1 text-slate-300 hover:text-rose-300"
                          aria-label={translations["editor.closeAria"]}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {screenshots.length > 0 &&
                  activeModelInfo &&
                  !activeModelInfo.supportsVision && (
                    <p className="mt-2 text-[11px] text-amber-300">
                      {translations["aiGuide.imagesVisionWarn"]}
                    </p>
                  )}
              </div>

              {/* Live Progress Indicator */}
              {isExtracting && progress && (
                <div className="flex items-center gap-2.5 rounded-xl border border-violet-400/35 bg-violet-500/12 px-3.5 py-2.5 text-xs text-violet-100">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-300" />
                  <span>
                    {progress.phase === "extracting"
                      ? facade.t("aiGuide.extractingPhase", {
                          model: selectedModel,
                        })
                      : facade.t("aiGuide.geocodingPhase", {
                          completed: Math.min(progress.completed + 1, progress.total),
                          total: progress.total,
                          name: progress.currentItemName ?? "",
                        })}
                  </span>
                </div>
              )}
            </div>
          ) : (
            /* Step 2: Review & Grounding Checklist */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setStep("input")}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{translations["aiGuide.backToInput"]}</span>
                </button>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {detectedRegion && (
                    <span className="rounded-full border border-sky-400/35 bg-sky-500/12 px-2.5 py-0.5 text-sky-200">
                      {facade.t("aiGuide.detectedRegion", {
                        region: detectedRegion,
                      })}
                    </span>
                  )}
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                    {translations["aiGuide.statusMatched"]} {matchedCount}
                  </span>
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-300">
                    {translations["aiGuide.statusAmbiguous"]} {ambiguousCount}
                  </span>
                  {notFoundCount > 0 && (
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 text-slate-400">
                      {translations["aiGuide.statusNotFound"]} {notFoundCount}
                    </span>
                  )}
                </div>
              </div>

              {candidates.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
                  {translations["aiGuide.emptyExtraction"]}
                </div>
              ) : (
                <ul data-testid="ai-guide-candidates-list" className="space-y-2">
                  {candidates.map((item) => {
                    const activeHit =
                      item.geocodeCandidates[item.selectedCandidateIndex] ??
                      item.geocodeCandidates[0] ??
                      null;
                    return (
                      <li
                        key={item.id}
                        className={`space-y-2 rounded-xl border p-3 transition ${
                          item.selected && activeHit
                            ? "border-violet-400/40 bg-violet-500/8"
                            : "border-slate-800 bg-slate-950/60"
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            checked={item.selected && Boolean(activeHit)}
                            disabled={!activeHit}
                            onChange={(event) => {
                              const checked = event.target.checked;
                              setCandidates((prev) =>
                                prev.map((c) =>
                                  c.id === item.id ? { ...c, selected: checked } : c,
                                ),
                              );
                            }}
                            className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-900 text-violet-500"
                          />

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold text-white">
                                {item.name}
                              </span>
                              {item.suggestedDay !== undefined && (
                                <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-200">
                                  Day {item.suggestedDay}
                                </span>
                              )}
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  item.geocodeStatus === "matched"
                                    ? "bg-emerald-500/20 text-emerald-200"
                                    : item.geocodeStatus === "ambiguous"
                                      ? "bg-amber-500/20 text-amber-200"
                                      : "bg-slate-800 text-slate-400"
                                }`}
                              >
                                {item.geocodeStatus === "matched"
                                  ? translations["aiGuide.statusMatched"]
                                  : item.geocodeStatus === "ambiguous"
                                    ? translations["aiGuide.statusAmbiguous"]
                                    : translations["aiGuide.statusNotFound"]}
                              </span>
                              {item.duplicatePlaceId && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>{translations["aiGuide.alreadySavedTag"]}</span>
                                </span>
                              )}
                            </div>

                            {item.note && (
                              <p className="text-[11px] leading-snug text-slate-300">
                                {item.note}
                              </p>
                            )}

                            {/* Branch Selector for Ambiguous Matches */}
                            {item.geocodeCandidates.length > 1 ? (
                              <select
                                value={item.selectedCandidateIndex}
                                onChange={(event) => {
                                  const nextIdx = Number(event.target.value);
                                  setCandidates((prev) =>
                                    prev.map((c) =>
                                      c.id === item.id
                                        ? { ...c, selectedCandidateIndex: nextIdx }
                                        : c,
                                    ),
                                  );
                                }}
                                className="mt-1 w-full rounded-lg border border-amber-400/35 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-amber-400"
                              >
                                {item.geocodeCandidates.map((hit, idx) => (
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
                                  {activeHit.subtitle ? ` · ${activeHit.subtitle}` : ""}
                                </span>
                              </p>
                            ) : null}

                            {/* Inline Re-Geocode Bar when Not Found */}
                            {item.geocodeStatus === "not_found" && (
                              <div className="mt-1.5 flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={retryInputs[item.id] ?? ""}
                                  onChange={(event) =>
                                    setRetryInputs((prev) => ({
                                      ...prev,
                                      [item.id]: event.target.value,
                                    }))
                                  }
                                  placeholder={
                                    translations["aiGuide.retrySearchPlaceholder"]
                                  }
                                  className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-100 outline-none focus:border-sky-400"
                                />
                                <button
                                  type="button"
                                  disabled={retryingId === item.id}
                                  onClick={() => void handleRetryGeocode(item.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                                >
                                  {retryingId === item.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Search className="h-3 w-3" />
                                  )}
                                  <span>
                                    {translations["aiGuide.retrySearchAction"]}
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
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

          {step === "input" ? (
            <button
              type="button"
              data-testid="ai-guide-extract-button"
              disabled={
                !status?.available ||
                !selectedModel ||
                isExtracting ||
                (!guideText.trim() && screenshots.length === 0)
              }
              onClick={() => void handleExtract()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-500 px-4 py-2 text-xs font-semibold text-white shadow-lg transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isExtracting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>{translations["aiGuide.extractAction"]}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="ai-guide-commit-button"
              disabled={selectedReadyCount === 0 || isCommitting}
              onClick={() => void handleCommit()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-lg transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isCommitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>
                {isCommitting
                  ? translations["aiGuide.committingAction"]
                  : facade.t("aiGuide.commitAction", {
                      count: selectedReadyCount,
                    })}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
