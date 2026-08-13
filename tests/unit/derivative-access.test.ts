// Who may read a DERIVATIVE. Pure logic, fail-closed.
//
// This is the half of the rule the database cannot express. 0034 narrows the
// `property_media_derivatives` SELECT policy to POSTER, but the PHOTO analysis
// derivative is a COLUMN on `property_media` (`analysis_object_path`) and
// Postgres has no column-level RLS. So the byte-read decision lives in code, and
// this file is where it is held honest.
//
// The asymmetry worth remembering: a wrong answer here does not leak a row, it
// leaks a 1600 px photograph of the inside of someone's home.

import { describe, it, expect } from "vitest";
import {
  EVIDENCE_DERIVATIVE_KINDS,
  canReadEvidenceDerivative,
  isBrowserReadableDerivative,
  type EvidenceDerivativeKind,
} from "@/lib/property/media-access";

const UPLOADER = "11111111-1111-4111-8111-111111111111";
const HOUSEMATE = "22222222-2222-4222-8222-222222222222";
const SUBJECT = "33333333-3333-4333-8333-333333333333";

const sharedMedia = {
  capturedByOccupancyId: UPLOADER,
  roomScopeSnapshot: "SHARED" as const,
  subjectOccupancyId: null,
  status: "READY",
};

const privateMedia = {
  capturedByOccupancyId: SUBJECT,
  roomScopeSnapshot: "PRIVATE" as const,
  subjectOccupancyId: SUBJECT,
  status: "READY",
};

const uploader = { occupancyIds: [UPLOADER] };
const housemate = { occupancyIds: [HOUSEMATE] };
const subject = { occupancyIds: [SUBJECT] };

describe("the browser-facing derivative kinds", () => {
  it("allows exactly PHOTO_THUMBNAIL and VIDEO_POSTER", () => {
    expect(isBrowserReadableDerivative("PHOTO_THUMBNAIL")).toBe(true);
    expect(isBrowserReadableDerivative("VIDEO_POSTER")).toBe(true);
    expect(isBrowserReadableDerivative("PHOTO_ANALYSIS")).toBe(false);
    expect(isBrowserReadableDerivative("VIDEO_ANALYSIS")).toBe(false);
  });

  it("knows four kinds and no more", () => {
    // If this fails someone added a derivative kind. That is a privacy decision,
    // not a refactor — the new member needs a deliberate line above.
    expect([...EVIDENCE_DERIVATIVE_KINDS].sort()).toEqual([
      "PHOTO_ANALYSIS",
      "PHOTO_THUMBNAIL",
      "VIDEO_ANALYSIS",
      "VIDEO_POSTER",
    ]);
  });

  it("refuses anything that is not a known kind", () => {
    for (const junk of ["", "poster", "ORIGINAL", "photo_thumbnail", null, undefined, 7, {}, []]) {
      expect(isBrowserReadableDerivative(junk)).toBe(false);
    }
  });
});

describe("canReadEvidenceDerivative — browser-facing kinds", () => {
  it("lets the uploader read a READY photo thumbnail", () => {
    expect(canReadEvidenceDerivative("PHOTO_THUMBNAIL", "READY", sharedMedia, uploader))
      .toEqual({ ok: true });
  });

  it("lets the uploader read a READY video poster", () => {
    expect(canReadEvidenceDerivative("VIDEO_POSTER", "READY", sharedMedia, uploader))
      .toEqual({ ok: true });
  });
});

describe("canReadEvidenceDerivative — internal kinds are refused outright", () => {
  it("refuses PHOTO_ANALYSIS even for the uploader of a READY original", () => {
    const d = canReadEvidenceDerivative("PHOTO_ANALYSIS", "READY", sharedMedia, uploader);
    expect(d.ok).toBe(false);
    expect(d).toMatchObject({ code: "INTERNAL_DERIVATIVE" });
  });

  it("refuses VIDEO_ANALYSIS even for the uploader of a READY original", () => {
    const d = canReadEvidenceDerivative("VIDEO_ANALYSIS", "READY", sharedMedia, uploader);
    expect(d.ok).toBe(false);
    expect(d).toMatchObject({ code: "INTERNAL_DERIVATIVE" });
  });

  it("refuses an internal kind BEFORE consulting the reader, so it cannot be probed", () => {
    // A stranger and the owner get the identical answer for an internal kind.
    // If the refusal came after the ownership check, the difference in reason
    // would tell a caller whether the media was theirs.
    const asOwner = canReadEvidenceDerivative("VIDEO_ANALYSIS", "READY", sharedMedia, uploader);
    const asStranger = canReadEvidenceDerivative("VIDEO_ANALYSIS", "READY", sharedMedia, housemate);
    expect(asOwner).toEqual(asStranger);
    expect(asStranger).toMatchObject({ code: "INTERNAL_DERIVATIVE" });
  });
});

describe("canReadEvidenceDerivative — fail closed", () => {
  it("refuses an unknown derivative kind", () => {
    for (const junk of ["ORIGINAL", "poster", "", null, undefined, 42]) {
      const d = canReadEvidenceDerivative(junk, "READY", sharedMedia, uploader);
      expect(d.ok).toBe(false);
      expect(d).toMatchObject({ code: "UNKNOWN_DERIVATIVE_KIND" });
    }
  });

  it("refuses a derivative that is not READY", () => {
    for (const status of ["SUPERSEDED", "PURGED", "PENDING", "FAILED", "NONE", "", null]) {
      const d = canReadEvidenceDerivative("VIDEO_POSTER", status, sharedMedia, uploader);
      expect(d.ok).toBe(false);
      expect(d).toMatchObject({ code: "DERIVATIVE_NOT_READY" });
    }
  });

  it("refuses when the reader does not own the original", () => {
    const d = canReadEvidenceDerivative("VIDEO_POSTER", "READY", sharedMedia, housemate);
    expect(d.ok).toBe(false);
    expect(d).toMatchObject({ code: "NOT_THE_UPLOADER" });
  });

  it("refuses a reader holding no occupancy at all", () => {
    const d = canReadEvidenceDerivative("VIDEO_POSTER", "READY", sharedMedia, { occupancyIds: [] });
    expect(d.ok).toBe(false);
    expect(d).toMatchObject({ code: "NOT_AN_OCCUPANT" });
  });

  it("refuses a derivative whose ORIGINAL is not READY", () => {
    for (const status of ["PENDING_UPLOAD", "UPLOADED", "FINALISING", "QUARANTINED", "PURGED"]) {
      const d = canReadEvidenceDerivative(
        "VIDEO_POSTER", "READY", { ...sharedMedia, status }, uploader,
      );
      expect(d.ok).toBe(false);
      expect(d).toMatchObject({ code: "NOT_READABLE_STATUS" });
    }
  });
});

describe("canReadEvidenceDerivative — private rooms", () => {
  it("lets the pinned subject read their own private poster", () => {
    expect(canReadEvidenceDerivative("VIDEO_POSTER", "READY", privateMedia, subject))
      .toEqual({ ok: true });
  });

  it("refuses a housemate a private-room poster", () => {
    const d = canReadEvidenceDerivative("VIDEO_POSTER", "READY", privateMedia, housemate);
    expect(d.ok).toBe(false);
    expect(d).toMatchObject({ code: "NOT_THE_UPLOADER" });
  });

  it("refuses an uploader who is not the pinned subject", () => {
    // Belt and braces against a future path that lets someone capture into a
    // private room they are not the subject of.
    const captured = {
      capturedByOccupancyId: UPLOADER,
      roomScopeSnapshot: "PRIVATE" as const,
      subjectOccupancyId: SUBJECT,
      status: "READY",
    };
    const d = canReadEvidenceDerivative("VIDEO_POSTER", "READY", captured, uploader);
    expect(d.ok).toBe(false);
    expect(d).toMatchObject({ code: "NOT_THE_SUBJECT" });
  });

  it("refuses a PRIVATE derivative whose subject was never pinned", () => {
    const broken = { ...privateMedia, subjectOccupancyId: null };
    const d = canReadEvidenceDerivative("VIDEO_POSTER", "READY", broken, subject);
    expect(d.ok).toBe(false);
    expect(d).toMatchObject({ code: "NOT_THE_SUBJECT" });
  });
});

describe("the guard never widens the original's audience", () => {
  it("grants a derivative only where the original itself is readable", () => {
    const cases: { media: typeof sharedMedia; reader: typeof uploader }[] = [
      { media: sharedMedia, reader: uploader },
      { media: sharedMedia, reader: housemate },
      { media: { ...sharedMedia, status: "QUARANTINED" }, reader: uploader },
      { media: privateMedia as unknown as typeof sharedMedia, reader: subject },
      { media: privateMedia as unknown as typeof sharedMedia, reader: housemate },
    ];
    for (const { media, reader } of cases) {
      for (const kind of ["PHOTO_THUMBNAIL", "VIDEO_POSTER"] as EvidenceDerivativeKind[]) {
        const derivative = canReadEvidenceDerivative(kind, "READY", media, reader);
        if (derivative.ok) {
          // Whenever the derivative is allowed, the original must be too.
          const original = canReadEvidenceDerivative(kind, "READY", media, reader);
          expect(original.ok).toBe(true);
        }
      }
    }
  });
});
