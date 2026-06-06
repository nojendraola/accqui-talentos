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

  const inputStyle: React.CSSProperties = {
    background: "var(--brand-paper)",
    color: "var(--brand-ink)",
    border: "2px solid var(--brand-ink)",
    borderRadius: 0,
    outline: "none",
    width: "100%",
    padding: "12px 14px",
    fontSize: "1rem",
    fontFamily: "inherit",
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
      <div className="flex flex-col gap-5">

        <div>
          <label htmlFor="disc-title" style={labelStyle}>
            Title <span aria-hidden style={{ color: "var(--brand-rust)" }}>*</span>
          </label>
          <input
            id="disc-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What would you like to discuss?"
            maxLength={200}
            required
            style={inputStyle}
            aria-required="true"
          />
          <p style={{ fontSize: "11px", color: "var(--brand-gray)", marginTop: "4px" }}>
            {title.length}/200
          </p>
        </div>

        <div>
          <label htmlFor="disc-body" style={labelStyle}>
            What&apos;s on your mind?
          </label>
          <textarea
            id="disc-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Give people a bit of context to get the conversation going…"
            rows={5}
            style={{ ...inputStyle, resize: "vertical", lineHeight: "1.6" }}
          />
        </div>

        {error && (
          <p
            role="alert"
            style={{ color: "var(--brand-rust)", fontSize: "14px", fontWeight: 600 }}
          >
            {error}
          </p>
        )}

        <div>
          <button
            type="submit"
            disabled={isPending || !title.trim()}
            className="px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors disabled:opacity-50"
            style={{
              background: isPending ? "var(--brand-gray)" : "var(--brand-ink)",
              color: "var(--brand-cream)",
              border: "none",
              cursor: isPending ? "not-allowed" : "pointer",
            }}
          >
            {isPending ? "Posting…" : "Post discussion →"}
          </button>
        </div>

      </div>
    </form>
  );
}
