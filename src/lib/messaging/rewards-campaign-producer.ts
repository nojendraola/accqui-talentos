import "server-only";

import { createHash } from "node:crypto";
import { enqueueBatch, type EnqueueBatchArgs } from "@/lib/email/outbox";
import { campaignDraft, reviewedRewardsPromotion, requireRewardsCampaignConfiguration, rewardsPromotionHeaders,
  REWARDS_PROMOTIONAL_TEMPLATE_KEY, RewardsCampaignPolicyError, type RewardsCampaignDraft,
  type RewardsCampaignPolicyCode } from "@/lib/email/rewards-promotional-template";
import { checkMarketingDispatch, type MarketingDispatchDecision } from "./marketing-dispatch";
import { marketingEmail, type MarketingEnvironment } from "./marketing-contract";
import { createMarketingUnsubscribeUrl } from "./marketing-unsubscribe";
import { messagingRepository } from "./selector";
import type { ClaimedOutboxRow } from "./contract";

/** Narrow read-only backend contract; not an implemented audience endpoint.
 * Resolve an EXISTING exact UUID + provider UID against the current verified
 * Identity Platform contact. Null for disabled/deleted/unverified/ambiguous or
 * mismatched subjects. No email lookup, account creation or member session. */
export type RewardsCampaignMemberRef = Readonly<{ memberId: string; uid: string }>;
export type RewardsCampaignRecipient = RewardsCampaignMemberRef & Readonly<{
  contractVersion: 1; email: string; emailVerified: true; disabled: false;
}>;
export type RewardsCampaignAuthority = Readonly<{
  surface: "rewards"; capability: "promotional_email"; kind: "operator" | "job"; subject: string;
}>;
type RefusalCode = RewardsCampaignPolicyCode | Extract<MarketingDispatchDecision, { allowed: false }>["code"]
  | "campaign_authority_unavailable" | "campaign_recipient_unavailable" | "campaign_preview_changed" | "campaign_enqueue_unavailable";
type Refusal = { status: "refused"; code: RefusalCode };
type Preview = {
  status: "preview"; recipient: RewardsCampaignRecipient; draft: RewardsCampaignDraft;
  rendered: Awaited<ReturnType<typeof reviewedRewardsPromotion>>["rendered"];
  headers: Record<string, string>; templateDigest: string; reviewed: boolean; previewDigest: string;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Main must inject trusted server callbacks. Neither input nor a queued grant
 * authenticates an operator, job, member or audience. Defaults refuse. */
export function createRewardsCampaignProducer(dependencies: {
  environment?: () => MarketingEnvironment;
  authorize?: () => Promise<RewardsCampaignAuthority | null>;
  resolveRecipient?: (ref: RewardsCampaignMemberRef) => Promise<RewardsCampaignRecipient | null>;
  checkDispatch?: typeof checkMarketingDispatch;
  readOverride?: () => ReturnType<ReturnType<typeof messagingRepository>["getTemplateOverride"]>;
  enqueue?: (args: EnqueueBatchArgs) => ReturnType<typeof enqueueBatch>;
} = {}) {
  async function prepare(input: { recipient: RewardsCampaignMemberRef; draft: RewardsCampaignDraft }, sending: boolean) {
    const env = { ...(dependencies.environment ?? (() => process.env))() };
    requireRewardsCampaignConfiguration(env, sending);
    const authority = await dependencies.authorize?.();
    if (!authority || authority.surface !== "rewards" || authority.capability !== "promotional_email"
      || !["operator", "job"].includes(authority.kind) || typeof authority.subject !== "string" || !authority.subject.trim()) {
      throw new RewardsCampaignPolicyError("campaign_authority_unavailable");
    }
    const ref = input.recipient;
    if (!ref || Object.keys(ref).sort().join(",") !== "memberId,uid" || !UUID.test(ref.memberId)
      || typeof ref.uid !== "string" || !ref.uid || ref.uid !== ref.uid.trim() || ref.uid.length > 128) {
      return { refusal: { status: "refused", code: "campaign_recipient_unavailable" } as Refusal };
    }
    // Snapshot explicitly; callbacks never receive a browser DTO by reference.
    const source = await dependencies.resolveRecipient?.({ memberId: ref.memberId, uid: ref.uid });
    const recipient = source ? { ...source } : null;
    if (!recipient || recipient.contractVersion !== 1 || recipient.memberId !== ref.memberId || recipient.uid !== ref.uid
      || recipient.emailVerified !== true || recipient.disabled !== false) {
      return { refusal: { status: "refused", code: "campaign_recipient_unavailable" } as Refusal };
    }
    const to = marketingEmail(recipient.email);
    const draft = campaignDraft(input.draft);
    const unsubscribeUrl = createMarketingUnsubscribeUrl(to, env);
    const vars = { draft, unsubscribeUrl, templateDigest: env.REWARDS_CAMPAIGN_TEMPLATE_SHA256 };
    const template = await reviewedRewardsPromotion({ vars, to, env, sending,
      readOverride: dependencies.readOverride ?? (() => messagingRepository(env).getTemplateOverride(REWARDS_PROMOTIONAL_TEMPLATE_KEY)),
    });
    const row: ClaimedOutboxRow = { id: "campaign-preview", templateKey: REWARDS_PROMOTIONAL_TEMPLATE_KEY, toEmail: to,
      vars, entityType: "rewards_member", entityId: recipient.memberId, attempts: 0 };
    // Main owns central classification. The new key stays unreviewed there
    // until integration; never alias a legacy campaign key to bypass it.
    const decision = await (dependencies.checkDispatch ?? checkMarketingDispatch)(row);
    if (!decision.allowed) return { refusal: { status: "refused", code: decision.code } as Refusal };
    const resolved = { contractVersion: 1 as const, memberId: recipient.memberId, uid: recipient.uid,
      email: to, emailVerified: true as const, disabled: false as const };
    const previewDigest = createHash("sha256").update(JSON.stringify({ recipient: resolved,
      templateDigest: template.digest, documentSet: env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256 })).digest("hex");
    // Recheck configuration after all awaited reads and before any write.
    const currentEnv = (dependencies.environment ?? (() => process.env))();
    requireRewardsCampaignConfiguration(currentEnv, sending);
    if (currentEnv.REWARDS_CAMPAIGN_TEMPLATE_SHA256 !== env.REWARDS_CAMPAIGN_TEMPLATE_SHA256
      || currentEnv.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256 !== env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256
      || currentEnv.REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN !== env.REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN) {
      return { refusal: { status: "refused", code: "campaign_preview_changed" } as Refusal };
    }
    return { preview: { status: "preview", recipient: resolved, draft, rendered: template.rendered,
      headers: rewardsPromotionHeaders(unsubscribeUrl), templateDigest: template.digest,
      reviewed: template.reviewed, previewDigest } as Preview, row, authority };
  }
  function failure(error: unknown): Refusal {
    return { status: "refused", code: error instanceof RewardsCampaignPolicyError ? error.code : "campaign_recipient_unavailable" };
  }
  return {
    async preview(input: { recipient: RewardsCampaignMemberRef; draft: RewardsCampaignDraft }): Promise<Preview | Refusal> {
      try { const result = await prepare(input, false); return result.refusal ?? result.preview!; }
      catch (error) { return failure(error); }
    },
    async explicitSend(input: { recipient: RewardsCampaignMemberRef; draft: RewardsCampaignDraft;
      previewDigest: string; confirm: true }): Promise<{ status: "queued"; batchId: string; count: number } | Refusal> {
      try {
        if (input.confirm !== true) return { status: "refused", code: "campaign_disabled" };
        const result = await prepare(input, true);
        if (result.refusal) return result.refusal;
        if (input.previewDigest !== result.preview!.previewDigest) return { status: "refused", code: "campaign_preview_changed" };
        const row = result.row!;
        try {
          const queued = await (dependencies.enqueue ?? enqueueBatch)({ templateKey: row.templateKey,
            recipients: [{ to: row.toEmail, vars: row.vars as Record<string, unknown>, entityType: "rewards_member", entityId: row.entityId! }],
            createdBy: result.authority!.kind === "operator" ? result.authority!.subject : null,
          });
          return { status: "queued", ...queued }; // Provider acceptance/delivery is not claimed.
        } catch { return { status: "refused", code: "campaign_enqueue_unavailable" }; }
      } catch (error) { return failure(error); }
    },
  };
}
