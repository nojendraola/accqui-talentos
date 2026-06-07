"use client";

// Bug report form — Play design system (rounded cards, play-field + play-input
// + play-textarea + play-chip-group for severity).
// Collects title, severity, description and optional URL, then calls the
// submitBugReport server action. Shows success/error states inline.
import { useState } from "react";
import { submitBugReport } from "@/app/beta/bug-actions";

type Status = "idle" | "submitting" | "sent" | "error";

const SEVERITY_OPTIONS = [
  { value: "low", label: "Low — cosmetic or minor inconvenience" },
  { value: "medium", label: "Medium — something noticeably wrong" },
  { value: "high", label: "High — a feature is broken" },
  { value: "critical", label: "Critical — can't use the app at all" },
] as const;

export function BugReportForm() {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<string>("");
  const [email, setEmail] = useState("");
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "submitting") return;

    // Client-side guard before hitting the server.
    if (title.trim().length < 3) {
      setStatus("error");
      setErrorMessage("Please give the bug a title — at least 3 characters.");
      return;
    }
    if (!severity) {
      setStatus("error");
      setErrorMessage("Please choose a severity level.");
      return;
    }

    setStatus("submitting");
    setErrorMessage(null);

    const result = await submitBugReport({
      title: title.trim(),
      description: description.trim(),
      severity,
      email: email.trim(),
      url: url.trim(),
    });

    if (!result.ok) {
      setStatus("error");
      setErrorMessage(result.error);
      return;
    }

    setStatus("sent");
  }

  // ── Success state ─────────────────────────────────────────────────────
  if (status === "sent") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="play-card"
        style={{ background: "var(--ink)", borderColor: "var(--ink)", color: "var(--paper)" }}
      >
        <div className="play-badge play-badge--lime" style={{ marginBottom: "16px" }}>
          Report received — thank you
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
          We&apos;ll look into it.
        </p>
        <p style={{ fontSize: "14px", lineHeight: "1.6", color: "rgba(247, 246, 243, 0.78)" }}>
          Your bug report is with the team. We triage everything that comes in
          — if you left an email, we&apos;ll follow up once we&apos;ve had a look.
          Genuinely, thank you.
        </p>
      </div>
    );
  }

  // ── Form ──────────────────────────────────────────────────────────────
  const isSubmitting = status === "submitting";

  return (
    <form onSubmit={onSubmit} noValidate style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      {/* Title */}
      <div className="play-field">
        <label htmlFor="bug-title" className="play-field__label">
          What went wrong?
        </label>
        <input
          id="bug-title"
          type="text"
          name="title"
          required
          maxLength={200}
          placeholder="A short description of the problem"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          disabled={isSubmitting}
          className="play-input"
          aria-describedby="bug-title-hint"
          style={isSubmitting ? { opacity: 0.6 } : undefined}
        />
        <p id="bug-title-hint" className="play-field__helper">
          Keep it brief — one sentence is perfect.
        </p>
      </div>

      {/* Severity — chip group */}
      <div className="play-field">
        <span className="play-field__label" id="bug-severity-label">
          How bad is it?
        </span>
        <div
          className="play-chip-group"
          role="group"
          aria-labelledby="bug-severity-label"
        >
          {SEVERITY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={severity === opt.value ? "true" : "false"}
              disabled={isSubmitting}
              onClick={() => setSeverity(opt.value)}
              className="play-chip"
              style={isSubmitting ? { opacity: 0.6, cursor: "not-allowed" } : undefined}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Description */}
      <div className="play-field">
        <label htmlFor="bug-description" className="play-field__label">
          More detail{" "}
          <span style={{ fontWeight: 500, textTransform: "none", letterSpacing: "normal" }}>
            (optional)
          </span>
        </label>
        <textarea
          id="bug-description"
          name="description"
          rows={4}
          placeholder="Steps to reproduce, what you expected to happen, what actually happened — whatever feels useful."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={isSubmitting}
          className="play-textarea"
          style={isSubmitting ? { opacity: 0.6 } : undefined}
        />
      </div>

      {/* URL where it happened */}
      <div className="play-field">
        <label htmlFor="bug-url" className="play-field__label">
          Page URL{" "}
          <span style={{ fontWeight: 500, textTransform: "none", letterSpacing: "normal" }}>
            (optional)
          </span>
        </label>
        <input
          id="bug-url"
          type="url"
          name="url"
          placeholder="https://accqui.com/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={isSubmitting}
          className="play-input"
          style={isSubmitting ? { opacity: 0.6 } : undefined}
        />
      </div>

      {/* Email — so we can follow up */}
      <div className="play-field">
        <label htmlFor="bug-email" className="play-field__label">
          Your email{" "}
          <span style={{ fontWeight: 500, textTransform: "none", letterSpacing: "normal" }}>
            (optional — for follow-ups)
          </span>
        </label>
        <input
          id="bug-email"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={isSubmitting}
          className="play-input"
          style={isSubmitting ? { opacity: 0.6 } : undefined}
        />
      </div>

      {/* Error */}
      {status === "error" && errorMessage && (
        <p role="alert" className="play-field__error">
          {errorMessage}
        </p>
      )}

      {/* Submit */}
      <div>
        <button
          type="submit"
          disabled={isSubmitting}
          className="play-btn play-btn-primary"
          style={{ minHeight: "44px", opacity: isSubmitting ? 0.7 : 1 }}
        >
          {isSubmitting ? "Sending…" : "Send report"}
        </button>
      </div>
    </form>
  );
}
