import { describe, expect, it } from "vitest";
import {
  clubActivateInputSchema, clubConfirmationIsLive, clubOfferSchema, clubRedemptionSchema,
  clubSpendInputSchema, clubStatusSchema, isRenterClubEnabled,
} from "@/lib/rewards/renter-club-contract";

const id = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const redemption = {
  id, offerId: id, partnerId: id, partnerName: "Fixture business", offerTitle: "Fixture offer",
  terms: "Fixture frozen terms", reference: "Fixture reference", activatedAt: "2026-09-30T12:00:00.000Z",
  liveUntil: "2026-09-30T12:10:00.000Z", status: "activated", pointsCost: 0,
};

describe("shared pure renter club contract", () => {
  it("enables only exact true and defaults off", () => {
    expect(isRenterClubEnabled({})).toBe(false);
    expect(isRenterClubEnabled({ REWARDS_RENTER_CLUB_ENABLED: "true" })).toBe(true);
    for (const value of ["TRUE", "1", " true", "true ", "false", ""]) expect(isRenterClubEnabled({ REWARDS_RENTER_CLUB_ENABLED: value })).toBe(false);
  });

  it("requires the full stable AQ UUID reference and strict boolean rent authority", () => {
    expect(clubStatusSchema.parse({ rentVerified: false, membershipReference: `AQ-${id}` }).rentVerified).toBe(false);
    for (const membershipReference of ["AQ-1234", id, `aq-${id}`, `AQ-${id}-extra`, `AQ-${id.replaceAll("-", "")}`]) {
      expect(clubStatusSchema.safeParse({ rentVerified: true, membershipReference }).success).toBe(false);
    }
    expect(clubStatusSchema.safeParse({ rentVerified: "true", membershipReference: `AQ-${id}` }).success).toBe(false);
    expect(clubStatusSchema.safeParse({ rentVerified: true, membershipReference: `AQ-${id}`, accessGranted: true }).success).toBe(false);
  });

  it("keeps quote property spelling, 43 base64url characters and zero points exact", () => {
    const offer = { offerId: id, partnerId: id, partnerName: "Fixture", title: "Fixture", description: "", terms: "", validTo: "2026-10-31", eligible: true, pointsCost: 0, quoteToken: "a".repeat(43) };
    expect(clubOfferSchema.safeParse(offer).success).toBe(true);
    for (const patch of [{ pointsCost: 1 }, { quoteToken: "a".repeat(42) }, { quoteToken: `${"a".repeat(42)}=` }, { quote: offer.quoteToken }, { validTo: "tomorrow" }, { eligible: 1 }]) {
      expect(clubOfferSchema.safeParse({ ...offer, ...patch }).success).toBe(false);
    }
  });

  it("exports the same strict redemption parser for customers and partners", () => {
    expect(clubRedemptionSchema.safeParse(redemption).success).toBe(true);
    for (const patch of [{ pointsCost: 500 }, { status: "redeemed" }, { spendBand: "200" }, { memberId: id }, { liveUntil: redemption.activatedAt }, { activatedAt: "not-a-date" }]) {
      expect(clubRedemptionSchema.safeParse({ ...redemption, ...patch }).success).toBe(false);
    }
    expect(clubRedemptionSchema.safeParse({ ...redemption, spendBand: "under_10", status: "honoured" }).success).toBe(true);
  });

  it("never treats an expired, future or honoured record as a live activation", () => {
    const parsed = clubRedemptionSchema.parse(redemption);
    expect(clubConfirmationIsLive(parsed, Date.parse(parsed.activatedAt))).toBe(true);
    expect(clubConfirmationIsLive(parsed, Date.parse(parsed.liveUntil))).toBe(false);
    expect(clubConfirmationIsLive(parsed, Date.parse(parsed.activatedAt) - 1)).toBe(false);
    expect(clubConfirmationIsLive(parsed, NaN)).toBe(false);
    expect(clubConfirmationIsLive({ ...parsed, status: "honoured" }, Date.parse(parsed.activatedAt))).toBe(false);
  });

  it("rejects ownership, amounts, cost and non-UUID mutation inputs", () => {
    const input = { offerId: id, quoteToken: "a".repeat(43), idempotencyKey: id, staffReady: "yes" };
    expect(clubActivateInputSchema.safeParse(input).success).toBe(true);
    for (const patch of [{ offerId: "../admin" }, { pointsCost: 0 }, { memberId: id }, { staffReady: "no" }]) {
      expect(clubActivateInputSchema.safeParse({ ...input, ...patch }).success).toBe(false);
    }
    expect(clubSpendInputSchema.safeParse({ redemptionId: id, spendBand: "10_24" }).success).toBe(true);
    expect(clubSpendInputSchema.safeParse({ redemptionId: id, spendBand: "10_24", amountPence: 1500 }).success).toBe(false);
  });
});
