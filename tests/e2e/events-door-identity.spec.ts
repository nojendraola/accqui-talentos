// Door staff signing in as themselves, through the actual website.
//
// ── WHAT THIS PROVES ───────────────────────────────────────────────────────
// The service-level behaviour is covered by `door-identity.test.js` over the
// real HTTP routes. This covers the half that only a browser can: that the
// website sends the signed-in person's OWN session, that the three answers it
// can give are three different things, and that nothing falls back to a
// configured development reference when a session is missing.
//
// ── WHAT IT DOES NOT PROVE ─────────────────────────────────────────────────
// Hosted authentication. The identity provider is a LOCAL STUB signing
// real-shaped tokens; "Alice" and "Bob" are fixtures in it, not people. The
// verification rules, the member resolution, the per-event grant check, the
// audit rows and the device credentials are real. Nothing has contacted hosted
// Supabase or Identity Platform.
//
// Needs a preview with EVENTS_EVENT_STAFF_AUTH=session and an identity
// provider, which the CI events job does not run — CI covers the development
// path. So this SKIPS unless pointed at such a preview, and a skip is reported
// as a skip.

import { test, expect, type Page } from "@playwright/test";

const DOOR = "/staff/events";

const MANAGER = process.env.EVENTS_E2E_DOOR_EMAIL;
const MANAGER_PASSWORD = process.env.EVENTS_E2E_DOOR_PASSWORD;
const ADMIN = process.env.EVENTS_E2E_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.EVENTS_E2E_ADMIN_PASSWORD;
const EVENT_A = process.env.EVENTS_E2E_EVENT_A;
const EVENT_B = process.env.EVENTS_E2E_EVENT_B;
// A FRESH event for the preparation test, minted by the harness each run.
// Only one device may be active per event, so a test that pairs and activates
// is not idempotent against an event that already has one — and retiring the
// existing device to make room would be changing handover behaviour to suit a
// test. A new event each time is the honest way round it.
const EVENT_C = process.env.EVENTS_E2E_EVENT_C;

test.skip(
  process.env.EVENTS_E2E_DOOR_IDENTITY !== "true"
    || !MANAGER || !MANAGER_PASSWORD || !ADMIN || !ADMIN_PASSWORD
    || !EVENT_A || !EVENT_B || !EVENT_C,
  "Needs a preview with EVENTS_EVENT_STAFF_AUTH=session, an identity provider, two accounts "
  + "and three published events.",
);

async function dismissCookies(page: Page) {
  const essential = page.getByRole("button", { name: /essential only/i });
  if (await essential.isVisible().catch(() => false)) await essential.click();
}

async function signOut(page: Page) {
  await page.goto("/");
  await page.evaluate(() => fetch("/auth/signout", { method: "POST", redirect: "manual" }));
}

async function signIn(page: Page, email: string, password: string) {
  await signOut(page);
  await page.goto(`/auth/signin?next=${encodeURIComponent(DOOR)}`);
  await dismissCookies(page);
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/staff\/events|\/app\//, { timeout: 30_000 });
}

test.describe("door staff identity, through the website", () => {
  test("a signed-out visitor is sent to sign in, not refused", async ({ page }) => {
    await signOut(page);
    const response = await page.goto(DOOR);
    await expect(page).toHaveURL(/\/auth\/signin/);
    // And it is a redirect, not a 404 that hides the surface from staff who
    // simply have not signed in yet.
    expect(response?.status()).toBeLessThan(400);
  });

  test("signing in alone grants no event access", async ({ page }) => {
    // The administrator has no door grant anywhere. Signing in proves who they
    // are; it is not a role.
    await signIn(page, ADMIN as string, ADMIN_PASSWORD as string);
    await page.goto(DOOR);

    // They are named — verified, individually.
    await expect(page.getByTestId("door-actor")).toContainText("accqui:");
    // And they hold nothing.
    await expect(page.getByText(/No event roles are granted to this identity/i)).toBeVisible();
    await expect(page.getByRole("link", { name: /Event A/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Event B/ })).toHaveCount(0);
  });

  test("an administrator without a scanner grant cannot prepare a scanner", async ({ page }) => {
    // The sharpest form of the separation: the same credential opens
    // administration and is refused at the door.
    await signIn(page, ADMIN as string, ADMIN_PASSWORD as string);

    // They really do administer.
    await page.goto(`/staff/event-administration/${EVENT_A}`);
    await expect(page.getByTestId("status")).toHaveText("On sale");

    // And the door refuses them.
    const scanning = await page.goto(`${DOOR}/${EVENT_A}`);
    expect(scanning?.status()).toBe(404);
  });

  test("a manager granted event A can prepare and activate its scanner", async ({ page }) => {
    await signIn(page, MANAGER as string, MANAGER_PASSWORD as string);
    await page.goto(DOOR);

    await expect(page.getByTestId("door-actor")).toContainText("accqui:");
    await expect(page.getByRole("link", { name: /Event A/ })).toBeVisible();

    await page.goto(`${DOOR}/${EVENT_C}`);
    await expect(page.getByRole("heading", { name: /Event C/ })).toBeVisible();

    // Pair a phone, then activate it. Both are privileged and both are done as
    // this individual.
    const label = `Verify ${Date.now()}`;
    await page.getByLabel(/phone|label/i).first().fill(label);
    await page.getByRole("button", { name: /pair/i }).first().click();
    await expect(page.getByTestId(`device-${label}`)).toBeVisible({ timeout: 20_000 });

    await page.getByTestId(`device-${label}`).getByRole("button", { name: "Activate" }).click();
    await expect(page.getByTestId(`device-${label}`)).toContainText("ACTIVE", { timeout: 20_000 });
    // Activation assigns the authority epoch — the device's own authority, not
    // the person's.
    await expect(page.getByTestId(`device-${label}`)).toContainText(/authority \d+/);
  });

  test("the same person cannot access event B", async ({ page }) => {
    await signIn(page, MANAGER as string, MANAGER_PASSWORD as string);

    await page.goto(DOOR);
    await expect(page.getByRole("link", { name: /Event B/ })).toHaveCount(0);

    const other = await page.goto(`${DOOR}/${EVENT_B}`);
    expect(other?.status()).toBe(404);
  });

  test("an identity-service outage shows a temporary error, with no development fallback",
    async ({ page }) => {
      // THE HARNESS breaks this, not the test. The website resolves identity
      // SERVER-side — the browser never talks to the identity service — so
      // intercepting requests from the page proves nothing. An earlier version
      // of this test did exactly that and passed while proving nothing; it is
      // driven from outside now, with the identity service actually stopped.
      test.skip(process.env.EVENTS_E2E_IDENTITY_DOWN !== "true",
        "Run with the identity service stopped: EVENTS_E2E_IDENTITY_DOWN=true.");

      // Sign in FIRST. A signed-out visitor is redirected, which is right and
      // is a different test; the outage this one is about is a person WITH a
      // good session whose session cannot be checked.
      await signIn(page, MANAGER as string, MANAGER_PASSWORD as string);
      await page.goto(DOOR);
      const body = await page.locator("body").innerText();

      // Never a silent downgrade to a configured development reference.
      expect(body).not.toMatch(/dev:/);
      // Never phrased as a refusal: the session may be perfectly good and
      // unusable only because we could not check it.
      expect(body).not.toMatch(/do not have (access|this role)/i);

      await expect(page.getByTestId("identity-unavailable")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Not available just now" })).toBeVisible();
      await expect(page.getByText(/not a refusal/i)).toBeVisible();
    });
});
