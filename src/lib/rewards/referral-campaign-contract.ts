import { z } from "zod";
import { referralRuleInput, referralUuid } from "@/app/admin/rewards/referral-rules/contract";
import { parseDraftUtcTimestamp } from "@/app/admin/rewards/referral-rules/scheduling-contract";

const MAX = 2147483647;
const version = z.number().int().min(1).max(MAX);
const timestamp = z.string().refine(value => value.endsWith(".000Z") || /\.\d{3}Z$/.test(value))
  .refine(value => parseDraftUtcTimestamp(value) !== null);
const reason = z.string().min(10).max(500).refine(value => value === value.trim() && !/[\x00-\x1f\x7f<>]/u.test(value));
const timing = { startsAt: timestamp, signupClosesAt: timestamp, completionClosesAt: timestamp };
const ordered = (value: { startsAt: string; signupClosesAt: string; completionClosesAt: string }) =>
  Date.parse(value.startsAt) < Date.parse(value.signupClosesAt) && Date.parse(value.signupClosesAt) < Date.parse(value.completionClosesAt);
const ruleKeys = ["enabled", "sourcePoints", "referredPoints", "monthlyAwardCap", "monthlyPointsCap", "fundingCeilingPoints", "campaignFundId"];
// Reuse the existing award rule codec. A schedule may only pin a complete,
// enabled immutable rule; it cannot supply new amounts or financial authority.
export const campaignRuleValues = z.unknown().transform((value, ctx) => {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== ruleKeys.length
    || Object.keys(value).some(key => !ruleKeys.includes(key))) {
    ctx.addIssue({ code: "custom", message: "Invalid campaign rule snapshot" }); return z.NEVER;
  }
  const parsed = referralRuleInput.safeParse({ ...value, reason: "Validate saved campaign rule snapshot" });
  if (!parsed.success || !parsed.data.enabled) {
    ctx.addIssue({ code: "custom", message: "Complete enabled rule required" }); return z.NEVER;
  }
  const { reason: _reason, ...rules } = parsed.data;
  void _reason;
  return rules;
});
export const referralCampaignTerms = z.object({ campaignId: referralUuid, campaignVersion: version, ruleVersion: version,
  ...timing, rules: campaignRuleValues }).strict().refine(ordered);
export const referralCampaign = z.object({ terms: referralCampaignTerms, enrollmentPaused: z.boolean(), createdAt: timestamp }).strict();
export const referralCampaignList = z.object({ campaigns: z.array(referralCampaign).max(100) }).strict().refine(value =>
  new Set(value.campaigns.map(item => `${item.terms.campaignId}:${item.terms.campaignVersion}`)).size === value.campaigns.length);
export const referralCampaignVersionInput = z.object({ campaignId: referralUuid, ruleVersion: version, ...timing, reason }).strict().refine(ordered);
export const referralCampaignPauseInput = z.object({ campaignId: referralUuid, campaignVersion: version, reason }).strict();
const points = z.number().int().min(0).max(MAX);
export const referralCampaignProgress = z.object({ enrollment: z.object({ campaignId: referralUuid, campaignVersion: version, ruleVersion: version,
  joinedAt: timestamp, ...timing, sourcePoints: points, referredPoints: points, rentVerified: z.boolean(), businessHonoured: z.boolean(),
  status: z.enum(["qualifying", "completion_grace", "qualified", "deadline_passed"]), awardPermitted: z.literal(false), mode: z.literal("progress_only"),
}).strict().refine(value => ordered(value) && Date.parse(value.joinedAt) >= Date.parse(value.startsAt)
  && Date.parse(value.joinedAt) < Date.parse(value.signupClosesAt) && value.sourcePoints + value.referredPoints > 0
  && value.sourcePoints + value.referredPoints <= MAX
  && (value.status === "qualified") === (value.rentVerified && value.businessHonoured)).nullable() }).strict();
export type ReferralCampaign = z.infer<typeof referralCampaign>;
export type ReferralCampaignProgress = z.infer<typeof referralCampaignProgress>;
export type ReferralCampaignVersionInput = z.infer<typeof referralCampaignVersionInput>;
export type ReferralCampaignPauseInput = z.infer<typeof referralCampaignPauseInput>;
export type ReferralCampaignMutationResult = { status: "saved"; campaign: ReferralCampaign; nextRequestId: string; pauseRequestId: string; message: string }
  | { status: "error"; locked: boolean; message: string };

export function campaignUtc(value: string): string {
  // Explicit UTC display; never reinterpret a shared campaign deadline in a
  // device-local timezone or compute grace from each member's signup.
  return `${value.slice(0, 10)} ${value.slice(11, 23)} UTC`;
}
