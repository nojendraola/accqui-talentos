// A customer mid-checkout when staff close sales, or cancel the event.
//
// The pay and confirmation pages used to look the event up in the PUBLISHED
// catalogue, which drops an event the moment sales close. A customer returning
// from payment then saw "Page not found", and the checkout window that exists
// to let them finish paying was unreachable. The pages now fall back to the
// event summary returned with the customer's own order.
//
// Creates its OWN event (closing the shared seeded one would break the other
// payment specs). Needs the connected stack of the payments step plus
// EVENTS_DEV_STAFF_TOKEN, and development event-staff auth on the service.

import { expect, test } from "@playwright/test";

const SERVICE = process.env.EVENTS_API_BASE_URL?.trim();
const STAFF_TOKEN = process.env.EVENTS_DEV_STAFF_TOKEN?.trim();
const EVENT_STAFF_REF = process.env.EVENTS_DEV_EVENT_STAFF_REF?.trim() || "dev:event-manager";

test.skip(!SERVICE || !STAFF_TOKEN, "set EVENTS_API_BASE_URL and EVENTS_DEV_STAFF_TOKEN");

async function service<T = Record<string, unknown>>(method: string, path: string, body?: unknown,
  headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`${SERVICE}${path}`, {
    method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${JSON.stringify(json)}`);
  return json as T;
}
const asStaff = { authorization: `Bearer ${STAFF_TOKEN}` };

test("the order's pages survive sales closing mid-checkout, and say so when the event is cancelled", async ({ page }) => {
  const title = `After Close ${Date.now()}`;
  const start = new Date(Date.now() + 3 * 24 * 3600 * 1000);
  const event = await service<{ id: string }>("POST", "/v1/staff/events", {
    title, description: "Closing sales mid-checkout.", venueName: "Close Hall", venueAddress: "1 Close Street",
    venueCity: "York", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3 * 3600 * 1000).toISOString(),
    timezone: "Europe/London", entryConditions: [], regularPence: 1200, minimumPence: 1000, allocation: 5 }, asStaff);
  await service("POST", `/v1/staff/events/${event.id}/transitions`, { to: "PUBLISHED" }, asStaff);
  await service("POST", `/v1/staff/events/${event.id}/staff-grants`, { staffRef: EVENT_STAFF_REF, role: "EVENT_MANAGER" }, asStaff);

  // The customer reserves and reaches the payment step.
  await page.goto(`/app/events/${event.id}/checkout?quantity=1&points=0`);
  await page.getByRole("button", { name: /Reserve tickets and continue to payment/ }).click();
  await page.waitForURL(/\/pay\?order=/, { timeout: 20_000 });
  const orderId = new URL(page.url()).searchParams.get("order");
  expect(orderId).toBeTruthy();

  // Staff close sales while the customer is still on the payment step.
  await service("POST", `/v1/event-staff/events/${event.id}/close-sales`, undefined, { "x-accqui-dev-staff-ref": EVENT_STAFF_REF });
  expect((await fetch(`${SERVICE}/v1/events/${event.id}`)).status, "the event has left the catalogue").toBe(404);

  const pay = await page.goto(`/app/events/${event.id}/pay?order=${orderId}`);
  expect(pay?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Pay for your tickets" })).toBeVisible();
  await expect(page.getByText("Close Hall").first()).toBeVisible();

  const confirmation = await page.goto(`/app/events/${event.id}/confirmation?order=${orderId}`);
  expect(confirmation?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
  await expect(page.getByTestId("event-cancelled")).toHaveCount(0);

  // Then the event is cancelled: the order page says so, and payment is refused.
  await service("POST", `/v1/staff/events/${event.id}/transitions`, { to: "CANCELLED" }, asStaff);
  await page.goto(`/app/events/${event.id}/confirmation?order=${orderId}`);
  await expect(page.getByTestId("event-cancelled")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Your order for ${title}`);
  await page.goto(`/app/events/${event.id}/pay?order=${orderId}`);
  await expect(page.getByText("This event has been cancelled, so it cannot be paid for.")).toBeVisible();

  // Someone else's order id under this event is still not found.
  const stranger = await page.goto(`/app/events/${event.id}/confirmation?order=00000000-0000-4000-8000-000000000000`);
  expect(stranger?.status()).toBe(404);
});
