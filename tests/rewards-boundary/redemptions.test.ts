import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: { getClaims: vi.fn(), getSession: vi.fn() },
  credential: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn((path: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { path }); }),
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: mocks.auth }) }));
vi.mock("@/lib/rewards/api-credential", () => ({
  rewardsApiBearerCredential: mocks.credential,
  RewardsApiCredentialError: class RewardsApiCredentialError extends Error { constructor(readonly reason: string) { super(reason); } },
}));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { reserveOffer, revealVoucher } from "@/app/app/redemption-actions";
import { getMemberRedemption, getOfferQuote } from "@/lib/rewards/gateway";
import { initialReserveState } from "@/lib/rewards/redemption-action";

const offerId = "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78";
const redemptionId = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const idempotencyKey = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const quoteToken = "a".repeat(43);
const fetchMock = vi.fn();
const initial = initialReserveState(idempotencyKey);

function reserveForm(overrides: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ offerId, quoteToken, idempotencyKey, ...overrides })) data.set(key, value);
  return data;
}

function revealForm(id = redemptionId) {
  const data = new FormData();
  data.set("redemptionId", id);
  return data;
}

function quote(overrides: Record<string, unknown> = {}) {
  return {
    offerId, partnerId: "62b4f614-b8ed-46f9-b46f-8ded74139b47", partnerName: "Test Coffee", title: "Free coffee",
    description: "One coffee", terms: "One per member", pointsCost: 500, availablePoints: 1_250, canAfford: true,
    voucherValidityMinutes: 10, benefitSummary: "A free coffee", restrictionsSummary: "Excludes extras", quoteToken, ...overrides,
  };
}

function redemption(overrides: Record<string, unknown> = {}) {
  return {
    id: redemptionId, offerId, partnerId: "62b4f614-b8ed-46f9-b46f-8ded74139b47", partnerName: "Test Coffee",
    title: "Free coffee", pointsCost: 500, status: "reserved", reservedAt: "2026-09-22T16:00:00.000Z",
    reservationExpiresAt: "2026-09-23T16:00:00.000Z", ...overrides,
  };
}

function apiError(status: number, code: string) {
  return Response.json({ code, message: "downstream private detail", requestId: "req-1" }, { status });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.redirect.mockImplementation((path: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { path }); });
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubEnv("REWARDS_REDEMPTIONS_ENABLED", "true");
  vi.stubGlobal("fetch", fetchMock);
  mocks.credential.mockResolvedValue("test-token");
  mocks.auth.getClaims.mockResolvedValue({ data: { claims: { sub: "member-a" } }, error: null });
  mocks.auth.getSession.mockResolvedValue({ data: { session: { user: { id: "member-a" }, access_token: "test-token" } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("member redemption web boundary", () => {
  it("fails closed before authentication or network access", async () => {
    vi.stubEnv("REWARDS_REDEMPTIONS_ENABLED", "false");
    expect(await reserveOffer(initial, reserveForm())).toMatchObject({ status: "failed", retryable: false });
    expect(await revealVoucher({ status: "idle" }, revealForm())).toMatchObject({ status: "failed" });
    await expect(getOfferQuote(offerId)).rejects.toMatchObject({ status: 503 });
    await expect(getMemberRedemption(redemptionId)).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a changed idempotency key or malformed quote token before network access", async () => {
    expect(await reserveOffer(initial, reserveForm({ idempotencyKey: "e9bc5458-a979-4a98-957f-d93d3f6550a1" }))).toMatchObject({ status: "failed" });
    expect(await reserveOffer(initial, reserveForm({ quoteToken: "short" }))).toMatchObject({ status: "failed" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reserves once with the page key and redirects to the voucher without revealing it", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(redemption(), { status: 201 }));
    await expect(reserveOffer(initial, reserveForm())).rejects.toMatchObject({ path: `/app/vouchers/${redemptionId}` });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("https://rewards.example.test/v1/redemptions", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ offerId, quoteToken }),
      headers: expect.objectContaining({ authorization: "Bearer test-token", "idempotency-key": idempotencyKey }),
    }));
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/app", "layout");
  });

  it("keeps the key after a transport failure so a retry cannot spend twice", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    const first = await reserveOffer(initial, reserveForm());
    expect(first).toMatchObject({ status: "failed", retryable: true, idempotencyKey });
    fetchMock.mockResolvedValueOnce(Response.json(redemption(), { status: 201 }));
    await expect(reserveOffer(first, reserveForm())).rejects.toMatchObject({ path: `/app/vouchers/${redemptionId}` });
    const keys = fetchMock.mock.calls.map(([, init]) => (init as { headers: Record<string, string> }).headers["idempotency-key"]);
    expect(keys).toEqual([idempotencyKey, idempotencyKey]);
  });

  it.each([
    ["quote_changed", 409, true],
    ["insufficient_points", 409, true],
    ["offer_capacity_reached", 409, undefined],
    ["redemption_limit_reached", 409, undefined],
  ])("maps %s to renter copy, a fresh key and no downstream text", async (code, status, refresh) => {
    fetchMock.mockResolvedValueOnce(apiError(status, code));
    const result = await reserveOffer(initial, reserveForm());
    expect(result).toMatchObject({ status: "failed", retryable: false, refreshQuote: refresh });
    expect(result.idempotencyKey).not.toBe(idempotencyKey);
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("rejects a reservation acknowledgement for a different offer", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(redemption({ offerId: "11111111-2aa9-4bf8-bd82-40fa7a93fd78" }), { status: 201 }));
    expect(await reserveOffer(initial, reserveForm())).toMatchObject({ status: "failed" });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("reveals a voucher code without caching it", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(redemption({ status: "revealed", code: "ACQ-4827-XP", voucherExpiresAt: "2026-09-22T16:10:00.000Z" })));
    const result = await revealVoucher({ status: "idle" }, revealForm());
    expect(result).toMatchObject({ status: "revealed", code: "ACQ-4827-XP", voucherExpiresAt: "2026-09-22T16:10:00.000Z" });
    expect(fetchMock).toHaveBeenCalledWith(`https://rewards.example.test/v1/redemptions/${redemptionId}/reveal`, expect.objectContaining({ method: "POST", cache: "no-store" }));
  });

  it("reports an expired voucher and refreshes balances", async () => {
    fetchMock.mockResolvedValueOnce(apiError(410, "voucher_expired"));
    expect(await revealVoucher({ status: "idle" }, revealForm())).toMatchObject({ status: "failed", expired: true });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/app", "layout");
  });

  it("refuses a malformed voucher id before network access", async () => {
    expect(await revealVoucher({ status: "idle" }, revealForm("../../admin"))).toMatchObject({ status: "failed" });
    await expect(getMemberRedemption("../../admin")).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads a single voucher and rejects a mismatched id", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(redemption({ status: "redeemed", redeemedAt: "2026-09-22T16:03:00.000Z" })));
    await expect(getMemberRedemption(redemptionId)).resolves.toMatchObject({ status: "redeemed" });
    fetchMock.mockResolvedValueOnce(Response.json(redemption({ id: "22222222-e4df-4500-9072-f22b89a4fa47" })));
    await expect(getMemberRedemption(redemptionId)).rejects.toThrow("Voucher mismatch");
  });

  it("never trusts a malformed quote", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(quote({ quoteToken: "private-invalid-token" })));
    await expect(getOfferQuote(offerId)).rejects.toThrow("Invalid quote token");
  });
});
