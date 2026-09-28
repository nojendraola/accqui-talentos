import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: { getClaims: vi.fn(), getSession: vi.fn() },
  credential: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: mocks.auth }) }));
vi.mock("@/lib/rewards/api-credential", () => ({
  rewardsApiBearerCredential: mocks.credential,
  RewardsApiCredentialError: class RewardsApiCredentialError extends Error { constructor(readonly reason: string) { super(reason); } },
}));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { submitVisitCheckIn } from "@/app/app/visit-actions";
import { submitMemberVisitCheckIn } from "@/lib/rewards/gateway";
import { initialVisitCheckInState } from "@/lib/rewards/visits";

const code = "A7QK-3MTX-9BRP";
const canonicalCode = "A7QK3MTX9BRP";
const idempotencyKey = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const fetchMock = vi.fn();
const initial = initialVisitCheckInState(idempotencyKey);

function form(overrides: { code?: string; idempotencyKey?: string; memberId?: string } = {}) {
  const data = new FormData();
  data.set("code", overrides.code ?? code);
  data.set("idempotencyKey", overrides.idempotencyKey ?? idempotencyKey);
  if (overrides.memberId) data.set("memberId", overrides.memberId);
  return data;
}

function acknowledgement(overrides: Record<string, unknown> = {}) {
  return {
    visitId: "visit-01",
    status: "confirmed",
    verifiedAt: "2026-09-15T12:00:00.000Z",
    perVisitPoints: 150,
    bonusPoints: 500,
    totalPoints: 650,
    journey: {
      campaignId: "campaign-01",
      partnerId: "partner-01",
      visits: 4,
      target: 4,
      completed: true,
      bonusAwarded: true,
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubEnv("REWARDS_VISIT_CHECKIN_ENABLED", "true");
  vi.stubGlobal("fetch", fetchMock);
  mocks.credential.mockResolvedValue("test-token");
  mocks.auth.getClaims.mockResolvedValue({ data: { claims: { sub: "member-a" } }, error: null });
  mocks.auth.getSession.mockResolvedValue({ data: { session: { user: { id: "member-a" }, access_token: "test-token" } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("visit check-in web boundary", () => {
  it("is independently default-off before authentication or network access", async () => {
    vi.stubEnv("REWARDS_VISIT_CHECKIN_ENABLED", "false");
    expect(await submitVisitCheckIn(initial, form())).toMatchObject({ ok: false, code: "disabled" });
    expect(mocks.auth.getClaims).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects malformed input before authentication", async () => {
    expect(await submitVisitCheckIn(initial, form({ code: "short" }))).toMatchObject({ ok: false, code: "invalid" });
    expect(mocks.auth.getClaims).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("derives ownership from GCP and ignores a client-selected member identity", async () => {
    fetchMock.mockResolvedValue(Response.json(acknowledgement(), { status: 201 }));
    expect(await submitVisitCheckIn(initial, form({ memberId: "member-b" }))).toMatchObject({ ok: true, code: "confirmed" });
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(body).not.toHaveProperty("memberId");
  });

  it("forwards only the canonical code, session bearer and idempotency key", async () => {
    fetchMock.mockResolvedValue(Response.json(acknowledgement(), { status: 201 }));
    expect(await submitMemberVisitCheckIn({ code, idempotencyKey })).toMatchObject({ totalPoints: 650 });
    expect(fetchMock).toHaveBeenCalledWith("https://rewards.example.test/v1/visits/check-ins", expect.objectContaining({
      method: "POST",
      cache: "no-store",
      body: JSON.stringify({ code: canonicalCode }),
      headers: expect.objectContaining({
        authorization: "Bearer test-token",
        "idempotency-key": idempotencyKey,
      }),
    }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ code: canonicalCode });
  });

  it("returns points only after a strict confirmed acknowledgement and refreshes ledger views", async () => {
    fetchMock.mockResolvedValue(Response.json(acknowledgement(), { status: 201 }));
    const result = await submitVisitCheckIn(initial, form());
    expect(result).toMatchObject({ ok: true, code: "confirmed", perVisitPoints: 150, bonusPoints: 500, totalPoints: 650 });
    expect(mocks.revalidatePath.mock.calls.map(([path]) => path)).toEqual(["/app", "/app/activity", "/app/journeys"]);
  });

  it.each([
    acknowledgement({ totalPoints: 999 }),
    acknowledgement({ status: "pending" }),
    acknowledgement({ journey: { ...acknowledgement().journey, visits: 5, target: 4 } }),
    acknowledgement({ bonusPoints: -1, totalPoints: 149 }),
  ])("never acknowledges inconsistent or unconfirmed downstream data", async (body) => {
    fetchMock.mockResolvedValue(Response.json(body, { status: 201 }));
    const result = await submitVisitCheckIn(initial, form());
    expect(result).toMatchObject({ ok: false, code: "unavailable" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([400, 401, 403, 404, 409, 410, 429, 500, 503])("does not leak or imply an award after downstream rejection (%s)", async (status) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ message: `private ${code} test-token` }), { status }));
    const result = await submitVisitCheckIn(initial, form());
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(code);
    expect(JSON.stringify(result)).not.toContain("test-token");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("does not acknowledge a transport failure", async () => {
    fetchMock.mockRejectedValue(new Error("offline with private details"));
    expect(await submitVisitCheckIn(initial, form())).toMatchObject({ ok: false, code: "unavailable" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
