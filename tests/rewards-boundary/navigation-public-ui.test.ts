// Actual React components/CSS in local Chromium; every request is intercepted.
// This is synthetic UI evidence, not Next routing/hydration or hosted acceptance.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { rolldown } from "rolldown";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

type Surface = "main" | "rewards" | "careers";
type View = "nav" | "not-found" | "deletion" | "share";
type Options = {
  view?: View;
  surface?: Surface;
  scope?: "marketplace" | "dsgn-play";
  navProps?: { signInLabel?: string; signInHref?: string; hideSignIn?: boolean };
  origins?: Record<string, string>;
};
type Harness = Window & typeof globalThis & {
  mount: (options: Options) => void;
  shares: ShareData[];
  copies: string[];
  unmount: () => void;
};

const widths = [320, 390, 768, 1440];
const fixtureUrl = "https://navigation.test/fixture?session=synthetic-only#private";
const sharePath = "/events/synthetic-event?from=public#details";
const shareUrl = `https://navigation.test${sharePath}`;
const homes = { main: "/", rewards: "/rent-rewards", careers: "/careers" };
let browser: Browser;
let context: BrowserContext;
let page: Page;
let script: string;
let css: string;
let logo: string;
const unexpectedRequests: string[] = [];
const pageErrors: string[] = [];

beforeAll(async () => {
  const bundle = await rolldown({
    input: "\0navigation-entry", platform: "browser",
    transform: { jsx: "react-jsx", define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      // PublicNav and fallback pages are server components. This explicit seam
      // supplies their server environment; it does not test Next env inlining.
      "process.env": "window.navigationEnv",
    } },
    plugins: [{
      name: "isolated-navigation-fixture",
      resolveId(id) {
        if (id === "\0navigation-entry" || id === "next/link") return `\0${id.replace(/^\0/, "")}`;
        if (id.startsWith("@/")) {
          const path = resolve("src", id.slice(2));
          return [path, `${path}.tsx`, `${path}.ts`].find(candidate => existsSync(candidate));
        }
      },
      load(id) {
        // Keep native anchor behavior/props, while excluding Next's router,
        // prefetch transport and any server action runtime from the fixture.
        if (id === "\0next/link") return 'import React from "react"; export default function Link(props) { return React.createElement("a",props); }';
        if (id === "\0navigation-entry") return `
          import React from "react";
          import {createRoot} from "react-dom/client";
          import {PublicNav} from ${JSON.stringify(resolve("src/components/marketing/PublicNav.tsx"))};
          import {ShareLinkButton} from ${JSON.stringify(resolve("src/components/marketing/ShareLinkButton.tsx"))};
          import NotFound from ${JSON.stringify(resolve("src/app/not-found.tsx"))};
          import Deletion from ${JSON.stringify(resolve("src/app/account-deletion/confirmed/page.tsx"))};
          let root;
          window.shares=[]; window.copies=[];
          window.mount=(options={})=>{
            root?.unmount();
            root=createRoot(document.getElementById("root"));
            window.navigationEnv={ACCQUI_PRODUCT_SURFACE:options.surface??"rewards",NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE:options.surface??"rewards",...options.origins};
            const view=options.view??"nav";
            const content=view==="not-found"?React.createElement(NotFound):view==="deletion"?React.createElement(Deletion):
              React.createElement("div",{className:options.scope??"marketplace"},
                view==="nav"?React.createElement(PublicNav,options.navProps):null,
                React.createElement("main",{id:"main"},React.createElement("h1",null,"Synthetic navigation fixture"),
                  view==="share"?React.createElement(ShareLinkButton,{path:${JSON.stringify(sharePath)},title:"Synthetic event",text:"Synthetic sharing fixture",label:"Share event"}):null));
            root.render(content);
          };
          window.unmount=()=>root?.unmount();
        `;
      },
    }],
  });
  try {
    const generated = await bundle.generate({ format: "iife" });
    script = generated.output.filter(item => item.type === "chunk").map(item => item.code).join("\n");
  } finally { await bundle.close(); }
  const sources = await Promise.all([
    readFile(resolve("node_modules/tailwindcss/preflight.css"), "utf8"),
    readFile(resolve("src/app/globals.css"), "utf8"),
    readFile(resolve("src/app/designs/play-base.css"), "utf8"),
    readFile(resolve("src/app/designs/public-marketplace.css"), "utf8"),
  ]);
  // Use the installed preflight and actual root CSS, with remote font/Tailwind
  // imports removed. System font fallback is intentional and disclosed.
  css = sources.map(source => source.replace(/^@import[^;]+;/gm, "")).join("\n");
  logo = await readFile(resolve("public/accqui-logo.svg"), "utf8");
  browser = await chromium.launch({ headless: true });
}, 30_000);

beforeEach(async () => {
  unexpectedRequests.length = 0; pageErrors.length = 0;
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  await context.route("**/*", async route => {
    const url = route.request().url();
    if (url === fixtureUrl.split("#")[0]) {
      await route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><head><title>Offline navigation fixture</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>' });
    } else if (url === "https://navigation.test/accqui-logo.svg") {
      await route.fulfill({ contentType: "image/svg+xml", body: logo });
    } else {
      unexpectedRequests.push(url);
      await route.abort();
    }
  });
  page = await context.newPage();
  page.setDefaultTimeout(3_000);
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(fixtureUrl);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
});
afterEach(async () => {
  try {
    expect(unexpectedRequests, "all browser I/O must stay inside the synthetic fixture").toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally { await context?.close(); }
});
afterAll(async () => { await browser?.close(); });

async function mount(options: Options = {}) {
  await page.evaluate(options => (window as Harness).mount(options), options);
  await browserExpect(page.getByRole("main")).toBeVisible();
}

async function fitsViewport() {
  expect(await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }))).toEqual({ viewport: page.viewportSize()!.width, document: page.viewportSize()!.width, body: page.viewportSize()!.width });
}

async function keyboardNav() {
  const links = page.getByRole("navigation", { name: "Site navigation" }).getByRole("link");
  const count = await links.count();
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  for (let index = 0; index < count; index++) {
    await page.keyboard.press("Tab");
    const link = links.nth(index);
    await browserExpect(link).toBeFocused();
    // Keyboard focus scrolls the native mobile overflow row. Allow the
    // browser's smooth-scroll frame to settle before measuring visibility.
    const measure = () => link.evaluate(element => {
      const box = element.getBoundingClientRect();
      const row = element.parentElement!;
      return { fullyVisible: box.left >= 0 && box.right <= innerWidth,
        text: element.textContent, left: box.left, right: box.right, viewport: innerWidth,
        rowLeft: row.getBoundingClientRect().left, rowRight: row.getBoundingClientRect().right,
        scrollLeft: row.scrollLeft, scrollWidth: row.scrollWidth, clientWidth: row.clientWidth };
    });
    try {
      await browserExpect.poll(measure, { timeout: 1500 }).toMatchObject({ fullyVisible: true });
    } catch (cause) {
      throw new Error(`Focused public link ${index} must scroll fully into view: ${JSON.stringify(await measure())}`, { cause });
    }
    const geometry = await link.evaluate(element => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return { left: box.left, right: box.right, width: innerWidth, outline: style.outlineStyle, outlineWidth: parseFloat(style.outlineWidth) };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(geometry.width);
    expect(geometry.outline).not.toBe("none");
    expect(geometry.outlineWidth).toBeGreaterThanOrEqual(2);
  }
}

describe("shared PublicNav across products and existing page shells", () => {
  for (const surface of ["main", "rewards", "careers"] as const) {
    for (const scope of ["marketplace", "dsgn-play"] as const) {
      it.each(widths)(`${surface}/${scope}: keeps sign-in and every journey keyboard reachable at %ipx`, async width => {
        await page.setViewportSize({ width, height: 900 });
        await mount({ surface, scope });
        const nav = page.getByRole("navigation", { name: "Site navigation" });
        await browserExpect(nav.getByRole("link", { name: "Accqui home" })).toHaveAttribute("href", homes[surface]);
        await browserExpect(nav.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", surface === "rewards" ? "/auth/signin?next=/app" : "/auth/signin?next=/portal");
        await browserExpect(nav.getByRole("link", { name: "Sign in" })).toBeVisible();
        await browserExpect(nav.getByRole("link", { name: "Rewards", exact: true })).toHaveAttribute("href", surface === "rewards" ? "/rent-rewards" : "https://rewards.accqui.com/rent-rewards");
        await browserExpect(nav.getByRole("link", { name: "For partners" })).toHaveAttribute("href", surface === "rewards" ? "/partners" : "https://rewards.accqui.com/partners");
        await browserExpect(nav.getByRole("link", { name: "Events", exact: true })).toHaveAttribute("href", surface === "main" ? "/events" : "https://accqui.com/events");
        await browserExpect(nav.getByRole("link", { name: "Renter reviews" })).toHaveAttribute("href", surface === "main" ? "/review" : "https://accqui.com/review");
        await browserExpect(nav.getByRole("link", { name: "Careers", exact: true })).toHaveAttribute("href", surface === "rewards" ? "https://accqui.com/careers" : "/careers");
        await fitsViewport();
        await keyboardNav();
        await fitsViewport();
        expect(await nav.locator("a").evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute("href")).join("\n"))).not.toMatch(/synthetic-only|#private/);
      });
    }
  }

  it.each(["main", "rewards", "careers"] as const)("honours configured public origins on %s without carrying the current query/hash", async surface => {
    await mount({ surface, origins: { NEXT_PUBLIC_SITE_URL: "https://main.example.test/configured", NEXT_PUBLIC_REWARDS_SITE_URL: "https://rewards.example.test/configured", NEXT_PUBLIC_CAREERS_SITE_URL: "https://careers.example.test/configured" } });
    const nav = page.getByRole("navigation");
    await browserExpect(nav.getByRole("link", { name: "Rewards", exact: true })).toHaveAttribute("href", surface === "rewards" ? "/rent-rewards" : "https://rewards.example.test/rent-rewards");
    await browserExpect(nav.getByRole("link", { name: "Events", exact: true })).toHaveAttribute("href", surface === "main" ? "/events" : "https://main.example.test/events");
    await browserExpect(nav.getByRole("link", { name: "Careers", exact: true })).toHaveAttribute("href", surface === "careers" ? "/careers" : "https://careers.example.test/careers");
    await browserExpect(nav.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", surface === "main" ? "https://careers.example.test/auth/signin?next=/portal" : surface === "rewards" ? "/auth/signin?next=/app" : "/auth/signin?next=/portal");
    const destination = surface === "main" ? "https://rewards.example.test/rent-rewards" : "https://main.example.test/events";
    const arrivals: string[] = [];
    await context.route(destination, async route => {
      arrivals.push(`${route.request().method()} ${route.request().url()}`);
      await route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><head><title>Synthetic destination</title></head><body><main><h1>Intercepted product destination</h1></main></body></html>' });
    });
    const journey = nav.getByRole("link", { name: surface === "main" ? "Rewards" : "Events", exact: true });
    await journey.focus();
    await page.keyboard.press("Enter");
    await browserExpect(page).toHaveURL(destination);
    await browserExpect(page.getByRole("heading", { name: "Intercepted product destination" })).toBeVisible();
    expect(arrivals).toEqual([`GET ${destination}`]);
  });

  it("supports explicit sign-in labels/return paths and hideSignIn at mobile width", async () => {
    await page.setViewportSize({ width: 320, height: 900 });
    await mount({ navProps: { signInLabel: "Continue", signInHref: "/auth/signin?next=%2Fapp%2Faccount" } });
    await browserExpect(page.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/auth/signin?next=%2Fapp%2Faccount");
    await fitsViewport();
    await mount({ navProps: { hideSignIn: true } });
    await browserExpect(page.locator(".market-nav__actions a")).toHaveCount(0);
    await keyboardNav();
    await fitsViewport();
  });

  it.each(widths)("removes button transitions with reduced motion at %ipx", async width => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mount();
    expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
    const duration = await page.getByRole("link", { name: "Sign in" }).evaluate(element => parseFloat(getComputedStyle(element).transitionDuration));
    expect(duration).toBeLessThanOrEqual(0.00001);
    await keyboardNav();
    await fitsViewport();
  });
});

describe("modern recovery and account-deletion result states", () => {
  for (const view of ["not-found", "deletion"] as const) {
    it.each(widths)(`${view}: exposes honest, accessible recovery at %ipx`, async width => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await mount({ view, surface: "rewards" });
      await browserExpect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      expect(await page.locator(".dsgn-play,.play-publicnav").count()).toBe(0);
      if (view === "not-found") {
        await browserExpect(page.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/rent-rewards");
        await browserExpect(page.getByRole("link", { name: "Explore events" })).toHaveAttribute("href", "https://accqui.com/events");
        await browserExpect(page.getByRole("link", { name: "Get help" })).toHaveAttribute("href", "/support");
        await page.getByRole("link", { name: "Skip to content" }).focus();
        await page.keyboard.press("Enter");
        await browserExpect(page).toHaveURL(/#main$/);
        await page.keyboard.press("Tab");
        await browserExpect(page.getByRole("link", { name: "Back to home" })).toBeFocused();
      } else {
        await browserExpect(page.getByRole("main")).toContainText("does not confirm that an account was deleted");
        await browserExpect(page.getByRole("main")).not.toContainText("Your account has been deleted.");
        await browserExpect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);
        await browserExpect(page.getByRole("link", { name: "Return to Accqui" })).toHaveAttribute("href", "/rent-rewards");
        await browserExpect(page.getByRole("link", { name: "Privacy and retention" })).toHaveAttribute("href", "/privacy");
        await browserExpect(page.getByRole("link", { name: "support@accqui.com" })).toHaveAttribute("href", "mailto:support@accqui.com");
      }
      await fitsViewport();
      const accessibility = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))).toEqual([]);
    });
  }
  const closures = [
    ["deleted", "Your Accqui Rewards account is closed and your sign-in has been removed."],
    ["cleanup_pending", "Your Accqui Rewards account is closed."],
    ["session_not_cleared", "Your Accqui Rewards account is closed."],
  ] as const;
  it.each(widths.flatMap(width => closures.map(([status, heading]) => [width, status, heading] as const)))("deletion: shows an accessible closure confirmation only from this tab's receipt at %ipx (%s)", async (width, status, heading) => {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(status => sessionStorage.setItem("accqui:rewards-account-closure", JSON.stringify({ status, at: Date.now() })), status);
    await mount({ view: "deletion", surface: "rewards" });
    await browserExpect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await browserExpect(page.getByRole("main")).not.toContainText("does not confirm that an account was deleted");
    await browserExpect(page.getByRole("link", { name: "Return to Accqui" })).toHaveAttribute("href", "/rent-rewards");
    await browserExpect(page.getByRole("link", { name: "Privacy and retention" })).toHaveAttribute("href", "/privacy");
    await browserExpect(page.getByRole("link", { name: "support@accqui.com" })).toHaveAttribute("href", "mailto:support@accqui.com");
    await fitsViewport();
    const accessibility = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(accessibility.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))).toEqual([]);
  });
  it.each(["main", "careers"] as const)("returns fallback states to the %s product home", async surface => {
    await mount({ view: "not-found", surface });
    await browserExpect(page.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", homes[surface]);
    await mount({ view: "deletion", surface });
    await browserExpect(page.getByRole("link", { name: "Return to Accqui" })).toHaveAttribute("href", homes[surface]);
  });
});

async function sharing(options: { native?: "success" | "abort" | "error"; clipboard?: "success" | "denied" | "missing" } = {}) {
  await page.evaluate(options => {
    Object.defineProperty(navigator, "share", { configurable: true, value: options.native ? async (data: ShareData) => {
      (window as Harness).shares.push(data);
      if (options.native !== "success") throw new DOMException("Synthetic share failure", options.native === "abort" ? "AbortError" : "NotAllowedError");
    } : undefined });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: options.clipboard === "missing" ? undefined : { async writeText(value: string) {
      (window as Harness).copies.push(value);
      if (options.clipboard === "denied") throw new DOMException("Synthetic clipboard denial", "NotAllowedError");
    } } });
  }, options);
  await mount({ view: "share" });
}

describe("ShareLinkButton native, copy and manual fallbacks", () => {
  it("shares the canonical path by keyboard, keeping focus without copying the current query/hash", async () => {
    await sharing({ native: "success" });
    const button = page.getByRole("button", { name: "Share event" });
    await page.keyboard.press("Tab");
    await browserExpect(button).toBeFocused();
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as Harness).shares)).toEqual([{ title: "Synthetic event", text: "Synthetic sharing fixture", url: shareUrl }]);
    expect(await page.evaluate(() => (window as Harness).copies)).toEqual([]);
    await browserExpect(button).toBeFocused();
    await browserExpect(page.getByRole("textbox")).toHaveCount(0);
  });

  it("treats native AbortError as cancellation and allows a later clipboard attempt", async () => {
    await sharing({ native: "abort" });
    await page.getByRole("button", { name: "Share event" }).click();
    await browserExpect(page.getByRole("textbox")).toHaveCount(0);
    await browserExpect(page.getByRole("status")).toHaveCount(0);
    expect(await page.evaluate(() => (window as Harness).copies)).toEqual([]);
    await page.evaluate(() => Object.defineProperty(navigator, "share", { configurable: true, value: undefined }));
    await page.getByRole("button", { name: "Share event" }).click();
    await browserExpect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
  });

  it("copies when native sharing is absent, resets its feedback timer on repeated copying and cleans up on unmount", async () => {
    await page.clock.install();
    await sharing();
    const button = page.getByRole("button");
    await button.focus();
    await page.keyboard.press("Space");
    await browserExpect(button).toHaveText("Link copied");
    await browserExpect(button).toBeFocused();
    await page.clock.fastForward(2000);
    await page.keyboard.press("Enter");
    await page.clock.fastForward(501);
    await browserExpect(button).toHaveText("Link copied");
    await page.clock.fastForward(2000);
    await browserExpect(button).toHaveText("Share event");
    expect(await page.evaluate(() => (window as Harness).copies)).toEqual([shareUrl, shareUrl]);
    await button.click();
    await page.evaluate(() => (window as Harness).unmount());
    await page.clock.fastForward(3000);
    await browserExpect(page.locator("#root")).toBeEmpty();
  });

  it.each(["denied", "missing"] as const)("provides a keyboard selectable manual link when clipboard is %s", async clipboard => {
    await sharing({ clipboard });
    await page.getByRole("button", { name: "Share event" }).focus();
    await page.keyboard.press("Enter");
    const input = page.getByRole("textbox", { name: "Link to share" });
    await browserExpect(page.getByRole("status")).toContainText("Copy this link manually");
    await browserExpect(input).toHaveValue(shareUrl);
    await browserExpect(input).toHaveAttribute("readonly", "");
    await page.keyboard.press("Tab");
    await browserExpect(input).toBeFocused();
    expect(await input.evaluate(element => {
      const field = element as HTMLInputElement;
      return [field.selectionStart, field.selectionEnd];
    })).toEqual([0, shareUrl.length]);
    await input.press("Shift+Tab");
    await browserExpect(page.getByRole("button", { name: "Share event" })).toBeFocused();
    await fitsViewport();
  });

  it.each(widths)("keeps native-share failure and manual copying usable with reduced motion at %ipx", async width => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await sharing({ native: "error" });
    await page.getByRole("button", { name: "Share event" }).click();
    await browserExpect(page.getByRole("textbox", { name: "Link to share" })).toHaveValue(shareUrl);
    await page.keyboard.press("Tab");
    await browserExpect(page.getByRole("textbox", { name: "Link to share" })).toBeFocused();
    await fitsViewport();
    expect(await page.evaluate(() => (window as Harness).copies)).toEqual([]);
    await page.evaluate(() => Object.defineProperty(navigator, "share", { configurable: true, value: undefined }));
    await page.getByRole("button", { name: "Share event" }).click();
    await browserExpect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
    await browserExpect(page.getByRole("status")).toHaveCount(0);
  });
});
