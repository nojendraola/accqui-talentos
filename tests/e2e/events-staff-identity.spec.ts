// Individual staff sign-in, driven in a browser against a running Events
// service, a real Rewards service and a real PostgreSQL database.
//
// ── WHAT THIS PROVES ───────────────────────────────────────────────────────
// That the three answers the administration subtree can give are the three
// different things they should be, for two DIFFERENT PEOPLE signing in at the
// same boundary customers use:
//
//   * signed out            → sent to sign in, not refused;
//   * signed in, no grant   → told plainly that they do not have access;
//   * signed in, granted    → admitted, and told who they are recorded as.
//
// ── WHAT IT DOES NOT PROVE ─────────────────────────────────────────────────
// Anything hosted. The identity provider is a LOCAL STUB signing real-shaped
// tokens; the verification rules, the member resolution, the grant check and
// the audit rows are real, but nothing has contacted hosted Supabase or
// Identity Platform.
//
// It needs a preview with EVENTS_STAFF_ADMIN=session and an identity provider,
// which the CI events job does not run — CI covers the development path, and
// every authorization case is covered against a real database by the Events
// service suite (test/staff-identity.test.js). So this SKIPS unless it is
// pointed at such a preview, and a skip is reported as a skip.

import { test, expect, type Page } from "@playwright/test";

const ADMIN = "/staff/event-administration";

/** Two people at the same identity provider. The one who holds a grant, and
 *  the one who does not — the second being the whole point. */
const GRANTED = process.env.EVENTS_E2E_STAFF_EMAIL;
const GRANTED_PASSWORD = process.env.EVENTS_E2E_STAFF_PASSWORD;
const ORDINARY = process.env.EVENTS_E2E_CUSTOMER_EMAIL;
const ORDINARY_PASSWORD = process.env.EVENTS_E2E_CUSTOMER_PASSWORD;

test.skip(
  process.env.EVENTS_E2E_STAFF_IDENTITY !== "true"
    || !GRANTED || !GRANTED_PASSWORD || !ORDINARY || !ORDINARY_PASSWORD,
  "Needs a preview with EVENTS_STAFF_ADMIN=session, an identity provider, and two accounts.",
);

async function dismissCookies(page: Page) {
  const essential = page.getByRole("button", { name: /essential only/i });
  if (await essential.isVisible().catch(() => false)) await essential.click();
}

async function signOut(page: Page) {
  // POST, because the route refuses a GET so a stray prefetch cannot sign
  // anybody out.
  await page.goto("/");
  await page.evaluate(() => fetch("/auth/signout", { method: "POST", redirect: "manual" }));
}

async function signIn(page: Page, email: string, password: string) {
  await signOut(page);
  await page.goto(`/auth/signin?next=${encodeURIComponent(ADMIN)}`);
  await dismissCookies(page);
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/staff\/event-administration|\/app\//, { timeout: 30_000 });
}

test.describe("individual staff sign-in", () => {
  test("a signed-out visitor is sent to sign in, not refused", async ({ page }) => {
    await signOut(page);
    await page.goto(ADMIN);
    // "Sign in" and "you do not have access" are different facts and lead a
    // person to different actions.
    await expect(page).toHaveURL(/\/auth\/signin/);
    await expect(page.getByTestId("no-grant")).toHaveCount(0);
  });

  test("an ordinary customer signs in and is told plainly they have no access", async ({ page }) => {
    await signIn(page, ORDINARY as string, ORDINARY_PASSWORD as string);
    await page.goto(ADMIN);

    await expect(page.getByTestId("no-grant")).toBeVisible();
    await expect(page.getByRole("heading", { name: "You do not have access" })).toBeVisible();
    // The refusal says why, and what is NOT sufficient.
    await expect(page.getByText(/granted individually/)).toBeVisible();
    await expect(page.getByText(/TalentOS administrator does not include it/)).toBeVisible();
    // And no administration surface leaks through.
    await expect(page.getByRole("link", { name: "Create an event" })).toHaveCount(0);
  });

  test("the customer is refused on every page of the subtree, not only the first", async ({ page }) => {
    await signIn(page, ORDINARY as string, ORDINARY_PASSWORD as string);
    for (const path of [ADMIN, `${ADMIN}/new`, `${ADMIN}/access`]) {
      await page.goto(path);
      await expect(page.getByTestId("no-grant"), path).toBeVisible();
    }
  });

  test("a granted staff member is admitted, and told who they are recorded as", async ({ page }) => {
    await signIn(page, GRANTED as string, GRANTED_PASSWORD as string);
    await page.goto(ADMIN);

    await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
    await expect(page.getByTestId("no-grant")).toHaveCount(0);

    // The banner names the individual, and says the verification really happened.
    const banner = page.locator(".ev-demo-banner--verified");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/Signed in as accqui:/);
    await expect(banner).toContainText(/recorded against you individually/);

    await page.goto(`${ADMIN}/access`);
    await expect(page.getByTestId("actor-ref")).toContainText("accqui:");
    await expect(page.getByTestId("actor-source")).toHaveText("Through Accqui sign-in");
    // They can see their own grant.
    await expect(page.getByTestId("grants")).toContainText("EVENTS_ADMIN");
  });

  test("granting is not offered anywhere, because the service cannot write grants", async ({ page }) => {
    await signIn(page, GRANTED as string, GRANTED_PASSWORD as string);
    await page.goto(`${ADMIN}/access`);
    // Migration 013 gives the serving role SELECT and nothing more, so a button
    // here would be a button that cannot work.
    await expect(page.getByRole("button", { name: /grant|revoke/i })).toHaveCount(0);
    await expect(page.getByText(/cannot be: the service can read this table but not write it/))
      .toBeVisible();
  });

  test("the two authorities are described as separate", async ({ page }) => {
    await signIn(page, GRANTED as string, GRANTED_PASSWORD as string);
    await page.goto(`${ADMIN}/access`);
    await expect(page.getByRole("heading", { name: "Door staff are separate" })).toBeVisible();
    await expect(page.getByText(/gives nobody a role at a door/)).toBeVisible();
  });
});
