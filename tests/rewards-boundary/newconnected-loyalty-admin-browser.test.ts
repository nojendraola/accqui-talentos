// Real page, shell, actions and CSS in offline Chromium. Synthetic transport
// only: not live Auth/SQL, Next action wire, mobile device or hosted acceptance.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { rolldown } from "rolldown";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { item, now } from "./newconnected-loyalty-admin-test-data";
type Harness = Window & typeof globalThis & { loyaltyQA: {
  mode: string; state: string; mutations: { operation: string; pin: unknown; input: unknown }[];
  reads: number; refreshes: number; writes: string[]; finish: () => void;
  render: (state: string, published?: boolean) => Promise<void>;
} };
let browser: Browser, context: BrowserContext, page: Page, script: string, css: string, logo: string;
const network: string[] = [], errors: string[] = [];
beforeAll(async () => {
  const globals = (await readFile(resolve("src/app/globals.css"), "utf8")).replace(/^@import\s+url\([^\n]+\);\s*$/gm, "");
  css = (await postcss([tailwind({ base: process.cwd(), optimize: false })]).process(globals, { from: resolve("src/app/globals.css") })).css
    + await readFile(resolve("src/app/admin/rewards/workspace.css"), "utf8");
  logo = await readFile(resolve("public/accqui-logo.svg"), "utf8");
  const bundle = await rolldown({ input: "\0loyalty-admin-entry", platform: "browser",
    transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{ name: "offline-loyalty-admin", resolveId(id) {
      if (id === "\0loyalty-admin-entry") return id;
      if (id === "@/lib/rewards/admin-loyalty") return "\0loyalty-service";
      if (["next/link", "next/navigation", "next/cache"].includes(id)) return `\0${id}`;
      if (/api-credential|private-api-transport|partner-access|firebase|supabase|identity-platform|google-auth|^node:/.test(id)) throw new Error(`Real service import forbidden in offline QA: ${id}`);
      if (id.startsWith("@/")) {
        const stem = resolve("src", id.slice(2)), found = [stem, `${stem}.tsx`, `${stem}.ts`].find(existsSync);
        if (!found) throw new Error(`Missing owned source ${id}`); return found;
      }
      if (id.startsWith("next/")) throw new Error(`Unmocked Next import ${id}`);
    }, load(id) {
      if (id === "\0next/link") return 'import React from "react";export default function Link({prefetch,...props}){return React.createElement("a",props);}';
      if (id === "\0next/navigation") return 'export function usePathname(){return "/admin/rewards/loyalty";}';
      if (id === "\0next/cache") return 'export function revalidatePath(){window.loyaltyQA.refreshes++;void window.loyaltyQA.refresh();}';
      if (id === "\0loyalty-service") return `
        export class AdminLoyaltyError extends Error {constructor(code,attempted=false){super("Synthetic refusal");this.code=code;this.attempted=attempted;}}
        export function adminLoyaltyEnabled(){return window.loyaltyQA.state!=="disabled";}
        export function adminLoyaltyObservedAt(){return ${now};}
        export const adminLoyaltyTransport={
          async list(){const q=window.loyaltyQA;q.reads++;if(["forbidden","unavailable"].includes(q.state))throw new AdminLoyaltyError(q.state);return {items:q.state==="empty"?[]:[q.item]};},
          async mutate(operation,pin,input){const q=window.loyaltyQA;q.mutations.push({operation,pin,input});
            if(q.mode==="pending")await new Promise(resolve=>q.finish=resolve);
            if(q.mode==="unknown")throw new AdminLoyaltyError("unavailable",true);
            if(q.mode==="forbidden")throw new AdminLoyaltyError("forbidden");
            if(operation==="publish")q.item={...q.item,published:true};
            if(operation==="revoke")q.item={...q.item,published:false};
            if(operation==="reviews")q.item={...q.item,superAdminReview:{id:"00000000-0000-4000-8000-000000000009",reviewedAt:new Date(${now}).toISOString(),validUntil:input.validUntil}};
            return q.item;
          }
        };
      `;
      if (id === "\0loyalty-admin-entry") return `
        import React from "react";import {createRoot} from "react-dom/client";
        import Page from ${JSON.stringify(resolve("src/app/admin/rewards/loyalty/page.tsx"))};
        import {RewardsAdminShell} from ${JSON.stringify(resolve("src/components/rewards/admin/RewardsAdminShell.tsx"))};
        window.loyaltyQA={state:"ready",mode:"pending",item:${JSON.stringify(item)},mutations:[],reads:0,refreshes:0,writes:[],finish:()=>{}};
        Storage.prototype.setItem=function(key){window.loyaltyQA.writes.push(key);};
        const root=createRoot(document.getElementById("root"));
        window.loyaltyQA.refresh=async()=>root.render(React.createElement(RewardsAdminShell,{displayName:"Synthetic admin",operationsEnabled:true,designPreview:false},await Page()));
        window.loyaltyQA.render=async(state,published=false)=>{Object.assign(window.loyaltyQA,{state,item:{...${JSON.stringify(item)},published},reads:0,mutations:[],refreshes:0});await window.loyaltyQA.refresh();};
        void window.loyaltyQA.render("ready");
      `;
    } }] });
  try { const output = await bundle.generate({ format: "iife" }); script = output.output.filter(value => value.type === "chunk").map(value => value.code).join("\n"); }
  finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 45_000);
beforeEach(async () => {
  network.length = 0; errors.length = 0;
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", serviceWorkers: "block" });
  await context.route("**/*", async route => {
    const url = route.request().url();
    if (url === "http://localhost/") await route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><title>Offline loyalty admin QA</title><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>' });
    else if (url === "http://localhost/accqui-logo.svg") await route.fulfill({ contentType: "image/svg+xml", body: logo });
    else { network.push(url); await route.abort(); }
  });
  page = await context.newPage(); page.setDefaultTimeout(3000); page.on("pageerror", error => errors.push(error.message));
  await page.goto("http://localhost/"); await page.addStyleTag({ content: css }); await page.addScriptTag({ content: script });
  await browserExpect(page.getByRole("heading", { name: "Review the promise. Publish with care." })).toBeVisible();
});
afterEach(async () => {
  try {
    expect(network).toEqual([]); expect(errors).toEqual([]);
    expect(await page.evaluate(() => ({ writes: (window as Harness).loyaltyQA.writes, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }))).toEqual({ writes: [], local: 0, session: 0, cookie: "" });
  } finally { await context?.close(); }
});
afterAll(async () => { await browser?.close(); });
describe("offline real loyalty admin page/actions", () => {
  it.each([320, 390, 768, 1280])("fits %spx with accessible controls, official artwork and no hidden overflow", async width => {
    await page.setViewportSize({ width, height: 844 }); await page.getByText("Exact fingerprints and source boundaries", { exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await browserExpect(page.locator("main img")).toHaveAttribute("src", "/accqui-logo.svg");
    expect((await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations.map(v => v.id)).toEqual([]);
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.mutations)).toEqual([]);
  });
  it("requires chosen UTC review expiry and confirmation, preserves pending state, then renders committed record", async () => {
    const expiry = page.getByLabel("Review valid until · UTC (choose explicitly)"); await browserExpect(expiry).toHaveValue("");
    await page.getByRole("button", { name: "Record review" }).click(); expect(await page.evaluate(() => (window as Harness).loyaltyQA.mutations)).toEqual([]);
    await expiry.fill("2026-10-07T12:00"); await page.getByLabel("I reviewed this exact version", { exact: false }).check();
    await page.getByRole("button", { name: "Record review" }).focus(); await page.keyboard.press("Enter");
    await browserExpect(page.getByRole("button", { name: "Awaiting confirmation…" })).toBeDisabled();
    await browserExpect(page.getByRole("button", { name: "Publish version" })).toBeDisabled();
    await browserExpect(page.getByText("Review recorded with your chosen expiry.", { exact: true })).toHaveCount(0);
    await page.evaluate(() => { (window as Harness).loyaltyQA.mode = "ready"; (window as Harness).loyaltyQA.finish(); });
    await browserExpect(page.getByRole("status")).toContainText("Review recorded with your chosen expiry");
    await browserExpect(page.getByRole("region", { name: "Super Admin review" })).toContainText("7 Oct 2026");
    const attempts = await page.evaluate(() => (window as Harness).loyaltyQA.mutations);
    expect(attempts).toHaveLength(1); expect(attempts[0]!.input).toEqual({ confirm: true, validUntil: "2026-10-07T12:00:00.000Z" });
    expect(attempts[0]!.pin).toMatchObject({ partnerId: item.program.partnerId, version: 1, termsDigest: item.termsDigest });
  });
  it("unknown publication never becomes success and locks all writes without retry", async () => {
    await page.getByLabel("Publish only this version", { exact: false }).check(); await page.getByRole("button", { name: "Publish version" }).click();
    await browserExpect(page.getByText("Not published", { exact: true })).toBeVisible();
    await page.evaluate(() => { (window as Harness).loyaltyQA.mode = "unknown"; (window as Harness).loyaltyQA.finish(); });
    await browserExpect(page.getByRole("alert")).toContainText("No success is assumed");
    await browserExpect(page.getByRole("button", { name: "Publish version" })).toBeDisabled();
    await browserExpect(page.getByRole("button", { name: "Record review" })).toBeDisabled();
    await browserExpect(page.getByRole("button", { name: "Reload before another action" })).toBeVisible();
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.mutations.length)).toBe(1);
  });
  it("confirmed publish and revoke render only after acknowledgement and revalidation", async () => {
    await page.evaluate(() => { (window as Harness).loyaltyQA.mode = "ready"; });
    await page.getByLabel("Publish only this version", { exact: false }).check(); await page.getByRole("button", { name: "Publish version" }).click();
    await browserExpect(page.getByRole("status")).toContainText("Publication recorded.");
    await browserExpect(page.getByRole("button", { name: "Record review" })).toBeDisabled();
    await page.getByLabel("Revoke publication; preserve", { exact: false }).check(); await page.getByRole("button", { name: "Revoke publication" }).click();
    await browserExpect(page.getByRole("status")).toContainText("Publication revoked");
    await browserExpect(page.getByText("Revocation confirmed", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.mutations.map(m => m.operation))).toEqual(["publish", "revoke"]);
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.refreshes)).toBe(2);
  });
  it.each(["disabled", "forbidden", "unavailable", "empty"])("renders %s truthfully without mutation forms or fabricated publication", async state => {
    await page.evaluate(async state => (window as Harness).loyaltyQA.render(state), state);
    await browserExpect(page.locator('main input[name="operation"]')).toHaveCount(0);
    await browserExpect(page.getByText("Publication recorded", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.mutations)).toEqual([]);
    if (state === "disabled") expect(await page.evaluate(() => (window as Harness).loyaltyQA.reads)).toBe(0);
  });
});
