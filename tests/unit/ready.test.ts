// The readiness security boundary, `withReadyActor`, with auth + DB mocked.
//
// ── WHAT THIS DEFENDS ──────────────────────────────────────────────────────
// The iOS shell hides Home until setup is complete, but that is UI, not a
// boundary — a hand-crafted request with a valid bearer must not reach a
// renter-domain endpoint while the account still lacks a name or current
// consent. So the guard must: refuse a not-set-up caller with a TYPED
// ACCOUNT_SETUP_REQUIRED before the handler runs; treat a readiness-query fault
// as OURS (500), never as a rejected credential (401) that would sign a native
// client out; and make exactly ONE database call on this hot path (item 7).
//
// The FIELD-LEVEL causes of not-ready (missing name, missing consent, a
// SUPERSEDED version) are decided inside `account_setup_state` (SQL, proven by
// the ephemeral harness) and mirrored by the pure `computeSetupState`
// (consent.test.ts). At THIS layer the guard sees only the boolean, so every
// not-ready cause must collapse to the same typed refusal — which is what the
// parametrised test below asserts.

import { beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted so the mock factories (lifted above imports) can close over them.
const { adminSpy, actorState } = vi.hoisted(() => ({
  adminSpy: vi.fn(),
  actorState: {
    result: { ok: true, userId: "user-1" } as
      | { ok: true; userId: string }
      | { ok: false; reason: string },
  },
}));

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: adminSpy }));
vi.mock("@/lib/auth/actor", () => ({
  resolveActor: () => Promise.resolve(actorState.result),
  // `route.ts` does `instanceof` on this; the class it imports must be this one.
  ActorVerificationUnavailableError: class ActorVerificationUnavailableError extends Error {},
}));

import { withReadyActor } from "@/lib/api/v1/ready";
import { CONSENT_DOCUMENT_VERSIONS } from "@/lib/account/consent";

let rpcCalls: Array<{ name: string; args: Record<string, unknown> }>;
let rpcResult: { data: unknown; error: unknown };

beforeEach(() => {
  rpcCalls = [];
  rpcResult = { data: { setupReady: true }, error: null };
  actorState.result = { ok: true, userId: "user-1" };
  adminSpy.mockReset();
  adminSpy.mockReturnValue({
    rpc: (name: string, args: Record<string, unknown>) => (
      rpcCalls.push({ name, args }), Promise.resolve(rpcResult)
    ),
  });
});

const request = () =>
  new Request("https://example.test/v1/entry-state", { headers: { Authorization: "Bearer t" } });

describe("withReadyActor lets a set-up account through", () => {
  it("reaches the protected handler in ONE db call, resolved with the code-constant versions", async () => {
    rpcResult = { data: { setupReady: true }, error: null };
    const handler = vi.fn(async () => new Response("ok", { status: 200 }));

    const res = await withReadyActor(handler)(request());

    expect(handler).toHaveBeenCalledOnce();
    expect(res.status).toBe(200);
    // ONE call — the whole point of replacing the two-read guard (item 7).
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].name).toBe("account_setup_state");
    // Current versions come from the code, not duplicated in SQL.
    expect(rpcCalls[0].args.p_terms_version).toBe(CONSENT_DOCUMENT_VERSIONS.TERMS_OF_USE);
    expect(rpcCalls[0].args.p_privacy_version).toBe(CONSENT_DOCUMENT_VERSIONS.PRIVACY_NOTICE);
  });
});

describe("withReadyActor refuses a not-set-up account, and the handler never runs", () => {
  // Every FIELD-LEVEL cause collapses to setupReady:false at this boundary.
  const notReady = [
    { label: "missing name", data: { profileNameRequired: true, consentRequired: false, setupReady: false } },
    { label: "missing/superseded consent", data: { profileNameRequired: false, consentRequired: true, setupReady: false } },
    { label: "no readiness row at all", data: null },
  ];

  for (const { label, data } of notReady) {
    it(`${label} → 403 with a typed ACCOUNT_SETUP_REQUIRED reason`, async () => {
      rpcResult = { data, error: null };
      const handler = vi.fn(async () => new Response("ok"));

      const res = await withReadyActor(handler)(request());

      expect(handler).not.toHaveBeenCalled();
      expect(res.status).toBe(403);
      const body = (await res.json()) as {
        ok: boolean;
        error: { code: string; details?: { reason: string } };
      };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("FORBIDDEN");
      expect(body.error.details?.reason).toBe("ACCOUNT_SETUP_REQUIRED");
    });
  }
});

describe("withReadyActor keeps a query fault distinct from a bad credential", () => {
  it("a readiness-query error is 500 INTERNAL, never 401, and the handler never runs", async () => {
    rpcResult = { data: null, error: { message: "db down" } };
    const handler = vi.fn(async () => new Response("ok"));

    const res = await withReadyActor(handler)(request());

    expect(handler).not.toHaveBeenCalled();
    // Not 401: a native client reads 401 as "signed out" and would drop the session.
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INTERNAL");
  });

  it("an unauthenticated caller is 401 BEFORE readiness is ever queried", async () => {
    actorState.result = { ok: false, reason: "MISSING" };
    const handler = vi.fn(async () => new Response("ok"));

    const res = await withReadyActor(handler)(request());

    expect(res.status).toBe(401);
    expect(rpcCalls).toHaveLength(0);
    expect(handler).not.toHaveBeenCalled();
  });
});
