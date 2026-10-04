// Mocked web boundary only: no real sessions, accounts, ledger or API writes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ credential: vi.fn(), headers: vi.fn(), revalidatePath: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/rewards/api-credential", () => ({
  rewardsApiBearerCredential: mocks.credential,
  RewardsApiCredentialError: class extends Error { constructor(readonly reason: string) { super(reason); } },
}));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { declareClubSpend, redeemClubOffer } from "@/app/app/club-actions";
import { activateClubOffer, getClubRedemption, getClubRedemptions, getRenterClubOffer, getRenterClubStatus, saveClubSpend } from "@/lib/rewards/renter-club-transport";
import type { ClubActivateState } from "@/lib/rewards/renter-club-contract";

const offerId = "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78";
const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const id = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const quoteToken = "a".repeat(43);
const status = { rentVerified: true, membershipReference: `AQ-${id}` };
const offer = { offerId, partnerId, partnerName: "Fixture", title: "Fixture", description: "Fixture", terms: "Fixture", validTo: "2026-10-31", pointsCost: 0, eligible: true, quoteToken };
const redemption = { id, offerId, partnerId, partnerName: "Fixture", offerTitle: "Fixture", terms: "Frozen fixture", reference: "Fixture reference", activatedAt: "2026-09-30T12:00:00.000Z", liveUntil: "2026-09-30T12:10:00.000Z", status: "activated", pointsCost: 0 };
const input = { offerId, quoteToken, idempotencyKey: key, staffReady: "yes" as const };
const initial: ClubActivateState = { status: "idle", idempotencyKey: key };
const fetchMock = vi.fn();
const unsafeOrigins: Record<string, string>[] = [
  {}, { origin: "https://other.example.test", host: "web.example.test" }, { origin: "null", host: "web.example.test" },
  { origin: "https://web.example.test", host: "web.example.test", "sec-fetch-site": "same-site" },
  { origin: "http://web.example.test", host: "web.example.test", "x-forwarded-proto": "https" },
];
function form(values: Record<string, string> = input) {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubGlobal("fetch", fetchMock);
  mocks.credential.mockResolvedValue("fixture-credential");
  mocks.headers.mockResolvedValue(new Headers({ origin: "https://web.example.test", host: "web.example.test", "sec-fetch-site": "same-origin" }));
  mocks.redirect.mockImplementation((path: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { path }); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("renter club server HTTP and actions", () => {
  it("fails closed with flag off before auth, headers or HTTP", async () => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "TRUE");
    await expect(getRenterClubStatus()).rejects.toMatchObject({ code: "disabled" });
    await expect(activateClubOffer(input)).rejects.toMatchObject({ code: "disabled" });
    expect(await redeemClubOffer(initial, form())).toMatchObject({ status: "failed", retryable: false });
    expect(await declareClubSpend({ status: "idle" }, form({ redemptionId: id, spendBand: "under_10" }))).toMatchObject({ status: "failed" });
    expect(mocks.credential).not.toHaveBeenCalled();
    expect(mocks.headers).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(unsafeOrigins)("refuses unsafe mutation origin %j before auth or API", async (incoming) => {
    mocks.headers.mockResolvedValue(new Headers(incoming));
    await expect(activateClubOffer(input)).rejects.toMatchObject({ code: "origin" });
    await expect(saveClubSpend(id, "under_10")).rejects.toMatchObject({ code: "origin" });
    expect(mocks.credential).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["https://evil.test@rewards.example.test", "https://rewards.example.test/api", "https://rewards.example.test?x=1", "https://rewards.example.test#x", "http://rewards.example.test", "file:///etc/passwd", ""])("rejects invalid configured API origin %s", async (origin) => {
    vi.stubEnv("REWARDS_API_BASE_URL", origin);
    await expect(getRenterClubStatus()).rejects.toMatchObject({ code: "unavailable" });
    expect(mocks.credential).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never POSTs before authoritative rent verification", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ...status, rentVerified: false }));
    expect(await redeemClubOffer(initial, form())).toMatchObject({ status: "failed", verifyRent: true, idempotencyKey: key });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("rejects malformed IDs, added ownership, duplicate fields and changed keys before HTTP", async () => {
    await expect(getRenterClubOffer("../admin")).rejects.toMatchObject({ code: "invalid" });
    await expect(getClubRedemption("../admin")).rejects.toMatchObject({ code: "invalid" });
    const patches: Record<string, string>[] = [{ quoteToken: "short" }, { idempotencyKey: id }, { memberId: id }, { pointsCost: "0" }];
    for (const patch of patches) expect(await redeemClubOffer(initial, form({ ...input, ...patch }))).toMatchObject({ status: "failed" });
    const duplicate = form(); duplicate.append("offerId", offerId);
    expect(await redeemClubOffer(initial, duplicate)).toMatchObject({ status: "failed" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("activates exact zero-point quote with a UUID key then redirects automatically", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(status)).mockResolvedValueOnce(Response.json(redemption, { status: 201 }));
    await expect(redeemClubOffer(initial, form())).rejects.toMatchObject({ path: `/app/local-offers/${id}` });
    expect(fetchMock).toHaveBeenLastCalledWith("https://rewards.example.test/v1/club/redemptions", expect.objectContaining({
      method: "POST", body: JSON.stringify({ offerId, quoteToken }), cache: "no-store", redirect: "error",
      headers: expect.objectContaining({ authorization: "Bearer fixture-credential", "idempotency-key": key, "cache-control": "private, no-store" }),
    }));
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/app/local-offers");
    // No reveal, QR or merchant-honoured mutation is part of activation.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the same quote and key after ambiguous POST failure", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(status)).mockRejectedValueOnce(new Error("private transport detail"));
    const retry = await redeemClubOffer(initial, form());
    expect(retry).toMatchObject({ status: "failed", retryable: true, idempotencyKey: key });
    expect(JSON.stringify(retry)).not.toContain("private");
    fetchMock.mockResolvedValueOnce(Response.json(status)).mockResolvedValueOnce(Response.json(redemption));
    await expect(redeemClubOffer(retry, form())).rejects.toMatchObject({ path: `/app/local-offers/${id}` });
    const posts = fetchMock.mock.calls.filter(([, init]) => init.method === "POST");
    expect(posts.map(([, init]) => init.headers["idempotency-key"])).toEqual([key, key]);
    expect(posts.map(([, init]) => init.body)).toEqual([JSON.stringify({ offerId, quoteToken }), JSON.stringify({ offerId, quoteToken })]);
  });

  it("rejects malformed or mismatched acknowledgements without granting access", async () => {
    for (const patch of [{ pointsCost: 500 }, { offerId: id }, { memberId: id }, { status: "redeemed" }]) {
      fetchMock.mockResolvedValueOnce(Response.json(status)).mockResolvedValueOnce(Response.json({ ...redemption, ...patch }));
      expect(await redeemClubOffer(initial, form())).toMatchObject({ status: "failed", retryable: true, idempotencyKey: key });
    }
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("does not expose API bodies or turn a refusal into granted access", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(status)).mockResolvedValueOnce(Response.json({ message: "private detail", code: "internal" }, { status: 403 }));
    const result = await redeemClubOffer(initial, form());
    expect(result).toMatchObject({ status: "failed", retryable: false });
    expect(JSON.stringify(result)).not.toMatch(/private|internal|credential/);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("reads scoped offers, durable history and details without caching", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(offer)).mockResolvedValueOnce(Response.json({ items: [redemption] })).mockResolvedValueOnce(Response.json(redemption));
    await expect(getRenterClubOffer(offerId)).resolves.toMatchObject({ pointsCost: 0, quoteToken });
    await expect(getClubRedemptions()).resolves.toHaveLength(1);
    await expect(getClubRedemption(id)).resolves.toMatchObject({ id });
    for (const [, init] of fetchMock.mock.calls) expect(init).toMatchObject({ cache: "no-store", redirect: "error", headers: { "cache-control": "private, no-store" } });
  });

  it("rejects wrong IDs and extra fields on read responses", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ...offer, offerId: id }));
    await expect(getRenterClubOffer(offerId)).rejects.toMatchObject({ code: "unavailable" });
    fetchMock.mockResolvedValueOnce(Response.json({ ...redemption, id: offerId }));
    await expect(getClubRedemption(id)).rejects.toMatchObject({ code: "unavailable" });
    fetchMock.mockResolvedValueOnce(Response.json({ items: [redemption], extra: true }));
    await expect(getClubRedemptions()).rejects.toMatchObject({ code: "unavailable" });
  });

  it("saves optional declared range separately and verifies persistence with GET", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(Response.json({ ...redemption, spendBand: "10_24" }));
    expect(await declareClubSpend({ status: "idle" }, form({ redemptionId: id, spendBand: "10_24" }))).toEqual({ status: "saved", spendBand: "10_24" });
    expect(fetchMock).toHaveBeenNthCalledWith(1, `https://rewards.example.test/v1/club/redemptions/${id}/spend`, expect.objectContaining({ method: "POST", body: JSON.stringify({ spendBand: "10_24" }) }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, `https://rewards.example.test/v1/club/redemptions/${id}`, expect.objectContaining({ method: "GET" }));
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("optional range failure never retries or changes activation, and accepts no amount", async () => {
    const data = form({ redemptionId: id, spendBand: "10_24", amountPence: "1500" });
    expect(await declareClubSpend({ status: "idle" }, data)).toMatchObject({ status: "failed" });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    expect(await declareClubSpend({ status: "idle" }, form({ redemptionId: id, spendBand: "under_10" }))).toMatchObject({ status: "failed", message: expect.stringContaining("activation is unchanged") });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
