// Room walkthrough video — configuration and the pure decision logic.
//
// ── VIDEO IS NOT A NEW EVIDENCE DOMAIN ─────────────────────────────────────
// A walkthrough is a `property_media` row with `media_type = 'VIDEO'`. It shares
// the lineage, the privacy pinning, the immutability trigger, the RLS policy,
// the idempotency rule and the reaper with photos. Only the media-specific
// metadata and the validation differ. There is deliberately no
// `property_videos` table: two evidence systems would drift, and the second one
// always drifts toward being weaker.

import { MEDIA_STATUSES } from "./media";

/** Both must be true, server-side, before any new video authorisation. */
export const VIDEO_FLAG_ENV = "PROPERTY_MOVE_IN_VIDEO_ENABLED";

/**
 * Video is behind its OWN flag as well as the capture flag.
 *
 * Recording is the part most likely to misbehave on a device we have not tested
 * — so if walkthroughs have to be switched off, photo capture must survive.
 * Defaults to off until a real iPhone has completed the flow.
 */
export function isVideoEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[VIDEO_FLAG_ENV] === "true";
}

// ── Duration ───────────────────────────────────────────────────────────────

/**
 * Below this there is nothing to see — a fumbled tap, not a walkthrough.
 */
export const PROPERTY_VIDEO_MIN_DURATION_SECONDS = 5;

/**
 * Room-level clips, not property documentaries.
 *
 * 60s is long enough to pan a room's walls, floor, ceiling and fittings at a
 * readable pace, and short enough that a failed upload costs one room rather
 * than an afternoon. It also keeps the object inside a size a serverless
 * finalisation can download and hash comfortably.
 */
export const PROPERTY_VIDEO_MAX_DURATION_SECONDS = 60;

/**
 * Tolerance applied when comparing a probed duration to the maximum.
 *
 * A container's own timing rarely matches the wall clock exactly, and for the
 * streaming shapes the probe recovers a LOWER BOUND from the final cluster or
 * fragment. Refusing a 60.4s clip would reject honest recordings over a rounding
 * difference, so the ceiling is checked with a small allowance.
 */
export const PROPERTY_VIDEO_DURATION_TOLERANCE_SECONDS = 2;

// ── Size ───────────────────────────────────────────────────────────────────

/**
 * 100 MB.
 *
 * A 60s browser recording is typically 10–25 MB (MediaRecorder defaults sit
 * around 2.5 Mbps for 720p; VP9 lands lower). 100 MB corresponds to ~13 Mbps
 * sustained, well above anything a browser recorder produces by default — so it
 * bounds abuse and memory without rejecting a genuine recording from a
 * high-bitrate device. Finalisation downloads the object to hash it, and a
 * 100 MB SHA-256 measures ~34 ms, so this stays far inside the function budget.
 */
export const PROPERTY_VIDEO_MAX_BYTES = 100 * 1024 * 1024;

// ── Dimensions ─────────────────────────────────────────────────────────────

export const PROPERTY_VIDEO_MAX_EDGE_PX = 4096;
export const PROPERTY_VIDEO_MIN_EDGE_PX = 120;

// ── Capture session headroom ───────────────────────────────────────────────

/**
 * A walkthrough must not be started unless the capture session can outlive it.
 *
 * Photos are instantaneous; a 60s recording is not. Without this rule someone
 * could record a perfectly good walkthrough whose session expires at second 40,
 * and then be told at the end that it cannot be saved — the worst possible
 * moment to find out, and the work is unrepeatable if they have already left the
 * room.
 *
 * 60s recording + 120s to upload and finalise on a slow connection. The session
 * is NEVER extended to satisfy this; the user re-checks location, which mints
 * the next session.
 */
export const PROPERTY_VIDEO_SESSION_HEADROOM_SECONDS =
  PROPERTY_VIDEO_MAX_DURATION_SECONDS + 120;

export type WalkthroughStartDecision =
  | { ok: true }
  | { ok: false; code: "SESSION_TOO_SHORT" | "SESSION_NOT_LIVE"; secondsRemaining: number };

/**
 * May a walkthrough START now?
 *
 * Deliberately evaluated BEFORE recording rather than at upload: the point is to
 * never create a recording that cannot be committed.
 */
export function canStartWalkthrough(
  session: { status: string; expiresAt: string } | null,
  now: Date,
): WalkthroughStartDecision {
  if (!session || session.status !== "ACTIVE") {
    return { ok: false, code: "SESSION_NOT_LIVE", secondsRemaining: 0 };
  }
  const expires = Date.parse(session.expiresAt);
  if (!Number.isFinite(expires)) {
    return { ok: false, code: "SESSION_NOT_LIVE", secondsRemaining: 0 };
  }
  const secondsRemaining = Math.max(0, Math.floor((expires - now.getTime()) / 1000));
  if (secondsRemaining < PROPERTY_VIDEO_SESSION_HEADROOM_SECONDS) {
    return { ok: false, code: "SESSION_TOO_SHORT", secondsRemaining };
  }
  return { ok: true };
}

// ── Recording formats ──────────────────────────────────────────────────────

/**
 * Server-approved recording formats, in preference order.
 *
 * The browser picks the FIRST of these it supports — it does not get to propose
 * a format of its own. VP9 first for compression, VP8 for older Android/Firefox,
 * then plain `video/webm`, then MP4 for Safari and iOS, which cannot record WebM
 * at all. Hard-coding Chrome's output would ship a walkthrough that silently
 * does not exist on an iPhone, which for an England renting product is most of
 * the audience.
 */
export const APPROVED_RECORDING_MIME_TYPES = [
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4;codecs=avc1",
  "video/mp4",
] as const;

/** The container a recording MIME implies, for the stored object's extension. */
export function containerForRecordingMime(mime: string): "webm" | "mp4" | null {
  const base = mime.split(";")[0].trim().toLowerCase();
  if (base === "video/webm") return "webm";
  if (base === "video/mp4") return "mp4";
  return null;
}

export type RecorderSupport =
  | { supported: true; mimeType: string; container: "webm" | "mp4" }
  | { supported: false; reason: "NO_MEDIA_RECORDER" | "NO_APPROVED_FORMAT" };

/**
 * Choose a recording format from what this browser actually supports.
 *
 * `isSupported` is injected so the decision is testable without a browser; the
 * caller passes `MediaRecorder.isTypeSupported`.
 */
export function resolveRecorderSupport(
  isSupported: ((mime: string) => boolean) | null,
): RecorderSupport {
  if (typeof isSupported !== "function") {
    return { supported: false, reason: "NO_MEDIA_RECORDER" };
  }
  for (const mimeType of APPROVED_RECORDING_MIME_TYPES) {
    let ok = false;
    try {
      ok = isSupported(mimeType);
    } catch {
      ok = false;
    }
    if (!ok) continue;
    const container = containerForRecordingMime(mimeType);
    if (!container) continue;
    return { supported: true, mimeType, container };
  }
  return { supported: false, reason: "NO_APPROVED_FORMAT" };
}

// ── Validation of a probed recording ───────────────────────────────────────

export type VideoRejection =
  | "TOO_SHORT"
  | "TOO_LONG"
  | "TOO_LARGE"
  | "EMPTY"
  | "EDGE_TOO_LARGE"
  | "EDGE_TOO_SMALL"
  | "AUDIO_PRESENT";

export type VideoCheck = { ok: true } | { ok: false; code: VideoRejection };

export function checkVideoBytes(sizeBytes: unknown): VideoCheck {
  const n = Number(sizeBytes);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, code: "EMPTY" };
  if (n > PROPERTY_VIDEO_MAX_BYTES) return { ok: false, code: "TOO_LARGE" };
  return { ok: true };
}

/**
 * Duration bounds, applied to what the PROBE reported.
 *
 * The maximum carries a tolerance because the streaming shapes yield a lower
 * bound; the minimum does not, because a lower bound that already clears the
 * minimum is conclusive.
 */
export function checkVideoDuration(durationMs: unknown): VideoCheck {
  const ms = Number(durationMs);
  if (!Number.isFinite(ms) || ms <= 0) return { ok: false, code: "EMPTY" };
  const seconds = ms / 1000;
  if (seconds < PROPERTY_VIDEO_MIN_DURATION_SECONDS) return { ok: false, code: "TOO_SHORT" };
  if (seconds > PROPERTY_VIDEO_MAX_DURATION_SECONDS + PROPERTY_VIDEO_DURATION_TOLERANCE_SECONDS) {
    return { ok: false, code: "TOO_LONG" };
  }
  return { ok: true };
}

export function checkVideoDimensions(width: unknown, height: unknown): VideoCheck {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { ok: false, code: "EMPTY" };
  }
  if (w < PROPERTY_VIDEO_MIN_EDGE_PX || h < PROPERTY_VIDEO_MIN_EDGE_PX) {
    return { ok: false, code: "EDGE_TOO_SMALL" };
  }
  if (w > PROPERTY_VIDEO_MAX_EDGE_PX || h > PROPERTY_VIDEO_MAX_EDGE_PX) {
    return { ok: false, code: "EDGE_TOO_LARGE" };
  }
  return { ok: true };
}

/**
 * Walkthrough video is recorded with `audio: false`. An audio track in stored
 * bytes therefore means they did not come from our capture path — which is a
 * provenance problem, and separately a privacy one, because a microphone in
 * somebody's home records conversations and third parties who never consented.
 */
export function checkNoAudioTrack(hasAudioTrack: boolean): VideoCheck {
  return hasAudioTrack ? { ok: false, code: "AUDIO_PRESENT" } : { ok: true };
}

// ── Media vocabulary ───────────────────────────────────────────────────────

export const MEDIA_TYPES = ["PHOTO", "VIDEO"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export const CAPTURE_METHODS = ["ACCQUI_LIVE_CAMERA", "ACCQUI_LIVE_VIDEO"] as const;
export type CaptureMethod = (typeof CAPTURE_METHODS)[number];

/**
 * The capture method for a media type.
 *
 * PHOTO keeps `ACCQUI_LIVE_CAMERA` rather than being renamed to a tidier
 * `ACCQUI_LIVE_PHOTO`: every existing photo row carries the old value, and
 * rewriting historical evidence rows for naming symmetry would mutate committed
 * provenance. Additive beats aesthetic.
 */
export function captureMethodFor(mediaType: MediaType): CaptureMethod {
  return mediaType === "VIDEO" ? "ACCQUI_LIVE_VIDEO" : "ACCQUI_LIVE_CAMERA";
}

/** Video reuses the photo status machine unchanged. */
export const VIDEO_STATUSES = MEDIA_STATUSES;

// ── Storage provider ───────────────────────────────────────────────────────

export const STORAGE_PROVIDERS = ["SUPABASE", "GCS"] as const;
export type StorageProvider = (typeof STORAGE_PROVIDERS)[number];

/**
 * Provider is SYSTEM configuration, never a client choice and never inferred by
 * parsing an object path. It is recorded per media row so a later provider
 * change does not require reinterpreting historical rows.
 */
export function currentStorageProvider(): StorageProvider {
  return "SUPABASE";
}
