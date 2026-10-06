// Actual credential/private-HTTP adapters; session verifier, ADC and HTTP are synthetic.
// No real identity, database, funding, benefit or network access.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ cookies: vi.fn(), verify: vi.fn(), config: vi.fn(), headers: vi.fn(), access: vi.fn(), fetch: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies, headers: mocks.headers }));
vi.mock("@/lib/auth/identity-platform-config", () => ({ identityPlatformSessionConfig: mocks.config }));
vi.mock("@/lib/auth/identity-platform-session", () => ({ verifyIdentityPlatformSession: mocks.verify }));
vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: mocks.access }));
import { getMemberLoyaltyPrograms, redeemMerchantLoyaltyReward, getPartnerLoyaltyPrograms, getPartnerLoyaltyOfferOptions, getPartnerLoyaltySources, recordPartnerLoyaltySource, savePartnerLoyaltyProgram } from "@/lib/rewards/merchant-loyalty-transport";
import { createRewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { input, member, policy, partnerId, foreignId, redemption, saveInput, offerOptions, source, sourceInput } from "./connected-loyalty-fixture";
const unsafeOrigins: Record<string, string>[] = [{}, { origin: "https://evil.test", host: "web.example.test" }, { origin: "null", host: "web.example.test" },
  { origin: "https://web.example.test", host: "web.example.test", "sec-fetch-site": "same-site" },
  { origin: "http://web.example.test", host: "web.example.test", "x-forwarded-proto": "https" }];

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "true"); vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "false");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test"); vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-06T11:05:00.000Z"));
  mocks.config.mockReturnValue({ sessionCookieName: "synthetic-session" });
  mocks.cookies.mockResolvedValue({ get: () => ({ value: "synthetic-revocation-checked-session" }) }); mocks.verify.mockResolvedValue({ uid: "synthetic" });
  mocks.headers.mockResolvedValue(new Headers({ origin: "https://web.example.test", host: "web.example.test", "sec-fetch-site": "same-origin" }));
  mocks.access.mockResolvedValue({ state: "ready", hasMore: false, assignments: [{ partner_id: partnerId, status: "active", role: "owner" }] });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("connected merchant loyalty credentials, ownership and HTTP", () => {
  it.each([undefined, "false", "TRUE", " true "])("fails closed before auth or HTTP for flag %s", async flag => {
    vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", flag);
    await expect(getMemberLoyaltyPrograms()).rejects.toMatchObject({ code: "disabled" });
    await expect(redeemMerchantLoyaltyReward(input)).rejects.toMatchObject({ code: "disabled" });
    await expect(savePartnerLoyaltyProgram(saveInput)).rejects.toMatchObject({ code: "disabled" });
    await expect(recordPartnerLoyaltySource(sourceInput)).rejects.toMatchObject({ code: "disabled" });
    expect(mocks.cookies).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.access).not.toHaveBeenCalled();
  });
  it.each(["missing", "revoked", "authority_off", "authority_outage"])("refuses current session %s", async mode => {
    if (mode === "missing") mocks.cookies.mockResolvedValue({ get: () => undefined });
    if (mode === "revoked") mocks.verify.mockRejectedValue(Object.assign(new Error("secret"), { name: "IdentityPlatformSessionRejectedError" }));
    if (mode === "authority_off") mocks.config.mockReturnValue(null);
    if (mode === "authority_outage") mocks.verify.mockRejectedValue(new Error("private email"));
    const code = ["missing", "revoked"].includes(mode) ? "authentication" : "unavailable";
    await expect(getMemberLoyaltyPrograms()).rejects.toMatchObject({ code }); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("forwards only the verified current session, fixed path and uncached private headers", async () => {
    mocks.fetch.mockResolvedValue(Response.json(member));
    await expect(getMemberLoyaltyPrograms()).resolves.toEqual(member);
    expect(mocks.verify).toHaveBeenCalledWith("synthetic-revocation-checked-session", { sessionCookieName: "synthetic-session" });
    expect(mocks.fetch).toHaveBeenCalledWith("https://rewards.example.test/v1/loyalty/programs", expect.objectContaining({ method: "GET", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) }));
    expect(new Headers(mocks.fetch.mock.calls[0][1].headers).get("authorization")).toBe("Bearer synthetic-revocation-checked-session");
    expect(mocks.fetch.mock.calls[0][1]).not.toHaveProperty("body");
  });
  it.each(unsafeOrigins)("refuses CSRF provenance %j", async incoming => {
    mocks.headers.mockResolvedValue(new Headers(incoming));
    await expect(redeemMerchantLoyaltyReward(input)).rejects.toMatchObject({ code: "origin" });
    await expect(savePartnerLoyaltyProgram(saveInput)).rejects.toMatchObject({ code: "origin" });
    await expect(recordPartnerLoyaltySource(sourceInput)).rejects.toMatchObject({ code: "origin" });
    expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.verify).not.toHaveBeenCalled(); expect(mocks.access).not.toHaveBeenCalled();
  });
  it("uses the genuine rent gate and refuses foreign/expired entitlements before POST", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ rentVerified: false, items: [] }));
    await expect(redeemMerchantLoyaltyReward(input)).rejects.toMatchObject({ code: "rent_unverified" });
    mocks.fetch.mockResolvedValueOnce(Response.json(member));
    await expect(redeemMerchantLoyaltyReward({ ...input, entitlementId: foreignId })).rejects.toMatchObject({ code: "forbidden" });
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-06T11:20:00.000Z"));
    mocks.fetch.mockResolvedValueOnce(Response.json(member));
    await expect(redeemMerchantLoyaltyReward(input)).rejects.toMatchObject({ code: "conflict" });
    expect(mocks.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });
  it("redeems/retries the exact durable entitlement without member, offer or approval assertions", async () => {
    mocks.fetch.mockImplementation((url: string) => Promise.resolve(Response.json(url.endsWith("/redeem") ? { item: redemption() } : member)));
    for (let i = 0; i < 2; i++) await expect(redeemMerchantLoyaltyReward(input)).resolves.toEqual(redemption());
    for (const [, options] of mocks.fetch.mock.calls.filter(([, options]) => options.method === "POST")) {
      expect(JSON.parse(options.body)).toEqual({ entitlementId: input.entitlementId, version: input.version });
      expect(new Headers(options.headers).has("idempotency-key")).toBe(false);
    }
    expect(mocks.verify).toHaveBeenCalledTimes(4);
  });
  it.each(["owner", "manager", "staff", "readonly"])("rechecks partner role %s", async role => {
    mocks.access.mockResolvedValue({ state: "ready", assignments: [{ partner_id: partnerId, status: "active", role }] });
    mocks.fetch.mockImplementation((_url: string, options: RequestInit) => Promise.resolve(Response.json(options.method === "PUT" ? { item: policy } : { items: [policy] })));
    await expect(getPartnerLoyaltyPrograms(partnerId)).resolves.toEqual({ items: [policy] });
    if (["owner", "manager"].includes(role)) await expect(savePartnerLoyaltyProgram(saveInput)).resolves.toEqual(policy);
    else await expect(savePartnerLoyaltyProgram(saveInput)).rejects.toMatchObject({ code: "forbidden" });
  });
  it.each(["invited", "suspended", "revoked"])("denies %s partner assignment and foreign business", async status => {
    mocks.access.mockResolvedValue({ state: "ready", assignments: [{ partner_id: partnerId, status, role: "owner" }] });
    await expect(getPartnerLoyaltyPrograms(partnerId)).rejects.toMatchObject({ code: "forbidden" });
    await expect(getPartnerLoyaltyPrograms(foreignId)).rejects.toMatchObject({ code: "forbidden" }); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("refuses cross-partner responses and changed saved terms instead of confirming", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: [{ ...policy, program: { ...policy.program, partnerId: foreignId } }] }));
    await expect(getPartnerLoyaltyPrograms(partnerId)).rejects.toMatchObject({ code: "unavailable" });
    mocks.fetch.mockResolvedValueOnce(Response.json({ item: { ...policy, program: { ...policy.program, threshold: 3 } } }));
    await expect(savePartnerLoyaltyProgram(saveInput)).rejects.toMatchObject({ code: "unavailable" });
  });
  it.each([[401, "authentication"], [403, "forbidden"], [409, "conflict"], [429, "rate_limited"], [503, "unavailable"]])("sanitizes %s without treating outage as disabled", async (status, code) => {
    const response = Response.json({ secret: "never expose this" }, { status: Number(status) }), json = vi.spyOn(response, "json"); mocks.fetch.mockResolvedValue(response);
    const error = await getMemberLoyaltyPrograms().catch(e => e);
    expect(error).toMatchObject({ code }); expect(String(error)).not.toContain("never expose"); expect(json).not.toHaveBeenCalled();
  });
  it.each(["https://user:pass@rewards.test", "https://rewards.test/path", "https://rewards.test?token=bad", "http://rewards.test", "file:///private/tmp/test"])("rejects non-origin/unsafe API config %s", async origin => {
    vi.stubEnv("REWARDS_API_BASE_URL", origin); await expect(getMemberLoyaltyPrograms()).rejects.toMatchObject({ code: "unavailable" }); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("refuses oversized/invalid JSON and uncertain writes without automatic retry", async () => {
    for (const response of [new Response("{"), Response.json({ ...member, secret: true }), Response.json({ blob: "x".repeat(1_048_577) })]) {
      mocks.fetch.mockResolvedValueOnce(response); await expect(getMemberLoyaltyPrograms()).rejects.toMatchObject({ code: "unavailable" });
    }
    mocks.fetch.mockResolvedValueOnce(Response.json(member)).mockRejectedValueOnce(new Error("private network failure"));
    await expect(redeemMerchantLoyaltyReward(input)).rejects.toMatchObject({ code: "unavailable" }); expect(mocks.fetch).toHaveBeenCalledTimes(5);
  });
  it("keeps current member auth and private infrastructure auth separate, with exact private audience", async () => {
    const audience = "https://loyalty-api.europe-west2.run.app";
    const token = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud: audience, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url")}.synthetic`;
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(member));
    const privateFetch = createRewardsApiFetch({ environment: () => ({ REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true", REWARDS_API_BASE_URL: audience, REWARDS_PRIVATE_API_AUDIENCE: audience, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: audience }), tokenProvider: async () => token, fetcher });
    await privateFetch(`${audience}/v1/loyalty/programs`, { headers: { authorization: "Bearer synthetic-member" } });
    const headers = new Headers(fetcher.mock.calls[0][1]?.headers);
    expect(headers.get("authorization")).toBe("Bearer synthetic-member"); expect(headers.get("x-serverless-authorization")).toBe(`Bearer ${token}`);
    await expect(privateFetch("https://foreign.run.app/v1/loyalty/programs")).rejects.toThrow(); expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("accepts only current own-business offer choices and their exact service fingerprints", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: offerOptions }));
    await expect(getPartnerLoyaltyOfferOptions(partnerId)).resolves.toEqual({ items: offerOptions });
    expect(mocks.fetch).toHaveBeenCalledWith(`https://rewards.example.test/v1/web/partners/${partnerId}/loyalty/offer-options`, expect.objectContaining({ method: "GET" }));
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: [{ ...offerOptions[0], termsDigest: "invented", memberId: foreignId }] }));
    await expect(getPartnerLoyaltyOfferOptions(partnerId)).rejects.toMatchObject({ code: "unavailable" });
    await expect(getPartnerLoyaltyOfferOptions(foreignId)).rejects.toMatchObject({ code: "forbidden" });
  });
  it("lists actual own-business source history and posts only the explicit decision for that event", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: [source] }));
    await expect(getPartnerLoyaltySources(partnerId)).resolves.toEqual({ items: [source] });
    expect(mocks.fetch).toHaveBeenCalledWith(`https://rewards.example.test/v1/web/partners/${partnerId}/loyalty/sources`, expect.objectContaining({ method: "GET" }));
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: [source] })).mockResolvedValueOnce(Response.json({ item: { sourceEventId: source.sourceEventId, state: "valid", revision: 1 } }));
    await expect(recordPartnerLoyaltySource(sourceInput)).resolves.toEqual({ sourceEventId: source.sourceEventId, state: "valid", revision: 1 });
    expect(mocks.fetch).toHaveBeenLastCalledWith(`https://rewards.example.test/v1/web/partners/${partnerId}/loyalty/sources/${source.sourceEventId}`, expect.objectContaining({ method: "POST", body: JSON.stringify({ state: "valid" }) }));
    expect(mocks.verify).toHaveBeenCalledTimes(3);
  });
  it("refuses cross-business, readonly, revoked access and absent source events before POST", async () => {
    await expect(getPartnerLoyaltySources(foreignId)).rejects.toMatchObject({ code: "forbidden" });
    for (const assignment of [{ role: "readonly", status: "active" }, { role: "owner", status: "revoked" }]) {
      mocks.access.mockResolvedValue({ state: "ready", assignments: [{ partner_id: partnerId, ...assignment }] });
      await expect(recordPartnerLoyaltySource(sourceInput)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.access.mockResolvedValue({ state: "ready", assignments: [{ partner_id: partnerId, status: "active", role: "manager" }] });
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: [] }));
    await expect(recordPartnerLoyaltySource(sourceInput)).rejects.toMatchObject({ code: "not_found" }); expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it("denies restoration of terminal source decisions, allows exact durable replay", async () => {
    const terminal = { ...source, state: "refunded", revision: 2 };
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: [terminal] }));
    await expect(recordPartnerLoyaltySource(sourceInput)).rejects.toMatchObject({ code: "conflict" }); expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const receipt = { sourceEventId: source.sourceEventId, state: "refunded", revision: 2 };
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: [terminal] })).mockResolvedValueOnce(Response.json({ item: receipt }));
    await expect(recordPartnerLoyaltySource({ ...sourceInput, state: "refunded" })).resolves.toEqual(receipt);
  });
  it.each([
    { sourceEventId: foreignId, state: "valid", revision: 1 },
    { sourceEventId: source.sourceEventId, state: "refunded", revision: 1 },
    { sourceEventId: source.sourceEventId, state: "valid", revision: 4 },
    { sourceEventId: source.sourceEventId, state: "valid", revision: 0 },
  ])("rejects mismatched source acknowledgement %j", async item => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ items: [source] })).mockResolvedValueOnce(Response.json({ item }));
    await expect(recordPartnerLoyaltySource(sourceInput)).rejects.toMatchObject({ code: "unavailable" });
  });
  it("does not dispatch after the feature is withdrawn during current session verification", async () => {
    mocks.verify.mockImplementationOnce(async () => { vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "false"); });
    await expect(getMemberLoyaltyPrograms()).rejects.toMatchObject({ code: "disabled" }); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each([
    { ...redemption(), id: foreignId }, { ...redemption(), redemptionId: null },
    { ...redemption(), status: "entitled", redemptionId: null }, { ...redemption(), cycle: 2 },
    { ...redemption(), expiresAt: "2026-10-06T11:21:00.000Z" },
  ])("does not accept mismatched or unissued redemption acknowledgement %j", async item => {
    mocks.fetch.mockResolvedValueOnce(Response.json(member)).mockResolvedValueOnce(Response.json({ item }));
    await expect(redeemMerchantLoyaltyReward(input)).rejects.toMatchObject({ code: "unavailable" });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
  it("never accepts 202 as durable issuance even when body imitates a receipt", async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json(member)).mockResolvedValueOnce(Response.json({ item: redemption() }, { status: 202 }));
    await expect(redeemMerchantLoyaltyReward(input)).rejects.toMatchObject({ code: "unavailable" });
  });
});
