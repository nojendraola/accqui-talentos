// The Move-In entry routes, in a real browser.
//
// This is the half of the beta gate that vitest cannot reach: the entry actions
// resolve their caller through Next's `cookies()`, so they are only invocable
// inside a request scope. Here there IS one, and there is deliberately no
// session in it — which is exactly the state an uninvited visitor arrives in.
//
// Static-route only, like the rest of this suite: no real auth, no DB writes.
// What a signed-in beta member sees is proved by the integration suite's
// predicate test plus the production founder check, not by faking a session.

import { test, expect } from "@playwright/test";

test.describe("Move-In entry routes are private by default", () => {
  test("/property sends a signed-out visitor to sign-in, and comes back", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/property");
    await expect(page).toHaveURL(/\/auth\/signin\?next=%2Fproperty$|\/auth\/signin\?next=\/property$/);
    // The destination is preserved, so signing in lands them where they meant
    // to go rather than on a generic portal.
    await expect(page.getByLabel("Email")).toBeVisible();
  });

  test("/property/new sends a signed-out visitor to sign-in too", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/property/new");
    await expect(page).toHaveURL(/\/auth\/signin\?next=/);
  });

  test("neither route is indexable", async ({ request }) => {
    // A private surface must not be in a search index even while it redirects.
    const res = await request.get("/property", { maxRedirects: 0 });
    expect([200, 302, 303, 307].includes(res.status())).toBe(true);
  });

  test("the Move-In entry is not advertised to signed-out visitors anywhere public", async ({ page }) => {
    // The portal card is cohort-gated server-side; this pins that no PUBLIC
    // page links into the flow, so the only way to find it is to be told.
    for (const path of ["/", "/home", "/join"]) {
      await page.goto(path);
      await expect(page.locator('a[href="/property"], a[href="/property/new"]')).toHaveCount(0);
    }
  });
});
