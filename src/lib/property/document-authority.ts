// Tenancy Documents — actor/occupancy resolution, window derivation, visibility
// re-derivation and the safe wire projection. SERVER-ONLY.
//
// The service role bypasses RLS, so every read here RE-DERIVES the exact
// visibility the 0042 SELECT policy encodes (SHARED = an ACTIVE|ENDED occupancy
// overlapping the pinned window; PRIVATE = the uploader). The projection strips
// everything the wire must never carry — object paths, hashes, scan internals,
// occupancy/user ids, the access window itself.

import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { canActOnProperty, canReadProperty, periodsOverlap, type OccupancyStatus } from "./occupancy";
import { deriveAccessWindow, type DocumentSource, type DocumentType, type DocumentVisibility } from "./documents";

export type DocumentRow = Database["public"]["Tables"]["property_documents"]["Row"];

export interface ViewerOccupancy {
  id: string;
  status: OccupancyStatus;
  startsOn: string;
  endsOn: string | null;
  /** The authoritative tenancy/household-period this occupancy belongs to. */
  tenancyId: string | null;
}

/** The client-facing shape. No path, hash, scan detail, occupancy/user id, or window. */
export interface DocumentView {
  id: string;
  documentType: DocumentType;
  title: string | null;
  source: DocumentSource;
  visibility: DocumentVisibility;
  mimeType: string | null;
  sizeBytes: number | null;
  expiresAt: string | null;
  createdAt: string;
}

export function toDocumentView(row: DocumentRow): DocumentView {
  return {
    id: row.id,
    documentType: row.document_type as DocumentType,
    title: row.title,
    source: row.source as DocumentSource,
    visibility: row.visibility_snapshot as DocumentVisibility,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

// ── Occupancy resolution ─────────────────────────────────────────────────────

export type ActiveOccupancyResolution =
  | { ok: true; occupancy: ViewerOccupancy; canManage: boolean }
  | { ok: false; reason: "NO_OCCUPANCY" | "OCCUPANCY_AMBIGUOUS" | "READ_FAILED" };

// The SELECT for a full occupancy record used by both resolvers.
const OCCUPANCY_COLS = "id, status, starts_on, ends_on, can_manage, tenancy_id";

/**
 * Resolve the ONE unambiguous ACTIVE occupancy for a user at a property.
 *
 * Fails closed on ambiguity rather than tie-breaking: a person can occupy one
 * property in two separate periods, and "pick one" is a provenance bug for a
 * legal document. Zero ACTIVE → NO_OCCUPANCY; more than one → OCCUPANCY_AMBIGUOUS.
 */
export async function resolveActiveOccupancy(
  userId: string,
  propertyId: string,
): Promise<ActiveOccupancyResolution> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("property_occupancies")
    .select(OCCUPANCY_COLS)
    .eq("property_id", propertyId)
    .eq("user_id", userId)
    .eq("status", "ACTIVE");
  if (error) return { ok: false, reason: "READ_FAILED" };
  const rows = data ?? [];
  if (rows.length === 0) return { ok: false, reason: "NO_OCCUPANCY" };
  if (rows.length > 1) return { ok: false, reason: "OCCUPANCY_AMBIGUOUS" };
  const r = rows[0];
  return {
    ok: true,
    occupancy: { id: r.id, status: "ACTIVE", startsOn: r.starts_on, endsOn: r.ends_on, tenancyId: r.tenancy_id },
    canManage: r.can_manage === true,
  };
}

export type ViewerOccupanciesResult =
  | { ok: true; occupancies: ViewerOccupancy[]; tenancyIds: string[] }
  | { ok: false; reason: "READ_FAILED" };

/**
 * All of a user's ACTIVE|ENDED occupancies at a property — the exact set the RLS
 * policy ranges over (`auth.uid()`), so a two-stint occupant's reads match the
 * DB-computed count. REVOKED/PENDING are excluded (fail closed).
 */
export async function loadViewerOccupancies(
  userId: string,
  propertyId: string,
): Promise<ViewerOccupanciesResult> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("property_occupancies")
    .select("id, status, starts_on, ends_on, tenancy_id")
    .eq("property_id", propertyId)
    .eq("user_id", userId);
  if (error) return { ok: false, reason: "READ_FAILED" };
  const rows = (data ?? []).filter((r) => canReadProperty(r.status as OccupancyStatus));
  return {
    ok: true,
    occupancies: rows.map((r) => ({
      id: r.id,
      status: r.status as OccupancyStatus,
      startsOn: r.starts_on,
      endsOn: r.ends_on,
      tenancyId: r.tenancy_id,
    })),
    tenancyIds: rows.map((r) => r.tenancy_id).filter((t): t is string => Boolean(t)),
  };
}

// ── Window derivation (authoritative household/tenancy period) ───────────────

export type WindowDerivation =
  | { ok: true; start: string; end: string | null; tenancyId: string | null }
  | { ok: false; reason: "READ_FAILED" };

/**
 * Derive the immutable access window from the authoritative dates, server-side.
 * The window is the tenancy period when the ACTIVE occupancy links a dated
 * tenancy; otherwise the occupancy's own period. Never a client assertion.
 */
export async function deriveDocumentWindow(occupancy: {
  id: string;
  startsOn: string;
  endsOn: string | null;
}): Promise<WindowDerivation> {
  const db = supabaseAdmin();
  // The occupancy's tenancy (lineage), if any — read for its dates only.
  const { data: occRow, error: occErr } = await db
    .from("property_occupancies")
    .select("tenancy_id")
    .eq("id", occupancy.id)
    .maybeSingle();
  if (occErr) return { ok: false, reason: "READ_FAILED" };
  const tenancyId = occRow?.tenancy_id ?? null;

  let tenancyStart: string | null = null;
  let tenancyEnd: string | null = null;
  if (tenancyId) {
    const { data: ten, error: tenErr } = await db
      .from("tenancies")
      .select("starts_on, ends_on")
      .eq("id", tenancyId)
      .maybeSingle();
    if (tenErr) return { ok: false, reason: "READ_FAILED" };
    tenancyStart = ten?.starts_on ?? null;
    tenancyEnd = ten?.ends_on ?? null;
  }

  const window = deriveAccessWindow({
    occupancyStart: occupancy.startsOn,
    occupancyEnd: occupancy.endsOn,
    tenancyStart,
    tenancyEnd,
  });
  return { ok: true, start: window.start, end: window.end, tenancyId };
}

// ── Visibility re-derivation (mirrors the 0042 SELECT policy exactly) ────────

/**
 * Can this viewer see this document? READY + non-superseded, then SHARED overlap
 * or PRIVATE-subject ownership — the pure twin of `can_view_shared_document` +
 * `owns_capture_session`. Pure: the caller supplies the viewer's occupancies.
 */
export function isDocumentVisibleTo(row: DocumentRow, viewerOccupancies: ViewerOccupancy[]): boolean {
  if (row.status !== "READY") return false;
  if (row.superseded_by_document_id !== null) return false;

  if (row.visibility_snapshot === "SHARED") {
    const docWindow = { startsOn: row.access_window_start, endsOn: row.access_window_end };
    // SAME tenancy AND window overlap — time alone is not a household boundary, so a
    // later occupant of a DIFFERENT tenancy never inherits, even with an open window.
    return viewerOccupancies.some(
      (o) =>
        o.tenancyId !== null &&
        o.tenancyId === row.visibility_tenancy_id &&
        periodsOverlap(docWindow, { startsOn: o.startsOn, endsOn: o.endsOn }),
    );
  }
  if (row.visibility_snapshot === "PRIVATE") {
    return viewerOccupancies.some((o) => o.id === row.subject_occupancy_id);
  }
  return false;
}

// ── Small helper re-exported for the write paths ─────────────────────────────

export function canManageActively(status: OccupancyStatus, canManage: boolean): boolean {
  return canActOnProperty(status) && canManage;
}
