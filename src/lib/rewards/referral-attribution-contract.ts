import { z } from "zod";

// Codes are opaque, case-sensitive, URL-safe values minted by the API from
// 256 random bits. The locked transport format is ref_ plus 43 characters.
// Validation is not an entropy guarantee; generation belongs to the backend.
export const REFERRAL_CODE_LENGTH = 47;
// HTML patterns use the Unicode 'v' flag, which requires an escaped literal '-'.
export const REFERRAL_CODE_HTML_PATTERN = "ref_[A-Za-z0-9_\\-]{43}";
export const referralCodeSchema = z.string().length(REFERRAL_CODE_LENGTH).regex(/^ref_[A-Za-z0-9_-]{43}$/);
const countSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const referralSummarySchema = z.object({
  code: referralCodeSchema,
  invitedCount: countSchema,
  verifiedCount: countSchema,
  honouredCount: countSchema,
}).strict();
export const referralClaimBodySchema = z.object({ code: referralCodeSchema }).strict();
export const referralClaimInputSchema = referralClaimBodySchema.extend({ idempotencyKey: z.uuid() }).strict();
export const referralClaimResultSchema = z.object({
  status: z.enum(["attributed", "already_attributed"]),
}).strict();

export type ReferralSummary = z.infer<typeof referralSummarySchema>;
export type ReferralClaimInput = z.infer<typeof referralClaimInputSchema>;
export type ReferralClaimResult = z.infer<typeof referralClaimResultSchema>;
export type ReferralClaimState = {
  status: "idle" | "failed" | ReferralClaimResult["status"];
  message: string;
  signInHref?: string;
};

export const REFERRAL_REWARDS_NOTICE = "Referral rewards not active—amounts not set";

export function isReferralAttributionEnabled(value: string | undefined): boolean {
  return value === "true";
}

export function referralAttributionPath(rawCode?: unknown): string {
  const code = referralCodeSchema.safeParse(rawCode);
  return code.success ? `/app/referrals?ref=${encodeURIComponent(code.data)}` : "/app/referrals";
}

export function referralAttributionShareHref(rawCode?: unknown): string {
  // Enter auth before the /app layout, whose signed-out redirect uses /app.
  // No reauth here: an already signed-in recipient should go straight to next.
  return `/auth/signin?next=${encodeURIComponent(referralAttributionPath(rawCode))}`;
}

export function referralAttributionSignInHref(rawCode?: unknown): string {
  // Re-authentication avoids a loop if the browser resolver accepts a session
  // which the GCP Rewards authority has rejected. Only the validated code goes
  // through sign-in/sign-up; arbitrary query strings and destinations do not.
  return `/auth/signin?reauth=1&next=${encodeURIComponent(referralAttributionPath(rawCode))}`;
}

export function parseReferralClaimForm(formData: unknown): ReferralClaimInput | null {
  if (!(formData instanceof FormData)) return null;
  const fields: Record<string, FormDataEntryValue> = {};
  for (const [key, value] of formData) {
    // React includes these framework fields in progressively enhanced forms.
    if (key.startsWith("$ACTION_")) continue;
    if ((key !== "code" && key !== "idempotencyKey") || Object.hasOwn(fields, key)) return null;
    fields[key] = value;
  }
  const input = referralClaimInputSchema.safeParse(fields);
  return input.success ? input.data : null;
}
