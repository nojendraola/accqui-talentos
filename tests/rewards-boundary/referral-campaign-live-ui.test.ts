import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { campaign, campaignId, pauseInput, progress, requestId, versionInput } from "./referral-campaign-live-fixture";
const ui = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0, pending: false, tasks: [] as Promise<unknown>[], save: vi.fn(), pause: vi.fn(), list: vi.fn(), progress: vi.fn(), enabled: vi.fn() }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useId: () => "synthetic-ui",
  useState: (initial: unknown) => { const index = ui.cursor++; if (!(index in ui.states)) ui.states[index] = initial;
    return [ui.states[index], (value: unknown) => { ui.states[index] = typeof value === "function" ? value(ui.states[index]) : value; }]; },
  useTransition: () => [ui.pending, (callback: () => Promise<unknown>) => { ui.tasks.push(callback()); }] }));
vi.mock("@/app/admin/rewards/referral-rules/campaign-actions", () => ({ createReferralCampaignVersion: ui.save, pauseReferralCampaignEnrollment: ui.pause }));
vi.mock("@/lib/rewards/referral-campaign-transport", () => ({ referralCampaignsEnabled: ui.enabled,
  referralCampaignTransport: { list: ui.list, progress: ui.progress }, ReferralCampaignTransportError: class extends Error { code = "unavailable"; } }));
import { ReferralCampaignEditor } from "@/app/admin/rewards/referral-rules/ReferralCampaignEditor";
import { ReferralCampaignWorkspace } from "@/app/admin/rewards/referral-rules/ReferralCampaignWorkspace";
import { ReferralCampaignProgress, ReferralCampaignProgressView } from "@/components/rewards/ReferralCampaignProgress";
function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  return React.isValidElement<Record<string, unknown>>(node) ? [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)] : [];
}
const props = { campaigns: [], campaignId, requestId, pauseRequestIds: {} };
function tree() { ui.cursor = 0; return ReferralCampaignEditor(props); }
function edit(id: string, value: string) {
  const input = elements(tree()).find(node => node.type === "input" && node.props.id === `synthetic-ui-${id}`)!;
  (input.props.onChange as (event: unknown) => void)({ target: { value } });
}
async function submitForm(node: React.ReactNode) {
  const form = elements(node).find(node => node.type === "form")!;
  (form.props.onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: {} });
  await Promise.all(ui.tasks); ui.tasks = [];
}
async function submit() { await submitForm(tree()); }
function pauseTree() {
  ui.cursor = 0;
  const editor = ReferralCampaignEditor({ ...props, campaigns: [campaign], pauseRequestIds: { [`${campaignId}:1`]: requestId } });
  const pause = elements(editor).find(node => typeof node.type === "function" && node.type.name === "PauseEnrollment")!;
  return (pause.type as (props: Record<string, unknown>) => React.ReactNode)(pause.props);
}
beforeEach(() => {
  vi.resetAllMocks(); ui.states = []; ui.cursor = 0; ui.pending = false; ui.tasks = [];
  ui.enabled.mockReturnValue(false);
  vi.stubGlobal("FormData", class { get() { return "on"; } });
});
afterEach(() => vi.unstubAllGlobals());
describe("durable campaign UI and direct handlers, not hydrated/hosted acceptance", () => {
  it("disabled workspaces do not fetch identities, campaigns or progress", async () => {
    expect(await ReferralCampaignWorkspace()).toBeNull(); expect(await ReferralCampaignProgress()).toBeNull();
    expect(ui.list).not.toHaveBeenCalled(); expect(ui.progress).not.toHaveBeenCalled();
  });
  it("no saved campaigns is distinct from active offers and no dates/amounts are invented", () => {
    const html = renderToStaticMarkup(tree());
    expect(html).toContain("No saved campaigns. This is not an active referral offer.");
    expect(html).toContain("Save campaign terms"); expect(html).toContain("Publishing a schedule does not fund or activate awards");
    expect(html).not.toContain("2028-"); expect(ui.save).not.toHaveBeenCalled();
  });
  it("invalid form never dispatches; valid explicit save canonicalizes UTC dates", async () => {
    await submit(); expect(ui.save).not.toHaveBeenCalled();
    edit("rule", "2"); edit("startsAt", "2028-02-28T10:00:00Z"); edit("signupClosesAt", "2028-02-29T10:00:00Z");
    edit("completionClosesAt", versionInput.completionClosesAt); edit("reason", versionInput.reason);
    ui.save.mockResolvedValue({ status: "saved", campaign, nextRequestId: "00000000-0000-4000-8000-000000000024", pauseRequestId: "00000000-0000-4000-8000-000000000025", message: "Saved without award activation" });
    await submit(); expect(ui.save).toHaveBeenCalledWith(versionInput, requestId, true);
    expect(ui.pause).not.toHaveBeenCalled();
    const html = renderToStaticMarkup(tree()); expect(html).toContain("2028-03-02 11:02:03.004 UTC");
    expect(html).toContain("Existing enrollments");
  });
  it("uncertain writes lock values and preserve identical intent for explicit retry", async () => {
    edit("rule", "2"); edit("startsAt", versionInput.startsAt); edit("signupClosesAt", versionInput.signupClosesAt);
    edit("completionClosesAt", versionInput.completionClosesAt); edit("reason", versionInput.reason);
    ui.save.mockRejectedValue(new Error("private error")); await submit();
    edit("reason", "changed intent must be ignored"); await submit();
    expect(ui.save).toHaveBeenCalledTimes(2);
    expect(ui.save.mock.calls[0]).toEqual(ui.save.mock.calls[1]);
    const html = renderToStaticMarkup(tree()); expect(html).toContain("Retry unchanged campaign request"); expect(html).not.toContain("private error");
  });
  it("save retains the unresolved UUID and payload across later pre-dispatch refusals until reconciled", async () => {
    edit("rule", "2"); edit("startsAt", versionInput.startsAt); edit("signupClosesAt", versionInput.signupClosesAt);
    edit("completionClosesAt", versionInput.completionClosesAt); edit("reason", versionInput.reason);
    const nextRequestId = "00000000-0000-4000-8000-000000000024";
    ui.save.mockRejectedValueOnce(new Error("lost save response"))
      .mockResolvedValueOnce({ status: "error", locked: false, message: "Current authority is unavailable" })
      .mockResolvedValueOnce({ status: "error", locked: false, message: "Origin validation failed before dispatch" })
      .mockResolvedValueOnce({ status: "saved", campaign, nextRequestId, pauseRequestId: "00000000-0000-4000-8000-000000000025", message: "Reconciled" });
    await submit();
    for (let retry = 0; retry < 2; retry++) {
      await submit();
      edit("reason", "Changed intent must remain ignored"); edit("completionClosesAt", "2028-03-04T00:00:00.000Z");
      expect(elements(tree()).filter(node => node.type === "input" && node.props.type !== "checkbox").every(node => node.props.readOnly)).toBe(true);
      expect(renderToStaticMarkup(tree())).toContain("Retry unchanged campaign request");
    }
    await submit();
    expect(ui.save).toHaveBeenCalledTimes(4);
    for (const call of ui.save.mock.calls) expect(call).toEqual([versionInput, requestId, true]);
    expect(elements(tree()).find(node => node.props.id === "synthetic-ui-reason")!.props.readOnly).toBe(false);
    expect(renderToStaticMarkup(tree())).toContain(nextRequestId);
    edit("reason", "New reconciled scheduling intent");
    expect(elements(tree()).find(node => node.props.id === "synthetic-ui-reason")!.props.value).toBe("New reconciled scheduling intent");
  });
  it("pause retains the unresolved UUID and reason across later pre-dispatch refusals until reconciled", async () => {
    const reasonInput = () => elements(pauseTree()).find(node => node.props.id === "synthetic-ui-pause")!;
    const editReason = (value: string) => (reasonInput().props.onChange as (event: unknown) => void)({ target: { value } });
    editReason(pauseInput.reason);
    ui.pause.mockRejectedValueOnce(new Error("lost pause response"))
      .mockResolvedValueOnce({ status: "error", locked: false, message: "Current authority is unavailable" })
      .mockResolvedValueOnce({ status: "error", locked: false, message: "Campaign controls disabled before dispatch" })
      .mockResolvedValueOnce({ status: "saved", campaign: { ...campaign, enrollmentPaused: true },
        nextRequestId: "00000000-0000-4000-8000-000000000024", pauseRequestId: "00000000-0000-4000-8000-000000000025", message: "Reconciled" });
    await submitForm(pauseTree());
    for (let retry = 0; retry < 2; retry++) {
      await submitForm(pauseTree()); editReason("Changed pause reason must remain ignored");
      expect(reasonInput().props.readOnly).toBe(true);
      expect(reasonInput().props.value).toBe(pauseInput.reason);
      expect(renderToStaticMarkup(pauseTree())).toContain("Retry unchanged pause request");
    }
    await submitForm(pauseTree());
    expect(ui.pause).toHaveBeenCalledTimes(4);
    for (const call of ui.pause.mock.calls) expect(call).toEqual([pauseInput, requestId, true]);
    expect(renderToStaticMarkup(pauseTree())).toContain("New enrollment paused");
  });
  it("an initial pre-dispatch save refusal remains editable without an unresolved write", async () => {
    edit("rule", "2"); edit("startsAt", versionInput.startsAt); edit("signupClosesAt", versionInput.signupClosesAt);
    edit("completionClosesAt", versionInput.completionClosesAt); edit("reason", versionInput.reason);
    ui.save.mockResolvedValue({ status: "error", locked: false, message: "Not dispatched" }); await submit();
    edit("reason", "A corrected request before dispatch");
    expect(elements(tree()).find(node => node.props.id === "synthetic-ui-reason")!.props.value).toBe("A corrected request before dispatch");
    expect(renderToStaticMarkup(tree())).not.toContain("Retry unchanged campaign request");
  });
  it("member progress shows two shared deadlines, authoritative step observations and no award claim", () => {
    const html = renderToStaticMarkup(React.createElement(ReferralCampaignProgressView, { progress }));
    expect(html).toContain("2028-02-29 10:00:00.000 UTC"); expect(html).toContain("2028-03-02 11:02:03.004 UTC");
    expect(html).toContain("12 points, subject to approval and funding"); expect(html).toContain("not extra days from signup");
    expect(html).toContain('href="/app/discover"'); expect(html).not.toContain('href="/app/rent"');
    expect(html).toContain("does not confirm an award"); expect(html).not.toContain("friend@");
  });
  it("qualified display remains unawarded and absent progress isn't invented", () => {
    let html = renderToStaticMarkup(React.createElement(ReferralCampaignProgressView, { progress: { enrollment: { ...progress.enrollment, businessHonoured: true, status: "qualified" } } }));
    expect(html).toContain("An award is not yet confirmed");
    html = renderToStaticMarkup(React.createElement(ReferralCampaignProgressView, { progress: { enrollment: null } }));
    expect(html).toContain("not enrolled"); expect(html).not.toContain("UTC");
  });
  it("unavailable saved data does not become an empty campaign/enrollment", async () => {
    ui.enabled.mockReturnValue(true); ui.list.mockRejectedValue(new Error("private transport credential")); ui.progress.mockRejectedValue(new Error("private transport credential"));
    const admin = renderToStaticMarkup(await ReferralCampaignWorkspace()), member = renderToStaticMarkup(await ReferralCampaignProgress());
    expect(admin).toContain("Saved campaigns are unavailable"); expect(member).toContain("temporarily unavailable");
    expect(admin + member).not.toContain("private transport credential"); expect(admin + member).not.toContain("not enrolled");
  });
  it.each([320, 390, 768, 1440])("offline saved editor fits %ipx with labelled touch-size controls", async width => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: "America/Los_Angeles", serviceWorkers: "block" });
      const requests: string[] = [];
      await page.route("**/*", route => { requests.push(route.request().url()); return route.abort(); });
      const css = await readFile(new URL("../../src/app/admin/rewards/workspace.css", import.meta.url), "utf8")
        + await readFile(new URL("../../src/app/admin/rewards/referral-rules/referral-rules.css", import.meta.url), "utf8");
      ui.states = []; ui.cursor = 0;
      const html = renderToStaticMarkup(React.createElement(ReferralCampaignEditor, { ...props, campaigns: [campaign], pauseRequestIds: { [`${campaignId}:1`]: requestId } }));
      await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Offline saved campaign</title><style>:root{--font-accqui-site:Arial;--font-inter:Arial}body{margin:0}p,h1,h2,h3{margin:0}${css}</style></head><body><main class="rw-shell" data-brand="rewards-workspace"><div class="rw-content">${html}</div></main></body></html>`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.getByLabel("Shared completion closes (UTC)").count()).toBe(1);
      expect(await page.getByRole("button", { name: "Save campaign terms", exact: true }).count()).toBe(1);
      expect(await page.getByRole("button", { name: "Pause new enrollment", exact: true }).count()).toBe(1);
      for (const button of await page.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await page.getByText("2028-03-02 11:02:03.004 UTC", { exact: true }).count()).toBe(1);
      expect(requests).toEqual([]);
    } finally { await browser.close(); }
  });
});
