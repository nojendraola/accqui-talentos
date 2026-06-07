"use client";

// NewDiscussionForm — lets signed-in members start a discussion.
// Calls the createDiscussion server action and redirects to the new thread.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createDiscussion } from "@/app/community/actions";

export function NewDiscussionForm() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    startTransition(async () => {
      const result = await createDiscussion(title, body);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // Navigate to the new discussion thread
      router.push(`/community/${result.id}`);
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>

        <div className="play-field">
          <label htmlFor="disc-title" className="play-field__label">
            Title <span aria-hidden className="play-field__required">*</span>
          </label>
          <input
            id="disc-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What would you like to discuss?"
            maxLength={200}
            required
            aria-required="true"
            className="play-input"
          />
          <p className="play-field__helper">{title.length}/200</p>
        </div>

        <div className="play-field">
          <label htmlFor="disc-body" className="play-field__label">
            What&apos;s on your mind?
          </label>
          <textarea
            id="disc-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Give people a bit of context to get the conversation going…"
            rows={5}
            className="play-textarea"
          />
        </div>

        {error && (
          <p role="alert" className="play-field__error">
            {error}
          </p>
        )}

        <div className="play-thread__new-actions">
          <button
            type="submit"
            disabled={isPending || !title.trim()}
            className="play-btn play-btn-primary play-btn--sm"
          >
            {isPending ? "Posting…" : "Post discussion →"}
          </button>
        </div>

      </div>
    </form>
  );
}
