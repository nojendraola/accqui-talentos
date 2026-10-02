import { afterEach, describe, expect, it, vi } from "vitest";
const auth = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: auth.check }));
// No policy-review mock here: even proposed runtime flags cannot activate the
// checked-in policy gate. Transport/outbox are injected and never used.
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";
import { createRewardsCampaignAdmin } from "@/lib/messaging/rewards-campaign-admin";
import { previewRewardsCampaign, enqueueRewardsCampaign } from "@/app/admin/rewards/campaigns/actions";
import { actor, adminEnvironment, form } from "./rewards-campaign-admin-fixture";

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });
describe("checked-in inactive campaign page/action boundary", () => {
  it("review-required policies remain off with all synthetic proposed runtime flags true", async () => {
    expect(REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true);
    const env = adminEnvironment(), authorize = vi.fn(async () => actor), contactReader = vi.fn(), enqueue = vi.fn();
    const admin = createRewardsCampaignAdmin({ environment: () => env, authorize, contactReader, enqueue });
    expect(await admin.workspace()).toEqual({ state: "ready", previewEnabled: false, enqueueEnabled: false });
    expect((await admin.preview(form())).status).toBe("error");
    expect((await admin.enqueue({}, form({}, true))).status).toBe("error");
    expect(authorize).toHaveBeenCalledTimes(3); expect(contactReader).not.toHaveBeenCalled(); expect(enqueue).not.toHaveBeenCalled();
  });
  it("exported server action wrappers delegate to a fresh Rewards session check, including forged prior state", async () => {
    auth.check.mockRejectedValue(new Error("private-auth-detail"));
    expect(await previewRewardsCampaign(form())).toEqual({ status: "error", message: "A current Rewards Super Admin session is required." });
    expect(await enqueueRewardsCampaign({ kind: "job", capability: "promotional_email" }, form({}, true))).toEqual({ status: "error", message: "A current Rewards Super Admin session is required." });
    expect(auth.check).toHaveBeenCalledTimes(2);
  });
  it("exported preview action stays inactive with a current synthetic session", async () => {
    for (const [key, value] of Object.entries(adminEnvironment())) vi.stubEnv(key, value);
    auth.check.mockResolvedValue(actor);
    expect(await previewRewardsCampaign(form())).toEqual({ status: "error", message: "Campaign preview is switched off pending reviewed configuration. Nothing was queued." });
    expect(auth.check).toHaveBeenCalledTimes(1);
  });
});
