import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The real local Next shell is exercised without accounts or financial fixtures.
// Main owns project integration: preview UI cases belong to rewards-preview*
// projects; signed-out cases belong to the regular (preview-disabled) project.
// No route fulfilment, Auth mock, live backend or ledger evidence is claimed.
const paths = [
  "/admin/rewards", "/admin/rewards/partners", "/admin/rewards/offers",
  "/admin/rewards/rent", "/admin/rewards/ledger", "/admin/rewards/redemptions",
  "/admin/rewards/members", "/admin/rewards/messages",
  "/admin/rewards/audit", "/admin/rewards/economics", "/admin/rewards/evidence-holds",
] as const;
const archivedEventsPath = "/admin/rewards/events";

function isPreviewProject(name: string) {
  return name.startsWith("rewards-preview");
}

test.beforeEach(async ({ baseURL }) => {
  expect(baseURL, "Run only against an explicitly configured local server").toBeTruthy();
  expect(["localhost", "127.0.0.1", "[::1]"]).toContain(new URL(baseURL!).hostname);
});

async function expectActiveDestination(page: Page, path: string) {
  const sidebar = page.locator(".rw-sidebar").getByRole("navigation", { includeHidden: true });
  await expect(sidebar.locator(`a[href="${archivedEventsPath}"]`)).toHaveCount(0);
  await expect(sidebar).not.toContainText(/\bevents\b/i);
  await expect(sidebar.locator('a[aria-current="page"]')).toHaveCount(1);
  await expect(sidebar.locator('a[aria-current="page"]')).toHaveAttribute("href", path);
  for (const other of paths.filter((candidate) => candidate !== path)) {
    const link = sidebar.locator(`a[href="${other}"]`);
    await expect(link).toHaveCount(1);
    await expect(link).not.toHaveAttribute("aria-current", "page");
  }
}

async function expectNoOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )).toBeLessThanOrEqual(1);
}

test.describe("Rewards Daily signed-out boundary", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(isPreviewProject(testInfo.project.name), "Requires a preview-disabled local server.");
  });

  for (const path of paths) {
    test(`does not expose workspace data to a signed-out request: ${path}`, async ({ request, baseURL }) => {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status()).toBe(307);
      const target = new URL(response.headers().location, baseURL);
      expect(target.origin).toBe(new URL(baseURL!).origin);
      expect(target.username).toBe("");
      expect(target.password).toBe("");
      expect(target.pathname).toBe("/auth/signin");
      expect([...target.searchParams]).toEqual([["next", path]]);
      expect(target.hash).toBe("");
      // Redirect hints legitimately contain the requested path; the protected
      // workspace markup must still be absent.
      expect(await response.text()).not.toContain("rw-shell");
    });
  }
});

// This boundary also runs against both development-preview projects. Preview
// access must not restore the retired route or reach protected workspace markup.
test("archived Events workspace stays unavailable in every local project", async ({ request }) => {
  const response = await request.get(archivedEventsPath, { maxRedirects: 0 });
  expect(response.status(), archivedEventsPath).toBe(404);
  expect(response.headers()["cache-control"], archivedEventsPath).toContain("no-store");
  expect(response.headers()["set-cookie"], archivedEventsPath).toBeUndefined();
  expect(response.headers().location, archivedEventsPath).toBeUndefined();
  const body = await response.text();
  expect(JSON.parse(body), archivedEventsPath).toEqual({ error: "not_found" });
  expect(body, archivedEventsPath).not.toContain("rw-shell");
  expect(body, archivedEventsPath).not.toContain("rw-main");
});

test.describe("Rewards Daily development preview", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(!isPreviewProject(testInfo.project.name), "Requires the development-only rewards-preview server.");
  });

  for (const path of paths) {
    test(`isolates the active navigation item: ${path}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.locator(".rw-shell")).toBeVisible();
      await expect(page.locator(".rw-main").getByRole("heading", { level: 1 })).toBeVisible();
      await expectActiveDestination(page, path);
      await expectNoOverflow(page);
    });
  }

  test("updates active state after client navigation and browser history", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/admin/rewards");
    await page.locator('.rw-sidebar a[href="/admin/rewards/partners"]').click();
    await expect(page).toHaveURL(/\/admin\/rewards\/partners$/);
    await expectActiveDestination(page, "/admin/rewards/partners");
    await page.locator('.rw-sidebar a[href="/admin/rewards/offers"]').click();
    await expect(page).toHaveURL(/\/admin\/rewards\/offers$/);
    await expectActiveDestination(page, "/admin/rewards/offers");
    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/rewards\/partners$/);
    await expectActiveDestination(page, "/admin/rewards/partners");
  });

  test("preview shell does not grant an authenticated Rewards API read", async ({ request }) => {
    const response = await request.get("/api/rewards/overview");
    expect([401, 503]).toContain(response.status());
    expect(response.headers()["cache-control"]).toContain("private");
    expect(response.headers()["cache-control"]).toContain("no-store");
    const body = await response.json();
    expect(["rewards_authentication_required", "rewards_unavailable"]).toContain(body.code);
    expect(body).not.toHaveProperty("balance");
    expect(body).not.toHaveProperty("activity");
    expect(body).not.toHaveProperty("partners");
  });

  test("hold workspace stays explicitly off without invented queue records", async ({ page }) => {
    await page.goto("/admin/rewards/evidence-holds");
    const main = page.locator(".rw-main");
    await expect(main.getByRole("heading", { name: "Evidence hold controls are switched off" })).toBeVisible();
    await expect(main).toContainText("No queue reader or hold action was attempted.");
    await expect(main.locator("form")).toHaveCount(0);
    await expectActiveDestination(page, "/admin/rewards/evidence-holds");
    await expectNoOverflow(page);
  });

  test("backend unavailability does not resurrect legacy invented totals", async ({ page }) => {
    await page.goto("/admin/rewards");
    const main = page.locator(".rw-main");
    await expect(main).toBeVisible();
    await expect(main).not.toContainText("84,250");
    await expect(main).not.toContainText("97.9% completed");
    await expect(main).not.toContainText("£421");
    await expect(main).not.toContainText("3 awaiting review");
    await expect(main).not.toContainText("14 published");
  });

  for (const width of [320, 390, 768, 1440]) {
    test(`fits the workspace at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/admin/rewards");
      await expect(page.locator(".rw-main")).toBeVisible();
      await expectNoOverflow(page);
    });
  }

  test("mobile navigation opens with the keyboard and Escape returns focus", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/rewards");
    const toggle = page.locator(".rw-mobile-toggle");
    await expect(toggle).toHaveAccessibleName(/\S/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const controlledId = await toggle.getAttribute("aria-controls");
    expect(controlledId).toBeTruthy();
    const panel = page.locator(`[id="${controlledId}"]`);
    await expect(panel).not.toBeInViewport();
    await toggle.focus();
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("navigation")).toBeVisible();
    await expectNoOverflow(page);
    await expect.poll(() => panel.evaluate((element) => element.contains(document.activeElement)),
      { message: "Opening a drawer before the toggle in DOM order must make its controls keyboard-reachable" },
    ).toBe(true);
    await panel.locator('a[href="/admin/rewards/partners"]').focus();
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel).not.toBeInViewport();
    await expect(toggle).toBeFocused();
  });

  test("closed mobile navigation cannot intercept keyboard focus", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/rewards");
    const toggle = page.locator(".rw-mobile-toggle");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: /skip to (workspace|(main )?content)/i })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(toggle).toBeFocused();
  });

  test("mobile links navigate with the keyboard and close the menu", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/rewards");
    const toggle = page.locator(".rw-mobile-toggle");
    await toggle.focus();
    await toggle.press("Space");
    const partners = page.locator('.rw-sidebar a[href="/admin/rewards/partners"]');
    await expect(partners).toBeVisible();
    await partners.focus();
    await expect(partners).toBeFocused();
    await partners.press("Enter");
    await expect(page).toHaveURL(/\/admin\/rewards\/partners$/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expectActiveDestination(page, "/admin/rewards/partners");
    await expectNoOverflow(page);
  });

  test("skip link moves keyboard focus into the main content", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/admin/rewards");
    const skip = page.getByRole("link", { name: /skip to (workspace|(main )?content)/i });
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
  });

  test("tool search supports keyboard opening, filtering, focus containment and recovery", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/admin/rewards");
    const trigger = page.getByRole("button", { name: /jump to a tool/i });
    await trigger.focus();
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Find a workspace tool" });
    await expect(dialog).toBeVisible();
    const input = dialog.getByRole("textbox", { name: "Find a workspace tool" });
    await expect(input).toBeFocused();
    await input.fill("members");
    const members = dialog.getByRole("link", { name: "Members", exact: true });
    await expect(dialog.getByRole("link")).toHaveCount(1);
    await expect(members).toHaveAttribute("href", "/admin/rewards/members");
    await input.press("Shift+Tab");
    await expect(members).toBeFocused();
    await members.press("Tab");
    await expect(input).toBeFocused();
    await input.fill("no-matching-workspace-tool");
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await expect(dialog).toContainText("No matching tools");
    await input.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("reduced motion suppresses shell transitions and animations", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/rewards");
    await page.locator(".rw-mobile-toggle").click();
    const moving = await page.locator(".rw-shell").evaluate((shell) => {
      const selectors = ".rw-sidebar, .rw-main, .rw-mobile-toggle, a, button";
      return [shell, ...shell.querySelectorAll(selectors)].flatMap((element) => {
        const style = getComputedStyle(element);
        const seconds = (value: string) => value.split(",").map((part) =>
          parseFloat(part) * (part.trim().endsWith("ms") ? 0.001 : 1),
        );
        const transition = seconds(style.transitionDuration).some((duration) => duration > 0.001);
        const animation = style.animationName !== "none" &&
          seconds(style.animationDuration).some((duration) => duration > 0.001);
        return transition || animation ? [element.className] : [];
      });
    });
    expect(moving).toEqual([]);
    await expectNoOverflow(page);
  });

  test("desktop and open mobile shell pass automated accessibility checks", async ({ page }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/admin/rewards");
      if (width === 390) await page.locator(".rw-mobile-toggle").click();
      const result = await new AxeBuilder({ page }).include(".rw-shell")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(result.violations).toEqual([]);
    }
  });
});
