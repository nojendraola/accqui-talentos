import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/rewards/api-credential", () => ({
  rewardsApiBearerCredential: async () => "identity-platform-session",
}));

afterEach(() => {
  delete process.env.REWARDS_API_BASE_URL;
  vi.unstubAllGlobals();
  vi.resetModules();
});

function serveBalance(status = 200) {
  process.env.REWARDS_API_BASE_URL = "https://rewards.example.test";
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(
    status === 200
      ? { available: 1000, pending: 0, confirmed: 1000, asOf: "2026-09-29T12:00:00.000Z" }
      : { code: "member_unavailable" },
  ), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Rewards member profile", () => {
  it("confirms membership through the Cloud SQL-backed endpoint and uses only the verified Identity Platform email", async () => {
    const fetchMock = serveBalance();
    const { getRewardsMemberProfile } = await import("@/lib/rewards/gateway");

    await expect(getRewardsMemberProfile({
      verifiedEmail: "  Ola@Accqui.com ",
    })).resolves.toEqual({
      email: "ola@accqui.com",
      displayName: "ola",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://rewards.example.test/v1/points/balance",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          authorization: "Bearer identity-platform-session",
        }),
      }),
    );
  });

  it("uses a non-personal fallback when Identity Platform has no verified email", async () => {
    serveBalance();
    const { getRewardsMemberProfile } = await import("@/lib/rewards/gateway");
    await expect(getRewardsMemberProfile({})).resolves.toEqual({
      email: null,
      displayName: "Member",
    });
  });

  it("fails closed when Cloud SQL membership cannot be confirmed", async () => {
    serveBalance(503);
    const { getRewardsMemberProfile } = await import("@/lib/rewards/gateway");
    await expect(getRewardsMemberProfile({
      verifiedEmail: "ola@accqui.com",
    })).rejects.toMatchObject({ status: 503 });
  });

  it("keeps the Rewards layout outside the shared Careers profile authority", () => {
    const source = readFileSync("src/app/app/layout.tsx", "utf8");
    expect(source).toMatch(/getRewardsMemberProfile/);
    expect(source).not.toMatch(/lib\/account\/profile|getOwnProfile|portal\/selector/);
  });
});
