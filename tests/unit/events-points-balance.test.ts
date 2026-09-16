// The points balance the Events screens and the header show.
//
// THE RULE: with the booking service configured, a screen shows the
// authoritative Rewards figure or says it could not be read. It NEVER shows the
// invented sample balance in its place. The sample figure appears only in
// sample mode, where no service is configured and every screen labels it.
//
// `fetch` is stubbed: these tests pin how the website interprets the service's
// answers (and failures). They say nothing about the Rewards ledger itself.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memberPointsBalance, inProgressOrders } from "@/lib/events/reservations";
import { PREVIEW_AVAILABLE_POINTS } from "@/lib/events/preview-fixtures";

const ENV = { ...process.env };

function connected() {
  (process.env as Record<string, unknown>).NODE_ENV = "development";
  process.env.EVENTS_PREVIEW_ENABLED = "true";
  process.env.EVENTS_API_BASE_URL = "http://127.0.0.1:8100";
}

function respond(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

beforeEach(() => { vi.restoreAllMocks(); });
afterEach(() => {
  process.env = { ...ENV };
  vi.unstubAllGlobals();
});

describe("points balance modes", () => {
  it("is the labelled sample only when no booking service is configured", async () => {
    (process.env as Record<string, unknown>).NODE_ENV = "development";
    process.env.EVENTS_PREVIEW_ENABLED = "true";
    delete process.env.EVENTS_API_BASE_URL;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(await memberPointsBalance()).toEqual({ mode: "sample", available: PREVIEW_AVAILABLE_POINTS });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reports the authoritative confirmed, available and held figures when connected", async () => {
    connected();
    vi.stubGlobal("fetch", respond(200, {
      confirmed: 470, spendable: 70, pending: -400, held: 400, source: "rewards-service" }));
    expect(await memberPointsBalance()).toEqual({
      mode: "live", confirmed: 470, available: 70, held: 400, source: "rewards-service" });
  });

  it("derives held from confirmed minus available when the service omits it", async () => {
    connected();
    vi.stubGlobal("fetch", respond(200, { confirmed: 470, spendable: 70, source: "rewards-service" }));
    const balance = await memberPointsBalance();
    expect(balance.mode === "live" && balance.held).toBe(400);
  });

  it.each([
    ["an error status", () => respond(503, { code: "rewards_unavailable" })],
    ["a malformed body", () => respond(200, { confirmed: "470", spendable: null })],
    ["a network failure", () => vi.fn(async () => { throw new TypeError("fetch failed"); })],
  ])("is UNAVAILABLE, never the sample figure, on %s", async (_label, make) => {
    connected();
    vi.stubGlobal("fetch", make());
    const balance = await memberPointsBalance();
    expect(balance).toEqual({ mode: "unavailable" });
    expect(JSON.stringify(balance)).not.toContain(String(PREVIEW_AVAILABLE_POINTS));
  });
});

describe("checkouts in progress", () => {
  it("returns only this event's RESERVED and PENDING_PAYMENT orders", async () => {
    connected();
    const order = (id: string, eventId: string, status: string) => ({ id, eventId, status });
    vi.stubGlobal("fetch", respond(200, { items: [
      order("a", "e1", "PENDING_PAYMENT"), order("b", "e1", "RESERVED"), order("c", "e1", "PAID"),
      order("d", "e1", "RELEASED"), order("e", "e2", "PENDING_PAYMENT"),
    ] }));
    expect((await inProgressOrders("e1"))?.map((o) => o.id)).toEqual(["a", "b"]);
  });

  it("is undefined in sample mode and when the list cannot be read", async () => {
    (process.env as Record<string, unknown>).NODE_ENV = "development";
    process.env.EVENTS_PREVIEW_ENABLED = "true";
    delete process.env.EVENTS_API_BASE_URL;
    expect(await inProgressOrders("e1")).toBeUndefined();
    connected();
    vi.stubGlobal("fetch", respond(500, {}));
    expect(await inProgressOrders("e1")).toBeUndefined();
  });
});
