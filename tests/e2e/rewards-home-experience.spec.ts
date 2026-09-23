import { expect, test } from "@playwright/test";

test("ticket illustration responds to keyboard without changing the booking fee", async ({
  page,
}) => {
  await page.goto("/");
  const toggle = page.getByRole("switch", {
    name: "Apply 1,000 example points",
  });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".rh-demo-ticket__total")).toContainText("£19.00");
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".rh-demo-ticket__total")).toContainText("£24.00");
  await expect(page.locator(".rh-zero")).toHaveText("£0.00");
  await page.keyboard.press("Space");
  await expect(page.locator(".rh-demo-ticket__total")).toContainText("£19.00");
  await expect(page.locator(".rh-ticket-demo__disclaimer")).toContainText(
    "not an event for sale",
  );
});

test("motion can be paused and pointer tilt resets when paused", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pause page animations" }).click();
  await expect(page.locator(".rewards-home")).toHaveAttribute(
    "data-motion",
    "paused",
  );
  await expect(page.locator(".rh-member-card")).toHaveCSS(
    "animation-play-state",
    "paused",
  );
  await expect(page.locator(".rh-sculpture__depth")).toHaveCSS(
    "transform",
    "none",
  );
  await page.getByRole("button", { name: "Resume page animations" }).click();
  await expect(page.locator(".rewards-home")).toHaveAttribute(
    "data-motion",
    "playing",
  );
});

test("reduced motion disables decorative movement and leaves content visible", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator(".rh-member-card")).toHaveCSS(
    "animation-name",
    "none",
  );
  await expect(page.locator(".rh-sculpture__depth")).toHaveCSS(
    "transform",
    "none",
  );
  await expect(
    page.getByRole("button", { name: "Pause page animations" }),
  ).toBeHidden();
  await expect(
    page.getByRole("heading", {
      name: /Your rent\.\s*Your rewards\.\s*Your business\./,
    }),
  ).toBeVisible();
});

test("mobile navigation closes with Escape and after an anchor selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Open navigation" });
  await menu.click();
  await expect(page.locator("#rh-mobile-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#rh-mobile-menu")).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await page
    .locator("#rh-mobile-menu")
    .getByRole("link", { name: "Events · £0 booking fee" })
    .click();
  await expect(page.locator("#rh-mobile-menu")).toHaveCount(0);
  await expect(page).toHaveURL(/#events$/);
});

test("the core page and native FAQ work without JavaScript", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(baseURL ?? "http://localhost:3000");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Join Accqui for free" }).first(),
  ).toHaveAttribute("href", "/auth/signup?next=/app");
  await page
    .locator("summary", { hasText: "Are booking fees really £0?" })
    .click();
  await expect(
    page.getByText("Yes. Accqui adds no booking fee.", { exact: false }),
  ).toBeVisible();
  await context.close();
});

test("uses one editorial type system and explains the booking-fee distinction", async ({
  page,
}) => {
  await page.goto("/");
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(/Rent paid\.\s*Plans made\./);
  await expect(heading).toHaveCSS("font-family", /Archivo/i);
  await expect(page.locator(".rh-hero__image")).toHaveCSS(
    "position",
    "relative",
  );
  await expect
    .poll(() =>
      page
        .locator(".rh-hero__image img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect(page.locator(".rh-demo-ticket__total")).toHaveCSS(
    "font-family",
    /Archivo/i,
  );
  await expect(page.locator(".rewards-home em")).toHaveCount(0);
  await expect(page.locator(".rh-fee-question")).toContainText("£1.20 or £2.");
  await expect(
    page.getByRole("heading", { name: "Why pay a booking fee?" }),
  ).toBeVisible();
  await expect(page.locator(".rh-events__note")).toHaveText(
    "£0 Accqui booking fee. With or without points.",
  );
});
