import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Calendar,
  Camera,
  Check,
  ChevronDown,
  Compass,
  Crosshair,
  Dices,
  Edit3,
  History,
  ImagePlus,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Route,
  Save,
  Search,
  Sparkles,
  Star,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  CATEGORY_TRANSLATION_KEYS,
  CategoryBadge,
} from "../../components/CategoryBadge.tsx";
import { MarkdownPreview } from "../../components/MarkdownPreview.tsx";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import { StatusBadge } from "../../components/StatusBadge.tsx";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  PLACE_CATEGORIES,
  PLACE_STATUSES,
  type CreatePlaceInput,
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

const OCCASION_PRESETS_ZH = ["聚餐", "約會", "慶生", "工作", "獨旅", "必回訪"] as const;
const OCCASION_PRESETS_EN = ["Dinner", "Date", "Birthday", "Work", "Solo Trip", "Must Return"] as const;
const DEFAULT_COMPANION_PRESETS_ZH = ["獨自前往", "家人", "朋友"] as const;
const DEFAULT_COMPANION_PRESETS_EN = ["Solo", "Family", "Friends"] as const;

function parseCommaItems(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

interface PlaceFormState {
  title: string;
  countryCode: string;
  city: string;
  stateOrRegion: string;
  status: PlaceStatus;
  category: PlaceCategory;
  longitude: string;
  latitude: string;
  tagsText: string;
  companionsText: string;
  rating: string;
  visitedDate: string;
  tripDay: string;
  tripOrder: string;
  markdownNote: string;
  imagesText: string;
}

const EMPTY_FORM: PlaceFormState = {
  title: "",
  countryCode: "TW",
  city: "",
  stateOrRegion: "",
  status: "visited",
  category: "travel",
  longitude: "121.5645",
  latitude: "25.0339",
  tagsText: "",
  companionsText: "",
  rating: "",
  visitedDate: "",
  tripDay: "",
  tripOrder: "",
  markdownNote: "",
  imagesText: "",
};

interface PlaceEditorDrawerProps {
  readonly embeddedInSheet?: boolean;
  readonly isMinimized?: boolean;
  readonly onMinimize?: () => void;
  readonly desktopRightOffsetPx?: number;
  readonly desktopWidthPx?: number;
}

export function PlaceEditorDrawer({
  embeddedInSheet = false,
  isMinimized = false,
  onMinimize,
  desktopRightOffsetPx = 16,
  desktopWidthPx = 340,
}: PlaceEditorDrawerProps = {}) {
  const facade = useWorldMapFacade();
  const {
    isReadOnly,
    locale,
    translations,
    editorMode,
    selectedPlace,
    availableCompanions,
    userGpsLocation,
    tripPlanner,
    lastRandomPickedPlaceId,
    randomPickCandidateCount,
    draftCoordinates,
    draftLocationPrefill,
    isReverseGeocoding,
    isPickCoordinateMode,
    isSaving,
    errorMessage,
    validationIssues,
  } = useWorldMapSnapshot();

  const [form, setForm] = useState<PlaceFormState>(EMPTY_FORM);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [noteTab, setNoteTab] = useState<"write" | "preview">("write");
  const [countryDropdownOpen, setCountryDropdownOpen] = useState(false);
  const [countryQuery, setCountryQuery] = useState("");
  const [resolvedImages, setResolvedImages] = useState<Record<string, string>>(
    {},
  );
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [visitFormOpen, setVisitFormOpen] = useState(false);
  const [visitDate, setVisitDate] = useState("");
  const [visitCompanionsText, setVisitCompanionsText] = useState("");
  const [visitOccasion, setVisitOccasion] = useState("");
  const [visitRating, setVisitRating] = useState<number | null>(null);
  const [visitNote, setVisitNote] = useState("");
  const [visitPhotos, setVisitPhotos] = useState<File[]>([]);
  const countryTriggerRef = useRef<HTMLButtonElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const visitPhotoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setConfirmingDelete(false);
    setNoteTab("write");
    setCountryDropdownOpen(false);
    setCountryQuery("");
    setVisitFormOpen(false);
    setVisitDate(facade.getLocalIsoDate(0));
    setVisitCompanionsText("");
    setVisitOccasion("");
    setVisitRating(null);
    setVisitNote("");
    setVisitPhotos([]);

    if (editorMode === "edit" && selectedPlace) {
      const props = selectedPlace.properties;
      setForm({
        title: props.title,
        countryCode: props.countryCode,
        city: props.city,
        stateOrRegion: props.stateOrRegion ?? "",
        status: props.status,
        category: props.category,
        longitude: String(selectedPlace.geometry.coordinates[0]),
        latitude: String(selectedPlace.geometry.coordinates[1]),
        tagsText: props.tags.join(", "),
        companionsText: (props.companions ?? []).join(", "),
        rating: props.rating !== undefined ? String(props.rating) : "",
        visitedDate: props.visitedDate ?? "",
        tripDay: props.tripDay !== undefined ? String(props.tripDay) : "",
        tripOrder: props.tripOrder !== undefined ? String(props.tripOrder) : "",
        markdownNote: props.markdownNote,
        imagesText: props.images.join("\n"),
      });
    } else if (editorMode === "create") {
      setForm({
        ...EMPTY_FORM,
        visitedDate: facade.getLocalIsoDate(0),
        longitude: draftCoordinates
          ? String(draftCoordinates[0])
          : EMPTY_FORM.longitude,
        latitude: draftCoordinates
          ? String(draftCoordinates[1])
          : EMPTY_FORM.latitude,
      });
    }
  }, [editorMode, selectedPlace, facade]);

  useEffect(() => {
    if (draftCoordinates && (editorMode === "create" || editorMode === "edit")) {
      setForm((prev) => ({
        ...prev,
        longitude: String(draftCoordinates[0]),
        latitude: String(draftCoordinates[1]),
      }));
    }
  }, [draftCoordinates, editorMode]);

  // Apply non-destructive reverse-geocoding / Cmd+K address prefill
  useEffect(() => {
    if (
      !draftLocationPrefill ||
      (editorMode !== "create" && editorMode !== "edit")
    ) {
      return;
    }
    setForm((prev) => ({
      ...prev,
      title:
        prev.title.trim().length === 0 && draftLocationPrefill.title
          ? draftLocationPrefill.title
          : prev.title,
      countryCode: draftLocationPrefill.countryCode ?? prev.countryCode,
      city:
        draftLocationPrefill.city &&
        (editorMode === "create" || prev.city.trim().length === 0)
          ? draftLocationPrefill.city
          : prev.city,
      stateOrRegion:
        draftLocationPrefill.stateOrRegion !== undefined &&
        (editorMode === "create" || prev.stateOrRegion.trim().length === 0)
          ? draftLocationPrefill.stateOrRegion
          : prev.stateOrRegion,
      longitude: String(draftLocationPrefill.lng),
      latitude: String(draftLocationPrefill.lat),
    }));
  }, [draftLocationPrefill, editorMode]);

  useEffect(() => {
    const refs = selectedPlace?.properties.images ?? [];
    if (refs.length === 0) {
      setResolvedImages({});
      return;
    }

    let cancelled = false;
    void Promise.all(
      refs.map(async (ref) => [ref, await facade.resolveMediaPreviewUrl(ref)] as const),
    ).then((entries) => {
      if (cancelled) {
        return;
      }
      const next: Record<string, string> = {};
      for (const [ref, url] of entries) {
        next[ref] = url;
      }
      setResolvedImages(next);
    });

    return () => {
      cancelled = true;
    };
  }, [facade, selectedPlace?.id, selectedPlace?.properties.images]);

  useEffect(() => {
    if (!lightboxImageUrl) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLightboxImageUrl(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxImageUrl]);

  if (editorMode === "closed") {
    return null;
  }

  const handleAttachPhotoFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    if (!selectedPlace || isReadOnly) {
      return;
    }
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (files.length === 0) {
      return;
    }
    try {
      await facade.attachPhotoToPlace(selectedPlace.id, files);
    } catch {
      // Errors surfaced via WorldMapSnapshot.errorMessage.
    }
  };

  const matchedCountries = facade.searchWorldCountries(countryQuery);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();

    const parsedLng = Number(form.longitude);
    const parsedLat = Number(form.latitude);
    const parsedRating =
      form.rating.trim().length > 0 ? Number(form.rating) : undefined;
    const parsedVisitedDate =
      form.visitedDate.trim().length > 0 ? form.visitedDate.trim() : undefined;
    const parsedTripDay =
      form.tripDay.trim().length > 0 ? Number(form.tripDay) : undefined;
    const parsedTripOrder =
      form.tripOrder.trim().length > 0 ? Number(form.tripOrder) : undefined;

    const tags = parseCommaItems(form.tagsText);
    const companions = parseCommaItems(form.companionsText);

    const images = form.imagesText
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    const payload: CreatePlaceInput = {
      coordinates: [parsedLng, parsedLat],
      title: form.title,
      countryCode: form.countryCode.trim().toUpperCase(),
      city: form.city,
      ...(form.stateOrRegion.trim().length > 0
        ? { stateOrRegion: form.stateOrRegion.trim() }
        : {}),
      status: form.status,
      category: form.category,
      tags,
      companions,
      visitLogs:
        editorMode === "edit" && selectedPlace
          ? [...(selectedPlace.properties.visitLogs ?? [])]
          : [],
      ...(parsedRating !== undefined ? { rating: parsedRating } : {}),
      ...(parsedVisitedDate !== undefined
        ? { visitedDate: parsedVisitedDate }
        : {}),
      ...(parsedTripDay !== undefined && Number.isInteger(parsedTripDay)
        ? { tripDay: parsedTripDay }
        : {}),
      ...(parsedTripOrder !== undefined && Number.isInteger(parsedTripOrder)
        ? { tripOrder: parsedTripOrder }
        : {}),
      markdownNote: form.markdownNote,
      images,
      attributes:
        editorMode === "edit" && selectedPlace
          ? selectedPlace.properties.attributes
          : {},
      metrics:
        editorMode === "edit" && selectedPlace
          ? selectedPlace.properties.metrics
          : {},
    };

    try {
      if (editorMode === "edit" && selectedPlace) {
        await facade.updatePlace(selectedPlace.id, payload);
      } else {
        await facade.createPlace(payload);
      }
    } catch {
      // Errors are surfaced via WorldMapSnapshot.errorMessage & validationIssues.
    }
  };

  const handleDelete = async () => {
    if (!selectedPlace) {
      return;
    }
    try {
      await facade.deletePlace(selectedPlace.id);
      setConfirmingDelete(false);
    } catch {
      // Errors are surfaced via WorldMapSnapshot.errorMessage.
    }
  };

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

  const toggleCommaItem = (
    currentRaw: string,
    item: string,
    setter: (next: string) => void,
  ) => {
    const existing = parseCommaItems(currentRaw);
    if (existing.includes(item)) {
      setter(existing.filter((x) => x !== item).join(", "));
    } else {
      setter([...existing, item].join(", "));
    }
  };

  const handleAddVisitSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedPlace || isReadOnly) {
      return;
    }
    const cleanDate = visitDate.trim() || facade.getLocalIsoDate(0);
    const companions = parseCommaItems(visitCompanionsText);
    try {
      await facade.addVisitLog(
        selectedPlace.id,
        {
          date: cleanDate,
          companions,
          ...(visitOccasion.trim() ? { occasion: visitOccasion.trim() } : {}),
          ...(visitRating !== null ? { rating: visitRating } : {}),
          note: visitNote.trim(),
        },
        visitPhotos.length > 0 ? visitPhotos : undefined,
      );
      setVisitFormOpen(false);
      setVisitCompanionsText("");
      setVisitOccasion("");
      setVisitRating(null);
      setVisitNote("");
      setVisitPhotos([]);
    } catch {
      // Errors surfaced via WorldMapSnapshot.errorMessage.
    }
  };

  const handleVisitPhotoFilesSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files).slice(0, 3) : [];
    event.target.value = "";
    if (files.length > 0) {
      setVisitPhotos(files);
    }
  };

  if (!embeddedInSheet && isMinimized) {
    return null;
  }

  return (
    <aside
      style={
        embeddedInSheet
          ? undefined
          : {
              top: "var(--panel-top-offset, 76px)",
              bottom: "var(--panel-bottom-offset, 116px)",
              right: `${desktopRightOffsetPx}px`,
              width: `${desktopWidthPx}px`,
            }
      }
      className={
        embeddedInSheet
          ? "flex min-h-0 flex-1 flex-col overflow-hidden"
          : `absolute ${UI_Z_INDEX.FLOATING_PANELS} flex max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-900/92 shadow-2xl backdrop-blur-xl transition-all duration-200`
      }
    >
      {/* Header */}
      {!embeddedInSheet && (
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-100">
            {editorMode === "view" && translations["editor.titleView"]}
            {editorMode === "create" && translations["editor.titleCreate"]}
            {editorMode === "edit" && translations["editor.titleEdit"]}
          </h2>
          <div className="flex items-center gap-0.5">
            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                title={translations["panel.minimizeButton"]}
                aria-label={translations["panel.minimizeButton"]}
                data-testid="minimize-place-editor-button"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-emerald-300"
              >
                <Minus className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => facade.closeEditor()}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              aria-label={translations["editor.closeAria"]}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* View Mode */}
      {editorMode === "view" && selectedPlace && (
        <div
          className={
            embeddedInSheet
              ? "flex flex-col"
              : "flex min-h-0 flex-1 flex-col overflow-hidden"
          }
        >
          <div
            className={
              embeddedInSheet
                ? "space-y-4 p-4"
                : "flex-1 space-y-4 overflow-y-auto p-4"
            }
          >
            {lastRandomPickedPlaceId === selectedPlace.id && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-3 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-200">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                  <span>{translations["randomPick.pickedBanner"]}</span>
                </span>
                <button
                  type="button"
                  disabled={randomPickCandidateCount === 0}
                  onClick={() => {
                    facade.pickRandomPlace();
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-2 py-1 text-[11px] font-semibold text-emerald-100 transition hover:bg-emerald-500/30 hover:text-white disabled:opacity-45"
                >
                  <Dices className="h-3 w-3" />
                  <span>{translations["randomPick.pickAgain"]}</span>
                </button>
              </div>
            )}

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  status={selectedPlace.properties.status}
                  label={
                    selectedPlace.properties.status === "visited"
                      ? translations["status.visited"]
                      : translations["status.wishlist"]
                  }
                />
                <CategoryBadge
                  category={selectedPlace.properties.category}
                  label={
                    translations[
                      CATEGORY_TRANSLATION_KEYS[selectedPlace.properties.category]
                    ]
                  }
                />
              </div>
              <h3 className="mt-2.5 text-lg font-semibold tracking-tight text-white">
                {selectedPlace.properties.title}
              </h3>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
                <MapPin className="h-3.5 w-3.5 text-sky-400" />
                {selectedPlace.properties.city},{" "}
                {facade.getCountryDisplayName(
                  selectedPlace.properties.countryCode,
                )}{" "}
                ({selectedPlace.properties.countryCode})
              </p>
            </div>

            {/* Sticky / Elevated Zero-Fee Official Navigation Portals (always visible at Half height) */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  void facade.openNavigationPortal(
                    "google_directions",
                    selectedPlace.geometry.coordinates,
                    selectedPlace.properties.title,
                  );
                }}
                className="mobile-touch-target inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/12 px-2.5 py-2 text-[11px] font-semibold text-sky-100 transition hover:bg-sky-500/22 hover:text-white active:bg-sky-500/30"
              >
                <Navigation className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                <span className="truncate">
                  {translations["nav.googleMapsDirections"]}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  void facade.openNavigationPortal(
                    "apple_directions",
                    selectedPlace.geometry.coordinates,
                    selectedPlace.properties.title,
                  );
                }}
                className="mobile-touch-target inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-2 text-[11px] font-semibold text-emerald-100 transition hover:bg-emerald-500/22 hover:text-white active:bg-emerald-500/30"
              >
                <Compass className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span className="truncate">
                  {translations["nav.appleMapsDirections"]}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs">
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                  {translations["editor.coordinatesLabel"]}
                </span>
                <span className="mt-0.5 block font-mono text-slate-200">
                  {selectedPlace.geometry.coordinates[0].toFixed(4)},{" "}
                  {selectedPlace.geometry.coordinates[1].toFixed(4)}
                </span>
              </div>

              <div>
                <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                  {translations["editor.ratingLabel"]}
                </span>
                {selectedPlace.properties.rating !== undefined ? (
                  <span className="mt-0.5 inline-flex items-center gap-1 text-amber-300">
                    {Array.from({ length: selectedPlace.properties.rating }).map(
                      (_, idx) => (
                        <Star
                          key={idx}
                          className="h-3.5 w-3.5 fill-amber-300"
                        />
                      ),
                    )}
                    <span className="ml-1 font-mono text-slate-300">
                      {selectedPlace.properties.rating}/5
                    </span>
                  </span>
                ) : (
                  <span className="mt-0.5 block text-slate-500">
                    {translations["editor.unrated"]}
                  </span>
                )}
              </div>

              {selectedPlace.properties.visitedDate && (
                <div className="col-span-2 border-t border-slate-800/80 pt-2">
                  <span className="inline-flex items-center gap-1.5 text-slate-300">
                    <Calendar className="h-3.5 w-3.5 text-emerald-400" />
                    {facade.t("editor.visitedOn", {
                      date: selectedPlace.properties.visitedDate,
                    })}
                  </span>
                </div>
              )}
            </div>

            {/* Add to Smart Day-Trip Planner Quick Toggle */}
            <div className="flex items-center gap-2">
              {(() => {
                const planOrder =
                  tripPlanner.stopIds.indexOf(selectedPlace.id) + 1;
                return (
                  <button
                    type="button"
                    data-testid="place-toggle-trip-plan-button"
                    onClick={() => facade.toggleTripPlannerStop(selectedPlace.id)}
                    className={`mobile-touch-target inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                      planOrder > 0
                        ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30"
                        : "border-slate-700 bg-slate-900/80 text-slate-200 hover:border-emerald-400/45 hover:text-white"
                    }`}
                  >
                    <Route className="h-3.5 w-3.5 text-emerald-300" />
                    <span>
                      {planOrder > 0
                        ? facade.t("trip.inPlanBadge", { order: planOrder })
                        : translations["trip.addStopButton"]}
                    </span>
                  </button>
                );
              })()}
              {tripPlanner.stopIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => facade.setTripPlannerOpen(true)}
                  className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-emerald-400/40 bg-emerald-500/12 px-2.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                >
                  {translations["trip.toggleButton"]} ({tripPlanner.stopIds.length})
                </button>
              )}
            </div>

            <WeatherInfoWidget compact />

            <TransitAdvisorWidget
              coordinates={selectedPlace.geometry.coordinates}
              placeName={selectedPlace.properties.title}
              distanceFromUserKm={
                userGpsLocation
                  ? facade.getTravelEstimateBetween(
                      userGpsLocation,
                      selectedPlace.geometry.coordinates,
                    ).straightLineKm
                  : null
              }
            />

            <AiPlaceBriefCard
              placeId={selectedPlace.id}
              title={selectedPlace.properties.title}
              city={selectedPlace.properties.city}
              countryCode={selectedPlace.properties.countryCode}
              category={selectedPlace.properties.category}
              existingNote={selectedPlace.properties.markdownNote}
              coordinates={selectedPlace.geometry.coordinates}
            />

            {selectedPlace.properties.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedPlace.properties.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => facade.setTagFilter(tag)}
                    className="rounded-full border border-slate-700/80 bg-slate-800/70 px-2.5 py-0.5 text-xs text-slate-300 transition hover:border-sky-500/50 hover:text-sky-200"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}

            {/* Structured Companions (Feature 2: Clickable to filter shared map memories) */}
            {facade.getPlaceCompanions(selectedPlace).length > 0 && (
              <div
                data-testid="place-companions-section"
                className="rounded-xl border border-violet-500/25 bg-violet-500/8 p-3"
              >
                <span className="mb-2 inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                  <Users className="h-3 w-3 text-violet-400" />
                  <span>{translations["memory.companionsSectionTitle"]}</span>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {facade.getPlaceCompanions(selectedPlace).map((person) => (
                    <button
                      key={person}
                      type="button"
                      onClick={() => facade.setCompanionFilter(person)}
                      className="rounded-full border border-violet-400/40 bg-violet-500/18 px-2.5 py-0.5 text-xs font-medium text-violet-100 transition hover:bg-violet-500/30"
                    >
                      @{person}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Multiple Visit Logs Timeline (Feature 1) */}
            <div
              data-testid="place-visit-timeline"
              className="rounded-xl border border-emerald-500/25 bg-slate-950/70 p-3"
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                  <History className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    {facade.t("memory.visitLogsTitle", {
                      count: facade.getPlaceVisitCount(selectedPlace),
                    })}
                  </span>
                </span>
                {!isReadOnly && (
                  <button
                    type="button"
                    data-testid="open-add-visit-button"
                    onClick={() => {
                      setVisitDate(facade.getLocalIsoDate(0));
                      setVisitFormOpen((prev) => !prev);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/45 bg-emerald-500/18 px-2 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/28"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{translations["memory.addVisitButton"]}</span>
                  </button>
                )}
              </div>

              {!isReadOnly && visitFormOpen && (
                <form
                  onSubmit={(e) => void handleAddVisitSubmit(e)}
                  data-testid="add-visit-log-form"
                  className="mb-3 space-y-2.5 rounded-xl border border-emerald-400/35 bg-slate-900/90 p-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-emerald-200">
                      {translations["memory.addVisitFormTitle"]}
                    </span>
                    <button
                      type="button"
                      onClick={() => setVisitFormOpen(false)}
                      className="rounded p-0.5 text-slate-400 hover:text-white"
                      aria-label={translations["editor.closeAria"]}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="text-[10px] font-medium text-slate-400">
                        {translations["memory.visitDateLabel"]}
                      </label>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => setVisitDate(facade.getLocalIsoDate(0))}
                          className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-200 hover:border-emerald-400/60"
                        >
                          {translations["memory.dateToday"]}
                        </button>
                        <button
                          type="button"
                          onClick={() => setVisitDate(facade.getLocalIsoDate(-1))}
                          className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-200 hover:border-emerald-400/60"
                        >
                          {translations["memory.dateYesterday"]}
                        </button>
                      </div>
                    </div>
                    <input
                      type="date"
                      required
                      value={visitDate}
                      onChange={(e) => setVisitDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-emerald-400"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[10px] font-medium text-slate-400">
                      {translations["memory.companionsLabel"]}
                    </label>
                    <div className="mb-1.5 flex flex-wrap gap-1">
                      {companionSuggestions.map((person) => {
                        const active =
                          parseCommaItems(visitCompanionsText).includes(person);
                        return (
                          <button
                            key={person}
                            type="button"
                            onClick={() =>
                              toggleCommaItem(
                                visitCompanionsText,
                                person,
                                setVisitCompanionsText,
                              )
                            }
                            className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                              active
                                ? "border-violet-400/60 bg-violet-500/25 text-violet-100"
                                : "border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            @{person}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={visitCompanionsText}
                      onChange={(e) => setVisitCompanionsText(e.target.value)}
                      placeholder={translations["memory.companionsPlaceholder"]}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-violet-400"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap gap-1">
                      {occasionPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            setVisitOccasion((prev) =>
                              prev === preset ? "" : preset,
                            )
                          }
                          className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                            visitOccasion === preset
                              ? "border-amber-400/60 bg-amber-500/25 text-amber-100"
                              : "border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-400">
                        {translations["memory.visitRatingLabel"]}
                      </span>
                      <div className="flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={() =>
                              setVisitRating((prev) =>
                                prev === star ? null : star,
                              )
                            }
                            className="p-0.5"
                          >
                            <Star
                              className={`h-3.5 w-3.5 ${
                                visitRating !== null && star <= visitRating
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
                    value={visitNote}
                    onChange={(e) => setVisitNote(e.target.value)}
                    placeholder={translations["memory.visitNotePlaceholder"]}
                    className="w-full resize-none rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-400"
                  />

                  <div className="flex items-center justify-between gap-2">
                    <input
                      ref={visitPhotoInputRef}
                      type="file"
                      accept="image/*,.heic,.heif"
                      multiple
                      onChange={handleVisitPhotoFilesSelect}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => visitPhotoInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] text-slate-200 hover:border-emerald-400/50"
                    >
                      <Camera className="h-3 w-3 text-emerald-300" />
                      <span>
                        {visitPhotos.length > 0
                          ? facade.t("memory.photosSelectedCount", {
                              count: visitPhotos.length,
                            })
                          : translations["memory.attachPhotosLabel"]}
                      </span>
                    </button>
                    {visitPhotos.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setVisitPhotos([])}
                        className="text-[10px] text-slate-400 hover:text-rose-300"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={isSaving}
                    data-testid="save-visit-log-submit"
                    className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{translations["memory.saveVisitAction"]}</span>
                  </button>
                </form>
              )}

              {facade.getSortedVisitLogs(selectedPlace).length === 0 ? (
                <p className="text-[11px] leading-relaxed text-slate-400">
                  {translations["memory.emptyVisitLogs"]}
                </p>
              ) : (
                <ol className="space-y-2.5 border-l-2 border-emerald-500/35 pl-3">
                  {facade.getSortedVisitLogs(selectedPlace).map((log) => (
                    <li
                      key={log.id}
                      data-testid="visit-log-entry"
                      className="relative rounded-lg border border-slate-800 bg-slate-900/75 p-2.5 text-xs"
                    >
                      <span className="absolute top-3 -left-[17px] h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-slate-950" />
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-emerald-300">
                            {log.date}
                          </span>
                          {log.occasion && (
                            <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.25 text-[10px] text-amber-200">
                              {log.occasion}
                            </span>
                          )}
                          {log.rating !== undefined && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300">
                              <Star className="h-2.5 w-2.5 fill-amber-300" />
                              {log.rating}
                            </span>
                          )}
                        </div>
                        {!isReadOnly && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() =>
                              void facade.removeVisitLog(selectedPlace.id, log.id)
                            }
                            aria-label={translations["memory.deleteVisitAria"]}
                            title={translations["memory.deleteVisitAria"]}
                            className="rounded p-0.5 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      {log.companions.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {log.companions.map((person) => (
                            <button
                              key={person}
                              type="button"
                              onClick={() => facade.setCompanionFilter(person)}
                              className="rounded-full border border-violet-400/35 bg-violet-500/15 px-2 py-0.25 text-[10px] text-violet-200 hover:bg-violet-500/30"
                            >
                              @{person}
                            </button>
                          ))}
                        </div>
                      )}

                      {log.note.trim().length > 0 && (
                        <p className="mt-1.5 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-200">
                          {log.note}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {Object.keys(selectedPlace.properties.metrics ?? {}).length > 0 && (
              <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/8 p-3">
                <span className="mb-2 block text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                  {translations["editor.metricsSection"]}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(selectedPlace.properties.metrics).map(
                    ([metricKey, metricValue]) => (
                      <div
                        key={metricKey}
                        className="rounded-lg bg-slate-950/70 px-2.5 py-1.5"
                      >
                        <span className="block text-[10px] text-slate-400">
                          {metricKey}
                        </span>
                        <span className="font-mono text-sm font-bold text-cyan-200">
                          {metricValue.toLocaleString()}
                        </span>
                      </div>
                    ),
                  )}
                </div>
              </div>
            )}

            {Object.keys(selectedPlace.properties.attributes ?? {}).length >
              0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <span className="mb-2 block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {translations["editor.attributesSection"]}
                </span>
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  {Object.entries(selectedPlace.properties.attributes).map(
                    ([attrKey, attrVal]) => (
                      <div key={attrKey}>
                        <dt className="text-[10px] text-slate-500">{attrKey}</dt>
                        <dd className="font-medium text-slate-200">
                          {attrVal === null ? "—" : String(attrVal)}
                        </dd>
                      </div>
                    ),
                  )}
                </dl>
              </div>
            )}

            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
              <span className="mb-2 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {translations["editor.fieldNotes"]}
              </span>
              <MarkdownPreview
                content={selectedPlace.properties.markdownNote}
                emptyMessage={translations["editor.emptyNotes"]}
              />
            </div>

            {/* Local Photo Thumbnail Gallery + Studio Add Photo Button */}
            {(selectedPlace.properties.images.length > 0 || !isReadOnly) && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <Camera className="h-3 w-3 text-emerald-400" />
                    {translations["photo.galleryTitle"]}
                  </span>

                  {!isReadOnly && (
                    <>
                      <input
                        ref={photoInputRef}
                        type="file"
                        accept="image/*,.heic,.heif"
                        multiple
                        onChange={handleAttachPhotoFiles}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => photoInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        <ImagePlus className="h-3 w-3" />
                        {translations["photo.addPhotoButton"]}
                      </button>
                    </>
                  )}
                </div>

                {selectedPlace.properties.images.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {selectedPlace.properties.images.map((imgRef, idx) => {
                      const src = resolvedImages[imgRef] ?? imgRef;
                      return (
                        <div
                          key={`${imgRef}-${idx}`}
                          className="group relative aspect-square overflow-hidden rounded-lg border border-slate-700/70 bg-slate-900 transition hover:border-emerald-400/70"
                        >
                          <button
                            type="button"
                            onClick={() => setLightboxImageUrl(src)}
                            className="h-full w-full"
                          >
                            <img
                              src={src}
                              alt={`${selectedPlace.properties.title} #${idx + 1}`}
                              loading="lazy"
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                            />
                          </button>
                          {!isReadOnly && (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() =>
                                void facade.removePhotoFromPlace(
                                  selectedPlace.id,
                                  imgRef,
                                )
                              }
                              aria-label={translations["memory.removePhotoAria"]}
                              title={translations["memory.removePhotoAria"]}
                              className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-950/80 text-slate-200 opacity-90 shadow transition hover:bg-rose-600 hover:text-white disabled:opacity-40"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-0.5 text-[11px] text-slate-500">
              <p>ID: {selectedPlace.id}</p>
              <p>
                {facade.t("editor.updatedLabel", {
                  time: new Date(
                    selectedPlace.properties.updatedAt,
                  ).toLocaleString(locale),
                })}
              </p>
            </div>
          </div>

          {!isReadOnly && (
            <div className="border-t border-slate-800 bg-slate-950/70 p-3.5">
              {confirmingDelete ? (
                <div className="space-y-2">
                  <p className="text-xs text-rose-300">
                    {facade.t("editor.confirmDeletePrompt", {
                      title: selectedPlace.properties.title,
                    })}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleDelete}
                      className="flex-1 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                    >
                      {isSaving
                        ? translations["editor.deleting"]
                        : translations["editor.confirmDeleteAction"]}
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setConfirmingDelete(false)}
                      className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300 transition hover:bg-slate-800"
                    >
                      {translations["editor.cancel"]}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => facade.openEditDraft(selectedPlace.id)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/20 px-3 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/30"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    {translations["editor.editButton"]}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {translations["editor.deleteButton"]}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Form Mode (Studio mode only) */}
      {!isReadOnly && (editorMode === "create" || editorMode === "edit") && (
        <form
          onSubmit={handleSubmit}
          className="flex flex-1 flex-col overflow-hidden"
        >
          <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
            {(errorMessage || validationIssues.length > 0) && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                <p className="font-semibold">
                  {translations["editor.validationFailed"]}
                </p>
                {errorMessage && (
                  <p className="mt-0.5 text-[11px] text-rose-300/90">
                    {errorMessage}
                  </p>
                )}
                {validationIssues.length > 0 && (
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-rose-300">
                    {validationIssues.map((issue, idx) => (
                      <li key={`${issue.path}-${idx}`}>
                        <span className="font-mono">{issue.path}</span>:{" "}
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                {translations["editor.formTitleLabel"]}
              </label>
              <input
                required
                type="text"
                value={form.title}
                onChange={(event) =>
                  setForm({ ...form, title: event.target.value })
                }
                placeholder={translations["editor.formTitlePlaceholder"]}
                className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
              />
            </div>

            {/* Searchable Global ISO-2 Country Selector */}
            <div className="relative">
              <label className="mb-1 block text-xs font-medium text-slate-300">
                {translations["editor.formCountryLabel"]}
              </label>
              <div className="flex gap-1.5">
                <button
                  ref={countryTriggerRef}
                  type="button"
                  aria-expanded={countryDropdownOpen}
                  onClick={() => setCountryDropdownOpen((prev) => !prev)}
                  className="flex flex-1 items-center justify-between rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-left text-xs text-slate-100 outline-none transition hover:border-slate-600 focus:border-sky-500"
                >
                  <span className="truncate">
                    <span className="mr-1.5 font-mono font-bold text-sky-300">
                      {form.countryCode || "--"}
                    </span>
                    {form.countryCode
                      ? facade.getCountryDisplayName(form.countryCode)
                      : ""}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                </button>

                <input
                  required
                  maxLength={2}
                  aria-label={translations["editor.formCountryLabel"]}
                  value={form.countryCode}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      countryCode: event.target.value.toUpperCase(),
                    })
                  }
                  placeholder="TW"
                  className="w-16 rounded-xl border border-slate-700 bg-slate-950/80 px-2.5 py-2 text-center font-mono text-xs uppercase text-slate-100 outline-none focus:border-sky-500"
                />
              </div>

              <PortalPopover
                isOpen={countryDropdownOpen}
                anchorRef={countryTriggerRef}
                onClose={() => setCountryDropdownOpen(false)}
                offsetY={6}
                role="listbox"
                ariaLabel={translations["editor.formCountryLabel"]}
                className="w-80 overflow-hidden rounded-xl border border-slate-700/90 bg-slate-900/98 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
              >
                <div className="relative border-b border-slate-800 p-2">
                  <Search className="pointer-events-none absolute top-1/2 left-4 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    autoFocus
                    type="text"
                    value={countryQuery}
                    onChange={(event) => setCountryQuery(event.target.value)}
                    placeholder={
                      translations["editor.formCountrySearchPlaceholder"]
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pr-2.5 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                  />
                </div>
                <ul className="max-h-48 overflow-y-auto p-1">
                  {matchedCountries.length === 0 ? (
                    <li className="px-3 py-2.5 text-center text-[11px] text-slate-400">
                      {translations["editor.formCountryNoMatches"]}
                    </li>
                  ) : (
                    matchedCountries.map((entry) => {
                      const primaryName =
                        locale === "zh-TW" ? entry.nameZhTw : entry.nameEn;
                      const secondaryName =
                        locale === "zh-TW" ? entry.nameEn : entry.nameZhTw;
                      const selected = form.countryCode === entry.code;

                      return (
                        <li key={entry.code}>
                          <button
                            type="button"
                            onClick={() => {
                              setForm({ ...form, countryCode: entry.code });
                              setCountryDropdownOpen(false);
                              setCountryQuery("");
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                              selected
                                ? "bg-sky-500/20 text-sky-200"
                                : "text-slate-200 hover:bg-slate-800"
                            }`}
                          >
                            <span className="truncate">
                              <span className="mr-2 font-mono font-bold text-sky-400">
                                {entry.code}
                              </span>
                              {primaryName}
                            </span>
                            <span className="ml-2 shrink-0 text-[10px] text-slate-400">
                              {secondaryName}
                            </span>
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>
              </PortalPopover>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["editor.formCityLabel"]}
                </label>
                <input
                  required
                  type="text"
                  value={form.city}
                  onChange={(event) =>
                    setForm({ ...form, city: event.target.value })
                  }
                  placeholder={translations["editor.formCityPlaceholder"]}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["editor.formStateLabel"]}
                </label>
                <input
                  type="text"
                  value={form.stateOrRegion}
                  onChange={(event) =>
                    setForm({ ...form, stateOrRegion: event.target.value })
                  }
                  placeholder={translations["editor.formStatePlaceholder"]}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["editor.formStatusLabel"]}
                </label>
                <select
                  value={form.status}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      status: event.target.value as PlaceStatus,
                    })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                >
                  {PLACE_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status === "visited"
                        ? translations["status.visited"]
                        : translations["status.wishlist"]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["editor.formCategoryLabel"]}
                </label>
                <select
                  value={form.category}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      category: event.target.value as PlaceCategory,
                    })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                >
                  {PLACE_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {translations[CATEGORY_TRANSLATION_KEYS[category]]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Coordinates + Map Picker */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">
                  {translations["editor.formCoordinatesLabel"]}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    facade.setPickCoordinateMode(!isPickCoordinateMode)
                  }
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                    isPickCoordinateMode
                      ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  <Crosshair className="h-3 w-3" />
                  {isPickCoordinateMode
                    ? translations["editor.pickingOnMap"]
                    : translations["editor.pickOnMap"]}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  type="number"
                  step="any"
                  value={form.longitude}
                  onChange={(event) =>
                    setForm({ ...form, longitude: event.target.value })
                  }
                  placeholder={translations["editor.longitudePlaceholder"]}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                />
                <input
                  required
                  type="number"
                  step="any"
                  value={form.latitude}
                  onChange={(event) =>
                    setForm({ ...form, latitude: event.target.value })
                  }
                  placeholder={translations["editor.latitudePlaceholder"]}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </div>

              {isReverseGeocoding && (
                <p className="mt-2 animate-pulse text-[11px] text-sky-300">
                  {translations["editor.autoFillingAddress"]}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["editor.formRatingLabel"]}
                </label>
                <select
                  value={form.rating}
                  onChange={(event) =>
                    setForm({ ...form, rating: event.target.value })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                >
                  <option value="">{translations["editor.ratingNone"]}</option>
                  <option value="5">{translations["editor.rating5"]}</option>
                  <option value="4">{translations["editor.rating4"]}</option>
                  <option value="3">{translations["editor.rating3"]}</option>
                  <option value="2">{translations["editor.rating2"]}</option>
                  <option value="1">{translations["editor.rating1"]}</option>
                </select>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-1">
                  <label className="text-xs font-medium text-slate-300">
                    {translations["editor.formVisitedDateLabel"]}
                  </label>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          visitedDate: facade.getLocalIsoDate(0),
                        })
                      }
                      className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.25 text-[10px] text-slate-300 hover:border-emerald-400/60 hover:text-white"
                    >
                      {translations["memory.dateToday"]}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          visitedDate: facade.getLocalIsoDate(-1),
                        })
                      }
                      className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.25 text-[10px] text-slate-300 hover:border-emerald-400/60 hover:text-white"
                    >
                      {translations["memory.dateYesterday"]}
                    </button>
                  </div>
                </div>
                <input
                  type="date"
                  value={form.visitedDate}
                  onChange={(event) =>
                    setForm({ ...form, visitedDate: event.target.value })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["editor.formTripDayLabel"]}
                </label>
                <input
                  type="number"
                  min={1}
                  max={9999}
                  step={1}
                  placeholder="1"
                  value={form.tripDay}
                  onChange={(event) =>
                    setForm({ ...form, tripDay: event.target.value })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {translations["editor.formTripOrderLabel"]}
                </label>
                <input
                  type="number"
                  min={1}
                  max={9999}
                  step={1}
                  placeholder="1"
                  value={form.tripOrder}
                  onChange={(event) =>
                    setForm({ ...form, tripOrder: event.target.value })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
            </div>

            {/* Companions Field with Quick-Pick Capsules */}
            <div>
              <label className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-slate-300">
                <Users className="h-3.5 w-3.5 text-violet-400" />
                <span>{translations["memory.companionsLabel"]}</span>
              </label>
              <div className="mb-1.5 flex flex-wrap gap-1">
                {companionSuggestions.map((person) => {
                  const active = parseCommaItems(form.companionsText).includes(
                    person,
                  );
                  return (
                    <button
                      key={person}
                      type="button"
                      onClick={() =>
                        toggleCommaItem(form.companionsText, person, (next) =>
                          setForm({ ...form, companionsText: next }),
                        )
                      }
                      className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                        active
                          ? "border-violet-400/60 bg-violet-500/25 text-violet-100"
                          : "border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      @{person}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={form.companionsText}
                onChange={(event) =>
                  setForm({ ...form, companionsText: event.target.value })
                }
                placeholder={translations["memory.companionsPlaceholder"]}
                className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-violet-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                {translations["editor.formTagsLabel"]}
              </label>
              <div className="mb-1.5 flex flex-wrap gap-1">
                {occasionPresets.map((preset) => {
                  const active = parseCommaItems(form.tagsText).includes(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        toggleCommaItem(form.tagsText, preset, (next) =>
                          setForm({ ...form, tagsText: next }),
                        )
                      }
                      className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                        active
                          ? "border-sky-400/60 bg-sky-500/25 text-sky-100"
                          : "border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      #{preset}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={form.tagsText}
                onChange={(event) =>
                  setForm({ ...form, tagsText: event.target.value })
                }
                placeholder={translations["editor.formTagsPlaceholder"]}
                className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-slate-300">
                  {translations["editor.formMarkdownNoteLabel"]}
                </label>
                <div className="flex gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setNoteTab("write")}
                    className={`rounded px-2 py-0.5 ${
                      noteTab === "write"
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {translations["editor.noteTabWrite"]}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteTab("preview")}
                    className={`rounded px-2 py-0.5 ${
                      noteTab === "preview"
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {translations["editor.noteTabPreview"]}
                  </button>
                </div>
              </div>

              {noteTab === "write" ? (
                <textarea
                  rows={4}
                  value={form.markdownNote}
                  onChange={(event) =>
                    setForm({ ...form, markdownNote: event.target.value })
                  }
                  placeholder={translations["editor.formMarkdownPlaceholder"]}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              ) : (
                <div className="min-h-24 rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                  <MarkdownPreview
                    content={form.markdownNote}
                    emptyMessage={translations["editor.emptyNotes"]}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="flex gap-2 border-t border-slate-800 bg-slate-950/70 p-3.5">
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {isSaving
                ? translations["editor.saving"]
                : editorMode === "edit"
                  ? translations["editor.saveChanges"]
                  : translations["editor.createPlace"]}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => facade.closeEditor()}
              className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              {translations["editor.cancel"]}
            </button>
          </div>
        </form>
      )}

      {/* Full-screen Portal Photo Lightbox (z-60) */}
      {lightboxImageUrl &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={translations["photo.galleryTitle"]}
            onClick={() => setLightboxImageUrl(null)}
            className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-center justify-center bg-slate-950/88 p-6 backdrop-blur-md`}
          >
            <button
              type="button"
              onClick={() => setLightboxImageUrl(null)}
              aria-label={translations["photo.lightboxCloseAria"]}
              className="absolute top-6 right-6 rounded-full border border-slate-700 bg-slate-900/90 p-2 text-slate-200 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={lightboxImageUrl}
              alt={selectedPlace?.properties.title ?? "Photo preview"}
              onClick={(event) => event.stopPropagation()}
              className="max-h-[85vh] max-w-[90vw] rounded-2xl border border-slate-700/80 object-contain shadow-2xl"
            />
          </div>,
          document.body,
        )}
    </aside>
  );
}
