import { describe, expect, it, vi } from "vitest";
import type { DecodedIdToken } from "firebase-admin/auth";

import type { IdentityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import {
  createIdentityPlatformSession,
  identityPlatformSessionDiagnostic,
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

  it.each(["verify-id-token", "create-session-cookie"] as const)(
    "reports only an allowlisted category at %s without retaining upstream detail",
    async (stage) => {
      const upstream = Object.assign(new Error("SECRET_TOKEN uid email@example.invalid response"), {
        code: "auth/insufficient-permission", response: { token: "SECRET_TOKEN" },
      });
      const fail = vi.fn(async () => { throw upstream; });
      const tenantAuth = auth(stage === "verify-id-token" ? { verifyIdToken: fail } : { createSessionCookie: fail });
      const error = await createIdentityPlatformSession("id-token", config, { auth: tenantAuth, now: () => NOW }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(IdentityPlatformSessionUnavailableError);
      expect(identityPlatformSessionDiagnostic(error)).toEqual({
        event: "identity_platform_session_unavailable", stage, code: "auth/insufficient-permission",
      });
      expect(error).not.toHaveProperty("cause");
      expect(JSON.stringify(error)).not.toContain("SECRET_TOKEN");
      if (stage === "verify-id-token") expect(tenantAuth.createSessionCookie).not.toHaveBeenCalled();
    },
  );

  it("reports an empty cookie as unavailable at cookie creation", async () => {
    const error = await createIdentityPlatformSession("id-token", config, {
      auth: auth({ createSessionCookie: vi.fn(async () => "") }), now: () => NOW,
    }).catch((e: unknown) => e);
    expect(identityPlatformSessionDiagnostic(error)).toEqual({
      event: "identity_platform_session_unavailable", stage: "create-session-cookie", code: "unknown",
    });
  });
});

describe("Identity Platform session diagnostic projection", () => {
  it.each([
    new Error("PRIVATE_TOKEN"),
    { code: "PRIVATE_TOKEN", message: "PRIVATE_EMAIL" },
    { get code(): string { throw new Error("PRIVATE_TOKEN"); } },
    "PRIVATE_TOKEN",
    null,
  ])("sanitizes unknown upstream errors", (upstream) => {
    const error = new IdentityPlatformSessionUnavailableError(upstream, "initialize");
    expect(identityPlatformSessionDiagnostic(error)).toEqual({
      event: "identity_platform_session_unavailable", stage: "initialize", code: "unknown",
    });
    expect(error).not.toHaveProperty("cause");
    expect(JSON.stringify(error)).not.toContain("PRIVATE");
  });

  it("revalidates mutated diagnostic fields at the logging boundary", () => {
    const error = new IdentityPlatformSessionUnavailableError();
    Object.assign(error, { stage: "PRIVATE_TOKEN", diagnosticCode: "PRIVATE_EMAIL", cause: "PRIVATE_TOKEN" });
    expect(identityPlatformSessionDiagnostic(error)).toEqual({
      event: "identity_platform_session_unavailable", stage: "unknown", code: "unknown",
    });
  });

  it("reads diagnostic getters once before validating their snapshots", () => {
    const error = new IdentityPlatformSessionUnavailableError();
    let stageReads = 0, codeReads = 0;
    Object.defineProperties(error, {
      stage: { get: () => ++stageReads === 1 ? "initialize" : "PRIVATE_TOKEN" },
      diagnosticCode: { get: () => ++codeReads === 1 ? "auth/internal-error" : "PRIVATE_EMAIL" },
    });
    expect(identityPlatformSessionDiagnostic(error)).toEqual({
      event: "identity_platform_session_unavailable", stage: "initialize", code: "auth/internal-error",
    });
    expect(stageReads).toBe(1); expect(codeReads).toBe(1);
  });

  it("suppresses throwing diagnostic getters", () => {
    const error = new IdentityPlatformSessionUnavailableError();
    Object.defineProperty(error, "diagnosticCode", { get: () => { throw new Error("PRIVATE_TOKEN"); } });
    expect(identityPlatformSessionDiagnostic(error)).toEqual({
      event: "identity_platform_session_unavailable", stage: "unknown", code: "unknown",
    });
  });

  it("does not project arbitrary objects or credential rejections", () => {
    for (const error of [{ stage: "initialize", diagnosticCode: "auth/internal-error" }, new IdentityPlatformSessionRejectedError()]) {
      expect(identityPlatformSessionDiagnostic(error)).toEqual({
        event: "identity_platform_session_unavailable", stage: "unknown", code: "unknown",
      });
    }
  });
});

describe("Identity Platform session verification", () => {
  it("preserves the verification stage for an upstream outage", async () => {
    const error = await verifyIdentityPlatformSession("cookie", config, {
      auth: auth({ verifySessionCookie: vi.fn(async () => { throw { code: "auth/internal-error", message: "PRIVATE" }; }) }),
    }).catch((e: unknown) => e);
    expect(identityPlatformSessionDiagnostic(error)).toEqual({
      event: "identity_platform_session_unavailable", stage: "verify-session-cookie", code: "auth/internal-error",
    });
  });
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
