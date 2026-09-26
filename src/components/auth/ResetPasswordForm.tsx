"use client";

// Reset-password confirmation form — shown after the recovery email link.
// Supabase mode updates the recovery session established by its callback.
// Identity Platform mode verifies and consumes its tenant-bound OOB code.
// Dual mode is intentionally unavailable: one code cannot safely update two
// password authorities without splitting otherwise matching identities.

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { completePasswordResetAction, updatePasswordAction } from "@/app/auth/actions";
import type { BrowserIdentityBootstrap } from "@/lib/auth/browser-identity-types";
import { passwordResetAuthority } from "@/lib/auth/end-user-auth-flow";
import {
  clearIdentityPlatformBrowserSession,
  confirmIdentityPlatformPasswordReset,
  verifyIdentityPlatformPasswordResetCode,
} from "@/lib/auth/identity-platform-browser";
import { DEFAULT_NEXT } from "@/lib/auth/default-destination";

type Status =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "sending" }
  | { kind: "error"; message: string }
  | { kind: "invalid" }
  | { kind: "unavailable" }
  | { kind: "complete" };

export function ResetPasswordForm({
  identity = { mode: "supabase", identityPlatform: null },
  actionMode,
  oobCode,
}: {
  identity?: BrowserIdentityBootstrap;
  actionMode?: string;
  oobCode?: string;
}) {
  const router = useRouter();
  const authority = passwordResetAuthority(identity.mode);
  // accqui.com: the link carries the one-time code in the fragment (never sent
  // to the server or logged); the server action consumes it.
  const serverReset = authority === "identity-platform" && Boolean(identity.identityPlatform?.serverSignIn);
  const hasIdentityPlatformResetInput = Boolean(
    identity.identityPlatform && actionMode === "resetPassword" && oobCode,
  );
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<Status>(() =>
    serverReset
      ? { kind: "idle" }
      : authority === "identity-platform"
      ? hasIdentityPlatformResetInput
        ? { kind: "checking" }
        : { kind: "invalid" }
      : authority === "blocked"
        ? { kind: "unavailable" }
        : { kind: "idle" },
  );
  const [, startTransition] = useTransition();

  useEffect(() => {
    if (authority !== "identity-platform" || serverReset) return;
    const config = identity.identityPlatform;
    if (!config || actionMode !== "resetPassword" || !oobCode) return;

    let active = true;
    void verifyIdentityPlatformPasswordResetCode(config, oobCode)
      .then(() => {
        if (active) setStatus({ kind: "idle" });
      })
      .catch(() => {
        if (active) setStatus({ kind: "invalid" });
      });
    return () => {
      active = false;
    };
  }, [actionMode, authority, identity.identityPlatform, oobCode, serverReset]);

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
    if (password.length > 200) {
      setStatus({ kind: "error", message: "Pick no more than 200 characters." });
      return;
    }

    setStatus({ kind: "sending" });
    startTransition(async () => {
      if (serverReset) {
        const code = new URLSearchParams(window.location.hash.slice(1)).get("oobCode") ?? "";
        if (!code) {
          setStatus({ kind: "invalid" });
          return;
        }
        try {
          const r = await completePasswordResetAction(code, password);
          if (!r.ok) {
            setStatus({ kind: "error", message: r.message });
            return;
          }
          window.history.replaceState(null, "", window.location.pathname);
          setPassword("");
          setConfirm("");
          setStatus({ kind: "complete" });
        } catch {
          setStatus({ kind: "error", message: "Something went wrong. Please try again." });
        }
        return;
      }

      if (authority === "identity-platform") {
        const config = identity.identityPlatform;
        if (!config || !oobCode) {
          setStatus({ kind: "invalid" });
          return;
        }
        try {
          await confirmIdentityPlatformPasswordReset(config, oobCode, password);
          try {
            await clearIdentityPlatformBrowserSession();
          } catch {
            // Reset links are normally opened signed out. If a stale session
            // cannot be cleared, do not expose endpoint detail; the password
            // change still succeeded and protected pages re-verify revocation.
          }
          setPassword("");
          setConfirm("");
          setStatus({ kind: "complete" });
        } catch {
          setStatus({ kind: "invalid" });
        }
        return;
      }

      if (authority === "blocked") {
        setStatus({ kind: "unavailable" });
        return;
      }

      try {
        const r = await updatePasswordAction(password);
        if (!r.ok) {
          setStatus({ kind: "error", message: r.message });
          return;
        }
        router.refresh();
        router.push(r.redirectTo ?? DEFAULT_NEXT);
      } catch {
        setStatus({
          kind: "error",
          message: "Something went wrong. Please try again.",
        });
      }
    });
  }

  if (status.kind === "checking") {
    return <p role="status" className="play-auth__success-body">Checking your reset link…</p>;
  }

  if (status.kind === "invalid") {
    return (
      <div role="alert" className="play-auth__success">
        <div className="play-auth__success-title">This reset link can&apos;t be used.</div>
        <p className="play-auth__success-body">It may have expired or already been used.</p>
        <Link href="/auth/forgot" className="play-auth__textlink">
          Request a new link
        </Link>
      </div>
    );
  }

  if (status.kind === "unavailable") {
    return (
      <div role="alert" className="play-auth__success">
        <div className="play-auth__success-title">Password reset is temporarily unavailable.</div>
        <p className="play-auth__success-body">Please try again shortly.</p>
        <Link href="/auth/signin" className="play-auth__textlink">
          Back to sign-in
        </Link>
      </div>
    );
  }

  if (status.kind === "complete") {
    return (
      <div role="status" aria-live="polite" className="play-auth__success">
        <div className="play-auth__success-title">Password updated.</div>
        <p className="play-auth__success-body">Sign in with your new password.</p>
        <Link href="/auth/signin?reset=success" className="play-btn play-btn-primary play-auth__submit">
          Continue to sign-in
        </Link>
      </div>
    );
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
        maxLength={200}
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
          maxLength={200}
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
