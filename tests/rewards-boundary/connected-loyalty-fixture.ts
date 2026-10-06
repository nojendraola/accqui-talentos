import type { MerchantProgram, MemberLoyalty, MerchantPolicyView, LoyaltySource } from "@/lib/rewards/merchant-loyalty-contract";
export const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
export const foreignId = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
export const programId = "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78";
export const entitlementId = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
export const redemptionId = "dbf48211-e8ef-4b91-8b48-f81e367c90da";
export const program: MerchantProgram = {
  programId, partnerId, version: 1, qualifyingOfferId: foreignId, rewardOfferId: redemptionId,
  rewardOfferTermsDigest: "a".repeat(64), threshold: 2, maxRewardsPerMember: 3, maxRewardsTotal: 8,
  rewardValiditySeconds: 1200, startsAt: "2026-10-06T10:00:00.000Z", endsAt: "2026-10-07T10:00:00.000Z",
  terms: "Synthetic benefit terms. Never a live commercial offer.", enabled: true,
  sourcePolicy: { qualifyingActivity: "business_confirmed_club_benefit", rewardActivities: "exclude_loyalty_issued_benefits",
    refundOrRevocation: "block_unissued_rewards_and_further_stamps", closure: "deny_activity_and_issue_preserve_history", unknown: "deny" },
};
export const member: MemberLoyalty = { rentVerified: true, items: [{ programId, partnerId, version: 1,
  membershipReference: `AQ-${foreignId}`, threshold: 2, stamps: 3, terms: program.terms, endsAt: program.endsAt,
  entitlements: [{ id: entitlementId, cycle: 1, earnedAt: "2026-10-06T11:00:00.000Z", expiresAt: "2026-10-06T11:20:00.000Z", status: "entitled", redemptionId: null }],
}] };
export const policy: MerchantPolicyView = { program, termsDigest: "b".repeat(64), published: false,
  merchantReview: { id: entitlementId, reviewedAt: "2026-10-06T10:00:00.000Z", validUntil: program.endsAt }, superAdminReview: null };
export const input = { programId, version: 1, entitlementId };
export const saveInput = { program, reviewValidUntil: program.endsAt };
export const offerOptions = [
  { offerId: program.qualifyingOfferId, title: "Synthetic qualifying benefit", status: "active" as const, loyaltyProtected: false, termsDigest: "c".repeat(64), validTo: "2026-10-07" },
  { offerId: program.rewardOfferId, title: "Synthetic reward benefit", status: "draft" as const, loyaltyProtected: false, termsDigest: program.rewardOfferTermsDigest, validTo: "2026-10-07" },
];
export const source: LoyaltySource = { sourceEventId: entitlementId, redemptionId, membershipReference: `AQ-${foreignId}`,
  offerId: program.qualifyingOfferId, honouredAt: "2026-10-06T11:00:00.000Z", state: "unknown", revision: 0 };
export const sourceInput = { partnerId, sourceEventId: source.sourceEventId, state: "valid" as const };
export function redemption() { return { ...member.items[0].entitlements[0], status: "issued" as const, redemptionId }; }
export function form(input: Record<string, unknown>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(input)) form.set(name, String(value));
  return form;
}
