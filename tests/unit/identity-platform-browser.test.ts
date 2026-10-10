import { describe, expect, it, vi } from "vitest";

import {
  BrowserIdentityError,
  clearIdentityPlatformBrowserSession,
  confirmIdentityPlatformPasswordReset,
  deleteIdentityPlatformRewardsAccount,
  establishIdentityPlatformBrowserSession,
  requestIdentityPlatformPasswordReset,
  signInWithIdentityPlatformGoogleCredential,
  signInWithIdentityPlatformPassword,
  verifyIdentityPlatformPasswordResetCode,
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

  it("sends a fresh token once to the same-origin account deletion endpoint", async () => {
    const request = vi.fn<typeof fetch>(async () => jsonResponse({ deleted: true }));
    await expect(deleteIdentityPlatformRewardsAccount(idToken, { fetch: request })).resolves.toBe("deleted");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "/api/rewards/account-deletion",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        body: JSON.stringify({ idToken }),
      }),
    );
  });

  it.each([
    [{ status: "cleanup_pending" }, "cleanup_pending"],
    [{ status: "session_not_cleared" }, "session_not_cleared"],
    [{ deleted: true }, "deleted"],
    // Any other OK body proves only that the server answered OK: no outcome is claimed.
    [{}, "unconfirmed"],
    [{ deleted: "true" }, "unconfirmed"],
    [{ deleted: true, status: "cleanup_pending" }, "unconfirmed"],
    [{ status: "identity_pending" }, "unconfirmed"],
    [{ status: "deleted" }, "unconfirmed"],
  ] as const)("reports a confirmed closure %j as %s instead of an error", async (body, closure) => {
    const request = vi.fn<typeof fetch>(async () => jsonResponse(body));
    await expect(deleteIdentityPlatformRewardsAccount(idToken, { fetch: request })).resolves.toBe(closure);
  });

  it.each([
    [503, { code: "account_deletion_unavailable" }],
    [401, { code: "recent_auth_required" }],
    [503, { code: "web_account_deletion_unavailable" }],
    [500, { status: "cleanup_pending" }],
  ])("still throws for a refused deletion %i %j", async (status, body) => {
    const request = vi.fn<typeof fetch>(async () => jsonResponse(body, status));
    await expect(deleteIdentityPlatformRewardsAccount(idToken, { fetch: request })).rejects.toBeInstanceOf(BrowserIdentityError);
  });

  it("throws when the deletion request never reaches the server", async () => {
    const request = vi.fn<typeof fetch>(async () => { throw new TypeError("network down"); });
    await expect(deleteIdentityPlatformRewardsAccount(idToken, { fetch: request })).rejects.toBeInstanceOf(BrowserIdentityError);
  });

  it("requests a tenant-bound password reset without a secret credential", async () => {
    const request = vi.fn<typeof fetch>(async () => jsonResponse({ email: "member@example.com" }));
    await requestIdentityPlatformPasswordReset(config, "member@example.com", {
      fetch: request,
    });

    const [url, init] = request.mock.calls[0];
    expect(url).toBe(
      "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=public%20key",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      requestType: "PASSWORD_RESET",
      email: "member@example.com",
      tenantId: "tenant-1",
    });
    expect(JSON.stringify(init)).not.toContain("client-1");
  });

  it("verifies and consumes only tenant-bound password-reset codes", async () => {
    const request = vi.fn<typeof fetch>(async () =>
      jsonResponse({ requestType: "PASSWORD_RESET" }),
    );

    await verifyIdentityPlatformPasswordResetCode(config, "reset-code", {
      fetch: request,
    });
    await confirmIdentityPlatformPasswordReset(
      config,
      "reset-code",
      "new-password-123",
      { fetch: request },
    );

    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
      oobCode: "reset-code",
      tenantId: "tenant-1",
    });
    expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({
      oobCode: "reset-code",
      tenantId: "tenant-1",
      newPassword: "new-password-123",
    });
  });

  it("rejects a valid response for the wrong email-action type", async () => {
    const request = vi.fn<typeof fetch>(async () =>
      jsonResponse({ requestType: "VERIFY_EMAIL" }),
    );
    await expect(
      verifyIdentityPlatformPasswordResetCode(config, "reset-code", {
        fetch: request,
      }),
    ).rejects.toBeInstanceOf(BrowserIdentityError);
  });

  it("refuses malformed action codes and passwords before making a request", async () => {
    const request = vi.fn<typeof fetch>();
    await expect(
      verifyIdentityPlatformPasswordResetCode(config, "bad code", {
        fetch: request,
      }),
    ).rejects.toBeInstanceOf(BrowserIdentityError);
    await expect(
      confirmIdentityPlatformPasswordReset(config, "reset-code", "short", {
        fetch: request,
      }),
    ).rejects.toBeInstanceOf(BrowserIdentityError);
    expect(request).not.toHaveBeenCalled();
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
