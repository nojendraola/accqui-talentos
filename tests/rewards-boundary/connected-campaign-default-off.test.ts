import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const sql = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform/cloud-sql", () => ({ platformCloudSqlExecutor: () => ({ query: sql }) }));
import { POST } from "@/app/api/internal/rewards-return-reminders/route";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); sql.mockReset(); });
it("actual mounted route preserves checked-in review despite enabled execution flags; no SQL/HTTP", async () => {
  expect(REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true);
  for (const name of ["REWARDS_RETURN_REMINDERS_ENABLED", "REWARDS_RETURN_REMINDER_SOURCE_ENABLED", "REWARDS_MARKETING_ENABLED",
    "REWARDS_CAMPAIGN_PRODUCER_ENABLED", "REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED", "REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED"]) vi.stubEnv(name, "true");
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  const http = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected network"));
  const response = await POST(new Request("https://rewards.example.test/api/internal/rewards-return-reminders", { method: "POST" }));
  expect(response.status).toBe(503); expect(sql).not.toHaveBeenCalled(); expect(http).not.toHaveBeenCalled();
});
