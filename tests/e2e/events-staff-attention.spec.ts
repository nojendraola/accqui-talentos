// "Needs attention": a refund escalates, a person acknowledges it, it leaves.
//
// Before migration 018 nothing could ever leave the attention queue, so the
// production alert on "events attention required" never stopped after the
// first refund. This proves the screen end to end against the development
// payment provider: a signed charge.refunded webhook escalates, the item is
// listed, a staff member acknowledges it with a note, and it is gone — while
// the order stays PAID (acknowledging changes nothing else).
//
// Runs in CI's staff administration step. The webhook is signed with the
// DEVELOPMENT simulator's secret, never a real one.

import { createHmac, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

const SERVICE = process.env.EVENTS_API_BASE_URL?.trim() ?? "http://127.0.0.1:8100";
const STAFF_TOKEN = process.env.EVENTS_DEV_STAFF_API_TOKEN?.trim() || process.env.EVENTS_DEV_STAFF_TOKEN?.trim();
const MEMBER_REF = process.env.EVENTS_DEV_MEMBER_REF?.trim();
const WEBHOOK_SECRET = process.env.EVENTS_DEV_PAYMENTS_WEBHOOK_SECRET?.trim() || "whsec_development_only";

test.skip(process.env.EVENTS_E2E_STAFF !== "true" || !STAFF_TOKEN || !MEMBER_REF,
  "Needs the connected staff step: EVENTS_E2E_STAFF, a development staff token and EVENTS_DEV_MEMBER_REF.");

async function service<T = Record<string, unknown>>(method: string, path: string, body?: unknown,
  headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`${SERVICE}${path}`, {
    method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${JSON.stringify(json)}`);
  return json as T;
}

test("a refund escalation is acknowledged with a note and leaves the queue; the order is untouched", async ({ page }) => {
  const asStaff = { authorization: `Bearer ${STAFF_TOKEN}` };
  const asCustomer = { "x-accqui-member-ref": MEMBER_REF! };
  const start = new Date(Date.now() + 6 * 24 * 3600 * 1000);
  const event = await service<{ id: string }>("POST", "/v1/staff/events", {
    title: `Attention ${Date.now()}`, description: "Needs attention.", venueName: "Queue Hall",
    venueAddress: "3 Queue Lane", venueCity: "Derby", startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 3 * 3600 * 1000).toISOString(), timezone: "Europe/London",
    entryConditions: [], regularPence: 1200, minimumPence: 1000, allocation: 5 }, asStaff);
  await service("POST", `/v1/staff/events/${event.id}/transitions`, { to: "PUBLISHED" }, asStaff);
  const published = await service<{ pricingVersion: number }>("GET", `/v1/events/${event.id}`);
  const order = await service<{ id: string }>("POST", "/v1/orders", { eventId: event.id, quantity: 1, requestedPoints: 0,
    pricingVersion: published.pricingVersion }, { ...asCustomer, "idempotency-key": `attention-${Date.now()}` });
  const intent = await service<{ paymentIntentId: string; amountPence: number }>(
    "POST", `/v1/orders/${order.id}/payment`, undefined, asCustomer);
  await service("POST", `/v1/orders/${order.id}/payment/simulate`, { outcome: "succeeded" }, asCustomer);

  // The customer is refunded in the provider's dashboard: Stripe sends charge.refunded.
  const refundEvent = {
    id: `evt_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type: "charge.refunded", created: Math.floor(Date.now() / 1000),
    data: { object: { id: `ch_${randomUUID().slice(0, 12)}`, object: "charge", payment_intent: intent.paymentIntentId,
      refunded: true, amount_refunded: intent.amountPence } } };
  const raw = JSON.stringify(refundEvent);
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${raw}`).digest("hex");
  const hook = await fetch(`${SERVICE}/v1/payments/webhook`, { method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` }, body: raw });
  expect((await hook.json()).status).toBe("escalated");
  const ref = `${refundEvent.id}:ESCALATED`;

  await page.goto("/staff/event-administration/attention");
  const essential = page.getByRole("button", { name: /essential only/i });
  if (await essential.isVisible().catch(() => false)) await essential.click();
  const row = page.getByTestId(`escalation-${ref}`);
  await expect(row).toContainText("charge.refunded");
  await row.getByLabel("What was done").fill("Refunded manually in Stripe; ticket marked not valid for entry");
  await row.getByRole("button", { name: "Acknowledge" }).click();
  await expect(page.getByTestId(`escalation-${ref}`)).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId(`escalation-${ref}`)).toHaveCount(0);

  // Acknowledging changed nothing else.
  expect((await service<{ status: string }>("GET", `/v1/orders/${order.id}`, undefined, asCustomer)).status).toBe("PAID");
});
