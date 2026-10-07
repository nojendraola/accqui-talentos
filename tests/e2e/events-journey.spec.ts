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

    await page.getByRole("button", { name: "One more ticket" }).click();
    await page.getByRole("button", { name: "One more ticket" }).click();
    await expect(page.getByLabel("How many tickets?")).toHaveValue("3");
    await page.getByRole("button", { name: "Maximum" }).click();

    await page.getByRole("link", { name: /Continue to checkout/ }).click();
    await expect(page).toHaveURL(/\/checkout/);
    await expect(page.getByRole("heading", { name: "Check your order" })).toBeVisible();
    await expectRefundContactOnly(page);

    await page.getByRole("link", { name: /Confirm \(sample — no payment\)/ }).click();
    await expect(page).toHaveURL(/\/confirmation/);
    await expect(page.getByText(/Sample order confirmed/)).toBeVisible();
    await expectRefundContactOnly(page);

    await page.goto("/app/events/tickets");
    await expectRefundContactOnly(page);
  });
});

// Refunds and cancellations are handled manually: the pages say where to write
// and promise nothing about eligibility, amounts or timelines.
async function expectRefundContactOnly(page: Page) {
  const contact = page.getByTestId("events-refund-contact");
  await expect(contact).toBeVisible();
  await expect(contact).toHaveText("For refund or cancellation requests, please email support@accqui.com. Refund policy · Your statutory rights are unaffected.");
  await expect(contact.getByRole("link", { name: "support@accqui.com" })).toHaveAttribute("href", "mailto:support@accqui.com");
  const refundPolicy = contact.getByRole("link", { name: "Refund policy", exact: true });
  await expect(refundPolicy).toBeVisible();
  await expect(refundPolicy).toHaveAttribute("href", "/refunds");
  await expect(page.getByText(/what a refund would return|if a ticket is ever refunded/i)).toHaveCount(0);
}

test.describe("Quantity control and no per-person limit", () => {
  test("is one labelled number input with fewer/more buttons, not a row of buttons", async ({ page }) => {
    await page.goto(`/app/events/${EVENT}?quantity=1&points=0`);
    const input = page.getByLabel("How many tickets?");
    await expect(input).toHaveAttribute("type", "number");
    await expect(input).toHaveAttribute("min", "1");
    await expect(page.getByRole("button", { name: "2", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "One fewer ticket" })).toBeDisabled();
    await page.getByRole("button", { name: "One more ticket" }).click();
    await expect(input).toHaveValue("2");
    await expect(page).toHaveURL(/quantity=2(&|$)/);
  });

  test("offers the whole remaining allocation and states there is no per-person limit", async ({ page }) => {
    // Sample event: allocation 120, 41 sold -> 79 remaining; previously capped at 6.
    await page.goto(`/app/events/${EVENT}?quantity=79&points=0`);
    const input = page.getByLabel("How many tickets?");
    await expect(input).toHaveValue("79");
    await expect(input).toHaveAttribute("max", "79");
    await expect(page.getByText(/79 tickets left in Accqui.s allocation\. No per-person limit\./)).toBeVisible();
    await expect(page.getByText(/per account/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "One more ticket" })).toBeDisabled();
  });

  test("counts every press of + and − even when the page is slow to catch up", async ({ page }) => {
    // Regression, found by CI on 16 Sep 2026: two quick presses of + gave 2, not
    // 3, because each press read the quantity from the URL, which updates
    // asynchronously. Navigation data requests are slowed here so the race is
    // deterministic rather than dependent on how fast the machine is.
    await page.goto(`/app/events/${EVENT}?quantity=1&points=0`);
    await page.route(/[?&]_rsc=/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    const more = page.getByRole("button", { name: "One more ticket" });
    const input = page.getByLabel("How many tickets?");
    await more.click();
    await more.click();
    await more.click();
    await expect(input).toHaveValue("4");
    await expect(page).toHaveURL(/quantity=4(&|$)/, { timeout: 15_000 });
    await page.getByRole("button", { name: "One fewer ticket" }).click();
    await page.getByRole("button", { name: "One fewer ticket" }).click();
    await expect(input).toHaveValue("2");
    await expect(page).toHaveURL(/quantity=2(&|$)/, { timeout: 15_000 });
  });

  test("explains an out-of-range entry and keeps the last valid quantity", async ({ page }) => {
    await page.goto(`/app/events/${EVENT}?quantity=2&points=0`);
    const panel = page.getByRole("complementary", { name: "Choose your tickets" });
    const input = page.getByLabel("How many tickets?");
    await input.fill("500");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(panel.getByRole("alert")).toContainText("Enter a whole number from 1 to 79.");
    await expect(input).toHaveAttribute("aria-describedby", /ev-qty-error/);
    await expect(page).toHaveURL(/quantity=2(&|$)/);
    await input.blur();
    await expect(input).toHaveValue("2");
    await expect(panel.getByRole("alert")).toHaveCount(0);
  });

  test("shows the sample balance labelled, separately from what the order can use", async ({ page }) => {
    await page.goto(`/app/events/${EVENT}?quantity=1&points=0`);
    const panel = page.getByRole("complementary", { name: "Choose your tickets" });
    await expect(panel.getByText("Sample balance")).toBeVisible();
    await expect(panel.locator(".ev-points__facts")).toContainText("2,470 points");
    await expect(panel.locator(".ev-points__facts")).toContainText("Most this order can use400 points");
    const pill = page.locator(".rewards-points-pill");
    await expect(pill).toContainText("Sample");
    await expect(pill).toContainText("2,470");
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

  test("each ticket carries its own frozen amount, grouped when identical", async ({ page }) => {
    // Identical tickets are summarised as one row ("each") so a large basket
    // does not render one row per ticket; the per-ticket amount is unchanged.
    await page.goto(`/app/events/${EVENT}?quantity=3&points=1200`);
    const panel = page.getByRole("complementary", { name: "Choose your tickets" });
    const group = panel.getByRole("listitem").filter({ hasText: "Tickets 1–3" });
    await expect(group).toContainText("£10.00");
    await expect(group).toContainText("400 pts each");
  });

  test("an uneven discount shows which tickets carry the extra penny", async ({ page }) => {
    // 402 points = 201p over 3 tickets: 67p each, remainder 0 -> one group;
    // 404 points = 202p: 68p, 67p, 67p -> ticket 1 differs.
    await page.goto(`/app/events/${EVENT}?quantity=3&points=404`);
    const panel = page.getByRole("complementary", { name: "Choose your tickets" });
    await expect(panel.getByRole("listitem").filter({ hasText: "Ticket 1" })).toContainText("136 pts");
    await expect(panel.getByRole("listitem").filter({ hasText: "Tickets 2–3" })).toContainText("134 pts each");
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
    await page.getByLabel("How many tickets?").fill("1");
    await expect(page).toHaveURL(/quantity=1(&|$)/);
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

  test("a closed or ended event keeps existing tickets reachable without promising admission", async ({ page }) => {
    await page.goto(`/app/events/${SALES_CLOSED}`);
    const recovery = page.getByRole("status").filter({ hasText: /Ticket sales have closed\.|This event has finished\./ });
    await expect(recovery).toBeVisible();
    await expect(recovery.getByText(/Check issued tickets and their entry status/)).toBeVisible();
    await expect(recovery.getByRole("link", { name: "My tickets" })).toHaveAttribute("href", "/app/events/tickets");
    await expect(page.getByRole("link", { name: /Continue to checkout/ })).toHaveCount(0);
  });

  test("checking out an unavailable event refuses without charging", async ({ page }) => {
    await page.goto(`/app/events/${SOLD_OUT}/checkout?quantity=1&points=0`);
    await expect(page.getByText(/no longer available/)).toBeVisible();
    await expect(page.getByText(/Check any existing order before starting another booking/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to events", exact: true })).toHaveAttribute("href", "/app/events");
    await expect(page.locator("form")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /pay|reserve|confirm/i })).toHaveCount(0);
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
      const lockup = page.locator('header.ev-header img[src="/accqui-logo.svg"]');
      await expect(lockup, `${path} must render the official lockup`).toBeVisible();
      const src = await lockup.getAttribute("src");
      expect(src).toBe("/accqui-logo.svg");
      // The asset must load, not 404 into a broken image.
      const natural = await lockup.evaluate((img: HTMLImageElement) => img.naturalWidth);
      expect(natural, "the logo asset must actually load").toBeGreaterThan(0);
    }
  });

  test("keeps the logo's natural proportions rather than distorting it", async ({ page }) => {
    await page.goto("/app/events");
    const box = await page.locator('header.ev-header img[src="/accqui-logo.svg"]').boundingBox();
    expect(box).not.toBeNull();
    // 490:154 is the approved SVG asset's natural ratio. A squashed logo is a brand defect
    // that no other test would notice.
    const ratio = box!.width / box!.height;
    expect(Math.abs(ratio - 490 / 154)).toBeLessThan(0.25);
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
