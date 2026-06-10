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

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  signInWithPasswordAction,
  signInWithGoogleAction,
} from "@/app/auth/actions";

type Status =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "google_redirecting" }
  // `source` scopes aria-invalid: a Google OAuth failure must not mark
  // the email/password fields as invalid.
  | { kind: "error"; message: string; source: "credentials" | "google" };

export function SignInForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || "/portal";

  // Prefilled by accept-invite (and anything else that links here with
  // ?email=…) so the user doesn't retype it.
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  const submitting = status.kind === "submitting";
  const redirecting = status.kind === "google_redirecting";
  const busy = submitting || redirecting;
  const credentialsError = status.kind === "error" && status.source === "credentials";

  function onPasswordSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;

    setStatus({ kind: "submitting" });

    startTransition(async () => {
      const cleanEmail = email.trim();
      const r = await signInWithPasswordAction(cleanEmail, password, next);
      if (!r.ok) {
        setStatus({ kind: "error", message: r.message, source: "credentials" });
        return;
      }
      // router.refresh() so server components re-render with the session,
      // then router.push to the next page.
      router.refresh();
      router.push(r.redirectTo ?? "/portal");
    });
  }

  function onGoogleClick() {
    if (busy) return;
    setStatus({ kind: "google_redirecting" });
    // signInWithGoogleAction will redirect() server-side to Supabase's
    // OAuth start URL — the browser does a full navigation. This async
    // call doesn't return when successful (server-side redirect throws).
    startTransition(async () => {
      try {
        await signInWithGoogleAction(next);
      } catch (err) {
        // Real redirect() throws NEXT_REDIRECT which is fine.
        if (err instanceof Error && err.message.includes("NEXT_REDIRECT")) return;
        setStatus({
          kind: "error",
          message: "Couldn't start Google sign-in. Please try again.",
          source: "google",
        });
      }
    });
  }

  return (
    <>
      {/* Google OAuth — most-used path. Big and obvious. */}
      <button
        type="button"
        onClick={onGoogleClick}
        disabled={busy}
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
        {redirecting ? "Redirecting to Google…" : "Continue with Google"}
      </button>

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
            href={`/auth/forgot${email ? `?email=${encodeURIComponent(email)}` : ""}`}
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
          {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </>
  );
}
