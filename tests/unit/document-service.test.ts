import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Mock the three I/O seams: the service-role client, the object store and the
// scanner. The DB rpcs are mocked to return the outcomes the 0043 functions
// produce (the SQL itself is checked by scripts/verify-0042-documents.sql). ────

const { admin } = vi.hoisted(() => ({
  admin: { handler: (_op: unknown): { data: unknown; error: unknown } => ({ data: null, error: null }) },
}));
const { storage } = vi.hoisted(() => ({ storage: { impl: {} as Record<string, unknown> } }));
const { scanner } = vi.hoisted(() => ({ scanner: { impl: {} as Record<string, unknown> } }));

function client() {
  const build = (table: string) => {
    const op: Record<string, unknown> = { table, filters: {} as Record<string, unknown> };
    const b: Record<string, unknown> = {
      select: (cols: string) => ((op.select = cols), b),
      eq: (c: string, v: unknown) => (((op.filters as Record<string, unknown>)[c] = v), b),
      is: (c: string, v: unknown) => (((op.filters as Record<string, unknown>)[c] = v), b),
      in: (c: string, v: unknown) => ((op.in = { col: c, vals: v }), b),
      lt: () => b,
      gt: () => b,
      order: () => b,
      limit: () => b,
      update: (p: unknown) => ((op.mutate = "update"), (op.payload = p), b),
      maybeSingle: () => Promise.resolve(admin.handler({ ...op, terminal: "maybeSingle" })),
      single: () => Promise.resolve(admin.handler({ ...op, terminal: "single" })),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(admin.handler({ ...op, terminal: "list" })).then(res, rej),
    };
    return b;
  };
  return {
    from: (t: string) => build(t),
    rpc: (name: string, args: unknown) => Promise.resolve(admin.handler({ rpc: name, args })),
  };
}

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => client() }));
vi.mock("@/lib/property/document-storage", () => ({ documentStorage: () => storage.impl }));
vi.mock("@/lib/property/document-scanner", () => ({ documentScanner: () => scanner.impl }));

import {
  authorizeDocumentUpload,
  finalizeDocument,
  getDocumentDownload,
  getDocumentSummary,
  withdrawDocument,
} from "@/lib/property/document-service";

const PDF = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]); // %PDF-1
const OCC = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const PROP = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const DOC = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const USER = "user-1";

function docRow(over: Record<string, unknown> = {}) {
  return {
    id: DOC,
    property_id: PROP,
    uploaded_by_occupancy_id: OCC,
    status: "AUTHORISED",
    object_path: `properties/${PROP}/documents/${DOC}/original.pdf`,
    mime_type: "application/pdf",
    finalisation_deadline: "2099-01-01T00:00:00Z",
    visibility_snapshot: "SHARED",
    subject_occupancy_id: null,
    superseded_by_document_id: null,
    access_window_start: "2026-01-01",
    access_window_end: null,
    ...over,
  };
}

// A default DB state each test tweaks.
type Db = {
  active: unknown[];
  viewer: unknown[];
  owner: unknown | null;
  doc: unknown | null;
  cas: unknown | null;
  rpc: Record<string, { data: unknown; error: unknown }>;
};
let db: Db;

beforeEach(() => {
  process.env.PROPERTY_MOVE_IN_DOCUMENTS_ENABLED = "true";
  storage.impl = {
    statQuarantineObject: vi.fn(async () => null),
    createUploadAuthorization: vi.fn(async () => ({
      provider: "SUPABASE",
      bucket: "property-documents-quarantine",
      path: `properties/${PROP}/documents/${DOC}/original.pdf`,
      token: "tok",
      signedUrl: "https://x/y",
    })),
    readQuarantineObject: vi.fn(async () => PDF),
    createCleanReadAuthorization: vi.fn(async () => "https://clean/url"),
  };
  scanner.impl = { available: true, enqueue: vi.fn(async () => ({ ok: true })) };
  db = {
    active: [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, can_manage: false }],
    viewer: [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, tenancy_id: null }],
    owner: { id: OCC },
    doc: null,
    cas: { id: DOC },
    rpc: {},
  };
  admin.handler = (op: any) => {
    if (op.rpc) return db.rpc[op.rpc] ?? { data: null, error: null };
    if (op.table === "property_occupancies") {
      if (op.filters.status === "ACTIVE") return { data: db.active, error: null };
      if (op.select === "tenancy_id") return { data: { tenancy_id: null }, error: null };
      if (op.filters.user_id && op.filters.id) return { data: db.owner, error: null };
      return { data: db.viewer, error: null };
    }
    if (op.table === "tenancies") return { data: null, error: null };
    if (op.table === "property_documents") {
      if (op.mutate === "update") return { data: db.cas, error: null };
      if (op.terminal === "maybeSingle" || op.terminal === "single") return { data: db.doc, error: null };
      return { data: Array.isArray(db.doc) ? db.doc : [], error: null };
    }
    return { data: null, error: null };
  };
});

const goodInput = {
  documentType: "TENANCY_AGREEMENT" as const,
  source: "RENTER_UPLOAD" as const,
  visibility: "SHARED" as const,
  mimeType: "application/pdf" as const,
  declaredSizeBytes: 1000,
  idempotencyKey: "idem-doc-0001",
};

describe("authorizeDocumentUpload", () => {
  it("fails closed when Documents is disabled", async () => {
    delete process.env.PROPERTY_MOVE_IN_DOCUMENTS_ENABLED;
    const r = await authorizeDocumentUpload(USER, PROP, goodInput);
    expect(r).toMatchObject({ ok: false, reason: "DOCUMENTS_DISABLED" });
  });

  it("refuses when the caller has no ACTIVE occupancy", async () => {
    db.active = [];
    const r = await authorizeDocumentUpload(USER, PROP, goodInput);
    expect(r).toMatchObject({ ok: false, reason: "NO_AUTHORITY" });
  });

  it("fails closed on an AMBIGUOUS occupancy (two ACTIVE stints)", async () => {
    db.active = [{ id: "o1", status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, can_manage: false },
                 { id: "o2", status: "ACTIVE", starts_on: "2026-02-01", ends_on: null, can_manage: false }];
    const r = await authorizeDocumentUpload(USER, PROP, goodInput);
    expect(r).toMatchObject({ ok: false, reason: "OCCUPANCY_AMBIGUOUS" });
  });

  it("rejects a missing OTHER title before any DB write", async () => {
    const r = await authorizeDocumentUpload(USER, PROP, { ...goodInput, documentType: "OTHER" as const });
    expect(r).toMatchObject({ ok: false, reason: "TITLE_REQUIRED" });
  });

  it("maps the quota outcome to QUOTA_ACTIVE_EXCEEDED", async () => {
    db.rpc.authorize_property_document = { data: { outcome: "QUOTA_ACTIVE", active: 100, limit: 100 }, error: null };
    const r = await authorizeDocumentUpload(USER, PROP, goodInput);
    expect(r).toMatchObject({ ok: false, reason: "QUOTA_ACTIVE_EXCEEDED" });
  });

  it("returns an upload target on CREATED", async () => {
    db.rpc.authorize_property_document = {
      data: { outcome: "CREATED", document: docRow({ upload_expires_at: "t1", finalisation_deadline: "t2" }) },
      error: null,
    };
    const r = await authorizeDocumentUpload(USER, PROP, goodInput);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.documentId).toBe(DOC);
      expect(r.data.upload?.signedUrl).toBe("https://x/y");
    }
  });

  it("returns alreadyUploaded on an idempotent replay whose bytes exist", async () => {
    db.rpc.authorize_property_document = { data: { outcome: "REPLAYED", document: docRow() }, error: null };
    (storage.impl.statQuarantineObject as any) = vi.fn(async () => ({ sizeBytes: 10, declaredContentType: null }));
    const r = await authorizeDocumentUpload(USER, PROP, goodInput);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.alreadyUploaded).toBe(true);
      expect(r.data.upload).toBeUndefined();
    }
  });
});

describe("finalizeDocument", () => {
  beforeEach(() => {
    db.doc = docRow();
    db.rpc.finalize_property_document = { data: { outcome: "COMMITTED", document: docRow({ status: "UPLOADED" }) }, error: null };
  });

  it("refuses a non-owner (authority before any byte read)", async () => {
    db.owner = null; // isDocumentOwner → false
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "FORBIDDEN" });
  });

  it("rejects a MIME mismatch between the sniffed bytes and the declaration", async () => {
    db.doc = docRow({ mime_type: "image/png" }); // declared png, but bytes are PDF
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "UNSUPPORTED_MIME" });
  });

  it("rejects bytes over the size limit", async () => {
    (storage.impl.readQuarantineObject as any) = vi.fn(async () => Buffer.concat([PDF, Buffer.alloc(26 * 1024 * 1024)]));
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "FILE_TOO_LARGE" });
  });

  it("commits, transitions to SCANNING and enqueues exactly one scan", async () => {
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: true, data: { status: "SCANNING" } });
    expect(scanner.impl.enqueue).toHaveBeenCalledTimes(1);
  });

  it("FAILS CLOSED when the scanner is unavailable — never promotes", async () => {
    (scanner.impl.enqueue as any) = vi.fn(async () => ({ ok: false, reason: "SCANNER_UNAVAILABLE" }));
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "SCAN_UNAVAILABLE" });
  });

  it("is idempotent — a document already SCANNING returns its state", async () => {
    db.doc = docRow({ status: "SCANNING" });
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: true, data: { status: "SCANNING" } });
    expect(scanner.impl.enqueue).not.toHaveBeenCalled();
  });

  it("refuses when the finalisation window has closed", async () => {
    db.doc = docRow({ finalisation_deadline: "2000-01-01T00:00:00Z" });
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "WINDOW_CLOSED" });
  });
});

describe("getDocumentDownload", () => {
  it("denies before READY to the owner with NOT_READY (not an oracle to others)", async () => {
    db.doc = docRow({ status: "SCANNING" });
    db.viewer = []; // not visible via RLS (not READY anyway)
    db.owner = { id: OCC }; // but the caller IS the uploader
    const r = await getDocumentDownload(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "NOT_READY" });
  });

  it("returns NOT_FOUND for a non-owner who cannot see it", async () => {
    db.doc = docRow({ status: "SCANNING" });
    db.viewer = [];
    db.owner = null;
    const r = await getDocumentDownload(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "NOT_FOUND" });
  });

  it("mints a short-lived URL for a READY, visible document", async () => {
    db.doc = docRow({ status: "READY", ready_at: "2026-05-01T00:00:00Z" });
    db.viewer = [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, tenancy_id: null }];
    const r = await getDocumentDownload(USER, DOC);
    expect(r).toMatchObject({ ok: true, data: { url: "https://clean/url", expiresInSeconds: 300 } });
  });
});

describe("getDocumentSummary", () => {
  it("returns a real zero when the aggregate yields no row", async () => {
    db.rpc.viewer_visible_document_count = { data: [], error: null };
    const r = await getDocumentSummary(USER, PROP);
    expect(r).toMatchObject({ ok: true, data: { count: 0 } });
  });

  it("returns the DB-computed count", async () => {
    db.rpc.viewer_visible_document_count = { data: [{ property_id: PROP, document_count: 4 }], error: null };
    const r = await getDocumentSummary(USER, PROP);
    expect(r).toMatchObject({ ok: true, data: { count: 4 } });
  });

  it("becomes READ_FAILED on a query fault — NEVER a fabricated zero", async () => {
    db.rpc.viewer_visible_document_count = { data: null, error: { message: "boom" } };
    const r = await getDocumentSummary(USER, PROP);
    expect(r).toMatchObject({ ok: false, reason: "READ_FAILED" });
  });
});

describe("withdrawDocument", () => {
  it("is idempotent when already PURGE_REQUESTED", async () => {
    db.doc = docRow({ status: "PURGE_REQUESTED" });
    const r = await withdrawDocument(USER, DOC);
    expect(r).toMatchObject({ ok: true, data: { status: "PURGE_REQUESTED" } });
  });

  it("moves a READY document to PURGE_REQUESTED", async () => {
    db.doc = docRow({ status: "READY" });
    const r = await withdrawDocument(USER, DOC);
    expect(r).toMatchObject({ ok: true, data: { status: "PURGE_REQUESTED" } });
  });

  it("refuses to withdraw an in-flight document", async () => {
    db.doc = docRow({ status: "SCANNING" });
    const r = await withdrawDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "NOT_WITHDRAWABLE" });
  });
});
