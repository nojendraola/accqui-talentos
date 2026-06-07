"use client";

// Opt-in form for the BETA TESTER programme.
// Email (required) + name (optional). Posts to the joinBeta server action,
// which validates and writes via the service-role client. Play design system:
// rounded cards, play-field + play-input, play-btn-primary submit.
import { useState } from "react";
import { joinBeta } from "@/app/beta/actions";

type Status = "idle" | "submitting" | "joined" | "error";

export function JoinForm() {
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "submitting") return;

    const cleanEmail = email.trim();
    if (!cleanEmail) return;

    setStatus("submitting");
    setErrorMessage(null);

    const result = await joinBeta(cleanEmail, fullName.trim() || null);

    if (!result.ok) {
      setStatus("error");
      setErrorMessage(result.error);
      return;
    }

    setStatus("joined");
  }

  // ── Success ────────────────────────────────────────────────────────────
  if (status === "joined") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="play-card"
        style={{ background: "var(--ink)", borderColor: "var(--ink)", color: "var(--paper)" }}
      >
        <div className="play-badge play-badge--lime" style={{ marginBottom: "16px" }}>
          You&apos;re on the beta list — Bronze tester
        </div>
        <p
          style={{
            fontSize: "clamp(20px, 3vw, 26px)",
            fontWeight: 800,
            letterSpacing: "-0.02em",
            lineHeight: 1.15,
            marginBottom: "12px",
            color: "var(--paper)",
          }}
        >
          Welcome to the inside track.
        </p>
        <p style={{ fontSize: "14px", lineHeight: "1.6", color: "rgba(247, 246, 243, 0.78)" }}>
          We&apos;ll write to you the moment the first beta build is ready to put
          through its paces. Test honestly, tell us what breaks, and you&apos;ll
          climb the ranks. Thank you for helping us get this right.
        </p>
      </div>
    );
  }

  // ── Form ───────────────────────────────────────────────────────────────
  return (
    <form onSubmit={onSubmit} noValidate style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <label className="play-field">
        <span className="play-field__label">
          Your name{" "}
          <span style={{ fontWeight: 500, textTransform: "none", letterSpacing: "normal" }}>
            (optional)
          </span>
        </span>
        <input
          id="beta-name"
          type="text"
          name="full_name"
          autoComplete="name"
          placeholder="What shall we call you?"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="play-input"
        />
      </label>

      <div className="play-field">
        <label htmlFor="beta-email" className="play-field__label">
          Your email
        </label>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <input
            id="beta-email"
            type="email"
            name="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={status === "error"}
            aria-describedby={status === "error" ? "beta-email-error" : undefined}
            className={`play-input${status === "error" ? " play-input--error" : ""}`}
          />
          <button
            type="submit"
            disabled={status === "submitting"}
            className="play-btn play-btn-primary"
            style={{ alignSelf: "flex-start", minHeight: "44px", opacity: status === "submitting" ? 0.7 : 1 }}
          >
            {status === "submitting" ? "Joining…" : "Join the beta"}
          </button>
        </div>

        {status === "error" && errorMessage && (
          <p
            id="beta-email-error"
            role="alert"
            className="play-field__error"
          >
            {errorMessage}
          </p>
        )}
      </div>

      <p className="play-field__helper">
        No spam, no commitment. We&apos;ll only write when there&apos;s something
        real to test.
      </p>
    </form>
  );
}
