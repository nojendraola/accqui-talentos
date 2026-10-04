// Real React + local Chromium, isolated from Next/server actions/cloud services.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { rolldown } from "rolldown";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

let browser: Browser;
let context: BrowserContext;
let page: Page;
let script: string;
const network: string[] = [];
type Harness = Window & typeof globalThis & {
  render: (enabled?: boolean) => void;
  unmount: () => void;
  requests: { success: (value: { coords: { latitude: number; longitude: number } }) => void; error: (value: { code: number }) => void; options: PositionOptions }[];
  saves: unknown[];
  storageWrites: string[];
};

beforeAll(async () => {
  const bundle = await rolldown({
    input: "\0radius-entry", platform: "browser",
    transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{
      name: "isolated-radius-fixture",
      resolveId(id) {
        if (id.endsWith(".module.css")) return "\0radius-styles.js";
        if (id === "\0radius-entry" || id === "next/link" || id === "@/app/app/favourite-actions") return `\0${id.replace(/^\0/, "")}`;
        if (id.startsWith("@/")) return resolve("src", id.slice(2)) + (id.endsWith(".tsx") ? "" : ".ts");
      },
      load(id) {
        if (id === "\0next/link") return 'import React from "react"; export default function Link(props) { return React.createElement("a",props); }';
        if (id === "\0@/app/app/favourite-actions") return "export async function saveFavourite(input) { window.saves.push(input); return {ok:true,...input}; }";
        if (id === "\0radius-styles.js") return 'export default {panel:"panel",heading:"heading",controls:"controls",locate:"locate",clear:"clear",status:"status",note:"note"};';
        if (id === "\0radius-entry") return `
          import React from "react";
          import {createRoot} from "react-dom/client";
          import {DiscoveryFilters} from ${JSON.stringify(resolve("src/components/rewards/DiscoveryFilters.tsx"))};
          const partners = [
            {slug:"far",name:"Far cafe",category:"Coffee",locations:[{latitude:0,longitude:0.1}]},
            {slug:"unknown",name:"Unknown cafe",category:"Coffee"},
            {slug:"near",name:"Near cafe",category:"Coffee",locations:[{latitude:0,longitude:0.01}]},
            {slug:"food",name:"Near food",category:"Food",locations:[{latitude:0,longitude:0.005}]}
          ].map(p=>({...p,href:"/app/partner/"+p.slug,saveable:true,area:"Test area",headline:"Test offer",detail:"Test terms",distance:"Test postcode",points:0,tint:"#142c49",repeatVisit:""}));
          window.saves=[]; window.requests=[]; window.storageWrites=[];
          Storage.prototype.setItem=function(key) { window.storageWrites.push(key); };
          Object.defineProperty(navigator,"geolocation",{configurable:true,value:{getCurrentPosition(success,error,options){window.requests.push({success,error,options});}}});
          const root=createRoot(document.getElementById("root"));
          window.render=(enabled)=>root.render(React.createElement(DiscoveryFilters,{partners,initialFavourites:["near"],locationDiscoveryEnabled:enabled}));
          window.unmount=()=>root.unmount();
          window.render(true);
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
    if (route.request().url() === "http://radius.test/") await route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    else { network.push(route.request().url()); await route.abort(); }
  });
  page = await context.newPage();
  page.setDefaultTimeout(2_000);
  await page.goto("http://radius.test/");
  await page.addStyleTag({ content: await readFile(resolve("src/components/rewards/discovery-radius.module.css"), "utf8") });
  await page.addScriptTag({ content: script });
  await browserExpect(page.getByRole("button", { name: "Use my location", exact: true })).toBeVisible();
});
afterEach(async () => { await context?.close(); });
afterAll(async () => { await browser?.close(); });

async function locate() {
  await page.getByRole("button", { name: "Use my location", exact: true }).click();
  await page.evaluate(() => (window as Harness).requests.at(-1)!.success({ coords: { latitude: 0, longitude: 0 } }));
  await browserExpect(page.getByLabel("Radius", { exact: true })).toBeEnabled();
}
async function names() { return page.locator(".rewards-place-card strong").allTextContents(); }

describe("optional discovery location UI", () => {
  it("starts off, never automatically requests permission, and drops a pending fix when disabled", async () => {
    expect(await page.evaluate(() => (window as Harness).requests.length)).toBe(0);
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await page.evaluate(() => (window as Harness).render(false));
    await browserExpect(page.getByRole("region", { name: "Discover nearby places" })).toHaveCount(0);
    await page.evaluate(() => (window as Harness).requests[0].success({ coords: { latitude: 0, longitude: 0 } }));
    await page.evaluate(() => (window as Harness).render()); // Omitted prop fails closed.
    await browserExpect(page.getByRole("region", { name: "Discover nearby places" })).toHaveCount(0);
    await page.evaluate(() => (window as Harness).render(true));
    await browserExpect(page.getByLabel("Radius", { exact: true })).toBeDisabled();
    expect(await names()).toEqual(["Far cafe", "Unknown cafe", "Near cafe", "Near food"]);
  });
  it("composes radius, nearest, search, category and saved filters, preserving offer links", async () => {
    await locate();
    expect(await names()).toHaveLength(4);
    await page.getByLabel("Sort by", { exact: true }).selectOption("nearest");
    expect(await names()).toEqual(["Near food", "Near cafe", "Far cafe", "Unknown cafe"]);
    await browserExpect(page.getByText("Distance unavailable", { exact: false })).toBeVisible();
    await page.getByLabel("Radius", { exact: true }).selectOption("3");
    expect(await names()).toEqual(["Near food", "Near cafe"]);
    await page.getByRole("button", { name: "Coffee", exact: true }).click();
    await page.getByRole("button", { name: "Saved places", exact: true }).click();
    await page.getByRole("textbox", { name: "Search places and offers" }).fill("Near");
    expect(await names()).toEqual(["Near cafe"]);
    await browserExpect(page.locator(".rewards-place-card")).toHaveAttribute("href", "/app/partner/near");
    await page.getByRole("button", { name: "Clear location", exact: true }).click();
    expect(await names()).toEqual(["Near cafe"]);
    await page.getByRole("button", { name: "Unsave Near cafe", exact: true }).click();
    await browserExpect(page.getByText("No saved places match")).toBeVisible();
    expect(await page.evaluate(() => (window as Harness).saves)).toEqual([{ partnerId: "near", favourite: false }]);
  });
  it.each([1, 2, 3])("recovers safely from geolocation error %s with all offers available", async (code) => {
    await locate();
    await page.getByLabel("Radius", { exact: true }).selectOption("1");
    await page.getByRole("button", { name: "Update my location", exact: true }).click();
    await page.evaluate((code) => (window as Harness).requests.at(-1)!.error({ code }), code);
    await browserExpect(page.getByLabel("Radius", { exact: true })).toBeDisabled();
    await browserExpect(page.getByRole("status").filter({ hasText: "all distances" })).toBeVisible();
    expect(await names()).toHaveLength(4);
    await locate();
  });
  it("bounds unanswered requests and rejects stale callbacks after timeout, clear and unmount", async () => {
    await page.clock.install();
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await page.clock.fastForward(10_001);
    await browserExpect(page.getByText(/took too long/)).toBeVisible();
    await page.evaluate(() => (window as Harness).requests[0].success({ coords: { latitude: 0, longitude: 0 } }));
    await browserExpect(page.getByLabel("Radius", { exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await page.getByRole("button", { name: "Clear location", exact: true }).click();
    await page.evaluate(() => (window as Harness).requests[1].success({ coords: { latitude: 0, longitude: 0 } }));
    await browserExpect(page.getByLabel("Radius", { exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await page.evaluate(() => { (window as Harness).unmount(); (window as Harness).requests[2].success({ coords: { latitude: 0, longitude: 0 } }); });
    expect(await page.locator("#root").textContent()).toBe("");
  });
  it("does not persist, send or put precise device coordinates in the URL or DOM", async () => {
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await page.evaluate(() => (window as Harness).requests[0].success({ coords: { latitude: 53.81234567, longitude: -1.51234567 } }));
    await browserExpect(page.getByLabel("Radius", { exact: true })).toBeEnabled();
    expect(page.url()).toBe("http://radius.test/");
    expect(await page.content()).not.toMatch(/53\.81234567|-1\.51234567/);
    expect(await page.evaluate(() => ({ writes: (window as Harness).storageWrites, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }))).toEqual({ writes: [], local: 0, session: 0, cookie: "" });
    expect(network).toEqual([]);
    expect(await page.evaluate(() => (window as Harness).requests[0].options)).toEqual({ enableHighAccuracy: false, maximumAge: 0, timeout: 10_000 });
    await page.getByRole("button", { name: "Save Far cafe", exact: true }).click();
    expect(await page.evaluate(() => (window as Harness).saves)).toEqual([{ partnerId: "far", favourite: true }]);
  });
  it("keeps the catalogue available when location is unsupported or throws", async () => {
    await page.evaluate(() => Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined }));
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await browserExpect(page.getByText(/does not support location/)).toBeVisible();
    expect(await names()).toHaveLength(4);
    await page.evaluate(() => Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition() { throw new Error("Unavailable"); } } }));
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await browserExpect(page.getByText(/Your location is unavailable/)).toBeVisible();
    await browserExpect(page.getByLabel("Radius", { exact: true })).toBeDisabled();
  });
  it("refuses malformed fixes and a cancelled request cannot replace a newer fix", async () => {
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await page.evaluate(() => (window as Harness).requests[0].success({ coords: { latitude: NaN, longitude: 0 } }));
    await browserExpect(page.getByLabel("Radius", { exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Use my location", exact: true }).click();
    await page.getByRole("button", { name: "Clear location", exact: true }).click();
    await locate();
    await page.getByLabel("Radius", { exact: true }).selectOption("3");
    await page.evaluate(() => (window as Harness).requests[1].success({ coords: { latitude: 80, longitude: 80 } }));
    expect(await names()).toEqual(["Near cafe", "Near food"]);
  });
  it("supports keyboard controls, live status and the narrow layout", async () => {
    await page.getByRole("button", { name: "Use my location", exact: true }).focus();
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as Harness).requests.length)).toBe(1);
    await browserExpect(page.getByRole("status").filter({ hasText: "Finding your location" })).toHaveAttribute("aria-live", "polite");
    const panel = page.getByRole("region", { name: "Discover nearby places" });
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.getByRole("button", { name: "Clear location", exact: true }).focus();
    await page.keyboard.press("Enter");
    await browserExpect(page.getByText("Location cleared. Browsing all distances.")).toBeVisible();
  });
});
