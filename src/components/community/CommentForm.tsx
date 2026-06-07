"use client";

// CommentForm — lets signed-in members add a reply to a discussion post.
// Calls the addComment server action. Clears and refreshes on success.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addComment } from "@/app/community/actions";

interface Props {
  postId: string;
}

export function CommentForm({ postId }: Props) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    startTransition(async () => {
      const result = await addComment(postId, body);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setBody("");
      setSuccess(true);
      // Refresh the server component tree to show the new comment
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="play-field">
        <label htmlFor={`comment-body-${postId}`} className="play-field__label">
          Your reply{" "}
          <span aria-hidden className="play-field__required">
            *
          </span>
        </label>
        <textarea
          id={`comment-body-${postId}`}
          className={`play-textarea${error ? " play-textarea--error" : ""}`}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            if (success) setSuccess(false);
          }}
          placeholder="Say something thoughtful…"
          maxLength={4000}
          required
          aria-required="true"
        />
        <p className="play-field__helper">{body.length}/4,000</p>
      </div>

      {error && (
        <p role="alert" className="play-field__error">
          {error}
        </p>
      )}

      {success && (
        <div
          className="play-saveindicator play-saveindicator--saved"
          role="status"
        >
          <span className="play-saveindicator__dot" />
          Reply posted. Thank you.
        </div>
      )}

      <div className="play-thread__new-actions">
        <button
          type="submit"
          disabled={isPending || !body.trim()}
          className="play-btn play-btn-primary play-btn--sm"
        >
          {isPending ? "Posting…" : "Post reply →"}
        </button>
      </div>
    </form>
  );
}
