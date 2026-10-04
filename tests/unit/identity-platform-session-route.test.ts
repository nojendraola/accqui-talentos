import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ config: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/auth/identity-platform-config", async (original) => ({
  ...await original<typeof import("@/lib/auth/identity-platform-config")>(),
  identityPlatformSessionConfig: mocks.config,
}));
vi.mock("@/lib/auth/identity-platform-session", async (original) => ({
  ...await original<typeof import("@/lib/auth/identity-platform-session")>(),
  createIdentityPlatformSession: mocks.create,
}));

import { POST } from "@/app/api/auth/identity-platform/session/route";
import { IdentityPlatformSessionRejectedError, IdentityPlatformSessionUnavailableError } from "@/lib/auth/identity-platform-session";

const origin = "https://staging.example.test";
const csrf = "a".repeat(43);
const config = {
  projectId: "test-project", tenantId: "test-tenant", origin,
  sessionCookieName: "__Host-session", csrfCookieName: "__Host-csrf",
  secureCookies: true, sessionTtlMs: 28_800_000, recentAuthMaxAgeSeconds: 300,
};
const request = (requestOrigin = origin) => new NextRequest(origin + "/api/auth/identity-platform/session", {
  method: "POST", headers: {
    origin: requestOrigin, "content-type": "application/json", "sec-fetch-site": "same-origin",
    "x-csrf-token": csrf, cookie: "__Host-csrf=" + csrf,
  }, body: JSON.stringify({ idToken: "PRIVATE_ID_TOKEN" }),
});

describe("Identity Platform session route diagnostics", () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.config.mockReturnValue(config); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("logs only finite diagnostic fields and returns generic 503 without a session", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new IdentityPlatformSessionUnavailableError(
      { code: "auth/insufficient-permission", message: "PRIVATE_TOKEN email@example.invalid" }, "verify-id-token",
    );
    mocks.create.mockRejectedValue(error);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Session service unavailable." });
    expect(response.cookies.get(config.sessionCookieName)).toBeUndefined();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
      event: "identity_platform_session_unavailable", stage: "verify-id-token", code: "auth/insufficient-permission",
    }));
  });

  it("never logs raw unknown errors or sensitive request data", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.create.mockRejectedValue({ code: "PRIVATE_TOKEN", uid: "PRIVATE_UID", email: "PRIVATE_EMAIL" });
    expect((await POST(request())).status).toBe(503);
    expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
      event: "identity_platform_session_unavailable", stage: "unknown", code: "unknown",
    }));
  });

  it("preserves generic credential rejection and does not log it as an outage", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.create.mockRejectedValue(new IdentityPlatformSessionRejectedError());
    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unable to create session." });
    expect(response.cookies.get(config.sessionCookieName)).toBeUndefined();
    expect(log).not.toHaveBeenCalled();
  });

  it("keeps origin/CSRF checks ahead of exchange and diagnostic logging", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await POST(request("https://foreign.example.test"))).status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("still sets only a bounded secure HttpOnly session after successful verification", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.create.mockResolvedValue({ cookie: "verified-cookie", uid: "test-uid" });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.cookies.get(config.sessionCookieName)).toMatchObject({
      value: "verified-cookie", httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 28_800,
    });
    expect(log).not.toHaveBeenCalled();
  });
});
