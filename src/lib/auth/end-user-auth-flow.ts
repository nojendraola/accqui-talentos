import type { BrowserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { recoveryReturnPath } from "./recovery-navigation";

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
 * Classify an email-action callback without trusting its API key. The reset
 * adapter uses the deployment's key; continuation is validated navigation,
 * separate from the email action capability, and every destination is local.
 */
export function identityPlatformCallbackDecision(
  identityMode: BrowserIdentityMode,
  actionMode: string | string[] | undefined,
  oobCode: string | string[] | undefined,
  continuation?: { next: string; origin: string },
): IdentityPlatformCallbackDecision {
  if (identityMode === "supabase") return { kind: "supabase-callback" };
  const encodedNext = continuation ? encodeURIComponent(recoveryReturnPath(continuation.next, continuation.origin)) : undefined;
  const next = encodedNext === undefined ? "" : `&next=${encodedNext}`;

  if (actionMode !== "resetPassword") {
    return { kind: "redirect", path: `/auth/signin?error=auth${next}` };
  }

  if (identityMode === "dual") {
    return {
      kind: "redirect",
      path: `/auth/forgot?error=reset-unavailable${next}`,
    };
  }

  if (!validOobCode(oobCode)) {
    return { kind: "redirect", path: `/auth/forgot?error=invalid-reset-link${next}` };
  }

  return {
    kind: "redirect",
    path: `/auth/reset?mode=resetPassword&oobCode=${encodeURIComponent(oobCode)}${encodedNext === undefined ? "" : `&returnTo=${encodedNext}`}`,
  };
}
