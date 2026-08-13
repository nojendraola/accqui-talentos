// Property photo evidence — configuration, the status machine, object paths and
// the validation rules. Pure module: no I/O, no Supabase, no browser APIs.
//
// ── WHAT A MEDIA ROW MEANS ─────────────────────────────────────────────────
// A `property_media` row at READY says: Accqui received these exact bytes from a
// live in-app camera, during an unexpired capture session, held by a participant
// who was authorised for that room at that moment — and here is the SHA-256 of
// what we stored.
//
// It does NOT say the photograph is truthful, that the condition shown is the
// room's real condition, or that the person is who they claim. Those are
// different claims and this layer must never be described as making them.

/**
 * The only image format accepted as original property evidence.
 *
 * The camera pipeline is canvas → `toBlob("image/jpeg")`, so JPEG is what we
 * actually produce; accepting anything else would mean accepting bytes that did
 * not come from that pipeline. It is also universally decodable, which matters
 * for a record intended to outlive the app that made it.
 *
 * Deliberately NOT accepted: PNG and WEBP (not produced here), HEIC (needs a
 * licensed decoder), and above all SVG, which is a script-bearing document
 * format wearing an image extension.
 */
export const PROPERTY_PHOTO_MIME = "image/jpeg" as const;
export const PROPERTY_PHOTO_EXTENSION = "jpg" as const;

/**
 * Largest original we will store. A 12 MP JPEG at q0.92 lands around 3–5 MB, so
 * 10 MB is comfortable headroom for a high-end sensor while still bounding what
 * one authorised upload can cost us — the finalisation step downloads the object
 * to hash it, so this is also a memory bound on our own server.
 */
export const PROPERTY_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Dimension ceilings, checked against the DECODED image rather than the byte
 * count. A highly-compressible image can be tiny on disk and enormous in memory
 * once decoded — the classic decompression bomb — so bytes alone are not a
 * safe bound for anything that later runs through `sharp`.
 */
export const PROPERTY_PHOTO_MAX_EDGE_PX = 12_000;
export const PROPERTY_PHOTO_MAX_PIXELS = 60_000_000;
/** Below this an "image" is not a room photograph; it is a probe or a mistake. */
export const PROPERTY_PHOTO_MIN_EDGE_PX = 64;

/**
 * How long a minted upload authorisation stays usable.
 *
 * Separate from the 30-minute capture session on purpose: a photo authorised at
 * 15:29 must not still be uploadable at 17:00 merely because the row exists.
 */
export const PROPERTY_PHOTO_UPLOAD_TTL_MINUTES = 5;

/**
 * How long after AUTHORISATION finalisation may still commit.
 *
 * Why a grace at all: authorisation requires a live capture session, but the
 * bytes then travel, and the server downloads, decodes and hashes them. If
 * finalisation demanded a still-live session, a photo taken legitimately at
 * minute 29 could become impossible to commit because the pipeline crossed the
 * session boundary — the evidence would be stranded through no fault of the
 * person who captured it.
 *
 * Why it is bounded: the grace is measured from authorisation, not extended by
 * activity, so it cannot become a way to commit evidence hours later against a
 * session that has long gone.
 */
export const PROPERTY_PHOTO_FINALISATION_GRACE_MINUTES = 10;

/** Private bucket for the property-first system. NEVER V1's `move-in-photos`. */
export const PROPERTY_EVIDENCE_BUCKET = "property-evidence" as const;

// ── Derivatives ────────────────────────────────────────────────────────────

/** Long edge of the analysis derivative. Sized for later vision work. */
export const PROPERTY_ANALYSIS_MAX_EDGE_PX = 1600;
/** Long edge of the thumbnail. */
export const PROPERTY_THUMBNAIL_MAX_EDGE_PX = 400;

// ── Status machine ─────────────────────────────────────────────────────────

export const MEDIA_STATUSES = [
  "PENDING_UPLOAD",
  "UPLOADED",
  "FINALISING",
  "READY",
  "QUARANTINED",
  "FAILED",
  "PURGE_REQUESTED",
  "PURGED",
] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

/**
 * Legal transitions. Server-only: there is no client-facing status patch, and
 * the database mirrors this table in a trigger so a server bug cannot walk a row
 * somewhere the product has no meaning for.
 */
const TRANSITIONS: Record<MediaStatus, readonly MediaStatus[]> = {
  PENDING_UPLOAD: ["UPLOADED", "FAILED", "QUARANTINED"],
  UPLOADED: ["FINALISING", "FAILED", "QUARANTINED"],
  FINALISING: ["READY", "QUARANTINED", "FAILED"],
  // READY is evidence. It can be scheduled for erasure, and it can be
  // quarantined if something is discovered later — but it can never go back to
  // an earlier processing state, because that would reopen the provenance
  // fields the immutability trigger has already frozen.
  READY: ["PURGE_REQUESTED", "QUARANTINED"],
  QUARANTINED: ["PURGE_REQUESTED", "FAILED"],
  FAILED: ["PURGE_REQUESTED"],
  PURGE_REQUESTED: ["PURGED"],
  PURGED: [],
};

export function canTransitionMediaStatus(from: MediaStatus, to: MediaStatus): boolean {
  return (TRANSITIONS[from] ?? []).includes(to);
}

/** Statuses whose bytes are committed evidence. */
export function isCommittedMedia(status: MediaStatus): boolean {
  return status === "READY";
}

// ── Room scope pinning ─────────────────────────────────────────────────────

export const ROOM_SCOPES = ["SHARED", "PRIVATE"] as const;
export type RoomScope = (typeof ROOM_SCOPES)[number];

/**
 * Is this privacy snapshot internally coherent?
 *
 * SHARED evidence has no subject; PRIVATE evidence has exactly one. Both halves
 * are pinned at INSERT and frozen at READY, so that a bedroom reassigned to a
 * new tenant next year cannot retroactively change who last year's photograph
 * belonged to. Deriving this at read time from the CURRENT assignment is the
 * bug this function exists to make impossible.
 */
export function isCoherentPrivacySnapshot(
  scope: RoomScope,
  subjectOccupancyId: string | null,
): boolean {
  return scope === "PRIVATE" ? subjectOccupancyId !== null : subjectOccupancyId === null;
}

// ── Object paths ───────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export type MediaObjectKind = "original" | "thumbnail" | "analysis";

/**
 * The object key for a media object. SERVER-CHOSEN, always.
 *
 * Every segment is a UUID we validate here, so no caller-supplied string ever
 * reaches the key — that removes path traversal, key collision and
 * overwrite-someone-else's-evidence as a class rather than sanitising for them
 * one at a time. Throws rather than returning a fallback: a path we are not
 * certain of must never be handed to storage.
 */
export function propertyMediaObjectPath(
  input: { propertyId: string; inspectionId: string; mediaId: string },
  kind: MediaObjectKind = "original",
  /**
   * Extension for a VIDEO original. Omitted for photos, which are always JPEG.
   *
   * Taken from the SERVER-approved recording format, never from anything the
   * browser named the object — the extension and the stored bytes must not be
   * able to disagree about what the file is.
   */
  videoContainer?: "webm" | "mp4",
): string {
  if (!isUuid(input.propertyId) || !isUuid(input.inspectionId) || !isUuid(input.mediaId)) {
    throw new Error("propertyMediaObjectPath requires UUID identifiers");
  }
  if (videoContainer && videoContainer !== "webm" && videoContainer !== "mp4") {
    throw new Error("propertyMediaObjectPath: unsupported video container");
  }
  const originalLeaf = videoContainer
    ? `original.${videoContainer}`
    : `original.${PROPERTY_PHOTO_EXTENSION}`;
  const leaf =
    kind === "original"
      ? originalLeaf
      : kind === "thumbnail"
        ? "thumbnail.webp"
        : `analysis.${PROPERTY_PHOTO_EXTENSION}`;
  return (
    `properties/${input.propertyId}` +
    `/inspections/${input.inspectionId}` +
    `/media/${input.mediaId}` +
    `/${leaf}`
  );
}

// ── Validation ─────────────────────────────────────────────────────────────

export type PhotoRejection =
  | "MIME_NOT_ACCEPTED"
  | "TOO_LARGE"
  | "EMPTY"
  | "DIMENSIONS_UNREADABLE"
  | "TOO_SMALL"
  | "EDGE_TOO_LARGE"
  | "TOO_MANY_PIXELS";

export type PhotoCheck = { ok: true } | { ok: false; code: PhotoRejection };

/** Is this the one MIME we accept? Compared after normalising case/parameters. */
export function isAcceptedPhotoMime(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return value.split(";")[0].trim().toLowerCase() === PROPERTY_PHOTO_MIME;
}

export function checkPhotoBytes(sizeBytes: unknown): PhotoCheck {
  const n = Number(sizeBytes);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, code: "EMPTY" };
  if (n > PROPERTY_PHOTO_MAX_BYTES) return { ok: false, code: "TOO_LARGE" };
  return { ok: true };
}

/**
 * Validate DECODED dimensions. Called with what the decoder actually reported,
 * never with anything the client claimed.
 */
export function checkPhotoDimensions(width: unknown, height: unknown): PhotoCheck {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { ok: false, code: "DIMENSIONS_UNREADABLE" };
  }
  if (w < PROPERTY_PHOTO_MIN_EDGE_PX || h < PROPERTY_PHOTO_MIN_EDGE_PX) {
    return { ok: false, code: "TOO_SMALL" };
  }
  if (w > PROPERTY_PHOTO_MAX_EDGE_PX || h > PROPERTY_PHOTO_MAX_EDGE_PX) {
    return { ok: false, code: "EDGE_TOO_LARGE" };
  }
  if (w * h > PROPERTY_PHOTO_MAX_PIXELS) {
    return { ok: false, code: "TOO_MANY_PIXELS" };
  }
  return { ok: true };
}

// ── Hashes ─────────────────────────────────────────────────────────────────

const SHA256_RE = /^[0-9a-f]{64}$/;

/** Canonical representation: lowercase hex, 64 characters. */
export function isCanonicalSha256(value: unknown): value is string {
  return typeof value === "string" && SHA256_RE.test(value);
}

// ── Time windows ───────────────────────────────────────────────────────────

export function uploadAuthorizationExpiry(authorizedAt: Date): Date {
  return new Date(authorizedAt.getTime() + PROPERTY_PHOTO_UPLOAD_TTL_MINUTES * 60_000);
}

export function finalisationDeadline(authorizedAt: Date): Date {
  return new Date(
    authorizedAt.getTime() + PROPERTY_PHOTO_FINALISATION_GRACE_MINUTES * 60_000,
  );
}

/** May the browser still PUT bytes for this authorisation? */
export function uploadWindowOpen(authorizedAt: Date, now: Date): boolean {
  return now.getTime() < uploadAuthorizationExpiry(authorizedAt).getTime();
}

/**
 * May finalisation still commit?
 *
 * Deliberately does NOT consult the capture session: the session gated
 * AUTHORISATION, and re-demanding it here would strand a photo whose upload and
 * hashing happened to straddle the session's last minute. The bound is the grace
 * from authorisation, which cannot be extended by anything the client does.
 */
export function finalisationWindowOpen(authorizedAt: Date, now: Date): boolean {
  return now.getTime() <= finalisationDeadline(authorizedAt).getTime();
}

/**
 * Is a device-reported capture time plausible?
 *
 * Metadata only — this is the phone's clock and is never presented as proven.
 * We reject the absurd (years out) rather than the merely skewed, because a
 * device a few minutes off is normal and refusing genuine evidence over it would
 * be worse than storing a slightly wrong number that is labelled device-reported.
 */
export function isPlausibleClientCaptureTime(
  value: unknown,
  now: Date,
  toleranceMinutes = 60,
): boolean {
  if (typeof value !== "string" || value.trim() === "") return false;
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return false;
  const ms = toleranceMinutes * 60_000;
  if (t > now.getTime() + ms) return false;
  // A year back is far beyond clock skew and into "this did not come from the
  // session we think it did".
  if (t < now.getTime() - 365 * 24 * 60 * 60_000) return false;
  return true;
}
