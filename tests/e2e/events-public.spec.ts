import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const EVENT = "sample-northern-quarter-live";

test.describe("Public Events website", () => {
  test("visitors can discover an event without signing in", async ({ page }) => {
    const response = await page.goto("/events");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: /Find your next good night/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /Northern Quarter Live/ })).toBeVisible();
    await expect(page.getByText("No booking fee").first()).toBeVisible();
  });

  test("event detail hands purchase into guest checkout", async ({ page }) => {
    await page.goto(`/events/${EVENT}`);
    await expect(page.getByRole("heading", { name: "Northern Quarter Live" })).toBeVisible();
    await expect(page.getByText("£12.00")).toBeVisible();
    await expect(page.getByText(/79 of 120 Accqui tickets remaining/)).toBeVisible();
    await expect(page.getByRole("link", { name: /Book tickets/ }))
      .toHaveAttribute("href", `/events/${EVENT}/book`);
  });

  test("guest checkout requires name, email, mobile and terms", async ({ page }) => {
    await page.goto(`/events/${EVENT}/book`);
    await expect(page.getByRole("heading", { name: /Book your tickets/i })).toBeVisible();
    await expect(page.getByLabel("Full name")).toHaveAttribute("required", "");
    await expect(page.getByLabel("Email address")).toHaveAttribute("required", "");
    await expect(page.getByLabel("Mobile number")).toHaveAttribute("required", "");
    await expect(page.getByLabel(/I agree to the event entry conditions/)).toHaveAttribute("required", "");
    await expect(page.getByText("No Accqui account is required.")).toBeVisible();
  });

  test("navigation reaches Events, Rent Rewards and customer tickets", async ({ page }) => {
    await page.goto("/events");
    const navigation = page.getByRole("navigation", { name: "Events navigation" });
    await expect(navigation.getByRole("link", { name: "Events", exact: true })).toHaveAttribute("href", "/events");
    await expect(navigation.getByRole("link", { name: "Rent Rewards" })).toHaveAttribute("href", "/rent-rewards");
    await expect(navigation.getByRole("link", { name: "Discover" })).toHaveAttribute("href", "/discover");
    await expect(navigation.getByRole("link", { name: "Account tickets" })).toHaveAttribute("href", "/app/events/tickets");
  });

  test("mobile public pages do not overflow horizontally", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/events", `/events/${EVENT}`, `/events/${EVENT}/book`]) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} horizontal overflow`).toBeLessThanOrEqual(1);
    }
  });

  test("mobile site navigation keeps every public destination reachable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/privacy");
    const navigation = page.getByRole("navigation", { name: "Site navigation" });
    await expect(navigation.getByRole("link", { name: "Rent Rewards" })).toBeVisible();
    await expect(navigation.getByRole("link", { name: "Events" })).toBeVisible();
    await expect(navigation.getByRole("link", { name: "For partners" })).toBeVisible();
    await expect(navigation.getByRole("link", { name: "Careers" })).toBeVisible();

    await page.goto("/");
    const homeNavigation = page.getByRole("navigation", { name: "Main navigation" });
    await expect(homeNavigation.getByRole("link", { name: "Rent Rewards" })).toBeVisible();
    await expect(homeNavigation.getByRole("link", { name: "Discover" })).toBeVisible();
    await expect(homeNavigation.getByRole("link", { name: "Events" })).toBeVisible();
    await expect(homeNavigation.getByRole("link", { name: "Join free" })).toBeVisible();
  });

  test("an unknown public event is a real 404", async ({ page }) => {
    const response = await page.goto("/events/does-not-exist");
    expect(response?.status()).toBe(404);
  });

  test("animated customer surfaces have no critical or serious accessibility violations", async ({ page }) => {
    for (const path of ["/", "/rent-rewards", "/discover", "/partners", "/events", `/events/${EVENT}/book`]) {
      await page.goto(path);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const failing = results.violations.filter((violation) =>
        violation.impact === "critical" || violation.impact === "serious"
      );
      expect(failing, `${path}: ${failing.map((violation) => violation.id).join(", ")}`).toEqual([]);
    }
  });
});
