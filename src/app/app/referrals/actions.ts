"use server";

import { revalidatePath } from "next/cache";
import {
  isReferralAttributionEnabled,
  parseReferralClaimForm,
  referralAttributionSignInHref,
  type ReferralClaimState,
} from "@/lib/rewards/referral-attribution-contract";
import { claimReferralAttribution, ReferralAttributionError } from "@/lib/rewards/referral-attribution";

// This is the sole write path. Visiting, rendering or sharing a link never
// submits a claim. Caller identity comes only from the verified GCP session.
export async function claimReferral(_previous: ReferralClaimState, formData: FormData): Promise<ReferralClaimState> {
  if (!isReferralAttributionEnabled(process.env.REWARDS_REFERRAL_ATTRIBUTION_ENABLED)) {
    return { status: "failed", message: "Referral attribution is not open yet." };
  }
  const input = parseReferralClaimForm(formData);
  if (!input) return { status: "failed", message: "Enter a valid referral code and try again." };
  try {
    const result = await claimReferralAttribution(input);
    // Read the enrollment committed atomically with first attribution in this
    // same action response. A cache failure must not undo an accepted receipt.
    try { revalidatePath("/app/referrals"); } catch { /* Explicit reload can recover the view. */ }
    return {
      status: result.status,
      message: result.status === "attributed"
        ? "Referral attribution recorded. No points or offer entitlement were added."
        : "Your referral attribution was already recorded. Nothing was changed.",
    };
  } catch (error) {
    const reason = error instanceof ReferralAttributionError ? error.reason : "unavailable";
    if (reason === "unauthenticated") return {
      status: "failed",
      message: "Sign in again before recording referral attribution.",
      signInHref: referralAttributionSignInHref(input.code),
    };
    if (reason === "disabled") return { status: "failed", message: "Referral attribution is not open yet." };
    if (reason === "refused" || reason === "invalid_input") return { status: "failed", message: "We could not record this referral code. No attribution was changed." };
    if (reason === "rate_limited") return { status: "failed", message: "Please wait a moment before trying again." };
    // An uncertain response is not proof that the write failed. The unchanged
    // form keeps its UUID so the user's explicit retry is idempotent.
    return { status: "failed", message: "We could not confirm the result. Try again with the same code; your referral will not be recorded twice." };
  }
}
