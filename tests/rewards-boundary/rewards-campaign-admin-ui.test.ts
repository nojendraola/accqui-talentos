import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CampaignAdminState, CampaignEditorState } from "@/app/admin/rewards/campaigns/campaign-contract";
const ui = vi.hoisted(() => ({ editor: undefined as CampaignEditorState | undefined, pending: false,
  update: vi.fn(), workspace: vi.fn(), preview: vi.fn(), enqueue: vi.fn(), tasks: [] as Promise<unknown>[] }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(),
  useId: () => "synthetic-ui", useReducer: (_reducer: unknown, initial: CampaignEditorState) => [ui.editor ?? initial, ui.update],
  useTransition: () => [ui.pending, (callback: () => Promise<void>) => { ui.tasks.push(callback()); }] }));
vi.mock("@/lib/messaging/rewards-campaign-admin", () => ({ rewardsCampaignAdmin: { workspace: ui.workspace } }));
vi.mock("@/app/admin/rewards/campaigns/actions", () => ({ previewRewardsCampaign: ui.preview, enqueueRewardsCampaign: ui.enqueue }));
import { CampaignWorkspace } from "@/app/admin/rewards/campaigns/CampaignWorkspace";
import RewardsCampaignsPage from "@/app/admin/rewards/campaigns/page";
import { campaignEditorReducer, EMPTY_CAMPAIGN_INPUT, campaignInputsMatch } from "@/app/admin/rewards/campaigns/campaign-contract";
import { renderRewardsPromotion } from "@/lib/email/rewards-promotional-template";
import { fitCampaignPreview, observeCampaignPreview } from "@/app/admin/rewards/campaigns/preview-frame";

const input = { memberId: "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d", uid: "synthetic-uid", subject: "Synthetic", heading: "Heading", message: "Copy" };
const preview: Extract<CampaignAdminState, { status: "preview" }> = { status: "preview", input, message: "Preview ready. Nothing has been queued.",
  reviewed: true, previewDigest: "d".repeat(64), templateDigest: "e".repeat(64),
  rendered: { subject: "Synthetic", html: "<!doctype html><p>&lt;script&gt;not markup&lt;/script&gt;</p>", text: "<script>not markup</script>" },
  headers: { "List-Unsubscribe": "<https://rewards.example.test/api/unsubscribe?token=synthetic-opaque>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
const queued: CampaignAdminState = { status: "queued", message: "One message queued. This does not confirm it was sent or delivered.", count: 1, batchId: input.memberId };
function render(previewEnabled = true, enqueueEnabled = true) {
  return renderToStaticMarkup(React.createElement(CampaignWorkspace, { previewEnabled, enqueueEnabled }));
}
function elements(node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children as React.ReactNode).flatMap(elements)];
}
function forms() { return elements(CampaignWorkspace({ previewEnabled: true, enqueueEnabled: true })).filter(node => node.type === "form"); }
async function submit(which: number) {
  const callback = forms()[which]!.props.onSubmit as (event: unknown) => void;
  // Native FormData(undefined) keeps this handler test DOM/network-free.
  const preventDefault = vi.fn(); callback({ preventDefault, currentTarget: undefined });
  await Promise.all(ui.tasks); expect(preventDefault).toHaveBeenCalled();
}
beforeEach(() => {
  vi.resetAllMocks(); ui.editor = undefined; ui.pending = false; ui.tasks = [];
  ui.workspace.mockResolvedValue({ state: "ready", previewEnabled: false, enqueueEnabled: false });
  ui.preview.mockResolvedValue(preview); ui.enqueue.mockResolvedValue(queued);
});
describe("Daily campaign workspace render/handlers (not hosted browser acceptance)", () => {
  it("authorised default-off page allows local drafts only, with bounded opaque references and no email/capability", async () => {
    const html = renderToStaticMarkup(await RewardsCampaignsPage());
    expect(ui.workspace).toHaveBeenCalledTimes(1); expect(html).toContain("Daily workspace · Campaigns");
    expect(html).toContain("switched off pending reviewed configuration"); expect(html).toContain('maxLength="36"');
    expect(html).toContain('maxLength="128"'); expect(html).toContain('maxLength="160"'); expect(html).toContain('maxLength="2000"');
    expect(html).not.toMatch(/name="(?:email|capability|job|createdBy|grant)"/); expect(html).not.toContain("Queue one message");
    expect(ui.preview).not.toHaveBeenCalled(); expect(ui.enqueue).not.toHaveBeenCalled();
  });
  it("forbidden page exposes no draft form or preview, and does not invoke commands", async () => {
    ui.workspace.mockResolvedValue({ state: "forbidden" }); const html = renderToStaticMarkup(await RewardsCampaignsPage());
    expect(html).toContain("Super Admin access required"); expect(html).not.toContain("<form"); expect(html).not.toContain("<iframe");
    expect(ui.preview).not.toHaveBeenCalled(); expect(ui.enqueue).not.toHaveBeenCalled();
  });
  it("renders HTML isolated in inert sandbox and escapes plain text; no automatic opt-out action or send", () => {
    ui.editor = { input, revision: 1, result: preview }; const html = render();
    expect(html).toContain('sandbox="allow-same-origin"'); expect(html).not.toContain("allow-scripts"); expect(html).not.toContain("allow-forms");
    expect(html).toContain('inert=""'); expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('tabindex="-1"'); expect(html).toContain("&lt;script&gt;not markup&lt;/script&gt;"); expect(html).not.toContain("<script>");
    expect(html).toContain('name="confirmQueue"'); expect(html).not.toContain('checked=""');
    expect(html).toContain("not confirmation of sending or delivery"); expect(html).toContain(preview.templateDigest);
    expect(html).toContain("Native unsubscribe headers"); expect(html).toContain("List-Unsubscribe=One-Click");
    expect(html).toContain("&lt;https://rewards.example.test/api/unsubscribe?token=synthetic-opaque&gt;");
    expect(ui.preview).not.toHaveBeenCalled(); expect(ui.enqueue).not.toHaveBeenCalled();
  });
  it.each(["unreviewed", "enqueue-off", "pending"])("%s state disables explicit confirmation/queue control", mode => {
    ui.editor = { input, revision: 1, result: { ...preview, reviewed: mode !== "unreviewed" } }; ui.pending = mode === "pending";
    const html = render(true, mode !== "enqueue-off");
    if (mode === "pending") expect(html).not.toContain("Queue one message");
    else {
      expect(html.match(/<input[^>]*name="confirmQueue"[^>]*>/)?.[0]).toContain('disabled=""');
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*?Queue one message/);
    }
  });
  it.each([queued, { status: "uncertain", message: "Check Messaging before trying again." } as CampaignAdminState])("settled $status hides preview/confirmation and links existing Messaging", result => {
    ui.editor = { input, revision: 2, result }; const html = render();
    expect(html).not.toContain("<iframe"); expect(html).not.toContain("Queue one message"); expect(html).not.toContain('name="confirmQueue"');
    expect(html).toContain('href="/admin/rewards/messages"'); expect(html).toContain("Prepare another draft");
    expect(ui.enqueue).not.toHaveBeenCalled();
  });
  it("preview handler clears prior state before calling only the preview command", async () => {
    ui.editor = { input, revision: 4 }; await submit(0);
    expect(ui.preview).toHaveBeenCalledTimes(1); expect(ui.enqueue).not.toHaveBeenCalled();
    expect(ui.update.mock.calls).toEqual([[{ type: "begin" }], [{ type: "result", revision: 4, result: preview }]]);
  });
  it("enqueue handler passes untrusted prior state to the server once and clears it during request", async () => {
    ui.editor = { input, revision: 4, result: preview }; await submit(1);
    expect(ui.enqueue).toHaveBeenCalledWith(preview, expect.any(FormData)); expect(ui.preview).not.toHaveBeenCalled();
    expect(ui.update.mock.calls).toEqual([[{ type: "begin" }], [{ type: "result", revision: 4, result: queued }]]);
  });
  it("lost enqueue response yields uncertain state without retry, not a delivery claim", async () => {
    ui.editor = { input, revision: 4, result: preview }; ui.enqueue.mockRejectedValue(new Error("private-network")); await submit(1);
    expect(ui.enqueue).toHaveBeenCalledTimes(1);
    expect(ui.update).toHaveBeenLastCalledWith({ type: "result", revision: 4,
      result: { status: "uncertain", message: "The queue outcome could not be confirmed. Check Messaging before trying again." } });
  });
  it("pending, settled and unreviewed handlers cannot initiate another request", async () => {
    ui.editor = { input, revision: 1, result: preview }; ui.pending = true; await submit(0);
    ui.pending = false; ui.editor = { input, revision: 1, result: queued }; await submit(0);
    ui.editor = { input, revision: 1, result: { ...preview, reviewed: false } }; await submit(1);
    expect(ui.preview).not.toHaveBeenCalled(); expect(ui.enqueue).not.toHaveBeenCalled();
  });
});
describe("campaign draft/preview invalidation reducer", () => {
  it.each(Object.keys(input) as (keyof typeof input)[])("every %s edit invalidates preview and even a changed-back value requires fresh preview", field => {
    const initial = { input, revision: 2, result: preview };
    const changed = campaignEditorReducer(initial, { type: "edit", field, value: "changed" });
    const reverted = campaignEditorReducer(changed, { type: "edit", field, value: input[field] });
    expect(changed.result).toBeUndefined(); expect(reverted.result).toBeUndefined(); expect(reverted.revision).toBe(4);
    expect(campaignInputsMatch(input, reverted.input)).toBe(true);
    expect(campaignEditorReducer(reverted, { type: "result", revision: 2, result: preview })).toBe(reverted);
  });
  it("new request clears preview; latest result renders; reset clears settled state and stale replies", () => {
    const initial = { input, revision: 2, result: preview };
    const requesting = campaignEditorReducer(initial, { type: "begin" }); expect(requesting.result).toBeUndefined();
    const done = campaignEditorReducer(requesting, { type: "result", revision: 2, result: queued }); expect(done.result).toEqual(queued);
    const reset = campaignEditorReducer(done, { type: "reset" }); expect(reset).toEqual({ input: EMPTY_CAMPAIGN_INPUT, revision: 3 });
    expect(campaignEditorReducer(reset, { type: "result", revision: 2, result: queued })).toBe(reset);
  });
  it("measures full email content and disconnects resize/load observers when preview is invalidated", () => {
    const observe = vi.fn(), disconnect = vi.fn(); let resize: (() => void) | undefined;
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resize = callback; } observe = observe; disconnect = disconnect; });
    try {
      const frame = { style: { height: "640px" }, addEventListener: vi.fn(), removeEventListener: vi.fn(),
        contentDocument: { body: { getBoundingClientRect: () => ({ height: 2400 }) } },
        contentWindow: { getComputedStyle: () => ({ marginTop: "8px", marginBottom: "8px" }) } } as unknown as HTMLIFrameElement;
      const cleanup = observeCampaignPreview(frame); expect(observe).toHaveBeenCalledWith(frame);
      resize!(); expect(frame.style.height).toBe("2416px");
      cleanup!(); expect(disconnect).toHaveBeenCalledTimes(1); expect(frame.removeEventListener).toHaveBeenCalledWith("load", expect.any(Function));
      expect(observeCampaignPreview(null)).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });
});

// Isolated HTML/CSS rendering only, not a Next session/action/auth integration
// test. Fresh temporary browser profile, no remote resources or live server.
describe("campaign workspace narrow-width layout, network blocked", () => {
  it.each([320, 390, 768, 1440])("fits off/preview states at %ipx with accessible controls", async width => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
      await page.route("**/*", route => route.abort());
      const css = await readFile(new URL("../../src/app/admin/rewards/workspace.css", import.meta.url), "utf8")
        + await readFile(new URL("../../src/app/admin/rewards/campaigns/campaigns.css", import.meta.url), "utf8");
      const logo = await readFile(new URL("../../public/logo-lockup-ink-on-white.png", import.meta.url));
      const rendered = renderRewardsPromotion({ subject: "An update from Rewards", heading: "A little more to look forward to.",
        message: "Discover the latest Rewards opportunities. This is synthetic copy for local layout review only." },
      "https://rewards.example.test/unsubscribe?token=synthetic-opaque", "https://rewards.example.test");
      rendered.html = rendered.html.replace("https://rewards.example.test/logo-lockup-ink-on-white.png", `data:image/png;base64,${logo.toString("base64")}`);
      for (const reviewed of [false, true]) {
        ui.editor = { input, revision: 1, ...(reviewed ? { result: { ...preview, rendered } } : {}) };
        await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Offline campaign layout</title><style>:root{--font-accqui-site:Arial;--font-inter:Arial}body{margin:0}a{text-decoration:none}p,h1,h2,h3{margin:0}button{border:0}${css}</style></head><body><main class="rw-shell" data-brand="rewards-workspace"><div class="rw-content"><h1 class="rw-page-title">Campaign drafts</h1>${render(reviewed, reviewed)}</div></main></body></html>`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
        expect(await page.getByRole("textbox", { name: "Member UUID" }).count()).toBe(1);
        expect(await page.getByRole("textbox", { name: "Identity UID" }).count()).toBe(1);
        await page.getByRole("textbox", { name: "Email subject" }).focus();
        expect(await page.getByRole("textbox", { name: "Email subject" }).evaluate(node => node === document.activeElement)).toBe(true);
        if (reviewed) {
          expect(await page.getByRole("checkbox").isChecked()).toBe(false);
          expect(await page.locator("iframe").getAttribute("sandbox")).toBe("allow-same-origin");
          expect(await page.locator("iframe").getAttribute("inert")).toBe("");
          // Static markup has no React ref hydration. Exercise the same parent
          // measurement/resize callback explicitly, including the full footer.
          await page.locator("iframe").evaluate(fitCampaignPreview);
          await page.locator("iframe").scrollIntoViewIfNeeded();
          expect(await page.locator("iframe").evaluate((frame: HTMLIFrameElement) => frame.contentDocument!.documentElement.scrollHeight - frame.clientHeight)).toBeLessThanOrEqual(1);
          const output = process.env.CAMPAIGN_UI_SCREENSHOT_DIR;
          if (output && [390, 1440].includes(width)) await page.screenshot({ path: `${output}/campaign-${width}.png`, fullPage: true });
        } else expect(await page.getByRole("button", { name: "Preview current draft" }).isDisabled()).toBe(true);
      }
    } finally { await browser.close(); }
  });
});
