// Whether this phone could REOPEN the scanner with no connection.
//
// "Offline ready" is a promise to door staff that the phone can go offline and
// keep working, including after iOS or Android reloads or relaunches the app.
// That needs a saved copy of the /scanner page AND every script and stylesheet
// it references. A service worker merely being in control is not enough: on a
// first install the page that registered the worker never passed through it, so
// nothing was saved (found on a real iPhone, 17 September 2026: the badge showed
// "Offline ready", iOS reloaded the app offline, and it could not open).
//
// The service worker (public/scanner-sw.js) owns the cache. These constants and
// the asset pattern must match it; tests/unit/events-scanner-offline-shell.test.ts
// checks that they do.

export const SHELL_CACHE = "accqui-scanner-shell-v3";
export const SHELL_PAGE = "/scanner";
export const SHELL_ASSET_PATTERN = /\/_next\/static\/[^"'\s)<>\\]+/g;

/** Every /_next/static asset a saved page references (same rule as the service worker). */
export function referencedAssets(html: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(SHELL_ASSET_PATTERN)) found.add(match[0].replace(/&amp;/g, "&"));
  return [...found];
}

/** True only if the saved page and every asset it references are in the cache. Works offline. */
export async function offlineShellComplete(): Promise<boolean> {
  if (!("caches" in globalThis)) return false;
  if (!(await caches.has(SHELL_CACHE))) return false;
  const cache = await caches.open(SHELL_CACHE);
  const page = await cache.match(SHELL_PAGE);
  if (!page) return false;
  const present = await Promise.all(referencedAssets(await page.text()).map(async (path) => !!(await cache.match(path))));
  return present.every(Boolean);
}

/** Ask the controlling service worker to save a complete page copy now. Resolves false on any doubt. */
export async function requestOfflineShell(timeoutMs = 30_000): Promise<boolean> {
  const controller = typeof navigator !== "undefined" ? navigator.serviceWorker?.controller : null;
  if (!controller) return false;
  const channel = new MessageChannel();
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => { channel.port1.close(); resolve(false); }, timeoutMs);
    channel.port1.onmessage = (event: MessageEvent<{ ok?: boolean }>) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data?.ok === true);
    };
    controller.postMessage({ type: "cache-scanner-page" }, [channel.port2]);
  });
}
