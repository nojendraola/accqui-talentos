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

  const textareaStyle: React.CSSProperties = {
    background: "var(--brand-paper)",
    color: "var(--brand-ink)",
    border: "2px solid var(--brand-ink)",
    borderRadius: 0,
    outline: "none",
    width: "100%",
    padding: "12px 14px",
    fontSize: "1rem",
    fontFamily: "inherit",
    resize: "vertical",
    lineHeight: "1.6",
    minHeight: "120px",
  };

  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: "11px",
    fontWeight: 700,
    letterSpacing: "0.18em",
    textTransform: "uppercase",
    marginBottom: "6px",
    color: "var(--brand-gray)",
  };

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="flex flex-col gap-4">

        <div>
          <label htmlFor={`comment-body-${postId}`} style={labelStyle}>
            Your reply <span aria-hidden style={{ color: "var(--brand-rust)" }}>*</span>
          </label>
          <textarea
            id={`comment-body-${postId}`}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (success) setSuccess(false);
            }}
            placeholder="Say something thoughtful…"
            maxLength={4000}
            required
            aria-required="true"
            style={textareaStyle}
          />
          <p style={{ fontSize: "11px", color: "var(--brand-gray)", marginTop: "4px" }}>
            {body.length}/4,000
          </p>
        </div>

        {error && (
          <p
            role="alert"
            style={{ color: "var(--brand-rust)", fontSize: "14px", fontWeight: 600 }}
          >
            {error}
          </p>
        )}

        {success && (
          <p
            role="status"
            style={{ color: "var(--brand-forest)", fontSize: "14px", fontWeight: 600 }}
          >
            Reply posted. Thank you.
          </p>
        )}

        <div>
          <button
            type="submit"
            disabled={isPending || !body.trim()}
            className="px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors disabled:opacity-50"
            style={{
              background: isPending ? "var(--brand-gray)" : "var(--brand-ink)",
              color: "var(--brand-cream)",
              border: "none",
              cursor: isPending ? "not-allowed" : "pointer",
            }}
          >
            {isPending ? "Posting…" : "Post reply →"}
          </button>
        </div>

      </div>
    </form>
  );
}
