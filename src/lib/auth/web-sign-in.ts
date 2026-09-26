import "server-only";

import { randomUUID } from "node:crypto";
import type { DecodedIdToken, UserRecord } from "firebase-admin/auth";
import { OAuth2Client } from "google-auth-library";
import { sendTemplateWithResult } from "@/lib/email/resend";
import { identityPlatformTenantAuth } from "./identity-platform-admin";
import { identityPlatformSessionConfig, type IdentityPlatformSessionConfig } from "./identity-platform-config";
import { createIdentityPlatformSession, type IdentityPlatformTenantAuthLike } from "./identity-platform-session";
import {
  emailActionLink,
  googleAccountDecision,
  isOobCode,
  isRegistryUid,
  toolkitVerdict,
  type ToolkitVerdict,
} from "./web-account-rules";
import { supabaseUserRegistry, type WebUserRegistry } from "./web-user-registry";

// Web sign-in on Identity Platform, run entirely on the server. accqui.com is
// behind Firebase Hosting, which forwards only the `__session` cookie, so every
// flow ends in ONE httpOnly session cookie set by a server action: no browser
// API key, no second cookie, no session endpoint. Accounts are only ever
// created here (the tenant disables end-user sign-up), which is what keeps the
// registry invariant: a UUID UID that also exists in Supabase `auth.users`.

const TOOLKIT = "https://identitytoolkit.googleapis.com/v1";

export interface WebAuthLike extends IdentityPlatformTenantAuthLike {
  getUserByEmail(email: string): Promise<UserRecord>;
  getUserByProviderUid(providerId: string, uid: string): Promise<UserRecord>;
  createUser(properties: {
    uid: string;
    email: string;
    emailVerified: boolean;
    password?: string;
    displayName?: string;
  }): Promise<UserRecord>;
  updateUser(uid: string, properties: {
    emailVerified?: boolean;
    providerToLink?: { providerId: string; uid: string; email?: string; displayName?: string };
  }): Promise<UserRecord>;
  createCustomToken(uid: string): Promise<string>;
  generatePasswordResetLink(email: string, settings?: { url: string }): Promise<string>;
  generateEmailVerificationLink(email: string, settings?: { url: string }): Promise<string>;
  revokeRefreshTokens(uid: string): Promise<void>;
  verifyIdToken(token: string, checkRevoked?: boolean): Promise<DecodedIdToken>;
}

export interface GoogleClaims {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export interface WebSignInContext {
  config: IdentityPlatformSessionConfig;
  apiKey: string;
  auth: WebAuthLike;
  registry: WebUserRegistry;
  fetch: typeof fetch;
  verifyGoogleIdToken: (idToken: string) => Promise<GoogleClaims | null>;
  sendEmail: (template: "password-reset" | "verify-email", to: string, vars: Record<string, unknown>) => Promise<boolean>;
  newUid: () => string;
}

export type WebSignInResult =
  | { ok: true; sessionCookie: string; uid: string }
  | { ok: false; reason: "credentials" | "verify-email" | "rate-limited" | "disabled" | "refused" | "unavailable" };

/** The production context, or null when web sign-in on Identity Platform is not configured. */
export function webSignInContext(env: NodeJS.ProcessEnv = process.env): WebSignInContext | null {
  const config = identityPlatformSessionConfig(env);
  const apiKey = env.ACCQUI_IDENTITY_PLATFORM_SERVER_API_KEY?.trim();
  if (!config || !apiKey) return null;
  const googleClientId = env.ACCQUI_GOOGLE_OAUTH_CLIENT_ID?.trim();
  const google = new OAuth2Client();
  return {
    config,
    apiKey,
    auth: identityPlatformTenantAuth(config) as unknown as WebAuthLike,
    registry: supabaseUserRegistry(),
    fetch,
    async verifyGoogleIdToken(idToken) {
      if (!googleClientId) return null;
      try {
        const ticket = await google.verifyIdToken({ idToken, audience: googleClientId });
        const payload = ticket.getPayload();
        if (!payload?.sub || !payload.email) return null;
        return { sub: payload.sub, email: payload.email.toLowerCase(), emailVerified: payload.email_verified === true, ...(payload.name ? { name: payload.name } : {}) };
      } catch {
        return null;
      }
    },
    async sendEmail(template, to, vars) {
      const result = await sendTemplateWithResult(template, to, vars, { entityType: "web_account", entityId: template }).catch(() => null);
      return result?.outcome === "sent";
    },
    newUid: () => randomUUID(),
  };
}

type ToolkitResult = { ok: true; data: Record<string, unknown> } | { ok: false; verdict: ToolkitVerdict };

async function toolkit(ctx: WebSignInContext, operation: string, body: Record<string, unknown>): Promise<ToolkitResult> {
  try {
    const response = await ctx.fetch(`${TOOLKIT}/accounts:${operation}?key=${encodeURIComponent(ctx.apiKey)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, tenantId: ctx.config.tenantId }),
      cache: "no-store",
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } };
    if (!response.ok) return { ok: false, verdict: toolkitVerdict(data.error?.message) };
    return { ok: true, data };
  } catch {
    return { ok: false, verdict: "unavailable" };
  }
}

async function findUser(lookup: () => Promise<UserRecord>): Promise<UserRecord | null> {
  try {
    return await lookup();
  } catch (error) {
    if ((error as { code?: string })?.code === "auth/user-not-found") return null;
    throw error;
  }
}

/** Mints the session for a fresh ID token, enforcing the registry invariant (fails closed). */
async function sessionFor(ctx: WebSignInContext, idToken: unknown): Promise<WebSignInResult> {
  if (typeof idToken !== "string" || !idToken) return { ok: false, reason: "unavailable" };
  try {
    const decoded = await ctx.auth.verifyIdToken(idToken, true);
    if (!isRegistryUid(decoded.uid) || !(await ctx.registry.exists(decoded.uid))) return { ok: false, reason: "refused" };
    const { cookie, uid } = await createIdentityPlatformSession(idToken, ctx.config, { auth: ctx.auth });
    return { ok: true, sessionCookie: cookie, uid };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

async function createAccount(ctx: WebSignInContext, account: { email: string; emailVerified: boolean; password?: string; fullName?: string }): Promise<string> {
  const uid = ctx.newUid();
  await ctx.registry.create({ id: uid, email: account.email, emailConfirmed: account.emailVerified, ...(account.fullName ? { fullName: account.fullName } : {}) });
  try {
    await ctx.auth.createUser({
      uid,
      email: account.email,
      emailVerified: account.emailVerified,
      ...(account.password ? { password: account.password } : {}),
      ...(account.fullName ? { displayName: account.fullName } : {}),
    });
  } catch (error) {
    // Never leave a registry row with no way to sign in to it.
    await ctx.registry.remove(uid).catch(() => {});
    throw error;
  }
  return uid;
}

export async function sendEmailVerification(ctx: WebSignInContext, email: string): Promise<boolean> {
  try {
    const link = await ctx.auth.generateEmailVerificationLink(email, { url: `${ctx.config.origin}/auth/signin` });
    const ours = emailActionLink(link, "verifyEmail", ctx.config.origin);
    return ours ? await ctx.sendEmail("verify-email", email, { linkUrl: ours }) : false;
  } catch {
    return false;
  }
}

/** Email and password. Like Supabase's "confirm email", an unverified address cannot sign in yet. */
export async function signInWithPassword(ctx: WebSignInContext, email: string, password: string): Promise<WebSignInResult> {
  const result = await toolkit(ctx, "signInWithPassword", { email, password, returnSecureToken: true });
  if (!result.ok) {
    const verdict = result.verdict;
    return { ok: false, reason: verdict === "credentials" || verdict === "rate-limited" || verdict === "disabled" ? verdict : "unavailable" };
  }
  try {
    const decoded = await ctx.auth.verifyIdToken(String(result.data.idToken ?? ""), true);
    if (decoded.email_verified !== true) {
      await sendEmailVerification(ctx, email);
      return { ok: false, reason: "verify-email" };
    }
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  return sessionFor(ctx, result.data.idToken);
}

/** Google, from a Google Identity Services ID token verified on the server. */
export async function signInWithGoogle(ctx: WebSignInContext, googleIdToken: string): Promise<WebSignInResult> {
  const claims = await ctx.verifyGoogleIdToken(googleIdToken);
  if (!claims) return { ok: false, reason: "credentials" };
  try {
    const linked = await findUser(() => ctx.auth.getUserByProviderUid("google.com", claims.sub));
    const byEmail = linked ? null : await findUser(() => ctx.auth.getUserByEmail(claims.email));
    const decision = googleAccountDecision({
      ...(linked ? { linkedAccountUid: linked.uid } : {}),
      ...(byEmail ? { emailAccount: { uid: byEmail.uid, linkedGoogleSubject: byEmail.providerData.find((p) => p.providerId === "google.com")?.uid } } : {}),
      googleSubject: claims.sub,
      googleEmailVerified: claims.emailVerified,
    });
    if (decision.action === "refuse") return { ok: false, reason: "refused" };

    const uid = decision.action === "create"
      ? await createAccount(ctx, { email: claims.email, emailVerified: true, ...(claims.name ? { fullName: claims.name } : {}) })
      : decision.uid;
    if (decision.action !== "sign-in") {
      // Google verified this address, which also proves the account's email.
      await ctx.auth.updateUser(uid, {
        emailVerified: true,
        providerToLink: { providerId: "google.com", uid: claims.sub, email: claims.email, ...(claims.name ? { displayName: claims.name } : {}) },
      });
    }
    const token = await ctx.auth.createCustomToken(uid);
    const exchanged = await toolkit(ctx, "signInWithCustomToken", { token, returnSecureToken: true });
    if (!exchanged.ok) return { ok: false, reason: "unavailable" };
    return sessionFor(ctx, exchanged.data.idToken);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** New email and password account. Enumeration-safe: an existing address gets the same answer. */
export async function signUpWithPassword(
  ctx: WebSignInContext,
  account: { email: string; password: string; fullName?: string },
): Promise<{ ok: true } | { ok: false; reason: "weak-password" | "unavailable" }> {
  try {
    const existing = await findUser(() => ctx.auth.getUserByEmail(account.email));
    if (existing) {
      if (!existing.emailVerified) await sendEmailVerification(ctx, account.email);
      return { ok: true };
    }
    await createAccount(ctx, { email: account.email, password: account.password, emailVerified: false, ...(account.fullName ? { fullName: account.fullName } : {}) });
  } catch (error) {
    const code = (error as { code?: string })?.code ?? "";
    return { ok: false, reason: code === "auth/invalid-password" ? "weak-password" : "unavailable" };
  }
  await sendEmailVerification(ctx, account.email);
  return { ok: true };
}

/** Sends a branded reset email. Unknown addresses and failures look the same to the caller. */
export async function requestPasswordReset(ctx: WebSignInContext, email: string): Promise<void> {
  try {
    const link = await ctx.auth.generatePasswordResetLink(email, { url: `${ctx.config.origin}/auth/signin` });
    const ours = emailActionLink(link, "resetPassword", ctx.config.origin);
    if (ours) await ctx.sendEmail("password-reset", email, { linkUrl: ours });
  } catch {
    // Deliberately silent: no email oracle.
  }
}

export async function completePasswordReset(ctx: WebSignInContext, oobCode: string, newPassword: string): Promise<{ ok: true } | { ok: false; reason: ToolkitVerdict }> {
  if (!isOobCode(oobCode)) return { ok: false, reason: "expired-code" };
  const result = await toolkit(ctx, "resetPassword", { oobCode, newPassword });
  return result.ok ? { ok: true } : { ok: false, reason: result.verdict };
}

export async function confirmEmailAddress(ctx: WebSignInContext, oobCode: string): Promise<{ ok: true } | { ok: false; reason: ToolkitVerdict }> {
  if (!isOobCode(oobCode)) return { ok: false, reason: "expired-code" };
  const result = await toolkit(ctx, "update", { oobCode });
  return result.ok ? { ok: true } : { ok: false, reason: result.verdict };
}

/** Ends every session for the account, not just this browser's. */
export async function revokeSessions(ctx: WebSignInContext, uid: string): Promise<void> {
  await ctx.auth.revokeRefreshTokens(uid).catch(() => {});
}
