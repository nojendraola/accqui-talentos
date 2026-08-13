// Photo evidence: object paths, the status machine, validation limits, privacy
// pinning and the read rule.

import { describe, expect, it } from "vitest";
import {
  MEDIA_STATUSES,
  PROPERTY_ANALYSIS_MAX_EDGE_PX,
  PROPERTY_EVIDENCE_BUCKET,
  PROPERTY_PHOTO_FINALISATION_GRACE_MINUTES,
  PROPERTY_PHOTO_MAX_BYTES,
  PROPERTY_PHOTO_MAX_EDGE_PX,
  PROPERTY_PHOTO_MAX_PIXELS,
  PROPERTY_PHOTO_MIME,
  PROPERTY_PHOTO_UPLOAD_TTL_MINUTES,
  canTransitionMediaStatus,
  checkPhotoBytes,
  checkPhotoDimensions,
  finalisationWindowOpen,
  isAcceptedPhotoMime,
  isCanonicalSha256,
  isCoherentPrivacySnapshot,
  isPlausibleClientCaptureTime,
  propertyMediaObjectPath,
  uploadWindowOpen,
  type MediaStatus,
} from "@/lib/property/media";
import { canReadPropertyMedia } from "@/lib/property/media-access";

const P = "11111111-1111-4111-8111-111111111111";
const I = "22222222-2222-4222-8222-222222222222";
const M = "33333333-3333-4333-8333-333333333333";
const T0 = new Date("2027-02-05T10:00:00Z");
const MIN = 60_000;

describe("object paths — the client never chooses one", () => {
  it("builds the documented shape from UUIDs only", () => {
    expect(propertyMediaObjectPath({ propertyId: P, inspectionId: I, mediaId: M })).toBe(
      `properties/${P}/inspections/${I}/media/${M}/original.jpg`,
    );
  });

  it("gives each derivative its own key, never overwriting the original", () => {
    const o = propertyMediaObjectPath({ propertyId: P, inspectionId: I, mediaId: M }, "original");
    const t = propertyMediaObjectPath({ propertyId: P, inspectionId: I, mediaId: M }, "thumbnail");
    const a = propertyMediaObjectPath({ propertyId: P, inspectionId: I, mediaId: M }, "analysis");
    expect(new Set([o, t, a]).size).toBe(3);
    expect(t.endsWith("/thumbnail.webp")).toBe(true);
    expect(a.endsWith("/analysis.jpg")).toBe(true);
  });

  it("REFUSES anything that is not a UUID — traversal cannot be expressed", () => {
    const attacks = [
      "../../etc/passwd",
      `${P}/../..`,
      "..",
      "",
      `${P} `,
      "properties/x",
    ];
    for (const bad of attacks) {
      expect(() =>
        propertyMediaObjectPath({ propertyId: bad, inspectionId: I, mediaId: M }),
      ).toThrow();
      expect(() =>
        propertyMediaObjectPath({ propertyId: P, inspectionId: I, mediaId: bad }),
      ).toThrow();
    }
  });

  it("never emits a path containing a traversal segment", () => {
    const path = propertyMediaObjectPath({ propertyId: P, inspectionId: I, mediaId: M });
    expect(path.includes("..")).toBe(false);
    expect(path.startsWith("properties/")).toBe(true);
  });

  it("uses the property bucket, never V1's", () => {
    expect(PROPERTY_EVIDENCE_BUCKET).toBe("property-evidence");
    expect(PROPERTY_EVIDENCE_BUCKET).not.toBe("move-in-photos");
  });
});

describe("status machine", () => {
  it("walks the happy path and no further", () => {
    expect(canTransitionMediaStatus("PENDING_UPLOAD", "UPLOADED")).toBe(true);
    expect(canTransitionMediaStatus("UPLOADED", "FINALISING")).toBe(true);
    expect(canTransitionMediaStatus("FINALISING", "READY")).toBe(true);
    expect(canTransitionMediaStatus("PENDING_UPLOAD", "READY")).toBe(false);
    expect(canTransitionMediaStatus("UPLOADED", "READY")).toBe(false);
  });

  it("NEVER lets READY go back to a processing state", () => {
    // Reopening would unfreeze the provenance columns the trigger has pinned.
    for (const s of ["PENDING_UPLOAD", "UPLOADED", "FINALISING"] as MediaStatus[]) {
      expect(canTransitionMediaStatus("READY", s)).toBe(false);
    }
  });

  it("keeps erasure reachable from READY — immutability is not un-deletability", () => {
    expect(canTransitionMediaStatus("READY", "PURGE_REQUESTED")).toBe(true);
    expect(canTransitionMediaStatus("PURGE_REQUESTED", "PURGED")).toBe(true);
  });

  it("lets READY be quarantined if something is discovered later", () => {
    expect(canTransitionMediaStatus("READY", "QUARANTINED")).toBe(true);
  });

  it("PURGED is terminal", () => {
    for (const s of MEDIA_STATUSES) {
      expect(canTransitionMediaStatus("PURGED", s)).toBe(false);
    }
  });
});

describe("privacy pinning", () => {
  it("SHARED evidence has no subject", () => {
    expect(isCoherentPrivacySnapshot("SHARED", null)).toBe(true);
    expect(isCoherentPrivacySnapshot("SHARED", "occ-a")).toBe(false);
  });

  it("PRIVATE evidence has exactly one subject", () => {
    expect(isCoherentPrivacySnapshot("PRIVATE", "occ-a")).toBe(true);
    expect(isCoherentPrivacySnapshot("PRIVATE", null)).toBe(false);
  });
});

describe("MIME allowlist", () => {
  it("accepts only JPEG, and tolerates parameters and case", () => {
    expect(isAcceptedPhotoMime("image/jpeg")).toBe(true);
    expect(isAcceptedPhotoMime("IMAGE/JPEG")).toBe(true);
    expect(isAcceptedPhotoMime("image/jpeg; charset=binary")).toBe(true);
    expect(PROPERTY_PHOTO_MIME).toBe("image/jpeg");
  });

  it("refuses everything else, especially the document formats", () => {
    for (const m of [
      "image/svg+xml", // script-bearing
      "text/html",
      "application/pdf",
      "image/gif",
      "image/png",
      "image/webp",
      "image/heic",
      "",
      null,
      undefined,
      42,
    ]) {
      expect(isAcceptedPhotoMime(m)).toBe(false);
    }
  });
});

describe("size and dimension limits", () => {
  it("accepts an ordinary photo", () => {
    expect(checkPhotoBytes(2_400_000)).toEqual({ ok: true });
    expect(checkPhotoDimensions(4032, 3024)).toEqual({ ok: true });
  });

  it("rejects empty and oversize", () => {
    expect(checkPhotoBytes(0).ok).toBe(false);
    expect(checkPhotoBytes(-1).ok).toBe(false);
    expect(checkPhotoBytes(PROPERTY_PHOTO_MAX_BYTES + 1)).toEqual({ ok: false, code: "TOO_LARGE" });
    expect(checkPhotoBytes(PROPERTY_PHOTO_MAX_BYTES)).toEqual({ ok: true });
  });

  it("rejects an image bomb even when the byte count is small", () => {
    // The whole reason dimensions are checked separately from bytes.
    expect(checkPhotoDimensions(50_000, 50_000)).toEqual({ ok: false, code: "EDGE_TOO_LARGE" });
    expect(checkPhotoDimensions(PROPERTY_PHOTO_MAX_EDGE_PX, PROPERTY_PHOTO_MAX_EDGE_PX)).toEqual({
      ok: false,
      code: "TOO_MANY_PIXELS",
    });
  });

  it("rejects unreadable or absurdly small dimensions", () => {
    expect(checkPhotoDimensions(NaN, 100).ok).toBe(false);
    expect(checkPhotoDimensions(0, 0).ok).toBe(false);
    expect(checkPhotoDimensions(10, 10)).toEqual({ ok: false, code: "TOO_SMALL" });
  });

  it("keeps the pixel ceiling below the square of the edge ceiling", () => {
    // Otherwise the pixel check would be unreachable.
    expect(PROPERTY_PHOTO_MAX_PIXELS).toBeLessThan(
      PROPERTY_PHOTO_MAX_EDGE_PX * PROPERTY_PHOTO_MAX_EDGE_PX,
    );
  });

  it("keeps the analysis derivative smaller than the original ceiling", () => {
    expect(PROPERTY_ANALYSIS_MAX_EDGE_PX).toBeLessThan(PROPERTY_PHOTO_MAX_EDGE_PX);
  });
});

describe("SHA-256 format", () => {
  it("accepts lowercase 64-char hex only", () => {
    expect(isCanonicalSha256("a".repeat(64))).toBe(true);
    expect(isCanonicalSha256("A".repeat(64))).toBe(false); // uppercase is not canonical
    expect(isCanonicalSha256("a".repeat(63))).toBe(false);
    expect(isCanonicalSha256("a".repeat(65))).toBe(false);
    expect(isCanonicalSha256("g".repeat(64))).toBe(false);
    expect(isCanonicalSha256(null)).toBe(false);
  });
});

describe("upload and finalisation windows", () => {
  it("uses the documented TTLs", () => {
    expect(PROPERTY_PHOTO_UPLOAD_TTL_MINUTES).toBe(5);
    expect(PROPERTY_PHOTO_FINALISATION_GRACE_MINUTES).toBe(10);
  });

  it("closes the upload window at the TTL", () => {
    expect(uploadWindowOpen(T0, new Date(T0.getTime() + 4 * MIN))).toBe(true);
    expect(uploadWindowOpen(T0, new Date(T0.getTime() + 5 * MIN))).toBe(false);
    expect(uploadWindowOpen(T0, new Date(T0.getTime() + 60 * MIN))).toBe(false);
  });

  it("lets finalisation outlive the upload window, but only to the grace", () => {
    // A photo authorised in the session's last minute must still be committable
    // once hashing finishes...
    expect(finalisationWindowOpen(T0, new Date(T0.getTime() + 9 * MIN))).toBe(true);
    expect(finalisationWindowOpen(T0, new Date(T0.getTime() + 10 * MIN))).toBe(true);
    // ...but not hours later.
    expect(finalisationWindowOpen(T0, new Date(T0.getTime() + 11 * MIN))).toBe(false);
    expect(finalisationWindowOpen(T0, new Date(T0.getTime() + 120 * MIN))).toBe(false);
  });

  it("the grace is longer than the upload TTL, or it could not do its job", () => {
    expect(PROPERTY_PHOTO_FINALISATION_GRACE_MINUTES).toBeGreaterThan(
      PROPERTY_PHOTO_UPLOAD_TTL_MINUTES,
    );
  });

  it("the grace is far shorter than a capture session's own life", () => {
    // It is a commit window, not a second session.
    expect(PROPERTY_PHOTO_FINALISATION_GRACE_MINUTES).toBeLessThan(30);
  });
});

describe("client capture time — metadata, never proof", () => {
  it("accepts the present and ordinary skew", () => {
    expect(isPlausibleClientCaptureTime(T0.toISOString(), T0)).toBe(true);
    expect(isPlausibleClientCaptureTime(new Date(T0.getTime() - 30 * MIN).toISOString(), T0)).toBe(true);
    // A device a few minutes fast is normal and must not lose the evidence.
    expect(isPlausibleClientCaptureTime(new Date(T0.getTime() + 5 * MIN).toISOString(), T0)).toBe(true);
  });

  it("rejects the absurd", () => {
    expect(isPlausibleClientCaptureTime(new Date(T0.getTime() + 400 * MIN).toISOString(), T0)).toBe(false);
    expect(isPlausibleClientCaptureTime("1999-01-01T00:00:00Z", T0)).toBe(false);
    expect(isPlausibleClientCaptureTime("not-a-date", T0)).toBe(false);
    expect(isPlausibleClientCaptureTime("", T0)).toBe(false);
    expect(isPlausibleClientCaptureTime(null, T0)).toBe(false);
    expect(isPlausibleClientCaptureTime(undefined, T0)).toBe(false);
  });
});

describe("read authorisation — Phase 1 is uploader-only", () => {
  const shared = {
    capturedByOccupancyId: "occ-a",
    roomScopeSnapshot: "SHARED" as const,
    subjectOccupancyId: null,
    status: "READY",
  };
  const priv = {
    capturedByOccupancyId: "occ-a",
    roomScopeSnapshot: "PRIVATE" as const,
    subjectOccupancyId: "occ-a",
    status: "READY",
  };

  it("lets the uploader read their own shared and private media", () => {
    expect(canReadPropertyMedia(shared, { occupancyIds: ["occ-a"] })).toEqual({ ok: true });
    expect(canReadPropertyMedia(priv, { occupancyIds: ["occ-a"] })).toEqual({ ok: true });
  });

  it("REFUSES a housemate — including for a shared room", () => {
    // Deliberately stricter than the eventual product. A shared-kitchen photo
    // still shows the inside of someone's home.
    expect(canReadPropertyMedia(shared, { occupancyIds: ["occ-b"] })).toEqual({
      ok: false,
      code: "NOT_THE_UPLOADER",
    });
    expect(canReadPropertyMedia(priv, { occupancyIds: ["occ-b"] })).toEqual({
      ok: false,
      code: "NOT_THE_UPLOADER",
    });
  });

  it("refuses someone with no occupancy at the property", () => {
    expect(canReadPropertyMedia(shared, { occupancyIds: [] })).toEqual({
      ok: false,
      code: "NOT_AN_OCCUPANT",
    });
  });

  it("refuses the wrong subject on a private room even if they uploaded it", () => {
    const mismatched = { ...priv, subjectOccupancyId: "occ-someone-else" };
    expect(canReadPropertyMedia(mismatched, { occupancyIds: ["occ-a"] })).toEqual({
      ok: false,
      code: "NOT_THE_SUBJECT",
    });
  });

  it("serves nothing that is not committed evidence", () => {
    for (const status of ["PENDING_UPLOAD", "UPLOADED", "FINALISING", "QUARANTINED", "FAILED", "PURGED"]) {
      expect(canReadPropertyMedia({ ...shared, status }, { occupancyIds: ["occ-a"] })).toEqual({
        ok: false,
        code: "NOT_READABLE_STATUS",
      });
    }
  });

  it("a returning occupant can still read evidence from their earlier period", () => {
    const old = { ...shared, capturedByOccupancyId: "occ-past" };
    expect(canReadPropertyMedia(old, { occupancyIds: ["occ-current", "occ-past"] })).toEqual({
      ok: true,
    });
  });
});
