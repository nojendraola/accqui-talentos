import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ credential: vi.fn(), access: vi.fn(), deleteCookie: vi.fn() }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: mocks.access }));
vi.mock("@/lib/auth/identity-platform-config", () => ({
  identityPlatformSessionConfig: () => ({ sessionCookieName: "__session", csrfCookieName: "__session_csrf" }),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ delete: mocks.deleteCookie }) }));

import { deleteRewardsAccount } from "@/lib/rewards/account-deletion";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_ACCOUNT_DELETION_ENABLED", "true");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubGlobal("fetch", fetchMock);
  mocks.credential.mockResolvedValue("gcp-session");
  mocks.access.mockResolvedValue({ state: "ready", assignments: [], hasMore: false });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("GCP Rewards account deletion", () => {
  it("fails closed when disabled", async () => {
    vi.stubEnv("REWARDS_ACCOUNT_DELETION_ENABLED", "false");
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses anyone with governed business access", async () => {
    mocks.access.mockResolvedValue({ state: "ready", assignments: [{ status: "active" }], hasMore: false });
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "business_access" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deletes Cloud SQL/GCS data first and then clears Identity Platform cookies", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "deleted" });
    expect(fetchMock).toHaveBeenCalledWith("https://rewards.example.test/v1/member/account", expect.objectContaining({
      method: "DELETE", headers: expect.objectContaining({ authorization: "Bearer gcp-session" }),
    }));
    expect(mocks.deleteCookie).toHaveBeenCalledWith("__session");
    expect(mocks.deleteCookie).toHaveBeenCalledWith("__session_csrf");
  });

  it("treats account_deletion_cleanup_pending as a closure and clears cookies as on 204", async () => {
    fetchMock.mockResolvedValue(Response.json({ code: "account_deletion_cleanup_pending" }, { status: 503 }));
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "cleanup_pending" });
    expect(mocks.deleteCookie).toHaveBeenCalledWith("__session");
    expect(mocks.deleteCookie).toHaveBeenCalledWith("__session_csrf");
  });

  it.each([
    ["recent_auth_required", 401, "reauthenticate"],
    ["web_account_deletion_unavailable", 503, "disabled"],
    ["anything_else", 500, "unavailable"],
  ])("keeps identity state when the API answers %s", async (code, status, outcome) => {
    fetchMock.mockResolvedValue(Response.json({ code }, { status }));
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: outcome });
    expect(mocks.deleteCookie).not.toHaveBeenCalled();
  });

  it("fails closed when the Identity Platform session is unavailable", async () => {
    mocks.credential.mockRejectedValue(new Error("unavailable"));
    await expect(deleteRewardsAccount()).resolves.toEqual({ status: "unauthenticated" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
