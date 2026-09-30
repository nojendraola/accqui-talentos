"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  clubActivateInputSchema, clubSpendInputSchema, isRenterClubEnabled,
  type ClubActivateState, type ClubSpendState,
} from "@/lib/rewards/renter-club-contract";
import { activateClubOffer, RenterClubError, saveClubSpend } from "@/lib/rewards/renter-club-transport";

function fields(form: FormData): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [name, value] of form) {
    if (name.startsWith("$ACTION_")) continue;
    // Reject duplicate fields, not last-value-wins mutation input.
    if (Object.hasOwn(result, name)) return { duplicate: true };
    Object.defineProperty(result, name, { value, enumerable: true });
  }
  return result;
}

export async function redeemClubOffer(previous: ClubActivateState, form: FormData): Promise<ClubActivateState> {
  const failed = (message: string, retryable = false, verifyRent = false): ClubActivateState => ({
    status: "failed", idempotencyKey: previous.idempotencyKey, message, retryable, ...(verifyRent ? { verifyRent: true } : {}),
  });
  if (!isRenterClubEnabled()) return failed("Local offer redemption is not open yet.");
  const parsed = clubActivateInputSchema.safeParse(fields(form));
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) return failed("Refresh the offer before trying again.");
  let id: string;
  try { id = (await activateClubOffer(parsed.data)).id; }
  catch (error) {
    const code = error instanceof RenterClubError ? error.code : "unavailable";
    if (code === "rent_unverified") return failed("Verify your rent before redeeming an offer.", false, true);
    if (code === "authentication") return failed("Sign in again before redeeming this offer.");
    if (code === "forbidden") return failed("The service has not allowed this redemption. Check your rent status and reload the offer.", false, true);
    if (code === "conflict" || code === "not_found") return failed("This offer could not be activated. Reload it to check its current availability and terms.");
    if (code === "rate_limited") return failed("Please wait a moment before trying again.", true);
    if (code === "origin" || code === "invalid" || code === "disabled") return failed("Reload the offer before trying again.");
    // Ambiguous failures may have committed. Preserve the SAME key and quote.
    return failed("We couldn’t confirm the result. Retry here with the same request, or check your local offer history.", true);
  }
  revalidatePath("/app/local-offers");
  redirect(`/app/local-offers/${id}`);
}

export async function declareClubSpend(_previous: ClubSpendState, form: FormData): Promise<ClubSpendState> {
  if (!isRenterClubEnabled()) return { status: "failed", message: "Spending feedback is not available." };
  const parsed = clubSpendInputSchema.safeParse(fields(form));
  if (!parsed.success) return { status: "failed", message: "Choose one of the spending ranges shown." };
  try {
    const redemption = await saveClubSpend(parsed.data.redemptionId, parsed.data.spendBand);
    revalidatePath(`/app/local-offers/${redemption.id}`);
    revalidatePath("/app/local-offers");
    return { status: "saved", spendBand: parsed.data.spendBand };
  } catch {
    return { status: "failed", message: "Your feedback wasn’t confirmed. Your offer activation is unchanged; you can try again later." };
  }
}
