// React/layout and Web Request seams, not hosted Next navigation or real login.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClaimedOutboxRow } from "@/lib/messaging/contract";

const ports = vi.hoisted(() => ({ identity: vi.fn(), access: vi.fn(), workspace: vi.fn(), analytics: vi.fn(), club: vi.fn() }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: ports.identity }));
vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: ports.access }));
vi.mock("@/lib/rewards/partner-workspace", () => ({ getPartnerWorkspace: ports.workspace, getPartnerAnalytics: ports.analytics }));
vi.mock("@/lib/rewards/renter-club-partner", async importOriginal => ({
  ...await importOriginal<object>(), getClubPartnerSummary: ports.club,
}));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "synthetic-font" }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/partners/portal", redirect: () => { throw new Error("Synthetic redirect"); } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
  createElement("a", { href, ...rest }, children) }));

import PartnerPortalLayout from "@/app/partners/portal/layout";
import { PARTNER_REPORT_PATH, PARTNER_REPORT_DOWNLOAD_PATH, getPartnerPerformanceReport } from "@/lib/rewards/partner-reports";
import { GET, HEAD, POST } from "@/app/partners/portal/reports/performance/download/route";
import { createRewardsReturnReminders } from "@/lib/messaging/rewards-return-reminders";
import { createMarketingDispatchCheck } from "@/lib/messaging/marketing-dispatch";
import { createReturnReminderDispatchCheck } from "@/lib/messaging/rewards-return-reminders-dispatch-authority";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
const MEMBER = "11111111-1111-4111-8111-111111111111";
const PARTNER = "33333333-3333-4333-8333-333333333333";
const selection = { recipient: { memberId: MEMBER, uid: "synthetic-only" }, campaignId: MEMBER,
  campaignVersion: "a".repeat(64), source: { kind: "saved_offer", id: PARTNER, version: "b".repeat(64) }, slot: 0 };

describe("connected report navigation and route refusal", () => {
  it.each([[undefined, undefined, false], ["true", undefined, false], [undefined, "true", false],
    ["TRUE", "true", false], ["true", "true", true]] as const)("report=%s club=%s shows link=%s", async (reports, club, visible) => {
    vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", reports);
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", club);
    ports.identity.mockResolvedValue({ ok: true }); // Synthetic identity boundary only.
    const html = renderToStaticMarkup(await PartnerPortalLayout({ children: createElement("p", null, "Synthetic child") }));
    expect(html.includes(`href="${PARTNER_REPORT_PATH}"`)).toBe(visible);
    expect(html).not.toContain(PARTNER_REPORT_DOWNLOAD_PATH); // A POST export is never a navigation/prefetch link.
    expect(ports.access).not.toHaveBeenCalled();
  });

  it("default-off report/export and GET/HEAD refuse without business reads", async () => {
    expect(await getPartnerPerformanceReport({ partner: PARTNER })).toEqual({ state: "disabled" });
    const post = await POST(new Request(`https://synthetic.example.test${PARTNER_REPORT_DOWNLOAD_PATH}`, { method: "POST" }));
    expect(post.status).toBe(503);
    for (const response of [post, await GET(), await HEAD()]) expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect((await GET()).status).toBe(405);
    expect((await HEAD()).status).toBe(405);
    expect(ports.access).not.toHaveBeenCalled();
    expect(ports.workspace).not.toHaveBeenCalled();
  });

  it("connected POST export calls the real report authorization anew for each request", async () => {
    vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", "true");
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
    ports.access.mockResolvedValueOnce({ state: "ready", assignments: [{ status: "active", partner_id: PARTNER }], hasMore: false })
      .mockResolvedValueOnce({ state: "ready", assignments: [], hasMore: false });
    ports.workspace.mockRejectedValue({ status: 503 });
    const request = () => new Request(`https://synthetic.example.test${PARTNER_REPORT_DOWNLOAD_PATH}`, {
      method: "POST", headers: { origin: "https://synthetic.example.test", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ partner: PARTNER, days: "30" }),
    });
    expect((await POST(request())).status).toBe(503);
    const revoked = await POST(request());
    expect(revoked.status).toBe(403);
    expect(ports.access).toHaveBeenCalledTimes(2);
    expect(ports.workspace).toHaveBeenCalledTimes(1);
    expect(ports.analytics).not.toHaveBeenCalled();
    expect(ports.club).not.toHaveBeenCalled();
    expect(revoked.headers.get("cache-control")).toContain("private, no-store");
  });
});

describe("reminder admission -> dispatch release refusal using actual reviewed-policy bytes", () => {
  it("durably identified reminder cannot dispatch from a queue marker/flags while the actual policy is unreviewed", async () => {
    const inspect = vi.fn(async () => ({ status: "reminder", key: "c".repeat(64), fingerprint: "d".repeat(64),
      memberId: MEMBER, contactDigest: "e".repeat(64), expiresAt: "2026-10-06T13:00:00.000Z", selection }));
    const readCurrent = vi.fn();
    const check = createReturnReminderDispatchCheck({ inspect, readCurrent, environment: () => ({
      REWARDS_RETURN_REMINDERS_ENABLED: "true", ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
      ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform", REWARDS_CAMPAIGN_PRODUCER_ENABLED: "true", REWARDS_MARKETING_ENABLED: "true",
      REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true",
    }) });
    const row: ClaimedOutboxRow = { id: "synthetic-durable-outbox-row", templateKey: "rewards-promotion-v1",
      toEmail: "synthetic@example.test", vars: { returnReminderKey: "c".repeat(64) },
      entityType: "rewards_member", entityId: MEMBER, attempts: 1 };
    expect(await check(row)).toEqual({ allowed: false, code: "reminder_dispatch_disabled" });
    expect(inspect).toHaveBeenCalledOnce();
    expect(readCurrent).not.toHaveBeenCalled();
  });

  it.each([undefined, "false", "TRUE"])("admission flag %s cannot call authority/source/claim/enqueue", async flag => {
    const authorize = vi.fn(), readCurrent = vi.fn(), claim = vi.fn(), enqueue = vi.fn(), refuse = vi.fn();
    const worker = createRewardsReturnReminders({ environment: () => ({ REWARDS_RETURN_REMINDERS_ENABLED: flag }),
      authorize, readCurrent, repository: { claim, enqueue, refuse } });
    expect(await worker.runDue(selection)).toEqual({ status: "refused", code: "reminder_disabled" });
    for (const port of [authorize, readCurrent, claim, enqueue, refuse]) expect(port).not.toHaveBeenCalled();
  });

  it("exact-true flags still refuse both admission and retry dispatch while policy review is required", async () => {
    expect(REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true);
    const environment = () => ({ REWARDS_RETURN_REMINDERS_ENABLED: "true", ACCQUI_PRODUCT_SURFACE: "rewards",
      NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
      REWARDS_CAMPAIGN_PRODUCER_ENABLED: "true", REWARDS_MARKETING_ENABLED: "true", REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true" });
    const authorize = vi.fn(), readCurrent = vi.fn(), claim = vi.fn(), enqueue = vi.fn(), refuse = vi.fn();
    const worker = createRewardsReturnReminders({ environment, authorize, readCurrent, repository: { claim, enqueue, refuse } });
    expect(await worker.runDue(selection)).toEqual({ status: "refused", code: "campaign_disabled" });
    const permission = vi.fn(), suppression = vi.fn();
    const dispatch = createMarketingDispatchCheck({ environment, permission, suppression });
    const row: ClaimedOutboxRow = { id: "synthetic-reminder", templateKey: "rewards-promotion-v1", toEmail: "synthetic@example.test",
      vars: {}, entityType: "rewards_member", entityId: MEMBER, attempts: 0 };
    for (const attempts of [0, 1]) expect(await dispatch({ ...row, attempts })).toEqual({ allowed: false, code: "marketing_disabled" });
    for (const port of [authorize, readCurrent, claim, enqueue, refuse, permission, suppression]) expect(port).not.toHaveBeenCalled();
  });
});
