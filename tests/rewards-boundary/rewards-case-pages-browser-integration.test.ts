// Real pages/shells/styles in Chromium, synthetic transports only. Not hosted
// login, live API ownership, Next routing or Server Action protocol acceptance.
// Set REWARDS_BROWSER_QA_SOURCE_ROOT to Main's local integration checkout.
// Bundles and Tailwind output stay in memory; no shared mutable build is used.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { rolldown } from "rolldown";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { privacy, challenge, event, memberId, evidenceId, caseId, referenceId } from "./evidence-cases-fixtures";

const sourceRoot = resolve(process.env.REWARDS_BROWSER_QA_SOURCE_ROOT ?? process.cwd());
const source = (path: string) => resolve(sourceRoot, path);
const clubAvailable = existsSync(source("src/components/rewards/AdminClubWorkspace.tsx"));
const campaignsAvailable = existsSync(source("src/app/admin/rewards/campaigns/page.tsx"));
const artifactDirectory = process.env.REWARDS_BROWSER_QA_ARTIFACT_DIR;
if (artifactDirectory && !isAbsolute(artifactDirectory)) throw new Error("QA artifact directory must be an explicit absolute temporary path.");
const origin = "http://localhost";
type Surface = "member" | "privacy" | "challenge" | "club" | "campaigns";
type State = "ready" | "disabled" | "forbidden" | "unavailable" | "empty" | "summary_unavailable";
type Query = Record<string, string | string[]>;
type Harness = Window & typeof globalThis & { qa: {
  state: State; reads: string[]; mutations: unknown[]; storageWrites: string[];
  render: (surface: Surface, state: State, query: Query, fixture?: Record<string, unknown>) => Promise<void>;
} };
let browser: Browser, context: BrowserContext, page: Page, script: string, css: string, logo: string;
const network: string[] = [], errors: string[] = [];
const fixtures = {
  privacy, challenge,
  clubPage: {
    periodStart: "2026-09-02T12:00:00.000Z", periodEnd: "2026-10-02T12:00:00.000Z",
    items: [{ id: caseId, memberId, partnerId: evidenceId, offerId: referenceId, status: "honoured",
      activatedAt: "2026-10-01T10:00:00.000Z", liveUntil: "2026-10-01T10:30:00.000Z", honouredAt: "2026-10-01T10:10:00.000Z",
      spendBand: "10_24", spendReportedAt: "2026-10-01T11:00:00.000Z" }], nextCursor: "synthetic_cursor",
  },
  clubSummary: {
    periodStart: "2026-09-02T12:00:00.000Z", periodEnd: "2026-10-02T12:00:00.000Z",
    activationCount: "9007199254740993", honouredCount: "2", uniqueMembers: "1", repeatMembers: "1", declaredSpendCount: "1",
    spendBands: { under_10: "0", "10_24": "1", "25_49": "0", "50_99": "0", "100_plus": "0" },
  },
};
const caseService = `
  export class EvidenceCasesError extends Error { constructor(code){super("Synthetic case refusal");this.code=code;} }
  export function evidenceCasesEnabled(){return window.qa.state!=="disabled";}
  async function read(name){window.qa.reads.push(name);if(["forbidden","unavailable"].includes(window.qa.state)) throw new EvidenceCasesError(window.qa.state);}
  export const evidenceCasesTransport={
    async listPrivacy(){await read("privacy-list");const {events,...summary}=window.qa.fixtures.privacy;return {items:window.qa.state==="empty"?[]:[summary]};},
    async readPrivacy(){await read("privacy-detail");return window.qa.fixtures.privacy;},
    async listChallenges(){await read("challenge-list");return {items:window.qa.state==="empty"?[]:[window.qa.fixtures.challenge]};},
    async readChallenge(){await read("challenge-detail");return window.qa.fixtures.challenge;},
    async mutate(input){window.qa.mutations.push(input);throw new EvidenceCasesError("conflict");}
  };
`;
const workspaceReader = `
  export async function readWorkspace(path,schema){
    window.qa.reads.push(path);
    if(["forbidden","unavailable"].includes(window.qa.state))return {state:window.qa.state};
    const summary=path.includes("/summary");
    if(summary&&window.qa.state==="summary_unavailable")return {state:"unavailable"};
    let data=window.qa.fixtures[summary?"clubSummary":"clubPage"];
    if(window.qa.state==="empty") data=summary?{...data,activationCount:"0",honouredCount:"0",uniqueMembers:"0",repeatMembers:"0",declaredSpendCount:"0",spendBands:Object.fromEntries(Object.keys(data.spendBands).map(k=>[k,"0"]))}:{...data,items:[],nextCursor:undefined};
    const parsed=schema.safeParse(data);return parsed.success?{state:"ready",data:parsed.data}:{state:"unavailable"};
  }
`;

beforeAll(async () => {
  // No remote fonts are loaded in this offline harness. All other layout and
  // responsive utilities come from the real local styles/compiler, not copies.
  const globals = (await readFile(source("src/app/globals.css"), "utf8")).replace(/^@import\s+url\([^\n]+\);\s*$/gm, "");
  const compiled = await postcss([tailwind({ base: sourceRoot, optimize: false })]).process(globals, { from: source("src/app/globals.css") });
  const sheets = ["src/app/designs/rewards.css", "src/app/admin/rewards/workspace.css", "src/app/app/rent/cases/evidence-cases.css",
    ...(campaignsAvailable ? ["src/app/admin/rewards/campaigns/campaigns.css"] : [])];
  css = compiled.css + (await Promise.all(sheets.map((path) => readFile(source(path), "utf8")))).join("\n");
  logo = await readFile(source("public/accqui-logo.svg"), "utf8");
  const bundle = await rolldown({ input: "\0page-qa-entry", platform: "browser",
    transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production"), "process.env": "window.qa.env" } },
    plugins: [{ name: "fail-closed-offline-page-qa", resolveId(id, importer) {
      if (id === "\0page-qa-entry") return id;
      if (id === "server-only" || id.endsWith(".css")) return "\0empty.js";
      if (id === "next/link" || id === "next/navigation" || id === "next/cache") return `\0${id}`;
      if (id === "@/lib/rewards/evidence-cases-transport") return "\0case-service";
      if (id === "./admin-workspace" && importer === source("src/lib/rewards/admin-club-workspace.ts")) return "\0workspace-reader";
      if (id === "@/lib/messaging/rewards-campaign-admin") return "\0campaign-service";
      // The harness must never bundle a real auth/transport/database dependency.
      if (/api-credential|private-api-transport|partner-access|firebase|supabase|identity-platform|google-auth|^node:/.test(id)) throw new Error(`Unmocked service import in offline QA: ${id}`);
      if (id.startsWith("@/")) {
        const stem = source(`src/${id.slice(2)}`);
        const found = [stem, `${stem}.tsx`, `${stem}.ts`].find((path) => existsSync(path));
        if (!found) throw new Error(`Missing integrated QA source: ${id}`); return found;
      }
      if (id.startsWith("next/")) throw new Error(`Unmocked Next runtime in offline QA: ${id}`);
    }, load(id) {
      if (id === "\0empty.js") return "export {};";
      if (id === "\0case-service") return caseService;
      if (id === "\0workspace-reader") return workspaceReader;
      if (id === "\0next/cache") return "export function revalidatePath(){}";
      if (id === "\0next/navigation") return "export function usePathname(){return window.qa.pathname;}";
      if (id === "\0next/link") return 'import React from "react";export default function Link({prefetch,...props}){return React.createElement("a",props);}';
      if (id === "\0campaign-service") return `export const rewardsCampaignAdmin={
        async workspace(){window.qa.reads.push("campaign-workspace");return window.qa.state==="forbidden"||window.qa.state==="unavailable"?{state:"forbidden"}:{state:"ready",previewEnabled:window.qa.state!=="disabled",enqueueEnabled:false};},
        async preview(){window.qa.mutations.push("synthetic-preview");return {status:"error",message:"Synthetic preview unavailable. Nothing was queued."};},
        async enqueue(){throw new Error("Queueing is forbidden in offline QA");}
      };`;
      if (id === "\0page-qa-entry") return `
        import React from "react";import {createRoot} from "react-dom/client";
        import MemberPage from ${JSON.stringify(source("src/app/app/rent/cases/page.tsx"))};
        import PrivacyPage from ${JSON.stringify(source("src/app/admin/rewards/privacy-cases/page.tsx"))};
        import ChallengePage from ${JSON.stringify(source("src/app/admin/rewards/rent-challenges/page.tsx"))};
        import {RewardsAdminShell} from ${JSON.stringify(source("src/components/rewards/admin/RewardsAdminShell.tsx"))};
        import {RewardsShell} from ${JSON.stringify(source("src/components/rewards/RewardsShell.tsx"))};
        ${clubAvailable ? `import {AdminClubWorkspace} from ${JSON.stringify(source("src/components/rewards/AdminClubWorkspace.tsx"))};` : ""}
        ${campaignsAvailable ? `import CampaignPage from ${JSON.stringify(source("src/app/admin/rewards/campaigns/page.tsx"))};` : ""}
        window.qa={reads:[],mutations:[],storageWrites:[],env:{NODE_ENV:"production",REWARDS_CLUB_ADMIN_ENABLED:"false"}};
        Storage.prototype.setItem=function(key){window.qa.storageWrites.push(key);};
        const root=createRoot(document.getElementById("root"));
        window.qa.render=async(surface,state,query,fixture={})=>{
          Object.assign(window.qa,{state,reads:[],mutations:[],fixtures:{...${JSON.stringify(fixtures)},...fixture}});
          window.qa.env.REWARDS_CLUB_ADMIN_ENABLED=state==="disabled"?"false":"true";
          window.qa.pathname=surface==="member"?"/app/rent/cases":"/admin/rewards/"+({privacy:"privacy-cases",challenge:"rent-challenges",club:"club",campaigns:"campaigns"}[surface]);
          const props={searchParams:Promise.resolve(query)};
          const child=surface==="member"?await MemberPage(props):surface==="privacy"?await PrivacyPage(props):surface==="challenge"?await ChallengePage(props)
            ${clubAvailable ? ':surface==="club"?await AdminClubWorkspace({searchParams:query})' : ""}
            ${campaignsAvailable ? ':surface==="campaigns"?await CampaignPage()' : ""}:null;
          root.render(React.createElement(surface==="member"?RewardsShell:RewardsAdminShell,{key:surface+state+JSON.stringify(query)+JSON.stringify(fixture),displayName:"Synthetic QA",availablePoints:null,operationsEnabled:state!=="disabled",designPreview:false},child));
        };
      `;
    } }],
  });
  try { const output = await bundle.generate({ format: "iife" }); script = output.output.filter((item) => item.type === "chunk").map((item) => item.code).join("\n"); }
  finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 45000);

beforeEach(async () => {
  network.length = 0; errors.length = 0;
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === "/accqui-logo.svg") await route.fulfill({ contentType: "image/svg+xml", body: logo });
    else if (url.origin === origin && url.pathname === "/" && route.request().resourceType() === "document") await route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><head><title>Synthetic local Rewards QA</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>' });
    else { network.push(url.href); await route.abort(); }
  });
  page = await context.newPage(); page.setDefaultTimeout(3000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin); await page.addStyleTag({ content: css }); await page.addScriptTag({ content: script });
});
afterEach(async () => {
  try {
    expect(network).toEqual([]); expect(errors).toEqual([]);
    if (page && !page.isClosed()) expect(await page.evaluate(() => ({ writes: (window as Harness).qa.storageWrites, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }))).toEqual({ writes: [], local: 0, session: 0, cookie: "" });
  } finally { await context?.close(); }
});
afterAll(async () => { await browser?.close(); });

async function render(surface: Surface, state: State = "ready", query: Query = {}, fixture?: Record<string, unknown>) {
  await page.evaluate(async ({ surface, state, query, fixture }) => (window as Harness).qa.render(surface, state, query, fixture), { surface, state, query, fixture });
  await browserExpect(page.locator("main h1")).toBeVisible();
}
async function noOverflow() { expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
async function accessibleMain() { expect((await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]); }
const adminBinding = { memberId, evidenceId, caseId };

describe("integrated private case pages · mock-only browser QA", () => {
  it.each<Surface>(["member", "privacy", "challenge"])("%s renders default-off without case reads or mutation forms", async (surface) => {
    await render(surface, "disabled"); await browserExpect(page.locator("main")).toContainText("switched off");
    await browserExpect(page.locator("main form")).toHaveCount(0); expect(await page.evaluate(() => (window as Harness).qa.reads)).toEqual([]);
    await noOverflow(); await accessibleMain();
  });
  for (const state of ["forbidden", "unavailable"] as const) {
    it.each<Surface>(["member", "privacy", "challenge"])(`%s renders ${state} without invented queues, success or controls`, async (surface) => {
      await render(surface, state, surface === "privacy" ? { memberId } : {});
      await browserExpect(page.locator("main")).toContainText(state === "forbidden" ? "current verified GCP session" : "temporarily unavailable");
      await browserExpect(page.locator("main button[type=submit]")).toHaveCount(surface === "privacy" ? 1 : 0);
      await browserExpect(page.locator("main")).not.toContainText("No privacy requests were returned");
      await browserExpect(page.locator("main")).not.toContainText("No challenges were returned"); await noOverflow();
    });
  }
  it("keeps exact-member privacy lookup keyboard accessible and makes no global read", async () => {
    await render("privacy"); expect(await page.evaluate(() => (window as Harness).qa.reads)).toEqual([]);
    await browserExpect(page.locator("main")).toContainText("No member is selected");
    await page.getByLabel("Member UUID", { exact: true }).focus(); await page.keyboard.type(memberId); await page.keyboard.press("Tab");
    await browserExpect(page.getByRole("button", { name: "Read this member’s cases" })).toBeFocused();
    await browserExpect(page.locator("main form")).toHaveAttribute("method", "get");
    await render("privacy", "ready", { memberId }); await browserExpect(page.getByRole("link", { name: `Privacy case ${caseId}` })).toHaveAttribute("href", `/admin/rewards/privacy-cases?memberId=${memberId}&evidenceId=${evidenceId}&caseId=${caseId}`);
  });
  it("invalid and mixed case query bindings never read or expose a form", async () => {
    await render("member", "ready", { privacyCaseId: caseId, privacyEvidenceId: evidenceId, challengeCaseId: caseId });
    await browserExpect(page.locator("main")).toContainText("exact UUID references"); expect(await page.evaluate(() => (window as Harness).qa.reads)).toEqual([]);
    await browserExpect(page.locator("main form")).toHaveCount(0);
  });
  it.each(["request_more_information", "retain_with_reason"] as const)("member privacy %s exposes only its permitted referenced response", async (status) => {
    const assessment = status === "request_more_information" ? { ...event, action: status, category: "information_required", reasonCode: "scope_confirmation_required" } : event;
    await render("member", "ready", { privacyEvidenceId: evidenceId, privacyCaseId: caseId }, { privacy: { ...privacy, status, revision: 1, events: [assessment] } });
    await browserExpect(page.locator('main input[name="action"]')).toHaveValue(status === "retain_with_reason" ? "appeal_requested" : "information_provided");
    await browserExpect(page.locator('main input[type="file"]')).toHaveCount(0); await browserExpect(page.locator("main")).toContainText("assessment only");
    await accessibleMain();
  });
  it("admin assessment keyboard submission retains exact binding and reports a stale revision honestly", async () => {
    await render("privacy", "ready", adminBinding);
    const form = page.getByRole("form", { name: "Retain with a record-specific reason" });
    await form.getByLabel("Retention basis").selectOption("active_dispute");
    await form.getByLabel("Necessity record reference (UUID)").fill(referenceId);
    await form.getByLabel("Information / request reference (UUID)").fill(referenceId);
    const submit = form.getByRole("button", { name: "Record retention assessment" }); await submit.focus(); await page.keyboard.press("Enter");
    await browserExpect(form.getByRole("alert")).toContainText("case changed");
    expect(await page.evaluate(() => (window as Harness).qa.mutations)).toEqual([expect.objectContaining({ operation: "privacy_assessment", memberId, evidenceId, caseId, expectedRevision: 0, category: "active_dispute" })]);
    await browserExpect(form.getByRole("link", { name: "View confirmed case" })).toHaveCount(0);
  });
  it("admin rent transitions are state appropriate; member information requests never expose uploads", async () => {
    await render("challenge", "ready", adminBinding); await browserExpect(page.getByRole("button", { name: "Record triage" })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Record resolve" })).toHaveCount(0);
    await render("challenge", "ready", adminBinding, { challenge: { ...challenge, state: "resolved", disposition: "no_change", latestExplanation: "The review is complete." } });
    await browserExpect(page.locator("main form")).toHaveCount(0); await browserExpect(page.locator("main")).toContainText("No further transition");
    await render("member", "ready", { challengeCaseId: caseId }, { challenge: { ...challenge, state: "information_requested", latestExplanation: "Please provide context." } });
    await browserExpect(page.locator("main")).toContainText("approved support channel"); await browserExpect(page.locator("main form")).toHaveCount(0);
  });
  for (const width of [320, 390, 1280]) {
    it.each<Surface>(["member", "privacy", "challenge"])(`%s ready page fits ${width}px with official artwork and labelled controls`, async (surface) => {
      await page.setViewportSize({ width, height: 844 }); await render(surface, "ready", surface === "member" ? { evidenceId } : adminBinding);
      await noOverflow(); await browserExpect(page.locator('img[src="/accqui-logo.svg"]').first()).toHaveAttribute("width", /\d+/);
      if (artifactDirectory) await page.screenshot({ path: resolve(artifactDirectory, `${surface}-${width}.png`), fullPage: true });
      const inputs = page.locator("main input:not([type=hidden]), main select, main textarea");
      for (const input of await inputs.all()) expect(await input.evaluate((element) => (element as HTMLInputElement).labels?.length)).toBeGreaterThan(0);
    });
  }
  it("admin mobile navigation exposes the integrated case/Club destinations, traps focus and restores Escape", async () => {
    await render("privacy", "disabled"); const toggle = page.getByRole("button", { name: "Open workspace navigation" });
    await toggle.focus(); await page.keyboard.press("Enter");
    const nav = page.getByRole("navigation", { name: "Rewards administration" });
    for (const [label, href] of [["Privacy requests", "/admin/rewards/privacy-cases"], ["Rent challenges", "/admin/rewards/rent-challenges"], ...(clubAvailable ? [["Club activity", "/admin/rewards/club"]] : [])]) await browserExpect(nav.getByRole("link", { name: label, exact: true })).toHaveAttribute("href", href);
    await page.getByRole("link", { name: "Accqui daily workspace" }).focus(); await page.keyboard.press("Shift+Tab");
    await browserExpect(page.getByRole("button", { name: "Sign out", exact: true })).toBeFocused();
    await page.keyboard.press("Escape"); await browserExpect(toggle).toBeFocused(); await browserExpect(toggle).toHaveAttribute("aria-expanded", "false");
  });
  it("member skip link reaches case content from the keyboard on a phone", async () => {
    await render("member", "disabled"); await page.keyboard.press("Tab"); await browserExpect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Enter"); expect(await page.evaluate(() => location.hash)).toBe("#rewards-main");
    await browserExpect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  });
});

describe.skipIf(!clubAvailable)("integrated Club view · mock-only browser QA", () => {
  it.each<State>(["disabled", "forbidden", "unavailable"])("%s stays distinct from empty/zero counts", async (state) => {
    await render("club", state); await browserExpect(page.locator("main")).toContainText("No activity counts are available");
    await browserExpect(page.locator("main .rw-stat-grid")).toHaveCount(0); await browserExpect(page.locator("main")).not.toContainText("No matching Club activity");
    if (state === "disabled") expect(await page.evaluate(() => (window as Harness).qa.reads)).toEqual([]);
    await noOverflow();
  });
  it.each([320, 1280])("ready Club renders responsive records and exact counts at %spx", async (width) => {
    await page.setViewportSize({ width, height: 844 }); await render("club"); await noOverflow();
    await browserExpect(page.locator("main")).toContainText("9,007,199,254,740,993");
    await browserExpect(page.locator("main")).toContainText("do not establish revenue, payments or savings");
    if (width < 768) { await browserExpect(page.getByRole("list", { name: "Club activity cards" })).toBeVisible(); await browserExpect(page.getByRole("table")).not.toBeVisible(); }
    else { await browserExpect(page.getByRole("table")).toBeVisible(); await browserExpect(page.getByRole("list", { name: "Club activity cards" })).not.toBeVisible(); }
    await browserExpect(page.locator('main form[method="post"]')).toHaveCount(0); await accessibleMain();
  });
  it("Club keyboard GET filters and continuation retain exact cohort/filter references", async () => {
    await render("club", "ready", { memberId, status: "honoured", limit: "10" });
    await page.getByLabel("Member reference").focus(); await page.keyboard.press("Tab"); await browserExpect(page.getByLabel("Business reference")).toBeFocused();
    await browserExpect(page.locator("main form")).toHaveAttribute("method", "get");
    const next = await page.getByRole("link", { name: "Next activity" }).getAttribute("href"); const query = new URL(next!, origin).searchParams;
    expect(query.get("memberId")).toBe(memberId); expect(query.get("status")).toBe("honoured"); expect(query.get("limit")).toBe("10"); expect(query.get("periodEnd")).toBe(fixtures.clubPage.periodEnd); expect(query.get("cursor")).toBe("synthetic_cursor");
  });
  it("Club empty and partial-summary failures remain honest", async () => {
    await render("club", "empty"); await browserExpect(page.locator("main")).toContainText("No matching Club activity"); await browserExpect(page.getByRole("link", { name: "Next activity" })).toHaveCount(0);
    await render("club", "summary_unavailable"); await browserExpect(page.locator("main")).toContainText("Aggregate counts are unavailable"); await browserExpect(page.locator("main .rw-stat-grid")).toHaveCount(0); await browserExpect(page.getByRole("list", { name: "Club activity cards" })).toBeVisible();
  });
});

// Explicitly pending until Main integrates the campaign route; never substitute
// a worker's draft source or report a skipped surface as accepted.
describe.skipIf(!campaignsAvailable)("integrated campaigns · mock-only browser QA", () => {
  it("default-off campaign drafts cannot preview or queue", async () => {
    await render("campaigns", "disabled"); await browserExpect(page.locator("main")).toContainText("Preview and queueing are switched off");
    await browserExpect(page.getByRole("button", { name: "Preview current draft" })).toBeDisabled(); await browserExpect(page.getByRole("button", { name: "Queue one message" })).toHaveCount(0);
    expect(await page.evaluate(() => (window as Harness).qa.mutations)).toEqual([]); await noOverflow(); await accessibleMain();
  });
  it("campaign refusal renders no compose or queue form", async () => {
    await render("campaigns", "forbidden"); await browserExpect(page.getByRole("alert")).toContainText("Super Admin access required"); await browserExpect(page.locator("main form")).toHaveCount(0); await noOverflow();
  });
  it("campaign draft controls support keyboard and phone layout without queue side effects", async () => {
    await page.setViewportSize({ width: 320, height: 844 }); await render("campaigns");
    await page.getByLabel("Member UUID", { exact: true }).fill(memberId); await page.keyboard.press("Tab"); await browserExpect(page.getByLabel("Identity UID")).toBeFocused();
    await page.getByLabel("Identity UID").fill("synthetic-identity"); await page.getByLabel("Email subject").fill("Synthetic draft"); await page.getByLabel("Message heading").fill("Synthetic heading"); await page.getByRole("textbox", { name: /^Message(?! heading)/ }).fill("Synthetic offline review only.");
    await page.getByRole("button", { name: "Preview current draft" }).focus(); await page.keyboard.press("Enter"); await browserExpect(page.getByRole("alert")).toContainText("Nothing was queued");
    expect(await page.evaluate(() => (window as Harness).qa.mutations)).toEqual(["synthetic-preview"]); await noOverflow();
  });
});
