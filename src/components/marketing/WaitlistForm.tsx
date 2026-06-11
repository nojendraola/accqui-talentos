"use client";

import { useId, useState } from "react";
import { joinWaitlistAction } from "@/app/waitlist-actions";

// Shared small-caps label style — visible (not placeholder-only) so
// zoom/voice-control users can see and reference each field (WCAG 1.3.1).
const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--muted, #6b675f)",
  marginBottom: 6,
};

export function WaitlistForm({ compact = false }: { compact?: boolean }) {
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const uid = useId();
  const emailId = `${uid}-waitlist-email`;
  const cityId = `${uid}-waitlist-city`;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFailed(false);

    // Honest UI: success only renders once the server action actually
    // resolved ok. A duplicate email (unique violation) still counts as
    // "on the list" — the action maps that to ok.
    let ok = false;
    try {
      const result = await joinWaitlistAction({
        email: email.trim(),
        city: compact ? undefined : city.trim() || undefined,
        source: compact ? "signup-hero-talentos" : "signup-cta-talentos",
      });
      ok = result.ok;
    } catch {
      ok = false;
    }

    if (ok) {
      setSubmitted(true);
    } else {
      setFailed(true);
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div className="cta-success visible" role="status" aria-live="polite">
        <div className="cta-success-title">
          You&apos;re <span className="ochre">on the list.</span>
        </div>
        <div className="cta-success-body">
          We&apos;ll be in touch the moment Accqui opens in your city. Until then —
          be well.
        </div>
      </div>
    );
  }

  const failureNote = failed && (
    <p
      role="alert"
      style={{
        marginTop: 10,
        fontSize: 14,
        color: "var(--error, #c4153e)",
        flexBasis: "100%",
      }}
    >
      That didn&apos;t go through — please try again, or email{" "}
      <a href="mailto:hello@accqui.com">hello@accqui.com</a> and we&apos;ll
      add you ourselves.
    </p>
  );

  if (compact) {
    // Email-only single-row variant for hero placement. Self-contained inline
    // styling (neutral ink-on-paper) since no descendant CSS targets it yet.
    return (
      <form
        onSubmit={onSubmit}
        className="waitlist-form waitlist-form--compact"
        style={{ maxWidth: 460 }}
      >
        <label htmlFor={emailId} style={labelStyle}>
          Your email
        </label>
        <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
          <input
            id={emailId}
            type="email"
            name="email"
            placeholder="you@example.com"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            style={{
              flex: 1,
              minWidth: 0,
              // 16px minimum stops iOS Safari zooming the page on focus.
              fontSize: 16,
              fontFamily: "inherit",
              padding: "14px 18px",
              borderRadius: "var(--r-input, 12px)",
              border: "1px solid var(--line, rgba(17,17,17,0.18))",
              background: "var(--surface, #ffffff)",
              color: "var(--ink, #111111)",
            }}
          />
          <button
            type="submit"
            disabled={submitting}
            style={{
              whiteSpace: "nowrap",
              fontSize: 15,
              fontWeight: 600,
              fontFamily: "inherit",
              padding: "14px 22px",
              borderRadius: "var(--r-btn, 999px)",
              border: "1px solid var(--ink, #111111)",
              background: "var(--ink, #111111)",
              color: "var(--paper, #f7f6f3)",
              cursor: submitting ? "not-allowed" : "pointer",
            }}
          >
            {submitting ? "Joining…" : "Join the list"}
          </button>
        </div>
        {failureNote}
      </form>
    );
  }

  return (
    <form onSubmit={onSubmit} className="waitlist-form">
      {/* Phase 5 audit fix (WCAG 1.3.1): the input had only aria-label;
          zoom/voice-control users couldn't see or reference a visible label.
          Added a small visible label that blends with the form aesthetics
          but is now persistently readable. */}
      <label htmlFor={emailId} style={labelStyle}>
        Your email
      </label>
      <input
        id={emailId}
        type="email"
        name="email"
        placeholder="you@example.com"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoComplete="email"
      />
      <button type="submit" disabled={submitting}>
        {submitting ? "Joining…" : "Join the list"}
      </button>
      {/* Optional city — full-width block so it wraps to its own row inside
          the flex-wrap form styled by closing.css, leaving the established
          email + button row untouched. Styled inline because the descendant
          CSS only targets input[type="email"]. */}
      <div style={{ flexBasis: "100%", marginTop: 10, textAlign: "left" }}>
        <label htmlFor={cityId} style={labelStyle}>
          City — so we know where to open next (optional)
        </label>
        <input
          id={cityId}
          type="text"
          name="city"
          placeholder="e.g. Leeds"
          value={city}
          onChange={(e) => setCity(e.target.value)}
          autoComplete="address-level2"
          maxLength={120}
          style={{
            width: "100%",
            boxSizing: "border-box",
            // 16px minimum stops iOS Safari zooming the page on focus.
            fontSize: 16,
            fontFamily: "var(--font-sans, inherit)",
            padding: "14px 18px",
            borderRadius: "var(--r-input, 12px)",
            border: "1px solid rgba(255,255,255,0.18)",
            background: "rgba(255,255,255,0.08)",
            color: "var(--paper, #f7f6f3)",
          }}
        />
      </div>
      {failureNote}
    </form>
  );
}
