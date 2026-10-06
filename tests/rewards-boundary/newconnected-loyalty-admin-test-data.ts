// Synthetic DTOs for offline boundary tests only. Never imported by runtime UI.
import { vi } from "vitest";
import { adminLoyaltyProgramDigest, createAdminLoyaltyTransport, type AdminLoyaltyPolicy, type AdminLoyaltyProgram } from "@/lib/rewards/admin-loyalty";
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const now = Date.parse("2026-10-06T12:00:00.000Z");
export const environment: Record<string, string> = {
  REWARDS_MERCHANT_LOYALTY_ENABLED: "true", REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "true",
  REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
  ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  REWARDS_API_BASE_URL: "https://rewards-api-synthetic.a.run.app",
  REWARDS_PRIVATE_API_AUDIENCE: "https://rewards-api-synthetic.a.run.app",
  REWARDS_PRIVATE_API_ALLOWED_ORIGINS: "https://rewards-api-synthetic.a.run.app",
};
export const actor = { userId: "synthetic-admin", email: "", role: "super_admin" as const };
export const identity = { ok: true as const, identity: { userId: actor.userId, mode: "identity-platform" as const, assurance: "identity-platform" as const } };
export const program: AdminLoyaltyProgram = {
  programId: id(1), partnerId: id(2), version: 1, qualifyingOfferId: id(3), rewardOfferId: id(4), rewardOfferTermsDigest: "a".repeat(64),
  threshold: 3, maxRewardsPerMember: 2, maxRewardsTotal: 20, rewardValiditySeconds: 600,
  startsAt: "2026-10-01T00:00:00.000Z", endsAt: "2026-11-01T00:00:00.000Z", terms: "Synthetic test terms only.", enabled: true,
  sourcePolicy: { qualifyingActivity: "business_confirmed_club_benefit", rewardActivities: "exclude_loyalty_issued_benefits",
    refundOrRevocation: "block_unissued_rewards_and_further_stamps", closure: "deny_activity_and_issue_preserve_history", unknown: "deny" },
};
export const item: AdminLoyaltyPolicy = {
  program, termsDigest: adminLoyaltyProgramDigest(program), published: false,
  merchantReview: { id: id(5), reviewedAt: "2026-10-01T00:00:00.000Z", validUntil: "2026-11-01T00:00:00.000Z" },
  superAdminReview: { id: id(6), reviewedAt: "2026-10-02T00:00:00.000Z", validUntil: "2026-11-01T00:00:00.000Z" },
};
export function fixture() {
  const env = { ...environment };
  const dependencies = {
    environment: () => env, identity: vi.fn(async () => identity), authorize: vi.fn(async () => actor),
    credential: vi.fn(async () => "synthetic-browser-session"), actionOrigin: vi.fn(async () => {}),
    fetch: vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [item] })), now: () => now,
  };
  return { env, dependencies, transport: createAdminLoyaltyTransport(dependencies) };
}
