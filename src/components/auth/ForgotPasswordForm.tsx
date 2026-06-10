"use client";

// Forgot-password request form. One field: email. On submit, server action
// mints a recovery link + emails it via Resend. Success message is
// enumeration-safe ("if registered, we sent it") so we don't leak which
// addresses have accounts.

import { useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { requestPasswordResetAction } from "@/app/auth/actions";

type Status =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; email: string; message: string }
  | { kind: "error"; message: string };

export function ForgotPasswordForm() {
  const params = useSearchParams();
  const initialEmail = params.get("email") || "";

  const [email, setEmail] = useState(initialEmail);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status.kind === "sending") return;
    setStatus({ kind: "sending" });

    startTransition(async () => {
      const cleanEmail = email.trim();
      const r = await requestPasswordResetAction(cleanEmail);
      if (!r.ok) {
        setStatus({ kind: "error", message: r.message });
        return;
      }
      setStatus({ kind: "sent", email: cleanEmail, message: r.message });
    });
  }

  if (status.kind === "sent") {
    return (
      <div role="status" aria-live="polite" className="play-auth__success">
        <div className="play-auth__success-title">Check your inbox.</div>
        <p className="play-auth__success-body">{status.message}</p>
        <p className="play-auth__success-body" style={{ fontSize: "13px", color: "var(--muted)" }}>
          We sent it to <strong>{status.email}</strong>. The link is good for an hour.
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
