"use client";

// Forgot-password request form. Supabase remains the default authority and
// uses its server action + Resend path. Explicit Identity Platform mode uses
// the tenant-bound public Web API. Success copy is enumeration-safe in both.

import { useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { requestPasswordResetAction } from "@/app/auth/actions";
import { useAuthEmailPrefill } from "@/lib/auth/email-handoff";
import type { BrowserIdentityBootstrap } from "@/lib/auth/browser-identity-types";
import { passwordResetAuthority } from "@/lib/auth/end-user-auth-flow";
import { requestIdentityPlatformPasswordReset } from "@/lib/auth/identity-platform-browser";

type Status =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; email: string; message: string }
  | { kind: "error"; message: string };

export function ForgotPasswordForm({
  identity = { mode: "supabase", identityPlatform: null },
}: {
  identity?: BrowserIdentityBootstrap;
}) {
  const params = useSearchParams();
  const initialError = params.get("error");

  // Pre-filled from the sign-in page's "Forgot?" link through this tab's
  // session storage, never the URL: see email-handoff.ts.
  const prefill = useAuthEmailPrefill();
  const [typedEmail, setEmail] = useState<string | null>(null);
  const email = typedEmail ?? prefill;
  const [status, setStatus] = useState<Status>(() => {
    if (initialError === "invalid-reset-link") {
      return {
        kind: "error",
        message: "That reset link is invalid or expired. Request a new one.",
      };
    }
    if (initialError === "reset-unavailable") {
      return {
        kind: "error",
        message: "Password reset is temporarily unavailable. Please try again shortly.",
      };
    }
    return { kind: "idle" };
  });
  const [, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status.kind === "sending") return;
    setStatus({ kind: "sending" });

    startTransition(async () => {
      const cleanEmail = email.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail) || cleanEmail.length > 254) {
        setStatus({ kind: "error", message: "Please enter a valid email address." });
        return;
      }

      const authority = passwordResetAuthority(identity.mode);
      if (authority === "blocked") {
        setStatus({
          kind: "error",
          message: "Password reset is temporarily unavailable. Please try again shortly.",
        });
        return;
      }

      if (authority === "identity-platform" && identity.identityPlatform?.serverSignIn) {
        try {
          const r = await requestPasswordResetAction(cleanEmail);
          setStatus(r.ok ? { kind: "sent", email: cleanEmail, message: r.message } : { kind: "error", message: r.message });
        } catch {
          setStatus({ kind: "error", message: "Something went wrong. Please try again." });
        }
        return;
      }

      if (authority === "identity-platform") {
        if (!identity.identityPlatform) {
          setStatus({
            kind: "error",
            message: "Password reset is temporarily unavailable. Please try again shortly.",
          });
          return;
        }
        try {
          await requestIdentityPlatformPasswordReset(
            identity.identityPlatform,
            cleanEmail,
          );
        } catch {
          // Identity Platform may distinguish unknown accounts in its raw
          // response. The user-facing result must not become an email oracle,
          // so every completed attempt gets the same generic confirmation.
        }
        setStatus({
          kind: "sent",
          email: cleanEmail,
          message: "If that email is registered, a password-reset link is on its way.",
        });
        return;
      }

      try {
        const r = await requestPasswordResetAction(cleanEmail);
        if (!r.ok) {
          setStatus({ kind: "error", message: r.message });
          return;
        }
        setStatus({ kind: "sent", email: cleanEmail, message: r.message });
      } catch {
        setStatus({
          kind: "error",
          message: "Something went wrong. Please try again.",
        });
      }
    });
  }

  if (status.kind === "sent") {
    return (
      <div role="status" aria-live="polite" className="play-auth__success">
        <div className="play-auth__success-title">Check your inbox.</div>
        <p className="play-auth__success-body">{status.message}</p>
        <p className="play-auth__success-body" style={{ fontSize: "13px", color: "var(--muted)" }}>
          If an account exists, we sent it to <strong>{status.email}</strong>.
        </p>
      </div>
    );
  }

  const sending = status.kind === "sending";
  const hasError = status.kind === "error";

  return (
    <form onSubmit={onSubmit} noValidate>
      <label htmlFor="fp-email" className="play-auth__label">
        Email
      </label>
      <input
        id="fp-email"
        type="email"
        name="email"
        required
        autoComplete="email"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        aria-invalid={hasError ? true : undefined}
        aria-describedby={hasError ? "auth-error" : undefined}
        className="play-input"
      />

      {status.kind === "error" && (
        <p role="alert" id="auth-error" className="play-auth__error">
          {status.message}
        </p>
      )}

      <button
        type="submit"
        disabled={sending}
        className="play-btn play-btn-primary play-auth__submit"
      >
        {sending ? "Sending link…" : "Send me a reset link"}
      </button>
    </form>
  );
}
