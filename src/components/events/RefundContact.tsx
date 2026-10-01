// Refund and cancellation requests are handled MANUALLY (DECISIONS.md, 16 September
// 2026). There is no refund or cancellation feature, so this line only says where
// to write. It must not promise eligibility, amounts or timelines. The address was
// confirmed by the product owner; do not substitute another one.
export const EVENTS_REFUND_CONTACT_EMAIL = "support@accqui.com";

import Link from "next/link";

export function RefundContact() {
  return (
    <p className="ev-note" data-testid="events-refund-contact">
      For refund or cancellation requests, please email{" "}
      <a href={`mailto:${EVENTS_REFUND_CONTACT_EMAIL}`}>{EVENTS_REFUND_CONTACT_EMAIL}</a>.{" "}
      <Link href="/refunds">Refund policy</Link> · Your statutory rights are unaffected.
    </p>
  );
}
