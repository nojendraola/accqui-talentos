import type { BrowserIdentityMode } from "@/lib/auth/browser-identity-mode";

const MAX_OOB_CODE_LENGTH = 4_096;

export type PasswordResetAuthority =
  | "supabase"
  | "identity-platform"
  | "blocked";

/**
 * Password reset cannot safely run against both providers in dual mode: one
 * email action code can update only one password authority. Refuse that state
 * instead of silently splitting credentials between otherwise matching UIDs.
 */
export function passwordResetAuthority(
  mode: BrowserIdentityMode,
): PasswordResetAuthority {
  if (mode === "supabase") return "supabase";
  if (mode === "identity-platform") return "identity-platform";
  return "blocked";
}

/**
 * Supabase registers directly. Identity Platform registers only through the
 * server (the web tenant disables end-user sign-up), which the sign-up action
 * refuses when it is not configured. Dual mode cannot register one account in
 * two authorities.
 */
export function registrationAllowed(mode: BrowserIdentityMode): boolean {
  return mode === "supabase" || mode === "identity-platform";
}

function validOobCode(value: string | string[] | undefined): value is string {
  return (
    typeof value === "string" &&
    value.length >= 6 &&
    value.length <= MAX_OOB_CODE_LENGTH &&
    value.trim() === value &&
    !/[\u0000-\u0020\u007f]/.test(value)
  );
}

export type IdentityPlatformCallbackDecision =
  | { kind: "supabase-callback" }
  | { kind: "redirect"; path: string };

/**
 * Classify an email-action callback without trusting the API key or continue
 * URL carried in the link. The deployment's configured API key is the only
 * key the reset adapter will use, and every destination is local.
 */
export function identityPlatformCallbackDecision(
  identityMode: BrowserIdentityMode,
  actionMode: string | string[] | undefined,
  oobCode: string | string[] | undefined,
): IdentityPlatformCallbackDecision {
  if (identityMode === "supabase") return { kind: "supabase-callback" };

  if (actionMode !== "resetPassword") {
    return { kind: "redirect", path: "/auth/signin?error=auth" };
  }

  if (identityMode === "dual") {
    return {
      kind: "redirect",
      path: "/auth/forgot?error=reset-unavailable",
    };
  }

  if (!validOobCode(oobCode)) {
    return { kind: "redirect", path: "/auth/forgot?error=invalid-reset-link" };
  }

  return {
    kind: "redirect",
    path: `/auth/reset?mode=resetPassword&oobCode=${encodeURIComponent(oobCode)}`,
  };
}
