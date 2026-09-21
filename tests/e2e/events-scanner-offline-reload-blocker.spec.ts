// RELEASE BLOCKER regression: OFFLINE reload after the scanner database is deleted.
//
// ── THE CASE ────────────────────────────────────────────────────────────────
// A paired phone with durable storage and a verified pack admits a ticket while
// offline (the admission is NOT synchronised). Its IndexedDB database is then
// deleted (the localStorage marker survives, as after a partial browser clear or
// eviction). Still OFFLINE, the scanner page is loaded again.
//
// REQUIRED: the page fails closed. The storage-lost panel is shown; there is no
// "Offline ready", no scanning input, no ADMIT, no pairing form (no silent clean
// scanner). A page that never starts (stuck on "Checking scanner storage…", or
// reloading itself forever) FAILS these tests: it never shows the storage-lost panel.
//
// This is the case PR #50 CI could not pass. The online-reload variant in
// events-scanner-offline.spec.ts is separate coverage, not a substitute.
//
// ── WHY THREE WAYS OF LOADING THE PAGE ──────────────────────────────────────
// Under `next dev`, React's debug channel (Next 16 `experimental.reactDebugChannel`,
// on by default) makes hydration wait for data that arrives over the dev server's
// WebSocket, or, for a document served from a cache, for a sessionStorage copy
// keyed by that document's request id. Offline there is no WebSocket, so whether
// the page starts depends on HOW the document arrived:
//   1. same tab, reload: whatever the service worker does in this browser
//      (in CI's Chromium the service worker's network fetch was not taken offline,
//      a fresh document arrived and the page never started);
//   2. new tab (a phone relaunching the app): the cached copy has no sessionStorage
//      entry, and the page reloads itself forever;
//   3. same tab, reload, with the CI condition forced: the page is offline but the
//      service worker's own fetch is not emulated offline, so a fresh document
//      arrives (the test asserts that this really happened).
// Each is its own test so none can be skipped by another failing.
//
// ── HOW TO RUN ──────────────────────────────────────────────────────────────
// Same connected configuration as events-scanner-offline.spec.ts, then:
//   EVENTS_API_BASE_URL=… EVENTS_DEV_STAFF_TOKEN=… EVENTS_E2E_SCANNER=true \
//   npx playwright test events-scanner-offline-reload-blocker
// On failure each test attaches "offline-reload-diagnostics" (page state, service
// worker cache listing, requests, navigations, console and page errors).

import { expect, test, type Browser, type BrowserContext, type Page, type Request } from "@playwright/test";
import {
  SCANNER_DB, SCANNER_E2E_ON, SCANNER_MARKER, SERVICE, STAFF_TOKEN, WINDOW_SECONDS,
  activateAndPrepare, assertTrulyOffline, closeSales, deleteScannerDatabase, goTrulyOffline, installPack, pairPhone,
  scanText, seedEvent,
} from "./support/events-scanner";

test.skip(!SERVICE || !STAFF_TOKEN || !SCANNER_E2E_ON, "set EVENTS_API_BASE_URL, EVENTS_DEV_STAFF_TOKEN and EVENTS_E2E_SCANNER=true");

type Overview = Awaited<ReturnType<typeof seedEvent>>["overview"];

/** Paired, durable, verified pack, one OFFLINE unsynchronised admission, database deleted. Context left offline. */
// `serviceWorkerNetwork: "open"` is ONLY for the test that deliberately reproduces
// CI's leaky service-worker network (a fresh document while offline). Every other
// case is truly offline, and the harness proves it.
async function phoneWithUnsyncedAdmissionAndDeletedDatabase(
  browser: Browser, { serviceWorkerNetwork = "blocked" }: { serviceWorkerNetwork?: "blocked" | "open" } = {},
) {
  // A browser launched inside a test does not receive the project's baseURL; pass it explicitly.
  const baseURL = test.info().project.use.baseURL;
  const { event, tickets, overview } = await seedEvent();
  const staffContext = await browser.newContext({ baseURL });
  const staff = await staffContext.newPage();
  await closeSales(staff, event.id);

  const phoneContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const phone = await phoneContext.newPage();
  const label = await pairPhone(staff, phone, event.id, browser);
  await activateAndPrepare(staff, event.id, label);
  await installPack(phone);
  // One more ONLINE load, so the service worker holds a complete page copy (as in the first spec).
  await phone.reload();
  await expect(phone.getByTestId("offline-ready")).toHaveAttribute("data-ready", "true");

  if (serviceWorkerNetwork === "blocked") {
    await goTrulyOffline(phoneContext, phone);
    await assertTrulyOffline(phone);
  } else {
    await phoneContext.setOffline(true);
    await expect(phone.getByTestId("connectivity")).toContainText("Offline");
  }
  await scanText(phone, tickets[0].credential);
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-decision", "ADMIT");
  await expect(phone.getByTestId("unsynced-count")).toHaveText("1");
  expect((await overview()).admissionsReceived).toBe(0);

  const deletion = await deleteScannerDatabase(phone);
  test.info().annotations.push({ type: "database deletion", description: deletion });
  expect(await phone.evaluate((key) => localStorage.getItem(key) !== null, SCANNER_MARKER)).toBe(true);
  expect(await phone.evaluate(() => navigator.onLine)).toBe(false);

  return { staffContext, phoneContext, phone, overview };
}

/** Record what happens on a page from now on, for the failure attachment. */
function watch(page: Page, context: BrowserContext) {
  const log: string[] = [];
  let navigations = 0;
  const describe = (r: Request, outcome: string) =>
    `${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, "")} [${r.resourceType()}] ${outcome}`;
  page.on("requestfinished", (r) => void r.response().then((res) =>
    log.push(describe(r, `${res?.status()}${res?.fromServiceWorker() ? " (service worker)" : ""}`))).catch(() => {}));
  page.on("requestfailed", (r) => log.push(describe(r, `FAILED ${r.failure()?.errorText}`)));
  page.on("console", (m) => log.push(`console.${m.type()}: ${m.text().slice(0, 300)}`));
  page.on("pageerror", (e) => log.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) navigations += 1; });
  context.on("serviceworker", (w) => log.push(`serviceworker started: ${w.url()}`));
  return { log: () => log.slice(0, 400), navigations: () => navigations };
}

async function pageState(page: Page) {
  return page.evaluate(async ({ db, marker }) => {
    const starting = document.querySelector("[data-testid=scanner-starting]");
    const hydrated = (el: Element | null) => !!el && Object.keys(el).some((k) => k.startsWith("__reactFiber$"));
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const cacheListing: Record<string, string[]> = {};
    for (const key of await caches.keys()) {
      cacheListing[key] = (await (await caches.open(key)).keys()).map((r) => new URL(r.url).pathname);
    }
    return {
      url: location.href,
      navigatorOnLine: navigator.onLine,
      swController: navigator.serviceWorker.controller?.scriptURL ?? null,
      document: { requestId: (self as unknown as { __next_r?: string }).__next_r ?? null, transferSize: nav?.transferSize,
        deliveryType: (nav as unknown as { deliveryType?: string } | undefined)?.deliveryType, type: nav?.type },
      sessionStorageKeys: Object.keys(sessionStorage),
      startingPhase: starting?.getAttribute("data-phase") ?? null,
      reactHydratedStartingNode: hydrated(starting),
      reactHydratedMain: hydrated(document.querySelector("main")),
      bodyText: document.body.innerText.slice(0, 300),
      databases: (await indexedDB.databases?.())?.map((d) => d.name) ?? "unsupported",
      scannerDbListed: ((await indexedDB.databases?.()) ?? []).some((d) => d.name === db),
      markerPresent: localStorage.getItem(marker) !== null,
      caches: cacheListing,
    };
  }, { db: SCANNER_DB, marker: SCANNER_MARKER }).catch((error) => ({ evaluateFailed: String(error) }));
}

async function documentOf(page: Page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return { requestId: (self as unknown as { __next_r?: string }).__next_r ?? null,
      deliveryType: (nav as unknown as { deliveryType?: string } | undefined)?.deliveryType ?? null };
  });
}

/** The fail-closed contract. The first expectation fails for a page that never starts. */
async function expectFailedClosed(page: Page, overview: Overview, watcher: ReturnType<typeof watch>) {
  try {
    // The app's watchdog ends startup within 15 s; allow margin, but a page that never starts must fail.
    await expect(page.getByTestId("storage-lost")).toBeVisible({ timeout: 30_000 });
  } catch (error) {
    const diagnostics = { state: await pageState(page), navigationsSinceLoad: watcher.navigations(), log: watcher.log() };
    await test.info().attach("offline-reload-diagnostics", { body: JSON.stringify(diagnostics, null, 2), contentType: "application/json" });
    throw error;
  }
  await expect(page.getByTestId("connectivity")).toContainText("Offline");
  await expect(page.getByTestId("offline-ready")).toHaveAttribute("data-ready", "false");
  await expect(page.getByTestId("scanner-input")).toHaveCount(0);
  await expect(page.getByTestId("manual-reference")).toHaveCount(0);
  await expect(page.getByTestId("pair")).toHaveCount(0);
  await expect(page.getByTestId("pairing-input")).toHaveCount(0);
  await expect(page.locator("[data-testid=scan-result][data-decision=ADMIT]")).toHaveCount(0);
  await expect(page.getByTestId("scanner-starting")).toHaveCount(0);
  // No confident count on a phone that lost an unsent admission (it read "Not yet sent: 0" on an iPhone).
  await expect(page.getByTestId("scan-counts")).toHaveAttribute("data-known", "false");
  await expect(page.getByTestId("unsynced-count")).toHaveText("unknown");
  const stalled = await page.getByTestId("storage-lost").getAttribute("data-stalled-phase");
  if (stalled) test.info().annotations.push({ type: "storage stalled", description: `startup stalled at: ${stalled}` });
  // Nothing claims the unsynchronised admission was recovered.
  expect((await overview()).admissionsReceived).toBe(0);
}

test.describe("RELEASE BLOCKER: scanner offline reload after database deletion", () => {
  test("RELEASE BLOCKER: offline reload (same tab) after scanner database deletion with an unsynced admission fails closed", async ({ browser }) => {
    test.setTimeout(180_000 + WINDOW_SECONDS * 1000);
    const { staffContext, phoneContext, phone, overview } = await phoneWithUnsyncedAdmissionAndDeletedDatabase(browser);
    const watcher = watch(phone, phoneContext);
    await phone.reload();
    test.info().annotations.push({ type: "reloaded document", description: JSON.stringify(await documentOf(phone).catch(String)) });
    await expectFailedClosed(phone, overview, watcher);
    await Promise.all([staffContext.close(), phoneContext.close()]);
  });

  test("RELEASE BLOCKER: offline reopen in a new tab after scanner database deletion with an unsynced admission fails closed", async ({ browser }) => {
    test.setTimeout(180_000 + WINDOW_SECONDS * 1000);
    const { staffContext, phoneContext, phone, overview } = await phoneWithUnsyncedAdmissionAndDeletedDatabase(browser);
    // A phone relaunching the app: the old tab (and its sessionStorage) is gone.
    await phone.close();
    const reopened = await phoneContext.newPage();
    const watcher = watch(reopened, phoneContext);
    // "commit": a page that reloads itself forever never finishes loading; the fail-closed check reports it.
    await reopened.goto("/scanner", { waitUntil: "commit" });
    await expectFailedClosed(reopened, overview, watcher);
    await Promise.all([staffContext.close(), phoneContext.close()]);
  });

  test("RELEASE BLOCKER: offline reload (same tab) that receives a fresh document, as in CI, fails closed", async ({ browser }) => {
    test.setTimeout(180_000 + WINDOW_SECONDS * 1000);
    // CI's Chromium delivered a FRESH document to an offline page: the service worker's own network
    // fetch was not taken offline. Playwright applies offline emulation to service workers unless
    // PLAYWRIGHT_DISABLE_SERVICE_WORKER_NETWORK is set when the worker target attaches, so a
    // dedicated browser is launched with it set. The precondition is ASSERTED below.
    const previous = process.env.PLAYWRIGHT_DISABLE_SERVICE_WORKER_NETWORK;
    process.env.PLAYWRIGHT_DISABLE_SERVICE_WORKER_NETWORK = "1";
    const ciLike = await browser.browserType().launch({ channel: test.info().project.use.channel,
      headless: test.info().project.use.headless });
    try {
      const { staffContext, phoneContext, phone, overview } = await phoneWithUnsyncedAdmissionAndDeletedDatabase(ciLike, { serviceWorkerNetwork: "open" });
      const before = await documentOf(phone);
      const watcher = watch(phone, phoneContext);
      await phone.reload();
      const after = await documentOf(phone);
      test.info().annotations.push({ type: "documents", description: JSON.stringify({ before, after }) });
      // Precondition: the page is offline but received a fresh document (not the cached copy).
      expect(after.requestId, "the offline reload must receive a fresh document for this case").not.toBe(before.requestId);
      expect(after.deliveryType).not.toBe("cache-storage");
      await expectFailedClosed(phone, overview, watcher);
      await Promise.all([staffContext.close(), phoneContext.close()]);
    } finally {
      if (previous === undefined) delete process.env.PLAYWRIGHT_DISABLE_SERVICE_WORKER_NETWORK;
      else process.env.PLAYWRIGHT_DISABLE_SERVICE_WORKER_NETWORK = previous;
      await ciLike.close();
    }
  });
});
