// Two contracts over one query.
//
// `suppressionStatus` reports which of three things happened. `isSuppressed`
// collapses that to a boolean and FAILS OPEN — unchanged, and deliberately so:
// the campaign paths also exclude suppressed addresses in their eligibility
// query, so that read is a second line of defence. This test pins both, because
// "tightened suppression" would be a silent, wide behaviour change if it
// reached those callers.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { adminMock } = vi.hoisted(() => ({ adminMock: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: adminMock }));

import { isSuppressed, suppressionStatus } from "@/lib/email/suppression";

/** A client whose single-row lookup resolves to `result`. */
function clientReturning(result: { data: unknown; error: unknown }) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => result }) }),
    }),
  };
}

describe("suppression lookup", () => {
  beforeEach(() => adminMock.mockReset());
  afterEach(() => vi.unstubAllEnvs());

  it("reports a listed address as suppressed", async () => {
    adminMock.mockReturnValue(clientReturning({ data: { email: "x@y.test" }, error: null }));
    await expect(suppressionStatus("X@Y.test")).resolves.toBe("suppressed");
    await expect(isSuppressed("X@Y.test")).resolves.toBe(true);
  });

  it("reports an absent address as not suppressed", async () => {
    adminMock.mockReturnValue(clientReturning({ data: null, error: null }));
    await expect(suppressionStatus("x@y.test")).resolves.toBe("not-suppressed");
    await expect(isSuppressed("x@y.test")).resolves.toBe(false);
  });

  it("separates a failed READ from an absent address", async () => {
    adminMock.mockReturnValue(clientReturning({ data: null, error: { message: "timeout" } }));
    await expect(suppressionStatus("x@y.test")).resolves.toBe("unavailable");
    // Unchanged for every existing caller: still false, still fails open.
    await expect(isSuppressed("x@y.test")).resolves.toBe(false);
  });

  it("treats a query that never answers as unavailable, not as a clean list", async () => {
    adminMock.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              throw new Error("network down");
            },
          }),
        }),
      }),
    });
    await expect(suppressionStatus("x@y.test")).resolves.toBe("unavailable");
    await expect(isSuppressed("x@y.test")).resolves.toBe(false);
  });
});
