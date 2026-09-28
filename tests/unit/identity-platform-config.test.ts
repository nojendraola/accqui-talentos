import { describe, expect, it } from "vitest";

import {
  IDENTITY_PLATFORM_SESSION_TTL_MS,
  IdentityPlatformSessionConfigurationError,
  identityPlatformSessionConfig,
} from "@/lib/auth/identity-platform-config";

function env(overrides: Partial<NodeJS.ProcessEnv> = {}): NodeJS.ProcessEnv {
  const base: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    ACCQUI_IDENTITY_PLATFORM_SERVER_SESSIONS_ENABLED: "true",
    ACCQUI_IDENTITY_PLATFORM_PROJECT_ID: "project-1",
    ACCQUI_IDENTITY_PLATFORM_TENANT_ID: "tenant-1",
    ACCQUI_IDENTITY_PLATFORM_SESSION_ORIGIN: "http://localhost:3000",
  };
  return { ...base, ...overrides };
}

describe("Identity Platform server-session configuration", () => {
  it("is default-off", () => {
    expect(identityPlatformSessionConfig({ NODE_ENV: "test" })).toBeNull();
    expect(
      identityPlatformSessionConfig(
        env({ ACCQUI_IDENTITY_PLATFORM_SERVER_SESSIONS_ENABLED: "TRUE" }),
      ),
    ).toBeNull();
  });

  it("uses a short fixed lifetime and non-production cookie names", () => {
    expect(identityPlatformSessionConfig(env())).toMatchObject({
      projectId: "project-1",
      tenantId: "tenant-1",
      origin: "http://localhost:3000",
      sessionCookieName: "accqui_identity_session",
      csrfCookieName: "accqui_identity_csrf",
      secureCookies: false,
      sessionTtlMs: IDENTITY_PLATFORM_SESSION_TTL_MS,
    });
    expect(IDENTITY_PLATFORM_SESSION_TTL_MS).toBe(8 * 60 * 60 * 1000);
  });

  it("uses secure __Host- cookies in production", () => {
    expect(
      identityPlatformSessionConfig(
        env({ NODE_ENV: "production", ACCQUI_IDENTITY_PLATFORM_SESSION_ORIGIN: "https://accqui.com" }),
      ),
    ).toMatchObject({
      sessionCookieName: "__Host-accqui_identity_session",
      csrfCookieName: "__Host-accqui_identity_csrf",
      secureCookies: true,
    });
  });

  it("supports Firebase Hosting's reserved session cookie without weakening the CSRF cookie", () => {
    expect(
      identityPlatformSessionConfig(
        env({
          NODE_ENV: "production",
          ACCQUI_PRODUCT_SURFACE: "rewards",
          ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID: "rewards-tenant",
          ACCQUI_REWARDS_IDENTITY_PLATFORM_SESSION_ORIGIN: "https://rewards.accqui.com",
          ACCQUI_REWARDS_IDENTITY_PLATFORM_SESSION_COOKIE_NAME: "__session",
        }),
      ),
    ).toMatchObject({
      sessionCookieName: "__session",
      csrfCookieName: "__Host-accqui_rewards_identity_csrf",
      secureCookies: true,
    });
  });

  it("fails closed on any unsupported session-cookie override", () => {
    expect(() =>
      identityPlatformSessionConfig(
        env({ ACCQUI_IDENTITY_PLATFORM_SESSION_COOKIE_NAME: "shared-session" }),
      ),
    ).toThrow(IdentityPlatformSessionConfigurationError);
  });

  it("uses separate tenants, origins and cookies for Careers and Rent Rewards", () => {
    const careers = identityPlatformSessionConfig(env({
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "careers",
      ACCQUI_CAREERS_IDENTITY_PLATFORM_TENANT_ID: "careers-tenant",
      ACCQUI_CAREERS_IDENTITY_PLATFORM_SESSION_ORIGIN: "https://careers.accqui.com",
    }));
    const rewards = identityPlatformSessionConfig(env({
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "rewards",
      ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID: "rewards-tenant",
      ACCQUI_REWARDS_IDENTITY_PLATFORM_SESSION_ORIGIN: "https://rewards.accqui.com",
    }));
    expect(careers).toMatchObject({
      tenantId: "careers-tenant",
      origin: "https://careers.accqui.com",
      sessionCookieName: "__Host-accqui_careers_identity_session",
    });
    expect(rewards).toMatchObject({
      tenantId: "rewards-tenant",
      origin: "https://rewards.accqui.com",
      sessionCookieName: "__Host-accqui_rewards_identity_session",
    });
    expect(careers?.sessionCookieName).not.toBe(rewards?.sessionCookieName);
  });

  it("fails closed on an incomplete enabled configuration", () => {
    expect(() =>
      identityPlatformSessionConfig(env({ ACCQUI_IDENTITY_PLATFORM_TENANT_ID: "" })),
    ).toThrow(IdentityPlatformSessionConfigurationError);
  });

  it("refuses an insecure or path-bearing production origin", () => {
    expect(() =>
      identityPlatformSessionConfig(
        env({ NODE_ENV: "production", ACCQUI_IDENTITY_PLATFORM_SESSION_ORIGIN: "http://accqui.com" }),
      ),
    ).toThrow(IdentityPlatformSessionConfigurationError);
    expect(() =>
      identityPlatformSessionConfig(
        env({ NODE_ENV: "production", ACCQUI_IDENTITY_PLATFORM_SESSION_ORIGIN: "https://accqui.com/app" }),
      ),
    ).toThrow(IdentityPlatformSessionConfigurationError);
  });
});
