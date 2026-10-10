// Real route/NextResponse/private transport with mocked external HTTP and ADC.
// No live identities, account closures, SDK credentials, GCS or API requests.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), iamClient: vi.fn(), iamHeaders: vi.fn(), cookieNames: vi.fn() }));
vi.mock("google-auth-library", () => ({ GoogleAuth: class { getIdTokenClient = mocks.iamClient; } }));
vi.mock("@/lib/auth/identity-platform-config", () => ({ identityPlatformCookieNames: mocks.cookieNames }));

import { POST } from "@/app/api/rewards/account-deletion/route";

const audience = "https://fixture-api-123456789.europe-west2.run.app";
const tag = "https://review---fixture-api-123456789.europe-west2.run.app";
const member = "TEST_ONLY_MEMBER_HEADER.TEST_ONLY_REAUTH_PAYLOAD.TEST_ONLY_SIGNATURE";
let iam: string;

function iamToken(aud = audience) {
  return `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.TEST_ONLY_IAM_SIGNATURE`;
}
function request(idToken: unknown = member, headers: Record<string, string> = {}) {
  return new Request("https://fixture-web.example.test/api/rewards/account-deletion", {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ idToken }),
  });
}
async function unavailable(response: Awaited<ReturnType<typeof POST>>) {
  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toEqual({ code: "account_deletion_unavailable" });
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(mocks.cookieNames).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled(); // No DELETE or other downstream/logout request.
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_API_BASE_URL", audience);
  vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "false");
  vi.stubEnv("REWARDS_PRIVATE_API_AUDIENCE", audience);
  vi.stubEnv("REWARDS_PRIVATE_API_ALLOWED_ORIGINS", audience);
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockResolvedValue(new Response(null, { status: 204 }));
  iam = iamToken();
  mocks.iamClient.mockResolvedValue({ getRequestHeaders: mocks.iamHeaders });
  mocks.iamHeaders.mockResolvedValue(new Headers({ authorization: `Bearer ${iam}` }));
  mocks.cookieNames.mockReturnValue({ session: "__Host-fixture-session", csrf: "__Host-fixture-csrf", secure: true });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe.each([false, true])("reauth account deletion route (private mode %s)", (enabled) => {
  beforeEach(() => vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", enabled ? "true" : "false"));

  it("preserves the reauth member token and clears cookies only after confirmed deletion", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ deleted: true });
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(`${audience}/v1/member/account`, expect.objectContaining({
      method: "DELETE", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal),
    }));
    const sent = new Headers(mocks.fetch.mock.calls[0][1].headers);
    expect(sent.get("authorization")).toBe(`Bearer ${member}`);
    expect(sent.get("x-serverless-authorization")).toBe(enabled ? `Bearer ${iam}` : null);
    expect(sent.get("accept")).toBe("application/json");
    expect(mocks.fetch.mock.calls[0][1].body).toBeUndefined();
    if (enabled) expect(mocks.iamClient).toHaveBeenCalledExactlyOnceWith(audience);
    else expect(mocks.iamClient).not.toHaveBeenCalled();
    expect(mocks.cookieNames.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.fetch.mock.invocationCallOrder[0]);
    expect(response.cookies.getAll()).toEqual([
      expect.objectContaining({ name: "__Host-fixture-session", value: "", maxAge: 0, path: "/", secure: true, httpOnly: true, sameSite: "lax" }),
      expect.objectContaining({ name: "__Host-fixture-csrf", value: "", maxAge: 0, path: "/", secure: true, httpOnly: false, sameSite: "lax" }),
    ]);
    expect(response.headers.get("x-serverless-authorization")).toBeNull();
  });

  it("does not forward browser-supplied infrastructure/auth/cookie headers", async () => {
    await POST(request(member, { authorization: "Bearer ignored-browser-auth", "x-serverless-authorization": "Bearer ignored-browser-iam", cookie: "private-browser-cookie" }));
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const sent = new Headers(mocks.fetch.mock.calls[0][1].headers);
    expect(sent.get("authorization")).toBe(`Bearer ${member}`);
    expect(sent.get("x-serverless-authorization")).toBe(enabled ? `Bearer ${iam}` : null);
    expect(sent.has("cookie")).toBe(false);
  });

  it.each([
    [401, "recent_auth_required"],
    [503, "web_account_deletion_unavailable"],
    [409, "account_deletion_cleanup_pending"],
  ])("preserves downstream refusal %s/%s without logging out", async (status, code) => {
    mocks.fetch.mockResolvedValue(Response.json({ code }, { status }));
    const response = await POST(request());
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ code });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(mocks.cookieNames).not.toHaveBeenCalled();
  });
});

describe.each([false, true])("closed account with cleanup still pending (private mode %s)", (enabled) => {
  beforeEach(() => vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", enabled ? "true" : "false"));

  it("treats 503 account_deletion_cleanup_pending as a closure and clears cookies exactly as on 204", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ code: "account_deletion_cleanup_pending", message: "PRIVATE_DOWNSTREAM_DETAIL" }, { status: 503 }));
    const response = await POST(request());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ status: "cleanup_pending" });
    expect(JSON.stringify(body)).not.toContain("PRIVATE_DOWNSTREAM_DETAIL");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.cookieNames.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.fetch.mock.invocationCallOrder[0]);
    expect(response.cookies.getAll()).toEqual([
      expect.objectContaining({ name: "__Host-fixture-session", value: "", maxAge: 0, path: "/", secure: true, httpOnly: true, sameSite: "lax" }),
      expect.objectContaining({ name: "__Host-fixture-csrf", value: "", maxAge: 0, path: "/", secure: true, httpOnly: false, sameSite: "lax" }),
    ]);
  });

  it.each([
    ["a complete deletion", new Response(null, { status: 204 })],
    ["a closure with cleanup pending", Response.json({ code: "account_deletion_cleanup_pending" }, { status: 503 })],
  ])("reports session_not_cleared, not an error, when cookies cannot be cleared after %s", async (_label, downstream) => {
    mocks.fetch.mockResolvedValue(downstream);
    mocks.cookieNames.mockImplementation(() => { throw new Error("PRIVATE_COOKIE_CONFIG"); });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await POST(request());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ status: "session_not_cleared" });
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(error).toHaveBeenCalledWith("Rewards account deletion: account closed but browser session cookies could not be cleared");
    expect(JSON.stringify(error.mock.calls)).not.toContain("PRIVATE_COOKIE_CONFIG");
    error.mockRestore();
  });
});

describe("private route refuses before DELETE or logout", () => {
  beforeEach(() => vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "true"));

  it.each(["client", "headers"])("sanitizes ADC %s failure with no DELETE/cookie clearing", async (phase) => {
    (phase === "client" ? mocks.iamClient : mocks.iamHeaders).mockRejectedValue(new Error("PRIVATE_IAM_TOKEN_OR_IDENTITY"));
    await unavailable(await POST(request()));
  });

  it("refuses an IAM token bound to the tag rather than canonical audience", async () => {
    mocks.iamHeaders.mockResolvedValue(new Headers({ authorization: `Bearer ${iamToken(tag)}` }));
    await unavailable(await POST(request()));
  });

  it.each([
    ["REWARDS_PRIVATE_API_AUDIENCE", ""],
    ["REWARDS_PRIVATE_API_AUDIENCE", "https://other-api-123456789.europe-west2.run.app"],
    ["REWARDS_PRIVATE_API_ALLOWED_ORIGINS", "https://other-api-123456789.europe-west2.run.app"],
    ["REWARDS_API_BASE_URL", "https://other-api-123456789.europe-west2.run.app"],
  ])("refuses %s misconfiguration before IAM and DELETE", async (name, value) => {
    vi.stubEnv(name, value);
    await unavailable(await POST(request()));
    expect(mocks.iamClient).not.toHaveBeenCalled();
  });

  it("supports an explicitly allowed tag without changing IAM audience/member auth", async () => {
    vi.stubEnv("REWARDS_API_BASE_URL", tag);
    vi.stubEnv("REWARDS_PRIVATE_API_ALLOWED_ORIGINS", tag);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.iamClient).toHaveBeenCalledExactlyOnceWith(audience);
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(`${tag}/v1/member/account`, expect.objectContaining({ method: "DELETE" }));
    const sent = new Headers(mocks.fetch.mock.calls[0][1].headers);
    expect(sent.get("authorization")).toBe(`Bearer ${member}`);
    expect(sent.get("x-serverless-authorization")).toBe(`Bearer ${iam}`);
  });
});

describe("existing route credential/origin guards", () => {
  it.each([null, "short", "only.two", 123, {}, "a".repeat(16_385)])("refuses malformed reauth credential before ADC/HTTP", async (credential) => {
    vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "true");
    await unavailable(await POST(request(credential)));
    expect(mocks.iamClient).not.toHaveBeenCalled();
  });

  it("refuses invalid JSON before ADC/HTTP", async () => {
    await unavailable(await POST(new Request("https://fixture-web.example.test/api/rewards/account-deletion", { method: "POST", body: "not-json" })));
    expect(mocks.iamClient).not.toHaveBeenCalled();
  });

  it.each(["", "http://fixture-api-123456789.europe-west2.run.app", "https://user@fixture-api-123456789.europe-west2.run.app", `${audience}?x=1`, `${audience}#x`])("refuses unsafe API configuration %s before ADC/HTTP", async (base) => {
    vi.stubEnv("REWARDS_API_BASE_URL", base);
    await unavailable(await POST(request()));
    expect(mocks.iamClient).not.toHaveBeenCalled();
  });
});
