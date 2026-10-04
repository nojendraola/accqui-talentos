// Real card/component and Server Action validation in Chromium; all transports
// are synthetic. Not provider issuance, hosted auth or Next wire acceptance.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { rolldown } from "rolldown";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
type Harness = Window & typeof globalThis & { walletQA: { attempts: string[]; writes: string[]; mode: string;
  render: (enabled: boolean) => void; finish: () => void } };
let browser: Browser, context: BrowserContext, page: Page, script: string, css: string, logo: string;
const blocked: string[] = [];
beforeAll(async () => {
  const globals = (await readFile(resolve("src/app/globals.css"), "utf8")).replace(/^@import\s+url\([^\n]+\);\s*$/gm, "");
  css = (await postcss([tailwind({ base: process.cwd(), optimize: false })]).process(globals, { from: resolve("src/app/globals.css") })).css
    + await readFile(resolve("src/app/designs/rewards.css"), "utf8") + await readFile(resolve("src/components/rewards/renter-club.css"), "utf8");
  logo = await readFile(resolve("public/accqui-logo.svg"), "utf8");
  const bundle = await rolldown({ input: "\0wallet-entry", platform: "browser", transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{ name: "offline-native-wallet", resolveId(id) {
      if (id === "\0wallet-entry") return id;
      if (id === "@/lib/rewards/native-wallet-transport") return "\0wallet-transport";
      if (id === "next/link") return "\0next-link";
      if (/api-credential|private-api-transport|partner-access|firebase|supabase|identity-platform|google-auth|^node:/.test(id)) throw new Error(`Unmocked wallet dependency: ${id}`);
      if (id.startsWith("@/")) {
        const stem = resolve("src", id.slice(2)), found = [stem, `${stem}.tsx`, `${stem}.ts`].find(existsSync);
        if (!found) throw new Error(`Missing wallet source: ${id}`); return found;
      }
    }, load(id) {
      if (id === "\0next-link") return 'import React from "react";export default function Link({prefetch,...props}){return React.createElement("a",props);}';
      if (id === "\0wallet-transport") return `
        export class NativeWalletError extends Error {constructor(code){super("Synthetic refusal");this.code=code;}}
        export const nativeWalletTransport={async createAddLink(platform){
          window.walletQA.attempts.push(platform);
          if(window.walletQA.mode==="pending") await new Promise(resolve=>window.walletQA.finish=resolve);
          if(window.walletQA.mode==="unavailable") throw new NativeWalletError("unavailable");
          if(window.walletQA.mode==="disabled") throw new NativeWalletError("disabled");
          return {platform,url:"https://wallet.test/exchange/synthetic",expiresAt:new Date(Date.now()+1000).toISOString()};
        }};
      `;
      if (id === "\0wallet-entry") return `
        import React from "react";import {createRoot} from "react-dom/client";
        import {NativeWalletActions} from ${JSON.stringify(resolve("src/components/rewards/NativeWalletActions.tsx"))};
        import {RenterClubCard} from ${JSON.stringify(resolve("src/components/rewards/RenterClubCard.tsx"))};
        window.walletQA={attempts:[],writes:[],mode:"pending",finish:()=>{}};
        Storage.prototype.setItem=function(key){window.walletQA.writes.push(key);};
        const root=createRoot(document.getElementById("root"));
        window.walletQA.render=enabled=>root.render(React.createElement(React.Fragment,null,
          React.createElement(RenterClubCard,{displayName:"Synthetic Member",availablePoints:0,status:{rentVerified:true,membershipReference:"SYNTHETIC-0001"}}),
          React.createElement(NativeWalletActions,{key:String(enabled),enabled})));
        window.walletQA.render(true);
      `;
    } }] });
  try { const generated = await bundle.generate({ format: "iife" }); script = generated.output.filter((item) => item.type === "chunk").map((item) => item.code).join("\n"); } finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 30000);
beforeEach(async () => {
  blocked.length = 0; context = await browser.newContext({ viewport: { width: 320, height: 740 }, serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (url === "http://localhost/wallet-qa") await route.fulfill({ contentType: "text/html", body: '<html lang="en"><title>Offline native wallet QA</title><meta name="viewport" content="width=device-width,initial-scale=1"><main class="rewards-app"><h1>Membership card</h1><div id="root"></div></main></html>' });
    else if (url === "http://localhost/accqui-logo.svg") await route.fulfill({ contentType: "image/svg+xml", body: logo });
    else { blocked.push(url); await route.abort(); }
  });
  page = await context.newPage(); page.setDefaultTimeout(3000); await page.clock.install({ time: new Date("2026-10-03T12:00:00.000Z") });
  await page.goto("http://localhost/wallet-qa"); await page.addStyleTag({ content: css }); await page.addScriptTag({ content: script });
  await browserExpect(page.getByRole("button", { name: "Request Apple Wallet link" })).toBeVisible();
});
afterEach(async () => { expect(blocked).toEqual([]); await context?.close(); }); afterAll(async () => { await browser?.close(); });
describe("explicit native wallet UI, mock-only integration", () => {
  it("preserves the sole approved branded card and never issues on mount or default-off render", async () => {
    await browserExpect(page.getByRole("heading", { name: "Synthetic Member" })).toHaveCount(1);
    await browserExpect(page.getByRole("img", { name: "Accqui", exact: true })).toHaveAttribute("src", "/accqui-logo.svg");
    expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual([]);
    await page.evaluate(() => (window as Harness).walletQA.render(false));
    await browserExpect(page.getByRole("button", { name: "Request Apple Wallet link" })).toBeDisabled();
    await browserExpect(page.getByRole("button", { name: "Request Google Wallet link" })).toBeDisabled();
    await browserExpect(page.getByText("Native wallet passes are not open or configured yet.", { exact: false })).toBeVisible();
    expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual([]);
  });
  it("keyboard requests once, disables pending submissions and requires a second explicit link click", async () => {
    await page.getByRole("button", { name: "Request Apple Wallet link" }).focus(); await page.keyboard.press("Enter");
    await browserExpect(page.getByRole("status")).toContainText("Nothing has been confirmed");
    await browserExpect(page.getByRole("button", { name: "Request Google Wallet link" })).toBeDisabled();
    await browserExpect(page.getByRole("link", { name: "Open Apple Wallet link" })).toHaveCount(0);
    await page.evaluate(() => { (window as Harness).walletQA.mode = "ready"; (window as Harness).walletQA.finish(); });
    const link = page.getByRole("link", { name: "Open Apple Wallet link" });
    await browserExpect(link).toHaveAttribute("href", "https://wallet.test/exchange/synthetic"); await browserExpect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    await browserExpect(page.getByRole("status")).toBeFocused();
    await page.keyboard.press("Tab"); await browserExpect(link).toBeFocused();
    expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual(["apple"]);
    expect(page.url()).toBe("http://localhost/wallet-qa");
  });
  it("removes expired links without automatic refresh, re-issuance or navigation", async () => {
    await page.evaluate(() => { (window as Harness).walletQA.mode = "ready"; }); await page.getByRole("button", { name: "Request Google Wallet link" }).click();
    await browserExpect(page.getByRole("link", { name: "Open Google Wallet link" })).toBeVisible();
    await page.clock.fastForward(1001); await browserExpect(page.getByRole("link", { name: "Open Google Wallet link" })).toHaveCount(0);
    await browserExpect(page.getByRole("status")).toContainText("expired or is unavailable");
    expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual(["google"]);
  });
  it("keeps missing-provider and unknown outcomes honest, private and explicitly retryable", async () => {
    await page.evaluate(() => { (window as Harness).walletQA.mode = "unavailable"; }); await page.getByRole("button", { name: "Request Apple Wallet link" }).click();
    await browserExpect(page.getByRole("alert")).toContainText("no pass has been confirmed"); await browserExpect(page.getByRole("alert")).toBeFocused();
    await browserExpect(page.getByRole("link", { name: /Open .* Wallet link/ })).toHaveCount(0);
    expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual(["apple"]);
    expect(await page.evaluate(() => ({ writes: (window as Harness).walletQA.writes, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }))).toEqual({ writes: [], local: 0, session: 0, cookie: "" });
    expect(await context.cookies()).toEqual([]); expect(await page.content()).not.toMatch(/Bearer |gs:\/\/|type="file"/);
    await page.getByRole("button", { name: "Request Apple Wallet link" }).click(); expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual(["apple", "apple"]);
  });
  it.each([320, 390, 1280])("keeps card and actions keyboard-accessible and free of narrow overflow at %spx", async (width) => {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole("button", { name: "Request Apple Wallet link" }).focus(); await page.keyboard.press("Tab");
    await browserExpect(page.getByRole("button", { name: "Request Google Wallet link" })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(audit.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }))).toEqual([]);
  });
});
