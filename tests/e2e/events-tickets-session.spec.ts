// The link a ticket email carries, and what happens when the session behind it
// is missing, stale, or unknowable.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────────
// The owner followed a real ticket email to My tickets and got the journey's
// generic error card: "Something went wrong on our side. Your Accqui Points
// have not been spent." Three things were wrong at once. Being signed out is
// not a server error. Nobody was buying anything, so the reassurance about
// points answered a question that was never asked. And the banner above it
// announced a "development adapter" — inferred from a balance lookup that had
// simply failed, so a broken session became a false claim about what was
// connected, at the exact moment a reader was trying to work out what broke.
//
// ── THE DISTINCTION THIS PINS ──────────────────────────────────────────────
// "Not signed in" and "we could not check" need opposite answers. The first
// has an obvious next step. The second must NOT send anyone to a sign-in page,
// because during an outage signing in cannot work either and they would be
// bounced straight back. The Events service already separates these
// (AuthenticationError 401 vs IdentityUnavailableError 503); this is the
// website honouring the same distinction.
//
// ── WHAT IT DOES NOT PROVE ─────────────────────────────────────────────────
// Anything hosted. The identity provider is a LOCAL STUB signing real-shaped
// tokens. The verification rules, member resolution, ticket ownership and the
// service's own error vocabulary are real; the provider is not.
//
// Needs a preview with a real identity provider and two accounts, which the CI
// events job does not run, so this SKIPS unless pointed at one.

import { test, expect, type Page } from "@playwright/test";
import { existsSync } from "node:fs";

const TICKETS = "/app/events/tickets";

/** The owner of the test order, and somebody who owns nothing. */
const OWNER = process.env.EVENTS_E2E_TICKETS_EMAIL;
const OWNER_PASSWORD = process.env.EVENTS_E2E_TICKETS_PASSWORD;
const OTHER = process.env.EVENTS_E2E_OTHER_EMAIL;
const OTHER_PASSWORD = process.env.EVENTS_E2E_OTHER_PASSWORD;
/** A ticket reference that must appear for the owner and for nobody else. */
const OWNED_REFERENCE = process.env.EVENTS_E2E_TICKET_REFERENCE;

test.skip(
  process.env.EVENTS_E2E_TICKETS_SESSION !== "true"
    || !OWNER || !OWNER_PASSWORD || !OTHER || !OTHER_PASSWORD || !OWNED_REFERENCE,
  "Needs a preview with an identity provider, two accounts and an owned ticket reference.",
);

async function dismissCookies(page: Page) {
  const essential = page.getByRole("button", { name: /essential only/i });
  if (await essential.isVisible().catch(() => false)) await essential.click();
}

async function signOut(page: Page) {
  await page.goto("/");
  await dismissCookies(page);
  await page.evaluate(() => fetch("/auth/signout", { method: "POST", redirect: "manual" }));
}

async function signIn(page: Page, email: string, password: string) {
  await dismissCookies(page);
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.describe("My tickets, and the session behind the email link", () => {
  test("1. signed out: the email link leads to sign-in, and back to the tickets", async ({ page }) => {
    await signOut(page);
    await page.goto(TICKETS);

    // Sent to sign in, NOT shown a server error.
    await expect(page).toHaveURL(/\/auth\/signin/);
    await expect(page.getByText("We could not load this page")).toHaveCount(0);

    // The return path is carried, and it is our own page.
    const returnTo = new URL(page.url()).searchParams.get("next");
    expect(returnTo).toBe(TICKETS);

    await signIn(page, OWNER as string, OWNER_PASSWORD as string);
    await page.waitForURL(new RegExp(TICKETS.replace(/\//g, "\\/")), { timeout: 30_000 });

    // Their own tickets, with real QR codes rather than the sample placeholders.
    await expect(page.getByText(OWNED_REFERENCE as string)).toBeVisible();
    // The real code, not the undecodable sample placeholder: TicketQr renders
    // role="img" with the ticket's own reference in its label.
    await expect(
      page.getByRole("img", { name: new RegExp(`Test ticket code for ticket ${OWNED_REFERENCE}`) }),
    ).toBeVisible();
    await expect(page.getByText("ACQ-DEMO-0001")).toHaveCount(0);

    // Keep this working session for the outage case, which cannot create one
    // for itself: by the time it runs, signing in is exactly what is broken.
    if (process.env.EVENTS_E2E_SIGNED_IN_STATE) {
      await page.context().storageState({ path: process.env.EVENTS_E2E_SIGNED_IN_STATE });
    }
  });

  test("2. a session that is no longer usable gets a form, not a loop", async ({ page }) => {
    // A cookie that LOOKS like a session but cannot be used. The sign-in page
    // skips its "already signed in" bypass when it is told the destination
    // refused the session; without that the two redirect at each other and the
    // customer never sees a form.
    await signOut(page);
    await page.context().addCookies([{
      name: "sb-access-token", value: "not-a-usable-token", domain: "localhost", path: "/",
    }]);

    await page.goto(TICKETS);
    await expect(page).toHaveURL(/\/auth\/signin.*reauth=1/);
    await expect(page.getByPlaceholder("you@example.com")).toBeVisible();

    await signIn(page, OWNER as string, OWNER_PASSWORD as string);
    await page.waitForURL(new RegExp(TICKETS.replace(/\//g, "\\/")), { timeout: 30_000 });
    await expect(page.getByText(OWNED_REFERENCE as string)).toBeVisible();
  });

  test("4. another account sees none of this order, and no sample in its place", async ({ page }) => {
    await signOut(page);
    await page.goto("/auth/signin");
    await signIn(page, OTHER as string, OTHER_PASSWORD as string);
    await page.goto(TICKETS);

    await expect(page.getByText(OWNED_REFERENCE as string)).toHaveCount(0);
    // And emptiness is not quietly filled with the design sample.
    await expect(page.getByText("ACQ-DEMO-0001")).toHaveCount(0);
  });

  test("5. an authentication failure never relabels the Rewards provider", async ({ page }) => {
    await signOut(page);
    await page.goto(TICKETS);
    await expect(page).toHaveURL(/\/auth\/signin/);

    // Whatever the banner says elsewhere, a failure to READ the balance must
    // never be reported as a fact about WHICH implementation is connected.
    await expect(page.getByText(/development adapter/i)).toHaveCount(0);
  });
});

// The outage case is driven by the harness actually STOPPING the authority the
// request depends on. Intercepting browser traffic would prove nothing: every
// one of these checks happens server-side.
//
// It needs a session that EXISTS but cannot be checked — an empty context is
// the "not signed in" case, which correctly redirects and would hide the very
// behaviour under test (found by running it). So the signed-in state is
// captured while everything is up, and replayed here after the harness has
// stopped the authority.
const SIGNED_IN_STATE = process.env.EVENTS_E2E_SIGNED_IN_STATE;

test.describe("identity authority unreachable", () => {
  test.skip(
    process.env.EVENTS_E2E_IDENTITY_DOWN !== "true"
      || !SIGNED_IN_STATE || !existsSync(SIGNED_IN_STATE),
    "Runs only when the harness has stopped the authority and captured a signed-in state.",
  );
  test.use({ storageState: SIGNED_IN_STATE });

  test("3. shows a retryable unavailable state, and never a sign-in loop", async ({ page }) => {
    await page.goto(TICKETS);

    await expect(page.getByRole("heading", { name: /could not check your sign-in/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /try again/i })).toBeVisible();
    // NOT a redirect: signing in cannot work either while this is down.
    await expect(page).toHaveURL(new RegExp(TICKETS.replace(/\//g, "\\/")));
    // No tickets, no sample, and no claim about the points provider.
    await expect(page.getByText("ACQ-DEMO-0001")).toHaveCount(0);
    await expect(page.getByText(/development adapter/i)).toHaveCount(0);
  });
});
