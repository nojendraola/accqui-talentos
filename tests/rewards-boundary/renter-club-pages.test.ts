import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ status: vi.fn(), offer: vi.fn(), history: vi.fn(), detail: vi.fn(), identity: vi.fn(), profile: vi.fn(), quote: vi.fn() }));
vi.mock("@/lib/rewards/renter-club-transport", () => ({
  getRenterClubStatus: mocks.status, getRenterClubOffer: mocks.offer, getClubRedemptions: mocks.history, getClubRedemption: mocks.detail,
  RenterClubError: class extends Error { constructor(readonly code: string) { super(code); } },
}));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/rewards/gateway", () => ({
  getRewardsMemberProfile: mocks.profile, getOfferQuote: mocks.quote, isRedemptionEnabled: () => true,
  getMemberRedemption: vi.fn(), RewardsGatewayError: class extends Error {},
}));
vi.mock("@/app/app/club-actions", () => ({ redeemClubOffer: vi.fn(), declareClubSpend: vi.fn() }));
vi.mock("@/app/app/redemption-actions", () => ({ reserveOffer: vi.fn(), revealVoucher: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); }, useRouter: () => ({ refresh: vi.fn() }) }));

import { OfferDetailPage } from "@/components/rewards/RedemptionPages";
import { RenterClubConfirmationPage, RenterClubHistoryPage, RenterClubMembership, RenterClubOfferPage } from "@/components/rewards/RenterClubPages";
import type { RewardsViewModel } from "@/lib/rewards/view-model";

const id = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const offer = { offerId: id, partnerId: id, partnerName: "Fixture business", title: "Fixture offer", description: "Fixture description", terms: "Frozen fixture terms", validTo: "2026-10-31", eligible: true, pointsCost: 0 as const, quoteToken: "a".repeat(43) };
const status = { rentVerified: true, membershipReference: `AQ-${id}` };
const record = { id, offerId: id, partnerId: id, partnerName: "Fixture business", offerTitle: "Fixture offer", terms: "Frozen fixture terms", reference: "Fixture reference", activatedAt: "2026-09-30T12:00:00Z", liveUntil: "2026-09-30T12:10:00Z", status: "activated", pointsCost: 0 };
const rewards: RewardsViewModel = { mode: "live", balance: { available: 0, pending: 0, confirmed: 0 }, offers: [{ id, partnerId: id, partnerName: "Fixture", category: "Cafe", tint: "#eeeeee", title: "Fixture", description: "Fixture", type: "discount", terms: "Fixture", validTo: "2026-10-31" }], partners: [], activity: [], journeys: [] };
const html = renderToStaticMarkup;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-30T12:05:00Z"));
  mocks.status.mockResolvedValue(status); mocks.offer.mockResolvedValue(offer);
  mocks.history.mockResolvedValue([record]); mocks.detail.mockResolvedValue(record);
  mocks.identity.mockResolvedValue({ ok: true, identity: { verifiedEmail: "fixture@example.test" } });
  mocks.profile.mockResolvedValue({ displayName: "Fixture label", email: "fixture@example.test" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("customer club pages", () => {
  it("requires both verified rent and API offer eligibility without checking a balance", async () => {
    mocks.status.mockResolvedValueOnce({ ...status, rentVerified: false });
    const unverified = html(await RenterClubOfferPage({ offerId: id }));
    expect(unverified).toContain('href="/app/rent"');
    expect(unverified).toContain("Membership alone does not grant");
    expect(unverified).not.toContain('name="quoteToken"');
    expect(unverified).not.toContain(">Redeem</button>");
    mocks.offer.mockResolvedValueOnce({ ...offer, eligible: false });
    const ineligible = html(await RenterClubOfferPage({ offerId: id }));
    expect(ineligible).toContain("service has not granted access");
    expect(ineligible).not.toContain(">Redeem</button>");
    const eligible = html(await RenterClubOfferPage({ offerId: id }));
    expect(eligible).toContain(">Redeem</button>");
    expect(eligible).toContain("No minimum points balance");
    expect(eligible).not.toContain("availablePoints");
  });

  it("shows unavailable, not an empty history or verified access, on API failure", async () => {
    mocks.status.mockRejectedValue(new Error("private failure"));
    for (const page of [RenterClubOfferPage({ offerId: id }), RenterClubHistoryPage()]) {
      const output = html(await page);
      expect(output).toContain("temporarily unavailable");
      expect(output).not.toContain("private failure");
      expect(output).not.toContain("No local offers activated");
      expect(output).not.toContain(">Redeem</button>");
    }
  });

  it("makes no service call with the feature off and rejects invalid confirmation routes", async () => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "false");
    expect(html(await RenterClubHistoryPage())).toContain("not open yet");
    expect(html(await RenterClubOfferPage({ offerId: id }))).toContain("not open yet");
    expect(html(await RenterClubConfirmationPage({ redemptionId: id }))).toContain("not open yet");
    await expect(RenterClubConfirmationPage({ redemptionId: "../admin" })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.status).not.toHaveBeenCalled(); expect(mocks.detail).not.toHaveBeenCalled();
  });

  it("routes only undefined-cost catalogue offers to club, retaining priced quotes", async () => {
    const standard = await OfferDetailPage({ offerId: id, rewards });
    expect(standard.type).toBe(RenterClubOfferPage);
    expect(mocks.quote).not.toHaveBeenCalled();
    mocks.quote.mockResolvedValue({ ...offer, pointsCost: 500, availablePoints: 500, canAfford: true, voucherValidityMinutes: 10, benefitSummary: "Fixture", restrictionsSummary: "Fixture" });
    const priced = { ...rewards, offers: rewards.offers.map((item) => ({ ...item, pointsCost: 500 })) };
    expect(html(await OfferDetailPage({ offerId: id, rewards: priced }))).toContain("500 points");
    expect(mocks.quote).toHaveBeenCalledWith(id);
    mocks.status.mockResolvedValueOnce({ ...status, rentVerified: false });
    expect(html(await OfferDetailPage({ offerId: id, rewards: priced }))).toContain("All offer redemption requires verified rent");
    expect(mocks.quote).toHaveBeenCalledTimes(1);
  });

  it("renders durable exact-ID history with frozen terms, distinguishing activation from honoured", async () => {
    const history = html(await RenterClubHistoryPage());
    expect(history).toContain(`href="/app/local-offers/${id}"`);
    expect(history).toContain("Live confirmation");
    expect(history).not.toContain("Honoured by business");
    const active = html(await RenterClubConfirmationPage({ redemptionId: id }));
    expect(active).toContain("Frozen fixture terms");
    expect(active).toContain("not proof of payment");
    expect(active).toContain("has not yet confirmed");
    expect(active).toContain("is-live");
    vi.setSystemTime(new Date(record.liveUntil));
    expect(html(await RenterClubConfirmationPage({ redemptionId: id }))).not.toContain(" is-live");
    mocks.detail.mockResolvedValueOnce({ ...record, status: "honoured" });
    const honoured = html(await RenterClubConfirmationPage({ redemptionId: id }));
    expect(honoured).toContain("business has confirmed");
    expect(honoured).not.toContain(" is-live");
  });

  it("mounts a real card only with live profile/balance and authoritative membership reference", async () => {
    const card = html(await RenterClubMembership({ rewards }));
    expect(card).toContain("Fixture label");
    expect(card).toContain(status.membershipReference);
    expect(card).toContain("roofline");
    expect(card).toContain("Available points");
    expect(card).not.toContain("Add to");
    expect(card).not.toContain("<canvas");
    expect(card).not.toContain("fixture@example.test");
    mocks.profile.mockClear(); mocks.status.mockClear();
    const preview = html(await RenterClubMembership({ rewards: { ...rewards, mode: "preview", balance: { available: 2470, pending: 1000, confirmed: 3270 } } }));
    expect(preview).not.toContain("2,470");
    expect(preview).not.toContain("Fixture label");
    expect(mocks.profile).not.toHaveBeenCalled(); expect(mocks.status).not.toHaveBeenCalled();
  });
});
