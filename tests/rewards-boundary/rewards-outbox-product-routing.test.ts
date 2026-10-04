import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
  legacySession: vi.fn(),
  repository: vi.fn(),
  store: vi.fn(),
  claim: vi.fn(),
  update: vi.fn(),
  permission: vi.fn(),
  send: vi.fn(),
}));

// Exercise the real proxy, cron authorizer and POST handler. Only external
// identity verification, persistence and delivery are substituted; no network,
// credentials, consent or real outbox rows are used by this suite.
vi.mock("google-auth-library", () => ({
  OAuth2Client: class { verifyIdToken = mocks.verifyIdToken; },
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.legacySession }));
vi.mock("@/lib/supabase/product-config", () => ({ productSupabasePublicConfig: mocks.legacySession }));
vi.mock("@/lib/supabase/web-session", () => ({
  createSessionBridge: mocks.legacySession,
  WEB_SESSION_COOKIE: "synthetic-session",
  webSessionStoreEnabled: mocks.legacySession,
}));
vi.mock("@/lib/supabase/web-session-store", () => ({ supabaseWebSessionStore: mocks.legacySession }));
vi.mock("@/lib/email/resend", () => ({ sendByTemplateKey: mocks.send }));
vi.mock("@/lib/email/templates", () => ({ EMAIL_TEMPLATES: {} }));
vi.mock("@/lib/email/rewards-promotional-template", () => ({ REWARDS_PROMOTIONAL_TEMPLATE_KEY: "rewards-promotion-v1" }));
vi.mock("@/lib/messaging/marketing-dispatch", () => ({ checkMarketingDispatch: mocks.permission }));
vi.mock("@/lib/messaging", () => ({ messagingRepository: mocks.repository, resolveMessagingStore: mocks.store }));
vi.mock("@/lib/platform/cloud-sql", () => ({ platformCloudSqlExecutor: () => ({}) }));
vi.mock("@/lib/messaging/cloud-sql", () => ({
  CloudSqlMessagingRepository: class { constructor() { return mocks.repository(); } },
}));

import { productRouteDecision } from "@/lib/product-surface";
import { proxy } from "@/proxy";
import { POST } from "@/app/api/internal/outbox-dispatch/route";

const PATH = "/api/internal/outbox-dispatch";
const ORIGIN = "https://rewards.example.test";
const SCHEDULER = "synthetic-scheduler@example.test";
const OTHER_PATHS = [
  "/api/internal",
  "/api/internal/other-job",
  "/api/internal/outbox-dispatch/",
  "/api/internal/outbox-dispatch/child",
  "/api/internal/outbox-dispatch-extra",
  "/api/internal/outbox-dispatch.json",
  "/api/internal/outbox-dispatch%2Fchild",
  "/api/internal/outbox%2Ddispatch",
  "/api/internal//outbox-dispatch",
  "/api/internal/OUTBOX-DISPATCH",
] as const;

function request(token?: string): NextRequest {
  return new NextRequest(`${ORIGIN}${PATH}`, {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "identity-platform");
  vi.stubEnv("ACCQUI_PLATFORM_WRITES_FROZEN", "false");
  vi.stubEnv("REWARDS_MEMBER_CONSENTS_ENABLED", "false");
  vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", ORIGIN);
  vi.stubEnv("CRON_SECRET", "");
  vi.stubEnv("GCP_SCHEDULER_AUDIENCE", ORIGIN);
  vi.stubEnv("GCP_SCHEDULER_SERVICE_ACCOUNT", SCHEDULER);
  vi.stubEnv("OUTBOX_ENABLED", "false");
  mocks.verifyIdToken.mockResolvedValue({ getPayload: () => ({ email: SCHEDULER, email_verified: true }) });
  mocks.legacySession.mockImplementation(() => { throw new Error("Unexpected legacy session access"); });
  mocks.repository.mockReturnValue({ claimDue: mocks.claim, updateOutbox: mocks.update });
  mocks.store.mockReturnValue("cloud-sql");
  mocks.claim.mockResolvedValue({ recovered: 0, rows: [] });
  mocks.update.mockResolvedValue(undefined);
  mocks.permission.mockResolvedValue({ allowed: false, code: "marketing_consent_not_granted" });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External requests are forbidden in this suite"); }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("exact standalone Rewards outbox product routing", () => {
  it("admits only the existing exact Rewards dispatcher path", () => {
    expect(productRouteDecision("rewards", PATH)).toEqual({ action: "allow" });
  });

  it.each(OTHER_PATHS)("denies Rewards internal/child/lookalike path %s", pathname => {
    expect(productRouteDecision("rewards", pathname)).toEqual({ action: "not-found" });
  });

  it.each([PATH, ...OTHER_PATHS])("preserves Careers denial for %s", pathname => {
    expect(productRouteDecision("careers", pathname)).toEqual({ action: "not-found" });
  });

  it.each(["serve", "redirect"] as const)("preserves main internal routing with Rewards mode %s", mainRewards => {
    for (const pathname of [PATH, ...OTHER_PATHS]) {
      expect(productRouteDecision("main", pathname, { mainRewards })).toEqual({ action: "allow" });
    }
  });

  it("passes the scheduler request through the real proxy without a browser login or legacy session", async () => {
    const incoming = request("synthetic-oidc-token");
    expect(incoming.cookies.getAll()).toEqual([]);
    const response = await proxy(incoming);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-request-authorization")).toBe("Bearer synthetic-oidc-token");
    expect(mocks.legacySession).not.toHaveBeenCalled();
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it("keeps the proxy write freeze authoritative for scheduled POSTs", async () => {
    vi.stubEnv("ACCQUI_PLATFORM_WRITES_FROZEN", "true");
    const response = await proxy(request("synthetic-oidc-token"));
    expect(response.status).toBe(503);
    expect(response.headers.get("x-middleware-next")).toBeNull();
    expect(response.headers.get("location")).toBeNull();
    expect(await response.json()).toMatchObject({ error: "PLATFORM_MAINTENANCE" });
    expect(mocks.repository).not.toHaveBeenCalled();
  });

  it("keeps Careers requests outside the dispatcher through the real proxy", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    const response = await proxy(request("synthetic-oidc-token"));
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    expect(mocks.legacySession).not.toHaveBeenCalled();
    expect(mocks.repository).not.toHaveBeenCalled();
  });
});

describe("existing POST authority after product admission, mocked providers only", () => {
  it.each(["false", "true"])("rejects an unauthenticated request before OUTBOX_ENABLED=%s", async flag => {
    vi.stubEnv("OUTBOX_ENABLED", flag);
    const incoming = request();
    expect((await proxy(incoming)).headers.get("x-middleware-next")).toBe("1");
    const response = await POST(incoming);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Not authorised." });
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
    expect(mocks.repository).not.toHaveBeenCalled();
    expect(mocks.permission).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.store).not.toHaveBeenCalled();
  });

  it("rejects an invalid scheduler token at the actual POST handler", async () => {
    mocks.verifyIdToken.mockRejectedValue(new Error("Synthetic verification refusal"));
    expect((await POST(request("invalid-synthetic-token"))).status).toBe(401);
    expect(mocks.repository).not.toHaveBeenCalled();
  });

  it("rejects a verified token belonging to another scheduler", async () => {
    mocks.verifyIdToken.mockResolvedValue({ getPayload: () => ({ email: "other@example.test", email_verified: true }) });
    expect((await POST(request("synthetic-oidc-token"))).status).toBe(401);
    expect(mocks.repository).not.toHaveBeenCalled();
  });

  it.each([undefined, "false", "TRUE", "1"])("returns an authenticated disabled no-op for OUTBOX_ENABLED=%s", async flag => {
    vi.stubEnv("OUTBOX_ENABLED", flag);
    const incoming = request("synthetic-oidc-token");
    expect((await proxy(incoming)).headers.get("x-middleware-next")).toBe("1");
    const response = await POST(incoming);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ enabled: false });
    expect(mocks.verifyIdToken).toHaveBeenCalledWith({ idToken: "synthetic-oidc-token", audience: ORIGIN });
    expect(mocks.store).not.toHaveBeenCalled();
    expect(mocks.repository).not.toHaveBeenCalled();
    expect(mocks.permission).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("retains the handler's dispatch-time consent refusal after successful routing and authentication", async () => {
    vi.stubEnv("OUTBOX_ENABLED", "true");
    mocks.claim.mockResolvedValue({ recovered: 0, rows: [{
      id: "synthetic-row", templateKey: "rewards-promotion-v1", toEmail: "synthetic@example.test",
      vars: {}, entityType: "rewards_member", entityId: "synthetic-member", attempts: 0,
    }] });
    const incoming = request("synthetic-oidc-token");
    expect((await proxy(incoming)).headers.get("x-middleware-next")).toBe("1");
    const response = await POST(incoming);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processed: 1, failed: 1, sent: 0, requeued: 0 });
    expect(mocks.permission).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith("synthetic-row", {
      status: "failed", error: "marketing_consent_not_granted", nextAttemptAt: null,
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
