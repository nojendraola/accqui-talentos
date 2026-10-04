import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("policy centre is keyboard accessible and has seven policies plus company information", async ({ page }, testInfo) => {
  await page.goto("/legal");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Know where");
  await page.keyboard.press("Tab"); await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter"); await expect(page.locator("#legal-main")).toBeFocused();
  await expect(page.locator(".legal-card")).toHaveCount(8);
  await expect(page.locator("body")).not.toContainText("708 Daniels House");
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(result.violations).toEqual([]);
  await page.getByRole("heading", { level: 1 }).click();
  const screenshotPath = testInfo.outputPath("policy-centre.png");
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await testInfo.attach("policy-centre", {
    path: screenshotPath,
    contentType: "image/png",
  });
});
for (const slug of ["marketing", "company-information", "privacy", "terms", "cookies", "refunds", "accessibility", "content-standards"]) {
  test(`${slug} displays review status and passes public accessibility checks`, async ({ page }) => {
    await page.goto(`/legal/${slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByLabel("Policy review status")).toBeVisible();
    if (slug === "company-information") {
      await expect(page.locator("body")).toContainText("708 Daniels House");
      await expect(page.locator("body")).toContainText("17247422");
      await expect(page.locator("body")).toContainText("ZC164267");
    } else {
      await expect(page.locator("body")).not.toContainText("708 Daniels House");
    }
    expect(await page.locator("body").evaluate((el) => el.scrollWidth <= window.innerWidth)).toBe(true);
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(result.violations).toEqual([]);
  });
}
test("legacy Accept all grants nothing; notice can be saved and reset", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("accqui_talentos_cookie_consent", JSON.stringify({ accepted: true, at: Date.now() })));
  await page.goto("/cookies");
  await expect(page.getByRole("button", { name: "Accept all" })).toHaveCount(0);
  await page.getByRole("button", { name: "Keep essential only" }).click();
  await expect(page.getByRole("status")).toContainText("No optional tracking was enabled");
  await page.reload(); await expect(page.getByText("Notice acknowledgement: saved on this device")).toBeVisible();
  await page.getByRole("button", { name: "Reset notice" }).click();
  await expect(page.getByText("Notice acknowledgement: not saved")).toBeVisible();
});
test("blocked browser storage does not break settings or dismissing notice", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, "localStorage", { get() { throw new DOMException("blocked", "SecurityError"); } }); });
  await page.goto("/cookies");
  await page.getByRole("button", { name: "Keep essential only" }).click();
  await expect(page.getByRole("status")).toContainText("Storage is blocked");
  await expect(page.getByLabel("Essential storage information")).toHaveCount(0);
  await page.getByRole("button", { name: "Reset notice" }).click();
  await expect(page.getByRole("status")).toContainText("could not reset");
  await expect(page.getByLabel("Essential storage information")).toBeVisible();
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByLabel("Essential storage information")).toHaveCount(0);
});
test("reset reopens the notice after Got it", async ({ page }) => {
  await page.goto("/cookies");
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByLabel("Essential storage information")).toHaveCount(0);
  await page.getByRole("button", { name: "Reset notice" }).click();
  await expect(page.getByLabel("Essential storage information")).toBeVisible();
});
test("failed preference removal does not announce reset success", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("accqui_rewards_essential_notice", JSON.stringify({ version: "2026-10-01", kind: "notice-only", at: Date.now() })); Storage.prototype.removeItem = () => { throw new DOMException("blocked", "SecurityError"); }; });
  await page.goto("/cookies");
  await page.getByRole("button", { name: "Reset notice" }).click();
  await expect(page.getByRole("status")).toContainText("could not reset");
  await expect(page.getByText("Notice acknowledgement: saved on this device")).toBeVisible();
});
test("draft policies do not insert a consent step into sign-in or sign-up", async ({ page }) => {
  await page.goto("/auth/signin?next=%2Fapp%2Freferrals");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Sign in");
  const signup = page.getByRole("link", { name: "Sign up", exact: true });
  await expect(signup).toHaveAttribute("href", "/auth/signup?next=%2Fapp%2Freferrals");
  await signup.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Create");
  await expect(page.getByRole("checkbox", { name: /promotional/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Sign in", exact: true }).first()).toHaveAttribute("href", "/auth/signin?next=%2Fapp%2Freferrals");
});
