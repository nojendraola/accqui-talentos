"use client";

// Reset-password confirmation form — shown at /auth/reset AFTER the user
// clicks the link in their recovery email. By the time they land here:
//   - Supabase's verify endpoint has set a "recovery" session
//   - OR HashSessionHandler has parsed an implicit-flow hash + setSession'd
// Either way, they have an active session that allows updatePassword.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updatePasswordAction } from "@/app/auth/actions";

type Status =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "error"; message: string };

export function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status.kind === "sending") return;

    if (password !== confirm) {
      setStatus({ kind: "error", message: "Those passwords don't match." });
      return;
    }
    if (password.length < 8) {
      setStatus({ kind: "error", message: "Pick at least 8 characters." });
      return;
    }

    setStatus({ kind: "sending" });
    startTransition(async () => {
      const r = await updatePasswordAction(password);
      if (!r.ok) {
        setStatus({ kind: "error", message: r.message });
        return;
      }
      router.refresh();
      router.push(r.redirectTo ?? "/portal");
    });
  }

  const sending = status.kind === "sending";
  const hasError = status.kind === "error";

  return (
    <form onSubmit={onSubmit} noValidate>
      <label htmlFor="rp-password" className="play-auth__label">
        New password <span className="play-auth__optional">(8+ characters)</span>
      </label>
      <input
        id="rp-password"
        type="password"
        name="password"
        required
        minLength={8}
        autoFocus
        autoComplete="new-password"
        placeholder="Pick something only you know"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-invalid={hasError ? true : undefined}
        aria-describedby={hasError ? "auth-error" : undefined}
        className="play-input"
      />

      <div style={{ marginTop: "16px" }}>
        <label htmlFor="rp-confirm" className="play-auth__label">
          Confirm password
        </label>
        <input
          id="rp-confirm"
          type="password"
          name="confirm"
          required
          minLength={8}
          autoComplete="new-password"
          placeholder="Type it again"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          aria-invalid={hasError ? true : undefined}
          aria-describedby={hasError ? "auth-error" : undefined}
          className="play-input"
        />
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
        {sending ? "Updating…" : "Set new password"}
      </button>
    </form>
  );
}
