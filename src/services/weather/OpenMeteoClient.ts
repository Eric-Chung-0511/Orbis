import {
  OPEN_METEO_FORECAST_PREFIX,
  validateOpenMeteoUrl,
  type AppMode,
  type Coordinates,
  type WeatherCurrentData,
  type WeatherForecastDay,
  type WeatherIconKind,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

interface TauriOsintResponse {
  readonly status: number;
  readonly body: string;
  readonly retryAfterSeconds: number | null;
}

interface RawOpenMeteoResponse {
  readonly timezone?: unknown;
  readonly current?: {
    readonly temperature_2m?: unknown;
    readonly apparent_temperature?: unknown;
    readonly relative_humidity_2m?: unknown;
    readonly wind_speed_10m?: unknown;
    readonly precipitation?: unknown;
    readonly weather_code?: unknown;
    readonly is_day?: unknown;
  };
  readonly daily?: {
    readonly time?: unknown;
    readonly weather_code?: unknown;
    readonly temperature_2m_max?: unknown;
    readonly temperature_2m_min?: unknown;
    readonly precipitation_probability_max?: unknown;
  };
}

export interface WmoWeatherMapping {
  readonly icon: WeatherIconKind;
  readonly descriptionZhTw: string;
  readonly descriptionEn: string;
}

export class WeatherRateLimitError extends Error {
  public readonly retryAfterSeconds: number;

  public constructor(retryAfterSeconds: number = 60) {
    super(
      `Open-Meteo rate limit reached (HTTP 429). Retry after ${retryAfterSeconds}s.`,
    );
    this.name = "WeatherRateLimitError";
    this.retryAfterSeconds = Math.max(15, Math.round(retryAfterSeconds));
  }
}

export interface OpenMeteoClientOptions {
  readonly appMode?: AppMode;
  readonly fetchImpl?: typeof fetch;
  readonly invokeTauri?: (
    cmd: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  readonly isTauri?: () => boolean;
}

/**
 * Rounds coordinates to 2 decimal places (~1.1 km precision) before querying
 * Open-Meteo so exact personal coordinates are never transmitted externally.
 */
export function roundCoordinateForPrivacy(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * Maps WMO Weather Interpretation Codes (0–99) into bilingual descriptions and
 * semantic icon categories.
 */
export function mapWmoWeatherCode(
  code: number,
  isDay: boolean = true,
): WmoWeatherMapping {
  switch (code) {
    case 0:
      return {
        icon: "clear",
        descriptionZhTw: isDay ? "晴朗" : "晴朗夜空",
        descriptionEn: isDay ? "Clear sky" : "Clear night",
      };
    case 1:
      return {
        icon: "partly_cloudy",
        descriptionZhTw: "大致晴朗",
        descriptionEn: "Mainly clear",
      };
    case 2:
      return {
        icon: "partly_cloudy",
        descriptionZhTw: "多雲時晴",
        descriptionEn: "Partly cloudy",
      };
    case 3:
      return {
        icon: "cloudy",
        descriptionZhTw: "陰天",
        descriptionEn: "Overcast",
      };
    case 45:
    case 48:
      return {
        icon: "fog",
        descriptionZhTw: "起霧",
        descriptionEn: "Fog",
      };
    case 51:
    case 53:
    case 55:
    case 56:
    case 57:
      return {
        icon: "drizzle",
        descriptionZhTw: "毛毛雨",
        descriptionEn: "Drizzle",
      };
    case 61:
    case 63:
    case 65:
    case 66:
    case 67:
      return {
        icon: "rain",
        descriptionZhTw: code >= 65 ? "大雨" : "降雨",
        descriptionEn: code >= 65 ? "Heavy rain" : "Rain",
      };
    case 71:
    case 73:
    case 75:
    case 77:
    case 85:
    case 86:
      return {
        icon: "snow",
        descriptionZhTw: "降雪",
        descriptionEn: "Snow",
      };
    case 80:
    case 81:
    case 82:
      return {
        icon: "rain",
        descriptionZhTw: "陣雨",
        descriptionEn: "Rain showers",
      };
    case 95:
    case 96:
    case 99:
      return {
        icon: "thunderstorm",
        descriptionZhTw: "雷陣雨",
        descriptionEn: "Thunderstorm",
      };
    default:
      return {
        icon: "cloudy",
        descriptionZhTw: "多雲",
        descriptionEn: "Cloudy",
      };
  }
}

/**
 * Layer 3 Specialized Service Tool:
 * Fetches global current weather and 4-day daily forecast from Open-Meteo
 * (free, zero API key, CC BY 4.0) using privacy-rounded coordinates (~1.1 km).
 */
export class OpenMeteoClient {
  private readonly appMode: AppMode;
  private readonly fetchImpl: typeof fetch;
  private readonly invokeTauri?: (
    cmd: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  private readonly isTauri: () => boolean;

  public constructor(options: OpenMeteoClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.invokeTauri = options.invokeTauri;
    this.isTauri =
      options.isTauri ?? (() => StorageAdapterFactory.isTauriEnvironment());
  }

  public buildForecastUrl(coordinates: Coordinates): {
    readonly url: string;
    readonly roundedLng: number;
    readonly roundedLat: number;
  } {
    const roundedLng = roundCoordinateForPrivacy(
      Math.max(-180, Math.min(180, coordinates[0])),
    );
    const roundedLat = roundCoordinateForPrivacy(
      Math.max(-90, Math.min(90, coordinates[1])),
    );

    const params = new URLSearchParams({
      latitude: roundedLat.toFixed(2),
      longitude: roundedLng.toFixed(2),
      current:
        "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m",
      daily:
        "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      timezone: "auto",
      forecast_days: "4",
    });

    const url = validateOpenMeteoUrl(
      `${OPEN_METEO_FORECAST_PREFIX}?${params.toString()}`,
    );
    return { url, roundedLng, roundedLat };
  }

  public async fetchWeather(
    coordinates: Coordinates,
  ): Promise<WeatherCurrentData> {
    const { url, roundedLng, roundedLat } = this.buildForecastUrl(coordinates);
    const raw = (await this.fetchValidatedJson(url)) as RawOpenMeteoResponse;
    return this.parseResponse(raw, roundedLng, roundedLat);
  }

  public parseResponse(
    raw: RawOpenMeteoResponse,
    roundedLng: number,
    roundedLat: number,
  ): WeatherCurrentData {
    const current = raw?.current ?? {};
    const weatherCode = this.toFiniteNumber(current.weather_code, 3);
    const isDay = this.toFiniteNumber(current.is_day, 1) !== 0;
    const mapped = mapWmoWeatherCode(weatherCode, isDay);

    const dailyTimes = Array.isArray(raw?.daily?.time) ? raw.daily.time : [];
    const dailyCodes = Array.isArray(raw?.daily?.weather_code)
      ? raw.daily.weather_code
      : [];
    const dailyMax = Array.isArray(raw?.daily?.temperature_2m_max)
      ? raw.daily.temperature_2m_max
      : [];
    const dailyMin = Array.isArray(raw?.daily?.temperature_2m_min)
      ? raw.daily.temperature_2m_min
      : [];
    const dailyPop = Array.isArray(raw?.daily?.precipitation_probability_max)
      ? raw.daily.precipitation_probability_max
      : [];

    const forecastDays: WeatherForecastDay[] = [];
    for (let i = 0; i < Math.min(4, dailyTimes.length); i += 1) {
      const dateStr = typeof dailyTimes[i] === "string" ? dailyTimes[i] : "";
      if (!dateStr) {
        continue;
      }
      const dayCode = this.toFiniteNumber(dailyCodes[i], weatherCode);
      const dayMapped = mapWmoWeatherCode(dayCode, true);
      forecastDays.push({
        date: dateStr,
        weatherCode: dayCode,
        icon: dayMapped.icon,
        descriptionZhTw: dayMapped.descriptionZhTw,
        descriptionEn: dayMapped.descriptionEn,
        tempMaxC: Math.round(this.toFiniteNumber(dailyMax[i], 0)),
        tempMinC: Math.round(this.toFiniteNumber(dailyMin[i], 0)),
        precipitationProbabilityPct: Math.max(
          0,
          Math.min(100, Math.round(this.toFiniteNumber(dailyPop[i], 0))),
        ),
      });
    }

    return {
      roundedLat,
      roundedLng,
      timeZone:
        typeof raw?.timezone === "string" && raw.timezone.length > 0
          ? raw.timezone
          : "UTC",
      temperatureC: Number(
        this.toFiniteNumber(current.temperature_2m, 0).toFixed(1),
      ),
      apparentTemperatureC: Number(
        this.toFiniteNumber(current.apparent_temperature, 0).toFixed(1),
      ),
      humidityPct: Math.round(
        this.toFiniteNumber(current.relative_humidity_2m, 0),
      ),
      windSpeedKmh: Number(
        this.toFiniteNumber(current.wind_speed_10m, 0).toFixed(1),
      ),
      precipitationMm: Number(
        this.toFiniteNumber(current.precipitation, 0).toFixed(1),
      ),
      weatherCode,
      isDay,
      icon: mapped.icon,
      descriptionZhTw: mapped.descriptionZhTw,
      descriptionEn: mapped.descriptionEn,
      forecast: forecastDays,
      observedAtIso: new Date().toISOString(),
    };
  }

  private async fetchValidatedJson(validatedUrl: string): Promise<unknown> {
    if (this.isTauri()) {
      const envelope = (await this.callTauriInvoke("fetch_osint_json", {
        url: validatedUrl,
      })) as TauriOsintResponse;
      if (envelope.status === 429) {
        throw new WeatherRateLimitError(envelope.retryAfterSeconds ?? 60);
      }
      if (envelope.status < 200 || envelope.status >= 300) {
        throw new Error(
          `Open-Meteo weather request returned HTTP ${envelope.status}.`,
        );
      }
      return JSON.parse(envelope.body) as unknown;
    }

    const requestUrl =
      this.appMode === "viewer" || this.appMode === "pwa"
        ? validatedUrl
        : `/api/osint?url=${encodeURIComponent(validatedUrl)}`;

    const response = await this.fetchImpl(requestUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (response.status === 429) {
      const retryRaw =
        response.headers.get("x-rate-limit-retry-after-seconds") ??
        response.headers.get("retry-after");
      const retrySec = retryRaw ? Number(retryRaw) : 60;
      throw new WeatherRateLimitError(
        Number.isFinite(retrySec) ? retrySec : 60,
      );
    }

    if (!response.ok) {
      throw new Error(
        `Open-Meteo weather request returned HTTP ${response.status}.`,
      );
    }

    return (await response.json()) as unknown;
  }

  private async callTauriInvoke(
    cmd: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (this.invokeTauri) {
      return this.invokeTauri(cmd, args);
    }
    const core = await import("@tauri-apps/api/core");
    return core.invoke(cmd, args);
  }

  private toFiniteNumber(value: unknown, fallback: number): number {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
  }
}
