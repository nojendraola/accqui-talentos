// Read and record the caller's OWN consents. Nobody else's.
//
// ── THE BOUNDARY IS `user_id = userId`, IN CODE ────────────────────────────
// Runs on the SERVICE ROLE, which bypasses RLS (AGENTS.md), so the
// `.eq("user_id", userId)` in every query IS the authorization check. `userId`
// is always a verified identity (`resolveActor`), never read from a body.
//
// ── IDEMPOTENCY IS AN ATOMIC LEDGER (migration 0040) ───────────────────────
// A durable, user-scoped idempotency ledger (`account_idempotency_records`) plus
// the `record_consents_idempotent` SECURITY DEFINER function are the dedup
// boundary — ONE database operation under a (user, operation) advisory lock, not
// a select-then-insert. Same key + same request replays; same key + a different
// request (a changed decision or document version, caught by the SHA-256 request
// hash) is a hard conflict; two concurrent identical requests produce one batch;
// and inside that boundary the function also derives provenance, enforces
// account-creation completeness, and skips decisions that would not change state.
//
// The server OWNS the document version (`currentVersionFor`) — the client never
// records assent to a version it was not shown — and "current" is decided by the
// monotonic `event_sequence`, not by `decided_at` (which is transaction-start
// time and cannot order concurrent writes).
import "server-only";

import { createHash } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  type ConsentChoice,
  type ConsentDecision,
  type ConsentType,
  canonicalConsentRequest,
  currentVersionFor,
} from "@/lib/account/consent";

/** The account-domain operation the consent idempotency key is scoped to. */
export const CONSENT_OPERATION = "record_consents";

/** One decision the caller is asking to record. The version is server-owned. */
export type ConsentDecisionRequest = ConsentChoice;

/** Why an atomic consent write did not return a fresh/replayed result. */
export type ConsentWriteFailure =
  /** The idempotency key was already used for a DIFFERENT request (a client bug). */
  | "KEY_REUSED"
  /** Account creation without both required documents granted. */
  | "CREATION_INCOMPLETE"
  /** The key was claimed but never completed — safe to retry with the SAME key. */
  | "RETRYABLE"
  /** The query itself broke — ours, not the caller's. */
  | "QUERY_FAILED";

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
  | { ok: false; reason: ConsentWriteFailure };

/**
 * The caller's latest decision per consent type. `user_consents` is append-only,
 * so "current" is the most recent row for each type — computed here rather than
 * in SQL so the rule reads in one place and the query stays a plain ordered read.
 */
export async function getConsentStatusFor(userId: string): Promise<ConsentStatusResult> {
  const { data, error } = await supabaseAdmin()
    .from("user_consents")
    .select("consent_type, decision, document_version, decided_at, event_sequence")
    // event_sequence, NOT decided_at: decided_at is transaction-start time and
    // cannot order concurrent writes; the monotonic identity is the authority.
    .eq("user_id", userId)
    .order("event_sequence", { ascending: false });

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
 * Record consent decisions ATOMICALLY and idempotently, returning the resulting
 * state.
 *
 * ── ONE DATABASE OPERATION, NOT SELECT-THEN-INSERT ─────────────────────────
 * The whole write — claim the idempotency key, insert the consent rows, store
 * the result — happens inside `record_consents_idempotent` (migration 0040,
 * PENDING) under an advisory lock, so two concurrent identical requests produce
 * exactly ONE consent batch. The server owns the document version
 * (`currentVersionFor`) and the provenance (`source`); the caller supplies
 * neither the version nor a way to duplicate.
 *
 * `requestHash` is the canonical fingerprint: same key + same hash replays the
 * original result; same key + different hash is `KEY_REUSED` (the route maps it
 * to 409).
 */
export async function recordConsents(
  userId: string,
  decisions: readonly ConsentDecisionRequest[],
  idempotencyKey: string,
): Promise<ConsentRecordResult> {
  // The client never chooses the version — it is resolved to the CURRENT one
  // here, at the boundary. `source` is NOT passed: it is derived inside the
  // atomic function so provenance is unforgeable.
  const consents = decisions.map((choice) => ({
    type: choice.type,
    decision: choice.decision,
    document_version: currentVersionFor(choice.type),
  }));

  // The request identity is the COMPLETE (type, decision, version) set; a real
  // SHA-256 so a changed decision or version cannot replay an old response.
  const requestHash = createHash("sha256")
    .update(
      canonicalConsentRequest(
        consents.map((c) => ({
          type: c.type,
          decision: c.decision,
          documentVersion: c.document_version,
        })),
      ),
    )
    .digest("hex");

  const { data, error } = await supabaseAdmin().rpc("record_consents_idempotent", {
    p_user_id: userId,
    p_operation: CONSENT_OPERATION,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_consents: consents,
  });
  if (error) {
    console.error("[account] record consents error:", error.message);
    return { ok: false, reason: "QUERY_FAILED" };
  }

  const result = data as unknown as {
    outcome: "CREATED" | "REPLAYED" | "KEY_CONFLICT" | "RETRY" | "CREATION_INCOMPLETE";
    data?: { consents: Array<ConsentRpcRow> };
  };
  switch (result.outcome) {
    case "CREATED":
    case "REPLAYED":
      return { ok: true, status: mapStatus(result.data?.consents ?? []) };
    case "KEY_CONFLICT":
      return { ok: false, reason: "KEY_REUSED" };
    case "CREATION_INCOMPLETE":
      return { ok: false, reason: "CREATION_INCOMPLETE" };
    case "RETRY":
      return { ok: false, reason: "RETRYABLE" };
    default:
      return { ok: false, reason: "QUERY_FAILED" };
  }
}

interface ConsentRpcRow {
  type: string;
  decision: string;
  documentVersion: string | null;
  decidedAt: string;
}

/** Map the atomic function's status rows to the wire shape. */
function mapStatus(rows: Array<ConsentRpcRow>): ConsentStatusEntry[] {
  return rows.flatMap((row) => {
    // type/decision came from an enum column, so this is total in practice;
    // filtered defensively rather than force-cast.
    if (!isConsentType(row.type) || !isConsentDecision(row.decision)) return [];
    return [{
      type: row.type,
      decision: row.decision,
      documentVersion: row.documentVersion,
      decidedAt: row.decidedAt,
    }];
  });
}

function isConsentType(value: string): value is ConsentType {
  return value === "TERMS_OF_USE" || value === "PRIVACY_NOTICE" || value === "PRODUCT_UPDATES";
}
function isConsentDecision(value: string): value is ConsentDecision {
  return value === "GRANTED" || value === "WITHDRAWN";
}
