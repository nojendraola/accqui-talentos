// Which event an order's confirmation and payment pages describe.

import { describe, expect, it } from "vitest";
import { orderPageEvent, type Reservation } from "@/lib/events/reservations";

const EVENT = "8a5cd5c0-d580-4f8c-8ab1-5fdda8d73f3a";
const OTHER = "22222222-2222-4222-8222-222222222222";

function reservation(event?: Reservation["event"], eventId = EVENT): Reservation {
  return {
    id: "9f9f9f9f-1111-4222-8333-444455556666", eventId, status: "RESERVED", quantity: 1,
    regularPence: 1200, minimumPence: 1000, pointsApplied: 0, discountPence: 0, payablePence: 1200,
    reservationExpiresAt: "2027-01-01T00:00:00.000Z", overdue: false, lines: [], event,
  };
}
const summary = { id: EVENT, title: "Northern Quarter Live", venueName: "Band on the Wall", venueCity: "Manchester",
  startsAt: "2027-03-05T19:30:00.000Z", endsAt: "2027-03-05T23:00:00.000Z", timezone: "Europe/London", status: "SALES_CLOSED" };
const catalogue = { id: EVENT, title: "Northern Quarter Live", venueName: "Band on the Wall", city: "Manchester",
  startsAt: "2027-03-05T19:30:00.000Z" };

describe("orderPageEvent", () => {
  it("uses the published catalogue while the event is in it", () => {
    expect(orderPageEvent(catalogue, reservation(summary))).toBe(catalogue);
  });

  it("falls back to the customer's own order once the event has left the catalogue", () => {
    expect(orderPageEvent(undefined, reservation(summary))).toEqual({
      id: EVENT, title: "Northern Quarter Live", venueName: "Band on the Wall", city: "Manchester",
      startsAt: "2027-03-05T19:30:00.000Z", status: "SALES_CLOSED" });
  });

  it("is not found without an order, or when the summary is for a different event", () => {
    expect(orderPageEvent(undefined, undefined)).toBeUndefined();
    expect(orderPageEvent(undefined, reservation(undefined))).toBeUndefined();
    expect(orderPageEvent(undefined, reservation({ ...summary, id: OTHER }))).toBeUndefined();
  });

  it("never describes a different catalogue event under an existing order", () => {
    expect(orderPageEvent({ ...catalogue, id: OTHER }, reservation(summary))?.id).toBe(EVENT);
    expect(orderPageEvent({ ...catalogue, id: OTHER }, reservation(undefined))).toBeUndefined();
  });
});
