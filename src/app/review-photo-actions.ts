"use server";

// Optional photos on the anonymous renting-review flow.
//
// Signed-upload-URL model (NOT anon direct-to-bucket): the throttle + validation
// run on the SERVER, BEFORE any bytes are written, and the object path is chosen
// here — the client can't PUT arbitrary or unbounded objects.
//   createReviewPhotoUpload: validate mime/size, throttle per IP, cap per draft,
//     insert the review_photos row (submission_id null) with a server-chosen
//     path, then mint a one-shot signed upload URL for that exact path.
//   The browser uploads bytes to that URL (uploadToSignedUrl) — authorized by
//     the token, so no anon storage RLS policy exists (dropped in 0025).
//   deleteReviewPhoto: a real removal for the "×" button — deletes the row and
//     the object, scoped to the caller's own draft and only while unsubmitted.
//
// Final submit (submitRentingReview) stamps still-null rows for the draftId.
import { headers } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";
import { clientIpHash } from "@/lib/review/ip";

const LIMITS = UPLOAD_LIMITS.review;
const BUCKET = LIMITS.bucket;

// At most this many photo mints from one IP per minute.
const PER_IP_PER_MIN = 20;

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

export async function createReviewPhotoUpload(input: {
  draftId: string;
  mime: string;
  bytes: number;
}): Promise<
  | { ok: true; id: string; path: string; token: string }
  | { ok: false; error: string }
> {
  const draftId = String(input.draftId ?? "").trim();
  const mime = String(input.mime ?? "").trim().toLowerCase();
  const bytes = Number(input.bytes ?? 0);

  if (!/^[a-zA-Z0-9-]{8,64}$/.test(draftId)) {
    return { ok: false, error: "Something went wrong. Please try again." };
  }
  if (!(LIMITS.accept as readonly string[]).includes(mime)) {
    return { ok: false, error: `That isn't a photo format we can accept. ${LIMITS.label}.` };
  }
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > LIMITS.maxBytes) {
    return { ok: false, error: `That photo is over the limit. ${LIMITS.label}.` };
  }

  const db = supabaseAdmin();
  const h = await headers();
  const ipHash = clientIpHash(h);

  // Per-IP mint throttle — ATOMIC and independent of review_photos rows, so a
  // mint -> delete -> re-mint loop can't reset the counter (it charges per token
  // ISSUED, not per surviving row). Fail closed on error.
  const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
    p_bucket: `review-photo:${ipHash}`,
    p_window_seconds: 60,
    p_max: PER_IP_PER_MIN,
  });
  if (rlError || allowed === false) {
    return { ok: false, error: "Too many photos too quickly. Give it a minute." };
  }

  const { count: perDraft } = await db
    .from("review_photos")
    .select("id", { count: "exact", head: true })
    .eq("draft_id", draftId)
    .is("submission_id", null);
  if ((perDraft ?? 0) >= LIMITS.maxCount) {
    return { ok: false, error: `That's the max of ${LIMITS.maxCount} photos.` };
  }

  // Server chooses the path — the client never supplies it.
  const ext = MIME_EXT[mime] ?? "jpg";
  const path = `pending/${draftId}/${crypto.randomUUID()}.${ext}`;

  const { data: row, error: rowErr } = await db
    .from("review_photos")
    .insert({ draft_id: draftId, storage_path: path, mime, bytes: Math.round(bytes), ip_hash: ipHash })
    .select("id")
    .single();
  if (rowErr || !row) {
    console.error("[review-photo] row insert failed:", rowErr?.message);
    return { ok: false, error: "Couldn't start that upload. Try again." };
  }

  const { data: signed, error: signErr } = await db.storage
    .from(BUCKET)
    .createSignedUploadUrl(path);
  if (signErr || !signed) {
    // No object was written; drop the row we just made so it isn't an orphan.
    await db.from("review_photos").delete().eq("id", row.id);
    console.error("[review-photo] signed url mint failed:", signErr?.message);
    return { ok: false, error: "Couldn't start that upload. Try again." };
  }

  return { ok: true, id: row.id, path, token: signed.token };
}

// Real removal for the "×" button and for cleaning up a failed byte-upload.
// Scoped to the caller's own draft and only while the photo is still unsubmitted,
// so it can never touch another submission's (or an already-attached) photo.
export async function deleteReviewPhoto(input: {
  id: string;
  draftId: string;
}): Promise<{ ok: boolean }> {
  const id = String(input.id ?? "").trim();
  const draftId = String(input.draftId ?? "").trim();
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[a-zA-Z0-9-]{8,64}$/.test(draftId)) {
    return { ok: false };
  }

  const db = supabaseAdmin();
  const { data: row } = await db
    .from("review_photos")
    .select("id, storage_path")
    .eq("id", id)
    .eq("draft_id", draftId)
    .is("submission_id", null)
    .maybeSingle();
  if (!row) return { ok: false };

  await db.from("review_photos").delete().eq("id", row.id);
  try {
    await db.storage.from(BUCKET).remove([row.storage_path]);
  } catch {
    // Best effort — a stray object is preferable to a failed removal for the user.
  }
  return { ok: true };
}
