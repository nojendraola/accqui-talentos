"use client";

// MediaCapture — record or upload an audio/video submission, Mission style.
// Reused by Step 3 (optional evidence) and the Step 6 agent (the prompted
// audio/video answer).
//
// Two tabs (per founder decision, support both):
//   • "Record now"   — capture with the browser MediaRecorder API, preview, confirm
//   • "Upload file"  — pick an existing file, validated against UPLOAD_LIMITS
//
// Uploads go to the audio-submissions / video-submissions bucket under the
// applicant id folder (`<applicantId>/<mode>-<ts>.<ext>`), then a row is written
// to `uploads` with kind = mode. Anonymous-flow note: the public application has
// no auth session yet, so we upload directly from the browser; the orchestrator
// is adding the storage policy that permits this anonymous insert.

import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { recordUpload } from "@/app/join/apply/draft-actions";
import {
  createRecruitmentUploadAuthorization,
  observeRecruitmentUpload,
} from "@/app/join/apply/voice-actions";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";

type Tab = "record" | "upload";

type Status =
  | { phase: "idle" }
  | { phase: "recording" }
  | { phase: "preview" } // recorded blob captured, awaiting confirm/redo
  | { phase: "uploading" }
  | { phase: "done"; filename: string }
  | { phase: "error"; message: string };

// MediaRecorder mime fallback chain.
// Chrome/Firefox produce WebM; Safari (esp. iOS) only supports MP4/H.264.
// We probe in order and use the first the browser can record. The chosen
// container also decides the upload file extension below.
const AUDIO_MIME_CANDIDATES = ["audio/webm", "audio/mp4", "audio/ogg"];
const VIDEO_MIME_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4", // Safari fallback
];

function pickMimeType(candidates: string[]): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return candidates.find((c) => MediaRecorder.isTypeSupported(c));
}

// Map a recorder mime type to a file extension for the storage path.
function extForMime(mime: string): string {
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("ogg")) return "ogg";
  return "webm"; // WebM is the default container on Chrome/Firefox
}

function fmtTime(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function prettyBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

export function MediaCapture(props: {
  applicantId: string;
  mode: "audio" | "video";
  label: string;
  helper?: string;
}) {
  const { mode } = props;
  const limits = mode === "audio" ? UPLOAD_LIMITS.audio : UPLOAD_LIMITS.video;
  const maxDurationSec = limits.maxDurationSec;
  const kind: "audio" | "video" = mode; // upload_kind enum value

  const [tab, setTab] = useState<Tab>("record");
  const [status, setStatus] = useState<Status>({ phase: "idle" });
  const [elapsed, setElapsed] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Refs for the recording machinery (not rendered, so kept off state).
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const recordedBlobRef = useRef<Blob | null>(null);
  const recordedMimeRef = useRef<string>("");
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Stop the timer and release the camera/mic.
  function teardownStream() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }

  // Clean up on unmount: stop tracks and revoke the preview object URL.
  useEffect(() => {
    return () => {
      teardownStream();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // previewUrl intentionally read at cleanup time only; we keep deps minimal
    // to avoid re-running teardown on every preview swap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startRecording() {
    const mimeType =
      mode === "audio" ? pickMimeType(AUDIO_MIME_CANDIDATES) : pickMimeType(VIDEO_MIME_CANDIDATES);

    if (typeof MediaRecorder === "undefined" || !mimeType) {
      // Recording unsupported in this browser — nudge to the upload tab.
      setTab("upload");
      setStatus({
        phase: "error",
        message: "Recording isn't supported in this browser. Upload a file instead.",
      });
      return;
    }

    try {
      const constraints: MediaStreamConstraints =
        mode === "audio" ? { audio: true } : { audio: true, video: true };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      const recorder = new MediaRecorder(stream, { mimeType });
      recordedMimeRef.current = mimeType;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        recordedBlobRef.current = blob;
        const url = URL.createObjectURL(blob);
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
        teardownStream();
        setStatus({ phase: "preview" });
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setElapsed(0);
      setStatus({ phase: "recording" });

      // Live timer; auto-stop at the max duration.
      timerRef.current = setInterval(() => {
        setElapsed((prev) => {
          const next = prev + 1;
          if (next >= maxDurationSec) stopRecording();
          return next;
        });
      }, 1000);
    } catch {
      // Permission denied (or no device) — fall back to the upload tab gracefully.
      teardownStream();
      setTab("upload");
      setStatus({
        phase: "error",
        message:
          "We couldn't access your microphone/camera. You can upload a file instead, or allow access and try again.",
      });
    }
  }

  function stopRecording() {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop(); // triggers onstop, which builds the preview blob
    }
  }

  function discardRecording() {
    recordedBlobRef.current = null;
    setElapsed(0);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setStatus({ phase: "idle" });
  }

  // Shared upload path for both a recorded blob and a picked file.
  async function uploadBlob(blob: Blob, filename: string) {
    setStatus({ phase: "uploading" });
    try {
      const contentType = (blob.type || recordedMimeRef.current).split(";", 1)[0] ?? "";

      // Get a one-time signed upload URL from the server — works for BOTH anon
      // and signed-in applicants (a direct upload to the <applicantId>/ folder
      // is blocked by storage RLS when the user is signed in).
      const signed = await createRecruitmentUploadAuthorization({
        applicantId: props.applicantId,
        kind, // "audio" | "video"
        contentType,
        sizeBytes: blob.size,
      });
      if (!signed.ok) {
        setStatus({ phase: "error", message: "Upload didn't go through. Have another go in a moment?" });
        return;
      }

      const supabase = supabaseBrowser();
      const { error: uploadError } = await supabase.storage
        .from(limits.bucket)
        .uploadToSignedUrl(signed.path, signed.token, blob, {
          contentType,
        });

      if (uploadError) {
        setStatus({ phase: "error", message: "Upload didn't go through. Have another go in a moment?" });
        return;
      }

      const observed = await observeRecruitmentUpload({
        applicantId: props.applicantId,
        kind,
        contentType,
        sizeBytes: blob.size,
        path: signed.path,
      });
      if (!observed.ok) {
        setStatus({ phase: "error", message: "Uploaded, but we couldn't verify the file. Try again?" });
        return;
      }

      // Record via a server action (service-role).
      const rec = await recordUpload({
        applicantId: props.applicantId,
        kind, // "audio" | "video"
        bucket: limits.bucket,
        path: signed.path,
        filename,
        mimeType: blob.type || recordedMimeRef.current || null,
        sizeBytes: blob.size,
      });

      if (!rec.ok) {
        setStatus({ phase: "error", message: "Uploaded, but we couldn't save the record. Try again?" });
        return;
      }

      setStatus({ phase: "done", filename });
    } catch {
      setStatus({ phase: "error", message: "Something went wrong. Check your connection and try again." });
    }
  }

  function confirmRecording() {
    const blob = recordedBlobRef.current;
    if (!blob) return;
    const ext = extForMime(blob.type || recordedMimeRef.current);
    void uploadBlob(blob, `${mode}-recording.${ext}`);
  }

  function onFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file
    if (!file) return;

    // Validate size + MIME against the audio/video limits.
    if (file.size > limits.maxBytes) {
      const maxMb = limits.maxBytes / (1024 * 1024);
      setStatus({
        phase: "error",
        message: `That file is ${prettyBytes(file.size)}. The limit is ${maxMb} MB.`,
      });
      return;
    }
    if (!(limits.accept as readonly string[]).includes(file.type)) {
      setStatus({
        phase: "error",
        message: "That file type isn't supported. Check the formats listed below.",
      });
      return;
    }
    void uploadBlob(file, file.name);
  }

  const uploadInputId = `media-upload-${mode}`;

  return (
    <div className="block">
      <span className="play-field__label">{props.label}</span>

      {/* Tab toggle — Record now / Upload file.
          Phase 5 audit fix (WCAG 4.1.2): role="tab" buttons now have
          aria-controls pointing to their panels; the panels themselves
          have role="tabpanel" with matching aria-labelledby. */}
      <div className="play-chip-group" role="tablist" aria-label={`${props.label} input method`} style={{ marginBottom: "16px" }}>
        {(["record", "upload"] as const).map((t) => {
          const selected = tab === t;
          const labelText = t === "record" ? "Record now" : "Upload file";
          return (
            <button
              key={t}
              id={`mc-tab-${t}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`mc-panel-${t}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                // Switching away from an in-progress recording cancels it cleanly.
                if (t !== tab) {
                  stopRecording();
                  teardownStream();
                  if (status.phase !== "done") setStatus({ phase: "idle" });
                }
                setTab(t);
              }}
              className="play-chip"
            >
              {labelText}
            </button>
          );
        })}
      </div>

      <div className="play-card" style={{ padding: "24px" }}>
        {/* ---------- RECORD TAB ---------- */}
        {tab === "record" && (
        <div
          id="mc-panel-record"
          role="tabpanel"
          aria-labelledby="mc-tab-record"
          tabIndex={0}
        >
          <div className="flex flex-col items-center gap-4 text-center">
            {status.phase === "idle" && (
              <>
                <p style={{ fontSize: "14px", color: "var(--muted)" }}>
                  Up to {fmtTime(maxDurationSec)}. Take your time, you can re-record.
                </p>
                <button
                  type="button"
                  onClick={startRecording}
                  className="play-btn play-btn-primary"
                  style={{ minHeight: "52px", minWidth: "180px" }}
                >
                  ● Start recording
                </button>
              </>
            )}

            {status.phase === "recording" && (
              <>
                <div className="flex items-center gap-3">
                  {/* Phase 3 audit fix: replaced raw Tailwind animation
                      utilities with the new .play-recording-dot class
                      (respects prefers-reduced-motion). */}
                  <span
                    className="play-recording-dot"
                    aria-hidden="true"
                  />
                  <span
                    style={{
                      fontFamily: "ui-monospace, ui-monospace, monospace",
                      fontSize: "32px",
                      fontWeight: 700,
                      color: "var(--ink)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                    aria-live="polite"
                  >
                    {fmtTime(elapsed)}
                  </span>
                  <span style={{ fontSize: "13px", color: "var(--muted)" }}>
                    / {fmtTime(maxDurationSec)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={stopRecording}
                  className="play-btn play-btn-primary"
                  style={{
                    background: "var(--coral)",
                    borderColor: "var(--coral)",
                    minHeight: "52px",
                    minWidth: "140px",
                  }}
                >
                  ■ Stop
                </button>
              </>
            )}

            {status.phase === "preview" && previewUrl && (
              <>
                {mode === "audio" ? (
                  <audio src={previewUrl} controls className="w-full" />
                ) : (
                  <video
                    src={previewUrl}
                    controls
                    className="w-full"
                    style={{ maxHeight: "288px", borderRadius: "14px", background: "var(--ink)" }}
                  />
                )}
                <p style={{ fontSize: "14px", color: "var(--muted)" }}>
                  Happy with it? Or have another go.
                </p>
                <div className="flex gap-2" style={{ flexWrap: "wrap", justifyContent: "center" }}>
                  <button
                    type="button"
                    onClick={discardRecording}
                    className="play-btn play-btn-ghost"
                    style={{ minHeight: "44px" }}
                  >
                    Re-record
                  </button>
                  <button
                    type="button"
                    onClick={confirmRecording}
                    className="play-btn play-btn-primary"
                    style={{ minHeight: "44px" }}
                  >
                    Use this ✓
                  </button>
                </div>
              </>
            )}

            {status.phase === "uploading" && <UploadingIndicator />}

            {status.phase === "done" && <DoneIndicator filename={status.filename} onReplace={discardRecording} />}

            {status.phase === "error" && (
              <p className="play-field__error" style={{ margin: 0 }}>
                {status.message}
              </p>
            )}
          </div>
          </div>
        )}

        {/* ---------- UPLOAD TAB ---------- */}
        {tab === "upload" && (
        <div
          id="mc-panel-upload"
          role="tabpanel"
          aria-labelledby="mc-tab-upload"
          tabIndex={0}
        >
          <div className="flex flex-col items-center gap-4 text-center">
            {status.phase === "uploading" ? (
              <UploadingIndicator />
            ) : status.phase === "done" ? (
              <DoneIndicator filename={status.filename} onReplace={() => setStatus({ phase: "idle" })} />
            ) : (
              <>
                <input
                  id={uploadInputId}
                  type="file"
                  accept={limits.accept.join(",")}
                  onChange={onFilePicked}
                  className="sr-only"
                />
                <label
                  htmlFor={uploadInputId}
                  className="play-card play-card--dashed flex flex-col items-center justify-center gap-3 w-full cursor-pointer transition-colors"
                  style={{
                    padding: "28px 24px",
                    borderRadius: "22px",
                    minHeight: "120px",
                    ...(status.phase === "error" ? { borderColor: "var(--coral)" } : {}),
                  }}
                >
                  <span className="text-2xl" aria-hidden="true">
                    ↑
                  </span>
                  <span className="play-btn play-btn-ghost" style={{ pointerEvents: "none" }}>
                    Choose a file
                  </span>
                </label>
                {status.phase === "error" && (
                  <p className="play-field__error" style={{ margin: 0 }}>
                    {status.message}
                  </p>
                )}
              </>
            )}
          </div>
          </div>
        )}
      </div>

      {props.helper && (
        <p className="play-field__helper">{props.helper}</p>
      )}
    </div>
  );
}

function UploadingIndicator() {
  return (
    <div className="flex flex-col items-center gap-3">
      {/* Phase 3 audit fix: replaced raw Tailwind border-spinner utilities
          with the new .play-spinner class (respects prefers-reduced-motion). */}
      <span
        className="play-spinner"
        aria-hidden="true"
      />
      <div
        style={{
          width: "100%",
          maxWidth: "200px",
          height: "4px",
          borderRadius: "999px",
          background: "var(--paper-2)",
          overflow: "hidden",
        }}
        aria-hidden="true"
      >
        <div
          style={{
            height: "100%",
            borderRadius: "999px",
            background: "var(--blue)",
            width: "60%",
            animation: "play-upload-indeterminate 1.4s ease-in-out infinite",
          }}
        />
      </div>
      <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.1em" }}>
        Uploading…
      </span>
    </div>
  );
}

function DoneIndicator({ filename, onReplace }: { filename: string; onReplace: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="text-2xl" style={{ color: "var(--blue)" }} aria-hidden="true">
        ✓
      </span>
      <span style={{ fontSize: "14px", fontWeight: 700, color: "var(--ink)" }}>
        {filename}
      </span>
      <button
        type="button"
        onClick={onReplace}
        className="play-btn play-btn-ghost play-btn--sm"
      >
        Replace
      </button>
    </div>
  );
}
