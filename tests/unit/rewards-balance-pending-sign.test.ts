// A points hold makes `pending` NEGATIVE, and the balance must survive it.
//
// ── WHAT THIS CAUGHT ────────────────────────────────────────────────────────
// `pending` was validated with the same non-negative rule as `available` and
// `confirmed`. It is not the same kind of number: it is the ENCUMBERED figure,
// and an open Events points hold is a negative pending entry — that is how a
// hold reduces what can be spent without altering the confirmed total.
//
// So any member with a live hold had their whole snapshot rejected. Because one
// bad field fails everything, the symptom was not "the balance looks odd" but
// "— pts" AND "No partners available yet" on Discover, for a member whose only
// action was buying a ticket. Measured on staging:
//
//     {"available":0,"pending":-2000,"confirmed":2000}
//
// The honest-unavailable path is deliberately still asserted below: a genuinely
// malformed payload must still fail closed rather than render a wrong number.

import { afterEach, describe, expect, it, vi } from "vitest";

// The gateway carries the MEMBER'S OWN session on every call, which needs a
// request scope this test does not have. Stubbing that one seam keeps the test
// about the thing under examination — how a balance payload is validated.
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: {
      getClaims: async () => ({ data: { claims: { sub: "member-1" } }, error: null }),
      // `user.id` must match the claim subject — the gateway refuses a session
      // that disagrees with its own claims, which is worth not defeating here.
      getSession: async () => ({
        data: { session: { access_token: "session-token", user: { id: "member-1" } } },
        error: null,
      }),
    },
  }),
}));

const KEYS = [
  "REWARDS_API_BASE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
] as const;
const ORIGINAL = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const key of KEYS) {
    if (ORIGINAL[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL[key];
  }
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** Serve one fixed body from every Rewards endpoint the snapshot reads. */
function serve(balance: unknown) {
  process.env.REWARDS_API_BASE_URL = "https://rewards.invalid";
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    const body = path === "/v1/points/balance" ? balance : { items: [] };
    return new Response(JSON.stringify(body), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }));
}

async function snapshot(balance: unknown) {
  serve(balance);
  const gateway = await import("@/lib/rewards/gateway");
  return gateway.getRewardsSnapshot();
}

describe("points balance: pending is signed", () => {
  it("accepts a NEGATIVE pending figure, which is what an open hold looks like", async () => {
    const result = await snapshot({
      available: 0, pending: -2000, confirmed: 2000, asOf: "2026-09-21T01:45:41.852Z",
    });
    expect(result.balance.pending).toBe(-2000);
    expect(result.balance.available).toBe(0);
    expect(result.balance.confirmed).toBe(2000);
  });

  it("accepts zero and positive pending too", async () => {
    for (const pending of [0, 500]) {
      const result = await snapshot({
        available: 10, pending, confirmed: 10, asOf: "2026-09-21T01:45:41.852Z",
      });
      expect(result.balance.pending).toBe(pending);
      vi.resetModules();
    }
  });

  it("STILL fails closed on a genuinely malformed balance", async () => {
    // Relaxing the sign must not relax the type. A fractional or non-numeric
    // figure is a broken contract, and an honest unavailable state is the right
    // answer — never a number nobody sent.
    for (const bad of [{ pending: 1.5 }, { pending: "-2000" }, { pending: null }]) {
      await expect(snapshot({
        available: 0, confirmed: 2000, asOf: "2026-09-21T01:45:41.852Z", ...bad,
      })).rejects.toThrow(/pending points/);
      vi.resetModules();
    }
  });

  it("available and confirmed stay NON-negative, because they are not encumbrance", async () => {
    await expect(snapshot({
      available: -1, pending: 0, confirmed: 2000, asOf: "2026-09-21T01:45:41.852Z",
    })).rejects.toThrow(/available points/);
    vi.resetModules();
    await expect(snapshot({
      available: 0, pending: 0, confirmed: -1, asOf: "2026-09-21T01:45:41.852Z",
    })).rejects.toThrow(/confirmed points/);
  });
});
