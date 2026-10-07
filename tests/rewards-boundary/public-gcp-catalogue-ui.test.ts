// Real React and Chromium with sixteen synthetic DTOs and intercepted assets.
// This verifies UI behaviour; it is not hosted API or publication acceptance.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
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
const output = process.env.REWARDS_MOBILE_PREVIEW_DIR;
const screenshot = async (name: string, fullPage = false) => {
  if (!output) return;
  mkdirSync(output, { recursive: true });
  await page.screenshot({ path: join(output, name), fullPage });
};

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
          const wrap=(child)=>React.createElement("main",{className:"marketplace market-rewards-simple"},React.createElement("section",{className:"market-section"},child));
          window.publicCatalogueFixture={
            replace(partners){root.render(wrap(React.createElement(PublicRewardsCatalogue,fixtureCatalogueProps(partners))));},
            detail(partner){
              const props=fixtureCatalogueProps([partner]);
              const about=React.createElement("details",{className:"market-disclosure"},React.createElement("summary",null,"About "+partner.name),React.createElement("p",null,partner.description),React.createElement(PublicPartnerTags,{partner}));
              const offers=React.createElement("section",{className:"market-partner-offers"},React.createElement(PublicOfferList,{offers:partner.offers,offerHrefs:props.offerHrefs,detailed:true}),about);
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
  it("shows sixteen places on mobile with official-only artwork and no invented availability", async () => {
    await browserExpect(page.locator(".market-result-count")).toHaveText("16 places");
    await browserExpect(page.getByRole("img", { name: /logo/ })).toHaveCount(1);
    await browserExpect(page.getByRole("button", { name: "Offer today", exact: true })).toHaveCount(0);
    await browserExpect(page.getByText("Closed now", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator("main").evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgb(247, 245, 239)");
    await screenshot("catalogue-390.png");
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
    await browserExpect(card.locator(".market-offer-cost")).toHaveText("0 points");
    await browserExpect(card.getByRole("link", { name: "View offers" })).toHaveAttribute("href", `/rent-rewards/partners/${partner.id}`);
    await browserExpect(card.locator(".market-button")).toHaveCount(1);
    await page.evaluate((item) => window.publicCatalogueFixture.detail(item), partner);
    await browserExpect(page.getByRole("link", { name: "Sign in to view offer" })).toHaveAttribute("href", `/auth/signin?next=${encodeURIComponent(`/app/offer/${partner.offers[0].id}`)}`);
    await browserExpect(page.getByRole("link", { name: /^Directions/ })).toHaveAttribute("href", "https://www.google.com/maps/dir/?api=1&destination=1%20Synthetic%20Street%2C%20LS1%201AA");
  });

  it("updates rename, description, terms and category after a new server projection", async () => {
    const partners = syntheticPublicPartners();
    partners[0] = { ...partners[0], name: "Renamed fixture", category: "Bakery", description: "Edited business description", offers: [{ ...partners[0].offers[0], title: "Changed offer", terms: "Updated terms: take away only." }] };
    await page.evaluate((items) => window.publicCatalogueFixture.replace(items), partners);
    await browserExpect(page.getByRole("heading", { name: "Renamed fixture", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("heading", { name: "Fixture venue 1", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Bakery", exact: true }).click();
    await browserExpect(page.locator(".market-partner-card")).toHaveCount(1);
    await browserExpect(page.getByText("Edited business description", { exact: true })).toHaveCount(0);
    await page.getByText("Offer terms and details", { exact: true }).click();
    await browserExpect(page.getByText("Updated terms: take away only.", { exact: true })).toBeVisible();
    await page.evaluate((item) => window.publicCatalogueFixture.detail(item), partners[0]);
    await page.getByText("About Renamed fixture", { exact: true }).click();
    await browserExpect(page.getByText("Edited business description", { exact: true })).toBeVisible();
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
    await page.getByText("Opening hours", { exact: true }).click();
    await browserExpect(page.getByRole("cell", { name: "12:00–14:00, 17:00–22:00", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("cell", { name: "22:00–02:00 (next day)", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("cell", { name: "Not published", exact: true })).toHaveCount(5);
    await browserExpect(page.getByRole("cell", { name: "Closed", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await screenshot("partner-390-hours.png", true);
    await page.setViewportSize({ width: 1280, height: 960 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await screenshot("partner-desktop.png", true);
  });

  it("renders a partner without locations, hours, offer dates or artwork without fabricating them", async () => {
    const partner = syntheticPublicPartners()[1];
    partner.locations = [{ name: "Unspecified venue", area: "LS1", primary: true }];
    partner.offers = [{ ...partner.offers[0], validTo: undefined }];
    await page.evaluate((item) => window.publicCatalogueFixture.detail(item), partner);
    await page.getByText("Opening hours", { exact: true }).click();
    await page.getByText("Offer terms and details", { exact: true }).click();
    await browserExpect(page.getByText("Opening hours are not published. Check with the business before you travel.", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Street address is not published.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("link", { name: /^Directions/ })).toHaveCount(0);
    await browserExpect(page.getByRole("img")).toHaveCount(0);
    await browserExpect(page.getByText("Not published", { exact: true })).toBeVisible();
  });

  it.each([320, 390, 430, 768, 1280])("keeps %ipx screens compact with readable costs and keyboard-accessible full terms", async (width) => {
    await page.setViewportSize({ width, height: 844 });
    const card = page.locator(".market-partner-card").first();
    const terms = card.getByText(/Exact terms 1: mention Accqui before paying/);
    await browserExpect(terms).not.toBeVisible();
    await browserExpect(card.locator(".market-offer-cost")).toHaveText("0 points");
    await browserExpect(page.locator(".market-partner-card").nth(1).locator(".market-offer-cost")).toHaveText("200 points");
    await browserExpect(card.locator(".market-offer-expiry")).toHaveText("Until 30 Nov 2026");
    const action = card.getByRole("link", { name: "View offers" });
    expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const summary = card.locator("summary");
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await summary.focus();
    await page.keyboard.press("Enter");
    await browserExpect(terms).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press("Enter");
    await browserExpect(terms).not.toBeVisible();
    expect(await page.getByRole("textbox", { name: "Search partners" }).evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16);
    await page.evaluate((partner) => window.publicCatalogueFixture.detail(partner), syntheticPublicPartners()[0]);
    await browserExpect(page.getByRole("link", { name: "Sign in to view offer" })).toBeVisible();
    await browserExpect(page.getByText("Opening hours", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await screenshot(`partner-${width}-clean.png`, true);
  });
});
