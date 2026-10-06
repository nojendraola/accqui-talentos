import { z } from "zod";

export const MEMBER_LOYALTY_PATH = "/app/loyalty";
export const PARTNER_LOYALTY_PATH = "/partners/portal/loyalty";
export function isMerchantLoyaltyEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  return env.REWARDS_MERCHANT_LOYALTY_ENABLED === "true";
}
const uuid = z.uuid().transform(value => value.toLowerCase());
const positive = (max: number) => z.number().int().min(1).max(max);
const utc = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/).refine(value => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
});
const terms = z.string().min(1).max(4000).refine(value => Boolean(value.trim()) && !/[\x00-\x1f]/.test(value));
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const membershipReference = z.string().regex(/^AQ-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
  .refine(value => z.uuid().safeParse(value.slice(3)).success);
export const merchantLoyaltySourcePolicy = Object.freeze({
  qualifyingActivity: "business_confirmed_club_benefit",
  rewardActivities: "exclude_loyalty_issued_benefits",
  refundOrRevocation: "block_unissued_rewards_and_further_stamps",
  closure: "deny_activity_and_issue_preserve_history",
  unknown: "deny",
} as const);
export const merchantProgramSchema = z.strictObject({
  programId: uuid, version: positive(2_147_483_647), partnerId: uuid,
  qualifyingOfferId: uuid, rewardOfferId: uuid, rewardOfferTermsDigest: digest,
  threshold: positive(1000), maxRewardsPerMember: positive(100), maxRewardsTotal: positive(1_000_000),
  rewardValiditySeconds: positive(31_536_000), startsAt: utc, endsAt: utc, terms, enabled: z.boolean(),
  sourcePolicy: z.strictObject({
    qualifyingActivity: z.literal(merchantLoyaltySourcePolicy.qualifyingActivity),
    rewardActivities: z.literal(merchantLoyaltySourcePolicy.rewardActivities),
    refundOrRevocation: z.literal(merchantLoyaltySourcePolicy.refundOrRevocation),
    closure: z.literal(merchantLoyaltySourcePolicy.closure), unknown: z.literal("deny"),
  }),
}).refine(p => p.startsAt < p.endsAt && p.threshold * p.maxRewardsPerMember <= 10_000
  && p.maxRewardsPerMember <= p.maxRewardsTotal && p.qualifyingOfferId !== p.rewardOfferId);
export type MerchantProgram = z.infer<typeof merchantProgramSchema>;
export const loyaltyEntitlementSchema = z.strictObject({
  id: uuid, cycle: positive(100), earnedAt: utc, expiresAt: utc,
  status: z.enum(["entitled", "issued"]), redemptionId: uuid.nullable(),
}).refine(e => e.earnedAt < e.expiresAt && (e.status === "issued") === (e.redemptionId !== null));
export const merchantLoyaltyProgressSchema = z.strictObject({
  programId: uuid, version: positive(2_147_483_647), partnerId: uuid,
  membershipReference,
  threshold: positive(1000), stamps: z.number().int().min(0).max(10_000), terms, endsAt: utc,
  entitlements: z.array(loyaltyEntitlementSchema).max(100),
}).refine(p => new Set(p.entitlements.map(e => e.id)).size === p.entitlements.length
  && new Set(p.entitlements.map(e => e.cycle)).size === p.entitlements.length
  && p.entitlements.every(e => e.cycle * p.threshold <= p.stamps && e.expiresAt <= p.endsAt));
export const memberLoyaltySchema = z.strictObject({
  rentVerified: z.boolean(), items: z.array(merchantLoyaltyProgressSchema).max(100),
}).refine(result => (result.rentVerified || result.items.length === 0)
  && new Set(result.items.map(p => `${p.programId}:${p.version}`)).size === result.items.length
  && new Set(result.items.map(p => p.membershipReference.toLowerCase())).size <= 1);
const review = z.strictObject({ id: uuid, reviewedAt: utc, validUntil: utc }).refine(r => r.reviewedAt < r.validUntil);
export const merchantPolicyViewSchema = z.strictObject({
  program: merchantProgramSchema, termsDigest: digest,
  merchantReview: review, superAdminReview: review.nullable(), published: z.boolean(),
});
export const partnerLoyaltySchema = z.strictObject({ items: z.array(merchantPolicyViewSchema).max(100) })
  .refine(r => new Set(r.items.map(p => `${p.program.programId}:${p.program.version}`)).size === r.items.length);
export const loyaltyOfferOptionsSchema = z.strictObject({ items: z.array(z.strictObject({
  offerId: uuid, title: z.string().min(1).max(200), status: z.enum(["draft", "active", "paused", "expired"]),
  loyaltyProtected: z.boolean(), termsDigest: digest, validTo: z.iso.date(),
})).max(100) }).refine(r => new Set(r.items.map(o => o.offerId)).size === r.items.length);
export type LoyaltyOfferOption = z.infer<typeof loyaltyOfferOptionsSchema>["items"][number];
const sourceDecisionState = z.enum(["valid", "refunded", "revoked"]);
export const loyaltySourceInputSchema = z.strictObject({ partnerId: uuid, sourceEventId: uuid, state: sourceDecisionState });
export const loyaltySourceReceiptSchema = z.strictObject({ sourceEventId: uuid, state: sourceDecisionState, revision: positive(2_147_483_647) });
export const loyaltySourcesSchema = z.strictObject({ items: z.array(z.strictObject({
  sourceEventId: uuid, redemptionId: uuid, membershipReference, offerId: uuid, honouredAt: utc,
  state: z.enum(["valid", "refunded", "revoked", "unknown"]), revision: z.number().int().min(0).max(2_147_483_647),
}).refine(item => (item.state === "unknown") === (item.revision === 0))).max(100) })
  .refine(result => new Set(result.items.map(item => item.sourceEventId)).size === result.items.length);
export type LoyaltySource = z.infer<typeof loyaltySourcesSchema>["items"][number];
export type LoyaltySourceInput = z.infer<typeof loyaltySourceInputSchema>;
export const loyaltyRedeemInputSchema = z.strictObject({ programId: uuid, version: positive(2_147_483_647), entitlementId: uuid });
export const loyaltySaveInputSchema = z.strictObject({ program: merchantProgramSchema, reviewValidUntil: utc });
export type MemberLoyalty = z.infer<typeof memberLoyaltySchema>;
export type LoyaltyProgress = z.infer<typeof merchantLoyaltyProgressSchema>;
export type LoyaltyEntitlement = z.infer<typeof loyaltyEntitlementSchema>;
export type MerchantPolicyView = z.infer<typeof merchantPolicyViewSchema>;
export type LoyaltyRedeemInput = z.infer<typeof loyaltyRedeemInputSchema>;
export type LoyaltySaveInput = z.infer<typeof loyaltySaveInputSchema>;
export type LoyaltyFailure = "disabled" | "invalid" | "origin" | "authentication" | "forbidden" | "rent_unverified" | "conflict" | "not_found" | "rate_limited" | "unavailable";
export type LoyaltyActionState = { status: "idle" } | { status: "failed"; message: string; retryable: boolean; verifyRent?: boolean };
export type LoyaltySaveState = { status: "idle" } | { status: "failed"; message: string } | { status: "saved"; message: string };

export function loyaltyFormFields(form: FormData): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null);
  for (const [name, value] of form) {
    if (name.startsWith("$ACTION_")) continue;
    if (Object.hasOwn(result, name)) return { duplicate: true };
    result[name] = value;
  }
  return result;
}
export function loyaltyFormInteger(value: unknown): number | undefined {
  return typeof value === "string" && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : undefined;
}
export function loyaltyWhen(value: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC";
}
