// Real client components in offline Chromium with synthetic actions. This does
// not exercise the Next action wire, hosted identities, APIs or persisted data.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { rolldown } from "rolldown";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

type QAWindow = Window & typeof globalThis & { adminQA: {
  mode: string; warnings: string[]; calls: Record<string, string[]>[]; navigations: string[];
  render: (view: "offer" | "hours" | "ai") => void;
} };
let browser: Browser, context: BrowserContext, page: Page, script: string, css: string, logo: string;
const key = "00000000-0000-4000-8000-000000000002";
const network: string[] = [], errors: string[] = [];

beforeAll(async () => {
  css = await readFile(resolve("src/app/admin/rewards/workspace.css"), "utf8");
  logo = await readFile(resolve("public/accqui-logo.svg"), "utf8");
  const bundle = await rolldown({ input: "\0admin-recovery-entry", platform: "browser", transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{ name: "offline-admin-recovery", resolveId(id) {
      if (id === "\0admin-recovery-entry") return id;
      if (["next/link", "next/navigation"].includes(id)) return `\0${id}`;
      if (id === "@/app/admin/rewards/operations-actions") return "\0catalogue-actions";
      if (id === "@/app/admin/rewards/deal-assistant-actions") return "\0assistant-action";
      if (/api-credential|private-api-transport|partner-access|firebase|supabase|identity-platform|google-auth|^node:/.test(id)) throw new Error(`Real service import forbidden in offline QA: ${id}`);
      if (id.startsWith("@/")) {
        const stem = resolve("src", id.slice(2)), found = [stem, `${stem}.tsx`, `${stem}.ts`].find(existsSync);
        if (!found) throw new Error(`Missing QA source: ${id}`); return found;
      }
      if (id.startsWith("next/")) throw new Error(`Unmocked Next import: ${id}`);
    }, load(id) {
      if (id === "\0next/link") return 'import React from "react";export default function Link({prefetch,...props}){return React.createElement("a",props);}';
      if (id === "\0next/navigation") return 'const router={push(url){window.adminQA.navigations.push(url);}};export function useRouter(){return router;}export function usePathname(){return "/admin/rewards/offers";}';
      if (id === "\0catalogue-actions") return `
        import {adminCatalogueValues} from ${JSON.stringify(resolve("src/lib/rewards/admin-catalogue-form.ts"))};
        export async function saveAdminOffer(form){
          const q=window.adminQA, values=adminCatalogueValues(form);q.calls.push(values);
          if(q.mode==="lost")throw new Error("Synthetic lost action response");
          if(q.mode==="done")return {status:"done",message:"Confirmed",destination:"/admin/rewards/partners?business=synthetic#offer-synthetic"};
          return {status:"failed",message:"Correct the title. Your draft is still here.",idempotencyKey:"00000000-0000-4000-8000-000000000003",values,fieldErrors:{title:"Use a valid title"}};
        }
      `;
      if (id === "\0assistant-action") return `export async function analyseAdminDeal(previous,form){return {status:"success",code:"success",message:"Ready",businessId:form.get("partnerId"),sourceText:form.get("rawDeal").trim(),idempotencyKey:${JSON.stringify(key)},draft:{title:"Synthetic draft",description:"Agreed benefit",type:"discount",discountPercent:10,pointsBonus:null,cashbackPence:null,pointsCost:null,validFrom:"2026-10-01",validTo:"2026-10-31",maxRedemptions:100,redemptionLimitPerMember:1,voucherValidityMinutes:10,terms:"Agreed terms",eligibleDays:[],warnings:window.adminQA.warnings,confidence:0.8}};}`;
      if (id === "\0admin-recovery-entry") return `
        import React from "react";import {createRoot} from "react-dom/client";
        import {RewardsAdminShell} from ${JSON.stringify(resolve("src/components/rewards/admin/RewardsAdminShell.tsx"))};
        import {AdminCatalogueForm} from ${JSON.stringify(resolve("src/components/rewards/AdminCatalogueForm.tsx"))};
        import {AdminSaveButton,AdminOfferBenefitFields,AdminOpeningHoursFields} from ${JSON.stringify(resolve("src/components/rewards/AdminBusinessDirectory.tsx"))};
        import {AdminDealAssistant} from ${JSON.stringify(resolve("src/components/rewards/AdminDealAssistant.tsx"))};
        import {saveAdminOffer} from "@/app/admin/rewards/operations-actions";
        const h=React.createElement,root=createRoot(document.getElementById("root"));let version=0;
        window.adminQA={mode:"refused",warnings:[],calls:[],navigations:[],render(view){
          const content=view==="ai"?h(AdminDealAssistant,{businessId:"00000000-0000-4000-8000-000000000001",businessName:"Synthetic venue"}):
          h("details",{open:true,id:"editor"},h("summary",{},"Edit synthetic draft"),h(AdminCatalogueForm,{save:saveAdminOffer},
            h("input",{type:"hidden",name:"idempotencyKey",value:${JSON.stringify(key)}}),
            h("label",{},"Draft title",h("input",{name:"title",defaultValue:"Original title"})),
            h("label",{},"Draft terms",h("textarea",{name:"terms",defaultValue:"Original terms"})),
            view==="hours"?h(AdminOpeningHoursFields,{hours:[{day:1,opens:"12:00",closes:"14:00"},{day:1,opens:"17:00",closes:"22:00"}]}):h(AdminOfferBenefitFields,{}),
            h(AdminSaveButton,{},"Save synthetic draft")));
          root.render(h(RewardsAdminShell,{key:++version,displayName:"Synthetic admin",operationsEnabled:true,designPreview:false},content));
        }};window.adminQA.render("offer");
      `;
    } }] });
  try { const output = await bundle.generate({ format: "iife" }); script = output.output.filter(value => value.type === "chunk").map(value => value.code).join("\n"); }
  finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 45_000);

beforeEach(async () => {
  network.length = 0; errors.length = 0;
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
  await context.route("**/*", async route => {
    const url = route.request().url();
    if (url === "http://localhost/") await route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><title>Offline Super Admin recovery</title><body><div id="root"></div></body></html>' });
    else if (url === "http://localhost/accqui-logo.svg") await route.fulfill({ contentType: "image/svg+xml", body: logo });
    else { network.push(url); await route.abort(); }
  });
  page = await context.newPage(); page.setDefaultTimeout(4000); page.on("pageerror", error => errors.push(error.message));
  await page.goto("http://localhost/"); await page.addStyleTag({ content: css }); await page.addScriptTag({ content: script });
  await browserExpect(page.getByLabel("Draft title")).toBeVisible();
});
afterEach(async () => { try { expect(network).toEqual([]); expect(errors).toEqual([]); } finally { await context?.close(); } });
afterAll(async () => { await browser?.close(); });

describe("offline Super Admin recovery", () => {
  it.each([390, 1280])("restores a form opener on repeated shortcut or Escape at %spx", async width => {
    await page.setViewportSize({ width, height: 900 });
    const opener = page.getByLabel("Draft title"); await opener.focus();
    await page.keyboard.press("Control+k"); await browserExpect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Control+k"); await browserExpect(opener).toBeFocused();
    await page.keyboard.press("Meta+k"); await page.keyboard.press("Escape"); await browserExpect(opener).toBeFocused();
  });
  it("falls back to the visible search trigger when the original opener disappears", async () => {
    await page.getByLabel("Draft title").focus(); await page.keyboard.press("Control+k");
    await page.getByLabel("Draft title").evaluate(node => node.remove());
    await page.keyboard.press("Escape"); await browserExpect(page.getByRole("button", { name: "Jump to a tool" })).toBeFocused();
  });
  it("retains rejected edits, selected benefit type and editor context and focuses feedback", async () => {
    await page.getByLabel("Draft title").fill("Edited title"); await page.getByLabel("Draft terms").fill("Edited terms");
    await page.getByLabel("Offer type", { exact: false }).selectOption("gift");
    await page.getByRole("button", { name: "Save synthetic draft" }).click();
    await browserExpect(page.getByRole("alert")).toBeFocused(); await browserExpect(page.locator("#editor")).toHaveAttribute("open", "");
    await browserExpect(page.getByLabel("Draft title")).toHaveValue("Edited title"); await browserExpect(page.getByLabel("Draft terms")).toHaveValue("Edited terms");
    await browserExpect(page.getByLabel("Offer type", { exact: false })).toHaveValue("gift");
    await browserExpect(page.getByLabel("Draft title")).toHaveAttribute("aria-invalid", "true");
    expect(await page.evaluate(() => (window as QAWindow).adminQA.navigations)).toEqual([]);
    await page.getByLabel("Draft title").fill("Corrected title"); await page.getByRole("button", { name: "Save synthetic draft" }).click();
    const calls = await page.evaluate(() => (window as QAWindow).adminQA.calls);
    expect(calls[1].title).toEqual(["Corrected title"]); expect(calls[1].idempotencyKey).not.toEqual(calls[0].idempotencyKey);
  });
  it("retains a lost action response and retries exactly the original payload and key", async () => {
    await page.evaluate(() => { (window as QAWindow).adminQA.mode = "lost"; });
    await page.getByLabel("Offer type", { exact: false }).selectOption("gift");
    await page.getByLabel("Draft title").fill("Uncertain draft"); await page.getByRole("button", { name: "Save synthetic draft" }).click();
    await browserExpect(page.getByRole("alert")).toContainText("could not be confirmed");
    await browserExpect(page.getByLabel("Draft title")).toBeDisabled();
    await page.getByRole("button", { name: "Retry unchanged save" }).click();
    const calls = await page.evaluate(() => (window as QAWindow).adminQA.calls); expect(calls).toHaveLength(2); expect(calls[1]).toEqual(calls[0]);
  });
  it("submits all split-day periods while preserving an unrelated edit", async () => {
    await page.evaluate(() => { (window as QAWindow).adminQA.render("hours"); });
    await page.getByLabel("Draft title").fill("Unrelated edit");
    await page.getByRole("button", { name: "Save synthetic draft" }).click();
    await browserExpect(page.getByRole("alert")).toBeVisible();
    const calls = await page.evaluate(() => (window as QAWindow).adminQA.calls);
    expect(calls[0]["opens-1"]).toEqual(["12:00", "17:00", ""]); expect(calls[0]["closes-1"]).toEqual(["14:00", "22:00", ""]);
    await browserExpect(page.getByLabel("Mon opening time, period 2", { exact: true })).toHaveValue("17:00");
  });
  it("navigates to the confirmed editor only on a successful save", async () => {
    await page.evaluate(() => { (window as QAWindow).adminQA.mode = "done"; });
    await page.getByLabel("Offer type", { exact: false }).selectOption("gift");
    await page.getByRole("button", { name: "Save synthetic draft" }).click();
    await browserExpect(page.getByRole("status").filter({ hasText: "Confirmed" })).toBeVisible();
    expect(await page.evaluate(() => (window as QAWindow).adminQA.navigations)).toEqual(["/admin/rewards/partners?business=synthetic#offer-synthetic"]);
  });
  it.each([{ warnings: [] as string[] }, { warnings: ["Confirm the dates"] }])("announces and focuses AI review with warnings $warnings", async ({ warnings }) => {
    await page.evaluate(warnings => { Object.assign((window as QAWindow).adminQA, { warnings }); (window as QAWindow).adminQA.render("ai"); }, warnings);
    await page.getByLabel("What did you agree with Synthetic venue?").fill("10% off the agreed full menu during October.");
    await page.getByRole("button", { name: "Analyse agreement" }).click();
    await browserExpect(page.getByRole("heading", { name: "Check the details, then create a draft" })).toBeFocused();
    await browserExpect(page.getByRole("status").filter({ hasText: "Analysis ready" })).toHaveText("Analysis ready. Review the suggested details before creating a private draft.");
    expect(await page.evaluate(() => (window as QAWindow).adminQA.calls)).toEqual([]);
  });
});
