import { describe, expect, it } from "vitest";
import {
  earliestRentMonth,
  latestPaymentDate,
  latestRentMonth,
  RENT_EVIDENCE_MAX_BYTES,
  rentEvidenceFileProblem,
  validateRentEvidence,
} from "@/lib/rewards/rent-evidence-policy";

const now = new Date("2026-09-22T10:00:00Z");
const png = { size: 2048, type: "image/png" };
const valid = {
  tenancyMonth: "2026-09",
  paymentDate: "2026-09-01",
  amountPounds: "725.50",
  recipientType: "letting_agency",
  payerType: "self",
  recipientName: "Northside Lettings Ltd",
};

describe("rent evidence policy", () => {
  it("accepts a complete, plausible submission", () => {
    const result = validateRentEvidence(valid, png, now);
    expect(result).toEqual({ ok: true, fields: { ...valid, amountPounds: 725.5 } });
  });

  it("bounds selectable months and dates relative to today", () => {
    expect(earliestRentMonth(now)).toBe("2025-10");
    expect(latestRentMonth(now)).toBe("2026-10");
    expect(latestPaymentDate(now)).toBe("2026-09-23");
    expect(latestRentMonth(new Date("2026-12-15T00:00:00Z"))).toBe("2027-01");
  });

  it.each([
    ["tenancyMonth", { tenancyMonth: "2024-01" }],
    ["tenancyMonth", { tenancyMonth: "2026-13" }],
    ["paymentDate", { paymentDate: "2026-02-30" }],
    ["paymentDate", { paymentDate: "2026-12-01", tenancyMonth: "2026-10" }],
    ["paymentDate", { paymentDate: "2026-01-10" }],
    ["amountPounds", { amountPounds: "0" }],
    ["amountPounds", { amountPounds: "12.345" }],
    ["amountPounds", { amountPounds: "abc" }],
    ["recipientType", { recipientType: "bank" }],
    ["payerType", { payerType: "employer" }],
    ["recipientName", { recipientName: "A" }],
    ["recipientName", { recipientName: "学生公寓" }],
  ])("reports %s for %j", (field, patch) => {
    const result = validateRentEvidence({ ...valid, ...patch }, png, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors)).toContain(field);
  });

  it("allows accented Latin recipient names", () => {
    expect(validateRentEvidence({ ...valid, recipientName: "José O'Neill & Søn" }, png, now).ok).toBe(true);
  });

  it.each([
    [null, "Choose a screenshot"],
    [{ size: 0, type: "image/png" }, "Choose a screenshot"],
    [{ size: 10, type: "image/heic" }, "JPG, PNG or PDF"],
    [{ size: RENT_EVIDENCE_MAX_BYTES + 1, type: "application/pdf" }, "over 8 MB"],
  ])("explains file problem %#", (file, message) => {
    expect(rentEvidenceFileProblem(file)).toContain(message);
  });

  it("reports every problem at once so the renter can fix them together", () => {
    const result = validateRentEvidence({ ...valid, amountPounds: "", recipientName: "" }, null, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(["amountPounds", "document", "recipientName"]);
  });
});
