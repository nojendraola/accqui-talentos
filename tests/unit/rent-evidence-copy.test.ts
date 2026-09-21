import { describe, expect, it } from "vitest";
import { rentEvidenceCopy } from "@/lib/rewards/rent-evidence-copy";

describe("rentEvidenceCopy", () => {
  it("explains a temporarily unavailable reward pool without implying the evidence failed", () => {
    expect(rentEvidenceCopy({ status: "not_eligible", decisionCode: "reward_pool_unavailable" })).toEqual({
      label: "Not eligible",
      detail: "Your payment passed the checks, but rent rewards are temporarily unavailable. No points were issued.",
    });
  });

  it("gives actionable guidance for unclear evidence", () => {
    expect(rentEvidenceCopy({ status: "more_information_required", decisionCode: "recipient_not_visible" }).detail)
      .toContain("recipient name");
  });

  it("uses a safe status fallback for an unknown decision", () => {
    expect(rentEvidenceCopy({ status: "technical_failure", decisionCode: "future_code" }).detail)
      .toBe("The check could not be completed. Please try again later.");
  });
});
