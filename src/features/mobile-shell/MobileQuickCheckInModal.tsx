import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Loader2,
  LocateFixed,
  MapPin,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type {
  GeocodingResult,
  PlaceCategory,
  PlaceStatus,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface MobileQuickCheckInModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

const QUICK_TAGS_ZH = ["美食", "咖啡廳", "餐廳", "景點", "口袋名單"] as const;
const QUICK_TAGS_EN = ["food", "cafe", "restaurant", "scenic", "favorite"] as const;

const QUICK_CATEGORIES: readonly {
  readonly value: PlaceCategory;
  readonly labelKey:
    | "category.cafe"
    | "category.travel"
    | "category.landmark"
    | "category.personal"
    | "category.tech_hub";
}[] = [
  { value: "cafe", labelKey: "category.cafe" },
  { value: "travel", labelKey: "category.travel" },
  { value: "landmark", labelKey: "category.landmark" },
  { value: "personal", labelKey: "category.personal" },
  { value: "tech_hub", labelKey: "category.tech_hub" },
];

/**
 * Mobile Quick Check-In Modal (`z-60`, `studio` & `pwa` modes only).
 * Enables 1-tap GPS check-in or Photon place-name search so users on iPhone
 * can save restaurants, cafes, tags, and quick notes directly into IndexedDB.
 */
export function MobileQuickCheckInModal({
  isOpen,
  onClose,
}: MobileQuickCheckInModalProps) {
  const facade = useWorldMapFacade();
  const { isReadOnly, isSaving, locale, translations } = useWorldMapSnapshot();

  const [sourceTab, setSourceTab] = useState<"gps" | "search">("gps");
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<PlaceStatus>("wishlist");
  const [category, setCategory] = useState<PlaceCategory>("cafe");
  const [countryCode, setCountryCode] = useState("TW");
  const [city, setCity] = useState("Taipei");
  const [stateOrRegion, setStateOrRegion] = useState("");
  const [lng, setLng] = useState(121.5645);
  const [lat, setLat] = useState(25.0339);
  const [tagsText, setTagsText] = useState("");
  const [note, setNote] = useState("");

  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<readonly GeocodingResult[]>(
    [],
  );
  const [isSearching, setIsSearching] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || isReadOnly) {
      return;
    }
    const [centerLng, centerLat] = facade.getCurrentMapCenter();
    setLng(Number(centerLng.toFixed(5)));
    setLat(Number(centerLat.toFixed(5)));
    setTitle("");
    setStatus("wishlist");
    setCategory("cafe");
    setTagsText("");
    setNote("");
    setSearchQuery("");
    setSearchResults([]);
    setGpsError(null);
    setLocalError(null);
    setSourceTab("gps");
  }, [isOpen, isReadOnly, facade]);

  useEffect(() => {
    if (!isOpen || sourceTab !== "search") {
      return;
    }
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);
    void facade
      .searchGlobalPlaces(trimmed, { debounced: true, limit: 5 })
      .then((hits) => {
        if (!cancelled) {
          setSearchResults(hits);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSearchResults([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsSearching(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, sourceTab, searchQuery, facade]);

  if (!isOpen || isReadOnly || typeof document === "undefined") {
    return null;
  }

  const quickTagChoices = locale === "zh-TW" ? QUICK_TAGS_ZH : QUICK_TAGS_EN;

  const parseTags = (raw: string): string[] =>
    Array.from(
      new Set(
        raw
          .split(/[,，\s]+/)
          .map((item) => item.replace(/^#+/, "").trim())
          .filter((item) => item.length > 0),
      ),
    );

  const toggleQuickTag = (tag: string) => {
    const existing = parseTags(tagsText);
    const next = existing.includes(tag)
      ? existing.filter((item) => item !== tag)
      : [...existing, tag];
    setTagsText(next.join(", "));
  };

  // On-demand GPS acquisition triggered strictly by explicit user tap
  const handleAcquireGps = () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.geolocation ||
      typeof navigator.geolocation.getCurrentPosition !== "function"
    ) {
      setGpsError(translations["gps.unavailableError"]);
      return;
    }

    setGpsError(null);
    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const nextLng = Number(position.coords.longitude.toFixed(5));
        const nextLat = Number(position.coords.latitude.toFixed(5));
        setLng(nextLng);
        setLat(nextLat);
        setIsLocatingGps(false);
        facade.flyToCurrentUserLocation(
          nextLng,
          nextLat,
          position.coords.accuracy,
        );
      },
      () => {
        setIsLocatingGps(false);
        setGpsError(translations["gps.permissionDeniedError"]);
      },
      {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 30_000,
      },
    );
  };

  const handleSelectSearchHit = (hit: GeocodingResult) => {
    setTitle(hit.title);
    setLng(Number(hit.lng.toFixed(5)));
    setLat(Number(hit.lat.toFixed(5)));
    if (/^[A-Z]{2}$/.test(hit.countryCode)) {
      setCountryCode(hit.countryCode);
    }
    if (hit.city.trim().length > 0) {
      setCity(hit.city.trim());
    }
    setStateOrRegion(hit.stateOrRegion ?? "");
    facade.flyToGeocodingResult(hit);
    setSourceTab("gps");
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setLocalError(translations["editor.validationFailed"]);
      return;
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    try {
      await facade.createPlace({
        title: cleanTitle,
        countryCode: /^[A-Z]{2}$/.test(countryCode.trim().toUpperCase())
          ? countryCode.trim().toUpperCase()
          : "TW",
        city: city.trim() || (locale === "zh-TW" ? "未指定城市" : "Local"),
        ...(stateOrRegion.trim()
          ? { stateOrRegion: stateOrRegion.trim() }
          : {}),
        status,
        category,
        coordinates: [lng, lat],
        tags: parseTags(tagsText),
        ...(status === "visited" ? { visitedDate: todayIso } : {}),
        markdownNote: note.trim(),
        images: [],
        attributes: {},
        metrics: {},
      });
      onClose();
    } catch (error) {
      setLocalError(
        error instanceof Error
          ? error.message
          : translations["editor.validationFailed"],
      );
    }
  };

  const activeTags = parseTags(tagsText);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={translations["quickAdd.modalTitle"]}
      data-testid="mobile-quick-checkin-modal"
      style={{
        paddingTop: "max(12px, var(--sat, 0px))",
        paddingBottom: "max(12px, var(--sab, 0px))",
      }}
      className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-end justify-center bg-slate-950/75 px-3 backdrop-blur-sm sm:items-center`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-700/85 bg-slate-900/98 shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">
              {translations["quickAdd.modalTitle"]}
            </h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                facade.openCreateDraft([lng, lat]);
              }}
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-sky-300 hover:bg-slate-800"
            >
              {translations["quickAdd.openFullEditor"]}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={translations["editor.closeAria"]}
              className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Location Source Switcher */}
        <div className="grid shrink-0 grid-cols-2 gap-1 border-b border-slate-800 bg-slate-950/60 p-2">
          <button
            type="button"
            onClick={() => setSourceTab("gps")}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition ${
              sourceTab === "gps"
                ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/45"
                : "text-slate-400"
            }`}
          >
            <LocateFixed className="h-4 w-4" />
            <span>{translations["quickAdd.tabGps"]}</span>
          </button>
          <button
            type="button"
            onClick={() => setSourceTab("search")}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition ${
              sourceTab === "search"
                ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/45"
                : "text-slate-400"
            }`}
          >
            <Search className="h-4 w-4" />
            <span>{translations["quickAdd.tabSearch"]}</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mobile-sheet-scroll flex-1 space-y-3.5 overflow-y-auto p-4 text-xs"
        >
          {sourceTab === "search" ? (
            <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={translations["quickAdd.searchPlaceholder"]}
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-900 pr-3 pl-9 text-xs text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
                />
              </div>
              {isSearching && (
                <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                  {translations["search.searching"]}
                </p>
              )}
              {searchResults.length > 0 && (
                <ul className="space-y-1">
                  {searchResults.map((hit) => (
                    <li key={hit.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectSearchHit(hit)}
                        className="flex min-h-[44px] w-full items-start gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2 text-left active:bg-slate-800"
                      >
                        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold text-slate-100">
                            {hit.title}
                          </span>
                          <span className="block truncate text-[11px] text-slate-400">
                            {hit.subtitle}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">
                  {translations["editor.coordinatesLabel"]}
                </p>
                <p className="mt-0.5 font-mono text-xs text-emerald-200">
                  {lat.toFixed(4)}, {lng.toFixed(4)}
                </p>
              </div>
              <button
                type="button"
                disabled={isLocatingGps}
                onClick={handleAcquireGps}
                className="mobile-touch-target inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-3 text-xs font-semibold text-emerald-100 active:bg-emerald-500/35 disabled:opacity-55"
              >
                {isLocatingGps ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LocateFixed className="h-4 w-4" />
                )}
                <span>{translations["quickAdd.useCurrentGps"]}</span>
              </button>
            </div>
          )}

          {gpsError && (
            <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              {gpsError}
            </p>
          )}

          {/* Place Title */}
          <label className="block space-y-1">
            <span className="font-semibold text-slate-200">
              {translations["quickAdd.nameLabel"]} *
            </span>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={translations["quickAdd.namePlaceholder"]}
              className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
            />
          </label>

          {/* Status Toggle (Wishlist / Visited) */}
          <div className="grid grid-cols-2 gap-2">
            {(["wishlist", "visited"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={status === option}
                onClick={() => setStatus(option)}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition ${
                  status === option
                    ? option === "visited"
                      ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
                      : "border-amber-400/60 bg-amber-500/20 text-amber-100"
                    : "border-slate-800 bg-slate-950/70 text-slate-400"
                }`}
              >
                {status === option && <Check className="h-3.5 w-3.5" />}
                <span>
                  {option === "visited"
                    ? translations["status.visited"]
                    : translations["status.wishlist"]}
                </span>
              </button>
            ))}
          </div>

          {/* Compact Category Pills */}
          <div className="flex flex-wrap gap-1.5">
            {QUICK_CATEGORIES.map(({ value, labelKey }) => (
              <button
                key={value}
                type="button"
                onClick={() => setCategory(value)}
                className={`min-h-[36px] rounded-full border px-3 text-[11px] font-medium transition ${
                  category === value
                    ? "border-sky-400/55 bg-sky-500/20 text-sky-100"
                    : "border-slate-800 bg-slate-950/70 text-slate-400"
                }`}
              >
                {translations[labelKey]}
              </button>
            ))}
          </div>

          {/* Quick Tags + Custom Tags Input */}
          <div className="space-y-1.5">
            <span className="block font-semibold text-slate-200">
              {translations["quickAdd.tagsQuickLabel"]}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {quickTagChoices.map((tag) => {
                const selected = activeTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleQuickTag(tag)}
                    className={`min-h-[36px] rounded-full border px-2.5 text-[11px] font-medium transition ${
                      selected
                        ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-100"
                        : "border-slate-800 bg-slate-950/70 text-slate-300"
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
              className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          {/* Short Note */}
          <label className="block space-y-1">
            <span className="font-semibold text-slate-200">
              {translations["quickAdd.noteLabel"]}
            </span>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={translations["quickAdd.notePlaceholder"]}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </label>

          {localError && (
            <p className="rounded-xl border border-rose-500/45 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              {localError}
            </p>
          )}

          <button
            type="submit"
            disabled={isSaving}
            className="mobile-touch-target flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-400 text-sm font-bold text-slate-950 shadow-lg transition active:bg-emerald-300 disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <MapPin className="h-4 w-4" />
            )}
            <span>{translations["quickAdd.submitButton"]}</span>
          </button>
        </form>
      </div>
    </div>,
    document.body,
  );
}
