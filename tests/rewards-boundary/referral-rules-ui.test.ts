import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorState } from "@/app/admin/rewards/referral-rules/contract";
const ui = vi.hoisted(() => ({ get: vi.fn(), editor: undefined as EditorState | undefined, pending: false, update: vi.fn(),
  create: vi.fn(), preview: vi.fn(), tasks: [] as Promise<unknown>[] }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useId: () => "synthetic-ui",
  useReducer: (_reducer: unknown, initial: EditorState) => [ui.editor ?? initial, ui.update],
  useTransition: () => [ui.pending, (callback: () => Promise<void>) => { ui.tasks.push(callback()); }] }));
vi.mock("@/lib/rewards/referral-rules-transport", async original => ({ ...await original<typeof import("@/lib/rewards/referral-rules-transport")>(), referralRulesTransport: { get: ui.get } }));
vi.mock("@/app/admin/rewards/referral-rules/actions", () => ({ createReferralRuleVersion: ui.create, previewReferralQualification: ui.preview }));
import { ReferralRulesWorkspace } from "@/app/admin/rewards/referral-rules/ReferralRulesWorkspace";
import ReferralRulesPage from "@/app/admin/rewards/referral-rules/page";
import { ReferralRulesTransportError } from "@/lib/rewards/referral-rules-transport";
import { draftFromRules } from "@/app/admin/rewards/referral-rules/contract";
import { rules, pair, preview, requestId, ruleInput } from "./referral-rules-fixture";
const state = (): EditorState => ({ rules, draft: { ...draftFromRules(rules), reason: ruleInput.reason }, pair, requestId, revision: 2, locked: false });
const render = () => renderToStaticMarkup(React.createElement(ReferralRulesWorkspace, { rules, requestId }));
function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  return React.isValidElement<Record<string, unknown>>(node) ? [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)] : [];
}
async function submit(index: number) {
  const forms = elements(ReferralRulesWorkspace({ rules, requestId })).filter(node => node.type === "form");
  const form = new FormData(); form.set("confirmVersion", "on"); const Native = FormData;
  // DOM-free event test: replace only the local constructor's form extraction.
  vi.stubGlobal("FormData", class extends Native { constructor() { super(); this.set("confirmVersion", form.get("confirmVersion")!); } });
  try { (forms[index]!.props.onSubmit as (event: unknown) => void)({ preventDefault: vi.fn(), currentTarget: undefined }); await Promise.all(ui.tasks); }
  finally { vi.unstubAllGlobals(); }
}
beforeEach(() => {
  vi.resetAllMocks(); ui.editor = undefined; ui.pending = false; ui.tasks = []; ui.get.mockResolvedValue(rules);
  ui.create.mockResolvedValue({ status: "saved", rules, nextRequestId: pair.sourceMemberId, message: "No points awarded." });
  ui.preview.mockResolvedValue({ status: "preview", preview, message: "Preview only." });
});
describe("referral Daily UI renders and handlers (not hosted acceptance)", () => {
  it.each(["disabled", "forbidden", "unavailable"] as const)("%s page has no form/fake budget or point totals", async code => {
    ui.get.mockRejectedValue(new ReferralRulesTransportError(code)); const html = renderToStaticMarkup(await ReferralRulesPage());
    expect(ui.get).toHaveBeenCalledTimes(1); expect(html).not.toContain("<form"); expect(html).toContain("No configuration, budget, qualification or awarded points have been inferred");
    expect(ui.create).not.toHaveBeenCalled(); expect(ui.preview).not.toHaveBeenCalled();
  });
  it("renders true nulls as undecided, strict reason/member lengths, and no execute/activation control", async () => {
    const html = renderToStaticMarkup(await ReferralRulesPage());
    expect(html).toContain("Daily workspace · Referral rules"); expect(html).toContain("award engine is unavailable"); expect(html).toContain("Saved: not decided");
    expect(html).toContain('maxLength="500"'); expect(html).toContain('minLength="10"'); expect(html).toContain('maxLength="36"');
    expect(html).toContain('name="confirmVersion"'); expect(html).not.toContain('checked=""');
    expect(html).not.toMatch(/name="(?:actor|email|uid|engine|executor)"/); expect(html).not.toContain("Execute award"); expect(html).not.toContain("Award points");
    expect(ui.create).not.toHaveBeenCalled(); expect(ui.preview).not.toHaveBeenCalled();
  });
  it("observed qualification/capacity is explicitly not permission, funding reservation or exactly-once proof", () => {
    ui.editor = { ...state(), preview }; const html = render();
    expect(html).toContain("Funding observation—not a reservation"); expect(html).toContain("Unknown / not configured");
    expect(html).toContain("Cap accounting and exactly-once execution: unavailable"); expect(html).toContain("No points were awarded");
    expect(html).toContain("different natural persons"); expect(html).toContain("not a new-customer or post-invitation check");
    expect(html).toContain("Uses the current saved backend rule");
  });
  it("even a qualified funded preview never offers execution or claims an award", () => {
    ui.editor = { ...state(), preview: { ...preview, qualification: { attributed: true, distinctIdentity: true, verifiedRent: true, businessHonoured: true, qualified: true },
      funding: { assessment: "observed_capacity", availablePoints: "9223372036854775807", remainingCeilingPoints: "9223372036854775806" } } };
    const html = render(); expect(html).toContain("Observed capacity only"); expect(html).toContain("9223372036854775807");
    expect(html).toContain("Award permission: unavailable"); expect(html).toContain("No points were awarded");
    expect(html).not.toMatch(/<button[^>]*>[^<]*(?:Execute|Award points)/);
  });
  it("uncertain intent freezes all submitted values and preview, retaining exact request ID for explicit retry", () => {
    ui.editor = { ...state(), locked: true, feedback: { error: true, message: "Unknown outcome" } }; const html = render();
    expect(html).toContain(requestId); expect(html).toContain('readOnly=""'); expect(html).toContain("Retry unchanged version request");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Preview qualification only/); expect(html).not.toContain("Observed qualification");
  });
  it("explicit version handler uses a stable UUID and clears old preview before invoking server once", async () => {
    ui.editor = { ...state(), preview }; await submit(0);
    expect(ui.create).toHaveBeenCalledWith(ruleInput, requestId, true); expect(ui.preview).not.toHaveBeenCalled();
    expect(ui.update.mock.calls[0]).toEqual([{ type: "begin" }]); expect(ui.update.mock.calls[1]![0]).toMatchObject({ type: "version", revision: 2, result: { status: "saved" } });
  });
  it("preview submits only exact pair, never unsaved amounts or request authority", async () => {
    ui.editor = { ...state(), draft: { ...state().draft, sourcePoints: "37" } }; await submit(1);
    expect(ui.preview).toHaveBeenCalledWith(pair); expect(ui.create).not.toHaveBeenCalled();
  });
  it("lost version response freezes intent and never generates/retries a new request automatically", async () => {
    ui.editor = state(); ui.create.mockRejectedValue(new Error("private HTTP")); await submit(0);
    expect(ui.create).toHaveBeenCalledTimes(1); expect(ui.update).toHaveBeenLastCalledWith(expect.objectContaining({ type: "version", result: expect.objectContaining({ locked: true }) }));
  });
  it("invalid draft and pending/uncertain preview cannot invoke server commands", async () => {
    ui.editor = { ...state(), draft: { ...state().draft, sourcePoints: "1e3" } }; await submit(0);
    ui.editor = state(); ui.pending = true; await submit(0);
    ui.pending = false; ui.editor = { ...state(), locked: true }; await submit(1);
    expect(ui.create).not.toHaveBeenCalled(); expect(ui.preview).not.toHaveBeenCalled();
  });
  it("rule edits change confirmation identity while keeping request identity stable", () => {
    ui.editor = state(); const tree = elements(ReferralRulesWorkspace({ rules, requestId }));
    expect(tree.find(node => node.type === "input" && node.props.name === "confirmVersion")?.key).toBe(".$2");
    expect(tree.find(node => node.type === "form")?.key).toBe(`.$${requestId}`);
  });
});
describe("offline referral workspace CSS layout, every browser request blocked", () => {
  it.each([320, 390, 768, 1440])("fits null/preview/uncertain states at %ipx", async width => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" }); await page.route("**/*", route => route.abort());
      const css = await readFile(new URL("../../src/app/admin/rewards/workspace.css", import.meta.url), "utf8")
        + await readFile(new URL("../../src/app/admin/rewards/referral-rules/referral-rules.css", import.meta.url), "utf8");
      for (const scenario of [state(), { ...state(), preview }, { ...state(), locked: true }]) {
        ui.editor = scenario;
        await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Offline referral layout</title><style>:root{--font-accqui-site:Arial;--font-inter:Arial}body{margin:0}p,h1,h2,h3{margin:0}${css}</style></head><body><main class="rw-shell" data-brand="rewards-workspace"><div class="rw-content"><h1 class="rw-page-title">Referral rules</h1>${render()}</div></main></body></html>`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
        expect(await page.getByRole("button", { name: /execute|award points/i }).count()).toBe(0);
        expect(await page.getByRole("textbox", { name: "Reason for this version" }).count()).toBe(1);
        expect(await page.getByRole("textbox", { name: "Source member UUID" }).count()).toBe(1);
        const output = process.env.REFERRAL_UI_SCREENSHOT_DIR;
        if (output && scenario.preview && [390, 1440].includes(width)) await page.screenshot({ path: `${output}/referral-${width}.png`, fullPage: true });
      }
    } finally { await browser.close(); }
  });
});
