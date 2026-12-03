import type { CameraTarget } from "./types.ts";

export const DEFAULT_TAIWAN_OVERVIEW_CAMERA: CameraTarget = {
  center: [120.96, 23.75],
  zoom: 6.8,
  bearing: 0,
  pitch: 0,
  durationMs: 1100,
};

export const GLOBAL_3D_RESET_CAMERA: CameraTarget = {
  center: [15.0, 22.0],
  zoom: 1.5,
  bearing: 0,
  pitch: 0,
  durationMs: 1200,
};

const EXACT_TIMEZONE_OVERVIEWS: Readonly<
  Record<string, { readonly center: readonly [number, number]; readonly zoom: number }>
> = {
  "Asia/Taipei": { center: [120.96, 23.75], zoom: 6.8 },
  "Asia/Tokyo": { center: [138.25, 36.2], zoom: 5.2 },
  "Asia/Seoul": { center: [127.76, 35.9], zoom: 6.5 },
  "Asia/Hong_Kong": { center: [114.17, 22.32], zoom: 10.5 },
  "Asia/Macau": { center: [113.55, 22.19], zoom: 11.2 },
  "Asia/Singapore": { center: [103.82, 1.35], zoom: 10.8 },
  "Asia/Bangkok": { center: [100.5, 13.76], zoom: 6.2 },
  "Asia/Kuala_Lumpur": { center: [101.69, 3.14], zoom: 6.5 },
  "Asia/Manila": { center: [121.0, 14.6], zoom: 5.8 },
  "Asia/Ho_Chi_Minh": { center: [106.7, 10.82], zoom: 5.8 },
  "Asia/Jakarta": { center: [106.85, -6.2], zoom: 5.6 },
  "Asia/Shanghai": { center: [116.4, 34.0], zoom: 4.3 },
  "Asia/Kolkata": { center: [78.96, 20.59], zoom: 4.5 },
  "Asia/Dubai": { center: [55.27, 25.2], zoom: 6.8 },
  "America/New_York": { center: [-77.0, 39.8], zoom: 4.8 },
  "America/Detroit": { center: [-83.0, 42.0], zoom: 5.0 },
  "America/Toronto": { center: [-79.38, 43.65], zoom: 5.2 },
  "America/Chicago": { center: [-90.5, 39.8], zoom: 4.4 },
  "America/Denver": { center: [-105.0, 39.7], zoom: 4.6 },
  "America/Phoenix": { center: [-112.0, 33.4], zoom: 5.2 },
  "America/Los_Angeles": { center: [-119.5, 36.8], zoom: 4.8 },
  "America/Vancouver": { center: [-123.1, 49.28], zoom: 5.4 },
  "America/Mexico_City": { center: [-99.13, 19.43], zoom: 5.2 },
  "America/Sao_Paulo": { center: [-46.63, -23.55], zoom: 4.8 },
  "Europe/London": { center: [-1.5, 53.5], zoom: 5.3 },
  "Europe/Dublin": { center: [-6.26, 53.35], zoom: 6.2 },
  "Europe/Paris": { center: [2.35, 46.8], zoom: 5.2 },
  "Europe/Berlin": { center: [10.45, 51.16], zoom: 5.3 },
  "Europe/Zurich": { center: [8.23, 46.8], zoom: 6.8 },
  "Europe/Amsterdam": { center: [5.29, 52.13], zoom: 6.8 },
  "Europe/Rome": { center: [12.5, 42.5], zoom: 5.4 },
  "Europe/Madrid": { center: [-3.7, 40.4], zoom: 5.3 },
  "Europe/Stockholm": { center: [18.06, 59.33], zoom: 5.2 },
  "Australia/Sydney": { center: [147.0, -32.0], zoom: 4.6 },
  "Australia/Melbourne": { center: [144.96, -37.8], zoom: 5.0 },
  "Australia/Brisbane": { center: [153.02, -27.47], zoom: 5.0 },
  "Australia/Perth": { center: [115.86, -31.95], zoom: 5.0 },
  "Pacific/Auckland": { center: [172.8, -41.5], zoom: 5.2 },
};

const CONTINENT_PREFIX_OVERVIEWS: Readonly<
  Record<string, { readonly center: readonly [number, number]; readonly zoom: number }>
> = {
  "America/": { center: [-95.0, 36.0], zoom: 3.4 },
  "Europe/": { center: [12.0, 49.0], zoom: 4.0 },
  "Asia/": { center: [112.0, 26.0], zoom: 3.8 },
  "Australia/": { center: [134.5, -25.5], zoom: 4.0 },
  "Pacific/": { center: [168.0, -25.0], zoom: 3.5 },
  "Africa/": { center: [20.0, 4.0], zoom: 3.4 },
};

/**
 * Pure offline helper: resolves the user's local browser IANA timezone without
 * any network requests, IP lookups, or GPS permissions. Returns `null` in
 * headless Node environments so automated tests stay deterministic.
 */
export function resolveBrowserTimeZone(): string | null {
  try {
    if (typeof window === "undefined") {
      return null;
    }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === "string" && tz.trim().length > 0 ? tz.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Resolves a friendly north-up regional overview camera strictly from an IANA
 * timezone string (100% offline, zero tracking). Falls back to Taiwan standard
 * overview when no timezone is supplied.
 */
export function resolveRegionalOverviewFromTimeZone(
  timeZone?: string | null,
): CameraTarget {
  const cleanTz = timeZone?.trim() ?? "";
  if (cleanTz) {
    const exact = EXACT_TIMEZONE_OVERVIEWS[cleanTz];
    if (exact) {
      return {
        center: [exact.center[0], exact.center[1]],
        zoom: exact.zoom,
        bearing: 0,
        pitch: 0,
        durationMs: 1100,
      };
    }

    for (const [prefix, target] of Object.entries(CONTINENT_PREFIX_OVERVIEWS)) {
      if (cleanTz.startsWith(prefix)) {
        return {
          center: [target.center[0], target.center[1]],
          zoom: target.zoom,
          bearing: 0,
          pitch: 0,
          durationMs: 1100,
        };
      }
    }
  }

  return DEFAULT_TAIWAN_OVERVIEW_CAMERA;
}

/**
 * Builds the Stage 2 full 3D Globe north-up reset camera oriented toward the
 * user's hemisphere longitude so the globe opens facing their region.
 */
export function resolveGlobeResetCamera(centerLng?: number | null): CameraTarget {
  const safeLng =
    typeof centerLng === "number" &&
    Number.isFinite(centerLng) &&
    centerLng >= -180 &&
    centerLng <= 180
      ? Number(centerLng.toFixed(2))
      : GLOBAL_3D_RESET_CAMERA.center[0];

  return {
    center: [safeLng, GLOBAL_3D_RESET_CAMERA.center[1]],
    zoom: GLOBAL_3D_RESET_CAMERA.zoom,
    bearing: 0,
    pitch: 0,
    durationMs: GLOBAL_3D_RESET_CAMERA.durationMs,
  };
}
