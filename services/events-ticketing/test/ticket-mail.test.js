// The ticket email's refund line. Refunds and cancellations are handled
// manually, so the message says where to write and nothing else: no
// eligibility, no amounts, no timelines. No database needed.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REFUND_CONTACT_EMAIL, eventEndsText, eventWhenText, renderTicketEmail, ticketEmailVars } from "../src/ticket-mail.js";

const message = renderTicketEmail({
  order: { id: "00000000-0000-4000-8000-000000000001" },
  event: { title: "Test event", startsAt: "2027-06-01T19:00:00Z", venueName: "Hall", venueCity: "Leeds" },
  tickets: [{ ordinal: 1, reference: "ABCD-EFGH" }],
  myTicketsUrl: "http://localhost:3000/app/events/tickets",
});

describe("ticket email refund contact", () => {
  it("names the confirmed address in both parts", () => {
    assert.equal(REFUND_CONTACT_EMAIL, "support@accqui.com");
    assert.ok(message.text.includes("For refund or cancellation requests, please email support@accqui.com."));
    assert.ok(message.html.includes('For refund or cancellation requests, please email <a href="mailto:support@accqui.com">support@accqui.com</a>.'));
  });

  it("promises no eligibility, amount or timeline", () => {
    for (const part of [message.text, message.html]) {
      assert.doesNotMatch(part, /eligib|within \d|working days|refund(ed)? (amount|of)|will be refunded|guarantee/i);
    }
  });
});

describe("ticket email facts for the live site", () => {
  const event = { title: "Summer Night", startsAt: "2027-07-10T18:00:00.000Z", timezone: "Europe/London", venueName: "The Cookie" };
  const facts = (domains) => ({ order: { id: "o1" }, event, myTicketsUrl: "https://accqui.com/app/events/tickets",
    tickets: domains.map((trustDomain, i) => ({ ordinal: i + 1, reference: `REF${i}`, trustDomain })) });

  it("states the start time on the venue's clock, not in UTC", () => {
    assert.equal(eventWhenText(event), "Sat, 10 Jul 2027, 19:00 BST");
    assert.equal(ticketEmailVars(facts(["PRODUCTION"])).eventWhen, "Sat, 10 Jul 2027, 19:00 BST");
  });

  it("includes the event end on the venue's clock", () => {
    assert.equal(eventEndsText({ ...event, endsAt: "2027-07-10T23:00:00.000Z" }),
      "Sun, 11 Jul 2027, 00:00 BST");
  });

  it("reports PRODUCTION only when every ticket is PRODUCTION", () => {
    assert.equal(ticketEmailVars(facts(["PRODUCTION", "PRODUCTION"])).ticketsTrustDomain, "PRODUCTION");
    assert.equal(ticketEmailVars(facts(["PRODUCTION", "DEVELOPMENT"])).ticketsTrustDomain, "DEVELOPMENT");
    assert.equal(ticketEmailVars(facts([])).ticketsTrustDomain, "DEVELOPMENT");
  });
});

describe("guest ticket confirmation facts", () => {
  const vars = ticketEmailVars({
    order: { id: "o-guest", payablePence: 1800, currency: "GBP" },
    event: {
      id: "event-1", title: "Garba Night", startsAt: "2027-09-26T18:00:00.000Z",
      endsAt: "2027-09-26T23:00:00.000Z", timezone: "Europe/London",
      venueName: "South Leeds Stadium", venueAddress: "Middleton Grove", venueCity: "Leeds",
    },
    tickets: [{ reference: "ONE-111", trustDomain: "PRODUCTION" }],
    attendeeName: "Ola", isGuest: true,
    ticketUrl: "https://accqui.com/events/event-1",
  });

  it("contains the complete buyer, event, venue, amount and reference facts", () => {
    assert.equal(vars.attendeeName, "Ola");
    assert.equal(vars.eventEnds, "Mon, 27 Sept 2027, 00:00 BST");
    assert.equal(vars.venueAddress, "Middleton Grove");
    assert.equal(vars.venueCity, "Leeds");
    assert.equal(vars.amountPaid, "£18.00");
    assert.deepEqual(vars.ticketReferences, ["ONE-111"]);
    assert.deepEqual(vars.ticketCredentials, [undefined]);
    assert.equal(vars.ticketUrl, "https://accqui.com/events/event-1");
    assert.equal(vars.isGuest, true);
  });
});
