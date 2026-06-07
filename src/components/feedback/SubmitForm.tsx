"use client";

// The "ask for something" form on the public feedback board. Title + an
// optional bit of detail. Calls the submitFeatureRequest server action, shows
// an optimistic thank-you on success, and refreshes the route so the new
// request appears in the list. Ported to the Play design system.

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
        className="play-thread__new"
        role="status"
        aria-live="polite"
      >
        <p className="play-thread__new-title">
          Got it — <span style={{ color: "var(--blue)" }}>thank you.</span>
        </p>
        <p style={{ fontSize: "15px", lineHeight: "1.55", color: "var(--muted)" }}>
          Your idea is on the board below. We read every one — properly. Vote on
          it, or add another if something else is on your mind.
        </p>
        <div className="play-thread__new-actions">
          <button
            type="button"
            onClick={() => setDone(false)}
            className="play-btn play-btn-primary play-btn--sm"
          >
            Suggest another →
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="play-thread__new">
      <p className="play-thread__new-title">Suggest something</p>
      <form
        onSubmit={onSubmit}
        style={{ display: "flex", flexDirection: "column", gap: "18px" }}
      >
        <label className="play-field">
          <span className="play-field__label">
            What should we build?
            <span className="play-field__required">*</span>
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            required
            placeholder="A photo timeline of the whole tenancy"
            aria-label="Feature title"
            className="play-input"
          />
        </label>

        <label className="play-field">
          <span className="play-field__label">A bit more, if it helps</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={DESCRIPTION_MAX}
            rows={4}
            placeholder="What would it do, and when would you reach for it? No need to be polished."
            aria-label="Feature detail (optional)"
            className="play-textarea"
          />
          <p className="play-field__helper">Optional. Plain words are perfect.</p>
        </label>

        {error && (
          <p className="play-field__error" role="alert">
            {error}
          </p>
        )}

        <div className="play-thread__new-actions">
          <button
            type="submit"
            disabled={pending}
            className="play-btn play-btn-primary"
            style={pending ? { opacity: 0.6 } : undefined}
          >
            {pending ? "Posting…" : "Put it on the board →"}
          </button>
        </div>
      </form>
    </div>
  );
}
