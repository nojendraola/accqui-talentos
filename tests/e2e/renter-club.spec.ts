import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";

// Browser regression of the REAL customer components, with explicitly mocked
// Server Actions. No API, rent, identity, ledger or merchant acceptance is proved.
// Optional Next-route cases below exercise an enabled local server WITHOUT auth.
const root = process.cwd();
const id = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const quoteToken = "a".repeat(43);

// Use the installed TypeScript/React runtime, not an added package or a public
// test route/auth bypass. Compile to an in-memory, local-only CommonJS bundle.
function componentBundle(): string {
  const modules: string[] = [];
  const ids = new Map<string, number>();
  const virtual: Record<string, string> = {
    "next/link": `const React = require("react"); module.exports = { default: ({children, href, onClick, ...props}) => React.createElement("a", { ...props, href, onClick: (event) => { onClick?.(event); if (!event.defaultPrevented && window.__fixtureNavigate) { event.preventDefault(); window.__fixtureNavigate(href); } } }, children), __esModule: true };`,
    "next/navigation": `const React = require("react"); const pathname = () => window.location.pathname; exports.usePathname = () => React.useSyncExternalStore(window.__fixtureSubscribe, pathname, pathname);`,
    "@/app/app/club-actions": `exports.redeemClubOffer = (...args) => window.__clubActivate(...args); exports.declareClubSpend = (...args) => window.__clubSpend(...args);`,
  };
  function add(file: string): number {
    if (ids.has(file)) return ids.get(file)!;
    const index = modules.length; ids.set(file, index); modules.push("");
    let source = virtual[file] ?? readFileSync(file, "utf8");
    if (/\.tsx?$/.test(file)) source = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    source = source.replace(/\brequire\((["'])([^"']+)\1\)/g, (_match, _quote: string, specifier: string) => {
      let target: string;
      if (virtual[specifier]) target = specifier;
      else {
        const request = specifier.startsWith("@/") ? path.join(root, "src", specifier.slice(2)) : specifier;
        if (request.startsWith(root) && [".tsx", ".ts"].some((extension) => existsSync(request + extension))) target = [".tsx", ".ts"].map((extension) => request + extension).find(existsSync)!;
        else target = createRequire(path.isAbsolute(file) ? file : path.join(root, "package.json")).resolve(request);
      }
      if (specifier === "server-only" || specifier.startsWith("node:")) throw new Error("Server code entered the browser test bundle");
      return `__require(${add(target)})`;
    });
    modules[index] = `function(module,exports,__require){${source}\n}`;
    return index;
  }
  const react = add(createRequire(path.join(root, "package.json")).resolve("react"));
  const dom = add(createRequire(path.join(root, "package.json")).resolve("react-dom/client"));
  const redeem = add(path.join(root, "src/components/rewards/RenterClubRedeem.tsx"));
  const confirmation = add(path.join(root, "src/components/rewards/RenterClubConfirmation.tsx"));
  const card = add(path.join(root, "src/components/rewards/RenterClubCard.tsx"));
  const shell = add(path.join(root, "src/components/rewards/RewardsShell.tsx"));
  return `(() => { const process={env:{NODE_ENV:"development"}}; const modules=[${modules.join(",")}], cache={}; function __require(id){ if(cache[id])return cache[id].exports; const module=cache[id]={exports:{}};modules[id](module,module.exports,__require);return module.exports; }
    window.__components={React:__require(${react}),createRoot:__require(${dom}).createRoot,...__require(${redeem}),...__require(${confirmation}),...__require(${card}),...__require(${shell})}; })();`;
}
let bundle: string;

async function mount(page: Page, options: { failOnce?: boolean; holdActivation?: boolean; spendFailOnce?: boolean; expired?: boolean; honoured?: boolean; ineligible?: boolean; card?: boolean } = {}) {
  bundle ??= componentBundle();
  const css = readFileSync(path.join(root, "src/components/rewards/renter-club.css"), "utf8");
  // All requests are fulfilled locally; this test cannot contact a real service.
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).pathname === "/accqui-logo.svg") return route.fulfill({ status: 200, contentType: "image/svg+xml", body: readFileSync(path.join(root, "public/accqui-logo.svg"), "utf8") });
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: `<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Renter club fixture preview</title><style>body{margin:0;background:#f8f5ee;font-family:Arial,sans-serif}.rewards-app{max-width:900px;margin:auto;padding:24px}a{color:#183666}button,select{font:inherit}${css}</style></head><body><main class="rewards-app"><p>TEST FIXTURE · not a real member or redemption</p><div id="root"></div></main></body></html>` });
  });
  await page.goto("http://renter-club.local.test/");
  await page.addScriptTag({ content: bundle });
  await page.evaluate(({ id, key, quoteToken, options }) => {
    const runtime = window as unknown as {
      __components: { React: typeof import("react"); createRoot: typeof import("react-dom/client").createRoot; RenterClubRedeem: React.ComponentType<Record<string, unknown>>; RenterClubConfirmation: React.ComponentType<Record<string, unknown>>; RenterClubCard: React.ComponentType<Record<string, unknown>> };
      __clubActivate: (previous: unknown, form: FormData) => Promise<unknown>;
      __clubSpend: (previous: unknown, form: FormData) => Promise<unknown>;
      __requests: Record<string, string>[];
      __spendRequests: Record<string, string>[];
      __releaseActivation?: () => void;
    };
    const { React, createRoot, RenterClubRedeem, RenterClubConfirmation, RenterClubCard } = runtime.__components;
    const h = React.createElement;
    const now = Date.now();
    const offer = { offerId: id, partnerId: id, partnerName: "Fixture business", title: "Fixture local offer", description: "Fixture", terms: "Fixture frozen terms", validTo: "2026-10-31", eligible: !options.ineligible, pointsCost: 0, quoteToken };
    const redemption = { id, offerId: id, partnerId: id, partnerName: "Fixture business", offerTitle: "Fixture local offer", terms: "Fixture frozen terms", reference: "Fixture activation reference", activatedAt: new Date(now - 60_000).toISOString(), liveUntil: new Date(options.expired ? now - 1 : now + 120_000).toISOString(), status: options.honoured ? "honoured" : "activated", pointsCost: 0 };
    runtime.__requests = [];
    runtime.__spendRequests = [];
    function Harness() {
      const [open, setOpen] = React.useState(false);
      const [activated, setActivated] = React.useState(!!options.expired || !!options.honoured);
      runtime.__clubActivate = async (previous, form) => {
        runtime.__requests.push(Object.fromEntries(form) as Record<string, string>);
        if (options.failOnce && runtime.__requests.length === 1) return { ...(previous as object), status: "failed", message: "Fixture transport failure: retry the same request.", retryable: true };
        if (options.holdActivation) await new Promise<void>((resolve) => { runtime.__releaseActivation = resolve; });
        setActivated(true); return previous;
      };
      runtime.__clubSpend = async (_previous, form) => {
        runtime.__spendRequests.push(Object.fromEntries(form) as Record<string, string>);
        if (options.spendFailOnce && runtime.__spendRequests.length === 1) return { status: "failed", message: "Fixture spending feedback was not saved." };
        return { status: "saved", spendBand: form.get("spendBand") };
      };
      if (options.card) return h(React.Fragment, null, h("h1", null, "Your membership"), h(RenterClubCard, { displayName: "Fixture member", availablePoints: 0, status: { rentVerified: true, membershipReference: `AQ-${id}` } }));
      if (activated) return h(RenterClubConfirmation, { redemption, serverNow: now });
      if (!open) return h("button", { onClick: () => setOpen(true) }, "Open offer");
      return h("div", { className: "renter-club" }, h("h1", null, offer.title), h(RenterClubRedeem, { offer, idempotencyKey: key }));
    }
    createRoot(document.getElementById("root")!).render(h(Harness));
  }, { id, key, quoteToken, options });
}

async function mountRewardsShell(page: Page, optionalEnabled: boolean) {
  bundle ??= componentBundle();
  const css = readFileSync(path.join(root, "src/app/designs/rewards.css"), "utf8");
  // Real shell, CSS and Logo; only navigation and asset transport are mocked.
  // No Next server, session, public test route or outbound service is involved.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/accqui-logo.svg") return route.fulfill({ status: 200, contentType: "image/svg+xml", body: readFileSync(path.join(root, "public/accqui-logo.svg"), "utf8") });
    if (!route.request().isNavigationRequest()) return route.abort();
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: `<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rewards mobile menu fixture</title><style>body{margin:0;font-family:Arial,sans-serif}${css}</style></head><body><div id="root"></div></body></html>` });
  });
  await page.goto("http://renter-club.local.test/app");
  await page.addScriptTag({ content: bundle });
  await page.evaluate((optionalEnabled) => {
    const runtime = window as unknown as {
      __components: { React: typeof import("react"); createRoot: typeof import("react-dom/client").createRoot; RewardsShell: typeof import("../../src/components/rewards/RewardsShell").RewardsShell };
      __fixtureSubscribe: (listener: () => void) => () => void;
      __fixtureNavigate: (href: string) => void;
    };
    const listeners = new Set<() => void>();
    runtime.__fixtureSubscribe = (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
    runtime.__fixtureNavigate = (href) => {
      window.history.pushState(null, "", href);
      listeners.forEach((listener) => listener());
    };
    const { React, createRoot, RewardsShell } = runtime.__components;
    createRoot(document.getElementById("root")!).render(React.createElement(RewardsShell, {
      displayName: "Fixture member", availablePoints: null,
      showLocalOffers: optionalEnabled, showReferrals: optionalEnabled, showJourneys: optionalEnabled,
    } as React.ComponentProps<typeof RewardsShell>, React.createElement("p", null, "TEST FIXTURE · navigation only, not a real member")));
  }, optionalEnabled);
  await expect(page.locator("[data-rewards-shell]")).toBeVisible();
  await expect.poll(() => page.locator(".rewards-mobile-brand img").evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
}

async function expectFourBottomTabs(page: Page) {
  const bottom = page.getByRole("navigation", { name: "Mobile rewards navigation", exact: true });
  await expect(bottom).toBeVisible();
  await expect(bottom.getByRole("link")).toHaveCount(4);
  await expect(bottom.locator("svg")).toHaveCount(4);
  await expect(bottom.getByRole("link")).toHaveText(["Home", "Discover", "Rewards", "Rent"]);
  expect(await bottom.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(["/app", "/app/discover", "/app/rewards", "/app/rent"]);
}

test.describe("renter club mobile rewards menu", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test("disabled optional destinations stay absent and all four bottom tabs navigate", async ({ page }) => {
    await mountRewardsShell(page, false);
    await expectFourBottomTabs(page);
    const bottom = page.getByRole("navigation", { name: "Mobile rewards navigation", exact: true });
    for (const [name, href] of [["Discover", "/app/discover"], ["Rewards", "/app/rewards"], ["Rent", "/app/rent"], ["Home", "/app"]]) {
      const link = bottom.getByRole("link", { name, exact: true });
      await link.click();
      await expect(page).toHaveURL(`http://renter-club.local.test${href}`);
      await expect(link).toHaveClass("is-active");
    }
    const menu = page.getByRole("button", { name: "Open navigation", exact: true });
    const sidebar = page.locator("#rewards-navigation-panel");
    await expect(menu).toHaveAttribute("aria-controls", "rewards-navigation-panel");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(sidebar).not.toBeInViewport();
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await expect(sidebar).toBeInViewport({ ratio: 1 });
    const sharedNavigation = sidebar.getByRole("navigation", { name: "Rewards navigation", exact: true });
    await expect(sharedNavigation.getByRole("link")).toHaveCount(4);
    for (const name of ["My local offers", "Invite a friend", "Journeys"]) {
      await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
    await sidebar.getByRole("button", { name: "Close navigation", exact: true }).click();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(sidebar).not.toBeInViewport();
    await expect(page.locator(".rewards-overlay")).toHaveCount(0);
    await expectFourBottomTabs(page);
  });

  test("enabled optional destinations open in the shared menu and click-close, never seven bottom icons", async ({ page }, testInfo) => {
    await mountRewardsShell(page, true);
    await expectFourBottomTabs(page);
    const menu = page.getByRole("button", { name: "Open navigation", exact: true });
    const sidebar = page.locator("#rewards-navigation-panel");
    const sharedNavigation = sidebar.getByRole("navigation", { name: "Rewards navigation", exact: true });
    await expect(menu).toHaveAttribute("aria-controls", "rewards-navigation-panel");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(sidebar).not.toBeInViewport();
    for (const [name, href] of [["My local offers", "/app/local-offers"], ["Invite a friend", "/app/referrals"], ["Journeys", "/app/journeys"]]) {
      await menu.click();
      await expect(menu).toHaveAttribute("aria-expanded", "true");
      await expect(sidebar).toBeInViewport({ ratio: 1 });
      await expect(sharedNavigation.getByRole("link")).toHaveCount(7);
      const link = sharedNavigation.getByRole("link", { name, exact: true });
      await expect(link).toBeVisible();
      await link.click();
      await expect(page).toHaveURL(`http://renter-club.local.test${href}`);
      await expect(link).toHaveClass("is-active");
      await expect(menu).toHaveAttribute("aria-expanded", "false");
      await expect(sidebar).not.toBeInViewport();
      await expect(page.locator(".rewards-overlay")).toHaveCount(0);
      await expectFourBottomTabs(page);
    }
    await menu.click();
    await expect(sidebar).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("renter-club-mobile-menu-fixture.png"), fullPage: true });
    // Click the actual backdrop outside the sidebar, not the obscured close button.
    await page.locator(".rewards-overlay").click({ position: { x: 370, y: 80 } });
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(sidebar).not.toBeInViewport();
    await expect(page.locator(".rewards-overlay")).toHaveCount(0);
  });
});

test.describe("renter club controlled browser components", () => {
  test("staff-not-ready returns focus and consumes no use or request", async ({ page }) => {
    await mount(page);
    await page.getByRole("button", { name: "Open offer", exact: true }).click();
    await page.getByRole("button", { name: "Redeem", exact: true }).click();
    await expect(page.getByRole("group")).toBeFocused();
    await page.getByRole("button", { name: "Not yet", exact: true }).click();
    await expect(page.getByRole("button", { name: "Redeem", exact: true })).toBeFocused();
    await expect(page.getByRole("group")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests)).toEqual([]);
    await page.getByRole("button", { name: "Redeem", exact: true }).click();
    await page.getByRole("button", { name: "Staff are ready — confirm", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Live confirmation");
    expect(await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests.length)).toBe(1);
  });

  test("pending activation disables both controls and sends only one request", async ({ page }) => {
    await mount(page, { holdActivation: true });
    await page.getByRole("button", { name: "Open offer", exact: true }).click();
    await page.getByRole("button", { name: "Redeem", exact: true }).click();
    await page.getByRole("button", { name: "Staff are ready — confirm", exact: true }).click();
    await expect(page.getByRole("button", { name: "Confirming…", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Not yet", exact: true })).toBeDisabled();
    await page.evaluate(() => {
      const pending = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      pending.click(); pending.click();
    });
    expect(await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests.length)).toBe(1);
    await page.evaluate(() => (window as unknown as { __releaseActivation: () => void }).__releaseActivation());
    await expect(page.getByRole("status")).toHaveText("Live confirmation");
    expect(await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests.length)).toBe(1);
  });

  test("optional feedback failure does not repeat activation or claim a saved spend", async ({ page }) => {
    await mount(page, { honoured: true, spendFailOnce: true });
    await page.getByLabel("Spending range", { exact: true }).selectOption("10_24");
    await page.getByRole("button", { name: "Save optional range", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Fixture spending feedback was not saved.");
    await expect(page.getByRole("alert")).toBeFocused();
    await expect(page.getByText("Your declared range is saved.", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Spending range", { exact: true })).toHaveValue("10_24");
    await expect(page.getByText("Benefit honoured", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Save optional range", exact: true }).click();
    await expect(page.getByText("Your declared range is saved.", { exact: true })).toBeFocused();
    expect(await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests)).toEqual([]);
    const spend = await page.evaluate(() => (window as unknown as { __spendRequests: unknown[] }).__spendRequests);
    expect(spend).toHaveLength(2); expect(spend[0]).toEqual(spend[1]);
  });

  test("three taps activate with zero points and no QR/reveal, then optional spend", async ({ page }, testInfo) => {
    await mount(page);
    await page.getByRole("button", { name: "Open offer", exact: true }).click();
    await page.getByRole("button", { name: "Redeem", exact: true }).click();
    await expect(page.getByRole("group")).toBeFocused();
    await page.getByRole("button", { name: "Staff are ready — confirm", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Live confirmation");
    await expect(page.locator(".renter-club__confirmation")).toHaveClass(/is-live/);
    await expect(page.getByText("No QR code is needed.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: /reveal|show.*code/i })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("renter-club-live-fixture.png"), fullPage: true });
    const requests = await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests);
    expect(requests).toEqual([{ offerId: id, quoteToken, idempotencyKey: key, staffReady: "yes" }]);
    await page.getByLabel("Spending range", { exact: true }).selectOption("10_24");
    await page.getByRole("button", { name: "Save optional range" }).click();
    await expect(page.getByText("Your declared range is saved.")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests.length)).toBe(1);
  });

  test("retry retains exact key and quote and focuses the error", async ({ page }) => {
    await mount(page, { failOnce: true });
    await page.getByRole("button", { name: "Open offer" }).click(); await page.getByRole("button", { name: "Redeem", exact: true }).click();
    await page.getByRole("button", { name: "Staff are ready — confirm" }).click();
    await expect(page.getByRole("alert")).toBeFocused();
    await page.getByRole("button", { name: "Staff are ready — confirm" }).click();
    await expect(page.getByRole("status")).toHaveText("Live confirmation");
    const requests = await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests);
    expect(requests).toHaveLength(2); expect(requests[0]).toEqual(requests[1]);
  });

  test("clock expiry removes the valid-looking signal without another tap", async ({ page }) => {
    await page.clock.install();
    await mount(page);
    await page.getByRole("button", { name: "Open offer" }).click(); await page.getByRole("button", { name: "Redeem", exact: true }).click(); await page.getByRole("button", { name: "Staff are ready — confirm" }).click();
    await expect(page.locator(".renter-club__confirmation")).toHaveClass(/is-live/);
    await page.clock.fastForward(121_000);
    await expect(page.getByRole("status")).toHaveText("Live confirmation ended");
    await expect(page.locator(".renter-club__confirmation")).not.toHaveClass(/is-live/);
  });

  test("foreground resume removes an expired live signal without another activation", async ({ page }) => {
    await page.clock.install();
    await mount(page);
    await page.getByRole("button", { name: "Open offer", exact: true }).click();
    await page.getByRole("button", { name: "Redeem", exact: true }).click();
    await page.getByRole("button", { name: "Staff are ready — confirm", exact: true }).click();
    await expect(page.locator(".renter-club__confirmation")).toHaveClass(/is-live/);
    const expiry = await page.locator(".renter-club__facts time").last().getAttribute("datetime");
    await page.clock.setSystemTime(new Date(Date.parse(expiry!) + 1));
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    await expect(page.getByText("Live confirmation ended", { exact: true })).toBeVisible();
    await expect(page.locator(".renter-club__confirmation")).not.toHaveClass(/is-live/);
    expect(await page.evaluate(() => (window as unknown as { __requests: unknown[] }).__requests.length)).toBe(1);
  });

  test("honoured and expired records are history, and ineligible quotes have no Redeem", async ({ page }) => {
    await mount(page, { honoured: true });
    await expect(page.getByRole("status")).toHaveText("Benefit honoured");
    await expect(page.locator(".renter-club__confirmation")).not.toHaveClass(/is-live/);
    await mount(page, { expired: true });
    await expect(page.getByRole("status")).toHaveText("Live confirmation ended");
    await mount(page, { ineligible: true }); await page.getByRole("button", { name: "Open offer" }).click();
    await expect(page.getByRole("button", { name: "Redeem", exact: true })).toHaveCount(0);
  });

  test("membership full reference, mobile layout, accessibility and reduced motion", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ reducedMotion: "reduce" });
    await mount(page, { card: true });
    expect(await page.evaluate(() => innerWidth)).toBe(390);
    await expect(page.getByRole("heading", { name: "Fixture member" })).toBeVisible();
    await expect.poll(() => page.getByRole("img", { name: "Accqui", exact: true }).evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await page.getByText("Membership details", { exact: true }).click();
    await expect(page.getByText(`AQ-${id}`, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /wallet|apple|google/i })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("renter-club-card-fixture.png"), fullPage: true });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await mount(page); await page.getByRole("button", { name: "Open offer" }).click(); await page.getByRole("button", { name: "Redeem", exact: true }).click(); await page.getByRole("button", { name: "Staff are ready — confirm" }).click();
    expect(await page.locator(".renter-club__signal span").evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
});

test.describe("renter club enabled local Next routes", () => {
  test.skip(!process.env.RENTER_CLUB_TEST_SERVER_URL, "Opt in to a local Next preview server with REWARDS_RENTER_CLUB_ENABLED=true; never use real sessions.");
  test("enabled navigation never grants access when authenticated API status is unavailable", async ({ page }) => {
    const url = new URL(process.env.RENTER_CLUB_TEST_SERVER_URL!);
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(url.hostname);
    await page.goto(new URL("/app/local-offers", url).href);
    await expect(page.getByRole("link", { name: "My local offers", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Local offers are temporarily unavailable" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Redeem", exact: true })).toHaveCount(0);
    await expect(page.locator(".renter-club__card")).toHaveCount(0);
    await page.goto(new URL(`/app/local-offers/${id}`, url).href);
    await expect(page.locator(".renter-club__confirmation.is-live")).toHaveCount(0);
  });
});
