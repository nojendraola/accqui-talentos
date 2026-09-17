import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getClaims: vi.fn(), getSession: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth }) }));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
import { getMemberFavourites, setMemberFavourite } from "@/lib/rewards/gateway";
import { saveFavourite } from "@/app/app/favourite-actions";

const partnerId = "550e8400-e29b-41d4-a716-446655440000";
const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubGlobal("fetch", fetchMock);
  auth.getClaims.mockResolvedValue({ data: { claims: { sub: "member-a" } }, error: null });
  auth.getSession.mockResolvedValue({ data: { session: { user: { id: "member-a" }, access_token: "test-token" } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe("mocked Rewards server boundary", () => {
  it("rejects a missing session before contacting Rewards", async () => {
    auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const result = await saveFavourite({ partnerId, favourite: true });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("sign in") });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects mismatched claims and session identity", async () => {
    auth.getClaims.mockResolvedValue({ data: { claims: { sub: "member-b" } }, error: null });
    await expect(getMemberFavourites()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("does not allow a browser to select the member", async () => {
    expect(await saveFavourite({ partnerId, favourite: true, memberId: "other" })).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("forwards only the desired state with a server-side bearer token", async () => {
    fetchMock.mockResolvedValue(Response.json({ partnerId, favourite: true }));
    expect(await setMemberFavourite({ partnerId, favourite: true })).toEqual({ partnerId, favourite: true });
    expect(fetchMock).toHaveBeenCalledWith(`https://rewards.example.test/v1/catalogue/favourites/${partnerId}`, expect.objectContaining({ method: "PUT", cache: "no-store", body: '{"favourite":true}', headers: expect.objectContaining({ authorization: "Bearer test-token" }) }));
  });
  it.each([401, 403, 404, 500])("never acknowledges a rejected save (%s)", async (status) => {
    fetchMock.mockResolvedValue(new Response("private downstream detail", { status }));
    const result = await saveFavourite({ partnerId, favourite: true });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("private downstream");
    expect(JSON.stringify(result)).not.toContain("test-token");
  });
  it("rejects a mismatched acknowledgement", async () => {
    fetchMock.mockResolvedValue(Response.json({ partnerId, favourite: false }));
    expect(await saveFavourite({ partnerId, favourite: true })).toMatchObject({ ok: false });
  });
  it("surfaces transport failure", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(await saveFavourite({ partnerId, favourite: true })).toMatchObject({ ok: false });
  });
  it("reads member state without leaking recents or other fields", async () => {
    fetchMock.mockResolvedValue(Response.json({ favourites: [partnerId], recents: [], internal: "hidden" }));
    expect(await getMemberFavourites()).toEqual([partnerId]);
  });
});
