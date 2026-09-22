// The Stripe payment step's Pay button, in a real browser.
//
// ── WHAT THIS PROVES ────────────────────────────────────────────────────────
// Against the running stack with a Stripe TEST key configured (the booking
// service creates a real test-mode PaymentIntent for each reservation):
//   • the Pay button appears once the Payment Element has mounted, labelled with
//     the amount the server froze on the order;
//   • pressing it calls stripe.confirmPayment exactly once, with the mounted
//     Elements and a return_url of THIS order's confirmation page;
//   • while processing it is disabled and a second press does nothing;
//   • a decline is shown beside the form in an alert, nothing is charged, the
//     button comes back, and the order is still awaiting payment;
//   • following Stripe's redirect to the confirmation URL issues nothing: the
//     order is not paid until Stripe's webhook reaches the booking service.
//
// ── WHAT IT DELIBERATELY DOES NOT DO ────────────────────────────────────────
// Stripe.js is REPLACED by a small fake (page.route on js.stripe.com) so the
// button's behaviour can be driven deterministically. No card number is typed
// anywhere, and no payment is attempted with Stripe. This is NOT evidence that
// Stripe accepts a card. That evidence is the manual test-mode payment recorded
// in docs/LOCAL_STRIPE_HANDOFF.md §14.
//
// Each test reserves one ticket, which creates a test-mode PaymentIntent in the
// Stripe sandbox (no charge) and holds one seat on the seeded event.
//
// Run: EVENTS_API_BASE_URL=http://127.0.0.1:8100 EVENTS_E2E_STRIPE_UI=true \
//        npx playwright test events-pay-button

import { expect, test, type Page } from "@playwright/test";

const SERVICE = process.env.EVENTS_API_BASE_URL?.trim();
const MEMBER_REF = process.env.EVENTS_DEV_MEMBER_REF?.trim() || "dev:preview-customer";

test.skip(!SERVICE || process.env.EVENTS_E2E_STRIPE_UI !== "true",
  "set EVENTS_API_BASE_URL and EVENTS_E2E_STRIPE_UI=true against a service with a Stripe TEST key");
test.describe.configure({ mode: "serial" });

/** A stand-in for Stripe.js exposing only what PaymentPanel uses. */
const FAKE_STRIPE_JS = `
  window.__stripe = { confirmCalls: 0, lastConfirm: null };
  window.Stripe = function (publishableKey) {
    window.__stripe.publishableKeyShape = String(publishableKey).slice(0, 8);
    return {
      elements(options) {
        window.__stripe.elementsHadClientSecret = Boolean(options && options.clientSecret);
        return { create(type) { return { mount(el) {
          const marker = document.createElement("div");
          marker.setAttribute("data-fake-stripe-element", type);
          marker.textContent = "Fake Payment Element (test double — no card fields)";
          el.appendChild(marker);
        } }; } };
      },
      async confirmPayment(options) {
        window.__stripe.confirmCalls += 1;
        window.__stripe.lastConfirm = {
          hasElements: Boolean(options && options.elements),
          returnUrl: options && options.confirmParams && options.confirmParams.return_url,
        };
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (window.__fakeStripeMode === "redirect") {
          window.location.assign(options.confirmParams.return_url + "&redirect_status=succeeded");
          return new Promise(() => {});
        }
        return { error: { message: "Your card was declined." } };
      },
    };
  };
`;

async function service(path: string) {
  return fetch(`${SERVICE}${path}`, { headers: { accept: "application/json", "x-accqui-member-ref": MEMBER_REF } });
}

async function publishedEventId(): Promise<string> {
  const body = await (await fetch(`${SERVICE}/v1/events?limit=1`)).json() as { items?: Array<{ id: string }> };
  const id = body.items?.[0]?.id;
  if (!id) throw new Error("the booking service is offering no published events — seed one first");
  return id;
}

async function openPayStep(page: Page, mode: "decline" | "redirect"): Promise<{ eventId: string; orderId: string }> {
  await page.addInitScript((value) => { (window as unknown as { __fakeStripeMode: string }).__fakeStripeMode = value; }, mode);
  await page.route("https://js.stripe.com/v3/", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: FAKE_STRIPE_JS }));
  const eventId = await publishedEventId();
  await page.goto(`/app/events/${eventId}/checkout?quantity=1&points=0`);
  await page.getByRole("button", { name: /Reserve tickets and continue to payment/ }).click();
  await page.waitForURL(/\/pay\?order=/, { timeout: 20_000 });
  const orderId = new URL(page.url()).searchParams.get("order")!;
  return { eventId, orderId };
}

const stripeState = (page: Page) => page.evaluate(() => (window as unknown as {
  __stripe: { confirmCalls: number; lastConfirm: { hasElements: boolean; returnUrl: string } | null;
    elementsHadClientSecret?: boolean; publishableKeyShape?: string };
}).__stripe);

test("the Pay button appears with the frozen amount once the Payment Element mounts", async ({ page }) => {
  const { orderId } = await openPayStep(page, "decline");
  await expect(page.locator("[data-fake-stripe-element='payment']")).toBeVisible();
  const order = await (await service(`/v1/orders/${orderId}`)).json() as { payablePence: number };
  const amount = `£${(order.payablePence / 100).toFixed(2)}`;
  const pay = page.getByRole("button", { name: `Pay ${amount}` });
  await expect(pay).toBeEnabled();
  const state = await stripeState(page);
  expect(state.elementsHadClientSecret, "Elements were created from the intent's client secret").toBe(true);
  expect(state.publishableKeyShape).toBe("pk_test_");
  await expect(page.locator("input:not([type=hidden]), textarea, [contenteditable=true]")).toHaveCount(0);
});

test("a decline is shown beside the form, the button returns, and nothing is paid", async ({ page }) => {
  const { eventId, orderId } = await openPayStep(page, "decline");
  const pay = page.getByRole("button", { name: /^Pay £/ });
  await expect(pay).toBeEnabled();

  await pay.click();
  const busy = page.getByRole("button", { name: "Processing…" });
  await expect(busy).toBeDisabled();
  await busy.click({ force: true }).catch(() => {});

  const panel = page.locator("section.ev-panel").filter({ has: page.getByRole("heading", { name: "Payment" }) });
  await expect(panel.getByRole("alert")).toContainText("Your card was declined.");
  await expect(panel.getByRole("alert")).toContainText("Nothing has been charged");
  await expect(page.getByRole("button", { name: /^Pay £/ })).toBeEnabled();

  const state = await stripeState(page);
  expect(state.confirmCalls, "one press while busy is one confirmation").toBe(1);
  expect(state.lastConfirm?.hasElements).toBe(true);
  const returnUrl = new URL(state.lastConfirm!.returnUrl);
  expect(returnUrl.pathname).toBe(`/app/events/${eventId}/confirmation`);
  expect(returnUrl.searchParams.get("order")).toBe(orderId);

  const order = await (await service(`/v1/orders/${orderId}`)).json() as { status: string; fulfilmentStatus: string };
  expect(order.status).toBe("PENDING_PAYMENT");
  expect(order.fulfilmentStatus).toBe("PENDING");
});

test("pressing Pay again after a decline retries the same order", async ({ page }) => {
  const { orderId } = await openPayStep(page, "decline");
  const pay = page.getByRole("button", { name: /^Pay £/ });
  await pay.click();
  await expect(page.getByRole("alert").filter({ hasText: "declined" })).toBeVisible();
  await page.getByRole("button", { name: /^Pay £/ }).click();
  await expect.poll(async () => (await stripeState(page)).confirmCalls).toBe(2);
  const orders = await (await service("/v1/orders")).json() as { items: Array<{ id: string }> };
  expect(orders.items.filter((o) => o.id === orderId)).toHaveLength(1);
});

test("Stripe's redirect to the confirmation URL issues nothing by itself", async ({ page }) => {
  const { eventId, orderId } = await openPayStep(page, "redirect");
  await page.getByRole("button", { name: /^Pay £/ }).click();
  await page.waitForURL(new RegExp(`/app/events/${eventId}/confirmation\\?order=${orderId}`), { timeout: 20_000 });
  await expect(page.getByText(/Your payment is still being confirmed/)).toBeVisible();
  await expect(page.getByText(/Your test tickets are issued/)).toHaveCount(0);
  const tickets = await (await service(`/v1/orders/${orderId}/tickets`)).json() as { tickets: unknown[] };
  expect(tickets.tickets).toEqual([]);
});
