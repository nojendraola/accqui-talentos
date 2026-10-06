import { expect, it, vi } from "vitest";
import { createMarketingDispatchCheck } from "@/lib/messaging/marketing-dispatch";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";

it("actual checked-in review denies dispatch before any reminder/consent/cloud read, without a review substitute", async () => {
  expect(REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true);
  const reminder = vi.fn(), permission = vi.fn();
  const check = createMarketingDispatchCheck({ environment: () => ({ ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
    REWARDS_RETURN_REMINDERS_ENABLED: "true", REWARDS_MARKETING_ENABLED: "true" }), reminder, permission });
  expect(await check({ id: "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d", templateKey: "rewards-promotion-v1", toEmail: "synthetic@example.test",
    vars: {}, entityType: "rewards_member", entityId: "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d", attempts: 0 })).toEqual({ allowed: false, code: "marketing_disabled" });
  expect(reminder).not.toHaveBeenCalled(); expect(permission).not.toHaveBeenCalled();
});
