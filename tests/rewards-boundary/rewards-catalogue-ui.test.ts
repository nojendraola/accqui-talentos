// Real React and local Chromium with synthetic, intercepted content only.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { rolldown } from "rolldown";
import { resolve } from "node:path";

let browser: Browser;
let context: BrowserContext;
let page: Page;
let script: string;
const network: string[] = [];

beforeAll(async () => {
  const bundle = await rolldown({
    input: "\0catalogue-entry", platform: "browser",
    transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{
      name: "isolated-catalogue-fixture",
      resolveId(id) {
        if (id.endsWith(".module.css")) return "\0catalogue-styles.js";
        if (id === "\0catalogue-entry" || id === "next/link" || id === "@/app/app/favourite-actions") return `\0${id.replace(/^\0/, "")}`;
        if (id.startsWith("@/")) return resolve("src", id.slice(2)) + ".ts";
      },
      load(id) {
        if (id === "\0next/link") return 'import React from "react"; export default function Link(props) { return React.createElement("a",props); }';
        if (id === "\0@/app/app/favourite-actions") return "export async function saveFavourite(input) { window.saves.push(input); return {ok:true,...input}; }";
        if (id === "\0catalogue-styles.js") return 'export default {};';
        if (id === "\0catalogue-entry") return `
          import React from "react";
          import {createRoot} from "react-dom/client";
          import {DiscoveryFilters} from ${JSON.stringify(resolve("src/components/rewards/DiscoveryFilters.tsx"))};
          import {partnerVisitHours} from ${JSON.stringify(resolve("src/lib/rewards/discovery-partners.ts"))};
          const owned={slug:"11111111-1111-4111-8111-111111111111",name:"Fixture kitchen",category:"Food",tags:["Coeliac friendly"],ownedOpeningHours:[{day:1,opens:"12:00",closes:"14:00"},{day:1,opens:"17:00",closes:"22:00"}],google:{openNow:true,rating:4.5,weekdayDescriptions:["Monday: Open all day"]}};
          owned.visitHours=partnerVisitHours(owned,new Date("2026-10-05T14:00:00Z"));
          const partners=[
            {...owned,saveable:true,href:"/app/partner/"+owned.slug},
            {slug:"source-fixture",name:"Fixture source",category:"Coffee",saveable:false,href:"/rent-rewards/partners/source-fixture"}
          ].map(p=>({...p,area:"Fixture area",headline:"Fixture headline",detail:"Fixture terms",distance:"LS1",points:0,tint:"#142c49",repeatVisit:""}));
          window.saves=[];
          createRoot(document.getElementById("root")).render(React.createElement(DiscoveryFilters,{partners,initialFavourites:[owned.slug]}));
        `;
      },
    }],
  });
  try {
    const generated = await bundle.generate({ format: "iife" });
    script = generated.output.filter((item) => item.type === "chunk").map((item) => item.code).join("\n");
  } finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 30_000);

beforeEach(async () => {
  network.length = 0;
  context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route("**/*", async (route) => {
    if (route.request().url() === "http://catalogue.test/") await route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    else { network.push(route.request().url()); await route.abort(); }
  });
  page = await context.newPage();
  await page.goto("http://catalogue.test/");
  await page.addScriptTag({ content: script });
  await browserExpect(page.locator(".rewards-place-card")).toHaveCount(2);
});
afterEach(async () => { await context?.close(); });
afterAll(async () => { await browser?.close(); });

describe("member catalogue search and visit-hours UI", () => {
  it("finds a tag absent from displayed text and composes category/saved filters", async () => {
    await page.getByRole("textbox", { name: "Search places and offers" }).fill(" COELIAC ");
    await browserExpect(page.locator(".rewards-place-card strong")).toHaveText(["Fixture kitchen"]);
    await page.getByRole("button", { name: "Food", exact: true }).click();
    await page.getByRole("button", { name: "Saved places", exact: true }).click();
    await browserExpect(page.locator(".rewards-place-card")).toHaveAttribute("href", "/app/partner/11111111-1111-4111-8111-111111111111");
    expect(network).toEqual([]);
    expect(await page.evaluate(() => (window as Window & typeof globalThis & { saves: unknown[] }).saves)).toEqual([]);
  });
  it("shows owned status with its source, overriding conflicting Google open-now", async () => {
    await browserExpect(page.getByText("Closed now · Business hours · 4.5 ★", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Open now", { exact: true })).toHaveCount(0);
  });
  it("keeps public terms links without granting source entries a member save action", async () => {
    const source = page.locator("article").filter({ hasText: "Fixture source" });
    await browserExpect(source.getByRole("link")).toHaveAttribute("href", "/rent-rewards/partners/source-fixture");
    await browserExpect(source.getByRole("button")).toHaveCount(0);
    await browserExpect(source.getByText("See published offer terms", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Open offer · no points needed", { exact: true })).toHaveCount(0);
    expect(network).toEqual([]);
  });
});
