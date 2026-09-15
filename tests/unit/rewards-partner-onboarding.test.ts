import { describe, expect, it } from "vitest";
import { partnerOnboardingStatus } from "@/lib/rewards/partner-onboarding";

describe("partner onboarding presentation (not permission enforcement)", () => {
  it.each(["invited", "suspended", "revoked", "owner", "", "ACTIVE"])("never offers a locations link for %s", (status) => {
    expect(partnerOnboardingStatus(status).showLocationsLink).toBe(false);
  });
  it("describes active as a web assignment, not verified business access", () => {
    const result = partnerOnboardingStatus("active");
    expect(result.showLocationsLink).toBe(true);
    expect(result.title).toContain("business check required");
    expect(result.detail).toContain("each time");
  });
  it("does not claim invitation delivery or acceptance", () => {
    expect(partnerOnboardingStatus("invited").detail).toContain("Online acceptance is not available yet");
  });
});
