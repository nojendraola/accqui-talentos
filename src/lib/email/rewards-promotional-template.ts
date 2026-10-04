import "server-only";

import { createHash } from "node:crypto";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";
import { marketingEmail, marketingSurface, type MarketingEnvironment } from "@/lib/messaging/marketing-contract";
import { readMarketingUnsubscribeToken } from "@/lib/messaging/marketing-unsubscribe";
import { resolveMessagingStore } from "@/lib/messaging/selector";
import type { TemplateOverride } from "@/lib/messaging/contract";
import { escapeHtml, type RenderedEmail } from "./templates";

export const REWARDS_PROMOTIONAL_TEMPLATE_KEY = "rewards-promotion-v1";
export const REWARDS_PROMOTIONAL_FROM = "Accqui <hello@mail.accqui.com>";
export const REWARDS_PROMOTIONAL_REPLY_TO = "support@accqui.com";
export type RewardsCampaignDraft = Readonly<{ subject: string; heading: string; message: string }>;
export type RewardsCampaignPolicyCode = "campaign_disabled" | "campaign_configuration_unavailable"
  | "campaign_template_unreviewed" | "campaign_template_paused" | "campaign_template_unavailable"
  | "campaign_content_invalid" | "campaign_authority_unavailable";

export class RewardsCampaignPolicyError extends Error {
  constructor(readonly code: RewardsCampaignPolicyCode) {
    super("Rewards campaign delivery is not permitted.");
  }
}

/** These proposed gates have no runtime defaults or activation wiring. */
export function requireRewardsCampaignConfiguration(env: MarketingEnvironment, sending: boolean): void {
  if (marketingSurface(env) !== "rewards" || env.ACCQUI_BROWSER_IDENTITY_MODE !== "identity-platform") {
    throw new RewardsCampaignPolicyError("campaign_configuration_unavailable");
  }
  if (env.REWARDS_CAMPAIGN_PRODUCER_ENABLED !== "true" || env.REWARDS_MARKETING_ENABLED !== "true"
    || REWARDS_POLICIES_REQUIRE_REVIEW || (sending && env.REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED !== "true")) {
    throw new RewardsCampaignPolicyError("campaign_disabled");
  }
  try {
    if (resolveMessagingStore(env) !== "cloud-sql"
      || !/^[0-9a-f]{64}$/.test(env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256 ?? "")
      || env.REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED !== "true"
      || env.RESEND_FROM_EMAIL !== REWARDS_PROMOTIONAL_FROM) throw new Error();
  } catch { throw new RewardsCampaignPolicyError("campaign_configuration_unavailable"); }
}

export function campaignDraft(value: unknown): RewardsCampaignDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).sort().join(",") !== "heading,message,subject") {
    throw new RewardsCampaignPolicyError("campaign_content_invalid");
  }
  const draft = value as Record<string, unknown>;
  for (const [key, max] of [["subject", 160], ["heading", 160], ["message", 2000]] as const) {
    const text = draft[key];
    if (typeof text !== "string" || text !== text.trim() || !text || text.length > max || /[\x00-\x1f\x7f]/u.test(text)) {
      throw new RewardsCampaignPolicyError("campaign_content_invalid");
    }
  }
  return { subject: draft.subject as string, heading: draft.heading as string, message: draft.message as string };
}

/** All campaign copy is explicit draft input; this module selects no campaign. */
export function renderRewardsPromotion(draft: RewardsCampaignDraft, unsubscribeUrl: string, origin: string): RenderedEmail {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f7f5ef;color:#10111f;font-family:Arial,sans-serif;line-height:1.6"><main style="max-width:600px;margin:auto;padding:32px 20px"><img src="${origin}/logo-lockup-ink-on-white.png" width="224" alt="Accqui" style="display:block;max-width:100%;height:auto"><section style="margin-top:28px;padding:28px;background:#fff;border:1px solid #d7d8dd;border-radius:20px"><p style="color:#2d5bff;font-size:12px;letter-spacing:2px">REWARDS</p><h1 style="font-size:28px;line-height:1.2">${escapeHtml(draft.heading)}</h1><p>${escapeHtml(draft.message)}</p><p><a href="${origin}/app/discover" style="color:#2348cf">Explore Rewards</a></p></section><p style="font-size:14px">You chose promotional emails from Accqui. <a href="${escapeHtml(unsubscribeUrl)}" style="color:#2348cf;text-decoration:underline">Unsubscribe from promotional emails</a>.</p><p style="font-size:14px">Ticket, security and account messages are independent. <a href="mailto:support@accqui.com">Contact support</a>.</p><p style="font-size:12px">ACCQUI LTD · Company number 17247422 · <a href="${origin}/legal/company-information">Company information</a></p></main></body></html>`;
  return { subject: draft.subject, html, text: `${draft.heading}\n\n${draft.message}\n\nExplore Rewards: ${origin}/app/discover\n\nYou chose promotional emails from Accqui.\nUnsubscribe from promotional emails: ${unsubscribeUrl}\nTicket, security and account messages are independent.\nSupport: support@accqui.com\nACCQUI LTD · Company number 17247422 · ${origin}/legal/company-information` };
}

/** Pins actual subject/text/HTML bytes, sender, reply address and purpose.
 * Only the recipient capability is substituted after review. */
export function rewardsPromotionReviewDigest(draft: RewardsCampaignDraft, origin: string): string {
  return createHash("sha256").update(JSON.stringify({ version: 1, purpose: "promotional_email",
    from: REWARDS_PROMOTIONAL_FROM, replyTo: REWARDS_PROMOTIONAL_REPLY_TO,
    headers: rewardsPromotionHeaders(`${origin}/unsubscribe?token=SIGNED_UNSUBSCRIBE_TOKEN`),
    ...renderRewardsPromotion(campaignDraft(draft), "{{SIGNED_UNSUBSCRIBE_URL}}", origin),
  })).digest("hex");
}

export function rewardsPromotionHeaders(unsubscribeUrl: string): Record<string, string> {
  const url = new URL(unsubscribeUrl);
  url.pathname = "/api/unsubscribe";
  return { "List-Unsubscribe": `<${url.href}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

export async function reviewedRewardsPromotion(input: {
  vars: Record<string, unknown>; to: string; env: MarketingEnvironment;
  readOverride: () => Promise<TemplateOverride | null>; sending: boolean;
}): Promise<{ rendered: RenderedEmail; digest: string; reviewed: boolean }> {
  requireRewardsCampaignConfiguration(input.env, input.sending);
  let override: TemplateOverride | null;
  try { override = await input.readOverride(); }
  catch { throw new RewardsCampaignPolicyError("campaign_template_unavailable"); }
  requireRewardsCampaignConfiguration(input.env, input.sending);
  if (override !== null) {
    throw new RewardsCampaignPolicyError(override?.disabled === true ? "campaign_template_paused" : "campaign_template_unreviewed");
  }
  const draft = campaignDraft(input.vars.draft);
  const url = new URL(String(input.vars.unsubscribeUrl));
  const origin = input.env.REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN;
  if (!origin || url.origin !== origin || url.pathname !== "/unsubscribe" || url.hash || url.username || url.password
    || [...url.searchParams.keys()].join(",") !== "token"
    || readMarketingUnsubscribeToken(url.searchParams.get("token")!, input.env) !== marketingEmail(input.to)) {
    throw new RewardsCampaignPolicyError("campaign_content_invalid");
  }
  const digest = rewardsPromotionReviewDigest(draft, origin);
  const reviewed = input.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256 === digest;
  if (input.sending && (!reviewed || input.vars.templateDigest !== digest)) {
    throw new RewardsCampaignPolicyError("campaign_template_unreviewed");
  }
  return { rendered: renderRewardsPromotion(draft, url.href, origin), digest, reviewed };
}
