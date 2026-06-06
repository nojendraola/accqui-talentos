"use client";

// Magic-link sign-in for the applicant portal.
// We never ask for a password — the applicant enters the email they applied
// with and we post them a one-time link back to /auth/callback.
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

const supabase = supabaseBrowser();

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

    const { error } = await supabase.auth.signInWithOtp({
      email: cleanEmail,
      options: {
        // After the applicant clicks the link, land them back on the portal.
        emailRedirectTo: `${location.origin}/auth/callback?next=/portal`,
      },
    });

    if (error) {
      setStatus("error");
      setErrorMessage(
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
        className="border-2 p-7"
        style={{
          borderColor: "var(--brand-ink)",
          background: "var(--brand-ink)",
          color: "var(--brand-cream)",
        }}
      >
        <div
          className="text-2xl italic mb-2"
          style={{ fontFamily: "var(--font-dm-serif)" }}
        >
          Check your inbox.
        </div>
        <p
          className="text-sm leading-relaxed"
          style={{ color: "rgba(251, 248, 239, 0.78)" }}
        >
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
          className="mt-5 text-[11px] font-bold uppercase tracking-[0.18em] underline underline-offset-4"
          style={{ color: "var(--brand-ochre)" }}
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
        className="block text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
        style={{ color: "var(--brand-gray)" }}
      >
        Your email
      </label>
      <div className="flex flex-col sm:flex-row border-2" style={{ borderColor: "var(--brand-ink)" }}>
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
          className="flex-1 px-5 py-4 text-base outline-none bg-transparent"
          style={{ color: "var(--brand-ink)" }}
        />
        <button
          type="submit"
          disabled={status === "sending"}
          className="px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors disabled:opacity-70 disabled:cursor-not-allowed"
          style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
        >
          {status === "sending" ? "Sending…" : "Send me a magic link"}
        </button>
      </div>

      {status === "error" && errorMessage && (
        <p
          id="portal-email-error"
          role="alert"
          className="mt-3 text-sm"
          style={{ color: "var(--brand-rust)" }}
        >
          {errorMessage}
        </p>
      )}

      <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
        No password, ever. We&apos;ll email you a link that signs you in.
      </p>
    </form>
  );
}
