import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: { getClaims: vi.fn(), getSession: vi.fn() },
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: mocks.auth }) }));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { redeemMemberOffer } from "@/app/app/redemption-actions";
import { initialRedemptionState } from "@/lib/rewards/redemption-action";

const offerId = "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78";
const redemptionId = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const idempotencyKey = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const quoteToken = "a".repeat(43);
const fetchMock = vi.fn();
const initial = initialRedemptionState(idempotencyKey);

function form(key = idempotencyKey) {
  const data = new FormData();
  data.set("offerId", offerId);
  data.set("idempotencyKey", key);
  return data;
}

function quote(overrides: Record<string, unknown> = {}) {
  return {
    offerId,
    partnerId: "62b4f614-b8ed-46f9-b46f-8ded74139b47",
    partnerName: "Test Coffee",
    title: "Free coffee",
    description: "One coffee",
    terms: "One per member",
    pointsCost: 500,
    availablePoints: 1_250,
    canAfford: true,
    voucherValidityMinutes: 10,
    benefitSummary: "A free coffee",
    restrictionsSummary: "Excludes extras",
    quoteToken,
    ...overrides,
  };
}

function redemption(overrides: Record<string, unknown> = {}) {
  return {
    id: redemptionId,
    offerId,
    partnerId: "62b4f614-b8ed-46f9-b46f-8ded74139b47",
    partnerName: "Test Coffee",
    title: "Free coffee",
    pointsCost: 500,
    status: "reserved",
    reservedAt: "2026-09-22T16:00:00.000Z",
    reservationExpiresAt: "2026-09-22T16:05:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubEnv("REWARDS_REDEMPTIONS_ENABLED", "true");
  vi.stubGlobal("fetch", fetchMock);
  mocks.auth.getClaims.mockResolvedValue({ data: { claims: { sub: "member-a" } }, error: null });
  mocks.auth.getSession.mockResolvedValue({ data: { session: { user: { id: "member-a" }, access_token: "test-token" } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("member redemption web boundary", () => {
  it("fails closed before authentication or network access", async () => {
    vi.stubEnv("REWARDS_REDEMPTIONS_ENABLED", "false");
    expect(await redeemMemberOffer(initial, form())).toMatchObject({ ok: false, code: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a changed idempotency key before network access", async () => {
    expect(await redeemMemberOffer(initial, form("e9bc5458-a979-4a98-957f-d93d3f6550a1"))).toMatchObject({ ok: false, code: "invalid" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("quotes, reserves once and reveals the short-lived voucher", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(quote()))
      .mockResolvedValueOnce(Response.json(redemption(), { status: 201 }))
      .mockResolvedValueOnce(Response.json(redemption({ status: "revealed", code: "ACQ-4827-XP", voucherExpiresAt: "2026-09-22T16:10:00.000Z" })));
    const result = await redeemMemberOffer(initial, form());
    expect(result).toMatchObject({ ok: true, code: "revealed", voucher: { code: "ACQ-4827-XP", pointsCost: 500 } });
    expect(fetchMock).toHaveBeenNthCalledWith(2, "https://rewards.example.test/v1/redemptions", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ offerId, quoteToken }),
      headers: expect.objectContaining({ authorization: "Bearer test-token", "idempotency-key": idempotencyKey }),
    }));
    expect(mocks.revalidatePath.mock.calls.map(([path]) => path)).toEqual(["/app", "/app/rewards", "/app/activity"]);
  });

  it("does not reserve when the server quote says points are insufficient", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(quote({ canAfford: false, availablePoints: 100 })));
    expect(await redeemMemberOffer(initial, form())).toMatchObject({ ok: false, code: "insufficient" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never reports success for malformed or rejected downstream data", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(quote({ quoteToken: "private-invalid-token" })));
    const result = await redeemMemberOffer(initial, form());
    expect(result).toMatchObject({ ok: false, code: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("private-invalid-token");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
