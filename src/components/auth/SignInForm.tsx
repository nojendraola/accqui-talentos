"use client";

// Combined sign-in form: password OR magic link.
// Defaults to magic-link (frictionless, what most applicants use). Click
// "Use a password instead" to reveal the password field. Both paths call
// server actions — passwords never leave the server boundary.

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  sendMagicLinkAction,
  signInWithPasswordAction,
} from "@/app/auth/actions";

type Mode = "magic" | "password";
type Status =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "magic_sent"; email: string }
  | { kind: "error"; message: string };

export function SignInForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || "/portal";

  const [mode, setMode] = useState<Mode>("magic");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();
  // Hoisted above the magic_sent branch so the Resend button can disable
  // itself while a resend is in flight.
  const sending = status.kind === "sending";

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status.kind === "sending") return;

    setStatus({ kind: "sending" });

    startTransition(async () => {
      const cleanEmail = email.trim();
      if (mode === "magic") {
        const r = await sendMagicLinkAction(cleanEmail, next);
        if (!r.ok) {
          setStatus({ kind: "error", message: r.message });
          return;
        }
        setStatus({ kind: "magic_sent", email: cleanEmail });
      } else {
        const r = await signInWithPasswordAction(cleanEmail, password, next);
        if (!r.ok) {
          setStatus({ kind: "error", message: r.message });
          return;
        }
        // router.refresh() so server components re-render with the session,
        // then router.push to the next page.
        router.refresh();
        router.push(r.redirectTo ?? "/portal");
      }
    });
  }

  if (status.kind === "magic_sent") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="play-auth__success"
      >
        <div className="play-auth__success-title">Check your inbox.</div>
        <p className="play-auth__success-body">
          We&apos;ve sent a sign-in link to <strong>{status.email}</strong>. Open
          it on this device and you&apos;ll come straight back signed in.
        </p>
        <p className="play-auth__success-body" style={{ fontSize: "var(--fs-body-sm)", color: "var(--muted)" }}>
          The link is good for one use and expires in an hour.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-3)", alignItems: "center", marginTop: "var(--space-1)" }}>
          {/* Resend: re-trigger the magic-link action with the same email.
              Goes back to "sending" while in flight, then back to "magic_sent"
              once Resend has fired the new email. */}
          <button
            type="button"
            disabled={sending}
            onClick={() => {
              setStatus({ kind: "sending" });
              startTransition(async () => {
                const r = await sendMagicLinkAction(status.email, next);
                if (!r.ok) {
                  setStatus({ kind: "error", message: r.message });
                  return;
                }
                setStatus({ kind: "magic_sent", email: status.email });
              });
            }}
            className="play-auth__textlink"
          >
            {sending ? "Resending…" : "Resend the link"}
          </button>
          <button
            type="button"
            onClick={() => setStatus({ kind: "idle" })}
            className="play-auth__textlink"
            style={{ color: "var(--muted)" }}
          >
            Use a different email
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <label htmlFor="auth-email" className="play-auth__label">
        Email
      </label>
      <input
        id="auth-email"
        type="email"
        name="email"
        required
        autoFocus
        autoComplete="email"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        aria-invalid={status.kind === "error"}
        className="play-input"
      />

      {mode === "password" && (
        <>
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
            aria-invalid={status.kind === "error"}
            className="play-input"
          />
        </>
      )}

      <button
        type="submit"
        disabled={sending}
        className="play-btn play-btn-primary play-auth__submit"
      >
        {sending
          ? mode === "magic" ? "Sending link…" : "Signing in…"
          : mode === "magic" ? "Send me a magic link" : "Sign in"}
      </button>

      {status.kind === "error" && (
        <p role="alert" className="play-auth__error">
          {status.message}
        </p>
      )}

      <div className="play-auth__divider"><span>or</span></div>

      <button
        type="button"
        onClick={() => {
          setMode(mode === "magic" ? "password" : "magic");
          setStatus({ kind: "idle" });
        }}
        className="play-auth__textlink"
      >
        {mode === "magic" ? "Use a password instead" : "Use a magic link instead"}
        <span className="play-auth__textlink__arrow" aria-hidden="true">→</span>
      </button>
    </form>
  );
}
