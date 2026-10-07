import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Actual layouts; all identity, membership and data reads are mocked. No RLS,
// hosted sessions or positive browser acceptance is established by this suite.
const mocks = vi.hoisted(() => ({ identity: vi.fn(), headers: vi.fn(), authority: vi.fn(), profile: vi.fn(), member: vi.fn(), overview: vi.fn(), paused: vi.fn() }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "archivo" }) }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/rewards/partner-access", () => ({ getAdminPartnerAccessSummary: mocks.authority }));
vi.mock("@/lib/rewards/gateway", () => ({ getRewardsMemberProfile: mocks.member, isVisitCheckInEnabled: () => false }));
vi.mock("@/lib/rewards/view-model", () => ({ getRewardsViewModel: mocks.overview }));
vi.mock("@/lib/events/reservations", () => ({ memberPointsBalance: vi.fn() }));
vi.mock("@/lib/messaging", () => ({ messagingRepository: () => ({ listPausedTemplateKeys: mocks.paused }) }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.profile }) }) }) }) }));
vi.mock("@/components/rewards/RewardsShell", () => ({ RewardsShell: ({ children }: { children: ReactNode }) => createElement("main", null, children) }));
vi.mock("@/components/rewards/admin/RewardsAdminShell", () => ({ RewardsAdminShell: ({ children }: { children: ReactNode }) => createElement("main", null, children) }));
vi.mock("@/components/rewards/PartnerPortalNav", () => ({ PartnerPortalNav: () => null }));
vi.mock("@/components/admin/AdminNav", () => ({ AdminNav: () => null }));
vi.mock("@/components/admin/AdminMobileNav", () => ({ AdminMobileNav: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));

import RewardsLayout from "@/app/app/layout";
import PartnerLayout from "@/app/partners/portal/layout";
import AdminLayout from "@/app/admin/layout";
import { NAVIGATION_RETURN_PATH_HEADER } from "@/lib/auth/navigation-return";

const origin = "https://rewards.example.test";
const id = "00000000-0000-4000-8000-000000000001";
const protectedChild = createElement("p", null, "PRIVATE_CHILD");
function hint(value: string) { mocks.headers.mockResolvedValue(new Headers({ [NAVIGATION_RETURN_PATH_HEADER]: value })); }
async function redirectDestination(render: () => Promise<ReactNode>): Promise<URL> {
  try { await render(); } catch (error) {
    if (error instanceof Error && error.message.startsWith("redirect:")) return new URL(error.message.slice(9), origin);
    throw error;
  }
  throw new Error("Expected auth denial");
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ACCQUI_REWARDS_DESIGN_PREVIEW", "false");
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", origin);
  vi.stubEnv("REWARDS_MEMBER_CONSENTS_ENABLED", "false");
  mocks.identity.mockResolvedValue({ ok: false, reason: "unauthenticated" });
  mocks.headers.mockResolvedValue(new Headers());
});
afterEach(() => vi.unstubAllEnvs());

describe("protected layout auth handoffs", () => {
  it.each([`/app/offer/${id}`, `/app/vouchers/${id}`, `/app/rent/cases?challengeCaseId=${id}`, "/app/referrals?ref=ref_" + "a".repeat(43)])("retains member destination before child rendering: %s", async (path) => {
    hint(path);
    const destination = await redirectDestination(() => RewardsLayout({ children: protectedChild }));
    expect(destination.pathname).toBe("/auth/signin");
    expect(destination.searchParams.get("next")).toBe(path);
    expect(destination.searchParams.has("reauth")).toBe(false);
    expect(mocks.member).not.toHaveBeenCalled();
  });
  it("retains business selection and period before child rendering", async () => {
    const path = `/partners/portal/reports/performance?partner=${id}&days=90`;
    hint(path);
    const destination = await redirectDestination(() => PartnerLayout({ children: protectedChild }));
    expect(destination.searchParams.get("next")).toBe(path);
  });
  it("retains exact Rewards admin destination while withholding privileged reads", async () => {
    const path = `/admin/rewards/businesses?business=${id}`;
    hint(path);
    const destination = await redirectDestination(() => AdminLayout({ children: protectedChild }));
    expect(destination.searchParams.get("next")).toBe(path);
    expect(mocks.authority).not.toHaveBeenCalled();
    expect(mocks.profile).not.toHaveBeenCalled();
  });
  it("retains Careers admin filters without granting access", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    const path = "/admin/applications?status=shortlisted&sort=score&page=2";
    hint(path);
    expect((await redirectDestination(() => AdminLayout({ children: protectedChild }))).searchParams.get("next")).toBe(path);
    expect(mocks.profile).not.toHaveBeenCalled();
  });
  it.each(["/auth/reset?oobCode=secret", "/admin/rewards", "//evil.test/app", "/app/%2e%2e/admin"])("rejects an invalid or wrong-family member hint: %s", async (path) => {
    hint(path);
    expect((await redirectDestination(() => RewardsLayout({ children: protectedChild }))).searchParams.get("next")).toBe("/app");
  });
  it("does not let a valid navigation hint bypass Rewards admin grants", async () => {
    hint("/admin/rewards/ledger");
    mocks.identity.mockResolvedValue({ ok: true, identity: { verifiedEmail: null } });
    mocks.authority.mockResolvedValue({ state: "forbidden" });
    expect((await redirectDestination(() => AdminLayout({ children: protectedChild }))).pathname).toBe("/");
  });
  it("requires explicit reauthentication on an accepted identity with a downstream 401", async () => {
    hint("/admin/rewards/ledger");
    mocks.identity.mockResolvedValue({ ok: true, identity: { verifiedEmail: null } });
    mocks.authority.mockResolvedValue({ state: "unauthenticated" });
    const destination = await redirectDestination(() => AdminLayout({ children: protectedChild }));
    expect(destination.searchParams.get("reauth")).toBe("1");
    expect(destination.searchParams.get("next")).toBe("/admin/rewards/ledger");
  });
  it("withholds admin children during authority outage and renders retry information", async () => {
    mocks.identity.mockResolvedValue({ ok: true, identity: { verifiedEmail: null } });
    mocks.authority.mockResolvedValue({ state: "unavailable" });
    const html = renderToStaticMarkup(await AdminLayout({ children: protectedChild }));
    expect(html).toContain("Admin access could not be checked");
    expect(html).not.toContain("PRIVATE_CHILD");
    expect(mocks.profile).not.toHaveBeenCalled();
  });
  it("withholds Careers admin children during a profile read error", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    mocks.identity.mockResolvedValue({ ok: true, identity: { userId: id } });
    mocks.profile.mockResolvedValue({ data: null, error: { message: "private-source-error" } });
    const html = renderToStaticMarkup(await AdminLayout({ children: protectedChild }));
    expect(html).toContain("Admin access could not be checked");
    expect(html).not.toMatch(/PRIVATE_CHILD|private-source-error/);
    expect(mocks.paused).not.toHaveBeenCalled();
  });
});
