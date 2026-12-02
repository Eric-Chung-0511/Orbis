import { MapPin, X } from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";
import { WeatherInfoWidget } from "./WeatherInfoWidget.tsx";

/**
 * Floating compact weather card triggered via right-click "Inspect Live Weather"
 * or by clicking a World Clock city bookmark.
 */
export function WeatherFloatingCard() {
  const facade = useWorldMapFacade();
  const { weather, translations } = useWorldMapSnapshot();

  if (!weather.isFloatingOpen) {
    return null;
  }

  return (
    <div
      data-testid="weather-floating-card"
      style={{
        top: "var(--panel-top-offset, 76px)",
        maxHeight:
          "calc(100vh - var(--panel-top-offset, 76px) - var(--panel-bottom-offset, 116px))",
      }}
      className={`absolute right-4 ${UI_Z_INDEX.FLOATING_PANELS} w-[min(21rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-sky-400/35 bg-slate-900/95 p-3 shadow-2xl ring-1 ring-white/5 backdrop-blur-xl`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="truncate text-xs font-semibold text-white">
            {weather.targetLabel ?? translations["weather.title"]}
          </span>
        </div>
        <button
          type="button"
          onClick={() => facade.closeWeatherFloatingCard()}
          aria-label={translations["editor.closeAria"]}
          className="rounded-lg bg-slate-800 p-1 text-slate-300 transition hover:bg-slate-700 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <WeatherInfoWidget compact />
    </div>
  );
}
