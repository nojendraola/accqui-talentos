// Events customer journey — browser coverage for the NEW screens.
//
// ── WHAT THIS SUITE IS FOR ──────────────────────────────────────────────────
// The existing e2e specs cover the public marketing and auth surfaces and say
// nothing about Events. This file is the Events-specific coverage: the journey
// from the customer Partners area, the live pricing totals, the My tickets
// visibility rule, the error/sold-out/closed states, and the development-only
// access guard.
//
// ── WHAT IT CANNOT PROVE ────────────────────────────────────────────────────
// Everything behind these screens is a fixture. These tests prove the UI
// behaves; they prove nothing about Cloud SQL, inventory concurrency,
// authorization, Stripe or the Rewards ledger, none of which exist yet. A
// passing run here is not evidence of integration.
//
// REQUIRES `EVENTS_PREVIEW_ENABLED=true` on the dev server. Without it the
// journey 404s by design, and the guard test below asserts exactly that
// behaviour from the opposite direction.

import { expect, test, type Page } from "@playwright/test";

const EVENT = "sample-northern-quarter-live"; // £12.00 regular, £10.00 floor
const SOLD_OUT = "sample-harvest-street-feast";
const SALES_CLOSED = "sample-autumn-poetry-night";

/** The banner text that must never be missing from a preview screen. */
const DEMO_BANNER = /Development preview — sample data only/;

async function dismissCookieBanner(page: Page) {
  const consent = page.getByRole("button", { name: /Essential only|Accept all/ }).first();
  if (await consent.count()) await consent.click({ timeout: 3000 }).catch(() => {});
}

test.describe("Events preview availability", () => {
  test("the journey is reachable when the preview flag is set", async ({ page }) => {
    const response = await page.goto("/app/events");
    // If this 404s, the dev server was started without EVENTS_PREVIEW_ENABLED.
    // That is the guard working, not a broken page — see the guard test below.
    expect(response?.status(), "start the dev server with EVENTS_PREVIEW_ENABLED=true").toBe(200);
    await expect(page.getByRole("heading", { name: "Events near you" })).toBeVisible();
  });

  test("every preview screen states that the data is not real", async ({ page }) => {
    for (const path of [
      "/app/events",
      `/app/events/${EVENT}`,
      `/app/events/${EVENT}/checkout?quantity=1&points=0`,
      "/app/events/tickets",
    ]) {
      await page.goto(path);
      await expect(page.getByText(DEMO_BANNER), `${path} must carry the demo banner`).toBeVisible();
    }
  });
});

test.describe("Entry from the customer Partners area", () => {
  test("the Partners area offers a way into Events", async ({ page }) => {
    // This is the journey's starting point. Without it, /app/events is only
    // reachable by typing a URL, which is not a journey.
    await page.goto("/app/discover");
    await dismissCookieBanner(page);
    const entry = page.getByRole("link", { name: /events? on sale/i });
    await expect(entry).toBeVisible();
    await entry.click();
    await expect(page).toHaveURL(/\/app\/events$/);
    await expect(page.getByRole("heading", { name: "Events near you" })).toBeVisible();
  });

  test("a customer can walk Partners → Events → detail → checkout → confirmation", async ({ page }) => {
    await page.goto("/app/discover");
    await dismissCookieBanner(page);
    await page.getByRole("link", { name: /events? on sale/i }).click();

    await page.getByRole("link", { name: /Northern Quarter Live/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`/app/events/${EVENT}`));
    await expect(page.getByRole("heading", { name: "Northern Quarter Live" })).toBeVisible();

    await page.getByRole("button", { name: "3", exact: true }).click();
    await page.getByRole("button", { name: "Maximum" }).click();

    await page.getByRole("link", { name: /Continue to checkout/ }).click();
    await expect(page).toHaveURL(/\/checkout/);
    await expect(page.getByRole("heading", { name: "Check your order" })).toBeVisible();

    await page.getByRole("link", { name: /Confirm \(sample — no payment\)/ }).click();
    await expect(page).toHaveURL(/\/confirmation/);
    await expect(page.getByText(/Sample order confirmed/)).toBeVisible();
  });
});

test.describe("Quantity and points totals", () => {
  test("three £12 tickets with the maximum points cost £30 and 1,200 points", async ({ page }) => {
    // The worked example from the product brief. 3 × £12 = £36; the £10 floor
    // allows £2 off each, so £6 total; 1,200 points buy exactly that £6.
    await page.goto(`/app/events/${EVENT}?quantity=3&points=1200`);
    const panel = page.getByRole("complementary", { name: "Choose your tickets" });
    await expect(panel.getByText("£36.00")).toBeVisible();
    // The discount shows twice — once in the summary, once per ticket line — so
    // assert the summary row rather than matching the text loosely.
    const discountRow = panel.locator(".ev-summary__row--discount");
    await expect(discountRow).toContainText("− £6.00");
    await expect(discountRow).toContainText("1,200");
    await expect(panel.locator(".ev-summary__total")).toContainText("£30.00");
  });

  test("each ticket carries its own frozen amount", async ({ page }) => {
    await page.goto(`/app/events/${EVENT}?quantity=3&points=1200`);
    const panel = page.getByRole("complementary", { name: "Choose your tickets" });
    for (const ordinal of [1, 2, 3]) {
      const line = panel.getByRole("listitem").filter({ hasText: `Ticket ${ordinal}` });
      await expect(line).toContainText("£10.00");
      await expect(line).toContainText("400 pts");
    }
  });

  test("an odd point cannot be spent", async ({ page }) => {
    // 401 in the URL must not become 401 spent. Two points buy one penny, so the
    // odd one is unusable; rounding up would spend a point the customer never
    // authorised. 400 applied, £10.00 due — the floor, not a penny under.
    await page.goto(`/app/events/${EVENT}?quantity=1&points=401`);
    const panel = page.getByRole("complementary", { name: "Choose your tickets" });
    await expect(panel.locator(".ev-points__value")).toContainText("400 points");
    await expect(panel.locator(".ev-summary__total")).toContainText("£10.00");
  });

  test("the points control cannot select an odd number at all", async ({ page }) => {
    // Structural, not advisory: a step of 2 means the slider has no odd
    // positions, so an odd request is not something the UI can even produce.
    await page.goto(`/app/events/${EVENT}?quantity=1&points=0`);
    await expect(page.locator("#ev-points")).toHaveAttribute("step", "2");
  });

  test("points that cannot be used are reported and not taken", async ({ page }) => {
    // Checkout is where an over-large request is visible: 2,470 available, but
    // one £12/£10 ticket can absorb only 400. The other 2,070 must be named as
    // unusable rather than quietly kept.
    await page.goto(`/app/events/${EVENT}/checkout?quantity=1&points=999999`);
    await expect(page.getByText(/2,070 of the points you chose could not be used/)).toBeVisible();
    await expect(page.getByText(/stay in your balance/)).toBeVisible();
  });

  test("the price floor holds even when the URL asks for far more points", async ({ page }) => {
    // A hand-edited URL must not buy a discount the floor forbids. The page
    // recomputes from the event's own price rather than trusting the query.
    await page.goto(`/app/events/${EVENT}/checkout?quantity=3&points=999999`);
    await expect(page.getByText("£30.00").first()).toBeVisible();
    await expect(page.getByText("£24.00")).toHaveCount(0);
  });

  test("changing quantity re-clamps the points to what the new basket can use", async ({ page }) => {
    await page.goto(`/app/events/${EVENT}?quantity=3&points=1200`);
    const panel = page.getByRole("complementary", { name: "Choose your tickets" });
    await page.getByRole("button", { name: "1", exact: true }).click();
    // One ticket can absorb at most 400 points, so the 1,200 must come down.
    await expect(panel.locator(".ev-points__value")).toContainText("400 points");
    await expect(panel.locator(".ev-summary__total")).toContainText("£10.00");
  });

  test("no booking fee is added anywhere in the flow", async ({ page }) => {
    for (const path of [
      `/app/events/${EVENT}?quantity=2&points=0`,
      `/app/events/${EVENT}/checkout?quantity=2&points=0`,
    ]) {
      await page.goto(path);
      await expect(page.getByText("Booking fee").first()).toBeVisible();
      await expect(page.getByText("None").first()).toBeVisible();
    }
  });
});

test.describe("My tickets visibility scope", () => {
  // The rule: visible inside the customer Partners/Events/booking/tickets
  // journey; absent from the homepage, global navigation and unrelated pages.
  const inJourney = ["/app/discover", "/app/events", `/app/events/${EVENT}`, "/app/events/tickets"];
  const outsideJourney = ["/", "/app", "/app/rewards", "/app/journeys", "/app/rent", "/partners"];

  for (const path of inJourney) {
    test(`is offered inside the journey: ${path}`, async ({ page }) => {
      await page.goto(path);
      await dismissCookieBanner(page);
      await expect(page.getByRole("link", { name: /My tickets/ })).toBeVisible();
    });
  }

  for (const path of outsideJourney) {
    test(`is absent outside the journey: ${path}`, async ({ page }) => {
      await page.goto(path);
      await dismissCookieBanner(page);
      await expect(page.getByRole("link", { name: /My tickets/ })).toHaveCount(0);
    });
  }

  test("leaving the journey removes it, with no sticky flag left behind", async ({ page }) => {
    // The failure this guards against is a "has visited Partners" boolean in a
    // cookie or localStorage: the shortcut would follow the customer onto
    // unrelated pages and stay there. Visiting deep in the journey first, then
    // navigating away, is what would expose such a flag.
    await page.goto("/app/events/tickets");
    await expect(page.getByRole("link", { name: /My tickets/ })).toBeVisible();
    await page.goto("/app/rewards");
    await dismissCookieBanner(page);
    await expect(page.getByRole("link", { name: /My tickets/ })).toHaveCount(0);
    await page.goto("/app");
    await expect(page.getByRole("link", { name: /My tickets/ })).toHaveCount(0);
  });
});

test.describe("Unavailable and error states", () => {
  test("a sold-out event says so and cannot be bought", async ({ page }) => {
    await page.goto(`/app/events/${SOLD_OUT}`);
    await expect(page.getByText(/Sold out\./)).toBeVisible();
    await expect(page.getByText(/allocation for this event has gone/)).toBeVisible();
    await expect(page.getByRole("link", { name: /Continue to checkout/ })).toHaveCount(0);
    await expect(page.getByText("Not on sale")).toBeVisible();
  });

  test("a closed event keeps existing tickets reachable", async ({ page }) => {
    await page.goto(`/app/events/${SALES_CLOSED}`);
    await expect(page.getByText(/Sales have closed/)).toBeVisible();
    await expect(page.getByRole("link", { name: "My tickets" }).first()).toBeVisible();
  });

  test("checking out an unavailable event refuses without charging", async ({ page }) => {
    await page.goto(`/app/events/${SOLD_OUT}/checkout?quantity=1&points=0`);
    await expect(page.getByText(/no longer available/)).toBeVisible();
    await expect(page.getByText(/Nothing has been charged and no points have been spent/)).toBeVisible();
  });

  test("an unknown event is a not-found, not a crash", async ({ page }) => {
    const response = await page.goto("/app/events/does-not-exist");
    expect(response?.status()).toBe(404);
  });

  test("the checkout screen states that no payment form is connected", async ({ page }) => {
    await page.goto(`/app/events/${EVENT}/checkout?quantity=1&points=0`);
    await expect(page.getByText(/No payment form is shown, because none is connected/)).toBeVisible();
  });
});

test.describe("Demo ticket credentials", () => {
  test("every ticket code is labelled not valid for entry", async ({ page }) => {
    await page.goto("/app/events/tickets");
    const codes = page.getByRole("img", { name: /not valid for entry/i });
    await expect(codes.first()).toBeVisible();
    const labels = page.getByText(/Sample image · not valid for entry/);
    // One label per ticket, and the count must match the codes on the page so a
    // credential can never appear without its warning.
    expect(await labels.count()).toBe(await codes.count());
  });

  test("tickets are grouped under their order", async ({ page }) => {
    await page.goto("/app/events/tickets");
    await expect(page.getByText(/Sample order ACQ-DEMO-0001/)).toBeVisible();
    await expect(page.getByText("Ticket 1 of 2")).toBeVisible();
    await expect(page.getByText("Ticket 2 of 2")).toBeVisible();
  });
});

test.describe("The approved design, held to in the real application", () => {
  // The clickable artifact approved on 15 September 2026 is a DESIGN REFERENCE.
  // These assertions are what keep the running application matching it, because
  // an artifact cannot fail a build and this can.

  test("uses the official Accqui logo asset, not a typed approximation", async ({ page }) => {
    // The design feedback was explicit: the official lockup, never text styled to
    // look like it. Asserting the asset path is what stops a later refactor
    // quietly replacing the image with a styled <span>.
    for (const path of ["/app/discover", "/app/events", "/app/events/tickets"]) {
      await page.goto(path);
      await dismissCookieBanner(page);
      const lockup = page.locator('header.ev-header img[src*="logo-lockup"]');
      await expect(lockup, `${path} must render the official lockup`).toBeVisible();
      const src = await lockup.getAttribute("src");
      expect(src).toMatch(/logo-lockup-(ink|paper)\.png/);
      // The asset must load, not 404 into a broken image.
      const natural = await lockup.evaluate((img: HTMLImageElement) => img.naturalWidth);
      expect(natural, "the logo asset must actually load").toBeGreaterThan(0);
    }
  });

  test("keeps the logo's natural proportions rather than distorting it", async ({ page }) => {
    await page.goto("/app/events");
    const box = await page.locator('header.ev-header img[src*="logo-lockup"]').boundingBox();
    expect(box).not.toBeNull();
    // 965:268 is the asset's natural ratio. A squashed logo is a brand defect
    // that no other test would notice.
    const ratio = box!.width / box!.height;
    expect(Math.abs(ratio - 965 / 268)).toBeLessThan(0.25);
  });

  test("the journey navigation offers the three approved destinations, in order", async ({ page }) => {
    await page.goto("/app/discover");
    await dismissCookieBanner(page);
    const links = page.locator("header.ev-header nav a");
    await expect(links).toHaveCount(3);
    await expect(links.nth(0)).toContainText("Partners");
    await expect(links.nth(1)).toContainText("Events");
    await expect(links.nth(2)).toContainText("My tickets");
  });

  test("every journey navigation target meets the 44px touch size", async ({ page }) => {
    // The approved prototype specified 44px targets. Asserted rather than
    // trusted, because a padding change elsewhere can quietly shrink them.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/events");
    await dismissCookieBanner(page);
    const links = page.locator("header.ev-header nav a");
    for (let i = 0; i < await links.count(); i += 1) {
      const box = await links.nth(i).boundingBox();
      expect(box!.height, `navigation target ${i} is too small to tap`).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe("Responsive layout", () => {
  for (const [name, width] of [["phone", 390], ["tablet", 768], ["desktop", 1440]] as const) {
    test(`no horizontal overflow at ${name} (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const path of [
        "/app/events",
        `/app/events/${EVENT}?quantity=3&points=1200`,
        `/app/events/${EVENT}/checkout?quantity=3&points=1200`,
        "/app/events/tickets",
      ]) {
        await page.goto(path);
        const overflows = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        );
        expect(overflows, `${path} overflows at ${width}px`).toBe(false);
      }
    });
  }
});
