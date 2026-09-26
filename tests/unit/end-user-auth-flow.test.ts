import { describe, expect, it } from "vitest";

import {
  identityPlatformCallbackDecision,
  passwordResetAuthority,
  registrationAllowed,
} from "@/lib/auth/end-user-auth-flow";

describe("end-user auth flow selection", () => {
  it("keeps Supabase as the default reset and registration authority", () => {
    expect(passwordResetAuthority("supabase")).toBe("supabase");
    expect(registrationAllowed("supabase")).toBe(true);
  });

  it("allows an Identity Platform-only reset but blocks split dual reset", () => {
    expect(passwordResetAuthority("identity-platform")).toBe("identity-platform");
    expect(passwordResetAuthority("dual")).toBe("blocked");
    expect(registrationAllowed("dual")).toBe(false);
  });

  it("registers Identity Platform accounts only through the server", () => {
    // The web tenant disables end-user sign-up; the sign-up action creates the
    // registry row and the account together, and refuses when unconfigured.
    expect(registrationAllowed("identity-platform")).toBe(true);
  });
});

describe("Identity Platform callback routing", () => {
  const code = "valid_reset-code_123";

  it("does not intercept any callback in default Supabase mode", () => {
    expect(
      identityPlatformCallbackDecision("supabase", "resetPassword", code),
    ).toEqual({ kind: "supabase-callback" });
  });

  it("routes only a valid password-reset action in final mode", () => {
    expect(
      identityPlatformCallbackDecision("identity-platform", "resetPassword", code),
    ).toEqual({
      kind: "redirect",
      path: `/auth/reset?mode=resetPassword&oobCode=${encodeURIComponent(code)}`,
    });
    expect(
      identityPlatformCallbackDecision("identity-platform", "verifyEmail", code),
    ).toEqual({ kind: "redirect", path: "/auth/signin?error=auth" });
  });

  it("fails closed for malformed codes and every dual-provider reset", () => {
    expect(
      identityPlatformCallbackDecision(
        "identity-platform",
        "resetPassword",
        "bad code",
      ),
    ).toEqual({
      kind: "redirect",
      path: "/auth/forgot?error=invalid-reset-link",
    });
    expect(
      identityPlatformCallbackDecision("dual", "resetPassword", code),
    ).toEqual({
      kind: "redirect",
      path: "/auth/forgot?error=reset-unavailable",
    });
  });

  it("never trusts callback API keys or continue URLs", () => {
    const decision = identityPlatformCallbackDecision(
      "identity-platform",
      "resetPassword",
      code,
    );
    expect(JSON.stringify(decision)).not.toContain("apiKey");
    expect(JSON.stringify(decision)).not.toContain("continueUrl");
    expect(JSON.stringify(decision)).not.toContain("http");
  });
});
