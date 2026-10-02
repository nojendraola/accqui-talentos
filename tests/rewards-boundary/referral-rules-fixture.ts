import { vi } from "vitest";
import { createReferralRulesTransport } from "@/lib/rewards/referral-rules-transport";
import type { ReferralRules, ReferralPreview } from "@/app/admin/rewards/referral-rules/contract";
export const requestId = "00000000-0000-4000-8000-000000000001";
export const pair = { sourceMemberId: "00000000-0000-4000-8000-000000000002", referredMemberId: "00000000-0000-4000-8000-000000000003" };
export const values = { enabled: false, sourcePoints: null, referredPoints: null, monthlyAwardCap: null, monthlyPointsCap: null, fundingCeilingPoints: null, campaignFundId: null };
export const ruleInput = { ...values, reason: "Await approved commercial decisions." };
export const rules: ReferralRules = { ...values, version: 1, effectiveAt: "2026-10-03T00:00:00.000Z", createdAt: "2026-10-03T00:00:00.000Z" };
export const preview: ReferralPreview = { mode: "preview_only", engineAvailable: false, awardPermitted: false, rules,
  qualification: { attributed: false, distinctIdentity: false, verifiedRent: false, businessHonoured: false, qualified: false },
  funding: { assessment: "unconfigured", availablePoints: null, remainingCeilingPoints: null }, capAssessment: "engine_unavailable", exactlyOnceAssessment: "engine_unavailable",
  blockingReasons: ["rules_disabled", "qualification_not_met", "executor_disabled", "approved_version_required", "funding_unavailable", "policy_gate_unavailable", "engine_unavailable"], evaluatedAt: rules.createdAt };
export const environment = { REWARDS_REFERRAL_RULES_ENABLED: "true", REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "true", REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true",
  ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform", ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  REWARDS_API_BASE_URL: "https://rewards-api-123.europe-west2.run.app", REWARDS_PRIVATE_API_AUDIENCE: "https://rewards-api-123.europe-west2.run.app",
  REWARDS_PRIVATE_API_ALLOWED_ORIGINS: "https://rewards-api-123.europe-west2.run.app" };
export const actor = { userId: "synthetic-operator", email: "synthetic@example.test", role: "super_admin" as const };
export function fixture() {
  const env: Record<string, string | undefined> = { ...environment };
  const dependencies = { environment: () => env, authorize: vi.fn(async () => actor), credential: vi.fn(async () => "synthetic-current-gcp-session"),
    actionOrigin: vi.fn(async () => {}), fetch: vi.fn<typeof fetch>(async (target, init) => Response.json(String(target).endsWith("/preview") ? preview : rules, { status: init?.method === "POST" && !String(target).endsWith("/preview") ? 201 : 200 })) };
  return { env, dependencies, transport: createReferralRulesTransport(dependencies) };
}
