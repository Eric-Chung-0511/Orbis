import {
  AlertTriangle,
  Calendar,
  Camera,
  Crosshair,
  Loader2,
  MapPin,
  Paperclip,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

export function PhotoIngestPanel() {
  const facade = useWorldMapFacade();
  const {
    isReadOnly,
    photoIngestDrafts,
    isIngestingPhotos,
    selectedPlace,
    isSaving,
    translations,
  } = useWorldMapSnapshot();

  if (isReadOnly || (!isIngestingPhotos && photoIngestDrafts.length === 0)) {
    return null;
  }

  return (
    <aside
      style={{ top: "var(--panel-top-offset, 76px)" }}
      className={`absolute left-1/2 ${UI_Z_INDEX.FLOATING_PANELS} w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-2xl border border-emerald-500/40 bg-slate-900/95 shadow-2xl backdrop-blur-xl`}
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
          {isIngestingPhotos ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
          ) : (
            <Camera className="h-3.5 w-3.5 text-emerald-400" />
          )}
          <span>
            {isIngestingPhotos
              ? translations["photo.ingesting"]
              : facade.t("photo.cardTitle", {
                  count: photoIngestDrafts.length,
                })}
          </span>
        </div>

        <button
          type="button"
          onClick={() => facade.clearPhotoIngestDrafts()}
          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          aria-label={translations["editor.closeAria"]}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="max-h-80 space-y-2.5 overflow-y-auto p-3">
        {photoIngestDrafts.map((draft) => (
          <div
            key={draft.id}
            className="flex gap-3 rounded-xl border border-slate-800 bg-slate-950/75 p-2.5"
          >
            <img
              src={draft.previewDataUrl}
              alt={draft.fileName}
              className="h-16 w-16 shrink-0 rounded-lg border border-slate-700/70 object-cover"
            />

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <p className="truncate text-xs font-semibold text-slate-100">
                  {draft.titleSuggestion || draft.fileName}
                </p>
                <button
                  type="button"
                  onClick={() => facade.dismissPhotoIngestDraft(draft.id)}
                  className="shrink-0 text-[10px] text-slate-500 transition hover:text-slate-200"
                >
                  {translations["photo.dismissAction"]}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                {draft.hasGps && draft.coordinates ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-emerald-300">
                    <MapPin className="h-2.5 w-2.5" />
                    {translations["photo.gpsDetected"]}:{" "}
                    {draft.coordinates[0].toFixed(4)},{" "}
                    {draft.coordinates[1].toFixed(4)}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-200">
                    <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                    {translations["photo.noGpsNotice"]}
                  </span>
                )}

                {draft.takenDate && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 font-mono text-slate-300">
                    <Calendar className="h-2.5 w-2.5 text-sky-400" />
                    {draft.takenDate}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {draft.hasGps ? (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => {
                      void facade.pinIngestedPhoto(draft.id).catch(() => {});
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30 disabled:opacity-50"
                  >
                    <MapPin className="h-3 w-3" />
                    {translations["photo.pinOnMapAction"]}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() =>
                      facade.startPickCoordinateForPhotoDraft(draft.id)
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-200 ring-1 ring-sky-400/40 transition hover:bg-sky-500/30 disabled:opacity-50"
                  >
                    <Crosshair className="h-3 w-3" />
                    {translations["photo.pickMapLocationAction"]}
                  </button>
                )}

                {selectedPlace && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => {
                      void facade
                        .attachIngestedPhotoToPlace(draft.id, selectedPlace.id)
                        .catch(() => {});
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Paperclip className="h-3 w-3" />
                    {translations["photo.attachToSelectedAction"]}
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
