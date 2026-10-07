import { test, expect } from "@playwright/test";

test.describe("Rent Rewards and Events homepage", () => {
  test("presents the new proposition and primary journeys", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: /Rent paid\.\s*Life opens up\./i,
      }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Accqui home" }),
    ).toHaveAttribute("href", "/");
    await expect(
      page.getByRole("link", { name: "Join free", exact: true }).first(),
    ).toHaveAttribute("href", "https://rewards.accqui.com/auth/signup?next=/app");
    await expect(
      page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Sign in", exact: true }),
    ).toHaveAttribute("href", "https://rewards.accqui.com/auth/signin?next=/app");
    await expect(
      page.getByRole("link", { name: "Rent rewards", exact: true }).first(),
    ).toHaveAttribute("href", "https://rewards.accqui.com/rent-rewards");
    await expect(
      page.getByRole("link", { name: "Explore events", exact: true }).first(),
    ).toHaveAttribute("href", "/events");
    await expect(
      page.getByRole("link", { name: "For businesses", exact: true }).first(),
    ).toHaveAttribute("href", "https://rewards.accqui.com/partners");
  });

  test("contains the complete decision journey", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator("#how-it-works")).toBeVisible();
    await expect(page.locator("#events")).toBeVisible();
    await expect(page.locator("#about")).toBeVisible();
    await expect(page.locator(".rh-demo-ticket__total")).toContainText(
      "£19.00",
    );
    await expect(
      page.getByRole("heading", { name: /Fair questions\.\s*Straight answers\./ }),
    ).toBeVisible();
  });

  test("does not expose fabricated event inventory when no live service is configured", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(
      page.locator('[data-event-catalogue="not-connected"]'),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "The events are coming. The booking fee isn’t.",
      }),
    ).toBeVisible();
    await expect(page.locator(".rh-event-card")).toHaveCount(0);
  });

  test("answers FAQs with native accessible disclosure controls", async ({
    page,
  }) => {
    await page.goto("/");
    const question = page.locator("summary", {
      hasText: "How do points work with event tickets?",
    });
    const disclosure = page.locator("details").filter({ has: question });
    const answer = disclosure.locator("p");
    await expect(answer).toBeHidden();
    await question.focus();
    await question.press("Enter");
    await expect(disclosure).toHaveAttribute("open", "");
    await expect(answer).toBeVisible();
    await expect(answer).toContainText("published event and its checkout explicitly offer them");
    await expect(answer).toContainText("apply confirmed, available points");
    await expect(answer).toContainText("final cash price before confirming");
    await expect(answer).toContainText("Each event has its own minimum cash price");
    await expect(answer).toContainText("an example, not a promise of availability");
    await question.press("Enter");
    await expect(answer).toBeHidden();
  });

  test("removes decorative motion when reduced motion is requested", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    await expect(
      page.getByRole("link", { name: "Join free", exact: true }).first(),
    ).toHaveCSS("transition-duration", "0s");
  });

  test("keeps the former public homepage preserved but unrouted", async ({
    page,
    request,
  }) => {
    await page.goto("/");

    await expect(
      page.getByText("Renting in Britain is broken.", { exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".play-hero")).toHaveCount(0);
    expect((await request.get("/legacy-homepage")).status()).toBe(404);
  });

  test("footer contains active product, partner and legal links", async ({
    page,
  }) => {
    await page.goto("/");
    const footer = page.locator(".rh-footer");
    await expect(
      footer.getByRole("link", { name: "Rent rewards", exact: true }),
    ).toHaveAttribute("href", "https://rewards.accqui.com/rent-rewards");
    await expect(footer.getByRole("link", { name: "Events" })).toHaveAttribute(
      "href",
      "/events",
    );
    await expect(
      footer.getByRole("link", { name: "For businesses" }),
    ).toHaveAttribute("href", "https://rewards.accqui.com/partners");
    await expect(footer.getByRole("link", { name: "Careers" })).toHaveAttribute(
      "href",
      "/careers",
    );
    await expect(footer.getByRole("link", { name: "Privacy" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    await expect(
      footer.getByRole("link", { name: "Get in touch" }),
    ).toHaveAttribute("href", "mailto:hello@accqui.com");
  });
});

test.describe("Shared public navigation", () => {
  for (const path of ["/heard", "/privacy"]) {
    test(`${path} exposes only the active platform journeys`, async ({
      page,
    }) => {
      await page.goto(path);
      const nav = page.getByRole("navigation", { name: "Site navigation" });
      await expect(nav).toBeVisible();
      await expect(
        nav.getByRole("link", { name: "Accqui home" }),
      ).toHaveAttribute("href", "/");
      await expect(
        nav.getByRole("link", { name: "Renter reviews" }),
      ).toHaveAttribute("href", "/review");
      await expect(nav.getByRole("link", { name: "Rewards", exact: true })).toHaveAttribute(
        "href",
        "https://rewards.accqui.com/rent-rewards",
      );
      await expect(nav.getByRole("link", { name: "Events", exact: true })).toHaveAttribute("href", "/events");
      await expect(nav.getByRole("link", { name: "For partners" })).toHaveAttribute("href", "https://rewards.accqui.com/partners");
      await expect(nav.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/signin?next=/portal");
      await expect(nav.getByRole("link", { name: "Careers" })).toHaveAttribute(
        "href",
        "/careers",
      );
    });
  }
});

test.describe("Paused product routes", () => {
  for (const path of ["/community", "/feedback", "/beta"]) {
    test(`${path} redirects out of the active product`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(path === "/beta" ? /\/review$/ : /\/$/);
    });
  }
});
