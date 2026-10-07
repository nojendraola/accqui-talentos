import { describe, expect, it } from "vitest";

import {
  isEventEnded,
  isOnSale,
  isOnSaleAt,
  saleState,
  type PreviewEvent,
} from "@/lib/events/preview-fixtures";

function event(overrides: Partial<PreviewEvent> = {}): PreviewEvent {
  return {
    id: "event-sale-window",
    title: "Sale window",
    strapline: "A test event",
    description: "A test event used to pin the public sale window.",
    artwork: ["#111827", "#2563eb"],
    venueName: "Test venue",
    venueAddress: "1 Test Street",
    city: "Leeds",
    startsAt: "2026-09-26T18:00:00.000Z",
    endsAt: "2026-09-26T23:00:00.000Z",
    timezone: "Europe/London",
    entryConditions: [],
    regularPence: 899,
    minimumPence: 899,
    allocation: 50,
    allocationSold: 0,
    status: "PUBLISHED",
    ...overrides,
  };
}

describe("the public event sale window", () => {
  const beforeEnd = new Date("2026-09-26T22:59:59.999Z");
  const atEnd = new Date("2026-09-26T23:00:00.000Z");

  it("keeps a published event on sale until its end instant", () => {
    expect(isEventEnded(event(), beforeEnd)).toBe(false);
    expect(isOnSaleAt(event(), beforeEnd)).toBe(true);
  });

  it("closes sales exactly at the event end instant", () => {
    expect(isEventEnded(event(), atEnd)).toBe(true);
    expect(isOnSaleAt(event(), atEnd)).toBe(false);
  });

  it("fails closed when the event end is unusable", () => {
    const malformed = event({ endsAt: "not-an-instant" });
    expect(isEventEnded(malformed, beforeEnd)).toBe(true);
    expect(isOnSaleAt(malformed, beforeEnd)).toBe(false);
    expect(saleState(malformed, beforeEnd).kind).toBe("unavailable");
  });

  it("still respects status and inventory before the end", () => {
    expect(isOnSaleAt(event({ status: "SALES_CLOSED" }), beforeEnd)).toBe(false);
    expect(isOnSaleAt(event({ allocationSold: 50 }), beforeEnd)).toBe(false);
  });

  it("exposes a one-argument predicate that remains safe for Array.filter", () => {
    expect([event({ endsAt: "2999-01-01T00:00:00.000Z" })].filter(isOnSale)).toHaveLength(1);
  });

  it("opens and closes at the service's exact configured instants", () => {
    const e = event({ salesOpenAt: "2026-09-26T18:00:00.000Z", salesCloseAt: "2026-09-26T22:00:00.000Z" });
    expect(isOnSaleAt(e, new Date("2026-09-26T17:59:59.999Z"))).toBe(false);
    expect(isOnSaleAt(e, new Date(e.salesOpenAt!))).toBe(true);
    expect(isOnSaleAt(e, new Date("2026-09-26T21:59:59.999Z"))).toBe(true);
    expect(saleState(e, new Date(e.salesCloseAt!)).kind).toBe("closed");
  });

  it("distinguishes future sold-out, not-open, closed and ended events", () => {
    expect(saleState(event({ allocationSold: 50 }), beforeEnd).kind).toBe("sold_out");
    expect(saleState(event({ salesOpenAt: "2026-09-27T00:00:00Z" }), beforeEnd).kind).toBe("not_open");
    expect(saleState(event({ salesCloseAt: "2026-09-25T00:00:00Z" }), beforeEnd).kind).toBe("closed");
    expect(saleState(event(), atEnd).kind).toBe("ended");
    expect(saleState(event({ salesCloseAt: "invalid" }), beforeEnd).kind).toBe("unavailable");
    expect(saleState(event({ salesOpenAt: "" }), beforeEnd).kind).toBe("unavailable");
  });
});
