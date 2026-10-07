import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(), session: vi.fn(), credential: vi.fn(), revalidatePath: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { getUser: mocks.user, getSession: mocks.session } }) }));
vi.mock("@/lib/rewards/api-credential", () => ({
  rewardsApiBearerCredential: mocks.credential,
  RewardsApiCredentialError: class RewardsApiCredentialError extends Error { constructor(readonly reason: string) { super(reason); } },
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { validateRewardCode } from "@/app/partners/portal/actions";
import { initialPartnerRedemptionState } from "@/lib/rewards/partner-redemption-action";
import { getPartnerRedemptions, submitPartnerCommand } from "@/lib/rewards/partner-workspace";

const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const locationId = "e40f2b5c-47ec-4693-b675-599ef94aaf37";
const offerId = "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78";
const redemptionId = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const idempotencyKey = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const initial = initialPartnerRedemptionState(idempotencyKey);
const fetchMock = vi.fn();

function form(key = idempotencyKey) {
  const data = new FormData();
  data.set("partnerId", partnerId);
  data.set("locationId", locationId);
  data.set("code", "ACQ-4827-XP");
  data.set("idempotencyKey", key);
  return data;
}

function receipt(overrides: Record<string, unknown> = {}) {
  return {
    id: redemptionId, offerId, offerTitle: "Free coffee", locationId,
    pointsCost: 500, memberRef: "M-7K2P", redeemedAt: "2026-09-22T16:03:00.000Z", status: "redeemed",
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubEnv("REWARDS_REDEMPTIONS_ENABLED", "true");
  vi.stubGlobal("fetch", fetchMock);
  mocks.credential.mockResolvedValue("partner-token");
  mocks.user.mockResolvedValue({ data: { user: { id: "staff-a", is_anonymous: false } }, error: null });
  mocks.session.mockResolvedValue({ data: { session: { user: { id: "staff-a" }, access_token: "partner-token" } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("partner redemption web boundary", () => {
  it("fails closed before authentication or network access", async () => {
    vi.stubEnv("REWARDS_REDEMPTIONS_ENABLED", "false");
    expect(await validateRewardCode(initial, form())).toMatchObject({ ok: false, code: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a changed idempotency key before network access", async () => {
    expect(await validateRewardCode(initial, form("e9bc5458-a979-4a98-957f-d93d3f6550a1"))).toMatchObject({ ok: false, code: "invalid" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the code only to the exact business bridge and returns a pseudonymous receipt", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(receipt()));
    const result = await validateRewardCode(initial, form());
    expect(result).toMatchObject({ ok: true, code: "redeemed", receipt: { memberRef: "M-7K2P", pointsCost: 500 } });
    expect(fetchMock).toHaveBeenCalledWith(
      `https://rewards.example.test/v1/web/partners/${partnerId}/redemptions/validate`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ code: "ACQ-4827-XP", locationId }),
        headers: expect.objectContaining({ authorization: "Bearer partner-token", "idempotency-key": idempotencyKey }),
      }),
    );
    expect(JSON.stringify(result)).not.toContain("partner-token");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/partners/portal/validate");
  });

  it("does not accept a malformed, expired or replayed voucher response", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ private: "ACQ-4827-XP" }), { status: 409 }));
    const result = await validateRewardCode(initial, form());
    expect(result).toMatchObject({ ok: false, code: "invalid", idempotencyKey });
    expect(JSON.stringify(result)).not.toContain("ACQ-4827-XP");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("strictly parses partner-scoped redemption history", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ items: [receipt()] }));
    expect(await getPartnerRedemptions(partnerId)).toEqual([receipt()]);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://rewards.example.test/v1/web/partners/${partnerId}/redemptions`,
      expect.objectContaining({ headers: expect.objectContaining({ authorization: "Bearer partner-token" }) }),
    );
  });

  it.each([401, 403, 503, 500])("distinguishes access or service failure from a bad voucher (%i)", async status => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status }));
    const result = await validateRewardCode(initial, form());
    expect(result).toMatchObject({ ok: false, idempotencyKey, code: status === 401 ? "authentication" : status === 403 ? "forbidden" : "unavailable" });
    expect(result.message).not.toContain("invalid, expired"); expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
  it("keeps an unknown validation key and retries only on explicit submission", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    const result = await validateRewardCode(initial, form());
    expect(result).toMatchObject({ ok: false, code: "unavailable", uncertain: true, idempotencyKey });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(Response.json(receipt()));
    await validateRewardCode(result, form());
    expect(fetchMock.mock.calls[1][1].headers["idempotency-key"]).toBe(idempotencyKey);
  });
  it("rejects a malformed or wrong-location acknowledgement as unconfirmed", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(receipt({ locationId: partnerId })));
    expect(await validateRewardCode(initial, form())).toMatchObject({ code: "unavailable", uncertain: true, idempotencyKey });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
  it.each([{ status: "pending_server_authorisation" }, { private: "raw internal detail" }])("treats an ambiguous command acknowledgement as unknown", async body => {
    fetchMock.mockResolvedValueOnce(Response.json(body));
    await expect(submitPartnerCommand(partnerId, { type: "offer.create", payload: { title: "Synthetic draft" } }, idempotencyKey)).rejects.toMatchObject({ status: 502 });
  });
  it("keeps an explicit command denial distinct from an ambiguous acknowledgement", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: "denied" }));
    await expect(submitPartnerCommand(partnerId, { type: "offer.create" }, idempotencyKey)).rejects.toMatchObject({ status: 403 });
  });
});
