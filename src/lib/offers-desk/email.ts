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

export type EmailOutcome = "sent" | "failed" | "skipped" | "pending";

export const RETENTION_NOTE = `We keep your details for ${DESK_RETENTION_MONTHS} months from the day you gave them to us, unless you asked to hear about Rent Rewards, in which case we keep them until you ask us to stop.`;

/** Emails need absolute image addresses; the logos are served from accqui.com's public folder. */
const SITE = "https://accqui.com";

export async function emailVouchers(recipient: {
  id: string;
  fullName?: string | null;
  email?: string | null;
  emailConsent: boolean;
}, vouchers: readonly IssuedVoucher[], resendKey?: string): Promise<EmailOutcome> {
  const rewardsLane = process.env.ACCQUI_PRODUCT_SURFACE === "rewards" || process.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE === "rewards";
  // The occurrence key already sorts IDs; its payload must use the same order.
  // Keep the legacy/main payload and outcome bookkeeping unchanged.
  const ordered = rewardsLane ? [...vouchers].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : vouchers;
  const ids = ordered.map((voucher) => voucher.id);
  if (!recipient.email || !recipient.emailConsent || vouchers.length === 0) {
    if (!rewardsLane) await setEmailStatus(ids, "skipped");
    return "skipped";
  }
  const vars = {
    recipientName: recipient.fullName ?? "",
    recipientEmail: recipient.email,
    vouchers: ordered.map((voucher) => {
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
  };
  const options = {
    entityType: "offer_recipient",
    entityId: recipient.id,
    idempotencyKey: voucherEmailKey(recipient.id, ids, recipient.email, resendKey),
  };
  let outcome: EmailOutcome;
  if (rewardsLane) {
    // Dedicated credentials and durable Rewards claims cannot activate the
    // legacy sender, marketing, or another product's delivery routes.
    try {
      const { createRewardsEssentialMailRuntime } = await import("@/lib/messaging/rewards-essential-mail-runtime");
      outcome = await createRewardsEssentialMailRuntime().sendVoucher({ recipientId: recipient.id,
        to: recipient.email, vars, voucherIds: ids, occurrenceKey: options.idempotencyKey });
    } catch { outcome = "failed"; }
  } else {
    const result = await sendTemplateWithResult("offer-vouchers", recipient.email, vars, options)
      .catch(() => ({ outcome: "failed" as const }));
    outcome = result.outcome === "sent" ? "sent" : result.outcome === "skipped" ? "skipped" : "failed";
  }
  // Dedicated dispatch synchronises provider-confirmed status through its
  // machine-only API lane. A queued/uncertain result must not overwrite it.
  if (!rewardsLane && outcome !== "pending") await setEmailStatus(ids, outcome);
  return outcome;
}
