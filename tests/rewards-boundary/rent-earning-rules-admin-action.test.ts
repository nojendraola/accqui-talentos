import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireSuperAdmin: vi.fn(), credential: vi.fn(), server: vi.fn(), create: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.requireSuperAdmin }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mocks.server }));
vi.mock("@/lib/rewards/web-admin-ops", () => ({ createRentEarningRule: mocks.create }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import { updateRentEarningRuleAction } from "@/app/admin/rewards/rent-earning-rules-actions";

const actorId = "00000000-0000-4000-8000-000000000010";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const initial = { status: "idle" as const, message: "", idempotencyKey: key };

function form(overrides: Record<string, string> = {}) {
  const data = new FormData();
  data.set("pointsPerPound", overrides.pointsPerPound ?? "2");
  data.set("monthlyMaxPoints", overrides.monthlyMaxPoints ?? "1800");
  data.set("reason", overrides.reason ?? "Launch economics adjustment");
  data.set("idempotencyKey", overrides.idempotencyKey ?? key);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
  mocks.requireSuperAdmin.mockResolvedValue({ userId: actorId, email: "founder@example.test", role: "super_admin" });
  mocks.credential.mockResolvedValue("live-session");
  mocks.server.mockResolvedValue({ auth: {
    getUser: vi.fn(async () => ({ data: { user: { id: actorId, is_anonymous: false } }, error: null })),
    getSession: vi.fn(async () => ({ data: { session: { access_token: "live-session", user: { id: actorId } } }, error: null })),
  } });
  mocks.create.mockResolvedValue({ state: "ok", data: { version: 2, pointsPerPound: 2, monthlyMaxPoints: 1800, effectiveAt: "2026-09-23T01:00:00.000Z", createdAt: "2026-09-23T01:00:00.000Z" } });
});
afterEach(() => vi.unstubAllEnvs());

describe("rent earning-rule admin action", () => {
  it("fails closed before authentication or downstream calls when operations are disabled", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false");
    await expect(updateRentEarningRuleAction(initial, form())).resolves.toMatchObject({
      status: "failed",
      message: expect.stringContaining("switched off"),
    });
    expect(mocks.requireSuperAdmin).not.toHaveBeenCalled();
    expect(mocks.server).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("creates a new version through the exact super-admin session", async () => {
    const result = await updateRentEarningRuleAction(initial, form());
    expect(result).toMatchObject({ status: "done", message: expect.stringContaining("Version 2") });
    expect(mocks.create).toHaveBeenCalledWith("live-session", { pointsPerPound: 2, monthlyMaxPoints: 1800, reason: "Launch economics adjustment" }, key);
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/rewards/economics");
  });

  it.each<{ overrides: Record<string, string>; label: string }>([
    { overrides: { pointsPerPound: "0" }, label: "rate below minimum" },
    { overrides: { pointsPerPound: "11" }, label: "rate above maximum" },
    { overrides: { monthlyMaxPoints: "99" }, label: "cap below minimum" },
    { overrides: { monthlyMaxPoints: "3001" }, label: "cap above maximum" },
    { overrides: { reason: "too short" }, label: "short reason" },
    { overrides: { idempotencyKey: "00000000-0000-4000-8000-000000000099" }, label: "changed idempotency key" },
  ])("fails closed for $label", async ({ overrides }) => {
    await expect(updateRentEarningRuleAction(initial, form(overrides))).resolves.toMatchObject({ status: "failed" });
    expect(mocks.requireSuperAdmin).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("does not call the Rewards API when super-admin authority fails", async () => {
    mocks.requireSuperAdmin.mockRejectedValue(new Error("forbidden"));
    await expect(updateRentEarningRuleAction(initial, form())).resolves.toMatchObject({ status: "failed", message: expect.stringContaining("super-admin") });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each(["ordinary admin", "renter"])("denies a %s without calling the Rewards API", async () => {
    mocks.requireSuperAdmin.mockRejectedValue(new Error("forbidden"));
    await expect(updateRentEarningRuleAction(initial, form())).resolves.toMatchObject({ status: "failed" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("rejects when GCP super-admin authority is absent", async () => {
    mocks.requireSuperAdmin.mockRejectedValue(new Error("forbidden"));
    await expect(updateRentEarningRuleAction(initial, form())).resolves.toMatchObject({ status: "failed" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("reports an unknown outcome and allows only the original intent to reuse its key", async () => {
    mocks.create.mockResolvedValue({ state: "unavailable" });
    const uncertain = await updateRentEarningRuleAction(initial, form());
    expect(uncertain).toMatchObject({ status: "unknown", idempotencyKey: key, retry: { pointsPerPound: 2, monthlyMaxPoints: 1800, reason: "Launch economics adjustment" } });
    expect(uncertain.message).not.toMatch(/Nothing was changed|did not save/);
    await expect(updateRentEarningRuleAction(uncertain, form({ monthlyMaxPoints: "2000" }))).resolves.toMatchObject({ status: "unknown", idempotencyKey: key });
    expect(mocks.create).toHaveBeenCalledOnce();
    await updateRentEarningRuleAction(uncertain, form());
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[1]).toEqual(mocks.create.mock.calls[0]);
  });
});
