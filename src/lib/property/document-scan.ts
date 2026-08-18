// Tenancy Documents — applying a malware scan verdict. SERVER-ONLY.
//
// The scanner delivers its verdict to the OIDC-verified callback, which calls
// this. A CLEAN verdict copies the immutable original into the clean bucket and,
// in one transaction, flips the row to READY (and supersedes any original).
// INFECTED / ERROR / anything unexpected fail CLOSED into REJECTED / FAILED — a
// document is never promoted because a scan was inconclusive. Replays are safe:
// a verdict for a document already in a matching terminal state is a no-op; a
// CONFLICTING verdict on a committed document is refused.

import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { documentStorage } from "./document-storage";
import type { DocumentScanResult } from "./documents";

type DocumentUpdate = Database["public"]["Tables"]["property_documents"]["Update"];

export type ScanVerdict = "CLEAN" | "INFECTED" | "ERROR";

export type ApplyScanOutcome =
  | { ok: true; documentId: string; status: string; replayed: boolean }
  | { ok: false; status: 404 | 409 | 500; reason: "NOT_FOUND" | "CONFLICT" | "PROMOTE_FAILED" | "APPLY_FAILED" };

export async function applyDocumentScanResult(
  documentId: string,
  verdict: ScanVerdict,
): Promise<ApplyScanOutcome> {
  const db = supabaseAdmin();
  const { data: doc, error } = await db
    .from("property_documents")
    .select("id, status, object_path")
    .eq("id", documentId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, reason: "APPLY_FAILED" };
  if (!doc) return { ok: false, status: 404, reason: "NOT_FOUND" };

  if (doc.status !== "SCANNING") {
    // Terminal replay: a matching verdict is a no-op; a conflicting one is refused.
    const matches =
      (verdict === "CLEAN" && doc.status === "READY") ||
      (verdict === "INFECTED" && doc.status === "REJECTED") ||
      (verdict === "ERROR" && doc.status === "FAILED");
    if (matches) return { ok: true, documentId: doc.id, status: doc.status, replayed: true };
    return { ok: false, status: 409, reason: "CONFLICT" };
  }

  if (verdict === "CLEAN") {
    // Copy into the clean bucket FIRST. Only a successful copy may reach READY.
    const promoted = await documentStorage().promoteToClean(doc.object_path);
    if (!promoted) return { ok: false, status: 500, reason: "PROMOTE_FAILED" };

    const { data: res, error: rErr } = await db.rpc("promote_property_document", {
      p_document_id: doc.id,
    });
    if (rErr) return { ok: false, status: 500, reason: "APPLY_FAILED" };
    const outcome = (res as { outcome?: string }).outcome;
    if (outcome === "READY") {
      // Post-promotion cleanup — best effort; the reconciliation job catches a miss.
      await documentStorage().deleteQuarantineObject(doc.object_path);
      return { ok: true, documentId: doc.id, status: "READY", replayed: false };
    }
    if (outcome === "NOT_SCANNING") {
      const { data: cur } = await db
        .from("property_documents")
        .select("status")
        .eq("id", doc.id)
        .maybeSingle();
      if (cur?.status === "READY") return { ok: true, documentId: doc.id, status: "READY", replayed: true };
      return { ok: false, status: 409, reason: "CONFLICT" };
    }
    if (outcome === "SUPERSEDE_STALE") {
      // The original was already replaced by a concurrent version. This
      // replacement is stale — fail it CLOSED (never a second current version)
      // and drop the clean copy we made, leaving the original current.
      await db.from("property_documents").update({ status: "FAILED" }).eq("id", doc.id).eq("status", "SCANNING");
      await documentStorage().deleteCleanObject(doc.object_path);
      return { ok: true, documentId: doc.id, status: "FAILED", replayed: false };
    }
    return { ok: false, status: 500, reason: "APPLY_FAILED" };
  }

  // INFECTED / ERROR — fail closed to the appropriate terminal state.
  const target = verdict === "INFECTED" ? "REJECTED" : "FAILED";
  const scanResult: DocumentScanResult = verdict === "INFECTED" ? "INFECTED" : "ERROR";
  const nowIso = new Date().toISOString();
  const patch: DocumentUpdate = { status: target, scan_result: scanResult, scanned_at: nowIso };
  if (target === "REJECTED") patch.rejected_at = nowIso;

  const { data: updated } = await db
    .from("property_documents")
    .update(patch)
    .eq("id", doc.id)
    .eq("status", "SCANNING")
    .select("id")
    .maybeSingle();
  if (!updated) {
    const { data: cur } = await db
      .from("property_documents")
      .select("status")
      .eq("id", doc.id)
      .maybeSingle();
    const matches =
      (verdict === "INFECTED" && cur?.status === "REJECTED") ||
      (verdict === "ERROR" && cur?.status === "FAILED");
    if (matches) return { ok: true, documentId: doc.id, status: cur!.status, replayed: true };
    return { ok: false, status: 409, reason: "CONFLICT" };
  }
  return { ok: true, documentId: doc.id, status: target, replayed: false };
}
