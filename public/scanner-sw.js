// Scanner service worker. Scope: /scanner only (registered by the scanner page).
//
// Purpose: let /scanner RELOAD with no connection, so a door phone that loses
// signal can still be refreshed. It caches the scanner page and the static
// assets that page loads. It NEVER caches /api/ (device credentials, packs,
// admissions): those are stored deliberately in IndexedDB by the app, and a
// cached API answer would be stale state presented as current.
//
// A page copy is only useful offline together with EVERY script and stylesheet
// it references. After a site update (or a development rebuild) a fresh page
// can reference files this phone has never fetched; caching that page alone
// would make the next offline reload show a page whose code cannot load. So a
// new page copy replaces the previous one only after all of its referenced
// /_next/static/ assets are cached; otherwise the previous working copy stays.
const CACHE = "accqui-scanner-shell-v2";
const PAGE_KEY = "/scanner";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

function referencedAssets(html) {
  const found = new Set();
  for (const match of html.matchAll(/\/_next\/static\/[^"'\s)<>\\]+/g)) found.add(match[0].replace(/&amp;/g, "&"));
  return [...found];
}

async function cachePageWithAssets(cache, response) {
  const html = await response.clone().text();
  const results = await Promise.all(referencedAssets(html).map(async (path) => {
    if (await cache.match(path)) return true;
    try {
      const asset = await fetch(path);
      if (!asset.ok) return false;
      await cache.put(path, asset);
      return true;
    } catch {
      return false;
    }
  }));
  if (results.every(Boolean)) await cache.put(PAGE_KEY, response);
}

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
      if (response.ok) {
        if (isScannerPage) await cachePageWithAssets(cache, response.clone()).catch(() => {});
        else await cache.put(request, response.clone());
      }
      return response;
    } catch {
      const cached = await cache.match(isScannerPage ? PAGE_KEY : request);
      if (cached) return cached;
      throw new Error("offline and not cached");
    }
  })());
});
