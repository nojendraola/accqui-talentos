// The offline door scanner, end to end, in a real Chromium browser.
//
// ── WHAT THIS PROVES ────────────────────────────────────────────────────────
//   prepare online → go offline → scan a test ticket → the second scan is
//   refused → reload while offline and it is still refused → reconnect and the
//   admission reaches the server exactly once (a resent record is a duplicate).
// Along the way: sales closure and the checkout deadline gate the final pack;
// the pack is recorded on the server before the phone acknowledges it; the
// "phone" is a separate browser context with its own storage.
//
// ── WHAT IT CANNOT PROVE ────────────────────────────────────────────────────
// Desktop Chromium with network emulation is NOT a phone. Camera decoding,
// storage eviction and service-worker behaviour on real phones need a device
// matrix. Payments are the DEVELOPMENT simulator; tickets use a DEVELOPMENT key;
// timing is DEVELOPMENT configuration (production values are not approved).
//
// ── HOW TO RUN ──────────────────────────────────────────────────────────────
// A service started with EVENTS_DEV_EVENT_STAFF_AUTH, EVENTS_DEV_SCANNER and its
// timing, development payments and issuance, a worker, and a website with
// EVENTS_PREVIEW_ENABLED, EVENTS_API_BASE_URL, EVENTS_DEV_EVENT_STAFF_REF and
// NEXT_PUBLIC_EVENTS_SCANNER_ACCEPT_DEV_KEYS=true. Then:
//
//   EVENTS_API_BASE_URL=… EVENTS_DEV_STAFF_TOKEN=… EVENTS_E2E_SCANNER=true \
//   SCANNER_E2E_CHECKOUT_WINDOW_SECONDS=<as configured> npx playwright test events-scanner-offline
//
// Optional SCANNER_E2E_SCREENSHOTS=<dir> saves a screenshot at each step.

import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { encode } from "uqr";

const SERVICE = process.env.EVENTS_API_BASE_URL?.trim();
const STAFF_TOKEN = process.env.EVENTS_DEV_STAFF_TOKEN?.trim();
const ON = process.env.EVENTS_E2E_SCANNER === "true";
const STAFF_REF = process.env.EVENTS_DEV_EVENT_STAFF_REF?.trim() || "dev:event-manager";
const WINDOW_SECONDS = Number(process.env.SCANNER_E2E_CHECKOUT_WINDOW_SECONDS ?? "5");
const SHOTS = process.env.SCANNER_E2E_SCREENSHOTS?.trim();
const MEMBER = `dev:scanner-e2e-${Date.now()}`;

const CHANNEL = process.env.SCANNER_E2E_CHANNEL?.trim() || undefined;

test.skip(!SERVICE || !STAFF_TOKEN || !ON, "set EVENTS_API_BASE_URL, EVENTS_DEV_STAFF_TOKEN and EVENTS_E2E_SCANNER=true");
test.describe.configure({ mode: "serial" });

async function service<T = Record<string, unknown>>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`${SERVICE}${path}`, {
    method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${JSON.stringify(json)}`);
  return json as T;
}
const asStaff = { authorization: `Bearer ${STAFF_TOKEN}` };
const asEventStaff = { "x-accqui-dev-staff-ref": STAFF_REF };

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function dismissCookies(page: Page) {
  const essential = page.getByRole("button", { name: "Essential only" });
  if (await essential.isVisible().catch(() => false)) await essential.click();
}

/** Read this phone's stored device credential and journal straight from IndexedDB. */
async function phoneStorage(page: Page) {
  return page.evaluate(() => new Promise<{ device: { deviceId: string; deviceSecret: string } | null; journal: Record<string, unknown>[] }>((resolve, reject) => {
    const open = indexedDB.open("accqui-scanner");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(["state", "journal"], "readonly");
      const device = tx.objectStore("state").get("device");
      const journal = tx.objectStore("journal").getAll();
      tx.oncomplete = () => resolve({ device: device.result ?? null, journal: journal.result });
    };
  }));
}

/** An event with event staff grants and two issued DEVELOPMENT test tickets (simulated payment). */
async function seedEvent() {
  const member = `${MEMBER}-${Math.random().toString(36).slice(2, 8)}`;
  const asMember = { "x-accqui-member-ref": member };
  const start = new Date(Date.now() + 24 * 3600 * 1000);
  const event = await service<{ id: string }>("POST", "/v1/staff/events", {
    title: `Offline Scanner E2E ${Date.now()}`, description: "Scanner end-to-end test.", venueName: "Test Hall",
    venueAddress: "1 Test Street", venueCity: "Leeds", startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 4 * 3600 * 1000).toISOString(), timezone: "Europe/London", entryConditions: [],
    regularPence: 1200, minimumPence: 1000, allocation: 10 }, asStaff);
  await service("POST", `/v1/staff/events/${event.id}/transitions`, { to: "PUBLISHED" }, asStaff);
  for (const role of ["EVENT_MANAGER", "SCANNER_OPERATOR"]) {
    await service("POST", `/v1/staff/events/${event.id}/staff-grants`, { staffRef: STAFF_REF, role }, asStaff);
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
    "GET", `/v1/event-staff/events/${event.id}/scanning`, undefined, asEventStaff);
  return { event, tickets, overview };
}

/** Staff: close sales. */
async function closeSales(staff: Page, eventId: string) {
  await staff.goto(`/staff/events/${eventId}`);
  await dismissCookies(staff);
  await staff.getByRole("button", { name: "Close sales" }).click();
  await expect(staff.getByText(/^Sales closed: /)).toBeVisible();
}

/** Let this page's browser context keep persistent storage, as an installed app would. */
async function grantDurableStorage(browser: Browser, page: Page) {
  const session = await page.context().newCDPSession(page);
  const { targetInfo } = await session.send("Target.getTargetInfo") as { targetInfo: { browserContextId: string } };
  const browserSession = await browser.newBrowserCDPSession();
  await browserSession.send("Browser.grantPermissions", {
    permissions: ["durableStorage"], origin: new URL(page.url()).origin, browserContextId: targetInfo.browserContextId });
}

/** Staff pairs a new phone (one-time code); the phone pastes it. Returns the label. */
async function pairPhone(staff: Page, phone: Page, eventId: string, browser: Browser, { durable = true } = {}) {
  const label = `E2E phone ${Math.random().toString(36).slice(2, 7)}`;
  await staff.goto(`/staff/events/${eventId}`);
  await dismissCookies(staff);
  await staff.getByLabel("Name for the phone").fill(label);
  await staff.getByRole("button", { name: "Pair a new phone" }).click();
  const code = (await staff.getByTestId("pairing-code").textContent({ timeout: 15_000 }))!.trim();
  expect(code).toMatch(/^ACQS1\./);
  await phone.goto("/scanner");
  if (durable) await grantDurableStorage(browser, phone);
  await phone.reload();
  await phone.getByTestId("pairing-input").fill(code);
  await phone.getByRole("button", { name: "Pair", exact: true }).click();
  await expect(phone.getByTestId("server-device-status")).toHaveText("REGISTERED");
  return label;
}

/** Staff: activate a device and prepare the final pack once the deadline passes. */
async function activateAndPrepare(staff: Page, eventId: string, label: string) {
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
async function installPack(phone: Page, { expectReady = true } = {}) {
  await expect.poll(async () => {
    await phone.reload();
    return phone.evaluate(() => !!navigator.serviceWorker.controller);
  }, { timeout: 30_000, intervals: [1_000] }).toBe(true);
  await phone.getByRole("button", { name: "Download pack" }).click();
  await expect(phone.getByTestId("pack-status")).toContainText("acknowledged to the server");
  if (expectReady) await expect(phone.getByTestId("offline-ready")).toHaveAttribute("data-ready", "true");
}

/** Remove scanner data from the phone's storage, as a browser clear or eviction would. */
async function damageStorage(page: Page, what: "journal" | "database" | "journal-and-counter" | "everything") {
  await page.evaluate(async (kind) => {
    const req = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    if (kind === "database" || kind === "everything") {
      // Wait for the deletion itself; the app's open connection closes on versionchange.
      await new Promise<void>((res) => {
        const d = indexedDB.deleteDatabase("accqui-scanner");
        d.onsuccess = () => res(); d.onerror = () => res();
        setTimeout(res, 10_000); // still pending: the reload below must then fail closed on its own
      });
      if (kind === "everything") {
        localStorage.clear();
        for (const key of await caches.keys()) await caches.delete(key);
      }
      return;
    }
    const db = await req(indexedDB.open("accqui-scanner"));
    const tx = db.transaction(["state", "journal"], "readwrite");
    tx.objectStore("journal").clear();
    if (kind === "journal-and-counter") tx.objectStore("state").delete("sequence");
    await new Promise<void>((res) => { tx.oncomplete = () => res(); });
    db.close();
  }, what);
}

async function scanText(page: Page, credential: string) {
  await page.getByTestId("scanner-input").fill(credential);
  await page.getByRole("button", { name: "Check code" }).click();
}

/** A Y4M video of the QR code, for Chromium's fake camera. */
function qrVideo(text: string): string {
  const { size, data } = encode(text, { ecc: "M", border: 4 });
  const W = 640; const H = 480; const scale = Math.floor(Math.min(W, H) / size);
  const y = Buffer.alloc(W * H, 255);
  const ox = Math.floor((W - size * scale) / 2); const oy = Math.floor((H - size * scale) / 2);
  for (let r = 0; r < size; r += 1) for (let c = 0; c < size; c += 1) {
    if (!data[r][c]) continue;
    for (let dy = 0; dy < scale; dy += 1) y.fill(0, (oy + r * scale + dy) * W + ox + c * scale, (oy + r * scale + dy) * W + ox + (c + 1) * scale);
  }
  const chroma = Buffer.alloc((W / 2) * (H / 2), 128);
  const frame = Buffer.concat([Buffer.from("FRAME\n"), y, chroma, chroma]);
  const file = join(tmpdir(), `accqui-scanner-qr-${Date.now()}.y4m`);
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F5:1 Ip A1:1 C420jpeg\n`), frame, frame, frame, frame, frame]));
  return file;
}

test("prepare online, scan offline, refuse repeats across a reload, synchronise exactly once", async ({ browser }) => {
  test.setTimeout(180_000 + WINDOW_SECONDS * 1000);

  const { event, tickets, overview } = await seedEvent();

  // ── Staff closes sales; a phone (separate browser context) registers ─────
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();
  await closeSales(staff, event.id);
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await phoneContext.newPage();
  // The cookie notice is in the page flow on the scanner, never floating over its controls.
  await phone.goto("/scanner");
  await expect(phone.locator(".play-cookies")).toHaveCSS("position", "static");
  const label = await pairPhone(staff, phone, event.id, browser);

  // ── Staff: activate, then prepare the final pack once the deadline passes ─
  await activateAndPrepare(staff, event.id, label);
  await shot(staff, "01-staff-pack-recorded-not-acknowledged");
  expect((await overview()).packs[0].scannerAcknowledged).toBe(false);

  // ── Phone, online: install the pack; the offline shell is cached ─────────
  await installPack(phone);
  await phone.reload();
  await expect(phone.getByTestId("pack-status")).toContainText(/Pack v\d+ · 2 tickets/);
  expect((await overview()).packs[0].scannerAcknowledged).toBe(true);
  await shot(phone, "02-phone-pack-installed-online");

  // ── Offline: scan, then scan again ───────────────────────────────────────
  await phoneContext.setOffline(true);
  await expect(phone.getByTestId("connectivity")).toContainText("Offline");
  const scan = (credential: string) => scanText(phone, credential);
  await scan(tickets[0].credential);
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-decision", "ADMIT");
  await expect(phone.getByTestId("unsynced-count")).toHaveText("1");
  await shot(phone, "03-offline-first-scan-admit");
  // The record exists in storage BEFORE anything reached the server.
  expect((await phoneStorage(phone)).journal).toHaveLength(1);
  expect((await overview()).admissionsReceived).toBe(0);

  await scan(tickets[0].credential);
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-decision", "REFUSE");
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-reason", "already_admitted_on_this_device");
  await shot(phone, "04-offline-second-scan-refused");

  // ── Reload while still offline: served by the service worker ─────────────
  await phone.reload();
  await expect(phone.getByTestId("connectivity")).toContainText("Offline");
  await expect(phone.getByTestId("pack-status")).toContainText(/Pack v\d+/);
  await scan(tickets[0].credential);
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-reason", "already_admitted_on_this_device");
  await expect(phone.getByTestId("unsynced-count")).toHaveText("1");
  await shot(phone, "05-offline-after-reload-still-refused");

  // ── Reconnect and synchronise ────────────────────────────────────────────
  await phoneContext.setOffline(false);
  await phone.getByRole("button", { name: "Synchronise now" }).click();
  await expect(phone.getByTestId("unsynced-count")).toHaveText("0");
  expect((await overview()).admissionsReceived).toBe(1);

  // A lost response makes a phone resend: the server answers duplicate, stores nothing new.
  const { device, journal } = await phoneStorage(phone);
  const record = journal[0];
  const resend = await phone.evaluate(async ({ auth, body }) => {
    const r = await fetch("/api/events-scanner/admissions", { method: "POST",
      headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify(body) });
    return r.json();
  }, { auth: `Scanner ${device!.deviceId}.${device!.deviceSecret}`, body: { records: [{
    recordId: record.recordId, scannerId: record.scannerId, authorityEpoch: record.authorityEpoch, eventId: record.eventId,
    ticketId: record.ticketId, packVersion: record.packVersion, sequence: record.sequence, admittedAt: record.admittedAt }] } });
  expect(resend.results).toEqual([{ recordId: record.recordId, status: "duplicate" }]);
  expect((await overview()).admissionsReceived).toBe(1);
  await shot(phone, "06-online-synchronised");

  await staff.reload();
  await expect(staff.getByTestId("admissions-received")).toHaveText("1");
  await shot(staff, "07-staff-admission-received-once");

  // The untouched second ticket still admits (not a blanket refusal).
  await scan(tickets[1].credential);
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-decision", "ADMIT");

  await Promise.all([staffContext.close(), phoneContext.close()]);
});

test("camera and manual reference scans, two tabs racing on one ticket, and a controlled handover", async ({ browser }) => {
  test.setTimeout(240_000 + WINDOW_SECONDS * 2000);
  const { event, tickets, overview } = await seedEvent();
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();
  await closeSales(staff, event.id);

  // Phone A uses Chromium's fake camera, fed a video of ticket 1's QR code.
  const video = qrVideo(tickets[0].credential);
  const cameraBrowser: Browser = await chromium.launch({ channel: CHANNEL, args: [
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`] });
  const phoneContext = await cameraBrowser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 390, height: 844 },
    permissions: ["camera"] });
  const phone = await phoneContext.newPage();
  const labelA = await pairPhone(staff, phone, event.id, cameraBrowser);
  await activateAndPrepare(staff, event.id, labelA);
  await installPack(phone);

  // ── Camera: a real getUserMedia stream decoded in the page ───────────────
  await phone.getByTestId("camera-toggle").click();
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-decision", "ADMIT", { timeout: 20_000 });
  await expect(phone.getByTestId("scan-result")).toContainText(tickets[0].reference);
  await phone.getByTestId("camera-toggle").click();
  await shot(phone, "08-camera-scan-admit");

  // ── Manual reference: ticket 1 is refused, ticket 2 is admitted ──────────
  await phone.getByTestId("manual-reference").fill(tickets[0].reference);
  await phone.getByRole("button", { name: "Check reference" }).click();
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-reason", "already_admitted_on_this_device");
  // ── Two tabs on the same phone storage race on ticket 2: exactly one admits ─
  const tab2 = await phoneContext.newPage();
  await tab2.goto("/scanner");
  await expect(tab2.getByTestId("pack-status")).toContainText("Pack v");
  await Promise.all([scanText(phone, tickets[1].credential), scanText(tab2, tickets[1].credential)]);
  const decisions = await Promise.all([phone, tab2].map(async (p) => {
    // Wait for THIS scan's answer (ticket 2), not the card left by the previous scan.
    await expect(p.getByTestId("scan-result")).toContainText(tickets[1].reference);
    return p.getByTestId("scan-result").getAttribute("data-decision");
  }));
  expect(decisions.sort()).toEqual(["ADMIT", "REFUSE"]);
  await tab2.close();
  await expect.poll(async () => (await phoneStorage(phone)).journal.length).toBe(2);

  // ── While A is active, a replacement cannot be activated ─────────────────
  const replacementContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const replacement = await replacementContext.newPage();
  const labelB = await pairPhone(staff, replacement, event.id, browser);
  await expect(replacement.getByTestId("other-device-active")).toBeVisible();
  await staff.goto(`/staff/events/${event.id}`);
  await expect(staff.getByTestId(`device-${labelB}`)).toContainText("REGISTERED");
  await expect(staff.getByTestId(`device-${labelB}`).getByRole("button", { name: "Activate" })).toHaveCount(0);

  // ── Controlled handover: sync, no conflicts, disable locally, surrender ──
  await dismissCookies(phone);
  phone.once("dialog", (dialog) => void dialog.accept());
  await phone.getByRole("button", { name: "Start handover" }).click();
  await expect(phone.getByText(/Handover complete/)).toBeVisible({ timeout: 20_000 });
  await expect(phone.getByRole("heading", { name: "Pair this phone" })).toBeVisible();
  await shot(phone, "09-handover-complete");
  const afterHandover = await overview();
  expect(afterHandover.admissionsReceived).toBe(2);
  expect(afterHandover.devices.find((d) => d.label === labelA)?.status).toBe("SURRENDERED");

  // ── Replacement: new authority, and its pack already shows both admissions ─
  await activateAndPrepare(staff, event.id, labelB);
  await installPack(replacement);
  await replacementContext.setOffline(true);
  for (const t of tickets) {
    await scanText(replacement, t.credential);
    await expect(replacement.getByTestId("scan-result")).toHaveAttribute("data-reason", "already_admitted_before_pack");
  }
  await shot(replacement, "10-replacement-refuses-admitted");
  expect((await overview()).devices.find((d) => d.label === labelB)?.authorityEpoch).toBe(2);

  await Promise.all([staffContext.close(), replacementContext.close(), phoneContext.close()]);
  await cameraBrowser.close();
});

test("lost or missing storage fails closed: no ADMIT, no offline-ready, no silent clean scanner, and escalation", async ({ browser }) => {
  test.setTimeout(240_000 + WINDOW_SECONDS * 2000);
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();

  // ── A: no persistent storage → pack installs, but no Offline ready and no scanning ─
  const a = await seedEvent();
  await closeSales(staff, a.event.id);
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await phoneContext.newPage();
  const labelA = await pairPhone(staff, phone, a.event.id, browser, { durable: false });
  await activateAndPrepare(staff, a.event.id, labelA);
  await installPack(phone, { expectReady: false });
  await expect(phone.getByTestId("persistence-needed")).toBeVisible();
  await expect(phone.getByTestId("offline-ready")).toHaveAttribute("data-ready", "false");
  await expect(phone.getByTestId("scanner-input")).toHaveCount(0);
  await shot(phone, "11-no-persistent-storage-blocked");

  // Granted (as an installed app would be): ready, and scanning works.
  await grantDurableStorage(browser, phone);
  await phone.reload();
  await expect(phone.getByTestId("offline-ready")).toHaveAttribute("data-ready", "true");

  // ── B: offline admission, then the journal alone disappears ──────────────
  await phoneContext.setOffline(true);
  await scanText(phone, a.tickets[0].credential);
  await expect(phone.getByTestId("scan-result")).toHaveAttribute("data-decision", "ADMIT");
  await damageStorage(phone, "journal");
  await phone.reload();
  await expect(phone.getByTestId("storage-lost")).toContainText("Some saved admissions are missing");
  await expect(phone.getByTestId("offline-ready")).toHaveAttribute("data-ready", "false");
  await expect(phone.getByTestId("scanner-input")).toHaveCount(0);
  await expect(phone.getByTestId("pair")).toHaveCount(0);
  await shot(phone, "12-journal-lost-offline-fails-closed");

  // The whole database then disappears: the loss is still remembered; no clean scanner is offered.
  const diagnostics: string[] = [];
  phone.on("pageerror", (e) => diagnostics.push(`pageerror: ${e.message}`));
  phone.on("requestfailed", (r) => diagnostics.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
  phone.on("console", (m) => { if (m.type() === "error") diagnostics.push(`console: ${m.text()}`); });
  await damageStorage(phone, "database");
  await phone.reload();
  // Storage that cannot even be opened in time also fails closed (open timeout is 5 s).
  try {
    await expect(phone.getByTestId("storage-lost")).toBeVisible({ timeout: 25_000 });
  } catch (error) {
    const state = await phone.evaluate(async () => ({
      controller: !!navigator.serviceWorker.controller,
      text: document.body.innerText.slice(0, 200),
      caches: await Promise.all((await caches.keys()).map(async (k) => `${k}: ${(await (await caches.open(k)).keys()).length}`)),
      databases: (await indexedDB.databases?.())?.map((d) => d.name) ?? "unsupported",
      marker: localStorage.getItem("accqui-scanner-marker"),
    })).catch((e) => ({ evaluateFailed: String(e) }));
    test.info().annotations.push({ type: "offline reload diagnostics", description: JSON.stringify({ state, diagnostics }).slice(0, 4000) });
    console.log("OFFLINE RELOAD DIAGNOSTICS", JSON.stringify({ state, diagnostics }).slice(0, 4000));
    throw error;
  }
  const stalled = await phone.getByTestId("storage-lost").getAttribute("data-stalled-phase");
  if (stalled) test.info().annotations.push({ type: "storage stalled", description: `startup stalled at: ${stalled}` });
  await expect(phone.getByTestId("pair")).toHaveCount(0);
  await expect(phone.getByTestId("scanner-input")).toHaveCount(0);
  // The unsynchronised admission never reached the server: nothing claims it was recovered.
  expect((await a.overview()).admissionsReceived).toBe(0);

  // ── C: EVERYTHING cleared: the phone cannot know, so the SERVER holds the line ─
  await phoneContext.setOffline(false);
  await damageStorage(phone, "everything");
  const labelA2 = await pairPhone(staff, phone, a.event.id, browser);
  await expect(phone.getByTestId("other-device-active")).toBeVisible();
  await staff.goto(`/staff/events/${a.event.id}`);
  await expect(staff.getByTestId(`device-${labelA2}`).getByRole("button", { name: "Activate" })).toHaveCount(0);
  await expect(staff.getByText(/had its browser data cleared, do not try to work around it/)).toBeVisible();
  await shot(phone, "13-cleared-phone-cannot-take-over");

  // ── D: storage that looks tidy but is BEHIND the server → reported, staff blocked ─
  const b = await seedEvent();
  await closeSales(staff, b.event.id);
  const phoneBContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phoneB = await phoneBContext.newPage();
  const labelB = await pairPhone(staff, phoneB, b.event.id, browser);
  await activateAndPrepare(staff, b.event.id, labelB);
  await installPack(phoneB);
  await scanText(phoneB, b.tickets[0].credential);
  await expect(phoneB.getByTestId("scan-result")).toHaveAttribute("data-decision", "ADMIT");
  await expect(phoneB.getByTestId("unsynced-count")).toHaveText("0");
  await damageStorage(phoneB, "journal-and-counter");
  await phoneB.reload();
  await expect(phoneB.getByTestId("storage-lost")).toContainText("The server has admissions from this phone");
  await expect(phoneB.getByTestId("loss-report")).toHaveText("sent to the server");
  const lostDevice = (await b.overview()) as unknown as { devices: { label: string; storageLossReason: string | null }[];
    readiness: { blockers: { code: string }[] } };
  expect(lostDevice.devices.find((d) => d.label === labelB)?.storageLossReason).toBe("BEHIND_SERVER");
  expect(lostDevice.readiness.blockers.map((x) => x.code)).toContain("DEVICE_STORAGE_LOST");
  await staff.goto(`/staff/events/${b.event.id}`);
  await expect(staff.getByTestId("storage-loss-alert")).toContainText("Pause digital admission for this event and escalate");
  await shot(staff, "14-staff-storage-loss-escalation");
  // Even the ticket it did admit cannot be re-admitted by it: it is blocked outright.
  await phoneB.reload();
  await expect(phoneB.getByTestId("scanner-input")).toHaveCount(0);

  await Promise.all([staffContext.close(), phoneContext.close(), phoneBContext.close()]);
});
