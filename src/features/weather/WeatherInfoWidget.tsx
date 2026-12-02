import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Droplets,
  Loader2,
  Moon,
  Snowflake,
  Sun,
  Thermometer,
  Wind,
} from "lucide-react";
import type { WeatherIconKind } from "../../facade/index.ts";
import { useWorldMapSnapshot } from "../facade-context.tsx";

function WeatherGlyph({
  kind,
  isDay,
  className = "h-5 w-5",
}: {
  readonly kind: WeatherIconKind;
  readonly isDay: boolean;
  readonly className?: string;
}) {
  switch (kind) {
    case "clear":
      return isDay ? (
        <Sun className={`${className} text-amber-300`} />
      ) : (
        <Moon className={`${className} text-indigo-300`} />
      );
    case "partly_cloudy":
      return <CloudSun className={`${className} text-amber-200`} />;
    case "cloudy":
      return <Cloud className={`${className} text-slate-300`} />;
    case "fog":
      return <CloudFog className={`${className} text-slate-300`} />;
    case "drizzle":
      return <CloudDrizzle className={`${className} text-sky-300`} />;
    case "rain":
      return <CloudRain className={`${className} text-sky-400`} />;
    case "snow":
      return <Snowflake className={`${className} text-cyan-200`} />;
    case "thunderstorm":
      return <CloudLightning className={`${className} text-amber-400`} />;
  }
}

export interface WeatherInfoWidgetProps {
  readonly compact?: boolean;
}

/**
 * Shared Open-Meteo live weather presentation widget used in both
 * PlaceEditorDrawer (View mode) and WeatherFloatingCard.
 */
export function WeatherInfoWidget({ compact = false }: WeatherInfoWidgetProps) {
  const { weather, locale, translations } = useWorldMapSnapshot();

  if (!weather.isLoading && !weather.data && !weather.errorMessage) {
    return null;
  }

  const nextDays = weather.data ? weather.data.forecast.slice(1, 4) : [];
  const isRateLimited = Boolean(
    weather.errorMessage && weather.errorMessage.includes("429"),
  );

  return (
    <div
      data-testid="weather-info-widget"
      className={`rounded-xl border border-sky-500/25 bg-slate-950/70 ${
        compact ? "p-2.5" : "p-3"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
          {translations["weather.title"]}
        </span>
        {weather.isFromCache && !weather.isLoading && (
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
            {translations["weather.cachedBadge"]}
          </span>
        )}
      </div>

      {weather.isLoading ? (
        <div className="mt-2 flex items-center gap-2 text-xs text-slate-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
          <span>{translations["weather.loading"]}</span>
        </div>
      ) : weather.errorMessage && !weather.data ? (
        <p className="mt-2 text-xs text-amber-200/90">
          {isRateLimited
            ? translations["weather.rateLimited"]
            : translations["weather.offlineError"]}
        </p>
      ) : weather.data ? (
        <div className="mt-2 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <WeatherGlyph
                kind={weather.data.icon}
                isDay={weather.data.isDay}
                className="h-7 w-7 shrink-0"
              />
              <div>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono text-xl font-bold text-white">
                    {Math.round(weather.data.temperatureC)}°C
                  </span>
                  <span className="text-xs font-medium text-sky-200">
                    {locale === "zh-TW"
                      ? weather.data.descriptionZhTw
                      : weather.data.descriptionEn}
                  </span>
                </div>
                <p className="font-mono text-[10px] text-slate-400">
                  {weather.data.timeZone} · {weather.data.roundedLat.toFixed(2)}°,{" "}
                  {weather.data.roundedLng.toFixed(2)}°
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-900/80 px-2 py-1.5 text-[11px]">
            <div className="flex items-center gap-1 text-slate-300">
              <Thermometer className="h-3 w-3 shrink-0 text-amber-300" />
              <span className="text-slate-400">
                {translations["weather.feelsLike"]}
              </span>
              <span className="ml-auto font-mono font-semibold text-white">
                {Math.round(weather.data.apparentTemperatureC)}°
              </span>
            </div>
            <div className="flex items-center gap-1 text-slate-300">
              <Droplets className="h-3 w-3 shrink-0 text-sky-400" />
              <span className="text-slate-400">
                {translations["weather.humidity"]}
              </span>
              <span className="ml-auto font-mono font-semibold text-white">
                {weather.data.humidityPct}%
              </span>
            </div>
            <div className="flex items-center gap-1 text-slate-300">
              <Wind className="h-3 w-3 shrink-0 text-cyan-300" />
              <span className="text-slate-400">
                {translations["weather.wind"]}
              </span>
              <span className="ml-auto font-mono font-semibold text-white">
                {Math.round(weather.data.windSpeedKmh)}
              </span>
            </div>
          </div>

          {nextDays.length > 0 && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {translations["weather.forecastTitle"]}
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {nextDays.map((day) => (
                  <div
                    key={day.date}
                    className="flex flex-col items-center rounded-lg border border-slate-800/90 bg-slate-900/75 px-1.5 py-1.5 text-center"
                  >
                    <span className="font-mono text-[10px] text-slate-400">
                      {day.date.slice(5)}
                    </span>
                    <WeatherGlyph
                      kind={day.icon}
                      isDay={true}
                      className="my-1 h-4 w-4"
                    />
                    <span className="font-mono text-[11px] font-semibold text-slate-100">
                      {day.tempMaxC}° / {day.tempMinC}°
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-[10px] text-slate-500">
            {translations["weather.attribution"]}
          </p>
        </div>
      ) : null}
    </div>
  );
}
