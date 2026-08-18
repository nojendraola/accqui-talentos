// Tenancy Documents — configuration and the pure decision logic. SERVER-SAFE:
// no I/O, no service-role client, so it is unit-testable in isolation and mirrors
// the shape of `media.ts` / `video.ts`.
//
// ── DOCUMENTS IS A NEW EVIDENCE-ADJACENT DOMAIN, NOT A NEW SECURITY MODEL ────
// A tenancy document is a `property_documents` row (migration 0042, PENDING). It
// borrows the property_media LIFECYCLE SHAPE (authorise → upload → finalise →
// READY, immutable provenance, idempotency, a DB guard as the real enforcer) but
// differs in three ways the schema already encodes: a real malware SCANNING step
// with a two-bucket quarantine→clean promotion, a fixed MIME set
// (PDF/JPEG/PNG), and no capture-session/proximity gate.

// ── Feature flag (fail-closed, mirrors video.ts) ────────────────────────────

export const DOCUMENTS_FLAG_ENV = "PROPERTY_MOVE_IN_DOCUMENTS_ENABLED";

/**
 * Documents ships OFF and stays off until the runbook's production blockers
 * clear (Cloud Run keyless identity, a live scanner, purge execution and non-prod
 * verification). The literal string "true" is the ONLY enabling value, so an
 * unset / empty / mistyped flag fails closed.
 */
export function isDocumentsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[DOCUMENTS_FLAG_ENV] === "true";
}

// ── Vocabulary (each mirrors a CHECK in 0042; SQL → here → OpenAPI) ──────────

export const DOCUMENT_TYPES = [
  "TENANCY_AGREEMENT",
  "DEPOSIT_CERTIFICATE",
  "ELECTRICAL_SAFETY_REPORT",
  "MOVE_IN_INVENTORY",
  "OTHER",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_SOURCES = ["RENTER_UPLOAD", "RECEIVED_FROM_LANDLORD"] as const;
export type DocumentSource = (typeof DOCUMENT_SOURCES)[number];

/** SHARED = household-visible within the pinned window; PRIVATE = uploader only. */
export const DOCUMENT_VISIBILITIES = ["SHARED", "PRIVATE"] as const;
export type DocumentVisibility = (typeof DOCUMENT_VISIBILITIES)[number];

export const DOCUMENT_STATUSES = [
  "AUTHORISED",
  "UPLOADED",
  "SCANNING",
  "READY",
  "REJECTED",
  "FAILED",
  "PURGE_REQUESTED",
  "PURGED",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** Internal scan record. NEVER exposed on the wire (0042 line 133). */
export const DOCUMENT_SCAN_RESULTS = ["NONE", "PENDING", "CLEAN", "INFECTED", "ERROR"] as const;
export type DocumentScanResult = (typeof DOCUMENT_SCAN_RESULTS)[number];

// ── Accepted formats (V1: PDF, JPEG, PNG only) ──────────────────────────────

export const DOCUMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type DocumentMime = (typeof DOCUMENT_MIME_TYPES)[number];

export function isDocumentMime(value: unknown): value is DocumentMime {
  return typeof value === "string" && (DOCUMENT_MIME_TYPES as readonly string[]).includes(value);
}

/** The stored object's extension for a MIME. Server-chosen, never client-supplied. */
export function extForDocumentMime(mime: DocumentMime): "pdf" | "jpg" | "png" {
  switch (mime) {
    case "application/pdf":
      return "pdf";
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
  }
}

// ── Buckets (both PRIVATE, zero storage policies; 0042) ─────────────────────

export const DOCUMENT_QUARANTINE_BUCKET = "property-documents-quarantine";
export const DOCUMENT_CLEAN_BUCKET = "property-documents-clean";

// ── Configurable limits (decision 14: 25MB / 100 active / 1GB per property) ──
// Per-file size is ALSO capped in the schema + bucket at 25MB; raising it beyond
// that is a migration. The active-count and total-bytes ceilings are enforced in
// the SERVICE (per-property aggregates), race-safely via a DB advisory lock.

const DEFAULT_MAX_BYTES = 25 * 1024 * 1024; // 25 MB — matches the schema/bucket cap
const DEFAULT_MAX_ACTIVE = 100;
const DEFAULT_MAX_TOTAL_BYTES = 1024 * 1024 * 1024; // 1 GB

export interface DocumentLimits {
  maxBytes: number;
  maxActive: number;
  maxTotalBytes: number;
}

/**
 * Read a positive-integer env value, falling back on ANY unusable input — unset,
 * empty (`X=` in a copied .env), non-numeric (NaN), zero or negative. A bare
 * `Number("")` is 0, which for a staleness/TTL window is catastrophic (cutoff =
 * now), so every numeric env in this module goes through here.
 */
export function positiveIntEnv(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * The active limits, read from env so they are configurable without a deploy of
 * new code. `maxBytes` is clamped to the schema ceiling (25MB): a larger env
 * value cannot be honoured until the bucket + CHECK migrate, so honouring it
 * would authorise uploads the DB then rejects.
 */
export function documentLimits(env: Record<string, string | undefined> = process.env): DocumentLimits {
  const maxBytes = Math.min(
    positiveIntEnv(env.PROPERTY_DOCUMENTS_MAX_BYTES, DEFAULT_MAX_BYTES),
    DEFAULT_MAX_BYTES,
  );
  return {
    maxBytes,
    maxActive: positiveIntEnv(env.PROPERTY_DOCUMENTS_MAX_ACTIVE, DEFAULT_MAX_ACTIVE),
    maxTotalBytes: positiveIntEnv(env.PROPERTY_DOCUMENTS_MAX_TOTAL_BYTES, DEFAULT_MAX_TOTAL_BYTES),
  };
}

/** Statuses that count against the active-document and total-byte quotas. */
export const DOCUMENT_ACTIVE_STATUSES: readonly DocumentStatus[] = [
  "AUTHORISED",
  "UPLOADED",
  "SCANNING",
  "READY",
];

// ── Upload / read windows ────────────────────────────────────────────────────
// As with property_media, the signed-UPLOAD URL's provider TTL is NOT the
// security boundary — finalisation refusing late bytes is. The READ URL's TTL IS
// provider-enforced.

export const DOCUMENT_UPLOAD_TTL_MINUTES = positiveIntEnv(
  process.env.PROPERTY_DOCUMENTS_UPLOAD_TTL_MINUTES,
  5,
);
export const DOCUMENT_FINALISATION_GRACE_MINUTES = positiveIntEnv(
  process.env.PROPERTY_DOCUMENTS_FINALISATION_GRACE_MINUTES,
  10,
);
export const DOCUMENT_READ_URL_TTL_SECONDS = positiveIntEnv(
  process.env.PROPERTY_DOCUMENTS_READ_URL_TTL_SECONDS,
  300,
);

export function documentUploadExpiry(authorisedAt: Date): Date {
  return new Date(authorisedAt.getTime() + DOCUMENT_UPLOAD_TTL_MINUTES * 60_000);
}

export function documentFinalisationDeadline(authorisedAt: Date): Date {
  return new Date(
    authorisedAt.getTime() +
      (DOCUMENT_UPLOAD_TTL_MINUTES + DOCUMENT_FINALISATION_GRACE_MINUTES) * 60_000,
  );
}

/** Late bytes are refused at finalisation; the deadline is the real boundary. */
export function documentFinalisationWindowOpen(finalisationDeadline: Date, now: Date): boolean {
  return now.getTime() <= finalisationDeadline.getTime();
}

// ── Server-chosen object path (traversal is unrepresentable) ─────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * The one relative key for a document's ORIGINAL, used identically in the
 * quarantine bucket (pre-READY) and the clean bucket (post-READY). Built ONLY
 * from validated UUIDs — a non-UUID throws, so `..` or an attacker-chosen prefix
 * cannot appear in a path.
 */
export function documentObjectPath(input: {
  propertyId: string;
  documentId: string;
  mime: DocumentMime;
}): string {
  if (!isUuid(input.propertyId)) throw new Error("documentObjectPath: propertyId is not a UUID");
  if (!isUuid(input.documentId)) throw new Error("documentObjectPath: documentId is not a UUID");
  if (!isDocumentMime(input.mime)) throw new Error("documentObjectPath: unsupported mime");
  return `properties/${input.propertyId}/documents/${input.documentId}/original.${extForDocumentMime(
    input.mime,
  )}`;
}

// ── MIME sniffing from the STORED bytes (never the declared Content-Type) ────

/**
 * Identify a document's real type from its leading bytes, exactly as
 * finalisation must — the signed-URL PUT is drivable by hand, so a claimed
 * Content-Type or extension proves nothing. Returns null for anything not in the
 * V1 set, which finalisation treats as a rejection.
 */
export function sniffDocumentMime(bytes: Buffer): DocumentMime | null {
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return "application/pdf"; // %PDF
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg"; // JPEG SOI + marker
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  return null;
}

// ── Size check ───────────────────────────────────────────────────────────────

export type SizeCheck = { ok: true } | { ok: false; code: "EMPTY" | "TOO_LARGE" };

export function checkDocumentSize(sizeBytes: unknown, maxBytes: number): SizeCheck {
  const n = Number(sizeBytes);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, code: "EMPTY" };
  if (n > maxBytes) return { ok: false, code: "TOO_LARGE" };
  return { ok: true };
}

// ── Title rule (OTHER requires a renter title; typed categories may omit) ────

export const DOCUMENT_TITLE_MAX = 200;

export type TitleCheck =
  | { ok: true; title: string | null }
  | { ok: false; code: "TITLE_REQUIRED" | "TITLE_TOO_LONG" };

/**
 * Validate + normalise a document title. OTHER must carry a non-blank title
 * (the catch-all needs a renter-provided name); a typed category may omit it.
 * Whitespace-only is treated as absent.
 */
export function validateDocumentTitle(type: DocumentType, rawTitle: unknown): TitleCheck {
  const trimmed = typeof rawTitle === "string" ? rawTitle.trim() : "";
  if (trimmed.length === 0) {
    if (type === "OTHER") return { ok: false, code: "TITLE_REQUIRED" };
    return { ok: true, title: null };
  }
  if (trimmed.length > DOCUMENT_TITLE_MAX) return { ok: false, code: "TITLE_TOO_LONG" };
  return { ok: true, title: trimmed };
}

// ── Access-window derivation (the authoritative household/tenancy period) ────

export interface AccessWindow {
  /** ISO date (YYYY-MM-DD). */
  start: string;
  /** ISO date, or null = open (household still ongoing). */
  end: string | null;
}

/**
 * Pick the immutable access window from the authoritative dates, server-side.
 *
 * Prefer the TENANCY period — that is the "household period" a SHARED document
 * belongs to, and it is the same window every co-tenant's occupancy falls
 * within, so a mid-tenancy joiner correctly sees the tenancy's agreement. Fall
 * back to the uploader's own occupancy period only when the tenancy carries no
 * dates (a DRAFT tenancy, or none linked). The caller derives these dates from
 * the DB; this function never trusts a client-supplied bound.
 *
 * ⚠️ FLAG-ON BLOCKER (open-ended window). When the tenancy/occupancy has NO end
 * date (an ongoing/rolling tenancy, or a still-resident uploader), `end` is null
 * — an OPEN window [start, +∞). Because `access_window_end` is IMMUTABLE (frozen
 * at READY, 0042), that window can never close, so a LATER, disjoint occupant
 * would overlap it and inherit a former household's SHARED documents — which
 * contradicts CTO decision 6 and AGENTS.md "Temporal access". tenancy_id must
 * NEVER be an access input (AGENTS.md), so it cannot distinguish same-vs-later
 * tenancy. This needs a product decision before `documentsEnabled` flips on — see
 * docs/architecture/documents-domain-runbook.md ("Open-ended SHARED window").
 * The feature is flag-off, so there is no live exposure today.
 */
export function deriveAccessWindow(input: {
  occupancyStart: string;
  occupancyEnd: string | null;
  tenancyStart: string | null;
  tenancyEnd: string | null;
}): AccessWindow {
  if (input.tenancyStart) {
    return { start: input.tenancyStart, end: input.tenancyEnd };
  }
  return { start: input.occupancyStart, end: input.occupancyEnd };
}

// ── Status machine (documentation; the DB guard in 0042 is the enforcer) ─────

export const DOCUMENT_TRANSITIONS: Record<DocumentStatus, readonly DocumentStatus[]> = {
  AUTHORISED: ["UPLOADED", "FAILED"],
  UPLOADED: ["SCANNING", "FAILED"],
  SCANNING: ["READY", "REJECTED", "FAILED"],
  READY: ["PURGE_REQUESTED"],
  REJECTED: ["PURGE_REQUESTED"],
  FAILED: ["PURGE_REQUESTED"],
  PURGE_REQUESTED: ["PURGED"],
  PURGED: [],
};

export function canTransitionDocumentStatus(from: DocumentStatus, to: DocumentStatus): boolean {
  return DOCUMENT_TRANSITIONS[from]?.includes(to) ?? false;
}
