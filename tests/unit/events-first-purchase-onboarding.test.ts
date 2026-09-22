// First purchase by a customer Rewards has not seen yet.
//
// Events identifies a buyer by asking Rewards to LOOK UP their member, and never
// to create one. Rewards creates the member on the customer's first Rewards call
// (`/v1/points/balance`). So before the website's first Events call it makes
// that same call (ensureRewardsMembership), once per request, best effort.
//
// The Rewards side (lookup never creates; existing member; suspended account;
// authority outage; concurrent first use) is proved in accqui-mobile's
// event-points-service-routes and member-status integration suites, and the
// Events side (409 account_setup_required) in member-identity.test.js.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: {
      getClaims: async () => ({ data: { claims: { sub: "member-1" } }, error: null }),
      getSession: async () => ({
        data: { session: { access_token: "session-token", user: { id: "member-1" } } },
        error: null,
      }),
    },
  }),
}));

const ORIGINAL = { ...process.env };
afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.unstubAllGlobals();
  vi.resetModules();
});

function rewards(respond: (path: string) => Response | Promise<Response>) {
  process.env.REWARDS_API_BASE_URL = "https://rewards.invalid";
  delete process.env.EVENTS_DEV_MEMBER_REF;
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    return respond(path);
  }));
  return calls;
}
const ok = () => new Response(JSON.stringify({ available: 0, pending: 0, confirmed: 0 }),
  { status: 200, headers: { "content-type": "application/json" } });

describe("first purchase onboarding (website side)", () => {
  it("creates the Rewards membership through /v1/points/balance before handing Events the session", async () => {
    const calls = rewards(() => ok());
    const { customerHeaders } = await import("@/lib/events/reservations");
    expect(await customerHeaders()).toEqual({ authorization: "Bearer session-token" });
    expect(calls).toEqual(["/v1/points/balance"]);
  });

  it("still carries the session when Rewards cannot answer (best effort; Events reports its own outcome)", async () => {
    for (const failure of [
      () => new Response("{}", { status: 503 }),
      () => { throw new TypeError("fetch failed"); },
    ]) {
      vi.resetModules();
      rewards(failure);
      const { customerHeaders } = await import("@/lib/events/reservations");
      expect(await customerHeaders()).toEqual({ authorization: "Bearer session-token" });
    }
  });

  it("never runs for the explicit development identity", async () => {
    const calls = rewards(() => ok());
    process.env.EVENTS_DEV_MEMBER_REF = "dev:preview-customer";
    const { customerHeaders } = await import("@/lib/events/reservations");
    expect(await customerHeaders()).toEqual({ "x-accqui-member-ref": "dev:preview-customer" });
    expect(calls).toEqual([]);
  });
});
