"use client";

// Bug report form — Mission brand (hard edges, ink borders, uppercase labels).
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

const inputStyle: React.CSSProperties = {
  borderColor: "var(--brand-ink)",
  background: "var(--brand-cream)",
  color: "var(--brand-ink)",
};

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
          Report received — thank you
        </div>
        <div
          className="text-2xl md:text-3xl italic mb-3 leading-[1.1]"
          style={{ fontFamily: "var(--font-dm-serif)" }}
        >
          We&apos;ll look into it.
        </div>
        <p
          className="text-sm leading-relaxed"
          style={{ color: "rgba(251, 248, 239, 0.78)" }}
        >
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
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {/* Title */}
      <div>
        <label
          htmlFor="bug-title"
          className="block text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
          style={{ color: "var(--brand-gray)" }}
        >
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
          className="w-full px-5 py-4 text-base outline-none border-2 focus:outline-2 focus:-outline-offset-4 disabled:opacity-60"
          style={inputStyle}
          aria-describedby="bug-title-hint"
        />
        <p
          id="bug-title-hint"
          className="mt-2 text-xs leading-relaxed"
          style={{ color: "var(--brand-gray)" }}
        >
          Keep it brief — one sentence is perfect.
        </p>
      </div>

      {/* Severity */}
      <div>
        <label
          htmlFor="bug-severity"
          className="block text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
          style={{ color: "var(--brand-gray)" }}
        >
          How bad is it?
        </label>
        <select
          id="bug-severity"
          name="severity"
          required
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          disabled={isSubmitting}
          className="w-full px-5 py-4 text-base outline-none border-2 focus:outline-2 focus:-outline-offset-4 disabled:opacity-60 appearance-none cursor-pointer"
          style={inputStyle}
        >
          <option value="" disabled>
            Choose a level…
          </option>
          {SEVERITY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Description */}
      <div>
        <label
          htmlFor="bug-description"
          className="block text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
          style={{ color: "var(--brand-gray)" }}
        >
          More detail{" "}
          <span className="font-medium normal-case tracking-normal">(optional)</span>
        </label>
        <textarea
          id="bug-description"
          name="description"
          rows={4}
          placeholder="Steps to reproduce, what you expected to happen, what actually happened — whatever feels useful."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={isSubmitting}
          className="w-full px-5 py-4 text-base outline-none border-2 focus:outline-2 focus:-outline-offset-4 disabled:opacity-60 resize-y"
          style={inputStyle}
        />
      </div>

      {/* URL where it happened */}
      <div>
        <label
          htmlFor="bug-url"
          className="block text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
          style={{ color: "var(--brand-gray)" }}
        >
          Page URL{" "}
          <span className="font-medium normal-case tracking-normal">(optional)</span>
        </label>
        <input
          id="bug-url"
          type="url"
          name="url"
          placeholder="https://accqui.com/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={isSubmitting}
          className="w-full px-5 py-4 text-base outline-none border-2 focus:outline-2 focus:-outline-offset-4 disabled:opacity-60"
          style={inputStyle}
        />
      </div>

      {/* Email — so we can follow up */}
      <div>
        <label
          htmlFor="bug-email"
          className="block text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
          style={{ color: "var(--brand-gray)" }}
        >
          Your email{" "}
          <span className="font-medium normal-case tracking-normal">(optional — for follow-ups)</span>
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
          className="w-full px-5 py-4 text-base outline-none border-2 focus:outline-2 focus:-outline-offset-4 disabled:opacity-60"
          style={inputStyle}
        />
      </div>

      {/* Error */}
      {status === "error" && errorMessage && (
        <p
          role="alert"
          className="text-sm"
          style={{ color: "var(--brand-rust)" }}
        >
          {errorMessage}
        </p>
      )}

      {/* Submit */}
      <button
        type="submit"
        disabled={isSubmitting}
        className="px-8 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors disabled:opacity-70 disabled:cursor-not-allowed hover:bg-[var(--brand-rust)]"
        style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
      >
        {isSubmitting ? "Sending…" : "Send report"}
      </button>
    </form>
  );
}
