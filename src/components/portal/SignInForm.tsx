"use client";

// Magic-link sign-in for the applicant portal.
//
// Calls the server action `sendPortalMagicLink` which:
//   1. mints the magic-link URL via the service-role admin API
//   2. emails it via our verified Resend setup (from hello@accqui.com)
//
// This routes AROUND Supabase's default SMTP, which is rate-limited and
// often spam-flagged. The candidate experience is the same — they enter
// their email, see a "check your inbox" confirmation, click the link in
// the email, and land back on /portal signed in.

import { useState } from "react";
import { sendPortalMagicLink } from "@/app/portal/signin-actions";

type Status = "idle" | "sending" | "sent" | "error";

export function SignInForm() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Remember the address we sent to, so the success copy reads back the
  // email the applicant actually submitted (not whatever they type next).
  const [sentTo, setSentTo] = useState("");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "sending") return;

    const cleanEmail = email.trim();
    if (!cleanEmail) return;

    setStatus("sending");
    setErrorMessage(null);

    const result = await sendPortalMagicLink(cleanEmail, "/portal");

    if (!result.ok) {
      setStatus("error");
      setErrorMessage(
        result.message ||
          "We couldn't send the link just then. Give it another moment and try again.",
      );
      return;
    }

    setSentTo(cleanEmail);
    setStatus("sent");
  }

  if (status === "sent") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="play-portal__signin-status play-portal__signin-status--ok"
      >
        <div style={{ fontSize: "clamp(18px, 3vw, 22px)", fontWeight: 800, marginBottom: "8px", color: "var(--ink)" }}>
          Check your inbox.
        </div>
        <p style={{ fontSize: "14px", lineHeight: 1.55, color: "var(--muted)", margin: 0 }}>
          We&apos;ve sent a link to <strong>{sentTo}</strong>. Open it on this
          device and you&apos;ll come straight back to your application. The
          link is good for one use — if it expires, just ask for another.
        </p>
        <button
          type="button"
          onClick={() => {
            setStatus("idle");
            setEmail(sentTo);
          }}
          style={{ marginTop: "16px", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.18em", textDecoration: "underline", textUnderlineOffset: "4px", color: "var(--blue)", background: "none", border: "none", cursor: "pointer", padding: 0 }}
        >
          Use a different email
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <label
        htmlFor="portal-email"
        className="play-portal__card-label"
        style={{ display: "block", marginBottom: "10px" }}
      >
        Your email
      </label>
      <input
        id="portal-email"
        type="email"
        name="email"
        required
        autoComplete="email"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        aria-invalid={status === "error"}
        aria-describedby={status === "error" ? "portal-email-error" : undefined}
        className="play-input"
        style={{ marginBottom: "12px" }}
      />
      <button
        type="submit"
        disabled={status === "sending"}
        className="play-btn play-btn-primary"
        style={{ width: "100%", justifyContent: "center", opacity: status === "sending" ? 0.7 : 1, cursor: status === "sending" ? "not-allowed" : "pointer" }}
      >
        {status === "sending" ? "Sending…" : "Send me a magic link"}
      </button>

      {status === "error" && errorMessage && (
        <p
          id="portal-email-error"
          role="alert"
          className="play-portal__signin-status play-portal__signin-status--error"
        >
          {errorMessage}
        </p>
      )}

      <p className="play-portal__signin-status">
        No password, ever. We&apos;ll email you a link that signs you in.
      </p>
    </form>
  );
}
