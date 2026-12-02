import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { createWorldMapFacade } from "./facade/index.ts";
import { WorldMapFacadeProvider } from "./features/facade-context.tsx";
import "./index.css";

/**
 * Registers the same-origin App Shell Service Worker in pure web / viewer
 * environments only. Automatically skipped inside Tauri desktop WebViews.
 */
function registerWebPwaServiceWorker(): void {
  if (typeof window === "undefined") {
    return;
  }
  if ("__TAURI_INTERNALS__" in window || "__TAURI__" in window) {
    return;
  }
  if (!("serviceWorker" in navigator)) {
    return;
  }

  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js").catch((error: unknown) => {
      console.warn("[Orbis PWA] Service Worker registration skipped:", error);
    });
  });
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error('Root mount element "#root" was not found in index.html.');
}

const facade = createWorldMapFacade();
void facade.initialize();
registerWebPwaServiceWorker();

createRoot(rootElement).render(
  <StrictMode>
    <WorldMapFacadeProvider facade={facade}>
      <App />
    </WorldMapFacadeProvider>
  </StrictMode>,
);
