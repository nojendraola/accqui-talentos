"use client";

// CommunityComposer — admin client components for posting announcements and
// creating events. Navy/Gold admin brand, rounded corners, Inter throughout.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  postAnnouncement,
  createEvent,
  deletePost,
  deleteEvent,
  setPinned,
} from "@/app/admin/community/actions";

// ── Shared field styles (admin theme) ─────────────────────────────────────
const inputBase =
  "w-full rounded-[8px] border border-[var(--border)] bg-white px-3 py-2.5 text-sm text-[var(--brand-ink-admin)] placeholder:text-[var(--brand-gray-admin)] focus:border-[var(--brand-navy)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-navy)]/15 transition-colors";

const labelBase =
  "block text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)] mb-1.5";

const btnPrimary =
  "inline-flex cursor-pointer items-center rounded-[8px] bg-[var(--brand-navy)] px-4 py-2.5 text-xs font-semibold text-[var(--brand-cream-admin)] transition-colors hover:bg-[var(--brand-navy)]/90 disabled:opacity-50 disabled:cursor-not-allowed";

const btnDanger =
  "inline-flex cursor-pointer items-center rounded-[8px] border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed";

const btnGhost =
  "inline-flex cursor-pointer items-center rounded-[8px] border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-gray-admin)] transition-colors hover:border-[var(--brand-navy)]/30 hover:text-[var(--brand-navy)] disabled:opacity-50 disabled:cursor-not-allowed";

// ── AnnouncementComposer ───────────────────────────────────────────────────
export function AnnouncementComposer() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pinned, setPinnedState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    startTransition(async () => {
      const result = await postAnnouncement(title, body, pinned);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setTitle("");
      setBody("");
      setPinnedState(false);
      setSuccess(true);
      router.refresh();
      // Auto-clear success message after 4 s so it doesn't linger.
      setTimeout(() => setSuccess(false), 4000);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className={labelBase} htmlFor="ann-title">
          Title <span aria-hidden className="text-red-500">*</span>
        </label>
        <input
          id="ann-title"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Announcement headline"
          maxLength={200}
          required
          className={inputBase}
        />
        <p className="mt-1 text-[11px] text-[var(--brand-gray-admin)]">
          {title.length}/200
        </p>
      </div>

      <div>
        <label className={labelBase} htmlFor="ann-body">
          Body <span aria-hidden className="text-red-500">*</span>
        </label>
        <textarea
          id="ann-body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="The full announcement…"
          rows={5}
          required
          className={`${inputBase} resize-y leading-relaxed`}
        />
      </div>

      <label className="flex items-center gap-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={pinned}
          onChange={(e) => setPinnedState(e.target.checked)}
          className="h-4 w-4 rounded border-[var(--border)] text-[var(--brand-navy)] accent-[var(--brand-navy)]"
        />
        <span className="text-sm text-[var(--brand-ink-admin)]">
          Pin this announcement to the top
        </span>
      </label>

      {error && (
        <p role="alert" className="text-sm font-medium text-red-600">
          {error}
        </p>
      )}
      {success && (
        <p role="status" className="text-sm font-medium text-green-700">
          Announcement posted.
        </p>
      )}

      <button
        type="submit"
        disabled={isPending || !title.trim() || !body.trim()}
        className={btnPrimary}
      >
        {isPending ? "Posting…" : "Post announcement →"}
      </button>
    </form>
  );
}

// ── EventComposer ──────────────────────────────────────────────────────────
export function EventComposer() {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [location, setLocation] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    startTransition(async () => {
      const result = await createEvent({
        title,
        description,
        starts_at: startsAt || undefined,
        location,
        url,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setTitle("");
      setDescription("");
      setStartsAt("");
      setLocation("");
      setUrl("");
      setSuccess(true);
      router.refresh();
      // Auto-clear success message after 4 s.
      setTimeout(() => setSuccess(false), 4000);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className={labelBase} htmlFor="evt-title">
          Event name <span aria-hidden className="text-red-500">*</span>
        </label>
        <input
          id="evt-title"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Name of the event"
          maxLength={200}
          required
          className={inputBase}
        />
      </div>

      <div>
        <label className={labelBase} htmlFor="evt-desc">
          Description
        </label>
        <textarea
          id="evt-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="A brief description of what to expect…"
          rows={3}
          className={`${inputBase} resize-y leading-relaxed`}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className={labelBase} htmlFor="evt-starts">
            Date &amp; time
          </label>
          <input
            id="evt-starts"
            type="datetime-local"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
            className={inputBase}
          />
        </div>

        <div>
          <label className={labelBase} htmlFor="evt-location">
            Location
          </label>
          <input
            id="evt-location"
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Online / London / etc."
            className={inputBase}
          />
        </div>
      </div>

      <div>
        <label className={labelBase} htmlFor="evt-url">
          Link (optional)
        </label>
        <input
          id="evt-url"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://…"
          className={inputBase}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-red-600">
          {error}
        </p>
      )}
      {success && (
        <p role="status" className="text-sm font-medium text-green-700">
          Event created.
        </p>
      )}

      <button
        type="submit"
        disabled={isPending || !title.trim()}
        className={btnPrimary}
      >
        {isPending ? "Creating…" : "Create event →"}
      </button>
    </form>
  );
}

// ── PostDeleteButton ───────────────────────────────────────────────────────
export function PostDeleteButton({ id }: { id: string }) {
  const [isPending, startTransition] = useTransition();
  const [confirmed, setConfirmed] = useState(false);
  const router = useRouter();

  function handleClick() {
    if (!confirmed) {
      setConfirmed(true);
      // Auto-reset the confirmation state after 4 seconds
      setTimeout(() => setConfirmed(false), 4000);
      return;
    }
    startTransition(async () => {
      await deletePost(id);
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      className={btnDanger}
      aria-label={confirmed ? "Click again to confirm deletion" : "Delete post"}
    >
      {isPending ? "Deleting…" : confirmed ? "Are you sure?" : "Delete"}
    </button>
  );
}

// ── EventDeleteButton ──────────────────────────────────────────────────────
export function EventDeleteButton({ id }: { id: string }) {
  const [isPending, startTransition] = useTransition();
  const [confirmed, setConfirmed] = useState(false);
  const router = useRouter();

  function handleClick() {
    if (!confirmed) {
      setConfirmed(true);
      setTimeout(() => setConfirmed(false), 4000);
      return;
    }
    startTransition(async () => {
      await deleteEvent(id);
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      className={btnDanger}
      aria-label={confirmed ? "Click again to confirm deletion" : "Delete event"}
    >
      {isPending ? "Deleting…" : confirmed ? "Are you sure?" : "Delete"}
    </button>
  );
}

// ── PinToggleButton ────────────────────────────────────────────────────────
export function PinToggleButton({ id, pinned }: { id: string; pinned: boolean }) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function handleClick() {
    startTransition(async () => {
      await setPinned(id, !pinned);
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      className={btnGhost}
      aria-label={pinned ? "Unpin this announcement" : "Pin this announcement"}
    >
      {isPending ? "…" : pinned ? "Unpin" : "Pin"}
    </button>
  );
}
