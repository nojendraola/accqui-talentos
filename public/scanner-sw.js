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
//
// The page that first registers this worker never passes through it, so on a
// first install nothing is saved until the next navigation. The app therefore
// asks for a copy explicitly ("cache-scanner-page") and shows "Offline ready"
// only once src/lib/events/scanner/offline-shell.ts finds a complete copy.
// CACHE, PAGE_KEY and the asset pattern must match that file (checked by
// tests/unit/events-scanner-offline-shell.test.ts).
// v3 (21 September 2026): the camera QR decoder became part of the page. The new
// version makes `activate` discard every older copy, including decoder chunks
// cached by opening the camera online under the old on-demand loading, so an
// updated phone proves its offline copy from scratch.
const CACHE = "accqui-scanner-shell-v3";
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

/** Saves the page only if every referenced asset is cached. Returns whether it was saved. */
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
  if (!results.every(Boolean)) return false;
  await cache.put(PAGE_KEY, response);
  return true;
}

self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache-scanner-page") return;
  const port = event.ports?.[0];
  event.waitUntil((async () => {
    let ok = false;
    try {
      const cache = await caches.open(CACHE);
      const response = await fetch(PAGE_KEY, { cache: "no-store", credentials: "same-origin" });
      if (response.ok && (response.headers.get("content-type") ?? "").includes("text/html")) {
        ok = await cachePageWithAssets(cache, response);
      }
    } catch {
      ok = false;
    }
    port?.postMessage({ ok });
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
