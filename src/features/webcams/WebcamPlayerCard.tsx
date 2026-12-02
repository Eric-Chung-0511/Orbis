import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Clock,
  Crosshair,
  ExternalLink,
  GripHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Video,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  normalizeYoutubeNoCookieEmbedUrl,
  WEBCAM_CATEGORIES,
  WEBCAM_FEED_TYPES,
  type CreateLiveWebcamInput,
  type LiveWebcamItem,
  type TranslationKey,
  type WebcamCategory,
  type WebcamFeedType,
} from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

const CATEGORY_LABEL_KEYS: Record<WebcamCategory, TranslationKey> = {
  city: "webcam.categoryCity",
  scenic: "webcam.categoryScenic",
  traffic: "webcam.categoryTraffic",
  harbor: "webcam.categoryHarbor",
  nature: "webcam.categoryNature",
};

const FEED_TYPE_LABEL_KEYS: Record<WebcamFeedType, TranslationKey> = {
  youtube_live: "webcam.feedYoutube",
  snapshot_image: "webcam.feedSnapshot",
  external_portal: "webcam.feedExternalPortal",
};

function appendSnapshotCacheBuster(url: string, tick: number): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}_t=${tick}`;
}

interface WebcamPlayerCardProps {
  readonly embeddedInSheet?: boolean;
  readonly hidePlayerCard?: boolean;
}

export function WebcamPlayerCard({
  embeddedInSheet = false,
  hidePlayerCard = false,
}: WebcamPlayerCardProps = {}) {
  const facade = useWorldMapFacade();
  const { webcams, isReadOnly, locale, translations } = useWorldMapSnapshot();
  const selected = webcams.selectedWebcam;

  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const dragOriginRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [editStreamUrl, setEditStreamUrl] = useState("");
  const [editSourcePageUrl, setEditSourcePageUrl] = useState("");
  const [editFeedType, setEditFeedType] = useState<WebcamFeedType>("youtube_live");
  const [editAttribution, setEditAttribution] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);

  // Add custom webcam modal state
  const [addNameZh, setAddNameZh] = useState("");
  const [addNameEn, setAddNameEn] = useState("");
  const [addCity, setAddCity] = useState("");
  const [addCountry, setAddCountry] = useState("TW");
  const [addCategory, setAddCategory] = useState<WebcamCategory>("city");
  const [addFeedType, setAddFeedType] = useState<WebcamFeedType>("youtube_live");
  const [addStreamUrl, setAddStreamUrl] = useState("");
  const [addSourcePageUrl, setAddSourcePageUrl] = useState("");
  const [addAttribution, setAddAttribution] = useState("");
  const [addLng, setAddLng] = useState("121.5645");
  const [addLat, setAddLat] = useState("25.0339");
  const [addError, setAddError] = useState<string | null>(null);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);

  useEffect(() => {
    setIsEditing(false);
    setEditError(null);
    if (selected) {
      setEditStreamUrl(selected.streamUrl);
      setEditSourcePageUrl(selected.sourcePageUrl);
      setEditFeedType(selected.feedType);
      setEditAttribution(selected.operatorAttribution);
    }
  }, [selected?.id, selected?.streamUrl, selected?.sourcePageUrl, selected?.feedType, selected?.operatorAttribution]);

  useEffect(() => {
    if (!webcams.isAddModalOpen) {
      setAddError(null);
      return;
    }
    const [lng, lat] = facade.getCurrentMapCenter();
    setAddLng(lng.toFixed(4));
    setAddLat(lat.toFixed(4));
  }, [webcams.isAddModalOpen, facade]);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const origin = dragOriginRef.current;
      if (!origin) return;
      setDragOffset({
        x: origin.origX + (event.clientX - origin.startX),
        y: origin.origY + (event.clientY - origin.startY),
      });
    };
    const handlePointerUp = () => {
      dragOriginRef.current = null;
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, []);

  const handleSaveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || isReadOnly) return;
    setEditError(null);
    setIsSubmittingEdit(true);
    try {
      await facade.updateWebcam(selected.id, {
        streamUrl: editStreamUrl.trim(),
        sourcePageUrl: editSourcePageUrl.trim(),
        feedType: editFeedType,
        operatorAttribution: editAttribution.trim(),
      });
      setIsEditing(false);
    } catch (error) {
      setEditError(
        error instanceof Error ? error.message : "Failed to update webcam.",
      );
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  const handleCreateCustomWebcam = async (event: FormEvent) => {
    event.preventDefault();
    if (isReadOnly) return;
    setAddError(null);
    const parsedLng = Number(addLng);
    const parsedLat = Number(addLat);
    if (!Number.isFinite(parsedLng) || !Number.isFinite(parsedLat)) {
      setAddError("Longitude and latitude must be valid numbers.");
      return;
    }

    const input: CreateLiveWebcamInput = {
      name: {
        "zh-TW": addNameZh.trim() || addNameEn.trim(),
        en: addNameEn.trim() || addNameZh.trim(),
      },
      city: addCity.trim(),
      countryCode: addCountry.trim().toUpperCase(),
      lng: parsedLng,
      lat: parsedLat,
      category: addCategory,
      feedType: addFeedType,
      streamUrl: addStreamUrl.trim(),
      sourcePageUrl: (addSourcePageUrl.trim() || addStreamUrl.trim()),
      operatorAttribution: addAttribution.trim(),
    };

    setIsSubmittingAdd(true);
    try {
      await facade.addCustomWebcam(input);
      setAddNameZh("");
      setAddNameEn("");
      setAddCity("");
      setAddStreamUrl("");
      setAddSourcePageUrl("");
      setAddAttribution("");
    } catch (error) {
      setAddError(
        error instanceof Error ? error.message : "Failed to add custom webcam.",
      );
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  const renderPlayerBody = (webcam: LiveWebcamItem) => {
    if (webcam.feedType === "youtube_live") {
      const embedUrl = normalizeYoutubeNoCookieEmbedUrl(webcam.streamUrl);
      if (embedUrl) {
        return (
          <div className="space-y-2">
            <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-800 bg-black">
              <iframe
                key={embedUrl}
                src={embedUrl}
                title={webcam.name[locale]}
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="h-full w-full border-0"
              />
            </div>
            <p className="text-[10px] leading-snug text-slate-400">
              {translations["webcam.fallbackHint"]}
            </p>
          </div>
        );
      }
    }

    if (webcam.feedType === "snapshot_image") {
      const imageUrl = appendSnapshotCacheBuster(
        webcam.streamUrl,
        webcams.snapshotTick,
      );
      return (
        <div className="space-y-2">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
            <img
              src={imageUrl}
              alt={webcam.name[locale]}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
            <span>{translations["webcam.snapshotAutoRefresh"]}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => facade.refreshWebcamSnapshot()}
                className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-200 transition hover:bg-slate-700"
              >
                <RefreshCw className="h-2.5 w-2.5 text-rose-300" />
                {translations["webcam.snapshotRefreshNow"]}
              </button>
              <button
                type="button"
                onClick={() =>
                  facade.setWebcamSnapshotPaused(!webcams.snapshotPaused)
                }
                className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-200 transition hover:bg-slate-700"
              >
                {webcams.snapshotPaused ? (
                  <>
                    <Play className="h-2.5 w-2.5 text-emerald-400" />
                    {translations["webcam.snapshotResume"]}
                  </>
                ) : (
                  <>
                    <Pause className="h-2.5 w-2.5 text-amber-300" />
                    {translations["webcam.snapshotPause"]}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-rose-950/35 px-4 py-6 text-center">
        <div className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/35">
          <Video className="h-5 w-5" />
        </div>
        <p className="text-xs leading-relaxed text-slate-300">
          {translations["webcam.portalNotice"]}
        </p>
      </div>
    );
  };

  return (
    <>
      {selected && !hidePlayerCard && (
        <aside
          style={
            embeddedInSheet
              ? undefined
              : {
                  top: "var(--panel-top-offset, 76px)",
                  maxHeight:
                    "calc(100dvh - var(--panel-top-offset, 76px) - var(--panel-bottom-offset, 116px))",
                  transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
                }
          }
          className={
            embeddedInSheet
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : `fixed right-5 ${UI_Z_INDEX.TOOLTIPS_AND_TOASTS} flex w-[min(24.5rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-rose-500/40 bg-slate-900/96 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`
          }
        >
          {/* Draggable header (desktop floating card only) */}
          {!embeddedInSheet && (
          <div
            onPointerDown={(event) => {
              dragOriginRef.current = {
                startX: event.clientX,
                startY: event.clientY,
                origX: dragOffset.x,
                origY: dragOffset.y,
              };
            }}
            className="flex shrink-0 cursor-grab items-start justify-between gap-2 border-b border-slate-800 bg-slate-950/75 px-3.5 py-2.5 active:cursor-grabbing"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-rose-500" />
                <h3 className="truncate text-xs font-semibold text-white">
                  {selected.name[locale]}
                </h3>
                {selected.isCustom && (
                  <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-rose-200">
                    {translations["webcam.customBadge"]}
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <span>
                  {selected.city}, {selected.countryCode}
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] text-rose-200">
                  <Clock className="h-2.5 w-2.5 text-rose-400" />
                  {translations["webcam.localTimeLabel"]}{" "}
                  {facade.formatWebcamLocalTime(selected)}
                </span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-300">
                  {translations[CATEGORY_LABEL_KEYS[selected.category]]}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <GripHorizontal className="h-3.5 w-3.5 text-slate-500" />
              <button
                type="button"
                onClick={() => facade.selectWebcam(null)}
                aria-label={translations["webcam.closeAria"]}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          )}

          {/* Body */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5">
            {renderPlayerBody(selected)}

            {/* Prominent 1-click official browser launch (Resilient Fallback) */}
            <button
              type="button"
              onClick={() => {
                void facade.openExternalUrl(selected.sourcePageUrl);
              }}
              className={`flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-100 ring-1 ring-rose-400/45 transition hover:bg-rose-500/30 hover:text-white ${
                embeddedInSheet ? "min-h-[44px]" : ""
              }`}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {translations["webcam.openOfficialBrowser"]}
            </button>

            {/* Studio-only Edit URL & Delete Custom actions */}
            {!isReadOnly && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsEditing((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
                >
                  <Pencil className="h-3 w-3 text-sky-400" />
                  {translations["webcam.editUrlButton"]}
                </button>
                <button
                  type="button"
                  onClick={() => facade.setWebcamAddModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
                >
                  <Plus className="h-3 w-3 text-emerald-400" />
                  {translations["webcam.addCustomButton"]}
                </button>
                {selected.isCustom && (
                  <button
                    type="button"
                    onClick={() => {
                      void facade.deleteCustomWebcam(selected.id);
                    }}
                    className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/25"
                  >
                    <Trash2 className="h-3 w-3" />
                    {translations["webcam.deleteCustomButton"]}
                  </button>
                )}
              </div>
            )}

            {/* Inline Studio Edit Form */}
            {!isReadOnly && isEditing && (
              <form
                onSubmit={(e) => {
                  void handleSaveEdit(e);
                }}
                className="space-y-2 rounded-xl border border-slate-700/80 bg-slate-950/85 p-2.5"
              >
                <p className="text-[11px] font-semibold text-slate-200">
                  {translations["webcam.formTitleEdit"]}
                </p>
                <label className="block space-y-1 text-[10px] text-slate-400">
                  <span>{translations["webcam.formFeedType"]}</span>
                  <select
                    value={editFeedType}
                    onChange={(e) =>
                      setEditFeedType(e.target.value as WebcamFeedType)
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                  >
                    {WEBCAM_FEED_TYPES.map((ft) => (
                      <option key={ft} value={ft}>
                        {translations[FEED_TYPE_LABEL_KEYS[ft]]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-[10px] text-slate-400">
                  <span>{translations["webcam.formStreamUrl"]}</span>
                  <input
                    type="url"
                    required
                    value={editStreamUrl}
                    onChange={(e) => setEditStreamUrl(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100"
                  />
                </label>
                <label className="block space-y-1 text-[10px] text-slate-400">
                  <span>{translations["webcam.formSourcePageUrl"]}</span>
                  <input
                    type="url"
                    required
                    value={editSourcePageUrl}
                    onChange={(e) => setEditSourcePageUrl(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100"
                  />
                </label>
                <label className="block space-y-1 text-[10px] text-slate-400">
                  <span>{translations["webcam.formAttribution"]}</span>
                  <input
                    type="text"
                    required
                    value={editAttribution}
                    onChange={(e) => setEditAttribution(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                  />
                </label>
                {editError && (
                  <p className="rounded-lg bg-rose-500/15 px-2 py-1 text-[10px] text-rose-200">
                    {editError}
                  </p>
                )}
                <div className="flex justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                  >
                    {translations["webcam.cancelButton"]}
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingEdit}
                    className="rounded-lg bg-emerald-500/25 px-3 py-1 text-[11px] font-semibold text-emerald-100 ring-1 ring-emerald-400/40 hover:bg-emerald-500/35 disabled:opacity-50"
                  >
                    {translations["webcam.saveButton"]}
                  </button>
                </div>
              </form>
            )}

            {/* Mandatory Attribution & View-Only Compliance Banner */}
            <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-950/75 px-2.5 py-2 text-[10px] text-slate-400">
              <p className="truncate">
                <span className="font-semibold text-slate-300">
                  {translations["webcam.attributionLabel"]}:{" "}
                </span>
                {selected.operatorAttribution}
              </p>
              <p className="flex items-center gap-1 text-emerald-300/90">
                <ShieldCheck className="h-3 w-3 shrink-0" />
                <span>{translations["webcam.complianceNotice"]}</span>
              </p>
            </div>
          </div>
        </aside>
      )}

      {/* Studio-Only Add Custom Public Webcam Modal */}
      {!isReadOnly && webcams.isAddModalOpen && (
        <div
          className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm`}
          role="dialog"
          aria-modal="true"
          aria-label={translations["webcam.formTitleAdd"]}
        >
          <form
            onSubmit={(e) => {
              void handleCreateCustomWebcam(e);
            }}
            className="w-full max-w-md space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <Video className="h-4 w-4 text-rose-400" />
                <h3 className="text-sm font-semibold text-white">
                  {translations["webcam.formTitleAdd"]}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => facade.setWebcamAddModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-slate-300">
                <span>{translations["webcam.formNameZh"]}</span>
                <input
                  type="text"
                  required
                  value={addNameZh}
                  onChange={(e) => setAddNameZh(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
              </label>
              <label className="space-y-1 text-[11px] text-slate-300">
                <span>{translations["webcam.formNameEn"]}</span>
                <input
                  type="text"
                  required
                  value={addNameEn}
                  onChange={(e) => setAddNameEn(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-slate-300">
                <span>{translations["webcam.formCity"]}</span>
                <input
                  type="text"
                  required
                  value={addCity}
                  onChange={(e) => setAddCity(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
              </label>
              <label className="space-y-1 text-[11px] text-slate-300">
                <span>{translations["webcam.formCountry"]}</span>
                <input
                  type="text"
                  required
                  maxLength={2}
                  value={addCountry}
                  onChange={(e) => setAddCountry(e.target.value.toUpperCase())}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs uppercase text-white"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-slate-300">
                <span>{translations["webcam.formCategory"]}</span>
                <select
                  value={addCategory}
                  onChange={(e) =>
                    setAddCategory(e.target.value as WebcamCategory)
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                >
                  {WEBCAM_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {translations[CATEGORY_LABEL_KEYS[cat]]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-[11px] text-slate-300">
                <span>{translations["webcam.formFeedType"]}</span>
                <select
                  value={addFeedType}
                  onChange={(e) =>
                    setAddFeedType(e.target.value as WebcamFeedType)
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                >
                  {WEBCAM_FEED_TYPES.map((ft) => (
                    <option key={ft} value={ft}>
                      {translations[FEED_TYPE_LABEL_KEYS[ft]]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-5 items-end gap-2">
              <label className="col-span-2 space-y-1 text-[11px] text-slate-300">
                <span>{translations["webcam.formLng"]}</span>
                <input
                  type="number"
                  step="any"
                  required
                  value={addLng}
                  onChange={(e) => setAddLng(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
              <label className="col-span-2 space-y-1 text-[11px] text-slate-300">
                <span>{translations["webcam.formLat"]}</span>
                <input
                  type="number"
                  step="any"
                  required
                  value={addLat}
                  onChange={(e) => setAddLat(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-white"
                />
              </label>
              <button
                type="button"
                title={translations["webcam.formUseMapCenter"]}
                onClick={() => {
                  const [lng, lat] = facade.getCurrentMapCenter();
                  setAddLng(lng.toFixed(4));
                  setAddLat(lat.toFixed(4));
                }}
                className="flex h-[34px] items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-sky-300 hover:bg-slate-700"
              >
                <Crosshair className="h-3.5 w-3.5" />
              </button>
            </div>

            <label className="block space-y-1 text-[11px] text-slate-300">
              <span>{translations["webcam.formStreamUrl"]}</span>
              <input
                type="url"
                required
                placeholder="HTTPS URL"
                value={addStreamUrl}
                onChange={(e) => setAddStreamUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </label>

            <label className="block space-y-1 text-[11px] text-slate-300">
              <span>{translations["webcam.formSourcePageUrl"]}</span>
              <input
                type="url"
                required
                placeholder="HTTPS URL"
                value={addSourcePageUrl}
                onChange={(e) => setAddSourcePageUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </label>

            <label className="block space-y-1 text-[11px] text-slate-300">
              <span>{translations["webcam.formAttribution"]}</span>
              <input
                type="text"
                required
                value={addAttribution}
                onChange={(e) => setAddAttribution(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </label>

            {addError && (
              <p className="rounded-lg bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-200">
                {addError}
              </p>
            )}

            <div className="flex items-center justify-between border-t border-slate-800 pt-2.5">
              <span className="flex items-center gap-1 text-[10px] text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                {translations["webcam.complianceNotice"]}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => facade.setWebcamAddModalOpen(false)}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                >
                  {translations["webcam.cancelButton"]}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAdd}
                  className="rounded-lg bg-rose-500/25 px-3.5 py-1.5 text-xs font-semibold text-rose-100 ring-1 ring-rose-400/45 hover:bg-rose-500/35 disabled:opacity-50"
                >
                  {translations["webcam.saveButton"]}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
