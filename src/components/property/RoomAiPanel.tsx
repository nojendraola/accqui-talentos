"use client";

// Accqui AI review, inside a room.
//
// ── THE RULE THIS COMPONENT EXISTS TO ENFORCE ──────────────────────────────
// Nothing here creates a finding on its own. Every observation is a SUGGESTION
// until the renter presses a button, and the copy says so. A card that
// materialised on render, or an "accept all", would quietly make the model the
// author of somebody's legal record.
//
// ── ALL STATE IS SERVER STATE ──────────────────────────────────────────────
// The panel holds a fetched DTO and nothing else. A reload mid-analysis, a
// backgrounded tab, a phone that sleeps in a hallway — all resolve by asking
// the server again, because the run lives in Postgres and not in this closure.
//
// ── POLLING, NOT REALTIME ──────────────────────────────────────────────────
// A realtime payload would carry private-room state to a subscription, which
// needs its own review. Bounded polling stops on a terminal state and gives up
// after a ceiling, so a stuck run cannot turn into an all-day request loop.

import { useCallback, useEffect, useRef, useState } from "react";
import { PlayButton } from "@/components/ui/play/PlayButton";
import {
  acceptAiObservation,
  getRoomAiView,
  rejectAiObservation,
  requestRoomAnalysis,
} from "@/app/property/property-ai-actions";
import { withdrawPropertyFinding } from "@/app/property/finding-actions";
import type { RoomAiView } from "@/lib/property/ai-room-view";

const POLL_INTERVAL_MS = 3000;
/** Ceiling so a stuck run cannot poll forever. Worker timeout is 420s. */
const POLL_MAX_MS = 8 * 60 * 1000;

interface Props {
  inspectionId: string;
  inspectionRoomId: string;
  roomName: string;
  initialView: RoomAiView | null;
  /** Opens LiveCamera for THIS room. Proximity/session re-checked by the host. */
  onCaptureMore: () => void;
  onChanged?: () => void;
}

export function RoomAiPanel({
  inspectionId, inspectionRoomId, roomName, initialView, onCaptureMore, onChanged,
}: Props) {
  const [view, setView] = useState<RoomAiView | null>(initialView);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const pollStartedAt = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    const next = await getRoomAiView(inspectionId, inspectionRoomId);
    if (next) setView(next);
    return next;
  }, [inspectionId, inspectionRoomId]);

  const runState = view?.run?.state;
  const inFlight = runState === "QUEUED" || runState === "RUNNING";

  // Bounded polling. Stops on a terminal state, on the ceiling, and on unmount.
  useEffect(() => {
    if (!inFlight) { pollStartedAt.current = null; return; }
    pollStartedAt.current ??= Date.now();
    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      if (Date.now() - (pollStartedAt.current ?? 0) > POLL_MAX_MS) return;
      // Skip while hidden: a backgrounded tab does not need the answer yet, and
      // the run is safe on the server regardless.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const next = await refresh();
      if (next && next.run && next.run.state !== "QUEUED" && next.run.state !== "RUNNING") {
        onChanged?.();
      }
    };

    const id = setInterval(tick, POLL_INTERVAL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [inFlight, refresh, onChanged]);

  const analyse = async () => {
    setBusy(true); setNotice(null);
    try {
      const res = await requestRoomAnalysis(inspectionId, inspectionRoomId);
      if (!res.ok) setNotice(res.message);
      await refresh();
    } finally { setBusy(false); }
  };

  if (!view) return null;

  // AI switched off is not the renter's problem to see. No dead button.
  if (view.state === "NOT_READY" && !view.run && view.summary.eligibleCount === 0) {
    return null;
  }

  return (
    <section
      className="rounded-2xl border border-black/10 bg-white/60 p-4 sm:p-5"
      aria-label={`Accqui AI review for ${roomName}`}
    >
      <header className="mb-3">
        <h3 className="text-base font-semibold">Accqui AI review</h3>
        <p className="mt-1 text-sm text-black/70">
          Accqui can review the photos and walkthrough you captured and suggest visible
          conditions worth documenting. You decide what gets added to your Move-In Record.
        </p>
      </header>

      <p className="mb-3 text-sm text-black/60">
        {view.summary.photoCount} {view.summary.photoCount === 1 ? "photo" : "photos"}
        {view.summary.videoCount > 0
          ? ` · ${view.summary.videoCount} walkthrough${view.summary.videoCount === 1 ? "" : "s"}`
          : ""}
      </p>

      {/* Status is announced once it settles, never on every poll tick. */}
      <div aria-live="polite" className="sr-only">
        {inFlight ? "" : view.run ? `AI review ${view.run.state.toLowerCase()}` : ""}
      </div>

      {inFlight && (
        <div className="rounded-xl bg-black/5 p-3 text-sm">
          <span className="font-medium">Accqui AI is reviewing this room…</span>
          <p className="mt-1 text-black/60">
            {runState === "QUEUED" ? "Preparing evidence" : "Reviewing photos and walkthrough"}
            {" · you can carry on with another room"}
          </p>
        </div>
      )}

      {view.run?.state === "FAILED" && (
        <div className="rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-sm">
          <p>{view.run.safeError}</p>
          <div className="mt-2 flex gap-2">
            {view.run.retryAllowed && (
              <PlayButton size="small" onClick={analyse} disabled={busy}>Try again</PlayButton>
            )}
            <PlayButton size="small" variant="ghost" onClick={onCaptureMore}>
              Continue without AI
            </PlayButton>
          </div>
        </div>
      )}

      {view.hasNewEvidence && !inFlight && (
        <div className="mb-3 rounded-xl bg-black/5 p-3 text-sm">
          <p className="font-medium">New evidence added.</p>
          <p className="mt-1 text-black/60">
            Your earlier review is still saved. A new review looks at everything you have now.
          </p>
          <PlayButton size="small" className="mt-2" onClick={analyse} disabled={busy}>
            Review this room again
          </PlayButton>
        </div>
      )}

      {view.canAnalyse && !inFlight && !view.hasNewEvidence && (
        <PlayButton onClick={analyse} disabled={busy}>
          {busy ? "Starting…" : "Analyse this room"}
        </PlayButton>
      )}

      {notice && <p className="mt-2 text-sm text-amber-800">{notice}</p>}

      {/* Zero observations is a RESULT, not a clean bill of health. */}
      {view.run?.state === "SUCCEEDED" && view.observations.length === 0 && (
        <div className="mt-3 rounded-xl bg-black/5 p-3 text-sm">
          <p className="font-medium">AI review complete.</p>
          <p className="mt-1 text-black/70">
            No additional visual conditions were suggested from this evidence. You can still
            add anything you noticed yourself.
          </p>
        </div>
      )}

      {view.observations.length > 0 && (
        <ul className="mt-4 space-y-3">
          {view.observations.map((o: RoomAiView["observations"][number]) => (
            <ObservationCard
              key={o.id}
              observation={o}
              busy={busy}
              setBusy={setBusy}
              onCaptureMore={onCaptureMore}
              onDone={async () => { await refresh(); onChanged?.(); }}
            />
          ))}
        </ul>
      )}

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-black/70">How Accqui AI works</summary>
        <p className="mt-2 text-black/60">
          Accqui reviews the photos and walkthroughs you choose to analyse and suggests
          visible conditions worth documenting. AI can make mistakes, so nothing is added to
          your Move-In Record until you review it. AI review uses selected analysis copies of
          the evidence you captured; your original Move-In evidence stays part of your Accqui
          record.
        </p>
      </details>
    </section>
  );
}

function ObservationCard({
  observation: o, busy, setBusy, onCaptureMore, onDone,
}: {
  observation: RoomAiView["observations"][number];
  busy: boolean;
  setBusy: (v: boolean) => void;
  onCaptureMore: () => void;
  onDone: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(o.descriptionAi);
  const [error, setError] = useState<string | null>(null);

  if (o.acceptedFinding) {
    const withdrawn = o.acceptedFinding.status === "WITHDRAWN";
    return (
      <li className={`rounded-xl border p-3 ${withdrawn
        ? "border-black/10 bg-black/[0.03]" : "border-emerald-300/60 bg-emerald-50"}`}>
        <p className={`text-xs font-semibold uppercase tracking-wide ${withdrawn
          ? "text-black/50" : "text-emerald-800"}`}>
          {withdrawn ? "Withdrawn from Move-In Record" : "Added to Move-In Record"}
        </p>
        <p className={`mt-1 text-sm ${withdrawn ? "text-black/50" : ""}`}>
          {o.acceptedFinding.description}
        </p>
        <p className="mt-1 text-xs text-black/50">Suggested by Accqui AI · Added by you</p>
        {!withdrawn && (
          <div className="mt-2">
            <PlayButton
              size="small"
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                setBusy(true); setError(null);
                try {
                  // Existing finding lifecycle. Withdrawal is a state change:
                  // the observation stays as provenance and the evidence is
                  // untouched, so "the model said X and I withdrew it" is still
                  // answerable later.
                  const res = await withdrawPropertyFinding(o.acceptedFinding!.id);
                  if (!res.ok) { setError(res.message); return; }
                  await onDone();
                } finally { setBusy(false); }
              }}
            >
              Withdraw
            </PlayButton>
          </div>
        )}
        {error && <p className="mt-2 text-sm text-amber-800">{error}</p>}
      </li>
    );
  }

  if (o.reviewStatus === "REJECTED") {
    return (
      <li className="rounded-xl border border-black/10 p-3 text-sm text-black/50">
        <span className="line-through">{o.displayCategory}</span> · not added
      </li>
    );
  }

  const add = async (description: string) => {
    setBusy(true); setError(null);
    try {
      const res = await acceptAiObservation({
        observationId: o.id,
        approvedDescription: description,
        idempotencyKey: `${o.id}-${Date.now()}`,
      });
      if (!res.ok) { setError(res.message); return; }
      await onDone();
    } finally { setBusy(false); }
  };

  const reject = async () => {
    setBusy(true); setError(null);
    try {
      const res = await rejectAiObservation(o.id);
      if (!res.ok) { setError(res.message); return; }
      await onDone();
    } finally { setBusy(false); }
  };

  // LIMITED evidence gets a coaching card, not a confident claim. The model saw
  // something it could not see well; the useful product move is to help the
  // renter capture it properly rather than to assert what it was.
  const limited = o.evidenceQuality === "LIMITED";

  return (
    <li className={`rounded-xl border p-3 ${limited ? "border-sky-300/60 bg-sky-50" : "border-black/10"}`}>
      <p className="text-sm font-semibold">
        {limited ? "This area could be clearer" : o.displayCategory}
      </p>
      <p className="mt-1 text-sm text-black/80">
        {limited
          ? "Accqui noticed something worth another look, but the evidence is limited."
          : o.descriptionAi}
      </p>
      {o.locationDescription && (
        <p className="mt-1 text-xs text-black/60">{o.locationDescription}</p>
      )}

      {o.sources.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {o.sources.map((s: RoomAiView["observations"][number]["sources"][number], i: number) => (
            <li key={`${s.label}-${i}`} className="text-xs text-black/60">
              {s.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={s.previewUrl}
                  alt={`${s.label} — supporting evidence you captured`}
                  className="h-16 w-16 rounded-lg object-cover"
                />
              ) : (
                <span className="inline-block rounded-lg bg-black/5 px-2 py-1">{s.label}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {limited ? (
        <div className="mt-3">
          <p className="text-xs text-black/60">
            Try a closer photo, another angle, or more light — and hold the camera steady.
          </p>
          <PlayButton size="small" className="mt-2" onClick={onCaptureMore} disabled={busy}>
            Add better evidence
          </PlayButton>
        </div>
      ) : editing ? (
        <div className="mt-3">
          <label className="block text-xs font-medium" htmlFor={`edit-${o.id}`}>
            What would you like recorded?
          </label>
          <textarea
            id={`edit-${o.id}`}
            className="mt-1 w-full rounded-lg border border-black/15 p-2 text-sm"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <PlayButton size="small" onClick={() => add(text)} disabled={busy || text.trim().length < 8}>
              Add to Move-In Record
            </PlayButton>
            <PlayButton size="small" variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </PlayButton>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <PlayButton size="small" onClick={() => add(o.descriptionAi)} disabled={busy}>
            Add to record
          </PlayButton>
          <PlayButton size="small" variant="ghost" onClick={() => setEditing(true)} disabled={busy}>
            Edit &amp; add
          </PlayButton>
          <PlayButton size="small" variant="ghost" onClick={reject} disabled={busy}>
            Not relevant
          </PlayButton>
        </div>
      )}

      {error && <p className="mt-2 text-sm text-amber-800">{error}</p>}
    </li>
  );
}
