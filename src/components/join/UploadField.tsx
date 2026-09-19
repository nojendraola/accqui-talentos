"use client";

// UploadField — a hard-edged Mission-style file dropzone/button used across the
// application flow (Step 3 "What you've built", and the Step 6 agent reuses it).
//
// All three kinds (cv / portfolio / evidence) live in the SAME `candidate-files`
// bucket and validate against UPLOAD_LIMITS.candidate. On a successful upload we
// record a row in the `uploads` table so the orchestrator/admin can find the
// object later.
//
// Anonymous-flow note: the public application has no auth session yet, so we
// upload directly from the browser via supabaseBrowser() and store objects under
// the *applicant id* folder (`<applicantId>/<kind>-<ts>.<ext>`). The orchestrator
// is adding the storage policy that permits this anonymous insert.

import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { recordUpload } from "@/app/join/apply/draft-actions";
import {
  createRecruitmentUploadAuthorization,
  observeRecruitmentUpload,
} from "@/app/join/apply/voice-actions";
import {
  UPLOAD_LIMITS,
  CANDIDATE_EXT_TO_MIME,
  CANDIDATE_ACCEPT_ATTR,
} from "@/lib/constants/uploads";

type UploadState =
  | { phase: "idle" }
  | { phase: "uploading" }
  | { phase: "done"; filename: string }
  | { phase: "error"; message: string };

const BUCKET = UPLOAD_LIMITS.candidate.bucket; // "candidate-files"

// How long we'll wait on the signed-URL upload before treating it as a hung
// connection. The storage SDK gives no progress events, so without this a
// stalled upload spins forever; we surface a retryable error instead.
const UPLOAD_TIMEOUT_MS = 60_000;

// Pull a sensible file extension from the filename, falling back to "bin".
function extOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot < 0 || dot === filename.length - 1) return "bin";
  return filename.slice(dot + 1).toLowerCase();
}

function prettyBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

export function UploadField(props: {
  applicantId: string;
  kind: "cv" | "portfolio" | "evidence";
  label: string;
  helper?: string;
  /** Fired true once a file is successfully recorded — lets a required file
   *  screen (e.g. the mandatory CV) gate Continue on an actual upload. */
  onPresenceChange?: (present: boolean) => void;
  /** When provided, a "Continue without a CV" escape hatch is offered once the
   *  applicant has actually tried to attach a file (the picker was opened, or an
   *  upload errored). Lets a genuinely-stuck applicant proceed instead of being
   *  hard-blocked — wired only for the required CV screen. */
  onSkip?: () => void;
}) {
  const [state, setState] = useState<UploadState>({ phase: "idle" });
  // True once the applicant has opened the file picker at least once. Drives the
  // skip affordance: we only offer "continue without a CV" to someone who has
  // tried — this also covers in-app browsers whose picker silently fails to open
  // (the click fires, no file is ever selected, no error — but we still know
  // they tried).
  const [attempted, setAttempted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = `upload-${props.kind}`;

  async function handleFile(file: File) {
    const limits = UPLOAD_LIMITS.candidate;

    // 1. Validate size + MIME before sending any bytes.
    if (file.size > limits.maxBytes) {
      setState({
        phase: "error",
        message: `That file is ${prettyBytes(file.size)}. The limit is 25 MB. Try a smaller version.`,
      });
      return;
    }
    // Resolve a usable MIME type. Browsers — especially mobile in-app browsers —
    // routinely report an empty or generic "application/octet-stream" type, and
    // some Android pickers mislabel .docx. Prefer the browser's type when it's
    // already acceptable; otherwise fall back to the type our extension map
    // implies. This is what makes Word docs and mobile uploads actually work.
    const ext = extOf(file.name);
    const acceptList = limits.accept as readonly string[];
    const extType = CANDIDATE_EXT_TO_MIME[ext];
    const resolvedType =
      file.type && acceptList.includes(file.type)
        ? file.type
        : (extType ?? file.type);

    if (!acceptList.includes(resolvedType)) {
      setState({
        phase: "error",
        message:
          "That file type isn't supported. PDF, Word (.doc/.docx) or an image (PNG, JPEG, WEBP, HEIC) work best.",
      });
      return;
    }

    setState({ phase: "uploading" });

    try {
      // 2. Get a one-time signed upload URL from the server. This works for
      //    BOTH anon and signed-in applicants — a direct browser upload to the
      //    <applicantId>/ folder is rejected by storage RLS when the user is
      //    signed in (the folder must match their auth.uid()).
      const signed = await createRecruitmentUploadAuthorization({
        applicantId: props.applicantId,
        kind: props.kind,
        contentType: resolvedType,
        sizeBytes: file.size,
      });
      if (!signed.ok) {
        setState({
          phase: "error",
          message: "Upload didn't go through. Have another go in a moment?",
        });
        return;
      }

      // 3. Upload the bytes straight to storage via the signed URL. The SDK
      //    surfaces no progress and no built-in timeout, so we race it against
      //    a 60s deadline: a hung connection rejects with TIMEOUT below and
      //    becomes a retryable error instead of an endless spinner.
      const supabase = supabaseBrowser();
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const { error: uploadError } = await Promise.race([
          supabase.storage
            .from(BUCKET)
            .uploadToSignedUrl(signed.path, signed.token, file, {
              contentType: resolvedType,
            }),
          new Promise<never>((_, reject) => {
            timeoutId = setTimeout(() => reject(new Error("TIMEOUT")), UPLOAD_TIMEOUT_MS);
          }),
        ]);

        if (uploadError) {
          setState({
            phase: "error",
            message: "Upload didn't go through. Have another go in a moment?",
          });
          return;
        }
      } catch (err) {
        // Timeout (or any thrown upload failure): always return to a usable
        // error state — never leave the input stuck in "uploading".
        setState({
          phase: "error",
          message:
            err instanceof Error && err.message === "TIMEOUT"
              ? "That took too long. Check your connection and tap to try again."
              : "Upload didn't go through. Have another go in a moment?",
        });
        return;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }

      // 4. Verify the stored object through the server-owned storage seam.
      //    In explicitly gated shadow mode this also compares GCS metadata,
      //    but never copies bytes or changes the authoritative result.
      const observed = await observeRecruitmentUpload({
        applicantId: props.applicantId,
        kind: props.kind,
        contentType: resolvedType,
        sizeBytes: file.size,
        path: signed.path,
      });
      if (!observed.ok) {
        setState({
          phase: "error",
          message: "Uploaded, but we couldn't verify the file. Try again?",
        });
        return;
      }

      // 5. Record the upload via a server action (service-role).
      const rec = await recordUpload({
        applicantId: props.applicantId,
        kind: props.kind,
        bucket: BUCKET,
        path: signed.path,
        filename: file.name,
        mimeType: resolvedType || file.type,
        sizeBytes: file.size,
      });

      if (!rec.ok) {
        setState({
          phase: "error",
          message: "Uploaded, but we couldn't save the record. Try again?",
        });
        return;
      }

      setState({ phase: "done", filename: file.name });
      props.onPresenceChange?.(true);
    } catch {
      setState({
        phase: "error",
        message: "Something went wrong. Check your connection and try again.",
      });
    }
  }

  function onInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset the input so re-selecting the same file still fires change.
    e.target.value = "";
    if (file) void handleFile(file);
  }

  const uploading = state.phase === "uploading";

  return (
    <div className="block">
      <span className="play-field__label">{props.label}</span>

      {/* Labelled, visually-hidden file input for accessibility. The styled
          dropzone is the <label>, so clicking or keyboard-activating it opens
          the picker and screen readers announce the control. */}
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={CANDIDATE_ACCEPT_ATTR}
        onClick={() => setAttempted(true)}
        onChange={onInputChange}
        disabled={uploading}
        className="sr-only"
      />

      <label
        htmlFor={inputId}
        className={`play-upload-drop play-card${state.phase === "idle" || state.phase === "error" ? " play-card--dashed" : ""} flex flex-col items-center justify-center gap-3 w-full text-center cursor-pointer transition-colors`}
        style={{
          padding: "28px 24px",
          borderRadius: "22px",
          minHeight: "140px",
          ...(state.phase === "error" ? { borderColor: "var(--coral)" } : {}),
          ...(uploading ? { cursor: "wait", opacity: 0.7 } : {}),
        }}
      >
        {state.phase === "idle" && (
          <>
            <span className="text-2xl" aria-hidden="true">
              ↑
            </span>
            <span className="play-btn play-btn-ghost" style={{ pointerEvents: "none" }}>
              Choose a file
            </span>
            <span style={{ fontSize: "13.5px", color: "var(--muted)" }}>
              or drag it here
            </span>
          </>
        )}

        {uploading && (
          <>
            {/* Indeterminate spinner — the storage SDK doesn't surface progress.
                Uses the shared .play-spinner class (defined in forms.css) which
                respects prefers-reduced-motion. Phase 3 introduced this class
                for MediaCapture; this is the second consumer. */}
            <span
              className="play-spinner"
              aria-hidden="true"
            />
            {/* Progress track */}
            <div
              style={{
                width: "100%",
                maxWidth: "240px",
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
          </>
        )}

        {state.phase === "done" && (
          <>
            <span className="text-2xl" style={{ color: "var(--blue)" }} aria-hidden="true">
              ✓
            </span>
            <span style={{ fontSize: "14px", fontWeight: 700, color: "var(--ink)" }}>
              {state.filename}
            </span>
            <span style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.1em", color: "var(--muted)" }}>
              Uploaded · tap to replace
            </span>
          </>
        )}

        {state.phase === "error" && (
          <>
            <span className="text-2xl" style={{ color: "var(--coral)" }} aria-hidden="true">
              !
            </span>
            <span className="play-field__error" style={{ margin: 0 }}>
              {state.message}
            </span>
            <span style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.1em", color: "var(--muted)" }}>
              Tap to try again
            </span>
            {/* Support fallback alongside the skip below. The mailto link sits
                inside the <label>, so we stop the click from re-opening the
                picker and let the browser handle the mailto instead. */}
            <span style={{ fontSize: "12px", color: "var(--muted)" }}>
              If your CV won&apos;t upload, email it to{" "}
              <a
                href="mailto:hello@accqui.com"
                onClick={(e) => e.stopPropagation()}
                style={{ color: "var(--blue)", textDecoration: "underline" }}
              >
                hello@accqui.com
              </a>{" "}
              and we&apos;ll help you finish.
            </span>
          </>
        )}
      </label>

      {props.helper && state.phase !== "error" && (
        <p className="play-field__helper">{props.helper}</p>
      )}

      {/* Escape hatch — only for a required CV (onSkip provided), and only once
          the applicant has actually tried (picker opened or an upload errored)
          and hasn't already got a file in. Lives OUTSIDE the <label> so a click
          can never re-open the picker. Lets a genuinely-stuck applicant — a
          broken file, an in-app browser whose picker won't open — continue
          rather than being hard-blocked. */}
      {props.onSkip &&
      attempted &&
      !uploading &&
      state.phase !== "done" ? (
        <button
          type="button"
          onClick={props.onSkip}
          className="play-flow__skip"
          style={{ marginTop: "12px" }}
        >
          Having trouble? Continue without a CV →
        </button>
      ) : null}
    </div>
  );
}
