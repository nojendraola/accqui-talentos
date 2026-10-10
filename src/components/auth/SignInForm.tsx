"use client";

// Sign-in form: password OR Google OAuth.
//
// Magic-link sign-in was removed because the implicit-flow callback chain
// (Supabase /verify → /auth/callback#hash → HashSessionHandler) was
// fragile in production and confused users. Password + OAuth are simpler,
// well-understood, and don't depend on the broken hash flow.
//
// Both paths set Supabase cookies server-side and redirect to ?next=…
// (defaulting to /portal).

import { useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  signInWithGoogleIdTokenAction,
  signInWithPasswordAction,
  signInWithGoogleAction,
} from "@/app/auth/actions";
import { IdentityPlatformGoogleButton } from "@/components/auth/IdentityPlatformGoogleButton";
import type { BrowserIdentityBootstrap } from "@/lib/auth/browser-identity-types";
import { safeNext } from "@/lib/auth/safe-next";
import {
  clearIdentityPlatformBrowserSession,
  deleteIdentityPlatformRewardsAccount,
  establishIdentityPlatformBrowserSession,
  signInWithIdentityPlatformGoogleCredential,
  signInWithIdentityPlatformPassword,
} from "@/lib/auth/identity-platform-browser";
import { DEFAULT_NEXT } from "@/lib/auth/default-destination";
import { stashAccountClosureReceipt } from "@/lib/auth/account-closure-receipt";
import { stashAuthEmail, useAuthEmailPrefill } from "@/lib/auth/email-handoff";
import { recoveryHref } from "@/lib/auth/recovery-navigation";

type Status =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "google_redirecting" }
  // `source` scopes aria-invalid: a Google OAuth failure must not mark
  // the email/password fields as invalid.
  | { kind: "error"; message: string; source: "credentials" | "google" };

export function SignInForm({
  identity = { mode: "supabase", identityPlatform: null },
  nextPath,
  accountDeletion = false,
}: {
  identity?: BrowserIdentityBootstrap;
  nextPath?: string;
  accountDeletion?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const next = nextPath ?? safeNext(params.get("next"), "https://accqui.com");

  // Pre-filled from the previous auth page (an invite, sign-up, "Forgot?")
  // through this tab's session storage, never the URL: see email-handoff.ts.
  const prefill = useAuthEmailPrefill();
  const [typedEmail, setEmail] = useState<string | null>(null);
  const email = typedEmail ?? prefill;
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  const submitting = status.kind === "submitting";
  const redirecting = status.kind === "google_redirecting";
  const busy = submitting || redirecting;
  const credentialsError = status.kind === "error" && status.source === "credentials";
  const identityPlatformEnabled = identity.mode !== "supabase";

  function completeNavigation(redirectTo: string) {
    // Signed in: nothing more to pre-fill, so do not leave the address behind.
    stashAuthEmail("");
    router.refresh();
    router.push(redirectTo);
  }

  // Shared by the password and Google paths so their handling cannot drift.
  // The deletion endpoint resolves only for a closure the server confirmed;
  // its exact outcome leaves a tab-scoped receipt so the result page can say
  // what happened. The URL alone never does, and an unrecognised OK body
  // leaves no receipt, so the page stays non-committal.
  async function completeAccountDeletion(idToken: string) {
    stashAccountClosureReceipt(null);
    const closure = await deleteIdentityPlatformRewardsAccount(idToken);
    stashAccountClosureReceipt(closure === "unconfirmed" ? null : closure);
    completeNavigation("/account-deletion/confirmed");
  }

  async function refusePartialDualSession() {
    try {
      await clearIdentityPlatformBrowserSession();
    } catch {
      // The server cookie is HttpOnly and bounded to eight hours. A failed
      // cleanup is not reported with provider detail, and the dual-mode app
      // still requires its Supabase session before admitting the user.
    }
  }

  // Back-from-Google restores this page from the bfcache with status still
  // google_redirecting (form fully disabled). pageshow with persisted=true
  // is exactly that restore — reset to idle so the form is usable again.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setStatus({ kind: "idle" });
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  function onPasswordSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;

    setStatus({ kind: "submitting" });

    startTransition(async () => {
      let identitySessionEstablished = false;
      try {
        const cleanEmail = email.trim();
        if (identityPlatformEnabled) {
          const config = identity.identityPlatform;
          if (!config) {
            setStatus({
              kind: "error",
              message: "Sign-in is temporarily unavailable. Please try again shortly.",
              source: "credentials",
            });
            return;
          }
          const idToken = await signInWithIdentityPlatformPassword(
            config,
            cleanEmail,
            password,
          );
          if (accountDeletion) {
            await completeAccountDeletion(idToken);
            return;
          }
          await establishIdentityPlatformBrowserSession(idToken);
          identitySessionEstablished = true;
          if (identity.mode === "identity-platform") {
            completeNavigation(next);
            return;
          }
        }

        const r = await signInWithPasswordAction(cleanEmail, password, next);
        if (!r.ok) {
          if (identity.mode === "dual") await refusePartialDualSession();
          setStatus({ kind: "error", message: r.message, source: "credentials" });
          return;
        }
        // router.refresh() so server components re-render with the session,
        // then router.push to the next page.
        completeNavigation(r.redirectTo ?? DEFAULT_NEXT);
      } catch {
        if (identity.mode === "dual" && identitySessionEstablished) {
          await refusePartialDualSession();
        }
        // The action call itself rejected (offline, deploy skew) — without
        // this catch, `submitting` would disable the form forever.
        setStatus({
          kind: "error",
          message: "Couldn't reach the server. Check your connection and try again.",
          source: "credentials",
        });
      }
    });
  }

  function onIdentityGoogleCredential(googleIdToken: string) {
    if (busy || !identity.identityPlatform) return;
    setStatus({ kind: "google_redirecting" });
    startTransition(async () => {
      let identitySessionEstablished = false;
      try {
        const idToken = await signInWithIdentityPlatformGoogleCredential(
          identity.identityPlatform!,
          googleIdToken,
        );
        if (accountDeletion) {
          await completeAccountDeletion(idToken);
          return;
        }
        await establishIdentityPlatformBrowserSession(idToken);
        identitySessionEstablished = true;

        if (identity.mode === "dual") {
          const result = await signInWithGoogleIdTokenAction(googleIdToken, next);
          if (!result.ok) {
            await refusePartialDualSession();
            setStatus({ kind: "error", message: result.message, source: "google" });
            return;
          }
          completeNavigation(result.redirectTo ?? next);
          return;
        }

        completeNavigation(next);
      } catch {
        if (identity.mode === "dual" && identitySessionEstablished) {
          await refusePartialDualSession();
        }
        setStatus({
          kind: "error",
          message: "Couldn't complete Google sign-in. Please try again.",
          source: "google",
        });
      }
    });
  }

  function onIdentityGoogleUnavailable() {
    setStatus({
      kind: "error",
      message: "Google sign-in is temporarily unavailable. You can still use email.",
      source: "google",
    });
  }

  function onGoogleClick() {
    if (busy) return;
    setStatus({ kind: "google_redirecting" });
    startTransition(async () => {
      try {
        const r = await signInWithGoogleAction(next, window.location.origin);
        if (!r.ok || !r.redirectTo) {
          // Must leave google_redirecting here — busy disables the whole form.
          setStatus({ kind: "error", message: r.message, source: "google" });
          return;
        }
        // Supabase's authorize URL is external — router.push can't take it.
        // Status stays google_redirecting until the full navigation lands.
        window.location.assign(r.redirectTo);
      } catch {
        // A handled failure returns {ok:false}; this catch covers the await
        // itself rejecting — the path that used to brick the whole form.
        setStatus({
          kind: "error",
          message: "Couldn't start Google sign-in. Check your connection and try again.",
          source: "google",
        });
      }
    });
  }

  return (
    <>
      {/* Google OAuth — most-used path. Big and obvious. */}
      {identityPlatformEnabled && identity.identityPlatform?.googleClientId ? (
        <IdentityPlatformGoogleButton
          clientId={identity.identityPlatform.googleClientId}
          disabled={busy}
          onCredential={onIdentityGoogleCredential}
          onUnavailable={onIdentityGoogleUnavailable}
        />
      ) : (
        <button
          type="button"
          onClick={onGoogleClick}
          disabled={busy || identityPlatformEnabled}
          className="play-btn play-btn-ghost play-auth__google"
          style={{
            width: "100%",
            marginBottom: "var(--space-4)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
          }}
        >
          {/* Google G icon — inline SVG, no external dependency */}
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path
              d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.49h4.85a4.15 4.15 0 0 1-1.8 2.71v2.26h2.92c1.71-1.58 2.7-3.9 2.7-6.62z"
              fill="#4285F4"
            />
            <path
              d="M9 18c2.43 0 4.47-.81 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"
              fill="#34A853"
            />
            <path
              d="M3.97 10.71A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.04l3.01-2.33z"
              fill="#FBBC05"
            />
            <path
              d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 9 0 9 9 0 0 0 .96 4.96l3.01 2.33C4.68 5.18 6.66 3.58 9 3.58z"
              fill="#EA4335"
            />
          </svg>
          {identityPlatformEnabled
            ? "Google sign-in unavailable"
            : redirecting
              ? "Redirecting to Google…"
              : "Continue with Google"}
        </button>
      )}

      <div className="play-auth__divider"><span>or sign in with email</span></div>

      <form onSubmit={onPasswordSubmit} noValidate>
        <label htmlFor="auth-email" className="play-auth__label">
          Email
        </label>
        <input
          id="auth-email"
          type="email"
          name="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={credentialsError ? true : undefined}
          aria-describedby={credentialsError ? "auth-error" : undefined}
          className="play-input"
        />

        <div className="play-auth__row" style={{ marginTop: "var(--space-3)" }}>
          <label htmlFor="auth-password" className="play-auth__label">
            Password
          </label>
          <Link
            href={recoveryHref("/auth/forgot", next, "https://accqui.com")}
            onClick={() => stashAuthEmail(email)}
            className="play-auth__textlink play-auth__textlink--inline"
          >
            Forgot?
          </Link>
        </div>
        <input
          id="auth-password"
          type="password"
          name="password"
          required
          autoComplete="current-password"
          placeholder="Your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={credentialsError ? true : undefined}
          aria-describedby={credentialsError ? "auth-error" : undefined}
          className="play-input"
        />

        {status.kind === "error" && (
          <p role="alert" id="auth-error" className="play-auth__error">
            {status.message}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="play-btn play-btn-primary play-auth__submit"
        >
          {submitting ? (accountDeletion ? "Deleting…" : "Signing in…") : (accountDeletion ? "Confirm and delete account" : "Sign in")}
        </button>
      </form>
    </>
  );
}
