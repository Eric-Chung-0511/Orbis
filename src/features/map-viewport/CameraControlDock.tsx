import { useRef, useState } from "react";
import {
  Globe2,
  HelpCircle,
  Loader2,
  LocateFixed,
  Minus,
  Navigation2,
  Plus,
} from "lucide-react";
import { PortalPopover } from "../../components/PortalPopover.tsx";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

const PITCH_PRESETS = [
  { pitch: 0, labelKey: "camera.pitchTopDown" },
  { pitch: 45, labelKey: "camera.pitch3d" },
  { pitch: 75, labelKey: "camera.pitchLow" },
] as const;

interface CameraControlDockProps {
  readonly compactMobile?: boolean;
  readonly onOpenFeatureGuide?: () => void;
}

export function CameraControlDock({
  compactMobile = false,
  onOpenFeatureGuide,
}: CameraControlDockProps = {}) {
  const facade = useWorldMapFacade();
  const { currentPitch, currentBearing, translations } = useWorldMapSnapshot();
  const [helpOpen, setHelpOpen] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const helpButtonRef = useRef<HTMLButtonElement | null>(null);

  const normalizedBearing = Math.round(((currentBearing % 360) + 360) % 360);
  const isRotated =
    normalizedBearing > 1 && normalizedBearing < 359;

  const activePresetPitch =
    currentPitch < 22 ? 0 : currentPitch < 60 ? 45 : 75;

  // On-demand GPS locate: invoked strictly when the user explicitly clicks the button
  const handleLocateMe = () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.geolocation ||
      typeof navigator.geolocation.getCurrentPosition !== "function"
    ) {
      setGpsNotice(translations["gps.unavailableError"]);
      window.setTimeout(() => setGpsNotice(null), 3500);
      return;
    }

    setIsLocatingGps(true);
    setGpsNotice(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocatingGps(false);
        facade.flyToCurrentUserLocation(
          position.coords.longitude,
          position.coords.latitude,
          position.coords.accuracy,
        );
      },
      () => {
        setIsLocatingGps(false);
        setGpsNotice(translations["gps.permissionDeniedError"]);
        window.setTimeout(() => setGpsNotice(null), 3500);
      },
      {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 30_000,
      },
    );
  };

  if (compactMobile) {
    return (
      <div
        style={{ bottom: "calc(110px + var(--sab, 0px))" }}
        className={`absolute right-3 ${UI_Z_INDEX.FLOATING_PANELS} flex flex-col items-end gap-1.5`}
      >
        {gpsNotice && (
          <div className="max-w-[14rem] rounded-xl border border-amber-400/45 bg-slate-950/95 px-2.5 py-1.5 text-[11px] text-amber-200 shadow-xl backdrop-blur-md">
            {gpsNotice}
          </div>
        )}

        <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-700/80 bg-slate-900/90 p-1 shadow-xl backdrop-blur-md">
          <button
            type="button"
            disabled={isLocatingGps}
            onClick={handleLocateMe}
            data-testid="mobile-gps-locate-button"
            title={translations["gps.locateAria"]}
            aria-label={translations["gps.locateAria"]}
            className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-xl text-emerald-300 transition active:bg-slate-800 disabled:opacity-60"
          >
            {isLocatingGps ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LocateFixed className="h-4 w-4" />
            )}
          </button>

          <div className="h-px w-6 bg-slate-700/70" />

          <button
            type="button"
            onClick={() => facade.smartResetView()}
            data-testid="mobile-smart-reset-view-button"
            title={translations["camera.resetViewAria"]}
            aria-label={translations["camera.resetViewAria"]}
            className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-xl text-sky-300 transition active:bg-slate-800"
          >
            <Globe2 className="h-4 w-4" />
          </button>

          <div className="h-px w-6 bg-slate-700/70" />

          <button
            type="button"
            onClick={() => facade.resetCameraNorth()}
            title={facade.t("camera.compassResetAria", { deg: normalizedBearing })}
            aria-label={facade.t("camera.compassResetAria", {
              deg: normalizedBearing,
            })}
            className={`mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-xl transition ${
              isRotated
                ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40"
                : "text-slate-300 active:bg-slate-800"
            }`}
          >
            <Navigation2
              className="h-4 w-4 text-rose-400 transition-transform duration-100"
              style={{ transform: `rotate(${-currentBearing}deg)` }}
            />
          </button>

          <div className="h-px w-6 bg-slate-700/70" />

          <button
            type="button"
            onClick={() => facade.zoomInCamera()}
            title={translations["camera.zoomInAria"]}
            aria-label={translations["camera.zoomInAria"]}
            className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-200 transition active:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => facade.zoomOutCamera()}
            title={translations["camera.zoomOutAria"]}
            aria-label={translations["camera.zoomOutAria"]}
            className="mobile-touch-target inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-200 transition active:bg-slate-800"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`absolute right-4 bottom-8 ${UI_Z_INDEX.FLOATING_PANELS} flex flex-col items-end gap-1.5`}
    >
      {gpsNotice && (
        <div className="max-w-[16rem] rounded-xl border border-amber-400/45 bg-slate-950/95 px-2.5 py-1.5 text-[11px] text-amber-200 shadow-xl backdrop-blur-md">
          {gpsNotice}
        </div>
      )}

      {/* One-click Pitch Selector: 0° Top / 45° 3D / 75° Low */}
      <div className="flex items-center gap-0.5 rounded-xl border border-slate-700/75 bg-slate-900/90 p-1 shadow-xl backdrop-blur-md">
        {PITCH_PRESETS.map(({ pitch, labelKey }) => {
          const isActive = activePresetPitch === pitch;
          return (
            <button
              key={pitch}
              type="button"
              aria-pressed={isActive}
              onClick={() => facade.setCameraPitch(pitch)}
              className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                isActive
                  ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              {translations[labelKey]}
            </button>
          );
        })}
      </div>

      {/* GPS Locate Me + Reset View + Compass Reset-to-North + Zoom +/- + Gesture Help (?) */}
      <div className="flex items-center gap-1 rounded-xl border border-slate-700/75 bg-slate-900/90 p-1 shadow-xl backdrop-blur-md">
        <button
          type="button"
          disabled={isLocatingGps}
          onClick={handleLocateMe}
          data-testid="desktop-gps-locate-button"
          title={translations["gps.locateAria"]}
          aria-label={translations["gps.locateAria"]}
          className="rounded-lg p-1.5 text-emerald-300 transition hover:bg-slate-800 hover:text-emerald-100 disabled:opacity-60"
        >
          {isLocatingGps ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <LocateFixed className="h-3.5 w-3.5" />
          )}
        </button>

        <div className="h-4 w-px bg-slate-700/70" />

        <button
          type="button"
          onClick={() => facade.smartResetView()}
          data-testid="desktop-smart-reset-view-button"
          title={translations["camera.resetViewAria"]}
          aria-label={translations["camera.resetViewAria"]}
          className="rounded-lg p-1.5 text-sky-300 transition hover:bg-slate-800 hover:text-sky-100"
        >
          <Globe2 className="h-3.5 w-3.5" />
        </button>

        <div className="h-4 w-px bg-slate-700/70" />

        <button
          type="button"
          onClick={() => facade.resetCameraNorth()}
          title={facade.t("camera.compassResetAria", { deg: normalizedBearing })}
          aria-label={facade.t("camera.compassResetAria", {
            deg: normalizedBearing,
          })}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-mono font-semibold transition ${
            isRotated
              ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30"
              : "text-slate-300 hover:bg-slate-800 hover:text-white"
          }`}
        >
          <Navigation2
            className="h-3.5 w-3.5 text-rose-400 transition-transform duration-100"
            style={{ transform: `rotate(${-currentBearing}deg)` }}
          />
          <span>{normalizedBearing}°</span>
        </button>

        <div className="h-4 w-px bg-slate-700/70" />

        <button
          type="button"
          onClick={() => facade.zoomInCamera()}
          title={translations["camera.zoomInAria"]}
          aria-label={translations["camera.zoomInAria"]}
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => facade.zoomOutCamera()}
          title={translations["camera.zoomOutAria"]}
          aria-label={translations["camera.zoomOutAria"]}
          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        <div className="h-4 w-px bg-slate-700/70" />

        <button
          ref={helpButtonRef}
          type="button"
          aria-expanded={helpOpen}
          onClick={() => setHelpOpen((prev) => !prev)}
          title={translations["camera.helpAria"]}
          aria-label={translations["camera.helpAria"]}
          className={`rounded-lg p-1.5 transition ${
            helpOpen
              ? "bg-sky-500/25 text-sky-200"
              : "text-slate-400 hover:bg-slate-800 hover:text-white"
          }`}
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      </div>

      <PortalPopover
        isOpen={helpOpen}
        anchorRef={helpButtonRef}
        onClose={() => setHelpOpen(false)}
        placement="top"
        role="dialog"
        ariaLabel={translations["camera.helpTitle"]}
        className="w-72 rounded-xl border border-slate-700/90 bg-slate-900/98 p-3 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl"
      >
        <h4 className="mb-1.5 text-xs font-semibold text-sky-200">
          {translations["camera.helpTitle"]}
        </h4>
        <ul className="space-y-1 text-[11px] leading-snug text-slate-300">
          <li>• {translations["camera.helpPan"]}</li>
          <li>• {translations["camera.helpRotate"]}</li>
          <li>• {translations["camera.helpContext"]}</li>
          <li>• {translations["camera.helpShortcuts"]}</li>
        </ul>
        {onOpenFeatureGuide && (
          <button
            type="button"
            data-testid="dock-open-feature-guide-button"
            onClick={() => {
              setHelpOpen(false);
              onOpenFeatureGuide();
            }}
            className="mt-2.5 inline-flex w-full items-center justify-center rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25 hover:text-white"
          >
            {translations["guide.openFullFromDock"]}
          </button>
        )}
      </PortalPopover>
    </div>
  );
}
