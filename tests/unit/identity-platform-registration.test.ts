import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ bootstrap: vi.fn() }));
vi.mock("@/lib/auth/browser-identity-config", () => ({ browserIdentityBootstrap: mocks.bootstrap }));

import { registerIdentityPlatformAccount } from "@/lib/auth/identity-platform-registration";

const token = `header.${"a".repeat(30)}.signature`;

describe("Identity Platform tenant registration", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.bootstrap.mockReturnValue({
      mode: "identity-platform",
      identityPlatform: { apiKey: "public-key", tenantId: "rewards-tenant", googleClientId: null },
    });
  });

  it("creates only in the configured tenant and requests email verification", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ idToken: token }, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ email: "member@example.test" }, { status: 200 }));

    await expect(registerIdentityPlatformAccount({
      email: "member@example.test",
      password: "strong-password",
      displayName: "Member Name",
      continueUrl: "https://rewards.accqui.com/auth/signin?next=%2Fapp",
    }, { fetch: request })).resolves.toEqual({ state: "verification_sent" });

    expect(request).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("accounts:signUp"),
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"tenantId":"rewards-tenant"'),
      }),
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("accounts:sendOobCode"),
      expect.objectContaining({
        body: expect.stringContaining('"requestType":"VERIFY_EMAIL"'),
      }),
    );
  });

  it("keeps existing-email responses enumeration safe", async () => {
    const request = vi.fn().mockResolvedValue(Response.json({
      error: { message: "EMAIL_EXISTS" },
    }, { status: 400 }));

    await expect(registerIdentityPlatformAccount({
      email: "member@example.test",
      password: "strong-password",
      displayName: "Member Name",
      continueUrl: "https://rewards.accqui.com/auth/signin",
    }, { fetch: request })).resolves.toEqual({ state: "verification_sent" });
  });

  it("deletes the newly created account if verification email issuance fails", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ idToken: token }, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ error: { message: "INTERNAL_ERROR" } }, { status: 500 }))
      .mockResolvedValueOnce(Response.json({}, { status: 200 }));

    await expect(registerIdentityPlatformAccount({
      email: "member@example.test",
      password: "strong-password",
      displayName: "Member Name",
      continueUrl: "https://rewards.accqui.com/auth/signin",
    }, { fetch: request })).resolves.toEqual({ state: "unavailable" });
    expect(request).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining("accounts:delete"),
      expect.objectContaining({ body: expect.stringContaining(token) }),
    );
  });
});
