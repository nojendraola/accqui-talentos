// RELEASE BLOCKER regression: "Offline ready" on a FIRST INSTALL must mean the
// scanner can be reopened with no connection.
//
// ── WHAT HAPPENED ON A REAL iPHONE (17 September 2026) ─────────────────────
// The Home Screen app was opened once. That load registered the service worker,
// so it did not pass through it and no page copy was saved. Pairing, pack
// download and a scan all happened inside that same page, without another
// navigation. The phone showed "Offline ready". Offline, iOS reloaded the app
// and it could not open ("offline and not cached"). Every other spec reloads
// the phone online before going offline, which always saves a copy, so none
// of them could see this.
//
// ── THE CONTRACT ────────────────────────────────────────────────────────────
// Exactly ONE /scanner document load online. Once the phone says Offline ready,
// a NEW TAB opened offline must start the paired scanner from the saved copy.
// A phone may take a moment to save that copy; it may not claim readiness first.
//
// Also covered: after a controlled handover the phone must not keep showing an
// earlier green ADMIT under the pairing screen (seen on the same iPhone).
//
// Run with the same connected configuration as events-scanner-offline.spec.ts.

import { expect, test, type Page } from "@playwright/test";
import {
  SCANNER_E2E_ON, SERVICE, STAFF_TOKEN, WINDOW_SECONDS, activateAndPrepare, assertTrulyOffline, closeSales,
  dismissCookies, goBackOnline, goTrulyOffline, grantDurableStorage, scanText, seedEvent, submitPairingCode,
} from "./support/events-scanner";

test.skip(!SERVICE || !STAFF_TOKEN || !SCANNER_E2E_ON, "set EVENTS_API_BASE_URL, EVENTS_DEV_STAFF_TOKEN and EVENTS_E2E_SCANNER=true");

function countScannerDocuments(page: Page) {
  let count = 0;
  page.on("request", (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame() && new URL(r.url()).pathname === "/scanner") count += 1;
  });
  return () => count;
}

test("RELEASE BLOCKER: on a first install, Offline ready is shown only once the scanner can reopen offline; no stale ADMIT after handover", async ({ browser, request }) => {
  test.setTimeout(240_000 + WINDOW_SECONDS * 1000);
  const baseURL = test.info().project.use.baseURL;
  const { event, tickets, overview } = await seedEvent();

  const staffContext = await browser.newContext({ baseURL });
  const staff = await staffContext.newPage();
  await closeSales(staff, event.id);
  const label = `E2E first install ${Math.random().toString(36).slice(2, 7)}`;
  await staff.getByLabel("Name for the phone").fill(label);
  await staff.getByRole("button", { name: "Pair a new phone" }).click();
  const code = (await staff.getByTestId("pairing-code").textContent({ timeout: 15_000 }))!.trim();

  // Compile the dev server's scanner API before opening the fresh phone. Its
  // first compilation triggers HMR and reloads an already-open scanner page,
  // invalidating the one-load precondition. This separate HTTP context installs
  // no worker or phone storage; the phone still has exactly one online load.
  const unpaired = await request.get("/api/events-scanner/device", { timeout: 30_000 });
  expect(unpaired.status(), "an unpaired request must not gain scanner authority").toBe(401);

  const phoneContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const phone = await phoneContext.newPage();
  const scannerDocuments = countScannerDocuments(phone);
  // Durable storage is granted for the origin before the scanner is ever opened
  // (an installed app has it from the start); this page is outside the worker's scope.
  await phone.goto("/favicon.ico");
  await grantDurableStorage(browser, phone);

  // The ONE online load. From here on the phone never navigates while online.
  await phone.goto("/scanner");
  await dismissCookies(phone);
  await expect.poll(() => phone.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true);
  await submitPairingCode(phone, code);

  await activateAndPrepare(staff, event.id, label);
  await phone.getByRole("button", { name: "Download pack" }).click();
  await expect(phone.getByTestId("pack-status")).toContainText("acknowledged to the server");
  await expect(phone.getByTestId("offline-ready")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
  expect(scannerDocuments(), "the phone must have loaded /scanner exactly once before going offline").toBe(1);

  // Offline, as a relaunched app: a new tab, no connection.
  await goTrulyOffline(phoneContext);
  await phone.close();
  const reopened = await phoneContext.newPage();
  const navigation = await reopened.goto("/scanner").then(() => null, (error: Error) => error.message);
  expect(navigation, "Offline ready was shown, so the scanner must open offline").toBeNull();
  await expect(reopened.getByTestId("connectivity")).toContainText("Offline", { timeout: 30_000 });
  await assertTrulyOffline(reopened);
  await expect(reopened.getByTestId("pack-status")).toBeVisible();
  await expect(reopened.getByTestId("offline-ready")).toHaveAttribute("data-ready", "true");
  await expect(reopened.getByTestId("pairing-input")).toHaveCount(0);
  const delivery = await reopened.evaluate(() =>
    (performance.getEntriesByType("navigation")[0] as unknown as { deliveryType?: string } | undefined)?.deliveryType ?? null);
  test.info().annotations.push({ type: "offline document delivery", description: String(delivery) });

  await scanText(reopened, tickets[0].credential);
  await expect(reopened.getByTestId("scan-result")).toHaveAttribute("data-decision", "ADMIT");
  await expect(reopened.getByTestId("unsynced-count")).toHaveText("1");

  // Back online: synchronise, then a controlled handover leaves no green result behind.
  await goBackOnline(phoneContext);
  await reopened.getByRole("button", { name: "Synchronise now" }).click();
  await expect(reopened.getByTestId("unsynced-count")).toHaveText("0", { timeout: 30_000 });
  await expect.poll(async () => (await overview()).admissionsReceived, { timeout: 30_000 }).toBe(1);
  reopened.once("dialog", (dialog) => void dialog.accept());
  await reopened.getByRole("button", { name: "Start handover" }).click();
  await expect(reopened.getByText(/Handover complete/)).toBeVisible({ timeout: 30_000 });
  await expect(reopened.getByTestId("pairing-input")).toBeVisible();
  await expect(reopened.locator("[data-testid=scan-result][data-decision=ADMIT]")).toHaveCount(0);

  await Promise.all([staffContext.close(), phoneContext.close()]);
});

// The flake behind "Expected REGISTERED ... element(s) not found" on the first
// scanner test of every CI run (21 September 2026): pairing is one request, and
// on a fresh dev server that request compiles its route first. The pairing step
// must wait for the server's answer, not for a guessed time. Six seconds is
// longer than the 5-second assertion default the old step relied on.
test("pairing waits for the server's answer when it is slower than the assertion default", async ({ browser }) => {
  const baseURL = test.info().project.use.baseURL;
  const { event } = await seedEvent();
  const staffContext = await browser.newContext({ baseURL });
  const staff = await staffContext.newPage();
  await closeSales(staff, event.id);
  await staff.getByLabel("Name for the phone").fill(`E2E slow pairing ${Math.random().toString(36).slice(2, 7)}`);
  await staff.getByRole("button", { name: "Pair a new phone" }).click();
  const code = (await staff.getByTestId("pairing-code").textContent({ timeout: 15_000 }))!.trim();

  const phoneContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const phone = await phoneContext.newPage();
  await phone.goto("/scanner");
  await dismissCookies(phone);
  let delayed = 0;
  await phoneContext.route("**/api/events-scanner/device", async (route) => {
    delayed += 1;
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    await route.continue();
  });
  await submitPairingCode(phone, code);
  expect(delayed, "the pairing request must have been the slow one").toBeGreaterThanOrEqual(1);

  await Promise.all([staffContext.close(), phoneContext.close()]);
});
