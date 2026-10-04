import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ credential: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/rewards/api-credential", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/rewards/api-credential")>(),
  rewardsApiBearerCredential: mocks.credential,
}));
import { RewardsApiCredentialError } from "@/lib/rewards/api-credential";
import { claimReferralAttribution, getReferralAttributionSummary } from "@/lib/rewards/referral-attribution";

const code = `ref_${"A".repeat(43)}`;
const key = "22eaa74d-d73b-4fcd-98e8-b74e52b5d815";
const input = { code, idempotencyKey: key };
const summary = { code, invitedCount: 3, verifiedCount: 2, honouredCount: 1 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", "true");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards-api.example.test");
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.credential.mockResolvedValue("synthetic-gcp-session");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("server-only GCP referral transport (mocked, not hosted acceptance)", () => {
  it.each([undefined, "false", "TRUE", " true "])("does not read or write while disabled: %s", async (flag) => {
    vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", flag);
    await expect(getReferralAttributionSummary()).rejects.toMatchObject({ reason: "disabled" });
    await expect(claimReferralAttribution(input)).rejects.toMatchObject({ reason: "disabled" });
    expect(mocks.credential).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each(["unauthenticated", "unavailable"] as const)("does not fetch if GCP authentication is %s", async (reason) => {
    mocks.credential.mockRejectedValue(new RewardsApiCredentialError(reason));
    await expect(getReferralAttributionSummary()).rejects.toMatchObject({ reason });
    await expect(claimReferralAttribution(input)).rejects.toMatchObject({ reason });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("uses a verified bearer, fixed own-member route, no-store and no redirects", async () => {
    mocks.fetch.mockResolvedValue(Response.json(summary));
    await expect(getReferralAttributionSummary()).resolves.toEqual(summary);
    expect(mocks.credential).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledWith("https://rewards-api.example.test/v1/referrals/me", expect.objectContaining({
      method: "GET", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal),
      headers: { authorization: "Bearer synthetic-gcp-session", accept: "application/json", "Cache-Control": "private, no-store" },
    }));
    expect(mocks.fetch.mock.calls[0][1]).not.toHaveProperty("body");
  });
  it("POSTs only code and puts a UUID in the idempotency header on every explicit retry", async () => {
    mocks.fetch.mockImplementation(() => Promise.resolve(Response.json({ status: "already_attributed" })));
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(claimReferralAttribution(input)).resolves.toEqual({ status: "already_attributed" });
    }
    expect(mocks.credential).toHaveBeenCalledTimes(2);
    for (const [url, options] of mocks.fetch.mock.calls) {
      expect(url).toBe("https://rewards-api.example.test/v1/referrals/claim");
      expect(options).toMatchObject({ method: "POST", cache: "no-store", redirect: "error", body: JSON.stringify({ code }), headers: { "idempotency-key": key } });
      expect(JSON.parse(options.body)).toEqual({ code });
    }
  });

  it("rejects unknown input fields and malformed UUIDs before authentication or transport", async () => {
    await expect(claimReferralAttribution({ ...input, memberId: key } as typeof input)).rejects.toMatchObject({ reason: "invalid_input" });
    await expect(claimReferralAttribution({ ...input, idempotencyKey: "bad" })).rejects.toMatchObject({ reason: "invalid_input" });
    expect(mocks.credential).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each([
    "https://user:password@rewards-api.example.test", "https://rewards-api.example.test/path",
    "https://rewards-api.example.test?token=bad", "https://rewards-api.example.test#bad",
    "http://rewards-api.example.test", "file:///tmp/test", "not-a-url",
  ])("refuses a credential-bearing, non-origin or insecure API configuration: %s", async (origin) => {
    vi.stubEnv("REWARDS_API_BASE_URL", origin);
    await expect(getReferralAttributionSummary()).rejects.toMatchObject({ reason: "unavailable" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("refuses even loopback HTTP in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("REWARDS_API_BASE_URL", "http://127.0.0.1:3100");
    await expect(getReferralAttributionSummary()).rejects.toMatchObject({ reason: "unavailable" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([[401, "unauthenticated"], [403, "refused"], [409, "refused"], [429, "rate_limited"], [503, "unavailable"]])("sanitizes HTTP %s without reading an error body", async (status, reason) => {
    const response = Response.json({ message: "must-not-escape", email: "synthetic@example.test" }, { status: Number(status) });
    const bodyRead = vi.spyOn(response, "json");
    const textRead = vi.spyOn(response, "text");
    mocks.fetch.mockResolvedValue(response);
    const error = await claimReferralAttribution(input).catch((value: Error) => value);
    expect(error).toMatchObject({ reason });
    expect(String(error)).not.toContain("must-not-escape");
    expect(bodyRead).not.toHaveBeenCalled();
    expect(textRead).not.toHaveBeenCalled();
  });
  it.each([
    { ...summary, email: "synthetic@example.test" }, { ...summary, invitedCount: "3" },
    { ...summary, verifiedCount: -1 }, { code },
  ])("rejects unexpected or malformed summary bodies", async (body) => {
    mocks.fetch.mockResolvedValue(Response.json(body));
    await expect(getReferralAttributionSummary()).rejects.toMatchObject({ reason: "unavailable" });
  });
  it("rejects reward quantities and identities in a claim response", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ status: "attributed", pointsAwarded: 0, memberId: key }));
    await expect(claimReferralAttribution(input)).rejects.toMatchObject({ reason: "unavailable" });
  });
  it.each([
    () => new Response("<html>upstream</html>", { headers: { "content-type": "text/html" } }),
    () => new Response("{" , { headers: { "content-type": "application/json" } }),
    () => Response.json({ ...summary, code: "a".repeat(5000) }),
  ])("refuses non-JSON, malformed and over-budget bodies", async (response) => {
    mocks.fetch.mockResolvedValue(response());
    await expect(getReferralAttributionSummary()).rejects.toMatchObject({ reason: "unavailable" });
  });
  it("does not retain raw timeout/transport error details", async () => {
    mocks.fetch.mockRejectedValue(new Error("must-not-escape"));
    const error = await claimReferralAttribution(input).catch((value: Error) => value);
    expect(error).toMatchObject({ reason: "unavailable" });
    expect(String(error)).not.toContain("must-not-escape");
  });
});
