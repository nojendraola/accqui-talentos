import { describe, expect, it, vi } from "vitest";

import {
  BrowserIdentityError,
  clearIdentityPlatformBrowserSession,
  establishIdentityPlatformBrowserSession,
  signInWithIdentityPlatformGoogleCredential,
  signInWithIdentityPlatformPassword,
} from "@/lib/auth/identity-platform-browser";
import type { IdentityPlatformBrowserPublicConfig } from "@/lib/auth/browser-identity-types";

const config: IdentityPlatformBrowserPublicConfig = {
  apiKey: "public key",
  tenantId: "tenant-1",
  googleClientId: "client-1",
};
const idToken = `${"a".repeat(24)}.${"b".repeat(24)}.${"c".repeat(24)}`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Identity Platform browser adapter", () => {
  it("signs in with password against the exact tenant", async () => {
    const request = vi.fn<typeof fetch>(async () => jsonResponse({ idToken }));
    await expect(
      signInWithIdentityPlatformPassword(config, "member@example.com", "password-123", {
        fetch: request,
      }),
    ).resolves.toBe(idToken);

    const [url, init] = request.mock.calls[0];
    expect(url).toBe(
      "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=public%20key",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "member@example.com",
      password: "password-123",
      returnSecureToken: true,
      tenantId: "tenant-1",
    });
  });

  it("exchanges a Google ID credential without exposing provider responses", async () => {
    const request = vi.fn<typeof fetch>(async () => jsonResponse({ idToken }));
    await signInWithIdentityPlatformGoogleCredential(config, idToken, {
      fetch: request,
      origin: "https://staging.accqui.com/path",
    });

    const [, init] = request.mock.calls[0];
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      requestUri: "https://staging.accqui.com",
      returnIdpCredential: false,
      returnSecureToken: true,
      tenantId: "tenant-1",
    });
    expect(body.postBody).toBe(
      `id_token=${encodeURIComponent(idToken)}&providerId=google.com`,
    );
  });

  it("performs the CSRF bootstrap before creating an HttpOnly session", async () => {
    const csrfToken = "x".repeat(43);
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ csrfToken }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    await establishIdentityPlatformBrowserSession(idToken, {
      fetch: request,
    });

    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]).toEqual([
      "/api/auth/identity-platform/session",
      expect.objectContaining({ method: "GET", credentials: "same-origin" }),
    ]);
    expect(request.mock.calls[1]).toEqual([
      "/api/auth/identity-platform/session",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        headers: expect.objectContaining({ "X-CSRF-Token": csrfToken }),
        body: JSON.stringify({ idToken }),
      }),
    ]);
  });

  it("clears the server session through the same-origin endpoint", async () => {
    const request = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));
    await clearIdentityPlatformBrowserSession({
      fetch: request,
    });
    expect(request).toHaveBeenCalledWith(
      "/api/auth/identity-platform/session",
      expect.objectContaining({ method: "DELETE", credentials: "same-origin" }),
    );
  });

  it("returns one generic error for provider, network and malformed-token failures", async () => {
    const denied = vi.fn<typeof fetch>(async () => jsonResponse({ error: { message: "EMAIL_NOT_FOUND" } }, 400));
    await expect(
      signInWithIdentityPlatformPassword(config, "member@example.com", "wrong-password", {
        fetch: denied,
      }),
    ).rejects.toBeInstanceOf(BrowserIdentityError);

    const malformed = vi.fn<typeof fetch>(async () => jsonResponse({ idToken: "not-a-jwt" }));
    await expect(
      signInWithIdentityPlatformPassword(config, "member@example.com", "password-123", {
        fetch: malformed,
      }),
    ).rejects.toBeInstanceOf(BrowserIdentityError);
  });
});
