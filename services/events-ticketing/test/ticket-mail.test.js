// The ticket email's refund line. Refunds and cancellations are handled
// manually, so the message says where to write and nothing else: no
// eligibility, no amounts, no timelines. No database needed.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REFUND_CONTACT_EMAIL, renderTicketEmail } from "../src/ticket-mail.js";

const message = renderTicketEmail({
  order: { id: "00000000-0000-4000-8000-000000000001" },
  event: { title: "Test event", startsAt: "2027-06-01T19:00:00Z", venueName: "Hall", venueCity: "Leeds" },
  tickets: [{ ordinal: 1, reference: "ABCD-EFGH" }],
  myTicketsUrl: "http://localhost:3000/app/events/tickets",
});

describe("ticket email refund contact", () => {
  it("names the confirmed address in both parts", () => {
    assert.equal(REFUND_CONTACT_EMAIL, "ola@accqui.com");
    assert.ok(message.text.includes("For refund or cancellation requests, please email ola@accqui.com."));
    assert.ok(message.html.includes('For refund or cancellation requests, please email <a href="mailto:ola@accqui.com">ola@accqui.com</a>.'));
  });

  it("promises no eligibility, amount or timeline", () => {
    for (const part of [message.text, message.html]) {
      assert.doesNotMatch(part, /eligib|within \d|working days|refund(ed)? (amount|of)|will be refunded|guarantee/i);
    }
  });
});
