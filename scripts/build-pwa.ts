import { execFileSync } from "node:child_process";
import { access, readdir, stat } from "node:fs/promises";
import path from "node:path";

const MAX_CLOUDFLARE_SAFE_FILE_BYTES = 20 * 1024 * 1024; // 20 MiB guardrail (< 25 MiB Cloudflare Pages limit)

interface BundleFileStat {
  readonly relativePath: string;
  readonly bytes: number;
}

async function exists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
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

/**
 * Builds the installable personal read-write PWA bundle into `dist-pwa/`
 * locked to `VITE_APP_MODE=pwa` (IndexedDB persistence + LightweightAnalyticsEngine,
 * zero DuckDB-WASM binaries, every file < 20 MiB for Cloudflare Pages).
 */
async function main(): Promise<void> {
  const rootDir = process.cwd();
  const distPwaDir = path.resolve(rootDir, "dist-pwa");

  console.log("[build:pwa] Building installable PWA locked to VITE_APP_MODE=pwa...");
  execFileSync("npx", ["vite", "build"], {
    cwd: rootDir,
    stdio: "inherit",
    env: {
      ...process.env,
      VITE_APP_MODE: "pwa",
    },
  });

  // Verify mandatory PWA shell files exist in dist-pwa/
  const requiredPwaAssets = [
    "index.html",
    "manifest.webmanifest",
    "sw.js",
    "apple-touch-icon.png",
    "icons/icon-192.png",
    "icons/icon-512.png",
  ];
  for (const rel of requiredPwaAssets) {
    if (!(await exists(path.join(distPwaDir, rel)))) {
      throw new Error(`Missing required PWA asset in dist-pwa/: "${rel}"`);
    }
  }

  // Enforce zero WASM / DuckDB binaries and < 20 MiB per-file guardrail
  const allBundleFiles = await collectBundleFiles(distPwaDir);
  const wasmFiles = allBundleFiles.filter(
    (file) =>
      file.relativePath.toLowerCase().endsWith(".wasm") ||
      file.relativePath.toLowerCase().includes("duckdb"),
  );
  if (wasmFiles.length > 0) {
    throw new Error(
      `PWA bundle must not contain WASM or DuckDB assets, found: ${wasmFiles.map((f) => f.relativePath).join(", ")}`,
    );
  }

  const oversizedFiles = allBundleFiles.filter(
    (file) => file.bytes >= MAX_CLOUDFLARE_SAFE_FILE_BYTES,
  );
  if (oversizedFiles.length > 0) {
    throw new Error(
      `PWA bundle contains file(s) >= 20 MiB: ${oversizedFiles.map((f) => `${f.relativePath} (${(f.bytes / (1024 * 1024)).toFixed(2)} MiB)`).join(", ")}`,
    );
  }

  const totalBytes = allBundleFiles.reduce((sum, file) => sum + file.bytes, 0);
  const largestFile = allBundleFiles.reduce<BundleFileStat | null>(
    (max, file) => (!max || file.bytes > max.bytes ? file : max),
    null,
  );

  console.log(
    `[build:pwa] PASS: Personal read-write PWA built into "dist-pwa/" (${allBundleFiles.length} files, total ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB, largest "${largestFile?.relativePath ?? "n/a"}" ${largestFile ? (largestFile.bytes / (1024 * 1024)).toFixed(2) : "0.00"} MiB, 0 .wasm files).`,
  );
}

main().catch((error: unknown) => {
  console.error(
    "[build:pwa] FAIL:",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
});
