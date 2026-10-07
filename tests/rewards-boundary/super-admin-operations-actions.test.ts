import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireSuperAdmin: vi.fn(), credential: vi.fn(),
  server: vi.fn(),
  runAdminCommand: vi.fn(),
  revalidate: vi.fn(),
  redirect: vi.fn((destination: string) => {
    throw new Error(`redirect:${destination}`);
  }),
}));

vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.requireSuperAdmin }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mocks.server }));
vi.mock("@/lib/rewards/web-admin-ops", () => ({
  WEB_ADMIN_COMMANDS: ["catalogue.partner.publish", "catalogue.profile.update"],
  COMMANDS_REQUIRING_REASON: new Set<string>(),
  runAdminCommand: mocks.runAdminCommand,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import {
  adminCommandAction,
  updateAdminBusinessProfile,
} from "@/app/admin/rewards/operations-actions";

const actorId = "00000000-0000-4000-8000-000000000010";
const partnerId = "00000000-0000-4000-8000-000000000012";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const initial = { status: "idle" as const, message: "", idempotencyKey: key };

function commandForm() {
  const form = new FormData();
  form.set("type", "catalogue.partner.publish");
  form.set("resourceId", partnerId);
  form.set("idempotencyKey", key);
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
  mocks.requireSuperAdmin.mockResolvedValue({ userId: actorId, email: "founder@example.test", role: "super_admin" });
  mocks.credential.mockResolvedValue("live-session");
  mocks.server.mockResolvedValue({ auth: {
    getUser: vi.fn(async () => ({ data: { user: { id: actorId, is_anonymous: false } }, error: null })),
    getSession: vi.fn(async () => ({ data: { session: {
    access_token: "live-session",
    user: { id: actorId },
  } }, error: null })),
  } });
  mocks.runAdminCommand.mockResolvedValue({ state: "ok", data: {
    status: "authorised",
    auditId: "audit-1",
    resourceId: partnerId,
  } });
});

afterEach(() => vi.unstubAllEnvs());

describe("Super Admin catalogue operation actions", () => {
  it("fails closed before authentication and downstream calls when disabled", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false");
    await expect(adminCommandAction(initial, commandForm())).resolves.toMatchObject({
      status: "failed",
      message: expect.stringContaining("switched off"),
    });
    expect(mocks.requireSuperAdmin).not.toHaveBeenCalled();
    expect(mocks.server).not.toHaveBeenCalled();
    expect(mocks.runAdminCommand).not.toHaveBeenCalled();
  });

  it("preserves the existing super-admin session and downstream authorization when enabled", async () => {
    await expect(adminCommandAction(initial, commandForm())).resolves.toMatchObject({ status: "done" });
    expect(mocks.requireSuperAdmin).toHaveBeenCalledOnce();
    expect(mocks.runAdminCommand).toHaveBeenCalledWith(
      "live-session",
      { type: "catalogue.partner.publish", resourceId: partnerId, reason: undefined },
      key,
    );
  });

  it.each(["ordinary admin", "renter"])("denies a %s before the downstream API", async () => {
    mocks.requireSuperAdmin.mockRejectedValue(new Error("forbidden"));
    await expect(adminCommandAction(initial, commandForm())).resolves.toMatchObject({ status: "failed" });
    expect(mocks.runAdminCommand).not.toHaveBeenCalled();
  });

  it("blocks a forged direct editor action before parsing or downstream access", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false");
    await expect(updateAdminBusinessProfile(new FormData())).resolves.toMatchObject({ status: "failed", message: expect.stringContaining("switched off") });
    expect(mocks.requireSuperAdmin).not.toHaveBeenCalled();
    expect(mocks.server).not.toHaveBeenCalled();
    expect(mocks.runAdminCommand).not.toHaveBeenCalled();
  });

  it("retains the request and key after a lost acknowledgement and refuses changed retries", async () => {
    mocks.runAdminCommand.mockResolvedValue({ state: "unavailable" });
    const uncertain = await adminCommandAction(initial, commandForm());
    expect(uncertain).toMatchObject({ status: "unknown", idempotencyKey: key, retry: { type: "catalogue.partner.publish", resourceId: partnerId } });
    expect(uncertain.message).not.toMatch(/Nothing was changed|did not save/);
    await adminCommandAction(uncertain, commandForm());
    expect(mocks.runAdminCommand).toHaveBeenCalledTimes(2);
    const changed = commandForm(); changed.set("resourceId", actorId);
    await expect(adminCommandAction(uncertain, changed)).resolves.toMatchObject({ status: "unknown", idempotencyKey: key });
    expect(mocks.runAdminCommand).toHaveBeenCalledTimes(2);
  });
});
