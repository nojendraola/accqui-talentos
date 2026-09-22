"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import {
  getOfferQuote,
  isRedemptionEnabled,
  reserveMemberOffer,
  revealMemberVoucher,
  RewardsGatewayError,
} from "@/lib/rewards/gateway";
import { redemptionInput, type RedemptionActionState } from "@/lib/rewards/redemption-action";

export async function redeemMemberOffer(
  previous: RedemptionActionState,
  formData: FormData,
): Promise<RedemptionActionState> {
  if (!isRedemptionEnabled()) {
    return { ok: false, code: "disabled", message: "Redemption is not available yet.", idempotencyKey: previous.idempotencyKey };
  }
  const parsed = redemptionInput.safeParse({
    offerId: formData.get("offerId"),
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) {
    return { ok: false, code: "invalid", message: "This reward request is invalid. Refresh and try again.", idempotencyKey: previous.idempotencyKey };
  }
  try {
    const quote = await getOfferQuote(parsed.data.offerId);
    if (!quote.canAfford) {
      return { ok: false, code: "insufficient", message: `You need ${quote.pointsCost.toLocaleString()} points for this reward.`, idempotencyKey: randomUUID() };
    }
    const reserved = await reserveMemberOffer({ ...parsed.data, quoteToken: quote.quoteToken });
    const voucher = await revealMemberVoucher(reserved.id);
    revalidatePath("/app");
    revalidatePath("/app/rewards");
    revalidatePath("/app/activity");
    return {
      ok: true,
      code: "revealed",
      message: "Reward ready. Show this code to the business before it expires.",
      idempotencyKey: randomUUID(),
      voucher: {
        partnerName: voucher.partnerName,
        title: voucher.title,
        pointsCost: voucher.pointsCost,
        code: voucher.code,
        expiresAt: voucher.voucherExpiresAt,
      },
    };
  } catch (error) {
    const status = error instanceof RewardsGatewayError ? error.status : undefined;
    return {
      ok: false,
      code: status === 409 || status === 422 ? "insufficient" : "unavailable",
      message: status === 401 ? "Sign in again before using points." : "We could not prepare this reward. Your points have not been lost.",
      idempotencyKey: randomUUID(),
    };
  }
}
