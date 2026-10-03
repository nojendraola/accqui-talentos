import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/rewards/native-wallet-transport", () => ({ nativeWalletLinksEnabled: () => false }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: vi.fn(),
  RewardsApiCredentialError: class extends Error { constructor(readonly reason: string) { super("synthetic"); } } }));
vi.mock("@/lib/rewards/private-api-transport", () => ({ rewardsApiFetch: vi.fn() }));
import { createNativeWalletExchange } from "@/lib/rewards/native-wallet-exchange";
import { RewardsApiCredentialError } from "@/lib/rewards/api-credential";
import type { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { productRouteDecision } from "@/lib/product-surface";
const parameters = { platform: "apple", passId: "synthetic_pass_0001", token: "a".repeat(43) };
const path = (p = parameters) => `/v1/wallet-card/exchange/${p.platform}/${p.passId}/${p.token}`;
const request = (p = parameters, headers: Record<string, string> = {}, suffix = "") =>
  new Request(`https://wallet.test${path(p)}${suffix}`, { headers: { "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate", ...headers } });
function setup() {
  const deps = { enabled: vi.fn(() => true), linkOrigin: () => "https://wallet.test", apiOrigin: () => "https://private-api.test",
    credential: vi.fn(async () => "synthetic-server-session"), fetch: vi.fn<typeof rewardsApiFetch>() };
  const handler = createNativeWalletExchange(deps);
  return { deps, handler };
}
const pass = () => new Response(new Uint8Array([0x50, 0x4b, 3, 4, 1]), { headers: { "content-type": "application/vnd.apple.pkpass" } });
const google = (saveUrl = "https://pay.google.com/gp/v/save/synthetic.payload.signature") => Response.json({ platform: "google", saveUrl });
describe("same-origin native wallet exchange — no real credentials or provider calls", () => {
  it("only exposes the capability route on Rewards; never redirects it across products", () => {
    expect(productRouteDecision("rewards", path())).toEqual({ action: "allow" });
    for (const surface of ["main", "careers"] as const) expect(productRouteDecision(surface, path())).toEqual({ action: "not-found" });
    expect(productRouteDecision("main", path(), { mainRewards: "redirect" })).toEqual({ action: "not-found" });
  });
  it("is default-off before auth/network", async () => {
    const { deps, handler } = setup(); deps.enabled.mockReturnValue(false);
    expect((await handler(request(), parameters)).status).toBe(503);
    expect(deps.credential).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it("returns only bounded pkpass bytes, not upstream secrets, headers or cookies", async () => {
    const { deps, handler } = setup(); const reply = pass(); reply.headers.set("set-cookie", "private"); reply.headers.set("x-secret", "private"); deps.fetch.mockResolvedValue(reply);
    const result = await handler(request(), parameters); expect(result.status).toBe(200);
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b, 3, 4, 1]));
    expect(result.headers.get("content-type")).toBe("application/vnd.apple.pkpass");
    expect(result.headers.get("cache-control")).toContain("no-store"); expect(result.headers.get("referrer-policy")).toBe("no-referrer");
    expect(result.headers.has("set-cookie")).toBe(false); expect(result.headers.has("x-secret")).toBe(false);
    expect(deps.fetch).toHaveBeenCalledOnce(); const [url, init] = deps.fetch.mock.calls[0];
    expect(url).toBe(`https://private-api.test${path()}`); expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-server-session");
  });
  it("permits Google Save only after private authenticated JSON exchange", async () => {
    const { deps, handler } = setup(); deps.fetch.mockResolvedValue(google()); const p = { ...parameters, platform: "google" };
    const result = await handler(request(p), p); expect(result.status).toBe(303); expect(result.headers.get("location")).toBe("https://pay.google.com/gp/v/save/synthetic.payload.signature");
    expect(result.headers.get("referrer-policy")).toBe("no-referrer"); expect(deps.fetch).toHaveBeenCalledOnce();
  });
  it.each(["cross-site", "same-site", ""])("rejects non-same-origin navigation %s", async (site) => {
    const { deps, handler } = setup(); expect((await handler(request(parameters, { "sec-fetch-site": site }), parameters)).status).toBe(400);
    expect(deps.credential).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it.each(["purpose", "sec-purpose", "next-router-prefetch"])("does not consume a prefetched link: %s", async (header) => {
    const { deps, handler } = setup(); expect((await handler(request(parameters, { [header]: "prefetch" }), parameters)).status).toBe(400); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it("refuses query injection, malformed params, fetch-mode and unexpected host before auth", async () => {
    const { deps, handler } = setup();
    const candidates = [request(parameters, {}, "?memberId=evil"), request(parameters, { "sec-fetch-mode": "cors" }),
      new Request(`https://evil.test${path()}`, { headers: { "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate" } })];
    for (const r of candidates) expect((await handler(r, parameters)).status).toBe(400);
    for (const p of [{ ...parameters, platform: "samsung" }, { ...parameters, passId: "../private" }, { ...parameters, token: "bad" }]) expect((await handler(request(p), p)).status).toBe(400);
    expect(deps.credential).not.toHaveBeenCalled();
  });
  it("does not consume HEAD", async () => {
    const { deps, handler } = setup(); expect((await handler(new Request(`https://wallet.test${path()}`, { method: "HEAD" }), parameters)).status).toBe(405); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it("does not redirect to sign-in with the capability or expose credential failures", async () => {
    const { deps, handler } = setup(); deps.credential.mockRejectedValueOnce(new RewardsApiCredentialError("unauthenticated"));
    const result = await handler(request(), parameters); expect(result.status).toBe(401); expect(result.headers.has("location")).toBe(false); expect(await result.text()).not.toContain(parameters.token); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it("rechecks disabled flag after credential verification", async () => {
    const { deps, handler } = setup(); deps.credential.mockImplementationOnce(async () => { deps.enabled.mockReturnValue(false); return "synthetic"; });
    expect((await handler(request(), parameters)).status).toBe(503); expect(deps.fetch).not.toHaveBeenCalled();
  });
  it.each([202, 302, 400, 409, 500, 503])("never retries failed/uncertain handoff %s", async (status) => {
    const { deps, handler } = setup(); deps.fetch.mockResolvedValue(new Response("private upstream error", { status }));
    const result = await handler(request(), parameters); expect(result.status).toBe(503); expect(await result.text()).not.toContain("private upstream"); expect(deps.fetch).toHaveBeenCalledOnce();
  });
  it("refuses wrong content type, non-ZIP and oversized Apple pass", async () => {
    const { deps, handler } = setup();
    for (const reply of [new Response("private"), new Response("notzip", { headers: { "content-type": "application/vnd.apple.pkpass" } }), new Response(new Uint8Array(2_097_153), { headers: { "content-type": "application/vnd.apple.pkpass" } })]) {
      deps.fetch.mockResolvedValue(reply); expect((await handler(request(), parameters)).status).toBe(503);
    }
  });
  it.each(["https://evil.test/gp/v/save/a.b.c", "https://pay.google.com.evil.test/gp/v/save/a.b.c", "https://pay.google.com/gp/v/save/a.b.c?x=1", "http://pay.google.com/gp/v/save/a.b.c"])("refuses unsafe Google redirect %s", async (url) => {
    const { deps, handler } = setup(); deps.fetch.mockResolvedValue(google(url)); const p = { ...parameters, platform: "google" }; expect((await handler(request(p), p)).status).toBe(503);
  });
  it("bounds stalled credential and hostile response stream without awaiting cancellation", async () => {
    const { deps } = setup(); let controller = new AbortController(); let handler = createNativeWalletExchange({ ...deps, signal: () => controller.signal });
    deps.credential.mockImplementationOnce(() => new Promise(() => {})); let pending = handler(request(), parameters); controller.abort(); expect((await pending).status).toBe(503); expect(deps.fetch).not.toHaveBeenCalled();
    controller = new AbortController(); handler = createNativeWalletExchange({ ...deps, signal: () => controller.signal });
    deps.fetch.mockResolvedValue(new Response(new ReadableStream({ pull() { return new Promise(() => {}); }, cancel() { return new Promise(() => {}); } }), { headers: { "content-type": "application/vnd.apple.pkpass" } }));
    pending = handler(request(), parameters); await vi.waitFor(() => expect(deps.fetch).toHaveBeenCalled()); controller.abort(); expect((await pending).status).toBe(503);
  });
});
