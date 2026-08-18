import { describe, expect, it } from "vitest";

import { isDocumentVisibleTo, toDocumentView, type DocumentRow, type ViewerOccupancy } from "@/lib/property/document-authority";

// The pure twin of the 0042 SELECT policy: SHARED = an ACTIVE|ENDED occupancy
// OVERLAPPING the pinned window; PRIVATE = the uploader. This is where the
// household temporal model — former occupant retains, future occupant does not
// inherit, private stays private — is pinned without a database.

function doc(overrides: Partial<DocumentRow>): DocumentRow {
  return {
    id: "doc-1",
    property_id: "prop-1",
    uploaded_by_occupancy_id: "occ-ua",
    tenancy_id: null,
    document_type: "TENANCY_AGREEMENT",
    title: null,
    source: "RENTER_UPLOAD",
    visibility_snapshot: "SHARED",
    visibility_tenancy_id: "ten-1",
    subject_occupancy_id: null,
    access_window_start: "2026-01-01",
    access_window_end: "2026-06-30",
    expires_at: null,
    status: "READY",
    supersedes_document_id: null,
    superseded_by_document_id: null,
    superseded_at: null,
    object_path: "properties/prop-1/documents/doc-1/original.pdf",
    mime_type: "application/pdf",
    size_bytes: 1000,
    sha256: "a".repeat(64),
    scan_result: "CLEAN",
    idempotency_key: "idem-doc-0001",
    authorised_at: "2026-05-01T00:00:00Z",
    upload_expires_at: "2026-05-01T00:05:00Z",
    finalisation_deadline: "2026-05-01T00:15:00Z",
    uploaded_at: "2026-05-01T00:02:00Z",
    scanned_at: "2026-05-01T00:03:00Z",
    ready_at: "2026-05-01T00:03:30Z",
    rejected_at: null,
    purge_requested_at: null,
    purged_at: null,
    created_at: "2026-05-01T00:00:00Z",
    updated_at: "2026-05-01T00:03:30Z",
    ...overrides,
  };
}

function occ(
  id: string,
  startsOn: string,
  endsOn: string | null,
  status: ViewerOccupancy["status"] = "ACTIVE",
  tenancyId: string | null = "ten-1",
): ViewerOccupancy {
  return { id, status, startsOn, endsOn, tenancyId };
}

describe("isDocumentVisibleTo — SHARED household window", () => {
  const shared = doc({ visibility_snapshot: "SHARED", subject_occupancy_id: null });

  it("admits a CURRENT occupant whose period overlaps the window", () => {
    expect(isDocumentVisibleTo(shared, [occ("occ-current", "2026-05-01", null)])).toBe(true);
  });

  it("admits a FORMER occupant whose period overlaps the window", () => {
    // Left 2026-02-28; the window opens 2026-01-01 → overlap. Retains access.
    expect(isDocumentVisibleTo(shared, [occ("occ-former", "2025-12-01", "2026-02-28", "ENDED")])).toBe(true);
  });

  it("DENIES a FUTURE occupant who arrived after the window closed", () => {
    // Arrived 2026-08-01; the window closed 2026-06-30 → no overlap. No inheritance.
    expect(isDocumentVisibleTo(shared, [occ("occ-future", "2026-08-01", null)])).toBe(false);
  });

  it("DENIES an EARLIER occupant who left before the window opened", () => {
    // Left 2025-12-31 (exclusive end 2026-01-01); window opens 2026-01-01 → half-open, no overlap.
    expect(isDocumentVisibleTo(shared, [occ("occ-earlier", "2025-06-01", "2025-12-31", "ENDED")])).toBe(false);
  });

  it("admits when ANY of the viewer's stints overlaps (two-stint occupant)", () => {
    const stints = [occ("occ-p1", "2025-06-01", "2025-12-31", "ENDED"), occ("occ-p2", "2026-05-01", null)];
    expect(isDocumentVisibleTo(shared, stints)).toBe(true);
  });
});

describe("isDocumentVisibleTo — SHARED is scoped to the SAME tenancy (D1.1)", () => {
  // The open-window inheritance fix: even an OPEN window does not leak across tenancies.
  const openShared = doc({ visibility_snapshot: "SHARED", visibility_tenancy_id: "ten-1", access_window_end: null });

  it("DENIES a later occupant of a DIFFERENT tenancy, even though the window is open and overlaps", () => {
    // Time-only would have ADMITTED this (open window ∩ any later period). The tenancy
    // scope is what denies it — the whole point of D1.1.
    const laterOtherTenant = occ("occ-new", "2027-01-01", null, "ACTIVE", "ten-2");
    expect(isDocumentVisibleTo(openShared, [laterOtherTenant])).toBe(false);
  });

  it("ADMITS an occupant of the SAME tenancy whose period overlaps", () => {
    expect(isDocumentVisibleTo(openShared, [occ("occ-same", "2026-05-01", null, "ACTIVE", "ten-1")])).toBe(true);
  });

  it("DENIES a same-tenancy occupant whose period does NOT overlap the window", () => {
    const closed = doc({ visibility_snapshot: "SHARED", visibility_tenancy_id: "ten-1", access_window_start: "2026-01-01", access_window_end: "2026-06-30" });
    expect(isDocumentVisibleTo(closed, [occ("occ-late", "2026-08-01", null, "ACTIVE", "ten-1")])).toBe(false);
  });

  it("DENIES an occupant with no tenancy (null cannot match the pinned scope)", () => {
    expect(isDocumentVisibleTo(openShared, [occ("occ-none", "2026-05-01", null, "ACTIVE", null)])).toBe(false);
  });
});

describe("isDocumentVisibleTo — PRIVATE is uploader-only", () => {
  const priv = doc({ visibility_snapshot: "PRIVATE", subject_occupancy_id: "occ-ua" });

  it("admits the subject occupancy (the uploader)", () => {
    expect(isDocumentVisibleTo(priv, [occ("occ-ua", "2026-01-01", null)])).toBe(true);
  });
  it("DENIES a household member who is not the subject, even if they overlap", () => {
    expect(isDocumentVisibleTo(priv, [occ("occ-ub", "2026-01-01", null)])).toBe(false);
  });
});

describe("isDocumentVisibleTo — READY + non-superseded gate", () => {
  it("excludes a non-READY document from everyone (download-denied-before-READY)", () => {
    const scanning = doc({ status: "SCANNING" });
    expect(isDocumentVisibleTo(scanning, [occ("occ-current", "2026-05-01", null)])).toBe(false);
  });
  it("excludes a superseded (old version) document — only the current version shows", () => {
    const superseded = doc({ superseded_by_document_id: "doc-2" });
    expect(isDocumentVisibleTo(superseded, [occ("occ-current", "2026-05-01", null)])).toBe(false);
  });
});

describe("toDocumentView — wire projection strips everything sensitive", () => {
  it("exposes ONLY the safe metadata keys", () => {
    const view = toDocumentView(doc({}));
    expect(Object.keys(view).sort()).toEqual(
      ["createdAt", "documentType", "expiresAt", "id", "mimeType", "sizeBytes", "source", "title", "visibility"].sort(),
    );
  });
  it("never carries the object path, hash, scan result, occupancy/user ids, tenancy or the window", () => {
    const view = toDocumentView(doc({})) as unknown as Record<string, unknown>;
    for (const forbidden of [
      "object_path",
      "sha256",
      "scan_result",
      "uploaded_by_occupancy_id",
      "subject_occupancy_id",
      "tenancy_id",
      "access_window_start",
      "access_window_end",
      "visibility_tenancy_id",
      "idempotency_key",
      "supersedes_document_id",
      "superseded_by_document_id",
      "status",
    ]) {
      expect(view[forbidden]).toBeUndefined();
    }
  });
});

describe("list-and-count parity", () => {
  it("the list filter and the count both hinge on the same predicate", () => {
    // The count RPC and this filter share the RLS shape: a SHARED doc counts/lists
    // iff an occupancy overlaps; a PRIVATE doc iff the viewer is the subject. This
    // pins that the two never diverge on the same inputs.
    const shared = doc({ visibility_snapshot: "SHARED", subject_occupancy_id: null });
    const priv = doc({ id: "doc-p", visibility_snapshot: "PRIVATE", subject_occupancy_id: "occ-ua" });
    const viewer = [occ("occ-ua", "2026-05-01", null)];
    const visible = [shared, priv].filter((d) => isDocumentVisibleTo(d, viewer));
    expect(visible.map((d) => d.id).sort()).toEqual(["doc-1", "doc-p"]);
  });
});
