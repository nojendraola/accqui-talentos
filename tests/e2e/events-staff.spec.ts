// Staff event administration, driven in a browser against a running Events
// service and a real PostgreSQL database.
//
// ── WHAT THIS PROVES ───────────────────────────────────────────────────────
// The whole staff workflow as a person performs it: create a draft, edit it,
// set the allocation, publish it, and then find it in CUSTOMER discovery — the
// last step being the one that makes the rest mean anything. Plus the three
// refusals that matter: an allocation below what customers already hold, an
// unacknowledged publish, and a partial ticket reference.
//
// ── WHAT IT DOES NOT PROVE ─────────────────────────────────────────────────
// Anything about a production staff identity, which does not exist. The
// service is running its DEVELOPMENT authorizer here, behind a token this file
// never sees; the production authorizer refuses every request and cannot be
// configured otherwise. Nor does it prove artwork storage works: the store is a
// development stand-in writing to a directory on the same machine.
//
// Runs only when the preview is configured with administration switched on.
// EVENTS_E2E_STAFF is the flag the CI job sets, so a run without a service
// SKIPS rather than failing for the wrong reason.

import { test, expect, type Page } from "@playwright/test";

const ADMIN = "/staff/event-administration";

/** Why the upload control is absent. The directory alone selects nothing:
 *  `artworkStoreAvailable()` needs the store named, and for "development" a
 *  directory and a non-production preview as well. */
const NO_ARTWORK_STORE =
  "No artwork store selected: EVENTS_ARTWORK_STORE is not \"gcs\", nor \"development\" with EVENTS_DEV_ARTWORK_DIR set.";

test.skip(process.env.EVENTS_E2E_STAFF !== "true",
  "Needs a booking service with EVENTS_STAFF_ADMIN set; the CI events job sets EVENTS_E2E_STAFF.");

/** A title unique to this run, so the suite can run repeatedly against a
 *  database it never resets and still find its own event. */
const unique = (label: string) => `E2E ${label} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function dismissCookies(page: Page) {
  const essential = page.getByRole("button", { name: /essential only/i });
  if (await essential.isVisible().catch(() => false)) await essential.click();
}

/** Fill the create form and submit it. Returns the new event's id, taken from
 *  the URL the action redirects to. */
async function createDraft(page: Page, title: string, allocation: string): Promise<string> {
  await page.goto(`${ADMIN}/new`);
  await dismissCookies(page);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Description").fill("Created by the staff administration end-to-end test.");
  await page.getByLabel("Venue name").fill("The Cookie");
  await page.getByLabel("Address").fill("68 High Street");
  await page.getByLabel("Town or city").fill("Leicester");
  await page.getByLabel("Starts").fill("2026-11-20T19:00");
  await page.getByLabel("Ends").fill("2026-11-20T23:00");
  await page.getByLabel("One condition per line").fill("Over 18s only");
  await page.getByLabel("Regular price (£)").fill("14.00");
  await page.getByLabel("Minimum selling price (£)").fill("11.00");
  await page.getByLabel("Accqui allocation").fill(allocation);
  await page.getByRole("button", { name: "Create draft" }).click();

  await page.waitForURL(new RegExp(`${ADMIN}/[0-9a-f-]{36}`), { timeout: 30_000 });
  const id = page.url().match(/([0-9a-f-]{36})/)?.[1];
  expect(id, "the create action must redirect to the new event").toBeTruthy();
  return id as string;
}

test.describe("event administration", () => {
  test("a draft is created, edited and published, and only then reaches customers", async ({ page }) => {
    const title = unique("Jazz");
    const id = await createDraft(page, title, "40");

    // ── It is a DRAFT, and says what that means ─────────────────────────────
    await expect(page.getByTestId("status")).toHaveText("Draft");
    await expect(page.getByText(/Customers cannot find this event/)).toBeVisible();

    // ── And it is genuinely absent from customer discovery ──────────────────
    await page.goto("/app/events");
    await expect(page.getByRole("heading", { name: "Events near you" })).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);

    // ── Editing keeps the door time, in the venue's zone ────────────────────
    await page.goto(`${ADMIN}/${id}`);
    await expect(page.getByLabel("Starts")).toHaveValue("2026-11-20T19:00");
    const edited = `${title} (amended)`;
    await page.getByLabel("Title").fill(edited);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByTestId("form-ok")).toContainText("Saved");
    await page.reload();
    await expect(page.getByRole("heading", { name: edited })).toBeVisible();
    // The edit must not have moved the event.
    await expect(page.getByLabel("Starts")).toHaveValue("2026-11-20T19:00");

    // ── Publishing needs the acknowledgement, and the SERVER checks it ──────
    // The checkbox is `required`, so the browser would block the submission
    // before it left the page. Removing the attribute is how this test reaches
    // the server-side check — which is the one that matters, because the action
    // is reachable without ever rendering this form.
    await page.evaluate(() => {
      document.querySelectorAll<HTMLInputElement>('input[name="acknowledged"]')
        .forEach((input) => { input.required = false; });
    });
    await page.getByTestId("publish-event").getByRole("button", { name: "Publish" }).click();
    await expect(page.getByTestId("form-error")).toContainText(/Confirm you understand/);
    await expect(page.getByText(/Customers cannot find this event/)).toBeVisible();

    // ── Acknowledged, it publishes ─────────────────────────────────────────
    await page.getByTestId("publish-event").getByRole("checkbox").check();
    await page.getByTestId("publish-event").getByRole("button", { name: "Publish" }).click();
    await expect(page.getByTestId("status")).toHaveText("On sale");

    // ── AND NOW customers can find it ──────────────────────────────────────
    await page.goto("/app/events");
    await expect(page.getByText(edited)).toBeVisible();
    // With the price and the entry condition the administrator set.
    await page.getByText(edited).click();
    await page.waitForURL(/\/app\/events\/[0-9a-f-]{36}/, { timeout: 30_000 });
    await expect(page.getByText("£14.00").first()).toBeVisible();
    await expect(page.getByText("Over 18s only")).toBeVisible();

    // ── Closing sales stops new checkouts ──────────────────────────────────
    await page.goto(`${ADMIN}/${id}`);
    await page.getByTestId("close-sales").getByRole("checkbox").check();
    await page.getByTestId("close-sales").getByRole("button", { name: "Close sales" }).click();
    await expect(page.getByTestId("status")).toHaveText("Sales closed");
  });

  test("an allocation below what customers already hold is refused", async ({ page, request }) => {
    const title = unique("Allocation");
    const id = await createDraft(page, title, "10");
    await page.getByTestId("publish-event").getByRole("checkbox").check();
    await page.getByTestId("publish-event").getByRole("button", { name: "Publish" }).click();
    await expect(page.getByTestId("status")).toHaveText("On sale");

    // A customer reserves three, exactly as the booking journey does.
    const base = process.env.EVENTS_API_BASE_URL ?? "http://127.0.0.1:8100";
    const reservation = await request.post(`${base}/v1/orders`, {
      headers: {
        "x-accqui-member-ref": process.env.EVENTS_DEV_MEMBER_REF ?? "dev:ci-customer",
        "idempotency-key": `e2e-staff-${Date.now()}`,
      },
      data: { eventId: id, quantity: 3, requestedPoints: 0, pricingVersion: 1 },
    });
    expect(reservation.status(), await reservation.text()).toBe(201);

    await page.goto(`${ADMIN}/${id}`);
    await expect(page.getByTestId("held")).toHaveText("3");

    // Two is fewer than the three somebody is holding.
    await page.getByLabel("Tickets Accqui has").fill("2");
    await page.getByRole("button", { name: "Set allocation" }).click();
    await expect(page.getByTestId("form-error"))
      .toContainText(/below the 3 tickets already committed/);
    // Refused means UNCHANGED, not "changed with a warning".
    await page.reload();
    await expect(page.getByTestId("allocation")).toHaveText("10");

    // Raising it is allowed: nobody's ticket is at risk.
    await page.getByLabel("Tickets Accqui has").fill("60");
    await page.getByRole("button", { name: "Set allocation" }).click();
    await expect(page.getByTestId("form-ok")).toContainText("60");
  });

  test("invalid input is refused field by field, not as one blank failure", async ({ page }) => {
    await page.goto(`${ADMIN}/new`);
    await dismissCookies(page);
    await page.getByLabel("Title").fill(unique("Invalid"));
    await page.getByLabel("Venue name").fill("The Cookie");
    await page.getByLabel("Address").fill("68 High Street");
    await page.getByLabel("Town or city").fill("Leicester");
    await page.getByLabel("Starts").fill("2026-11-20T19:00");
    await page.getByLabel("Ends").fill("2026-11-20T23:00");
    // A floor ABOVE the price: the rule the whole product rests on.
    await page.getByLabel("Regular price (£)").fill("10.00");
    await page.getByLabel("Minimum selling price (£)").fill("12.00");
    await page.getByLabel("Accqui allocation").fill("10");
    await page.getByRole("button", { name: "Create draft" }).click();

    const error = page.getByTestId("form-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText(/Minimum selling price/);
    // Still on the form, with what was typed still in it.
    await expect(page.getByLabel("Regular price (£)")).toHaveValue("10.00");
  });

  test("orders and tickets are readable, and a partial reference is refused", async ({ page, request }) => {
    const title = unique("Lookup");
    const id = await createDraft(page, title, "20");
    await page.getByTestId("publish-event").getByRole("checkbox").check();
    await page.getByTestId("publish-event").getByRole("button", { name: "Publish" }).click();
    await expect(page.getByTestId("status")).toHaveText("On sale");

    const base = process.env.EVENTS_API_BASE_URL ?? "http://127.0.0.1:8100";
    const member = process.env.EVENTS_DEV_MEMBER_REF ?? "dev:ci-customer";
    const reservation = await request.post(`${base}/v1/orders`, {
      headers: { "x-accqui-member-ref": member, "idempotency-key": `e2e-lookup-${Date.now()}` },
      data: { eventId: id, quantity: 2, requestedPoints: 0, pricingVersion: 1 },
    });
    expect(reservation.status(), await reservation.text()).toBe(201);
    const orderId = (await reservation.json()).id as string;

    await page.goto(`${ADMIN}/${id}/orders`);
    // The row is identified by the order it is for; the listing deliberately
    // shows the customer's opaque reference and not a wall of UUIDs.
    await expect(page.getByTestId(`order-${orderId}`)).toBeVisible();
    await expect(page.getByTestId("orders")).toContainText(member);

    // A fragment is refused rather than searched: a prefix search over ticket
    // references would be an enumeration oracle over every ticket sold.
    await page.getByLabel(/Ticket reference/).fill("ABC");
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.getByTestId("search-problem")).toContainText(/10 characters/);

    // A complete, unused one finds nothing rather than erroring.
    await page.getByLabel(/Ticket reference/).fill("00000-00000");
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.getByTestId("search-empty")).toBeVisible();

    // The order opens, and its per-ticket money is visible.
    await page.goto(`${ADMIN}/${id}/orders?order=${orderId}`);
    await expect(page.getByTestId("order-detail")).toContainText("Per-ticket amounts");
    await expect(page.getByTestId("order-detail")).toContainText(member);

    // The QR payload is a bearer capability and must never reach this screen.
    expect(await page.content()).not.toContain("ACQT1");
  });

  test("artwork is stored by the development stand-in and reaches the customer listing", async ({ page }) => {
    const title = unique("Artwork");
    const id = await createDraft(page, title, "10");

    const upload = page.getByTestId("upload-artwork");
    // Skip rather than fail where the preview has no artwork store: the store
    // is optional and administration is usable without it.
    test.skip(await upload.count() === 0, NO_ARTWORK_STORE);

    await upload.locator('input[type="file"]').setInputFiles({
      name: "poster.png", mimeType: "image/png", buffer: onePixelPng(),
    });
    await upload.getByRole("button", { name: "Upload artwork" }).click();
    await expect(page.getByTestId("form-ok")).toContainText("Artwork saved");

    await page.reload();
    const artwork = page.getByTestId("artwork");
    await expect(artwork).toBeVisible();
    // The row stores an object NAME the SERVER chose — under this event's id,
    // named by the bytes' own digest — never a path the browser supplied.
    const source = await artwork.getAttribute("src");
    expect(source).toContain(`/api/events-artwork/events/${id}/`);

    // And the bytes come back.
    const served = await page.request.get(source as string);
    expect(served.status()).toBe(200);
    expect(served.headers()["content-type"]).toBe("image/png");

    // A name the server could not have produced is refused, not read.
    expect((await page.request.get("/api/events-artwork/events/nope/nope.png")).status())
      .toBe(404);

    // ── The point of official artwork: the CUSTOMER sees it ────────────────
    await page.getByTestId("publish-event").getByRole("checkbox").check();
    await page.getByTestId("publish-event").getByRole("button", { name: "Publish" }).click();
    await expect(page.getByTestId("status")).toHaveText("On sale");

    await page.goto("/app/events");
    const card = page.getByRole("link").filter({ hasText: title });
    await expect(card).toBeVisible();
    // Layered over the gradient, which stays as the backdrop.
    const background = await card.locator(".ev-card__art")
      .evaluate((element) => getComputedStyle(element).backgroundImage);
    expect(background).toContain(`/api/events-artwork/events/${id}/`);
    expect(background).toContain("linear-gradient");
  });

  test("a file that is not an image is refused, whatever it says it is", async ({ page }) => {
    await createDraft(page, unique("BadArtwork"), "10");
    const upload = page.getByTestId("upload-artwork");
    test.skip(await upload.count() === 0, NO_ARTWORK_STORE);

    // It declares image/png; the bytes are not a PNG. The declared type is
    // chosen by the caller, so the leading bytes are checked as well.
    await upload.locator('input[type="file"]').setInputFiles({
      name: "not-really.png", mimeType: "image/png", buffer: Buffer.from("#!/bin/sh\necho hello\n"),
    });
    await upload.getByRole("button", { name: "Upload artwork" }).click();
    await expect(page.getByTestId("form-error")).toContainText(/PNG, JPEG or WebP/);
    await expect(page.getByTestId("artwork")).toHaveCount(0);
  });

  test("an event that does not exist is a 404, not an empty screen", async ({ page }) => {
    const response = await page.goto(`${ADMIN}/3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d`);
    expect(response?.status()).toBe(404);
  });
});

/** The smallest valid PNG: one opaque pixel. Built here rather than committed
 *  as a fixture so the bytes under test are visible in the test that uses them. */
function onePixelPng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64");
}
