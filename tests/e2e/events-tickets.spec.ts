// Issued DEVELOPMENT test tickets, in a real browser.
//
// ── WHAT THIS SUITE PROVES ──────────────────────────────────────────────────
//   • a reservation, and a browser opening the confirmation URL, issue nothing;
//   • after the server observes a (simulated) payment, the order becomes ISSUED
//     and My tickets shows one ticket per line, grouped under the order;
//   • each ticket's code is a real, standard QR code that decodes to exactly the
//     credential the service holds for that ticket, and carries the
//     "not valid for entry" label;
//   • another member, or no member, cannot read the order's tickets.
//
// ── WHAT IT CANNOT PROVE ────────────────────────────────────────────────────
// The payment provider is the DEVELOPMENT SIMULATOR, not Stripe. The tickets are
// signed with a DEVELOPMENT key. Nothing here is evidence about Stripe, a
// production key, a phone camera or admission.
//
// ── HOW TO RUN ──────────────────────────────────────────────────────────────
// The local stack from docs/LOCAL_STRIPE_HANDOFF.md, with the booking service
// AND the worker started with EVENTS_DEV_TICKET_ISSUANCE=true and a key from
// local/bin/04-ticket-key.sh, and one published event. Then:
//
//   EVENTS_API_BASE_URL=http://127.0.0.1:8100 EVENTS_E2E_TICKETS=true \
//     npx playwright test events-tickets
//
// Skips unless both variables are set.

import { expect, test, type Page } from "@playwright/test";

const SERVICE = process.env.EVENTS_API_BASE_URL?.trim();
const TICKETS_ON = process.env.EVENTS_E2E_TICKETS === "true";
const MEMBER_REF = process.env.EVENTS_DEV_MEMBER_REF?.trim() || "dev:preview-customer";

test.skip(!SERVICE || !TICKETS_ON,
  "set EVENTS_API_BASE_URL and EVENTS_E2E_TICKETS=true against a service with development issuance on");
test.describe.configure({ mode: "serial" });

async function service(path: string, init: RequestInit = {}, memberRef: string | null = MEMBER_REF) {
  return fetch(`${SERVICE}${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...(memberRef ? { "x-accqui-member-ref": memberRef } : {}),
      ...(init.headers ?? {}),
    },
  });
}

async function publishedEventId(): Promise<string> {
  const body = await (await fetch(`${SERVICE}/v1/events?limit=50`)).json() as {
    items?: Array<{ id: string; remaining?: number }>;
  };
  // Do not inherit a small synthetic event left behind when another connected
  // spec fails. Ticket issuance gets the documented, sufficiently-sized seed.
  const event = body.items?.find((item) => (item.remaining ?? 0) >= 10);
  if (!event) throw new Error("the booking service is offering no published event with 10 tickets — seed one first");
  return event.id;
}

async function reserveInBrowser(page: Page, eventId: string, quantity: number): Promise<string> {
  await page.goto(`/app/events/${eventId}/checkout?quantity=${quantity}&points=0`);
  await page.getByRole("button", { name: /Reserve tickets and continue to payment/ }).click();
  await page.waitForURL(/\/pay\?order=/, { timeout: 20_000 });
  const orderId = new URL(page.url()).searchParams.get("order");
  if (!orderId) throw new Error("the reservation did not carry an order id");
  return orderId;
}

type ServiceTicket = { id: string; reference: string; credential: string };

async function ticketsFor(orderId: string, memberRef: string | null = MEMBER_REF) {
  return service(`/v1/orders/${orderId}/tickets`, {}, memberRef);
}

test("a reservation and a success URL issue nothing", async ({ page }) => {
  const eventId = await publishedEventId();
  const orderId = await reserveInBrowser(page, eventId, 1);

  await page.goto(`/app/events/${eventId}/confirmation?order=${orderId}`);
  await expect(page.getByText(/Your test tickets are issued/)).toHaveCount(0);

  const body = await (await ticketsFor(orderId)).json() as { fulfilmentStatus: string; tickets: unknown[] };
  expect(body.fulfilmentStatus).toBe("PENDING");
  expect(body.tickets).toEqual([]);
});

test("after the server settles payment, My tickets shows one scannable test ticket per line", async ({ page }) => {
  const eventId = await publishedEventId();
  const orderId = await reserveInBrowser(page, eventId, 2);

  const begun = await service(`/v1/orders/${orderId}/payment`, { method: "POST" });
  expect(begun.ok, await begun.text()).toBe(true);
  const simulated = await service(`/v1/orders/${orderId}/payment/simulate`, {
    method: "POST", body: JSON.stringify({ outcome: "succeeded" }) });
  expect(simulated.ok, await simulated.text()).toBe(true);

  // The worker may be the one that finishes issuance; poll the service, which
  // is the authority, rather than the page.
  await expect.poll(async () => (await (await ticketsFor(orderId)).json()).tickets.length,
    { timeout: 30_000, intervals: [500, 1000, 2000] }).toBe(2);
  const issued = await (await ticketsFor(orderId)).json() as { tickets: ServiceTicket[] };

  await page.goto(`/app/events/${eventId}/confirmation?order=${orderId}`);
  await expect(page.getByText(/Payment received\. Your test tickets are issued\./)).toBeVisible();

  await page.goto("/app/events/tickets");
  const group = page.locator("section").filter({ hasText: `Order ${orderId.slice(0, 8).toUpperCase()}` });
  await expect(group).toHaveCount(1);
  const cards = group.locator(".ev-ticket");
  await expect(cards).toHaveCount(2);
  await expect(group.getByText(/not valid for entry/i)).toHaveCount(2);
  for (const ticket of issued.tickets) {
    await expect(group.getByText(ticket.reference, { exact: true })).toBeVisible();
  }

  // Decode the rendered codes in the browser. BarcodeDetector is Chromium's
  // built-in reader, independent of the encoder the page used.
  const decoded = await page.evaluate(async (orderLabel) => {
    const section = [...document.querySelectorAll("section")]
      .find((s) => s.textContent?.includes(orderLabel));
    if (!section) return null;
    if (!("BarcodeDetector" in window)) return "unsupported";
    const out: string[] = [];
    for (const svg of section.querySelectorAll(".ev-ticket__qr svg")) {
      const image = new Image();
      image.src = `data:image/svg+xml;base64,${btoa(new XMLSerializer().serializeToString(svg))}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 600; canvas.height = 600;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff"; context.fillRect(0, 0, 600, 600);
      context.drawImage(image, 0, 0, 600, 600);
      // @ts-expect-error BarcodeDetector is not in the DOM lib types
      const found = await new window.BarcodeDetector({ formats: ["qr_code"] }).detect(canvas);
      out.push(found[0]?.rawValue ?? "");
    }
    return out;
  }, `Order ${orderId.slice(0, 8).toUpperCase()}`);

  test.skip(decoded === "unsupported", "this browser has no BarcodeDetector; the unit test decodes the matrix instead");
  expect([...(decoded as string[])].sort()).toEqual(issued.tickets.map((t) => t.credential).sort());
});

test("another member, or nobody, cannot read an order's tickets", async ({ page }) => {
  const eventId = await publishedEventId();
  const orderId = await reserveInBrowser(page, eventId, 1);
  const stranger = await ticketsFor(orderId, "dev:somebody-else");
  expect(stranger.status).toBe(404);
  expect(await stranger.text()).not.toContain("ACQT1");
  expect((await ticketsFor(orderId, null)).status).toBe(401);
});

test("verification keys are public halves in the development domain", async () => {
  const body = await (await fetch(`${SERVICE}/v1/ticket-verification-keys`)).json() as {
    trustDomain: string; keys: Array<{ publicJwk: Record<string, string> }>; warning: string };
  expect(body.trustDomain).toBe("DEVELOPMENT");
  expect(body.warning).toMatch(/not valid for\s+entry/);
  for (const key of body.keys) expect(key.publicJwk).not.toHaveProperty("d");
});
