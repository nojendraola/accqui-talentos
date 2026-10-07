// Email addresses must never travel in a URL.
//
// The sign-in form used to build its "Forgot?" link as /auth/forgot?email=…,
// and Next.js prefetches links as they re-render, so every keystroke of the
// address was sent to the server and written to its request logs. The email
// is now handed to the next page in this tab's session storage instead.

import { test, expect, type Page } from "@playwright/test";

const TYPED = "someone@example.com";

function watchForEmailInRequests(page: Page): string[] {
  const leaked: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/[?&]email=/i.test(url) || url.includes(TYPED) || url.includes(encodeURIComponent(TYPED))) leaked.push(url);
  });
  return leaked;
}

test.describe("Auth pages keep email addresses out of URLs", () => {
  test("sign-in: a typed email is in no link and no request, and Forgot? still pre-fills it", async ({ page }) => {
    const leaked = watchForEmailInRequests(page);
    await page.goto("/auth/signin");
    const origin = new URL(page.url()).origin;

    await page.locator("#auth-email").pressSequentially(TYPED, { delay: 15 });
    await expect(page.locator('a[href*="email="]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Forgot?" })).toHaveAttribute("href", "/auth/forgot?next=%2Fportal");
    // Give any prefetch triggered by the re-renders time to go out.
    await page.waitForLoadState("networkidle");
    expect(leaked).toEqual([]);

    await page.getByRole("link", { name: "Forgot?" }).click();
    await expect(page).toHaveURL(`${origin}/auth/forgot?next=%2Fportal`);
    await expect(page.locator("#fp-email")).toHaveValue(TYPED);
    expect(leaked).toEqual([]);
  });

  test("forgot and sign-up pages render no link carrying an email", async ({ page }) => {
    for (const path of ["/auth/forgot", "/auth/signup", "/auth/signin"]) {
      await page.goto(path);
      await expect(page.locator('a[href*="email="]')).toHaveCount(0);
    }
  });
});
