// Pure rules for web sign-in on Identity Platform (Firebase Authentication).
// No I/O, so every decision here is unit-tested. See
// docs/architecture/firebase-auth-on-hosting.md.

/**
 * Registry invariant: every web account's UID is a UUID that also exists as a
 * Supabase `auth.users` row. 44 foreign keys and the profile trigger hang off
 * `auth.users(id)`, so a random Identity Platform UID must never sign in.
 */
const REGISTRY_UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isRegistryUid(uid: unknown): uid is string {
  return typeof uid === "string" && REGISTRY_UID.test(uid);
}

export type GoogleAccountDecision =
  | { action: "sign-in"; uid: string }
  | { action: "link"; uid: string }
  | { action: "create" }
  | { action: "refuse"; reason: "unverified-email" | "other-google-account" | "not-a-registry-account" };

/**
 * What to do with a verified Google identity.
 * - Already linked to an account: sign in.
 * - Otherwise only a Google-VERIFIED email may attach it to the account with
 *   that email (Google is authoritative for the addresses it verifies), and
 *   never to an account already linked to a different Google identity.
 * - Otherwise create a new registry account.
 */
export function googleAccountDecision(input: {
  linkedAccountUid?: string;
  emailAccount?: { uid: string; linkedGoogleSubject?: string };
  googleSubject: string;
  googleEmailVerified: boolean;
}): GoogleAccountDecision {
  if (input.linkedAccountUid) {
    return isRegistryUid(input.linkedAccountUid)
      ? { action: "sign-in", uid: input.linkedAccountUid }
      : { action: "refuse", reason: "not-a-registry-account" };
  }
  if (!input.googleEmailVerified) return { action: "refuse", reason: "unverified-email" };
  if (input.emailAccount) {
    if (!isRegistryUid(input.emailAccount.uid)) return { action: "refuse", reason: "not-a-registry-account" };
    const linked = input.emailAccount.linkedGoogleSubject;
    if (linked && linked !== input.googleSubject) return { action: "refuse", reason: "other-google-account" };
    return { action: "link", uid: input.emailAccount.uid };
  }
  return { action: "create" };
}

export type ToolkitVerdict = "credentials" | "email-exists" | "weak-password" | "expired-code" | "rate-limited" | "disabled" | "unavailable";

/** Maps an Identity Toolkit REST error message to what the user may be told. */
export function toolkitVerdict(message: unknown): ToolkitVerdict {
  const code = typeof message === "string" ? message.split(" ")[0]?.split(":")[0] ?? "" : "";
  switch (code) {
    case "INVALID_LOGIN_CREDENTIALS":
    case "EMAIL_NOT_FOUND":
    case "INVALID_PASSWORD":
    case "INVALID_EMAIL":
    case "MISSING_PASSWORD":
      return "credentials";
    case "EMAIL_EXISTS":
      return "email-exists";
    case "WEAK_PASSWORD":
    case "PASSWORD_DOES_NOT_MEET_REQUIREMENTS":
      return "weak-password";
    case "EXPIRED_OOB_CODE":
    case "INVALID_OOB_CODE":
      return "expired-code";
    case "TOO_MANY_ATTEMPTS_TRY_LATER":
      return "rate-limited";
    case "USER_DISABLED":
      return "disabled";
    default:
      return "unavailable";
  }
}

export type EmailActionMode = "resetPassword" | "verifyEmail";

const OOB_CODE = /^[A-Za-z0-9_-]{16,256}$/;

export function isOobCode(value: unknown): value is string {
  return typeof value === "string" && OOB_CODE.test(value);
}

/**
 * Turns an Admin SDK action link (which points at Firebase's hosted handler and
 * carries an API key) into a link to OUR page. The one-time code travels in the
 * fragment, so the browser never sends it to the server and it never reaches a
 * request log; the page posts it to a server action.
 */
export function emailActionLink(generatedLink: string, mode: EmailActionMode, origin: string): string | null {
  try {
    const url = new URL(generatedLink);
    const code = url.searchParams.get("oobCode");
    if (url.searchParams.get("mode") !== mode || !isOobCode(code)) return null;
    const base = new URL(origin).origin;
    const path = mode === "resetPassword" ? "/auth/reset" : "/auth/verify-email";
    return `${base}${path}#oobCode=${code}`;
  } catch {
    return null;
  }
}
