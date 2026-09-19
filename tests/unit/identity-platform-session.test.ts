import { describe, expect, it, vi } from "vitest";
import type { DecodedIdToken } from "firebase-admin/auth";

import type { IdentityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import {
  createIdentityPlatformSession,
  IdentityPlatformSessionRejectedError,
  IdentityPlatformSessionUnavailableError,
  verifyIdentityPlatformSession,
  type IdentityPlatformTenantAuthLike,
} from "@/lib/auth/identity-platform-session";

const NOW = Date.UTC(2026, 8, 18, 12, 0, 0);
const UID = "1696cb49-0077-4ad1-8e67-3bfa2b0810b8";
const config: IdentityPlatformSessionConfig = {
  projectId: "project-1",
  tenantId: "tenant-1",
  origin: "https://staging.accqui.com",
  sessionCookieName: "__Host-accqui_identity_session",
  csrfCookieName: "__Host-accqui_identity_csrf",
  secureCookies: true,
  sessionTtlMs: 8 * 60 * 60 * 1000,
  recentAuthMaxAgeSeconds: 300,
};

function decoded(overrides: Partial<DecodedIdToken> = {}): DecodedIdToken {
  return {
    aud: "project-1",
    auth_time: Math.floor(NOW / 1000) - 60,
    exp: Math.floor(NOW / 1000) + 3600,
    firebase: { identities: {}, sign_in_provider: "google.com", tenant: "tenant-1" },
    iat: Math.floor(NOW / 1000) - 60,
    iss: "https://securetoken.google.com/project-1",
    sub: UID,
    uid: UID,
    ...overrides,
  };
}

function auth(overrides: Partial<IdentityPlatformTenantAuthLike> = {}) {
  const value: IdentityPlatformTenantAuthLike = {
    verifyIdToken: vi.fn(async () => decoded()),
    createSessionCookie: vi.fn(async () => "server-session-cookie"),
    verifySessionCookie: vi.fn(async () => decoded()),
    ...overrides,
  };
  return value;
}

describe("Identity Platform session creation", () => {
  it("checks revocation, preserves the imported UID and uses the bounded lifetime", async () => {
    const tenantAuth = auth();
    const result = await createIdentityPlatformSession("id-token", config, {
      auth: tenantAuth,
      now: () => NOW,
    });

    expect(result).toEqual({ cookie: "server-session-cookie", uid: UID });
    expect(tenantAuth.verifyIdToken).toHaveBeenCalledWith("id-token", true);
    expect(tenantAuth.createSessionCookie).toHaveBeenCalledWith("id-token", {
      expiresIn: config.sessionTtlMs,
    });
  });

  it("rejects a token from another tenant before minting a cookie", async () => {
    const tenantAuth = auth({
      verifyIdToken: vi.fn(async () => decoded({ firebase: { identities: {}, sign_in_provider: "google.com", tenant: "other" } })),
    });
    await expect(
      createIdentityPlatformSession("id-token", config, { auth: tenantAuth, now: () => NOW }),
    ).rejects.toBeInstanceOf(IdentityPlatformSessionRejectedError);
    expect(tenantAuth.createSessionCookie).not.toHaveBeenCalled();
  });

  it("requires a recent sign-in", async () => {
    const tenantAuth = auth({
      verifyIdToken: vi.fn(async () => decoded({ auth_time: Math.floor(NOW / 1000) - 301 })),
    });
    await expect(
      createIdentityPlatformSession("id-token", config, { auth: tenantAuth, now: () => NOW }),
    ).rejects.toBeInstanceOf(IdentityPlatformSessionRejectedError);
  });

  it("maps credential verdicts to a generic rejection and outages separately", async () => {
    const rejected = auth({
      verifyIdToken: vi.fn(async () => {
        throw Object.assign(new Error("detail must not escape"), { code: "auth/id-token-revoked" });
      }),
    });
    const unavailable = auth({
      verifyIdToken: vi.fn(async () => {
        throw new Error("upstream network detail");
      }),
    });

    await expect(
      createIdentityPlatformSession("id-token", config, { auth: rejected, now: () => NOW }),
    ).rejects.toBeInstanceOf(IdentityPlatformSessionRejectedError);
    await expect(
      createIdentityPlatformSession("id-token", config, { auth: unavailable, now: () => NOW }),
    ).rejects.toBeInstanceOf(IdentityPlatformSessionUnavailableError);
  });
});

describe("Identity Platform session verification", () => {
  it("checks revocation and returns only the preserved UID", async () => {
    const tenantAuth = auth();
    await expect(
      verifyIdentityPlatformSession("cookie", config, { auth: tenantAuth }),
    ).resolves.toEqual({ uid: UID });
    expect(tenantAuth.verifySessionCookie).toHaveBeenCalledWith("cookie", true);
  });

  it("fails closed when the verified cookie is not tenant-bound", async () => {
    const tenantAuth = auth({
      verifySessionCookie: vi.fn(async () => decoded({ firebase: { identities: {}, sign_in_provider: "password" } })),
    });
    await expect(
      verifyIdentityPlatformSession("cookie", config, { auth: tenantAuth }),
    ).rejects.toBeInstanceOf(IdentityPlatformSessionRejectedError);
  });

  it("returns an email only when the tenant token marks it verified", async () => {
    const verified = auth({
      verifySessionCookie: vi.fn(async () =>
        decoded({ email: " Founder@Accqui.com ", email_verified: true })),
    });
    await expect(
      verifyIdentityPlatformSession("cookie", config, { auth: verified }),
    ).resolves.toEqual({ uid: UID, verifiedEmail: "founder@accqui.com" });

    const unverified = auth({
      verifySessionCookie: vi.fn(async () =>
        decoded({ email: "founder@accqui.com", email_verified: false })),
    });
    await expect(
      verifyIdentityPlatformSession("cookie", config, { auth: unverified }),
    ).resolves.toEqual({ uid: UID });
  });
});
