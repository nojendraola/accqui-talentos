"use server";

// Property photo evidence — authorisation, upload and the finalisation commit.
//
// ── THE CORE RULE ──────────────────────────────────────────────────────────
// A valid capture session is NECESSARY but NOT SUFFICIENT. Between opening the
// camera and saving a photo, a room claim can lapse, a participant can be
// revoked, an inspection can close and a session can expire — so the ENTIRE
// evidence context is re-resolved from the inspection outward on every call.
// Nothing is carried over from the moment the camera opened.
//
// ── WHAT THE BROWSER SUPPLIES, AND WHAT IT CANNOT ──────────────────────────
// It sends identifiers to look things up with: inspectionId, inspectionRoomId,
// captureSessionId, an idempotency key and a device-reported capture time.
// It does NOT send: the object path, the room scope, the subject occupancy, the
// participant, the occupancy, the property, the receipt time or the hash. Those
// are derived server-side, because each of them is a claim about whose evidence
// this is.
//
// ── BYTES NEVER FLOW THROUGH HERE ──────────────────────────────────────────
// A server action is the wrong pipe for image data. The browser PUTs directly to
// private storage against a short-lived signed token minted for ONE
// predetermined object key — not a bucket credential, and not reusable to
// overwrite anything else.

import { createHash } from "node:crypto";
import { supabaseServer } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import {
  resolveInspectionActor,
  type ActorOccupancy,
  type ActorParticipant,
} from "@/lib/property/inspection-actor";
import {
  PROPERTY_EVIDENCE_BUCKET,
  PROPERTY_PHOTO_MIME,
  PROPERTY_ANALYSIS_MAX_EDGE_PX,
  PROPERTY_THUMBNAIL_MAX_EDGE_PX,
  checkPhotoBytes,
  checkPhotoDimensions,
  finalisationDeadline,
  finalisationWindowOpen,
  isAcceptedPhotoMime,
  isCanonicalSha256,
  isPlausibleClientCaptureTime,
  isUuid,
  propertyMediaObjectPath,
  uploadAuthorizationExpiry,
  uploadWindowOpen,
  type RoomScope,
} from "@/lib/property/media";
import {
  canReadPropertyMedia,
  PROPERTY_MEDIA_READ_URL_TTL_SECONDS,
} from "@/lib/property/media-access";
import {
  isCaptureEnabled,
  isSessionUsable,
  inspectionAllowsCapture,
  participantAllowsCapture,
} from "@/lib/property/capture-session";
import { isOccupancyAssignedToPrivateRoomAtInspection } from "@/lib/property/inspection-access";
import { evidenceStorageFor } from "@/lib/property/evidence-storage";
import type { InspectionStatus } from "@/lib/property/inspection";
import type { OccupancyStatus } from "@/lib/property/occupancy";

// sharp 0.35's exports map has no "types" condition, so bundler resolution
// cannot see its declarations. Same narrow local typing as src/lib/pdf/moveInPdf.ts.
// @ts-expect-error -- sharp 0.35 ships no bundler-resolvable declarations
import sharpUntyped from "sharp";

interface SharpPipeline {
  metadata(): Promise<{ format?: string; width?: number; height?: number }>;
  rotate(): SharpPipeline;
  resize(o: { width: number; height: number; fit: "inside"; withoutEnlargement: boolean }): SharpPipeline;
  jpeg(o: { quality: number }): SharpPipeline;
  webp(o: { quality: number }): SharpPipeline;
  toBuffer(): Promise<Buffer>;
}
const sharp = sharpUntyped as (input: Uint8Array) => SharpPipeline;

/**
 * The media row, straight from the generated schema.
 *
 * Read whole ONLY on the server. Nothing here is safe to hand to a client
 * verbatim — `PropertyPhotoView` below is what callers get.
 */
type PropertyMediaRow = Database["public"]["Tables"]["property_media"]["Row"];

// ── Public shapes ──────────────────────────────────────────────────────────

/** Everything the browser needs to upload, and nothing more. */
export interface PhotoUploadAuthorization {
  mediaId: string;
  bucket: string;
  path: string;
  token: string;
  expiresAt: string;
}

/** The safe projection of a media row. No object paths, no hash, no location. */
export interface PropertyPhotoView {
  id: string;
  inspectionRoomId: string;
  status: string;
  captureMethod: string;
  /** Accqui's receipt time — the timestamp we vouch for. */
  receivedAt: string | null;
  /** Device-reported. Labelled as such wherever it is shown. */
  clientCapturedAt: string | null;
  width: number | null;
  height: number | null;
  /** Short-lived signed URL, or null when not readable/ready. */
  thumbnailUrl: string | null;
}

export type UploadAuthResult =
  | { ok: true; authorization: PhotoUploadAuthorization }
  | { ok: false; code: UploadRejection; message: string };

export type UploadRejection =
  | "FEATURE_DISABLED"
  | "NOT_ELIGIBLE"
  | "SESSION_EXPIRED"
  | "ROOM_NOT_PERMITTED"
  | "BAD_REQUEST"
  | "FAILED";

export type FinalizeResult =
  | { ok: true; photo: PropertyPhotoView }
  | { ok: false; code: FinalizeRejection; message: string };

export type FinalizeRejection =
  | "NOT_ELIGIBLE"
  | "NOT_FOUND"
  | "WINDOW_CLOSED"
  | "OBJECT_MISSING"
  | "REJECTED_CONTENT"
  | "FAILED";

// ── Actor resolution ───────────────────────────────────────────────────────

interface ActorContext {
  userId: string;
  propertyId: string;
  inspectionId: string;
  participantId: string;
  occupancyId: string;
  inspectionStatus: InspectionStatus;
  windowStartsOn: string;
  windowEndsOn: string;
}

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

/**
 * Bind the caller to the EXACT participant and occupancy for this inspection.
 *
 * This is the fix for the returning-occupant defect. It never asks "which
 * occupancy does this user have at this property?" — a question with no single
 * right answer once somebody has lived somewhere twice. It fetches ALL of their
 * occupancies and lets the inspection's own participant row select which one is
 * acting, failing closed if that is not exactly one.
 *
 * Every Prompt 4 evidence write goes through here. `getPropertyAuthority()` must
 * not be used to choose an occupancy for media.
 */
async function resolveInspectionActorContext(
  inspectionId: string,
  userId: string,
): Promise<{ ctx: ActorContext } | { deny: FinalizeRejection }> {
  if (!isUuid(inspectionId)) return { deny: "NOT_ELIGIBLE" };
  const db = supabaseAdmin();

  const { data: inspection } = await db
    .from("property_inspections")
    .select("id, property_id, status, window_starts_at, window_ends_at")
    .eq("id", inspectionId)
    .maybeSingle();
  if (!inspection) return { deny: "NOT_ELIGIBLE" };

  const [{ data: occRows }, { data: partRows }] = await Promise.all([
    db
      .from("property_occupancies")
      .select("id, property_id, user_id, status, starts_on, ends_on")
      .eq("property_id", inspection.property_id)
      .eq("user_id", userId),
    db
      .from("inspection_participants")
      .select("id, inspection_id, property_id, property_occupancy_id, status")
      .eq("inspection_id", inspection.id),
  ]);

  const occupancies: ActorOccupancy[] = (occRows ?? []).map((o) => ({
    id: o.id,
    propertyId: o.property_id,
    userId: o.user_id,
    status: o.status as OccupancyStatus,
    startsOn: o.starts_on,
    endsOn: o.ends_on,
  }));
  const participants: ActorParticipant[] = (partRows ?? []).map((p) => ({
    id: p.id,
    inspectionId: p.inspection_id,
    propertyId: p.property_id,
    propertyOccupancyId: p.property_occupancy_id,
    status: p.status,
  }));

  const windowStartsOn = new Date(inspection.window_starts_at).toISOString().slice(0, 10);
  const windowEndsOn = new Date(Date.parse(inspection.window_ends_at) - 1)
    .toISOString()
    .slice(0, 10);

  const resolved = resolveInspectionActor(occupancies, participants, {
    id: inspection.id,
    propertyId: inspection.property_id,
    status: inspection.status as InspectionStatus,
    windowStartsOn,
    windowEndsOn,
  });
  if (!resolved.ok) return { deny: "NOT_ELIGIBLE" };

  if (!participantAllowsCapture(resolved.participant.status)) {
    return { deny: "NOT_ELIGIBLE" };
  }

  return {
    ctx: {
      userId,
      propertyId: inspection.property_id,
      inspectionId: inspection.id,
      participantId: resolved.participant.id,
      occupancyId: resolved.occupancy.id,
      inspectionStatus: inspection.status as InspectionStatus,
      windowStartsOn,
      windowEndsOn,
    },
  };
}

// ── Full evidence re-authorisation ─────────────────────────────────────────

interface RoomContext {
  inspectionRoomId: string;
  propertyRoomId: string;
  scope: RoomScope;
  subjectOccupancyId: string | null;
}

/**
 * Re-run every condition that must hold for THIS participant to persist evidence
 * into THIS room, right now.
 *
 * Which changes block a save, decided deliberately:
 *   inspection no longer IN_PROGRESS   → BLOCK. Capture into a finished record
 *                                        would corrupt it.
 *   participant revoked / left         → BLOCK. No standing, no evidence.
 *   property archived / not England    → BLOCK. Out of scope by policy.
 *   capture session expired            → BLOCK at authorisation (see §29 for why
 *                                        finalisation is bounded differently).
 *   private-room assignment invalid    → BLOCK. This is the privacy boundary.
 *   room claim expired                 → ALLOW. A claim is coordination with a
 *                                        TTL, never an evidence right — it exists
 *                                        so two housemates don't photograph the
 *                                        same room, not to decide who may. Losing
 *                                        a claim mid-photo must not destroy the
 *                                        work someone just did.
 */
async function authorizeRoomForEvidence(
  ctx: ActorContext,
  inspectionRoomId: string,
): Promise<{ room: RoomContext } | { deny: UploadRejection }> {
  if (!isUuid(inspectionRoomId)) return { deny: "BAD_REQUEST" };
  const db = supabaseAdmin();

  if (!inspectionAllowsCapture(ctx.inspectionStatus)) return { deny: "NOT_ELIGIBLE" };

  const { data: property } = await db
    .from("properties")
    .select("id, status, jurisdiction")
    .eq("id", ctx.propertyId)
    .maybeSingle();
  if (!property || property.status !== "ACTIVE" || property.jurisdiction !== "ENGLAND") {
    return { deny: "NOT_ELIGIBLE" };
  }

  const { data: room } = await db
    .from("inspection_rooms")
    .select("id, inspection_id, property_id, property_room_id, room_scope, status")
    .eq("id", inspectionRoomId)
    .maybeSingle();
  // The room must belong to THIS inspection — an id from another inspection is a
  // lookup that fails, never an assertion we act on.
  if (!room || room.inspection_id !== ctx.inspectionId || room.property_id !== ctx.propertyId) {
    return { deny: "ROOM_NOT_PERMITTED" };
  }

  const scope = room.room_scope as RoomScope;

  if (scope === "PRIVATE") {
    // The temporally-valid assignment decides, compared against the INSPECTION
    // WINDOW rather than "who has the room now".
    const { data: assignments } = await db
      .from("room_occupancy_assignments")
      .select("room_id, property_occupancy_id, starts_on, ends_on")
      .eq("room_id", room.property_room_id);

    const allowed = isOccupancyAssignedToPrivateRoomAtInspection(
      ctx.occupancyId,
      room.property_room_id,
      (assignments ?? []).map((a) => ({
        roomId: a.room_id,
        propertyOccupancyId: a.property_occupancy_id,
        startsOn: a.starts_on,
        endsOn: a.ends_on,
      })),
      { windowStartsOn: ctx.windowStartsOn, windowEndsOn: ctx.windowEndsOn },
    );
    if (!allowed) return { deny: "ROOM_NOT_PERMITTED" };

    return {
      room: {
        inspectionRoomId: room.id,
        propertyRoomId: room.property_room_id,
        scope,
        // Derived here, never accepted from the browser.
        subjectOccupancyId: ctx.occupancyId,
      },
    };
  }

  return {
    room: {
      inspectionRoomId: room.id,
      propertyRoomId: room.property_room_id,
      scope: "SHARED",
      subjectOccupancyId: null,
    },
  };
}

// ── 1. AUTHORISE ───────────────────────────────────────────────────────────

export async function requestPhotoUploadAuthorization(input: {
  inspectionId: string;
  inspectionRoomId: string;
  captureSessionId: string;
  idempotencyKey: string;
  clientCapturedAt?: string;
}): Promise<UploadAuthResult> {
  // The flag is checked HERE, in the server action. Hiding the UI is never the
  // control.
  if (!isCaptureEnabled()) {
    return { ok: false, code: "FEATURE_DISABLED", message: "Move-In capture isn't available yet." };
  }

  const userId = await currentUserId();
  if (!userId) {
    return { ok: false, code: "NOT_ELIGIBLE", message: "Please sign in first." };
  }

  const idempotencyKey = String(input?.idempotencyKey ?? "").trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    return { ok: false, code: "BAD_REQUEST", message: "We couldn't start that upload. Try again." };
  }

  const resolved = await resolveInspectionActorContext(String(input?.inspectionId ?? ""), userId);
  if ("deny" in resolved) {
    return { ok: false, code: "NOT_ELIGIBLE", message: "You can't add photos here." };
  }
  const ctx = resolved.ctx;

  const roomAuth = await authorizeRoomForEvidence(ctx, String(input?.inspectionRoomId ?? ""));
  if ("deny" in roomAuth) {
    return {
      ok: false,
      code: roomAuth.deny,
      message:
        roomAuth.deny === "ROOM_NOT_PERMITTED"
          ? "You can't add photos to that room."
          : "You can't add photos here.",
    };
  }
  const room = roomAuth.room;

  const db = supabaseAdmin();
  const now = new Date();

  // The session must belong to THIS participant AND THIS inspection, and be live
  // by the SERVER clock. The composite FKs make a mismatched pairing
  // unrepresentable at insert; this gives an honest refusal before we get there.
  const { data: session } = await db
    .from("capture_sessions")
    .select("id, inspection_id, inspection_participant_id, status, started_at, expires_at")
    .eq("id", String(input?.captureSessionId ?? ""))
    .maybeSingle();
  if (
    !session ||
    session.inspection_id !== ctx.inspectionId ||
    session.inspection_participant_id !== ctx.participantId ||
    !isSessionUsable(
      { status: session.status as "ACTIVE", startedAt: session.started_at, expiresAt: session.expires_at },
      now,
    )
  ) {
    return {
      ok: false,
      code: "SESSION_EXPIRED",
      message: "Your location check has expired. Check your location again to carry on.",
    };
  }

  // ── Idempotency: one intent, one media row. ──
  // A double tap, a retried request or a lost response must not mint a second
  // piece of evidence for the same photograph.
  const { data: existing } = await db
    .from("property_media")
    .select("*")
    .eq("inspection_participant_id", ctx.participantId)
    .eq("inspection_room_id", room.inspectionRoomId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existing) {
    const row = existing as PropertyMediaRow;
    // Still uploadable → hand back a fresh token for the SAME object path.
    if (row.status === "PENDING_UPLOAD" && uploadWindowOpen(new Date(row.authorized_at), now)) {
      const signed = await mintUploadToken(row.original_object_path);
      if (!signed) {
        return { ok: false, code: "FAILED", message: "We couldn't start that upload. Try again." };
      }
      return {
        ok: true,
        authorization: {
          mediaId: row.id,
          bucket: PROPERTY_EVIDENCE_BUCKET,
          path: row.original_object_path,
          token: signed,
          expiresAt: row.upload_expires_at,
        },
      };
    }
    // Anything else (already committed, expired, quarantined) is not re-authorised.
    return {
      ok: false,
      code: row.status === "READY" ? "BAD_REQUEST" : "FAILED",
      message:
        row.status === "READY"
          ? "That photo is already saved."
          : "That upload can't be resumed. Take the photo again.",
    };
  }

  const clientCapturedAt = isPlausibleClientCaptureTime(input?.clientCapturedAt, now)
    ? new Date(String(input.clientCapturedAt)).toISOString()
    : null;

  // Server generates the id so it can generate the path before inserting.
  const mediaId = crypto.randomUUID();
  const path = propertyMediaObjectPath(
    { propertyId: ctx.propertyId, inspectionId: ctx.inspectionId, mediaId },
    "original",
  );

  const { data: created, error: insertError } = await db
    .from("property_media")
    .insert({
      id: mediaId,
      property_id: ctx.propertyId,
      inspection_id: ctx.inspectionId,
      inspection_room_id: room.inspectionRoomId,
      property_room_id: room.propertyRoomId,
      inspection_participant_id: ctx.participantId,
      property_occupancy_id: ctx.occupancyId,
      capture_session_id: session.id,
      original_object_path: path,
      upload_expires_at: uploadAuthorizationExpiry(now).toISOString(),
      finalisation_deadline: finalisationDeadline(now).toISOString(),
      room_scope_snapshot: room.scope,
      subject_occupancy_id: room.subjectOccupancyId,
      idempotency_key: idempotencyKey,
      client_captured_at: clientCapturedAt,
    })
    .select("id, original_object_path, upload_expires_at")
    .single();

  if (insertError || !created) {
    console.error("[property-media] authorisation insert failed:", insertError?.message);
    return { ok: false, code: "FAILED", message: "We couldn't start that upload. Try again." };
  }

  const token = await mintUploadToken(created.original_object_path);
  if (!token) {
    // No bytes were written; drop the row so it isn't a phantom pending upload.
    await db.from("property_media").delete().eq("id", created.id);
    return { ok: false, code: "FAILED", message: "We couldn't start that upload. Try again." };
  }

  await logAudit({
    action: "photo_upload_authorized",
    actorId: userId,
    entityType: "property_inspection",
    entityId: ctx.inspectionId,
    metadata: {
      media_id: created.id,
      property_id: ctx.propertyId,
      inspection_room_id: room.inspectionRoomId,
      participant_id: ctx.participantId,
      status: "PENDING_UPLOAD",
    },
  });

  return {
    ok: true,
    authorization: {
      mediaId: created.id,
      bucket: PROPERTY_EVIDENCE_BUCKET,
      path: created.original_object_path,
      token,
      expiresAt: created.upload_expires_at,
    },
  };
}

/**
 * One token, one predetermined key. Never a bucket credential.
 *
 * ── WHY A REPLAYED TOKEN CANNOT SWAP COMMITTED BYTES ──────────────────────
 * The token authorises a PUT to exactly this key and nothing else, so it cannot
 * reach another participant's evidence. It is minted WITHOUT `upsert`, so once
 * an object exists at the key a second PUT is refused by storage — which is what
 * stops someone re-uploading after finalisation to make the stored bytes differ
 * from the recorded SHA-256.
 *
 * Supabase's own token lifetime is longer than our 5-minute policy window, so a
 * late PUT can still land BEFORE anything is committed. That is harmless: it
 * cannot become evidence, because finalisation independently enforces the
 * authorisation-based deadline and would refuse it. The result is an orphan
 * object, which is the reaper's problem, not an integrity one.
 *
 * The `upsert` behaviour is a storage-layer property this code depends on and
 * cannot assert from Postgres — it is listed as a storage-integration check.
 */
async function mintUploadToken(path: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .storage.from(PROPERTY_EVIDENCE_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data) {
    console.error("[property-media] signed upload mint failed:", error?.message);
    return null;
  }
  return data.token;
}

// ── 2. FINALISE — the evidence commit point ────────────────────────────────

export async function finalizePropertyPhoto(mediaId: string): Promise<FinalizeResult> {
  const userId = await currentUserId();
  if (!userId) {
    return { ok: false, code: "NOT_ELIGIBLE", message: "Please sign in first." };
  }
  if (!isUuid(mediaId)) {
    return { ok: false, code: "NOT_FOUND", message: "We couldn't find that photo." };
  }

  const db = supabaseAdmin();
  const { data: found } = await db.from("property_media").select("*").eq("id", mediaId).maybeSingle();
  if (!found) {
    return { ok: false, code: "NOT_FOUND", message: "We couldn't find that photo." };
  }
  const row = found as PropertyMediaRow;

  // ── AUTHORISE FIRST. NOTHING ABOVE THIS RETURNS ROW DATA. ────────────────
  //
  // This ordering is load-bearing. An earlier version answered the idempotent
  // "already READY" case BEFORE authorising, which meant any signed-in user who
  // knew a media UUID got back a photo view — including a freshly minted signed
  // thumbnail URL — for somebody else's evidence. The shortcut has to sit BELOW
  // the check, not above it: whether a row happens to be finished says nothing
  // about who is allowed to see it.
  //
  // The row's own ids are not trusted as authority either; they are compared
  // against what we independently resolve for THIS caller.
  const resolved = await resolveInspectionActorContext(row.inspection_id, userId);
  if ("deny" in resolved) {
    return { ok: false, code: "NOT_ELIGIBLE", message: "You can't save that photo." };
  }
  const ctx = resolved.ctx;
  if (
    row.inspection_participant_id !== ctx.participantId ||
    row.property_occupancy_id !== ctx.occupancyId ||
    row.property_id !== ctx.propertyId
  ) {
    return { ok: false, code: "NOT_ELIGIBLE", message: "You can't save that photo." };
  }

  // Already committed: finalisation is idempotent, so a lost response followed by
  // a retry returns the same evidence rather than erroring or duplicating it.
  if (row.status === "READY") {
    return { ok: true, photo: await toPhotoView(row, true) };
  }
  if (row.status !== "PENDING_UPLOAD" && row.status !== "UPLOADED" && row.status !== "FINALISING") {
    return { ok: false, code: "NOT_FOUND", message: "That photo can no longer be saved." };
  }

  const now = new Date();
  // BOUNDED GRACE. The capture session is deliberately not re-demanded here: it
  // gated authorisation, and requiring it again would strand a photo whose
  // upload and hashing straddled the session's final minute. The bound runs from
  // authorisation and cannot be extended by anything the client does.
  if (!finalisationWindowOpen(new Date(row.authorized_at), now)) {
    await markStatus(row.id, "FAILED");
    return {
      ok: false,
      code: "WINDOW_CLOSED",
      message: "That photo took too long to save. Take it again.",
    };
  }

  await markStatus(row.id, row.status === "PENDING_UPLOAD" ? "UPLOADED" : row.status);
  await markStatus(row.id, "FINALISING");

  // ── Inspect what is ACTUALLY stored at the path the database recorded. ──
  const { data: blob, error: dlError } = await db.storage
    .from(PROPERTY_EVIDENCE_BUCKET)
    .download(row.original_object_path);
  if (dlError || !blob) {
    await markStatus(row.id, "FAILED");
    return {
      ok: false,
      code: "OBJECT_MISSING",
      message: "Your photo didn't reach Accqui. Take it again.",
    };
  }

  const bytes = Buffer.from(await blob.arrayBuffer());

  const sizeCheck = checkPhotoBytes(bytes.byteLength);
  if (!sizeCheck.ok) {
    await quarantine(row.id, userId, ctx.inspectionId, `size:${sizeCheck.code}`);
    return { ok: false, code: "REJECTED_CONTENT", message: "That photo is too large to save." };
  }

  // MIME from the DECODED bytes, never from a header the uploader controls.
  let meta: { format?: string; width?: number; height?: number };
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    await quarantine(row.id, userId, ctx.inspectionId, "decode:failed");
    return { ok: false, code: "REJECTED_CONTENT", message: "We couldn't read that photo." };
  }
  const actualMime = meta.format === "jpeg" ? "image/jpeg" : `image/${meta.format ?? "unknown"}`;
  if (!isAcceptedPhotoMime(actualMime) || actualMime !== PROPERTY_PHOTO_MIME) {
    await quarantine(row.id, userId, ctx.inspectionId, `mime:${meta.format ?? "unknown"}`);
    return { ok: false, code: "REJECTED_CONTENT", message: "That isn't a photo format we can save." };
  }

  const dimCheck = checkPhotoDimensions(meta.width, meta.height);
  if (!dimCheck.ok) {
    await quarantine(row.id, userId, ctx.inspectionId, `dimensions:${dimCheck.code}`);
    return { ok: false, code: "REJECTED_CONTENT", message: "We couldn't read that photo." };
  }

  // THE evidence hash: computed from the stored original, by us.
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (!isCanonicalSha256(sha256)) {
    await markStatus(row.id, "FAILED");
    return { ok: false, code: "FAILED", message: "We couldn't finish saving that photo." };
  }

  const { data: committed, error: commitError } = await db
    .from("property_media")
    .update({
      status: "READY",
      mime_type: PROPERTY_PHOTO_MIME,
      size_bytes: bytes.byteLength,
      width: meta.width ?? null,
      height: meta.height ?? null,
      sha256,
      // Server clock only — the browser never supplies this.
      server_received_at: now.toISOString(),
      finalised_at: now.toISOString(),
    })
    .eq("id", row.id)
    .eq("status", "FINALISING")
    .select("*")
    .single();

  if (commitError || !committed) {
    // The `.eq("status","FINALISING")` guard means a CONCURRENT finalise that
    // already committed this row lands here with zero rows updated. That is a
    // success, not a failure — re-read before reporting, or a double tap would
    // tell the user their photo was lost while it sits safely committed.
    const { data: raced } = await db.from("property_media").select("*").eq("id", row.id).maybeSingle();
    if (raced && (raced as PropertyMediaRow).status === "READY") {
      return { ok: true, photo: await toPhotoView(raced as PropertyMediaRow, true) };
    }
    console.error("[property-media] commit failed:", commitError?.message);
    return { ok: false, code: "FAILED", message: "Your photo reached Accqui, but we couldn't finish saving it." };
  }

  await logAudit({
    action: "photo_finalised",
    actorId: userId,
    entityType: "property_inspection",
    entityId: ctx.inspectionId,
    metadata: {
      media_id: row.id,
      property_id: ctx.propertyId,
      inspection_room_id: row.inspection_room_id,
      participant_id: ctx.participantId,
      status: "READY",
    },
  });

  // Derivatives are best-effort and DO NOT gate the evidence. A thumbnail that
  // fails to render says nothing about whether the original is valid.
  const readyRow = committed as PropertyMediaRow;
  await generateDerivatives(readyRow, bytes).catch((err) => {
    console.error("[property-media] derivative generation failed:", err);
  });

  return { ok: true, photo: await toPhotoView(readyRow, true) };
}

async function markStatus(id: string, status: string): Promise<void> {
  await supabaseAdmin().from("property_media").update({ status }).eq("id", id);
}

async function quarantine(
  id: string,
  userId: string,
  inspectionId: string,
  reason: string,
): Promise<void> {
  // The bytes are kept for now rather than destroyed: a quarantined object is
  // the evidence for why it was refused. Erasure is the purge path's job.
  await supabaseAdmin()
    .from("property_media")
    .update({ status: "QUARANTINED", quarantined_at: new Date().toISOString() })
    .eq("id", id);
  await logAudit({
    action: "photo_quarantined",
    actorId: userId,
    entityType: "property_inspection",
    entityId: inspectionId,
    metadata: { media_id: id, status: "QUARANTINED", reason },
  });
}

/**
 * Thumbnail + analysis derivative.
 *
 * The ORIGINAL IS NEVER TOUCHED — not resized, re-encoded, rotated or
 * overwritten. These are new objects at their own keys, and they are freely
 * regenerable, which is exactly why they are not part of the integrity claim.
 */
async function generateDerivatives(row: PropertyMediaRow, bytes: Buffer): Promise<void> {
  const db = supabaseAdmin();
  await db.from("property_media").update({ derivative_status: "PENDING" }).eq("id", row.id);

  const base = { propertyId: row.property_id, inspectionId: row.inspection_id, mediaId: row.id };
  const thumbPath = propertyMediaObjectPath(base, "thumbnail");
  const analysisPath = propertyMediaObjectPath(base, "analysis");

  try {
    const thumb = await sharp(bytes)
      .rotate()
      .resize({
        width: PROPERTY_THUMBNAIL_MAX_EDGE_PX,
        height: PROPERTY_THUMBNAIL_MAX_EDGE_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 78 })
      .toBuffer();

    const analysis = await sharp(bytes)
      .rotate()
      .resize({
        width: PROPERTY_ANALYSIS_MAX_EDGE_PX,
        height: PROPERTY_ANALYSIS_MAX_EDGE_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85 })
      .toBuffer();

    const store = db.storage.from(PROPERTY_EVIDENCE_BUCKET);
    const [t, a] = await Promise.all([
      store.upload(thumbPath, thumb, { contentType: "image/webp", upsert: true }),
      store.upload(analysisPath, analysis, { contentType: PROPERTY_PHOTO_MIME, upsert: true }),
    ]);
    if (t.error || a.error) throw t.error ?? a.error;

    await db
      .from("property_media")
      .update({
        thumbnail_object_path: thumbPath,
        analysis_object_path: analysisPath,
        derivative_status: "READY",
      })
      .eq("id", row.id);
  } catch (err) {
    // The evidence stays READY. Only the derivative status records the failure.
    await db.from("property_media").update({ derivative_status: "FAILED" }).eq("id", row.id);
    throw err;
  }
}

// ── 3. READ ────────────────────────────────────────────────────────────────

export async function getPropertyPhoto(mediaId: string): Promise<PropertyPhotoView | null> {
  const userId = await currentUserId();
  if (!userId || !isUuid(mediaId)) return null;

  const db = supabaseAdmin();
  const { data: found } = await db.from("property_media").select("*").eq("id", mediaId).maybeSingle();
  if (!found) return null;
  const row = found as PropertyMediaRow;

  // The reader's occupancies at THIS property — all of them, so a returning
  // occupant can still read evidence from their earlier period.
  const { data: occRows } = await db
    .from("property_occupancies")
    .select("id")
    .eq("property_id", row.property_id)
    .eq("user_id", userId);

  const decision = canReadPropertyMedia(
    {
      capturedByOccupancyId: row.property_occupancy_id,
      roomScopeSnapshot: row.room_scope_snapshot as RoomScope,
      subjectOccupancyId: row.subject_occupancy_id,
      status: row.status,
    },
    { occupancyIds: (occRows ?? []).map((o) => o.id) },
  );
  if (!decision.ok) return null;

  return toPhotoView(row, true);
}

/**
 * The safe projection. Never carries the object path, the hash, the capture
 * session, the occupancy ids or anything about location.
 */
async function toPhotoView(row: PropertyMediaRow, withUrl: boolean): Promise<PropertyPhotoView> {
  let thumbnailUrl: string | null = null;
  if (withUrl && row.status === "READY") {
    // Through the seam, naming a KIND rather than handing over a path. This used
    // to call `createSignedUrl` directly, which meant the one place in the
    // codebase that minted a derivative read was also the one place outside the
    // storage abstraction — so an access rule added to the seam would not have
    // applied to it.
    //
    // Falls back to the ORIGINAL when the thumbnail is missing, so a failed
    // derivative does not leave the user staring at a blank card. The fallback
    // is deliberately the original and never `analysis_object_path`: the
    // analysis image is internal, and "the thumbnail is missing" must not become
    // the route by which it is served.
    const store = evidenceStorageFor(row.storage_provider);
    thumbnailUrl = row.thumbnail_object_path
      ? await store.createDerivativeReadAuthorization(
          "PHOTO_THUMBNAIL",
          row.thumbnail_object_path,
          PROPERTY_MEDIA_READ_URL_TTL_SECONDS,
        )
      : await store.createReadAuthorization(
          row.original_object_path,
          PROPERTY_MEDIA_READ_URL_TTL_SECONDS,
        );
  }
  return {
    id: row.id,
    inspectionRoomId: row.inspection_room_id,
    status: row.status,
    captureMethod: row.capture_method,
    receivedAt: row.server_received_at,
    clientCapturedAt: row.client_captured_at,
    width: row.width,
    height: row.height,
    thumbnailUrl,
  };
}
