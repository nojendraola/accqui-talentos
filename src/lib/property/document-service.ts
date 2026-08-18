// Tenancy Documents — the renter-facing lifecycle service. SERVER-ONLY.
//
// Mirrors the video-service shape: `userId` is passed IN (never resolved here),
// every write runs an in-code authority check on the service role, and each
// function returns a discriminated `{ ok, data } | { ok: false, reason, message }`
// with a CLOSED reason union the route maps exhaustively. Bytes never flow through
// the server — the browser PUTs to a signed quarantine URL and the server
// verifies the STORED bytes at finalisation.

import "server-only";

import { createHash, randomUUID } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  DOCUMENT_MIME_TYPES,
  DOCUMENT_QUARANTINE_BUCKET,
  DOCUMENT_READ_URL_TTL_SECONDS,
  DOCUMENT_SOURCES,
  DOCUMENT_TYPES,
  DOCUMENT_VISIBILITIES,
  checkDocumentSize,
  documentFinalisationDeadline,
  documentFinalisationWindowOpen,
  documentLimits,
  documentObjectPath,
  documentUploadExpiry,
  isDocumentMime,
  isDocumentsEnabled,
  sniffDocumentMime,
  validateDocumentTitle,
  type DocumentMime,
  type DocumentSource,
  type DocumentStatus,
  type DocumentType,
  type DocumentVisibility,
} from "./documents";
import {
  deriveDocumentWindow,
  isDocumentVisibleTo,
  loadViewerOccupancies,
  resolveActiveOccupancy,
  toDocumentView,
  type DocumentRow,
  type DocumentView,
} from "./document-authority";
import { documentScanner } from "./document-scanner";
import { documentStorage } from "./document-storage";

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

// ── authorizeDocumentUpload ──────────────────────────────────────────────────

export interface AuthorizeDocumentInput {
  documentType: DocumentType;
  source: DocumentSource;
  visibility: DocumentVisibility;
  title?: string | null;
  expiresAt?: string | null;
  mimeType: DocumentMime;
  declaredSizeBytes: number;
  idempotencyKey: string;
  supersedesDocumentId?: string | null;
}

export interface UploadTarget {
  bucket: string;
  path: string;
  token: string;
  signedUrl: string;
  uploadExpiresAt: string;
  finalisationDeadline: string;
}

export interface UploadAuthorizationView {
  documentId: string;
  status: DocumentStatus;
  /** Present only when a fresh upload is expected (AUTHORISED, no bytes yet). */
  upload?: UploadTarget;
  /** True on an idempotent replay whose bytes are already in quarantine. */
  alreadyUploaded?: boolean;
}

export type AuthorizeReason =
  | "DOCUMENTS_DISABLED"
  | "NO_AUTHORITY"
  | "OCCUPANCY_AMBIGUOUS"
  | "READ_FAILED"
  | "INVALID_INPUT"
  | "TITLE_REQUIRED"
  | "TITLE_TOO_LONG"
  | "FILE_TOO_LARGE"
  | "QUOTA_ACTIVE_EXCEEDED"
  | "QUOTA_TOTAL_EXCEEDED"
  | "INVALID_IDEMPOTENCY_KEY"
  | "SHARED_SCOPE_UNAVAILABLE"
  | "SUPERSEDE_NOT_FOUND"
  | "SUPERSEDE_FORBIDDEN"
  | "SUPERSEDE_NOT_READY"
  | "STORAGE_FAILED"
  | "AUTHORIZE_FAILED";

export type AuthorizeDocumentOutcome =
  | { ok: true; data: UploadAuthorizationView }
  | { ok: false; reason: AuthorizeReason; message: string };

function refuse<R extends string>(reason: R, message: string): { ok: false; reason: R; message: string } {
  return { ok: false, reason, message };
}

export async function authorizeDocumentUpload(
  userId: string,
  propertyId: string,
  input: AuthorizeDocumentInput,
): Promise<AuthorizeDocumentOutcome> {
  if (!isDocumentsEnabled()) {
    return refuse("DOCUMENTS_DISABLED", "Documents are not available yet.");
  }
  if (!IDEMPOTENCY_KEY_RE.test(input.idempotencyKey)) {
    return refuse("INVALID_IDEMPOTENCY_KEY", "A valid idempotency key is required.");
  }
  if (
    !(DOCUMENT_TYPES as readonly string[]).includes(input.documentType) ||
    !(DOCUMENT_SOURCES as readonly string[]).includes(input.source) ||
    !(DOCUMENT_VISIBILITIES as readonly string[]).includes(input.visibility) ||
    !isDocumentMime(input.mimeType)
  ) {
    return refuse("INVALID_INPUT", "Check the document details and try again.");
  }
  const titleCheck = validateDocumentTitle(input.documentType, input.title ?? null);
  if (!titleCheck.ok) {
    return titleCheck.code === "TITLE_REQUIRED"
      ? refuse("TITLE_REQUIRED", "This document needs a title.")
      : refuse("TITLE_TOO_LONG", "That title is too long.");
  }
  const limits = documentLimits();
  const sizeCheck = checkDocumentSize(input.declaredSizeBytes, limits.maxBytes);
  if (!sizeCheck.ok) {
    return sizeCheck.code === "TOO_LARGE"
      ? refuse("FILE_TOO_LARGE", "That file is larger than the 25 MB limit.")
      : refuse("INVALID_INPUT", "That file size is not valid.");
  }

  const resolved = await resolveActiveOccupancy(userId, propertyId);
  if (!resolved.ok) {
    if (resolved.reason === "NO_OCCUPANCY") {
      return refuse("NO_AUTHORITY", "You don't have access to this home.");
    }
    if (resolved.reason === "OCCUPANCY_AMBIGUOUS") {
      return refuse("OCCUPANCY_AMBIGUOUS", "We couldn't tell which tenancy this belongs to.");
    }
    return refuse("READ_FAILED", "We couldn't check your access. Try again.");
  }
  const occupancy = resolved.occupancy;

  // SHARED documents are pinned to the uploader's authoritative tenancy/household
  // period. With no tenancy we cannot bound the household, so we FAIL CLOSED rather
  // than fall back to a time-only scope that a later, unrelated occupant could
  // inherit. The client never supplies this — it is derived here, server-side.
  let visibilityTenancyId: string | null = null;
  if (input.visibility === "SHARED") {
    if (!occupancy.tenancyId) {
      return refuse("SHARED_SCOPE_UNAVAILABLE", "We couldn't confirm the household for this document.");
    }
    visibilityTenancyId = occupancy.tenancyId;
  }

  // Supersession: only the READY original's uploader may replace it.
  let supersedesId: string | null = null;
  if (input.supersedesDocumentId) {
    const { data: target, error } = await supabaseAdmin()
      .from("property_documents")
      .select("id, property_id, uploaded_by_occupancy_id, status, superseded_by_document_id")
      .eq("id", input.supersedesDocumentId)
      .maybeSingle();
    if (error) return refuse("READ_FAILED", "We couldn't check the original. Try again.");
    if (!target || target.property_id !== propertyId) {
      return refuse("SUPERSEDE_NOT_FOUND", "We couldn't find the document to replace.");
    }
    if (target.uploaded_by_occupancy_id !== occupancy.id) {
      return refuse("SUPERSEDE_FORBIDDEN", "Only the uploader can replace this document.");
    }
    // Must be READY AND still CURRENT — an already-superseded original (a stale
    // client list holds its id) would otherwise produce a second current version.
    if (target.status !== "READY" || target.superseded_by_document_id !== null) {
      return refuse("SUPERSEDE_NOT_READY", "This document can't be replaced.");
    }
    supersedesId = target.id;
  }

  const window = await deriveDocumentWindow(occupancy);
  if (!window.ok) return refuse("READ_FAILED", "We couldn't work out the document window. Try again.");

  const documentId = randomUUID();
  const objectPath = documentObjectPath({ propertyId, documentId, mime: input.mimeType });
  const now = new Date();
  const uploadExpiresAt = documentUploadExpiry(now);
  const finalisationDeadline = documentFinalisationDeadline(now);

  const { data, error } = await supabaseAdmin().rpc("authorize_property_document", {
    p_document_id: documentId,
    p_property_id: propertyId,
    p_uploaded_by_occupancy_id: occupancy.id,
    p_tenancy_id: window.tenancyId,
    p_document_type: input.documentType,
    p_title: titleCheck.title,
    p_source: input.source,
    p_visibility: input.visibility,
    p_visibility_tenancy_id: visibilityTenancyId,
    p_subject_occupancy_id: input.visibility === "PRIVATE" ? occupancy.id : null,
    p_access_window_start: window.start,
    p_access_window_end: window.end,
    p_expires_at: input.expiresAt ?? null,
    p_object_path: objectPath,
    p_mime_type: input.mimeType,
    p_declared_size_bytes: input.declaredSizeBytes,
    p_idempotency_key: input.idempotencyKey,
    p_supersedes_document_id: supersedesId,
    p_upload_expires_at: uploadExpiresAt.toISOString(),
    p_finalisation_deadline: finalisationDeadline.toISOString(),
    p_max_active: limits.maxActive,
    p_max_total_bytes: limits.maxTotalBytes,
  });
  if (error) return refuse("AUTHORIZE_FAILED", "We couldn't start the upload. Try again.");

  const result = data as { outcome: string; document?: Record<string, unknown> };
  switch (result.outcome) {
    case "QUOTA_ACTIVE":
      return refuse("QUOTA_ACTIVE_EXCEEDED", "This home has reached its document limit.");
    case "QUOTA_TOTAL":
      return refuse("QUOTA_TOTAL_EXCEEDED", "This home has reached its storage limit.");
    case "CONFLICT":
      return refuse("AUTHORIZE_FAILED", "We couldn't start the upload. Try again.");
    case "CREATED":
    case "REPLAYED":
      break;
    default:
      return refuse("AUTHORIZE_FAILED", "We couldn't start the upload. Try again.");
  }

  const doc = result.document as Record<string, unknown> | undefined;
  if (!doc) return refuse("AUTHORIZE_FAILED", "We couldn't start the upload. Try again.");
  const docId = String(doc.id);
  const docPath = String(doc.object_path);
  const status = String(doc.status) as DocumentStatus;

  if (status !== "AUTHORISED") {
    // An idempotent replay of an intent that already progressed. No fresh upload.
    return { ok: true, data: { documentId: docId, status } };
  }

  // Already-uploaded replay: ANY object in quarantine (even a 0-byte aborted PUT)
  // means the client should finalise, not re-upload — a no-upsert re-mint against
  // an existing key would fail. Finalisation rejects a 0-byte object as
  // UPLOAD_MISSING, so keying on existence (not size) is safe and avoids a
  // STORAGE_FAILED loop on retry.
  const stat = await documentStorage().statQuarantineObject(docPath);
  if (stat) {
    return { ok: true, data: { documentId: docId, status, alreadyUploaded: true } };
  }

  const auth = await documentStorage().createUploadAuthorization(docPath);
  if (!auth) return refuse("STORAGE_FAILED", "We couldn't start the upload. Try again.");
  return {
    ok: true,
    data: {
      documentId: docId,
      status,
      upload: {
        bucket: auth.bucket,
        path: auth.path,
        token: auth.token,
        signedUrl: auth.signedUrl,
        uploadExpiresAt: String(doc.upload_expires_at),
        finalisationDeadline: String(doc.finalisation_deadline),
      },
    },
  };
}

// ── finalizeDocument ─────────────────────────────────────────────────────────

export type FinalizeReason =
  | "DOCUMENTS_DISABLED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "NOT_FINALISABLE"
  | "WINDOW_CLOSED"
  | "UPLOAD_MISSING"
  | "FILE_TOO_LARGE"
  | "UNSUPPORTED_MIME"
  | "QUOTA_TOTAL_EXCEEDED"
  | "SCAN_UNAVAILABLE"
  | "READ_FAILED"
  | "FINALIZE_FAILED";

export interface DocumentStateView {
  documentId: string;
  status: DocumentStatus;
}

export type FinalizeDocumentOutcome =
  | { ok: true; data: DocumentStateView }
  | { ok: false; reason: FinalizeReason; message: string };

async function isDocumentOwner(uploadedByOccupancyId: string, userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin()
    .from("property_occupancies")
    .select("id")
    .eq("id", uploadedByOccupancyId)
    .eq("user_id", userId)
    .maybeSingle();
  return Boolean(data);
}

export async function finalizeDocument(
  userId: string,
  documentId: string,
): Promise<FinalizeDocumentOutcome> {
  if (!isDocumentsEnabled()) return refuse("DOCUMENTS_DISABLED", "Documents are not available yet.");

  const { data: doc, error } = await supabaseAdmin()
    .from("property_documents")
    .select("*")
    .eq("id", documentId)
    .maybeSingle();
  if (error) return refuse("READ_FAILED", "We couldn't load that document. Try again.");
  if (!doc) return refuse("NOT_FOUND", "We couldn't find that document.");

  // AUTHORISE FIRST — before any byte read or status shortcut.
  if (!(await isDocumentOwner(doc.uploaded_by_occupancy_id, userId))) {
    return refuse("FORBIDDEN", "You don't have access to this document.");
  }

  // Idempotent: anything past AUTHORISED is already finalised (or terminal).
  if (doc.status !== "AUTHORISED") {
    if (doc.status === "UPLOADED" || doc.status === "SCANNING" || doc.status === "READY") {
      return { ok: true, data: { documentId: doc.id, status: doc.status as DocumentStatus } };
    }
    return refuse("NOT_FINALISABLE", "This document can't be finalised.");
  }

  if (!documentFinalisationWindowOpen(new Date(doc.finalisation_deadline), new Date())) {
    return refuse("WINDOW_CLOSED", "The upload window has closed. Start again.");
  }

  const bytes = await documentStorage().readQuarantineObject(doc.object_path);
  if (!bytes || bytes.length === 0) return refuse("UPLOAD_MISSING", "We couldn't find the uploaded file.");

  const limits = documentLimits();
  const sizeCheck = checkDocumentSize(bytes.length, limits.maxBytes);
  if (!sizeCheck.ok) {
    return sizeCheck.code === "TOO_LARGE"
      ? refuse("FILE_TOO_LARGE", "That file is larger than the 25 MB limit.")
      : refuse("UPLOAD_MISSING", "We couldn't find the uploaded file.");
  }

  const sniffed = sniffDocumentMime(bytes);
  if (!sniffed || sniffed !== doc.mime_type) {
    return refuse("UNSUPPORTED_MIME", "That file type isn't supported.");
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  const { data: finData, error: finErr } = await supabaseAdmin().rpc("finalize_property_document", {
    p_document_id: doc.id,
    p_actual_size_bytes: bytes.length,
    p_sha256: sha256,
    p_mime_type: sniffed,
    p_max_total_bytes: limits.maxTotalBytes,
  });
  if (finErr) return refuse("FINALIZE_FAILED", "We couldn't finish the upload. Try again.");
  const fin = finData as { outcome: string; document?: Record<string, unknown> };
  if (fin.outcome === "QUOTA_TOTAL") {
    return refuse("QUOTA_TOTAL_EXCEEDED", "This home has reached its storage limit.");
  }
  if (fin.outcome === "NOT_FOUND") return refuse("NOT_FOUND", "We couldn't find that document.");
  if (fin.outcome === "ALREADY_FINALISED") {
    const st = String((fin.document as Record<string, unknown>)?.status ?? "UPLOADED") as DocumentStatus;
    if (st === "UPLOADED" || st === "SCANNING" || st === "READY") {
      return { ok: true, data: { documentId: doc.id, status: st } };
    }
    return refuse("NOT_FINALISABLE", "This document can't be finalised.");
  }
  if (fin.outcome !== "COMMITTED") return refuse("FINALIZE_FAILED", "We couldn't finish the upload. Try again.");

  // Transition UPLOADED→SCANNING with a CAS, so exactly one finaliser enqueues.
  const { data: scanning } = await supabaseAdmin()
    .from("property_documents")
    .update({ status: "SCANNING", scan_result: "PENDING" })
    .eq("id", doc.id)
    .eq("status", "UPLOADED")
    .select("id")
    .maybeSingle();
  if (!scanning) {
    // Someone else already advanced it — idempotent success on the current state.
    const { data: cur } = await supabaseAdmin()
      .from("property_documents")
      .select("status")
      .eq("id", doc.id)
      .maybeSingle();
    return { ok: true, data: { documentId: doc.id, status: (cur?.status ?? "SCANNING") as DocumentStatus } };
  }

  const enqueue = await documentScanner().enqueue({
    documentId: doc.id,
    propertyId: doc.property_id,
    bucket: DOCUMENT_QUARANTINE_BUCKET,
    objectPath: doc.object_path,
    sha256,
    sizeBytes: bytes.length,
    mimeType: sniffed,
  });
  if (!enqueue.ok) {
    // FAIL CLOSED — never leave a document scanning with no scan, never promote.
    await supabaseAdmin()
      .from("property_documents")
      .update({ status: "FAILED", scan_result: "ERROR" })
      .eq("id", doc.id)
      .eq("status", "SCANNING");
    return refuse("SCAN_UNAVAILABLE", "We couldn't scan the file yet. Try again later.");
  }

  return { ok: true, data: { documentId: doc.id, status: "SCANNING" } };
}

// ── supersedeDocument (authorise a replacement) ──────────────────────────────

export type SupersedeDocumentOutcome = AuthorizeDocumentOutcome;

export async function supersedeDocument(
  userId: string,
  documentId: string,
  input: Omit<AuthorizeDocumentInput, "supersedesDocumentId">,
): Promise<SupersedeDocumentOutcome> {
  if (!isDocumentsEnabled()) return refuse("DOCUMENTS_DISABLED", "Documents are not available yet.");
  const { data: target, error } = await supabaseAdmin()
    .from("property_documents")
    .select("property_id")
    .eq("id", documentId)
    .maybeSingle();
  if (error) return refuse("READ_FAILED", "We couldn't load the original. Try again.");
  if (!target) return refuse("SUPERSEDE_NOT_FOUND", "We couldn't find the document to replace.");
  return authorizeDocumentUpload(userId, target.property_id, { ...input, supersedesDocumentId: documentId });
}

// ── withdrawDocument (idempotent → PURGE_REQUESTED) ──────────────────────────

export type WithdrawReason =
  | "DOCUMENTS_DISABLED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "NOT_WITHDRAWABLE"
  | "READ_FAILED"
  | "WITHDRAW_FAILED";

export type WithdrawDocumentOutcome =
  | { ok: true; data: DocumentStateView }
  | { ok: false; reason: WithdrawReason; message: string };

export async function withdrawDocument(
  userId: string,
  documentId: string,
): Promise<WithdrawDocumentOutcome> {
  if (!isDocumentsEnabled()) return refuse("DOCUMENTS_DISABLED", "Documents are not available yet.");
  const { data: doc, error } = await supabaseAdmin()
    .from("property_documents")
    .select("id, uploaded_by_occupancy_id, status, supersedes_document_id")
    .eq("id", documentId)
    .maybeSingle();
  if (error) return refuse("READ_FAILED", "We couldn't load that document. Try again.");
  if (!doc) return refuse("NOT_FOUND", "We couldn't find that document.");
  if (!(await isDocumentOwner(doc.uploaded_by_occupancy_id, userId))) {
    return refuse("FORBIDDEN", "You don't have access to this document.");
  }
  if (doc.status === "PURGE_REQUESTED" || doc.status === "PURGED") {
    return { ok: true, data: { documentId: doc.id, status: doc.status as DocumentStatus } };
  }
  if (doc.status !== "READY" && doc.status !== "REJECTED" && doc.status !== "FAILED") {
    return refuse("NOT_WITHDRAWABLE", "This document can't be removed yet.");
  }
  const { data: updated } = await supabaseAdmin()
    .from("property_documents")
    .update({ status: "PURGE_REQUESTED", purge_requested_at: new Date().toISOString() })
    .eq("id", doc.id)
    .eq("status", doc.status)
    .select("id")
    .maybeSingle();
  // Withdrawing a REPLACEMENT must make its predecessor current again, or both
  // vanish (the successor is now unreadable, and the original still points at it).
  // Guarded on the pointer still naming this document, so it stays idempotent and
  // both coherence-required columns clear together.
  if (updated && doc.supersedes_document_id) {
    await supabaseAdmin()
      .from("property_documents")
      .update({ superseded_by_document_id: null, superseded_at: null })
      .eq("id", doc.supersedes_document_id)
      .eq("superseded_by_document_id", doc.id);
  }
  if (!updated) {
    // Raced; re-read and report the current state idempotently.
    const { data: cur } = await supabaseAdmin()
      .from("property_documents")
      .select("status")
      .eq("id", doc.id)
      .maybeSingle();
    if (cur?.status === "PURGE_REQUESTED" || cur?.status === "PURGED") {
      return { ok: true, data: { documentId: doc.id, status: cur.status as DocumentStatus } };
    }
    return refuse("WITHDRAW_FAILED", "We couldn't remove that document. Try again.");
  }
  return { ok: true, data: { documentId: doc.id, status: "PURGE_REQUESTED" } };
}

// ── getDocumentDownload (short-lived clean-bucket read, READY only) ──────────

export type DownloadReason = "DOCUMENTS_DISABLED" | "NOT_FOUND" | "NOT_READY" | "READ_FAILED" | "STORAGE_FAILED";

export type DownloadDocumentOutcome =
  | { ok: true; data: { url: string; expiresInSeconds: number } }
  | { ok: false; reason: DownloadReason; message: string };

export async function getDocumentDownload(
  userId: string,
  documentId: string,
): Promise<DownloadDocumentOutcome> {
  if (!isDocumentsEnabled()) return refuse("DOCUMENTS_DISABLED", "Documents are not available yet.");
  const { data: doc, error } = await supabaseAdmin()
    .from("property_documents")
    .select("*")
    .eq("id", documentId)
    .maybeSingle();
  if (error) return refuse("READ_FAILED", "We couldn't load that document. Try again.");
  if (!doc) return refuse("NOT_FOUND", "We couldn't find that document.");

  const viewer = await loadViewerOccupancies(userId, doc.property_id);
  if (!viewer.ok) return refuse("READ_FAILED", "We couldn't check your access. Try again.");

  if (isDocumentVisibleTo(doc as DocumentRow, viewer.occupancies)) {
    const url = await documentStorage().createCleanReadAuthorization(
      doc.object_path,
      DOCUMENT_READ_URL_TTL_SECONDS,
    );
    if (!url) return refuse("STORAGE_FAILED", "We couldn't open that document. Try again.");
    return { ok: true, data: { url, expiresInSeconds: DOCUMENT_READ_URL_TTL_SECONDS } };
  }

  // Not visible. If the caller is the uploader of an in-flight document, tell them
  // it isn't ready; otherwise it does not exist FOR THEM (no existence oracle).
  const ownsInFlight =
    doc.status !== "READY" && (await isDocumentOwner(doc.uploaded_by_occupancy_id, userId));
  if (ownsInFlight) return refuse("NOT_READY", "This document isn't ready yet.");
  return refuse("NOT_FOUND", "We couldn't find that document.");
}

// ── listDocuments (READY, non-superseded, visible to the viewer) ─────────────

export type ListReason = "DOCUMENTS_DISABLED" | "READ_FAILED";

export type ListDocumentsOutcome =
  | { ok: true; data: { documents: DocumentView[] } }
  | { ok: false; reason: ListReason; message: string };

export async function listDocuments(
  userId: string,
  propertyId: string,
): Promise<ListDocumentsOutcome> {
  if (!isDocumentsEnabled()) return refuse("DOCUMENTS_DISABLED", "Documents are not available yet.");

  const viewer = await loadViewerOccupancies(userId, propertyId);
  if (!viewer.ok) return refuse("READ_FAILED", "We couldn't check your access. Try again.");

  const { data, error } = await supabaseAdmin()
    .from("property_documents")
    .select("*")
    .eq("property_id", propertyId)
    .eq("status", "READY")
    .is("superseded_by_document_id", null)
    .order("created_at", { ascending: false });
  if (error) return refuse("READ_FAILED", "We couldn't load the documents. Try again.");

  const documents = (data ?? [])
    .filter((row) => isDocumentVisibleTo(row as DocumentRow, viewer.occupancies))
    .map((row) => toDocumentView(row as DocumentRow));
  return { ok: true, data: { documents } };
}

// ── getDocumentSummary (DB-computed count; real-zero vs READ_FAILED) ─────────

export type SummaryReason = "DOCUMENTS_DISABLED" | "READ_FAILED";

export type DocumentSummaryOutcome =
  | { ok: true; data: { count: number } }
  | { ok: false; reason: SummaryReason; message: string };

export async function getDocumentSummary(
  userId: string,
  propertyId: string,
): Promise<DocumentSummaryOutcome> {
  if (!isDocumentsEnabled()) return refuse("DOCUMENTS_DISABLED", "Documents are not available yet.");

  const { data, error } = await supabaseAdmin().rpc("viewer_visible_document_count", {
    p_property_id: propertyId,
    p_viewer_user_id: userId,
  });
  // A query fault is READ_FAILED — NEVER a fabricated zero.
  if (error) return refuse("READ_FAILED", "We couldn't load the document count. Try again.");
  const count = (data ?? [])[0]?.document_count ?? 0;
  return { ok: true, data: { count } };
}

export const DOCUMENT_MIME_SET = DOCUMENT_MIME_TYPES;
