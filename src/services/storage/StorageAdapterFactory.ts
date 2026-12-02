import type { AppMode } from "../../domain/ReadOnlyModeError.ts";
import { HttpStorageAdapter } from "./HttpStorageAdapter.ts";
import { IndexedDbStorageAdapter } from "./IndexedDbStorageAdapter.ts";
import type { IStorageAdapter } from "./IStorageAdapter.ts";
import { StaticSnapshotAdapter } from "./StaticSnapshotAdapter.ts";
import { TauriStorageAdapter } from "./TauriStorageAdapter.ts";

export interface StorageAdapterFactoryOptions {
  readonly appMode?: AppMode;
  readonly isTauriRuntime?: boolean;
  readonly snapshotBaseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Layer 3 Storage Adapter Factory:
 * Selects the appropriate IStorageAdapter implementation at startup based on
 * AppMode ("studio" | "viewer" | "pwa") and execution environment (Tauri macOS vs. Web).
 */
export class StorageAdapterFactory {
  public static resolveAppMode(rawEnvValue?: string): AppMode {
    const candidate =
      rawEnvValue ??
      (typeof import.meta !== "undefined" &&
      import.meta.env &&
      typeof import.meta.env["VITE_APP_MODE"] === "string"
        ? import.meta.env["VITE_APP_MODE"]
        : undefined);

    const normalized = candidate?.trim().toLowerCase();
    if (normalized === "viewer") {
      return "viewer";
    }
    if (normalized === "pwa") {
      return "pwa";
    }
    return "studio";
  }

  public static isTauriEnvironment(): boolean {
    return (
      typeof globalThis !== "undefined" &&
      "__TAURI_INTERNALS__" in globalThis
    );
  }

  public static createAdapter(
    options: StorageAdapterFactoryOptions = {},
  ): IStorageAdapter {
    const appMode = options.appMode ?? this.resolveAppMode();
    if (appMode === "viewer") {
      return new StaticSnapshotAdapter({
        baseUrl: options.snapshotBaseUrl,
        fetchImpl: options.fetchImpl,
      });
    }

    if (appMode === "pwa") {
      return new IndexedDbStorageAdapter();
    }

    const isTauri =
      options.isTauriRuntime ?? this.isTauriEnvironment();
    if (isTauri) {
      return new TauriStorageAdapter();
    }

    return new HttpStorageAdapter({
      fetchImpl: options.fetchImpl,
    });
  }
}
