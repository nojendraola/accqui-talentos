import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimingField, TimingPlannerState } from "@/app/admin/rewards/referral-rules/scheduling-contract";

const ui = vi.hoisted(() => ({ state: undefined as TimingPlannerState | undefined, set: vi.fn(), create: vi.fn(), qualification: vi.fn() }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useId: () => "local-timing",
  useState: (initial: TimingPlannerState) => [ui.state ?? initial, ui.set] }));
vi.mock("@/app/admin/rewards/referral-rules/actions", () => ({ createReferralRuleVersion: ui.create, previewReferralQualification: ui.qualification }));
import { ReferralCampaignTimingPlanner } from "@/app/admin/rewards/referral-rules/ReferralCampaignTimingPlanner";
import { ReferralRulesWorkspace } from "@/app/admin/rewards/referral-rules/ReferralRulesWorkspace";
import { TIMING_FIELD_LABELS, timingPlannerReducer } from "@/app/admin/rewards/referral-rules/scheduling-contract";
import { rules, requestId } from "./referral-rules-fixture";

const blank = (): TimingPlannerState => ({ draft: { startsAt: "", signupClosesAt: "", completionClosesAt: "" } });
const valid = (): TimingPlannerState => ({ draft: { startsAt: "2028-02-28T10:00:00Z", signupClosesAt: "2028-02-29T10:00:00Z", completionClosesAt: "2028-03-02T11:02:03.004Z" } });
const render = () => renderToStaticMarkup(React.createElement(ReferralCampaignTimingPlanner));
function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  return React.isValidElement<Record<string, unknown>>(node)
    ? [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)] : [];
}
function edit(field: TimingField, value: string) {
  const input = elements(ReferralCampaignTimingPlanner()).find(node => node.type === "input" && node.props.id === `local-timing-${field}`)!;
  (input.props.onChange as (event: unknown) => void)({ target: { value } });
}
function preview() {
  const button = elements(ReferralCampaignTimingPlanner()).find(node => node.type === "button")!;
  (button.props.onClick as () => void)();
}
beforeEach(() => {
  vi.resetAllMocks(); ui.state = blank();
  // DOM-free handler checks use the real updater/reducer, following existing UI tests.
  ui.set.mockImplementation((updater: (current: TimingPlannerState) => TimingPlannerState) => { ui.state = updater(ui.state!); });
});
afterEach(() => vi.unstubAllGlobals());

describe("local campaign timing UI and handlers (not hosted or enrollment acceptance)", () => {
  it("starts with blank UTC inputs, no defaults or submission controls, and explicit authority limits", () => {
    const html = render();
    expect(html).toContain("Draft campaign timing");
    expect(html).toContain("not saved or scheduled");
    expect(html).toContain("lost when you leave or reload");
    expect(html).toContain("no scheduling fields or endpoint");
    expect(html).toContain("Points, caps and funded budget remain explicit Super Admin inputs");
    expect(html).toContain("Device timezone is never used");
    expect(html.match(/value=""/g)).toHaveLength(3);
    expect(html).not.toMatch(/<form|type="submit"|name=|placeholder=|Local timing preview/);
    expect(html).toContain('type="button"');
    for (const field of Object.keys(TIMING_FIELD_LABELS)) {
      expect(html).toContain(`for="local-timing-${field}"`);
      expect(html).toContain(`id="local-timing-${field}"`);
    }
  });
  it("renders all timestamps, both deadlines and the precise shared grace length after explicit preview", () => {
    ui.state = valid(); preview(); const html = render();
    expect(html).toContain("Local timing preview · not saved or scheduled");
    expect(html).toContain("2028-02-29T10:00:00.000Z");
    expect(html).toContain("2028-03-02T11:02:03.004Z");
    expect(html).toContain("2 days, 1 hour, 2 minutes, 3 seconds, 4 milliseconds");
    expect(html).toContain("Every enrolled friend would share this same completion deadline");
    expect(html).toContain("No enrollment, funding or award authority is created");
    expect(html).toContain('aria-live="polite"');
  });
  it.each(Object.keys(TIMING_FIELD_LABELS) as TimingField[])("%s edit and reversion cannot resurrect an old preview", field => {
    ui.state = valid(); preview(); edit(field, "");
    expect(render()).not.toContain("Local timing preview ·");
    expect(render()).toContain("No current timing preview");
    edit(field, valid().draft[field]); expect(render()).not.toContain("Local timing preview ·");
    preview(); expect(render()).toContain("Local timing preview ·");
  });
  it("invalid dates and ordering expose linked field errors and clear previous output", () => {
    ui.state = valid(); preview(); edit("signupClosesAt", "2028-02-30T10:00:00Z"); preview();
    let html = render(); expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="local-timing-utc-format local-timing-signupClosesAt-error"');
    expect(html).toContain('id="local-timing-signupClosesAt-error"');
    expect(html).toContain('role="alert"'); expect(html).not.toContain("Local timing preview ·");
    edit("signupClosesAt", valid().draft.startsAt); expect(render()).not.toContain('role="alert"'); preview();
    html = render(); expect(html).toContain("strictly after the campaign starts");
    edit("signupClosesAt", valid().draft.signupClosesAt); edit("completionClosesAt", valid().draft.signupClosesAt); preview();
    expect(render()).toContain("strictly after signup closes");
  });
  it("captures edited text before a deferred state update, clearing the previous preview", () => {
    ui.state = timingPlannerReducer(valid(), { type: "preview" });
    let deferred: ((current: TimingPlannerState) => TimingPlannerState) | undefined;
    ui.set.mockImplementationOnce((updater: typeof deferred) => { deferred = updater; });
    const input = elements(ReferralCampaignTimingPlanner()).find(node => node.props.id === "local-timing-completionClosesAt")!;
    const target = { value: "2028-03-03T00:00:00Z" };
    (input.props.onChange as (event: unknown) => void)({ target });
    target.value = "later DOM value";
    ui.state = deferred!(ui.state);
    expect(ui.state.draft.completionClosesAt).toBe("2028-03-03T00:00:00Z");
    expect(ui.state.preview).toBeUndefined();
  });
  it("preview, edits, validation and repeated previews perform no network/storage/server action I/O", () => {
    const network = vi.fn(() => { throw new Error("Unexpected network I/O"); });
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };
    vi.stubGlobal("fetch", network); vi.stubGlobal("XMLHttpRequest", network); vi.stubGlobal("WebSocket", network);
    vi.stubGlobal("localStorage", storage); vi.stubGlobal("sessionStorage", storage);
    render(); preview();
    for (const field of Object.keys(TIMING_FIELD_LABELS) as TimingField[]) edit(field, valid().draft[field]);
    preview(); preview(); render(); edit("completionClosesAt", ""); preview(); render();
    expect(network).not.toHaveBeenCalled();
    for (const call of Object.values(storage)) expect(call).not.toHaveBeenCalled();
    expect(ui.create).not.toHaveBeenCalled(); expect(ui.qualification).not.toHaveBeenCalled();
  });
  it("workspace mounts one planner outside the two existing backend forms", () => {
    const html = renderToStaticMarkup(React.createElement(ReferralRulesWorkspace, { rules, requestId }));
    expect(html.match(/Draft campaign timing/g)).toHaveLength(1);
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html.lastIndexOf("</form>")).toBeLessThan(html.indexOf("Draft campaign timing"));
    expect(ui.create).not.toHaveBeenCalled(); expect(ui.qualification).not.toHaveBeenCalled();
  });
});

describe("offline timing planner layout and accessible labels, all browser requests blocked", () => {
  it.each([320, 390, 768, 1440])("fits blank, invalid and preview states at %ipx", async width => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: "America/Los_Angeles", serviceWorkers: "block" });
      const requests: string[] = [];
      await page.route("**/*", route => { requests.push(route.request().url()); return route.abort(); });
      const css = await readFile(new URL("../../src/app/admin/rewards/workspace.css", import.meta.url), "utf8")
        + await readFile(new URL("../../src/app/admin/rewards/referral-rules/referral-rules.css", import.meta.url), "utf8");
      for (const scenario of [blank(), timingPlannerReducer(blank(), { type: "preview" }), timingPlannerReducer(valid(), { type: "preview" })]) {
        ui.state = scenario;
        await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Offline timing planner</title><style>:root{--font-accqui-site:Arial;--font-inter:Arial}body{margin:0}p,h1,h2,h3{margin:0}${css}</style></head><body><main class="rw-shell" data-brand="rewards-workspace"><div class="rw-content">${render()}</div></main></body></html>`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
        expect(await page.getByRole("region", { name: "Draft campaign timing", exact: true }).count()).toBe(1);
        for (const [field, label] of Object.entries(TIMING_FIELD_LABELS)) {
          const input = page.locator(`#local-timing-${field}`);
          expect(await page.getByLabel(label, { exact: !scenario.errors }).count()).toBe(1);
          expect(await input.getAttribute("aria-describedby")).toContain("local-timing-utc-format");
          if (scenario.errors) expect(await input.getAttribute("aria-invalid")).toBe("true");
        }
        expect(await page.getByRole("button", { name: "Preview draft timing locally", exact: true }).getAttribute("type")).toBe("button");
        expect(await page.locator("form").count()).toBe(0);
        if (scenario.preview) expect(await page.locator("time").allTextContents()).toEqual([
          "2028-02-28T10:00:00.000Z", "2028-02-29T10:00:00.000Z", "2028-03-02T11:02:03.004Z",
        ]);
      }
      expect(requests).toEqual([]);
    } finally { await browser.close(); }
  });
});
