// Actual React components in offline Chromium; synthetic action replies only.
// No Next wire, hosted identity, genuine merchants, benefit or database proof.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { rolldown } from "rolldown";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { member, partnerId, policy, programId, offerOptions, source } from "./connected-loyalty-fixture";
type QA = { calls: Record<string, string>[]; mode: string; view: string; finish: () => void; render: (view: string) => void };
type Harness = Window & typeof globalThis & { loyaltyQA: QA };
let browser: Browser, context: BrowserContext, page: Page, script: string, css: string;
const network: string[] = [];
beforeAll(async () => {
  const bundle = await rolldown({ input: "\0loyalty-entry", platform: "browser", transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{ name: "offline-loyalty-boundary", resolveId(id) {
      if (id === "\0loyalty-entry") return id;
      if (id === "@/app/app/loyalty/actions" || id === "@/app/partners/portal/loyalty/actions") return "\0loyalty-actions";
      if (id === "@/lib/rewards/renter-club-contract") return "\0club-availability";
      if (id === "next/link") return "\0next-link";
      if (/transport|api-credential|partner-access|firebase|supabase|identity-platform|google-auth|^node:/.test(id)) throw new Error(`Unmocked server boundary: ${id}`);
      if (id.startsWith("@/")) { const stem = resolve("src", id.slice(2)), file = [stem, `${stem}.tsx`, `${stem}.ts`].find(existsSync); if (!file) throw new Error(id); return file; }
    }, load(id) {
      // This synthetic browser journey models a deployment with both
      // prerequisites open. Disabled Club navigation is tested separately.
      if (id === "\0club-availability") return 'export const isRenterClubEnabled=()=>true;';
      if (id === "\0next-link") return 'import React from "react";export default function Link({prefetch,...props}){return React.createElement("a",props);}';
      if (id === "\0loyalty-actions") return `
        export async function redeemLoyaltyReward(previous,form){
          window.loyaltyQA.calls.push(Object.fromEntries(form));
          if(window.loyaltyQA.mode==="pending") await new Promise(resolve=>window.loyaltyQA.finish=resolve);
          return {status:"failed",message:"Synthetic uncertain outcome. Retry this same reward.",retryable:true};
        }
        export async function saveLoyaltyProgram(previous,form){window.loyaltyQA.calls.push(Object.fromEntries(form));return {status:"failed",message:"Synthetic write refused. No publication confirmed."};}
        export async function recordLoyaltySource(previous,form){window.loyaltyQA.calls.push(Object.fromEntries(form));return {status:"failed",message:"Synthetic source write refused. No decision confirmed."};}
      `;
      if (id === "\0loyalty-entry") return `
        import React from "react";import {createRoot} from "react-dom/client";
        import {MemberLoyalty,LoyaltyUnavailable} from ${JSON.stringify(resolve("src/components/rewards/loyalty/MemberLoyalty.tsx"))};
        import {PartnerLoyalty} from ${JSON.stringify(resolve("src/components/rewards/loyalty/PartnerLoyalty.tsx"))};
        window.loyaltyQA={calls:[],mode:"pending",view:"member",finish:()=>{}};
        const member=${JSON.stringify(member)};
        const result={state:"ready",partnerId:${JSON.stringify(partnerId)},businessName:"Synthetic business",canEdit:true,businesses:[${JSON.stringify(partnerId)}],hasMoreBusinesses:false,items:[${JSON.stringify(policy)}],offerOptions:${JSON.stringify(offerOptions)},sources:[${JSON.stringify(source)}]};
        const root=createRoot(document.getElementById("root"));
        window.loyaltyQA.render=view=>{window.loyaltyQA.view=view;
          root.render(view==="partner"||view==="terminal"?React.createElement(PartnerLoyalty,{result:view==="terminal"?{...result,sources:[{...result.sources[0],state:"refunded",revision:2}]}:result,newProgramId:${JSON.stringify(programId)}}):
            view==="disabled"?React.createElement(LoyaltyUnavailable,{code:"disabled"}):
              view==="unverified"?React.createElement(MemberLoyalty,{data:{rentVerified:false,items:[]},serverNow:Date.now()}):
                React.createElement(MemberLoyalty,{data:member,serverNow:Date.now()}));
        };window.loyaltyQA.render("member");
      `;
    } }] });
  try { script = (await bundle.generate({ format: "iife" })).output.filter(item => item.type === "chunk").map(item => item.code).join("\n"); }
  finally { await bundle.close(); }
  css = (await Promise.all(["src/app/designs/rewards.css", "src/components/rewards/renter-club.css", "src/components/rewards/loyalty/merchant-loyalty.css"].map(path => readFile(resolve(path), "utf8")))).join("\n");
  browser = await chromium.launch({ headless: true });
}, 30_000);
beforeEach(async () => {
  network.length = 0; context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  await context.route("**/*", route => {
    if (route.request().url() === "http://localhost/loyalty-qa") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline loyalty QA</title></head><body style="margin:0"><main class="rewards-app"><div class="rewards-main" id="root"></div></main></body></html>' });
    network.push(route.request().url()); return route.abort();
  });
  page = await context.newPage(); page.setDefaultTimeout(3000); await page.clock.install({ time: new Date("2026-10-06T11:05:00.000Z") });
  await page.goto("http://localhost/loyalty-qa");
  await page.addStyleTag({ content: css }); await page.addScriptTag({ content: script });
  await browserExpect(page.getByRole("button", { name: "Redeem earned reward" })).toBeVisible();
});
afterEach(async () => { expect(network).toEqual([]); await context?.close(); });
afterAll(async () => { await browser?.close(); });
describe("offline connected loyalty UI", () => {
  it("does not issue on mount, confirmation open or cancellation", async () => {
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([]);
    await page.getByRole("button", { name: "Redeem earned reward" }).focus(); await page.keyboard.press("Enter");
    await browserExpect(page.getByRole("group", { name: "Are staff ready to honour this reward?" })).toBeFocused();
    await page.getByRole("button", { name: "Not yet" }).click();
    await browserExpect(page.getByRole("button", { name: "Redeem earned reward" })).toBeFocused();
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([]);
  });
  it("requires explicit staff-ready submit, disables pending, never confirms unknown writes and retries the same entitlement", async () => {
    await page.getByRole("button", { name: "Redeem earned reward" }).click(); await page.getByRole("button", { name: "Staff are ready — confirm" }).click();
    await browserExpect(page.getByRole("button", { name: "Confirming…" })).toBeDisabled();
    await browserExpect(page.getByRole("button", { name: "Not yet" })).toBeDisabled();
    await browserExpect(page.getByRole("link", { name: "View recorded activation" })).toHaveCount(0);
    await page.evaluate(() => { (window as Harness).loyaltyQA.mode = "failed"; (window as Harness).loyaltyQA.finish(); });
    await browserExpect(page.getByRole("alert")).toBeFocused(); await browserExpect(page.getByRole("alert")).toContainText("uncertain outcome");
    await page.getByRole("button", { name: "Staff are ready — confirm" }).click();
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([
      { programId, version: "1", entitlementId: member.items[0].entitlements[0].id, staffReady: "yes" },
      { programId, version: "1", entitlementId: member.items[0].entitlements[0].id, staffReady: "yes" },
    ]);
    await browserExpect(page.getByRole("link", { name: "View recorded activation" })).toHaveCount(0);
    expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }))).toEqual({ local: 0, session: 0 });
  });
  it("removes the redemption form at expiry with no automatic mutation", async () => {
    await page.getByRole("button", { name: "Redeem earned reward" }).click(); await page.clock.fastForward(15 * 60_000 + 1001);
    await browserExpect(page.getByRole("button", { name: "Staff are ready — confirm" })).toHaveCount(0);
    await browserExpect(page.getByRole("status")).toContainText("window has ended"); expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([]);
  });
  it("has no redeem controls for disabled or unverified rent", async () => {
    for (const view of ["disabled", "unverified"]) {
      await page.evaluate(view => (window as Harness).loyaltyQA.render(view), view);
      await browserExpect(page.getByRole("button", { name: "Redeem earned reward" })).toHaveCount(0);
    }
    await browserExpect(page.getByRole("link", { name: "Verify rent", exact: true })).toBeVisible(); expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([]);
  });
  it("creates blank commercial fields and freezes old versions without automatic review/publication", async () => {
    await page.evaluate(() => (window as Harness).loyaltyQA.render("partner"));
    await page.getByText("Create another program", { exact: true }).click();
    const editor = page.locator(".merchant-loyalty__form").filter({ has: page.getByRole("heading", { name: "Create a program version" }) });
    for (const field of ["threshold", "maxRewardsPerMember", "maxRewardsTotal", "rewardValiditySeconds", "reviewValidUntil", "terms", "qualifyingOfferId", "rewardOfferId"]) expect(await editor.locator(`[name="${field}"]`).inputValue()).toBe("");
    expect(await editor.getByRole("checkbox").isChecked()).toBe(false);
    await page.getByText("Revise terms in a new version", { exact: true }).click();
    const revision = page.locator(".merchant-loyalty__form").filter({ has: page.getByRole("heading", { name: "Create the next version" }) });
    expect(await revision.locator('[name="version"]').inputValue()).toBe("2"); expect(await revision.locator('[name="terms"]').inputValue()).toBe(policy.program.terms);
    expect(await revision.locator('[name="maxRewardsTotal"]').inputValue()).toBe(String(policy.program.maxRewardsTotal));
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([]); expect(await page.getByRole("button", { name: /Publish/ }).count()).toBe(0);
    await revision.locator('[name="threshold"]').fill("4");
    await revision.locator('[name="terms"]').fill("Revised synthetic terms.");
    await revision.locator('[name="reviewValidUntil"]').fill(policy.program.endsAt); await revision.getByRole("checkbox").check();
    await revision.getByRole("button", { name: "Save version and merchant review" }).click(); await browserExpect(page.getByRole("alert")).toContainText("No publication confirmed");
    await browserExpect(page.getByRole("alert")).toBeFocused();
    expect(await revision.locator('[name="threshold"]').inputValue()).toBe("4");
    expect(await revision.locator('[name="terms"]').inputValue()).toBe("Revised synthetic terms.");
    expect(await revision.locator('[name="reviewValidUntil"]').inputValue()).toBe(policy.program.endsAt);
    expect(await revision.locator('[name="rewardOfferTermsDigest"]').inputValue()).toBe(policy.program.rewardOfferTermsDigest);
    expect(await revision.locator('[name="qualifyingOfferId"]').inputValue()).toBe(policy.program.qualifyingOfferId);
    expect(await revision.locator('[name="rewardOfferId"]').inputValue()).toBe(policy.program.rewardOfferId);
    expect(await revision.getByRole("checkbox").isChecked()).toBe(false);
    expect(await page.getByText("Publication recorded: No.", { exact: false }).count()).toBe(1);
  });
  it("never fabricates activity or optimistically changes source history after a refused decision", async () => {
    await page.evaluate(() => (window as Harness).loyaltyQA.render("partner"));
    const history = page.getByRole("region", { name: "Qualifying activity history" });
    expect(await history.getByRole("combobox").inputValue()).toBe(""); expect(await history.getByRole("checkbox").isChecked()).toBe(false);
    await browserExpect(history.getByRole("button", { name: "Record source decision" })).toBeDisabled();
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([]);
    await history.getByRole("combobox").selectOption("revoked"); await history.getByRole("checkbox").check();
    await history.getByRole("button", { name: "Record source decision" }).click();
    await browserExpect(history.getByRole("alert")).toContainText("No decision confirmed"); await browserExpect(history.getByRole("alert")).toBeFocused();
    await browserExpect(history.getByText("Recorded source state: unknown.", { exact: false })).toBeVisible();
    expect(await history.getByRole("combobox").inputValue()).toBe("revoked");
    expect(await history.getByRole("checkbox").isChecked()).toBe(false);
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([{ partnerId, sourceEventId: source.sourceEventId, state: "revoked", activityReviewed: "yes" }]);
    await history.getByRole("checkbox").check(); await history.getByRole("button", { name: "Record source decision" }).click();
    await browserExpect(history.getByRole("checkbox")).not.toBeChecked();
    expect(await history.getByRole("combobox").inputValue()).toBe("revoked");
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toHaveLength(2);
    await page.evaluate(() => (window as Harness).loyaltyQA.render("terminal"));
    await browserExpect(history.getByRole("button", { name: "Record source decision" })).toHaveCount(0);
    await browserExpect(history.getByText("This source decision is terminal and cannot be restored.")).toBeVisible();
  });
  it.each([320, 390, 768, 1440])("fits approved member and partner patterns at %ipx", async width => {
    await page.setViewportSize({ width, height: 900 });
    for (const view of ["member", "partner"]) {
      await page.evaluate(view => (window as Harness).loyaltyQA.render(view), view);
      if (view === "partner") await page.getByText("Create another program", { exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      const button = view === "member" ? page.getByRole("button", { name: "Redeem earned reward" }) : page.getByRole("button", { name: "Save version and merchant review" }).last();
      await page.keyboard.press("Tab"); await button.focus(); await browserExpect(button).toBeFocused();
      expect(await button.evaluate(element => getComputedStyle(element).outlineStyle)).toBe("solid");
      expect(await button.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.evaluate(() => (window as Harness).loyaltyQA.calls)).toEqual([]);
  });
});
