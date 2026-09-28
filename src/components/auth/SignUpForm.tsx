"use client";

// Create-account form. Email + password + optional name.
// On submit:
//   - calls signUpAction (server action)
//   - Supabase mails a confirmation link (via Resend SMTP) — user must click
//   - we show a "check your inbox" success state

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signUpAction } from "@/app/auth/actions";
import { DEFAULT_NEXT } from "@/lib/auth/default-destination";
import { useAuthEmailPrefill } from "@/lib/auth/email-handoff";
import { Eye, EyeOff } from "lucide-react";

type Status =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "needs_confirm"; email: string }
  | { kind: "error"; message: string };

export function SignUpForm({
  registrationEnabled = true,
  nextPath,
}: {
  registrationEnabled?: boolean;
  nextPath?: string;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const next = nextPath ?? params.get("next") ?? DEFAULT_NEXT;

  // Pre-filled from an invite through this tab's session storage, never the
  // URL: see email-handoff.ts.
  const prefill = useAuthEmailPrefill();
  const [typedEmail, setEmail] = useState<string | null>(null);
  const email = typedEmail ?? prefill;
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();
  const hasError = status.kind === "error";

  if (!registrationEnabled) {
    return (
      <div role="status" className="play-auth__success">
        <div className="play-auth__success-title">Account creation is temporarily unavailable.</div>
        <p className="play-auth__success-body">
          Existing members can still sign in. Please try creating an account later.
        </p>
      </div>
    );
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status.kind === "sending") return;
    setStatus({ kind: "sending" });

    startTransition(async () => {
      const r = await signUpAction(
        email.trim(),
        password,
        fullName.trim() || undefined,
        next,
      );

      if (!r.ok) {
        setStatus({ kind: "error", message: r.message });
        return;
      }

      // If we got a redirectTo, the user is signed in (autoconfirm) — push them.
      if (r.redirectTo) {
        router.refresh();
        router.push(r.redirectTo);
        return;
      }

      // Otherwise email confirmation is required.
      setStatus({ kind: "needs_confirm", email: email.trim() });
    });
  }

  if (status.kind === "needs_confirm") {
    return (
      <div role="status" aria-live="polite" className="play-auth__success">
        <div className="play-auth__success-title">Almost there.</div>
        <p className="play-auth__success-body">
          We&apos;ve sent a confirmation link to{" "}
          <strong>{status.email}</strong>. Open it to verify your email and
          finish signing in. The link is good for one use.
        </p>
        <p className="play-auth__success-body" style={{ fontSize: "var(--fs-body-sm)", color: "var(--muted)" }}>
          Didn&apos;t get it? Check your spam folder.
        </p>
        <button
          type="button"
          onClick={() => setStatus({ kind: "idle" })}
          className="play-auth__textlink"
        >
          Use a different email
        </button>
      </div>
    );
  }

  const sending = status.kind === "sending";

  return (
    <form onSubmit={onSubmit}>
      <label htmlFor="su-name" className="play-auth__label">
        Your name
      </label>
      <input
        id="su-name"
        type="text"
        name="full_name"
        autoComplete="name"
        required
        minLength={2}
        placeholder="What should we call you?"
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        aria-invalid={hasError ? true : undefined}
        aria-describedby={hasError ? "auth-error" : undefined}
        className="play-input"
      />

      <div style={{ marginTop: "var(--space-3)" }}>
        <label htmlFor="su-email" className="play-auth__label">
          Email
        </label>
        <input
          id="su-email"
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
      </div>

      <div style={{ marginTop: "var(--space-3)" }}>
        <label htmlFor="su-password" className="play-auth__label">
          Password <span className="play-auth__optional">(8+ characters)</span>
        </label>
        <div className="play-auth__password-field">
          <input
            id="su-password"
            type={showPassword ? "text" : "password"}
            name="password"
            required
            minLength={8}
            maxLength={200}
            autoComplete="new-password"
            placeholder="Pick something only you know"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={hasError ? true : undefined}
            aria-describedby={hasError ? "auth-error" : undefined}
            className="play-input"
          />
          <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>
            {showPassword ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
          </button>
        </div>
      </div>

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
        {sending ? "Creating account…" : "Create account"}
      </button>
      {/* The single legal notice lives in AuthShell's legalNote (signup/page.tsx)
          — Terms + Privacy. The duplicate inline notice was removed. */}
    </form>
  );
}
