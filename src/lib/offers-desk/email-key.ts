import { createHash } from "node:crypto";

/**
 * The email provider's idempotency key for one voucher email. The same vouchers
 * to the same address under the same resend key send once (a double tap is
 * absorbed); a corrected address or a new resend key sends again. Keyed on the
 * voucher ids alone, a resend would be swallowed as a replay of the first send.
 */
export function voucherEmailKey(recipientId: string, voucherIds: readonly string[], email: string, resendKey?: string): string {
  const batch = createHash("sha256")
    .update([[...voucherIds].sort().join(","), email.trim().toLowerCase(), resendKey ?? ""].join("|"))
    .digest("hex")
    .slice(0, 24);
  return `offer-vouchers:${recipientId}:${batch}`;
}
