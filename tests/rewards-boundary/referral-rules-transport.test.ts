import { afterEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ authorize: vi.fn(), credential: vi.fn(), headers: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: runtime.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: runtime.credential }));
vi.mock("next/headers", () => ({ headers: runtime.headers }));
import { createReferralRulesTransport, referralRulesEnabled, referralRulesTransport, ReferralRulesTransportError } from "@/lib/rewards/referral-rules-transport";
import { createRewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { actor, environment, fixture, pair, requestId, ruleInput, rules, preview } from "./referral-rules-fixture";
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); });
describe("referral rules exact private transport, mocked authority/HTTP only", () => {
  it("GET/versions/preview use only exact contracts with fresh authority and session", async () => {
    const f = fixture(); expect(await f.transport.get()).toEqual(rules); expect(await f.transport.createVersion(ruleInput, requestId, true)).toEqual(rules);
    expect(await f.transport.preview(pair)).toEqual(preview);
    expect(f.dependencies.authorize).toHaveBeenCalledTimes(3); expect(f.dependencies.credential).toHaveBeenCalledTimes(3); expect(f.dependencies.actionOrigin).toHaveBeenCalledTimes(2);
    const calls = f.dependencies.fetch.mock.calls;
    expect(calls.map(([url]) => url)).toEqual(["", "/versions", "/preview"].map(path => `${environment.REWARDS_API_BASE_URL}/v1/web/admin/ops/referral-rules${path}`));
    expect(calls[0]![1]?.body).toBeUndefined(); expect(JSON.parse(String(calls[1]![1]?.body))).toEqual(ruleInput); expect(JSON.parse(String(calls[2]![1]?.body))).toEqual(pair);
    expect(new Headers(calls[1]![1]?.headers).get("x-request-id")).toBe(requestId); expect(new Headers(calls[2]![1]?.headers).has("x-request-id")).toBe(false);
    for (const [, init] of calls) expect(init).toMatchObject({ cache: "no-store", credentials: "omit", redirect: "error", headers: { authorization: "Bearer synthetic-current-gcp-session" } });
  });
  it("stable version request ID and payload survive unchanged retries; no automatic retries", async () => {
    const f = fixture(); f.dependencies.fetch.mockRejectedValueOnce(new Error("private HTTP"));
    await expect(f.transport.createVersion(ruleInput, requestId, true)).rejects.toMatchObject({ code: "unavailable", attempted: true });
    await f.transport.createVersion(ruleInput, requestId, true);
    expect(f.dependencies.fetch).toHaveBeenCalledTimes(2);
    const first = f.dependencies.fetch.mock.calls[0]![1]!, second = f.dependencies.fetch.mock.calls[1]![1]!;
    expect(first.body).toBe(second.body); expect(new Headers(first.headers).get("x-request-id")).toBe(new Headers(second.headers).get("x-request-id"));
  });
  it.each(Object.keys(environment).filter(key => !key.includes("API_BASE") && !key.includes("AUDIENCE") && !key.includes("ALLOWED")))("%s must have its exact approved value", async key => {
    const f = fixture(); f.env[key] = "TRUE";
    expect(referralRulesEnabled(f.env)).toBe(false); expect(referralRulesEnabled({})).toBe(false);
    await expect(f.transport.get()).rejects.toMatchObject({ code: "disabled", attempted: false });
    expect(f.dependencies.authorize).toHaveBeenCalledTimes(1); expect(f.dependencies.credential).not.toHaveBeenCalled(); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it("fresh auth refuses all three operations, even invalid browser input", async () => {
    const f = fixture(); f.dependencies.authorize.mockRejectedValue(new Error("private-grant"));
    for (const call of [() => f.transport.get(), () => f.transport.createVersion({}, "bad", true), () => f.transport.preview({ actor: "forged" })]) await expect(call()).rejects.toMatchObject({ code: "forbidden", attempted: false });
    expect(f.dependencies.authorize).toHaveBeenCalledTimes(3); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it("rechecks gates after the verified session read and never falls back to public transport", async () => {
    const f = fixture(); f.dependencies.credential.mockImplementation(async () => { delete f.env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED; return "synthetic"; });
    await expect(f.transport.get()).rejects.toMatchObject({ code: "disabled" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each([{ ACCQUI_PRODUCT_SURFACE: "careers", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "careers" }, { ACCQUI_BROWSER_IDENTITY_MODE: "supabase" },
    { NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "main" }])("wrong product/legacy identity fails closed %j", async patch => {
    const f = fixture(); Object.assign(f.env, patch); await expect(f.transport.preview(pair)).rejects.toMatchObject({ code: "disabled" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each([{ actor: "forged" }, { version: 2 }, { requestId }, { sourcePoints: "0" }, { reason: "short" }, { reason: "<unsafe reason>" }, { reason: "reason\nwith line" }])("invalid/expanded version input %j cannot reach HTTP", async patch => {
    const f = fixture(); await expect(f.transport.createVersion({ ...ruleInput, ...patch }, requestId, true)).rejects.toMatchObject({ code: "invalid" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each([undefined, "true", false])( "requires explicit literal confirmation %s", async confirm => {
    const f = fixture(); await expect(f.transport.createVersion(ruleInput, requestId, confirm)).rejects.toMatchObject({ code: "invalid" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each(["bad", "", "00000000-0000-0000-0000-000000000001", `${requestId}\n`])("rejects request UUID %s", async id => {
    const f = fixture(); await expect(f.transport.createVersion(ruleInput, id, true)).rejects.toMatchObject({ code: "invalid" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each([{ sourceMemberId: pair.referredMemberId }, { email: "member@example.test" }, { uid: "forged" }, { sourceMemberId: "legacy" }, { referredMemberId: "../../execute" }])("exact pair only %j", async patch => {
    const f = fixture(); await expect(f.transport.preview({ ...pair, ...patch })).rejects.toMatchObject({ code: "invalid" }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each(["http://localhost:9000", "https://api.example.test/", "https://u:p@api.example.test", "https://api.example.test:8443", "https://api.example.test?x=1"])("configuration rejects origin %s", async url => {
    const f = fixture(); f.env.REWARDS_API_BASE_URL = url; await expect(f.transport.get()).rejects.toMatchObject({ code: "unavailable", attempted: false }); expect(f.dependencies.fetch).not.toHaveBeenCalled();
  });
  it.each([401, 403, 400, 409, 503, 500])("sanitises HTTP %i without propagating private bodies", async status => {
    const f = fixture(); f.dependencies.fetch.mockResolvedValue(new Response("private-body-credential", { status }));
    await expect(f.transport.get()).rejects.toMatchObject({ message: "Referral rule request could not be confirmed.", attempted: true });
  });
  it.each([() => new Response("private error"), () => Response.json({ ...rules, subject: "private" }), () => Response.json({ ...rules, sourcePoints: "0" }),
    () => new Response(" ".repeat(4097), { headers: { "content-type": "application/json" } }),
    () => new Response(Uint8Array.from([255]), { headers: { "content-type": "application/json" } })])("bounds and strictly parses response bytes", async response => {
    const f = fixture(); f.dependencies.fetch.mockResolvedValue(response()); await expect(f.transport.get()).rejects.toBeInstanceOf(ReferralRulesTransportError);
  });
  it("rejects mismatched version acknowledgements rather than claiming saved or awarded", async () => {
    const f = fixture(); f.dependencies.fetch.mockResolvedValue(Response.json({ ...rules, sourcePoints: 7 }, { status: 201 }));
    await expect(f.transport.createVersion(ruleInput, requestId, true)).rejects.toMatchObject({ code: "unavailable", attempted: true });
  });
  it.each([{ engineAvailable: true }, { awardPermitted: true }, { mode: "awarded" }, { capAssessment: "passed" }, { exactlyOnceAssessment: "passed" }, { blockingReasons: ["engine_unavailable"] }])("rejects execution claims in preview %j", async patch => {
    const f = fixture(); f.dependencies.fetch.mockResolvedValue(Response.json({ ...preview, ...patch })); await expect(f.transport.preview(pair)).rejects.toMatchObject({ code: "unavailable" });
  });
  it.each(["auth", "fetch", "body"])("10-second budget bounds stalled %s", async where => {
    vi.useFakeTimers(); const f = fixture();
    if (where === "auth") f.dependencies.authorize.mockImplementation(() => new Promise(() => {}));
    if (where === "fetch") f.dependencies.fetch.mockImplementation(() => new Promise(() => {}));
    if (where === "body") f.dependencies.fetch.mockResolvedValue(new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "application/json" } }));
    const checked = expect(f.transport.get()).rejects.toMatchObject({ code: "unavailable" }); await vi.advanceTimersByTimeAsync(10001); await checked;
    expect(f.dependencies.fetch.mock.calls.length).toBeLessThanOrEqual(1);
  });
  it("real shared private transport keeps member Authorization separate from invoker OIDC", async () => {
    const f = fixture(), fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(rules));
    const token = `synthetic.${Buffer.from(JSON.stringify({ aud: environment.REWARDS_PRIVATE_API_AUDIENCE, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url")}.signature`;
    const tokenProvider = vi.fn(async () => token);
    const transport = createReferralRulesTransport({ ...f.dependencies, fetch: createRewardsApiFetch({ environment: () => f.env, tokenProvider, fetcher }) });
    await transport.get(); const headers = new Headers(fetcher.mock.calls[0]![1]!.headers);
    expect(headers.get("authorization")).toBe("Bearer synthetic-current-gcp-session"); expect(headers.get("x-serverless-authorization")).toBe(`Bearer ${token}`);
    expect(tokenProvider).toHaveBeenCalledWith(environment.REWARDS_PRIVATE_API_AUDIENCE);
    fetcher.mockResolvedValue(Response.json(rules, { status: 201 })); await transport.createVersion(ruleInput, requestId, true);
    const mutationHeaders = new Headers(fetcher.mock.calls[1]![1]!.headers);
    expect(mutationHeaders.get("authorization")).toBe("Bearer synthetic-current-gcp-session");
    expect(mutationHeaders.get("x-serverless-authorization")).toBe(`Bearer ${token}`); expect(mutationHeaders.get("x-request-id")).toBe(requestId);
  });
  it.each<Record<string, string>>([{ host: "rewards.example.test" }, { origin: "https://other.example.test", host: "rewards.example.test" },
    { origin: "https://rewards.example.test", host: "rewards.example.test", "sec-fetch-site": "cross-site" }])("runtime action origin blocks missing/cross-site provenance %j", async incoming => {
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    runtime.authorize.mockResolvedValue(actor); runtime.headers.mockResolvedValue(new Headers(incoming)); runtime.credential.mockClear();
    await expect(referralRulesTransport.preview(pair)).rejects.toMatchObject({ code: "origin", attempted: false }); expect(runtime.credential).not.toHaveBeenCalled();
  });
});
