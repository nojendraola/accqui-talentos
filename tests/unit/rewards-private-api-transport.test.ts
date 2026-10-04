import { afterEach, describe, expect, it, vi } from "vitest";
import { createRewardsApiFetch, RewardsPrivateTransportError } from "@/lib/rewards/private-api-transport";

const audience = "https://fixture-api-123456789.europe-west2.run.app";
const tag = "https://review---fixture-api-123456789.europe-west2.run.app";
const member = "Bearer TEST_ONLY_MEMBER_SESSION";
const environment = {
  REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true", REWARDS_API_BASE_URL: audience,
  REWARDS_PRIVATE_API_AUDIENCE: audience, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: audience,
};
function iamToken(patch: Record<string, unknown> = {}) {
  return `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud: audience, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 3600, ...patch })).toString("base64url")}.TEST_ONLY_SIGNATURE`;
}
function harness(patch: Record<string, string | undefined> = {}) {
  const env = { ...environment, ...patch };
  const iam = iamToken();
  const tokenProvider = vi.fn().mockResolvedValue(iam);
  const fetcher = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  const request = createRewardsApiFetch({ environment: () => env, tokenProvider, fetcher });
  return { request, env, tokenProvider, fetcher, iam };
}
afterEach(() => vi.useRealTimers());

describe("private Rewards transport", () => {
  it.each([undefined, "false", "", "TRUE", "true ", "1"])("never consults ADC unless the flag is exactly true (%s)", async (flag) => {
    const h = harness({ REWARDS_PRIVATE_API_TRANSPORT_ENABLED: flag, REWARDS_PRIVATE_API_AUDIENCE: undefined });
    const headers = { authorization: member, "idempotency-key": "fixture-key" };
    const signal = new AbortController().signal;
    await h.request("https://existing-public.example.test/v1/member", { method: "POST", headers, body: "fixture", signal, redirect: "follow" });
    expect(h.tokenProvider).not.toHaveBeenCalled();
    expect(h.fetcher).toHaveBeenCalledExactlyOnceWith("https://existing-public.example.test/v1/member", {
      method: "POST", headers, body: "fixture", signal, redirect: "error",
    });
  });

  it.each(["object", "Headers", "tuples"])("preserves independent member auth and request details (%s)", async (shape) => {
    const h = harness();
    const pairs: [string, string][] = [["Authorization", member], ["Idempotency-Key", "same-fixture-key"], ["Content-Type", "application/octet-stream"]];
    const headers = shape === "Headers" ? new Headers(pairs) : shape === "tuples" ? pairs : Object.fromEntries(pairs);
    const body = new Uint8Array([1, 2, 3]); const signal = new AbortController().signal;
    await h.request(`${audience}/v1/rent/evidence-submissions`, { method: "POST", headers, body, signal, cache: "force-cache", redirect: "follow" });
    expect(h.tokenProvider).toHaveBeenCalledExactlyOnceWith(audience);
    const [url, init] = h.fetcher.mock.calls[0]; const sent = new Headers(init.headers);
    expect(url).toBe(`${audience}/v1/rent/evidence-submissions`);
    expect(sent.get("authorization")).toBe(member);
    expect(sent.get("x-serverless-authorization")).toBe(`Bearer ${h.iam}`);
    expect(sent.get("idempotency-key")).toBe("same-fixture-key");
    expect(init).toMatchObject({ method: "POST", body, signal, cache: "no-store", redirect: "error" });
    expect(new Headers(headers).has("x-serverless-authorization")).toBe(false);
  });

  it("sends an IAM token, but never invents member auth, for anonymous public catalogue", async () => {
    const h = harness(); await h.request(`${audience}/v1/public/catalogue/partners`);
    const headers = new Headers(h.fetcher.mock.calls[0][1].headers);
    expect(headers.has("authorization")).toBe(false);
    expect(headers.get("x-serverless-authorization")).toBe(`Bearer ${h.iam}`);
  });

  it.each([
    [audience, tag],
    ["https://fixture-api-abcdef0123-nw.a.run.app", "https://review---fixture-api-abcdef0123-nw.a.run.app"],
  ])("keeps canonical audience for the explicitly allowed tag of %s", async (canonical, tagged) => {
    const h = harness({ REWARDS_API_BASE_URL: tagged, REWARDS_PRIVATE_API_AUDIENCE: canonical, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: tagged });
    h.tokenProvider.mockResolvedValue(iamToken({ aud: canonical }));
    await h.request(`${tagged}/v1/club/status`, { headers: { authorization: member } });
    expect(h.tokenProvider).toHaveBeenCalledExactlyOnceWith(canonical);
    expect(h.fetcher.mock.calls[0][0]).toBe(`${tagged}/v1/club/status`);
  });

  it.each([
    { REWARDS_PRIVATE_API_AUDIENCE: undefined },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: undefined },
    { REWARDS_API_BASE_URL: undefined },
    { REWARDS_PRIVATE_API_AUDIENCE: tag },
    { REWARDS_PRIVATE_API_AUDIENCE: `${audience}/` },
    { REWARDS_PRIVATE_API_AUDIENCE: `${audience}/v1` },
    { REWARDS_PRIVATE_API_AUDIENCE: `${audience}?x=1` },
    { REWARDS_PRIVATE_API_AUDIENCE: `${audience}#x` },
    { REWARDS_PRIVATE_API_AUDIENCE: "https://fixture-api-123456789.europe-west2.run.app.evil.test" },
    { REWARDS_PRIVATE_API_AUDIENCE: "https://user@fixture-api-123456789.europe-west2.run.app" },
    { REWARDS_PRIVATE_API_AUDIENCE: "http://fixture-api-123456789.europe-west2.run.app" },
    { REWARDS_PRIVATE_API_AUDIENCE: `${audience}:8443`, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${audience}:8443`, REWARDS_API_BASE_URL: `${audience}:8443` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${audience}:8443` },
    { REWARDS_API_BASE_URL: `${audience}:8443` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: "https://other-api-123456789.europe-west2.run.app" },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${audience},https://other-api-123456789.europe-west2.run.app` },
    { REWARDS_API_BASE_URL: "https://other-api-123456789.europe-west2.run.app" },
    { REWARDS_API_BASE_URL: `${audience}/v1` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: `${audience},` },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: Array(11).fill(audience).join(",") },
  ])("refuses missing or mismatched configuration before ADC or HTTP: %j", async (patch) => {
    const h = harness(patch);
    await expect(h.request(`${audience}/v1/club/status`)).rejects.toBeInstanceOf(RewardsPrivateTransportError);
    expect(h.tokenProvider).not.toHaveBeenCalled(); expect(h.fetcher).not.toHaveBeenCalled();
  });

  it.each([tag, "https://other-api-123456789.europe-west2.run.app", `${audience}.evil.test`, "http://fixture-api-123456789.europe-west2.run.app", `${audience}:444`, "https://user@fixture-api-123456789.europe-west2.run.app"])("refuses an unlisted or credential-bearing request target %s", async (target) => {
    const h = harness();
    await expect(h.request(`${target}/v1/club/status`)).rejects.toBeInstanceOf(RewardsPrivateTransportError);
    expect(h.tokenProvider).not.toHaveBeenCalled(); expect(h.fetcher).not.toHaveBeenCalled();
  });

  it.each(["", "raw-token", iamToken({ aud: tag }), iamToken({ exp: 1 }), iamToken({ iss: "https://evil.test" })])("rejects empty/malformed/expired/unbound IAM credentials", async (credential) => {
    const h = harness(); h.tokenProvider.mockResolvedValue(credential);
    await expect(h.request(`${audience}/v1/club/status`)).rejects.toBeInstanceOf(RewardsPrivateTransportError);
    expect(h.fetcher).not.toHaveBeenCalled();
  });

  it("refuses caller-provided infrastructure auth and does not conflate IAM/member tokens", async () => {
    const h = harness();
    await expect(h.request(`${audience}/v1/club/status`, { headers: { "X-SERVERLESS-AUTHORIZATION": "Bearer forged" } })).rejects.toBeInstanceOf(RewardsPrivateTransportError);
    expect(h.tokenProvider).not.toHaveBeenCalled();
    await expect(h.request(`${audience}/v1/club/status`, { headers: { authorization: `Bearer ${h.iam}` } })).rejects.toBeInstanceOf(RewardsPrivateTransportError);
    expect(h.fetcher).not.toHaveBeenCalled();
  });

  it("sanitizes ADC and HTTP errors without retaining details or causes", async () => {
    const h = harness(); h.tokenProvider.mockRejectedValue(new Error("PRIVATE_IDENTITY_AND_TOKEN"));
    const error = await h.request(`${audience}/v1/club/status`).catch((error) => error);
    expect(error.message).toBe("Rewards service transport is unavailable.");
    expect(error.cause).toBeUndefined(); expect(JSON.stringify(error)).not.toContain("PRIVATE");
    expect(h.fetcher).not.toHaveBeenCalled();
    h.tokenProvider.mockResolvedValue(iamToken()); h.fetcher.mockRejectedValue(new Error("PRIVATE_RESPONSE"));
    await expect(h.request(`${audience}/v1/club/status`)).rejects.toThrow("Rewards service transport is unavailable.");
  });

  it("never follows a redirect and rejects a mocked redirect response without a second request", async () => {
    const h = harness(); h.fetcher.mockResolvedValue(new Response(null, { status: 302, headers: { location: "https://evil.test" } }));
    await expect(h.request(`${audience}/v1/club/status`, { headers: { authorization: member }, redirect: "follow" })).rejects.toBeInstanceOf(RewardsPrivateTransportError);
    expect(h.fetcher).toHaveBeenCalledTimes(1); expect(h.fetcher.mock.calls[0][1].redirect).toBe("error");
  });

  it("bounds hung IAM retrieval and honors cancellation before any HTTP", async () => {
    vi.useFakeTimers(); const h = harness(); h.tokenProvider.mockImplementation(() => new Promise(() => {}));
    const pending = h.request(`${audience}/v1/club/status`).catch((error) => error);
    await vi.advanceTimersByTimeAsync(5001); expect(await pending).toBeInstanceOf(RewardsPrivateTransportError);
    const controller = new AbortController();
    const cancelled = h.request(`${audience}/v1/club/status`, { signal: controller.signal }).catch((error) => error);
    controller.abort(); expect(await cancelled).toBeInstanceOf(RewardsPrivateTransportError);
    expect(h.fetcher).not.toHaveBeenCalled();
  });

  it("dispatches the validated URL snapshot even if the caller mutates it while ADC is pending", async () => {
    const h = harness();
    let resolveToken!: (value: string) => void;
    h.tokenProvider.mockImplementation(() => new Promise<string>((resolve) => { resolveToken = resolve; }));
    const url = new URL(`${audience}/v1/club/redemptions`);
    const pending = h.request(url, { method: "POST", headers: { authorization: member }, body: "fixture-body" });
    expect(h.tokenProvider).toHaveBeenCalledExactlyOnceWith(audience);
    url.href = "https://evil.test/collect";
    resolveToken(h.iam);
    await pending;
    expect(h.fetcher).toHaveBeenCalledExactlyOnceWith(`${audience}/v1/club/redemptions`, expect.objectContaining({ body: "fixture-body" }));
    expect(new Headers(h.fetcher.mock.calls[0][1].headers).get("authorization")).toBe(member);
    expect(new Headers(h.fetcher.mock.calls[0][1].headers).get("x-serverless-authorization")).toBe(`Bearer ${h.iam}`);
  });
});
