import { z } from "zod";

// Boundary codec for API referral-award-policy/repository, agent 1a70440.
// Bounds are storage limits, never recommended commercial amounts.
const MAX = 2147483647;
const BIG_MAX = BigInt("9223372036854775807");
export const referralUuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i).transform(value => value.toLowerCase());
const integer = (minimum: number) => z.number().int().min(minimum).max(MAX).nullable();
const decimal = z.string().regex(/^[1-9]\d{0,18}$/).refine(value => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= BIG_MAX).nullable();
const observedPoints = z.string().regex(/^(?:0|[1-9]\d{0,18})$/).refine(value => /^(?:0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= BIG_MAX).nullable();
const fields = {
  enabled: z.boolean(), sourcePoints: integer(0), referredPoints: integer(0), monthlyAwardCap: integer(1), monthlyPointsCap: integer(1),
  fundingCeilingPoints: decimal, campaignFundId: referralUuid.nullable(),
};
function consistent(value: z.infer<z.ZodObject<typeof fields>>) {
  const pair = (value.sourcePoints ?? 0) + (value.referredPoints ?? 0);
  if (value.fundingCeilingPoints !== null && !/^[1-9]\d{0,18}$/.test(value.fundingCeilingPoints)) return false;
  return pair <= MAX && (value.monthlyPointsCap === null || Math.max(value.sourcePoints ?? 0, value.referredPoints ?? 0) <= value.monthlyPointsCap)
    && (value.fundingCeilingPoints === null || BigInt(pair) <= BigInt(value.fundingCeilingPoints))
    && (!value.enabled || (pair > 0 && Object.entries(value).filter(([key]) => key in fields && key !== "enabled").every(([, item]) => item !== null)));
}
export const referralRuleInput = z.object({ ...fields, reason: z.string().min(10).max(500)
  .refine(value => value === value.trim() && !/[\x00-\x1f\x7f<>]/u.test(value)) }).strict().refine(consistent);
export const referralRules = z.object({ ...fields, version: z.number().int().min(1).max(MAX), effectiveAt: z.iso.datetime(), createdAt: z.iso.datetime() }).strict().refine(consistent);
export const referralPair = z.object({ sourceMemberId: referralUuid, referredMemberId: referralUuid }).strict()
  .refine(value => value.sourceMemberId !== value.referredMemberId);
export const BLOCKING_LABELS = {
  rules_disabled: "Saved rule is disabled", qualification_not_met: "Qualification is not met", executor_disabled: "Executor is disabled",
  approved_version_required: "Approved version is required", approved_version_mismatch: "Approved version does not match",
  funding_unavailable: "Funding is unavailable", engine_unavailable: "Award engine is unavailable", policy_gate_unavailable: "Finance policy gate is unavailable",
} as const;
export const referralPreview = z.object({
  mode: z.literal("preview_only"), engineAvailable: z.literal(false), awardPermitted: z.literal(false), rules: referralRules,
  qualification: z.object({ attributed: z.boolean(), distinctIdentity: z.boolean(), verifiedRent: z.boolean(), businessHonoured: z.boolean(), qualified: z.boolean() }).strict(),
  funding: z.object({ assessment: z.enum(["unconfigured", "unavailable", "observed_capacity"]), availablePoints: observedPoints, remainingCeilingPoints: observedPoints }).strict(),
  capAssessment: z.literal("engine_unavailable"), exactlyOnceAssessment: z.literal("engine_unavailable"),
  blockingReasons: z.array(z.enum(Object.keys(BLOCKING_LABELS) as [keyof typeof BLOCKING_LABELS, ...(keyof typeof BLOCKING_LABELS)[]])).min(2).max(8),
  evaluatedAt: z.iso.datetime(),
}).strict().refine(value => {
  const q = value.qualification, f = value.funding;
  const pair = (value.rules.sourcePoints ?? 0) + (value.rules.referredPoints ?? 0);
  return q.qualified === (q.attributed && q.distinctIdentity && q.verifiedRent && q.businessHonoured)
    && (q.attributed || (!q.verifiedRent && !q.businessHonoured))
    && new Set(value.blockingReasons).size === value.blockingReasons.length
    && value.blockingReasons.includes("engine_unavailable") && value.blockingReasons.includes("policy_gate_unavailable")
    && (f.assessment !== "unconfigured" || (f.availablePoints === null && f.remainingCeilingPoints === null))
    && (f.assessment !== "observed_capacity" || (pair > 0 && f.availablePoints !== null && f.remainingCeilingPoints !== null
      && /^(?:0|[1-9]\d{0,18})$/.test(f.remainingCeilingPoints) && /^(?:0|[1-9]\d{0,18})$/.test(f.availablePoints)
      && BigInt(f.remainingCeilingPoints) >= BigInt(pair) && BigInt(f.availablePoints) >= BigInt(f.remainingCeilingPoints)));
});
export type ReferralRules = z.infer<typeof referralRules>;
export type ReferralRuleInput = z.infer<typeof referralRuleInput>;
export type ReferralPair = z.infer<typeof referralPair>;
export type ReferralPreview = z.infer<typeof referralPreview>;
export type RuleDraft = { enabled: boolean; sourcePoints: string; referredPoints: string; monthlyAwardCap: string; monthlyPointsCap: string;
  fundingCeilingPoints: string; campaignFundId: string; reason: string };
export const RULE_FIELD_LABELS = { sourcePoints: "Source member points", referredPoints: "Referred member points", monthlyAwardCap: "Monthly awards cap per recipient",
  monthlyPointsCap: "Monthly points cap per recipient", fundingCeilingPoints: "Funding ceiling (points)", campaignFundId: "Existing campaign fund UUID" } as const;
export function draftFromRules(rules: ReferralRules): RuleDraft {
  return { enabled: rules.enabled, sourcePoints: rules.sourcePoints === null ? "" : String(rules.sourcePoints), referredPoints: rules.referredPoints === null ? "" : String(rules.referredPoints),
    monthlyAwardCap: rules.monthlyAwardCap === null ? "" : String(rules.monthlyAwardCap), monthlyPointsCap: rules.monthlyPointsCap === null ? "" : String(rules.monthlyPointsCap),
    fundingCeilingPoints: rules.fundingCeilingPoints ?? "", campaignFundId: rules.campaignFundId ?? "", reason: "" };
}
export function inputFromDraft(draft: RuleDraft): ReferralRuleInput {
  const number = (value: string) => { if (value === "") return null; if (!/^(?:0|[1-9]\d{0,9})$/.test(value)) throw new Error(); return Number(value); };
  return referralRuleInput.parse({ enabled: draft.enabled, sourcePoints: number(draft.sourcePoints), referredPoints: number(draft.referredPoints),
    monthlyAwardCap: number(draft.monthlyAwardCap), monthlyPointsCap: number(draft.monthlyPointsCap), fundingCeilingPoints: draft.fundingCeilingPoints === "" ? null : draft.fundingCeilingPoints,
    campaignFundId: draft.campaignFundId === "" ? null : draft.campaignFundId, reason: draft.reason });
}
export type RuleVersionResult = { status: "saved"; message: string; rules: ReferralRules; nextRequestId: string }
  | { status: "error"; message: string; locked: boolean };
export type RulePreviewResult = { status: "preview"; message: string; preview: ReferralPreview } | { status: "error"; message: string };
export type EditorState = { rules: ReferralRules; draft: RuleDraft; pair: ReferralPair; revision: number; requestId: string; locked: boolean;
  feedback?: { message: string; error: boolean }; preview?: ReferralPreview };
export type EditorEvent = { type: "rule"; key: keyof RuleDraft; value: string | boolean } | { type: "pair"; key: keyof ReferralPair; value: string }
  | { type: "begin" } | { type: "version"; revision: number; result: RuleVersionResult }
  | { type: "preview"; revision: number; result: RulePreviewResult } | { type: "invalid" };
export function referralEditorReducer(state: EditorState, event: EditorEvent): EditorState {
  switch (event.type) {
    case "rule": return state.locked ? state : { ...state, draft: { ...state.draft, [event.key]: event.value }, revision: state.revision + 1, preview: undefined, feedback: undefined };
    case "pair": return state.locked ? state : { ...state, pair: { ...state.pair, [event.key]: event.value }, revision: state.revision + 1, preview: undefined, feedback: undefined };
    case "begin": return { ...state, preview: undefined, feedback: undefined };
    case "invalid": return { ...state, preview: undefined, feedback: { error: true, message: "Use exact UUIDs, canonical whole numbers or blank values, and a plain-text reason of 10–500 characters." } };
    case "version": {
      if (event.revision !== state.revision) return state;
      const result = event.result;
      return result.status === "saved" ? { ...state, rules: result.rules, draft: draftFromRules(result.rules), requestId: result.nextRequestId,
        locked: false, preview: undefined, revision: state.revision + 1, feedback: { error: false, message: result.message } }
        : { ...state, locked: result.locked || state.locked, preview: undefined, feedback: { error: true, message: result.message } };
    }
    case "preview": return event.revision !== state.revision ? state : { ...state, preview: event.result.status === "preview" ? event.result.preview : undefined,
      feedback: { error: event.result.status === "error", message: event.result.message } };
  }
}
