"use server";

// recordPhoto — the row-after-storage half of the move-in photo upload.
//
// The browser uploads bytes DIRECTLY to the private move-in-photos bucket
// (the own-folder storage policy from migration 0012 is the boundary), then
// calls this action to make the photo real: the move_in_photos ROW is the
// record — an object with no row is invisible to the product.
//
// Security model: everything here runs with the user's OWN session client
// (supabaseServer), never the service role. The move_in_* tables are
// owner-only by RLS, and the bucket has no admin read policy — photographs
// of people's homes stay between the tenant and their own session. This
// action re-verifies ownership anyway (path shape + record + room) so a
// crafted call can't attach a row to someone else's record.
//
// Orphan discipline: if the row insert fails after storage succeeded, we
// attempt to remove the object. If that also fails we log loudly with the
// path — the reconciliation query in the runbook is the backstop.

import { supabaseServer } from "@/lib/supabase/server";
// Service role is used ONLY in removeObjectOrLogOrphan — owners have no
// storage delete rights by design (receipt integrity, 0012).
import { supabaseAdmin } from "@/lib/supabase/admin";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";
import type { Database } from "@/lib/supabase/types";

type MoveInPhotoRow = Database["public"]["Tables"]["move_in_photos"]["Row"];

export type RecordPhotoResult =
  | { ok: true; photo: MoveInPhotoRow }
  | { ok: false; error: string };

const BUCKET = UPLOAD_LIMITS.movein.bucket; // "move-in-photos"

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Failure copy shared by the catch paths. Truthful: the row didn't save, so
// the photo is not part of the record yet.
const SAVE_FAILED =
  "The photo uploaded, but we couldn't add it to your record — so it isn't saved yet. Try again.";

/**
 * Verify ownership, best-effort-extract the EXIF capture time, and insert
 * the move_in_photos row. Returns the inserted row so the client can render
 * it immediately. Never reports success unless the row exists.
 */
export async function recordPhoto(
  recordId: string,
  roomId: string,
  storagePath: string,
  mime: string,
  sizeBytes: number,
): Promise<RecordPhotoResult> {
  // 1. Shape checks before touching the database.
  if (!UUID_RE.test(recordId) || !UUID_RE.test(roomId)) {
    return { ok: false, error: "We couldn't match this photo to your record. Try again." };
  }
  const limits = UPLOAD_LIMITS.movein;
  if (!(limits.accept as readonly string[]).includes(mime)) {
    return { ok: false, error: `That file type isn't one we can accept. ${limits.label}.` };
  }
  if (
    !Number.isInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    sizeBytes > limits.maxBytes
  ) {
    return { ok: false, error: `That photo is over the size limit. ${limits.label}.` };
  }

  const supabase = await supabaseServer();

  try {
    // 2. The caller must be signed in; we only ever act as them.
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) {
      return {
        ok: false,
        error: "Your session has expired. Sign in again, then retry this photo.",
      };
    }

    // 3. The path must sit in the caller's own folder AND name this exact
    //    record and room — the same shape PhotoUploader builds. recordId and
    //    roomId are UUID-validated above, so this template is regex-safe.
    const pathRe = new RegExp(
      `^${user.id}/${recordId}/${roomId}/[A-Za-z0-9._-]{1,120}$`,
      "i",
    );
    if (!pathRe.test(storagePath)) {
      return { ok: false, error: "We couldn't match this photo to your record. Try again." };
    }

    // 4. Ownership: the record must belong to the session user, and the room
    //    must belong to the record. RLS enforces this too; checking here
    //    gives an honest error instead of a silent empty insert.
    const [recordRes, roomRes] = await Promise.all([
      supabase
        .from("move_in_records")
        .select("id")
        .eq("id", recordId)
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("move_in_rooms")
        .select("id")
        .eq("id", roomId)
        .eq("record_id", recordId)
        .maybeSingle(),
    ]);
    if (recordRes.error || roomRes.error || !recordRes.data || !roomRes.data) {
      // The object exists in the caller's own folder but can't be attached
      // to a record — clean it up rather than leave an orphan.
      await removeObjectOrLogOrphan(supabase, storagePath, recordId, roomId);
      return { ok: false, error: "We couldn't match this photo to your record. Try again." };
    }

    // 5. Best-effort EXIF capture time. Device-reported, shown labelled as
    //    such — created_at (server receipt) is the timestamp Accqui vouches
    //    for. Any failure here stores null; the UI copes.
    const exifTakenAt = await bestEffortExifTakenAt(supabase, storagePath, mime);

    // 6. The row IS the record. Insert with the user's own client (RLS
    //    with-check re-verifies record ownership at the database).
    const { data: photo, error: insertError } = await supabase
      .from("move_in_photos")
      .insert({
        record_id: recordId,
        room_id: roomId,
        storage_path: storagePath,
        mime,
        size_bytes: sizeBytes,
        exif_taken_at: exifTakenAt,
      })
      .select("*")
      .single();

    if (insertError || !photo) {
      console.error("move_in_photos insert failed:", insertError);
      await removeObjectOrLogOrphan(supabase, storagePath, recordId, roomId);
      return { ok: false, error: SAVE_FAILED };
    }

    return { ok: true, photo };
  } catch (err) {
    console.error("recordPhoto error:", err);
    return { ok: false, error: SAVE_FAILED };
  }
}

// ── Orphan cleanup ──────────────────────────────────────────────────────────

/**
 * Storage succeeded but no row will exist — remove the object so the bucket
 * doesn't accumulate invisible files. If removal also fails, log loudly with
 * everything reconciliation needs; the runbook query is the backstop.
 *
 * Service role by necessity: owners deliberately have NO storage delete
 * policy (receipt integrity — see 0012). This is the one sanctioned
 * deletion path for a just-orphaned object, and the path was validated as
 * the caller's own before the upload began.
 */
async function removeObjectOrLogOrphan(
  _supabase: Awaited<ReturnType<typeof supabaseServer>>,
  storagePath: string,
  recordId: string,
  roomId: string,
): Promise<void> {
  try {
    const { error } = await supabaseAdmin().storage.from(BUCKET).remove([storagePath]);
    if (error) {
      console.error(
        "[move-in ORPHAN] no row exists for this object AND storage cleanup failed — needs reconciliation:",
        { bucket: BUCKET, storagePath, recordId, roomId, cleanupError: error },
      );
    }
  } catch (err) {
    console.error(
      "[move-in ORPHAN] no row exists for this object AND storage cleanup threw — needs reconciliation:",
      { bucket: BUCKET, storagePath, recordId, roomId, cleanupError: err },
    );
  }
}

// ── Best-effort EXIF ────────────────────────────────────────────────────────

/**
 * Download the just-uploaded object (with the USER'S OWN client — the
 * own-folder read policy applies; no service-role access) and pull
 * DateTimeOriginal out of the EXIF block. JPEG only: that's the common,
 * trivially-extractable case. HEIC and anything else returns null — the UI
 * copes, and created_at remains the receipt timestamp regardless.
 *
 * Implementation note: sharp 0.35.0 was the planned EXIF reader, but its
 * package exports map carries no "types" condition, so tsc (bundler
 * resolution) cannot see its typings. For the JPEG-only case the APP1
 * marker walk below does the same extraction in ~25 typed lines without
 * pulling a native decoder into the server-action bundle.
 */
async function bestEffortExifTakenAt(
  supabase: Awaited<ReturnType<typeof supabaseServer>>,
  storagePath: string,
  mime: string,
): Promise<string | null> {
  if (mime !== "image/jpeg") return null;
  try {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .download(storagePath);
    if (error || !data) return null;
    const buf = Buffer.from(await data.arrayBuffer());
    const exif = extractJpegExif(buf);
    if (!exif) return null;
    return parseExifDateTimeOriginal(exif);
  } catch {
    return null;
  }
}

/**
 * Walk the JPEG marker segments from SOI and return the TIFF payload of the
 * first APP1 segment whose payload begins "Exif\0\0". EXIF always precedes
 * the scan data, so the walk stops at SOS/EOI. Every read is bounds-checked;
 * anything malformed returns null rather than throwing.
 */
function extractJpegExif(jpeg: Buffer): Buffer | null {
  // SOI marker FFD8 — anything else isn't a JPEG.
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null;
  let off = 2;
  while (off + 4 <= jpeg.length) {
    if (jpeg[off] !== 0xff) return null;
    const marker = jpeg[off + 1];
    if (marker === 0xff) {
      off += 1; // fill byte before a marker
      continue;
    }
    // Standalone markers (TEM, RSTn) carry no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      off += 2;
      continue;
    }
    // SOS (FFDA) or EOI (FFD9): image data begins / ends — no EXIF found.
    if (marker === 0xda || marker === 0xd9) return null;
    const length = jpeg.readUInt16BE(off + 2); // includes its own two bytes
    if (length < 2 || off + 2 + length > jpeg.length) return null;
    if (marker === 0xe1) {
      const payload = jpeg.subarray(off + 4, off + 2 + length);
      if (payload.length > 6 && payload.toString("latin1", 0, 6) === "Exif\0\0") {
        return payload.subarray(6);
      }
    }
    off += 2 + length;
  }
  return null;
}

/**
 * Parse DateTimeOriginal (tag 0x9003) from a raw EXIF/TIFF buffer, plus
 * OffsetTimeOriginal (tag 0x9011) when present so the timezone the device
 * reported survives. Returns an ISO-8601 string, or null on anything
 * unexpected — every read is bounds-checked and the whole parse is wrapped,
 * so a malformed file can never throw out of here.
 *
 * TIFF layout refresher: optional "Exif\0\0" prefix, 2-byte byte order
 * ("II" little / "MM" big), magic 42, u32 offset to IFD0. Each IFD is a u16
 * entry count then 12-byte entries (u16 tag, u16 type, u32 count, 4-byte
 * value-or-offset). IFD0's tag 0x8769 points at the Exif sub-IFD where the
 * date tags live, as ASCII "YYYY:MM:DD HH:MM:SS".
 */
function parseExifDateTimeOriginal(exif: Buffer): string | null {
  try {
    let tiff = exif;
    if (tiff.length >= 6 && tiff.toString("latin1", 0, 4) === "Exif") {
      tiff = tiff.subarray(6);
    }
    if (tiff.length < 8) return null;

    const order = tiff.toString("latin1", 0, 2);
    if (order !== "II" && order !== "MM") return null;
    const le = order === "II";
    const u16 = (off: number): number =>
      le ? tiff.readUInt16LE(off) : tiff.readUInt16BE(off);
    const u32 = (off: number): number =>
      le ? tiff.readUInt32LE(off) : tiff.readUInt32BE(off);

    if (u16(2) !== 42) return null;

    // Find a tag's 12-byte entry offset within one IFD. Entry count capped —
    // a real camera IFD has dozens of entries, not thousands.
    const findEntry = (ifdOffset: number, tag: number): number | null => {
      if (ifdOffset < 0 || ifdOffset + 2 > tiff.length) return null;
      const count = Math.min(u16(ifdOffset), 512);
      for (let i = 0; i < count; i++) {
        const entry = ifdOffset + 2 + i * 12;
        if (entry + 12 > tiff.length) return null;
        if (u16(entry) === tag) return entry;
      }
      return null;
    };

    // Read an ASCII (type 2) entry's value, inline or offset-addressed.
    const readAscii = (entry: number): string | null => {
      const type = u16(entry + 2);
      const count = u32(entry + 4);
      if (type !== 2 || count === 0 || count > 64) return null;
      const valueOffset = count <= 4 ? entry + 8 : u32(entry + 8);
      if (valueOffset < 0 || valueOffset + count > tiff.length) return null;
      return tiff
        .toString("latin1", valueOffset, valueOffset + count)
        .replace(/\0+$/, "")
        .trim();
    };

    const exifPointer = findEntry(u32(4), 0x8769);
    if (exifPointer === null) return null;
    const exifIfd = u32(exifPointer + 8);

    const dateEntry = findEntry(exifIfd, 0x9003); // DateTimeOriginal
    if (dateEntry === null) return null;
    const raw = readAscii(dateEntry);
    if (!raw) return null;

    const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(raw);
    if (!m) return null;
    const year = Number(m[1]);
    // Cameras with dead clocks report epoch-ish or zeroed dates; a capture
    // time before digital photography existed is noise, not data.
    if (year < 1990 || year > 2100) return null;

    // OffsetTimeOriginal, when the device wrote one (e.g. "+01:00").
    let offset = "";
    const offsetEntry = findEntry(exifIfd, 0x9011);
    if (offsetEntry !== null) {
      const rawOffset = readAscii(offsetEntry);
      if (rawOffset && /^[+-]\d{2}:\d{2}$/.test(rawOffset)) offset = rawOffset;
    }

    // Without an offset tag the device time has no timezone; Postgres stores
    // the bare timestamp in the database's zone (UTC on Supabase). The UI
    // labels this value "reported by your device" either way.
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${offset}`;
    const check = new Date(offset ? iso : `${iso}Z`);
    if (Number.isNaN(check.getTime())) return null;
    return iso;
  } catch {
    return null;
  }
}
