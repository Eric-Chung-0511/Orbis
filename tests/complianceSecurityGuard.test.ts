import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ESRI_SATELLITE_ATTRIBUTION,
  OPEN_METEO_ATTRIBUTION,
  OSINT_ATTRIBUTION_OPENSKY,
  OSINT_ATTRIBUTION_TELEGEOGRAPHY,
  OSINT_ATTRIBUTION_USGS,
  OsintFeedCoordinator,
  VECTOR_BASEMAP_ATTRIBUTION,
} from "../src/coordinators/index.ts";
import {
  DEFAULT_LIVE_WEBCAMS,
  ESRI_WAYBACK_CONFIG_EXACT_URL,
  normalizeYoutubeNoCookieEmbedUrl,
  OVERPASS_INTERPRETER_EXACT_URL,
  OVERPASS_MIRROR_URLS,
  validateOpenMeteoUrl,
  validateOsintUrl,
  validateOverpassUrl,
  validatePublicWebcamUrl,
  validateWaybackConfigUrl,
  validateWikipediaSummaryUrl,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  MAX_CAMERA_PITCH_DEG,
  MapSnapshotExporter,
  RIGHT_DRAG_SUPPRESS_THRESHOLD_PX,
  shouldOpenContextMenuAfterRightButton,
} from "../src/map/index.ts";
import { OsintFeedClient } from "../src/services/index.ts";

const ROOT_DIR = path.resolve(process.cwd());

/**
 * Permanent allowlist of approved zero-cost, API-key-free, non-commercial domains.
 * Adding any new external service requires explicit review and documentation in
 * AGENTS.md, ARCHITECTURE.md, and README.md.
 */
export const APPROVED_FREE_DOMAINS = new Set<string>([
  "tiles.openfreemap.org",
  "server.arcgisonline.com",
  "wayback.maptiles.arcgis.com",
  "s3-us-west-2.amazonaws.com", // Strictly locked to exact ESRI_WAYBACK_CONFIG_EXACT_URL path
  "api.open-meteo.com",
  "photon.komoot.io",
  "nominatim.openstreetmap.org",
  "overpass-api.de", // Strictly /api/interpreter for zero-key nearby OSM POI discovery
  "overpass.kumi.systems", // Strictly /api/interpreter fallback mirror for nearby OSM POI discovery
  "maps.mail.ru", // Strictly /osm/tools/overpass/api/interpreter fallback mirror for nearby OSM POI discovery
  "router.project-osrm.org", // Strictly /route/v1/(foot|bike|driving)/ for zero-key OSM street routing
  "zh.wikipedia.org", // Strictly /api/rest_v1/page/summary/ best-effort landmark summary
  "en.wikipedia.org", // Strictly /api/rest_v1/page/summary/ best-effort landmark summary
  "ja.wikipedia.org", // Strictly /api/rest_v1/page/summary/ best-effort Japan landmark summary & photo
  "ko.wikipedia.org", // Strictly /api/rest_v1/page/summary/ best-effort Korea landmark summary & photo
  "upload.wikimedia.org", // Strictly CC-licensed Wikimedia Commons thumbnail images (img-src only)
  "news.google.com",
  "earthquake.usgs.gov",
  "www.submarinecablemap.com",
  "opensky-network.org",
  "www.google.com", // Strictly external browser /maps portal links only
  "maps.apple.com", // Strictly external browser portal links only
  "www.flightradar24.com", // Strictly external browser portal links only
  "www.youtube-nocookie.com", // Strictly /embed/ privacy-enhanced official public webcams
  "www.youtube.com", // Strictly official public webcam channel fallback links
  "www.earthcam.com", // Strictly official public landmark webcam portal links
  "www.skylinewebcams.com", // Strictly official public landmark webcam portal links
  "localhost", // Local Vite dev URL base only
]);

const BANNED_PAID_OR_TRACKING_PATTERNS: ReadonlyArray<{
  readonly label: string;
  readonly regex: RegExp;
}> = [
  { label: "Google Maps Paid JS/REST API", regex: /maps\.googleapis\.com\/maps\/api/i },
  { label: "Mapbox Paid API", regex: /api\.mapbox\.com/i },
  { label: "Mapbox GL Paid SDK", regex: /\bmapbox-gl\b/i },
  { label: "Google Analytics", regex: /google-analytics\.com|googletagmanager\.com|gtag\(/i },
  { label: "Mixpanel Telemetry", regex: /\bmixpanel\b/i },
  { label: "Segment Telemetry", regex: /segment\.io|api\.segment\.com/i },
  { label: "Sentry Error Tracking", regex: /@sentry\/|sentry\.io/i },
  { label: "Amplitude Analytics", regex: /amplitude\.com|\b@amplitude\//i },
  { label: "PostHog Analytics", regex: /\bposthog\b/i },
  { label: "Hotjar Tracking", regex: /\bhotjar\b/i },
  { label: "Datadog RUM", regex: /datadoghq\.com/i },
  { label: "Webcam Recording API (MediaRecorder)", regex: /\bMediaRecorder\b/ },
  { label: "Screen/Stream Capture API (getDisplayMedia)", regex: /\bgetDisplayMedia\b/ },
  { label: "Face Recognition / CV Surveillance Library", regex: /\bface-api\b|@mediapipe\/face|opencv\.js|\btracking\.js\b/i },
];

function collectFiles(dir: string, extensions: readonly string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "target" ||
      entry.name === "gen" ||
      entry.name === "dist" ||
      entry.name === "dist-viewer" ||
      entry.name === "dist-pwa"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function stripRustCfgTestBlock(rustSource: string): string {
  const cfgTestIdx = rustSource.indexOf("#[cfg(test)]");
  return cfgTestIdx >= 0 ? rustSource.slice(0, cfgTestIdx) : rustSource;
}

describe("Permanent Compliance, Zero-Cost & Privacy Security Guard", () => {
  const productionCodeFiles = [
    ...collectFiles(path.join(ROOT_DIR, "src"), [".ts", ".tsx"]),
    ...collectFiles(path.join(ROOT_DIR, "server"), [".ts"]),
    ...collectFiles(path.join(ROOT_DIR, "src-tauri/src"), [".rs"]),
  ];

  it("enforces every external URL in src/, server/, and src-tauri/src/ belongs strictly to APPROVED_FREE_DOMAINS", () => {
    const urlRegex = /https?:\/\/[^\s"'`<>)\]}]+/g;
    const violations: string[] = [];

    for (const file of productionCodeFiles) {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, "/");
      const rawContent = readFileSync(file, "utf8");
      const content = file.endsWith(".rs")
        ? stripRustCfgTestBlock(rawContent)
        : rawContent;

      for (const match of content.matchAll(urlRegex)) {
        const rawUrl = match[0].replace(/[.,;]+$/, "");
        const sanitized = rawUrl
          .replace(/\$\{[^}]+\}/g, "0")
          .replace(/\{[^}]+\}/g, "0");

        let parsed: URL;
        try {
          parsed = new URL(sanitized);
        } catch {
          violations.push(`${rel}: unparseable URL "${rawUrl}"`);
          continue;
        }

        if (!APPROVED_FREE_DOMAINS.has(parsed.hostname)) {
          violations.push(
            `${rel}: unapproved domain "${parsed.hostname}" in "${rawUrl}"`,
          );
        }

        // Extra guard: www.google.com is ONLY allowed for external /maps portal URLs
        if (
          parsed.hostname === "www.google.com" &&
          !parsed.pathname.startsWith("/maps")
        ) {
          violations.push(
            `${rel}: www.google.com URL must be restricted to /maps portal links ("${rawUrl}")`,
          );
        }

        // Extra guard: s3-us-west-2.amazonaws.com is ONLY allowed for the exact Esri Wayback catalog JSON
        if (
          parsed.hostname === "s3-us-west-2.amazonaws.com" &&
          rawUrl !== ESRI_WAYBACK_CONFIG_EXACT_URL
        ) {
          violations.push(
            `${rel}: s3-us-west-2.amazonaws.com MUST equal exact Esri Wayback catalog URL ("${rawUrl}")`,
          );
        }

        // Extra guard: www.youtube-nocookie.com is strictly restricted to /embed/
        if (
          parsed.hostname === "www.youtube-nocookie.com" &&
          !parsed.pathname.startsWith("/embed/")
        ) {
          violations.push(
            `${rel}: www.youtube-nocookie.com URL must be restricted to /embed/ ("${rawUrl}")`,
          );
        }

        // Extra guard: Wikipedia hosts are strictly restricted to /api/rest_v1/page/summary/
        if (
          (parsed.hostname === "zh.wikipedia.org" ||
            parsed.hostname === "en.wikipedia.org") &&
          !parsed.pathname.startsWith("/api/rest_v1/page/summary/")
        ) {
          violations.push(
            `${rel}: ${parsed.hostname} URL must be restricted to /api/rest_v1/page/summary/ ("${rawUrl}")`,
          );
        }

        // Extra guard: Overpass mirror hosts are strictly restricted to exact /api/interpreter paths
        if (
          (parsed.hostname === "overpass-api.de" ||
            parsed.hostname === "overpass.kumi.systems") &&
          parsed.pathname !== "/api/interpreter"
        ) {
          violations.push(
            `${rel}: ${parsed.hostname} URL must equal /api/interpreter ("${rawUrl}")`,
          );
        }
        if (
          parsed.hostname === "maps.mail.ru" &&
          parsed.pathname !== "/osm/tools/overpass/api/interpreter"
        ) {
          violations.push(
            `${rel}: maps.mail.ru URL must equal /osm/tools/overpass/api/interpreter ("${rawUrl}")`,
          );
        }
        if (
          parsed.hostname === "router.project-osrm.org" &&
          !parsed.pathname.startsWith("/route/v1/")
        ) {
          violations.push(
            `${rel}: router.project-osrm.org URL must start with /route/v1/ ("${rawUrl}")`,
          );
        }
      }
    }

    expect(
      violations,
      `Unapproved external URL violations:\n${violations.join("\n")}`,
    ).toEqual([]);

    // Runtime verification: SSRF validators must reject arbitrary S3 buckets and non-forecast paths
    expect(validateWaybackConfigUrl(ESRI_WAYBACK_CONFIG_EXACT_URL)).toBe(
      ESRI_WAYBACK_CONFIG_EXACT_URL,
    );
    expect(() =>
      validateWaybackConfigUrl(
        "https://s3-us-west-2.amazonaws.com/other-bucket/secret.json",
      ),
    ).toThrow();
    expect(() =>
      validateOsintUrl(
        "https://s3-us-west-2.amazonaws.com/other-bucket/secret.json",
      ),
    ).toThrow();
    expect(
      validateOpenMeteoUrl(
        "https://api.open-meteo.com/v1/forecast?latitude=25.03&longitude=121.56",
      ),
    ).toContain("api.open-meteo.com/v1/forecast");
    expect(() =>
      validateOpenMeteoUrl("https://api.open-meteo.com/v1/archive?foo=bar"),
    ).toThrow();
    expect(OPEN_METEO_ATTRIBUTION).toBe(
      "Weather data by Open-Meteo.com (CC BY 4.0)",
    );
    expect(
      validateWikipediaSummaryUrl(
        "https://zh.wikipedia.org/api/rest_v1/page/summary/%E5%8F%B0%E5%8C%97101",
      ),
    ).toContain("zh.wikipedia.org/api/rest_v1/page/summary/");
    expect(() =>
      validateWikipediaSummaryUrl("https://zh.wikipedia.org/wiki/Taipei_101"),
    ).toThrow();
    expect(validateOverpassUrl(OVERPASS_INTERPRETER_EXACT_URL)).toBe(
      OVERPASS_INTERPRETER_EXACT_URL,
    );
    for (const mirrorUrl of OVERPASS_MIRROR_URLS) {
      expect(validateOverpassUrl(mirrorUrl)).toBe(mirrorUrl);
    }
    expect(() =>
      validateOverpassUrl("https://overpass-api.de/api/status"),
    ).toThrow();
  });

  it("forbids any paid mapping SDKs, billing API keys, or third-party tracking/analytics across code and manifests", () => {
    const manifestFiles = [
      path.join(ROOT_DIR, "package.json"),
      path.join(ROOT_DIR, "src-tauri/Cargo.toml"),
    ];
    const allScanned = [...productionCodeFiles, ...manifestFiles];
    const violations: string[] = [];

    for (const file of allScanned) {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, "/");
      const content = readFileSync(file, "utf8");
      for (const rule of BANNED_PAID_OR_TRACKING_PATTERNS) {
        if (rule.regex.test(content)) {
          violations.push(`${rel}: matched banned pattern (${rule.label})`);
        }
      }
    }

    // Ensure <iframe> embeds are strictly forbidden everywhere EXCEPT WebcamPlayerCard.tsx
    // (which must enforce strict-origin-when-cross-origin and youtube-nocookie.com/embed/ normalization)
    const srcFiles = collectFiles(path.join(ROOT_DIR, "src"), [".ts", ".tsx"]);
    for (const file of srcFiles) {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, "/");
      const content = readFileSync(file, "utf8");
      if (/<iframe\b/i.test(content)) {
        if (rel !== "src/features/webcams/WebcamPlayerCard.tsx") {
          violations.push(`${rel}: forbidden <iframe> embed detected`);
        } else {
          expect(content).toContain('referrerPolicy="strict-origin-when-cross-origin"');
          expect(content).toContain("normalizeYoutubeNoCookieEmbedUrl");
        }
      }
    }

    // Verify all curated built-in public webcams carry mandatory attribution & safe public HTTPS URLs
    expect(DEFAULT_LIVE_WEBCAMS.length).toBeGreaterThanOrEqual(12);
    for (const cam of DEFAULT_LIVE_WEBCAMS) {
      expect(cam.operatorAttribution.trim().length).toBeGreaterThanOrEqual(2);
      expect(validatePublicWebcamUrl(cam.streamUrl)).toMatch(/^https:\/\//);
      expect(validatePublicWebcamUrl(cam.sourcePageUrl)).toMatch(/^https:\/\//);
      if (cam.feedType === "youtube_live") {
        expect(normalizeYoutubeNoCookieEmbedUrl(cam.streamUrl)).toMatch(
          /^https:\/\/www\.youtube-nocookie\.com\/embed\//,
        );
      }
    }

    expect(
      violations,
      `Zero-cost / privacy violations:\n${violations.join("\n")}`,
    ).toEqual([]);
  });

  it("enforces Tauri least-privilege filesystem scope, non-wildcard CSP, and Rust SSRF allowlist guards", () => {
    // 1. capabilities/default.json must never grant root filesystem wildcards
    const capPath = path.join(ROOT_DIR, "src-tauri/capabilities/default.json");
    const capabilities = JSON.parse(readFileSync(capPath, "utf8")) as {
      permissions: Array<string | { identifier: string; allow?: Array<{ path: string }> }>;
    };
    const fsScope = capabilities.permissions.find(
      (entry): entry is { identifier: string; allow?: Array<{ path: string }> } =>
        typeof entry === "object" && entry !== null && entry.identifier === "fs:scope",
    );
    expect(fsScope).toBeDefined();
    const allowedPaths = (fsScope?.allow ?? []).map((p) => p.path);
    expect(allowedPaths.length).toBeGreaterThan(0);

    for (const scopePath of allowedPaths) {
      expect(scopePath.startsWith("$APPDATA")).toBe(true);
      expect(scopePath).not.toBe("/**");
      expect(scopePath).not.toBe("/*");
      expect(scopePath).not.toBe("*");
      expect(scopePath).not.toContain("$HOME");
      expect(scopePath).not.toContain("$ROOT");
    }

    // 2. tauri.conf.json CSP must never use wildcard `*` in network or image directives
    const tauriConfPath = path.join(ROOT_DIR, "src-tauri/tauri.conf.json");
    const tauriConf = JSON.parse(readFileSync(tauriConfPath, "utf8")) as {
      app: { security: { csp: string } };
    };
    const csp = tauriConf.app.security.csp;
    expect(typeof csp).toBe("string");
    const directives = csp.split(";").map((d) => d.trim());
    for (const directive of directives) {
      const tokens = directive.split(/\s+/);
      expect(tokens.includes("*")).toBe(false);
    }
    const frameSrcDirective = directives.find((d) =>
      d.startsWith("frame-src "),
    );
    expect(frameSrcDirective).toBe("frame-src https://www.youtube-nocookie.com");

    // 3. Rust proxy commands must all call their SSRF allowlist validators
    const rustLib = readFileSync(
      path.join(ROOT_DIR, "src-tauri/src/lib.rs"),
      "utf8",
    );
    expect(rustLib).toContain("validate_google_news_rss_url(&url)?");
    expect(rustLib).toContain("validate_geocoding_url(&url)?");
    expect(rustLib).toContain("validate_wikipedia_summary_url(&url)?");
    expect(rustLib).toContain("validate_overpass_url(&url)?");
    expect(rustLib).toContain("validate_osint_url(&url)?");
    expect(rustLib).toContain("validate_external_https_url(&url)?");
  });

  it("guarantees dynamic legal attributions appear in snapshot state and PNG exports for active basemap/OSINT layers", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({ type: "FeatureCollection", features: [] }),
        { status: 200 },
      );
    });
    const client = new OsintFeedClient({
      appMode: "studio",
      fetchImpl: fetchMock as unknown as typeof fetch,
      isTauri: () => false,
    });
    const osintCoordinator = new OsintFeedCoordinator({
      appMode: "studio",
      client,
    });
    const facade = new WorldMapFacade({
      appMode: "studio",
      osintFeedCoordinator: osintCoordinator,
    });

    expect(facade.getSnapshot().basemapAttribution).toBe(
      VECTOR_BASEMAP_ATTRIBUTION,
    );

    facade.setBasemapMode("satellite");
    expect(facade.getSnapshot().basemapAttribution).toContain(
      ESRI_SATELLITE_ATTRIBUTION,
    );

    await facade.toggleOsintLayer("earthquakes", true);
    await facade.toggleOsintLayer("submarine_cables", true);
    await facade.toggleOsintLayer("live_flights", true);

    const combined = facade.getSnapshot().basemapAttribution;
    expect(combined).toContain(ESRI_SATELLITE_ATTRIBUTION);
    expect(combined).toContain(OSINT_ATTRIBUTION_USGS);
    expect(combined).toContain(OSINT_ATTRIBUTION_TELEGEOGRAPHY);
    expect(combined).toContain(OSINT_ATTRIBUTION_OPENSKY);

    // Verify MapSnapshotExporter enforces attribution even in dark mode when forceAttribution is true
    const drawnTexts: string[] = [];
    const fakeCtx = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      font: "",
      textBaseline: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      measureText: (txt: string) => ({ width: txt.length * 6 }),
      fillText: (txt: string) => drawnTexts.push(txt),
    };
    const origDoc = globalThis.document;
    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
        toDataURL: () => "data:image/png;base64,iVBORw0KGgo=",
      }),
    } as unknown as Document;

    try {
      const exporter = new MapSnapshotExporter(
        {
          getMap: () => ({
            getCanvas: () => ({ width: 800, height: 600, clientWidth: 800 }),
            once: (_evt: string, cb: () => void) => cb(),
            triggerRepaint: vi.fn(),
          }),
        } as never,
        { syncProjection: vi.fn(), getCanvas: () => null } as never,
      );

      await exporter.captureCleanPng({
        includeWatermark: false,
        basemapMode: "dark",
        forceAttribution: true,
        attributionText: `${VECTOR_BASEMAP_ATTRIBUTION} | ${OSINT_ATTRIBUTION_TELEGEOGRAPHY}`,
      });

      expect(
        drawnTexts.some((t) => t.includes(OSINT_ATTRIBUTION_TELEGEOGRAPHY)),
      ).toBe(true);
    } finally {
      globalThis.document = origDoc;
    }

    facade.dispose();
  });

  it("verifies 3D camera maxPitch=85, right-drag >= 5px gesture disambiguation, and Facade camera controls", () => {
    expect(MAX_CAMERA_PITCH_DEG).toBe(85);
    expect(RIGHT_DRAG_SUPPRESS_THRESHOLD_PX).toBe(5);

    const surfaceSrc = readFileSync(
      path.join(ROOT_DIR, "src/map/MapSurface.ts"),
      "utf8",
    );
    expect(surfaceSrc).toContain("maxPitch: 85");
    expect(surfaceSrc).toContain("dragRotate: true");
    expect(surfaceSrc).toContain("pitchWithRotate: true");

    // Short right-click (< 5px) opens context menu; right-drag (>= 5px) suppresses it
    expect(shouldOpenContextMenuAfterRightButton(100, 100, 100, 100)).toBe(true);
    expect(shouldOpenContextMenuAfterRightButton(100, 100, 103, 103)).toBe(true); // ~4.24px < 5px
    expect(shouldOpenContextMenuAfterRightButton(100, 100, 105, 100)).toBe(false); // 5px >= 5px
    expect(shouldOpenContextMenuAfterRightButton(100, 100, 140, 130)).toBe(false);

    const facade = new WorldMapFacade({ appMode: "studio" });
    facade.setCameraPitch(75);
    expect(facade.getSnapshot().currentPitch).toBe(75);
    facade.setCameraPitch(120);
    expect(facade.getSnapshot().currentPitch).toBe(85);
    facade.resetCameraNorth();
    expect(facade.getSnapshot().currentBearing).toBe(0);
    facade.dispose();
  });

  it("enforces Stage 11 PWA Service Worker caches strictly same-origin shell assets and zero external map tile domains", () => {
    const swPath = path.join(ROOT_DIR, "public/sw.js");
    const manifestPath = path.join(ROOT_DIR, "public/manifest.webmanifest");
    const mainPath = path.join(ROOT_DIR, "src/main.tsx");

    expect(existsSync(swPath)).toBe(true);
    expect(existsSync(manifestPath)).toBe(true);
    expect(existsSync(path.join(ROOT_DIR, "public/apple-touch-icon.png"))).toBe(true);
    expect(existsSync(path.join(ROOT_DIR, "public/icons/icon-192.png"))).toBe(true);
    expect(existsSync(path.join(ROOT_DIR, "public/icons/icon-512.png"))).toBe(true);

    const swSrc = readFileSync(swPath, "utf8");
    // Must enforce same-origin origin check + basic response type + skip /api/
    expect(swSrc).toContain("requestUrl.origin !== self.location.origin");
    expect(swSrc).toContain('networkResponse.type === "basic"');
    expect(swSrc).toContain('pathname.startsWith("/api/")');

    // Must NEVER reference or cache any third-party tile, imagery, or OSINT domain
    const forbiddenExternalDomainsInSw = [
      "tiles.openfreemap.org",
      "arcgisonline.com",
      "wayback.maptiles.arcgis.com",
      "s3-us-west-2.amazonaws.com",
      "open-meteo.com",
      "earthquake.usgs.gov",
      "opensky-network.org",
      "submarinecablemap.com",
      "news.google.com",
      "photon.komoot.io",
      "nominatim.openstreetmap.org",
      "overpass-api.de",
      "overpass.kumi.systems",
      "maps.mail.ru",
      "router.project-osrm.org",
      "wikipedia.org",
      "youtube-nocookie.com",
    ];
    for (const domain of forbiddenExternalDomainsInSw) {
      expect(
        swSrc.toLowerCase(),
        `public/sw.js must never cache or reference third-party domain "${domain}"`,
      ).not.toContain(domain);
    }

    // Must NOT register SW inside Tauri desktop runtime
    const mainSrc = readFileSync(mainPath, "utf8");
    expect(mainSrc).toContain("__TAURI_INTERNALS__");
    expect(mainSrc).toContain("./sw.js");

    // Verify Web App Manifest core standalone fields
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      name: string;
      short_name: string;
      display: string;
      start_url: string;
      background_color: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string }>;
    };
    expect(manifest.name).toBe("Orbis");
    expect(manifest.short_name).toBe("Orbis");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("./");
    expect(manifest.background_color).toBe("#090d16");
    expect(manifest.theme_color).toBe("#090d16");
    expect(manifest.icons.some((icon) => icon.sizes === "192x192")).toBe(true);
    expect(manifest.icons.some((icon) => icon.sizes === "512x512")).toBe(true);
  });
});
