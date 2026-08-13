// Room walkthrough video — authorisation and the finalisation commit.
//
// ── WHY THIS IS A SERVICE AND NOT A SERVER ACTION ─────────────────────────
// The actions in `src/app/property/video-actions.ts` are thin wrappers that
// resolve the caller from the request session and delegate here. All the
// security lives in this module, with `userId` passed in explicitly.
//
// That split exists so the integration test can exercise the REAL authorisation
// path — actor resolution, room authority, session validation, idempotency, path
// generation, signed-upload minting — instead of a test-only reimplementation of
// it. A duplicated security path is a security path that drifts.
//
// Shares the actor resolution, room authority and session checks with photos via
// `@/lib/property/media-authorization`. There is no second security system here:
// video differs in what the bytes are and how they are validated, not in who is
// allowed to create them.
//
// ── WHAT THE BROWSER SUPPLIES, AND WHAT IT CANNOT ──────────────────────────
// It sends identifiers to look things up with, plus the recording MIME it
// actually used and its recording start time. It does NOT send the object path,
// the room scope, the subject occupancy, the participant, the occupancy, the
// property, the duration, the receipt time or the hash — every one of those is
// either a claim about whose evidence this is, or a fact we must establish
// ourselves from the stored bytes.

import { createHash } from "node:crypto";
import { logAudit } from "@/lib/audit";
import {
  authorizeCaptureSession,
  authorizeRoomForEvidence,
  resolveInspectionActorContext,
} from "@/lib/property/media-authorization";
import { evidenceStorage, evidenceStorageFor } from "@/lib/property/evidence-storage";
import {
  finalisationDeadline,
  finalisationWindowOpen,
  isPlausibleClientCaptureTime,
  isUuid,
  propertyMediaObjectPath,
  uploadAuthorizationExpiry,
  uploadWindowOpen,
  type RoomScope,
} from "@/lib/property/media";
import { isCaptureEnabled } from "@/lib/property/capture-session";
import {
  checkNoAudioTrack,
  checkVideoBytes,
  checkVideoDimensions,
  checkVideoDuration,
  containerForRecordingMime,
  currentStorageProvider,
  isVideoEnabled,
  APPROVED_RECORDING_MIME_TYPES,
} from "@/lib/property/video";
import { probeVideo } from "@/lib/property/video-probe";
import { PROPERTY_MEDIA_READ_URL_TTL_SECONDS, canReadPropertyMedia } from "@/lib/property/media-access";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { enqueueVideoProcessing } from "./media-processing/dispatch";

/**
 * The media row, straight from the generated schema.
 *
 * Read whole ONLY on the server. Nothing here is safe to hand to a client
 * verbatim — `PropertyVideoView` is what callers get.
 */
type PropertyMediaRow = Database["public"]["Tables"]["property_media"]["Row"];

export interface VideoUploadAuthorization {
  mediaId: string;
  bucket: string;
  path: string;
  token: string;
  expiresAt: string;
  /** The canonical MIME the object must be uploaded with. */
  contentType: string;
}

/** The safe projection. No object path, no hash, no session, no location. */
export interface PropertyVideoView {
  id: string;
  inspectionRoomId: string;
  status: string;
  captureMethod: string;
  receivedAt: string | null;
  clientCapturedAt: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  /** Short-lived signed URL for the ORIGINAL. Null when not readable/ready. */
  playbackUrl: string | null;
}

export type VideoUploadResult =
  | { ok: true; authorization: VideoUploadAuthorization }
  /**
   * The bytes for this intent are ALREADY in storage.
   *
   * Reached when a client retries authorisation after a lost response. Storage
   * refuses to mint a second upload token for an existing object — verified
   * against the live bucket — so there is nothing to hand back except the
   * instruction to go and finalise. Without this the retry would report a
   * failure for a walkthrough that arrived perfectly well, and the client would
   * loop re-uploading bytes storage will never accept.
   */
  | { ok: true; alreadyUploaded: true; mediaId: string }
  | { ok: false; code: VideoUploadRejection; message: string };

export type VideoUploadRejection =
  | "FEATURE_DISABLED"
  | "VIDEO_DISABLED"
  | "NOT_ELIGIBLE"
  | "SESSION_EXPIRED"
  | "ROOM_NOT_PERMITTED"
  | "BAD_REQUEST"
  | "FAILED";

export type VideoFinalizeResult =
  | { ok: true; video: PropertyVideoView }
  | { ok: false; code: VideoFinalizeRejection; message: string };

export type VideoFinalizeRejection =
  | "NOT_ELIGIBLE"
  | "NOT_FOUND"
  | "WINDOW_CLOSED"
  | "OBJECT_MISSING"
  | "REJECTED_CONTENT"
  | "FAILED";

// ── 1. AUTHORISE ───────────────────────────────────────────────────────────

export async function authorizeVideoUpload(userId: string, input: {
  inspectionId: string;
  inspectionRoomId: string;
  captureSessionId: string;
  idempotencyKey: string;
  recordingMimeType: string;
  clientCapturedAt?: string;
}): Promise<VideoUploadResult> {
  // BOTH flags, server-side. Video is separately switchable so that if
  // recording misbehaves on a device we have not tested, photo capture survives.
  if (!isCaptureEnabled()) {
    return { ok: false, code: "FEATURE_DISABLED", message: "Move-In capture isn't available yet." };
  }
  if (!isVideoEnabled()) {
    return {
      ok: false,
      code: "VIDEO_DISABLED",
      message: "Room walkthrough video isn't available yet. You can continue with photos.",
    };
  }

  const idempotencyKey = String(input?.idempotencyKey ?? "").trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    return { ok: false, code: "BAD_REQUEST", message: "We couldn't start that upload. Try again." };
  }

  // The recording format must be one WE approved, not merely one the browser
  // claims to have used — that is what fixes the stored object's extension and
  // its canonical MIME.
  const recordingMime = String(input?.recordingMimeType ?? "").trim();
  if (!(APPROVED_RECORDING_MIME_TYPES as readonly string[]).includes(recordingMime)) {
    return { ok: false, code: "BAD_REQUEST", message: "That recording format isn't supported." };
  }
  const container = containerForRecordingMime(recordingMime);
  if (!container) {
    return { ok: false, code: "BAD_REQUEST", message: "That recording format isn't supported." };
  }
  const canonicalMime = container === "webm" ? "video/webm" : "video/mp4";

  const resolved = await resolveInspectionActorContext(String(input?.inspectionId ?? ""), userId);
  if ("deny" in resolved) {
    return { ok: false, code: "NOT_ELIGIBLE", message: "You can't add a walkthrough here." };
  }
  const ctx = resolved.ctx;

  const roomAuth = await authorizeRoomForEvidence(ctx, String(input?.inspectionRoomId ?? ""));
  if ("deny" in roomAuth) {
    return {
      ok: false,
      code: roomAuth.deny === "ROOM_NOT_PERMITTED" ? "ROOM_NOT_PERMITTED" : "NOT_ELIGIBLE",
      message:
        roomAuth.deny === "ROOM_NOT_PERMITTED"
          ? "You can't record a walkthrough of that room."
          : "You can't add a walkthrough here.",
    };
  }
  const room = roomAuth.room;

  const now = new Date();
  const sessionAuth = await authorizeCaptureSession(ctx, String(input?.captureSessionId ?? ""), now);
  if ("deny" in sessionAuth) {
    return {
      ok: false,
      code: "SESSION_EXPIRED",
      message: "Your location check has expired. Check your location again to carry on.",
    };
  }
  const session = sessionAuth.session;

  const db = supabaseAdmin();

  // ── Idempotency: one walkthrough intent, one media row. ──
  const { data: existing } = await db
    .from("property_media")
    .select("*")
    .eq("inspection_participant_id", ctx.participantId)
    .eq("inspection_room_id", room.inspectionRoomId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existing) {
    const row = existing;
    // A key is scoped per participant+room, so a collision here is the SAME
    // intent. It must still be the same media type — reusing a photo's key for
    // a video would otherwise adopt the wrong record.
    if (row.media_type !== "VIDEO") {
      return { ok: false, code: "BAD_REQUEST", message: "We couldn't start that upload. Try again." };
    }
    if (row.status === "PENDING_UPLOAD" && uploadWindowOpen(new Date(row.authorized_at), now)) {
      // If the object is already there, this is a lost-response retry.
      const existingObject = await evidenceStorage().statObject(row.original_object_path);
      if (existingObject) {
        return { ok: true, alreadyUploaded: true, mediaId: row.id };
      }
      const auth = await evidenceStorage().createUploadAuthorization(row.original_object_path);
      if (!auth) {
        return { ok: false, code: "FAILED", message: "We couldn't start that upload. Try again." };
      }
      return {
        ok: true,
        authorization: {
          mediaId: row.id,
          bucket: auth.bucket,
          path: auth.path,
          token: auth.token,
          expiresAt: row.upload_expires_at,
          contentType: row.mime_type ?? canonicalMime,
        },
      };
    }
    return {
      ok: false,
      code: row.status === "READY" ? "BAD_REQUEST" : "FAILED",
      message:
        row.status === "READY"
          ? "That walkthrough is already saved."
          : "That upload can't be resumed. Record the walkthrough again.",
    };
  }

  // `client_captured_at` for VIDEO means RECORDING START. Duration gives the
  // approximate end. It is device-reported and never presented as proven.
  const clientCapturedAt = isPlausibleClientCaptureTime(input?.clientCapturedAt, now)
    ? new Date(String(input.clientCapturedAt)).toISOString()
    : null;

  const mediaId = crypto.randomUUID();
  const path = propertyMediaObjectPath(
    { propertyId: ctx.propertyId, inspectionId: ctx.inspectionId, mediaId },
    "original",
    // Extension follows the SERVER-approved container, not anything the browser
    // named the file.
    container,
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
      media_type: "VIDEO",
      capture_method: "ACCQUI_LIVE_VIDEO",
      original_object_path: path,
      upload_expires_at: uploadAuthorizationExpiry(now).toISOString(),
      finalisation_deadline: finalisationDeadline(now).toISOString(),
      room_scope_snapshot: room.scope,
      subject_occupancy_id: room.subjectOccupancyId,
      idempotency_key: idempotencyKey,
      client_captured_at: clientCapturedAt,
      storage_provider: currentStorageProvider(),
    })
    .select("id, original_object_path, upload_expires_at")
    .single();

  if (insertError || !created) {
    console.error("[property-video] authorisation insert failed:", insertError?.message);
    return { ok: false, code: "FAILED", message: "We couldn't start that upload. Try again." };
  }

  const auth = await evidenceStorage().createUploadAuthorization(created.original_object_path);
  if (!auth) {
    await db.from("property_media").delete().eq("id", created.id);
    return { ok: false, code: "FAILED", message: "We couldn't start that upload. Try again." };
  }

  await logAudit({
    action: "video_upload_authorized",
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
      bucket: auth.bucket,
      path: auth.path,
      token: auth.token,
      expiresAt: created.upload_expires_at,
      contentType: canonicalMime,
    },
  };
}

// ── 2. FINALISE — the evidence commit point ────────────────────────────────

export async function finalizeVideo(userId: string, mediaId: string): Promise<VideoFinalizeResult> {
  if (!isUuid(mediaId)) return { ok: false, code: "NOT_FOUND", message: "We couldn't find that walkthrough." };

  const db = supabaseAdmin();
  const { data: found } = await db.from("property_media").select("*").eq("id", mediaId).maybeSingle();
  if (!found) return { ok: false, code: "NOT_FOUND", message: "We couldn't find that walkthrough." };
  const row = found;
  if (row.media_type !== "VIDEO") {
    return { ok: false, code: "NOT_FOUND", message: "We couldn't find that walkthrough." };
  }

  // ── AUTHORISE FIRST. NOTHING ABOVE THIS RETURNS ROW DATA. ────────────────
  // The Prompt 4.1 vulnerability was an idempotent READY shortcut placed above
  // the authority check, which handed a signed URL for someone else's evidence
  // to anyone who knew a media UUID. The ordering here is load-bearing and must
  // not be "simplified".
  const resolved = await resolveInspectionActorContext(row.inspection_id, userId);
  if ("deny" in resolved) {
    return { ok: false, code: "NOT_ELIGIBLE", message: "You can't save that walkthrough." };
  }
  const ctx = resolved.ctx;
  if (
    row.inspection_participant_id !== ctx.participantId ||
    row.property_occupancy_id !== ctx.occupancyId ||
    row.property_id !== ctx.propertyId
  ) {
    return { ok: false, code: "NOT_ELIGIBLE", message: "You can't save that walkthrough." };
  }

  if (row.status === "READY") {
    return { ok: true, video: await toVideoView(row, true) };
  }
  if (row.status !== "PENDING_UPLOAD" && row.status !== "UPLOADED" && row.status !== "FINALISING") {
    return { ok: false, code: "NOT_FOUND", message: "That walkthrough can no longer be saved." };
  }

  const now = new Date();
  // Bounded grace from AUTHORISATION. The capture session is deliberately not
  // re-demanded: it gated authorisation, and a walkthrough whose upload and
  // hashing straddle the session's last seconds must not be stranded. The bound
  // cannot be extended by anything the client does.
  if (!finalisationWindowOpen(new Date(row.authorized_at), now)) {
    await markStatus(row.id, "FAILED");
    return {
      ok: false,
      code: "WINDOW_CLOSED",
      message: "That walkthrough took too long to save. Record it again.",
    };
  }

  await markStatus(row.id, row.status === "PENDING_UPLOAD" ? "UPLOADED" : row.status);
  await markStatus(row.id, "FINALISING");

  const storage = evidenceStorageFor(row.storage_provider);
  const bytes = await storage.readObject(row.original_object_path);
  if (!bytes) {
    await markStatus(row.id, "FAILED");
    return {
      ok: false,
      code: "OBJECT_MISSING",
      message: "Your walkthrough didn't reach Accqui. Record it again.",
    };
  }

  const sizeCheck = checkVideoBytes(bytes.byteLength);
  if (!sizeCheck.ok) {
    await quarantine(row.id, userId, ctx.inspectionId, `size:${sizeCheck.code}`);
    return { ok: false, code: "REJECTED_CONTENT", message: "That walkthrough is too large to save." };
  }

  // ── The stored bytes decide. Not the extension, not the Content-Type, not
  //    what MediaRecorder said it produced. ──
  const probed = probeVideo(bytes);
  if (!probed.ok) {
    await quarantine(row.id, userId, ctx.inspectionId, `probe:${probed.code}`);
    return {
      ok: false,
      code: "REJECTED_CONTENT",
      message: "We couldn't read that walkthrough. Record it again.",
    };
  }
  const probe = probed.probe;

  // The container must match what we authorised, or the object's extension and
  // its contents disagree about what it is.
  const expectedContainer = row.original_object_path.endsWith(".mp4") ? "mp4" : "webm";
  if (probe.container !== expectedContainer) {
    await quarantine(row.id, userId, ctx.inspectionId, `container:${probe.container}`);
    return { ok: false, code: "REJECTED_CONTENT", message: "That recording format isn't supported." };
  }

  const dim = checkVideoDimensions(probe.width, probe.height);
  if (!dim.ok) {
    await quarantine(row.id, userId, ctx.inspectionId, `dimensions:${dim.code}`);
    return { ok: false, code: "REJECTED_CONTENT", message: "We couldn't read that walkthrough." };
  }

  const dur = checkVideoDuration(probe.durationMs);
  if (!dur.ok) {
    await quarantine(row.id, userId, ctx.inspectionId, `duration:${dur.code}`);
    return {
      ok: false,
      code: "REJECTED_CONTENT",
      message:
        dur.code === "TOO_SHORT"
          ? "That walkthrough is too short. Record a little longer."
          : "That walkthrough is longer than we can save. Record a shorter one.",
    };
  }

  // Audio is a POLICY check, not a preference. Walkthroughs record with
  // audio:false, so a track in the stored bytes means they did not come from our
  // recorder — and a microphone inside a home captures conversations and third
  // parties who never agreed to it. We do not strip it; we refuse it.
  const audio = checkNoAudioTrack(probe.hasAudioTrack);
  if (!audio.ok) {
    await quarantine(row.id, userId, ctx.inspectionId, "audio:present");
    return {
      ok: false,
      code: "REJECTED_CONTENT",
      message: "That recording contains audio, which Accqui walkthroughs don't capture.",
    };
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const canonicalMime = probe.container === "webm" ? "video/webm" : "video/mp4";

  const { data: committed, error: commitError } = await db
    .from("property_media")
    .update({
      status: "READY",
      mime_type: canonicalMime,
      size_bytes: bytes.byteLength,
      width: probe.width,
      height: probe.height,
      // frame_rate is left NULL: neither container exposes it reliably without
      // decoding, and a nullable unknown is better than an invented certainty.
      sha256,
      server_received_at: now.toISOString(),
      finalised_at: now.toISOString(),
      duration_ms: Math.round(probe.durationMs),
      container: probe.container,
      video_codec: probe.videoCodec,
      // frame_rate stays NULL: neither container exposes it reliably without
      // decoding, and a nullable unknown beats an invented certainty.
    })
    .eq("id", row.id)
    .eq("status", "FINALISING")
    .select("*")
    .single();

  if (commitError || !committed) {
    // A concurrent finalise that already committed lands here with zero rows
    // updated. That is a success, not a failure.
    const { data: raced } = await db.from("property_media").select("*").eq("id", row.id).maybeSingle();
    const racedRow = raced;
    if (racedRow && racedRow.status === "READY") {
      // The finaliser that won the race enqueues. Calling it here too would be
      // harmless — the unique index makes enqueue idempotent — but it would
      // muddle which path owns the side effect.
      return { ok: true, video: await toVideoView(racedRow, true) };
    }
    console.error("[property-video] commit failed:", commitError?.message);
    return {
      ok: false,
      code: "FAILED",
      message: "Your walkthrough reached Accqui, but we couldn't finish processing it.",
    };
  }

  await logAudit({
    action: "video_finalised",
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

  // Poster and analysis derivative are produced OUT OF PROCESS, because this
  // runtime has no video decoder. Enqueue is deliberately fire-and-forget and
  // deliberately last: the walkthrough is already READY with its hash frozen, so
  // a queue failure, a disabled flag or an unreachable Google Cloud delays the
  // poster and nothing else. Evidence capture never depends on it.
  await enqueueVideoProcessing(committed.id);

  return { ok: true, video: await toVideoView(committed, true) };
}

// ── 3. READ ────────────────────────────────────────────────────────────────

export async function readVideo(userId: string, mediaId: string): Promise<PropertyVideoView | null> {
  if (!userId || !isUuid(mediaId)) return null;

  const db = supabaseAdmin();
  const { data: found } = await db.from("property_media").select("*").eq("id", mediaId).maybeSingle();
  if (!found) return null;
  const row = found;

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

  return toVideoView(row, true);
}

// ── helpers ────────────────────────────────────────────────────────────────

async function markStatus(id: string, status: string): Promise<void> {
  await supabaseAdmin().from("property_media").update({ status }).eq("id", id);
}

async function quarantine(
  id: string,
  userId: string,
  inspectionId: string,
  reason: string,
): Promise<void> {
  // Bytes are retained rather than destroyed: a quarantined object is the
  // evidence for why it was refused. Erasure is the purge path's decision.
  await supabaseAdmin()
    .from("property_media")
    .update({ status: "QUARANTINED", quarantined_at: new Date().toISOString() })
    .eq("id", id);
  await logAudit({
    action: "video_quarantined",
    actorId: userId,
    entityType: "property_inspection",
    entityId: inspectionId,
    metadata: { media_id: id, status: "QUARANTINED", reason },
  });
}

async function toVideoView(row: PropertyMediaRow, withUrl: boolean): Promise<PropertyVideoView> {
  let playbackUrl: string | null = null;
  if (withUrl && row.status === "READY") {
    // There is no poster derivative in this milestone, so playback points at the
    // original and the player renders its own first frame from metadata.
    playbackUrl = await evidenceStorageFor(row.storage_provider).createReadAuthorization(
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
    durationMs: row.duration_ms,
    width: row.width,
    height: row.height,
    playbackUrl,
  };
}
