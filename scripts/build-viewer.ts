import { execFileSync } from "node:child_process";
import {
  access,
  cp,
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

const MAX_CLOUDFLARE_SAFE_FILE_BYTES = 20 * 1024 * 1024; // 20 MiB guardrail (< 25 MiB Cloudflare Pages limit)

interface BundleFileStat {
  readonly relativePath: string;
  readonly bytes: number;
}

async function collectBundleFiles(
  rootDir: string,
  currentDir: string = rootDir,
): Promise<BundleFileStat[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: BundleFileStat[] = [];
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectBundleFiles(rootDir, fullPath)));
    } else {
      const info = await stat(fullPath);
      results.push({
        relativePath: path.relative(rootDir, fullPath).replace(/\\/g, "/"),
        bytes: info.size,
      });
    }
  }
  return results;
}
import {
  GeoJsonValidator,
  ReadOnlySnapshotBuilder,
  type PlacesFeatureCollection,
  type WorkspaceTrackCollection,
} from "../src/domain/index.ts";
import { AtomicFileStore } from "../server/AtomicFileStore.ts";

async function exists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds the strictly read-only static Viewer web app into `dist-viewer/`
 * (locked with VITE_APP_MODE=viewer) and bundles sanitized public snapshot files
 * into `dist-viewer/snapshot/` ready for Cloudflare Pages or GitHub Pages.
 */
async function main(): Promise<void> {
  const rootDir = process.cwd();
  const distViewerDir = path.resolve(rootDir, "dist-viewer");
  const snapshotSourceDir = path.resolve(rootDir, "snapshot");
  const snapshotTargetDir = path.join(distViewerDir, "snapshot");
  const validator = new GeoJsonValidator();

  console.log("[build:viewer] Building frontend locked to VITE_APP_MODE=viewer...");
  execFileSync("npx", ["vite", "build"], {
    cwd: rootDir,
    stdio: "inherit",
    env: {
      ...process.env,
      VITE_APP_MODE: "viewer",
    },
  });

  await mkdir(snapshotTargetDir, { recursive: true });

  if (await exists(path.join(snapshotSourceDir, "workspaces.json"))) {
    console.log(
      '[build:viewer] Bundling existing exported snapshot from "snapshot/"...',
    );
    await cp(snapshotSourceDir, snapshotTargetDir, { recursive: true });
  } else {
    console.log(
      "[build:viewer] No exported snapshot/ folder found; generating sanitized shareable snapshot automatically...",
    );
    const store = new AtomicFileStore(
      { dataDir: path.resolve(rootDir, "data") },
      validator,
    );
    const manifest = await store.ensureWorkspacesInitialized();
    const shareableIds = manifest.workspaces
      .filter((ws) => ws.isShareable)
      .map((ws) => ws.id);

    if (shareableIds.length === 0) {
      throw new Error(
        "No shareable workspaces (isShareable: true) are configured in data/workspaces.json.",
      );
    }

    const collections: Record<string, PlacesFeatureCollection> = {};
    const trackCollections: Record<string, WorkspaceTrackCollection> = {};
    for (const id of shareableIds) {
      collections[id] = await store.readWorkspacePlaces(id);
      const tracks = await store.readWorkspaceTracks(id);
      if (tracks.features.length > 0) {
        trackCollections[id] = tracks;
      }
    }

    const builder = new ReadOnlySnapshotBuilder(validator);
    const bookmarksFile = await store.readBookmarks();
    const worldClocksFile = await store.readWorldClocks();
    const webcamsFile = await store.readWebcams();
    const bundle = builder.buildSnapshot(
      manifest,
      collections,
      {
        workspaceIds: shareableIds,
        stripMarkdownNotes: true,
        statsAndCoordinatesOnly: false,
      },
      new Date().toISOString(),
      bookmarksFile.bookmarks,
      worldClocksFile.clocks,
      trackCollections,
      webcamsFile.webcams,
    );
    const filesMap = builder.serializeToFilesMap(bundle);

    for (const [fileName, content] of Object.entries(filesMap)) {
      await writeFile(path.join(snapshotTargetDir, fileName), content, "utf8");
    }
  }

  // Final schema audit on bundled dist-viewer/snapshot/*
  const bundledManifestRaw = await readFile(
    path.join(snapshotTargetDir, "workspaces.json"),
    "utf8",
  );
  const bundledManifest = validator.validateWorkspaceManifest(
    JSON.parse(bundledManifestRaw) as unknown,
  );
  for (const ws of bundledManifest.workspaces) {
    const geoRaw = await readFile(
      path.join(snapshotTargetDir, `${ws.id}.geojson`),
      "utf8",
    );
    validator.validateCollection(JSON.parse(geoRaw) as unknown);
  }

  // Audit bundle size and ensure zero `.wasm` / DuckDB assets leaked into dist-viewer/
  const allBundleFiles = await collectBundleFiles(distViewerDir);
  const wasmFiles = allBundleFiles.filter(
    (file) =>
      file.relativePath.toLowerCase().endsWith(".wasm") ||
      file.relativePath.toLowerCase().includes("duckdb"),
  );
  if (wasmFiles.length > 0) {
    throw new Error(
      `Viewer bundle must not contain WASM or DuckDB assets, found: ${wasmFiles.map((f) => f.relativePath).join(", ")}`,
    );
  }

  const oversizedFiles = allBundleFiles.filter(
    (file) => file.bytes >= MAX_CLOUDFLARE_SAFE_FILE_BYTES,
  );
  if (oversizedFiles.length > 0) {
    throw new Error(
      `Viewer bundle contains file(s) >= 20 MiB: ${oversizedFiles.map((f) => `${f.relativePath} (${(f.bytes / (1024 * 1024)).toFixed(2)} MiB)`).join(", ")}`,
    );
  }

  const totalBytes = allBundleFiles.reduce((sum, file) => sum + file.bytes, 0);
  const largestFile = allBundleFiles.reduce<BundleFileStat | null>(
    (max, file) => (!max || file.bytes > max.bytes ? file : max),
    null,
  );

  const snapshotFiles = await readdir(snapshotTargetDir);
  console.log(
    `[build:viewer] PASS: Read-only static viewer built into "dist-viewer/" with ${bundledManifest.workspaces.length} public workspace(s): ${snapshotFiles.join(", ")}`,
  );
  console.log(
    `[build:viewer] Bundle audit: ${allBundleFiles.length} files, total ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB, largest "${largestFile?.relativePath ?? "n/a"}" (${largestFile ? (largestFile.bytes / (1024 * 1024)).toFixed(2) : "0.00"} MiB), 0 .wasm files.`,
  );
}

main().catch((error: unknown) => {
  console.error(
    "[build:viewer] FAIL:",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
});
