import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ credential: vi.fn(), access: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: mocks.access }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { getClubPartnerActivity, getClubPartnerSummary, confirmClubBenefit } from "@/lib/rewards/renter-club-partner";
import { confirmLocalBenefit } from "@/app/partners/portal/club-actions";

const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const redemptionId = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const initial = { status: "idle" as const, message: "", idempotencyKey: key };
const fetchMock = vi.fn();
const receipt = (patch = {}) => ({ id: redemptionId, offerId: "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78", partnerId, partnerName: "Local business", offerTitle: "20% off", terms: "Show staff before paying.", reference: "RCL-REFERENCE", activatedAt: "2026-09-30T10:00:00.000Z", liveUntil: "2026-09-30T10:10:00.000Z", status: "activated", pointsCost: 0, ...patch });
function form(patch: Record<string, string> = {}) {
  const data = new FormData();
  for (const [name, value] of Object.entries({ partnerId, redemptionId, idempotencyKey: key, ...patch })) data.set(name, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubGlobal("fetch", fetchMock);
  mocks.credential.mockResolvedValue("synthetic-credential");
  mocks.access.mockResolvedValue({ state: "ready", assignments: [{ partner_id: partnerId, role: "manager", status: "active" }] });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("club business transport and action boundary", () => {
  it("fails closed without the exact flag before authentication or HTTP", async () => {
    for (const value of ["false", "TRUE", "1"]) {
      vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", value);
      expect((await confirmLocalBenefit(initial, form())).status).toBe("error");
      await expect(getClubPartnerActivity(partnerId)).rejects.toMatchObject({ status: 503 });
    }
    expect(mocks.credential).not.toHaveBeenCalled();
    expect(mocks.access).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects invalid identifiers and changed action keys before HTTP", async () => {
    await expect(getClubPartnerActivity("not-a-uuid")).rejects.toMatchObject({ status: 400 });
    expect((await confirmLocalBenefit(initial, form({ idempotencyKey: redemptionId }))).status).toBe("error");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    { state: "unauthenticated" }, { state: "forbidden" },
    { state: "ready", assignments: [{ partner_id: partnerId, role: "readonly", status: "active" }] },
    { state: "ready", assignments: [{ partner_id: redemptionId, role: "manager", status: "active" }] },
    { state: "ready", assignments: [{ partner_id: partnerId, role: "manager", status: "revoked" }] },
  ])("refuses absent or wrong business authority: %j", async (access) => {
    mocks.access.mockResolvedValue(access);
    expect((await confirmLocalBenefit(initial, form())).status).toBe("error");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("uses only the fixed business endpoint, never caches or follows redirects", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ items: [receipt()] }));
    expect(await getClubPartnerActivity(partnerId)).toEqual([receipt()]);
    expect(fetchMock).toHaveBeenCalledWith(`https://rewards.example.test/v1/web/partners/${partnerId}/club/redemptions`, expect.objectContaining({ cache: "no-store", redirect: "error", headers: { authorization: "Bearer synthetic-credential", accept: "application/json" } }));
  });
  it("rejects cross-business history and malformed confirmation acknowledgements", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ items: [receipt({ partnerId: redemptionId })] }));
    await expect(getClubPartnerActivity(partnerId)).rejects.toMatchObject({ status: 502 });
    fetchMock.mockResolvedValueOnce(Response.json(receipt()));
    await expect(confirmClubBenefit(partnerId, redemptionId, key)).rejects.toMatchObject({ status: 502 });
  });
  it("records a merchant report without claiming a verified purchase", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(receipt({ status: "honoured" })));
    const result = await confirmLocalBenefit(initial, form());
    expect(result).toMatchObject({ status: "success", idempotencyKey: key });
    expect(result.message).toContain("No payment was verified");
    expect(fetchMock).toHaveBeenCalledWith(`https://rewards.example.test/v1/web/partners/${partnerId}/club/redemptions/${redemptionId}/confirm`, expect.objectContaining({ method: "POST", body: "{}", headers: expect.objectContaining({ "idempotency-key": key }) }));
    expect(mocks.revalidate).toHaveBeenCalledWith("/partners/portal", "layout");
    expect(JSON.stringify(result)).not.toContain("synthetic-credential");
  });
  it("sanitizes API failures and keeps the same retry key", async () => {
    fetchMock.mockResolvedValueOnce(new Response("private SQL and secret", { status: 503 }));
    const result = await confirmLocalBenefit(initial, form());
    expect(result).toMatchObject({ status: "error", idempotencyKey: key });
    expect(JSON.stringify(result)).not.toContain("private SQL");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("reads scoped aggregates and rejects estimates or unsafe counts", async () => {
    const summary = { periodStart: "2026-08-31T10:00:00.000Z", periodEnd: "2026-09-30T10:00:00.000Z", activationCount: 3, honouredCount: 2, uniqueMembers: 2, repeatMembers: 1, declaredSpendCount: 1, spendBands: { under_10: 0, "10_24": 1, "25_49": 0, "50_99": 0, "100_plus": 0 } };
    fetchMock.mockResolvedValueOnce(Response.json(summary));
    expect(await getClubPartnerSummary(partnerId)).toEqual(summary);
    expect(fetchMock).toHaveBeenCalledWith(`https://rewards.example.test/v1/web/partners/${partnerId}/club/summary`, expect.objectContaining({ cache: "no-store", redirect: "error" }));
    fetchMock.mockResolvedValueOnce(Response.json({ ...summary, uniqueMembers: Number.MAX_SAFE_INTEGER + 1 }));
    await expect(getClubPartnerSummary(partnerId)).rejects.toThrow();
    fetchMock.mockResolvedValueOnce(Response.json({ ...summary, actualRevenue: 45 }));
    await expect(getClubPartnerSummary(partnerId)).rejects.toThrow();
  });
});
