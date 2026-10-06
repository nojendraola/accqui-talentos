import { describe, expect, it, vi } from "vitest";
import { createRewardsReturnReminders } from "@/lib/messaging/rewards-return-reminders";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";

describe("actual checked-in return reminder review gate (no review substitute)", () => {
  it("cannot become active from flags alone, even before source/claim reads", async () => {
    expect(REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true);
    const readCurrent = vi.fn(); const authorize = vi.fn();
    const worker = createRewardsReturnReminders({ readCurrent, authorize, environment: () => ({
      REWARDS_RETURN_REMINDERS_ENABLED: "true", ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
      ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform", REWARDS_CAMPAIGN_PRODUCER_ENABLED: "true", REWARDS_MARKETING_ENABLED: "true",
      REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true",
    }) });
    expect((await worker.runDue({})).status).toBe("refused");
    expect(readCurrent).not.toHaveBeenCalled(); expect(authorize).not.toHaveBeenCalled();
  });
});
