import { afterEach, describe, expect, it, vi } from "vitest";
// Offline review seam only; checked-in policy review is NOT changed.
vi.mock("@/lib/legal/rewards-policies", () => ({ REWARDS_POLICIES_REQUIRE_REVIEW: false }));
import { createRewardsCampaignContactReader } from "@/lib/messaging/rewards-campaign-admin";
import { createMarketingPermissionServiceFetch } from "@/lib/messaging/marketing-permission";
import { MarketingBoundaryError } from "@/lib/messaging/marketing-contract";
import { adminEnvironment, contact, ref } from "./rewards-campaign-admin-fixture";

function fixture() {
  const env = adminEnvironment();
  const transport = vi.fn<ReturnType<typeof createMarketingPermissionServiceFetch>>().mockResolvedValue(Response.json(contact));
  return { env, transport, read: createRewardsCampaignContactReader({ environment: () => env, transport }) };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
describe("exact backend contact DTO over the existing service-OIDC transport (offline)", () => {
  it("POSTs exact opaque references, no browser/member credentials, and accepts exact verified DTO", async () => {
    const f = fixture(); expect(await f.read(ref)).toEqual(contact);
    expect(f.transport).toHaveBeenCalledTimes(1);
    const [target, init] = f.transport.mock.calls[0]!;
    expect(target).toBe(`${f.env.REWARDS_API_BASE_URL}/internal/marketing/contact`);
    expect(JSON.parse(String(init.body))).toEqual(ref);
    expect(init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error", cache: "no-store" });
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    expect(new Headers(init.headers).has("cookie")).toBe(false);
    expect(new Headers(init.headers).has("x-serverless-authorization")).toBe(false);
    expect(init.signal?.aborted).toBe(true);
  });
  it.each([{ uid: "wrong" }, { memberId: "1f33cb08-11f7-4c2a-af2d-ebd9aee35f6d" }, { contractVersion: 2 },
    { emailVerified: false }, { disabled: true }, { email: "UPPER@example.test" }, { email: "a\r\nBcc:b@example.test" },
    { email: "not an email" }, { grant: "borrowed" }, { cookie: "borrowed" }])("rejects changed/unverified/extra contact %j", async change => {
    const f = fixture(); f.transport.mockResolvedValue(Response.json({ ...contact, ...change }));
    await expect(f.read(ref)).rejects.toThrow(MarketingBoundaryError);
  });
  it.each([{ memberId: "legacy-conversion" }, { uid: "member@example.test" }, { email: "synthetic@example.test" }, { uid: "" }])("rejects invalid/legacy/email input %j before transport", async change => {
    const f = fixture(); await expect(f.read({ ...ref, ...change })).rejects.toThrow(MarketingBoundaryError);
    expect(f.transport).not.toHaveBeenCalled();
  });
  it.each(["REWARDS_MARKETING_PERMISSION_ENABLED", "REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "REWARDS_CAMPAIGN_PRODUCER_ENABLED", "REWARDS_MARKETING_ENABLED"])("%s is exact-true, default off", async gate => {
    const f = fixture(); f.env[gate] = "TRUE";
    await expect(f.read(ref)).rejects.toThrow(MarketingBoundaryError); expect(f.transport).not.toHaveBeenCalled();
  });
  it.each(["http://rewards.example.test", "https://rewards.example.test/", "https://u:p@rewards.example.test", "https://rewards.example.test:8443"])("rejects API origin %s before transport", async origin => {
    const f = fixture(); f.env.REWARDS_API_BASE_URL = origin;
    await expect(f.read(ref)).rejects.toThrow(MarketingBoundaryError); expect(f.transport).not.toHaveBeenCalled();
  });
  it.each([
    () => new Response("private-body", { status: 403 }),
    () => new Response(JSON.stringify(contact), { headers: { "content-type": "text/plain" } }),
    () => new Response("{", { headers: { "content-type": "application/json" } }),
    () => new Response(JSON.stringify(contact), { headers: { "content-type": "application/json", "content-length": "2049" } }),
    () => new Response(" ".repeat(2049), { headers: { "content-type": "application/json" } }),
    () => new Response(Uint8Array.from([0xff]), { headers: { "content-type": "application/json" } }),
  ])("rejects bad HTTP/content/bounded/UTF-8 responses without raw error details", async response => {
    const f = fixture(); f.transport.mockResolvedValue(response());
    await expect(f.read(ref)).rejects.toThrow("Email preferences could not be confirmed.");
  });
  it("rejects redirected or wrong-URL responses", async () => {
    const f = fixture();
    for (const fields of [{ redirected: true }, { url: "https://other.example.test/internal/marketing/contact" }]) {
      const response = Response.json(contact);
      for (const [key, value] of Object.entries(fields)) Object.defineProperty(response, key, { value });
      f.transport.mockResolvedValue(response); await expect(f.read(ref)).rejects.toThrow(MarketingBoundaryError);
    }
  });
  it.each(["transport", "body"])("bounds stalled %s at five seconds without retry", async where => {
    vi.useFakeTimers(); const f = fixture();
    if (where === "transport") f.transport.mockImplementation(() => new Promise(() => {}));
    else f.transport.mockResolvedValue(new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "application/json" } }));
    const pending = expect(f.read(ref)).rejects.toThrow(MarketingBoundaryError);
    await vi.advanceTimersByTimeAsync(5001); await pending; expect(f.transport).toHaveBeenCalledTimes(1);
  });
  it("uses the integrated signed exact-contact path without a real ADC or HTTP call", async () => {
    const env = adminEnvironment();
    const token = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud: env.REWARDS_PRIVATE_API_AUDIENCE, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.TEST_ONLY_SIGNATURE`;
    const tokenProvider = vi.fn(async () => token), fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(contact));
    const transport = createMarketingPermissionServiceFetch({ environment: () => env, tokenProvider, fetcher });
    expect(await createRewardsCampaignContactReader({ environment: () => env, transport })(ref)).toEqual(contact);
    expect(tokenProvider).toHaveBeenCalledExactlyOnceWith(env.REWARDS_PRIVATE_API_AUDIENCE);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(new Headers(fetcher.mock.calls[0][1]!.headers).get("authorization")).toBe(`Bearer ${token}`);
  });
});
