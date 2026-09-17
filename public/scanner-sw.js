// Scanner service worker. Scope: /scanner only (registered by the scanner page).
//
// Purpose: let /scanner RELOAD with no connection, so a door phone that loses
// signal can still be refreshed. It caches the scanner page and the static
// assets that page loads. It NEVER caches /api/ (device credentials, packs,
// admissions): those are stored deliberately in IndexedDB by the app, and a
// cached API answer would be stale state presented as current.
const CACHE = "accqui-scanner-shell-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  const isScannerPage = request.mode === "navigate" && url.pathname.startsWith("/scanner");
  // Static build assets. In development these are the dev server's compiled
  // chunks; the hot-reload channel is a websocket and never passes through here.
  const isAsset = url.pathname.startsWith("/_next/") && !url.pathname.includes("webpack-hmr");
  if (!isScannerPage && !isAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      // Network first: an online phone always gets the current app.
      const response = await fetch(request);
      if (response.ok) await cache.put(isScannerPage ? "/scanner" : request, response.clone());
      return response;
    } catch {
      const cached = await cache.match(isScannerPage ? "/scanner" : request);
      if (cached) return cached;
      throw new Error("offline and not cached");
    }
  })());
});
