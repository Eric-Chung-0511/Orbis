import type {
  Coordinates,
  WeatherCurrentData,
  WeatherState,
} from "../domain/index.ts";
import {
  OpenMeteoClient,
  WeatherRateLimitError,
  roundCoordinateForPrivacy,
} from "../services/weather/OpenMeteoClient.ts";

export const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OPEN_METEO_ATTRIBUTION = "Weather data by Open-Meteo.com (CC BY 4.0)";

interface CachedWeatherEntry {
  readonly data: WeatherCurrentData;
  readonly cachedAtMs: number;
}

export interface WeatherCoordinatorOptions {
  readonly client?: OpenMeteoClient;
  readonly now?: () => number;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates privacy-rounded Open-Meteo live global weather queries with
 * 10-minute in-memory TTL caching (keyed by 2-decimal rounded coordinates),
 * floating card visibility, graceful rate-limit/offline handling, and CC BY 4.0
 * attribution reporting.
 */
export class WeatherCoordinator {
  private readonly client: OpenMeteoClient;
  private readonly now: () => number;
  private readonly cache = new Map<string, CachedWeatherEntry>();

  private isFloatingOpen = false;
  private targetLabel: string | null = null;
  private coordinates: Coordinates | null = null;
  private isLoading = false;
  private isFromCache = false;
  private data: WeatherCurrentData | null = null;
  private errorMessage: string | null = null;
  private activeRequestToken = 0;

  public constructor(options: WeatherCoordinatorOptions = {}) {
    this.client = options.client ?? new OpenMeteoClient();
    this.now = options.now ?? (() => Date.now());
  }

  public getState(): WeatherState {
    return {
      isFloatingOpen: this.isFloatingOpen,
      targetLabel: this.targetLabel,
      coordinates: this.coordinates,
      isLoading: this.isLoading,
      isFromCache: this.isFromCache,
      data: this.data,
      errorMessage: this.errorMessage,
      attributionText: this.getAttributionText(),
    };
  }

  public getAttributionText(): string | null {
    if (this.data !== null) {
      return OPEN_METEO_ATTRIBUTION;
    }
    return null;
  }

  public async fetchWeather(
    coordinates: Coordinates,
    options: {
      readonly targetLabel?: string | null;
      readonly openFloating?: boolean;
      readonly forceRefresh?: boolean;
    } = {},
  ): Promise<WeatherState> {
    const roundedLng = roundCoordinateForPrivacy(coordinates[0]);
    const roundedLat = roundCoordinateForPrivacy(coordinates[1]);
    const cacheKey = `${roundedLat.toFixed(2)},${roundedLng.toFixed(2)}`;

    this.coordinates = [roundedLng, roundedLat];
    this.targetLabel =
      options.targetLabel !== undefined ? options.targetLabel : this.targetLabel;
    if (options.openFloating !== undefined) {
      this.isFloatingOpen = options.openFloating;
    }
    this.errorMessage = null;

    const cached = !options.forceRefresh ? this.cache.get(cacheKey) : undefined;
    if (cached && this.now() - cached.cachedAtMs < WEATHER_CACHE_TTL_MS) {
      this.data = cached.data;
      this.isFromCache = true;
      this.isLoading = false;
      return this.getState();
    }

    const requestToken = ++this.activeRequestToken;
    this.isLoading = true;
    this.isFromCache = false;

    try {
      const result = await this.client.fetchWeather([roundedLng, roundedLat]);
      if (requestToken !== this.activeRequestToken) {
        return this.getState();
      }
      this.cache.set(cacheKey, {
        data: result,
        cachedAtMs: this.now(),
      });
      this.data = result;
      this.errorMessage = null;
    } catch (error) {
      if (requestToken !== this.activeRequestToken) {
        return this.getState();
      }
      if (error instanceof WeatherRateLimitError) {
        this.errorMessage = error.message;
      } else {
        console.warn(
          "[WeatherCoordinator] Weather query failed:",
          error instanceof Error ? error.message : String(error),
        );
        this.errorMessage =
          error instanceof Error
            ? error.message
            : "Weather service temporarily unavailable.";
      }
    } finally {
      if (requestToken === this.activeRequestToken) {
        this.isLoading = false;
      }
    }

    return this.getState();
  }

  public closeFloating(): WeatherState {
    this.isFloatingOpen = false;
    return this.getState();
  }

  public clear(): WeatherState {
    this.activeRequestToken += 1;
    this.isFloatingOpen = false;
    this.targetLabel = null;
    this.coordinates = null;
    this.isLoading = false;
    this.isFromCache = false;
    this.data = null;
    this.errorMessage = null;
    return this.getState();
  }
}
