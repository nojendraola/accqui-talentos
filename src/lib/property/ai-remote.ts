import "server-only";

// Remote AI execution: claim → freeze → dispatch → callback.
//
// ── WHY THIS IS SEPARATE FROM ai-service.ts ────────────────────────────────
// `runPropertyAiRun` claims a run and executes the provider IN THE SAME
// PROCESS. That is right for the mock and for local development, and wrong for
// Cloud Run, where the model call happens in another process minutes later. One
// function that sometimes executes locally and sometimes dispatches remotely
// would have two different failure models hiding behind one name — so the two
// paths are two modules, and `provider.name` decides which one a caller uses.
//
// ── THE ONE IDEA THAT SHAPES EVERYTHING HERE ───────────────────────────────
// Between dispatch and callback, the room can change. A renter can photograph
// something new while the model is thinking. `buildRoomAnalysisContext` orders
// by `server_received_at DESC`, so re-deriving the context at callback time
// would silently re-point `m1` at a photo the model never saw, and the
// observation would cite the wrong evidence. So the mapping is FROZEN into
// `property_ai_run_media` at dispatch and the callback resolves refs against
// that row set and nothing else.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { buildRoomAnalysisContext } from "@/lib/property/ai/context";
import { validateProviderOutput } from "@/lib/property/ai/safety";
import { computeResultFingerprint } from "@/lib/property/ai/fingerprint";
import { evidenceStorage } from "@/lib/property/evidence-storage";
import { classifyAiError, type AiErrorCode } from "@/lib/property/ai/types";
import {
  AI_WORKER_CONTRACT_VERSION,
  WorkerCallbackV1,
  type WorkerCallback,
  type WorkerRequest,
} from "@/lib/property/ai/worker-contract";
import {
  GEMINI_MODEL,
  GEMINI_MODEL_VERSION,
} from "@/lib/property/ai/providers/gemini-contract";
import { PROPERTY_AI_ANALYSIS_CONTRACT_VERSION } from "@/lib/property/ai/contracts";
import { isPropertyAiEnabled } from "@/lib/property/ai";

/**
 * Callback token lifetime. DERIVED, not picked.
 *
 * The worker's Cloud Run request timeout is 420s. Add cold start (~10s), the
 * dispatch round trip, and the worker's own bounded callback retries (~62s):
 * roughly 500s of legitimate worst case. 900s gives ~1.8x margin and still
 * expires inside a quarter of an hour — a token that lived for hours would
 * outlive the job it belongs to by two orders of magnitude.
 */
export const AI_CALLBACK_TTL_SECONDS = 900;

/** Signed reads must outlive dispatch + download, and nothing more. */
const MEDIA_URL_TTL_SECONDS = 600;

export const sha256Hex = (v: string) => createHash("sha256").update(v).digest("hex");

/**
 * The worker's callback destination, or null when it is not usable.
 *
 * TRIMMED, and empty-after-trim counts as absent, because `.env.example` ships
 * this key with an EMPTY value: the measured failure is a deployment that
 * copied the file and never filled it in, not one that deleted the line. A
 * whitespace-only paste out of a hosting dashboard is indistinguishable from
 * unset to the person who made it and must fail the same way.
 *
 * Deliberately NOT a URL parse or an `ALLOWED_CALLBACK_HOSTS` check. This
 * answers "is one configured at all", and widening it to "is it well-formed"
 * would start refusing dispatch in deployments that work today — a different
 * failure from the one this guards.
 */
export function resolveAiCallbackUrl(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const v = env.PROPERTY_AI_CALLBACK_URL?.trim();
  return v ? v : null;
}

export type RemoteDispatchResult =
  | { ok: true; runId: string; mediaCount: number }
  | { ok: false; runId: string; code: AiErrorCode };

/**
 * Claim a run for REMOTE execution and freeze everything it depends on.
 *
 * ── THE CLAIM IS THE MUTUAL EXCLUSION POINT ────────────────────────────────
 * A single guarded UPDATE with `status = 'QUEUED'` in the predicate. Two
 * dispatchers racing resolve to exactly one winner at the database, not by
 * politeness. The loser gets no row back and stops.
 *
 * The run-media freeze happens AFTER the claim on purpose: only the winner ever
 * reaches it, so the insert cannot collide, and a run that fails to freeze is
 * failed deterministically rather than left dispatchable with no inputs.
 */
export async function claimAiRunForDispatch(
  runId: string,
): Promise<
  | { ok: true; request: WorkerRequest; run: { id: string } }
  | { ok: false; code: AiErrorCode }
> {
  const db = supabaseAdmin();

  // ── THE KILL SWITCH HAS TO BITE HERE, NOT ONLY AT REQUEST TIME ────────────
  // MEASURED GAP: `isPropertyAiEnabled()` was consulted in exactly three places
  // — the beta visibility check, run CREATION, and the room read — none of them
  // on this path. So flipping the flag off stopped new runs being requested but
  // did nothing about runs already QUEUED: the pull selected them, this claim
  // dispatched them, Gemini was called and billed, and the callback committed
  // observations, all with the feature nominally off. A switch that only stops
  // the door and not the conveyor is not a switch.
  //
  // Refusing at the CLAIM leaves the run QUEUED and untouched — no attempt
  // burned, no `dispatched_at`, nothing to reap — so turning the flag back on
  // resumes the queue rather than resurrecting a half-dead run.
  //
  // `PROVIDER_UNAVAILABLE` rather than a new code: 0036 constrains
  // `property_ai_runs.error_code` to a fixed CHECK list, and inventing
  // AI_DISABLED would force a migration for a value this path never persists —
  // `pullDispatchableRuns` skips a lost claim quietly. It also classifies as
  // TRANSIENT, which is the truth: the switch is off, not the run broken.
  if (!isPropertyAiEnabled()) return { ok: false, code: "PROVIDER_UNAVAILABLE" };

  // ── THE DISPATCH CREDENTIAL IS VALIDATED BEFORE THE CLAIM, NOT AFTER ──────
  // MEASURED GAP: this was read at the bottom of the function, where the
  // envelope is assembled, through a THROWING `requiredEnv` — long after the
  // guarded UPDATE below had written RUNNING + `dispatched_at`. `.env.example`
  // ships the key EMPTY, so an unconfigured deployment did not refuse the run,
  // it DESTROYED it: the throw left the row RUNNING with `dispatched_at` set,
  // which is exactly the shape the reaper reads as "sent, outcome unknown" and
  // fails UNKNOWN/DETERMINISTIC precisely so that nothing ever retries it.
  //
  // What that costs is not an attempt, it is the EVIDENCE SLOT.
  // `property_ai_run_logical_uq` (0036:159-161) is unique over
  // (inspection_room_id, analyzer, requested_by_participant_id,
  // input_fingerprint) with NO partial predicate, so a dead run keeps that key
  // forever. A renter asking again about the SAME footage derives the SAME
  // fingerprint and collides with the corpse — their room becomes permanently
  // un-analysable over that evidence because a variable was blank.
  //
  // Claiming first and repairing the row afterwards is not available:
  // `ai_run_dispatch_coherent` (0037:159-164) binds `dispatched_at`,
  // `callback_token_hash` and `callback_expires_at` as ONE statement, so there
  // is no legal intermediate state where a run is claimed but not yet
  // credentialled. Before the claim is the only place this can be refused.
  //
  // BELOW the kill switch on purpose: AI being deliberately off is not a
  // misconfiguration, and warning about a callback URL on every tick of an
  // intentionally disabled feature would train everyone to ignore the warning.
  //
  // Refusing here leaves the run QUEUED and untouched — no attempt burned, no
  // `dispatched_at`, nothing to reap — so it dispatches normally the moment the
  // variable is set. `PROVIDER_UNAVAILABLE` classifies TRANSIENT, which is the
  // truth: the deployment is incomplete, the run is fine.
  const callbackUrl = resolveAiCallbackUrl();
  if (!callbackUrl) {
    // LOUD ON PURPOSE. `pullDispatchableRuns` skips a non-ok claim SILENTLY
    // (ai-dispatch-pull.ts:87-89), because losing a race is ordinary — so
    // without this line a misconfigured deployment presents as a queue that is
    // simply always empty: every tick returning zero envelopes, runs sitting
    // QUEUED forever, and nothing anywhere saying why. The variable NAME and
    // the consequence only, never its value — same rule the completion audit
    // payload already follows.
    console.warn(
      `[property-ai] PROPERTY_AI_CALLBACK_URL is not configured — refusing to dispatch run ${runId}; it stays QUEUED.`,
    );
    return { ok: false, code: "PROVIDER_UNAVAILABLE" };
  }

  const { data: run } = await db
    .from("property_ai_runs").select("*").eq("id", runId).maybeSingle();
  if (!run) return { ok: false, code: "UNKNOWN" };
  if (run.provider !== "gemini") return { ok: false, code: "CONTRACT_MISMATCH" };

  // ── §10: validate inputs BEFORE the run becomes remotely RUNNING ──
  // A remotely-running job the worker cannot consume is worse than one that was
  // never dispatched: it burns an attempt and has to be reaped.
  const built = await buildRoomAnalysisContext({
    inspectionRoomId: run.inspection_room_id,
    requestedByOccupancyId: run.requested_by_occupancy_id,
    roomScope: run.room_scope_snapshot as "SHARED" | "PRIVATE",
    subjectOccupancyId: run.subject_occupancy_id,
    imageEnabled: true,
    videoEnabled: true,
  });
  if ("error" in built) return { ok: false, code: "NO_ELIGIBLE_MEDIA" };

  // Every selected derivative must exist with a known size before we commit to
  // a dispatch — the worker verifies bytes against these and would otherwise
  // fail after we had already spent an attempt.
  const storage = evidenceStorage();
  const stats: Array<{ ref: string; kind: string; path: string; sha: string; size: number; mediaId: string }> = [];
  for (const m of built.context.media) {
    const stat = await storage.statObject(m.objectPath);
    if (!stat || !stat.sizeBytes) return { ok: false, code: "NO_ELIGIBLE_MEDIA" };
    const bytes = await storage.readObject(m.objectPath);
    if (!bytes) return { ok: false, code: "NO_ELIGIBLE_MEDIA" };
    stats.push({
      ref: m.ref, kind: m.kind, path: m.objectPath,
      // Hashed from the BYTES, never a string round-trip — this value is what
      // the worker checks its download against.
      sha: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.byteLength, mediaId: m.originalMediaId,
    });
  }

  // ── the atomic claim ──
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const { data: claimed } = await db
    .from("property_ai_runs")
    .update({
      status: "RUNNING",
      started_at: now.toISOString(),
      dispatched_at: now.toISOString(),
      callback_token_hash: sha256Hex(token),
      callback_expires_at: new Date(now.getTime() + AI_CALLBACK_TTL_SECONDS * 1000).toISOString(),
      attempt_count: run.attempt_count + 1,
    })
    .eq("id", runId)
    .eq("status", "QUEUED")
    .lt("attempt_count", run.max_attempts)
    .select("id")
    .maybeSingle();
  if (!claimed) return { ok: false, code: "UNKNOWN" };

  // ── freeze the mapping ──
  const { error: freezeError } = await db.from("property_ai_run_media").insert(
    stats.map((s) => ({
      ai_run_id: runId,
      media_ref: s.ref,
      media_id: s.mediaId,
      derivative_kind: s.kind,
      expected_sha256: s.sha,
      expected_size_bytes: s.size,
    })),
  );
  if (freezeError) {
    await failRun(runId, "UNKNOWN");
    return { ok: false, code: "UNKNOWN" };
  }

  // ── §11: one short-lived signed read per frozen object. Never an original. ──
  const media: WorkerRequest["media"] = [];
  for (const s of stats) {
    const url = await storage.createReadAuthorization(s.path, MEDIA_URL_TTL_SECONDS);
    if (!url) {
      await failRun(runId, "NO_ELIGIBLE_MEDIA");
      return { ok: false, code: "NO_ELIGIBLE_MEDIA" };
    }
    media.push({
      ref: s.ref,
      kind: s.kind as "PHOTO_ANALYSIS" | "VIDEO_ANALYSIS",
      downloadUrl: url,
      expectedSha256: s.sha,
      expectedSizeBytes: s.size,
    });
  }

  return {
    ok: true,
    run: { id: runId },
    request: {
      workerContractVersion: AI_WORKER_CONTRACT_VERSION,
      runId,
      provider: "gemini",
      model: GEMINI_MODEL,
      modelVersion: GEMINI_MODEL_VERSION,
      promptContractVersion: built.context.promptContractVersion,
      taxonomyVersion: built.context.taxonomyVersion,
      contextContractVersion: run.context_contract_version,
      roomType: built.context.roomType,
      instructionRules: [...built.context.instructionRules],
      media,
      // Resolved at the TOP of this function, before anything was claimed —
      // by the time the envelope is built the value is already known good.
      callbackUrl,
      callbackToken: token,
    },
  };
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

// ── CALLBACK ───────────────────────────────────────────────────────────────

export type CallbackOutcome =
  | { ok: true; runId: string; observations: number; replayed: boolean }
  | { ok: false; status: 400 | 401 | 404 | 409; reason: string };

/**
 * Commit a worker result.
 *
 * ── THE WORKER IS NOT TRUSTED ──────────────────────────────────────────────
 * It already validated. This validates again, from scratch, against the run's
 * OWN frozen inputs. "Our worker generated it" is a statement about provenance,
 * not about correctness, and the worker is exactly the component an attacker
 * would want to be.
 */
export async function completeAiRunFromCallback(
  presentedToken: string | null,
  body: unknown,
): Promise<CallbackOutcome> {
  const parsed = WorkerCallbackV1.safeParse(body);
  if (!parsed.success) return { ok: false, status: 400, reason: "invalid payload" };
  const payload: WorkerCallback = parsed.data;

  const db = supabaseAdmin();
  const { data: run } = await db
    .from("property_ai_runs").select("*").eq("id", payload.runId).maybeSingle();

  // §30: an unknown run and a wrong token are the SAME answer. Distinguishing
  // them would turn the endpoint into a run-id oracle.
  if (!run || !run.callback_token_hash || !presentedToken) {
    return { ok: false, status: 401, reason: "unauthorized" };
  }

  const presented = Buffer.from(sha256Hex(presentedToken), "hex");
  const stored = Buffer.from(run.callback_token_hash, "hex");
  if (presented.length !== stored.length || !timingSafeEqual(presented, stored)) {
    return { ok: false, status: 401, reason: "unauthorized" };
  }
  if (!run.callback_expires_at || new Date(run.callback_expires_at) < new Date()) {
    return { ok: false, status: 401, reason: "expired" };
  }

  // ── contract re-assertion ──
  if (
    payload.workerContractVersion !== AI_WORKER_CONTRACT_VERSION ||
    payload.provider !== run.provider ||
    payload.model !== run.model ||
    payload.modelVersion !== run.model_version
  ) {
    return { ok: false, status: 400, reason: "contract mismatch" };
  }

  // ── §17 replay ──
  if (run.status === "SUCCEEDED") {
    // MEASURED GAP: this compared observation COUNT. A delivery retry and a
    // completely different five-observation result were therefore
    // indistinguishable — the second returned 200 `replayed: true`, and a
    // conflicting answer was reported as agreeing with committed truth. Count
    // is not identity, so both sides are now reduced to a RESULT fingerprint.
    if (payload.outcome !== "SUCCEEDED") {
      // A failure report against a committed success is a conflict, not a
      // no-op. Committed truth wins.
      return { ok: false, status: 409, reason: "conflicts with committed result" };
    }

    const committed = await loadCommittedResult(db, run.id);

    // The incoming payload has to survive the SAME validation the committed one
    // did before it can be compared — an invalid replay is not "the same
    // result", it is a bad request. Refs resolve only through the frozen map,
    // exactly as on the first delivery.
    const { data: frozenRows } = await db
      .from("property_ai_run_media").select("media_ref, media_id").eq("ai_run_id", run.id);
    const refMap = new Map((frozenRows ?? []).map((f) => [f.media_ref, f.media_id]));
    const revalidated = validateProviderOutput(payload.response, [...refMap.keys()]);
    if (!revalidated.ok) {
      return { ok: false, status: 400, reason: revalidated.rejection.code };
    }

    const presentedFingerprint = computeResultFingerprint(
      revalidated.observations.map((c) => ({
        category: c.category,
        description: c.description,
        locationDescription: c.location_description,
        confidenceBand: c.confidence_band,
        evidenceQuality: c.evidence_quality,
        sourceMediaIds: c.source_media_refs.map((ref) => refMap.get(ref) ?? ref),
      })),
    );

    // An identical replay is a delivery retry and must be harmless. A DIFFERENT
    // result for a committed run is a conflict, and committed truth wins.
    return presentedFingerprint === committed.fingerprint
      ? { ok: true, runId: run.id, observations: committed.count, replayed: true }
      : { ok: false, status: 409, reason: "conflicts with committed result" };
  }
  if (run.status !== "RUNNING") {
    return { ok: false, status: 409, reason: `run is ${run.status}` };
  }

  // ── worker-reported failure ──
  if (payload.outcome === "FAILED") {
    const code = (payload.errorCode ?? "UNKNOWN") as AiErrorCode;
    await failRun(run.id, code);
    return { ok: true, runId: run.id, observations: 0, replayed: false };
  }

  // §19: never trust `outcome: SUCCEEDED` if finishReason contradicts it.
  if (payload.finishReason && payload.finishReason !== "STOP") {
    await failRun(run.id, "OUTPUT_INVALID");
    return { ok: false, status: 400, reason: "abnormal finish reason" };
  }

  // ── §5/§27: refs resolve ONLY against the frozen mapping ──
  const { data: frozen } = await db
    .from("property_ai_run_media")
    .select("media_ref, media_id").eq("ai_run_id", run.id);
  if (!frozen || frozen.length === 0) {
    await failRun(run.id, "UNKNOWN");
    return { ok: false, status: 409, reason: "no frozen input" };
  }
  const refToMedia = new Map(frozen.map((f) => [f.media_ref, f.media_id]));

  // ── §20: the full chain again, independently ──
  const validated = validateProviderOutput(payload.response, [...refToMedia.keys()]);
  if (!validated.ok) {
    await failRun(run.id, validated.rejection.code);
    return { ok: false, status: 400, reason: validated.rejection.code };
  }

  // ── §21: every observation or none ──
  const rows = validated.observations.map((c) => ({
    id: randomUUID(),
    ai_run_id: run.id,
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
    const { error: obsError } = await db.from("property_ai_observations").insert(rows);
    if (obsError) {
      await failRun(run.id, "UNKNOWN");
      return { ok: false, status: 400, reason: "persist failed" };
    }
    // §22: links point at the ORIGINAL media, resolved through the frozen map —
    // never at a derivative row, a path or a signed URL.
    const links = validated.observations.flatMap((c, i) =>
      c.source_media_refs.map((ref) => ({
        observation_id: rows[i].id,
        media_id: refToMedia.get(ref)!,
      })),
    );
    const { error: linkError } = await db.from("property_ai_observation_media").insert(links);
    if (linkError) {
      await db.from("property_ai_observations").delete().eq("ai_run_id", run.id);
      await failRun(run.id, "OUTPUT_INVALID");
      return { ok: false, status: 400, reason: "link failed" };
    }
  }

  // §17: the credential is consumed. `dispatched_at` stays — it is the record
  // that a model call happened, which the reaper needs forever.
  await db
    .from("property_ai_runs")
    .update({
      status: "SUCCEEDED",
      finished_at: new Date().toISOString(),
      provider_request_id: payload.providerRequestId ?? null,
    })
    .eq("id", run.id)
    .eq("status", "RUNNING");

  await logAudit({
    action: "property_ai.remote_run_completed",
    entityType: "property_ai_run",
    entityId: run.id,
    // No token, no URL, no model text.
    metadata: { provider: run.provider, observations: rows.length, worker: payload.workerVersion },
  });

  return { ok: true, runId: run.id, observations: rows.length, replayed: false };
}

// ── REAPER ─────────────────────────────────────────────────────────────────

export interface ReaperResult {
  requeued: number;
  failedUnknown: number;
}

/**
 * Recover runs the world forgot about.
 *
 * ── THE DISTINCTION THAT MATTERS ───────────────────────────────────────────
 * At-most-once model spend and at-least-once delivery genuinely conflict, and
 * `dispatched_at` is what lets us tell the two cases apart honestly:
 *
 *   RUNNING, dispatched_at NULL   — never left the building. Nothing was billed.
 *                                    Safe to put back on the queue.
 *   RUNNING, dispatched_at SET    — a worker may have called Gemini and been
 *                                    billed. We do NOT know. Re-running would
 *                                    buy the same answer twice, so it fails as
 *                                    UNKNOWN, which `classifyAiError` treats as
 *                                    DETERMINISTIC — nothing retries it.
 *
 * SUCCEEDED and CANCELLED are never touched.
 */
/**
 * Reduce a COMMITTED result to its fingerprint, read back from the rows.
 *
 * Derived rather than persisted on purpose. A stored column would need a 0038
 * migration AND an extension of `property_ai_run_guard()` — 0032 taught that a
 * provenance column added without extending that explicit list stays mutable
 * after the run is terminal, which is worse than no column. Reading the answer
 * back costs two queries on a path that only executes for a replay.
 */
async function loadCommittedResult(
  db: ReturnType<typeof supabaseAdmin>,
  runId: string,
): Promise<{ fingerprint: string; count: number }> {
  const { data: rows } = await db
    .from("property_ai_observations")
    .select("id, category, description_ai, location_description, confidence_band, evidence_quality")
    .eq("ai_run_id", runId);

  const observations = rows ?? [];
  const ids = observations.map((o) => o.id);
  const { data: links } = ids.length
    ? await db.from("property_ai_observation_media")
        .select("observation_id, media_id").in("observation_id", ids)
    : { data: [] as { observation_id: string; media_id: string }[] };

  const byObservation = new Map<string, string[]>();
  for (const l of links ?? []) {
    byObservation.set(l.observation_id, [...(byObservation.get(l.observation_id) ?? []), l.media_id]);
  }

  return {
    count: observations.length,
    fingerprint: computeResultFingerprint(
      observations.map((o) => ({
        category: o.category,
        description: o.description_ai,
        locationDescription: o.location_description,
        confidenceBand: o.confidence_band,
        evidenceQuality: o.evidence_quality,
        sourceMediaIds: byObservation.get(o.id) ?? [],
      })),
    ),
  };
}

/** One scheduled invocation's ceiling. A backlog drains over several ticks. */
export const REAPER_BATCH = 100;

export async function reapStaleAiRuns(staleAfterSeconds = AI_CALLBACK_TTL_SECONDS): Promise<ReaperResult> {
  const db = supabaseAdmin();
  const cutoff = new Date(Date.now() - staleAfterSeconds * 1000).toISOString();

  // BOUNDED. This became a scheduled route, and an unbounded reaper is a single
  // request that can walk the whole table — the same shape of mistake the pull
  // batch was. Oldest first, so a backlog drains in order rather than the
  // newest stale run starving the oldest one forever.
  const { data: stale } = await db
    .from("property_ai_runs")
    .select("id, dispatched_at, attempt_count, max_attempts")
    .eq("status", "RUNNING")
    .lt("started_at", cutoff)
    .order("started_at", { ascending: true })
    .limit(REAPER_BATCH);

  let requeued = 0;
  let failedUnknown = 0;

  for (const run of stale ?? []) {
    if (run.dispatched_at === null) {
      const { data } = await db
        .from("property_ai_runs")
        .update({ status: "QUEUED", started_at: null })
        .eq("id", run.id).eq("status", "RUNNING").select("id").maybeSingle();
      if (data) requeued++;
    } else {
      // Unknown provider outcome. No blind retry, regardless of attempts left.
      const { data } = await db
        .from("property_ai_runs")
        .update({
          status: "FAILED",
          error_class: "DETERMINISTIC",
          error_code: "UNKNOWN",
          finished_at: new Date().toISOString(),
        })
        .eq("id", run.id).eq("status", "RUNNING").select("id").maybeSingle();
      if (data) failedUnknown++;
    }
  }
  return { requeued, failedUnknown };
}

export const REMOTE_AI_CONTRACT = {
  callbackTtlSeconds: AI_CALLBACK_TTL_SECONDS,
  workerContractVersion: AI_WORKER_CONTRACT_VERSION,
  promptContractVersion: PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
} as const;
