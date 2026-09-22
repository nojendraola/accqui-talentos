import { describe, expect, it } from "vitest";
import { REDEMPTION_STATUS_LABEL, redemptionFailure, redemptionIsOpen } from "@/lib/rewards/redemption-copy";

describe("redemption copy", () => {
  it("labels every status without exposing internal codes", () => {
    for (const label of Object.values(REDEMPTION_STATUS_LABEL)) expect(label).not.toMatch(/_/);
    expect(redemptionIsOpen("reserved")).toBe(true);
    expect(redemptionIsOpen("revealed")).toBe(true);
    expect(redemptionIsOpen("redeemed")).toBe(false);
    expect(redemptionIsOpen("expired")).toBe(false);
  });

  it("treats unknown failures as retryable and says points are safe", () => {
    const failure = redemptionFailure(undefined, undefined);
    expect(failure.retryable).toBe(true);
    expect(failure.message).toMatch(/not charge you twice/);
  });

  it("asks for sign-in on 401 regardless of code", () => {
    expect(redemptionFailure(401, "insufficient_points").message).toMatch(/Sign in again/);
  });

  it.each(["quote_changed", "insufficient_points"])("refreshes the quote after %s", (code) => {
    expect(redemptionFailure(409, code)).toMatchObject({ retryable: false, refreshQuote: true });
  });

  it("marks expiry as terminal", () => {
    expect(redemptionFailure(410, "voucher_expired")).toMatchObject({ expired: true, retryable: false });
  });
});
