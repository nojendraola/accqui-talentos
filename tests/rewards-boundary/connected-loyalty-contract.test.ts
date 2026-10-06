import { describe, expect, it } from "vitest";
import { loyaltyEntitlementSchema, memberLoyaltySchema, merchantProgramSchema, partnerLoyaltySchema, loyaltySourcesSchema, loyaltySourceReceiptSchema } from "@/lib/rewards/merchant-loyalty-contract";
import { member, program, policy, foreignId, redemption, source } from "./connected-loyalty-fixture";

describe("agreed loyalty strict DTO contract", () => {
  it("accepts only explicit existing progress, frozen versions and issued receipts", () => {
    expect(memberLoyaltySchema.parse(member)).toEqual(member);
    expect(partnerLoyaltySchema.parse({ items: [policy] })).toEqual({ items: [policy] });
    expect(loyaltyEntitlementSchema.parse(redemption())).toEqual(redemption());
  });
  it("requires durable merchant reviews, valid member references and bounded source revisions", () => {
    expect(partnerLoyaltySchema.safeParse({ items: [{ ...policy, merchantReview: null }] }).success).toBe(false);
    expect(memberLoyaltySchema.safeParse({ ...member, items: [{ ...member.items[0], membershipReference: "AQ-00000000-0000-0000-0000-000000000001" }] }).success).toBe(false);
    expect(loyaltySourcesSchema.parse({ items: [source] })).toEqual({ items: [source] });
    expect(loyaltySourcesSchema.safeParse({ items: [{ ...source, state: "valid" }] }).success).toBe(false);
    expect(loyaltySourcesSchema.safeParse({ items: [{ ...source, revision: 1 }] }).success).toBe(false);
    expect(loyaltySourcesSchema.safeParse({ items: [source, source] }).success).toBe(false);
    expect(loyaltySourcesSchema.safeParse({ items: [{ ...source, memberEmail: "fake@example.test" }] }).success).toBe(false);
    expect(loyaltySourceReceiptSchema.safeParse({ sourceEventId: source.sourceEventId, state: "valid", revision: 0 }).success).toBe(false);
  });
  it.each([
    { ...member, rentVerified: "true" }, { ...member, rentVerified: false }, { ...member, memberId: foreignId }, { items: [] },
    { ...member, items: [...member.items, ...member.items] },
    { ...member, items: [{ ...member.items[0], stamps: "3" }] },
    { ...member, items: [{ ...member.items[0], stamps: 1 }] },
    { ...member, items: [{ ...member.items[0], threshold: 0 }] },
    { ...member, items: [{ ...member.items[0], entitlements: [{ ...member.items[0].entitlements[0], redemptionId: foreignId }] }] },
    { ...member, items: [{ ...member.items[0], entitlements: [{ ...member.items[0].entitlements[0], status: "confirmed" }] }] },
  ])("refuses missing, invented, inconsistent or coerced member fields: %j", value => {
    expect(memberLoyaltySchema.safeParse(value).success).toBe(false);
  });
  it.each([
    { ...program, threshold: 0 }, { ...program, version: 0 }, { ...program, enabled: "true" }, { ...program, approved: true },
    { ...program, rewardOfferId: program.qualifyingOfferId }, { ...program, maxRewardsPerMember: 9 },
    { ...program, startsAt: "2026-02-31T11:00:00.000Z" }, { ...program, endsAt: program.startsAt },
    { ...program, sourcePolicy: { ...program.sourcePolicy, qualifyingActivity: "declared_spend" } },
    { ...program, sourcePolicy: { ...program.sourcePolicy, unknown: "allow" } }, { ...program, terms: "Terms\nwith controls" },
  ])("requires all explicit reviewed program inputs: %j", value => {
    expect(merchantProgramSchema.safeParse(value).success).toBe(false);
  });
});
