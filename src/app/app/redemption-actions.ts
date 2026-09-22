"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  isRedemptionEnabled,
  reserveMemberOffer,
  revealMemberVoucher,
  RewardsGatewayError,
} from "@/lib/rewards/gateway";
import {
  reserveInput,
  revealInput,
  type ReserveActionState,
  type RevealActionState,
} from "@/lib/rewards/redemption-action";
import { redemptionFailure } from "@/lib/rewards/redemption-copy";

/**
 * Spend points on one offer. The browser supplies only the offer, the quote it
 * was shown and a key minted when the page rendered; the Rewards API decides
 * the cost and balance. Retrying with the same key returns the original
 * reservation instead of spending twice.
 */
export async function reserveOffer(previous: ReserveActionState, formData: FormData): Promise<ReserveActionState> {
  if (!isRedemptionEnabled()) {
    return { status: "failed", idempotencyKey: previous.idempotencyKey, message: "Rewards are not open yet. No points were used.", retryable: false };
  }
  const parsed = reserveInput.safeParse({
    offerId: formData.get("offerId"),
    quoteToken: formData.get("quoteToken"),
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) {
    return { status: "failed", idempotencyKey: previous.idempotencyKey, message: "Refresh the page and try again. No points were used.", retryable: false };
  }
  let redemptionId: string;
  try {
    const reserved = await reserveMemberOffer(parsed.data);
    if (reserved.offerId !== parsed.data.offerId) throw new RewardsGatewayError("Reservation mismatch");
    redemptionId = reserved.id;
  } catch (error) {
    const failure = redemptionFailure(
      error instanceof RewardsGatewayError ? error.status : undefined,
      error instanceof RewardsGatewayError ? error.code : undefined,
    );
    // A transport failure keeps the key so a retry replays the same
    // reservation; a definitive refusal starts a fresh attempt.
    return {
      status: "failed",
      idempotencyKey: failure.retryable ? previous.idempotencyKey : randomUUID(),
      message: failure.message,
      retryable: failure.retryable,
      refreshQuote: failure.refreshQuote,
    };
  }
  revalidatePath("/app", "layout");
  redirect(`/app/vouchers/${redemptionId}`);
}

/**
 * Issue (or re-issue) the one-use code. The API stores only a hash, so the
 * plaintext exists in this response alone; showing it again rotates the code
 * and the previous one stops working.
 */
export async function revealVoucher(_previous: RevealActionState, formData: FormData): Promise<RevealActionState> {
  if (!isRedemptionEnabled()) return { status: "failed", message: "Rewards are paused at the moment.", retryable: false };
  const parsed = revealInput.safeParse({ redemptionId: formData.get("redemptionId") });
  if (!parsed.success) return { status: "failed", message: "Refresh the page and try again.", retryable: false };
  try {
    const voucher = await revealMemberVoucher(parsed.data.redemptionId);
    return { status: "revealed", code: voucher.code, voucherExpiresAt: voucher.voucherExpiresAt, revealedAt: Date.now() };
  } catch (error) {
    const failure = redemptionFailure(
      error instanceof RewardsGatewayError ? error.status : undefined,
      error instanceof RewardsGatewayError ? error.code : undefined,
    );
    if (failure.expired) revalidatePath("/app", "layout");
    return { status: "failed", message: failure.message, retryable: failure.retryable, expired: failure.expired };
  }
}
