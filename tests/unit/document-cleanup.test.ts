import { beforeEach, describe, expect, it, vi } from "vitest";

interface Op {
  table?: string;
  rpc?: string;
  args?: unknown;
  filters: Record<string, unknown>;
  terminal?: string;
  mutate?: string;
  payload?: unknown;
  select?: string;
  in?: { col: string; vals: unknown };
}

const { admin } = vi.hoisted(() => ({
  admin: { handler: (_op: Op): { data: unknown; error: unknown } => ({ data: null, error: null }) },
}));
const { storage } = vi.hoisted(() => ({ storage: { impl: {} as Record<string, unknown> } }));

function client() {
  const build = (table: string) => {
    const op: Op = { table, filters: {} };
    const b: Record<string, unknown> = {
      select: (c: string) => ((op.select = c), b),
      eq: (c: string, v: unknown) => (((op.filters as Record<string, unknown>)[c] = v), b),
      in: (c: string, v: unknown) => ((op.in = { col: c, vals: v }), b),
      lt: () => b,
      order: () => b,
      limit: () => b,
      update: (p: unknown) => ((op.mutate = "update"), (op.payload = p), b),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(admin.handler({ ...op, terminal: "list" })).then(res, rej),
    };
    return b;
  };
  return { from: (t: string) => build(t) };
}

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => client() }));
vi.mock("@/lib/property/document-storage", () => ({ documentStorage: () => storage.impl }));

import { executePurges, reapStuckDocuments, sweepQuarantine } from "@/lib/property/document-cleanup";

const PROP = "11111111-1111-1111-1111-111111111111";
const D1 = "22222222-2222-2222-2222-222222222222";
const D2 = "33333333-3333-3333-3333-333333333333";
const D3 = "44444444-4444-4444-4444-444444444444";
let calls: string[];

beforeEach(() => {
  calls = [];
  storage.impl = {
    deleteQuarantineObject: vi.fn(async (p: string) => (calls.push(`delQ:${p}`), true)),
    deleteCleanObject: vi.fn(async (p: string) => (calls.push(`delC:${p}`), true)),
    listQuarantine: vi.fn(async () => []),
  };
});

describe("reapStuckDocuments", () => {
  it("is storage-first and status-guarded: delete the object, THEN flip to FAILED", async () => {
    let page = [{ id: D1, object_path: "properties/p/documents/d1/original.pdf", status: "AUTHORISED" }];
    admin.handler = (op) => {
      if (op.table !== "property_documents") return { data: null, error: null };
      if (op.mutate === "update") return (calls.push("update"), { data: [{ id: D1 }], error: null });
      const out = page;
      page = []; // second iteration drains
      return { data: out, error: null };
    };
    const r = await reapStuckDocuments();
    expect(r.reaped).toBe(1);
    // Object removed before the row transitions.
    expect(calls).toEqual(["delQ:properties/p/documents/d1/original.pdf", "update"]);
  });

  it("leaves the row for next run when the object removal fails (never orphans bytes)", async () => {
    storage.impl.deleteQuarantineObject = vi.fn(async () => false);
    let page = [{ id: D1, object_path: "x", status: "SCANNING" }];
    let updated = false;
    admin.handler = (op) => {
      if (op.table !== "property_documents") return { data: null, error: null };
      if (op.mutate === "update") return (updated = true, { data: [], error: null });
      const out = page;
      page = [];
      return { data: out, error: null };
    };
    const r = await reapStuckDocuments();
    expect(r.reaped).toBe(0);
    expect(r.objectFailures).toBe(1);
    expect(updated).toBe(false); // no transition without a successful removal
  });
});

describe("executePurges", () => {
  it("erases BOTH buckets before tombstoning the row", async () => {
    let page = [{ id: D1, object_path: "properties/p/documents/d1/original.pdf" }];
    admin.handler = (op) => {
      if (op.table !== "property_documents") return { data: null, error: null };
      if (op.mutate === "update") return (calls.push("update"), { data: [{ id: D1 }], error: null });
      const out = page;
      page = [];
      return { data: out, error: null };
    };
    const r = await executePurges();
    expect(r.purged).toBe(1);
    // Both objects gone before PURGED.
    expect(calls.indexOf("update")).toBeGreaterThan(calls.indexOf("delC:properties/p/documents/d1/original.pdf"));
    expect(calls.indexOf("update")).toBeGreaterThan(calls.indexOf("delQ:properties/p/documents/d1/original.pdf"));
  });

  it("leaves the row PURGE_REQUESTED when a bucket delete fails (retryable)", async () => {
    storage.impl.deleteCleanObject = vi.fn(async () => false);
    let page = [{ id: D1, object_path: "x" }];
    let updated = false;
    admin.handler = (op) => {
      if (op.table !== "property_documents") return { data: null, error: null };
      if (op.mutate === "update") return (updated = true, { data: [], error: null });
      const out = page;
      page = [];
      return { data: out, error: null };
    };
    const r = await executePurges();
    expect(r.purged).toBe(0);
    expect(r.objectFailures).toBe(1);
    expect(updated).toBe(false);
  });
});

describe("sweepQuarantine", () => {
  it("deletes orphans (no row) and READY leftovers, keeps in-flight objects", async () => {
    const objOf = (d: string) => `properties/${PROP}/documents/${d}/original.pdf`;
    storage.impl.listQuarantine = vi.fn(async (prefix: string) => {
      if (prefix === "properties") return [{ path: `properties/${PROP}`, isFile: false }];
      if (prefix === `properties/${PROP}/documents`) {
        return [D1, D2, D3].map((d) => ({ path: `properties/${PROP}/documents/${d}`, isFile: false }));
      }
      // a document folder → its single object file
      const d = prefix.split("/").pop()!;
      return [{ path: `properties/${PROP}/documents/${d}/original.pdf`, isFile: true }];
    });
    // D1 READY (post-promotion leftover), D2 AUTHORISED (in-flight), D3 absent (orphan)
    let statQueries = 0;
    admin.handler = (op) => {
      if (op.table === "property_documents" && op.in) {
        statQueries++;
        return { data: [{ id: D1, status: "READY" }, { id: D2, status: "AUTHORISED" }], error: null };
      }
      return { data: null, error: null };
    };

    const r = await sweepQuarantine();
    expect(r.examined).toBe(3);
    expect(r.reconciledDeleted).toBe(1); // D1 READY leftover
    expect(r.orphansDeleted).toBe(1); // D3 no row
    // D2 (in-flight) is NOT deleted; D1 and D3 are.
    expect(calls).toContain(`delQ:${objOf(D1)}`);
    expect(calls).toContain(`delQ:${objOf(D3)}`);
    expect(calls).not.toContain(`delQ:${objOf(D2)}`);
    // NO N+1: one batched status query for all objects, not one per object.
    expect(statQueries).toBe(1);
  });
});

describe("bounded batch loops", () => {
  it("the reaper terminates at MAX_ITER when a row cannot be removed (no infinite loop)", async () => {
    // A row that never clears (storage removal always fails) is re-selected every
    // iteration; the MAX_ITER cap stops the loop. objectFailures = 1 row × 10 iters.
    storage.impl.deleteQuarantineObject = vi.fn(async () => false);
    admin.handler = (op) => {
      if (op.table !== "property_documents") return { data: null, error: null };
      if (op.mutate === "update") return { data: [], error: null };
      return { data: [{ id: D1, object_path: "x", status: "AUTHORISED" }], error: null }; // never drains
    };
    const r = await reapStuckDocuments();
    expect(r.reaped).toBe(0);
    expect(r.objectFailures).toBe(10); // MAX_ITER = 10 iterations, bounded
  });
});
