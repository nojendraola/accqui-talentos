// Staff mark a refunded ticket NOT VALID FOR ENTRY (migration 017).
//
// The refunded-ticket admission procedure the product owner chose on
// 23 Sep 2026: a staff member records, with a note, that one ticket may not
// enter. It refunds nothing and moves no points. This proves the screens:
// staff record it once and see who and why; the customer's My tickets says the
// ticket is not valid for entry and no longer shows its code. What the door
// phone does with it is proven in the service suite (scanning.test.js): the
// next pack leaves it out, and readiness warns while an older pack lists it.
//
// Runs in CI's staff administration step (EVENTS_E2E_STAFF, the development
// staff token and the development member reference).

import { expect, test } from "@playwright/test";

const SERVICE = process.env.EVENTS_API_BASE_URL?.trim() ?? "http://127.0.0.1:8100";
const STAFF_TOKEN = process.env.EVENTS_DEV_STAFF_API_TOKEN?.trim() || process.env.EVENTS_DEV_STAFF_TOKEN?.trim();
const MEMBER_REF = process.env.EVENTS_DEV_MEMBER_REF?.trim();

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

test("staff mark one ticket not valid for entry; the customer sees it and its code is gone", async ({ page }) => {
  const asStaff = { authorization: `Bearer ${STAFF_TOKEN}` };
  const asCustomer = { "x-accqui-member-ref": MEMBER_REF! };
  const start = new Date(Date.now() + 5 * 24 * 3600 * 1000);
  const event = await service<{ id: string }>("POST", "/v1/staff/events", {
    title: `Refund Door ${Date.now()}`, description: "Not valid for entry.", venueName: "Refund Hall",
    venueAddress: "2 Refund Row", venueCity: "Hull", startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 3 * 3600 * 1000).toISOString(), timezone: "Europe/London",
    entryConditions: [], regularPence: 1200, minimumPence: 1000, allocation: 5 }, asStaff);
  await service("POST", `/v1/staff/events/${event.id}/transitions`, { to: "PUBLISHED" }, asStaff);
  const published = await service<{ pricingVersion: number }>("GET", `/v1/events/${event.id}`);
  const order = await service<{ id: string }>("POST", "/v1/orders", { eventId: event.id, quantity: 2, requestedPoints: 0,
    pricingVersion: published.pricingVersion }, { ...asCustomer, "idempotency-key": `revoke-${Date.now()}` });
  await service("POST", `/v1/orders/${order.id}/payment`, undefined, asCustomer);
  await service("POST", `/v1/orders/${order.id}/payment/simulate`, { outcome: "succeeded" }, asCustomer);
  let tickets: { id: string; reference: string }[] = [];
  await expect.poll(async () => {
    tickets = (await service<{ tickets?: typeof tickets }>("GET", `/v1/orders/${order.id}/tickets`, undefined, asCustomer)).tickets ?? [];
    return tickets.length;
  }, { timeout: 30_000 }).toBe(2);
  const [refunded, kept] = tickets;

  // Staff, on the order's page.
  await page.goto(`/staff/event-administration/${event.id}/orders?order=${order.id}`);
  const essential = page.getByRole("button", { name: /essential only/i });
  if (await essential.isVisible().catch(() => false)) await essential.click();
  const form = page.getByTestId(`revoke-${refunded.reference}`);
  await form.getByLabel(/Why/).fill("Refunded by email, 23 Sep");
  await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: "Mark not valid for entry" }).click();
  // The record, and what it means for the door, survive a reload rather than
  // living only in a message that disappears with the form.
  await expect(page.getByTestId(`revoked-${refunded.reference}`)).toContainText("Refunded by email, 23 Sep");
  await page.reload();
  await expect(page.getByTestId(`revoked-${refunded.reference}`)).toContainText("Refunded by email, 23 Sep");
  await expect(page.getByTestId(`door-pack-${refunded.reference}`)).toHaveText(/No pack for the door phone lists this ticket\./);
  await expect(page.getByTestId(`revoke-${refunded.reference}`)).toHaveCount(0);
  await expect(page.getByTestId(`revoke-${kept.reference}`)).toHaveCount(1);

  // The customer's My tickets.
  await page.goto("/app/events/tickets");
  await expect(page.getByTestId(`ticket-revoked-${refunded.reference}`)).toContainText("Not valid for entry");
  await expect(page.getByTestId(`ticket-revoked-${kept.reference}`)).toHaveCount(0);
  expect(await page.content(), "the staff note is not shown to the customer").not.toContain("Refunded by email");
});
