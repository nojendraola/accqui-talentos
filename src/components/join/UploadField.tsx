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
import { createUploadUrl, recordUpload } from "@/app/join/apply/draft-actions";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";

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
}) {
  const [state, setState] = useState<UploadState>({ phase: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = `upload-${props.kind}`;

  async function handleFile(file: File) {
    const limits = UPLOAD_LIMITS.candidate;

    // 1. Validate size + MIME before sending any bytes.
    if (file.size > limits.maxBytes) {
      setState({
        phase: "error",
        message: `That file is ${prettyBytes(file.size)} — the limit is 25 MB. Try a smaller version.`,
      });
      return;
    }
    // Some valid PDFs report an empty file.type (no OS MIME mapping). Treat an
    // empty type as application/pdf when the filename ends in ".pdf"; we use
    // this resolved type for the accept check and the upload contentType below.
    const isEmptyTypePdf =
      file.type === "" && file.name.toLowerCase().endsWith(".pdf");
    const resolvedType = isEmptyTypePdf ? "application/pdf" : file.type;

    if (!(limits.accept as readonly string[]).includes(resolvedType)) {
      setState({
        phase: "error",
        message: "That file type isn't supported. PDFs and images (PNG, JPEG, WEBP, HEIC) work best.",
      });
      return;
    }

    setState({ phase: "uploading" });

    try {
      const ext = extOf(file.name);

      // 2. Get a one-time signed upload URL from the server. This works for
      //    BOTH anon and signed-in applicants — a direct browser upload to the
      //    <applicantId>/ folder is rejected by storage RLS when the user is
      //    signed in (the folder must match their auth.uid()).
      const signed = await createUploadUrl({
        applicantId: props.applicantId,
        kind: props.kind,
        bucket: BUCKET,
        ext,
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
              ? "That took too long — check your connection and tap to try again."
              : "Upload didn't go through. Have another go in a moment?",
        });
        return;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }

      // 4. Record the upload via a server action (service-role).
      const rec = await recordUpload({
        applicantId: props.applicantId,
        kind: props.kind,
        bucket: BUCKET,
        path: signed.path,
        filename: file.name,
        mimeType: file.type,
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
        accept={UPLOAD_LIMITS.candidate.accept.join(",")}
        onChange={onInputChange}
        disabled={uploading}
        className="sr-only"
      />

      <label
        htmlFor={inputId}
        className={`play-card${state.phase === "idle" || state.phase === "error" ? " play-card--dashed" : ""} flex flex-col items-center justify-center gap-3 w-full text-center cursor-pointer transition-colors`}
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
            {/* Support-only fallback. Does NOT advance the flow, set cv_present,
                or offer a skip path — the CV stays mandatory. The mailto link
                sits inside the <label>, so we stop the click from re-opening
                the picker and let the browser handle the mailto instead. */}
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
    </div>
  );
}
