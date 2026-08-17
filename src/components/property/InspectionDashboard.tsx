"use client";

// Move-In inspection dashboard — the interactive shell.
//
// Room actions are "Start" / "Done", which claim and release a room for
// coordination. The camera is preview-only: nothing is uploaded and no language
// implies anything was recorded, because a button that looked like it captured
// evidence would be a lie the user acts on.
//
// ── THE CAMERA IS GATED ON A LIVE SESSION, NOT ON HAVING HAD ONE ──────────
// `sessionLive` is recomputed against the real clock, and the camera surface is
// mounted under it rather than under "a check passed at some point". A capture
// session expires; if the UI kept rendering the camera after that, the product
// would be showing capture authority the server would refuse — which is exactly
// the "unchecked capture" this milestone exists to make impossible.
//
// Data is server-resolved; this component re-fetches via router.refresh() after
// each action. Polling/refetch is the deliberate choice over Realtime for now:
// the payload of a realtime subscription would carry private-room state, and
// that needs its own review before it is broadcast.

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PlayButton } from "@/components/ui/play/PlayButton";
import {
  claimInspectionRoom,
  releaseInspectionRoom,
  setInspectionRoomStatus,
  beginInspectionWork,
} from "@/app/property/inspection-actions";
import type { InspectionView } from "@/lib/property/inspection-view-types";
import type { CaptureSessionView } from "@/app/property/capture-actions";
import { LocationCheck } from "@/components/property/LocationCheck";
import { LiveCamera } from "@/components/property/LiveCamera";
import { RoomAiPanel } from "@/components/property/RoomAiPanel";
import { InviteHousemates } from "@/components/property/InviteHousemates";
import { getRoomAiView } from "@/app/property/property-ai-actions";
import type { RoomAiView } from "@/lib/property/ai-room-view";
import {
  superviseMoveIn,
  ROOM_AI_STATE_LABEL,
  type RoomFacts,
} from "@/lib/property/move-in-supervisor";

const STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Not started",
  IN_PROGRESS: "In progress",
  NEEDS_REVIEW: "Needs review",
  COMPLETE: "Done",
  SKIPPED: "Skipped",
};

function formatWindow(startsAt: string, endsAt: string): string {
  const fmt = (s: string) =>
    new Date(s).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
    });
  return `${fmt(startsAt)} – ${fmt(endsAt)}`;
}

export function InspectionDashboard({
  view,
  captureEnabled,
  initialSession,
  aiVisible,
}: {
  view: InspectionView;
  /** Server-resolved feature flag. The server action re-checks it regardless. */
  captureEnabled: boolean;
  initialSession: CaptureSessionView | null;
  /** Global AI flag AND beta membership. Rendering only — never the control. */
  aiVisible: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [beginning, setBeginning] = useState(false);
  const [beginError, setBeginError] = useState<string | null>(null);
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);
  const [session, setSession] = useState<CaptureSessionView | null>(initialSession);
  const [cameraRoom, setCameraRoom] = useState<InspectionView["rooms"][number] | null>(null);
  const [needsRecheck, setNeedsRecheck] = useState(false);

  // ── AI room views ──
  // Lazy-loaded client-side rather than server-rendered for every room: a
  // six-room inspection would otherwise make six service-role round trips on
  // every page render, most of them for rooms with no evidence yet. Each fetch
  // re-proves authority server-side, so lazy loading costs no safety.
  const [aiViews, setAiViews] = useState<Record<string, RoomAiView>>({});

  const actionableRoomIds = view.rooms
    .filter((r) => r.scope === "SHARED" || r.isYours)
    .map((r) => r.id)
    .join(",");

  /** Pure fetch — returns the next map rather than setting state itself. */
  const loadAiViews = useCallback(async (): Promise<Record<string, RoomAiView> | null> => {
    if (!aiVisible || !actionableRoomIds) return null;
    const ids = actionableRoomIds.split(",");
    const loaded = await Promise.all(
      ids.map(async (id) => [id, await getRoomAiView(view.id, id)] as const),
    );
    return Object.fromEntries(
      loaded.filter((e): e is [string, RoomAiView] => e[1] !== null),
    );
  }, [aiVisible, actionableRoomIds, view.id]);

  /** Event-driven refresh, after an accept / reject / withdraw. */
  const refreshAi = useCallback(async () => {
    const next = await loadAiViews();
    if (next) setAiViews(next);
  }, [loadAiViews]);

  // Guarded against a stale write: an inspection whose rooms change while a
  // fetch is in flight must not have the old result land on top of the new one.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const next = await loadAiViews();
      if (alive && next) setAiViews(next);
    })();
    return () => { alive = false; };
  }, [loadAiViews]);

  // The supervisor is PURE and takes facts, not the DTO — so the dashboard
  // cannot accidentally teach it something the server did not say.
  const facts: RoomFacts[] = view.rooms.map((room) => {
    const ai = aiViews[room.id];
    return {
      inspectionRoomId: room.id,
      displayName: room.displayName,
      scope: room.scope,
      status: room.status,
      viewerMayAct: room.scope === "SHARED" || room.isYours,
      photoCount: ai?.summary.photoCount ?? 0,
      videoCount: ai?.summary.videoCount ?? 0,
      eligiblePhotoCount: ai?.summary.eligibleCount ?? 0,
      eligibleVideoCount: 0,
      run: ai?.run
        ? {
            status: ai.run.state,
            errorCode: null,
            outcomeUnknown: ai.run.state === "FAILED" && !ai.run.retryAllowed,
            inputsStale: ai.hasNewEvidence,
          }
        : null,
      pendingObservations: ai?.summary.pendingReviewCount ?? 0,
      limitedEvidenceObservations: ai?.summary.limitedEvidenceCount ?? 0,
      acceptedFindings: ai?.observations.filter((o) => o.acceptedFinding !== null).length ?? 0,
    };
  });
  const supervisor = superviseMoveIn({ rooms: facts, aiEnabled: aiVisible });

  const shared = view.rooms.filter((r) => r.scope === "SHARED");
  const priv = view.rooms.filter((r) => r.scope === "PRIVATE");
  const isLive = view.status === "IN_PROGRESS";

  // `null` until the first tick, so the first client render matches the server's
  // and hydration stays quiet. Until then we trust the server's snapshot — it was
  // resolved against the server clock moments ago — and from the first tick on,
  // the real clock is the only authority on whether the session is still alive.
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  // Liveness is DERIVED, never stored. A stored "expired" flag would be one more
  // thing that can disagree with the clock; this cannot drift, and an unparseable
  // expiry lands on `false` rather than granting capture.
  const expiresAtMs = session ? Date.parse(session.expiresAt) : Number.NaN;
  const sessionLive =
    session !== null &&
    (nowMs === null || (Number.isFinite(expiresAtMs) && expiresAtMs > nowMs));
  const minutesLeft =
    session === null
      ? 0
      : nowMs === null
        ? session.minutesRemaining
        : Math.max(0, Math.floor((expiresAtMs - nowMs) / 60_000));

  function run(roomId: string, fn: () => Promise<{ ok: boolean; message?: string }>) {
    setError(null);
    setBusyRoomId(roomId);
    startTransition(async () => {
      const res = await fn();
      setBusyRoomId(null);
      if (!res.ok) {
        setError(res.message ?? "That didn't work. Please try again.");
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="insp">
      <p className="insp__eyebrow">Move-In</p>
      <h1 className="insp__address">{view.propertyAddress}</h1>
      <p className="insp__window">
        {formatWindow(view.windowStartsAt, view.windowEndsAt)}
        {view.status !== "IN_PROGRESS" ? ` · ${STATUS_LABEL[view.status] ?? view.status}` : ""}
      </p>

      {aiVisible && (
        <section className="insp__ai-supervisor" aria-label="What to do next">
          <p className="insp__ai-next">{supervisor.nextAction.message}</p>

          {supervisor.attentionItems.length > 0 && (
            <>
              <h2 className="insp__section-title">Things to review</h2>
              <ul className="insp__ai-queue">
                {supervisor.attentionItems.map((item) => (
                  <li key={`${item.type}-${item.inspectionRoomId}`}>
                    {item.type === "REVIEW_AI_OBSERVATION" &&
                      `${item.count} ${item.count === 1 ? "suggestion" : "suggestions"} in the ${item.roomName.toLowerCase()}`}
                    {item.type === "ADD_CLEARER_EVIDENCE" &&
                      `The ${item.roomName.toLowerCase()} could use clearer evidence`}
                    {item.type === "ANALYSE_ROOM" &&
                      `The ${item.roomName.toLowerCase()} is ready for AI review`}
                    {item.type === "RETRY_ANALYSIS" &&
                      `AI review didn't finish in the ${item.roomName.toLowerCase()}`}
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* Deterministic. No model call. */}
          <p className="insp__ai-summary">
            {supervisor.summary.roomsDocumented} of {supervisor.summary.totalRooms} rooms documented
            {supervisor.summary.roomsAiReviewed > 0
              ? ` · ${supervisor.summary.roomsAiReviewed} AI reviewed` : ""}
            {supervisor.summary.observationsAwaitingReview > 0
              ? ` · ${supervisor.summary.observationsAwaitingReview} awaiting your review` : ""}
            {supervisor.summary.roomsWithLimitedEvidence > 0
              ? ` · ${supervisor.summary.roomsWithLimitedEvidence} could use clearer evidence` : ""}
          </p>
        </section>
      )}

      <section className="insp__progress" aria-label="Progress">
        <div className="insp__progress-head">
          <span className="insp__percent">{view.progress.percentComplete}%</span>
          <span className="insp__progress-meta">
            {view.progress.complete} of {view.progress.total} rooms done
            {view.progress.skipped > 0 ? ` · ${view.progress.skipped} skipped` : ""}
          </span>
        </div>
        <div
          className="insp__bar"
          role="progressbar"
          aria-valuenow={view.progress.percentComplete}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Rooms done"
        >
          <div
            className="insp__bar-fill"
            style={{ width: `${view.progress.percentComplete}%` }}
          />
        </div>
      </section>

      <section className="insp__section" aria-label="People">
        <h2 className="insp__section-title">People</h2>
        <ul className="insp__people">
          {view.participants.map((p) => (
            <li
              key={p.id}
              className={[
                "insp__person",
                p.role === "LEAD" ? "insp__person--lead" : "",
                p.status === "REVOKED" || p.status === "LEFT"
                  ? "insp__person--inactive"
                  : "",
              ].filter(Boolean).join(" ")}
            >
              {p.isYou ? "You" : "Housemate"}
              {p.role === "LEAD" ? " · Lead" : ""}
            </li>
          ))}
        </ul>
        {/* The growth loop. One renter documenting a five-person flat should
            become five people documenting it — the invite is the mechanism,
            and it lives here because this is where you notice you're alone. */}
        <InviteHousemates propertyId={view.propertyId} canManage={view.viewerCanManage} />
      </section>

      {/* A record that has not been opened for work yet.
          Every capture control is gated on IN_PROGRESS, and nothing used to
          move a new Move-In off DRAFT — so it listed its rooms and offered
          nothing, with no explanation, because the capture-off notice below is
          gated on the same flag. This is the way out, and it is also the way
          back in for anyone whose record was created before that was fixed. */}
      {!isLive && view.status !== "COMPLETED" && view.status !== "CANCELLED"
        && view.viewerCanManage && (
        <section className="insp__section" aria-label="Start documenting">
          <p className="insp__gate-note">
            This record isn&apos;t open for work yet. Starting it lets you and
            your housemates document rooms — nothing is recorded until you take
            a photo.
          </p>
          <PlayButton
            onClick={async () => {
              setBeginning(true);
              setBeginError(null);
              try {
                const res = await beginInspectionWork(view.id);
                if (!res.ok) setBeginError(res.message);
                else router.refresh();
              } catch (err) {
                // THE CATCH THIS WAS MISSING. A server action that REJECTS —
                // a module that fails to load, a stale action id after a
                // deploy, a network drop — never reaches the `!res.ok` branch,
                // so `try/finally` alone showed the spinner, cleared it, and
                // said nothing. That silence cost a live diagnosis: the real
                // fault was sharp failing to load, and the screen reported it
                // as nothing at all.
                //
                // The message is deliberately not the raw error: a renter
                // cannot act on a module name, and it may carry internals.
                // It goes to the console for whoever is looking.
                console.error("[move-in] begin failed:", err);
                setBeginError(
                  "Something went wrong opening this record. It's not something you did — please try again, and tell us if it keeps happening.",
                );
              } finally { setBeginning(false); }
            }}
            disabled={beginning}
          >
            {beginning ? "Opening\u2026" : "Start documenting"}
          </PlayButton>
          {beginError && <p role="alert" className="insp__gate-note">{beginError}</p>}
        </section>
      )}

      {/* Capture is a GLOBAL flag and the record is reachable before it is on.
          Say so plainly rather than rendering nothing: an empty space where the
          camera should be reads as a broken product, and a live-looking camera
          CTA that cannot work reads as a worse one. The rest of the record —
          rooms, participants, anything already captured — stays fully usable. */}
      {!captureEnabled && isLive && view.viewerParticipantId !== null && (
        <section className="insp__section" aria-label="Adding photos">
          <p className="insp__gate-note">
            Adding photos and walkthroughs isn&apos;t switched on yet. Everything
            else here works, and nothing you&apos;ve already added is affected.
          </p>
        </section>
      )}

      {captureEnabled && isLive && view.viewerParticipantId !== null && (
        <section className="insp__section" aria-label="Location">
          {sessionLive ? (
            <p className="insp__gate-ok">
              Capture session active · about {minutesLeft} min left
            </p>
          ) : (
            <>
              {needsRecheck && (
                <p className="insp__gate-note">
                  Your capture session has expired. Check your location again to
                  add more evidence to this room.
                </p>
              )}
              <LocationCheck
                inspectionId={view.id}
                onPassed={(s) => {
                  // Drop any room left selected from the previous session, so a
                  // fresh pass never re-opens a camera the user did not just ask
                  // for.
                  setCameraRoom(null);
                  setNeedsRecheck(false);
                  setSession(s);
                }}
              />
            </>
          )}
        </section>
      )}

      {sessionLive && cameraRoom && (
        <section className="insp__section" aria-label="Camera">
          {/* Keyed by room: switching rooms must MOUNT A NEW camera, not reuse
              this one. Without the key React keeps the previous instance and its
              still frame, so a photo of the kitchen would sit under the bathroom's
              name — the kind of mislabelled evidence this product cannot ship. */}
          <LiveCamera
            key={cameraRoom.id}
            roomName={cameraRoom.displayName}
            onClose={() => setCameraRoom(null)}
            inspectionId={view.id}
            inspectionRoomId={cameraRoom.id}
            captureSessionId={session!.id}
            // A saved photo does NOT advance the room. Media and room workflow
            // are separate: "one image = room complete" is a claim about
            // completeness that nobody has made.
            onSaved={() => router.refresh()}
          />
        </section>
      )}

      {shared.length > 0 && (
        <RoomSection
          aiVisible={aiVisible}
          aiViews={aiViews}
          inspectionId={view.id}
          onAiChanged={refreshAi}
          aiStateLabel={(id) => {
            const st = supervisor.roomStates.get(id);
            return st && st !== "NOT_READY" ? ROOM_AI_STATE_LABEL[st] : null;
          }}
          onCaptureMore={(room) => {
            // §12: a live session is required. If it has lapsed, send the
            // renter back through the proximity check rather than mounting a
            // camera the server would refuse to accept evidence from — and
            // never a gallery.
            if (sessionLive) { setNeedsRecheck(false); setCameraRoom(room); }
            else { setNeedsRecheck(true); }
          }}
          title="Shared spaces"
          rooms={shared}
          view={view}
          isLive={isLive}
          pending={pending}
          busyRoomId={busyRoomId}
          hasSession={sessionLive}
          onOpenCamera={setCameraRoom}
          onClaim={(id) => run(id, () => claimInspectionRoom(view.id, id))}
          onDone={(id) =>
            run(id, () => setInspectionRoomStatus(view.id, id, "COMPLETE"))
          }
          onRelease={(id) => run(id, () => releaseInspectionRoom(view.id, id))}
        />
      )}

      {priv.length > 0 && (
        <RoomSection
          aiVisible={aiVisible}
          aiViews={aiViews}
          inspectionId={view.id}
          onAiChanged={refreshAi}
          aiStateLabel={(id) => {
            const st = supervisor.roomStates.get(id);
            return st && st !== "NOT_READY" ? ROOM_AI_STATE_LABEL[st] : null;
          }}
          onCaptureMore={(room) => {
            // §12: a live session is required. If it has lapsed, send the
            // renter back through the proximity check rather than mounting a
            // camera the server would refuse to accept evidence from — and
            // never a gallery.
            if (sessionLive) { setNeedsRecheck(false); setCameraRoom(room); }
            else { setNeedsRecheck(true); }
          }}
          title="Private spaces"
          rooms={priv}
          view={view}
          isLive={isLive}
          pending={pending}
          busyRoomId={busyRoomId}
          hasSession={sessionLive}
          onOpenCamera={setCameraRoom}
          onClaim={(id) => run(id, () => claimInspectionRoom(view.id, id))}
          onDone={(id) =>
            run(id, () => setInspectionRoomStatus(view.id, id, "COMPLETE"))
          }
          onRelease={(id) => run(id, () => releaseInspectionRoom(view.id, id))}
        />
      )}

      {error && (
        <p className="insp__error" role="alert">
          {error}
        </p>
      )}

      <p className="insp__note">
        Starting a room lets your housemates see who is working where, so two of
        you don&rsquo;t do the same room twice. Photos come next — nothing is
        recorded yet.
      </p>
    </div>
  );
}

function RoomSection({
  title,
  rooms,
  view,
  isLive,
  pending,
  busyRoomId,
  hasSession,
  onOpenCamera,
  onClaim,
  onDone,
  onRelease,
  aiVisible,
  aiViews,
  inspectionId,
  onAiChanged,
  aiStateLabel,
  onCaptureMore,
}: {
  title: string;
  rooms: InspectionView["rooms"];
  view: InspectionView;
  isLive: boolean;
  pending: boolean;
  busyRoomId: string | null;
  hasSession: boolean;
  onOpenCamera: (room: InspectionView["rooms"][number]) => void;
  onClaim: (id: string) => void;
  onDone: (id: string) => void;
  onRelease: (id: string) => void;
  aiVisible: boolean;
  aiViews: Record<string, RoomAiView>;
  inspectionId: string;
  onAiChanged: () => void;
  aiStateLabel: (inspectionRoomId: string) => string | null;
  onCaptureMore: (room: InspectionView["rooms"][number]) => void;
}) {
  return (
    <section className="insp__section" aria-label={title}>
      <h2 className="insp__section-title">{title}</h2>
      <ul className="insp__rooms">
        {rooms.map((room) => {
          const mine = room.claimedByParticipantId === view.viewerParticipantId
            && room.claimedByParticipantId !== null;
          const heldByOther =
            room.claimedByParticipantId !== null && !mine;
          const canAct =
            isLive &&
            view.viewerParticipantId !== null &&
            (room.scope === "SHARED" || room.isYours) &&
            room.status !== "COMPLETE" &&
            room.status !== "SKIPPED";
          const busy = pending && busyRoomId === room.id;

          return (
            <li
              key={room.id}
              className={[
                "insp__room",
                room.isYours ? "insp__room--yours" : "",
              ].filter(Boolean).join(" ")}
            >
              <div>
                <p className="insp__room-name">{room.displayName}</p>
                <p className="insp__room-meta">
                  <span className={`insp__status insp__status--${room.status}`}>
                    {STATUS_LABEL[room.status] ?? room.status}
                  </span>
                  {room.scope === "PRIVATE" && room.isYours ? " · Your room" : ""}
                  {room.scope === "PRIVATE" && !room.isYours
                    ? " · Housemate's room"
                    : ""}
                  {heldByOther ? " · Someone's on it" : ""}
                  {aiVisible && aiStateLabel(room.id)
                    ? ` · ${aiStateLabel(room.id)}` : ""}
                </p>
              </div>

              <div className="insp__room-action">
                {canAct && !mine && !heldByOther && (
                  <PlayButton
                    onClick={() => onClaim(room.id)}
                    disabled={busy}
                    size="small"
                  >
                    {busy ? "…" : "Start"}
                  </PlayButton>
                )}
                {canAct && mine && hasSession && (
                  <PlayButton onClick={() => onOpenCamera(room)} size="small">
                    Camera
                  </PlayButton>
                )}
                {canAct && mine && (
                  <>
                    <PlayButton
                      onClick={() => onDone(room.id)}
                      disabled={busy}
                      size="small"
                    >
                      {busy ? "…" : "Done"}
                    </PlayButton>
                    <button
                      type="button"
                      className="play-link"
                      onClick={() => onRelease(room.id)}
                      disabled={busy}
                    >
                      Release
                    </button>
                  </>
                )}
              </div>

              {/* Only for rooms this viewer may act on. A housemate's private
                  room never renders a panel, and the server would refuse it
                  anyway — getRoomAiView returns null for anyone else. */}
              {aiVisible && canAct && aiViews[room.id] && (
                <RoomAiPanel
                  inspectionId={inspectionId}
                  inspectionRoomId={room.id}
                  roomName={room.displayName}
                  initialView={aiViews[room.id]}
                  onCaptureMore={() => onCaptureMore(room)}
                  onChanged={onAiChanged}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
