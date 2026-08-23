import { describe, expect, it, vi } from "vitest";
import { checkRateLimit } from "@/lib/api/rate-limit";

// Pins the fail-closed contract that was previously copy-pasted at 6 call sites:
// the window-exceeded case and the RPC-fault case BOTH deny, and a fault is
// flagged + logged once. Callers rely on `allowed` alone to refuse.

function fakeDb(result: { data?: unknown; error?: { message: string } | null }) {
  const rpc = vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  return { db: { rpc } as unknown as Parameters<typeof checkRateLimit>[0], rpc };
}

describe("checkRateLimit (fail-closed rate_limit_hit reading)", () => {
  it("allows when the window is not exceeded", async () => {
    const { db } = fakeDb({ data: true });
    expect(await checkRateLimit(db, { bucket: "b", windowSeconds: 60, max: 5 })).toEqual({
      allowed: true,
      faulted: false,
    });
  });

  it("denies when the window is exceeded", async () => {
    const { db } = fakeDb({ data: false });
    expect(await checkRateLimit(db, { bucket: "b", windowSeconds: 60, max: 5 })).toEqual({
      allowed: false,
      faulted: false,
    });
  });

  it("fails CLOSED (denies) and flags faulted when the RPC errors", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = fakeDb({ error: { message: "boom" } });
    expect(await checkRateLimit(db, { bucket: "b", windowSeconds: 60, max: 5 })).toEqual({
      allowed: false,
      faulted: true,
    });
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it("forwards the exact RPC name and params", async () => {
    const { db, rpc } = fakeDb({ data: true });
    await checkRateLimit(db, { bucket: "v1-x:u", windowSeconds: 30, max: 9 });
    expect(rpc).toHaveBeenCalledWith("rate_limit_hit", {
      p_bucket: "v1-x:u",
      p_window_seconds: 30,
      p_max: 9,
    });
  });
});
