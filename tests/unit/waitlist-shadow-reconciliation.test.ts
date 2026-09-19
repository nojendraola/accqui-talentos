import { describe, expect, it } from "vitest";
import {
  ReconciliationError,
  canonicalUtcTimestamp,
  reconcileWaitlistRows,
} from "../../scripts/gcp/waitlist-shadow-reconciliation.mjs";

const BASE_ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "renter@example.test",
  source: "signup-cta",
  user_agent: null,
  referrer: null,
  created_at: "2026-09-17T10:11:12.123456+00:00",
  city: "London",
  full_name: null,
  address: null,
  postcode: null,
  instagram_handle: null,
  instagram_verification_status: null,
};

describe("waitlist shadow reconciliation", () => {
  it("normalises UTC notation without losing microseconds", () => {
    expect(canonicalUtcTimestamp("2026-09-17 10:11:12.1+00")).toBe(
      "2026-09-17T10:11:12.100000Z",
    );
    expect(canonicalUtcTimestamp("2026-09-17T10:11:12.123456Z")).toBe(
      "2026-09-17T10:11:12.123456Z",
    );
  });

  it("rejects non-UTC timestamps instead of rounding or converting them", () => {
    expect(() => canonicalUtcTimestamp("2026-09-17T11:11:12+01:00"))
      .toThrow(ReconciliationError);
  });

  it("reports an exact row match without returning PII or stable digests", () => {
    const report = reconcileWaitlistRows(
      [BASE_ROW],
      [{ ...BASE_ROW, created_at: "2026-09-17T10:11:12.123456Z" }],
      Buffer.alloc(32, 7),
    );

    expect(report).toMatchObject({
      sourceRows: 1,
      targetRows: 1,
      matchedRows: 1,
      missingTargetRows: 0,
      targetOnlyRows: 0,
      mismatchedRows: 0,
      exact: true,
    });
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(BASE_ROW.id);
    expect(serialized).not.toContain(BASE_ROW.email);
    expect(serialized).not.toContain(BASE_ROW.city);
  });

  it("counts mismatched fields and missing/target-only rows without identifiers", () => {
    const changed = {
      ...BASE_ROW,
      email: "changed@example.test",
      created_at: "2026-09-17T10:11:12.123455Z",
    };
    const targetOnly = {
      ...BASE_ROW,
      id: "22222222-2222-4222-8222-222222222222",
      email: "target-only@example.test",
    };
    const report = reconcileWaitlistRows(
      [BASE_ROW],
      [changed, targetOnly],
      Buffer.alloc(32, 9),
    );

    expect(report).toMatchObject({
      sourceRows: 1,
      targetRows: 2,
      matchedRows: 0,
      missingTargetRows: 0,
      targetOnlyRows: 1,
      mismatchedRows: 1,
      exact: false,
    });
    expect(report.fieldMismatchCounts.email).toBe(1);
    expect(report.fieldMismatchCounts.created_at).toBe(1);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(changed.email);
    expect(serialized).not.toContain(targetOnly.id);
  });

  it("counts case-insensitive duplicate source emails", () => {
    const report = reconcileWaitlistRows(
      [
        BASE_ROW,
        {
          ...BASE_ROW,
          id: "33333333-3333-4333-8333-333333333333",
          email: "RENTER@example.test",
        },
      ],
      [],
      Buffer.alloc(32, 3),
    );

    expect(report.sourceDuplicateNormalisedEmails).toBe(1);
    expect(report.exact).toBe(false);
  });
});
