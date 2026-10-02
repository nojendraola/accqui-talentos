// Actual React/browser form semantics, all requests intercepted, synthetic data.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { rolldown } from "rolldown";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { evidenceId, requestId, referenceId, caseId } from "./evidence-cases-fixtures";
let browser: Browser, context: BrowserContext, page: Page, script: string;
const network: string[] = [];
type Harness = Window & typeof globalThis & { attempts: Record<string, string>[]; writes: string[]; mode: string; finish: (mode: string) => void; render: (type: string) => void };
beforeAll(async () => {
  const bundle = await rolldown({ input: "\0cases-entry", platform: "browser", transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{ name: "offline-cases-fixture", resolveId(id) {
      if (id === "\0cases-entry" || id === "next/link") return `\0${id.replace(/^\0/, "")}`;
      if (id.startsWith("@/")) return resolve("src", id.slice(2)) + ".ts";
    }, load(id) {
      if (id === "\0next/link") return 'import React from "react"; export default function Link({prefetch,...props}){return React.createElement("a",props);}';
      if (id === "\0cases-entry") return `
        import React from "react"; import {createRoot} from "react-dom/client";
        import {EvidenceCasesPanel} from ${JSON.stringify(resolve("src/components/rewards/EvidenceCasesPanel.tsx"))};
        window.attempts=[]; window.writes=[]; window.mode="pending";
        Storage.prototype.setItem=function(key){window.writes.push(key);};
        let resolveAttempt; window.finish=(mode)=>{window.mode=mode; resolveAttempt?.();};
        const root=createRoot(document.getElementById("root"));
        const action=async(previous,form)=>{
          const submitted=Object.fromEntries(form); window.attempts.push(submitted);
          if(window.mode==="pending") await new Promise(resolve=>resolveAttempt=resolve);
          if(window.mode==="unknown") return {status:"failed",message:"Outcome unknown. Retry unchanged.",requestId:previous.requestId,uncertain:true,submitted};
          if(window.mode==="conflict") return {status:"failed",message:"The case changed. Reconcile current revision.",requestId:previous.requestId,uncertain:false};
          return {status:"done",message:"Case confirmed; no points or erasure.",requestId:${JSON.stringify(referenceId)},caseLink:"/app/rent/cases?challengeCaseId=${caseId}"};
        };
        window.render=(type)=>root.render(React.createElement(EvidenceCasesPanel,{key:type,title:"Private case review",description:"No uploads or automatic erasure.",submitLabel:"Submit review",operation:type==="privacy"?"privacy_request":"challenge_open",requestId:${JSON.stringify(requestId)},fixed:{evidenceId:${JSON.stringify(evidenceId)},...(type==="privacy"?{requestReference:${JSON.stringify(referenceId)}}:{})},fields:type==="privacy"?[{name:"category",label:"Request reason",options:[{value:"objection",label:"Objection"},{value:"no_longer_necessary",label:"No longer necessary"}]}]:[{name:"explanation",label:"Review explanation",explanation:true}],action}));
        window.render("challenge");
      `;
    } }] });
  try { const generated = await bundle.generate({ format: "iife" }); script = generated.output.filter((item) => item.type === "chunk").map((item) => item.code).join("\n"); } finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 30000);
beforeEach(async () => {
  network.length = 0; context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.route("**/*", async (route) => { if (route.request().url() === "http://cases.test/") await route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width,initial-scale=1"><main class="rw-cases" id="root"></main>' }); else { network.push(route.request().url()); await route.abort(); } });
  page = await context.newPage(); page.setDefaultTimeout(2500); await page.goto("http://cases.test/");
  await page.addStyleTag({ content: await readFile(resolve("src/app/app/rent/cases/evidence-cases.css"), "utf8") }); await page.addScriptTag({ content: script });
  await browserExpect(page.getByRole("button", { name: "Submit review" })).toBeVisible();
});
afterEach(async () => { await context?.close(); }); afterAll(async () => { await browser?.close(); });
describe("accessible private case forms", () => {
  it("disables double submit while pending, retains unknown input and request ID then confirms identical retry", async () => {
    await page.getByLabel("Review explanation").fill("Please explain the decision."); await page.getByRole("button", { name: "Submit review" }).click();
    await browserExpect(page.getByRole("button", { name: "Submitting…" })).toBeDisabled(); await browserExpect(page.getByRole("status")).toContainText("Please wait");
    await page.evaluate(() => (window as Harness).finish("unknown")); await browserExpect(page.getByRole("button", { name: "Retry unchanged request" })).toBeEnabled();
    await browserExpect(page.getByLabel("Review explanation")).toHaveValue("Please explain the decision."); await browserExpect(page.getByLabel("Review explanation")).toHaveAttribute("readonly", "");
    await page.evaluate(() => { (window as Harness).mode = "success"; }); await page.getByRole("button", { name: "Retry unchanged request" }).click();
    await browserExpect(page.getByRole("button", { name: "Confirmed" })).toBeDisabled(); await browserExpect(page.getByRole("link", { name: "View confirmed case" })).toHaveAttribute("href", `/app/rent/cases?challengeCaseId=${caseId}`);
    const attempts = await page.evaluate(() => (window as Harness).attempts); expect(attempts).toHaveLength(2); expect(attempts[1]).toEqual(attempts[0]); expect(attempts[0].requestId).toBe(requestId);
  });
  it("preserves select values through unknown retry without losing disabled fields", async () => {
    await page.evaluate(() => (window as Harness).render("privacy")); await page.getByLabel("Request reason").selectOption("no_longer_necessary");
    await browserExpect(page.getByLabel("Request reason")).toHaveValue("no_longer_necessary");
    await page.getByRole("button", { name: "Submit review" }).click();
    await page.waitForFunction(() => (window as Harness).attempts.length === 1);
    expect(await page.evaluate(() => (window as Harness).attempts[0].category)).toBe("no_longer_necessary");
    await page.evaluate(() => (window as Harness).finish("unknown"));
    await browserExpect(page.getByLabel("Request reason")).toBeDisabled(); await browserExpect(page.getByLabel("Request reason")).toHaveValue("no_longer_necessary");
    await page.evaluate(() => { (window as Harness).mode = "success"; }); await page.getByRole("button", { name: "Retry unchanged request" }).click();
    await browserExpect(page.getByRole("button", { name: "Confirmed" })).toBeDisabled(); const attempts = await page.evaluate(() => (window as Harness).attempts); expect(attempts[1]).toEqual(attempts[0]); expect(attempts[1].category).toBe("no_longer_necessary");
  }, 10000);
  it("keeps a known conflict honest and supports keyboard and narrow layout", async () => {
    await page.getByLabel("Review explanation").fill("Please explain the decision."); await page.getByRole("button", { name: "Submit review" }).focus(); await page.keyboard.press("Enter");
    await page.evaluate(() => (window as Harness).finish("conflict")); await browserExpect(page.getByRole("alert")).toContainText("Reconcile current revision");
    await browserExpect(page.getByRole("button", { name: "Submit review" })).toBeEnabled(); await browserExpect(page.getByRole("link", { name: "View confirmed case" })).toHaveCount(0);
    expect(await page.locator(".rw-case-panel").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await browserExpect(page.getByLabel("Review explanation")).toHaveValue("Please explain the decision.");
  });
  it("never writes storage, cookies, network analytics or documents", async () => {
    await page.getByLabel("Review explanation").fill("Please explain the decision."); await page.getByRole("button", { name: "Submit review" }).click(); await page.evaluate(() => (window as Harness).finish("success"));
    await browserExpect(page.getByRole("button", { name: "Confirmed" })).toBeDisabled(); expect(network).toEqual([]); expect(page.url()).toBe("http://cases.test/");
    expect(await page.evaluate(() => ({ writes: (window as Harness).writes, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }))).toEqual({ writes: [], local: 0, session: 0, cookie: "" });
    expect(await page.content()).not.toMatch(/type="file"|Bearer |gs:\/\/|rent-evidence\//);
  });
});
