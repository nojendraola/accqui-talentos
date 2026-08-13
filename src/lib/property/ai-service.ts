import "server-only";

// Room analysis: request, execute, review. THE SERVICE, not the actions.
//
// ── WHY THIS IS SEPARATE FROM property-ai-actions.ts ──────────────────────
// Everything exported from a `"use server"` file becomes a callable server
// action. A core function that takes an already-resolved actor context must
// therefore NOT live there — exporting it would let a browser call it with a
// forged context and skip authorisation entirely.
//
// So the domain lives here and the actions file is a thin wrapper that resolves
// the caller first. Same shape as `video-service.ts`, and it is also what lets
// the integration test drive the real domain path instead of reimplementing it.
//
// ── WHAT THE BROWSER SUPPLIES, AND WHAT IT CANNOT ──────────────────────────
// It sends an inspection id, a room id, and — when reviewing — an observation id
// plus the renter's own approved wording. It does NOT send: the provider, the
// model, the media list, the fingerprint, the room scope, the subject, the
// participant, the occupancy, or any timestamp. Each of those is either a claim
// about whose evidence this is or a decision about spend.
//
// ── AI NEVER CREATES TRUTH ─────────────────────────────────────────────────
// `acceptAiObservation` is the only path from a machine candidate to a finding,
// and the finding it writes is authored by the renter's occupancy with their
// approved text. The model's words stay frozen on the observation so that "the
// model said X, the renter documented Y" is answerable forever.

import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import {
  resolveInspectionActorContext,
  authorizeRoomForEvidence,
  type AuthorizationDenial,
} from "@/lib/property/media-authorization";
import { isUuid } from "@/lib/property/media";
import {
  isPropertyAiEnabled,
  isPropertyAiImageEnabled,
  isPropertyAiVideoEnabled,
  resolvePropertyAiProvider,
  MAX_AI_RUN_ATTEMPTS,
} from "@/lib/property/ai";
import { isAiBetaMember } from "@/lib/property/ai-beta";
import { isAiEligibleRoomStatus } from "@/lib/property/move-in-supervisor";
import { buildRoomAnalysisContext, CONTEXT_CONTRACT_VERSION } from "@/lib/property/ai/context";
import { evidenceStorage } from "@/lib/property/evidence-storage";
import { computeInputFingerprint } from "@/lib/property/ai/fingerprint";
import { validateProviderOutput } from "@/lib/property/ai/safety";
import { mapToFindingCategory, PROPERTY_CONDITION_TAXONOMY_VERSION, type AiCategory } from "@/lib/property/ai/taxonomy";
import { PROPERTY_AI_ANALYSIS_CONTRACT_VERSION } from "@/lib/property/ai/contracts";
import { classifyAiError, type AiErrorCode } from "@/lib/property/ai/types";
import type { Database } from "@/lib/supabase/types";
import { MEDIA_PROCESSING_CONTRACT_VERSION } from "@/lib/property/media-processing/config";
import { normaliseFindingText, isValidIdempotencyKey } from "@/lib/property/findings";

// ── Public shapes ──────────────────────────────────────────────────────────

/** The safe projection. No fingerprint, no provider id, no object paths. */
export interface AiObservationView {
  id: string;
  category: AiCategory;
  /** The model's wording, unedited. */
  descriptionAi: string;
  locationDescription: string | null;
  confidenceBand: string;
  evidenceQuality: string;
  reviewStatus: string;
  /** ORIGINAL media ids, for the "show me where" surface. */
  sourceMediaIds: string[];
}

export type AiRejection =
  | AuthorizationDenial
  | "AI_DISABLED"
  | "RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "FAILED_NONRETRYABLE"
  | "ROOM_NOT_READY"
  | "NO_ELIGIBLE_MEDIA"
  | "NOT_FOUND"
  | "ALREADY_REVIEWED"
  | "UNMAPPABLE_CATEGORY"
  | "DESCRIPTION_REQUIRED"
  | "DESCRIPTION_TOO_LONG"
  | "LOCATION_TOO_LONG"
  | "CATEGORY_INVALID"
  | "IDEMPOTENCY_KEY_INVALID"
  | "FAILED";

/**
 * The provider-neutral reason a renter's request did not go ahead.
 *
 * ── WHY A SECOND VOCABULARY ────────────────────────────────────────────────
 * `AiRejection` is a long list that mixes authorisation, validation and
 * availability, and it grew a real conflation: a rate-limited renter and a
 * genuinely dead provider both came back as PROVIDER_UNAVAILABLE, so throttling
 * and an outage were indistinguishable to the UI and to telemetry. This is the
 * small, stable set the interface actually needs to behave differently on.
 *
 * Deliberately says nothing about Google, Vertex, Gemini, quotas or HTTP
 * statuses. A renter is told what to do next, not which vendor was involved.
 */
export type AiSafeReason =
  | "RATE_LIMITED"
  | "AI_UNAVAILABLE"
  | "RETRYABLE_FAILURE"
  | "NONRETRYABLE_FAILURE"
  | "UNKNOWN_OUTCOME";

const SAFE_REASONS: Record<string, AiSafeReason> = {
  RATE_LIMITED: "RATE_LIMITED",
  AI_DISABLED: "AI_UNAVAILABLE",
  PROVIDER_UNAVAILABLE: "AI_UNAVAILABLE",
  // Wait-and-see: the evidence or the moment is wrong, not the request.
  ROOM_NOT_READY: "RETRYABLE_FAILURE",
  NO_ELIGIBLE_MEDIA: "RETRYABLE_FAILURE",
  FAILED: "RETRYABLE_FAILURE",
  FAILED_NONRETRYABLE: "NONRETRYABLE_FAILURE",
  // Repeating these verbatim gets the same answer, so the copy must not invite
  // a retry.
  NOT_FOUND: "NONRETRYABLE_FAILURE",
  ALREADY_REVIEWED: "NONRETRYABLE_FAILURE",
  UNMAPPABLE_CATEGORY: "NONRETRYABLE_FAILURE",
  NOT_ELIGIBLE: "NONRETRYABLE_FAILURE",
  ROOM_NOT_PERMITTED: "NONRETRYABLE_FAILURE",
  BAD_REQUEST: "NONRETRYABLE_FAILURE",
  DESCRIPTION_REQUIRED: "NONRETRYABLE_FAILURE",
  DESCRIPTION_TOO_LONG: "NONRETRYABLE_FAILURE",
  LOCATION_TOO_LONG: "NONRETRYABLE_FAILURE",
  CATEGORY_INVALID: "NONRETRYABLE_FAILURE",
  IDEMPOTENCY_KEY_INVALID: "NONRETRYABLE_FAILURE",
};

/**
 * UNKNOWN_OUTCOME is not reachable from a rejection — it describes a RUN whose
 * provider outcome could not be established, which is the one case where the
 * honest answer is "we don't know whether that happened". It is exported for
 * the run-state surface rather than the request surface.
 */
export function toSafeReason(code: string): AiSafeReason {
  return SAFE_REASONS[code] ?? "NONRETRYABLE_FAILURE";
}

const MESSAGES: Record<string, string> = {
  AI_DISABLED: "Room review isn't available right now.",
  // Distinct from AI_DISABLED on purpose: this one WILL work shortly, and the
  // copy has to say so or a renter reads a temporary limit as a dead feature.
  RATE_LIMITED: "That's a lot of reviews at once. Give it a moment and try again.",
  PROVIDER_UNAVAILABLE: "Room review isn't available right now.",
  ROOM_NOT_READY: "Finish capturing this room first, then ask for a review.",
  NO_ELIGIBLE_MEDIA: "There's nothing to review in this room yet.",
  NOT_FOUND: "We couldn't find that.",
  ALREADY_REVIEWED: "You've already dealt with this one.",
  UNMAPPABLE_CATEGORY: "We couldn't turn that into a finding.",
  NOT_ELIGIBLE: "You can't review this room right now.",
  ROOM_NOT_PERMITTED: "You can't review this room.",
  // Says what happened and does NOT invite another tap. The identical
  // request fails identically, so "try again" would be a lie told with a
  // button — the exact silent no-op this replaced.
  FAILED_NONRETRYABLE:
    "That review couldn't be completed, and asking again with the same photos "
    + "would give the same result. Add more evidence and we'll take another look.",
  FAILED: "Something went wrong. Please try again.",
};

const deny = (code: AiRejection) => ({
  ok: false as const,
  code,
  reason: toSafeReason(code),
  message: MESSAGES[code] ?? MESSAGES.FAILED,
});

/**
 * The same refusal shape, for the thin action wrapper.
 *
 * Exported so the rate limiter in `property-ai-actions.ts` — which fires before
 * the core is reached — cannot drift into hand-rolling its own copy/reason pair.
 * That is exactly how the rate limit came to report itself as a dead provider.
 */
export const aiDeny = deny;

// Room eligibility is `isAiEligibleRoomStatus` in move-in-supervisor.ts — the
// same predicate the panel and the supervisor ask. This file used to keep its
// own copy and the two disagreed, so the UI offered a button the server
// refused.

// ── 1. REQUEST ─────────────────────────────────────────────────────────────

export type RequestAnalysisResult =
  | { ok: true; runId: string; reused: boolean }
  | { ok: false; code: AiRejection; reason: AiSafeReason; message: string };

/**
 * Ask for a room review. Never calls a model synchronously.
 *
 * Creates (or resolves to) one logical run and returns. Execution is a separate
 * step, so a slow provider can never hold a renter's request open, and a retry
 * is a property of the run row rather than of the browser.
 */
export async function requestRoomAnalysisCore(
  userId: string,
  inspectionId: string,
  inspectionRoomId: string,
): Promise<RequestAnalysisResult> {
  if (!isUuid(inspectionId) || !isUuid(inspectionRoomId)) return deny("BAD_REQUEST");

  if (!isPropertyAiEnabled()) return deny("AI_DISABLED");

  // ── THE COHORT IS A BOUNDARY HERE, NOT IN THE COMPONENT ───────────────────
  // Hiding the panel is a courtesy; this is the check. Before it existed, the
  // global flag was the only server-side gate, so switching AI on for a beta of
  // one switched it on for every signed-in renter with a valid occupancy — the
  // button was hidden and the action was not. Checked BEFORE any authority or
  // media work, because a non-member should not be able to time this call for
  // information about someone else's room either.
  //
  // Refused as AI_DISABLED, not as a distinct "you're not in the beta". A
  // renter who was never offered the feature learns nothing from being told it
  // exists and they are outside it, and the copy is already the honest one:
  // room review isn't available right now.
  if (!(await isAiBetaMember(userId))) return deny("AI_DISABLED");

  const provider = resolvePropertyAiProvider();
  if (!provider) return deny("PROVIDER_UNAVAILABLE");

  const resolved = await resolveInspectionActorContext(inspectionId, userId);
  if ("deny" in resolved) return deny(resolved.deny);
  const ctx = resolved.ctx;

  // Reuses the evidence authority path exactly: property ACTIVE + ENGLAND,
  // inspection IN_PROGRESS, room belongs to this inspection, and private-room
  // authority resolved from the temporal assignment.
  const authorized = await authorizeRoomForEvidence(ctx, inspectionRoomId);
  if ("deny" in authorized) return deny(authorized.deny);
  const room = authorized.room;

  const db = supabaseAdmin();
  const { data: roomRow } = await db
    .from("inspection_rooms")
    .select("id, status")
    .eq("id", inspectionRoomId)
    .maybeSingle();
  if (!roomRow || !isAiEligibleRoomStatus(roomRow.status)) {
    return deny("ROOM_NOT_READY");
  }

  const built = await buildRoomAnalysisContext({
    inspectionRoomId,
    requestedByOccupancyId: ctx.occupancyId,
    roomScope: room.scope,
    subjectOccupancyId: room.subjectOccupancyId,
    imageEnabled: isPropertyAiImageEnabled(),
    videoEnabled: isPropertyAiVideoEnabled(),
  });
  if ("error" in built) return deny("NO_ELIGIBLE_MEDIA");

  // The PARTICIPANT is part of the principal, so Sarah's request for the shared
  // kitchen cannot resolve to Ola's run and hand her his candidates.
  const fingerprint = computeInputFingerprint({
    principalKey: ctx.participantId,
    analyzer: "ROOM_OBSERVATION",
    provider: provider.name,
    model: provider.model,
    modelVersion: provider.modelVersion,
    promptContractVersion: PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
    taxonomyVersion: PROPERTY_CONDITION_TAXONOMY_VERSION,
    contextContractVersion: CONTEXT_CONTRACT_VERSION,
    processingContractVersion: MEDIA_PROCESSING_CONTRACT_VERSION,
    mediaHashes: built.mediaHashes,
  });

  const ai = supabaseAdmin();
  const runId = randomUUID();
  const { data: created, error } = await ai
    .from("property_ai_runs")
    .insert({
      id: runId,
      property_id: ctx.propertyId,
      inspection_id: ctx.inspectionId,
      inspection_room_id: inspectionRoomId,
      requested_by_occupancy_id: ctx.occupancyId,
      requested_by_participant_id: ctx.participantId,
      room_scope_snapshot: room.scope,
      subject_occupancy_id: room.subjectOccupancyId,
      analyzer: "ROOM_OBSERVATION",
      provider: provider.name,
      model: provider.model,
      model_version: provider.modelVersion,
      prompt_contract_version: PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
      taxonomy_version: PROPERTY_CONDITION_TAXONOMY_VERSION,
      context_contract_version: CONTEXT_CONTRACT_VERSION,
      processing_contract_version: MEDIA_PROCESSING_CONTRACT_VERSION,
      input_fingerprint: fingerprint,
      max_attempts: MAX_AI_RUN_ATTEMPTS,
    })
    .select("id")
    .maybeSingle();

  if (!error && created) {
    await logAudit({
      action: "property_ai.run_requested",
      actorId: userId,
      entityType: "property_ai_run",
      entityId: created.id,
      metadata: {
        property_id: ctx.propertyId, inspection_id: ctx.inspectionId,
        inspection_room_id: inspectionRoomId, provider: provider.name,
        media_count: built.context.media.length,
      },
    });
    return { ok: true, runId: created.id, reused: false };
  }

  // 23505 on the logical-run index: this exact context was already analysed
  // under these exact contracts. That is the desired end state — resolve to the
  // existing run rather than buying the same answer twice.
  if (error?.code === "23505") {
    const { data: existing } = await ai
      .from("property_ai_runs")
      .select("id, status, error_class, error_code, attempt_count, max_attempts, dispatched_at")
      .eq("inspection_room_id", inspectionRoomId)
      .eq("analyzer", "ROOM_OBSERVATION")
      .eq("requested_by_participant_id", ctx.participantId)
      .eq("input_fingerprint", fingerprint)
      .maybeSingle();
    if (existing) return resolveExistingRun(ai, existing);
  }

  console.error("[property-ai] run insert failed:", error?.message);
  return deny("FAILED");
}

/**
 * What "ask again" means when a run for this exact evidence already exists.
 *
 * ── THE SEMANTICS, STATED ──────────────────────────────────────────────────
 * The logical-run unique index is TOTAL — one row per (room, analyzer,
 * participant, fingerprint), whatever its status. So a second row is not
 * available as a retry mechanism, and any retry has to be the SAME row moving.
 *
 *   SUCCEEDED        → reuse. The answer exists; buying it twice is waste.
 *   QUEUED / RUNNING → reuse. Already on its way; a double tap is not a second
 *                      request.
 *   CANCELLED        → refused, non-retryable. Cancelling was a decision.
 *   FAILED, retryable, attempts left
 *                    → RE-QUEUED IN PLACE. FAILED → QUEUED is permitted by the
 *                      0036/0037 guard, so the row goes back on the queue with
 *                      its error cleared. Real work happens.
 *   FAILED, outcome UNKNOWN
 *                    → refused. `dispatched_at` was set, so Gemini may already
 *                      have been called and billed. This is the one case where
 *                      "we don't know" is the honest answer, and re-running
 *                      would buy the same answer twice.
 *   FAILED, deterministic, or out of attempts
 *                    → refused. The identical request fails identically;
 *                      offering a retry would be a lie told with a button.
 *
 * Every refusal carries a reason. Before this existed, "Try again" resolved to
 * the failed run and returned `reused: true` — the UI reported success, nothing
 * happened, and the renter tapped again.
 */
async function resolveExistingRun(
  ai: ReturnType<typeof supabaseAdmin>,
  existing: {
    id: string; status: string; error_class: string | null; error_code: string | null;
    attempt_count: number; max_attempts: number; dispatched_at: string | null;
  },
): Promise<RequestAnalysisResult> {
  if (existing.status !== "FAILED") {
    if (existing.status === "CANCELLED") return deny("NOT_ELIGIBLE");
    return { ok: true, runId: existing.id, reused: true };
  }

  const outcomeUnknown = existing.dispatched_at !== null && existing.error_code === "UNKNOWN";
  const retryable = existing.error_class === "TRANSIENT" && !outcomeUnknown;
  const attemptsLeft = existing.attempt_count < existing.max_attempts;

  if (!retryable || !attemptsLeft) return deny("FAILED_NONRETRYABLE");

  // Guarded on FAILED so two renters tapping at once cannot both re-queue, and
  // so a run the reaper has since touched is left alone. `dispatched_at` and
  // the callback credential are cleared with it: this row is going back to the
  // start of the pipeline, and a stale token would outlive its run.
  const { data: requeued } = await ai
    .from("property_ai_runs")
    .update({
      status: "QUEUED",
      error_class: null, error_code: null,
      started_at: null, finished_at: null,
      dispatched_at: null, callback_token_hash: null, callback_expires_at: null,
    })
    .eq("id", existing.id)
    .eq("status", "FAILED")
    .select("id")
    .maybeSingle();

  // Lost the race — somebody else re-queued it a moment ago, which is the
  // outcome this caller wanted anyway.
  return requeued
    ? { ok: true, runId: existing.id, reused: true }
    : { ok: true, runId: existing.id, reused: true };
}

// ── 2. EXECUTE ─────────────────────────────────────────────────────────────

export type RunExecutionResult =
  | { ok: true; runId: string; observations: number }
  | { ok: false; runId: string; code: AiErrorCode };

/**
 * Execute one run.
 *
 * Server-side only, and it rebuilds the context from the RUN's own identity —
 * never from anything a caller passed. A caller who could supply the media list
 * could have a model analyse evidence the run was not authorised for.
 */
export async function runPropertyAiRun(runId: string): Promise<RunExecutionResult> {
  if (!isUuid(runId)) return { ok: false, runId, code: "UNKNOWN" };
  const ai = supabaseAdmin();

  const { data: run } = await ai.from("property_ai_runs").select("*").eq("id", runId).maybeSingle();
  if (!run) return { ok: false, runId, code: "UNKNOWN" };

  const provider = resolvePropertyAiProvider();
  if (!provider || provider.name !== run.provider) {
    await failRun(runId, "CONTRACT_MISMATCH");
    return { ok: false, runId, code: "CONTRACT_MISMATCH" };
  }

  // ── ATOMIC CLAIM ──
  // A single guarded UPDATE, not a read followed by a write: the `status`
  // predicate is what makes two concurrent executors resolve to exactly one
  // winner, so a double-clicked button cannot run the same logical job twice.
  const { data: claimed } = await ai
    .from("property_ai_runs")
    .update({
      status: "RUNNING",
      started_at: new Date().toISOString(),
      attempt_count: run.attempt_count + 1,
    })
    .eq("id", runId)
    .eq("status", "QUEUED")
    .lt("attempt_count", run.max_attempts)
    .select("id")
    .maybeSingle();
  if (!claimed) return { ok: false, runId, code: "UNKNOWN" };

  const built = await buildRoomAnalysisContext({
    inspectionRoomId: run.inspection_room_id,
    requestedByOccupancyId: run.requested_by_occupancy_id,
    roomScope: run.room_scope_snapshot as "SHARED" | "PRIVATE",
    subjectOccupancyId: run.subject_occupancy_id,
    imageEnabled: isPropertyAiImageEnabled(),
    videoEnabled: isPropertyAiVideoEnabled(),
  });
  if ("error" in built) {
    await failRun(runId, "NO_ELIGIBLE_MEDIA");
    return { ok: false, runId, code: "NO_ELIGIBLE_MEDIA" };
  }

  // Bytes are resolved HERE, through the storage seam, and handed to the
  // provider — the provider never reaches into storage itself. `readObject`
  // is an internal server-side read, so no signed URL is ever minted for or
  // handed to a model provider.
  const storage = evidenceStorage();
  const result = await provider.analyzeRoom(built.context, {
    loadMedia: (item) => storage.readObject(item.objectPath),
  });
  if (!result.ok) {
    await failRun(runId, result.code);
    return { ok: false, runId, code: result.code };
  }

  const validated = validateProviderOutput(
    result.response,
    built.context.media.map((m) => m.ref),
  );
  if (!validated.ok) {
    await failRun(runId, validated.rejection.code);
    return { ok: false, runId, code: validated.rejection.code };
  }

  // ── PERSIST ──
  // Every candidate or none. A partially persisted result would present a
  // renter with candidates from a response that broke the contract.
  const rows = validated.observations.map((c) => ({
    id: randomUUID(),
    ai_run_id: runId,
    // Denormalized so the RLS policy can read it off the row — see 0036.
    requested_by_occupancy_id: run.requested_by_occupancy_id,
    inspection_room_id: run.inspection_room_id,
    room_scope_snapshot: run.room_scope_snapshot,
    subject_occupancy_id: run.subject_occupancy_id,
    category: c.category,
    description_ai: c.description,
    location_description: c.location_description,
    confidence_band: c.confidence_band,
    evidence_quality: c.evidence_quality,
  }));

  if (rows.length > 0) {
    const { error: obsError } = await ai.from("property_ai_observations").insert(rows);
    if (obsError) {
      await failRun(runId, "UNKNOWN");
      return { ok: false, runId, code: "UNKNOWN" };
    }

    const links = validated.observations.flatMap((c, i) =>
      c.source_media_refs.map((ref) => ({
        observation_id: rows[i].id,
        media_id: built.refToOriginalMediaId.get(ref)!,
      })),
    );
    const { error: linkError } = await ai.from("property_ai_observation_media").insert(links);
    if (linkError) {
      // Candidates without provenance are worse than none: the renter would be
      // shown something with no way to see where it came from.
      await ai.from("property_ai_observations").delete().eq("ai_run_id", runId);
      await failRun(runId, "OUTPUT_INVALID");
      return { ok: false, runId, code: "OUTPUT_INVALID" };
    }
  }

  await ai
    .from("property_ai_runs")
    .update({
      status: "SUCCEEDED",
      finished_at: new Date().toISOString(),
      provider_request_id: result.providerRequestId,
    })
    .eq("id", runId)
    .eq("status", "RUNNING");

  await logAudit({
    action: "property_ai.run_completed",
    entityType: "property_ai_run",
    entityId: runId,
    metadata: { provider: run.provider, observations: rows.length },
  });

  return { ok: true, runId, observations: rows.length };
}

async function failRun(runId: string, code: AiErrorCode): Promise<void> {
  await supabaseAdmin()
    .from("property_ai_runs")
    .update({
      status: "FAILED",
      error_class: classifyAiError(code),
      error_code: code,
      finished_at: new Date().toISOString(),
    })
    .eq("id", runId)
    .in("status", ["QUEUED", "RUNNING"]);
}

// ── 3. LIST ────────────────────────────────────────────────────────────────

/**
 * The candidates this caller may see for one room.
 *
 * Service role, so ownership is asserted HERE rather than left to the policy we
 * stepped around. Returns nothing operational: no fingerprint, no provider
 * request id, no model, no object path, no signed URL.
 */
export async function listRoomAiObservationsCore(
  userId: string,
  inspectionId: string,
  inspectionRoomId: string,
): Promise<{ ok: true; observations: AiObservationView[] } | { ok: false; code: AiRejection }> {
  if (!isUuid(inspectionId) || !isUuid(inspectionRoomId)) return { ok: false, code: "BAD_REQUEST" };

  const resolved = await resolveInspectionActorContext(inspectionId, userId);
  if ("deny" in resolved) return { ok: false, code: resolved.deny };
  const ctx = resolved.ctx;

  const ai = supabaseAdmin();
  const { data: runs } = await ai
    .from("property_ai_runs")
    .select("id")
    .eq("inspection_room_id", inspectionRoomId)
    .eq("requested_by_occupancy_id", ctx.occupancyId);

  const runIds = (runs ?? []).map((r) => r.id);
  if (runIds.length === 0) return { ok: true, observations: [] };

  const { data: rows } = await ai
    .from("property_ai_observations")
    .select("*")
    .in("ai_run_id", runIds)
    .order("created_at", { ascending: true });

  const observations = rows ?? [];
  if (observations.length === 0) return { ok: true, observations: [] };

  const { data: links } = await ai
    .from("property_ai_observation_media")
    .select("observation_id, media_id")
    .in("observation_id", observations.map((o) => o.id));

  const byObservation = new Map<string, string[]>();
  for (const l of links ?? []) {
    byObservation.set(l.observation_id, [...(byObservation.get(l.observation_id) ?? []), l.media_id]);
  }

  return { ok: true, observations: observations.map((o) => toObservationView(o, byObservation.get(o.id) ?? [])) };
}

type AiObservationRow = Database["public"]["Tables"]["property_ai_observations"]["Row"];

function toObservationView(row: AiObservationRow, sourceMediaIds: string[]): AiObservationView {
  return {
    id: row.id,
    category: row.category as AiCategory,
    descriptionAi: row.description_ai,
    locationDescription: row.location_description,
    confidenceBand: row.confidence_band,
    evidenceQuality: row.evidence_quality,
    reviewStatus: row.review_status,
    sourceMediaIds,
  };
}

// ── 4. ACCEPT ──────────────────────────────────────────────────────────────

export type AcceptResult =
  | { ok: true; findingId: string; deduplicated: boolean }
  | { ok: false; code: AiRejection; reason: AiSafeReason; message: string };

/**
 * Accept a candidate — the only path from a machine observation to a finding.
 *
 * The finding is authored by the RENTER's occupancy, carries their approved
 * text, and cites the ORIGINAL media the observation named. The observation's
 * own wording is left untouched.
 */
export async function acceptAiObservationCore(
  userId: string,
  input: {
    observationId: string;
    approvedDescription: string;
    approvedCategory?: string;
    idempotencyKey: string;
  },
): Promise<AcceptResult> {
  if (!isUuid(input.observationId)) return deny("BAD_REQUEST");
  if (!isValidIdempotencyKey(input.idempotencyKey)) return deny("IDEMPOTENCY_KEY_INVALID");

  const ai = supabaseAdmin();
  const { data: observation } = await ai
    .from("property_ai_observations").select("*").eq("id", input.observationId).maybeSingle();
  if (!observation) return deny("NOT_FOUND");

  const { data: run } = await ai
    .from("property_ai_runs").select("*").eq("id", observation.ai_run_id).maybeSingle();
  if (!run) return deny("NOT_FOUND");

  const resolved = await resolveInspectionActorContext(run.inspection_id, userId);
  if ("deny" in resolved) return deny("NOT_FOUND");
  const ctx = resolved.ctx;

  // Only the requester. Reported as NOT_FOUND: telling a stranger a candidate
  // exists but is not theirs is itself a disclosure.
  if (run.requested_by_occupancy_id !== ctx.occupancyId) return deny("NOT_FOUND");
  if (observation.review_status !== "PENDING_REVIEW") return deny("ALREADY_REVIEWED");

  // The renter may re-categorise. If they do not, the AI category maps through
  // the explicit table — never by string coincidence.
  const findingCategory = input.approvedCategory
    ? input.approvedCategory
    : mapToFindingCategory(observation.category);
  if (!findingCategory) return deny("UNMAPPABLE_CATEGORY");

  const text = normaliseFindingText({
    category: findingCategory,
    description: input.approvedDescription,
    locationDescription: observation.location_description,
  });
  if (!text.ok) return deny(text.code);

  const db = supabaseAdmin();
  const findingId = randomUUID();
  const { data: finding, error: findingError } = await db
    .from("property_findings")
    .insert({
      id: findingId,
      property_id: run.property_id,
      inspection_id: run.inspection_id,
      inspection_room_id: run.inspection_room_id,
      documented_by_occupancy_id: ctx.occupancyId,
      documented_by_participant_id: ctx.participantId,
      room_scope_snapshot: run.room_scope_snapshot,
      subject_occupancy_id: run.subject_occupancy_id,
      category: findingCategory,
      description: text.value.description,
      location_description: text.value.locationDescription,
      // AI assisted the renter. It did not document anything.
      source: "AI_ASSISTED",
      source_ai_observation_id: observation.id,
      status: "DOCUMENTED",
      idempotency_key: input.idempotencyKey,
    })
    .select("id")
    .maybeSingle();

  if (findingError || !finding) {
    // 23505 on the one-finding-per-observation index means a concurrent accept
    // already won. Resolve to that finding — the renter's intent is satisfied
    // and a second one must never exist.
    if (findingError?.code === "23505") {
      const { data: existing } = await db
        .from("property_findings").select("id")
        .eq("source_ai_observation_id", observation.id).maybeSingle();
      if (existing) return { ok: true, findingId: existing.id, deduplicated: true };
    }
    console.error("[property-ai] finding insert failed:", findingError?.message);
    return deny("FAILED");
  }

  // Evidence: the ORIGINALS the observation cited, and only those. The caller
  // supplies no media ids at all, so an accept cannot smuggle in another room's.
  const { data: links } = await ai
    .from("property_ai_observation_media").select("media_id").eq("observation_id", observation.id);
  const mediaIds = (links ?? []).map((l) => l.media_id);
  if (mediaIds.length > 0) {
    const { error: linkError } = await db
      .from("property_finding_media")
      .insert(mediaIds.map((media_id) => ({ finding_id: finding.id, media_id })));
    if (linkError) {
      await db.from("property_findings").delete().eq("id", finding.id);
      console.error("[property-ai] finding evidence link failed:", linkError.message);
      return deny("FAILED");
    }
  }

  await ai
    .from("property_ai_observations")
    .update({
      review_status: "ACCEPTED",
      reviewed_by_occupancy_id: ctx.occupancyId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", observation.id)
    .eq("review_status", "PENDING_REVIEW");

  await logAudit({
    action: "property_ai.observation_accepted",
    actorId: userId,
    entityType: "property_ai_observation",
    entityId: observation.id,
    metadata: {
      finding_id: finding.id, ai_category: observation.category,
      finding_category: findingCategory, media_count: mediaIds.length,
      description_edited: text.value.description !== observation.description_ai,
    },
  });

  return { ok: true, findingId: finding.id, deduplicated: false };
}

// ── 5. REJECT ──────────────────────────────────────────────────────────────

export async function rejectAiObservationCore(
  userId: string,
  observationId: string,
): Promise<{ ok: true; alreadyReviewed: boolean } | { ok: false; code: AiRejection; reason: AiSafeReason; message: string }> {
  if (!isUuid(observationId)) return deny("BAD_REQUEST");

  const ai = supabaseAdmin();
  const { data: observation } = await ai
    .from("property_ai_observations").select("*").eq("id", observationId).maybeSingle();
  if (!observation) return deny("NOT_FOUND");

  const { data: run } = await ai
    .from("property_ai_runs").select("*").eq("id", observation.ai_run_id).maybeSingle();
  if (!run) return deny("NOT_FOUND");

  const resolved = await resolveInspectionActorContext(run.inspection_id, userId);
  if ("deny" in resolved) return deny("NOT_FOUND");
  const ctx = resolved.ctx;
  if (run.requested_by_occupancy_id !== ctx.occupancyId) return deny("NOT_FOUND");

  // Rejecting something already rejected is not an error — the caller's intent
  // is satisfied, and a failure would read as a bug to the renter.
  if (observation.review_status === "REJECTED") return { ok: true, alreadyReviewed: true };
  if (observation.review_status !== "PENDING_REVIEW") return deny("ALREADY_REVIEWED");

  const { error } = await ai
    .from("property_ai_observations")
    .update({
      review_status: "REJECTED",
      reviewed_by_occupancy_id: ctx.occupancyId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", observationId)
    .eq("review_status", "PENDING_REVIEW");
  if (error) return deny("FAILED");

  // The rejection is recorded and nothing is re-run. Re-analysing on rejection
  // would spend money to ask the same model the same question again.
  await logAudit({
    action: "property_ai.observation_rejected",
    actorId: userId,
    entityType: "property_ai_observation",
    entityId: observationId,
    metadata: { ai_category: observation.category, run_id: run.id },
  });

  return { ok: true, alreadyReviewed: false };
}
