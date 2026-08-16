// The consent WRITE path across the TS↔SQL boundary, with the client mocked.
//
// ── WHAT ONLY THIS LAYER CAN PROVE ─────────────────────────────────────────
// `consent.test.ts` proves the pure rules; the ephemeral Postgres harness
// proves the function. Between them sits the CONTRACT: the exact JSON the route
// hands `record_consents_idempotent`, and how it reads back the outcome. A
// mismatch here (camelCase `documentVersion` where the function's
// `jsonb_to_recordset` reads `document_version`, or an outcome mapped to the
// wrong reason) is invisible to both other layers — the SQL passes on its own
// inputs, the pure tests never build the payload. So the RPC client is mocked
// and every argument and every outcome mapping is asserted.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

import {
  type ConsentDecision,
  type ConsentType,
  canonicalConsentRequest,
  currentVersionFor,
} from "@/lib/account/consent";

// Hoisted: the mock factory is lifted above the imports, so the spy must be too.
const { adminSpy } = vi.hoisted(() => ({ adminSpy: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: adminSpy }));

import {
  CONSENT_OPERATION,
  getConsentStatusFor,
  recordConsents,
} from "@/lib/account/consent-store";

interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}
type ConsentPayloadRow = { type: ConsentType; decision: ConsentDecision; document_version: string | null };

let rpcCalls: RpcCall[];
let rpcResult: { data: unknown; error: unknown };
let queryResult: { data: unknown; error: unknown };
let lastQuery: { table?: string; eq?: [string, unknown]; order?: [string, unknown] };
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  rpcCalls = [];
  rpcResult = { data: null, error: null };
  queryResult = { data: [], error: null };
  lastQuery = {};
  // The read path is a thenable builder; `.order(...)` is the terminal await.
  const queryChain = {
    select: () => queryChain,
    eq: (col: string, val: unknown) => ((lastQuery.eq = [col, val]), queryChain),
    order: (col: string, opts: unknown) => ((lastQuery.order = [col, opts]), Promise.resolve(queryResult)),
  };
  adminSpy.mockReset();
  adminSpy.mockReturnValue({
    rpc: (name: string, args: Record<string, unknown>) => (
      rpcCalls.push({ name, args }), Promise.resolve(rpcResult)
    ),
    from: (table: string) => ((lastQuery.table = table), queryChain),
  });
  // The store logs on the error paths under test; keep the run quiet.
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
});

const KEY = "idem-key-abcd1234";

describe("recordConsents hands the SQL function exactly the shape it reads", () => {
  it("sends snake_case document_version (never camelCase) at the server-resolved version", async () => {
    rpcResult = { data: { outcome: "CREATED", data: { consents: [] } }, error: null };

    await recordConsents(
      "11111111-1111-1111-1111-111111111111",
      [
        { type: "TERMS_OF_USE", decision: "GRANTED" },
        { type: "PRIVACY_NOTICE", decision: "GRANTED" },
        { type: "PRODUCT_UPDATES", decision: "WITHDRAWN" },
      ],
      KEY,
    );

    expect(rpcCalls).toHaveLength(1);
    const call = rpcCalls[0];
    expect(call.name).toBe("record_consents_idempotent");
    expect(call.args.p_operation).toBe(CONSENT_OPERATION);
    expect(call.args.p_idempotency_key).toBe(KEY);

    const consents = call.args.p_consents as ConsentPayloadRow[];
    for (const c of consents) {
      // The exact bug the SQL cannot see: a camelCase key would read as NULL in
      // jsonb_to_recordset and violate user_consents_version_coherent.
      expect(c).toHaveProperty("document_version");
      expect(c).not.toHaveProperty("documentVersion");
    }
    // The client never chose the version — it is the current pinned one.
    expect(consents.find((c) => c.type === "TERMS_OF_USE")?.document_version).toBe(
      currentVersionFor("TERMS_OF_USE"),
    );
    // The unversioned marketing consent carries an explicit null, not a version.
    expect(consents.find((c) => c.type === "PRODUCT_UPDATES")?.document_version).toBeNull();
  });

  it("computes p_request_hash as the real SHA-256 of the canonical (type,decision,version) set", async () => {
    rpcResult = { data: { outcome: "CREATED", data: { consents: [] } }, error: null };

    await recordConsents(
      "11111111-1111-1111-1111-111111111111",
      [{ type: "PRODUCT_UPDATES", decision: "GRANTED" }],
      KEY,
    );

    const call = rpcCalls[0];
    const consents = call.args.p_consents as ConsentPayloadRow[];
    const expected = createHash("sha256")
      .update(
        canonicalConsentRequest(
          consents.map((c) => ({ type: c.type, decision: c.decision, documentVersion: c.document_version })),
        ),
      )
      .digest("hex");
    expect(call.args.p_request_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(call.args.p_request_hash).toBe(expected);
  });

  it("a changed decision under the SAME key produces a DIFFERENT request hash", async () => {
    rpcResult = { data: { outcome: "CREATED", data: { consents: [] } }, error: null };
    const user = "11111111-1111-1111-1111-111111111111";
    await recordConsents(user, [{ type: "PRODUCT_UPDATES", decision: "GRANTED" }], KEY);
    await recordConsents(user, [{ type: "PRODUCT_UPDATES", decision: "WITHDRAWN" }], KEY);
    // Same key + a different body is what the SQL turns into KEY_CONFLICT; the
    // TS side's job is to make the hashes differ so the DB can see the difference.
    expect(rpcCalls[0].args.p_request_hash).not.toBe(rpcCalls[1].args.p_request_hash);
  });
});

describe("recordConsents maps every outcome to its typed result", () => {
  const one = () =>
    recordConsents("11111111-1111-1111-1111-111111111111", [{ type: "PRODUCT_UPDATES", decision: "GRANTED" }], KEY);

  it("CREATED and REPLAYED both return the current status, preserving each version", async () => {
    const rows = [
      { type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: "2026-08-16", decidedAt: "2026-08-16T00:00:00Z" },
      { type: "PRODUCT_UPDATES", decision: "WITHDRAWN", documentVersion: null, decidedAt: "2026-08-16T00:00:00Z" },
    ];
    for (const outcome of ["CREATED", "REPLAYED"] as const) {
      rpcResult = { data: { outcome, data: { consents: rows } }, error: null };
      const res = await one();
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.status.find((s) => s.type === "TERMS_OF_USE")?.documentVersion).toBe("2026-08-16");
        expect(res.status.find((s) => s.type === "PRODUCT_UPDATES")?.documentVersion).toBeNull();
      }
    }
  });

  it("KEY_CONFLICT → KEY_REUSED, CREATION_INCOMPLETE → CREATION_INCOMPLETE, RETRY → RETRYABLE", async () => {
    const table: Array<[string, string]> = [
      ["KEY_CONFLICT", "KEY_REUSED"],
      ["CREATION_INCOMPLETE", "CREATION_INCOMPLETE"],
      ["RETRY", "RETRYABLE"],
    ];
    for (const [outcome, reason] of table) {
      rpcResult = { data: { outcome }, error: null };
      const res = await one();
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe(reason);
    }
  });

  it("a broken RPC is QUERY_FAILED, never a throw", async () => {
    rpcResult = { data: null, error: { message: "boom" } };
    await expect(one()).resolves.toEqual({ ok: false, reason: "QUERY_FAILED" });
  });
});

describe("getConsentStatusFor reads through the current_consents function, never the table", () => {
  it("calls current_consents(p_user_id) and maps its wire-shape rows through", async () => {
    // The function already returns the wire shape and already ordered latest-per-
    // type by event_sequence (proven in the SQL harness); the store just maps it.
    rpcResult = {
      data: [
        { type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: "2026-08-16", decidedAt: "2026-08-16T00:00:00Z" },
        { type: "PRODUCT_UPDATES", decision: "WITHDRAWN", documentVersion: null, decidedAt: "2026-08-16T00:00:00Z" },
      ],
      error: null,
    };

    const res = await getConsentStatusFor("11111111-1111-1111-1111-111111111111");

    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].name).toBe("current_consents");
    expect(rpcCalls[0].args).toEqual({ p_user_id: "11111111-1111-1111-1111-111111111111" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.status.find((s) => s.type === "TERMS_OF_USE")?.documentVersion).toBe("2026-08-16");
      expect(res.status.find((s) => s.type === "PRODUCT_UPDATES")?.documentVersion).toBeNull();
    }
  });

  it("never touches the table directly — no .from('user_consents') (0040 revokes it)", async () => {
    rpcResult = { data: [], error: null };
    await getConsentStatusFor("11111111-1111-1111-1111-111111111111");
    // The stub records any .from() table in lastQuery.table; it must stay unset.
    expect(lastQuery.table).toBeUndefined();
  });

  it("a broken read is QUERY_FAILED", async () => {
    rpcResult = { data: null, error: { message: "down" } };
    const res = await getConsentStatusFor("11111111-1111-1111-1111-111111111111");
    expect(res).toEqual({ ok: false, reason: "QUERY_FAILED" });
  });
});
