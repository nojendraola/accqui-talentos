import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), member: vi.fn() }));
vi.mock("@/lib/rewards/gateway", () => ({ customerAccessToken: mocks.auth, ensureRewardsMembership: mocks.member, RewardsGatewayError: class extends Error {} }));
import { customerHeaders } from "@/lib/events/reservations";
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("archival stops first-purchase onboarding before identity or membership writes", async () => {
  vi.stubEnv("EVENTS_SURFACE_ENABLED", "true"); vi.stubEnv("EVENTS_DEV_MEMBER_REF", "dev:archive");
  await expect(customerHeaders()).rejects.toMatchObject({ code: "service_unavailable" });
  expect(mocks.auth).not.toHaveBeenCalled(); expect(mocks.member).not.toHaveBeenCalled();
});
