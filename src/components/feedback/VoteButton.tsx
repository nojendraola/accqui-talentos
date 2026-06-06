"use client";

// Upvote control for a single feature request. Shows the current count and an
// arrow; clicking optimistically bumps the count and calls the server action.
// Double-voting from the same browser is prevented with localStorage (we store
// the set of request ids this browser has already voted for). This is a soft
// guard — it stops accidental/double clicks, not a determined re-voter — which
// is the right weight for a public, anonymous board.

import { useState, useSyncExternalStore } from "react";
import { upvoteFeatureRequest } from "@/app/feedback/actions";

const STORAGE_KEY = "accqui:feedback:voted";

// Tiny store so useSyncExternalStore can track our own localStorage writes
// (the native "storage" event only fires in OTHER tabs).
const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  if (typeof window !== "undefined") window.addEventListener("storage", cb);
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
    if (typeof window !== "undefined") window.removeEventListener("storage", cb);
  };
}
function emitVotedChange() {
  listeners.forEach((l) => l());
}

function readVoted(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

function persistVoted(ids: Set<string>) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(ids)));
    emitVotedChange();
  } catch {
    // Storage may be unavailable (private mode, quota). The vote still went
    // through server-side; we just can't remember it locally. No-op.
  }
}

export function VoteButton({ id, votes }: { id: string; votes: number }) {
  // `voted` is read from localStorage via an external store: server renders
  // false (getServerSnapshot), the client hydrates to the real value, and our
  // own writes re-notify subscribers. No effect, no hydration mismatch.
  const voted = useSyncExternalStore(
    subscribe,
    () => readVoted().has(id),
    () => false,
  );
  const [count, setCount] = useState(votes);
  const [pending, setPending] = useState(false);

  async function onVote() {
    if (voted || pending) return;

    // Optimistic: bump locally and remember the vote straight away.
    setPending(true);
    setCount((c) => c + 1);
    const next = readVoted();
    next.add(id);
    persistVoted(next); // also flips `voted` → true via the store

    const result = await upvoteFeatureRequest(id);
    setPending(false);

    if (!result.ok) {
      // Roll back — let them try again.
      setCount((c) => Math.max(0, c - 1));
      const reverted = readVoted();
      reverted.delete(id);
      persistVoted(reverted);
      return;
    }

    // Reconcile with the authoritative count from the server.
    setCount(result.votes);
  }

  return (
    <button
      type="button"
      onClick={onVote}
      disabled={voted || pending}
      aria-pressed={voted}
      aria-label={voted ? `Voted — ${count} votes` : `Upvote — currently ${count} votes`}
      className="group flex flex-col items-center justify-center gap-0.5 min-w-[3.5rem] px-3 py-2 border-2 transition-colors disabled:cursor-default"
      style={{
        borderColor: "var(--brand-ink)",
        background: voted ? "var(--brand-ink)" : "var(--brand-cream)",
        color: voted ? "var(--brand-cream)" : "var(--brand-ink)",
      }}
    >
      <span
        aria-hidden
        className="text-base leading-none transition-transform group-enabled:group-hover:-translate-y-0.5"
        style={{ color: voted ? "var(--brand-ochre)" : "var(--brand-rust)" }}
      >
        ▲
      </span>
      <span
        className="text-lg font-bold leading-none tabular-nums"
        style={{ fontFamily: "var(--font-dm-serif)" }}
      >
        {count}
      </span>
    </button>
  );
}
