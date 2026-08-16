// Read and record the caller's OWN consents. Nobody else's.
//
// ── THE BOUNDARY IS `user_id = userId`, IN CODE ────────────────────────────
// Runs on the SERVICE ROLE, which bypasses RLS (AGENTS.md), so the
// `.eq("user_id", userId)` in every query IS the authorization check. `userId`
// is always a verified identity (`resolveActor`), never read from a body.
//
// ── IDEMPOTENCY IS STATE-BASED, ON PURPOSE ─────────────────────────────────
// `user_consents` (0038) is append-only and has no idempotency-key column, and
// adding one is a migration this slice must not apply. So a lost-response retry
// is made safe by CONTENT, not by a stored key: recording a decision whose
// (decision, document_version) already matches the latest row for that type is
// a no-op. Re-POSTing the exact account-creation batch therefore inserts
// nothing new, while a genuine change (product updates granted → withdrawn, or a
// re-consent to a NEW document version) is a real, recorded event. The
// `Idempotency-Key` header is still required at the edge, per the /v1 write
// contract; the dedup that protects the data is this.
//
// The server OWNS the document version (`currentVersionFor`) — the client never
// sends one, so nobody can record assent to a version they were never shown.
import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  type ConsentChoice,
  type ConsentDecision,
  type ConsentSource,
  type ConsentType,
  consentsToRecord,
} from "@/lib/account/consent";

/** One decision the caller is asking to record. The version is server-owned. */
export type ConsentDecisionRequest = ConsentChoice;

/** The current state of one consent, as reported to a client. */
export interface ConsentStatusEntry {
  readonly type: ConsentType;
  readonly decision: ConsentDecision;
  readonly documentVersion: string | null;
  readonly decidedAt: string;
}

export type ConsentFailure = "QUERY_FAILED";

export type ConsentStatusResult =
  | { ok: true; status: ConsentStatusEntry[] }
  | { ok: false; reason: ConsentFailure };

export type ConsentRecordResult =
  | { ok: true; status: ConsentStatusEntry[] }
  | { ok: false; reason: ConsentFailure };

/**
 * The caller's latest decision per consent type. `user_consents` is append-only,
 * so "current" is the most recent row for each type — computed here rather than
 * in SQL so the rule reads in one place and the query stays a plain ordered read.
 */
export async function getConsentStatusFor(userId: string): Promise<ConsentStatusResult> {
  const { data, error } = await supabaseAdmin()
    .from("user_consents")
    .select("consent_type, decision, document_version, decided_at")
    .eq("user_id", userId)
    .order("decided_at", { ascending: false });

  if (error) {
    console.error("[account] read consents error:", error.message);
    return { ok: false, reason: "QUERY_FAILED" };
  }

  const latest = new Map<ConsentType, ConsentStatusEntry>();
  for (const row of data ?? []) {
    const type = row.consent_type as ConsentType;
    // Rows are newest-first, so the FIRST seen per type is the current one.
    if (!latest.has(type)) {
      latest.set(type, {
        type,
        decision: row.decision as ConsentDecision,
        documentVersion: row.document_version,
        decidedAt: row.decided_at,
      });
    }
  }
  return { ok: true, status: [...latest.values()] };
}

/**
 * Record consent decisions idempotently and return the resulting state.
 *
 * For each decision, the server assigns the current document version and inserts
 * a row ONLY if that (decision, version) is not already the latest for the type
 * — so a retried batch is a no-op and a real change is recorded. All new rows go
 * in ONE insert so a partial batch cannot land.
 */
export async function recordConsents(
  userId: string,
  decisions: readonly ConsentDecisionRequest[],
  source: ConsentSource,
): Promise<ConsentRecordResult> {
  const currentResult = await getConsentStatusFor(userId);
  if (!currentResult.ok) return currentResult;

  // The idempotency rule is pure and unit-tested (`consentsToRecord`); here it
  // only decides which DB rows to write.
  const rows = consentsToRecord(currentResult.status, decisions).map((entry) => ({
    user_id: userId,
    consent_type: entry.type,
    decision: entry.decision,
    document_version: entry.documentVersion,
    source,
  }));

  if (rows.length > 0) {
    const { error } = await supabaseAdmin().from("user_consents").insert(rows);
    if (error) {
      console.error("[account] record consents error:", error.message);
      return { ok: false, reason: "QUERY_FAILED" };
    }
  }

  return getConsentStatusFor(userId);
}
