import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT_DIR = path.resolve(process.cwd());

function collectSourceFiles(directory: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractImportSpecifiers(sourceCode: string): string[] {
  const specifiers: string[] = [];
  const staticImportRegex =
    /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  const dynamicImportRegex = /import\(\s*["']([^"']+)["']\s*\)/g;

  for (const match of sourceCode.matchAll(staticImportRegex)) {
    if (match[1]) {
      specifiers.push(match[1]);
    }
  }
  for (const match of sourceCode.matchAll(dynamicImportRegex)) {
    if (match[1]) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function resolveImportTarget(filePath: string, specifier: string): string {
  if (!specifier.startsWith(".")) {
    return specifier;
  }
  const resolved = path.resolve(path.dirname(filePath), specifier);
  return path.relative(ROOT_DIR, resolved).replace(/\\/g, "/");
}

function assertNoForbiddenImports(
  files: string[],
  forbiddenPatterns: ReadonlyArray<{
    readonly label: string;
    readonly test: (target: string) => boolean;
  }>,
): void {
  const violations: string[] = [];

  for (const file of files) {
    const relFile = path.relative(ROOT_DIR, file).replace(/\\/g, "/");
    const content = readFileSync(file, "utf8");
    const specifiers = extractImportSpecifiers(content);

    for (const specifier of specifiers) {
      const target = resolveImportTarget(file, specifier);
      for (const rule of forbiddenPatterns) {
        if (rule.test(target)) {
          violations.push(`${relFile} -> "${specifier}" (${rule.label})`);
        }
      }
    }
  }

  expect(
    violations,
    `Architecture boundary violations:\n${violations.join("\n")}`,
  ).toEqual([]);
}

const isDeckGl = (t: string): boolean => t.startsWith("@deck.gl/");
const isDuckDb = (t: string): boolean => t.startsWith("@duckdb/");
const isTauri = (t: string): boolean => t.startsWith("@tauri-apps/");
const isExifr = (t: string): boolean => t === "exifr" || t.startsWith("exifr/");
const isTrackXmlLib = (t: string): boolean =>
  t === "@tmcw/togeojson" ||
  t.startsWith("@tmcw/togeojson/") ||
  t === "@xmldom/xmldom" ||
  t.startsWith("@xmldom/xmldom/");
const isMapLibre = (t: string): boolean =>
  t === "maplibre-gl" || t.startsWith("maplibre-gl/");

describe("Three-Layer Facade & OOP Architecture Boundaries (Stage 7B)", () => {
  const srcFiles = collectSourceFiles(path.join(ROOT_DIR, "src"));
  const serverFiles = collectSourceFiles(path.join(ROOT_DIR, "server"));

  const viewFiles = srcFiles.filter((file) => {
    const rel = path.relative(ROOT_DIR, file).replace(/\\/g, "/");
    return (
      rel === "src/App.tsx" ||
      rel === "src/main.tsx" ||
      rel.startsWith("src/features/") ||
      rel.startsWith("src/components/")
    );
  });

  const facadeFiles = srcFiles.filter((file) =>
    path.relative(ROOT_DIR, file).replace(/\\/g, "/").startsWith("src/facade/"),
  );

  const coordinatorFiles = srcFiles.filter((file) =>
    path
      .relative(ROOT_DIR, file)
      .replace(/\\/g, "/")
      .startsWith("src/coordinators/"),
  );

  const domainFiles = srcFiles.filter((file) =>
    path.relative(ROOT_DIR, file).replace(/\\/g, "/").startsWith("src/domain/"),
  );

  const analyticsFiles = srcFiles.filter((file) =>
    path
      .relative(ROOT_DIR, file)
      .replace(/\\/g, "/")
      .startsWith("src/analytics/"),
  );

  const i18nFiles = srcFiles.filter((file) =>
    path.relative(ROOT_DIR, file).replace(/\\/g, "/").startsWith("src/i18n/"),
  );

  const serviceFiles = srcFiles.filter((file) =>
    path
      .relative(ROOT_DIR, file)
      .replace(/\\/g, "/")
      .startsWith("src/services/"),
  );

  const mapFiles = srcFiles.filter((file) =>
    path.relative(ROOT_DIR, file).replace(/\\/g, "/").startsWith("src/map/"),
  );

  it("enforces View layer interacts exclusively through WorldMapFacade (no layer skipping, fetch, maplibre, deck.gl, duckdb, or exifr)", () => {
    assertNoForbiddenImports(viewFiles, [
      { label: "View must not bypass Facade into coordinators", test: (t) => t.startsWith("src/coordinators") },
      { label: "View must not bypass Facade into services", test: (t) => t.startsWith("src/services") },
      { label: "View must not bypass Facade into map tools", test: (t) => t.startsWith("src/map") },
      { label: "View must not bypass Facade into analytics tools", test: (t) => t.startsWith("src/analytics") },
      { label: "View must not bypass Facade into i18n tools", test: (t) => t.startsWith("src/i18n") },
      { label: "View must not import GeoJsonValidator directly", test: (t) => t.includes("GeoJsonValidator") },
      { label: "View must not import CsvGeoJsonParser directly", test: (t) => t.includes("CsvGeoJsonParser") },
      { label: "View must not import MetricsAggregator directly", test: (t) => t.includes("MetricsAggregator") },
      { label: "View must not import ReadOnlySnapshotBuilder directly", test: (t) => t.includes("ReadOnlySnapshotBuilder") },
      { label: "View must not import BackupMergeEngine directly", test: (t) => t.includes("BackupMergeEngine") },
      { label: "View must not import RssXmlParser directly", test: (t) => t.includes("RssXmlParser") },
      { label: "View must not import GeodesicGeometryTool directly", test: (t) => t.includes("GeodesicGeometryTool") },
      { label: "View must not import ExternalPortalUrlBuilder directly", test: (t) => t.includes("ExternalPortalUrlBuilder") },
      { label: "View must not import SolarTerminatorCalculator directly", test: (t) => t.includes("SolarTerminatorCalculator") },
      { label: "View must not import StoryRouteBuilder directly", test: (t) => t.includes("StoryRouteBuilder") },
      { label: "View must not import RandomPlacePicker directly", test: (t) => t.includes("RandomPlacePicker") },
      { label: "View must not import exifr", test: isExifr },
      { label: "View must not import server layer", test: (t) => t.startsWith("server") },
      { label: "View must not import maplibre-gl", test: isMapLibre },
      { label: "View must not import @deck.gl/*", test: isDeckGl },
      { label: "View must not import @duckdb/*", test: isDuckDb },
      { label: "View must not import @tauri-apps/*", test: isTauri },
      { label: "View must not import node builtins", test: (t) => t.startsWith("node:") },
    ]);

    const directFetchViolations: string[] = [];
    for (const file of viewFiles) {
      const content = readFileSync(file, "utf8");
      if (/\bfetch\s*\(/.test(content)) {
        directFetchViolations.push(path.relative(ROOT_DIR, file));
      }
    }
    expect(directFetchViolations).toEqual([]);
  });

  it("enforces Layer 1 Facade delegates only to Layer 2 Coordinators (zero Layer 3 tools, React, MapLibre, deck.gl, DuckDB, or exifr)", () => {
    assertNoForbiddenImports(facadeFiles, [
      { label: "Facade must not import React", test: (t) => t === "react" || t.startsWith("react/") || t === "react-dom" },
      { label: "Facade must not import maplibre-gl", test: isMapLibre },
      { label: "Facade must not import @deck.gl/*", test: isDeckGl },
      { label: "Facade must not import @duckdb/*", test: isDuckDb },
      { label: "Facade must not import @tauri-apps/*", test: isTauri },
      { label: "Facade must not import exifr", test: isExifr },
      { label: "Facade must not skip into src/map tools", test: (t) => t.startsWith("src/map") },
      { label: "Facade must not skip into src/analytics tools", test: (t) => t.startsWith("src/analytics") },
      { label: "Facade must not skip into src/services tools", test: (t) => t.startsWith("src/services") },
      { label: "Facade must not skip into src/i18n tools", test: (t) => t.startsWith("src/i18n") },
      { label: "Facade must not import GeoJsonValidator directly", test: (t) => t.includes("GeoJsonValidator") },
      { label: "Facade must not import CsvGeoJsonParser directly", test: (t) => t.includes("CsvGeoJsonParser") },
      { label: "Facade must not import MetricsAggregator directly", test: (t) => t.includes("MetricsAggregator") },
      { label: "Facade must not import ReadOnlySnapshotBuilder directly", test: (t) => t.includes("ReadOnlySnapshotBuilder") },
      { label: "Facade must not import BackupMergeEngine directly", test: (t) => t.includes("BackupMergeEngine") },
      { label: "Facade must not import RssXmlParser directly", test: (t) => t.includes("RssXmlParser") },
      { label: "Facade must not import GeodesicGeometryTool directly", test: (t) => t.includes("GeodesicGeometryTool") },
      { label: "Facade must not import ExternalPortalUrlBuilder directly", test: (t) => t.includes("ExternalPortalUrlBuilder") },
      { label: "Facade must not import SolarTerminatorCalculator directly", test: (t) => t.includes("SolarTerminatorCalculator") },
      { label: "Facade must not import StoryRouteBuilder directly", test: (t) => t.includes("StoryRouteBuilder") },
      { label: "Facade must not import RandomPlacePicker directly", test: (t) => t.includes("RandomPlacePicker") },
      { label: "Facade must not import UI features", test: (t) => t.startsWith("src/features") || t.startsWith("src/components") },
      { label: "Facade must not import server layer", test: (t) => t.startsWith("server") },
      { label: "Facade must not import node builtins", test: (t) => t.startsWith("node:") },
    ]);
  });

  it("enforces Layer 2 Coordinators stay isolated from React, MapLibre, deck.gl, DuckDB, exifr, Facade, and cross-domain tools", () => {
    assertNoForbiddenImports(coordinatorFiles, [
      { label: "Coordinators must not import React", test: (t) => t === "react" || t.startsWith("react/") },
      { label: "Coordinators must not import maplibre-gl directly", test: isMapLibre },
      { label: "Coordinators must not import @deck.gl/* directly", test: isDeckGl },
      { label: "Coordinators must not import @duckdb/* directly", test: isDuckDb },
      { label: "Coordinators must not import @tauri-apps/* directly", test: isTauri },
      { label: "Coordinators must not import exifr directly", test: isExifr },
      { label: "Coordinators must not import Facade", test: (t) => t.startsWith("src/facade") },
      { label: "Coordinators must not import UI features", test: (t) => t.startsWith("src/features") || t.startsWith("src/components") },
      { label: "Coordinators must not import server layer", test: (t) => t.startsWith("server") },
      { label: "Coordinators must not import node builtins", test: (t) => t.startsWith("node:") },
    ]);

    const mapCoordinatorFile = coordinatorFiles.filter((f) =>
      f.endsWith("MapEngineCoordinator.ts"),
    );
    assertNoForbiddenImports(mapCoordinatorFile, [
      { label: "MapEngineCoordinator must not import services", test: (t) => t.startsWith("src/services") },
      { label: "MapEngineCoordinator must not import analytics", test: (t) => t.startsWith("src/analytics") },
      { label: "MapEngineCoordinator must not import i18n", test: (t) => t.startsWith("src/i18n") },
      { label: "MapEngineCoordinator must not import GeoJsonValidator", test: (t) => t.includes("GeoJsonValidator") },
    ]);

    const analyticsCoordinatorFile = coordinatorFiles.filter((f) =>
      f.endsWith("AnalyticsCoordinator.ts"),
    );
    assertNoForbiddenImports(analyticsCoordinatorFile, [
      { label: "AnalyticsCoordinator must not import map tools", test: (t) => t.startsWith("src/map") },
      { label: "AnalyticsCoordinator must not import services", test: (t) => t.startsWith("src/services") },
      { label: "AnalyticsCoordinator must not import i18n", test: (t) => t.startsWith("src/i18n") },
    ]);

    const repoCoordinatorFile = coordinatorFiles.filter((f) =>
      f.endsWith("PlaceRepositoryManager.ts"),
    );
    assertNoForbiddenImports(repoCoordinatorFile, [
      { label: "PlaceRepositoryManager must not import map tools", test: (t) => t.startsWith("src/map") },
      { label: "PlaceRepositoryManager must not import analytics tools", test: (t) => t.startsWith("src/analytics") },
      { label: "PlaceRepositoryManager must not import i18n", test: (t) => t.startsWith("src/i18n") },
    ]);

    const workspaceCoordinatorFile = coordinatorFiles.filter((f) =>
      f.endsWith("WorkspaceDatasetManager.ts"),
    );
    assertNoForbiddenImports(workspaceCoordinatorFile, [
      { label: "WorkspaceDatasetManager must not import map tools", test: (t) => t.startsWith("src/map") },
      { label: "WorkspaceDatasetManager must not import analytics tools", test: (t) => t.startsWith("src/analytics") },
      { label: "WorkspaceDatasetManager must not import i18n", test: (t) => t.startsWith("src/i18n") },
    ]);

    const snapshotCoordinatorFile = coordinatorFiles.filter((f) =>
      f.endsWith("SnapshotExportCoordinator.ts"),
    );
    assertNoForbiddenImports(snapshotCoordinatorFile, [
      { label: "SnapshotExportCoordinator must not import map tools", test: (t) => t.startsWith("src/map") },
      { label: "SnapshotExportCoordinator must not import analytics tools", test: (t) => t.startsWith("src/analytics") },
      { label: "SnapshotExportCoordinator must not import i18n", test: (t) => t.startsWith("src/i18n") },
    ]);

    const localeCoordinatorFile = coordinatorFiles.filter((f) =>
      f.endsWith("LocaleCoordinator.ts"),
    );
    assertNoForbiddenImports(localeCoordinatorFile, [
      { label: "LocaleCoordinator must not import map tools", test: (t) => t.startsWith("src/map") },
      { label: "LocaleCoordinator must not import analytics tools", test: (t) => t.startsWith("src/analytics") },
      { label: "LocaleCoordinator must not import services", test: (t) => t.startsWith("src/services") },
    ]);

    const serviceBoundCoordinators = coordinatorFiles.filter(
      (f) =>
        f.endsWith("AiGuideImportCoordinator.ts") ||
        f.endsWith("CountryIntelCoordinator.ts") ||
        f.endsWith("GeocodingCoordinator.ts") ||
        f.endsWith("LocationInspectCoordinator.ts") ||
        f.endsWith("NearbyDiscoveryCoordinator.ts") ||
        f.endsWith("TripPlannerCoordinator.ts") ||
        f.endsWith("BookmarkCoordinator.ts") ||
        f.endsWith("PhotoIngestCoordinator.ts") ||
        f.endsWith("OsintFeedCoordinator.ts") ||
        f.endsWith("WaybackCoordinator.ts") ||
        f.endsWith("WeatherCoordinator.ts") ||
        f.endsWith("WorldClockCoordinator.ts") ||
        f.endsWith("LiveWebcamCoordinator.ts"),
    );
    assertNoForbiddenImports(serviceBoundCoordinators, [
      { label: "Service-bound coordinators must not import map tools", test: (t) => t.startsWith("src/map") },
      { label: "Service-bound coordinators must not import analytics tools", test: (t) => t.startsWith("src/analytics") },
      { label: "Service-bound coordinators must not import i18n", test: (t) => t.startsWith("src/i18n") },
    ]);

    const pureCoordinators = coordinatorFiles.filter(
      (f) =>
        f.endsWith("FilterSearchCoordinator.ts") ||
        f.endsWith("CountryHubRegistry.ts") ||
        f.endsWith("SpatialToolCoordinator.ts") ||
        f.endsWith("TimelinePlaybackCoordinator.ts") ||
        f.endsWith("StoryModeCoordinator.ts") ||
        f.endsWith("BasemapStyleCoordinator.ts"),
    );
    assertNoForbiddenImports(pureCoordinators, [
      { label: "Pure coordinators must not import map tools", test: (t) => t.startsWith("src/map") },
      { label: "Pure coordinators must not import analytics tools", test: (t) => t.startsWith("src/analytics") },
      { label: "Pure coordinators must not import services", test: (t) => t.startsWith("src/services") },
      { label: "Pure coordinators must not import i18n", test: (t) => t.startsWith("src/i18n") },
    ]);

    // Exhaustiveness guard: every coordinator module in src/coordinators/ (excluding barrel & factory)
    // must belong to an explicit boundary classification above so no new coordinator goes unchecked.
    const classifiedCoordinatorFiles = new Set([
      ...mapCoordinatorFile,
      ...analyticsCoordinatorFile,
      ...repoCoordinatorFile,
      ...workspaceCoordinatorFile,
      ...snapshotCoordinatorFile,
      ...localeCoordinatorFile,
      ...serviceBoundCoordinators,
      ...pureCoordinators,
    ]);
    const unclassifiedCoordinators = coordinatorFiles
      .filter(
        (f) =>
          !f.endsWith("/index.ts") &&
          !f.endsWith("/storage-coordinators-factory.ts") &&
          !classifiedCoordinatorFiles.has(f),
      )
      .map((f) => path.relative(ROOT_DIR, f).replace(/\\/g, "/"));
    expect(
      unclassifiedCoordinators,
      `Every coordinator in src/coordinators/ must be classified in architecture-boundaries.test.ts:\n${unclassifiedCoordinators.join("\n")}`,
    ).toEqual([]);
    expect(classifiedCoordinatorFiles.size).toBe(25);
  });

  it("enforces Layer 3 Domain has zero framework or engine dependencies (zod only)", () => {
    assertNoForbiddenImports(domainFiles, [
      {
        label: "src/domain may only import zod or sibling domain modules",
        test: (t) => t !== "zod" && !t.startsWith("src/domain"),
      },
    ]);
  });

  it("enforces Layer 3 Analytics is the sole @duckdb/duckdb-wasm owner with zero React, MapLibre, or deck.gl imports", () => {
    assertNoForbiddenImports(analyticsFiles, [
      { label: "src/analytics must not import React", test: (t) => t === "react" || t.startsWith("react/") },
      { label: "src/analytics must not import maplibre-gl", test: isMapLibre },
      { label: "src/analytics must not import @deck.gl/*", test: isDeckGl },
      { label: "src/analytics must not import src/map", test: (t) => t.startsWith("src/map") },
      { label: "src/analytics must not import src/services", test: (t) => t.startsWith("src/services") },
      { label: "src/analytics must not import src/i18n", test: (t) => t.startsWith("src/i18n") },
      { label: "src/analytics must not import coordinators", test: (t) => t.startsWith("src/coordinators") },
      { label: "src/analytics must not import facade", test: (t) => t.startsWith("src/facade") },
      { label: "src/analytics must not import features", test: (t) => t.startsWith("src/features") },
      { label: "src/analytics must not import server", test: (t) => t.startsWith("server") },
    ]);
  });

  it("enforces Layer 3 i18n has zero React, MapLibre, deck.gl, DuckDB, Service, or Node dependencies", () => {
    assertNoForbiddenImports(i18nFiles, [
      {
        label: "src/i18n may only import src/domain types or sibling i18n modules",
        test: (t) => !t.startsWith("src/domain") && !t.startsWith("src/i18n"),
      },
    ]);
  });

  it("enforces Layer 3 Map is the sole maplibre-gl & @deck.gl/* owner with zero React, DuckDB, or Service imports", () => {
    assertNoForbiddenImports(mapFiles, [
      { label: "src/map must not import React", test: (t) => t === "react" || t.startsWith("react/") },
      { label: "src/map must not import @duckdb/*", test: isDuckDb },
      { label: "src/map must not import analytics", test: (t) => t.startsWith("src/analytics") },
      { label: "src/map must not import services", test: (t) => t.startsWith("src/services") },
      { label: "src/map must not import i18n", test: (t) => t.startsWith("src/i18n") },
      { label: "src/map must not import coordinators", test: (t) => t.startsWith("src/coordinators") },
      { label: "src/map must not import facade", test: (t) => t.startsWith("src/facade") },
      { label: "src/map must not import features", test: (t) => t.startsWith("src/features") },
      { label: "src/map must not import server", test: (t) => t.startsWith("server") },
      { label: "src/map must not import node builtins", test: (t) => t.startsWith("node:") },
    ]);
  });

  it("enforces Layer 3 Services has no React, MapLibre, deck.gl, DuckDB, Map, or upper-layer imports", () => {
    assertNoForbiddenImports(serviceFiles, [
      { label: "src/services must not import React", test: (t) => t === "react" || t.startsWith("react/") },
      { label: "src/services must not import maplibre-gl", test: isMapLibre },
      { label: "src/services must not import @deck.gl/*", test: isDeckGl },
      { label: "src/services must not import @duckdb/*", test: isDuckDb },
      { label: "src/services must not import src/map", test: (t) => t.startsWith("src/map") },
      { label: "src/services must not import src/analytics", test: (t) => t.startsWith("src/analytics") },
      { label: "src/services must not import src/i18n", test: (t) => t.startsWith("src/i18n") },
      { label: "src/services must not import coordinators", test: (t) => t.startsWith("src/coordinators") },
      { label: "src/services must not import facade", test: (t) => t.startsWith("src/facade") },
      { label: "src/services must not import features", test: (t) => t.startsWith("src/features") },
      { label: "src/services must not import server", test: (t) => t.startsWith("server") },
      { label: "src/services must not import node builtins", test: (t) => t.startsWith("node:") },
    ]);
  });

  it("enforces Server layer only shares src/domain and never imports frontend UI, MapLibre, deck.gl, or DuckDB", () => {
    assertNoForbiddenImports(serverFiles, [
      { label: "server must not import React", test: (t) => t === "react" || t.startsWith("react/") },
      { label: "server must not import maplibre-gl", test: isMapLibre },
      { label: "server must not import @deck.gl/*", test: isDeckGl },
      { label: "server must not import @duckdb/*", test: isDuckDb },
      { label: "server must not import src/services", test: (t) => t.startsWith("src/services") },
      { label: "server must not import src/map", test: (t) => t.startsWith("src/map") },
      { label: "server must not import src/analytics", test: (t) => t.startsWith("src/analytics") },
      { label: "server must not import src/i18n", test: (t) => t.startsWith("src/i18n") },
      { label: "server must not import src/coordinators", test: (t) => t.startsWith("src/coordinators") },
      { label: "server must not import src/facade", test: (t) => t.startsWith("src/facade") },
      { label: "server must not import src/features", test: (t) => t.startsWith("src/features") },
    ]);
  });

  it("enforces exifr is strictly isolated inside src/services/media/", () => {
    const nonMediaFiles = [...srcFiles, ...serverFiles].filter((file) => {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, "/");
      return !rel.startsWith("src/services/media/");
    });
    assertNoForbiddenImports(nonMediaFiles, [
      { label: "Only src/services/media/ may import exifr", test: isExifr },
    ]);
  });

  it("enforces @tmcw/togeojson and @xmldom/xmldom are strictly isolated inside src/services/import/", () => {
    const nonImportFiles = [...srcFiles, ...serverFiles].filter((file) => {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, "/");
      return !rel.startsWith("src/services/import/");
    });
    assertNoForbiddenImports(nonImportFiles, [
      {
        label: "Only src/services/import/ may import @tmcw/togeojson or @xmldom/xmldom",
        test: isTrackXmlLib,
      },
    ]);
  });
});
