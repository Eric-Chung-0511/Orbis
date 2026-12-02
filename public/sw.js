/**
 * Orbis Lightweight Same-Origin Service Worker (Stage 11 PWA).
 *
 * Strict Legality & Zero-Hoarding Policy:
 * - Caches ONLY same-origin App Shell assets (HTML, JS, CSS, local icons,
 *   offline bundled world boundaries, and static viewer snapshot JSON/GeoJSON).
 * - NEVER intercepts or caches cross-origin third-party requests (map tiles,
 *   satellite imagery, weather, news RSS, geocoding, or live OSINT feeds).
 * - NEVER caches dynamic Studio backend endpoints under `/api/`.
 */

const CACHE_NAME = "orbis-shell-v1";

const PRECACHE_SAME_ORIGIN_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./apple-touch-icon.png",
  "./favicon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_SAME_ORIGIN_URLS.map((url) => cache.add(url)),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((staleKey) => caches.delete(staleKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheableSameOriginAsset(pathname) {
  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/@") ||
    pathname.startsWith("/src/") ||
    pathname.startsWith("/node_modules/")
  ) {
    return false;
  }
  return (
    pathname.endsWith(".html") ||
    pathname.endsWith(".js") ||
    pathname.endsWith(".css") ||
    pathname.endsWith(".wasm") ||
    pathname.endsWith(".png") ||
    pathname.endsWith(".svg") ||
    pathname.endsWith(".webmanifest") ||
    pathname.endsWith(".geojson") ||
    pathname.endsWith(".json") ||
    pathname.endsWith("/")
  );
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") {
    return;
  }

  let requestUrl;
  try {
    requestUrl = new URL(event.request.url);
  } catch {
    return;
  }

  // Strict same-origin boundary: pass all third-party network traffic straight through.
  if (requestUrl.origin !== self.location.origin) {
    return;
  }

  // Never cache local Studio REST/proxy endpoints.
  if (requestUrl.pathname.startsWith("/api/")) {
    return;
  }

  if (!isCacheableSameOriginAsset(requestUrl.pathname)) {
    return;
  }

  const isNavigationOrSnapshot =
    event.request.mode === "navigate" ||
    requestUrl.pathname.includes("/snapshot/");

  if (isNavigationOrSnapshot) {
    // Network-first so fresh deployments and updated viewer snapshots appear immediately.
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse.ok && networkResponse.type === "basic") {
            const responseCopy = networkResponse.clone();
            void caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(event.request, responseCopy));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match(event.request);
          if (cached) {
            return cached;
          }
          if (event.request.mode === "navigate") {
            const shellFallback = await caches.match("./index.html");
            if (shellFallback) {
              return shellFallback;
            }
          }
          throw new Error("Offline and no cached same-origin shell resource available.");
        }),
    );
    return;
  }

  // Stale-while-revalidate for static same-origin shell assets.
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const networkFetch = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse.ok && networkResponse.type === "basic") {
            const responseCopy = networkResponse.clone();
            void caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(event.request, responseCopy));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse ?? networkFetch;
    }),
  );
});
