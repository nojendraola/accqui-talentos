import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSession: vi.fn(),
  signOut: vi.fn(),
  accessCount: vi.fn(),
  deleteUser: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: mocks.getUser, getSession: mocks.getSession, signOut: mocks.signOut },
    from: () => ({ select: () => ({ eq: () => ({ in: mocks.accessCount }) }) }),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({ auth: { admin: { deleteUser: mocks.deleteUser } } }),
}));

import { deleteRewardsAccount } from "@/lib/rewards/account-deletion";

const fetchMock = vi.fn();
const userId = "7f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";

beforeEach(() => {
  vi.stubEnv("REWARDS_ACCOUNT_DELETION_ENABLED", "true");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubGlobal("fetch", fetchMock);
  mocks.getUser.mockResolvedValue({ data: { user: { id: userId, is_anonymous: false } } });
  mocks.getSession.mockResolvedValue({ data: { session: { user: { id: userId }, access_token: "token" } } });
  mocks.accessCount.mockResolvedValue({ error: null, count: 0 });
  mocks.deleteUser.mockResolvedValue({ error: null });
  mocks.signOut.mockResolvedValue({ error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe("rewards web account deletion", () => {
  it("fails closed when disabled", async () => {
    vi.stubEnv("REWARDS_ACCOUNT_DELETION_ENABLED", "false");
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("refuses anyone who still has business access", async () => {
    mocks.accessCount.mockResolvedValue({ error: null, count: 1 });
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "business_access" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deletes Rewards data first, then the sign-in identity, then signs out", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "deleted" });
    expect(fetchMock).toHaveBeenCalledWith("https://rewards.example.test/v1/member/account", expect.objectContaining({ method: "DELETE", headers: expect.objectContaining({ authorization: "Bearer token" }) }));
    expect(mocks.deleteUser).toHaveBeenCalledWith(userId);
    expect(mocks.signOut).toHaveBeenCalled();
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(mocks.deleteUser.mock.invocationCallOrder[0]);
  });

  it.each([
    ["recent_auth_required", 401, "reauthenticate"],
    ["account_deletion_cleanup_pending", 503, "cleanup_pending"],
    ["web_account_deletion_unavailable", 503, "disabled"],
    ["anything_else", 500, "unavailable"],
  ])("keeps the sign-in identity when the API answers %s", async (code, status, outcome) => {
    fetchMock.mockResolvedValue(Response.json({ code }, { status }));
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: outcome });
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("reports identity removal failure honestly after data deletion", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    mocks.deleteUser.mockResolvedValue({ error: { status: 500, message: "boom" } });
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "identity_pending" });
  });

  it("rejects a mismatched session", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: { user: { id: "someone-else" }, access_token: "token" } } });
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "unauthenticated" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
