import { readFile } from "node:fs/promises";
import path from "node:path";
import { DomainValidationError, GeoJsonValidator } from "../src/domain/index.ts";
import { AtomicFileStore } from "../server/AtomicFileStore.ts";

/**
 * Harness Feedback Sensor:
 * 1. Ensures multi-workspace storage (data/workspaces.json + workspace GeoJSONs) is initialized
 *    with lossless migration from legacy data/places.geojson when present.
 * 2. Validates data/workspaces.json and every registered workspace GeoJSON via GeoJsonValidator.
 * 3. Validates the offline country boundaries file public/geo/world-countries.geojson.
 */
async function main(): Promise<void> {
  const rootDir = process.cwd();
  const dataDir = path.resolve(rootDir, "data");
  const validator = new GeoJsonValidator();
  const store = new AtomicFileStore({ dataDir }, validator);

  await store.ensureWorkspacesInitialized();

  const manifestRaw = await readFile(store.getManifestPath(), "utf8");
  const manifest = validator.validateWorkspaceManifest(
    JSON.parse(manifestRaw) as unknown,
  );

  console.log(
    `[validate:geojson] PASS: "data/workspaces.json" is valid (${manifest.workspaces.length} workspaces, default="${manifest.defaultWorkspaceId}").`,
  );

  for (const workspace of manifest.workspaces) {
    const absPath = path.resolve(rootDir, workspace.filePath);
    const raw = await readFile(absPath, "utf8");
    const collection = validator.validateCollection(JSON.parse(raw) as unknown);
    const visitedCount = collection.features.filter(
      (feature) => feature.properties.status === "visited",
    ).length;
    const wishlistCount = collection.features.length - visitedCount;

    console.log(
      `[validate:geojson] PASS: "${workspace.filePath}" (${workspace.id}) is valid (${collection.features.length} points: ${visitedCount} visited, ${wishlistCount} wishlist).`,
    );
  }

  const countriesPath = path.resolve(rootDir, "public/geo/world-countries.geojson");
  const countriesRaw = await readFile(countriesPath, "utf8");
  const countriesJson = JSON.parse(countriesRaw) as {
    type?: string;
    features?: Array<{ properties?: { ISO_A2?: string } }>;
  };

  if (
    countriesJson.type !== "FeatureCollection" ||
    !Array.isArray(countriesJson.features) ||
    countriesJson.features.length < 150
  ) {
    throw new Error(
      "Offline country boundaries file public/geo/world-countries.geojson is invalid or incomplete.",
    );
  }

  const isoCodes = new Set(
    countriesJson.features
      .map((f) => f.properties?.ISO_A2)
      .filter((code): code is string => typeof code === "string"),
  );
  for (const required of ["TW", "JP", "KR", "CN", "SG", "US", "GB", "FR", "CH", "AU"]) {
    if (!isoCodes.has(required)) {
      throw new Error(
        `Offline country boundaries file is missing required ISO_A2 code "${required}".`,
      );
    }
  }

  console.log(
    `[validate:geojson] PASS: "public/geo/world-countries.geojson" is valid (${countriesJson.features.length} country polygons).`,
  );
}

main().catch((error: unknown) => {
  if (error instanceof DomainValidationError) {
    console.error("[validate:geojson] FAIL: Schema validation failed.");
    for (const issue of error.issues) {
      console.error(`  - ${issue.path}: ${issue.message}`);
    }
  } else {
    console.error(
      "[validate:geojson] FAIL:",
      error instanceof Error ? error.message : String(error),
    );
  }
  process.exit(1);
});
