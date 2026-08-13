"use client";

// Live camera and the photo-evidence commit.
//
// ── NOTHING IS SAVED UNTIL "USE PHOTO" ────────────────────────────────────
// A still frame lives in browser memory as a Blob. No media row and no storage
// object exist until the user chooses to keep it, so repeated retakes cost
// nothing and leave no abandoned records behind.
//
// ── THE STATES ARE SEPARATE ON PURPOSE ────────────────────────────────────
// Authorising / Uploading / Finalising / Saved are distinct because their
// failures are distinct. If bytes reached storage but the commit failed, saying
// "upload failed" would be a lie the user acts on — they would retake a photo
// that already arrived. Finalisation, which inspects what is actually stored, is
// the only thing allowed to declare that the bytes never made it.
//
// ── LIVE ONLY ─────────────────────────────────────────────────────────────
// getUserMedia and nothing else. There is no <input type="file"> here and there
// must never be: a gallery image could have been taken anywhere at any time,
// which would void the proximity gate that just ran. The frame is drawn through
// a canvas, so it carries no EXIF — no GPS, no device serial, no original
// timestamp. Location provenance lives in the database, never in the pixels.

import { useCallback, useEffect, useRef, useState } from "react";
import { PlayButton } from "@/components/ui/play/PlayButton";
import {
  browserCameraProvider,
  captureStillFrame,
  type CameraProvider,
} from "@/lib/browser/camera";
import { supabaseBrowser } from "@/lib/supabase/client";
import {
  finalizePropertyPhoto,
  requestPhotoUploadAuthorization,
  type PropertyPhotoView,
} from "@/app/property/media-actions";

/**
 * The save pipeline, as the user experiences it.
 *
 * Kept as distinct states rather than one "Saving..." on purpose: the failure
 * modes are genuinely different, and collapsing them would make us tell people
 * their photo was lost when the bytes are actually sitting safely in storage.
 */
type SaveState =
  | { phase: "idle" }
  | { phase: "authorising" }
  | { phase: "uploading" }
  | { phase: "finalising" }
  | { phase: "saved" }
  /** Bytes never reached storage — retrying is clean. */
  | { phase: "upload-failed"; message: string }
  /** Bytes ARE stored; only the commit failed. Never say "upload failed" here. */
  | { phase: "finalise-failed"; message: string };

interface Props {
  roomName: string;
  onClose: () => void;
  inspectionId: string;
  inspectionRoomId: string;
  captureSessionId: string;
  /** Called once evidence is committed, so the room can show it. */
  onSaved?: (photo: PropertyPhotoView) => void;
  /** Injectable for tests; production uses the browser provider. */
  provider?: CameraProvider;
}

export function LiveCamera({
  roomName,
  onClose,
  inspectionId,
  inspectionRoomId,
  captureSessionId,
  onSaved,
  provider = browserCameraProvider,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  /**
   * Bumped by every teardown. `getUserMedia` and `toBlob` are both async, so a
   * close, an unmount or a tab-hide can land BETWEEN the request and its result.
   * Whoever started that work snapshots this counter and, on resuming, checks it
   * is still current — otherwise the result belongs to a session that has already
   * been released and must be thrown away rather than installed.
   *
   * Without this, `streamRef.current = res.stream` after a teardown re-attaches a
   * LIVE camera to a component nobody can see and nothing will ever stop again:
   * the recording indicator stays lit until the tab is closed.
   */
  const generationRef = useRef(0);
  /** Guards a second tap while the first `open()` is still resolving. */
  const openingRef = useRef(false);

  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ phase: "idle" });

  /**
   * The captured frame and the identity of the ATTEMPT to save it.
   *
   * The key is minted with the frame and survives retries, so a double tap or a
   * retry after a lost response resolves to the SAME media row rather than a
   * second piece of evidence. A retake mints a new one, because that genuinely
   * is a different photograph.
   */
  const blobRef = useRef<Blob | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  /** Set once authorisation succeeds, so a failed finalise can be retried. */
  const mediaIdRef = useRef<string | null>(null);
  /**
   * The saved photo as SERVED BACK by Accqui — a short-lived signed read URL,
   * not the local blob. Showing the server's copy is the honest confirmation:
   * it proves the bytes are stored and readable, where the local preview would
   * look identical whether or not anything was saved.
   */
  const [savedUrl, setSavedUrl] = useState<string | null>(null);

  /**
   * Release everything. Called from every exit path — explicit close, unmount,
   * navigation, tab hide. A camera left running keeps the device indicator lit
   * and is a privacy problem regardless of whether anything is being recorded.
   */
  const teardown = useCallback(() => {
    generationRef.current += 1;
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
    setPreviewUrl(null);
    setSavedUrl(null);
    setSave({ phase: "idle" });
    setOpen(false);
  }, [provider]);

  // Unmount + navigation + tab-hide all release the camera.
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
    if (openingRef.current) return;
    setError(null);
    if (!provider.isSupported()) {
      setError("This browser can't open the camera. Try Safari or Chrome on your phone.");
      return;
    }
    openingRef.current = true;
    const generation = generationRef.current;
    try {
      const res = await provider.open();
      if (!res.ok) {
        setError(
          res.kind === "PERMISSION_DENIED"
            ? "Accqui needs camera access to document the room. You can allow it in your browser settings and try again."
            : res.kind === "NO_CAMERA"
              ? "We couldn't find a camera on this device."
              : res.kind === "IN_USE"
                ? "Another app is using the camera. Close it and try again."
                : "We couldn't open the camera just then. Try again in a moment.",
        );
        return;
      }
      // Torn down while the permission prompt / camera warm-up was resolving.
      // The stream is live RIGHT NOW, so stop it here — teardown already ran and
      // will not run again for this stream.
      if (generation !== generationRef.current) {
        provider.stop(res.stream);
        return;
      }
      streamRef.current = res.stream;
      if (videoRef.current) {
        videoRef.current.srcObject = res.stream;
        await videoRef.current.play().catch(() => {
          /* autoplay refusal is not fatal — the user can tap the video */
        });
      }
      setOpen(true);
    } finally {
      openingRef.current = false;
    }
  }

  async function takeFrame() {
    if (!videoRef.current) return;
    const generation = generationRef.current;
    const blob = await captureStillFrame(videoRef.current);
    if (!blob) {
      setError("We couldn't take that frame. Try again.");
      return;
    }
    // Torn down mid-encode. Registering the URL now would outlive the teardown
    // that was supposed to revoke it, leaving the frame reachable in memory.
    if (generation !== generationRef.current) return;
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const url = URL.createObjectURL(blob);
    previewUrlRef.current = url;
    // Held in memory only. NOTHING is created server-side until "Use photo" —
    // repeated retakes must not litter the database with abandoned rows.
    blobRef.current = blob;
    idempotencyKeyRef.current = crypto.randomUUID();
    mediaIdRef.current = null;
    setSave({ phase: "idle" });
    setPreviewUrl(url);
  }

  function retake() {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    // A retake is a different photograph, so it gets a different identity.
    blobRef.current = null;
    idempotencyKeyRef.current = null;
    mediaIdRef.current = null;
    setSavedUrl(null);
    setSave({ phase: "idle" });
    setPreviewUrl(null);
  }

  /**
   * Commit the frame: authorise → upload bytes → finalise.
   *
   * Safe to call again after any failure. Authorisation is idempotent on the
   * key, so a retry re-authorises the SAME media row, and finalisation is
   * idempotent on a committed row.
   */
  async function usePhoto() {
    const blob = blobRef.current;
    const key = idempotencyKeyRef.current;
    if (!blob || !key) return;
    // Guard the double tap before any request goes out.
    if (save.phase !== "idle" && save.phase !== "upload-failed" && save.phase !== "finalise-failed") {
      return;
    }

    const generation = generationRef.current;
    const clientCapturedAt = new Date().toISOString();

    try {
      // Authorise and upload only if we do not already have a media row. On a
      // retry we go straight to finalisation, which inspects what is actually in
      // storage — re-PUTting bytes that already landed just gets refused.
      if (!mediaIdRef.current) {
        setSave({ phase: "authorising" });
        const auth = await requestPhotoUploadAuthorization({
          inspectionId,
          inspectionRoomId,
          captureSessionId,
          idempotencyKey: key,
          clientCapturedAt,
        });
        if (generation !== generationRef.current) return;
        if (!auth.ok) {
          setSave({ phase: "upload-failed", message: auth.message });
          return;
        }
        mediaIdRef.current = auth.authorization.mediaId;

        setSave({ phase: "uploading" });
        const { error: upErr } = await supabaseBrowser()
          .storage.from(auth.authorization.bucket)
          .uploadToSignedUrl(auth.authorization.path, auth.authorization.token, blob, {
            contentType: "image/jpeg",
          });
        if (generation !== generationRef.current) return;
        // A PUT error is NOT a reason to stop.
        //
        // The commonest cause of a retry is a lost response: the bytes landed,
        // the client never heard back. On the retry the object already exists
        // and the token carries no upsert, so storage refuses — and if we bailed
        // here we would tell the user "couldn't be uploaded" about a photo that
        // is sitting safely in storage, forever, on every retry.
        //
        // Finalisation is the arbiter: it looks at what is ACTUALLY stored. Let
        // it decide, and only call this an upload failure if it reports the
        // object genuinely missing.
        if (upErr) {
          console.warn("[property-media] upload PUT reported an error; letting finalisation arbitrate");
        }
      }

      setSave({ phase: "finalising" });
      const done = await finalizePropertyPhoto(mediaIdRef.current!);
      if (generation !== generationRef.current) return;
      if (!done.ok) {
        // Only OBJECT_MISSING means the bytes never arrived. Everything else
        // happened AFTER storage had them, and must not be called an upload
        // failure.
        const bytesNeverArrived = done.code === "OBJECT_MISSING";
        if (bytesNeverArrived) {
          // Let the next tap re-authorise and re-PUT. The idempotency key is
          // unchanged, so it resolves to the SAME media row rather than a second
          // piece of evidence.
          mediaIdRef.current = null;
        }
        setSave({
          phase: bytesNeverArrived || done.code === "WINDOW_CLOSED" ? "upload-failed" : "finalise-failed",
          message: done.message,
        });
        return;
      }
      setSavedUrl(done.photo.thumbnailUrl);

      setSave({ phase: "saved" });
      onSaved?.(done.photo);
    } catch {
      if (generation !== generationRef.current) return;
      setSave({ phase: "finalise-failed", message: "Your photo reached Accqui, but we couldn't finish saving it." });
    }
  }

  return (
    <div className="insp__camera">
      <h3 className="insp__gate-title">{roomName}</h3>

      {!open && (
        <>
          <p className="insp__gate-body">
            The camera opens here in Accqui — photos are taken live, not chosen
            from your gallery.
          </p>
          <PlayButton onClick={openCamera}>Open camera</PlayButton>
        </>
      )}

      <div hidden={!open}>
        {/* Kept mounted so the ref exists before play() is called. */}
        <video
          ref={videoRef}
          className="insp__camera-video"
          playsInline
          muted
          autoPlay
          aria-label={`Live camera preview for ${roomName}`}
        />

        {previewUrl ? (
          <>
            {/* Transient object URL, browser-memory only — never uploaded.
                next/image would add no value for a blob: URL that never leaves
                the tab. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={savedUrl ?? previewUrl}
              alt={
                savedUrl
                  ? `Saved photo of ${roomName}`
                  : `Still frame from ${roomName}`
              }
              className="insp__camera-still"
            />
            {save.phase === "saved" ? (
              // Factual, and no more than that. It records what happened; it
              // makes no claim about what the photograph proves.
              <p className="insp__note">Photo added to this room.</p>
            ) : save.phase === "idle" ? (
              <p className="insp__note">This photo isn&rsquo;t saved yet.</p>
            ) : save.phase === "authorising" ? (
              <p className="insp__note">Authorising…</p>
            ) : save.phase === "uploading" ? (
              <p className="insp__note">Uploading…</p>
            ) : save.phase === "finalising" ? (
              <p className="insp__note">Finalising…</p>
            ) : (
              <p className="insp__error" role="alert">
                {save.message}
              </p>
            )}

            <div className="insp__camera-actions">
              {save.phase === "saved" ? (
                <PlayButton onClick={retake} size="small">
                  Take another
                </PlayButton>
              ) : (
                <>
                  <PlayButton
                    onClick={retake}
                    size="small"
                    disabled={
                      save.phase === "authorising" ||
                      save.phase === "uploading" ||
                      save.phase === "finalising"
                    }
                  >
                    Retake
                  </PlayButton>
                  <PlayButton
                    onClick={usePhoto}
                    disabled={
                      save.phase === "authorising" ||
                      save.phase === "uploading" ||
                      save.phase === "finalising"
                    }
                  >
                    {save.phase === "upload-failed" || save.phase === "finalise-failed"
                      ? "Try again"
                      : "Use photo"}
                  </PlayButton>
                </>
              )}
            </div>
          </>
        ) : (
          <div className="insp__camera-actions">
            <PlayButton onClick={takeFrame}>Take photo</PlayButton>
          </div>
        )}

        <button
          type="button"
          className="play-link"
          onClick={() => {
            teardown();
            onClose();
          }}
        >
          Close camera
        </button>
      </div>

      {error && (
        <p className="insp__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
