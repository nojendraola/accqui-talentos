import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  credential: vi.fn(), cookies: vi.fn(), verify: vi.fn(),
}));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/lib/auth/identity-platform-config", () => ({
  identityPlatformSessionConfig: () => ({ sessionCookieName: "__session" }),
}));
vi.mock("@/lib/auth/identity-platform-session", () => ({ verifyIdentityPlatformSession: mocks.verify }));

import { getAdminPartnerAccessSummary, getOwnPartnerAccess, requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";

const row = { id: "00000000-0000-4000-8000-000000000001", partner_id: "00000000-0000-4000-8000-000000000002", role: "manager", status: "active" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards-api.example.test");
  mocks.credential.mockResolvedValue("gcp-session");
  mocks.cookies.mockResolvedValue({ get: () => ({ value: "gcp-session" }) });
  mocks.verify.mockResolvedValue({ uid: "firebase-uid", verifiedEmail: "founder@example.test" });
});

describe("GCP partner access read boundary", () => {
  it("reads only the caller's Cloud SQL assignments through the Rewards API", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://rewards-api.example.test/v1/web/partner-access");
      expect(init.headers).toMatchObject({ authorization: "Bearer gcp-session" });
      return new Response(JSON.stringify({ assignments: [row], hasMore: false }), { status: 200 });
    }));
    await expect(getOwnPartnerAccess()).resolves.toEqual({ state: "ready", assignments: [row], hasMore: false });
  });

  it.each([[401, "unauthenticated"], [403, "forbidden"], [503, "unavailable"]] as const)(
    "fails closed for API status %s", async (status, state) => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status })));
      await expect(getOwnPartnerAccess()).resolves.toEqual({ state });
    },
  );

  it("rejects malformed assignment authority", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ assignments: [{ ...row, role: "super_admin" }], hasMore: false }), { status: 200 })));
    await expect(getOwnPartnerAccess()).resolves.toEqual({ state: "unavailable" });
  });

  it("requires a verified Identity Platform session and backend super-admin authority", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ counts: [{ status: "active", count: 2 }] }), { status: 200 })));
    await expect(requireRewardsSuperAdmin()).resolves.toEqual({
      userId: "firebase-uid", email: "founder@example.test", role: "super_admin",
    });
    expect(mocks.verify).toHaveBeenCalledWith("gcp-session", expect.any(Object));
  });

  it("never grants admin authority when the GCP API refuses it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 403 })));
    await expect(getAdminPartnerAccessSummary()).resolves.toEqual({ state: "forbidden" });
    await expect(requireRewardsSuperAdmin()).rejects.toThrow("Super-admin access is required");
  });
});
