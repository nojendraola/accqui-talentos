"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isMerchantLoyaltyEnabled, loyaltyFormFields, loyaltyFormInteger, loyaltyRedeemInputSchema, type LoyaltyActionState } from "@/lib/rewards/merchant-loyalty-contract";
import { redeemMerchantLoyaltyReward, MerchantLoyaltyError } from "@/lib/rewards/merchant-loyalty-transport";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { MEMBER_LOYALTY_PATH } from "@/lib/rewards/merchant-loyalty-contract";

export async function redeemLoyaltyReward(_previous: LoyaltyActionState, form: FormData): Promise<LoyaltyActionState> {
  const failed = (message: string, retryable = false, verifyRent = false): LoyaltyActionState => ({ status: "failed", message, retryable, ...(verifyRent ? { verifyRent: true } : {}) });
  if (!isMerchantLoyaltyEnabled()) return failed("Merchant loyalty is not open yet.");
  if (!isRenterClubEnabled()) return failed("Loyalty activation is not open yet. Your recorded progress remains available.");
  const { staffReady, ...fields } = loyaltyFormFields(form);
  const parsed = loyaltyRedeemInputSchema.safeParse({ ...fields, version: loyaltyFormInteger(fields.version) });
  if (!parsed.success || staffReady !== "yes") return failed("Reload your loyalty progress before trying again.");
  let redemptionId: string;
  try {
    const item = await redeemMerchantLoyaltyReward(parsed.data);
    if (!item.redemptionId) throw new MerchantLoyaltyError("unavailable");
    redemptionId = item.redemptionId;
  } catch (error) {
    const code = error instanceof MerchantLoyaltyError ? error.code : "unavailable";
    if (code === "rent_unverified") return failed("Verify your rent before redeeming an earned reward.", false, true);
    if (code === "authentication") redirect(`/auth/signin?reauth=1&next=${encodeURIComponent(MEMBER_LOYALTY_PATH)}`);
    if (["conflict", "not_found", "forbidden"].includes(code)) return failed("This reward could not be activated. Reload to check its current terms and eligibility.");
    if (["disabled", "invalid", "origin"].includes(code)) return failed("Reload your loyalty progress before trying again.");
    if (code === "rate_limited") return failed("Please wait a moment before trying again.", true);
    // An uncertain response may have committed. Retry the SAME entitlement.
    return failed("We could not confirm the result. Retry this same reward, or check your local offer history.", true);
  }
  revalidatePath("/app/loyalty");
  revalidatePath("/app/local-offers");
  redirect(`/app/local-offers/${redemptionId}`);
}
