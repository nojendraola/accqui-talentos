// Real owned React components in offline Chromium, synthetic actions only.
// No Next action wire, hosted identity, financial service, issuance or mail proof.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { rolldown } from "rolldown";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

let browser: Browser, context: BrowserContext, page: Page, script: string;
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const partner = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const location = "e40f2b5c-47ec-4693-b675-599ef94aaf37";
type Harness = Window & typeof globalThis & { businessQA: { mode: string; calls: Record<string, string[]>[]; render: (view: string) => void } };
const network: string[] = [];

beforeAll(async () => {
  const bundle = await rolldown({ input: "\0business-entry", platform: "browser", transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } }, plugins: [{
    name: "offline-business-actions", resolveId(id) {
      if (id === "\0business-entry") return id;
      if (id === "@/app/partners/portal/actions") return "\0business-actions";
      if (/transport|api-credential|partner-access|firebase|supabase|^node:/.test(id)) throw new Error(`Unmocked server boundary: ${id}`);
      if (id.startsWith("@/")) { const path = resolve("src", id.slice(2)); return [path, `${path}.tsx`, `${path}.ts`].find(existsSync); }
    }, load(id) {
      if (id === "\0business-actions") return `
        const values=form=>Object.fromEntries([...new Set([...form.keys(),"visible"])].filter(name=>name!=="idempotencyKey").map(name=>[name,form.getAll(name)]));
        export async function savePartnerOffer(previous,form){const draft=values(form);window.businessQA.calls.push({...draft,idempotencyKey:form.getAll("idempotencyKey")});if(window.businessQA.mode==="wire-error")throw new Error("Synthetic response lost");return {...previous,status:"error",message:"Synthetic save rejected",values:draft,fieldErrors:window.businessQA.mode==="unknown"?{}:{title:"Review this title"},uncertain:window.businessQA.mode==="unknown"};}
        export async function validateRewardCode(previous,form){window.businessQA.calls.push(Object.fromEntries([...new Set([...form.keys()])].map(name=>[name,form.getAll(name)])));if(window.businessQA.mode==="wire-error")throw new Error("Synthetic response lost");return {...previous,ok:false,code:"unavailable",message:"Synthetic unconfirmed validation",uncertain:true};}
        export async function analysePartnerDeal(){return {status:"success",code:"success",message:"Draft prepared",idempotencyKey:${JSON.stringify(key)},draft:{title:"AI draft",description:"Draft description",type:"discount",discountPercent:10,pointsBonus:null,cashbackPence:null,pointsCost:null,validFrom:"2026-10-07",validTo:"2026-11-07",maxRedemptions:30,redemptionLimitPerMember:1,voucherValidityMinutes:10,terms:"Review terms",eligibleDays:null,warnings:[],confidence:0.9}};}
      `;
      if (id === "\0business-entry") return `
        import React from "react";import {createRoot} from "react-dom/client";
        import {PartnerCommandForm} from ${JSON.stringify(resolve("src/components/rewards/PartnerCommandForm.tsx"))};
        import {PartnerOpeningHoursEditor} from ${JSON.stringify(resolve("src/components/rewards/PartnerOpeningHoursEditor.tsx"))};
        import {PartnerCodeValidator} from ${JSON.stringify(resolve("src/components/rewards/PartnerCodeValidator.tsx"))};
        import {PartnerDealAssistant} from ${JSON.stringify(resolve("src/components/rewards/PartnerDealAssistant.tsx"))};
        import {savePartnerOffer} from "@/app/partners/portal/actions";
        const root=createRoot(document.getElementById("root"));
        window.businessQA={mode:"rejected",calls:[],render:view=>{
          root.render(view==="validator"?React.createElement(PartnerCodeValidator,{partnerId:${JSON.stringify(partner)},locations:[{id:${JSON.stringify(location)},name:"Branch"},{id:${JSON.stringify(partner)},name:"Other synthetic branch"}],enabled:true,idempotencyKey:${JSON.stringify(key)}}):
            view==="assistant"?React.createElement(PartnerDealAssistant,{partnerId:${JSON.stringify(partner)}}):
              React.createElement("details",{open:true},React.createElement("summary",null,"Edit offer"),React.createElement(PartnerCommandForm,{action:savePartnerOffer,idempotencyKey:${JSON.stringify(key)},submitLabel:"Save offer"},
                React.createElement("input",{type:"hidden",name:"partnerId",value:${JSON.stringify(partner)}}),
                React.createElement("label",null,"Title",React.createElement("input",{name:"title",defaultValue:"Saved title"})),
                React.createElement("label",null,"Terms",React.createElement("textarea",{name:"terms",defaultValue:"Saved terms"})),
                React.createElement("label",null,React.createElement("input",{type:"checkbox",name:"visible",defaultChecked:true}),"Visible"),
                React.createElement(PartnerOpeningHoursEditor,{hours:[{day:1,opens:"09:00",closes:"12:00"},{day:1,opens:"17:00",closes:"21:00"}]}))));
        }};window.businessQA.render("offer");
      `;
    },
  }] });
  try { script = (await bundle.generate({ format: "iife" })).output.filter(item => item.type === "chunk").map(item => item.code).join("\n"); }
  finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 30_000);
beforeEach(async () => {
  network.length = 0; context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", route => {
    if (route.request().url() === "http://localhost/business-qa") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><body><div id="root"></div></body></html>' });
    network.push(route.request().url()); return route.abort();
  });
  page = await context.newPage(); page.setDefaultTimeout(3000);
  await page.goto("http://localhost/business-qa"); await page.addScriptTag({ content: script });
});
afterEach(async () => { expect(network).toEqual([]); await context?.close(); });
afterAll(async () => { await browser?.close(); });

it("retains rejected edits, checkbox, editor state, field association and focus", async () => {
  await page.getByLabel("Title", { exact: true }).fill("Attempted title"); await page.locator('textarea[name="terms"]').fill("Attempted terms");
  await page.getByLabel("Visible", { exact: true }).uncheck(); await page.getByRole("button", { name: "Save offer", exact: true }).click();
  await browserExpect(page.getByRole("alert")).toBeFocused();
  await browserExpect(page.getByLabel("Title", { exact: true })).toHaveValue("Attempted title");
  await browserExpect(page.getByLabel("Title", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await browserExpect(page.locator('textarea[name="terms"]')).toHaveValue("Attempted terms"); await browserExpect(page.getByLabel("Visible", { exact: true })).not.toBeChecked();
  expect(await page.locator("details").evaluate(node => (node as HTMLDetailsElement).open)).toBe(true);
  expect(await page.locator('input[name="idempotencyKey"]').inputValue()).toBe(key);
});
it.each(["unknown", "wire-error"])("keeps an uncertain %s submission locked and manually replays the identical payload/key", async mode => {
  await page.evaluate(mode => { (window as Harness).businessQA.mode = mode; }, mode);
  await page.getByLabel("Title", { exact: true }).fill("Attempted title"); await page.getByRole("button", { name: "Save offer", exact: true }).click();
  await browserExpect(page.getByRole("button", { name: "Retry the same change" })).toBeVisible();
  await browserExpect(page.getByLabel("Title", { exact: true })).toBeDisabled();
  expect(await page.evaluate(() => (window as Harness).businessQA.calls.length)).toBe(1);
  await page.getByRole("button", { name: "Retry the same change" }).click();
  await browserExpect(page.getByRole("alert")).toBeFocused();
  const calls = await page.evaluate(() => (window as Harness).businessQA.calls);
  expect(calls).toHaveLength(2); expect(calls[1]).toEqual(calls[0]);
});
it("renders every split period and retains added intervals after a rejected save", async () => {
  await browserExpect(page.getByLabel("Mon opening time 1", { exact: true })).toHaveValue("09:00");
  await browserExpect(page.getByLabel("Mon opening time 2", { exact: true })).toHaveValue("17:00");
  await page.getByRole("button", { name: "Add Mon period" }).click(); await page.getByLabel("Mon opening time 3", { exact: true }).fill("22:00");
  await page.getByLabel("Mon closing time 3", { exact: true }).fill("23:00");
  await page.getByRole("button", { name: "Save offer", exact: true }).click(); await browserExpect(page.getByRole("alert")).toBeFocused();
  await browserExpect(page.getByLabel("Mon opening time 3", { exact: true })).toHaveValue("22:00");
});
it.each(["outage", "wire-error"])("keeps validation code/location/key on %s, with no automatic retry", async mode => {
  await page.evaluate(mode => { (window as Harness).businessQA.mode = mode; (window as Harness).businessQA.render("validator"); }, mode);
  await page.getByLabel("Business location", { exact: true }).selectOption(partner);
  await page.getByLabel("Reward code", { exact: true }).fill("ACQ-4827-XP"); await page.getByRole("button", { name: "Validate", exact: true }).click();
  await browserExpect(page.getByRole("alert")).toBeFocused(); await browserExpect(page.getByLabel("Reward code", { exact: true })).toHaveValue("ACQ-4827-XP");
  await browserExpect(page.getByLabel("Business location", { exact: true })).toHaveValue(partner);
  await browserExpect(page.getByLabel("Reward code", { exact: true })).toBeDisabled();
  expect(await page.evaluate(() => (window as Harness).businessQA.calls.length)).toBe(1);
  await page.getByRole("button", { name: "Retry same validation" }).click();
  const calls = await page.evaluate(() => (window as Harness).businessQA.calls); expect(calls).toHaveLength(2); expect(calls[1]).toEqual(calls[0]);
});
it("announces and focuses warning-free AI draft success and retains a rejected save", async () => {
  await page.evaluate(() => (window as Harness).businessQA.render("assistant"));
  await page.getByLabel("What did you agree with the partner?").fill("Synthetic partner agreement, 10 percent off every day.");
  await page.getByRole("button", { name: "Create editable draft" }).click();
  await browserExpect(page.getByRole("heading", { name: "Check every detail before saving" })).toBeFocused();
  await browserExpect(page.getByRole("status")).toHaveText("Draft prepared. Check every field before saving.");
  await page.getByLabel("Offer title", { exact: true }).fill("Reviewed attempted draft"); await page.getByRole("button", { name: "Save as draft" }).click();
  await browserExpect(page.getByRole("alert")).toBeFocused(); await browserExpect(page.getByLabel("Offer title", { exact: true })).toHaveValue("Reviewed attempted draft");
});
