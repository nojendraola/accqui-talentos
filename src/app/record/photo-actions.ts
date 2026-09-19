"use server";

// Provider-neutral control plane for legacy move-in record photos.
// Supabase remains the sole writer. GCS, when explicitly enabled, is only a
// read shadow and can never mint, write or delete through this slice.
//
// Security model: identity, ownership and the receipt row use the user's own
// session client and RLS. The server-side storage adapter is limited to the
// exact server-generated object for mint, verification and orphan cleanup.
//
// The server chooses every object path and verifies the stored length, MIME
// metadata and image signature before inserting the immutable receipt row.

import { supabaseServer } from "@/lib/supabase/server";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";
import {
  createMoveInPhotoObject,
  createRecordPhotoStorage,
  moveInPhotoObjectFromUploadedPath,
  recordPhotoShadowRef,
  type RecordPhotoObject,
} from "@/lib/record/storage";
import type { Database } from "@/lib/supabase/types";

type MoveInPhotoRow = Database["public"]["Tables"]["move_in_photos"]["Row"];

export type RecordPhotoResult =
  | { ok: true; photo: MoveInPhotoRow }
  | { ok: false; error: string };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Failure copy shared by the catch paths. Truthful: the row didn't save, so
// the photo is not part of the record yet.
const SAVE_FAILED =
  "The photo uploaded, but we couldn't add it to your record, so it isn't saved yet. Try again.";

export async function createRecordPhotoUpload(input: {
  recordId: string;
  roomId: string;
  mime: string;
  sizeBytes: number;
}): Promise<
  | { ok: true; path: string; token: string }
  | { ok: false; error: string }
> {
  const supabase = await supabaseServer();
  try {
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) return sessionExpired();
    if (!await ownsRecordRoom(supabase, user.id, input.recordId, input.roomId)) {
      return photoMismatch();
    }
    const object = createMoveInPhotoObject({
      userId: user.id,
      recordId: input.recordId,
      roomId: input.roomId,
      contentType: input.mime,
      sizeBytes: input.sizeBytes,
    });
    const authorization = await createRecordPhotoStorage().createUploadAuthorization(object);
    return { ok: true, path: authorization.path, token: authorization.token };
  } catch {
    return {
      ok: false,
      error: `That photo couldn't be prepared. ${UPLOAD_LIMITS.movein.label}.`,
    };
  }
}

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
  if (!UUID_RE.test(recordId) || !UUID_RE.test(roomId)) {
    return photoMismatch();
  }

  const supabase = await supabaseServer();
  let object: RecordPhotoObject | null = null;

  try {
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) return sessionExpired();
    object = moveInPhotoObjectFromUploadedPath({
      userId: user.id,
      recordId,
      roomId,
      path: storagePath,
      contentType: mime,
      sizeBytes,
    });
    const storage = createRecordPhotoStorage();
    if (!await ownsRecordRoom(supabase, user.id, recordId, roomId)) {
      await removeObjectOrLogOrphan(storage, object);
      return photoMismatch();
    }
    const bytes = await storage.verifyUploadedObject(object);
    const exifTakenAt = bestEffortExifTakenAt(bytes, object.contentType);

    // 6. The row IS the record. Insert with the user's own client (RLS
    //    with-check re-verifies record ownership at the database).
    const { data: photo, error: insertError } = await supabase
      .from("move_in_photos")
      .insert({
        record_id: recordId,
        room_id: roomId,
        storage_path: storagePath,
        mime: object.contentType,
        size_bytes: object.sizeBytes,
        exif_taken_at: exifTakenAt,
      })
      .select("*")
      .single();

    if (insertError || !photo) {
      console.error("[record-photo] receipt insert failed");
      await removeObjectOrLogOrphan(storage, object);
      return { ok: false, error: SAVE_FAILED };
    }

    await storage.observeShadow(object, recordPhotoShadowRef({
      kind: "MOVE_IN",
      scopeId: recordId,
      photoId: photo.id,
      contentType: object.contentType,
    }));
    return { ok: true, photo };
  } catch {
    if (object) await cleanupFromEnvironment(object);
    console.error("[record-photo] finalisation failed");
    return { ok: false, error: SAVE_FAILED };
  }
}

// ── Orphan cleanup ──────────────────────────────────────────────────────────

/**
 * Storage succeeded but no row will exist — remove the object so the bucket
 * doesn't accumulate invisible files. Logs contain status only; object and
 * actor identifiers remain out of telemetry.
 *
 * Service role by necessity: owners deliberately have NO storage delete
 * policy (receipt integrity — see 0012). This is the one sanctioned
 * deletion path for a just-orphaned object, and the path was validated as
 * the caller's own before the upload began.
 */
async function removeObjectOrLogOrphan(
  storage: ReturnType<typeof createRecordPhotoStorage>,
  object: RecordPhotoObject,
): Promise<void> {
  try {
    if (await storage.deleteObject(object)) return;
  } catch {
    // Fall through to the identifier-free failure signal.
  }
  console.error("[record-photo] orphan cleanup failed");
}

async function cleanupFromEnvironment(object: RecordPhotoObject): Promise<void> {
  try {
    await removeObjectOrLogOrphan(createRecordPhotoStorage(), object);
  } catch {
    console.error("[record-photo] orphan cleanup failed");
  }
}

// ── Best-effort EXIF ────────────────────────────────────────────────────────

/**
 * Pull DateTimeOriginal from the already validated authoritative bytes. JPEG
 * only: that's the common,
 * trivially-extractable case. HEIC and anything else returns null — the UI
 * copes, and created_at remains the receipt timestamp regardless.
 *
 * Implementation note: sharp 0.35.0 was the planned EXIF reader, but its
 * package exports map carries no "types" condition, so tsc (bundler
 * resolution) cannot see its typings. For the JPEG-only case the APP1
 * marker walk below does the same extraction in ~25 typed lines without
 * pulling a native decoder into the server-action bundle.
 */
function bestEffortExifTakenAt(
  bytes: Buffer,
  mime: string,
): string | null {
  if (mime !== "image/jpeg") return null;
  try {
    const exif = extractJpegExif(bytes);
    if (!exif) return null;
    return parseExifDateTimeOriginal(exif);
  } catch {
    return null;
  }
}

async function ownsRecordRoom(
  supabase: Awaited<ReturnType<typeof supabaseServer>>,
  userId: string,
  recordId: string,
  roomId: string,
): Promise<boolean> {
  if (!UUID_RE.test(recordId) || !UUID_RE.test(roomId)) return false;
  const [recordRes, roomRes] = await Promise.all([
    supabase.from("move_in_records").select("id").eq("id", recordId).eq("user_id", userId).maybeSingle(),
    supabase.from("move_in_rooms").select("id").eq("id", roomId).eq("record_id", recordId).maybeSingle(),
  ]);
  return !recordRes.error && !roomRes.error && Boolean(recordRes.data && roomRes.data);
}

function sessionExpired(): { ok: false; error: string } {
  return { ok: false, error: "Your session has expired. Sign in again, then retry this photo." };
}

function photoMismatch(): { ok: false; error: string } {
  return { ok: false, error: "We couldn't match this photo to your record. Try again." };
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
