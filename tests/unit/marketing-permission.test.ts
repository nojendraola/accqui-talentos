import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleAuth } from "google-auth-library";
import { createMarketingPermissionReader, createMarketingPermissionServiceFetch, readMarketingPermission } from "@/lib/messaging/marketing-permission";
import { MarketingBoundaryError } from "@/lib/messaging/marketing-contract";
import { createMarketingDispatchCheck } from "@/lib/messaging/marketing-dispatch";
import { createMarketingUnsubscribeUrl } from "@/lib/messaging/marketing-unsubscribe";
import type { ClaimedOutboxRow } from "@/lib/messaging/contract";

const origin = "https://fixture-api-123456789.europe-west2.run.app";
const documentSet = "d".repeat(64);
const memberId = "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const recipient = "synthetic@example.test";
const input = { entityType: "rewards_member", entityId: memberId, recipient, documentSet };
const projection = { contractVersion: 1, memberId, recipient, purpose: "promotional_email", documentSet, currentApprovedGrant: true };
const environment = {
  ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  REWARDS_MARKETING_PERMISSION_ENABLED: "true", REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true",
  REWARDS_API_BASE_URL: origin, REWARDS_PRIVATE_API_AUDIENCE: origin, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: origin,
  REWARDS_MARKETING_PERMISSION_OIDC_AUDIENCE: origin,
  REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: documentSet,
};

function fixture(patch: Record<string, string | undefined> = {}) {
  const env = { ...environment, ...patch };
  const token = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud: origin, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.TEST_ONLY_SIGNATURE`;
  const tokenProvider = vi.fn(async () => token);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(projection));
  const transport = createMarketingPermissionServiceFetch({ environment: () => env, tokenProvider, fetcher });
  return { env, token, tokenProvider, fetcher, transport, read: createMarketingPermissionReader({ environment: () => env, transport }) };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("marketing permission adapter (offline private transport; no IAM/backend/sending proof)", () => {
  it("sends only the exact server DTO over Google private transport with no member/browser token", async () => {
    const f = fixture();
    expect(await f.read(input)).toEqual({ memberId, recipient, purpose: "promotional_email", documentSet, currentApprovedGrant: true });
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(origin);
    const [url, init] = f.fetcher.mock.calls[0];
    expect(url).toBe(`${origin}/internal/marketing/recipient-permission`);
    expect(init).toMatchObject({ method: "POST", cache: "no-store", redirect: "error", credentials: "omit" });
    expect(JSON.parse(init!.body as string)).toEqual({ memberId, recipient, documentSet });
    expect(new Headers(init!.headers).get("x-serverless-authorization")).toBe(`Bearer ${f.token}`);
    expect(new Headers(init!.headers).get("authorization")).toBe(`Bearer ${f.token}`);
    expect(new Headers(init!.headers).has("cookie")).toBe(false);
    expect(new Headers(init!.headers).get("cache-control")).toBe("private, no-store");
    expect(new Headers(init!.headers).get("content-type")).toBe("application/json");
  });

  it.each([undefined, "false", "TRUE", "true ", "1", ""])("permission flag %s refuses before ADC/HTTP", async (flag) => {
    const f = fixture({ REWARDS_MARKETING_PERMISSION_ENABLED: flag });
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it.each([undefined, "false", "TRUE", "true "])("private flag %s never falls back to public HTTP", async (flag) => {
    const f = fixture({ REWARDS_PRIVATE_API_TRANSPORT_ENABLED: flag });
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { ACCQUI_PRODUCT_SURFACE: "careers", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "careers" },
    { ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "careers" },
    { REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: undefined },
    { REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: "e".repeat(64) },
    { REWARDS_PRIVATE_API_AUDIENCE: undefined },
    { REWARDS_MARKETING_PERMISSION_OIDC_AUDIENCE: undefined },
    { REWARDS_MARKETING_PERMISSION_OIDC_AUDIENCE: "https://other-api-123456789.europe-west2.run.app" },
    { REWARDS_PRIVATE_API_ALLOWED_ORIGINS: "https://other-api-123456789.europe-west2.run.app" },
    { REWARDS_API_BASE_URL: "https://user:password@fixture-api-123456789.europe-west2.run.app" },
    { REWARDS_API_BASE_URL: `${origin}:8443` },
    { REWARDS_API_BASE_URL: `${origin}/v1` },
    { REWARDS_API_BASE_URL: `${origin}?x=1` },
    { REWARDS_API_BASE_URL: `${origin}#x` },
    { REWARDS_API_BASE_URL: "http://127.0.0.1:9999" },
  ])("refuses unsafe/unsealed configuration before ADC/HTTP: %j", async (patch) => {
    const f = fixture(patch);
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { entityType: "profile" }, { entityId: null }, { entityId: "not-a-member" },
    { recipient: "SYNTHETIC@example.test" }, { recipient: `${recipient}\r\nBcc:other@example.test` },
    { recipient: "a".repeat(255) }, { documentSet: "D".repeat(64) },
    { documentSet: "e".repeat(64) }, { uid: "untrusted" }, { token: "untrusted" },
  ])("rejects invalid or client-like input without HTTP: %j", async (patch) => {
    const f = fixture();
    await expect(f.read({ ...input, ...patch } as never)).rejects.toBeInstanceOf(MarketingBoundaryError);
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("preserves an explicit false current grant as false, never a permit", async () => {
    const f = fixture(); f.fetcher.mockImplementation(async () => Response.json({ ...projection, currentApprovedGrant: false }));
    expect((await f.read(input)).currentApprovedGrant).toBe(false);
  });
  it("keeps full signed service Authorization for an allowlisted tag, with the canonical audience", async () => {
    const tag = "https://review---fixture-api-123456789.europe-west2.run.app";
    const f = fixture({ REWARDS_API_BASE_URL: tag, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: tag });
    await f.read(input);
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(origin);
    expect(f.fetcher.mock.calls[0][0]).toBe(`${tag}/internal/marketing/recipient-permission`);
    expect(new Headers(f.fetcher.mock.calls[0][1]!.headers).get("authorization")).toBe(`Bearer ${f.token}`);
  });
  it("rejects arbitrary target paths/origins or injected credentials before token retrieval", async () => {
    const f = fixture();
    for (const target of ["https://evil.example.test/internal/marketing/recipient-permission", `${origin}/v1/member-consents`, `${origin}/internal/marketing/recipient-permission?x=1`]) {
      await expect(f.transport(target, { method: "POST" })).rejects.toBeInstanceOf(MarketingBoundaryError);
    }
    for (const name of ["Authorization", "X-Serverless-Authorization", "Cookie"]) {
      await expect(f.transport(`${origin}/internal/marketing/recipient-permission`, { method: "POST", headers: { [name]: "untrusted" } })).rejects.toBeInstanceOf(MarketingBoundaryError);
    }
    expect(f.tokenProvider).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("allows only the exact contact path under the same signed service boundary", async () => {
    const f = fixture();
    await f.transport(`${origin}/internal/marketing/contact`, { method: "POST", body: "{}" });
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(origin);
    expect(f.fetcher.mock.calls[0][0]).toBe(`${origin}/internal/marketing/contact`);
    expect(new Headers(f.fetcher.mock.calls[0][1]!.headers).get("authorization")).toBe(`Bearer ${f.token}`);
    for (const target of [`${origin}/internal/marketing/contact?x=1`, `${origin}/internal/marketing/contact/`, `${origin}/internal/marketing/contacts`]) {
      await expect(f.transport(target, { method: "POST" })).rejects.toBeInstanceOf(MarketingBoundaryError);
    }
    expect(f.tokenProvider).toHaveBeenCalledTimes(1);
  });
  it("allows only the exact current reminder source path using the same signed service identity", async () => {
    const f = fixture();
    const target = `${origin}/internal/marketing/return-reminder-source`;
    await f.transport(target, { method: "POST", body: "{}" });
    expect(f.tokenProvider).toHaveBeenCalledExactlyOnceWith(origin);
    expect(f.fetcher.mock.calls[0][0]).toBe(target);
    const headers = new Headers(f.fetcher.mock.calls[0][1]!.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${f.token}`);
    expect(headers.get("x-serverless-authorization")).toBe(`Bearer ${f.token}`);
    expect(headers.has("cookie")).toBe(false);
    for (const path of [`${target}?approved=true`, `${target}/`, `${target}/extra`, `${origin}/internal/marketing/return-reminder-sources`]) {
      await expect(f.transport(path, { method: "POST" })).rejects.toBeInstanceOf(MarketingBoundaryError);
    }
    expect(f.tokenProvider).toHaveBeenCalledTimes(1);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["", "not-a-token", "x.e30.x"])("invalid Google token %s never reaches HTTP", async (token) => {
    const f = fixture(); f.tokenProvider.mockResolvedValue(token);
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { aud: "https://other-api-123456789.europe-west2.run.app" }, { exp: 1 }, { iss: "https://evil.example.test" },
  ])("rejects unbound/expired/non-Google token claims: %j", async (patch) => {
    const f = fixture(); f.tokenProvider.mockResolvedValue(`eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud: origin, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 3600, ...patch })).toString("base64url")}.TEST_ONLY_SIGNATURE`);
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { contractVersion: 2 }, { contractVersion: "1" }, { contractVersion: undefined },
    { memberId: "1f33cb08-11f7-4c2a-af2d-ebd9aee35f6d" }, { memberId: undefined },
    { recipient: "other@example.test" }, { recipient: "SYNTHETIC@example.test" },
    { purpose: "terms_acceptance" }, { documentSet: "e".repeat(64) },
    { currentApprovedGrant: "true" }, { currentApprovedGrant: 1 }, { currentApprovedGrant: undefined },
    { email: "private-unknown-field" },
  ])("rejects malformed or nonmatching response projection: %j", async (patch) => {
    const f = fixture(); f.fetcher.mockImplementation(async () => Response.json({ ...projection, ...patch }));
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([201, 204, 302, 400, 401, 403, 404, 429, 500, 503])("status %s never grants and does not retry", async (status) => {
    const f = fixture(); f.fetcher.mockImplementation(async () => new Response(status === 204 ? null : "private-refusal-body", { status }));
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    { redirected: true }, { url: "https://evil.example.test/internal/marketing/recipient-permission" },
    { url: `${origin}/another-path` },
  ])("refuses redirected or misdirected 200 responses: %j", async (properties) => {
    const f = fixture(); f.fetcher.mockImplementation(async () => {
      const response = Response.json(projection);
      for (const [key, value] of Object.entries(properties)) Object.defineProperty(response, key, { value });
      return response;
    });
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    () => new Response("[]", { headers: { "content-type": "application/json" } }),
    () => new Response("null", { headers: { "content-type": "application/json" } }),
    () => new Response("not-json", { headers: { "content-type": "application/json" } }),
    () => new Response(JSON.stringify(projection), { headers: { "content-type": "text/html" } }),
    () => new Response(JSON.stringify(projection), { headers: { "content-type": "application/json", "content-length": "2049" } }),
    () => new Response(" ".repeat(2049), { headers: { "content-type": "application/json" } }),
    () => new Response(new Uint8Array([0xff, 0xfe]), { headers: { "content-type": "application/json" } }),
  ])("refuses invalid/non-JSON/oversized response bodies", async (response) => {
    const f = fixture(); f.fetcher.mockImplementation(async () => response());
    await expect(f.read(input)).rejects.toBeInstanceOf(MarketingBoundaryError);
  });
  it("clears all error details and never logs SDK/recipient/token contents", async () => {
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log")];
    const f = fixture(); f.tokenProvider.mockRejectedValue(new Error("private-token-recipient-sdk-marker"));
    const error = await f.read(input).catch((value) => value);
    expect(error).toBeInstanceOf(MarketingBoundaryError);
    expect(error.message).toBe("Email preferences could not be confirmed.");
    expect(error.cause).toBeUndefined(); expect(JSON.stringify(error)).not.toContain("private");
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
    f.tokenProvider.mockResolvedValue(f.token); f.fetcher.mockRejectedValue(new Error("private-http-token-marker"));
    const httpError = await f.read(input).catch((value) => value);
    expect(httpError.message).toBe("Email preferences could not be confirmed."); expect(httpError.cause).toBeUndefined();
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
  it("bounds hung transport even if the mock ignores AbortSignal", async () => {
    vi.useFakeTimers(); const f = fixture(); f.fetcher.mockImplementation(() => new Promise(() => {}));
    const pending = f.read(input).catch((error) => error);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pending).toBeInstanceOf(MarketingBoundaryError);
    expect(f.fetcher.mock.calls[0][1]!.signal!.aborted).toBe(true);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it("bounds hung ADC and prevents late credentials from issuing a request", async () => {
    vi.useFakeTimers(); const f = fixture(); let complete!: (token: string) => void;
    f.tokenProvider.mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const pending = f.read(input).catch((error) => error);
    await vi.advanceTimersByTimeAsync(5001); expect(await pending).toBeInstanceOf(MarketingBoundaryError);
    complete(f.token); await vi.runAllTimersAsync(); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("bounds a hung body and cancels its stream, never authorizing late data", async () => {
    vi.useFakeTimers(); const f = fixture(); const cancel = vi.fn();
    f.fetcher.mockImplementation(async () => new Response(new ReadableStream({ cancel }), { headers: { "content-type": "application/json" } }));
    const pending = f.read(input).catch((error) => error);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pending).toBeInstanceOf(MarketingBoundaryError); expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("standalone service fetch bounds ADC and prevents late-token HTTP without a caller signal", async () => {
    vi.useFakeTimers(); const f = fixture(); let complete!: (token: string) => void;
    f.tokenProvider.mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const pending = f.transport(`${origin}/internal/marketing/recipient-permission`, { method: "POST" }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pending).toBeInstanceOf(MarketingBoundaryError); expect(vi.getTimerCount()).toBe(0);
    complete(f.token); await vi.runAllTimersAsync(); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("standalone service fetch bounds HTTP that ignores its internal AbortSignal", async () => {
    vi.useFakeTimers(); const f = fixture(); f.fetcher.mockImplementation(() => new Promise(() => {}));
    const pending = f.transport(`${origin}/internal/marketing/recipient-permission`, { method: "POST" }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pending).toBeInstanceOf(MarketingBoundaryError);
    expect(f.fetcher.mock.calls[0][1]!.signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });
  it("standalone service fetch consumes or times out the entire stream before returning", async () => {
    vi.useFakeTimers(); const f = fixture(); const cancel = vi.fn();
    f.fetcher.mockImplementation(async () => new Response(new ReadableStream({ cancel }), { headers: { "content-type": "application/json" } }));
    const pending = f.transport(`${origin}/internal/marketing/recipient-permission`, { method: "POST" }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pending).toBeInstanceOf(MarketingBoundaryError); expect(cancel).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it("standalone token acquisition and body share one five-second budget, not renewed stages", async () => {
    vi.useFakeTimers(); const f = fixture(); const cancel = vi.fn();
    f.tokenProvider.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(f.token), 4000)));
    f.fetcher.mockImplementation(async () => new Response(new ReadableStream({ cancel }), { headers: { "content-type": "application/json" } }));
    const pending = f.transport(`${origin}/internal/marketing/recipient-permission`, { method: "POST" }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pending).toBeInstanceOf(MarketingBoundaryError); expect(cancel).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it("standalone service fetch respects caller cancellation and removes its deadline", async () => {
    vi.useFakeTimers(); const f = fixture(); const controller = new AbortController();
    f.tokenProvider.mockImplementation(() => new Promise(() => {}));
    const pending = f.transport(`${origin}/internal/marketing/recipient-permission`, { method: "POST", signal: controller.signal }).catch((error) => error);
    controller.abort();
    expect(await pending).toBeInstanceOf(MarketingBoundaryError); expect(vi.getTimerCount()).toBe(0); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("standalone success returns only buffered bytes and leaves no deadline or positive cache", async () => {
    vi.useFakeTimers(); const f = fixture();
    const response = await f.transport(`${origin}/internal/marketing/recipient-permission`, { method: "POST" });
    expect(vi.getTimerCount()).toBe(0); await vi.advanceTimersByTimeAsync(10000);
    expect(await response.json()).toEqual(projection);
    f.fetcher.mockImplementation(async () => Response.json({ ...projection, currentApprovedGrant: false }));
    expect(await (await f.transport(`${origin}/internal/marketing/recipient-permission`, { method: "POST" })).json()).toEqual({ ...projection, currentApprovedGrant: false });
    expect(f.fetcher).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0);
  });
  it("does not cache permission across calls, including after withdrawal", async () => {
    const f = fixture(); await f.read(input);
    f.fetcher.mockImplementation(async () => Response.json({ ...projection, currentApprovedGrant: false }));
    expect((await f.read(input)).currentApprovedGrant).toBe(false); expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it("the runtime export is default-off without private configuration", async () => {
    vi.stubEnv("REWARDS_MARKETING_PERMISSION_ENABLED", undefined);
    const fetcher = vi.spyOn(globalThis, "fetch");
    await expect(readMarketingPermission(input)).rejects.toBeInstanceOf(MarketingBoundaryError);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("dispatch default reader wiring", () => {
  function dispatchFixture() {
    const f = fixture();
    const env = { ...f.env, REWARDS_MARKETING_ENABLED: "true", REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: "https://rewards.example.test",
      REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 31).toString("base64url") };
    const row: ClaimedOutboxRow = { id: "synthetic", templateKey: "heard-edition", toEmail: recipient, entityType: "rewards_member", entityId: memberId, attempts: 0,
      vars: { unsubscribeUrl: createMarketingUnsubscribeUrl(recipient, env) } };
    const status = vi.fn(async () => ({ contractVersion: 1 as const, suppressed: false }));
    vi.spyOn(GoogleAuth.prototype, "getIdTokenClient").mockResolvedValue({
      getRequestHeaders: async () => new Headers({ authorization: `Bearer ${f.token}` }),
    } as never);
    vi.spyOn(globalThis, "fetch").mockImplementation(f.fetcher);
    const check = createMarketingDispatchCheck({ environment: () => env, reviewed: () => true, gcpStore: () => true,
      suppression: () => ({ marketingSuppressionStatus: status, suppressMarketingEmail: async () => {} }) });
    return { ...f, env, row, status, check };
  }
  it("uses the default adapter but still rechecks durable suppression", async () => {
    const f = dispatchFixture();
    expect(await f.check(f.row)).toEqual({ allowed: true }); expect(f.fetcher).toHaveBeenCalledTimes(1); expect(f.status).toHaveBeenCalledTimes(2);
    f.status.mockResolvedValue({ contractVersion: 1, suppressed: true });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_suppressed" }); expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it("current false grant denies; malformed permission fails closed", async () => {
    const f = dispatchFixture(); f.fetcher.mockImplementation(async () => Response.json({ ...projection, currentApprovedGrant: false }));
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_not_granted" });
    f.fetcher.mockImplementation(async () => Response.json({ ...projection, recipient: "other@example.test" }));
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
  });
  it("permission capability off denies marketing while essential/Careers remain independent", async () => {
    const f = dispatchFixture(); f.env.REWARDS_MARKETING_PERMISSION_ENABLED = "false";
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
    expect(await f.check({ ...f.row, templateKey: "events-tickets", vars: {} })).toEqual({ allowed: true });
    f.env.ACCQUI_PRODUCT_SURFACE = "careers"; f.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE = "careers";
    expect(await f.check(f.row)).toEqual({ allowed: true }); expect(f.fetcher).not.toHaveBeenCalled();
  });
});
