import "server-only";

import { sendTemplateWithResult } from "@/lib/email/resend";
import { DESK_RETENTION_MONTHS, VOUCHER_VALID_UNTIL_LABEL, findDeskOffer, findDeskPartner, passDetails } from "./catalogue";
import { voucherEmailKey } from "./email-key";
import { setEmailStatus, type IssuedVoucher } from "./repository";
import { publicProductHref } from "@/lib/public-navigation";

// Emails a person the vouchers they were just given, or resends them. Sent only
// after the vouchers are saved, only when there is an address and the person
// agreed, and with a provider idempotency key per person, batch, address and
// resend key, so a retry never sends twice but a corrected address or a
// deliberate resend does send. The outcome is recorded per voucher.

export type EmailOutcome = "sent" | "failed" | "skipped";

export const RETENTION_NOTE = `We keep your details for ${DESK_RETENTION_MONTHS} months from the day you gave them to us, unless you asked to hear about Rent Rewards, in which case we keep them until you ask us to stop.`;

/** Emails need absolute image addresses; the logos are served from accqui.com's public folder. */
const SITE = "https://accqui.com";

export async function emailVouchers(recipient: {
  id: string;
  fullName?: string | null;
  email?: string | null;
  emailConsent: boolean;
}, vouchers: readonly IssuedVoucher[], resendKey?: string): Promise<EmailOutcome> {
  const ids = vouchers.map((voucher) => voucher.id);
  if (!recipient.email || !recipient.emailConsent || vouchers.length === 0) {
    await setEmailStatus(ids, "skipped");
    return "skipped";
  }
  const result = await sendTemplateWithResult("offer-vouchers", recipient.email, {
    recipientName: recipient.fullName ?? "",
    recipientEmail: recipient.email,
    vouchers: vouchers.map((voucher) => {
      const offer = findDeskOffer(voucher.offerKey);
      // By partner, not offer, so a voucher for an offer since renamed or split still says where to use it.
      const partner = findDeskPartner(voucher.partnerId ?? offer?.partnerId ?? "");
      return {
        code: voucher.code,
        partnerName: voucher.partnerName ?? offer?.partnerName ?? "",
        offerTitle: voucher.offerTitle ?? offer?.title ?? "",
        validUntil: VOUCHER_VALID_UNTIL_LABEL,
        where: partner?.where ?? "",
        terms: voucher.terms ?? offer?.terms ?? "",
        ...passDetails(voucher.offerKey, voucher.terms),
        ...(partner?.website ? { website: partner.website } : {}),
        ...(partner?.logo ? { logo: { url: `${SITE}${partner.logo.src}`, width: partner.logo.width, height: partner.logo.height } } : {}),
      };
    }),
    portalUrl: new URL(publicProductHref("rewards", "/app"), SITE).href,
    retentionNote: RETENTION_NOTE,
    supportEmail: "support@accqui.com",
  }, {
    entityType: "offer_recipient",
    entityId: recipient.id,
    idempotencyKey: voucherEmailKey(recipient.id, ids, recipient.email, resendKey),
  }).catch(() => ({ outcome: "failed" as const }));
  const outcome: EmailOutcome = result.outcome === "sent" ? "sent" : result.outcome === "skipped" ? "skipped" : "failed";
  await setEmailStatus(ids, outcome);
  return outcome;
}
