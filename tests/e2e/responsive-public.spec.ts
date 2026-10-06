// Responsive smoke test for public routes.
//
// Pins items 4.1-4.4, 22a, 22c, 22d-e from the QA matrix:
//   - No horizontal scroll at 360px, 390px, 768px, 1024px, 1440px
//   - Cookie banner fits within viewport on narrowest size
//   - Body / viewport width contract is preserved across breakpoints
//
// We assert no overflow by checking document.documentElement.scrollWidth
// against the viewport width — if anything exceeds it, the page has
// horizontal scroll. This catches the most common responsive break.
//
// Signed-in routes (/portal, /admin) are NOT covered here — they need
// real auth. Their topbar wrapping at 360px is M7 in the manual sheet.

import { test, expect, type Page } from "@playwright/test";

const VIEWPORTS = [
  { name: "320 (small mobile)", width: 320, height: 740 },
  { name: "360 (iPhone SE)", width: 360, height: 740 },
  { name: "390 (iPhone 14)", width: 390, height: 844 },
  { name: "768 (iPad portrait)", width: 768, height: 1024 },
  { name: "1024 (laptop)", width: 1024, height: 768 },
  { name: "1440 (desktop)", width: 1440, height: 900 },
];

const PUBLIC_ROUTES = [
  "/",
  "/rent-rewards",
  "/events",
  "/review",
  "/careers",
  "/join/apply",
  "/auth/signin",
  "/story",
  "/heard",
  "/privacy",
] as const;

const PAGE_HEADINGS: Record<(typeof PUBLIC_ROUTES)[number], string> = {
  "/": "Rent paid. Life opens up.",
  "/rent-rewards": "Rent paid. Something back.",
  "/events": "Find the night. Skip the fee.",
  "/review": "Review your rent. Shape what gets built.",
  "/careers": "Build technology for a system that forgot the renter.",
  "/join/apply": "First things first.",
  "/auth/signin": "Sign in to Accqui",
  "/story": "Have you rented in the UK?",
  "/heard": "What we heard.",
  "/privacy": "How we handle your data.",
};

function cookieNotice(page: Page) {
  return page
    .getByRole("region", { name: "Cookie consent", exact: true })
    .or(page.getByRole("complementary", { name: "Essential storage information", exact: true }));
}

async function expectPublicPageReady(page: Page, path: (typeof PUBLIC_ROUTES)[number]) {
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(page.getByRole("heading", { name: PAGE_HEADINGS[path], exact: true })).toBeVisible();
  // Both notices are hidden during SSR and appear after hydration in a fresh
  // browser context. Include their real layout in every overflow measurement.
  await expect(cookieNotice(page)).toBeVisible();

  if (path === "/rent-rewards") {
    await expect(page.getByRole("heading", { name: "Live partners and offers.", exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Search partners", exact: true })).toBeVisible();
    await expect(page.locator(".market-partner-card")).toHaveCount(16);
    await expect(page.locator(".market-result-count")).toHaveText("16 places");
    await expect(page.getByRole("heading", { name: "It might as well bring something back.", exact: true })).toBeVisible();
  } else if (path === "/auth/signin") {
    await expect(page.getByRole("textbox", { name: "Email", exact: true })).toBeVisible();
  } else if (path === "/join/apply") {
    // The opening flow screen animates in from a horizontal offset.
    await expect(page.locator(".play-flow__screen")).toHaveCSS("opacity", "1");
    await expect(page.locator(".play-flow__screen")).toHaveCSS("transform", "none");
  }

  // Font metrics affect wrapping. Wait for font layout and a painted frame,
  // independent of lazy images, prefetches and other background requests.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function expectNoHorizontalOverflow(page: Page, path: string, width: number) {
  // Tolerance: 1px sub-pixel render diff is harmless. We assert
  // scrollWidth doesn't exceed viewport width by more than 1px.
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth - doc.clientWidth;
  });
  expect(
    overflow,
    `${path} at ${width}px overflows horizontally by ${overflow}px`,
  ).toBeLessThanOrEqual(1);
}

for (const vp of VIEWPORTS) {
  test.describe(`Public routes at ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    for (const path of PUBLIC_ROUTES) {
      test(`${path} has no horizontal overflow`, async ({ page }) => {
        const response = await page.goto(path, { waitUntil: "domcontentloaded" });
        expect(response?.ok(), `${path} returns a successful document`).toBe(true);
        await expectPublicPageReady(page, path);
        await expectNoHorizontalOverflow(page, path, vp.width);
      });
    }
  });
}

test.describe("Cookie banner at 360px", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("banner does not overflow the right viewport edge", async ({
    page,
  }) => {
    // Notice acknowledgements live in localStorage, rather than cookies.
    await page.addInitScript(() => localStorage.clear());
    await page.context().clearCookies();
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expectPublicPageReady(page, "/");

    const banner = cookieNotice(page);
    const bb = await banner.boundingBox();
    expect(bb, "banner has no bounding box").not.toBeNull();
    if (bb) {
      // banner.right (x + width) must be <= viewport width (with 1px slack).
      expect(bb.x + bb.width).toBeLessThanOrEqual(361);
    }
  });
});

test.describe("Rent Rewards render readiness at 1440px", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("content and overflow checks complete while partner logos are pending", async ({ page }) => {
    let releaseLogos!: () => void;
    const logosReleased = new Promise<void>((resolve) => { releaseLogos = resolve; });
    let pendingLogos = 0;
    await page.route("**/partner-logos/*.png", async (route) => {
      pendingLogos += 1;
      await logosReleased;
      pendingLogos -= 1;
      await route.continue();
    });

    try {
      const logoRequested = page.waitForRequest("**/partner-logos/*.png");
      await page.goto("/rent-rewards", { waitUntil: "domcontentloaded" });
      await page.locator(".market-partner-card").first().scrollIntoViewIfNeeded();
      await logoRequested;
      await expectPublicPageReady(page, "/rent-rewards");
      await expectNoHorizontalOverflow(page, "/rent-rewards", 1440);
      expect(pendingLogos, "logo requests remain pending after the UI checks").toBeGreaterThan(0);
    } finally {
      releaseLogos();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
});
