"use client";

import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

const supabase = supabaseBrowser();

export function WaitlistForm() {
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [email, setEmail] = useState("");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFailed(false);

    // Honest UI: success only renders once the insert actually resolved.
    // A duplicate email (unique violation) still counts as "on the list".
    const cleanEmail = email.trim();
    const { error } = await supabase.from("waitlist").insert({
      email: cleanEmail,
      source: "signup-cta-talentos",
      user_agent: navigator.userAgent,
      referrer: document.referrer || null,
    });

    if (!error || error.code === "23505") {
      setSubmitted(true);
    } else {
      console.warn("waitlist insert:", error);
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

  return (
    <form onSubmit={onSubmit}>
      {/* Phase 5 audit fix (WCAG 1.3.1): the input had only aria-label;
          zoom/voice-control users couldn't see or reference a visible label.
          Added a small visible label that blends with the form aesthetics
          but is now persistently readable. */}
      <label htmlFor="waitlist-email" style={{
        display: "block",
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        color: "var(--muted, #6b675f)",
        marginBottom: 6,
      }}>
        Your email
      </label>
      <input
        id="waitlist-email"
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
      {failed && (
        <p role="alert" style={{ marginTop: 10, fontSize: 14, color: "var(--error, #c4153e)" }}>
          That didn&apos;t go through — please try again, or email{" "}
          <a href="mailto:hello@accqui.com">hello@accqui.com</a> and we&apos;ll
          add you ourselves.
        </p>
      )}
    </form>
  );
}
