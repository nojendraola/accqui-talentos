import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
const mocks = vi.hoisted(() => ({ access: vi.fn(), workspace: vi.fn(), programs: vi.fn(), options: vi.fn(), sources: vi.fn(), member: vi.fn(), viewModel: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: mocks.access }));
vi.mock("@/lib/rewards/partner-workspace", () => ({ getPartnerWorkspace: mocks.workspace }));
vi.mock("@/lib/rewards/merchant-loyalty-transport", () => ({ getMemberLoyaltyPrograms: mocks.member, getPartnerLoyaltyPrograms: mocks.programs, getPartnerLoyaltyOfferOptions: mocks.options, getPartnerLoyaltySources: mocks.sources,
  MerchantLoyaltyError: class extends Error { constructor(readonly code: string) { super("Synthetic"); } } }));
vi.mock("@/lib/rewards/view-model", () => ({ getRewardsViewModel: mocks.viewModel }));
vi.mock("@/components/rewards/RenterClubPages", () => ({ RenterClubMembership: () => null }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/app/app/loyalty/actions", () => ({ redeemLoyaltyReward: vi.fn() }));
vi.mock("@/app/partners/portal/loyalty/actions", () => ({ saveLoyaltyProgram: vi.fn(), recordLoyaltySource: vi.fn() }));
import { getPartnerLoyaltyDashboard } from "@/lib/rewards/merchant-loyalty-partner";
import { MerchantLoyaltyError } from "@/lib/rewards/merchant-loyalty-transport";
import LoyaltyPage from "@/app/app/loyalty/page";
import { MemberLoyalty, LoyaltyUnavailable } from "@/components/rewards/loyalty/MemberLoyalty";
import { PartnerLoyalty } from "@/components/rewards/loyalty/PartnerLoyalty";
import { member, partnerId, foreignId, policy, programId, offerOptions, source } from "./connected-loyalty-fixture";

beforeEach(() => { vi.resetAllMocks(); vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "true");
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  mocks.access.mockResolvedValue({ state: "ready", hasMore: false, assignments: [{ partner_id: partnerId, status: "active", role: "readonly" }] });
  mocks.workspace.mockResolvedValue({ id: partnerId, name: "Synthetic business", status: "active" }); mocks.programs.mockResolvedValue({ items: [policy] });
  mocks.options.mockResolvedValue({ items: offerOptions });
  mocks.sources.mockResolvedValue({ items: [source] });
  mocks.member.mockResolvedValue(member); mocks.viewModel.mockResolvedValue(null);
  mocks.redirect.mockImplementation((path: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { path }); }); });
afterEach(() => vi.unstubAllEnvs());

describe("connected loyalty pages and dashboard selection", () => {
  it("does not offer activation or link to a disabled Club confirmation/history surface", () => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "false");
    const html = renderToStaticMarkup(createElement(MemberLoyalty, { data: member, serverNow: Date.parse("2026-10-06T11:05:00.000Z") }));
    expect(html).toContain("Loyalty activation is not open yet");
    expect(html).not.toContain("Redeem earned reward");
    expect(html).not.toContain('href="/app/local-offers');
  });
  it("keeps disabled and unavailable distinct, never substitutes an empty list", async () => {
    vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "false");
    expect(renderToStaticMarkup(await LoyaltyPage())).toContain("not open yet");
    expect((await getPartnerLoyaltyDashboard()).state).toBe("disabled"); expect(mocks.member).not.toHaveBeenCalled(); expect(mocks.access).not.toHaveBeenCalled();
    vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "true"); mocks.member.mockRejectedValue(new MerchantLoyaltyError("unavailable"));
    const html = renderToStaticMarkup(await LoyaltyPage()); expect(html).toContain("temporarily unavailable"); expect(html).not.toContain("No eligible loyalty programs");
  });
  it("redirects an expired member credential to the exact loyalty return path", async () => {
    mocks.member.mockRejectedValue(new MerchantLoyaltyError("authentication"));
    await expect(LoyaltyPage()).rejects.toMatchObject({ path: "/auth/signin?reauth=1&next=%2Fapp%2Floyalty" });
  });
  it("never falls back from a requested foreign business to the first assignment", async () => {
    expect(await getPartnerLoyaltyDashboard(foreignId)).toEqual({ state: "forbidden" });
    expect(await getPartnerLoyaltyDashboard([partnerId])).toEqual({ state: "invalid" });
    expect(mocks.workspace).not.toHaveBeenCalled(); expect(mocks.programs).not.toHaveBeenCalled();
  });
  it("keeps active readonly access read-only and rechecks revoked ownership on reload", async () => {
    const result = await getPartnerLoyaltyDashboard(partnerId); expect(result).toMatchObject({ state: "ready", canEdit: false, partnerId });
    const html = renderToStaticMarkup(createElement(PartnerLoyalty, { result, newProgramId: programId })); expect(html).not.toContain("Save version and merchant review");
    expect(html).not.toContain("Record source decision"); expect(html).toContain("Recorded source state: unknown");
    mocks.access.mockResolvedValue({ state: "ready", assignments: [{ partner_id: partnerId, status: "revoked", role: "owner" }] });
    expect(await getPartnerLoyaltyDashboard(partnerId)).toEqual({ state: "forbidden" });
  });
  it("uses only actual source history and fails unavailable if that history cannot be fetched", async () => {
    mocks.access.mockResolvedValue({ state: "ready", hasMore: false, assignments: [{ partner_id: partnerId, status: "active", role: "owner" }] });
    const ready = await getPartnerLoyaltyDashboard(partnerId);
    const html = renderToStaticMarkup(createElement(PartnerLoyalty, { result: ready, newProgramId: programId }));
    expect(html).toContain("Record source decision"); expect(html).toContain(source.sourceEventId); expect(html).toContain("not verified purchases");
    mocks.sources.mockRejectedValue(new MerchantLoyaltyError("unavailable"));
    expect(await getPartnerLoyaltyDashboard(partnerId)).toEqual({ state: "unavailable" });
  });
  it("refuses closed or cross-partner workspace and missing API data", async () => {
    for (const workspace of [{ id: foreignId, status: "active" }, { id: partnerId, status: "closed" }]) {
      mocks.workspace.mockResolvedValue(workspace); expect(await getPartnerLoyaltyDashboard(partnerId)).toEqual({ state: "forbidden" });
    }
    mocks.workspace.mockRejectedValue(new Error("private error")); expect(await getPartnerLoyaltyDashboard(partnerId)).toEqual({ state: "unavailable" });
  });
  it("keeps the rent gate, real empty response and outage separate with no CTA", () => {
    const unverified = renderToStaticMarkup(createElement(MemberLoyalty, { data: { rentVerified: false, items: [] }, serverNow: Date.now() }));
    const empty = renderToStaticMarkup(createElement(MemberLoyalty, { data: { rentVerified: true, items: [] }, serverNow: Date.now() }));
    const unavailable = renderToStaticMarkup(createElement(LoyaltyUnavailable, { code: "unavailable" }));
    expect(unverified).toContain("Verify rent to continue"); expect(empty).toContain("No eligible loyalty programs returned");
    for (const html of [unverified, empty, unavailable]) expect(html).not.toContain("Redeem earned reward");
  });
  it("shows frozen terms and source progress, expiry and activation without claiming honour", () => {
    const html = renderToStaticMarkup(createElement(MemberLoyalty, { data: member, serverNow: Date.parse("2026-10-06T11:05:00.000Z") }));
    expect(html).toContain(member.items[0].terms); expect(html).toContain("does not verify a purchase"); expect(html).toContain("3"); expect(html).toContain("Redeem earned reward");
    const expired = renderToStaticMarkup(createElement(MemberLoyalty, { data: member, serverNow: Date.parse(member.items[0].entitlements[0].expiresAt) }));
    expect(expired).not.toContain("Redeem earned reward"); expect(expired).toContain("redemption window has ended");
  });
});
