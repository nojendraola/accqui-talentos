import { beforeEach, describe, expect, it, vi } from "vitest";

const { admin } = vi.hoisted(() => ({
  admin: { handler: (_op: unknown): { data: unknown; error: unknown } => ({ data: null, error: null }) },
}));
const { storage } = vi.hoisted(() => ({ storage: { impl: {} as Record<string, unknown> } }));

function client() {
  const build = (table: string) => {
    const op: Record<string, unknown> = { table, filters: {} as Record<string, unknown> };
    const b: Record<string, unknown> = {
      select: (c: string) => ((op.select = c), b),
      eq: (c: string, v: unknown) => (((op.filters as Record<string, unknown>)[c] = v), b),
      update: (p: unknown) => ((op.mutate = "update"), (op.payload = p), b),
      maybeSingle: () => Promise.resolve(admin.handler({ ...op, terminal: "maybeSingle" })),
    };
    return b;
  };
  return { from: (t: string) => build(t), rpc: (name: string, args: unknown) => Promise.resolve(admin.handler({ rpc: name, args })) };
}

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => client() }));
vi.mock("@/lib/property/document-storage", () => ({ documentStorage: () => storage.impl }));

import { applyDocumentScanResult } from "@/lib/property/document-scan";

const DOC = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const PATH = "properties/p/documents/d/original.pdf";
let calls: string[];
let load: unknown;
let cas: unknown;
let reread: unknown;
let rpc: { data: unknown; error: unknown };

beforeEach(() => {
  calls = [];
  load = { id: DOC, status: "SCANNING", object_path: PATH };
  cas = { id: DOC };
  reread = { status: "SCANNING" };
  rpc = { data: { outcome: "READY", document: { id: DOC } }, error: null };
  storage.impl = {
    promoteToClean: vi.fn(async () => (calls.push("promote"), true)),
    deleteQuarantineObject: vi.fn(async () => (calls.push("deleteQuarantine"), true)),
  };
  admin.handler = (op: any) => {
    if (op.rpc === "promote_property_document") return (calls.push("rpc"), rpc);
    if (op.table === "property_documents") {
      if (op.mutate === "update") return (calls.push("cas"), { data: cas, error: null });
      if (op.select === "status") return { data: reread, error: null };
      return { data: load, error: null };
    }
    return { data: null, error: null };
  };
});

describe("applyDocumentScanResult", () => {
  it("CLEAN: copies to clean BEFORE READY, then removes the quarantine copy", async () => {
    const r = await applyDocumentScanResult(DOC, "CLEAN");
    expect(r).toMatchObject({ ok: true, status: "READY", replayed: false });
    // Promotion happens before the DB transition, and cleanup after it.
    expect(calls).toEqual(["promote", "rpc", "deleteQuarantine"]);
  });

  it("CLEAN fails closed if the copy to clean fails — the row is NEVER promoted", async () => {
    (storage.impl.promoteToClean as any) = vi.fn(async () => false);
    const r = await applyDocumentScanResult(DOC, "CLEAN");
    expect(r).toMatchObject({ ok: false, status: 500, reason: "PROMOTE_FAILED" });
    expect(calls).not.toContain("rpc"); // no READY transition attempted
  });

  it("INFECTED: fails closed to REJECTED", async () => {
    const r = await applyDocumentScanResult(DOC, "INFECTED");
    expect(r).toMatchObject({ ok: true, status: "REJECTED", replayed: false });
  });

  it("ERROR (timeout/scanner failure): fails closed to FAILED", async () => {
    const r = await applyDocumentScanResult(DOC, "ERROR");
    expect(r).toMatchObject({ ok: true, status: "FAILED", replayed: false });
  });

  it("a failed replacement (INFECTED) never promotes — so the original stays current", async () => {
    // The original is only superseded inside promote_property_document, which runs
    // only on CLEAN. An INFECTED replacement never calls it, so the original's
    // superseded_by stays null and it remains the visible version.
    const r = await applyDocumentScanResult(DOC, "INFECTED");
    expect(r.ok).toBe(true);
    expect(calls).not.toContain("rpc");
  });

  it("terminal replay: a matching verdict on an already-READY document is a no-op", async () => {
    load = { id: DOC, status: "READY", object_path: PATH };
    const r = await applyDocumentScanResult(DOC, "CLEAN");
    expect(r).toMatchObject({ ok: true, status: "READY", replayed: true });
    expect(calls).not.toContain("promote");
  });

  it("terminal conflict: a CONFLICTING verdict on a committed document is 409", async () => {
    load = { id: DOC, status: "READY", object_path: PATH };
    const r = await applyDocumentScanResult(DOC, "INFECTED");
    expect(r).toMatchObject({ ok: false, status: 409, reason: "CONFLICT" });
  });

  it("returns 404 for an unknown document", async () => {
    load = null;
    const r = await applyDocumentScanResult(DOC, "CLEAN");
    expect(r).toMatchObject({ ok: false, status: 404, reason: "NOT_FOUND" });
  });
});
