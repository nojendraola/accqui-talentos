// Tenancy Documents — the cleanup jobs. SERVER-ONLY.
//
// Four bounded, paginated, idempotent passes, all storage-first (delete the
// object BEFORE the row transitions, so a storage failure leaves work for the
// next run rather than orphaning bytes):
//   1. reapStuckDocuments — AUTHORISED/UPLOADED/SCANNING past the deadline → FAILED.
//   2. executePurges      — PURGE_REQUESTED → erase both buckets → PURGED (tombstone).
//   3/4. sweepQuarantine  — a BLIND walk of the quarantine bucket that deletes an
//        object whose row is absent (orphan) or already READY/terminal
//        (post-promotion reconciliation + terminal leftovers). In-flight rows are
//        left alone.
//
// Purge is only ever RENTER-INITIATED (a withdrawal set PURGE_REQUESTED). There is
// NO policy-driven, time-based purge — legal retention is unresolved, so a READY
// document is never erased by the passage of time, and PURGED preserves the
// approved tombstone metadata (the guard froze it; purge only flips status).

import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { documentStorage } from "./document-storage";
import { isUuid, positiveIntEnv } from "./documents";

const BATCH = 200;
const MAX_ITER = 10;
// Hardened: an empty `PROPERTY_DOCUMENTS_STALE_HOURS=` (a copied template) would
// otherwise be Number("") === 0 → cutoff = now → the reaper destroys legitimate
// in-progress uploads. positiveIntEnv falls back to 6 on any unusable value.
const STALE_HOURS = positiveIntEnv(process.env.PROPERTY_DOCUMENTS_STALE_HOURS, 6);

// Sweep bounds — one run examines at most MAX_OBJECTS quarantine objects.
const SWEEP_MAX_PROPERTIES = 50;
const SWEEP_MAX_DOCS_PER_PROPERTY = 100;
const SWEEP_MAX_OBJECTS = 500;

// ── 1. Reaper — stuck in-flight documents ────────────────────────────────────

export async function reapStuckDocuments(): Promise<{ reaped: number; objectFailures: number }> {
  const db = supabaseAdmin();
  const storage = documentStorage();
  const cutoff = new Date(Date.now() - STALE_HOURS * 3600_000).toISOString();
  let reaped = 0;
  let objectFailures = 0;

  for (let iter = 0; iter < MAX_ITER; iter++) {
    const { data: stale, error } = await db
      .from("property_documents")
      .select("id, object_path, status")
      .in("status", ["AUTHORISED", "UPLOADED", "SCANNING"])
      .lt("finalisation_deadline", cutoff)
      .order("finalisation_deadline", { ascending: true })
      .limit(BATCH);
    if (error) break;
    const rows = stale ?? [];
    if (rows.length === 0) break;

    for (const row of rows) {
      // Storage-first: an object that never lands is fine (remove is idempotent);
      // a real removal failure leaves the row for the next run, never orphaned.
      const removed = await storage.deleteQuarantineObject(row.object_path);
      if (!removed) {
        objectFailures++;
        continue;
      }
      const { data: updated } = await db
        .from("property_documents")
        .update({ status: "FAILED", scan_result: "ERROR" })
        .eq("id", row.id)
        .eq("status", row.status)
        .select("id");
      if ((updated ?? []).length > 0) reaped++;
    }
  }
  return { reaped, objectFailures };
}

// ── 2. Purge executor — renter-withdrawn documents ───────────────────────────

export async function executePurges(): Promise<{ purged: number; objectFailures: number }> {
  const db = supabaseAdmin();
  const storage = documentStorage();
  let purged = 0;
  let objectFailures = 0;

  for (let iter = 0; iter < MAX_ITER; iter++) {
    const { data: pending, error } = await db
      .from("property_documents")
      .select("id, object_path")
      .eq("status", "PURGE_REQUESTED")
      .order("purge_requested_at", { ascending: true })
      .limit(BATCH);
    if (error) break;
    const rows = pending ?? [];
    if (rows.length === 0) break;

    for (const row of rows) {
      // Erase from BOTH buckets before the row flips. Either failing leaves the
      // row PURGE_REQUESTED to retry (never a row marked PURGED with live bytes).
      const cleanGone = await storage.deleteCleanObject(row.object_path);
      const quarantineGone = await storage.deleteQuarantineObject(row.object_path);
      if (!cleanGone || !quarantineGone) {
        objectFailures++;
        continue;
      }
      const { data: updated } = await db
        .from("property_documents")
        .update({ status: "PURGED", purged_at: new Date().toISOString() })
        .eq("id", row.id)
        .eq("status", "PURGE_REQUESTED")
        .select("id");
      if ((updated ?? []).length > 0) purged++;
    }
  }
  return { purged, objectFailures };
}

// ── 3/4. Blind quarantine sweep — orphans + post-promotion reconciliation ────

function documentIdFromPath(path: string): string | null {
  const parts = path.split("/");
  // properties/{propertyId}/documents/{documentId}/original.{ext}
  if (parts.length >= 5 && parts[0] === "properties" && parts[2] === "documents" && isUuid(parts[3])) {
    return parts[3];
  }
  return null;
}

// Page through a prefix up to `max`, advancing the offset — one Supabase page
// (default 100) is not the whole level, so a single offset:0 call would miss
// everything past the first page. NB: coverage is still bounded to `max` PER RUN
// and there is no persisted cross-run cursor (0042 has no column for one), so a
// fleet larger than the caps reconciles its head every run; a rotating cursor is
// a future improvement, acceptable because true orphans are rare by design.
async function listAllQuarantine(
  storage: ReturnType<typeof documentStorage>,
  prefix: string,
  max: number,
) {
  const out: { path: string; isFile: boolean }[] = [];
  const PAGE = 100;
  let offset = 0;
  while (out.length < max) {
    const page = await storage.listQuarantine(prefix, Math.min(PAGE, max - out.length), offset);
    if (page.length === 0) break;
    out.push(...page);
    if (page.length < PAGE) break;
    offset += page.length;
  }
  return out.slice(0, max);
}

export async function sweepQuarantine(): Promise<{
  examined: number;
  orphansDeleted: number;
  reconciledDeleted: number;
  terminalDeleted: number;
}> {
  const db = supabaseAdmin();
  const storage = documentStorage();

  // Walk the three path levels, collecting object paths up to the bound.
  const objectPaths: string[] = [];
  const properties = await listAllQuarantine(storage, "properties", SWEEP_MAX_PROPERTIES);
  for (const prop of properties) {
    if (prop.isFile || objectPaths.length >= SWEEP_MAX_OBJECTS) continue;
    const docs = await listAllQuarantine(storage, `${prop.path}/documents`, SWEEP_MAX_DOCS_PER_PROPERTY);
    for (const doc of docs) {
      if (doc.isFile || objectPaths.length >= SWEEP_MAX_OBJECTS) continue;
      const objs = await storage.listQuarantine(doc.path, 10, 0);
      for (const obj of objs) {
        if (obj.isFile && objectPaths.length < SWEEP_MAX_OBJECTS) objectPaths.push(obj.path);
      }
    }
  }
  if (objectPaths.length === 0) {
    return { examined: 0, orphansDeleted: 0, reconciledDeleted: 0, terminalDeleted: 0 };
  }

  // One query, not N: resolve every object's row status by document id.
  const idByPath = new Map<string, string>();
  const ids: string[] = [];
  for (const path of objectPaths) {
    const id = documentIdFromPath(path);
    if (id) {
      idByPath.set(path, id);
      ids.push(id);
    }
  }
  const statusById = new Map<string, string>();
  if (ids.length > 0) {
    const { data } = await db.from("property_documents").select("id, status").in("id", ids);
    for (const row of data ?? []) statusById.set(row.id, row.status);
  }

  let orphansDeleted = 0;
  let reconciledDeleted = 0;
  let terminalDeleted = 0;
  for (const path of objectPaths) {
    const id = idByPath.get(path);
    const status = id ? statusById.get(id) : undefined;
    // In-flight rows still legitimately own a quarantine object — leave them.
    if (status === "AUTHORISED" || status === "UPLOADED" || status === "SCANNING") continue;

    const removed = await storage.deleteQuarantineObject(path);
    if (!removed) continue;
    if (status === undefined) orphansDeleted++;
    else if (status === "READY") reconciledDeleted++;
    else terminalDeleted++; // REJECTED / FAILED / PURGE_REQUESTED / PURGED leftover
  }

  return { examined: objectPaths.length, orphansDeleted, reconciledDeleted, terminalDeleted };
}
