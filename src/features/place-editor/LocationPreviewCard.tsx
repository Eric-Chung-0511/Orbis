import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Accessibility,
  ArrowLeft,
  BookOpen,
  Building2,
  Calendar,
  Camera,
  Check,
  Clock,
  Compass,
  Dices,
  ExternalLink,
  Eye,
  Globe,
  History,
  Layers,
  Loader2,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Radar,
  Sparkles,
  Star,
  Users,
  Utensils,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  PLACE_CATEGORIES,
  type PlaceCategory,
  type PlaceStatus,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";
import { AiPlaceBriefCard } from "../ai-guide-import/AiPlaceBriefCard.tsx";
import { WeatherInfoWidget } from "../weather/WeatherInfoWidget.tsx";
import { TransitAdvisorWidget } from "./TransitAdvisorWidget.tsx";

const QUICK_TAGS_ZH = ["美食", "百貨", "咖啡廳", "景點", "口袋名單"] as const;
const QUICK_TAGS_EN = ["food", "shopping", "cafe", "landmark", "favorite"] as const;
const OCCASION_PRESETS_ZH = ["聚餐", "約會", "慶生", "工作", "放空", "必回訪"] as const;
const OCCASION_PRESETS_EN = ["Dinner", "Date", "Birthday", "Work", "Chill", "Must Return"] as const;
const DEFAULT_COMPANION_PRESETS_ZH = ["獨自前往", "家人", "朋友"] as const;
const DEFAULT_COMPANION_PRESETS_EN = ["Solo", "Family", "Friends"] as const;

const CATEGORY_LABEL_KEYS: Readonly<
  Record<
    PlaceCategory,
    | "category.cafe"
    | "category.travel"
    | "category.landmark"
    | "category.personal"
    | "category.tech_hub"
  >
> = {
  cafe: "category.cafe",
  travel: "category.travel",
  landmark: "category.landmark",
  personal: "category.personal",
  tech_hub: "category.tech_hub",
};

function formatDistanceLabel(km: number): string {
  if (km < 1) {
    return `${Math.max(10, Math.round(km * 1000))} m`;
  }
  return `${km.toFixed(1)} km`;
}

export interface LocationPreviewCardProps {
  readonly embeddedInSheet?: boolean;
  readonly isMinimized?: boolean;
  readonly onMinimize?: () => void;
  readonly desktopRightOffsetPx?: number;
  readonly desktopWidthPx?: number;
}

/**
 * Unified Search & Map-Tap Location Preview Card.
 * Displays normalized building/landmark details, live Open-Meteo microclimate,
 * best-effort Wikipedia summary, 1-tap "Save to My Places" (converting the
 * ephemeral amber-gold pin into a persisted workspace pin), and official
 * Google Maps / Apple Maps review & navigation links.
 */
export function LocationPreviewCard({
  embeddedInSheet = false,
  isMinimized = false,
  onMinimize,
  desktopRightOffsetPx = 16,
  desktopWidthPx = 340,
}: LocationPreviewCardProps = {}) {
  const facade = useWorldMapFacade();
  const {
    inspectedLocation,
    matchedSavedPlaceForInspection,
    nearbySavedPlacesForInspection,
    availableCompanions,
    nearby,
    isReadOnly,
    isSaving,
    locale,
    translations,
  } = useWorldMapSnapshot();

  const [quickSaveOpen, setQuickSaveOpen] = useState(false);
  const [revisitFormOpen, setRevisitFormOpen] = useState(false);
  const [coverImgFailed, setCoverImgFailed] = useState(false);
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<PlaceStatus>("wishlist");
  const [category, setCategory] = useState<PlaceCategory>("landmark");
  const [visitedDate, setVisitedDate] = useState("");
  const [companionsText, setCompanionsText] = useState("");
  const [occasion, setOccasion] = useState("");
  const [rating, setRating] = useState<number | null>(null);
  const [tagsText, setTagsText] = useState("");
  const [note, setNote] = useState("");
  const [pendingPhotos, setPendingPhotos] = useState<File[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!inspectedLocation) {
      setQuickSaveOpen(false);
      setRevisitFormOpen(false);
      return;
    }
    setTitle(inspectedLocation.title);
    setCategory(inspectedLocation.suggestedCategory);
    setStatus("wishlist");
    setVisitedDate(facade.getLocalIsoDate(0));
    setCompanionsText("");
    setOccasion("");
    setRating(null);
    setTagsText("");
    setNote("");
    setPendingPhotos([]);
    setLocalError(null);
    setQuickSaveOpen(false);
    setRevisitFormOpen(false);
    setCoverImgFailed(false);
  }, [inspectedLocation?.id, facade]);

  // Keep title synced if reverse geocoding resolves before the user starts editing
  useEffect(() => {
    if (!inspectedLocation || quickSaveOpen) {
      return;
    }
    setTitle(inspectedLocation.title);
    setCategory(inspectedLocation.suggestedCategory);
  }, [
    inspectedLocation?.title,
    inspectedLocation?.suggestedCategory,
    quickSaveOpen,
    inspectedLocation,
  ]);

  if (!inspectedLocation) {
    return null;
  }

  if (!embeddedInSheet && isMinimized) {
    return null;
  }

  const [lng, lat] = inspectedLocation.coordinates;
  const quickTags = locale === "zh-TW" ? QUICK_TAGS_ZH : QUICK_TAGS_EN;
  const occasionPresets =
    locale === "zh-TW" ? OCCASION_PRESETS_ZH : OCCASION_PRESETS_EN;
  const companionSuggestions = Array.from(
    new Set([
      ...availableCompanions.slice(0, 6),
      ...(locale === "zh-TW"
        ? DEFAULT_COMPANION_PRESETS_ZH
        : DEFAULT_COMPANION_PRESETS_EN),
    ]),
  ).slice(0, 8);
  const categoryBadgeText = inspectedLocation.categoryLabel[locale];
  const sourceBadgeText =
    inspectedLocation.source === "search"
      ? translations["inspect.sourceSearch"]
      : translations["inspect.sourceMapTap"];

  const parseCommaList = (raw: string): string[] =>
    raw
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

  const toggleQuickTag = (tag: string) => {
    const existing = parseCommaList(tagsText);
    if (existing.includes(tag)) {
      setTagsText(existing.filter((t) => t !== tag).join(", "));
    } else {
      setTagsText([...existing, tag].join(", "));
    }
  };

  const toggleCompanionPreset = (name: string) => {
    const existing = parseCommaList(companionsText);
    if (existing.includes(name)) {
      setCompanionsText(existing.filter((c) => c !== name).join(", "));
    } else {
      setCompanionsText([...existing, name].join(", "));
    }
  };

  const handlePhotoFilesSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files).slice(0, 3) : [];
    event.target.value = "";
    if (files.length > 0) {
      setPendingPhotos(files);
    }
  };

  const handleSaveSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isReadOnly) {
      return;
    }
    const cleanTitle = title.trim() || inspectedLocation.title;
    if (!cleanTitle) {
      setLocalError(translations["quickAdd.namePlaceholder"]);
      return;
    }
    const tags = parseCommaList(tagsText);
    const companions = parseCommaList(companionsText);

    setLocalError(null);
    try {
      await facade.saveInspectedLocationToWorkspace({
        title: cleanTitle,
        status,
        category,
        tags,
        companions,
        ...(status === "visited" && visitedDate.trim()
          ? { visitedDate: visitedDate.trim() }
          : {}),
        ...(rating !== null ? { rating } : {}),
        ...(occasion.trim() ? { occasion: occasion.trim() } : {}),
        markdownNote: note.trim(),
        ...(pendingPhotos.length > 0 ? { photoFiles: pendingPhotos } : {}),
      });
    } catch (error) {
      setLocalError(
        error instanceof Error ? error.message : "Failed to save location.",
      );
    }
  };

  const handleRevisitSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isReadOnly || !matchedSavedPlaceForInspection) {
      return;
    }
    const dateValue = visitedDate.trim() || facade.getLocalIsoDate(0);
    const companions = parseCommaList(companionsText);

    setLocalError(null);
    try {
      const updated = await facade.addVisitLog(
        matchedSavedPlaceForInspection.id,
        {
          date: dateValue,
          companions,
          ...(occasion.trim() ? { occasion: occasion.trim() } : {}),
          ...(rating !== null ? { rating } : {}),
          note: note.trim(),
        },
        pendingPhotos.length > 0 ? pendingPhotos : undefined,
      );
      facade.openMatchedSavedPlace(updated.id);
    } catch (error) {
      setLocalError(
        error instanceof Error ? error.message : "Failed to log visit memory.",
      );
    }
  };

  const cardBody = (
    <div
      data-testid="location-preview-card-body"
      className="flex flex-col gap-3"
    >
      {/* Nearby Radar Quick Context Bar (when browsing/picking from Nearby Radar) */}
      {nearby.results.length > 0 && nearby.selectedNearbyId !== null && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-400/35 bg-sky-500/12 px-2.5 py-2 text-xs">
          <button
            type="button"
            onClick={() => facade.setNearbyPanelOpen(true)}
            className="inline-flex items-center gap-1 font-medium text-sky-200 transition hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{translations["nearby.backToRadar"]}</span>
          </button>
          <button
            type="button"
            onClick={() => facade.pickRandomNearbyPoi()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-400/45 bg-emerald-500/20 px-2 py-1 text-[11px] font-semibold text-emerald-100 transition hover:bg-emerald-500/30"
          >
            <Dices className="h-3 w-3 text-emerald-300" />
            <span>{translations["nearby.randomPickAgain"]}</span>
          </button>
        </div>
      )}

      {/* Wikimedia Commons Real Landmark Cover Photo (CC-licensed, zero API key) */}
      {inspectedLocation.wikipedia?.thumbnailUrl && !coverImgFailed && (
        <div
          data-testid="location-preview-cover-photo"
          className="relative -mx-1 overflow-hidden rounded-xl border border-slate-700/70 bg-slate-950"
        >
          <img
            src={inspectedLocation.wikipedia.thumbnailUrl}
            alt={inspectedLocation.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setCoverImgFailed(true)}
            className="h-36 w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent" />
          <span className="absolute right-2 bottom-1.5 rounded-md bg-slate-950/75 px-1.5 py-0.5 text-[9px] font-medium text-slate-300 backdrop-blur-sm">
            {translations["inspect.coverAttribution"]}
          </span>
        </div>
      )}

      {/* Source + Category + Distance Badges */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
          <Sparkles className="h-3 w-3 text-amber-300" />
          <span>{sourceBadgeText}</span>
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-500/12 px-2 py-0.5 text-[10px] font-medium text-sky-200">
          <Building2 className="h-3 w-3 text-sky-300" />
          <span>{categoryBadgeText}</span>
        </span>
        {inspectedLocation.distanceFromUserKm !== null && (
          <span
            data-testid="location-preview-distance"
            className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-200"
          >
            <Compass className="h-3 w-3 text-emerald-300" />
            <span>
              {facade.t("road.walkDistanceLabel", {
                distance: formatDistanceLabel(
                  facade.getTravelEstimateForKm(
                    inspectedLocation.distanceFromUserKm,
                  ).roadEstimateKm,
                ),
              })}
            </span>
          </span>
        )}
      </div>

      {/* Main Title + Resolving Status */}
      <div>
        <h3
          data-testid="location-preview-title"
          className="text-base font-bold leading-snug text-white"
        >
          {inspectedLocation.title || translations["inspect.unknownBuilding"]}
        </h3>
        {inspectedLocation.isResolvingDetails ? (
          <div className="mt-1 flex items-center gap-1.5 text-xs text-amber-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{translations["inspect.resolvingAddress"]}</span>
          </div>
        ) : (
          inspectedLocation.subtitle && (
            <p className="mt-0.5 text-xs text-slate-400">
              {inspectedLocation.subtitle}
            </p>
          )
        )}
      </div>

      {/* Duplicate-Saved Place Banner (Feature 3: Prevent Duplicate Pins) */}
      {matchedSavedPlaceForInspection && (
        <div
          data-testid="inspect-already-saved-banner"
          className="space-y-2 rounded-xl border border-emerald-400/45 bg-emerald-500/12 p-3 text-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-200">
                <History className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span className="truncate">
                  {facade.getPlaceVisitCount(matchedSavedPlaceForInspection) > 0
                    ? facade.t("memory.alreadySavedVisited", {
                        count: facade.getPlaceVisitCount(
                          matchedSavedPlaceForInspection,
                        ),
                      })
                    : translations["memory.alreadySavedWishlist"]}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-emerald-100/85">
                {matchedSavedPlaceForInspection.properties.title}
              </p>
            </div>
            {!isReadOnly && !quickSaveOpen && (
              <button
                type="button"
                onClick={() => {
                  setRevisitFormOpen(false);
                  setQuickSaveOpen(true);
                }}
                className="shrink-0 text-[10px] font-medium text-slate-400 underline decoration-slate-600 underline-offset-2 hover:text-slate-200"
              >
                {translations["memory.saveAsNewAnyway"]}
              </button>
            )}
          </div>

          {facade.getPlaceCompanions(matchedSavedPlaceForInspection).length >
            0 && (
            <div className="flex flex-wrap gap-1">
              {facade
                .getPlaceCompanions(matchedSavedPlaceForInspection)
                .slice(0, 4)
                .map((person) => (
                  <span
                    key={person}
                    className="rounded-full border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 text-[10px] text-violet-200"
                  >
                    @{person}
                  </span>
                ))}
            </div>
          )}

          <div
            className={`grid gap-2 ${!isReadOnly ? "grid-cols-2" : "grid-cols-1"}`}
          >
            <button
              type="button"
              data-testid="inspect-view-saved-button"
              onClick={() =>
                facade.openMatchedSavedPlace(matchedSavedPlaceForInspection.id)
              }
              className="mobile-touch-target inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-2.5 py-1.5 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/30"
            >
              <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
              <span>{translations["memory.viewSavedMemories"]}</span>
            </button>

            {!isReadOnly && (
              <button
                type="button"
                data-testid="inspect-log-revisit-button"
                onClick={() => {
                  setQuickSaveOpen(false);
                  setVisitedDate(facade.getLocalIsoDate(0));
                  setRevisitFormOpen((prev) => !prev);
                }}
                className="mobile-touch-target inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{translations["memory.logRevisitHere"]}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Inline Quick Revisit Check-In Form for Already-Saved Place */}
      {!isReadOnly && matchedSavedPlaceForInspection && revisitFormOpen && (
        <form
          onSubmit={(e) => void handleRevisitSubmit(e)}
          data-testid="inspect-revisit-form"
          className="space-y-2.5 rounded-xl border border-emerald-400/45 bg-slate-950/92 p-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-200">
              {translations["memory.quickCheckInTitle"]}
            </span>
            <button
              type="button"
              onClick={() => setRevisitFormOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label={translations["editor.closeAria"]}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Date + Today / Yesterday Quick Pick */}
          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                <Calendar className="h-3 w-3 text-emerald-400" />
                <span>{translations["memory.visitDateLabel"]}</span>
              </label>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setVisitedDate(facade.getLocalIsoDate(0))}
                  className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:border-emerald-400/60"
                >
                  {translations["memory.dateToday"]}
                </button>
                <button
                  type="button"
                  onClick={() => setVisitedDate(facade.getLocalIsoDate(-1))}
                  className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:border-emerald-400/60"
                >
                  {translations["memory.dateYesterday"]}
                </button>
              </div>
            </div>
            <input
              type="date"
              required
              value={visitedDate}
              onChange={(e) => setVisitedDate(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-emerald-400"
            />
          </div>

          {/* Companions Quick Pick + Input */}
          <div>
            <label className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <Users className="h-3 w-3 text-violet-400" />
              <span>{translations["memory.companionsLabel"]}</span>
            </label>
            <div className="mb-1.5 flex flex-wrap gap-1">
              {companionSuggestions.map((person) => {
                const active = parseCommaList(companionsText).includes(person);
                return (
                  <button
                    key={person}
                    type="button"
                    onClick={() => toggleCompanionPreset(person)}
                    className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                      active
                        ? "border-violet-400/60 bg-violet-500/25 text-violet-100"
                        : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    @{person}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={companionsText}
              onChange={(e) => setCompanionsText(e.target.value)}
              placeholder={translations["memory.companionsPlaceholder"]}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-violet-400"
            />
          </div>

          {/* Occasion & Star Rating */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-1">
              {occasionPresets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    setOccasion((prev) => (prev === preset ? "" : preset))
                  }
                  className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                    occasion === preset
                      ? "border-amber-400/60 bg-amber-500/25 text-amber-100"
                      : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">
                {translations["memory.visitRatingLabel"]}
              </span>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() =>
                      setRating((prev) => (prev === star ? null : star))
                    }
                    className="rounded p-0.5 text-amber-300 transition hover:scale-110"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        rating !== null && star <= rating
                          ? "fill-amber-300 text-amber-300"
                          : "text-slate-600"
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>

          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={translations["memory.visitNotePlaceholder"]}
            className="w-full resize-none rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-400"
          />

          {/* Local Photo Attachment */}
          <div className="flex items-center justify-between gap-2">
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              onChange={handlePhotoFilesSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-emerald-400/50"
            >
              <Camera className="h-3.5 w-3.5 text-emerald-300" />
              <span>
                {pendingPhotos.length > 0
                  ? facade.t("memory.photosSelectedCount", {
                      count: pendingPhotos.length,
                    })
                  : translations["memory.attachPhotosLabel"]}
              </span>
            </button>
            {pendingPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => setPendingPhotos([])}
                className="text-[10px] text-slate-400 hover:text-rose-300"
              >
                ×
              </button>
            )}
          </div>

          {localError && (
            <p className="text-[11px] text-rose-300">{localError}</p>
          )}

          <button
            type="submit"
            disabled={isSaving}
            data-testid="inspect-revisit-submit"
            className="mobile-touch-target inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            <span>{translations["memory.saveVisitAction"]}</span>
          </button>
        </form>
      )}

      {/* Elevated Core Quick Actions Bar (always visible immediately at Half sheet height) */}
      <div
        data-testid="location-preview-quick-actions"
        className="space-y-2"
      >
        <div
          className={`grid gap-2 ${
            !isReadOnly && !quickSaveOpen && !matchedSavedPlaceForInspection
              ? "grid-cols-2"
              : "grid-cols-1"
          }`}
        >
          {!isReadOnly && !quickSaveOpen && !matchedSavedPlaceForInspection && (
            <button
              type="button"
              data-testid="inspect-add-to-list-button"
              onClick={() => setQuickSaveOpen(true)}
              className="mobile-touch-target inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-2.5 py-2 text-xs font-semibold text-emerald-100 shadow-lg transition hover:bg-emerald-500/30 active:bg-emerald-500/35"
            >
              <Plus className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
              <span className="whitespace-nowrap">
                {translations["inspect.addToPocketList"]}
              </span>
            </button>
          )}

          <button
            type="button"
            data-testid="inspect-explore-nearby-button"
            onClick={() => facade.exploreNearbyFromInspectedLocation()}
            className="mobile-touch-target inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-2 text-xs font-semibold text-cyan-100 shadow-lg transition hover:bg-cyan-500/30 active:bg-cyan-500/35"
          >
            <Radar className="h-4 w-4 shrink-0 text-cyan-300" />
            <span className="truncate">
              {translations["inspect.exploreNearby"]}
            </span>
          </button>
        </div>

        {/* Official External Navigation, Reviews & Street View Portals (Zero API Key) */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            data-testid="inspect-google-maps-button"
            onClick={() => {
              void facade.openNavigationPortal(
                "google_place_search",
                inspectedLocation.coordinates,
                inspectedLocation.title,
              );
            }}
            className="mobile-touch-target inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-sky-400/35 bg-sky-500/12 px-2 py-2 text-[11px] font-medium text-sky-100 transition hover:bg-sky-500/22 active:bg-sky-500/30"
          >
            <ExternalLink className="h-3 w-3 shrink-0 text-sky-300" />
            <span className="truncate">
              {translations["inspect.googleMapsReviews"]}
            </span>
          </button>

          <button
            type="button"
            data-testid="inspect-apple-maps-button"
            onClick={() => {
              void facade.openNavigationPortal(
                "apple_directions",
                inspectedLocation.coordinates,
                inspectedLocation.title,
              );
            }}
            className="mobile-touch-target inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800/80 px-2 py-2 text-[11px] font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700/80 active:bg-slate-700"
          >
            <Navigation className="h-3 w-3 shrink-0 text-emerald-300" />
            <span className="truncate">
              {translations["inspect.appleMapsNav"]}
            </span>
          </button>

          <button
            type="button"
            data-testid="inspect-street-view-button"
            onClick={() => {
              void facade.openExternalPortal(
                "google_street_view",
                inspectedLocation.coordinates,
              );
            }}
            className="mobile-touch-target inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-amber-400/35 bg-amber-500/10 px-2 py-2 text-[11px] font-medium text-amber-100 transition hover:bg-amber-500/20 active:bg-amber-500/28"
          >
            <Eye className="h-3 w-3 shrink-0 text-amber-300" />
            <span className="truncate">
              {translations["inspect.streetView"]}
            </span>
          </button>
        </div>
      </div>

      {/* Inline Quick Save Form */}
      {!isReadOnly && quickSaveOpen && (
        <form
          onSubmit={(e) => void handleSaveSubmit(e)}
          data-testid="inspect-quick-save-form"
          className="space-y-3 rounded-xl border border-emerald-500/35 bg-slate-950/90 p-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-200">
              {translations["inspect.quickSaveTitle"]}
            </span>
            <button
              type="button"
              onClick={() => setQuickSaveOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label={translations["editor.closeAria"]}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              {translations["quickAdd.nameLabel"]}
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-white outline-none focus:border-emerald-400"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setStatus("wishlist")}
              className={`min-h-[38px] rounded-lg border px-2.5 text-xs font-semibold transition ${
                status === "wishlist"
                  ? "border-amber-400/60 bg-amber-500/20 text-amber-100"
                  : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              {translations["status.wishlist"]}
            </button>
            <button
              type="button"
              onClick={() => {
                setStatus("visited");
                if (!visitedDate) {
                  setVisitedDate(facade.getLocalIsoDate(0));
                }
              }}
              className={`min-h-[38px] rounded-lg border px-2.5 text-xs font-semibold transition ${
                status === "visited"
                  ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
                  : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              {translations["status.visited"]}
            </button>
          </div>

          {/* 3-Second Date Quick-Pick (when Visited) */}
          {status === "visited" && (
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                  <Calendar className="h-3 w-3 text-emerald-400" />
                  <span>{translations["memory.visitDateLabel"]}</span>
                </label>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setVisitedDate(facade.getLocalIsoDate(0))}
                    className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:border-emerald-400/60"
                  >
                    {translations["memory.dateToday"]}
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisitedDate(facade.getLocalIsoDate(-1))}
                    className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:border-emerald-400/60"
                  >
                    {translations["memory.dateYesterday"]}
                  </button>
                </div>
              </div>
              <input
                type="date"
                value={visitedDate}
                onChange={(e) => setVisitedDate(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-emerald-400"
              />
            </div>
          )}

          {/* Companions Quick-Pick + Input */}
          <div>
            <label className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <Users className="h-3 w-3 text-violet-400" />
              <span>{translations["memory.companionsLabel"]}</span>
            </label>
            <div className="mb-1.5 flex flex-wrap gap-1">
              {companionSuggestions.map((person) => {
                const active = parseCommaList(companionsText).includes(person);
                return (
                  <button
                    key={person}
                    type="button"
                    onClick={() => toggleCompanionPreset(person)}
                    className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                      active
                        ? "border-violet-400/60 bg-violet-500/25 text-violet-100"
                        : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    @{person}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={companionsText}
              onChange={(e) => setCompanionsText(e.target.value)}
              placeholder={translations["memory.companionsPlaceholder"]}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-violet-400"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PLACE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                  category === cat
                    ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
                    : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                }`}
              >
                {translations[CATEGORY_LABEL_KEYS[cat]]}
              </button>
            ))}
          </div>

          {/* Occasion / Mood & Quick Rating */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-1">
              {occasionPresets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    setOccasion((prev) => (prev === preset ? "" : preset))
                  }
                  className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                    occasion === preset
                      ? "border-amber-400/60 bg-amber-500/25 text-amber-100"
                      : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">
                {translations["editor.ratingLabel"]}
              </span>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() =>
                      setRating((prev) => (prev === star ? null : star))
                    }
                    className="rounded p-0.5 text-amber-300 transition hover:scale-110"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        rating !== null && star <= rating
                          ? "fill-amber-300 text-amber-300"
                          : "text-slate-600"
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-1 flex flex-wrap gap-1">
              {quickTags.map((tag) => {
                const active = parseCommaList(tagsText).includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleQuickTag(tag)}
                    className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                      active
                        ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
                        : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder={translations["quickAdd.tagsPlaceholder"]}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-400"
            />
          </div>

          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={translations["memory.visitNotePlaceholder"]}
            className="w-full resize-none rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-400"
          />

          {/* Local Compressed Photo Picker */}
          <div className="flex items-center justify-between gap-2">
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              onChange={handlePhotoFilesSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-emerald-400/50"
            >
              <Camera className="h-3.5 w-3.5 text-emerald-300" />
              <span>
                {pendingPhotos.length > 0
                  ? facade.t("memory.photosSelectedCount", {
                      count: pendingPhotos.length,
                    })
                  : translations["memory.attachPhotosLabel"]}
              </span>
            </button>
            {pendingPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => setPendingPhotos([])}
                className="text-[10px] text-slate-400 hover:text-rose-300"
              >
                ×
              </button>
            )}
          </div>

          {localError && (
            <p className="text-[11px] text-rose-300">{localError}</p>
          )}

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isSaving}
              data-testid="inspect-quick-save-submit"
              className="mobile-touch-target inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>{translations["inspect.quickSaveButton"]}</span>
            </button>
            <button
              type="button"
              onClick={() => facade.openFullEditorFromInspectedLocation()}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-[11px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {translations["quickAdd.openFullEditor"]}
            </button>
          </div>
        </form>
      )}

      {/* Enriched OpenStreetMap Venue Metadata (Opening Hours, Floor, Cuisine, Website) */}
      {inspectedLocation.osmDetails &&
        (inspectedLocation.osmDetails.openingHours ||
          inspectedLocation.osmDetails.level ||
          inspectedLocation.osmDetails.cuisine ||
          inspectedLocation.osmDetails.wheelchair ||
          inspectedLocation.osmDetails.website) && (
          <div
            data-testid="location-preview-osm-details"
            className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-xs"
          >
            {inspectedLocation.osmDetails.openingHours && (
              <div className="flex items-start gap-2 text-slate-200">
                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                <div className="min-w-0 flex-1">
                  <span className="text-[10px] text-slate-500">
                    {translations["inspect.openingHours"]}
                  </span>
                  <p className="font-mono text-[11px] leading-snug text-slate-200">
                    {inspectedLocation.osmDetails.openingHours}
                  </p>
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {inspectedLocation.osmDetails.level && (
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300">
                  <Layers className="h-3 w-3 text-amber-300" />
                  <span>
                    {translations["inspect.level"]}: {inspectedLocation.osmDetails.level}
                  </span>
                </span>
              )}
              {inspectedLocation.osmDetails.cuisine && (
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300">
                  <Utensils className="h-3 w-3 text-emerald-300" />
                  <span>{inspectedLocation.osmDetails.cuisine}</span>
                </span>
              )}
              {inspectedLocation.osmDetails.wheelchair && (
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300">
                  <Accessibility className="h-3 w-3 text-sky-300" />
                  <span>
                    {inspectedLocation.osmDetails.wheelchair === "yes"
                      ? translations["inspect.wheelchairYes"]
                      : inspectedLocation.osmDetails.wheelchair === "limited"
                        ? translations["inspect.wheelchairLimited"]
                        : translations["inspect.wheelchairNo"]}
                  </span>
                </span>
              )}
            </div>
            {inspectedLocation.osmDetails.website && (
              <button
                type="button"
                onClick={() => {
                  if (inspectedLocation.osmDetails?.website) {
                    void facade.openExternalUrl(
                      inspectedLocation.osmDetails.website,
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 pt-0.5 text-[11px] font-medium text-sky-300 transition hover:text-sky-200"
              >
                <Globe className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{translations["inspect.website"]}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </button>
            )}
          </div>
        )}

      {/* Personal Pocket-List Connection: User's Saved Places Within 2.5 km */}
      {nearbySavedPlacesForInspection.length > 0 ? (
        <div
          data-testid="location-preview-nearby-saved"
          className="space-y-1.5 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-2.5 text-xs"
        >
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
            <Sparkles className="h-3 w-3" />
            <span>{translations["inspect.nearbySavedTitle"]}</span>
          </div>
          <ul className="space-y-1">
            {nearbySavedPlacesForInspection.map(({ place, distanceMeters }) => (
              <li key={place.id}>
                <button
                  type="button"
                  onClick={() => facade.selectPlace(place.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/75 px-2.5 py-1.5 text-left transition hover:border-emerald-400/45 hover:bg-slate-800/90"
                >
                  <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-slate-100">
                    {place.properties.title}
                  </span>
                  <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                    {distanceMeters < 1000
                      ? `${distanceMeters} m`
                      : `${(distanceMeters / 1000).toFixed(1)} km`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        !matchedSavedPlaceForInspection && (
          <p className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-2.5 py-1.5 text-[10px] text-slate-400">
            {translations["inspect.nearbySavedEmptyTip"]}
          </p>
        )
      )}

      {/* Address & Coordinates Block */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-xs">
        {inspectedLocation.address && (
          <div className="flex items-start gap-2 text-slate-200">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">
                {translations["inspect.addressLabel"]}
              </p>
              <p
                data-testid="location-preview-address"
                className="mt-0.5 leading-relaxed text-slate-200"
              >
                {inspectedLocation.address}
              </p>
            </div>
          </div>
        )}
        <div
          className={`flex items-center justify-between gap-2 font-mono text-[11px] text-slate-400 ${
            inspectedLocation.address ? "mt-2 border-t border-slate-800/80 pt-2" : ""
          }`}
        >
          <span>{translations["inspect.coordinatesLabel"]}</span>
          <span className="text-slate-300">
            {lat.toFixed(5)}, {lng.toFixed(5)}
          </span>
        </div>
      </div>

      {/* Real-time Microclimate via Open-Meteo */}
      <WeatherInfoWidget compact />

      {/* On-Demand Nearest MRT / Bus & Travel ETA Advisor */}
      <TransitAdvisorWidget
        coordinates={inspectedLocation.coordinates}
        placeName={inspectedLocation.title}
        distanceFromUserKm={inspectedLocation.distanceFromUserKm}
      />

      {/* On-Demand Single-Place Local Ollama AI Travel Brief (Desktop Studio only) */}
      <AiPlaceBriefCard
        placeId={matchedSavedPlaceForInspection?.id ?? null}
        title={inspectedLocation.title}
        address={inspectedLocation.address}
        city={inspectedLocation.city}
        countryCode={inspectedLocation.countryCode}
        category={inspectedLocation.suggestedCategory}
        coordinates={inspectedLocation.coordinates}
      />

      {/* Best-Effort Public Wikipedia Landmark Summary (omitted gracefully when absent) */}
      {inspectedLocation.wikipedia && (
        <div
          data-testid="location-preview-wikipedia"
          className="rounded-xl border border-indigo-400/25 bg-indigo-950/30 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
              <BookOpen className="h-3.5 w-3.5" />
              <span>{translations["inspect.wikiTitle"]}</span>
            </span>
            <span className="text-[10px] text-slate-400">
              {translations["inspect.wikiSource"]}
            </span>
          </div>
          <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-slate-200">
            {inspectedLocation.wikipedia.extract}
          </p>
          {inspectedLocation.wikipedia.pageUrl && (
            <button
              type="button"
              onClick={() => {
                if (inspectedLocation.wikipedia?.pageUrl) {
                  void facade.openExternalUrl(inspectedLocation.wikipedia.pageUrl);
                }
              }}
              className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-300 transition hover:text-indigo-200"
            >
              <span>{translations["inspect.wikiReadMore"]}</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
        </div>
      )}
    </div>
  );

  if (embeddedInSheet) {
    return <div className="p-4">{cardBody}</div>;
  }

  return (
    <aside
      role="region"
      aria-label={translations["inspect.cardAria"]}
      data-testid="location-preview-panel"
      style={{
        top: "var(--panel-top-offset, 76px)",
        bottom: "var(--panel-bottom-offset, 24px)",
        right: `${desktopRightOffsetPx}px`,
        width: `${desktopWidthPx}px`,
      }}
      className={`absolute ${UI_Z_INDEX.FLOATING_PANELS} flex flex-col overflow-hidden rounded-2xl border border-amber-400/30 bg-slate-900/92 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
    >
      {/* Desktop Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-amber-400/40 bg-amber-500/15 text-amber-300">
            <MapPin className="h-3.5 w-3.5" />
          </div>
          <span className="truncate text-xs font-semibold text-amber-100">
            {translations["inspect.cardAria"]}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title={translations["panel.minimizeButton"]}
              aria-label={translations["panel.minimizeButton"]}
              data-testid="location-preview-minimize"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <Minus className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => facade.clearInspectedLocation()}
            title={translations["editor.closeAria"]}
            aria-label={translations["editor.closeAria"]}
            data-testid="location-preview-close"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4">{cardBody}</div>
    </aside>
  );
}
