// Real React and Chromium with sixteen synthetic DTOs and intercepted assets.
// This verifies UI behaviour; it is not hosted API or publication acceptance.
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { rolldown } from "rolldown";
import { syntheticPublicPartners, type FixturePartner } from "./public-gcp-catalogue-fixtures";

declare global {
  interface Window {
    publicCatalogueFixture: { replace(partners: FixturePartner[]): void; detail(partner: FixturePartner): void };
  }
}
let browser: Browser, context: BrowserContext, page: Page, script: string;
const outbound: string[] = [];
const errors: string[] = [];
const styles = ["src/app/designs/public-marketplace.css", "src/components/marketing/partner-showcase.css"].map((file) => readFileSync(file, "utf8")).join("\n");

beforeAll(async () => {
  const bundle = await rolldown({
    input: "\0public-catalogue-entry", platform: "browser",
    transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{
      name: "public-catalogue-synthetic-ui",
      resolveId(id) {
        if (id.endsWith(".css")) return "\0public-catalogue-css";
        if (id === "\0public-catalogue-entry" || id === "next/link") return `\0${id.replace(/^\0/, "")}`;
        if (id.startsWith("@/")) {
          const path = resolve("src", id.slice(2));
          return [path, `${path}.ts`, `${path}.tsx`].find((candidate) => existsSync(candidate));
        }
      },
      load(id) {
        if (id === "\0public-catalogue-css") return "export default {};";
        if (id === "\0next/link") return 'import React from "react"; export default function Link(props) { return React.createElement("a",props); }';
        if (id === "\0public-catalogue-entry") return `
          import React from "react";
          import {createRoot} from "react-dom/client";
          import {PublicRewardsCatalogue,PublicPartnerHeading,PublicLocationDetails,PublicOfferList,PublicPartnerTags} from ${JSON.stringify(resolve("src/components/marketing/PublicRewardsCatalogue.tsx"))};
          import {syntheticPublicPartners,fixtureCatalogueProps} from ${JSON.stringify(resolve("tests/rewards-boundary/public-gcp-catalogue-fixtures.ts"))};
          const root=createRoot(document.getElementById("root"));
          const wrap=(child)=>React.createElement("main",{className:"marketplace"},React.createElement("section",{className:"market-section"},child));
          window.publicCatalogueFixture={
            replace(partners){root.render(wrap(React.createElement(PublicRewardsCatalogue,fixtureCatalogueProps(partners))));},
            detail(partner){
              const props=fixtureCatalogueProps([partner]);
              const offers=React.createElement("section",{className:"market-partner-offers"},React.createElement(PublicPartnerTags,{partner}),React.createElement(PublicOfferList,{offers:partner.offers,offerHrefs:props.offerHrefs,detailed:true}));
              const locations=React.createElement("div",{className:"market-partner-details"},partner.locations.map((location,index)=>React.createElement(PublicLocationDetails,{key:index,location})));
              const body=React.createElement("div",{className:"market-partner-hero__body"},offers,locations);
              root.render(wrap(React.createElement("article",{className:"market-partner-hero"},React.createElement(PublicPartnerHeading,{partner}),body)));
            }
          };
          window.publicCatalogueFixture.replace(syntheticPublicPartners());
        `;
      },
    }],
  });
  try {
    const result = await bundle.generate({ format: "iife" });
    script = result.output.filter((item) => item.type === "chunk").map((item) => item.code).join("\n");
  } finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 30_000);

beforeEach(async () => {
  outbound.length = 0; errors.length = 0;
  context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (url === "http://catalogue.test/") await route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}${styles}.marketplace{--font-accqui-site:Arial;--font-inter:Arial}</style></head><body><div id="root"></div></body></html>` });
    else if (url === "http://catalogue.test/partner-logos/synthetic.svg") await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="8" fill="#26765f"/></svg>' });
    else { outbound.push(url); await route.abort(); }
  });
  page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("http://catalogue.test/");
  await page.addScriptTag({ content: script });
  await browserExpect(page.locator(".market-partner-card")).toHaveCount(16);
});
afterEach(async () => { expect(outbound).toEqual([]); expect(errors).toEqual([]); await context?.close(); });
afterAll(async () => { await browser?.close(); });

describe("public catalogue live DTO interface", () => {
  it.each([320, 360, 390, 768, 1024, 1440])("keeps sixteen cards, filters and terms ready without overflow at %ipx while the official logo is pending", async (width) => {
    const partners = syntheticPublicPartners();
    const cards = page.locator(".market-partner-card");
    const logo = page.getByRole("img", { name: "Fixture venue 1 logo", exact: true });
    let releaseLogo!: () => void;
    let pendingLogoRequests = 0;
    const logoGate = new Promise<void>((resolve) => { releaseLogo = resolve; });
    await page.setViewportSize({ width, height: 960 });
    await page.reload({ waitUntil: "domcontentloaded" });
    // Fall through to the existing SVG fixture only after the UI assertions.
    // Register after reload so the previous page's lazy logo cannot join the gate.
    await context.route("http://catalogue.test/partner-logos/synthetic.svg", async (route) => {
      pendingLogoRequests += 1;
      try { await logoGate; await route.fallback(); }
      finally { pendingLogoRequests -= 1; }
    });

    const expectNoHorizontalOverflow = async () => {
      const layout = await page.evaluate(() => ({
        viewport: innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
        cards: Array.from(document.querySelectorAll(".market-partner-card"), (card) => {
          const bounds = card.getBoundingClientRect();
          return { name: card.querySelector("h3")?.textContent, left: bounds.left, right: bounds.right, width: bounds.width, height: bounds.height };
        }),
      }));
      expect(layout.viewport).toBe(width);
      expect(layout.documentWidth).toBeLessThanOrEqual(width);
      expect(layout.bodyWidth).toBeLessThanOrEqual(width);
      for (const card of layout.cards) {
        expect(card.left, card.name ?? "card").toBeGreaterThanOrEqual(0);
        expect(card.right, card.name ?? "card").toBeLessThanOrEqual(width);
        expect(card.width, card.name ?? "card").toBeGreaterThan(0);
        expect(card.height, card.name ?? "card").toBeGreaterThan(0);
      }
    };
    const expectLogoPending = async () => {
      expect(pendingLogoRequests).toBe(1);
      await browserExpect(logo).toHaveJSProperty("complete", false);
      await browserExpect(logo).toHaveJSProperty("naturalWidth", 0);
    };

    try {
      // The React IIFE mounts after DOM readiness; a pending asset must not gate it.
      await page.addScriptTag({ content: script });
      await browserExpect.poll(() => pendingLogoRequests).toBe(1);
      await browserExpect(cards).toHaveCount(16);
      await browserExpect(cards.locator("h3")).toHaveText(partners.map((partner) => partner.name));
      await browserExpect(cards.getByText(/^Business-owned description \d+\.$/)).toHaveText(partners.map((partner) => partner.description));
      await browserExpect(cards.getByText(/^Published offer \d+$/)).toHaveText(partners.map((partner) => partner.offers[0].title));
      await browserExpect(page.locator(".market-result-count")).toHaveText("16 places");
      await browserExpect(page.getByRole("img", { name: /logo/ })).toHaveCount(1);
      await browserExpect(page.getByRole("textbox", { name: "Search partners" })).toBeEnabled();
      await browserExpect(page.getByRole("button", { name: "Coffee", exact: true })).toBeEnabled();
      await browserExpect(page.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expectLogoPending();
      await expectNoHorizontalOverflow();

      await page.getByRole("button", { name: "Food", exact: true }).click();
      await browserExpect(page.getByRole("button", { name: "Food", exact: true })).toHaveAttribute("aria-pressed", "true");
      await browserExpect(cards.locator("h3")).toHaveText(partners.filter((partner) => partner.category === "Food").map((partner) => partner.name));
      await browserExpect(page.locator(".market-result-count")).toHaveText("8 places");
      await page.getByRole("textbox", { name: "Search partners" }).fill(" COELIAC ");
      await browserExpect(cards.locator("h3")).toHaveText([partners[0].name]);
      await browserExpect(page.locator(".market-result-count")).toHaveText("1 place");
      await expectLogoPending();
      await expectNoHorizontalOverflow();

      await page.getByRole("button", { name: "All", exact: true }).click();
      await page.getByRole("textbox", { name: "Search partners" }).fill("");
      await browserExpect(cards.locator("h3")).toHaveText(partners.map((partner) => partner.name));
      await browserExpect(page.locator(".market-result-count")).toHaveText("16 places");
      await browserExpect(page.getByRole("textbox", { name: "Search partners" })).toHaveValue("");
      await browserExpect(page.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
      const firstCard = cards.first();
      await firstCard.getByText("Offer terms and details", { exact: true }).click();
      await browserExpect(firstCard.getByText(/Exact terms 1: mention Accqui before paying/)).toBeVisible();
      await browserExpect(firstCard.getByText(/Two people maximum; excludes delivery\./)).toBeVisible();
      await browserExpect(firstCard.getByText("0 points", { exact: true })).toBeVisible();
      await browserExpect(firstCard.getByRole("link", { name: "Sign in to check this offer" })).toHaveAttribute("href", `/auth/signin?next=${encodeURIComponent(`/app/offer/${partners[0].offers[0].id}`)}`);
      await expectLogoPending();
      await expectNoHorizontalOverflow();
    } finally { releaseLogo(); }

    await browserExpect(logo).toHaveJSProperty("naturalWidth", 64);
    await browserExpect.poll(() => pendingLogoRequests).toBe(0);
    await browserExpect(cards).toHaveCount(16);
    await expectNoHorizontalOverflow();
  }, 15_000);

  it("shows sixteen places on mobile with official-only artwork and no invented availability", async () => {
    await browserExpect(page.locator(".market-result-count")).toHaveText("16 places");
    await browserExpect(page.getByRole("img", { name: /logo/ })).toHaveCount(1);
    await browserExpect(page.getByRole("button", { name: "Offer today", exact: true })).toHaveCount(0);
    await browserExpect(page.getByText("Closed now", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator("main").evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgb(247, 245, 239)");
    await page.screenshot({ path: resolve(tmpdir(), "accqui-public-catalogue-mobile.png") });
  });

  it("searches published tags and composes category filters without day restrictions", async () => {
    await page.getByRole("textbox", { name: "Search partners" }).fill(" COELIAC ");
    await browserExpect(page.locator(".market-partner-card h3")).toHaveText(["Fixture venue 1"]);
    await page.getByRole("button", { name: "Coffee", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "No places match that search." })).toBeVisible();
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await browserExpect(page.locator(".market-partner-card")).toHaveCount(16);
    await page.getByRole("textbox", { name: "Search partners" }).fill("Exact terms 9:");
    await browserExpect(page.locator(".market-partner-card h3")).toHaveText(["Fixture venue 9"]);
  });

  it("opens exact terms with their costs and UUID account destinations", async () => {
    const partner = syntheticPublicPartners()[0];
    const card = page.locator(".market-partner-card").first();
    await card.getByText("Offer terms and details", { exact: true }).click();
    await browserExpect(card.getByText(/Exact terms 1: mention Accqui before paying/)).toBeVisible();
    await browserExpect(card.getByText("0 points", { exact: true })).toBeVisible();
    await browserExpect(card.getByRole("link", { name: "Sign in to check this offer" })).toHaveAttribute("href", `/auth/signin?next=${encodeURIComponent(`/app/offer/${partner.offers[0].id}`)}`);
    await browserExpect(card.getByRole("link", { name: "See offers and details" })).toHaveAttribute("href", `/rent-rewards/partners/${partner.id}`);
    await browserExpect(card.getByRole("link", { name: /^Directions/ })).toHaveAttribute("href", "https://www.google.com/maps/dir/?api=1&destination=1%20Synthetic%20Street%2C%20LS1%201AA");
  });

  it("updates rename, description, terms and category after a new server projection", async () => {
    const partners = syntheticPublicPartners();
    partners[0] = { ...partners[0], name: "Renamed fixture", category: "Bakery", description: "Edited business description", offers: [{ ...partners[0].offers[0], title: "Changed offer", terms: "Updated terms: take away only." }] };
    await page.evaluate((items) => window.publicCatalogueFixture.replace(items), partners);
    await browserExpect(page.getByRole("heading", { name: "Renamed fixture", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("heading", { name: "Fixture venue 1", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Bakery", exact: true }).click();
    await browserExpect(page.locator(".market-partner-card")).toHaveCount(1);
    await browserExpect(page.getByText("Edited business description", { exact: true })).toBeVisible();
    await page.getByText("Offer terms and details", { exact: true }).click();
    await browserExpect(page.getByText("Updated terms: take away only.", { exact: true })).toBeVisible();
  });

  it("removes hidden records and their offers on refresh without retaining stale names", async () => {
    const partners = syntheticPublicPartners();
    await page.evaluate((items) => window.publicCatalogueFixture.replace(items), partners.slice(1));
    await browserExpect(page.locator(".market-partner-card")).toHaveCount(15);
    await browserExpect(page.getByRole("heading", { name: "Fixture venue 1", exact: true })).toHaveCount(0);
    await browserExpect(page.getByText("Published offer 1", { exact: true })).toHaveCount(0);
    await browserExpect(page.getByRole("img", { name: "Fixture venue 1 logo" })).toHaveCount(0);
  });

  it("renders an empty refresh and safely drops categories no longer published", async () => {
    await page.getByRole("button", { name: "Food", exact: true }).click();
    await page.evaluate(() => window.publicCatalogueFixture.replace([]));
    await browserExpect(page.getByRole("heading", { name: "No partners are published yet." })).toBeVisible();
    await browserExpect(page.locator(".market-result-count")).toHaveText("0 places");
    await browserExpect(page.getByRole("button", { name: "Food", exact: true })).toHaveCount(0);
    await page.evaluate((items) => window.publicCatalogueFixture.replace(items.filter((partner) => partner.category === "Coffee")), syntheticPublicPartners());
    await browserExpect(page.locator(".market-partner-card")).toHaveCount(8);
  });

  it("keeps split and overnight hours readable on mobile and desktop, with omitted days unknown", async () => {
    await page.evaluate((partner) => window.publicCatalogueFixture.detail(partner), syntheticPublicPartners()[0]);
    await browserExpect(page.getByRole("cell", { name: "12:00–14:00, 17:00–22:00", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("cell", { name: "22:00–02:00 (next day)", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("cell", { name: "Not published", exact: true })).toHaveCount(5);
    await browserExpect(page.getByRole("cell", { name: "Closed", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: resolve(tmpdir(), "accqui-public-partner-mobile.png"), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 960 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: resolve(tmpdir(), "accqui-public-partner-desktop.png"), fullPage: true });
  });

  it("renders a partner without locations, hours, offer dates or artwork without fabricating them", async () => {
    const partner = syntheticPublicPartners()[1];
    partner.locations = [{ name: "Unspecified venue", area: "LS1", primary: true }];
    partner.offers = [{ ...partner.offers[0], validTo: undefined }];
    await page.evaluate((item) => window.publicCatalogueFixture.detail(item), partner);
    await browserExpect(page.getByText("Opening hours are not published. Check with the business before you travel.", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Street address is not published.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("link", { name: /^Directions/ })).toHaveCount(0);
    await browserExpect(page.getByRole("img")).toHaveCount(0);
    await browserExpect(page.getByText("Not published", { exact: true })).toBeVisible();
  });
});
