// Actor-aware capture gate service. Server-only; no cookie dependency.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────────
// The original proximity gate lives in capture-actions.ts as a Next.js server
// action, which calls `currentUserId()` from the cookie session. Bearer routes
// cannot use the cookie path — see `src/lib/auth/actor.ts` for why a cookie
// fallback is the security failure we are explicitly preventing.
//
// This module contains the same logic, parameterised by userId so both paths
// share one implementation. cookie-backed actions call currentUserId() and
// pass the result here; bearer routes call withActor() and pass the result here.
// Nothing in this file ever touches cookies.
//
// ── COORDINATES ──────────────────────────────────────────────────────────
// Device coordinates arrive via callers, are used to compute a distance, and
// are written to capture_gate_attempt_location — a deny-all table. They are
// never returned to any caller, never logged, and never placed in an audit
// payload. Property coordinates are read service-role-side and never leave here.
//
// ── ERROR CONTRACT ────────────────────────────────────────────────────────
// Read/RPC failures from Supabase map to UNAVAILABLE (503 at the route layer).
// Absent data (no rows, allowed === false) is a gate decision, not a failure.
// Operational write failures (attempt insert, session retire, session insert)
// map to INTERNAL_ERROR (500). Best-effort writes (location provenance insert,
// audit log) are fire-and-forget — their errors are logged but never surfaced.
// The anchor read is checked BEFORE the proximity decision: a failed anchor
// read does not record a NO_ANCHOR gate attempt.
import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import type { Database } from "@/lib/supabase/types";
import {
  decideProximity,
  parseReportedAccuracy,
  proximityMessage,
  recordableAccuracyMetres,
  PROXIMITY_ALGORITHM_VERSION,
  type AnchorQuality,
  type ProximityResult,
} from "@/lib/property/proximity";
import {
  decideSessionReuse,
  inspectionAllowsCapture,
  isCaptureEnabled,
  isSessionUsable,
  participantAllowsCapture,
  sessionExpiryFrom,
  sessionMinutesRemaining,
} from "@/lib/property/capture-session";
import type { InspectionStatus } from "@/lib/property/inspection";
import { resolveInspectionActor } from "@/lib/property/inspection-actor";
import type { OccupancyStatus } from "@/lib/property/occupancy";
import type {
  CaptureSessionView,
  CloseSessionResult,
  GetSessionResult,
  ProximityOutcome,
  RecordPermissionDeniedResult,
  VerifyProximityInput,
} from "@/lib/property/capture-contracts";

export type {
  CaptureSessionView,
  CloseSessionResult,
  GetSessionResult,
  ProximityOutcome,
  RecordPermissionDeniedResult,
  VerifyProximityInput,
};

type CaptureSessionRow = Database["public"]["Tables"]["capture_sessions"]["Row"];

// ── Rate limiting ──────────────────────────────────────────────────────────
// Same constants as capture-actions.ts — one decision, shared here.
const PROXIMITY_RATE_MAX = 20;
const PROXIMITY_RATE_WINDOW_SECONDS = 600;

// Fixed copy: never derived from error text, never contains ids or internals.
const UNAVAILABLE_MESSAGE = "Service temporarily unavailable. Please try again shortly.";

// ── Internal resolved context ──────────────────────────────────────────────

interface ResolvedContext {
  propertyId: string;
  inspectionId: string;
  participantId: string;
  occupancyId: string;
}

/**
 * Resolve and authorise, from the INSPECTION outward.
 *
 * Nothing the caller sends beyond `inspectionId` is treated as an assertion:
 * the property, participant and occupancy are all derived server-side.
 *
 * Read errors from Supabase map to `{ deny: UNAVAILABLE }` so the route layer
 * can return 503. Absent data (inspection not found, no matching occupancy) maps
 * to `{ deny: NOT_ELIGIBLE }` — a gate decision, not a dependency failure.
 */
async function resolveCaptureContext(
  inspectionId: string,
  userId: string,
): Promise<{ ctx: ResolvedContext } | { deny: ProximityOutcome }> {
  const notEligible: ProximityOutcome = {
    kind: "NOT_ELIGIBLE",
    message: "You can't start Move-In capture here.",
  };
  const unavailable: ProximityOutcome = {
    kind: "UNAVAILABLE",
    message: UNAVAILABLE_MESSAGE,
  };

  const db = supabaseAdmin();
  const { data: inspection, error: inspectionError } = await db
    .from("property_inspections")
    .select("*")
    .eq("id", inspectionId)
    .maybeSingle();
  if (inspectionError) {
    console.error("[capture-gate] inspection read failed");
    return { deny: unavailable };
  }
  if (!inspection) return { deny: notEligible };

  const windowStartsOn = new Date(inspection.window_starts_at).toISOString().slice(0, 10);
  const windowEndsOn = new Date(Date.parse(inspection.window_ends_at) - 1)
    .toISOString()
    .slice(0, 10);

  const [
    { data: occRows, error: occError },
    { data: partRows, error: partError },
  ] = await Promise.all([
    db
      .from("property_occupancies")
      .select("id, property_id, user_id, status, starts_on, ends_on")
      .eq("property_id", inspection.property_id)
      .eq("user_id", userId),
    db
      .from("inspection_participants")
      .select("id, inspection_id, property_id, property_occupancy_id, status")
      .eq("inspection_id", inspection.id),
  ]);

  if (occError || partError) {
    console.error("[capture-gate] occupancy/participant read failed");
    return { deny: unavailable };
  }

  const resolved = resolveInspectionActor(
    (occRows ?? []).map((o) => ({
      id: o.id,
      propertyId: o.property_id,
      userId: o.user_id,
      status: o.status as OccupancyStatus,
      startsOn: o.starts_on,
      endsOn: o.ends_on,
    })),
    (partRows ?? []).map((p) => ({
      id: p.id,
      inspectionId: p.inspection_id,
      propertyId: p.property_id,
      propertyOccupancyId: p.property_occupancy_id,
      status: p.status,
    })),
    {
      id: inspection.id,
      propertyId: inspection.property_id,
      status: inspection.status as InspectionStatus,
      windowStartsOn,
      windowEndsOn,
    },
  );
  if (!resolved.ok) return { deny: notEligible };

  if (!inspectionAllowsCapture(inspection.status as InspectionStatus)) {
    return { deny: notEligible };
  }

  const { data: property, error: propertyError } = await db
    .from("properties")
    .select("id, status, jurisdiction")
    .eq("id", inspection.property_id)
    .maybeSingle();
  if (propertyError) {
    console.error("[capture-gate] property read failed");
    return { deny: unavailable };
  }
  if (!property || property.status !== "ACTIVE" || property.jurisdiction !== "ENGLAND") {
    return { deny: notEligible };
  }

  const participant = resolved.participant;
  if (!participantAllowsCapture(participant.status)) {
    return { deny: notEligible };
  }

  return {
    ctx: {
      propertyId: inspection.property_id,
      inspectionId: inspection.id,
      participantId: participant.id,
      occupancyId: resolved.occupancy.id,
    },
  };
}

function toOutcomeKind(result: ProximityResult): ProximityOutcome["kind"] {
  switch (result) {
    case "PROXIMITY_PASSED":
      return "PASSED";
    case "PROXIMITY_FAILED_ACCURACY":
      return "FAILED_ACCURACY";
    case "PROXIMITY_FAILED_DISTANCE":
      return "FAILED_DISTANCE";
    case "PROXIMITY_NO_PROPERTY_ANCHOR":
      return "NO_ANCHOR";
    case "PROXIMITY_PERMISSION_DENIED":
      return "PERMISSION_DENIED";
    case "PROXIMITY_SESSION_EXPIRED":
      return "NOT_ELIGIBLE";
  }
}

// ── Public service functions ───────────────────────────────────────────────

/**
 * THE GATE — given an authenticated userId.
 *
 * Records the decision either way, and creates a capture session ONLY on a
 * pass. There is no branch that produces an "unchecked" session.
 *
 * Read/RPC failures return UNAVAILABLE. The anchor read is checked before the
 * proximity decision so a failed anchor read does not record a NO_ANCHOR attempt.
 */
export async function verifyProximityForUser(
  input: VerifyProximityInput,
  userId: string,
): Promise<ProximityOutcome> {
  if (!isCaptureEnabled()) {
    return { kind: "FEATURE_DISABLED", message: "Move-In capture isn't available yet." };
  }

  const resolved = await resolveCaptureContext(String(input?.inspectionId ?? ""), userId);
  if ("deny" in resolved) return resolved.deny;
  const ctx = resolved.ctx;

  const db = supabaseAdmin();
  const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
    p_bucket: `proximity:${userId}:${ctx.inspectionId}`,
    p_window_seconds: PROXIMITY_RATE_WINDOW_SECONDS,
    p_max: PROXIMITY_RATE_MAX,
  });
  // RPC error is a dependency failure (UNAVAILABLE); allowed === false is the rate decision.
  if (rlError) {
    console.error("[capture-gate] rate_limit_hit RPC failed");
    return { kind: "UNAVAILABLE", message: UNAVAILABLE_MESSAGE };
  }
  if (allowed === false) {
    return {
      kind: "RATE_LIMITED",
      message: "That's a lot of location checks. Give it a minute and try again.",
    };
  }

  // Anchor read checked BEFORE decideProximity: a read error must not record
  // a NO_ANCHOR gate attempt, because the absent data is not confirmed.
  const { data: anchor, error: anchorError } = await db
    .from("property_address_anchors")
    .select("latitude, longitude, coordinate_quality")
    .eq("property_id", ctx.propertyId)
    .maybeSingle();
  if (anchorError) {
    console.error("[capture-gate] anchor read failed");
    return { kind: "UNAVAILABLE", message: UNAVAILABLE_MESSAGE };
  }

  const quality = (anchor?.coordinate_quality ?? "NONE") as AnchorQuality;

  const decision = decideProximity({
    deviceLatitude: Number(input?.deviceLatitude),
    deviceLongitude: Number(input?.deviceLongitude),
    reportedAccuracyMetres: parseReportedAccuracy(input?.reportedAccuracyMetres),
    propertyLatitude: anchor?.latitude ?? null,
    propertyLongitude: anchor?.longitude ?? null,
    anchorQuality: quality,
  });

  const recordedAccuracy = recordableAccuracyMetres(input?.reportedAccuracyMetres);

  const { data: attempt, error: attemptError } = await db
    .from("capture_gate_attempts")
    .insert({
      property_id: ctx.propertyId,
      inspection_id: ctx.inspectionId,
      inspection_participant_id: ctx.participantId,
      property_occupancy_id: ctx.occupancyId,
      result: decision.result,
      reported_accuracy_metres: recordedAccuracy,
      calculated_distance_metres: decision.distanceMetres,
      effective_radius_metres: decision.effectiveRadiusMetres,
      algorithm_version: decision.algorithmVersion,
      client_observed_at: input?.clientObservedAt ?? null,
    })
    .select("id")
    .single();

  if (attemptError || !attempt) {
    console.error("[capture-gate] attempt insert failed");
    return { kind: "INTERNAL_ERROR", message: "We couldn't run that check. Please try again." };
  }

  if (
    decision.distanceMetres !== null &&
    decision.effectiveRadiusMetres !== null &&
    recordedAccuracy !== null
  ) {
    const { error: locError } = await db
      .from("capture_gate_attempt_location")
      .insert({
        capture_gate_attempt_id: attempt.id,
        device_latitude: Number(input.deviceLatitude),
        device_longitude: Number(input.deviceLongitude),
        property_latitude_used: anchor!.latitude as number,
        property_longitude_used: anchor!.longitude as number,
        reported_accuracy_metres: recordedAccuracy,
        calculated_distance_metres: decision.distanceMetres,
        effective_radius_metres: decision.effectiveRadiusMetres,
        anchor_quality_used: quality,
      });
    if (locError) {
      console.error("[capture-gate] location provenance insert failed");
    }
  }

  await logAudit({
    action: decision.result === "PROXIMITY_PASSED"
      ? "capture_gate.passed"
      : "capture_gate.failed",
    actorId: userId,
    entityType: "property_inspection",
    entityId: ctx.inspectionId,
    metadata: {
      property_id: ctx.propertyId,
      participant_id: ctx.participantId,
      result: decision.result,
      algorithm_version: decision.algorithmVersion,
    },
  });

  if (decision.result !== "PROXIMITY_PASSED") {
    return {
      kind: toOutcomeKind(decision.result),
      message: proximityMessage(decision.result),
    } as ProximityOutcome;
  }

  const now = new Date();
  const { data: existingRows, error: existingError } = await db
    .from("capture_sessions")
    .select("*")
    .eq("inspection_id", ctx.inspectionId)
    .eq("inspection_participant_id", ctx.participantId)
    .eq("status", "ACTIVE")
    .limit(1);
  if (existingError) {
    console.error("[capture-gate] active session read failed");
    return { kind: "UNAVAILABLE", message: UNAVAILABLE_MESSAGE };
  }
  const existing = (existingRows ?? [])[0] as CaptureSessionRow | undefined;

  const reuse = decideSessionReuse(
    existing
      ? { status: "ACTIVE", startedAt: existing.started_at, expiresAt: existing.expires_at }
      : null,
    now,
  );

  if (reuse.action === "REUSE" && existing) {
    // NOT extended. Re-checking never walks the expiry forward.
    await db
      .from("capture_sessions")
      .update({ last_rechecked_at: now.toISOString() })
      .eq("id", existing.id);
    return {
      kind: "PASSED",
      message: proximityMessage("PROXIMITY_PASSED"),
      session: {
        id: existing.id,
        expiresAt: existing.expires_at,
        minutesRemaining: sessionMinutesRemaining(
          { status: "ACTIVE", startedAt: existing.started_at, expiresAt: existing.expires_at },
          now,
        ),
      },
    };
  }

  if (existing) {
    const { error: retireError } = await db
      .from("capture_sessions")
      .update({ status: "EXPIRED" })
      .eq("id", existing.id)
      .eq("status", "ACTIVE");
    if (retireError) {
      console.error("[capture-gate] retire stale session failed");
      return { kind: "INTERNAL_ERROR", message: "We couldn't start capture. Please try again." };
    }
  }

  const expiresAt = sessionExpiryFrom(now);
  const { data: session, error: sessionError } = await db
    .from("capture_sessions")
    .insert({
      property_id: ctx.propertyId,
      inspection_id: ctx.inspectionId,
      inspection_participant_id: ctx.participantId,
      property_occupancy_id: ctx.occupancyId,
      gate_attempt_id: attempt.id,
      status: "ACTIVE",
      started_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
    })
    .select("id, expires_at, started_at")
    .single();

  if (sessionError || !session) {
    if (sessionError?.code === "23505") {
      const { data: raced, error: racedError } = await db
        .from("capture_sessions")
        .select("id, expires_at, started_at")
        .eq("inspection_id", ctx.inspectionId)
        .eq("inspection_participant_id", ctx.participantId)
        .eq("status", "ACTIVE")
        .limit(1);
      if (racedError) {
        console.error("[capture-gate] race-read session failed");
        return { kind: "UNAVAILABLE", message: UNAVAILABLE_MESSAGE };
      }
      const adopted = (raced ?? [])[0];
      if (adopted) {
        const shape = {
          status: "ACTIVE" as const,
          startedAt: adopted.started_at,
          expiresAt: adopted.expires_at,
        };
        if (isSessionUsable(shape, now)) {
          return {
            kind: "PASSED",
            message: proximityMessage("PROXIMITY_PASSED"),
            session: {
              id: adopted.id,
              expiresAt: adopted.expires_at,
              minutesRemaining: sessionMinutesRemaining(shape, now),
            },
          };
        }
      }
    }
    console.error("[capture-gate] session insert failed");
    return { kind: "INTERNAL_ERROR", message: "We couldn't start capture. Please try again." };
  }

  await logAudit({
    action: "capture_session.created",
    actorId: userId,
    entityType: "property_inspection",
    entityId: ctx.inspectionId,
    metadata: {
      property_id: ctx.propertyId,
      participant_id: ctx.participantId,
      session_id: session.id,
    },
  });

  return {
    kind: "PASSED",
    message: proximityMessage("PROXIMITY_PASSED"),
    session: {
      id: session.id,
      expiresAt: session.expires_at,
      minutesRemaining: sessionMinutesRemaining(
        { status: "ACTIVE", startedAt: session.started_at, expiresAt: session.expires_at },
        now,
      ),
    },
  };
}

/**
 * Record that the browser refused to provide a location — given an
 * authenticated userId.
 *
 * UNAVAILABLE propagates from resolveCaptureContext (read failure) and from a
 * failed rate_limit_hit RPC. RATE_LIMITED is returned only when allowed === false.
 */
export async function recordPermissionDeniedForUser(
  inspectionId: string,
  userId: string,
): Promise<RecordPermissionDeniedResult> {
  if (!isCaptureEnabled()) return { kind: "FEATURE_DISABLED" };

  const resolved = await resolveCaptureContext(String(inspectionId ?? ""), userId);
  if ("deny" in resolved) {
    if (resolved.deny.kind === "UNAVAILABLE") return { kind: "UNAVAILABLE" };
    return { kind: "NOT_ELIGIBLE" };
  }
  const ctx = resolved.ctx;

  const db = supabaseAdmin();
  const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
    p_bucket: `proximity:${userId}:${ctx.inspectionId}`,
    p_window_seconds: PROXIMITY_RATE_WINDOW_SECONDS,
    p_max: PROXIMITY_RATE_MAX,
  });
  if (rlError) {
    console.error("[capture-gate] rate_limit_hit RPC failed (permission-denied path)");
    return { kind: "UNAVAILABLE" };
  }
  if (allowed === false) {
    return { kind: "RATE_LIMITED" };
  }

  const { error } = await db.from("capture_gate_attempts").insert({
    property_id: ctx.propertyId,
    inspection_id: ctx.inspectionId,
    inspection_participant_id: ctx.participantId,
    property_occupancy_id: ctx.occupancyId,
    result: "PROXIMITY_PERMISSION_DENIED",
    algorithm_version: PROXIMITY_ALGORITHM_VERSION,
  });
  if (error) {
    console.error("[capture-gate] permission-denied record failed");
    return { kind: "INTERNAL_ERROR" };
  }
  return { kind: "RECORDED" };
}

/**
 * Current usable session for this participant, or a tagged result.
 *
 * Returns a GetSessionResult so the bearer route can return 503 on dependency
 * failure. Cookie-backed server actions collapse UNAVAILABLE to null — see
 * getActiveCaptureSession in capture-actions.ts.
 *
 * Expiry is evaluated against the SERVER clock at read time.
 */
export async function getActiveCaptureSessionForUser(
  inspectionId: string,
  userId: string,
): Promise<GetSessionResult> {
  if (!isCaptureEnabled()) return { kind: "NONE" };

  const resolved = await resolveCaptureContext(String(inspectionId ?? ""), userId);
  if ("deny" in resolved) {
    if (resolved.deny.kind === "UNAVAILABLE") return { kind: "UNAVAILABLE" };
    return { kind: "NONE" };
  }
  const ctx = resolved.ctx;

  const db = supabaseAdmin();
  const { data, error: sessionError } = await db
    .from("capture_sessions")
    .select("*")
    .eq("inspection_id", ctx.inspectionId)
    .eq("inspection_participant_id", ctx.participantId)
    .eq("status", "ACTIVE")
    .limit(1);

  if (sessionError) {
    console.error("[capture-gate] session read failed (GET path)");
    return { kind: "UNAVAILABLE" };
  }

  const row = (data ?? [])[0] as CaptureSessionRow | undefined;
  if (!row) return { kind: "NONE" };

  const now = new Date();
  const like = { status: "ACTIVE" as const, startedAt: row.started_at, expiresAt: row.expires_at };
  if (!isSessionUsable(like, now)) {
    await db.from("capture_sessions").update({ status: "EXPIRED" }).eq("id", row.id);
    return { kind: "NONE" };
  }

  return {
    kind: "ACTIVE",
    session: {
      id: row.id,
      expiresAt: row.expires_at,
      minutesRemaining: sessionMinutesRemaining(like, now),
    },
  };
}

/**
 * End this actor's active session early.
 *
 * Does NOT re-check capture eligibility — revocation must not prevent a user
 * from closing their own session after inspection/participant/property state
 * has changed. Ownership is proven row-bound: active capture_sessions for
 * this inspection whose property_occupancy_id is owned by userId.
 *
 * NONE      — no active sessions for this inspection (idempotent).
 * NOT_ELIGIBLE — active sessions exist but none are owned by this user.
 * CLOSED    — update confirmed at least one row was written.
 * NONE      — race: owned row was closed concurrently between select and update.
 * UNAVAILABLE — a read query failed; the session state is unknown.
 * INTERNAL_ERROR — the update (write) failed.
 */
export async function closeCaptureSessionForUser(
  inspectionId: string,
  userId: string,
): Promise<CloseSessionResult> {
  const db = supabaseAdmin();

  // Step 1: all active sessions for this inspection
  const { data: sessions, error: sessionsError } = await db
    .from("capture_sessions")
    .select("id, property_occupancy_id")
    .eq("inspection_id", String(inspectionId ?? ""))
    .eq("status", "ACTIVE");

  if (sessionsError) {
    console.error("[capture-gate] close: session query failed");
    return { kind: "UNAVAILABLE" };
  }
  if (!sessions || sessions.length === 0) return { kind: "NONE" };

  // Step 2: which of those occupancy ids belong to this user?
  const candidateOccupancyIds = sessions.map((s) => s.property_occupancy_id);
  const { data: occupancies, error: occError } = await db
    .from("property_occupancies")
    .select("id")
    .eq("user_id", userId)
    .in("id", candidateOccupancyIds);

  if (occError) {
    console.error("[capture-gate] close: occupancy query failed");
    return { kind: "UNAVAILABLE" };
  }

  const ownedOccupancyIds = new Set((occupancies ?? []).map((o) => o.id));
  const ownedSessionIds = sessions
    .filter((s) => ownedOccupancyIds.has(s.property_occupancy_id))
    .map((s) => s.id);

  // Active sessions exist but none belong to this user — non-enumerating on route
  if (ownedSessionIds.length === 0) return { kind: "NOT_ELIGIBLE" };

  // Step 3: close only the owned rows; status guard prevents double-close
  const { data: closed, error: closeError } = await db
    .from("capture_sessions")
    .update({ status: "CLOSED", closed_at: new Date().toISOString() })
    .in("id", ownedSessionIds)
    .eq("status", "ACTIVE")
    .select("id");

  if (closeError) {
    console.error("[capture-gate] close: update failed");
    return { kind: "INTERNAL_ERROR" };
  }
  // Empty result means the row was closed concurrently — idempotent NONE
  return (closed ?? []).length > 0 ? { kind: "CLOSED" } : { kind: "NONE" };
}
