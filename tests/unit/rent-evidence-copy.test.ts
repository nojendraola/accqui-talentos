import { describe, expect, it } from "vitest";
import { rentEvidenceCopy } from "@/lib/rewards/rent-evidence-copy";

describe("rentEvidenceCopy", () => {
  it("keeps an accepted first award pending until the hold ends", () => {
    const copy = rentEvidenceCopy({ status: "verified", decisionCode: "automatic_checks_passed_pending" });

    expect(copy).toEqual({
      label: "Evidence accepted",
      detail: "Evidence accepted. Your 1,000 points are pending and unavailable until the hold ends.",
    });
    expect(`${copy.label} ${copy.detail}`).not.toMatch(/points (are )?confirmed|ready to spend/i);
  });

  it("describes a successful result as accepted evidence, not a verified payment", () => {
    const copy = rentEvidenceCopy({ status: "verified", decisionCode: "automatic_checks_passed" });

    expect(copy).toEqual({
      label: "Evidence accepted",
      detail: "Your document checks passed and the points are confirmed in your balance.",
    });
    expect(`${copy.label} ${copy.detail}`).not.toMatch(/payment (was )?verified/i);
  });

  it("makes the processing state and spendability boundary explicit", () => {
    expect(rentEvidenceCopy({ status: "processing", decisionCode: "processing" })).toEqual({
      label: "Checks in progress",
      detail: "We are checking your evidence. Any points will stay unavailable until the result is confirmed.",
    });
  });

  it("explains a temporarily unavailable reward pool without implying the evidence failed", () => {
    expect(rentEvidenceCopy({ status: "not_eligible", decisionCode: "reward_pool_unavailable" })).toEqual({
      label: "Not accepted",
      detail: "Your document checks passed, but rent rewards are temporarily unavailable. No points were issued.",
    });
  });

  it("gives actionable guidance for unclear evidence", () => {
    expect(rentEvidenceCopy({ status: "more_information_required", decisionCode: "recipient_not_visible" }).detail)
      .toContain("recipient name");
  });

  it("uses a safe status fallback for an unknown decision", () => {
    expect(rentEvidenceCopy({ status: "technical_failure", decisionCode: "future_code" }).detail)
      .toBe("The document checks could not be completed. Please try again later; no points were added.");
  });

  it("uses clear non-award language when evidence is not accepted", () => {
    expect(rentEvidenceCopy({ status: "not_eligible", decisionCode: "future_code" })).toEqual({
      label: "Not accepted",
      detail: "The document checks did not result in an eligible rent reward. No points were added.",
    });
  });
});
