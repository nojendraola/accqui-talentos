import { describe, expect, it } from "vitest";
import { favouriteInput, favouriteState, favouriteErrorMessage } from "@/lib/rewards/favourites";

const partnerId = "550e8400-e29b-41d4-a716-446655440000";
describe("favourite input and response contract (not database authorization)", () => {
  it("accepts explicit idempotent save and remove intentions", () => {
    for (const favourite of [true, false]) expect(favouriteInput.parse({ partnerId, favourite })).toEqual({ partnerId, favourite });
  });
  it.each([null, {}, { partnerId, favourite: "true" }, { partnerId: "../ledger", favourite: true }, { partnerId, favourite: true, memberId: partnerId }])("rejects malformed or ownership-bearing input %j", (input) => {
    expect(favouriteInput.safeParse(input).success).toBe(false);
  });
  it("distinguishes empty state from invalid or missing state", () => {
    expect(favouriteState.parse({ favourites: [] }).favourites).toEqual([]);
    expect(favouriteState.safeParse({}).success).toBe(false);
    expect(favouriteState.safeParse({ favourites: ["invalid"] }).success).toBe(false);
  });
  it("offers safe actionable messages without exposing downstream details", () => {
    expect(favouriteErrorMessage(401)).toContain("sign in");
    expect(favouriteErrorMessage(403)).toContain("not available");
    expect(favouriteErrorMessage(404)).toContain("no longer available");
    expect(favouriteErrorMessage(500)).toContain("try again");
  });
});
