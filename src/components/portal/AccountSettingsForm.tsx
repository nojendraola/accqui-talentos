"use client";

// Client form for /portal/settings.
// Lets the signed-in user update their display name and password.
//
// Both fields submit via independent server actions so a failure in one
// doesn't lose progress in the other. Each section shows its own status.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  updateOwnProfileNameAction,
  updatePasswordAction,
} from "@/app/auth/actions";

type SectionStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "ok"; message: string }
  | { kind: "error"; message: string };

interface Props {
  initialName: string;
}

export function AccountSettingsForm({ initialName }: Props) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [nameStatus, setNameStatus] = useState<SectionStatus>({ kind: "idle" });
  const [passwordStatus, setPasswordStatus] = useState<SectionStatus>({
    kind: "idle",
  });
  const [, startTransition] = useTransition();

  function onSubmitName(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (nameStatus.kind === "saving") return;
    setNameStatus({ kind: "saving" });
    startTransition(async () => {
      const r = await updateOwnProfileNameAction(name);
      if (!r.ok) {
        setNameStatus({ kind: "error", message: r.message });
        return;
      }
      setNameStatus({ kind: "ok", message: r.message });
      router.refresh();
    });
  }

  function onSubmitPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (passwordStatus.kind === "saving") return;
    if (password !== confirmPassword) {
      setPasswordStatus({
        kind: "error",
        message: "Those passwords don’t match.",
      });
      return;
    }
    setPasswordStatus({ kind: "saving" });
    startTransition(async () => {
      const r = await updatePasswordAction(password);
      if (!r.ok) {
        setPasswordStatus({ kind: "error", message: r.message });
        return;
      }
      setPasswordStatus({ kind: "ok", message: "Password updated." });
      setPassword("");
      setConfirmPassword("");
    });
  }

  return (
    <div style={{ display: "grid", gap: 28 }}>
      {/* ── Name section ──────────────────────────────────────────────── */}
      <form
        onSubmit={onSubmitName}
        noValidate
        className="play-card"
        style={{ padding: 24 }}
      >
        <h2 className="play-eyebrow">Display name</h2>
        <p
          style={{
            fontSize: 14,
            color: "var(--muted)",
            marginTop: 6,
            marginBottom: 16,
          }}
        >
          The name we use in greetings and emails.
        </p>
        <label htmlFor="settings-name" className="play-auth__label">
          Full name
        </label>
        <input
          id="settings-name"
          type="text"
          name="name"
          required
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={nameStatus.kind === "error"}
          className="play-input"
        />
        <button
          type="submit"
          disabled={nameStatus.kind === "saving"}
          className="play-btn play-btn-primary"
          style={{ marginTop: 16 }}
        >
          {nameStatus.kind === "saving" ? "Saving…" : "Save name"}
        </button>
        {nameStatus.kind === "error" && (
          <p role="alert" className="play-auth__error" style={{ marginTop: 12 }}>
            {nameStatus.message}
          </p>
        )}
        {nameStatus.kind === "ok" && (
          <p
            role="status"
            aria-live="polite"
            style={{
              marginTop: 12,
              padding: "10px 14px",
              background: "var(--success-bg)",
              border: "1px solid var(--success-line)",
              borderRadius: "var(--r-input)",
              color: "var(--success)",
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            ✓ {nameStatus.message}
          </p>
        )}
      </form>

      {/* ── Password section ──────────────────────────────────────────── */}
      <form
        onSubmit={onSubmitPassword}
        noValidate
        className="play-card"
        style={{ padding: 24 }}
      >
        <h2 className="play-eyebrow">Change password</h2>
        <p
          style={{
            fontSize: 14,
            color: "var(--muted)",
            marginTop: 6,
            marginBottom: 16,
          }}
        >
          8+ characters. You stay signed in after the change.
        </p>
        <label htmlFor="settings-password" className="play-auth__label">
          New password
        </label>
        <input
          id="settings-password"
          type="password"
          name="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={passwordStatus.kind === "error"}
          className="play-input"
        />
        <label
          htmlFor="settings-confirm"
          className="play-auth__label"
          style={{ marginTop: 12 }}
        >
          Confirm new password
        </label>
        <input
          id="settings-confirm"
          type="password"
          name="confirm"
          required
          minLength={8}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          aria-invalid={passwordStatus.kind === "error"}
          className="play-input"
        />
        <button
          type="submit"
          disabled={passwordStatus.kind === "saving"}
          className="play-btn play-btn-primary"
          style={{ marginTop: 16 }}
        >
          {passwordStatus.kind === "saving" ? "Updating…" : "Update password"}
        </button>
        {passwordStatus.kind === "error" && (
          <p role="alert" className="play-auth__error" style={{ marginTop: 12 }}>
            {passwordStatus.message}
          </p>
        )}
        {passwordStatus.kind === "ok" && (
          <p
            role="status"
            aria-live="polite"
            style={{
              marginTop: 12,
              padding: "10px 14px",
              background: "var(--success-bg)",
              border: "1px solid var(--success-line)",
              borderRadius: "var(--r-input)",
              color: "var(--success)",
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            ✓ {passwordStatus.message}
          </p>
        )}
      </form>
    </div>
  );
}
