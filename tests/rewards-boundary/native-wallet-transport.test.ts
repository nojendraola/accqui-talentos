import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ headers: vi.fn(), credential: vi.fn(), fetch: vi.fn() }));
vi.mock("next/headers", () => ({ headers: runtime.headers }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: vi.fn() }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: runtime.credential,
  RewardsApiCredentialError: class extends Error { constructor(readonly reason: string) { super("Synthetic credential refusal"); } } }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: runtime.fetch }));
import { createNativeWalletTransport, nativeWalletsEnabled, nativeWalletLinksEnabled, nativeWalletTransport } from "@/lib/rewards/native-wallet-transport";
import type { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { RewardsApiCredentialError } from "@/lib/rewards/api-credential";
const now = Date.parse("2026-10-03T12:00:00.000Z");
const card = { memberNumber: "SYNTHETIC-0001", displayName: "Synthetic Member", availablePoints: 0, status: "active", updatedAt: new Date(now).toISOString() };
const link = { platform: "apple", url: "https://wallet.test/exchange/synthetic-capability", expiresAt: new Date(now + 300_000).toISOString() };
const env = { NODE_ENV: "test" as const, ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform", REWARDS_NATIVE_WALLETS_ENABLED: "true", REWARDS_NATIVE_WALLET_LINK_ORIGIN: "https://wallet.test" };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function setup() {
  const deps = { enabled: vi.fn(() => true), credential: vi.fn(async () => "synthetic-server-only-token"), origin: () => "https://api.test",
    linkOrigin: vi.fn(() => "https://wallet.test"), actionOrigin: vi.fn(async () => {}), fetch: vi.fn<typeof rewardsApiFetch>(), now: () => now };
  return { deps, transport: createNativeWalletTransport(deps) };
}
beforeEach(() => { vi.resetAllMocks(); runtime.headers.mockResolvedValue(new Headers({ origin: "https://web.test", host: "web.test", "sec-fetch-site": "same-origin" })); runtime.credential.mockResolvedValue("synthetic-server-only-token"); });
afterEach(() => vi.unstubAllEnvs());
describe("native wallet transport: synthetic only, no provider or cloud access", () => {
  it("requires exact default-off flag, both Rewards scopes and GCP-only identity mode", () => {
    expect(nativeWalletsEnabled(env)).toBe(true); expect(nativeWalletLinksEnabled(env)).toBe(true);
    for (const change of [{ REWARDS_NATIVE_WALLETS_ENABLED: "TRUE" }, { ACCQUI_PRODUCT_SURFACE: "main" }, { NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "careers" }, { ACCQUI_BROWSER_IDENTITY_MODE: "dual" }, { ACCQUI_BROWSER_IDENTITY_MODE: "supabase" }, { ACCQUI_BROWSER_IDENTITY_MODE: "" }]) expect(nativeWalletsEnabled({ ...env, ...change })).toBe(false);
    expect(nativeWalletsEnabled({ NODE_ENV: "test" })).toBe(false);
    for (const origin of ["", "http://wallet.test", "https://wallet.test/", "https://wallet.test/path", "https://user@wallet.test", "https://wallet.test?x=y"]) expect(nativeWalletLinksEnabled({ ...env, REWARDS_NATIVE_WALLET_LINK_ORIGIN: origin })).toBe(false);
  });
  it("does no authentication or dispatch while off; configuration alone never issues", async () => {
    const { deps, transport } = setup(); deps.enabled.mockReturnValue(false);
    await expect(transport.getCard()).rejects.toMatchObject({ code: "disabled" }); await expect(transport.createAddLink("apple")).rejects.toMatchObject({ code: "disabled" });
    expect(deps.credential).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it("reads exactly the live card DTO using fresh private no-store GET credentials", async () => {
    const { deps, transport } = setup(); deps.fetch.mockImplementation(async () => response(card));
    expect(await transport.getCard()).toEqual(card); expect(await transport.getCard()).toEqual(card);
    expect(deps.credential).toHaveBeenCalledTimes(2); expect(deps.actionOrigin).not.toHaveBeenCalled();
    const [url, init] = deps.fetch.mock.calls[0]; expect(url).toBe("https://api.test/v1/wallet-card");
    expect(init).toMatchObject({ method: "GET", cache: "no-store", redirect: "error" }); expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-server-only-token");
    expect(new Headers(init?.headers).get("cache-control")).toBe("private, no-store");
  });
  it("posts platform only after same-origin validation with no automatic retry or redirect", async () => {
    const { deps, transport } = setup(); deps.fetch.mockResolvedValue(response(link)); expect(await transport.createAddLink("apple")).toEqual(link);
    expect(deps.actionOrigin).toHaveBeenCalledOnce(); expect(deps.credential).toHaveBeenCalledOnce(); expect(deps.fetch).toHaveBeenCalledOnce();
    const [url, init] = deps.fetch.mock.calls[0]; expect(url).toBe("https://api.test/v1/wallet-card/add-link"); expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ platform: "apple" });
    deps.fetch.mockResolvedValueOnce(response({ ...link, platform: "google" })); expect((await transport.createAddLink("google")).platform).toBe("google");
  });
  it.each(["https://evil.test/pass", "https://wallet.test.evil.test/pass", "http://wallet.test/pass", "https://user:secret@wallet.test/pass", "https://wallet.test:444/pass", "https://wallet.test/pass#fragment", "javascript:alert(1)"])("refuses unsafe capability URL %s", async (url) => {
    const { deps, transport } = setup(); deps.fetch.mockResolvedValue(response({ ...link, url })); await expect(transport.createAddLink("apple")).rejects.toMatchObject({ code: "unavailable" });
  });
  it.each([-1, 0, 300_001])("refuses expired or excessive TTL %s", async (ttl) => {
    const { deps, transport } = setup(); deps.fetch.mockResolvedValue(response({ ...link, expiresAt: new Date(now + ttl).toISOString() })); await expect(transport.createAddLink("apple")).rejects.toMatchObject({ code: "unavailable" });
  });
  it("refuses swapped platforms and expanded response DTOs without exposing raw diagnostics", async () => {
    const { deps, transport } = setup();
    for (const body of [{ ...link, platform: "google" }, { ...link, token: "private" }, { ...link, expiresAt: "invalid" }]) {
      deps.fetch.mockResolvedValue(response(body)); await expect(transport.createAddLink("apple")).rejects.toMatchObject({ code: "unavailable", message: "The wallet service could not confirm this request." });
    }
    for (const body of [{ ...card, bearer: "private" }, { ...card, status: "verified" }, { ...card, availablePoints: -1 }, { ...card, availablePoints: 1.5 }, { ...card, availablePoints: Number.MAX_SAFE_INTEGER + 1 }, { ...card, displayName: "\u0000" }, { ...card, memberNumber: "bad" }, { ...card, updatedAt: "invalid" }]) {
      deps.fetch.mockResolvedValue(response(body)); await expect(transport.getCard()).rejects.toMatchObject({ code: "unavailable" });
    }
    deps.fetch.mockResolvedValue(response({ ...card, status: "suspended" })); expect((await transport.getCard()).status).toBe("suspended");
  });
  it("refuses invalid platform, origin or missing publisher before member credential use", async () => {
    const { deps, transport } = setup();
    await expect(transport.createAddLink("samsung" as "apple")).rejects.toMatchObject({ code: "invalid" });
    deps.actionOrigin.mockRejectedValueOnce(new Error("private")); await expect(transport.createAddLink("apple")).rejects.toMatchObject({ code: "origin" });
    deps.linkOrigin.mockReturnValue(""); await expect(transport.createAddLink("apple")).rejects.toMatchObject({ code: "unavailable" });
    expect(deps.credential).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it.each([202, 302, 400, 409, 429, 500, 503])("fails closed for HTTP %s; unconfigured issuers never succeed", async (status) => {
    const { deps, transport } = setup(); deps.fetch.mockResolvedValue(response({ error: "private-provider-diagnostic" }, status));
    await expect(transport.createAddLink("apple")).rejects.toMatchObject({ code: "unavailable" }); expect(deps.fetch).toHaveBeenCalledOnce();
  });
  it("sanitises credential and network failures and honours flag revocation during auth", async () => {
    const { deps, transport } = setup(); deps.credential.mockRejectedValueOnce(new RewardsApiCredentialError("unauthenticated"));
    await expect(transport.getCard()).rejects.toMatchObject({ code: "authentication" }); expect(deps.fetch).not.toHaveBeenCalled();
    deps.credential.mockRejectedValueOnce(new Error("private")); await expect(transport.getCard()).rejects.toMatchObject({ code: "unavailable" });
    deps.credential.mockImplementationOnce(async () => { deps.enabled.mockReturnValue(false); return "synthetic"; }); await expect(transport.getCard()).rejects.toMatchObject({ code: "disabled" });
    deps.enabled.mockReturnValue(true); deps.fetch.mockRejectedValueOnce(new Error("private-network")); await expect(transport.createAddLink("apple")).rejects.toMatchObject({ code: "unavailable" });
  });
  it("bounds malformed, oversized, non-JSON and stalled bodies", async () => {
    const { deps, transport } = setup();
    for (const reply of [new Response("{", { headers: { "content-type": "application/json" } }), new Response("x".repeat(16385), { headers: { "content-type": "application/json" } }), new Response("<html>")]) {
      deps.fetch.mockResolvedValue(reply); await expect(transport.getCard()).rejects.toMatchObject({ code: "unavailable" });
    }
    const controller = new AbortController(); const stalled = createNativeWalletTransport({ ...deps, signal: () => controller.signal });
    deps.fetch.mockResolvedValue(new Response(new ReadableStream({ pull() { return new Promise(() => {}); }, cancel() { return new Promise(() => {}); } }), { headers: { "content-type": "application/json" } }));
    const pending = stalled.getCard(); await vi.waitFor(() => expect(deps.fetch).toHaveBeenCalled()); controller.abort(); await expect(pending).rejects.toMatchObject({ code: "unavailable" });
  });
  it("enforces real deployed same-origin check and refreshes GCP credentials each explicit request", async () => {
    for (const [key, value] of Object.entries({ ...env, REWARDS_API_BASE_URL: "https://api.test" })) vi.stubEnv(key, value);
    runtime.fetch.mockImplementation(async () => response({ ...link, expiresAt: new Date(Date.now() + 240_000).toISOString() }));
    await nativeWalletTransport.createAddLink("apple"); await nativeWalletTransport.createAddLink("apple"); expect(runtime.credential).toHaveBeenCalledTimes(2);
    const badOrigins: Record<string, string>[] = [{ origin: "https://evil.test", host: "web.test" }, { host: "web.test" }, { origin: "https://web.test", host: "web.test", "sec-fetch-site": "cross-site" }];
    for (const headers of badOrigins) {
      runtime.headers.mockResolvedValue(new Headers(headers)); await expect(nativeWalletTransport.createAddLink("apple")).rejects.toMatchObject({ code: "origin" });
    }
    expect(runtime.fetch).toHaveBeenCalledTimes(2); expect(runtime.credential).toHaveBeenCalledTimes(2);
    vi.stubEnv("REWARDS_API_BASE_URL", "https://evil.test/path"); await expect(nativeWalletTransport.getCard()).rejects.toMatchObject({ code: "unavailable" });
    expect(runtime.credential).toHaveBeenCalledTimes(2);
  });
});
