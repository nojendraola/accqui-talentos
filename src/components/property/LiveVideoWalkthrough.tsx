"use client";

// Room walkthrough recorder — live capture only.
//
// ── LIVE ONLY, AND NO MICROPHONE ──────────────────────────────────────────
// `getUserMedia` + `MediaRecorder`, sharing the camera provider with the still
// camera so there is one lifecycle to get right rather than two. Audio is off:
// the shared constraints request `audio: false`, so a microphone is never opened
// and conversations inside somebody's home are never captured. The server probes
// stored bytes for an audio track anyway, because a determined caller can drive
// the signed upload by hand.
//
// There is no `<input type="file">`, no gallery and no drop zone. A browser that
// cannot record is told so plainly and pointed at photos — a fallback that
// accepted an existing file would let a recording made anywhere, at any time,
// enter the evidence pipeline, which is exactly what the proximity gate exists
// to prevent.
//
// ── NOTHING IS CREATED UNTIL "USE WALKTHROUGH" ────────────────────────────
// Chunks become one Blob and a local preview URL. No media row and no storage
// object exist until the user keeps it, so retakes cost nothing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlayButton } from "@/components/ui/play/PlayButton";
import { browserCameraProvider, type CameraProvider } from "@/lib/browser/camera";
import { supabaseBrowser } from "@/lib/supabase/client";
import {
  finalizePropertyVideo,
  requestPropertyVideoUpload,
  type PropertyVideoView,
} from "@/app/property/video-actions";
import {
  PROPERTY_VIDEO_MAX_DURATION_SECONDS,
  PROPERTY_VIDEO_MIN_DURATION_SECONDS,
  canStartWalkthrough,
  resolveRecorderSupport,
} from "@/lib/property/video";
import { roomGuidance } from "@/lib/property/room-guidance";

type Phase =
  | "IDLE"
  | "READY"
  | "RECORDING"
  | "PREVIEW"
  | "AUTHORISING"
  | "UPLOADING"
  | "FINALISING"
  | "SAVED"
  /** Bytes never reached storage — retrying is clean. */
  | "UPLOAD_FAILED"
  /** Bytes ARE stored; only the commit failed. Never say "upload failed" here. */
  | "PROCESS_FAILED"
  | "UNSUPPORTED";

interface Props {
  roomName: string;
  roomType: string | null;
  inspectionId: string;
  inspectionRoomId: string;
  captureSessionId: string;
  /** Server-resolved session expiry, for the headroom rule. */
  sessionExpiresAt: string;
  onClose: () => void;
  onSaved?: (video: PropertyVideoView) => void;
  onNeedsLocationRecheck?: () => void;
  provider?: CameraProvider;
}

export function LiveVideoWalkthrough({
  roomName,
  roomType,
  inspectionId,
  inspectionRoomId,
  captureSessionId,
  sessionExpiresAt,
  onClose,
  onSaved,
  onNeedsLocationRecheck,
  provider = browserCameraProvider,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const previewUrlRef = useRef<string | null>(null);
  const blobRef = useRef<Blob | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const mediaIdRef = useRef<string | null>(null);
  const startedAtRef = useRef<string | null>(null);
  /** Bumped by teardown; async work checks it before installing a result. */
  const generationRef = useRef(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [phase, setPhase] = useState<Phase>("IDLE");
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [savedUrl, setSavedUrl] = useState<string | null>(null);

  const guidance = useMemo(() => roomGuidance(roomType, roomName), [roomType, roomName]);

  // Format support is decided ONCE, from a server-approved list. The browser
  // does not get to propose a format of its own.
  const support = useMemo(
    () =>
      resolveRecorderSupport(
        typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined"
          ? (m: string) => window.MediaRecorder.isTypeSupported(m)
          : null,
      ),
    [],
  );

  const stopTimer = () => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  };

  /**
   * Release everything. Every exit path runs this — a camera or recorder left
   * running keeps the device indicator lit inside someone's home.
   */
  const teardown = useCallback(() => {
    generationRef.current += 1;
    stopTimer();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        /* already stopping */
      }
    }
    recorderRef.current = null;
    chunksRef.current = [];
    if (streamRef.current) {
      provider.stop(streamRef.current);
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    blobRef.current = null;
    idempotencyKeyRef.current = null;
    mediaIdRef.current = null;
    startedAtRef.current = null;
    setPreviewUrl(null);
    setSavedUrl(null);
    setElapsed(0);
    setPhase("IDLE");
  }, [provider]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") teardown();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", teardown);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", teardown);
      teardown();
    };
  }, [teardown]);

  async function openCamera() {
    setError(null);
    if (!support.supported) {
      setPhase("UNSUPPORTED");
      return;
    }
    // THE HEADROOM RULE. Checked before the camera opens, so nobody records a
    // walkthrough that could never be committed — the worst moment to discover
    // that is at the end, in a room they have already left.
    const start = canStartWalkthrough(
      { status: "ACTIVE", expiresAt: sessionExpiresAt },
      new Date(),
    );
    if (!start.ok) {
      setError("Check your location again before starting this walkthrough.");
      onNeedsLocationRecheck?.();
      return;
    }
    if (!provider.isSupported()) {
      setPhase("UNSUPPORTED");
      return;
    }

    const generation = generationRef.current;
    const res = await provider.open();
    if (generation !== generationRef.current) {
      if (res.ok) provider.stop(res.stream);
      return;
    }
    if (!res.ok) {
      setError(
        res.kind === "PERMISSION_DENIED"
          ? "Accqui needs camera access to record the room. You can allow it in your browser settings and try again."
          : res.kind === "NO_CAMERA"
            ? "We couldn't find a camera on this device."
            : res.kind === "IN_USE"
              ? "Another app is using the camera. Close it and try again."
              : "We couldn't open the camera just then. Try again in a moment.",
      );
      return;
    }
    streamRef.current = res.stream;
    if (videoRef.current) {
      videoRef.current.srcObject = res.stream;
      await videoRef.current.play().catch(() => {});
    }
    setPhase("READY");
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream || !support.supported) return;
    // Re-check headroom at the actual moment of recording, not just at open.
    const start = canStartWalkthrough({ status: "ACTIVE", expiresAt: sessionExpiresAt }, new Date());
    if (!start.ok) {
      setError("Check your location again before starting this walkthrough.");
      onNeedsLocationRecheck?.();
      return;
    }

    chunksRef.current = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType: support.mimeType });
    } catch {
      setPhase("UNSUPPORTED");
      return;
    }
    recorderRef.current = recorder;
    startedAtRef.current = new Date().toISOString();

    recorder.ondataavailable = (e) => {
      // Chunks accumulate into ONE walkthrough. A media row per chunk would turn
      // a single recording into a pile of unrelated evidence.
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      stopTimer();
      const generation = generationRef.current;
      const blob = new Blob(chunksRef.current, { type: support.mimeType });
      chunksRef.current = [];
      if (generation !== generationRef.current || blob.size === 0) return;
      blobRef.current = blob;
      idempotencyKeyRef.current = crypto.randomUUID();
      mediaIdRef.current = null;
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setPreviewUrl(url);
      setPhase("PREVIEW");
    };

    recorder.start(1000);
    setElapsed(0);
    setPhase("RECORDING");
    tickRef.current = setInterval(() => {
      setElapsed((prev) => {
        const next = prev + 1;
        // Hard stop at the maximum. The server independently probes the stored
        // duration, so this is a courtesy, not the control.
        if (next >= PROPERTY_VIDEO_MAX_DURATION_SECONDS) finishRecording();
        return next;
      });
    }, 1000);
  }

  function finishRecording() {
    stopTimer();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        /* already stopped */
      }
    }
    if (streamRef.current) {
      provider.stop(streamRef.current);
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function retake() {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    blobRef.current = null;
    idempotencyKeyRef.current = null;
    mediaIdRef.current = null;
    startedAtRef.current = null;
    setPreviewUrl(null);
    setSavedUrl(null);
    setElapsed(0);
    setError(null);
    setPhase("IDLE");
  }

  /** Commit: authorise → upload → finalise. Safe to call again after failure. */
  async function useWalkthrough() {
    const blob = blobRef.current;
    const key = idempotencyKeyRef.current;
    if (!blob || !key || !support.supported) return;
    if (phase === "AUTHORISING" || phase === "UPLOADING" || phase === "FINALISING") return;

    const generation = generationRef.current;
    try {
      if (!mediaIdRef.current) {
        setPhase("AUTHORISING");
        const auth = await requestPropertyVideoUpload({
          inspectionId,
          inspectionRoomId,
          captureSessionId,
          idempotencyKey: key,
          recordingMimeType: support.mimeType,
          // For video this means RECORDING START; duration gives the end.
          clientCapturedAt: startedAtRef.current ?? new Date().toISOString(),
        });
        if (generation !== generationRef.current) return;
        if (!auth.ok) {
          setError(auth.message);
          setPhase("UPLOAD_FAILED");
          return;
        }
        // A retry after a lost response: the bytes are already stored, so skip
        // straight to finalisation rather than re-PUTting something storage will
        // refuse.
        if ("alreadyUploaded" in auth) {
          mediaIdRef.current = auth.mediaId;
        } else {
        mediaIdRef.current = auth.authorization.mediaId;

        setPhase("UPLOADING");
        const { error: upErr } = await supabaseBrowser()
          .storage.from(auth.authorization.bucket)
          .uploadToSignedUrl(auth.authorization.path, auth.authorization.token, blob, {
            contentType: auth.authorization.contentType,
          });
        if (generation !== generationRef.current) return;
        // A PUT error is not conclusive: the commonest retry cause is a lost
        // response, where the bytes landed and the token now refuses a second
        // write. Finalisation inspects what is actually stored and decides.
        if (upErr) {
          console.warn("[property-video] upload PUT errored; letting finalisation arbitrate");
        }
        }
      }

      setPhase("FINALISING");
      const done = await finalizePropertyVideo(mediaIdRef.current!);
      if (generation !== generationRef.current) return;
      if (!done.ok) {
        const neverArrived = done.code === "OBJECT_MISSING";
        if (neverArrived) mediaIdRef.current = null;
        setError(done.message);
        setPhase(neverArrived || done.code === "WINDOW_CLOSED" ? "UPLOAD_FAILED" : "PROCESS_FAILED");
        return;
      }
      setSavedUrl(done.video.playbackUrl);
      setPhase("SAVED");
      onSaved?.(done.video);
    } catch {
      if (generation !== generationRef.current) return;
      setError("Your walkthrough reached Accqui, but we couldn't finish processing it.");
      setPhase("PROCESS_FAILED");
    }
  }

  const busy = phase === "AUTHORISING" || phase === "UPLOADING" || phase === "FINALISING";
  const tooShort = elapsed < PROPERTY_VIDEO_MIN_DURATION_SECONDS;
  const mmss = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  if (!support.supported || phase === "UNSUPPORTED") {
    return (
      <div className="insp__camera">
        <h3 className="insp__gate-title">{guidance.title}</h3>
        <p className="insp__gate-body">
          Live video recording isn&rsquo;t supported in this browser yet. You can continue with
          photos.
        </p>
        <button type="button" className="play-link" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }

  return (
    <div className="insp__camera">
      <h3 className="insp__gate-title">{guidance.title}</h3>

      {phase === "IDLE" && (
        <>
          <p className="insp__gate-body">{guidance.instruction}</p>
          <ul className="insp__guidance">
            {guidance.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="insp__note">
            Video only — Accqui walkthroughs don&rsquo;t record sound.
          </p>
          <PlayButton onClick={openCamera}>Start walkthrough</PlayButton>
        </>
      )}

      <div hidden={phase !== "READY" && phase !== "RECORDING"}>
        <video
          ref={videoRef}
          className="insp__camera-video"
          playsInline
          muted
          autoPlay
          aria-label={`Live camera for ${roomName}`}
        />
        {phase === "RECORDING" && (
          <p className="insp__note" role="status">
            <span aria-hidden="true">● </span>
            Recording {mmss}
            {tooShort ? " · keep going a little longer" : ""}
          </p>
        )}
        <div className="insp__camera-actions">
          {phase === "READY" ? (
            <PlayButton onClick={startRecording}>Record</PlayButton>
          ) : (
            <PlayButton onClick={finishRecording} disabled={tooShort}>
              Finish
            </PlayButton>
          )}
        </div>
      </div>

      {(phase === "PREVIEW" ||
        busy ||
        phase === "SAVED" ||
        phase === "UPLOAD_FAILED" ||
        phase === "PROCESS_FAILED") && (
        <>
          <video
            key={savedUrl ?? previewUrl ?? "preview"}
            src={savedUrl ?? previewUrl ?? undefined}
            className="insp__camera-still"
            controls
            playsInline
            preload="metadata"
            aria-label={
              savedUrl ? `Saved walkthrough of ${roomName}` : `Walkthrough preview for ${roomName}`
            }
          />

          {phase === "SAVED" ? (
            <p className="insp__note">Walkthrough added to this room.</p>
          ) : phase === "PREVIEW" ? (
            <p className="insp__note">This walkthrough isn&rsquo;t saved yet.</p>
          ) : phase === "AUTHORISING" ? (
            <p className="insp__note">Authorising…</p>
          ) : phase === "UPLOADING" ? (
            <p className="insp__note">Uploading…</p>
          ) : phase === "FINALISING" ? (
            <p className="insp__note">Finalising…</p>
          ) : (
            <p className="insp__error" role="alert">
              {error}
            </p>
          )}

          <div className="insp__camera-actions">
            {phase === "SAVED" ? (
              <PlayButton onClick={retake} size="small">
                Record another
              </PlayButton>
            ) : (
              <>
                <PlayButton onClick={retake} size="small" disabled={busy}>
                  Retake
                </PlayButton>
                <PlayButton onClick={useWalkthrough} disabled={busy}>
                  {phase === "UPLOAD_FAILED" || phase === "PROCESS_FAILED"
                    ? "Try again"
                    : "Use walkthrough"}
                </PlayButton>
              </>
            )}
          </div>
        </>
      )}

      {error && phase !== "UPLOAD_FAILED" && phase !== "PROCESS_FAILED" && (
        <p className="insp__error" role="alert">
          {error}
        </p>
      )}

      <button
        type="button"
        className="play-link"
        onClick={() => {
          teardown();
          onClose();
        }}
      >
        Close
      </button>
    </div>
  );
}
