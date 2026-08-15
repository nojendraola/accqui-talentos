// A missing callback URL must REFUSE a run, never destroy one.
//
// ── WHAT THIS TEST IS ACTUALLY DEFENDING ───────────────────────────────────
// `claimAiRunForDispatch` used to read PROPERTY_AI_CALLBACK_URL through a
// throwing `requiredEnv` at the BOTTOM of the function, after the guarded
// UPDATE had already written RUNNING + `dispatched_at`. `.env.example` ships
// the key empty, so an unconfigured deployment did not fail to dispatch — it
// burned the run. `dispatched_at` set is the reaper's signal for "sent, outcome
// unknown", which fails UNKNOWN/DETERMINISTIC so nothing retries it, and
// `property_ai_run_logical_uq` (0036) is a TOTAL unique index over the input
// fingerprint, so the dead row holds that slot forever: the renter can never
// get the same evidence analysed again.
//
// So the assertion that matters is not "it returns an error". It is that NO
// STATEMENT REACHED THE RUNS TABLE — the run is still sitting QUEUED, claimable
// the moment the variable is set.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyAiError } from "@/lib/property/ai/types";

// Hoisted: `vi.mock` factories are lifted above the imports, so a plain `const`
// declared here would be in its temporal dead zone when the factory runs.
const { adminSpy } = vi.hoisted(() => ({ adminSpy: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: adminSpy }));

import { claimAiRunForDispatch, resolveAiCallbackUrl } from "@/lib/property/ai-remote";

const RUN_ID = "11111111-2222-3333-4444-555555555555";

/**
 * Records every table a statement was issued against.
 *
 * `supabaseAdmin()` itself is called at the top of the claim, before any guard,
 * so "was the client constructed" proves nothing. `.from()` is the first thing
 * that cannot happen without a query, which makes it the honest probe for "did
 * we touch the run at all".
 */
interface Chain {
  select: () => Chain;
  update: (patch: Record<string, unknown>) => Chain;
  eq: () => Chain;
  maybeSingle: () => Promise<{ data: unknown }>;
}

const tables: string[] = [];
const updates: Record<string, unknown>[] = [];

function stubClient(runRow: unknown) {
  const chain: Chain = {
    select: () => chain,
    update: (patch) => {
      updates.push(patch);
      return chain;
    },
    eq: () => chain,
    maybeSingle: async () => ({ data: runRow }),
  };
  return { from: (table: string) => (tables.push(table), chain) };
}

let warn: ReturnType<typeof vi.spyOn>;

// Saved and restored KEY BY KEY, matching ai-dispatch-pull.test.ts. Replacing
// the whole `process.env` object happens to work today only because everything
// on this path re-reads it per call; one module caching a reference would make
// that silently wrong.
const TOUCHED = ["PROPERTY_AI_ENABLED", "PROPERTY_AI_CALLBACK_URL"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of TOUCHED) saved[k] = process.env[k];
  tables.length = 0;
  updates.length = 0;
  adminSpy.mockReset();
  // The run lookup resolves to nothing, so any test that DOES get past the
  // guard stops immediately at `if (!run)` instead of needing a whole database.
  adminSpy.mockImplementation(() => stubClient(null));
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  process.env.PROPERTY_AI_ENABLED = "true";
});

afterEach(() => {
  warn.mockRestore();
  for (const k of TOUCHED) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("resolveAiCallbackUrl", () => {
  it("treats the shipped EMPTY value as unconfigured", () => {
    // This is the measured state, not a hypothetical one: `.env.example:97` is
    // `PROPERTY_AI_CALLBACK_URL=`, so a copied file lands here by default.
    process.env.PROPERTY_AI_CALLBACK_URL = "";
    expect(resolveAiCallbackUrl()).toBeNull();
  });

  it("treats a whitespace-only value as unconfigured", () => {
    // Indistinguishable from unset to whoever pasted it into a dashboard field.
    process.env.PROPERTY_AI_CALLBACK_URL = "   ";
    expect(resolveAiCallbackUrl()).toBeNull();
  });

  it("treats an absent value as unconfigured", () => {
    delete process.env.PROPERTY_AI_CALLBACK_URL;
    expect(resolveAiCallbackUrl()).toBeNull();
  });

  it("returns a configured value, trimmed", () => {
    process.env.PROPERTY_AI_CALLBACK_URL = "  https://accqui.com/api/internal/property-ai-callback  ";
    expect(resolveAiCallbackUrl()).toBe("https://accqui.com/api/internal/property-ai-callback");
  });

  it("does not validate the URL beyond presence", () => {
    // Scope fence. Host allowlisting is ALLOWED_CALLBACK_HOSTS' job; turning
    // this into a well-formedness check would start refusing dispatch in
    // deployments that work today.
    process.env.PROPERTY_AI_CALLBACK_URL = "not-a-url";
    expect(resolveAiCallbackUrl()).toBe("not-a-url");
  });
});

describe("claimAiRunForDispatch with no callback URL configured", () => {
  for (const [label, value] of [
    ["empty (as shipped in .env.example)", ""],
    ["whitespace only", "   "],
  ] as const) {
    it(`leaves the run claimable when the URL is ${label}`, async () => {
      process.env.PROPERTY_AI_CALLBACK_URL = value;

      const result = await claimAiRunForDispatch(RUN_ID);

      expect(result).toEqual({ ok: false, code: "PROVIDER_UNAVAILABLE" });

      // THE POINT. Not one statement went to the runs table, so nothing was set
      // to RUNNING, no attempt was spent, and `dispatched_at` is still NULL —
      // there is nothing for the reaper to find and nothing to classify.
      expect(tables).toEqual([]);
      expect(updates).toEqual([]);
    });
  }

  it("refuses when the variable is absent entirely", async () => {
    delete process.env.PROPERTY_AI_CALLBACK_URL;
    const result = await claimAiRunForDispatch(RUN_ID);
    expect(result).toEqual({ ok: false, code: "PROVIDER_UNAVAILABLE" });
    expect(tables).toEqual([]);
  });

  it("refuses through the return type, never by throwing", async () => {
    // The old `requiredEnv` threw. The throw is what turned a configuration
    // mistake into a burned run: it escaped AFTER the claim instead of being
    // reported as an outcome the caller could act on. This must RESOLVE.
    delete process.env.PROPERTY_AI_CALLBACK_URL;
    await expect(claimAiRunForDispatch(RUN_ID)).resolves.toEqual({
      ok: false,
      code: "PROVIDER_UNAVAILABLE",
    });
  });

  it("classifies TRANSIENT, so the run is retryable rather than burned", async () => {
    // The whole difference between the bug and the fix, stated as the reaper
    // and the retry machinery see it: UNKNOWN is DETERMINISTIC and final.
    delete process.env.PROPERTY_AI_CALLBACK_URL;
    const result = await claimAiRunForDispatch(RUN_ID);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(classifyAiError(result.code)).toBe("TRANSIENT");
    expect(classifyAiError("UNKNOWN")).toBe("DETERMINISTIC");
  });

  it("warns loudly, naming the variable and the run", async () => {
    // `pullDispatchableRuns` skips a non-ok claim silently, so this line is the
    // only thing standing between a misconfiguration and a queue that just
    // looks permanently empty.
    delete process.env.PROPERTY_AI_CALLBACK_URL;
    await claimAiRunForDispatch(RUN_ID);

    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain("PROPERTY_AI_CALLBACK_URL");
    expect(message).toContain(RUN_ID);
    expect(message).toContain("QUEUED");
  });

  it("stays quiet when AI is deliberately OFF", async () => {
    // Ordering check: the kill switch is evaluated first on purpose. A disabled
    // feature is not a misconfiguration, and warning on every tick of an
    // intentionally off feature is how a warning gets ignored.
    process.env.PROPERTY_AI_ENABLED = "false";
    delete process.env.PROPERTY_AI_CALLBACK_URL;

    const result = await claimAiRunForDispatch(RUN_ID);

    expect(result).toEqual({ ok: false, code: "PROVIDER_UNAVAILABLE" });
    expect(warn).not.toHaveBeenCalled();
    expect(tables).toEqual([]);
  });
});

describe("claimAiRunForDispatch with a callback URL configured", () => {
  it("gets PAST the guard and reaches the run lookup", async () => {
    // POSITIVE CONTROL. Without this, every assertion above would still pass if
    // the function simply returned PROVIDER_UNAVAILABLE unconditionally — the
    // guard has to be pinned to the ENVIRONMENT, not to the code path.
    process.env.PROPERTY_AI_CALLBACK_URL = "https://accqui.com/api/internal/property-ai-callback";

    const result = await claimAiRunForDispatch(RUN_ID);

    // The stub's run lookup returns nothing, so it stops at `if (!run)` — which
    // is only reachable once the callback URL has been accepted.
    expect(tables).toEqual(["property_ai_runs"]);
    expect(result).toEqual({ ok: false, code: "UNKNOWN" });
    expect(warn).not.toHaveBeenCalled();
  });
});
