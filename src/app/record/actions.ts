"use server";

// Server actions for the Move-In Record builder (/record).
//
// Every mutation re-checks the session server-side and confirms the target
// row belongs to that user BEFORE writing with the service-role client.
// Client-supplied ids are treated as untrusted lookups, never as authority.
//
// Privacy posture (mirrors migration 0012): move_in_* data is owner-only.
// The service role is used here purely to do the owner's own writes after
// the ownership check — there is no admin path through this file.
//
// deleteRecord is the serious one: storage objects are removed FIRST, then
// the record row (cascade takes rooms + photo rows). If storage removal
// fails we leave the record untouched rather than telling the user it's
// gone while their photos still exist.

import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { hasMoveInAccess } from "@/lib/record/access";
import { sendRecordCreated } from "@/lib/email/resend";
import { logAudit } from "@/lib/audit";
import { absoluteUrl } from "@/lib/seo";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";
import type { Database } from "@/lib/supabase/types";

type RecordRow = Database["public"]["Tables"]["move_in_records"]["Row"];
type RoomRow = Database["public"]["Tables"]["move_in_rooms"]["Row"];

const BUCKET = UPLOAD_LIMITS.movein.bucket;

// Field limits — mirror the DB check constraints in migration 0012 so the
// user gets a sentence, not a Postgres error.
const ADDRESS_MAX = 200;
const CITY_MAX = 120;
const POSTCODE_MAX = 12;
const RECORD_NOTES_MAX = 8000;
const ROOM_NAME_MAX = 80;
const ROOM_NOTES_MAX = 4000;
const PHOTO_NOTE_MAX = 500;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SIGNED_OUT_MSG =
  "You've been signed out. Sign in again to carry on — everything already saved is untouched.";
const NO_ACCESS_MSG =
  "This account doesn't have beta access to the move-in record.";
const RECORD_NOT_FOUND_MSG = "We couldn't find that record on your account.";
const ROOM_NOT_FOUND_MSG = "We couldn't find that room on your record.";
const PHOTO_NOT_FOUND_MSG = "We couldn't find that photo on your record.";

type Fail = { ok: false; message: string };

interface SessionUser {
  id: string;
  email: string | null;
}

/** Read the signed-in user from the cookie session. Never trusts the client. */
async function requireUser(): Promise<{ ok: true; user: SessionUser } | Fail> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { ok: false, message: SIGNED_OUT_MSG };
  return {
    ok: true,
    user: { id: data.user.id, email: data.user.email ?? null },
  };
}

type Admin = ReturnType<typeof supabaseAdmin>;

/** Fetch a record by id and return it only if it belongs to `userId`. */
async function ownedRecord(
  admin: Admin,
  recordId: string,
  userId: string,
): Promise<RecordRow | null> {
  if (!UUID_RE.test(recordId)) return null;
  const { data, error } = await admin
    .from("move_in_records")
    .select("*")
    .eq("id", recordId)
    .maybeSingle();
  if (error || !data) return null;
  return data.user_id === userId ? data : null;
}

/** Fetch a room and confirm (via its record) that it belongs to `userId`. */
async function ownedRoom(
  admin: Admin,
  roomId: string,
  userId: string,
): Promise<RoomRow | null> {
  if (!UUID_RE.test(roomId)) return null;
  const { data, error } = await admin
    .from("move_in_rooms")
    .select("*")
    .eq("id", roomId)
    .maybeSingle();
  if (error || !data) return null;
  const record = await ownedRecord(admin, data.record_id, userId);
  return record ? data : null;
}

/** Normalise an optional text field: trim, clamp check, empty → null. */
function optionalText(
  value: string | null | undefined,
  max: number,
): { ok: true; value: string | null } | Fail {
  const trimmed = (value ?? "").trim();
  if (trimmed.length === 0) return { ok: true, value: null };
  if (trimmed.length > max) {
    return {
      ok: false,
      message: `That's longer than we can store — please keep it to ${max.toLocaleString("en-GB")} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

/** Normalise an optional ISO date (YYYY-MM-DD): empty → null. */
function optionalDate(
  value: string | null | undefined,
): { ok: true; value: string | null } | Fail {
  const trimmed = (value ?? "").trim();
  if (trimmed.length === 0) return { ok: true, value: null };
  if (!DATE_RE.test(trimmed) || Number.isNaN(Date.parse(trimmed))) {
    return { ok: false, message: "That date doesn't look right — try the date picker again." };
  }
  return { ok: true, value: trimmed };
}

// ── createRecord ────────────────────────────────────────────────────────────

export interface CreateRecordInput {
  address_line: string;
  city: string | null;
  postcode: string | null;
  move_in_date: string | null;
}

export type CreateRecordResult =
  | { ok: true; record: RecordRow; created: boolean }
  | Fail;

/**
 * One record per user (v1). If a record already exists it is returned as-is —
 * createRecord never duplicates and never overwrites.
 */
export async function createRecord(
  input: CreateRecordInput,
): Promise<CreateRecordResult> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const { user } = auth;

  // Access gate is re-checked here, not just on the page — the page render
  // and this action are separate requests.
  const allowed = await hasMoveInAccess(user.id);
  if (!allowed) return { ok: false, message: NO_ACCESS_MSG };

  const admin = supabaseAdmin();

  // v1: one record per user — return the existing one rather than erroring.
  const { data: existing, error: existingErr } = await admin
    .from("move_in_records")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existingErr) {
    console.error("[record] createRecord lookup failed:", existingErr.message);
    return {
      ok: false,
      message: "We couldn't create your record — nothing was saved. Give it a moment and try again.",
    };
  }
  if (existing) return { ok: true, record: existing, created: false };

  const address = (input.address_line ?? "").trim();
  if (address.length === 0) {
    return { ok: false, message: "We need the first line of your address." };
  }
  if (address.length > ADDRESS_MAX) {
    return {
      ok: false,
      message: `The address line needs to fit in ${ADDRESS_MAX} characters.`,
    };
  }
  const city = optionalText(input.city, CITY_MAX);
  if (!city.ok) return city;
  const postcode = optionalText(input.postcode, POSTCODE_MAX);
  if (!postcode.ok) return postcode;
  const moveInDate = optionalDate(input.move_in_date);
  if (!moveInDate.ok) return moveInDate;

  const { data: record, error } = await admin
    .from("move_in_records")
    .insert({
      user_id: user.id,
      address_line: address,
      city: city.value,
      postcode: postcode.value,
      move_in_date: moveInDate.value,
    })
    .select()
    .single();
  if (error || !record) {
    console.error("[record] createRecord insert failed:", error?.message);
    return {
      ok: false,
      message: "We couldn't create your record — nothing was saved. Give it a moment and try again.",
    };
  }

  // Best-effort — the record exists whether or not the email sends.
  if (user.email) {
    try {
      await sendRecordCreated(user.email, absoluteUrl("/record"));
    } catch (err) {
      console.error("[record] sendRecordCreated failed:", err);
    }
  }

  // Best-effort audit. No address in the metadata — it's their home.
  await logAudit({
    action: "record.created",
    entityType: "move_in_record",
    entityId: record.id,
    actorId: user.id,
    actorEmail: user.email,
  });

  return { ok: true, record, created: true };
}

// ── updateRecord ────────────────────────────────────────────────────────────

export interface UpdateRecordInput {
  recordId: string;
  address_line?: string;
  city?: string | null;
  postcode?: string | null;
  move_in_date?: string | null;
  notes?: string | null;
}

export type SimpleResult = { ok: true } | Fail;

export async function updateRecord(
  input: UpdateRecordInput,
): Promise<SimpleResult> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const admin = supabaseAdmin();

  const record = await ownedRecord(admin, input.recordId, auth.user.id);
  if (!record) return { ok: false, message: RECORD_NOT_FOUND_MSG };

  const patch: Database["public"]["Tables"]["move_in_records"]["Update"] = {};

  if (input.address_line !== undefined) {
    const address = input.address_line.trim();
    if (address.length === 0) {
      return { ok: false, message: "The address can't be empty — the last saved address still stands." };
    }
    if (address.length > ADDRESS_MAX) {
      return {
        ok: false,
        message: `The address line needs to fit in ${ADDRESS_MAX} characters.`,
      };
    }
    patch.address_line = address;
  }
  if (input.city !== undefined) {
    const city = optionalText(input.city, CITY_MAX);
    if (!city.ok) return city;
    patch.city = city.value;
  }
  if (input.postcode !== undefined) {
    const postcode = optionalText(input.postcode, POSTCODE_MAX);
    if (!postcode.ok) return postcode;
    patch.postcode = postcode.value;
  }
  if (input.move_in_date !== undefined) {
    const moveInDate = optionalDate(input.move_in_date);
    if (!moveInDate.ok) return moveInDate;
    patch.move_in_date = moveInDate.value;
  }
  if (input.notes !== undefined) {
    const notes = optionalText(input.notes, RECORD_NOTES_MAX);
    if (!notes.ok) return notes;
    patch.notes = notes.value;
  }

  if (Object.keys(patch).length === 0) return { ok: true };

  const { error } = await admin
    .from("move_in_records")
    .update(patch)
    .eq("id", record.id)
    .eq("user_id", auth.user.id);
  if (error) {
    console.error("[record] updateRecord failed:", error.message);
    return {
      ok: false,
      message: "We couldn't save your changes — they're still here in this tab, just not saved with us yet.",
    };
  }
  return { ok: true };
}

// ── Rooms ───────────────────────────────────────────────────────────────────

export type AddRoomResult = { ok: true; room: RoomRow } | Fail;

export async function addRoom(
  recordId: string,
  name: string,
): Promise<AddRoomResult> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const admin = supabaseAdmin();

  const record = await ownedRecord(admin, recordId, auth.user.id);
  if (!record) return { ok: false, message: RECORD_NOT_FOUND_MSG };

  const trimmed = (name ?? "").trim();
  if (trimmed.length === 0) {
    return { ok: false, message: "Give the room a name — even just \"Hall\" works." };
  }
  if (trimmed.length > ROOM_NAME_MAX) {
    return {
      ok: false,
      message: `Room names need to fit in ${ROOM_NAME_MAX} characters.`,
    };
  }

  // Append at the end: position = current max + 1.
  const { data: last } = await admin
    .from("move_in_rooms")
    .select("position")
    .eq("record_id", record.id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const position = (last?.position ?? -1) + 1;

  const { data: room, error } = await admin
    .from("move_in_rooms")
    .insert({ record_id: record.id, name: trimmed, position })
    .select()
    .single();
  if (error || !room) {
    console.error("[record] addRoom failed:", error?.message);
    return {
      ok: false,
      message: "We couldn't add that room — nothing was saved. Try again in a moment.",
    };
  }
  return { ok: true, room };
}

export async function updateRoomNotes(
  roomId: string,
  notes: string,
): Promise<SimpleResult> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const admin = supabaseAdmin();

  const room = await ownedRoom(admin, roomId, auth.user.id);
  if (!room) return { ok: false, message: ROOM_NOT_FOUND_MSG };

  const clean = optionalText(notes, ROOM_NOTES_MAX);
  if (!clean.ok) return clean;

  const { error } = await admin
    .from("move_in_rooms")
    .update({ notes: clean.value })
    .eq("id", room.id);
  if (error) {
    console.error("[record] updateRoomNotes failed:", error.message);
    return {
      ok: false,
      message: "We couldn't save these notes — they're still here in this tab, just not saved with us yet.",
    };
  }
  return { ok: true };
}

export type DeleteRoomResult = { ok: true; photosRemoved: number } | Fail;

/**
 * Removes a room: its photos' storage objects first, then the row (cascade
 * takes the photo rows). If storage removal fails the room is left intact —
 * we never delete the database trail while the files still exist.
 */
export async function deleteRoom(roomId: string): Promise<DeleteRoomResult> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const admin = supabaseAdmin();

  const room = await ownedRoom(admin, roomId, auth.user.id);
  if (!room) return { ok: false, message: ROOM_NOT_FOUND_MSG };

  const { data: photoRows, error: photosErr } = await admin
    .from("move_in_photos")
    .select("storage_path")
    .eq("room_id", room.id);
  if (photosErr) {
    console.error("[record] deleteRoom photo lookup failed:", photosErr.message);
    return { ok: false, message: "We couldn't remove this room — it's untouched. Try again in a moment." };
  }

  const paths = (photoRows ?? []).map((p) => p.storage_path);
  let removed = 0;
  if (paths.length > 0) {
    const removal = await removePaths(admin, paths);
    if (!removal.ok) {
      return {
        ok: false,
        message: "We couldn't remove this room's photos from storage, so the room is untouched. Try again in a moment.",
      };
    }
    removed = removal.removed;
  }

  const { error: deleteErr } = await admin
    .from("move_in_rooms")
    .delete()
    .eq("id", room.id);
  if (deleteErr) {
    console.error("[record] deleteRoom row delete failed:", deleteErr.message);
    return {
      ok: false,
      message: "The room's photo files were removed but the room itself wouldn't delete. Try again in a moment.",
    };
  }

  return { ok: true, photosRemoved: removed };
}

// ── Photo notes ─────────────────────────────────────────────────────────────

export async function updatePhotoNote(
  photoId: string,
  note: string,
): Promise<SimpleResult> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const admin = supabaseAdmin();

  if (!UUID_RE.test(photoId)) {
    return { ok: false, message: PHOTO_NOT_FOUND_MSG };
  }
  const { data: photo, error } = await admin
    .from("move_in_photos")
    .select("id, record_id")
    .eq("id", photoId)
    .maybeSingle();
  if (error || !photo) return { ok: false, message: PHOTO_NOT_FOUND_MSG };

  const record = await ownedRecord(admin, photo.record_id, auth.user.id);
  if (!record) return { ok: false, message: PHOTO_NOT_FOUND_MSG };

  const clean = optionalText(note, PHOTO_NOTE_MAX);
  if (!clean.ok) return clean;

  const { error: updateErr } = await admin
    .from("move_in_photos")
    .update({ note: clean.value })
    .eq("id", photo.id);
  if (updateErr) {
    console.error("[record] updatePhotoNote failed:", updateErr.message);
    return {
      ok: false,
      message: "This note didn't save — it's still here in this tab. Try again in a moment.",
    };
  }
  return { ok: true };
}

// ── deleteRecord ────────────────────────────────────────────────────────────

export type DeleteRecordResult =
  | {
      ok: true;
      /** move_in_photos rows that existed when deletion started. */
      photoRows: number;
      /** Storage objects actually removed from the bucket. */
      filesRemoved: number;
      /** True when filesRemoved doesn't match what we set out to remove. */
      mismatch: boolean;
    }
  | Fail;

/**
 * Deletes the record and everything in it. Order matters:
 *
 *   1. Collect every storage object under the user's record prefix
 *      (`{userId}/{recordId}/…`) AND every storage_path on the photo rows —
 *      the union covers both, so nothing is missed if the two ever drift.
 *   2. Remove the storage objects. Failure here ABORTS — the record stays.
 *   3. Delete the record row (cascade removes rooms + photo rows).
 *   4. Write the audit row and return honest counts.
 */
export async function deleteRecord(
  recordId: string,
): Promise<DeleteRecordResult> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const { user } = auth;
  const admin = supabaseAdmin();

  const record = await ownedRecord(admin, recordId, user.id);
  if (!record) return { ok: false, message: RECORD_NOT_FOUND_MSG };

  const { data: photoRows, error: photosErr } = await admin
    .from("move_in_photos")
    .select("storage_path")
    .eq("record_id", record.id);
  if (photosErr) {
    console.error("[record] deleteRecord photo lookup failed:", photosErr.message);
    return {
      ok: false,
      message: "We couldn't start the deletion — your record is untouched. Try again in a moment.",
    };
  }
  const rowCount = photoRows?.length ?? 0;

  // Union of the listed prefix and the row paths (de-duplicated).
  let listedPaths: string[] = [];
  try {
    listedPaths = await listAllPaths(admin, `${user.id}/${record.id}`);
  } catch (err) {
    console.error("[record] deleteRecord storage listing failed:", err);
    return {
      ok: false,
      message: "We couldn't read the photo storage, so we've left your record untouched. Try again in a moment.",
    };
  }
  const allPaths = Array.from(
    new Set([...listedPaths, ...(photoRows ?? []).map((p) => p.storage_path)]),
  );

  let filesRemoved = 0;
  if (allPaths.length > 0) {
    const removal = await removePaths(admin, allPaths);
    if (!removal.ok) {
      return {
        ok: false,
        message: "We couldn't remove the photos from storage, so we've left your record untouched. Try again in a moment.",
      };
    }
    filesRemoved = removal.removed;
  }

  const { error: deleteErr } = await admin
    .from("move_in_records")
    .delete()
    .eq("id", record.id)
    .eq("user_id", user.id);
  if (deleteErr) {
    console.error("[record] deleteRecord row delete failed:", deleteErr.message);
    return {
      ok: false,
      message: "The photo files were removed but the record itself wouldn't delete. Try again in a moment.",
    };
  }

  const mismatch = filesRemoved !== allPaths.length || filesRemoved < rowCount;

  await logAudit({
    action: "record.deleted",
    entityType: "move_in_record",
    entityId: record.id,
    actorId: user.id,
    actorEmail: user.email,
    metadata: {
      photo_rows: rowCount,
      files_attempted: allPaths.length,
      files_removed: filesRemoved,
      mismatch,
    },
  });

  return { ok: true, photoRows: rowCount, filesRemoved, mismatch };
}

// ── Storage helpers ─────────────────────────────────────────────────────────

/**
 * Recursively list every object path under `prefix` in the move-in bucket.
 * Supabase storage list() is per-folder: entries without an id are folders.
 */
async function listAllPaths(admin: Admin, prefix: string): Promise<string[]> {
  const out: string[] = [];
  const stack: string[] = [prefix];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let offset = 0;
    for (;;) {
      const { data, error } = await admin.storage
        .from(BUCKET)
        .list(dir, { limit: 1000, offset });
      if (error) throw new Error(error.message);
      if (!data || data.length === 0) break;
      for (const entry of data) {
        if (entry.id) out.push(`${dir}/${entry.name}`);
        else stack.push(`${dir}/${entry.name}`);
      }
      if (data.length < 1000) break;
      offset += data.length;
    }
  }
  return out;
}

/** Remove paths in chunks; returns how many objects storage reports removed. */
async function removePaths(
  admin: Admin,
  paths: string[],
): Promise<{ ok: true; removed: number } | { ok: false }> {
  let removed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const { data, error } = await admin.storage.from(BUCKET).remove(chunk);
    if (error) {
      console.error("[record] storage remove failed:", error.message);
      return { ok: false };
    }
    removed += data?.length ?? 0;
  }
  return { ok: true, removed };
}
