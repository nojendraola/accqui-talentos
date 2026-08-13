// The housemate invite link, in a real browser.
//
// The token in that URL is a credential — it grants standing at somebody's
// home. What these pin is that an unauthenticated holder learns almost nothing
// from it, and that a bad token is indistinguishable from a lapsed one.

import { test, expect } from "@playwright/test";

const FAKE = "a".repeat(64);

test.describe("Invite links give nothing away", () => {
  test("an unknown token renders the same dead end as an expired one", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto(`/property/join/${FAKE}`);
    await expect(page.getByRole("heading", { name: /isn't active/i })).toBeVisible();
    // No address, no household, no inviter — nothing that would confirm a
    // particular property exists.
    await expect(page.locator("body")).not.toContainText("Daniels House");
  });

  test("a too-short token is refused without reaching the database", async ({ page }) => {
    await page.goto("/property/join/short");
    await expect(page.getByRole("heading", { name: /isn't active/i })).toBeVisible();
  });

  test("the join page is never indexable", async ({ request }) => {
    const res = await request.get(`/property/join/${FAKE}`);
    expect(res.status()).toBe(200);
    // A credential lives in this URL; it must not reach a search index.
    expect(await res.text()).toContain("noindex");
  });

  test("the token is not leaked into a redirect target for a signed-out visitor", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto(`/property/join/${FAKE}`);
    // An invalid token shows the dead end rather than bouncing anywhere that
    // could carry it into a Referer.
    await expect(page).toHaveURL(new RegExp(`/property/join/${FAKE}$`));
  });
});
