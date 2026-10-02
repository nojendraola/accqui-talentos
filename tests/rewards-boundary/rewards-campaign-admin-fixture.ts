import { vi } from "vitest";
import { createRewardsCampaignAdmin } from "@/lib/messaging/rewards-campaign-admin";
import { createRewardsCampaignProducer, type RewardsCampaignRecipient } from "@/lib/messaging/rewards-campaign-producer";
import { rewardsPromotionReviewDigest, REWARDS_PROMOTIONAL_FROM } from "@/lib/email/rewards-promotional-template";
import type { EnqueueBatchArgs } from "@/lib/email/outbox";
import type { MarketingEnvironment } from "@/lib/messaging/marketing-contract";
import type { TemplateOverride } from "@/lib/messaging/contract";

export const ref = { memberId: "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d", uid: "synthetic-exact-uid" };
export const draft = { subject: "Synthetic Rewards update", heading: "Synthetic heading", message: "Offline draft for review." };
export const input = { ...ref, ...draft };
export const batchId = "3f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
export const actor = { userId: "synthetic-operator", email: "operator@example.test", role: "super_admin" as const };
export const contact: RewardsCampaignRecipient = { ...ref, contractVersion: 1, email: "synthetic@example.test", emailVerified: true, disabled: false };

export function adminEnvironment(): Record<string, string | undefined> {
  const origin = "https://rewards.example.test";
  const api = "https://rewards-api-123.europe-west2.run.app";
  return {
    ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
    REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "true", REWARDS_MARKETING_ENABLED: "true", REWARDS_CAMPAIGN_PRODUCER_ENABLED: "true",
    REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true", REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED: "true", RESEND_FROM_EMAIL: REWARDS_PROMOTIONAL_FROM,
    REWARDS_MARKETING_PERMISSION_ENABLED: "true", REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true", REWARDS_API_BASE_URL: api,
    REWARDS_PRIVATE_API_AUDIENCE: api, REWARDS_MARKETING_PERMISSION_OIDC_AUDIENCE: api, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: api,
    REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: "d".repeat(64), REWARDS_CAMPAIGN_TEMPLATE_SHA256: rewardsPromotionReviewDigest(draft, origin),
    REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: origin, REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 31).toString("base64url"),
    ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql", ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true", ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production", ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform", ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
    ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-staging",
    ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  };
}
export function form(changes: Record<string, unknown> = {}, enqueue = false) {
  const value = new FormData();
  for (const [name, text] of Object.entries({ ...input, ...(enqueue ? { confirmQueue: "on" } : {}), ...changes })) {
    if (text !== undefined) value.append(name, String(text));
  }
  return value;
}
export function adminFixture() {
  const env = adminEnvironment();
  const authorize = vi.fn(async () => actor);
  const contactReader = vi.fn(async () => ({ ...contact }));
  const checkDispatch = vi.fn(async () => ({ allowed: true as const }));
  const readOverride = vi.fn(async (): Promise<TemplateOverride | null> => null);
  const enqueue = vi.fn<(args: EnqueueBatchArgs) => Promise<{ batchId: string; count: number }>>().mockResolvedValue({ batchId, count: 1 });
  const admin = createRewardsCampaignAdmin({ environment: () => env as MarketingEnvironment, authorize, contactReader, enqueue,
    producerFactory: deps => createRewardsCampaignProducer({ ...deps, checkDispatch, readOverride }) });
  return { env, authorize, contactReader, checkDispatch, readOverride, enqueue, admin };
}
export async function adminPreview(f: ReturnType<typeof adminFixture>) {
  const value = await f.admin.preview(form());
  if (value.status !== "preview") throw new Error("Expected offline admin preview");
  return value;
}
