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
  ttlMs: number; render: (enabled: boolean, card?: { displayName: string; membershipReference: string }) => void; finish: () => void } };
let browser: Browser, context: BrowserContext, page: Page, script: string, css: string, logo: string;
const blocked: string[] = [];
const exchanges: string[] = [];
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
          return {platform,url:"https://wallet.test/exchange/synthetic-"+window.walletQA.attempts.length,
            expiresAt:new Date(Date.now()+(window.walletQA.mode==="expired"?-1:window.walletQA.ttlMs)).toISOString()};
        }};
      `;
      if (id === "\0wallet-entry") return `
        import React from "react";import {createRoot} from "react-dom/client";
        import {NativeWalletActions} from ${JSON.stringify(resolve("src/components/rewards/NativeWalletActions.tsx"))};
        import {RenterClubCard} from ${JSON.stringify(resolve("src/components/rewards/RenterClubCard.tsx"))};
        window.walletQA={attempts:[],writes:[],mode:"pending",ttlMs:1000,finish:()=>{}};
        Storage.prototype.setItem=function(key){window.walletQA.writes.push(key);};
        const root=createRoot(document.getElementById("root"));
        window.walletQA.render=(enabled,card={displayName:"Synthetic Member",membershipReference:"SYNTHETIC-0001"})=>root.render(React.createElement(React.Fragment,null,
          React.createElement(RenterClubCard,{displayName:card.displayName,availablePoints:0,status:{rentVerified:true,membershipReference:card.membershipReference}}),
          React.createElement(NativeWalletActions,{key:String(enabled),enabled})));
        window.walletQA.render(true);
      `;
    } }] });
  try { const generated = await bundle.generate({ format: "iife" }); script = generated.output.filter((item) => item.type === "chunk").map((item) => item.code).join("\n"); } finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 30000);
beforeEach(async () => {
  blocked.length = 0; exchanges.length = 0; context = await browser.newContext({ viewport: { width: 320, height: 740 }, serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (url === "http://localhost/wallet-qa") await route.fulfill({ contentType: "text/html", body: '<html lang="en"><title>Offline native wallet QA</title><meta name="viewport" content="width=device-width,initial-scale=1"><main class="rewards-app"><h1>Membership card</h1><div id="root"></div></main></html>' });
    else if (url === "http://localhost/accqui-logo.svg") await route.fulfill({ contentType: "image/svg+xml", body: logo });
    else if (/^https:\/\/wallet\.test\/exchange\/synthetic-\d+$/.test(url)) {
      exchanges.push(url);
      await route.fulfill({ contentType: "application/octet-stream", headers: { "content-disposition": 'attachment; filename="synthetic-exchange.txt"' }, body: "Offline navigation fixture; no pass issued." });
    }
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
    await browserExpect(link).toHaveAttribute("href", "https://wallet.test/exchange/synthetic-1"); await browserExpect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    await browserExpect(page.getByRole("status")).toBeFocused();
    await page.keyboard.press("Tab"); await browserExpect(link).toBeFocused();
    expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual(["apple"]);
    expect(page.url()).toBe("http://localhost/wallet-qa");
  });
  it("removes expired links without automatic refresh, re-issuance or navigation", async () => {
    await page.evaluate(() => { (window as Harness).walletQA.mode = "ready"; }); await page.getByRole("button", { name: "Request Google Wallet link" }).click();
    await browserExpect(page.getByRole("link", { name: "Open Google Wallet link" })).toBeVisible();
    await page.getByRole("link", { name: "Open Google Wallet link" }).focus();
    await page.clock.fastForward(1001); await browserExpect(page.getByRole("link", { name: "Open Google Wallet link" })).toHaveCount(0);
    await browserExpect(page.getByRole("status")).toContainText("expired or is unavailable");
    await browserExpect(page.getByRole("status")).toBeFocused();
    expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual(["google"]);
  });
  it("hands off once after a download, preserves that state on return, and permits an explicit fresh link", async () => {
    await page.evaluate(() => { (window as Harness).walletQA.mode = "ready"; (window as Harness).walletQA.ttlMs = 60_000; });
    await page.getByRole("button", { name: "Request Apple Wallet link" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Open Apple Wallet link" }).click(); await download;
    expect(exchanges).toEqual(["https://wallet.test/exchange/synthetic-1"]);
    expect(page.url()).toBe("http://localhost/wallet-qa");
    await browserExpect(page.getByRole("link", { name: /Open .* Wallet link/ })).toHaveCount(0);
    await browserExpect(page.getByRole("status")).toContainText("Opening a link does not confirm your pass was added");
    await browserExpect(page.getByRole("status")).toBeFocused();
    await page.keyboard.press("Enter");
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      (window as Harness).walletQA.render(true);
    });
    await browserExpect(page.getByRole("link", { name: /Open .* Wallet link/ })).toHaveCount(0);
    expect(exchanges).toHaveLength(1);
    expect(await page.evaluate(() => (window as Harness).walletQA.attempts)).toEqual(["apple"]);
    await page.getByRole("button", { name: "Request Apple Wallet link" }).click();
    await browserExpect(page.getByRole("link", { name: "Open Apple Wallet link" })).toHaveAttribute("href", "https://wallet.test/exchange/synthetic-2");
    const nextDownload = page.waitForEvent("download");
    await page.getByRole("link", { name: "Open Apple Wallet link" }).focus(); await page.keyboard.press("Enter"); await nextDownload;
    expect(exchanges).toEqual(["https://wallet.test/exchange/synthetic-1", "https://wallet.test/exchange/synthetic-2"]);
  }, 15_000);
  it("preserves middle-click navigation while retiring the link", async () => {
    await page.evaluate(() => { (window as Harness).walletQA.mode = "ready"; (window as Harness).walletQA.ttlMs = 60_000; });
    await page.getByRole("button", { name: "Request Apple Wallet link" }).click();
    await page.getByRole("link", { name: "Open Apple Wallet link" }).click({ button: "middle" });
    await browserExpect.poll(() => exchanges).toEqual(["https://wallet.test/exchange/synthetic-1"]);
    await browserExpect(page.getByRole("link", { name: /Open .* Wallet link/ })).toHaveCount(0);
    await browserExpect(page.getByRole("status")).toBeFocused();
  });
  it("blocks a second activation before React renders the handoff", async () => {
    await page.evaluate(() => { (window as Harness).walletQA.mode = "ready"; (window as Harness).walletQA.ttlMs = 60_000; });
    await page.getByRole("button", { name: "Request Apple Wallet link" }).click();
    await browserExpect(page.getByRole("link", { name: "Open Apple Wallet link" })).toBeVisible();
    const download = page.waitForEvent("download");
    const activations = await page.evaluate(() => {
      const node = document.querySelector<HTMLAnchorElement>('a[href="https://wallet.test/exchange/synthetic-1"]')!;
      const first = new MouseEvent("click", { bubbles: true, cancelable: true });
      const second = new MouseEvent("click", { bubbles: true, cancelable: true });
      return { firstAllowed: node.dispatchEvent(first), secondAllowed: node.dispatchEvent(second) };
    });
    await download;
    expect(activations).toEqual({ firstAllowed: true, secondAllowed: false });
    expect(exchanges).toEqual(["https://wallet.test/exchange/synthetic-1"]);
    await browserExpect(page.getByRole("status")).toBeFocused();
  });
  it("does not move focus from another control when a link expires", async () => {
    await page.evaluate(() => { (window as Harness).walletQA.mode = "ready"; });
    await page.getByRole("button", { name: "Request Google Wallet link" }).click();
    await browserExpect(page.getByRole("link", { name: "Open Google Wallet link" })).toBeVisible();
    const request = page.getByRole("button", { name: "Request Apple Wallet link" });
    await request.focus(); await page.clock.fastForward(1001);
    await browserExpect(page.getByRole("link", { name: /Open .* Wallet link/ })).toHaveCount(0);
    await browserExpect(request).toBeFocused();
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
  it("keeps long membership text and Wallet handoff readable at 320px with 200% text", async () => {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
      document.getElementById("root")!.classList.add("rewards-main");
      (window as Harness).walletQA.render(true, { displayName: "M".repeat(100), membershipReference: "R".repeat(40) });
      (window as Harness).walletQA.mode = "ready"; (window as Harness).walletQA.ttlMs = 60_000;
    });
    await browserExpect(page.getByRole("heading", { name: "M".repeat(100), exact: true })).toBeVisible();
    await page.locator(".renter-club__card-details summary").click();
    await browserExpect(page.locator(".renter-club__card-details dd")).toHaveText("R".repeat(40));
    await page.getByRole("button", { name: "Request Apple Wallet link" }).focus(); await page.keyboard.press("Enter");
    const link = page.getByRole("link", { name: "Open Apple Wallet link" });
    await browserExpect(link).toBeVisible(); await link.focus();
    const download = page.waitForEvent("download"); await page.keyboard.press("Enter"); await download;
    await browserExpect(page.getByRole("status")).toBeFocused();
    await browserExpect(page.getByRole("status")).toContainText("Opening a link does not confirm your pass was added");
    expect(exchanges).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await page.evaluate(() => {
      const card = document.querySelector(".renter-club__card")!.getBoundingClientRect();
      const clipped = (node: Element, bounds: DOMRect) => {
        const text = document.createRange(); text.selectNodeContents(node);
        return Array.from(text.getClientRects()).some((rect) => rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1);
      };
      return Array.from(document.querySelectorAll(".renter-club__card-name h2,.renter-club__card-details dd,.renter-club__panel h2,.renter-club__panel p,.renter-club__button"))
        .filter((node) => clipped(node, node.matches(".renter-club__card-name h2") ? card : node.getBoundingClientRect())).map((node) => node.className);
    })).toEqual([]);
    const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(audit.violations.map((violation) => violation.id)).toEqual([]);
  }, 15_000);
  it("stops the existing club signal animation and smooth scrolling for reduced motion", async () => {
    // Isolated CSS fixture exercises an existing animation without inventing card motion.
    await page.evaluate(() => {
      const signal = document.createElement("div"); signal.className = "renter-club is-live";
      signal.innerHTML = '<div class="renter-club__signal" aria-hidden="true"><span></span></div>';
      document.querySelector(".rewards-app")!.append(signal);
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    expect(await page.locator(".renter-club__signal span").evaluate((node) => getComputedStyle(node).animationName)).toBe("renter-club-live");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.locator(".renter-club__signal span").evaluate((node) => getComputedStyle(node).animationName)).toBe("none");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
  });

});
