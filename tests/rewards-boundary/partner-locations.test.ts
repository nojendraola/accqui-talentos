import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  user: vi.fn(), session: vi.fn(), credential: vi.fn(),
  CredentialError: class RewardsApiCredentialError extends Error { constructor(readonly reason: string) { super(reason); } },
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { getUser: mock.user, getSession: mock.session } }) }));
vi.mock("@/lib/rewards/api-credential", () => ({
  RewardsApiCredentialError: mock.CredentialError,
  rewardsApiBearerCredential: mock.credential,
}));
import { getPartnerLocations } from "@/lib/rewards/partner-locations";
const id = "00000000-0000-4000-8000-000000000002";
const request = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", request); vi.stubEnv("REWARDS_API_BASE_URL", "https://api.example.test");
  mock.credential.mockResolvedValue("test");
  mock.user.mockResolvedValue({ data: { user: { id: "a" } }, error: null });
  mock.session.mockResolvedValue({ data: { session: { user: { id: "a" }, access_token: "test" } }, error: null });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetAllMocks(); });
it("requires a verified user before making a request", async () => {
  mock.credential.mockRejectedValue(new mock.CredentialError("unauthenticated"));
  expect(await getPartnerLocations(id)).toEqual({ state: "unauthenticated" }); expect(request).not.toHaveBeenCalled();
});
it("rejects an invalid Identity Platform session", async () => {
  mock.credential.mockRejectedValue(new mock.CredentialError("unauthenticated"));
  expect(await getPartnerLocations(id)).toEqual({ state: "unauthenticated" }); expect(request).not.toHaveBeenCalled();
});
it("bounds and validates requested scope before contacting the API", async () => {
  expect(await getPartnerLocations("../ops/partners")).toEqual({ state: "forbidden" });
  expect(await getPartnerLocations(id, -1)).toEqual({ state: "forbidden" });
  expect(await getPartnerLocations(id, 10001)).toEqual({ state: "forbidden" }); expect(request).not.toHaveBeenCalled();
});
it("forwards only server-held bearer credentials with bounded uncached reads", async () => {
  const location = { id, name: "Branch", address: "1 Street", postcode: "TEST", status: "active" };
  request.mockResolvedValue(Response.json({ items: [{ ...location, secret: "strip" }] }));
  expect(await getPartnerLocations(id, 25)).toEqual({ state: "ready", items: [location] });
  const [url, options] = request.mock.calls[0];
  expect(String(url)).toBe(`https://api.example.test/v1/web/partners/${id}/locations?limit=25&offset=25`);
  expect(options).toMatchObject({ cache: "no-store", redirect: "error", headers: { authorization: "Bearer test" } });
});
it.each([[401, "unauthenticated"], [403, "forbidden"], [500, "unavailable"]])("handles HTTP %s without fabricated data", async (status, state) => {
  request.mockResolvedValue(new Response("private error", { status: Number(status) }));
  expect(await getPartnerLocations(id)).toEqual({ state });
});
it("distinguishes the disabled gate from an outage", async () => {
  request.mockResolvedValueOnce(Response.json({ code: "partner_reads_unavailable" }, { status: 503 }));
  expect(await getPartnerLocations(id)).toEqual({ state: "disabled" });
  request.mockResolvedValueOnce(Response.json({ code: "outage" }, { status: 503 }));
  expect(await getPartnerLocations(id)).toEqual({ state: "unavailable" });
});
it("rejects malformed successful responses", async () => {
  request.mockResolvedValue(Response.json({ items: [{ name: "Incomplete" }] }));
  expect(await getPartnerLocations(id)).toEqual({ state: "unavailable" });
});
it("fails closed when the transport throws", async () => {
  request.mockRejectedValue(new Error("private failure")); expect(await getPartnerLocations(id)).toEqual({ state: "unavailable" });
});
