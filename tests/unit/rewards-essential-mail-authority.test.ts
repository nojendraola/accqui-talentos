import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Compute, GoogleAuth } from "google-auth-library";
import {
  createRewardsEssentialMailAuthority,
  RewardsEssentialMailAuthorityError,
  type RewardsEssentialMailEligibleInput,
  type RewardsEssentialMailSettleInput,
} from "@/lib/messaging/rewards-essential-mail-authority";

const ORIGIN = "https://accqui-rewards-api-production-123456789.europe-west2.run.app";
const TAG = "https://candidate---accqui-rewards-api-production-123456789.europe-west2.run.app";
const RECIPIENT = "a1234567-1234-4123-8123-123456789abc";
const VOUCHER = "b1234567-1234-4123-8123-123456789abc";
const ENVIRONMENT = {
  ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  GOOGLE_CLOUD_PROJECT: "accqui-rewards-production", ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
  REWARDS_ESSENTIAL_MAIL_AUTHORITY_ENABLED: "true", REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true",
  REWARDS_API_BASE_URL: ORIGIN, REWARDS_PRIVATE_API_AUDIENCE: ORIGIN,
  REWARDS_PRIVATE_API_ALLOWED_ORIGINS: ORIGIN, REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: ORIGIN,
  REWARDS_MARKETING_PERMISSION_ENABLED: "false", OUTBOX_ENABLED: "false",
};
type Method = "eligible" | "settle";

function eligibleInput(): RewardsEssentialMailEligibleInput {
  return {
    recipientId: RECIPIENT, email: "synthetic@example.test", recipientName: "Synthetic recipient",
    vouchers: [{ id: VOUCHER, code: "ACV-23ABYZ", partnerName: "Synthetic partner", offerTitle: "Original offer", terms: "Original terms" }],
  };
}
function settleInput(): Extract<RewardsEssentialMailSettleInput, { outcome: "sent" }> {
  return { recipientId: RECIPIENT, voucherIds: [VOUCHER], outcome: "sent", providerMessageId: "fixture-provider-id" };
}
function token(patch: Record<string, unknown> = {}): string {
  return `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({
    aud: ORIGIN, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1_000) + 3_600, ...patch,
  })).toString("base64url")}.TEST_ONLY_SIGNATURE`;
}
function response(method: Method, value = true): Response {
  return Response.json({ contractVersion: 1, [method === "eligible" ? "allowed" : "settled"]: value });
}
function fixture(patch: Record<string, string | undefined> = {}, method: Method = "eligible") {
  const env: Record<string, string | undefined> = { ...ENVIRONMENT, ...patch };
  const credential = token();
  const tokenProvider = vi.fn<(audience: string) => Promise<string>>().mockResolvedValue(credential);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => response(method));
  const authority = createRewardsEssentialMailAuthority({ environment: () => env, tokenProvider, fetcher });
  return { env, credential, tokenProvider, fetcher, authority };
}
function call(f: ReturnType<typeof fixture>, method: Method, input?: unknown): Promise<boolean> {
  return f.authority[method]((input ?? (method === "eligible" ? eligibleInput() : settleInput())) as never);
}
function batch(count: number): RewardsEssentialMailEligibleInput["vouchers"] {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  return Array.from({ length: count }, (_, index) => ({ ...eligibleInput().vouchers[0],
    id: `10000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    code: `ACV-AAAA${alphabet[Math.floor(index / alphabet.length)]}${alphabet[index % alphabet.length]}`,
  }));
}

beforeEach(() => {
  // Any unplanned default dependency use fails offline; no GCP/provider calls.
  vi.spyOn(GoogleAuth.prototype, "getIdTokenClient").mockRejectedValue(new Error("Unexpected offline ADC call"));
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new Error("Unexpected offline HTTP call")));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("Rewards essential mail authority (offline contract/transport only)", () => {
  it.each<Method>(["eligible", "settle"])("%s uses only its exact DTO/path and full Google service auth", async method => {
    const f = fixture({}, method);
    expect(await call(f, method)).toBe(true);
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(ORIGIN);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    const [target, init] = f.fetcher.mock.calls[0];
    expect(target).toBe(`${ORIGIN}/internal/rewards-essential-mail/${method}`);
    expect(init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error", cache: "no-store" });
    expect(JSON.parse(init!.body as string)).toEqual(method === "eligible" ? eligibleInput() : settleInput());
    expect(Object.fromEntries(new Headers(init!.headers))).toEqual({
      accept: "application/json", "cache-control": "private, no-store", "content-type": "application/json",
      authorization: `Bearer ${f.credential}`, "x-serverless-authorization": `Bearer ${f.credential}`,
    });
    expect(GoogleAuth.prototype.getIdTokenClient).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each<Method>(["eligible", "settle"])("%s returns false only for a valid, explicit API false", async method => {
    const f = fixture({}, method);
    f.fetcher.mockImplementation(async () => response(method, false));
    expect(await call(f, method)).toBe(false);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });

  it("settles blocked with null; repeated identical settlements only acknowledge the same outcome", async () => {
    const f = fixture({}, "settle");
    const input = { ...settleInput(), outcome: "blocked", providerMessageId: null } as const;
    expect(await f.authority.settle(input)).toBe(true);
    expect(await f.authority.settle(input)).toBe(true);
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    for (const [target, init] of f.fetcher.mock.calls) {
      expect(target).toBe(`${ORIGIN}/internal/rewards-essential-mail/settle`);
      expect(JSON.parse(init!.body as string)).toEqual(input);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks eligibility afresh, without caching a permit", async () => {
    const f = fixture();
    f.fetcher.mockImplementationOnce(async () => response("eligible", true))
      .mockImplementationOnce(async () => response("eligible", false));
    expect(await f.authority.eligible(eligibleInput())).toBe(true);
    expect(await f.authority.eligible(eligibleInput())).toBe(false);
    expect(f.tokenProvider).toHaveBeenCalledTimes(2);
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["REWARDS_ESSENTIAL_MAIL_AUTHORITY_ENABLED", "REWARDS_PRIVATE_API_TRANSPORT_ENABLED"])("requires exact true for %s on both operations", async key => {
    for (const value of [undefined, "", "false", "TRUE", "true ", "1"]) {
      for (const method of ["eligible", "settle"] as const) {
        const f = fixture({ [key]: value }, method);
        await expect(call(f, method)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
        expect(f.tokenProvider).not.toHaveBeenCalled();
        expect(f.fetcher).not.toHaveBeenCalled();
      }
    }
  });

  it.each([
    ["ACCQUI_PRODUCT_SURFACE", "careers"], ["NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "events"],
    ["ACCQUI_PRODUCT_SURFACE", undefined], ["NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", undefined],
    ["ACCQUI_PRODUCT_SURFACE", "rewards "], ["NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "REWARDS"],
    ["GOOGLE_CLOUD_PROJECT", undefined], ["GOOGLE_CLOUD_PROJECT", "accqui-rewards-staging"],
    ["GOOGLE_CLOUD_PROJECT", "accqui-rewards-production "],
    ["ACCQUI_DEPLOYMENT_ENVIRONMENT", undefined], ["ACCQUI_DEPLOYMENT_ENVIRONMENT", "staging"],
    ["ACCQUI_DEPLOYMENT_ENVIRONMENT", "production "],
  ])("rejects configuration %s=%s before ADC/HTTP", async (key, value) => {
    for (const method of ["eligible", "settle"] as const) {
      const f = fixture({ [key!]: value }, method);
      await expect(call(f, method)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
    }
  });

  it("the essential lane works independently of absent/disabled marketing configuration", async () => {
    const f = fixture({ REWARDS_MARKETING_PERMISSION_ENABLED: undefined, REWARDS_MARKETING_PERMISSION_OIDC_AUDIENCE: undefined,
      CRON_SECRET: "unused-offline-marker", REWARDS_MEMBER_TOKEN: "unused-offline-marker" });
    expect(await f.authority.eligible(eligibleInput())).toBe(true);
    expect(JSON.stringify(f.fetcher.mock.calls)).not.toContain("unused-offline-marker");
    expect(f.env.REWARDS_MARKETING_PERMISSION_ENABLED).toBeUndefined();
  });

  it.each<Method>(["eligible", "settle"])("%s accepts an explicitly allowlisted same-service candidate tag", async method => {
    const f = fixture({ REWARDS_API_BASE_URL: TAG, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${ORIGIN}, ${TAG}` }, method);
    expect(await call(f, method)).toBe(true);
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(ORIGIN);
    expect(f.fetcher.mock.calls[0][0]).toBe(`${TAG}/internal/rewards-essential-mail/${method}`);
  });

  it("allows a tag-only origin list and the canonical untagged audience", async () => {
    const f = fixture({ REWARDS_API_BASE_URL: TAG, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: TAG });
    expect(await f.authority.eligible(eligibleInput())).toBe(true);
  });

  it("supports the same production service's hashed Cloud Run origin", async () => {
    const origin = "https://accqui-rewards-api-production-abc123-ew.a.run.app";
    const f = fixture({ REWARDS_API_BASE_URL: origin, REWARDS_PRIVATE_API_AUDIENCE: origin,
      REWARDS_PRIVATE_API_ALLOWED_ORIGINS: origin, REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: origin });
    f.tokenProvider.mockResolvedValue(token({ aud: origin }));
    expect(await f.authority.eligible(eligibleInput())).toBe(true);
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(origin);
  });

  it.each([
    { REWARDS_PRIVATE_API_AUDIENCE: undefined }, { REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: undefined },
    { REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: TAG },
    { REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: `${ORIGIN}/` },
    { REWARDS_PRIVATE_API_AUDIENCE: TAG, REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: TAG },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: undefined }, { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: "" },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${ORIGIN},` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: Array(11).fill(ORIGIN).join(",") },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `https://other-api-123456789.europe-west2.run.app,${ORIGIN}` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: ORIGIN.replace("123456789", "987654321") },
    { REWARDS_API_BASE_URL: TAG },
    { REWARDS_API_BASE_URL: undefined }, { REWARDS_API_BASE_URL: `${ORIGIN}/` },
    { REWARDS_API_BASE_URL: `${ORIGIN}/v1` }, { REWARDS_API_BASE_URL: `${ORIGIN}?x=1` },
    { REWARDS_API_BASE_URL: `${ORIGIN}#fragment` }, { REWARDS_API_BASE_URL: `${ORIGIN}:443` },
    { REWARDS_API_BASE_URL: `${ORIGIN}:8443` },
    { REWARDS_API_BASE_URL: ORIGIN.replace("https://", "https://user:password@") },
    { REWARDS_API_BASE_URL: "http://127.0.0.1:9999" }, { REWARDS_API_BASE_URL: "https://accqui.com" },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${ORIGIN},https://9tag---${ORIGIN.slice(8)}` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${ORIGIN},https://tag---other---${ORIGIN.slice(8)}` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${ORIGIN},${ORIGIN}/path` },
  ])("rejects an unsafe/unpinned origin configuration %j on both methods", async patch => {
    for (const method of ["eligible", "settle"] as const) {
      const f = fixture(patch, method);
      await expect(call(f, method)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
    }
  });

  it.each([
    "https://accqui-rewards-api-staging-123456789.europe-west2.run.app",
    "https://accqui-rewards-api-production-candidate-123456789.europe-west2.run.app",
    "https://other-api-123456789.europe-west2.run.app", "https://accqui-rewards-api-production.example.test",
    "https://accqui-rewards-api-production-123456789.europe-west2.run.app.evil.test",
  ])("rejects a consistently configured non-production API service %s", async origin => {
    const f = fixture({ REWARDS_PRIVATE_API_AUDIENCE: origin, REWARDS_API_BASE_URL: origin,
      REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: origin, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: origin });
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { recipientId: "not-uuid" }, { recipientId: `${RECIPIENT}\n` }, { recipientId: null },
    { email: "SYNTHETIC@example.test" }, { email: " synthetic@example.test" }, { email: "synthetic@example.test " },
    { email: "Name <synthetic@example.test>" }, { email: "synthetic@example.test\r\nBcc: other@example.test" },
    { email: "one@example.test,two@example.test" }, { email: "..bad@example.test" },
    { email: "a".repeat(255) }, { email: null }, { recipientName: undefined }, { recipientName: null },
    { recipientName: "a".repeat(201) }, { vouchers: [] }, { vouchers: batch(21) }, { vouchers: null },
    { vouchers: [eligibleInput().vouchers[0], eligibleInput().vouchers[0]] },
    { vouchers: [{ ...eligibleInput().vouchers[0], token: "untrusted" }] },
    { recipient: "other@example.test" }, { authorization: "untrusted" }, { headers: { Cookie: "untrusted" } },
    { memberToken: "untrusted" }, { staffSession: "untrusted" }, { contractVersion: 1 },
  ])("rejects malformed/extra eligibility fields %j without ADC/HTTP", async patch => {
    const f = fixture();
    await expect(f.authority.eligible({ ...eligibleInput(), ...patch } as never)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { id: "not-uuid" }, { id: undefined }, { code: "ACV-23ABY" }, { code: "ACV-23ABYZZ" },
    { code: "ACV-23ABYZ\n" }, { code: "acv-23abyz" }, { code: "ACV-01IOAL" },
    { code: "ACV-23ABYO" }, { code: "ACV-23ABYI" }, { code: "ACV-23ABY0" },
    { code: "ACV-23ABY1" }, { code: undefined },
    { partnerName: "" }, { partnerName: "a".repeat(201) }, { partnerName: null },
    { offerTitle: "" }, { offerTitle: "a".repeat(201) }, { offerTitle: undefined },
    { terms: "" }, { terms: "a".repeat(2_001) }, { terms: null }, { terms: 123 },
  ])("validates every voucher's exact fields and bounds %j", async patch => {
    const f = fixture(); const input = eligibleInput();
    input.vouchers = [{ ...input.vouchers[0], ...patch } as never];
    await expect(f.authority.eligible(input)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("rejects duplicate voucher IDs (including case variants) or codes independently", async () => {
    for (const second of [
      { ...eligibleInput().vouchers[0], code: "ACV-234567" },
      { ...eligibleInput().vouchers[0], id: VOUCHER.toUpperCase(), code: "ACV-234567" },
      { ...eligibleInput().vouchers[0], id: "c1234567-1234-4123-8123-123456789abc" },
    ]) {
      const f = fixture(); const input = eligibleInput(); input.vouchers.push(second);
      await expect(f.authority.eligible(input)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
    }
  });

  it("accepts all eligibility length boundaries, empty recipient name and 20 unique vouchers", async () => {
    const f = fixture(); const input = eligibleInput();
    input.recipientName = ""; input.vouchers = batch(20);
    Object.assign(input.vouchers[0], { partnerName: "a".repeat(200), offerTitle: "a".repeat(200), terms: "a".repeat(2_000) });
    expect(await f.authority.eligible(input)).toBe(true);
    input.recipientName = "a".repeat(200);
    input.email = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(57)}.com`;
    expect(input.email).toHaveLength(254);
    expect(await f.authority.eligible(input)).toBe(true);
  });

  it("accepts every character in the exact established voucher alphabet", async () => {
    const f = fixture();
    for (const character of "23456789ABCDEFGHJKLMNPQRSTUVWXYZ") {
      const input = eligibleInput(); input.vouchers[0].code = `ACV-${character.repeat(6)}`;
      expect(await f.authority.eligible(input)).toBe(true);
    }
  });

  it.each<Method>(["eligible", "settle"])("%s rejects nonobject/missing input without ADC/HTTP", async method => {
    const f = fixture({}, method);
    for (const input of [undefined, null, [], "input", true, 1]) {
      await expect(f.authority[method](input as never)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    }
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { recipientId: undefined }, { recipientId: "not-uuid" }, { voucherIds: [] }, { voucherIds: batch(21).map(v => v.id) },
    { voucherIds: [VOUCHER, VOUCHER] }, { voucherIds: [VOUCHER, VOUCHER.toUpperCase()] },
    { voucherIds: ["not-uuid"] }, { voucherIds: null }, { outcome: undefined }, { outcome: "failed" },
    { outcome: "SENT" }, { providerMessageId: null }, { providerMessageId: undefined },
    { providerMessageId: "" }, { providerMessageId: "_not-canonical" }, { providerMessageId: " id" },
    { providerMessageId: "id " }, { providerMessageId: "id\n" }, { providerMessageId: "id\r\nBcc:other" },
    { providerMessageId: "id.with.dots" }, { providerMessageId: "a".repeat(129) }, { providerMessageId: 123 },
    { outcome: "blocked", providerMessageId: "fixture-provider-id" }, { outcome: "blocked", providerMessageId: undefined },
    { code: "ACV-23ABYZ" }, { email: "synthetic@example.test" }, { headers: { Authorization: "untrusted" } },
    { token: "untrusted" }, { resend: true }, { contractVersion: 1 },
  ])("rejects malformed or contradictory settlement %j without ADC/HTTP", async patch => {
    const f = fixture({}, "settle");
    await expect(f.authority.settle({ ...settleInput(), ...patch } as never)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("accepts 20 unique settlement IDs and provider ID boundaries without transformation", async () => {
    const f = fixture({}, "settle");
    for (const providerMessageId of ["a", "a".repeat(128), "A0_-b"]) {
      const input = { ...settleInput(), voucherIds: batch(20).map(v => v.id), providerMessageId };
      expect(await f.authority.settle(input)).toBe(true);
      expect(JSON.parse(f.fetcher.mock.calls.at(-1)![1]!.body as string)).toEqual(input);
    }
  });

  it.each(["", "not-a-token", "Bearer x.y.z", "x.e30.x", "x..x", `${"a".repeat(16_385)}.e30.x`, "x.e30.x\n"])("rejects malformed SDK token without HTTP: %s", async credential => {
    const f = fixture(); f.tokenProvider.mockResolvedValue(credential);
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { aud: TAG }, { aud: `${ORIGIN}/` }, { aud: [ORIGIN] }, { aud: undefined },
    { iss: "https://evil.example.test" }, { iss: undefined }, { exp: 1 }, { exp: undefined },
    { exp: "9999999999" }, { exp: 9_999_999_999.5 }, { exp: null }, { exp: Number.MAX_SAFE_INTEGER + 1 },
  ])("rejects unbound/expired SDK claims %j before HTTP", async patch => {
    const f = fixture(); f.tokenProvider.mockResolvedValue(token(patch));
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("rejects expiry at exactly now, nonobject claims and non-UTF8 claims", async () => {
    for (const credential of [token({ exp: Math.floor(Date.now() / 1_000) }), "x.bnVsbA.x", "x.W10.x", "x.MQ.x", "x._w.x"]) {
      const f = fixture(); f.tokenProvider.mockResolvedValue(credential);
      await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.fetcher).not.toHaveBeenCalled();
    }
  });

  it("accepts either Google issuer with the exact audience and future integer expiry", async () => {
    const f = fixture(); f.tokenProvider.mockResolvedValue(token({ iss: "accounts.google.com" }));
    expect(await f.authority.eligible(eligibleInput())).toBe(true);
  });

  it("refuses whitespace appended to an otherwise correctly bound Google token", async () => {
    for (const suffix of ["\n", "\r\n", " ", "\t"]) {
      const f = fixture(); f.tokenProvider.mockResolvedValue(`${f.credential}${suffix}`);
      await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.fetcher).not.toHaveBeenCalled();
    }
  });

  it("the default runtime uses mocked attached-identity ADC and mocked HTTP", async () => {
    for (const [key, value] of Object.entries(ENVIRONMENT)) vi.stubEnv(key, value);
    const getRequestHeaders = vi.fn(async () => new Headers({ Authorization: `Bearer ${token()}` }));
    vi.mocked(GoogleAuth.prototype.getIdTokenClient).mockResolvedValue({ idTokenProvider: new Compute(), getRequestHeaders } as never);
    vi.mocked(fetch).mockImplementation(async () => response("eligible"));
    expect(await createRewardsEssentialMailAuthority().eligible(eligibleInput())).toBe(true);
    expect(GoogleAuth.prototype.getIdTokenClient).toHaveBeenCalledExactlyOnceWith(ORIGIN);
    expect(getRequestHeaders).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(["key-backed", "impersonated", "user", "external-account"])("default ADC refuses %s clients before token mint/HTTP", async kind => {
    const getRequestHeaders = vi.fn();
    const fetchIdToken = vi.fn();
    vi.mocked(GoogleAuth.prototype.getIdTokenClient).mockResolvedValue({ idTokenProvider: { kind, fetchIdToken }, getRequestHeaders } as never);
    const authority = createRewardsEssentialMailAuthority({ environment: () => ENVIRONMENT });
    await expect(authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(getRequestHeaders).not.toHaveBeenCalled(); expect(fetchIdToken).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it.each([undefined, "Basic offline-marker", "Bearer not-a-token"])("default SDK missing/malformed auth header %s is unavailable", async value => {
    vi.mocked(GoogleAuth.prototype.getIdTokenClient).mockResolvedValue({ idTokenProvider: new Compute(),
      getRequestHeaders: vi.fn(async () => new Headers(value ? { Authorization: value } : {})) } as never);
    await expect(createRewardsEssentialMailAuthority({ environment: () => ENVIRONMENT }).eligible(eligibleInput()))
      .rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("freezes validated input and destination before awaiting ADC", async () => {
    const f = fixture(); const input = eligibleInput(); const original = structuredClone(input);
    let resolveToken!: (value: string) => void;
    f.tokenProvider.mockImplementation(() => new Promise(resolve => { resolveToken = resolve; }));
    const pending = f.authority.eligible(input);
    input.email = "other@example.test"; input.vouchers[0].terms = "Changed terms";
    f.env.REWARDS_API_BASE_URL = "https://evil.example.test";
    f.env.REWARDS_PRIVATE_API_AUDIENCE = "https://evil.example.test";
    resolveToken(f.credential);
    expect(await pending).toBe(true);
    expect(f.fetcher.mock.calls[0][0]).toBe(`${ORIGIN}/internal/rewards-essential-mail/eligible`);
    expect(JSON.parse(f.fetcher.mock.calls[0][1]!.body as string)).toEqual(original);
  });

  it.each<Method>(["eligible", "settle"])("%s accepts only its exact versioned boolean response", async method => {
    const key = method === "eligible" ? "allowed" : "settled";
    const other = method === "eligible" ? "settled" : "allowed";
    for (const body of [null, [], true, {}, { [key]: true }, { contractVersion: 1 },
      { contractVersion: 2, [key]: false }, { contractVersion: "1", [key]: false },
      { contractVersion: 1, [key]: "false" }, { contractVersion: 1, [key]: 0 }, { contractVersion: 1, [key]: null },
      { contractVersion: 1, [other]: false }, { contractVersion: 1, [key]: false, data: {} },
      { contractVersion: 1, [key]: false, recipientId: RECIPIENT },
      { contractVersion: 1, [key]: true, providerMessageId: "fixture-provider-id" },
    ]) {
      const f = fixture({}, method); f.fetcher.mockImplementation(async () => Response.json(body));
      await expect(call(f, method)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it.each([201, 202, 204, 301, 302, 307, 400, 401, 403, 404, 409, 429, 500, 503])("HTTP %s throws unavailable for both methods, without retry", async status => {
    for (const method of ["eligible", "settle"] as const) {
      const f = fixture({}, method);
      f.fetcher.mockImplementation(async () => new Response(status === 204 ? null : "private-response-marker", { status }));
      await expect(call(f, method)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it.each<Method>(["eligible", "settle"])("%s rejects duplicate raw JSON keys, including escaped aliases", async method => {
    const key = method === "eligible" ? "allowed" : "settled";
    for (const body of [
      `{"contractVersion":1,"${key}":true,"${key}":false}`,
      `{"contractVersion":2,"contractVersion":1,"${key}":false}`,
      `{"contractVersion":1,"${key}":true,"\\u${key.charCodeAt(0).toString(16).padStart(4, "0")}${key.slice(1)}":false}`,
    ]) {
      const f = fixture({}, method);
      f.fetcher.mockResolvedValue(new Response(body, { headers: { "content-type": "application/json" } }));
      await expect(call(f, method)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("accepts a strict reordered JSON response with normal whitespace", async () => {
    const f = fixture();
    f.fetcher.mockResolvedValue(new Response(' { "allowed": false, "contractVersion": 1 }\n', { headers: { "content-type": "application/json" } }));
    expect(await f.authority.eligible(eligibleInput())).toBe(false);
  });

  it.each([
    { redirected: true }, { url: "https://evil.example.test/internal/rewards-essential-mail/eligible" },
    { url: `${ORIGIN}/internal/rewards-essential-mail/settle` },
    { url: `${ORIGIN}/internal/rewards-essential-mail/eligible?x=1` },
  ])("refuses redirected/misdirected 200 responses %j", async properties => {
    const f = fixture(); f.fetcher.mockImplementation(async () => {
      const result = response("eligible");
      for (const [key, value] of Object.entries(properties)) Object.defineProperty(result, key, { value });
      return result;
    });
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    () => new Response(null, { headers: { "content-type": "application/json" } }),
    () => new Response("not-json", { headers: { "content-type": "application/json" } }),
    () => new Response('{"contractVersion":1,"allowed":true}'),
    () => new Response('{"contractVersion":1,"allowed":true}', { headers: { "content-type": "text/html" } }),
    () => new Response('{}', { headers: { "content-type": "application/jsonx" } }),
    () => new Response('{}', { headers: { "content-type": "application/json", "content-length": "1025" } }),
    () => new Response('{}', { headers: { "content-type": "application/json", "content-length": "-1" } }),
    () => new Response('{}', { headers: { "content-type": "application/json", "content-length": "1x" } }),
    () => new Response(" ".repeat(1_025), { headers: { "content-type": "application/json" } }),
    () => new Response(new Uint8Array([0xff, 0xfe]), { headers: { "content-type": "application/json" } }),
  ])("refuses unavailable, non-JSON, malformed or oversized bodies", async buildResponse => {
    const f = fixture(); f.fetcher.mockImplementation(async () => buildResponse());
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });

  it("reads only the chunked JSON stream and accepts exactly 1KB", async () => {
    const f = fixture(); const body = '{"contractVersion":1,"allowed":true}';
    const bytes = new TextEncoder().encode(body.padEnd(1_024));
    const result = new Response(new ReadableStream({ start(controller) {
      controller.enqueue(bytes.slice(0, 12)); controller.enqueue(bytes.slice(12)); controller.close();
    } }), { headers: { "content-type": "application/json; charset=utf-8", "content-length": "1024" } });
    const json = vi.spyOn(result, "json"); const text = vi.spyOn(result, "text");
    f.fetcher.mockResolvedValue(result);
    expect(await f.authority.eligible(eligibleInput())).toBe(true);
    expect(json).not.toHaveBeenCalled(); expect(text).not.toHaveBeenCalled();
  });

  it("cancels a chunked overflow without awaiting a hung cancellation", async () => {
    const f = fixture(); const cancel = vi.fn(() => new Promise<void>(() => {}));
    f.fetcher.mockResolvedValue(new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(800)); controller.enqueue(new Uint8Array(225));
    }, cancel }), { headers: { "content-type": "application/json" } }));
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels rejected status streams without reading or leaking their body", async () => {
    const f = fixture(); const cancel = vi.fn();
    f.fetcher.mockResolvedValue(new Response(new ReadableStream({ cancel }), { status: 503 }));
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each<Method>(["eligible", "settle"])("%s error details stay finite, safe and cause-free", async method => {
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log")];
    for (const stage of ["environment", "token", "http", "stream"] as const) {
      const f = fixture({}, method); const secretError = new Error("private-sdk-token-recipient-marker", { cause: "private-marker" });
      if (stage === "token") f.tokenProvider.mockRejectedValue(secretError);
      if (stage === "http") f.fetcher.mockRejectedValue(secretError);
      if (stage === "stream") f.fetcher.mockResolvedValue(new Response(new ReadableStream({ start(controller) { controller.error(secretError); } }),
        { headers: { "content-type": "application/json" } }));
      const pending = stage === "environment"
        ? createRewardsEssentialMailAuthority({ environment: () => { throw secretError; }, tokenProvider: f.tokenProvider, fetcher: f.fetcher })[method](
          (method === "eligible" ? eligibleInput() : settleInput()) as never)
        : call(f, method);
      const error = await pending.catch(error => error);
      expect(error).toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(error.message).toBe("Rewards essential mail authority is unavailable.");
      expect(error.name).toBe("RewardsEssentialMailAuthorityError");
      expect(error.cause).toBeUndefined(); expect(JSON.stringify(error)).not.toContain("private-");
      for (const log of logs) expect(log).not.toHaveBeenCalled();
      expect(f.fetcher.mock.calls.length).toBeLessThanOrEqual(1);
    }
  });

  it.each<Method>(["eligible", "settle"])("%s times out hung ADC and never dispatches a late token", async method => {
    vi.useFakeTimers(); const f = fixture({}, method);
    let resolveToken!: (value: string) => void;
    f.tokenProvider.mockImplementation(() => new Promise(resolve => { resolveToken = resolve; }));
    const pending = call(f, method).catch(error => error);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).not.toHaveBeenCalled();
    resolveToken(f.credential); await vi.advanceTimersByTimeAsync(0);
    expect(f.fetcher).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });

  it.each<Method>(["eligible", "settle"])("%s bounds HTTP that ignores abort and never retries", async method => {
    vi.useFakeTimers(); const f = fixture({}, method);
    f.fetcher.mockImplementation(() => new Promise(() => {}));
    const pending = call(f, method).catch(error => error);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    expect(f.fetcher.mock.calls[0][1]!.signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });

  it("default ADC cannot start a new mint stage after the deadline", async () => {
    vi.useFakeTimers();
    let resolveClient!: (value: never) => void;
    const getRequestHeaders = vi.fn();
    vi.mocked(GoogleAuth.prototype.getIdTokenClient).mockImplementation(() => new Promise(resolve => { resolveClient = resolve; }));
    const pending = createRewardsEssentialMailAuthority({ environment: () => ENVIRONMENT }).eligible(eligibleInput()).catch(error => error);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toBeInstanceOf(RewardsEssentialMailAuthorityError);
    resolveClient({ idTokenProvider: new Compute(), getRequestHeaders } as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(getRequestHeaders).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each<Method>(["eligible", "settle"])("%s shares one 5s deadline across ADC, HTTP and stalled body consumption", async method => {
    vi.useFakeTimers(); const f = fixture({}, method); const cancel = vi.fn(() => new Promise<void>(() => {}));
    f.tokenProvider.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(f.credential), 2_000)));
    f.fetcher.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('{"contractVersion":1,')); }, cancel,
    }), { headers: { "content-type": "application/json" } })), 2_000)));
    let complete = false;
    const pending = call(f, method).catch(error => { complete = true; return error; });
    await vi.advanceTimersByTimeAsync(4_999); expect(complete).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(f.fetcher.mock.calls[0][1]!.signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels an HTTP response that arrives after the deadline", async () => {
    vi.useFakeTimers(); const f = fixture();
    let resolveResponse!: (value: Response) => void;
    f.fetcher.mockImplementation(() => new Promise(resolve => { resolveResponse = resolve; }));
    const pending = f.authority.eligible(eligibleInput()).catch(error => error);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toBeInstanceOf(RewardsEssentialMailAuthorityError);
    const cancel = vi.fn();
    resolveResponse(new Response(new ReadableStream({ cancel }), { headers: { "content-type": "application/json" } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledTimes(1); expect(f.fetcher).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the deadline after success/refusal and rechecks configuration on each call", async () => {
    vi.useFakeTimers(); const f = fixture();
    expect(await f.authority.eligible(eligibleInput())).toBe(true); expect(vi.getTimerCount()).toBe(0);
    f.env.REWARDS_ESSENTIAL_MAIL_AUTHORITY_ENABLED = "false";
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
});

const STAGING_ORIGIN = "https://accqui-rewards-api-staging-iri6v57qwq-nw.a.run.app";
const STAGING_TAG = "https://authority-candidate---accqui-rewards-api-staging-iri6v57qwq-nw.a.run.app";
const STAGING_CALLER = "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com";
const STAGING_ENVIRONMENT = {
  ...ENVIRONMENT,
  ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
  ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-staging",
  ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  ACCQUI_REWARDS_IDENTITY_PLATFORM_PROJECT_ID: "accqui-rewards-staging",
  ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID: "Accqui-Rewards-Stg-xa37s",
  REWARDS_API_BASE_URL: STAGING_ORIGIN,
  REWARDS_PRIVATE_API_AUDIENCE: STAGING_ORIGIN,
  REWARDS_PRIVATE_API_ALLOWED_ORIGINS: STAGING_ORIGIN,
  REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: STAGING_ORIGIN,
  REWARDS_ESSENTIAL_MAIL_ENABLED: "false",
  OUTBOX_ENABLED: "false",
};

function stagingToken(patch: Record<string, unknown> = {}): string {
  return token({ aud: STAGING_ORIGIN, email: STAGING_CALLER, email_verified: true, ...patch });
}

function stagingFixture(patch: Record<string, string | undefined> = {}, method: Method = "eligible") {
  const f = fixture({ ...STAGING_ENVIRONMENT, ...patch }, method);
  const credential = stagingToken();
  f.tokenProvider.mockResolvedValue(credential);
  return { ...f, credential };
}

describe("Rewards essential mail staging authority (offline, sending disabled)", () => {
  it.each<Method>(["eligible", "settle"])("%s uses the exact staging tuple and fixed caller without sending", async method => {
    const f = stagingFixture({}, method);
    expect(await call(f, method)).toBe(true);
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(STAGING_ORIGIN);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    expect(f.fetcher.mock.calls[0][0]).toBe(`${STAGING_ORIGIN}/internal/rewards-essential-mail/${method}`);
    expect(Object.fromEntries(new Headers(f.fetcher.mock.calls[0][1]!.headers))).toMatchObject({
      authorization: `Bearer ${f.credential}`, "x-serverless-authorization": `Bearer ${f.credential}`,
    });
    expect(f.env.GOOGLE_CLOUD_PROJECT).toBe("accqui-rewards-production");
    expect(f.env.ACCQUI_DEPLOYMENT_ENVIRONMENT).toBe("staging");
    expect(f.env.REWARDS_ESSENTIAL_MAIL_ENABLED).toBe("false");
    expect(f.env.OUTBOX_ENABLED).toBe("false");
    expect(GoogleAuth.prototype.getIdTokenClient).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each<Method>(["eligible", "settle"])("%s allows only the explicitly pinned staging candidate origin", async method => {
    const f = stagingFixture({ REWARDS_API_BASE_URL: STAGING_TAG, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: STAGING_TAG }, method);
    expect(await call(f, method)).toBe(true);
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(STAGING_ORIGIN);
    expect(f.fetcher.mock.calls[0][0]).toBe(`${STAGING_TAG}/internal/rewards-essential-mail/${method}`);
  });

  it("canonicalizes the same fixed SQL service identity exactly as the connector", async () => {
    for (const value of [STAGING_CALLER, ` ${STAGING_CALLER} `]) {
      const f = stagingFixture({ ACCQUI_PLATFORM_SQL_USER: value });
      expect(await f.authority.eligible(eligibleInput())).toBe(true);
    }
  });

  it.each([
    { GOOGLE_CLOUD_PROJECT: "accqui-rewards-staging" },
    { GOOGLE_CLOUD_PROJECT: undefined },
    { ACCQUI_DEPLOYMENT_ENVIRONMENT: "production" },
    { ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging " },
    { ACCQUI_PLATFORM_SQL_INSTANCE: undefined },
    { ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-production" },
    { ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-staging:europe-west2:accqui-rewards-staging" },
    { ACCQUI_PLATFORM_SQL_DATABASE: undefined },
    { ACCQUI_PLATFORM_SQL_DATABASE: "accqui" },
    { ACCQUI_PLATFORM_SQL_USER: undefined },
    { ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-prod@accqui-rewards-production.iam" },
    { ACCQUI_PLATFORM_SQL_USER: "accqui-web-rewards-stg@accqui-rewards-staging.iam" },
    { ACCQUI_PLATFORM_SQL_USER: "accqui-platform-migrate-stg@accqui-rewards-production.iam" },
    { ACCQUI_REWARDS_IDENTITY_PLATFORM_PROJECT_ID: undefined },
    { ACCQUI_REWARDS_IDENTITY_PLATFORM_PROJECT_ID: "accqui-rewards-production" },
    { ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID: undefined },
    { ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID: "another-staging-tenant" },
    { REWARDS_ESSENTIAL_MAIL_ENABLED: undefined },
    { REWARDS_ESSENTIAL_MAIL_ENABLED: "true" },
    { REWARDS_ESSENTIAL_MAIL_ENABLED: "false " },
    { REWARDS_ESSENTIAL_MAIL_ENABLED: "FALSE" },
    { OUTBOX_ENABLED: undefined },
    { OUTBOX_ENABLED: "true" },
    { OUTBOX_ENABLED: "false " },
    { OUTBOX_ENABLED: "FALSE" },
    { REWARDS_ESSENTIAL_MAIL_AUTHORITY_ENABLED: "false" },
    { REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "false" },
    { ACCQUI_PRODUCT_SURFACE: "careers" },
    { NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: undefined },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${STAGING_ORIGIN},${STAGING_TAG}`, REWARDS_API_BASE_URL: STAGING_TAG },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${STAGING_ORIGIN},${STAGING_ORIGIN}` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: ORIGIN, REWARDS_API_BASE_URL: ORIGIN },
    { REWARDS_API_BASE_URL: STAGING_TAG },
    { REWARDS_PRIVATE_API_AUDIENCE: STAGING_TAG, REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: STAGING_TAG },
    { REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: ORIGIN },
  ])("rejects a missing/crossed staging tuple %j before ADC or HTTP", async patch => {
    for (const method of ["eligible", "settle"] as const) {
      const f = stagingFixture(patch, method);
      await expect(call(f, method)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.tokenProvider).not.toHaveBeenCalled();
      expect(f.fetcher).not.toHaveBeenCalled();
    }
  });

  it.each([
    ORIGIN, TAG,
    "https://accqui-rewards-api-staging-different-nw.a.run.app",
    "https://accqui-rewards-api-staging-123456789.europe-west2.run.app",
    "https://other-api-iri6v57qwq-nw.a.run.app",
    "https://accqui-rewards-api-staging-iri6v57qwq-nw.a.run.app.evil.test",
  ])("refuses a consistently configured unreviewed staging target %s", async origin => {
    const f = stagingFixture({ REWARDS_PRIVATE_API_AUDIENCE: origin, REWARDS_API_BASE_URL: origin,
      REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE: origin, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: origin });
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { email: undefined }, { email: null }, { email: [STAGING_CALLER] },
    { email: "accqui-web-rewards-stg@accqui-rewards-staging.iam.gserviceaccount.com" },
    { email: "accqui-platform-runtime-prod@accqui-rewards-production.iam.gserviceaccount.com" },
    { email: "accqui-rw-mail-schedule-prod@accqui-rewards-production.iam.gserviceaccount.com" },
    { email: "member@example.test" }, { email: `${STAGING_CALLER} ` },
    { email_verified: undefined }, { email_verified: false }, { email_verified: "true" }, { email_verified: 1 },
    { aud: ORIGIN }, { aud: STAGING_TAG }, { iss: "https://evil.example.test" }, { exp: 1 },
  ])("refuses unbound staging caller claims %j before HTTP", async patch => {
    for (const method of ["eligible", "settle"] as const) {
      const f = stagingFixture({}, method);
      f.tokenProvider.mockResolvedValue(stagingToken(patch));
      await expect(call(f, method)).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
      expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(STAGING_ORIGIN);
      expect(f.fetcher).not.toHaveBeenCalled();
    }
  });

  it("uses only mocked attached Compute ADC for the staging caller", async () => {
    const getRequestHeaders = vi.fn(async () => new Headers({ Authorization: `Bearer ${stagingToken()}` }));
    vi.mocked(GoogleAuth.prototype.getIdTokenClient).mockResolvedValue({ idTokenProvider: new Compute(), getRequestHeaders } as never);
    vi.mocked(fetch).mockImplementation(async () => response("eligible"));
    expect(await createRewardsEssentialMailAuthority({ environment: () => STAGING_ENVIRONMENT }).eligible(eligibleInput())).toBe(true);
    expect(GoogleAuth.prototype.getIdTokenClient).toHaveBeenCalledExactlyOnceWith(STAGING_ORIGIN);
    expect(getRequestHeaders).toHaveBeenCalledTimes(1); expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(["key-backed", "impersonated", "user", "external-account"])("staging refuses %s ADC before minting", async kind => {
    const getRequestHeaders = vi.fn(); const fetchIdToken = vi.fn();
    vi.mocked(GoogleAuth.prototype.getIdTokenClient).mockResolvedValue({ idTokenProvider: { kind, fetchIdToken }, getRequestHeaders } as never);
    await expect(createRewardsEssentialMailAuthority({ environment: () => STAGING_ENVIRONMENT }).eligible(eligibleInput()))
      .rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(getRequestHeaders).not.toHaveBeenCalled(); expect(fetchIdToken).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves the required staging caller when environment labels change during ADC", async () => {
    const f = stagingFixture();
    let resolveToken!: (value: string) => void;
    f.tokenProvider.mockImplementation(() => new Promise(resolve => { resolveToken = resolve; }));
    const pending = f.authority.eligible(eligibleInput());
    f.env.ACCQUI_DEPLOYMENT_ENVIRONMENT = "production";
    f.env.REWARDS_API_BASE_URL = ORIGIN;
    resolveToken(stagingToken({ email: "accqui-platform-runtime-prod@accqui-rewards-production.iam.gserviceaccount.com" }));
    await expect(pending).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("rechecks the disabled mail controls before every staging authority request", async () => {
    const f = stagingFixture();
    expect(await f.authority.eligible(eligibleInput())).toBe(true);
    f.env.REWARDS_ESSENTIAL_MAIL_ENABLED = "true";
    await expect(f.authority.eligible(eligibleInput())).rejects.toBeInstanceOf(RewardsEssentialMailAuthorityError);
    expect(f.fetcher).toHaveBeenCalledTimes(1); expect(f.tokenProvider).toHaveBeenCalledTimes(1);
  });
});
