// Human findings — pure domain logic.
//
// Scope, stated honestly: this proves nothing about RLS, nothing about the
// server actions' authorisation, and nothing about the database triggers.
// Policies are proven by scripts/verify-0035-rls.sql; the action path is proven
// by tests/integration/findings.test.ts.

import { describe, it, expect } from "vitest";
import {
  FINDING_CATEGORIES,
  FINDING_CATEGORY_LABELS,
  FINDING_DESCRIPTION_MAX,
  FINDING_LOCATION_MAX,
  FINDING_SOURCES,
  FINDING_STATUSES,
  deriveFindingPrivacy,
  findingTransitionAllowed,
  inspectionAllowsFindings,
  isFindingCategory,
  isValidIdempotencyKey,
  normaliseFindingText,
  participantAllowsFindings,
  withdrawalOutcome,
} from "@/lib/property/findings";

const OCC = "11111111-1111-4111-8111-111111111111";

describe("the taxonomy", () => {
  it("names conditions by what is VISIBLE, never by what it means", () => {
    // The `_LIKE`/"marking" wording is the whole point — this vocabulary can end
    // up in a deposit dispute, and a filing label must not read as a diagnosis.
    expect(FINDING_CATEGORIES).toContain("MOULD_LIKE_MARKING");
    expect(FINDING_CATEGORIES).not.toContain("MOULD");
    expect(FINDING_CATEGORIES).not.toContain("TOXIC_MOULD");
    expect(FINDING_CATEGORY_LABELS.MOULD_LIKE_MARKING).toBe("Mould-like marking");
    expect(FINDING_CATEGORY_LABELS.CRACK_OR_SURFACE_DAMAGE).not.toMatch(/structural/i);
  });

  it("contains no legal, safety-certifying or pest-certainty category", () => {
    const banned = [
      "LEGAL_BREACH", "UNFIT_FOR_HABITATION", "LANDLORD_FAULT",
      "RENTERS_RIGHTS_VIOLATION", "PEST_EVIDENCE_LIKE", "PEST_INFESTATION",
      "ELECTRICAL_UNSAFE", "GAS_SAFETY", "STRUCTURAL_FAILURE",
    ];
    for (const b of banned) expect(FINDING_CATEGORIES).not.toContain(b);
  });

  it("gives every category a renter-facing label", () => {
    for (const c of FINDING_CATEGORIES) {
      expect(FINDING_CATEGORY_LABELS[c]).toBeTruthy();
      expect(FINDING_CATEGORY_LABELS[c].length).toBeLessThan(60);
    }
  });

  it("validates category membership and rejects everything else", () => {
    expect(isFindingCategory("WATER_STAIN")).toBe(true);
    for (const junk of ["water_stain", "MOULD", "", null, undefined, 7, {}]) {
      expect(isFindingCategory(junk)).toBe(false);
    }
  });
});

describe("status and source vocabularies", () => {
  it("has exactly DOCUMENTED and WITHDRAWN", () => {
    expect([...FINDING_STATUSES]).toEqual(["DOCUMENTED", "WITHDRAWN"]);
  });

  it("does not reuse CONFIRMED, which already means first-hand assertion", () => {
    for (const w of ["CONFIRMED", "VERIFIED", "APPROVED", "RESOLVED"]) {
      expect(FINDING_STATUSES as readonly string[]).not.toContain(w);
    }
  });

  it("supports only MANUAL until observations exist", () => {
    expect([...FINDING_SOURCES]).toEqual(["MANUAL"]);
  });
});

describe("eligibility", () => {
  it("allows documentation only while the inspection is IN_PROGRESS", () => {
    expect(inspectionAllowsFindings("IN_PROGRESS")).toBe(true);
    // REVIEW is excluded on purpose: documenting during review would make
    // "what was reviewed" a moving target. REVIEW → IN_PROGRESS is the move.
    for (const s of ["DRAFT", "READY", "REVIEW", "COMPLETED", "CANCELLED", "", "in_progress"]) {
      expect(inspectionAllowsFindings(s)).toBe(false);
    }
  });

  it("allows only ACTIVE participants", () => {
    expect(participantAllowsFindings("ACTIVE")).toBe(true);
    for (const s of ["SUBMITTED", "LEFT", "REVOKED", "", "active"]) {
      expect(participantAllowsFindings(s)).toBe(false);
    }
  });
});

describe("text normalisation", () => {
  const ok = { category: "WATER_STAIN", description: "Brown mark above the shower" };

  it("accepts a normal renter sentence", () => {
    const r = normaliseFindingText(ok);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.description).toBe("Brown mark above the shower");
  });

  it("trims and collapses whitespace but does not rewrite wording", () => {
    const r = normaliseFindingText({ ...ok, description: "  Brown   mark\n\nabove the shower  " });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.description).toBe("Brown mark above the shower");
  });

  it("leaves the renter's own strong wording completely alone", () => {
    // The AI cautious-language layer must never be applied to a person's
    // first-hand account of their own home. If they want to write "black mould",
    // that is their assertion to make.
    const strong = "There is black mould all over the ceiling and it smells damp";
    const r = normaliseFindingText({ ...ok, description: strong });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.description).toBe(strong);
  });

  it("requires a description", () => {
    for (const d of ["", "  ", "ab", null, undefined, 7]) {
      const r = normaliseFindingText({ ...ok, description: d });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("DESCRIPTION_REQUIRED");
    }
  });

  it("bounds the description", () => {
    const r = normaliseFindingText({ ...ok, description: "x".repeat(FINDING_DESCRIPTION_MAX + 1) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("DESCRIPTION_TOO_LONG");
  });

  it("bounds the location note and treats empty as absent", () => {
    const empty = normaliseFindingText({ ...ok, locationDescription: "   " });
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.value.locationDescription).toBeNull();

    const long = normaliseFindingText({ ...ok, locationDescription: "y".repeat(FINDING_LOCATION_MAX + 1) });
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.code).toBe("LOCATION_TOO_LONG");
  });

  it("rejects an unknown category before looking at anything else", () => {
    const r = normaliseFindingText({ category: "MOULD", description: "x".repeat(9999) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CATEGORY_INVALID");
  });
});

describe("idempotency keys", () => {
  it("accepts a reasonable client key", () => {
    expect(isValidIdempotencyKey("finding-2026-08-12-abc123")).toBe(true);
    expect(isValidIdempotencyKey("a".repeat(8))).toBe(true);
  });

  it("rejects short, long, empty and structurally odd keys", () => {
    expect(isValidIdempotencyKey("short")).toBe(false);
    expect(isValidIdempotencyKey("a".repeat(129))).toBe(false);
    expect(isValidIdempotencyKey("")).toBe(false);
    expect(isValidIdempotencyKey("has spaces here")).toBe(false);
    expect(isValidIdempotencyKey("has/slash/chars")).toBe(false);
    expect(isValidIdempotencyKey(null)).toBe(false);
    expect(isValidIdempotencyKey(12345678)).toBe(false);
  });
});

describe("privacy derivation", () => {
  it("gives a SHARED finding no subject", () => {
    expect(deriveFindingPrivacy("SHARED", OCC)).toEqual({
      roomScopeSnapshot: "SHARED",
      subjectOccupancyId: null,
    });
  });

  it("pins the acting occupancy as the subject of a PRIVATE finding", () => {
    expect(deriveFindingPrivacy("PRIVATE", OCC)).toEqual({
      roomScopeSnapshot: "PRIVATE",
      subjectOccupancyId: OCC,
    });
  });

  it("never takes a subject from anywhere but the acting occupancy", () => {
    // The signature is the guarantee: there is no parameter through which a
    // client-supplied subject could arrive.
    expect(deriveFindingPrivacy.length).toBe(2);
  });
});

describe("withdrawal", () => {
  it("allows only DOCUMENTED → WITHDRAWN", () => {
    expect(findingTransitionAllowed("DOCUMENTED", "WITHDRAWN")).toBe(true);
    expect(findingTransitionAllowed("WITHDRAWN", "DOCUMENTED")).toBe(false);
    expect(findingTransitionAllowed("DOCUMENTED", "DOCUMENTED")).toBe(false);
    expect(findingTransitionAllowed("WITHDRAWN", "WITHDRAWN")).toBe(false);
  });

  it("treats withdrawing an already-withdrawn finding as satisfied, not failed", () => {
    expect(withdrawalOutcome("DOCUMENTED")).toBe("WITHDRAW");
    expect(withdrawalOutcome("ALREADY_GONE")).toBe("ILLEGAL");
    expect(withdrawalOutcome("WITHDRAWN")).toBe("ALREADY");
  });
});
