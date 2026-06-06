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
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";

type UploadState =
  | { phase: "idle" }
  | { phase: "uploading" }
  | { phase: "done"; filename: string }
  | { phase: "error"; message: string };

const BUCKET = UPLOAD_LIMITS.candidate.bucket; // "candidate-files"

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
    if (!(limits.accept as readonly string[]).includes(file.type)) {
      setState({
        phase: "error",
        message: "That file type isn't supported. PDFs and images (PNG, JPEG, WEBP, HEIC) work best.",
      });
      return;
    }

    setState({ phase: "uploading" });

    try {
      const supabase = supabaseBrowser();
      const ext = extOf(file.name);
      const path = `${props.applicantId}/${props.kind}-${Date.now()}.${ext}`;

      // 2. Upload the bytes directly to the candidate-files bucket.
      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(path, file, {
          contentType: file.type,
          upsert: false,
        });

      if (uploadError) {
        setState({
          phase: "error",
          message: "Upload didn't go through. Have another go in a moment?",
        });
        return;
      }

      // 3. Record the upload so it can be found later.
      const { error: rowError } = await supabase.from("uploads").insert({
        applicant_id: props.applicantId,
        kind: props.kind,
        bucket: BUCKET,
        path,
        filename: file.name,
        mime_type: file.type,
        size_bytes: file.size,
      });

      if (rowError) {
        setState({
          phase: "error",
          message: "Uploaded, but we couldn't save the record. Try again?",
        });
        return;
      }

      setState({ phase: "done", filename: file.name });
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
      <span
        className="block text-xs font-bold uppercase tracking-[0.16em] mb-2"
        style={{ color: "var(--brand-ink)" }}
      >
        {props.label}
      </span>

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
        className={`flex flex-col items-center justify-center gap-2 w-full px-6 py-8 text-center border-2 border-dashed cursor-pointer transition-colors ${
          uploading
            ? "border-[var(--brand-ochre)] bg-[var(--brand-paper-2)] cursor-wait"
            : state.phase === "done"
              ? "border-[var(--brand-forest)] bg-[var(--brand-cream)]"
              : state.phase === "error"
                ? "border-[var(--brand-rust)] bg-[var(--brand-cream)]"
                : "border-[var(--brand-ink)] bg-[var(--brand-cream)] hover:bg-[var(--brand-ochre)]/30"
        }`}
      >
        {state.phase === "idle" && (
          <>
            <span className="text-2xl" aria-hidden="true">
              ↑
            </span>
            <span className="text-sm font-bold uppercase tracking-[0.1em]" style={{ color: "var(--brand-ink)" }}>
              Choose a file
            </span>
            <span className="text-xs" style={{ color: "var(--brand-gray)" }}>
              or drag it here
            </span>
          </>
        )}

        {uploading && (
          <>
            {/* Indeterminate spinner — the storage SDK doesn't surface progress. */}
            <span
              className="w-6 h-6 border-2 border-[var(--brand-ochre)] border-t-transparent rounded-full animate-spin"
              aria-hidden="true"
            />
            <span className="text-sm font-bold uppercase tracking-[0.1em]" style={{ color: "var(--brand-gray)" }}>
              Uploading…
            </span>
          </>
        )}

        {state.phase === "done" && (
          <>
            <span className="text-2xl" style={{ color: "var(--brand-forest)" }} aria-hidden="true">
              ✓
            </span>
            <span className="text-sm font-bold" style={{ color: "var(--brand-ink)" }}>
              {state.filename}
            </span>
            <span className="text-xs font-bold uppercase tracking-[0.1em]" style={{ color: "var(--brand-gray)" }}>
              Uploaded · tap to replace
            </span>
          </>
        )}

        {state.phase === "error" && (
          <>
            <span className="text-2xl" style={{ color: "var(--brand-rust)" }} aria-hidden="true">
              !
            </span>
            <span className="text-sm font-medium" style={{ color: "var(--brand-rust)" }}>
              {state.message}
            </span>
            <span className="text-xs font-bold uppercase tracking-[0.1em]" style={{ color: "var(--brand-gray)" }}>
              Tap to try again
            </span>
          </>
        )}
      </label>

      {props.helper && state.phase !== "error" && (
        <p className="mt-2 text-sm" style={{ color: "var(--brand-gray)" }}>
          {props.helper}
        </p>
      )}
    </div>
  );
}
