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

// ── Mock the three I/O seams: the service-role client, the object store and the
// scanner. The DB rpcs are mocked to return the outcomes the 0043 functions
// produce (the SQL itself is checked by scripts/verify-0042-documents.sql). ────

const { admin } = vi.hoisted(() => ({
  admin: { handler: (_op: Op): { data: unknown; error: unknown } => ({ data: null, error: null }) },
}));
const { storage } = vi.hoisted(() => ({ storage: { impl: {} as Record<string, unknown> } }));
const { scanner } = vi.hoisted(() => ({ scanner: { impl: {} as Record<string, unknown> } }));

function client() {
  const build = (table: string) => {
    const op: Op = { table, filters: {} };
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
    rpc: (name: string, args: unknown) => Promise.resolve(admin.handler({ rpc: name, args, filters: {} })),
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
  listDocuments,
  supersedeDocument,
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
    visibility_tenancy_id: "ten-1",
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
  docList: unknown[];
  cas: unknown | null;
  rpc: Record<string, { data: unknown; error: unknown }>;
  updates: Array<{ payload: Record<string, unknown>; filters: Record<string, unknown> }>;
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
    active: [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, can_manage: false, tenancy_id: "ten-1" }],
    viewer: [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, tenancy_id: "ten-1" }],
    owner: { id: OCC },
    doc: null,
    docList: [],
    cas: { id: DOC },
    rpc: {},
    updates: [],
  };
  admin.handler = (op) => {
    if (op.rpc) return db.rpc[op.rpc] ?? { data: null, error: null };
    if (op.table === "property_occupancies") {
      if (op.filters.status === "ACTIVE") return { data: db.active, error: null };
      if (op.select === "tenancy_id") return { data: { tenancy_id: null }, error: null };
      if (op.filters.user_id && op.filters.id) return { data: db.owner, error: null };
      return { data: db.viewer, error: null };
    }
    if (op.table === "tenancies") return { data: null, error: null };
    if (op.table === "property_documents") {
      if (op.mutate === "update") {
        db.updates.push({ payload: (op.payload ?? {}) as Record<string, unknown>, filters: op.filters });
        return { data: db.cas, error: null };
      }
      if (op.terminal === "maybeSingle" || op.terminal === "single") return { data: db.doc, error: null };
      return { data: db.docList, error: null };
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

  it("fails closed with SHARED_SCOPE_UNAVAILABLE when the ACTIVE occupancy has no tenancy", async () => {
    db.active = [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, can_manage: false, tenancy_id: null }];
    const r = await authorizeDocumentUpload(USER, PROP, goodInput);
    expect(r).toMatchObject({ ok: false, reason: "SHARED_SCOPE_UNAVAILABLE" });
  });

  it("PRIVATE needs no tenancy scope (uploader-only)", async () => {
    db.active = [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, can_manage: false, tenancy_id: null }];
    db.rpc.authorize_property_document = {
      data: { outcome: "CREATED", document: docRow({ visibility_snapshot: "PRIVATE", visibility_tenancy_id: null, subject_occupancy_id: OCC }) },
      error: null,
    };
    const r = await authorizeDocumentUpload(USER, PROP, { ...goodInput, visibility: "PRIVATE" as const });
    expect(r.ok).toBe(true);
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
    storage.impl.statQuarantineObject = vi.fn(async () => ({ sizeBytes: 10, declaredContentType: null }));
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
    storage.impl.readQuarantineObject = vi.fn(async () => Buffer.concat([PDF, Buffer.alloc(26 * 1024 * 1024)]));
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "FILE_TOO_LARGE" });
  });

  it("commits, transitions to SCANNING and enqueues exactly one scan", async () => {
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: true, data: { status: "SCANNING" } });
    expect(scanner.impl.enqueue).toHaveBeenCalledTimes(1);
  });

  it("FAILS CLOSED when the scanner is unavailable — never promotes", async () => {
    scanner.impl.enqueue = vi.fn(async () => ({ ok: false, reason: "SCANNER_UNAVAILABLE" }));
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
    db.viewer = [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, tenancy_id: "ten-1" }];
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

  it("withdraws a REJECTED document", async () => {
    db.doc = docRow({ status: "REJECTED", supersedes_document_id: null });
    const r = await withdrawDocument(USER, DOC);
    expect(r).toMatchObject({ ok: true, data: { status: "PURGE_REQUESTED" } });
  });

  it("refuses a non-owner", async () => {
    db.doc = docRow({ status: "READY", supersedes_document_id: null });
    db.owner = null;
    const r = await withdrawDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "FORBIDDEN" });
  });

  it("REVIVES the original when a replacement is withdrawn (clears the predecessor pointer)", async () => {
    db.doc = docRow({ status: "READY", supersedes_document_id: "prev-doc-id" });
    const r = await withdrawDocument(USER, DOC);
    expect(r.ok).toBe(true);
    const revive = db.updates.find((u) => u.filters.id === "prev-doc-id");
    expect(revive).toBeDefined();
    expect(revive!.payload.superseded_by_document_id).toBeNull();
    expect(revive!.payload.superseded_at).toBeNull();
  });
});

describe("authorize + finalize quota (declared then actual)", () => {
  it("authorize QUOTA_TOTAL → QUOTA_TOTAL_EXCEEDED", async () => {
    db.rpc.authorize_property_document = { data: { outcome: "QUOTA_TOTAL", used: 1, limit: 1 }, error: null };
    const r = await authorizeDocumentUpload(USER, PROP, goodInput);
    expect(r).toMatchObject({ ok: false, reason: "QUOTA_TOTAL_EXCEEDED" });
  });

  it("finalize QUOTA_TOTAL (actual bytes over the ceiling) → QUOTA_TOTAL_EXCEEDED", async () => {
    db.doc = docRow();
    db.rpc.finalize_property_document = { data: { outcome: "QUOTA_TOTAL" }, error: null };
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: false, reason: "QUOTA_TOTAL_EXCEEDED" });
  });

  it("finalize is idempotent on ALREADY_FINALISED", async () => {
    db.doc = docRow();
    db.rpc.finalize_property_document = { data: { outcome: "ALREADY_FINALISED", document: docRow({ status: "SCANNING" }) }, error: null };
    const r = await finalizeDocument(USER, DOC);
    expect(r).toMatchObject({ ok: true, data: { status: "SCANNING" } });
  });
});

describe("supersedeDocument", () => {
  beforeEach(() => {
    db.doc = { id: DOC, property_id: PROP, uploaded_by_occupancy_id: OCC, status: "READY", superseded_by_document_id: null };
    db.rpc.authorize_property_document = { data: { outcome: "CREATED", document: docRow() }, error: null };
  });

  it("authorises a replacement for a current READY original", async () => {
    const r = await supersedeDocument(USER, DOC, goodInput);
    expect(r.ok).toBe(true);
  });

  it("refuses when the original is not found", async () => {
    db.doc = null;
    const r = await supersedeDocument(USER, DOC, goodInput);
    expect(r).toMatchObject({ ok: false, reason: "SUPERSEDE_NOT_FOUND" });
  });

  it("refuses to replace an ALREADY-superseded original (no duplicate current version)", async () => {
    db.doc = { id: DOC, property_id: PROP, uploaded_by_occupancy_id: OCC, status: "READY", superseded_by_document_id: "newer" };
    const r = await supersedeDocument(USER, DOC, goodInput);
    expect(r).toMatchObject({ ok: false, reason: "SUPERSEDE_NOT_READY" });
  });
});

describe("listDocuments", () => {
  it("returns only READY, visible documents (visibility filter mirrors the count)", async () => {
    db.docList = [
      docRow({ id: "vis", status: "READY", visibility_snapshot: "SHARED", access_window_start: "2026-01-01", access_window_end: null }),
      docRow({ id: "hidden", status: "READY", visibility_snapshot: "SHARED", access_window_start: "2020-01-01", access_window_end: "2020-06-30" }),
    ];
    db.viewer = [{ id: OCC, status: "ACTIVE", starts_on: "2026-01-01", ends_on: null, tenancy_id: "ten-1" }];
    const r = await listDocuments(USER, PROP);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.documents.map((d) => d.id)).toEqual(["vis"]);
  });
});

describe("all renter endpoints fail closed when disabled", () => {
  beforeEach(() => {
    delete process.env.PROPERTY_MOVE_IN_DOCUMENTS_ENABLED;
  });
  it("finalize / download / summary / list / withdraw all refuse DOCUMENTS_DISABLED", async () => {
    expect(await finalizeDocument(USER, DOC)).toMatchObject({ ok: false, reason: "DOCUMENTS_DISABLED" });
    expect(await getDocumentDownload(USER, DOC)).toMatchObject({ ok: false, reason: "DOCUMENTS_DISABLED" });
    expect(await getDocumentSummary(USER, PROP)).toMatchObject({ ok: false, reason: "DOCUMENTS_DISABLED" });
    expect(await listDocuments(USER, PROP)).toMatchObject({ ok: false, reason: "DOCUMENTS_DISABLED" });
    expect(await withdrawDocument(USER, DOC)).toMatchObject({ ok: false, reason: "DOCUMENTS_DISABLED" });
  });
});
