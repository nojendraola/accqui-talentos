import { describe, expect, it } from "vitest";

import type { IdentityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import {
  canCreateIdentityPlatformSession,
  hasAllowedIdentityPlatformOrigin,
} from "@/lib/auth/identity-platform-request";

const TOKEN = "a".repeat(43);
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

function request({
  origin = config.origin,
  fetchSite = "same-origin",
  csrfHeader = TOKEN,
  csrfCookie = TOKEN,
}: {
  origin?: string | null;
  fetchSite?: string | null;
  csrfHeader?: string | null;
  csrfCookie?: string | null;
} = {}) {
  const headers = new Headers();
  if (origin !== null) headers.set("origin", origin);
  if (fetchSite !== null) headers.set("sec-fetch-site", fetchSite);
  if (csrfHeader !== null) headers.set("x-csrf-token", csrfHeader);
  return {
    headers,
    cookies: {
      get(name: string) {
        return name === config.csrfCookieName && csrfCookie !== null
          ? { value: csrfCookie }
          : undefined;
      },
    },
  };
}

describe("Identity Platform session request protection", () => {
  it("accepts an exact-origin request with a matching double-submit token", () => {
    expect(canCreateIdentityPlatformSession(request(), config)).toBe(true);
  });

  it("rejects missing, foreign and prefix-lookalike origins", () => {
    expect(canCreateIdentityPlatformSession(request({ origin: null }), config)).toBe(false);
    expect(
      canCreateIdentityPlatformSession(request({ origin: "https://evil.example" }), config),
    ).toBe(false);
    expect(
      canCreateIdentityPlatformSession(request({ origin: "https://staging.accqui.com.evil.example" }), config),
    ).toBe(false);
  });

  it("rejects cross-site browser requests", () => {
    expect(canCreateIdentityPlatformSession(request({ fetchSite: "cross-site" }), config)).toBe(false);
  });

  it("rejects absent, malformed and mismatched CSRF tokens", () => {
    expect(canCreateIdentityPlatformSession(request({ csrfHeader: null }), config)).toBe(false);
    expect(canCreateIdentityPlatformSession(request({ csrfCookie: "b".repeat(43) }), config)).toBe(false);
    expect(canCreateIdentityPlatformSession(request({ csrfHeader: "!".repeat(43) }), config)).toBe(false);
  });

  it("allows the clear operation only from the configured origin", () => {
    expect(hasAllowedIdentityPlatformOrigin(request(), config)).toBe(true);
    expect(
      hasAllowedIdentityPlatformOrigin(request({ origin: "https://accqui.com" }), config),
    ).toBe(false);
  });
});
