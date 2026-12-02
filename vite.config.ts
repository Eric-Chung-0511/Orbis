import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createPlacesApiVitePlugin } from "./server/vite-places-plugin.ts";

/**
 * Replaces `DuckDbWasmBackend.ts` with the zero-WASM `DuckDbWasmBackend.viewer.ts`
 * (backed by `LightweightAnalyticsEngine`) exclusively during `VITE_APP_MODE=viewer`
 * builds so static hosting deployments (e.g., Cloudflare Pages) ship zero `.wasm`
 * binaries and stay well under the 25 MiB per-file limit, while keeping the full
 * DuckDB-WASM engine untouched in Studio Web & Tauri desktop builds.
 */
function createViewerLightweightAnalyticsPlugin(): Plugin {
  const viewerBackendPath = path.resolve(
    process.cwd(),
    "src/analytics/DuckDbWasmBackend.viewer.ts",
  );

  return {
    name: "orbis-viewer-lightweight-analytics",
    enforce: "pre",
    resolveId(source, importer) {
      if (
        source.endsWith("/DuckDbWasmBackend.ts") ||
        source === "./DuckDbWasmBackend.ts" ||
        source.endsWith("/DuckDbWasmBackend") ||
        source === "./DuckDbWasmBackend"
      ) {
        if (!importer || importer.replace(/\\/g, "/").includes("/src/analytics/")) {
          return viewerBackendPath;
        }
      }
      return null;
    },
  };
}

export default defineConfig(() => {
  const rawMode = process.env["VITE_APP_MODE"]?.trim().toLowerCase();
  const isViewerBuild = rawMode === "viewer";
  const isPwaBuild = rawMode === "pwa";
  const isStaticBundle = isViewerBuild || isPwaBuild;

  return {
    base: isStaticBundle ? "./" : "/",
    plugins: [
      ...(isStaticBundle ? [createViewerLightweightAnalyticsPlugin()] : []),
      react(),
      tailwindcss(),
      ...(isStaticBundle ? [] : [createPlacesApiVitePlugin()]),
    ],
    assetsInclude: isStaticBundle ? [] : ["**/*.wasm"],
    optimizeDeps: {
      exclude: ["@duckdb/duckdb-wasm"],
    },
    worker: {
      format: "es" as const,
    },
    server: {
      port: 5173,
      strictPort: false,
    },
    build: {
      outDir: isViewerBuild ? "dist-viewer" : isPwaBuild ? "dist-pwa" : "dist",
      target: "es2022",
      sourcemap: !isStaticBundle,
      chunkSizeWarningLimit: 1800,
      rollupOptions: {
        output: {
          manualChunks: {
            maplibre: ["maplibre-gl"],
            deckgl: [
              "@deck.gl/core",
              "@deck.gl/layers",
              "@deck.gl/aggregation-layers",
              "@deck.gl/mapbox",
            ],
            react: ["react", "react-dom"],
            zod: ["zod"],
          },
        },
      },
    },
  };
});
