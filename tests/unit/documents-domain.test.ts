import { describe, expect, it } from "vitest";

import {
  canTransitionDocumentStatus,
  checkDocumentSize,
  deriveAccessWindow,
  documentLimits,
  documentObjectPath,
  extForDocumentMime,
  isDocumentsEnabled,
  sniffDocumentMime,
  validateDocumentTitle,
} from "@/lib/property/documents";

// The pure Documents rules — flag, MIME sniffing, object path, size, title, window
// derivation, quotas and the status machine. No I/O; these are the invariants the
// service and the DB guard both lean on, pinned so a change fails a test.

describe("isDocumentsEnabled", () => {
  it("fails closed on anything but the literal 'true'", () => {
    expect(isDocumentsEnabled({ PROPERTY_MOVE_IN_DOCUMENTS_ENABLED: "true" })).toBe(true);
    expect(isDocumentsEnabled({ PROPERTY_MOVE_IN_DOCUMENTS_ENABLED: "TRUE" })).toBe(false);
    expect(isDocumentsEnabled({ PROPERTY_MOVE_IN_DOCUMENTS_ENABLED: "1" })).toBe(false);
    expect(isDocumentsEnabled({})).toBe(false);
  });
});

describe("sniffDocumentMime", () => {
  it("identifies PDF, JPEG and PNG from their leading bytes", () => {
    expect(sniffDocumentMime(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe("application/pdf");
    expect(sniffDocumentMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffDocumentMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
  });
  it("returns null for an unknown or truncated signature (a rejection at finalisation)", () => {
    expect(sniffDocumentMime(Buffer.from("GIF89a"))).toBeNull();
    expect(sniffDocumentMime(Buffer.from([0x25, 0x50]))).toBeNull(); // truncated %P
    expect(sniffDocumentMime(Buffer.alloc(0))).toBeNull();
  });
});

describe("documentObjectPath", () => {
  const p = "11111111-1111-1111-1111-111111111111";
  const d = "22222222-2222-2222-2222-222222222222";
  it("builds a server-chosen key from validated UUIDs", () => {
    expect(documentObjectPath({ propertyId: p, documentId: d, mime: "application/pdf" })).toBe(
      `properties/${p}/documents/${d}/original.pdf`,
    );
    expect(extForDocumentMime("image/jpeg")).toBe("jpg");
    expect(extForDocumentMime("image/png")).toBe("png");
  });
  it("throws on a non-UUID so traversal is unrepresentable", () => {
    expect(() => documentObjectPath({ propertyId: "../etc", documentId: d, mime: "application/pdf" })).toThrow();
    expect(() => documentObjectPath({ propertyId: p, documentId: "x", mime: "application/pdf" })).toThrow();
  });
});

describe("checkDocumentSize", () => {
  it("rejects empty and over-limit, accepts within", () => {
    expect(checkDocumentSize(0, 100)).toEqual({ ok: false, code: "EMPTY" });
    expect(checkDocumentSize(-1, 100)).toEqual({ ok: false, code: "EMPTY" });
    expect(checkDocumentSize(101, 100)).toEqual({ ok: false, code: "TOO_LARGE" });
    expect(checkDocumentSize(100, 100)).toEqual({ ok: true });
  });
});

describe("validateDocumentTitle", () => {
  it("requires a title for OTHER and trims it", () => {
    expect(validateDocumentTitle("OTHER", "  My note  ")).toEqual({ ok: true, title: "My note" });
    expect(validateDocumentTitle("OTHER", "   ")).toEqual({ ok: false, code: "TITLE_REQUIRED" });
    expect(validateDocumentTitle("OTHER", null)).toEqual({ ok: false, code: "TITLE_REQUIRED" });
  });
  it("makes a title optional for a typed category", () => {
    expect(validateDocumentTitle("TENANCY_AGREEMENT", null)).toEqual({ ok: true, title: null });
    expect(validateDocumentTitle("TENANCY_AGREEMENT", "  ")).toEqual({ ok: true, title: null });
  });
  it("rejects an over-long title", () => {
    expect(validateDocumentTitle("OTHER", "a".repeat(201))).toEqual({ ok: false, code: "TITLE_TOO_LONG" });
  });
});

describe("deriveAccessWindow", () => {
  it("prefers the tenancy period (the household window)", () => {
    expect(
      deriveAccessWindow({
        occupancyStart: "2026-03-01",
        occupancyEnd: null,
        tenancyStart: "2026-01-01",
        tenancyEnd: "2026-12-31",
      }),
    ).toEqual({ start: "2026-01-01", end: "2026-12-31" });
  });
  it("falls back to the occupancy period when the tenancy has no dates", () => {
    expect(
      deriveAccessWindow({
        occupancyStart: "2026-03-01",
        occupancyEnd: null,
        tenancyStart: null,
        tenancyEnd: null,
      }),
    ).toEqual({ start: "2026-03-01", end: null });
  });
});

describe("documentLimits", () => {
  it("defaults to 25MB / 100 / 1GB", () => {
    expect(documentLimits({})).toEqual({
      maxBytes: 25 * 1024 * 1024,
      maxActive: 100,
      maxTotalBytes: 1024 * 1024 * 1024,
    });
  });
  it("reads overrides but clamps maxBytes to the schema ceiling", () => {
    const limits = documentLimits({
      PROPERTY_DOCUMENTS_MAX_BYTES: String(999 * 1024 * 1024),
      PROPERTY_DOCUMENTS_MAX_ACTIVE: "10",
      PROPERTY_DOCUMENTS_MAX_TOTAL_BYTES: "5000",
    });
    expect(limits.maxBytes).toBe(25 * 1024 * 1024); // clamped, not 999MB
    expect(limits.maxActive).toBe(10);
    expect(limits.maxTotalBytes).toBe(5000);
  });
  it("ignores a non-positive or non-integer override", () => {
    expect(documentLimits({ PROPERTY_DOCUMENTS_MAX_ACTIVE: "0" }).maxActive).toBe(100);
    expect(documentLimits({ PROPERTY_DOCUMENTS_MAX_ACTIVE: "nope" }).maxActive).toBe(100);
  });
});

describe("canTransitionDocumentStatus", () => {
  it("mirrors the DB guard's machine", () => {
    expect(canTransitionDocumentStatus("AUTHORISED", "UPLOADED")).toBe(true);
    expect(canTransitionDocumentStatus("UPLOADED", "SCANNING")).toBe(true);
    expect(canTransitionDocumentStatus("SCANNING", "READY")).toBe(true);
    expect(canTransitionDocumentStatus("SCANNING", "REJECTED")).toBe(true);
    expect(canTransitionDocumentStatus("READY", "PURGE_REQUESTED")).toBe(true);
    expect(canTransitionDocumentStatus("PURGE_REQUESTED", "PURGED")).toBe(true);
  });
  it("refuses illegal jumps (including READY back to a processing state)", () => {
    expect(canTransitionDocumentStatus("AUTHORISED", "READY")).toBe(false);
    expect(canTransitionDocumentStatus("UPLOADED", "READY")).toBe(false);
    expect(canTransitionDocumentStatus("READY", "SCANNING")).toBe(false);
    expect(canTransitionDocumentStatus("PURGED", "READY")).toBe(false);
  });
});
