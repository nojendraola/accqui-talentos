"use client";

import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

const supabase = supabaseBrowser();

export function WaitlistForm() {
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [email, setEmail] = useState("");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);

    // Optimistic UI — show success immediately, fire writes in background
    setSubmitted(true);

    const cleanEmail = email.trim();
    try {
      await supabase.from("waitlist").insert({
        email: cleanEmail,
        source: "signup-cta-talentos",
        user_agent: navigator.userAgent,
        referrer: document.referrer || null,
      });
    } catch (err) {
      // 409 duplicates are fine; log everything else
      console.warn("waitlist insert:", err);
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
      <input
        type="email"
        name="email"
        placeholder="Your email"
        required
        aria-label="Email address"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoComplete="email"
      />
      <button type="submit" disabled={submitting}>
        {submitting ? "Joining…" : "Join the list"}
      </button>
    </form>
  );
}
