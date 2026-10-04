import type { MemberRedemption } from "./gateway";

// Renter-facing wording for redemption states and API refusals. Kept pure so
// both server pages and client components share one vocabulary.

export const REDEMPTION_STATUS_LABEL: Record<MemberRedemption["status"], string> = {
  reserved: "Ready to use",
  revealed: "Code shown",
  redeemed: "Used",
  released: "Cancelled · points returned",
  expired: "Expired · points returned",
};

export function redemptionIsOpen(status: MemberRedemption["status"]): boolean {
  return status === "reserved" || status === "revealed";
}

export type RedemptionFailure = { message: string; retryable: boolean; refreshQuote?: boolean; expired?: boolean };

export function redemptionFailure(status: number | undefined, code: string | undefined): RedemptionFailure {
  if (status === 401) return { message: "Your session has ended. Sign in again to use your points.", retryable: false };
  switch (code) {
    case "rent_verification_required":
      return { message: "Verify your rent before redeeming an offer. No points were used.", retryable: false };
    case "quote_changed":
      return { message: "This offer changed while you were looking at it. We’ve loaded the latest details—check them and confirm again. No points were used.", retryable: false, refreshQuote: true };
    case "insufficient_points":
      return { message: "You don’t have enough available points for this reward. No points were used.", retryable: false, refreshQuote: true };
    case "redemption_limit_reached":
      return { message: "You’ve already used this offer as many times as it allows.", retryable: false };
    case "offer_capacity_reached":
      return { message: "This offer has been fully claimed for now. No points were used.", retryable: false };
    case "offer_unavailable":
    case "offer_not_found":
      return { message: "This offer is no longer available. No points were used.", retryable: false };
    case "member_inactive":
      return { message: "Your account can’t use rewards right now. Contact support if this looks wrong.", retryable: false };
    case "voucher_expired":
      return { message: "This voucher has expired. Its points have been returned to your balance.", retryable: false, expired: true };
    case "redemption_not_revealable":
      return { message: "This voucher can’t be shown any more. Check its status below.", retryable: false, expired: true };
    case "redemption_not_found":
      return { message: "We couldn’t find that voucher on your account.", retryable: false };
    default:
      if (status === 503) return { message: "Rewards are paused at the moment. No points were used—try again later.", retryable: true };
      return { message: "We couldn’t reach the rewards service. If you already confirmed, trying again will not charge you twice.", retryable: true };
  }
}
