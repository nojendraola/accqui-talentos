// Shared steps for the connected offline-scanner end-to-end specs.
//
// The same steps as events-scanner-offline.spec.ts (which keeps its own copies
// unchanged); used by the release-blocker regression spec so that spec runs on
// its own, in its own file, and cannot be skipped by a failure elsewhere.

import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

export const SERVICE = process.env.EVENTS_API_BASE_URL?.trim();
export const STAFF_TOKEN = process.env.EVENTS_DEV_STAFF_TOKEN?.trim();
export const SCANNER_E2E_ON = process.env.EVENTS_E2E_SCANNER === "true";
export const STAFF_REF = process.env.EVENTS_DEV_EVENT_STAFF_REF?.trim() || "dev:event-manager";
export const WINDOW_SECONDS = Number(process.env.SCANNER_E2E_CHECKOUT_WINDOW_SECONDS ?? "5");
export const SCANNER_DB = "accqui-scanner";
export const SCANNER_MARKER = "accqui-scanner-marker";

const MEMBER = `dev:scanner-e2e-${Date.now()}`;
const asStaff = () => ({ authorization: `Bearer ${STAFF_TOKEN}` });
const asEventStaff = () => ({ "x-accqui-dev-staff-ref": STAFF_REF });

export async function service<T = Record<string, unknown>>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`${SERVICE}${path}`, {
    method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${JSON.stringify(json)}`);
  return json as T;
}

export async function dismissCookies(page: Page) {
  const essential = page.getByRole("button", { name: "Essential only" });
  if (await essential.isVisible().catch(() => false)) await essential.click();
}

/** An event with event staff grants and two issued DEVELOPMENT test tickets (simulated payment). */
export async function seedEvent() {
  const member = `${MEMBER}-${Math.random().toString(36).slice(2, 8)}`;
  const asMember = { "x-accqui-member-ref": member };
  const start = new Date(Date.now() + 24 * 3600 * 1000);
  const event = await service<{ id: string }>("POST", "/v1/staff/events", {
    title: `Offline Scanner Blocker E2E ${Date.now()}`, description: "Scanner end-to-end test.", venueName: "Test Hall",
    venueAddress: "1 Test Street", venueCity: "Leeds", startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 4 * 3600 * 1000).toISOString(), timezone: "Europe/London", entryConditions: [],
    regularPence: 1200, minimumPence: 1000, allocation: 10 }, asStaff());
  await service("POST", `/v1/staff/events/${event.id}/transitions`, { to: "PUBLISHED" }, asStaff());
  for (const role of ["EVENT_MANAGER", "SCANNER_OPERATOR"]) {
    await service("POST", `/v1/staff/events/${event.id}/staff-grants`, { staffRef: STAFF_REF, role }, asStaff());
  }
  const published = await service<{ pricingVersion: number }>("GET", `/v1/events/${event.id}`);
  const order = await service<{ id: string }>("POST", "/v1/orders", { eventId: event.id, quantity: 2, requestedPoints: 0,
    pricingVersion: published.pricingVersion }, { ...asMember, "idempotency-key": `e2e-${Date.now()}-${member}` });
  await service("POST", `/v1/orders/${order.id}/payment`, undefined, asMember);
  await service("POST", `/v1/orders/${order.id}/payment/simulate`, { outcome: "succeeded" }, asMember);
  let tickets: { id: string; credential: string; reference: string }[] = [];
  await expect.poll(async () => {
    tickets = (await service<{ tickets?: typeof tickets }>("GET", `/v1/orders/${order.id}/tickets`, undefined, asMember)).tickets ?? [];
    return tickets.length;
  }, { timeout: 30_000 }).toBe(2);
  const overview = () => service<{ admissionsReceived: number; packs: { scannerAcknowledged: boolean }[];
    devices: { label: string; status: string; authorityEpoch: number | null }[] }>(
    "GET", `/v1/event-staff/events/${event.id}/scanning`, undefined, asEventStaff());
  return { event, tickets, overview };
}

/** Staff: close sales. */
export async function closeSales(staff: Page, eventId: string) {
  const response = await staff.goto(`/staff/events/${eventId}`);
  // A 404 here means the web server under test does not have scanner staff
  // sign-in configured: in CI, a server left over from a step with a different
  // environment. Say so, instead of timing out looking for a button.
  expect(response?.status(), "the staff scanning page must exist on the server under test "
    + "(a 404 means EVENTS_EVENT_STAFF_AUTH is not configured there: a stale web server from another step?)").not.toBe(404);
  await dismissCookies(staff);
  await staff.getByRole("button", { name: "Close sales" }).click();
  await expect(staff.getByText(/^Sales closed: /)).toBeVisible();
}

/** Let this page's browser context keep persistent storage, as an installed app would. */
export async function grantDurableStorage(browser: Browser, page: Page) {
  const session = await page.context().newCDPSession(page);
  const { targetInfo } = await session.send("Target.getTargetInfo") as { targetInfo: { browserContextId: string } };
  const browserSession = await browser.newBrowserCDPSession();
  await browserSession.send("Browser.grantPermissions", {
    permissions: ["durableStorage"], origin: new URL(page.url()).origin, browserContextId: targetInfo.browserContextId });
}

/** Staff pairs a new phone (one-time code); the phone pastes it. Returns the label. */
export async function pairPhone(staff: Page, phone: Page, eventId: string, browser: Browser) {
  const label = `E2E phone ${Math.random().toString(36).slice(2, 7)}`;
  await staff.goto(`/staff/events/${eventId}`);
  await dismissCookies(staff);
  await staff.getByLabel("Name for the phone").fill(label);
  await staff.getByRole("button", { name: "Pair a new phone" }).click();
  const code = (await staff.getByTestId("pairing-code").textContent({ timeout: 15_000 }))!.trim();
  expect(code).toMatch(/^ACQS1\./);
  await phone.goto("/scanner");
  await grantDurableStorage(browser, phone);
  await phone.reload();
  await submitPairingCode(phone, code);
  return label;
}

/**
 * Phone: paste a pairing code, press Pair, and wait for the SERVER's answer
 * before looking for the result.
 *
 * Pairing is one request, GET /api/events-scanner/device, and the result is
 * drawn only when it returns. The old steps looked for "REGISTERED" with the
 * 5-second assertion default, so they assumed that request would answer within
 * 5 seconds. On a fresh CI dev server it is the first request to that route,
 * which the dev server compiles on demand, so it can take longer. The first
 * scanner test in the step then failed with "element(s) not found" and passed
 * on retry, when the route was already compiled (21 September 2026; reproduced
 * locally by delaying that one request by 6 s). Waiting for the response rather
 * than for a guessed time also turns a server refusal into a failure that says
 * so, instead of a missing element.
 */
export async function submitPairingCode(phone: Page, code: string) {
  await phone.getByTestId("pairing-input").fill(code);
  const answered = phone.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/events-scanner/device" && response.request().method() === "GET");
  await phone.getByRole("button", { name: "Pair", exact: true }).click();
  const response = await answered;
  expect(response.status(), `the server refused the pairing code: ${await response.text().catch(() => "")}`).toBe(200);
  await expect(phone.getByTestId("server-device-status")).toHaveText("REGISTERED");
}

/** Staff: activate a device and prepare the final pack once the deadline passes. */
export async function activateAndPrepare(staff: Page, eventId: string, label: string) {
  await staff.goto(`/staff/events/${eventId}`);
  await staff.getByTestId(`device-${label}`).getByRole("button", { name: "Activate" }).click();
  await expect(staff.getByTestId(`device-${label}`)).toContainText(/ACTIVE \(authority \d+\)/);
  const prepare = staff.getByRole("button", { name: "Prepare pack for the active device" });
  const answer = staff.getByText(/recorded on the server with 2 ticket|The pack cannot be prepared yet/).first();
  await expect.poll(async () => {
    await staff.reload();
    await prepare.click();
    await answer.waitFor();
    return /recorded on the server/.test(await answer.innerText());
  }, { timeout: (WINDOW_SECONDS + 60) * 1000, intervals: [2_000] }).toBe(true);
}

/** Phone: once controlled by the service worker, install and acknowledge the pack. */
export async function installPack(phone: Page) {
  await expect.poll(async () => {
    await phone.reload();
    return phone.evaluate(() => !!navigator.serviceWorker.controller);
  }, { timeout: 30_000, intervals: [1_000] }).toBe(true);
  await phone.getByRole("button", { name: "Download pack" }).click();
  await expect(phone.getByTestId("pack-status")).toContainText("acknowledged to the server");
  await expect(phone.getByTestId("offline-ready")).toHaveAttribute("data-ready", "true");
}

/** Delete the scanner database, as a browser clear or eviction would; localStorage is left alone. */
export async function deleteScannerDatabase(page: Page): Promise<"deleted" | "error" | "blocked" | "still pending"> {
  return page.evaluate((name) => new Promise<"deleted" | "error" | "blocked" | "still pending">((resolve) => {
    let blocked = false;
    const d = indexedDB.deleteDatabase(name);
    d.onsuccess = () => resolve("deleted");
    d.onerror = () => resolve("error");
    d.onblocked = () => { blocked = true; };
    setTimeout(() => resolve(blocked ? "blocked" : "still pending"), 10_000);
  }), SCANNER_DB);
}

export async function scanText(page: Page, credential: string) {
  await page.getByTestId("scanner-input").fill(credential);
  await page.getByRole("button", { name: "Check code" }).click();
}

/**
 * Offline for the SERVICE WORKER too, not just the page.
 *
 * `setOffline` alone was measured to leak: offline, a restarted scanner service
 * worker still fetched from the server (a missing file came back 404, not a
 * network error). A test of offline scanning then passed against code that
 * failed on a real iPhone (21 September 2026). The context route also
 * intercepts service-worker traffic in Chromium, so both are applied.
 */
export async function goTrulyOffline(context: BrowserContext, page?: Page) {
  await context.setOffline(true);
  await context.route("**/*", (route) => route.abort("internetdisconnected"));
  if (page) await expect(page.getByTestId("connectivity")).toContainText("Offline");
}

export async function goBackOnline(context: BrowserContext) {
  await context.unroute("**/*");
  await context.setOffline(false);
}

/** Fails the test unless a never-cached asset request really cannot reach the server. */
export async function assertTrulyOffline(page: Page) {
  const answer = await page.evaluate(async () => {
    try { return `HTTP ${(await fetch(`/_next/static/chunks/offline-probe-${Math.random().toString(36).slice(2)}.js`)).status}`; }
    catch { return "network error"; }
  });
  expect(answer, "the test harness must be offline for the service worker as well as the page").toBe("network error");
}
