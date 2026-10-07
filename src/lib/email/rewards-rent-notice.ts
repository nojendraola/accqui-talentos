import "server-only";

import { prepareVerifiedRentNotice, type VerifiedRentNoticeEnvelope } from "@/lib/messaging/rewards-rent-notice-contract";
import type { RenderedEmail } from "./templates";

export const REWARDS_RENT_NOTICE_TEMPLATE_KEY = "rewards-rent-verified-v1";
const ACTIVITY = "https://rewards.accqui.com/app/activity";
const COMPANY = "https://rewards.accqui.com/legal/company-information";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export type RenderedRentNotice = Readonly<{ status: "available"; envelope: VerifiedRentNoticeEnvelope; rendered: Readonly<RenderedEmail> }>
  | Readonly<{ status: "unavailable" }>;

/** Unregistered pure template, with no send/queue/configuration capability.
 * Revalidate the original source instead of accepting caller-authored copy or
 * a serialized envelope as authority. No contact or private evidence is used. */
export function renderRewardsRentNotice(source: unknown): RenderedRentNotice {
  const prepared = prepareVerifiedRentNotice(source);
  if (prepared.status !== "available") return prepared;
  const { envelope } = prepared;
  const [year, month] = envelope.tenancyMonth.split("-");
  const period = `${MONTHS[Number(month) - 1]} ${year}`;
  const points = String(envelope.pointsAwarded).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
  const heading = "Your rent submission is verified";
  const message = `Your ${period} rent submission passed the automatic checks. ${points} Accqui Points were added to your account.`;
  const help = "If you have a question about this decision or want human assistance, contact support@accqui.com.";
  const rendered = Object.freeze({
    subject: heading,
    text: `${heading}\n\n${message}\n\nView your points activity: ${ACTIVITY}\n\n${help}\n\nACCQUI LTD · Company number 17247422 · ${COMPANY}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#F7F6F3;color:#111111;font-family:Arial,sans-serif;line-height:1.6"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:32px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:auto"><tr><td style="padding:28px;background:#fff"><img src="https://accqui.com/accqui-logo-email-on-white.png" width="240" alt="Accqui" style="display:block;max-width:100%;height:auto"><h1 style="font-size:28px;line-height:1.2;margin-top:28px">${heading}</h1><p>${message}</p><p><a href="${ACTIVITY}" style="color:#2D5BFF">View your points activity</a></p><p>${help}</p><p style="font-size:12px;color:#6B675F">ACCQUI LTD · Company number 17247422 · <a href="${COMPANY}" style="color:#2D5BFF">Company information</a></p></td></tr></table></td></tr></table></body></html>`,
  });
  return Object.freeze({ status: "available", envelope, rendered });
}
