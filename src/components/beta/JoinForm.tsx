"use client";

// Opt-in form for the BETA TESTER programme.
// Email (required) + name (optional). Posts to the joinBeta server action,
// which validates and writes via the service-role client. Mission styling:
// hard edges, ink borders, uppercase tracked labels — matching SignInForm.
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
        className="border-2 p-7"
        style={{
          borderColor: "var(--brand-ink)",
          background: "var(--brand-ink)",
          color: "var(--brand-cream)",
        }}
      >
        <div
          className="text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
          style={{ color: "var(--brand-ochre)" }}
        >
          You&apos;re on the beta list — Bronze tester
        </div>
        <div
          className="text-2xl md:text-3xl italic mb-3 leading-[1.1]"
          style={{ fontFamily: "var(--font-dm-serif)" }}
        >
          Welcome to the inside track.
        </div>
        <p
          className="text-sm leading-relaxed"
          style={{ color: "rgba(251, 248, 239, 0.78)" }}
        >
          We&apos;ll write to you the moment the first beta build is ready to put
          through its paces. Test honestly, tell us what breaks, and you&apos;ll
          climb the ranks. Thank you for helping us get this right.
        </p>
      </div>
    );
  }

  // ── Form ───────────────────────────────────────────────────────────────
  return (
    <form onSubmit={onSubmit} noValidate>
      <label
        htmlFor="beta-name"
        className="block text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
        style={{ color: "var(--brand-gray)" }}
      >
        Your name <span className="font-medium normal-case tracking-normal">(optional)</span>
      </label>
      <input
        id="beta-name"
        type="text"
        name="full_name"
        autoComplete="name"
        placeholder="What shall we call you?"
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        className="w-full px-5 py-4 text-base outline-none border-2 mb-6 focus:outline-2 focus:-outline-offset-4"
        style={{
          borderColor: "var(--brand-ink)",
          background: "var(--brand-cream)",
          color: "var(--brand-ink)",
        }}
      />

      <label
        htmlFor="beta-email"
        className="block text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
        style={{ color: "var(--brand-gray)" }}
      >
        Your email
      </label>
      <div
        className="flex flex-col sm:flex-row border-2"
        style={{ borderColor: "var(--brand-ink)" }}
      >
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
          className="flex-1 px-5 py-4 text-base outline-none bg-transparent"
          style={{ color: "var(--brand-ink)" }}
        />
        <button
          type="submit"
          disabled={status === "submitting"}
          className="px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors disabled:opacity-70 disabled:cursor-not-allowed hover:bg-[var(--brand-rust)]"
          style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
        >
          {status === "submitting" ? "Joining…" : "Join the beta"}
        </button>
      </div>

      {status === "error" && errorMessage && (
        <p
          id="beta-email-error"
          role="alert"
          className="mt-3 text-sm"
          style={{ color: "var(--brand-rust)" }}
        >
          {errorMessage}
        </p>
      )}

      <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
        No spam, no commitment. We&apos;ll only write when there&apos;s something
        real to test.
      </p>
    </form>
  );
}
