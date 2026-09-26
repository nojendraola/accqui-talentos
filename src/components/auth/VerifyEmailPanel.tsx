"use client";

// Confirms a new account's email from the link in the confirmation email. The
// one-time code is in the URL fragment, so it never reached the server or a
// request log. Confirmation waits for a click: link scanners that open emails
// must not be able to spend the code.

import { useState, useTransition } from "react";
import Link from "next/link";
import { confirmEmailAction } from "@/app/auth/actions";

type Status = { kind: "idle" } | { kind: "sending" } | { kind: "done"; message: string } | { kind: "error"; message: string };

export function VerifyEmailPanel() {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();

  function confirm() {
    const code = new URLSearchParams(window.location.hash.slice(1)).get("oobCode") ?? "";
    if (!code) {
      setStatus({ kind: "error", message: "This link is incomplete. Sign in and we'll send you a new one." });
      return;
    }
    setStatus({ kind: "sending" });
    startTransition(async () => {
      try {
        const r = await confirmEmailAction(code);
        if (r.ok) window.history.replaceState(null, "", window.location.pathname);
        setStatus(r.ok ? { kind: "done", message: r.message } : { kind: "error", message: r.message });
      } catch {
        setStatus({ kind: "error", message: "Something went wrong. Please try again." });
      }
    });
  }

  if (status.kind === "done") {
    return (
      <div role="status" aria-live="polite" className="play-auth__success">
        <div className="play-auth__success-title">Email confirmed.</div>
        <p className="play-auth__success-body">{status.message}</p>
        <Link href="/auth/signin" className="play-btn play-btn-primary play-auth__submit">Sign in</Link>
      </div>
    );
  }

  return (
    <div>
      {status.kind === "error" ? <p role="alert" className="play-auth__error">{status.message}</p> : null}
      <button type="button" onClick={confirm} disabled={status.kind === "sending"} className="play-btn play-btn-primary play-auth__submit">
        {status.kind === "sending" ? "Confirming…" : "Confirm my email"}
      </button>
    </div>
  );
}
