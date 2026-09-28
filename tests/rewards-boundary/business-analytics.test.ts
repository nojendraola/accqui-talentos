import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getUser: vi.fn(), getSession: vi.fn(), getClaims: vi.fn() }));
const credential = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth }) }));
vi.mock("@/lib/rewards/api-credential", () => ({
  rewardsApiBearerCredential: credential,
  RewardsApiCredentialError: class RewardsApiCredentialError extends Error { constructor(readonly reason: string) { super(reason); } },
}));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));

import { getPartnerAnalytics, submitPartnerCommand } from "@/lib/rewards/partner-workspace";
import { prepareRecentViewWrite } from "@/lib/rewards/gateway";

const fetchMock = vi.fn();
const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";

function summary(overrides: Record<string, unknown> = {}) {
  return { partnerId, days: 30, from: "2026-08-24", to: "2026-09-22", profileViews: 12, offerViews: 5, reservations: 2, redemptions: 1, daily: [{ day: "2026-09-22", profileViews: 12, offerViews: 5, reservations: 2, redemptions: 1 }], ...overrides };
}

beforeEach(() => {
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubGlobal("fetch", fetchMock);
  credential.mockResolvedValue("tok");
  auth.getUser.mockResolvedValue({ data: { user: { id: "u1", is_anonymous: false } }, error: null });
  auth.getSession.mockResolvedValue({ data: { session: { user: { id: "u1" }, access_token: "tok" } }, error: null });
  auth.getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe("business analytics and command boundary", () => {
  it("reads aggregate analytics for the selected business only", async () => {
    fetchMock.mockResolvedValue(Response.json(summary()));
    await expect(getPartnerAnalytics(partnerId, 30)).resolves.toMatchObject({ profileViews: 12, redemptions: 1 });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`https://rewards.example.test/v1/web/partners/${partnerId}/analytics?days=30`);
  });

  it("rejects analytics for a different business or with negative counts", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(summary({ partnerId: "11111111-b8ed-46f9-b46f-8ded74139b47" })));
    await expect(getPartnerAnalytics(partnerId)).rejects.toThrow();
    fetchMock.mockResolvedValueOnce(Response.json(summary({ offerViews: -1 })));
    await expect(getPartnerAnalytics(partnerId)).rejects.toThrow();
  });

  it("sends the form's idempotency key so a double submit cannot create two offers", async () => {
    fetchMock.mockImplementation(async () => Response.json({ status: "authorised" }));
    await submitPartnerCommand(partnerId, { type: "offer.create", payload: { title: "x" } }, key);
    await submitPartnerCommand(partnerId, { type: "offer.create", payload: { title: "x" } }, key);
    const keys = fetchMock.mock.calls.map(([, init]) => (init as { headers: Record<string, string> }).headers["idempotency-key"]);
    expect(keys).toEqual([key, key]);
  });

  it("refuses a command without a valid key before network access", async () => {
    await expect(submitPartnerCommand(partnerId, { type: "offer.pause", resourceId: key }, "nope")).rejects.toThrow("Refresh the page");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("records a recent view later with a token read now, and never throws", async () => {
    const task = await prepareRecentViewWrite(partnerId);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(task()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(`https://rewards.example.test/v1/catalogue/recent-views/${partnerId}`, expect.objectContaining({ method: "PUT", headers: expect.objectContaining({ authorization: "Bearer tok" }) }));
  });

  it("does nothing for a malformed partner id", async () => {
    const task = await prepareRecentViewWrite("../../admin");
    await task();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
