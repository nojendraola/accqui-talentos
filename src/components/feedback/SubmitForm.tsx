"use client";

// The "ask for something" form on the public feedback board. Title + an
// optional bit of detail. Calls the submitFeatureRequest server action, shows
// an optimistic thank-you on success, and refreshes the route so the new
// request appears in the list. Mission style: hard edges, ink borders.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { submitFeatureRequest } from "@/app/feedback/actions";

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 2000;

export function SubmitForm() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);

    const t = title.trim();
    if (t.length < 3) {
      setError("Give it a title — a few words is plenty.");
      return;
    }

    startTransition(async () => {
      const result = await submitFeatureRequest(t, description.trim());
      if (!result.ok) {
        setError(result.error ?? "Couldn't post that just now. Please try again.");
        return;
      }
      // Optimistic success state + clear the inputs, then refresh the list.
      setTitle("");
      setDescription("");
      setDone(true);
      router.refresh();
    });
  }

  if (done) {
    return (
      <div
        className="border-2 p-6 md:p-8"
        role="status"
        aria-live="polite"
        style={{ borderColor: "var(--brand-ink)", background: "var(--brand-ink)", color: "var(--brand-cream)" }}
      >
        <div
          className="text-2xl mb-2"
          style={{ fontFamily: "var(--font-dm-serif)" }}
        >
          Got it — <span className="italic" style={{ color: "var(--brand-ochre)" }}>thank you.</span>
        </div>
        <p className="text-sm leading-relaxed" style={{ color: "rgba(251, 248, 239, 0.78)" }}>
          Your idea is on the board below. We read every one — properly. Vote on
          it, or add another if something else is on your mind.
        </p>
        <button
          type="button"
          onClick={() => setDone(false)}
          className="mt-5 inline-flex items-center px-5 py-3 text-[11px] font-bold uppercase tracking-[0.16em] transition-colors"
          style={{ background: "var(--brand-cream)", color: "var(--brand-ink)" }}
        >
          Suggest another →
        </button>
      </div>
    );
  }

  const inputClass =
    "w-full px-4 py-3 text-base border-2 focus:outline-none";

  return (
    <form
      onSubmit={onSubmit}
      className="border-2 p-6 md:p-8 space-y-5"
      style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
    >
      <label className="block">
        <span
          className="block text-xs font-bold uppercase tracking-[0.16em] mb-2"
          style={{ color: "var(--brand-ink)" }}
        >
          What should we build?
          <span className="ml-1" style={{ color: "var(--brand-rust)" }}>
            *
          </span>
        </span>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={TITLE_MAX}
          required
          placeholder="A photo timeline of the whole tenancy"
          aria-label="Feature title"
          className={inputClass}
          style={{ borderColor: "var(--brand-ink)", background: "var(--brand-paper)" }}
        />
      </label>

      <label className="block">
        <span
          className="block text-xs font-bold uppercase tracking-[0.16em] mb-2"
          style={{ color: "var(--brand-ink)" }}
        >
          A bit more, if it helps
        </span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={DESCRIPTION_MAX}
          rows={4}
          placeholder="What would it do, and when would you reach for it? No need to be polished."
          aria-label="Feature detail (optional)"
          className={`${inputClass} resize-none`}
          style={{ borderColor: "var(--brand-ink)", background: "var(--brand-paper)" }}
        />
        <p className="mt-2 text-sm" style={{ color: "var(--brand-gray)" }}>
          Optional. Plain words are perfect.
        </p>
      </label>

      {error && (
        <p className="text-sm font-medium" role="alert" style={{ color: "var(--brand-rust)" }}>
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="inline-flex items-center px-8 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors disabled:opacity-60"
        style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
      >
        {pending ? "Posting…" : "Put it on the board →"}
      </button>
    </form>
  );
}
