import { describe, expect, it, vi } from "vitest";
import type { DecodedIdToken, UserRecord } from "firebase-admin/auth";
import type { IdentityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import {
  completePasswordReset,
  requestPasswordReset,
  signInWithGoogle,
  signInWithPassword,
  signUpWithPassword,
  type WebAuthLike,
  type WebSignInContext,
} from "@/lib/auth/web-sign-in";

const EXISTING = "1696cb49-0077-4ad1-8e67-3bfa2b0810b8";
const NEW_UID = "21370700-a52a-4003-a2a6-b53336cf7959";
const config: IdentityPlatformSessionConfig = {
  projectId: "accqui-rewards-production",
  tenantId: "Accqui-Web-kh3gz",
  origin: "https://accqui.com",
  sessionCookieName: "__session",
  csrfCookieName: "__Host-accqui_identity_csrf",
  secureCookies: true,
  sessionTtlMs: 8 * 60 * 60 * 1000,
  recentAuthMaxAgeSeconds: 300,
};

type FakeUser = { uid: string; email: string; emailVerified: boolean; password?: string; google?: string };

function decodedFor(user: FakeUser): DecodedIdToken {
  const now = Math.floor(Date.now() / 1000);
  return {
    aud: config.projectId, auth_time: now - 5, exp: now + 3600, iat: now - 5,
    iss: `https://securetoken.google.com/${config.projectId}`, sub: user.uid, uid: user.uid,
    email: user.email, email_verified: user.emailVerified,
    firebase: { identities: {}, sign_in_provider: "password", tenant: config.tenantId },
  };
}

function record(user: FakeUser): UserRecord {
  return {
    uid: user.uid, email: user.email, emailVerified: user.emailVerified,
    providerData: user.google ? [{ providerId: "google.com", uid: user.google }] : [],
  } as unknown as UserRecord;
}

function setup(users: FakeUser[] = [], registered: string[] = users.map((u) => u.uid)) {
  const byUid = new Map(users.map((u) => [u.uid, u]));
  const registry = new Set(registered);
  const sent: { template: string; to: string; linkUrl: string }[] = [];
  const notFound = () => Object.assign(new Error("not found"), { code: "auth/user-not-found" });
  const tokenFor = (uid: string) => `id-token:${uid}`;
  const auth: WebAuthLike = {
    getUserByEmail: vi.fn(async (email) => { const u = [...byUid.values()].find((x) => x.email === email); if (!u) throw notFound(); return record(u); }),
    getUserByProviderUid: vi.fn(async (_p, sub) => { const u = [...byUid.values()].find((x) => x.google === sub); if (!u) throw notFound(); return record(u); }),
    createUser: vi.fn(async (props) => { const u = { uid: props.uid, email: props.email, emailVerified: props.emailVerified, ...(props.password ? { password: props.password } : {}) }; byUid.set(u.uid, u); return record(u); }),
    updateUser: vi.fn(async (uid, props) => { const u = byUid.get(uid)!; if (props.emailVerified) u.emailVerified = true; if (props.providerToLink) u.google = props.providerToLink.uid; return record(u); }),
    createCustomToken: vi.fn(async (uid) => `custom:${uid}`),
    generatePasswordResetLink: vi.fn(async (email) => { if (![...byUid.values()].some((x) => x.email === email)) throw notFound(); return "https://x.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=Reset0123456789Code&apiKey=K"; }),
    generateEmailVerificationLink: vi.fn(async () => "https://x.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=Verify0123456789Code&apiKey=K"),
    revokeRefreshTokens: vi.fn(async () => {}),
    verifyIdToken: vi.fn(async (token) => decodedFor(byUid.get(String(token).replace("id-token:", ""))!)),
    createSessionCookie: vi.fn(async (token) => `session-for:${token}`),
    verifySessionCookie: vi.fn(),
  };
  const fetchFake = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const op = String(url).split("accounts:")[1]?.split("?")[0];
    const body = JSON.parse(String(init?.body ?? "{}"));
    expect(body.tenantId).toBe(config.tenantId);
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (op === "signInWithPassword") {
      const u = [...byUid.values()].find((x) => x.email === body.email);
      return u && u.password === body.password ? json(200, { idToken: tokenFor(u.uid) }) : json(400, { error: { message: "INVALID_LOGIN_CREDENTIALS" } });
    }
    if (op === "signInWithCustomToken") return json(200, { idToken: tokenFor(String(body.token).replace("custom:", "")) });
    if (op === "resetPassword") return body.oobCode === "Reset0123456789Code" ? json(200, { email: "x" }) : json(400, { error: { message: "EXPIRED_OOB_CODE" } });
    return json(400, { error: { message: "UNKNOWN" } });
  });
  const ctx: WebSignInContext = {
    config, apiKey: "server-key", auth,
    registry: {
      exists: vi.fn(async (uid) => registry.has(uid)),
      create: vi.fn(async ({ id }) => { registry.add(id); }),
      remove: vi.fn(async (id) => { registry.delete(id); }),
    },
    fetch: fetchFake as unknown as typeof fetch,
    verifyGoogleIdToken: vi.fn(async (token) => (token === "google-token-verified"
      ? { sub: "google-sub-1", email: "someone@example.com", emailVerified: true, name: "Some One" }
      : token === "google-token-unverified" ? { sub: "google-sub-2", email: "someone@example.com", emailVerified: false } : null)),
    sendEmail: vi.fn(async (template, to, vars) => { sent.push({ template, to, linkUrl: String(vars.linkUrl) }); return true; }),
    newUid: () => NEW_UID,
  };
  return { ctx, auth, registry, sent, byUid };
}

describe("password sign-in", () => {
  it("issues one __session-ready cookie for a verified registry account", async () => {
    const { ctx } = setup([{ uid: EXISTING, email: "someone@example.com", emailVerified: true, password: "correct-horse" }]);
    expect(await signInWithPassword(ctx, "someone@example.com", "correct-horse")).toEqual({ ok: true, sessionCookie: `session-for:id-token:${EXISTING}`, uid: EXISTING });
  });

  it("refuses a wrong password without saying which part was wrong", async () => {
    const { ctx } = setup([{ uid: EXISTING, email: "someone@example.com", emailVerified: true, password: "correct-horse" }]);
    expect(await signInWithPassword(ctx, "someone@example.com", "nope-nope")).toEqual({ ok: false, reason: "credentials" });
    expect(await signInWithPassword(ctx, "nobody@example.com", "nope-nope")).toEqual({ ok: false, reason: "credentials" });
  });

  it("holds an unconfirmed address back and re-sends the branded confirmation", async () => {
    const { ctx, sent } = setup([{ uid: EXISTING, email: "someone@example.com", emailVerified: false, password: "correct-horse" }]);
    expect(await signInWithPassword(ctx, "someone@example.com", "correct-horse")).toEqual({ ok: false, reason: "verify-email" });
    expect(sent).toEqual([{ template: "verify-email", to: "someone@example.com", linkUrl: "https://accqui.com/auth/verify-email#oobCode=Verify0123456789Code" }]);
  });

  it("fails closed for an account that breaks the registry invariant", async () => {
    const random = { uid: "kQ3v9xX1aBcDeFgHiJkLmNoPqRs2", email: "someone@example.com", emailVerified: true, password: "correct-horse" };
    expect(await signInWithPassword(setup([random]).ctx, "someone@example.com", "correct-horse")).toEqual({ ok: false, reason: "refused" });
    const unregistered = { uid: EXISTING, email: "someone@example.com", emailVerified: true, password: "correct-horse" };
    expect(await signInWithPassword(setup([unregistered], []).ctx, "someone@example.com", "correct-horse")).toEqual({ ok: false, reason: "refused" });
  });
});

describe("Google sign-in", () => {
  it("signs in the account already linked to this Google identity", async () => {
    const { ctx, auth } = setup([{ uid: EXISTING, email: "someone@example.com", emailVerified: true, google: "google-sub-1" }]);
    expect(await signInWithGoogle(ctx, "google-token-verified")).toMatchObject({ ok: true, uid: EXISTING });
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(auth.createUser).not.toHaveBeenCalled();
  });

  it("links a Google-verified email to the existing account, and confirms its email", async () => {
    const { ctx, byUid } = setup([{ uid: EXISTING, email: "someone@example.com", emailVerified: false, password: "p" }]);
    expect(await signInWithGoogle(ctx, "google-token-verified")).toMatchObject({ ok: true, uid: EXISTING });
    expect(byUid.get(EXISTING)).toMatchObject({ google: "google-sub-1", emailVerified: true });
  });

  it("creates a new account with a UUID UID and a registry row first", async () => {
    const { ctx, registry, auth } = setup();
    expect(await signInWithGoogle(ctx, "google-token-verified")).toMatchObject({ ok: true, uid: NEW_UID });
    expect(registry.has(NEW_UID)).toBe(true);
    expect(auth.createUser).toHaveBeenCalledWith(expect.objectContaining({ uid: NEW_UID, email: "someone@example.com", emailVerified: true }));
  });

  it("refuses an unverified Google email and a token that does not verify", async () => {
    const { ctx, auth } = setup([{ uid: EXISTING, email: "someone@example.com", emailVerified: true }]);
    expect(await signInWithGoogle(ctx, "google-token-unverified")).toEqual({ ok: false, reason: "refused" });
    expect(await signInWithGoogle(ctx, "forged")).toEqual({ ok: false, reason: "credentials" });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
});

describe("sign-up", () => {
  it("creates the registry row and the account, then emails a branded confirmation", async () => {
    const { ctx, registry, byUid, sent } = setup();
    expect(await signUpWithPassword(ctx, { email: "new@example.com", password: "long-enough-1", fullName: "New Person" })).toEqual({ ok: true });
    expect(registry.has(NEW_UID)).toBe(true);
    expect(byUid.get(NEW_UID)).toMatchObject({ email: "new@example.com", emailVerified: false });
    expect(sent.map((s) => s.template)).toEqual(["verify-email"]);
  });

  it("answers the same for an address that already has an account, creating nothing", async () => {
    const { ctx, auth } = setup([{ uid: EXISTING, email: "someone@example.com", emailVerified: true }]);
    expect(await signUpWithPassword(ctx, { email: "someone@example.com", password: "long-enough-1" })).toEqual({ ok: true });
    expect(auth.createUser).not.toHaveBeenCalled();
  });

  it("removes the registry row again if the account cannot be created", async () => {
    const { ctx, registry, auth } = setup();
    vi.mocked(auth.createUser).mockRejectedValueOnce(Object.assign(new Error("weak"), { code: "auth/invalid-password" }));
    expect(await signUpWithPassword(ctx, { email: "new@example.com", password: "x" })).toEqual({ ok: false, reason: "weak-password" });
    expect(registry.has(NEW_UID)).toBe(false);
  });
});

describe("password reset", () => {
  it("emails a branded link to our page, and is silent for unknown addresses", async () => {
    const { ctx, sent } = setup([{ uid: EXISTING, email: "someone@example.com", emailVerified: true }]);
    await requestPasswordReset(ctx, "someone@example.com");
    await requestPasswordReset(ctx, "nobody@example.com");
    expect(sent).toEqual([{ template: "password-reset", to: "someone@example.com", linkUrl: "https://accqui.com/auth/reset#oobCode=Reset0123456789Code" }]);
  });

  it("sets the new password with a valid code and refuses a bad one", async () => {
    const { ctx } = setup();
    expect(await completePasswordReset(ctx, "Reset0123456789Code", "new-password-1")).toEqual({ ok: true });
    expect(await completePasswordReset(ctx, "Wrong0123456789Code", "new-password-1")).toEqual({ ok: false, reason: "expired-code" });
    expect(await completePasswordReset(ctx, "<script>", "new-password-1")).toEqual({ ok: false, reason: "expired-code" });
  });
});
