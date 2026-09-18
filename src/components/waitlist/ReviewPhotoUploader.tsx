"use client";

// Optional photos on the anonymous renting-review flow.
//
// Server-first, so nothing lands unaccounted-for:
//   1. createReviewPhotoUpload (server) validates + throttles, writes the
//      review_photos row, and returns a one-shot signed upload URL for a
//      server-chosen path.
//   2. The browser PUTs bytes to that URL (uploadToSignedUrl). If the PUT
//      fails, we delete the row so it isn't an orphan.
//   3. remove() calls deleteReviewPhoto — a REAL server delete of the row +
//      object (scoped to this draft, unsubmitted only), so a withdrawn photo
//      is genuinely gone and never stamped onto the submission.
//
// Thumbnails are local object URLs; we never read back from the private bucket.

import { useId, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";
import {
  completeReviewPhotoUpload,
  createReviewPhotoUpload,
  deleteReviewPhoto,
} from "@/app/review-photo-actions";

const LIMITS = UPLOAD_LIMITS.review;

const EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    const ext = name.slice(dot + 1).toLowerCase();
    if (/^[a-z0-9]{1,5}$/.test(ext)) return ext;
  }
  return "";
}
// Mobile pickers often hand us an empty/generic type for HEIC — recover it.
function mimeOf(file: File): string {
  if ((LIMITS.accept as readonly string[]).includes(file.type)) return file.type;
  return EXT_MIME[extOf(file.name)] ?? file.type;
}
function prettyBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

interface Item {
  id: string; // local id
  rowId?: string; // review_photos row id (once minted)
  url: string;
  status: "uploading" | "done" | "failed";
  error?: string;
}

export function ReviewPhotoUploader({ getDraftId }: { getDraftId: () => string }) {
  const [items, setItems] = useState<Item[]>([]);
  const seq = useRef(0);
  // Items removed while their mint/upload is still in flight — checked after the
  // async steps so a withdrawn photo is never attached to the submission.
  const removedRef = useRef<Set<string>>(new Set());
  const inputId = useId();

  function patch(id: string, next: Partial<Item>) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...next } : i)));
  }

  async function upload(file: File, localId: string, mime: string) {
    const draftId = getDraftId();
    try {
      const minted = await createReviewPhotoUpload({ draftId, mime, bytes: file.size });
      if (!minted.ok) {
        patch(localId, { status: "failed", error: minted.error });
        return;
      }
      // Removed during the mint round-trip (before we had a rowId to delete):
      // drop the row now and don't upload the bytes.
      if (removedRef.current.has(localId)) {
        void deleteReviewPhoto({ id: minted.id, draftId });
        return;
      }
      patch(localId, { rowId: minted.id });

      const supabase = supabaseBrowser();
      const { error: upErr } = await supabase.storage
        .from(LIMITS.bucket)
        .uploadToSignedUrl(minted.path, minted.token, file, { contentType: mime });
      // Removed while the bytes were uploading — clean up row + object.
      if (removedRef.current.has(localId)) {
        void deleteReviewPhoto({ id: minted.id, draftId });
        return;
      }
      if (upErr) {
        // Byte upload failed — drop the row we minted so it isn't an orphan.
        void deleteReviewPhoto({ id: minted.id, draftId });
        patch(localId, { status: "failed", error: "Upload didn't go through. Try again." });
        return;
      }
      const completed = await completeReviewPhotoUpload({ id: minted.id, draftId });
      if (!completed.ok) {
        patch(localId, {
          status: "failed",
          error: completed.error ?? "Upload couldn't be verified. Try again.",
        });
        return;
      }
      patch(localId, { status: "done" });
    } catch {
      patch(localId, { status: "failed", error: "Something went wrong. Try again." });
    }
  }

  function addFiles(files: File[]) {
    const live = items.filter((i) => i.status !== "failed").length;
    let room = LIMITS.maxCount - live;
    for (const file of files) {
      if (room <= 0) break;
      const mime = mimeOf(file);
      seq.current += 1;
      const localId = `p${seq.current}`;

      if (!(LIMITS.accept as readonly string[]).includes(mime)) {
        setItems((prev) => [...prev, { id: localId, url: "", status: "failed", error: `Not a photo we can accept. ${LIMITS.label}.` }]);
        continue;
      }
      if (file.size > LIMITS.maxBytes) {
        setItems((prev) => [...prev, { id: localId, url: "", status: "failed", error: `That's ${prettyBytes(file.size)}, over the limit.` }]);
        continue;
      }
      room -= 1;
      const url = URL.createObjectURL(file);
      setItems((prev) => [...prev, { id: localId, url, status: "uploading" }]);
      void upload(file, localId, mime);
    }
  }

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length) addFiles(files);
  }

  function remove(localId: string) {
    const gone = items.find((i) => i.id === localId);
    if (gone?.url) URL.revokeObjectURL(gone.url);
    // Mark removed so an in-flight mint/upload cleans up when it resolves.
    removedRef.current.add(localId);
    // Real server delete so a withdrawn photo can't be stamped onto the submission.
    if (gone?.rowId) void deleteReviewPhoto({ id: gone.rowId, draftId: getDraftId() });
    setItems((prev) => prev.filter((i) => i.id !== localId));
  }

  const live = items.filter((i) => i.status !== "failed").length;
  const atMax = live >= LIMITS.maxCount;

  return (
    <div className="rphoto">
      {!atMax && (
        <>
          {/* No `capture` attribute — it forces the camera on mobile and blocks
              picking existing photos, which is the whole point here. */}
          <input
            id={inputId}
            type="file"
            multiple
            accept={LIMITS.accept.join(",")}
            onChange={onChange}
            className="sr-only"
          />
          <label htmlFor={inputId} className="rphoto__drop">
            <span className="rphoto__ic" aria-hidden="true">📷</span>
            <span className="rphoto__t">{live > 0 ? "Add more photos" : "Add photos"}</span>
            <span className="rphoto__h">
              Show the damp, the view, the wonky door. Please skip faces and anything with personal details.
            </span>
          </label>
        </>
      )}

      {items.length > 0 && (
        <div className="thumbs" aria-live="polite">
          {items.map((it) =>
            it.status === "failed" ? (
              <div key={it.id} className="thumb thumb--fail" title={it.error}>
                <span>!</span>
                <button type="button" aria-label="Dismiss" onClick={() => remove(it.id)}>×</button>
              </div>
            ) : (
              <div key={it.id} className={`thumb${it.status === "uploading" ? " thumb--load" : ""}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={it.url} alt="" />
                <button type="button" aria-label="Remove photo" onClick={() => remove(it.id)}>×</button>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
