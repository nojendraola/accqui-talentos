"use server";

// Auth server actions for the applicant portal.
//
// All Supabase auth lives behind these server actions — never call
// supabase.auth.* from the browser. The explicitly gated Identity Platform
// path calls only its public Web API and exchanges short-lived ID tokens for
// an HttpOnly server cookie. This guarantees:
//   - service-role / admin endpoints stay server-side
//   - password handling happens on the server, never echoed to client
//   - we route all magic-link emails through Resend (not Supabase's default
//     SMTP — Resend is rate-limited and not spam-flagged on accqui.com)
//
// Security & user-enumeration:
//   - Email validation server-side
//   - Sign-in failures return the same friendly message whether the email
//     exists or not (prevents account enumeration)
//   - Password length floor 8 (Supabase project setting is 6 — we go further
//     defensively)
//   - Generic message on rate-limit / API errors

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import {
  normalizeProfileName,
  updateOwnProfileName,
} from "@/lib/account/profile";
import { sendMagicLink, sendPasswordResetLink } from "@/lib/email/resend";
import { safeNext } from "@/lib/auth/safe-next";
import { DEFAULT_NEXT } from "@/lib/auth/default-destination";
import { productSignedInHome, productSurface } from "@/lib/product-surface";
import { productSupabasePublicConfig } from "@/lib/supabase/product-config";
import { productSupabaseServiceRoleKey } from "@/lib/supabase/product-admin-config";
import { authFlowOrigin, siteOrigin } from "@/lib/auth/site-origin";
import {
  browserIdentityMode,
  browserIdentityIdsMatch,
  browserIdentityUsesIdentityPlatform,
  browserIdentityUsesSupabase,
} from "@/lib/auth/browser-identity-mode";
import {
  identityPlatformCookieNames,
  identityPlatformSessionConfig,
} from "@/lib/auth/identity-platform-config";
import { verifyIdentityPlatformSession } from "@/lib/auth/identity-platform-session";
import {
  passwordResetAuthority,
  registrationAllowed,
} from "@/lib/auth/end-user-auth-flow";
import {
  completePasswordReset as completeWebPasswordReset,
  confirmEmailAddress as confirmWebEmail,
  requestPasswordReset as requestWebPasswordReset,
  revokeSessions as revokeWebSessions,
  signInWithGoogle as signInWebWithGoogle,
  signInWithPassword as signInWebWithPassword,
  signUpWithPassword as signUpWeb,
  webSignInContext,
  type WebSignInContext,
  type WebSignInResult,
} from "@/lib/auth/web-sign-in";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;

export interface ActionResult {
  ok: boolean;
  /** User-facing message (generic on failure, to avoid enumeration). */
  message: string;
  /**
   * Set when the client should navigate: a post-sign-in path (router.push)
   * or, for OAuth init, the absolute authorize URL (window.location.assign).
   */
  redirectTo?: string;
}

function validateEmail(raw: string | undefined): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  if (!e || !EMAIL_RE.test(e) || e.length > 254) return null;
  return e;
}

function validatePassword(raw: string | undefined): string | null {
  const p = (raw ?? "").trim();
  if (p.length < PASSWORD_MIN || p.length > PASSWORD_MAX) return null;
  return p;
}

// safeNext now lives in @/lib/auth/safe-next — the local copy here rejected
// "//evil.com" but passed "/\evil.com", which the URL parser resolves to
// https://evil.com/. See that module for why the check is an origin
// comparison rather than a prefix rule.

function getOrigin(): string {
  return siteOrigin();
}

function getDefaultNext(): string {
  return DEFAULT_NEXT;
}

async function clearIdentityPlatformCookies(): Promise<void> {
  const names = identityPlatformCookieNames();
  const cookieStore = await cookies();
  cookieStore.set(names.session, "", {
    httpOnly: true,
    secure: names.secure,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  cookieStore.set(names.csrf, "", {
    httpOnly: false,
    secure: names.secure,
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
}

async function dualIdentityMatches(supabaseUserId: string): Promise<boolean> {
  const mode = browserIdentityMode();
  if (mode !== "dual") return true;
  try {
    const config = identityPlatformSessionConfig();
    if (!config) return false;
    const sessionCookie = (await cookies()).get(config.sessionCookieName)?.value;
    if (!sessionCookie) return false;
    const identity = await verifyIdentityPlatformSession(sessionCookie, config);
    return browserIdentityIdsMatch(mode, supabaseUserId, identity.uid);
  } catch {
    return false;
  }
}

// ─── WEB SIGN-IN ON IDENTITY PLATFORM (server-side) ─────────────────────────
// accqui.com is behind Firebase Hosting, which forwards only the `__session`
// cookie. In identity-platform mode every flow runs here, on the server, and
// ends in that one httpOnly cookie (lib/auth/web-sign-in.ts).

const WEB_SIGN_IN_MESSAGES: Record<Extract<WebSignInResult, { ok: false }>["reason"], string> = {
  credentials: "Email or password is incorrect.",
  "verify-email": "Confirm your email first. We've just sent you a new link.",
  "rate-limited": "Too many attempts. Please wait a few minutes and try again.",
  disabled: "This account is disabled. Contact support@accqui.com.",
  refused: "We couldn't sign you in to that account. Contact support@accqui.com.",
  unavailable: "Sign-in is temporarily unavailable. Please try again shortly.",
};

async function setWebSession(ctx: WebSignInContext, sessionCookie: string): Promise<void> {
  (await cookies()).set(ctx.config.sessionCookieName, sessionCookie, {
    httpOnly: true,
    secure: ctx.config.secureCookies,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(ctx.config.sessionTtlMs / 1000),
  });
}

/** Google, via a Google Identity Services ID token verified on the server. */
export async function signInWithGoogleCredentialAction(
  rawGoogleIdToken: string,
  rawNext?: string,
): Promise<ActionResult> {
  const failed: ActionResult = { ok: false, message: "Couldn't complete Google sign-in. Please try again." };
  if (browserIdentityMode() !== "identity-platform") return failed;
  const ctx = webSignInContext();
  if (!ctx) return { ok: false, message: WEB_SIGN_IN_MESSAGES.unavailable };
  const token = typeof rawGoogleIdToken === "string" ? rawGoogleIdToken.trim() : "";
  if (token.length < 20 || token.length > 16_384 || token.split(".").length !== 3) return failed;
  const result = await signInWebWithGoogle(ctx, token);
  if (!result.ok) {
    return result.reason === "refused" || result.reason === "unavailable"
      ? { ok: false, message: WEB_SIGN_IN_MESSAGES[result.reason] }
      : failed;
  }
  await setWebSession(ctx, result.sessionCookie);
  return { ok: true, message: "Signed in.", redirectTo: safeNext(rawNext, getOrigin(), getDefaultNext()) };
}

/** Sets a new password from the one-time code in the reset email. */
export async function completePasswordResetAction(
  rawOobCode: string,
  rawPassword: string,
): Promise<ActionResult> {
  if (passwordResetAuthority(browserIdentityMode()) !== "identity-platform") {
    return { ok: false, message: "Password reset is temporarily unavailable. Please request a new link." };
  }
  const ctx = webSignInContext();
  if (!ctx) return { ok: false, message: "Password reset is temporarily unavailable. Please request a new link." };
  const password = validatePassword(rawPassword);
  if (!password) {
    return { ok: false, message: `Pick a password between ${PASSWORD_MIN} and ${PASSWORD_MAX} characters.` };
  }
  const result = await completeWebPasswordReset(ctx, typeof rawOobCode === "string" ? rawOobCode : "", password);
  if (result.ok) return { ok: true, message: "Password updated. You can sign in now.", redirectTo: "/auth/signin" };
  return {
    ok: false,
    message: result.reason === "expired-code"
      ? "That reset link has expired or was already used. Request a new one."
      : result.reason === "weak-password"
        ? `Pick a password between ${PASSWORD_MIN} and ${PASSWORD_MAX} characters.`
        : "We couldn't update your password. Please try again.",
  };
}

/** Confirms an email address from the one-time code in the confirmation email. */
export async function confirmEmailAction(rawOobCode: string): Promise<ActionResult> {
  if (browserIdentityMode() !== "identity-platform") {
    return { ok: false, message: "Email confirmation is temporarily unavailable." };
  }
  const ctx = webSignInContext();
  if (!ctx) return { ok: false, message: "Email confirmation is temporarily unavailable." };
  const result = await confirmWebEmail(ctx, typeof rawOobCode === "string" ? rawOobCode : "");
  return result.ok
    ? { ok: true, message: "Email confirmed. You can sign in now.", redirectTo: "/auth/signin" }
    : { ok: false, message: result.reason === "expired-code"
        ? "That link has expired or was already used. Sign in and we'll send you a new one."
        : "We couldn't confirm your email. Please try again." };
}

// ─── GOOGLE OAUTH ───────────────────────────────────────────────────────────
// Start the Google OAuth flow via Supabase. Supabase generates a one-time
// code (PKCE flow) that Google will return to /auth/callback?code=…&next=…
// after the user consents. The existing /auth/callback/verify route handler
// then exchanges the code for a session.
//
// This action calls supabase.auth.signInWithOAuth which returns a `url`
// (Supabase's authorize endpoint, which itself redirects to Google). We
// return that URL in an ActionResult and the client navigates via
// window.location.assign. NOT redirect(): a server-action return (the
// failure path) RESOLVES the client await rather than rejecting it, so a
// redirect-on-success/return-on-failure split leaves the client unable to
// distinguish the two — the form stayed disabled in "google_redirecting"
// forever when OAuth init failed.
//
// IMPORTANT: For this to work, the Supabase project must have:
//   1. Google provider enabled in Authentication → Providers
//   2. Google Cloud OAuth Client ID + Secret configured in Supabase
//   3. Redirect URL allowlist includes ${SITE_URL}/auth/callback
//   4. Google Cloud Authorized redirect URI:
//      https://<project>.supabase.co/auth/v1/callback

export async function signInWithGoogleAction(
  rawNext?: string,
  rawOrigin?: string,
): Promise<ActionResult> {
  if (browserIdentityMode() !== "supabase") {
    return { ok: false, message: "Couldn't start Google sign-in. Please try again." };
  }
  const origin = authFlowOrigin(rawOrigin);
  const next = safeNext(rawNext, origin, getDefaultNext());
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo:
        `${origin}/auth/callback?next=${encodeURIComponent(next)}` +
        `&returnOrigin=${encodeURIComponent(origin)}`,
    },
  });
  if (error || !data?.url) {
    console.error("[auth] google oauth init failed:", error?.message);
    // Generic message — no provider/config detail leaks to the client.
    return { ok: false, message: "Couldn't start Google sign-in. Please try again." };
  }
  return { ok: true, message: "Redirecting to Google…", redirectTo: data.url };
}

/**
 * Dual-mode bridge: Google Identity Services returns an ID token to the
 * browser, Identity Platform exchanges it there, and this action establishes
 * the matching Supabase cookie session during the migration window.
 */
export async function signInWithGoogleIdTokenAction(
  rawIdToken: string,
  rawNext?: string,
): Promise<ActionResult> {
  if (browserIdentityMode() !== "dual") {
    return { ok: false, message: "Couldn't complete Google sign-in. Please try again." };
  }
  const idToken = rawIdToken.trim();
  if (
    idToken.length < 20 ||
    idToken.length > 16_384 ||
    idToken.split(".").length !== 3
  ) {
    return { ok: false, message: "Couldn't complete Google sign-in. Please try again." };
  }

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: idToken,
  });
  if (error) {
    console.warn("[auth] dual google session failed:", error.message);
    return { ok: false, message: "Couldn't complete Google sign-in. Please try again." };
  }
  if (!data.user || !(await dualIdentityMatches(data.user.id))) {
    await supabase.auth.signOut();
    await clearIdentityPlatformCookies();
    return { ok: false, message: "Couldn't complete Google sign-in. Please try again." };
  }
  return {
    ok: true,
    message: "Signed in.",
    redirectTo: safeNext(rawNext, getOrigin(), getDefaultNext()),
  };
}

// ─── MAGIC LINK ─────────────────────────────────────────────────────────────
// (Magic-link UI was removed from SignInForm. This action is retained for
// other flows that mint Supabase action links — signup confirmation, password
// reset emails — and for any future re-introduction.)
// Mints a magic link via the service-role admin API + sends via Resend.
// Routes around Supabase's default SMTP (rate-limited, spam-flagged).

export async function sendMagicLinkAction(
  rawEmail: string,
  rawNext?: string,
): Promise<ActionResult> {
  if (browserIdentityMode() !== "supabase") {
    return { ok: false, message: "Sign-in is temporarily unavailable. Please try again." };
  }
  const email = validateEmail(rawEmail);
  if (!email) return { ok: false, message: "Please enter a valid email address." };

  const next = safeNext(rawNext, getOrigin(), getDefaultNext());

  let supabaseUrl: string;
  let serviceKey: string;
  try {
    supabaseUrl = productSupabasePublicConfig().url;
    serviceKey = productSupabaseServiceRoleKey();
  } catch {
    return { ok: false, message: "Sign-in isn't configured. Please try again." };
  }

  const redirectTo = `${getOrigin()}/auth/callback?next=${encodeURIComponent(next)}`;

  try {
    const resp = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        type: "magiclink",
        email,
        redirect_to: redirectTo,
      }),
    });

    if (!resp.ok) {
      const txt = await resp.text();
      console.error("[auth] magic-link generate failed:", resp.status, txt.slice(0, 200));
      // Friendly message regardless to avoid enumeration.
      return {
        ok: true,
        message: "If that email is registered, a sign-in link is on its way.",
      };
    }

    const data = (await resp.json()) as { action_link?: string };
    const actionLink = data?.action_link;
    if (!actionLink) {
      return { ok: false, message: "We couldn't generate your link. Please try again." };
    }

    await sendMagicLink(email, actionLink);
    return { ok: true, message: "Sign-in link sent. Check your inbox." };
  } catch (err) {
    console.error("[auth] magic-link error:", err);
    return { ok: false, message: "Something went wrong. Please try again in a moment." };
  }
}

// ─── PASSWORD SIGN-IN ───────────────────────────────────────────────────────

export async function signInWithPasswordAction(
  rawEmail: string,
  rawPassword: string,
  rawNext?: string,
): Promise<ActionResult> {
  const mode = browserIdentityMode();
  if (mode === "identity-platform") {
    const ctx = webSignInContext();
    if (!ctx) return { ok: false, message: WEB_SIGN_IN_MESSAGES.unavailable };
    const email = validateEmail(rawEmail);
    const password = validatePassword(rawPassword);
    if (!email || !password) return { ok: false, message: WEB_SIGN_IN_MESSAGES.credentials };
    const result = await signInWebWithPassword(ctx, email, password);
    if (!result.ok) return { ok: false, message: WEB_SIGN_IN_MESSAGES[result.reason] };
    await setWebSession(ctx, result.sessionCookie);
    return { ok: true, message: "Signed in.", redirectTo: safeNext(rawNext, getOrigin(), getDefaultNext()) };
  }
  if (!browserIdentityUsesSupabase(mode)) {
    return { ok: false, message: "Email or password is incorrect." };
  }
  const email = validateEmail(rawEmail);
  const password = validatePassword(rawPassword);
  if (!email || !password) {
    return {
      ok: false,
      // Same message for both bad email + bad password — no field-specific leak.
      message: "Email or password is incorrect.",
    };
  }

  const next = safeNext(rawNext, getOrigin(), getDefaultNext());
  const supabase = await supabaseServer();

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    console.warn("[auth] sign-in failed:", error.message);
    return { ok: false, message: "Email or password is incorrect." };
  }
  if (!data.user || !(await dualIdentityMatches(data.user.id))) {
    await supabase.auth.signOut();
    await clearIdentityPlatformCookies();
    return { ok: false, message: "Email or password is incorrect." };
  }

  return { ok: true, message: "Signed in.", redirectTo: next };
}

// ─── SIGN UP ────────────────────────────────────────────────────────────────
// Creates an auth user + sends Supabase's confirmation email (which now goes
// via Resend SMTP since we wired it in the auth config). User must confirm
// their email before they can sign in.

export async function signUpAction(
  rawEmail: string,
  rawPassword: string,
  rawFullName: string | undefined,
  rawNext?: string,
): Promise<ActionResult> {
  if (!registrationAllowed(browserIdentityMode())) {
    return {
      ok: false,
      message: "Account creation is temporarily unavailable. Please try again shortly.",
    };
  }
  const email = validateEmail(rawEmail);
  const password = validatePassword(rawPassword);
  if (!email) return { ok: false, message: "Please enter a valid email address." };
  if (!password) {
    return {
      ok: false,
      message: `Pick a password between ${PASSWORD_MIN} and ${PASSWORD_MAX} characters.`,
    };
  }

  const fullName = (rawFullName ?? "").trim().slice(0, 200);
  if (!fullName || fullName.length < 2) {
    return {
      ok: false,
      message: "Please enter your name (at least 2 characters).",
    };
  }
  const next = safeNext(rawNext, getOrigin(), getDefaultNext());

  if (browserIdentityMode() === "identity-platform") {
    const ctx = webSignInContext();
    if (!ctx) return { ok: false, message: "Account creation is temporarily unavailable. Please try again shortly." };
    const created = await signUpWeb(ctx, { email, password, fullName });
    if (!created.ok) {
      return {
        ok: false,
        message: created.reason === "weak-password"
          ? `Pick a password between ${PASSWORD_MIN} and ${PASSWORD_MAX} characters.`
          : "We couldn't create your account. Please try again.",
      };
    }
    // Same answer whether or not the address already had an account.
    return { ok: true, message: "Account created. Check your inbox for a confirmation link to finish signing in." };
  }

  const supabase = await supabaseServer();

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: fullName ? { full_name: fullName } : undefined,
      emailRedirectTo: `${getOrigin()}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  });

  if (error) {
    // Supabase returns "User already registered" — we don't want to leak that.
    if (/already.*registered/i.test(error.message)) {
      return {
        ok: true,
        // Same shape as a successful signup: redirect them to sign-in
        // (where they can recover via magic link or password reset).
        message:
          "If that email isn't already in use, a confirmation link is on its way.",
      };
    }
    if (/password/i.test(error.message)) {
      return { ok: false, message: error.message };
    }
    // Supabase emits HTTP 429 + a message like
    //   "For security purposes, you can only request this after 12 seconds."
    // or
    //   "Email rate limit exceeded"
    // when the same email triggers more than one email-send action in quick
    // succession (typical after a password-reset request that immediately
    // followed by a signup retry). The previous catch-all swallowed this
    // into a generic "couldn't create your account" message — users had no
    // way to know they just needed to wait. Translating gives clearer UX
    // while staying enumeration-safe (doesn't reveal whether the email is
    // registered).
    if (
      (error as { status?: number }).status === 429 ||
      /rate.?limit|after \d+ seconds|too many/i.test(error.message)
    ) {
      return {
        ok: false,
        message: "Too many requests right now. Please wait a moment and try again.",
      };
    }
    console.error("[auth] signup error:", error.message);
    return { ok: false, message: "We couldn't create your account. Please try again." };
  }

  // If email confirmation is required (mailer_autoconfirm=false on the project)
  // the user.session will be null and they need to click the email link.
  if (!data.session) {
    return {
      ok: true,
      message:
        "Account created. Check your inbox for a confirmation link to finish signing in.",
    };
  }

  // If autoconfirm is on, they're signed in immediately.
  return { ok: true, message: "Account created.", redirectTo: next };
}

// ─── PASSWORD RESET (request) ───────────────────────────────────────────────
// Mints a recovery link via admin API + sends via Resend (matches our
// magic-link path for branding + reliability).

export async function requestPasswordResetAction(
  rawEmail: string,
): Promise<ActionResult> {
  if (passwordResetAuthority(browserIdentityMode()) === "identity-platform") {
    const email = validateEmail(rawEmail);
    if (!email) return { ok: false, message: "Please enter a valid email address." };
    const ctx = webSignInContext();
    if (!ctx) return { ok: false, message: "Password reset is temporarily unavailable. Please try again shortly." };
    await requestWebPasswordReset(ctx, email);
    return { ok: true, message: "If that email is registered, a password-reset link is on its way." };
  }
  if (passwordResetAuthority(browserIdentityMode()) !== "supabase") {
    return {
      ok: false,
      message: "Password reset is temporarily unavailable. Please try again shortly.",
    };
  }
  const email = validateEmail(rawEmail);
  if (!email) return { ok: false, message: "Please enter a valid email address." };

  let supabaseUrl: string;
  let serviceKey: string;
  try {
    supabaseUrl = productSupabasePublicConfig().url;
    serviceKey = productSupabaseServiceRoleKey();
  } catch {
    return { ok: false, message: "Password reset isn't configured. Please try again." };
  }

  const redirectTo = `${getOrigin()}/auth/reset`;

  try {
    const resp = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        type: "recovery",
        email,
        redirect_to: redirectTo,
      }),
    });

    if (!resp.ok) {
      const txt = await resp.text();
      console.error("[auth] recovery generate failed:", resp.status, txt.slice(0, 200));
      // Friendly + enumeration-safe.
      return {
        ok: true,
        message:
          "If that email is registered, a password-reset link is on its way.",
      };
    }

    const data = (await resp.json()) as { action_link?: string };
    const link = data?.action_link;
    if (!link) {
      return { ok: false, message: "We couldn't generate your reset link. Please try again." };
    }

    await sendPasswordResetLink(email, link);
    return {
      ok: true,
      message:
        "If that email is registered, a password-reset link is on its way.",
    };
  } catch (err) {
    console.error("[auth] recovery error:", err);
    return { ok: false, message: "Something went wrong. Please try again." };
  }
}

// ─── PASSWORD RESET (apply new password) ────────────────────────────────────
// Caller must be on a recovery session (i.e. just clicked the recovery link
// and HashSessionHandler / callback established their session).

export async function updatePasswordAction(
  rawPassword: string,
): Promise<ActionResult> {
  if (passwordResetAuthority(browserIdentityMode()) !== "supabase") {
    return {
      ok: false,
      message: "Password reset is temporarily unavailable. Please request a new link.",
    };
  }
  const password = validatePassword(rawPassword);
  if (!password) {
    return {
      ok: false,
      message: `Pick a password between ${PASSWORD_MIN} and ${PASSWORD_MAX} characters.`,
    };
  }

  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      message:
        "Your reset link has expired. Please request a new one.",
    };
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    console.error("[auth] updateUser error:", error.message);
    return { ok: false, message: "We couldn't update your password. Please try again." };
  }

  return { ok: true, message: "Password updated. You're signed in.", redirectTo: DEFAULT_NEXT };
}

// ─── UPDATE OWN PROFILE NAME ────────────────────────────────────────────────
// Authenticated users can edit their display name. Writes to profiles.full_name.
//
// The rename itself now lives in `@/lib/account/profile` so the native /v1 API
// can perform the SAME write from a bearer token. This action keeps its
// signature and its one job: resolve WHO is calling from the cookie session,
// then hand that id over. It must not export the underlying function — every
// export from a `"use server"` module is a browser-callable endpoint, and one
// taking a caller-supplied userId would rename anybody's profile.

export async function updateOwnProfileNameAction(
  rawName: string,
): Promise<ActionResult> {
  // Validated before the session is resolved, exactly as before: an unusable
  // name is reported as an unusable name even when nobody is signed in.
  const name = normalizeProfileName(rawName);
  if (name === null) {
    return { ok: false, message: "Please enter a name (at least 2 characters)." };
  }
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, message: "You're signed out. Please sign in again." };
  }

  // The extracted function runs on the service role, so it can throw where the
  // cookie client never did — a missing SUPABASE_SERVICE_ROLE_KEY throws at
  // construction. This action's contract is an ActionResult, never a throw, so
  // that becomes the same generic failure the user already saw on a write
  // error; a config problem is not something to spell out on an account page.
  try {
    const result = await updateOwnProfileName(user.id, name);
    if (!result.ok) {
      // NOT_PROVISIONED (no profile row for a signed-in user) previously looked
      // like success: the RLS update matched zero rows and reported no error,
      // so the page said "Name updated." for a write that never happened. It is
      // now a failure, wearing the existing failure copy so nothing user-facing
      // changes.
      return { ok: false, message: "We couldn't save your name. Please try again." };
    }
  } catch (error) {
    console.error(
      "[auth] update profile name failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return { ok: false, message: "We couldn't save your name. Please try again." };
  }

  return { ok: true, message: "Name updated." };
}

// ─── SIGN OUT ───────────────────────────────────────────────────────────────
// Server action variant (the /auth/signout POST route still works for forms).

export async function signOutAction(): Promise<void> {
  const mode = browserIdentityMode();
  if (browserIdentityUsesSupabase(mode)) {
    const supabase = await supabaseServer();
    await supabase.auth.signOut();
  }
  if (browserIdentityUsesIdentityPlatform(mode)) {
    const ctx = mode === "identity-platform" ? webSignInContext() : null;
    const cookie = ctx ? (await cookies()).get(ctx.config.sessionCookieName)?.value : undefined;
    if (ctx && cookie) {
      try {
        const { uid } = await verifyIdentityPlatformSession(cookie, ctx.config);
        await revokeWebSessions(ctx, uid);
      } catch {
        // An invalid or expired session has nothing left to revoke.
      }
    }
    await clearIdentityPlatformCookies();
  }
  redirect("/");
}
