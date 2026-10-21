import { expect, test } from "@playwright/test";
test("Rewards motion control keeps the static rent/points fallback visible", async ({ page }) => {
  await page.goto("/rewards"); await expect(page.locator(".rh-world")).toHaveAttribute("data-render-state", "fallback");
  await expect(page.locator(".rh-world canvas")).toHaveCount(0); await expect(page.locator(".rh-world__fallback")).toBeVisible();
  await page.getByRole("button", { name: "Pause page animations" }).click(); await expect(page.locator(".rewards-home")).toHaveAttribute("data-motion", "paused");
  await page.getByRole("button", { name: "Resume page animations" }).click(); await expect(page.locator(".rewards-home")).toHaveAttribute("data-motion", "playing");
});
test("reduced motion leaves the current reward information visible", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); await page.goto("/rewards");
  await expect(page.locator(".rh-world__fallback")).toBeVisible(); await expect(page.getByRole("button", { name: "Pause page animations" })).toBeHidden();
  await expect(page.getByRole("heading", { name: /Your rent\.\s*Your rewards\.\s*Your business\./ })).toBeVisible();
});
test("mobile navigation closes with Escape and local route selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/rewards"); const menu = page.getByRole("button", { name: "Open navigation" });
  await menu.click(); await expect(page.locator("#rh-mobile-menu")).toBeVisible(); await page.keyboard.press("Escape"); await expect(page.locator("#rh-mobile-menu")).toHaveCount(0); await expect(menu).toBeFocused();
  await menu.click(); await page.locator("#rh-mobile-menu").getByRole("link", { name: "How it works" }).click(); await expect(page.locator("#rh-mobile-menu")).toHaveCount(0); await expect(page).toHaveURL(/\/rewards#how-it-works$/);
});
test("mobile Rewards content remains inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/rewards");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
});
test("current policy and native FAQ remain usable without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false }); const page = await context.newPage(); await page.goto(`${baseURL ?? "http://localhost:3000"}/rewards`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); await expect(page.getByRole("link", { name: "Join Accqui for free" }).first()).toHaveAttribute("href", "https://rewards.accqui.com/auth/signup?next=/app");
  await page.locator("summary", { hasText: "How do I earn rewards from my rent?" }).click(); await expect(page.getByText("1 point for each whole £1", { exact: false })).toBeVisible(); await context.close();
});
test("Rewards has no Events pricing demo, catalogue, poster request or WebGL ticket", async ({ page }) => {
  const requests: string[] = []; page.on("request", request => requests.push(request.url())); await page.goto("/rewards");
  await expect(page.locator("#events, .rh-demo-ticket, .rh-event-card, .rh-world canvas")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/\bEvents\b|booking fee/); await expect(page.locator(".rh-policy-note")).toContainText("1,500");
  expect(requests.filter(url => /accqui-nightlife|\/events(?:[/?]|$)/.test(url))).toEqual([]);
});
