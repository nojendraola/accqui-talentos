// The payment surface, in a real browser.
//
// ── WHAT THIS SUITE PROVES ──────────────────────────────────────────────────
// It runs the whole website + booking service + PostgreSQL stack and drives the
// payment step with a browser. What it establishes is:
//
//   • the pay page renders the amount the SERVICE computed, and that amount is
//     not a query parameter the browser can edit;
//   • the payment surface contains NO field capable of accepting a card number,
//     in either provider branch — asserted against the rendered DOM for the
//     branch that renders here, and against the component source for both;
//   • the confirmation page never shows a ticket, and a PAID order is labelled
//     paid / awaiting issuance;
//   • an order becomes PAID because the server was told so server-to-server,
//     NOT because a browser arrived at a success URL — the two are separated by
//     settling the order with the browser closed.
//
// ── WHAT IT CANNOT PROVE ────────────────────────────────────────────────────
// NOTHING CLIENT-SIDE. Measured in this sandbox, `next dev` never hydrates —
// see the skipped test below for the evidence. Every assertion here is about
// SERVER-RENDERED output or a server-to-server call, and the one test that
// needs an event handler is skipped rather than quietly weakened.
//
// THE PROVIDER HERE IS THE DEVELOPMENT SIMULATOR, NOT STRIPE. No Stripe key
// exists in this environment and api.stripe.com is unreachable from it, so
// nothing below is evidence that Stripe accepts our requests, that Stripe.js
// mounts, or that a real card is declined. The simulator emits the same SIGNED
// webhook through the same verification, ordering, amount and outbox code — that
// is what is exercised, and it is not the same claim.
//
// ── HOW TO RUN ──────────────────────────────────────────────────────────────
//   1. migrate a disposable database:
//        DATABASE_URL=… node services/events-ticketing/src/migrate.js
//   2. start the booking service with the development seams:
//        DATABASE_URL=… PORT=8099 EVENTS_DEV_STAFF_AUTH=true \
//        EVENTS_DEV_STAFF_TOKEN=… EVENTS_DEV_MEMBER_AUTH=true \
//        EVENTS_DEV_REWARDS_ADAPTER=true EVENTS_DEV_PAYMENTS=true \
//        node services/events-ticketing/src/index.js
//   3. start the website against it:
//        EVENTS_PREVIEW_ENABLED=true ACCQUI_REWARDS_DESIGN_PREVIEW=true \
//        EVENTS_API_BASE_URL=http://127.0.0.1:8099 npm run dev
//   4. create and publish one event through POST /v1/staff/events and
//      POST /v1/staff/events/{id}/transitions. Give it `maxPerAccount` of at
//      least 10: this file books 7 tickets as one member, and a
//      `purchase_limit_reached` refusal partway through would look like a
//      payment bug.
//   5. EVENTS_API_BASE_URL=http://127.0.0.1:8099 npx playwright test events-payment
//
// Without EVENTS_API_BASE_URL the whole file skips: these assertions are about
// a real order, and asserting them against fixtures would be theatre.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SERVICE = process.env.EVENTS_API_BASE_URL?.trim();
const MEMBER_REF = process.env.EVENTS_DEV_MEMBER_REF?.trim() || "dev:preview-customer";

test.skip(!SERVICE, "set EVENTS_API_BASE_URL to the running booking service");

// SERIAL, deliberately. Every test here books as the SAME development member —
// the website chooses that reference server-side and a browser cannot name its
// own. Running in parallel would therefore have several tests competing for one
// account's purchase limit, and a `purchase_limit_reached` refusal would read
// as a payment bug. The seeded event also needs a per-account limit above the
// number of tickets this file books (7).
test.describe.configure({ mode: "serial" });

/** Talk to the service directly — this stands in for "the browser is closed". */
async function service(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${SERVICE}${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-accqui-member-ref": MEMBER_REF,
      ...(init.headers ?? {}),
    },
  });
}

/** The first PUBLISHED event the service is offering. Seeded by the operator,
 *  not by this suite: a test that creates its own inventory would be testing a
 *  fixture it wrote seconds earlier. */
async function publishedEventId(): Promise<string> {
  const response = await fetch(`${SERVICE}/v1/events?limit=1`, { headers: { accept: "application/json" } });
  const body = await response.json() as { items?: Array<{ id: string }> };
  const id = body.items?.[0]?.id;
  if (!id) throw new Error("the booking service is offering no published events — seed one first");
  return id;
}

/** Reserve through the BROWSER, the way a customer does, and return where it
 *  landed. The redirect target is itself part of what is being asserted. */
async function reserveInBrowser(page: Page, eventId: string, quantity = 2): Promise<string> {
  await page.goto(`/app/events/${eventId}/checkout?quantity=${quantity}&points=0`);
  await page.getByRole("button", { name: /Reserve tickets and continue to payment/ }).click();
  await page.waitForURL(/\/pay\?order=|\/checkout/);
  // A refusal re-renders checkout with its reason. Surfacing it beats a bare
  // navigation timeout, which says nothing about why.
  if (!page.url().includes("/pay?order=")) {
    const refusal = page.locator(".ev-banner--closed").filter({ hasText: /This reservation was refused/ });
    if (await refusal.count()) throw new Error(`the reservation was refused: ${await refusal.first().innerText()}`);
    throw new Error(`the reservation did not reach the payment step: ${page.url()}`);
  }
  const orderId = new URL(page.url()).searchParams.get("order");
  if (!orderId) throw new Error("the reservation did not carry an order id");
  return orderId;
}

/** Settle an order the way production does: through the provider's webhook,
 *  with no browser involved. The development provider emits the SAME signed
 *  webhook Stripe would, through the same verification, ordering, amount and
 *  outbox code — the provider is simulated, the settlement path is not. */
async function settleOutOfBand(orderId: string): Promise<void> {
  const begun = await service(`/v1/orders/${orderId}/payment`, { method: "POST" });
  expect(begun.ok, `beginning payment must succeed: ${await begun.text()}`).toBe(true);
  const simulated = await service(`/v1/orders/${orderId}/payment/simulate`, {
    method: "POST", body: JSON.stringify({ outcome: "succeeded" }),
  });
  expect(simulated.ok, `the simulated webhook must be accepted: ${await simulated.text()}`).toBe(true);
}

test.describe("The payment step", () => {
  test("shows the amount the server computed, and no field that could take a card", async ({ page }) => {
    const eventId = await publishedEventId();
    await reserveInBrowser(page, eventId, 2);

    const panel = page.locator("section.ev-panel").filter({ has: page.getByRole("heading", { name: "Payment" }) });
    await expect(panel).toBeVisible();

    // The amount comes from the order's frozen pricing. 2 × £12.00.
    await expect(page.locator(".ev-summary__total")).toContainText("£24.00");

    // THE CLAIM: nothing on this page can accept card details. Not "the card
    // field is Stripe's" — there is no field of ours at all. Any text-like
    // input, any contenteditable, any file input would break this.
    const dangerous = page.locator(
      "input:not([type=hidden]), textarea, [contenteditable=true], iframe:not([src^='https://js.stripe.com'])",
    );
    await expect(dangerous).toHaveCount(0);
  });

  test("says plainly that the simulated payment proves nothing about Stripe", async ({ page }) => {
    // The most misleading thing this preview could contain is a screen that
    // looks like a payment form and is not one. It must say so in those words.
    const eventId = await publishedEventId();
    await reserveInBrowser(page, eventId, 1);
    await expect(page.getByText(/Simulated payment — there is no card form/)).toBeVisible();
    await expect(page.getByText(/Nothing is charged, and this proves nothing about\s+Stripe/)).toBeVisible();
  });

  test("does not reference Stripe at all when no Stripe key is configured", async ({ page }) => {
    // Asserted on the SERVER-RENDERED markup, deliberately. The "no request to
    // js.stripe.com" half is recorded too, but on its own it would be a vacuous
    // pass in this environment: nothing hydrates here, so no effect could have
    // made the request. The markup assertion is the one doing work — a panel
    // that had guessed "stripe" would have rendered the Element mount point and
    // the card wording instead.
    const requests: string[] = [];
    page.on("request", (r) => { if (r.url().includes("stripe.com")) requests.push(r.url()); });
    const eventId = await publishedEventId();
    await reserveInBrowser(page, eventId, 1);
    await expect(page.getByText(/card details go directly into Stripe/)).toHaveCount(0);
    await expect(page.locator("script[src*='js.stripe.com']")).toHaveCount(0);
    expect(requests, "the development provider must not reach Stripe").toEqual([]);
  });

  test("a paid order is labelled paid and awaiting issuance, and shows no ticket", async ({ page, context }) => {
    // The order is settled OUT OF BAND — the webhook, not the browser. That is
    // both the honest model (a browser arriving at a URL must never be what
    // creates a ticket) and the only one available here: see the skipped test
    // below for why the on-page Simulate button cannot be clicked in this
    // environment.
    const eventId = await publishedEventId();
    const orderId = await reserveInBrowser(page, eventId, 1);
    await settleOutOfBand(orderId);

    const confirmation = await context.newPage();
    await confirmation.goto(`/app/events/${eventId}/confirmation?order=${orderId}`);
    await expect(confirmation.getByText(/Payment received\. Your tickets are not issued yet\./)).toBeVisible();
    await expect(confirmation.getByText(/Preparing your tickets/)).toBeVisible();
    // No credential, no barcode, no QR — because none is issued.
    await expect(confirmation.locator("img[alt*='ticket' i], canvas, svg[aria-label*='QR' i]")).toHaveCount(0);
  });

  test.skip("the on-page Simulate button settles the order", async ({ page }) => {
    // SKIPPED, and not because the code is wrong.
    //
    // MEASURED IN THIS ENVIRONMENT: `next dev` never hydrates. No React root is
    // attached to `document`, no DOM node carries React props, a `<Link>` click
    // causes a full document load, and the cookie banner (client-rendered) never
    // appears — on every route, with no console error and no failed chunk. The
    // dev client's HMR WebSocket to ws://127.0.0.1/_next/webpack-hmr is refused
    // by the sandbox network with ERR_INVALID_HTTP_RESPONSE, which is the only
    // anomaly visible; excluding `_next` from the proxy matcher does not change
    // it, so the block is below the application.
    //
    // Everything server-rendered therefore verifies here, and nothing that needs
    // an event handler does — which is why the reservation above works (a server
    // action submitted as a plain form POST, no JavaScript required) and the
    // Simulate button does not.
    //
    // The webhook path this button drives IS covered, twice over: by the node
    // test suite in services/events-ticketing/test/payments.test.js, and by the
    // out-of-band settlement in the test above, which calls the same route.
    await page.goto("/");
  });

  test("paying does not depend on the browser coming back", async ({ page, context }) => {
    // Browser closure before the success page. The order is settled by the
    // webhook alone, with the page closed; only then is the confirmation opened.
    const eventId = await publishedEventId();
    const orderId = await reserveInBrowser(page, eventId, 1);
    await page.close();

    await settleOutOfBand(orderId);

    const reopened = await context.newPage();
    await reopened.goto(`/app/events/${eventId}/confirmation?order=${orderId}`);
    await expect(reopened.getByText(/Payment received\. Your tickets are not issued yet\./)).toBeVisible();
  });

  test("a paid order is not offered a second payment", async ({ page, context }) => {
    const eventId = await publishedEventId();
    const orderId = await reserveInBrowser(page, eventId, 1);
    await settleOutOfBand(orderId);

    // Going back to the pay URL must not re-open a payment surface.
    const revisit = await context.newPage();
    await revisit.goto(`/app/events/${eventId}/pay?order=${orderId}`);
    await expect(revisit.getByText(/This order is already paid/)).toBeVisible();
    await expect(revisit.getByRole("button", { name: /Simulate/ })).toHaveCount(0);
  });
});

test.describe("The payment component's source", () => {
  // The browser above exercises the DEVELOPMENT branch. The Stripe branch
  // cannot render without a key, so its "no card field of ours" property is
  // asserted against the source instead. This is a weaker kind of evidence and
  // is labelled as such: it shows the file contains no such element, not that a
  // rendered Stripe Element behaves.
  // Resolved from the repository root, which is Playwright's working
  // directory. `import.meta` is deliberately avoided: it flips this file into
  // ESM and Playwright's loader then cannot load it at all.
  const source = readFileSync(
    join(process.cwd(), "src/app/app/events/[eventId]/pay/PaymentPanel.tsx"), "utf8");

  test("contains no input, textarea or editable region in any branch", () => {
    expect(source).not.toMatch(/<input\b/);
    expect(source).not.toMatch(/<textarea\b/);
    expect(source).not.toMatch(/contentEditable/);
    // A gallery/file path would be a different failure, and is forbidden too.
    expect(source).not.toMatch(/type=["']file["']/);
  });

  test("loads Stripe.js only from Stripe's own domain", () => {
    // Self-hosting Stripe.js is unsupported by Stripe and would pull Accqui
    // into PCI scope. The only script URL in this file must be Stripe's.
    const urls = new Set(source.match(/https?:\/\/[^"'\s]+/g) ?? []);
    expect([...urls].filter((u) => u.includes("stripe"))).toEqual(["https://js.stripe.com/v3/"]);
  });

  test("never receives a secret key", () => {
    // The panel is a client component: anything it is handed is public. It may
    // hold a publishable key and a client secret, and nothing else.
    expect(source).not.toMatch(/sk_(test|live)/);
    expect(source).not.toMatch(/STRIPE_SECRET/);
  });
});
