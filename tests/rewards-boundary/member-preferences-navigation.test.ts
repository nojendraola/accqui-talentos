// Actual NextRequest/NextResponse and proxy/layout code, with offline identity
// and data boundaries. Not hosted Auth, session, browser or RLS acceptance.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest, type NextResponse } from "next/server";
// Installed Next retains the earlier name for this matcher-testing API.
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(), identity: vi.fn(), headers: vi.fn(), redirect: vi.fn(),
  profile: vi.fn(), overview: vi.fn(), previewBalance: vi.fn(), child: vi.fn(),
  supabase: vi.fn(), getUser: vi.fn(), bridge: vi.fn(), store: vi.fn(),
}));
vi.mock("@/lib/rewards/consent-flow", async (original) => {
  const actual = await original<typeof import("@/lib/rewards/consent-flow")>();
  return { ...actual, isMemberConsentFlowEnabled: (...args: Parameters<typeof actual.isMemberConsentFlowEnabled>) => mocks.enabled(...args) };
});
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/rewards/gateway", () => ({ getRewardsMemberProfile: mocks.profile, isVisitCheckInEnabled: () => false }));
vi.mock("@/lib/rewards/view-model", () => ({ getRewardsViewModel: mocks.overview }));
vi.mock("@/lib/events/reservations", () => ({ memberPointsBalance: mocks.previewBalance }));
vi.mock("@/components/rewards/RewardsShell", () => ({ RewardsShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@supabase/ssr", () => ({ createServerClient: (...args: unknown[]) => {
  mocks.supabase(...args); return { auth: { getUser: mocks.getUser } };
} }));
vi.mock("@/lib/supabase/web-session", async (original) => ({
  ...await original<typeof import("@/lib/supabase/web-session")>(), createSessionBridge: mocks.bridge,
}));
vi.mock("@/lib/supabase/web-session-store", () => ({ supabaseWebSessionStore: mocks.store }));

import { proxy, config } from "@/proxy";
import RewardsLayout from "@/app/app/layout";

const header = "x-accqui-member-preferences-path";
const navigationHeader = "x-accqui-navigation-return-path";
const base = "https://web.example.test";
const onboard = (next = "/app/referrals") => `/app/preferences?mode=onboarding&next=${encodeURIComponent(next)}`;
function child() { mocks.child(); return createElement("p", null, "PRIVATE_MEMBER_CONTENT"); }
function request(path: string, options: { method?: string; spoof?: string } = {}) {
  return new NextRequest(`${base}${path}`, { method: options.method ?? "GET", headers: {
    [header]: options.spoof ?? "https://evil.example.test/admin",
    [navigationHeader]: "/admin/rewards?token=untrusted-client-value",
    authorization: "synthetic-application-header", cookie: "existing=synthetic",
  } });
}
// Apply the actual upstream override protocol, including removed headers.
// These are internal response fields consumed by Next, not page response headers.
function upstream(response: NextResponse): Headers {
  const result = new Headers();
  for (const key of (response.headers.get("x-middleware-override-headers") ?? "").split(",")) {
    if (!key) continue;
    const value = response.headers.get(`x-middleware-request-${key}`);
    if (value !== null) result.set(key, value);
  }
  return result;
}
async function redirected(response?: NextResponse, expected = "/auth/signin?next=/app") {
  if (response) mocks.headers.mockResolvedValue(upstream(response));
  await expect(RewardsLayout({ children: createElement(child) })).rejects.toThrow("TEST_REDIRECT");
  expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(expected);
  for (const read of [mocks.profile, mocks.overview, mocks.previewBalance, mocks.child]) expect(read).not.toHaveBeenCalled();
}
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "identity-platform");
  vi.stubEnv("REWARDS_MEMBER_CONSENTS_ENABLED", "true");
  vi.stubEnv("ACCQUI_REWARDS_DESIGN_PREVIEW", "false");
  vi.stubEnv("ACCQUI_PLATFORM_WRITES_FROZEN", "false");
  vi.stubEnv("ACCQUI_WEB_SESSION_STORE", "false");
  // Branch tests mock only the release decision. No production config bypass
  // exists; a separate test below uses the actual still-draft release gate.
  mocks.enabled.mockReturnValue(true);
  mocks.identity.mockResolvedValue({ ok: false, reason: "signed-out" });
  mocks.headers.mockResolvedValue(new Headers());
  mocks.redirect.mockImplementation(() => { throw new Error("TEST_REDIRECT"); });
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
  mocks.bridge.mockReturnValue({ getAll: vi.fn(async () => []), setAll: vi.fn(async () => {}) });
  mocks.store.mockReturnValue({});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("general proxy navigation handoff integrates with protected layouts", () => {
  it.each(["GET", "HEAD"])("uses the actual %s deep path, not the incoming hint", async method => {
    const path = "/app/vouchers/00000000-0000-4000-8000-000000000001";
    const response = await proxy(request(`${path}?token=private`, { method }));
    expect(upstream(response).get(navigationHeader)).toBe(path);
    expect(response.headers.has(navigationHeader)).toBe(false);
    await redirected(response, `/auth/signin?next=${encodeURIComponent(path)}`);
  });
  it.each(["POST", "PUT", "OPTIONS"])("strips client hints and does not stamp a navigation return for %s", async method => {
    const response = await proxy(request("/app/rent", { method }));
    expect(upstream(response).has(navigationHeader)).toBe(false);
  });
  it("leaves preferences exclusively with its stricter gated projection", async () => {
    const response = await proxy(request(onboard()));
    expect(upstream(response).has(navigationHeader)).toBe(false);
    expect(upstream(response).get(header)).toBe(onboard());
  });
  it("does not carry a spoofed protected destination from a public page", async () => {
    const response = await proxy(request("/rent-rewards?token=private"));
    expect(upstream(response).has(navigationHeader)).toBe(false);
  });
});

describe("proxy-owned preferences return path", () => {
  it.each(["GET", "HEAD"])("preserves actual onboarding/referral intent on %s, ignoring spoofed headers", async (method) => {
    const response = await proxy(request(onboard(), { method, spoof: onboard("/app/rent") }));
    expect(upstream(response).get(header)).toBe(onboard());
    expect(upstream(response).get("authorization")).toBe("synthetic-application-header");
    expect(upstream(response).get("cookie")).toBe("existing=synthetic");
    expect(response.headers.has(header)).toBe(false);
    await redirected(response, `/auth/signin?next=${encodeURIComponent(onboard())}`);
    expect(mocks.supabase).not.toHaveBeenCalled();
  });

  it("keeps preferences mode rather than accidentally introducing onboarding", async () => {
    const response = await proxy(request("/app/preferences?next=%2Fapp%2Freferrals&ignored=private"));
    expect(upstream(response).get(header)).toBe("/app/preferences");
    expect(upstream(response).get(header)).not.toContain("private");
    await redirected(response, "/auth/signin?next=%2Fapp%2Fpreferences");
  });

  it("preserves a legitimate referral query without forwarding unrelated query data", async () => {
    const next = "/app/referrals?ref=ref_synthetic";
    const response = await proxy(request(`${onboard(next)}&uid=private&requestId=private`));
    expect(upstream(response).get(header)).toBe(onboard(next));
    await redirected(response, `/auth/signin?next=${encodeURIComponent(onboard(next))}`);
  });

  it.each([
    "https://evil.example.test/app", "//evil.example.test/app", "javascript:alert(1)",
    "/app/%2e%2e/admin", "/app/referrals/../rent", "/app//account", "/app//preferences",
    "/app/preferences?mode=onboarding", "/app/account/delete", "/account-deletion", "/admin/rewards",
    "/partners/portal", "/careers", "/app/referrals#fragment", "/app\\referrals", "/app\n/referrals",
    `/app/referrals?x=${"a".repeat(2048)}`,
  ])("sanitizes the actual query destination %s before forwarding", async (next) => {
    const response = await proxy(request(onboard(next)));
    expect(upstream(response).get(header)).toBe(onboard("/app"));
    await redirected(response, `/auth/signin?next=${encodeURIComponent(onboard("/app"))}`);
  });

  it.each([
    "/app/preferences?mode=onboarding", `${onboard()}&next=%2Fapp%2Frent`,
  ])("uses /app for missing or duplicated next: %s", async (path) => {
    expect(upstream(await proxy(request(path))).get(header)).toBe(onboard("/app"));
  });

  it("does not choose onboarding from ambiguous duplicate modes", async () => {
    expect(upstream(await proxy(request(`${onboard()}&mode=preferences`))).get(header)).toBe("/app/preferences");
  });

  it("bounds expanded header bytes rather than forwarding a long encoded destination", async () => {
    // Permitted query characters can expand 3x when encoded into the header.
    const next = `/app/referrals?x=${"[".repeat(1800)}`;
    const value = upstream(await proxy(request(onboard(next)))).get(header)!;
    expect(value).toBe(onboard("/app")); expect(value.length).toBeLessThanOrEqual(4096);
  });

  it.each(["/app", "/app/referrals", "/app/account", "/account-deletion", "/auth/callback"])("removes spoofed navigation on non-preferences route %s", async (path) => {
    const response = await proxy(request(path, { spoof: onboard() }));
    expect(upstream(response).has(header)).toBe(false);
    expect(response.headers.has(header)).toBe(false);
  });

  it.each(["POST", "PUT", "OPTIONS"])("does not install a navigation hint for %s", async (method) => {
    expect(upstream(await proxy(request(onboard(), { method, spoof: onboard() }))).has(header)).toBe(false);
  });

  it("keeps the historical fallback while checking the independent navigation header when the feature is off", async () => {
    mocks.enabled.mockReturnValue(false);
    const response = await proxy(request(onboard(), { spoof: onboard() }));
    expect(upstream(response).has(header)).toBe(false);
    await redirected(response); expect(mocks.headers).toHaveBeenCalledTimes(1);
  });

  it("uses the actual draft gate even with runtime flag true, not a new bypass", async () => {
    const actual = await vi.importActual<typeof import("@/lib/rewards/consent-flow")>("@/lib/rewards/consent-flow");
    mocks.enabled.mockImplementation(actual.isMemberConsentFlowEnabled);
    const response = await proxy(request(onboard(), { spoof: onboard() }));
    expect(upstream(response).has(header)).toBe(false); await redirected(response);
    expect(mocks.headers).toHaveBeenCalledTimes(1);
  });

  it("keeps platform write freeze ahead of any downstream rendering or auth work", async () => {
    vi.stubEnv("ACCQUI_PLATFORM_WRITES_FROZEN", "true");
    const response = await proxy(request(onboard(), { method: "POST" }));
    expect(response.status).toBe(503); expect(response.headers.has("x-middleware-override-headers")).toBe(false);
    expect(mocks.supabase).not.toHaveBeenCalled(); expect(mocks.identity).not.toHaveBeenCalled();
  });

  it.each(["/app/preferences", onboard()])("the actual matcher covers protected preferences %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
  });
});

describe("layout fail-closed navigation validation", () => {
  it.each([
    undefined, "", "/app", "/app/referrals", "https://evil.example.test/app/preferences",
    `https://rewards.example.test${onboard()}`, "/app//preferences", `${onboard()}#fragment`,
    `${onboard()}&uid=private`, `${onboard()}&mode=onboarding`, `${onboard()}&next=%2Fapp%2Frent`,
    onboard("/app/account"), onboard("https://evil.example.test/app"), "/app/preferences?mode=preferences",
    `/app/preferences?mode=onboarding&next=${"a".repeat(4096)}`,
  ])("rejects malformed/noncanonical internal hint %s without member reads or children", async (value) => {
    mocks.headers.mockResolvedValue(new Headers(value === undefined ? {} : { [header]: value }));
    await redirected();
  });

  it("falls back safely when the request header API fails", async () => {
    mocks.headers.mockRejectedValue(new Error("PRIVATE_HEADER_DETAIL")); await redirected();
  });

  it("a valid proxy hint cannot bypass identity verification or render private children", async () => {
    const response = await proxy(request(onboard()));
    mocks.identity.mockResolvedValue({ ok: false, reason: "verification-rejected" });
    await redirected(response, `/auth/signin?next=${encodeURIComponent(onboard())}`);
  });

  it("identity verification failure starts no navigation lookup or private reads", async () => {
    mocks.identity.mockRejectedValue(new Error("PRIVATE_IDENTITY_FAILURE"));
    await expect(RewardsLayout({ children: createElement(child) })).rejects.toThrow("PRIVATE_IDENTITY_FAILURE");
    for (const call of [mocks.headers, mocks.profile, mocks.overview, mocks.child]) expect(call).not.toHaveBeenCalled();
  });

  it("signed-in rendering remains unchanged and never consults the navigation hint", async () => {
    const identity = { userId: "synthetic" };
    mocks.identity.mockResolvedValue({ ok: true, identity }); mocks.profile.mockResolvedValue({ displayName: "Member" });
    mocks.overview.mockResolvedValue({ mode: "unavailable" });
    const html = renderToStaticMarkup(await RewardsLayout({ children: createElement(child) }));
    expect(html).toContain("PRIVATE_MEMBER_CONTENT"); expect(mocks.headers).not.toHaveBeenCalled();
    expect(mocks.profile).toHaveBeenCalledExactlyOnceWith(identity); expect(mocks.overview).toHaveBeenCalledTimes(1);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

describe("unchanged Careers/main cookie-refresh paths", () => {
  beforeEach(async () => {
    const actual = await vi.importActual<typeof import("@/lib/rewards/consent-flow")>("@/lib/rewards/consent-flow");
    mocks.enabled.mockImplementation(actual.isMemberConsentFlowEnabled);
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "supabase");
    vi.stubEnv("NEXT_PUBLIC_CAREERS_SUPABASE_URL", "https://synthetic.example.test");
    vi.stubEnv("NEXT_PUBLIC_CAREERS_SUPABASE_PUBLISHABLE_KEY", "synthetic-public-key");
  });

  it("preserves Careers refresh, removes spoofing and leaves normal cookies/headers intact", async () => {
    const response = await proxy(request("/portal", { spoof: onboard() }));
    expect(mocks.getUser).toHaveBeenCalledTimes(1); expect(mocks.supabase).toHaveBeenCalledTimes(1);
    expect(upstream(response).has(header)).toBe(false); expect(upstream(response).get("cookie")).toBe("existing=synthetic");
    expect(upstream(response).get("authorization")).toBe("synthetic-application-header");
    expect(response.status).toBe(200); expect(response.headers.has("location")).toBe(false);
  });

  it("preserves cookie updates when the refresh path recreates its response", async () => {
    mocks.getUser.mockImplementation(async () => {
      mocks.supabase.mock.calls[0][2].cookies.setAll([{ name: "refreshed", value: "synthetic", options: { path: "/", httpOnly: true } }]);
      return { data: { user: null }, error: null };
    });
    const response = await proxy(request("/portal", { spoof: onboard() }));
    expect(upstream(response).get("cookie")).toContain("refreshed=synthetic");
    expect(response.cookies.get("refreshed")?.value).toBe("synthetic"); expect(upstream(response).has(header)).toBe(false);
  });

  it("still refuses Rewards preferences on the Careers surface before auth work", async () => {
    const response = await proxy(request(onboard(), { spoof: onboard() }));
    expect(response.status).toBe(307); expect(response.headers.get("location")).toBe(`${base}/careers`);
    expect(response.headers.has("x-middleware-override-headers")).toBe(false); expect(mocks.supabase).not.toHaveBeenCalled();
  });

  it.each(["set", "clear"] as const)("preserves main opaque session bridge %s while stripping spoofed navigation", async (operation) => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "main"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "main");
    vi.stubEnv("ACCQUI_WEB_SESSION_STORE", "true");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.example.test"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-public-key");
    mocks.getUser.mockImplementation(async () => {
      const jar = mocks.bridge.mock.calls[0][0].jar;
      if (operation === "set") jar.set("synthetic-session-id", 600); else jar.clear();
      return { data: { user: null }, error: null };
    });
    const response = await proxy(request("/portal", { spoof: onboard() }));
    expect(upstream(response).has(header)).toBe(false);
    expect(response.cookies.get("__session")?.value).toBe(operation === "set" ? "synthetic-session-id" : "");
    if (operation === "set") expect(upstream(response).get("cookie")).toContain("__session=synthetic-session-id");
    else expect(upstream(response).get("cookie")).not.toContain("__session=");
  });
});
