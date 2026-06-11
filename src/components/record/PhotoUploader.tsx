"use client";

// PhotoUploader — multi-file photo upload for one room of a move-in record.
//
// Two-step flow, and the order is the point:
//   1. Bytes go DIRECTLY to the private move-in-photos bucket with the
//      user's own browser session (the own-folder storage policy from
//      migration 0012 is the security boundary).
//   2. Only after storage confirms do we call the recordPhoto server action,
//      which re-verifies ownership and inserts the move_in_photos ROW. The
//      row is the record — we never show "Added" unless the row exists.
//
// Failures are per-file, loud, and retryable: one bad photo never blocks the
// rest of the batch. Validation failures (wrong type / too big) aren't
// retryable — retrying the same file would fail the same way — so those rows
// offer Remove instead of Try again.

import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";
import { recordPhoto } from "@/app/record/photo-actions";
import type { Database } from "@/lib/supabase/types";

type MoveInPhotoRow = Database["public"]["Tables"]["move_in_photos"]["Row"];

const LIMITS = UPLOAD_LIMITS.movein;

interface UploadItem {
  id: string;
  file: File;
  status: "queued" | "uploading" | "done" | "failed";
  error?: string;
  // Validation failures can't succeed on retry; network/server ones can.
  retryable: boolean;
}

// Pull a usable extension from the filename, falling back to the MIME type.
const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

function extFor(file: File): string {
  const dot = file.name.lastIndexOf(".");
  if (dot > 0 && dot < file.name.length - 1) {
    const ext = file.name.slice(dot + 1).toLowerCase();
    if (/^[a-z0-9]{1,5}$/.test(ext)) return ext;
  }
  return MIME_EXT[file.type] ?? "jpg";
}

function prettyBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

export function PhotoUploader(props: {
  recordId: string;
  userId: string;
  roomId: string;
  onUploaded: (photo: MoveInPhotoRow) => void;
}) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  // Monotonic counter for stable item ids — created in handlers, never render.
  const seq = useRef(0);
  const inputId = `movein-photos-${props.roomId}`;

  function patchItem(id: string, patch: Partial<UploadItem>) {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  async function uploadItem(id: string, file: File) {
    patchItem(id, { status: "uploading", error: undefined });
    try {
      const supabase = supabaseBrowser();
      // Path shape the server action re-verifies:
      //   {userId}/{recordId}/{roomId}/{timestamp}-{rand}.{ext}
      const stamp = Date.now();
      const rand = Math.random().toString(36).slice(2, 8);
      const path = `${props.userId}/${props.recordId}/${props.roomId}/${stamp}-${rand}.${extFor(file)}`;

      // 1. Bytes to storage first.
      const { error: uploadError } = await supabase.storage
        .from(LIMITS.bucket)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) {
        patchItem(id, {
          status: "failed",
          retryable: true,
          error: "Upload didn't go through. Check your connection and try again.",
        });
        return;
      }

      // 2. Then the row. No row, no photo — never claim success without it.
      const result = await recordPhoto(
        props.recordId,
        props.roomId,
        path,
        file.type,
        file.size,
      );
      if (!result.ok) {
        patchItem(id, { status: "failed", retryable: true, error: result.error });
        return;
      }

      patchItem(id, { status: "done" });
      props.onUploaded(result.photo);
    } catch {
      patchItem(id, {
        status: "failed",
        retryable: true,
        error: "Something went wrong. Check your connection and try again.",
      });
    }
  }

  function addFiles(files: Iterable<File>) {
    for (const file of files) {
      seq.current += 1;
      const id = `f${seq.current}`;

      // Client-side validation before any bytes leave the device.
      let error: string | null = null;
      if (!(LIMITS.accept as readonly string[]).includes(file.type)) {
        error = `This isn't a photo format we can accept. ${LIMITS.label}.`;
      } else if (file.size > LIMITS.maxBytes) {
        error = `This photo is ${prettyBytes(file.size)}, which is over the limit. ${LIMITS.label}.`;
      }

      if (error) {
        setItems((prev) => [
          ...prev,
          { id, file, status: "failed", error, retryable: false },
        ]);
        continue;
      }

      setItems((prev) => [
        ...prev,
        { id, file, status: "queued", retryable: true },
      ]);
      // Per-file and independent: one failure never blocks the others. The
      // browser caps concurrent requests per host, so this self-throttles.
      void uploadItem(id, file);
    }
  }

  function onInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files ? Array.from(e.target.files) : [];
    // Reset so re-selecting the same photos still fires change.
    e.target.value = "";
    if (files.length) addFiles(files);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) addFiles(files);
  }

  const anyUploading = items.some(
    (item) => item.status === "uploading" || item.status === "queued",
  );

  return (
    <div className="block">
      <span className="play-field__label">Add photos</span>

      {/* Labelled, visually-hidden file input — the styled dropzone is the
          <label>, so click/keyboard opens the picker and screen readers
          announce the control. capture hints mobile browsers towards the
          rear camera; desktop browsers ignore it. */}
      <input
        id={inputId}
        type="file"
        multiple
        accept={LIMITS.accept.join(",")}
        capture="environment"
        onChange={onInputChange}
        className="sr-only"
      />

      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className="play-card play-card--dashed flex flex-col items-center justify-center gap-3 w-full text-center cursor-pointer transition-colors"
        style={{
          padding: "28px 24px",
          borderRadius: "22px",
          minHeight: "140px",
          ...(dragOver ? { borderColor: "var(--blue)" } : {}),
        }}
      >
        <span className="text-2xl" aria-hidden="true">
          ↑
        </span>
        <span className="play-btn play-btn-ghost" style={{ pointerEvents: "none" }}>
          {anyUploading ? "Add more photos" : "Choose photos"}
        </span>
        <span style={{ fontSize: "13.5px", color: "var(--muted)" }}>
          or drag them here
        </span>
        <span
          style={{
            fontSize: "12px",
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: "0.1em",
            color: "var(--muted)",
          }}
        >
          {LIMITS.label}
        </span>
      </label>

      <p className="play-field__helper">
        Each photo is timestamped the moment it reaches us.
      </p>

      {items.length > 0 && (
        <ul
          aria-live="polite"
          style={{ listStyle: "none", margin: "12px 0 0", padding: 0 }}
        >
          {items.map((item) => (
            <li
              key={item.id}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "12px",
                padding: "10px 4px",
                borderBottom: "1px solid var(--line)",
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: "14px",
                    fontWeight: 700,
                    color: "var(--ink)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {item.file.name}
                </div>

                {item.status === "queued" && (
                  <div style={{ fontSize: "13px", color: "var(--muted)", marginTop: "2px" }}>
                    Waiting…
                  </div>
                )}

                {item.status === "uploading" && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      marginTop: "4px",
                    }}
                  >
                    <span className="play-spinner" aria-hidden="true" />
                    <span style={{ fontSize: "13px", color: "var(--muted)" }}>
                      Uploading…
                    </span>
                  </div>
                )}

                {item.status === "done" && (
                  <div
                    style={{
                      fontSize: "13px",
                      fontWeight: 700,
                      color: "var(--blue)",
                      marginTop: "2px",
                    }}
                  >
                    ✓ Added to your record
                  </div>
                )}

                {item.status === "failed" && (
                  <p className="play-field__error" style={{ marginTop: "4px" }}>
                    {item.error}
                  </p>
                )}
              </div>

              {item.status === "failed" && (
                <div style={{ display: "flex", gap: "8px", flexShrink: 0 }}>
                  {item.retryable && (
                    <button
                      type="button"
                      onClick={() => void uploadItem(item.id, item.file)}
                      className="play-btn play-btn-ghost"
                      style={{ minHeight: "44px", padding: "8px 16px", fontSize: "14px" }}
                    >
                      Try again
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setItems((prev) => prev.filter((i) => i.id !== item.id))
                    }
                    className="play-btn play-btn-ghost"
                    style={{ minHeight: "44px", padding: "8px 16px", fontSize: "14px" }}
                  >
                    Remove
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
