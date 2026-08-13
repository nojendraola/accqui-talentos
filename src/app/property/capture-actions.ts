"use server";

// The property proximity gate — server-authoritative.
//
// ── WHAT THIS DOES AND DOES NOT DO ────────────────────────────────────────
// It decides whether a device's reported position satisfies the configured
// proximity rule for a property, records that decision, and on a pass creates a
// capture session. It persists NO media: there is no photo, no video, no storage
// object and no media row anywhere in this milestone.
//
// ── THE BROWSER'S ROLE ────────────────────────────────────────────────────
// The browser sends a device fix and an inspection id. That is all. It does not
// send property coordinates (it never sees them), it does not send a result, and
// it cannot create a session. Every other fact is resolved server-side from the
// inspection outward.
//
// ── COORDINATES ──────────────────────────────────────────────────────────
// Device coordinates arrive in the request, are used to compute a distance, and
// are written to capture_gate_attempt_location — a deny-all table. They are
// never returned to the caller, never logged, and never placed in an audit
// payload. Property coordinates are read service-role-side and never leave here.

import { supabaseServer } from "@/lib/supabase/server";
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

/**
 * The capture session row, straight from the generated schema.
 *
 * Read as a whole ONLY on the server. Nothing here is safe to hand to a client
 * verbatim — the public projections below (`CaptureSessionView`) are what
 * callers get.
 */
type CaptureSessionRow = Database["public"]["Tables"]["capture_sessions"]["Row"];

// ── Rate limiting ──────────────────────────────────────────────────────────
/**
 * 20 checks per 10 minutes, per user per inspection.
 *
 * Sized for the honest failure case, not the attacker: someone with poor indoor
 * GPS may genuinely tap "check again" several times while moving toward a
 * window, and locking them out would break the product for exactly the people
 * the accuracy message is trying to help. 20 leaves ample room for that while
 * still bounding automated abuse of a compute-bearing endpoint. Scoped per
 * inspection so activity at one property cannot lock a user out at another.
 */
const PROXIMITY_RATE_MAX = 20;
const PROXIMITY_RATE_WINDOW_SECONDS = 600;

export interface CaptureSessionView {
  id: string;
  expiresAt: string;
  minutesRemaining: number;
}

export type ProximityOutcome =
  | { kind: "PASSED"; message: string; session: CaptureSessionView }
  | {
      kind: "FAILED_ACCURACY" | "FAILED_DISTANCE" | "NO_ANCHOR" | "PERMISSION_DENIED";
      message: string;
    }
  | { kind: "NOT_ELIGIBLE" | "FEATURE_DISABLED" | "RATE_LIMITED"; message: string };

export interface VerifyProximityInput {
  inspectionId: string;
  deviceLatitude: number;
  deviceLongitude: number;
  reportedAccuracyMetres: number;
  /** Device clock. Stored as a claim; never used to decide anything. */
  clientObservedAt?: string;
}

interface ResolvedContext {
  propertyId: string;
  inspectionId: string;
  participantId: string;
  occupancyId: string;
}

/**
 * Resolve and authorise, from the INSPECTION outward.
 *
 * Nothing the browser sends beyond `inspectionId` is treated as an assertion:
 * the property, participant and occupancy are all derived server-side, so
 * substituting a propertyId, participantId or occupancyId changes nothing.
 */
async function resolveCaptureContext(
  inspectionId: string,
  userId: string,
): Promise<{ ctx: ResolvedContext } | { deny: ProximityOutcome }> {
  const notEligible: ProximityOutcome = {
    kind: "NOT_ELIGIBLE",
    message: "You can't start Move-In capture here.",
  };

  const db = supabaseAdmin();
  const { data: inspection } = await db
    .from("property_inspections")
    .select("*")
    .eq("id", inspectionId)
    .maybeSingle();
  if (!inspection) return { deny: notEligible };

  // ── Bind the EXACT participant + occupancy for this inspection. ──
  //
  // NOT `getPropertyAuthority()`. That helper picks one occupancy (active, else
  // most recent), which is right for property-level questions and wrong here: a
  // person can occupy the same property in two separate periods, and choosing by
  // recency then looking for a participant binds the wrong period — a returning
  // occupant would be refused a capture session for an inspection they are
  // genuinely enrolled in, and could never take a photo at all.
  //
  // The participant row selects the occupancy instead. Ambiguity fails closed.
  const windowStartsOn = new Date(inspection.window_starts_at).toISOString().slice(0, 10);
  const windowEndsOn = new Date(Date.parse(inspection.window_ends_at) - 1)
    .toISOString()
    .slice(0, 10);

  const [{ data: occRows }, { data: partRows }] = await Promise.all([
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

  // Inspection state must permit capture (IN_PROGRESS only — see
  // CAPTURE_ELIGIBLE_INSPECTION_STATUSES).
  if (!inspectionAllowsCapture(inspection.status as InspectionStatus)) {
    return { deny: notEligible };
  }

  // Property must be ACTIVE and in the supported jurisdiction. Jurisdiction is
  // READ from the property, never re-inferred.
  const { data: property } = await db
    .from("properties")
    .select("id, status, jurisdiction")
    .eq("id", inspection.property_id)
    .maybeSingle();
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

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

/**
 * THE GATE.
 *
 * Records the decision either way, and creates a capture session ONLY on a pass.
 * There is no branch that produces an "unchecked" or "self-reported" session.
 */
export async function verifyPropertyProximity(
  input: VerifyProximityInput,
): Promise<ProximityOutcome> {
  // Feature flag checked SERVER-SIDE. Hiding the button is not a control.
  if (!isCaptureEnabled()) {
    return { kind: "FEATURE_DISABLED", message: "Move-In capture isn't available yet." };
  }

  const userId = await currentUserId();
  if (!userId) {
    return { kind: "NOT_ELIGIBLE", message: "Please sign in first." };
  }

  const resolved = await resolveCaptureContext(String(input?.inspectionId ?? ""), userId);
  if ("deny" in resolved) return resolved.deny;
  const ctx = resolved.ctx;

  // Throttle AFTER authorisation (so we don't rate-limit anonymous probing into
  // a signal) and BEFORE any compute or write. Keyed on user+inspection, and
  // deliberately carrying no location.
  const db = supabaseAdmin();
  const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
    p_bucket: `proximity:${userId}:${ctx.inspectionId}`,
    p_window_seconds: PROXIMITY_RATE_WINDOW_SECONDS,
    p_max: PROXIMITY_RATE_MAX,
  });
  if (rlError || allowed === false) {
    return {
      kind: "RATE_LIMITED",
      message: "That's a lot of location checks. Give it a minute and try again.",
    };
  }

  // Property anchor, read service-role-side. The browser never sees or sends it.
  const { data: anchor } = await db
    .from("property_address_anchors")
    .select("latitude, longitude, coordinate_quality")
    .eq("property_id", ctx.propertyId)
    .maybeSingle();

  const quality = (anchor?.coordinate_quality ?? "NONE") as AnchorQuality;

  const decision = decideProximity({
    deviceLatitude: Number(input?.deviceLatitude),
    deviceLongitude: Number(input?.deviceLongitude),
    reportedAccuracyMetres: parseReportedAccuracy(input?.reportedAccuracyMetres),
    propertyLatitude: anchor?.latitude ?? null,
    propertyLongitude: anchor?.longitude ?? null,
    anchorQuality: quality,
  });

  // Recorded whenever it is a usable number — including on an ACCURACY failure,
  // where it is the single most useful diagnostic. It is a metres value, not a
  // place, so keeping it costs no privacy. Computed ONCE: the attempt and its
  // provenance child must agree exactly or the child is refused.
  const recordedAccuracy = recordableAccuracyMetres(input?.reportedAccuracyMetres);

  // Record the attempt — decision only, NO coordinates in this table.
  const { data: attempt, error: attemptError } = await db
    .from("capture_gate_attempts")
    .insert({
      property_id: ctx.propertyId,
      inspection_id: ctx.inspectionId,
      inspection_participant_id: ctx.participantId,
      property_occupancy_id: ctx.occupancyId,
      result: decision.result,
      // Recorded whenever it is a usable number — including on an ACCURACY
      // failure, where it is the single most useful diagnostic. It is a metres
      // value, not a place, so keeping it costs no privacy.
      reported_accuracy_metres: recordedAccuracy,
      calculated_distance_metres: decision.distanceMetres,
      effective_radius_metres: decision.effectiveRadiusMetres,
      algorithm_version: decision.algorithmVersion,
      client_observed_at: input?.clientObservedAt ?? null,
    })
    .select("id")
    .single();

  if (attemptError || !attempt) {
    console.error("[capture-gate] attempt insert failed:", attemptError?.message);
    return { kind: "NOT_ELIGIBLE", message: "We couldn't run that check. Please try again." };
  }

  // Precise provenance goes ONLY to the deny-all child, and only when a position
  // actually existed and a distance was computed.
  // `recordedAccuracy` is non-null here by construction — a computed distance
  // means the fix passed validation — but the column is NOT NULL, so the guard
  // is stated rather than assumed.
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
      // Non-fatal for the user's flow, but loud: the decision stands and is
      // recorded; only its reproducible provenance is missing.
      console.error("[capture-gate] location provenance insert failed:", locError.message);
    }
  }

  // Audit WITHOUT coordinates, distance or accuracy. The provenance tables
  // already hold those, and an audit row is read far more widely.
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

  // ── PASSED: reuse a still-valid session, else create one ──
  const now = new Date();
  const { data: existingRows } = await db
    .from("capture_sessions")
    .select("*")
    .eq("inspection_id", ctx.inspectionId)
    .eq("inspection_participant_id", ctx.participantId)
    .eq("status", "ACTIVE")
    .limit(1);
  const existing = (existingRows ?? [])[0] as CaptureSessionRow | undefined;

  const reuse = decideSessionReuse(
    existing
      ? { status: "ACTIVE", startedAt: existing.started_at, expiresAt: existing.expires_at }
      : null,
    now,
  );

  if (reuse.action === "REUSE" && existing) {
    // Note: NOT extended. Re-checking never walks the expiry forward, or the TTL
    // would be meaningless.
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

  // A stale ACTIVE row must be retired first — the partial unique index permits
  // only one ACTIVE session per participant per inspection. If this fails the
  // insert below is guaranteed to hit 23505, and the recovery branch would then
  // find this same dead row and refuse. Bail here instead, so the user gets a
  // retryable outcome rather than a confusing failure on a gate they just passed.
  if (existing) {
    const { error: retireError } = await db
      .from("capture_sessions")
      .update({ status: "EXPIRED" })
      .eq("id", existing.id)
      .eq("status", "ACTIVE");
    if (retireError) {
      console.error("[capture-gate] could not retire stale session:", retireError.message);
      return { kind: "NOT_ELIGIBLE", message: "We couldn't start capture. Please try again." };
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
    // 23505 here is `capture_sessions_one_active`: a concurrent check for the
    // same participant won the race to create the single ACTIVE session. The
    // gate PASSED — we already recorded that — so telling the user their check
    // failed would be false, and would push them into re-checking a gate they
    // just cleared. Adopt the session that exists instead.
    if (sessionError?.code === "23505") {
      const { data: raced } = await db
        .from("capture_sessions")
        .select("id, expires_at, started_at")
        .eq("inspection_id", ctx.inspectionId)
        .eq("inspection_participant_id", ctx.participantId)
        .eq("status", "ACTIVE")
        .limit(1);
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
    console.error("[capture-gate] session insert failed:", sessionError?.message);
    return { kind: "NOT_ELIGIBLE", message: "We couldn't start capture. Please try again." };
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
 * Record that the browser refused to provide a location.
 *
 * A server row rather than a client-only event, so friction is diagnosable — but
 * with NO location child, because there is no position and inventing one to
 * satisfy a schema would be worse than recording nothing. The browser's own
 * error text is deliberately not accepted or stored.
 */
export async function recordLocationPermissionDenied(
  inspectionId: string,
): Promise<{ ok: boolean }> {
  if (!isCaptureEnabled()) return { ok: false };
  const userId = await currentUserId();
  if (!userId) return { ok: false };

  const resolved = await resolveCaptureContext(String(inspectionId ?? ""), userId);
  if ("deny" in resolved) return { ok: false };
  const ctx = resolved.ctx;

  const db = supabaseAdmin();
  const { error } = await db.from("capture_gate_attempts").insert({
    property_id: ctx.propertyId,
    inspection_id: ctx.inspectionId,
    inspection_participant_id: ctx.participantId,
    property_occupancy_id: ctx.occupancyId,
    result: "PROXIMITY_PERMISSION_DENIED",
    algorithm_version: PROXIMITY_ALGORITHM_VERSION,
  });
  if (error) {
    console.error("[capture-gate] permission-denied record failed:", error.message);
    return { ok: false };
  }
  return { ok: true };
}

/**
 * Current usable session for this participant, or null.
 *
 * Expiry is evaluated against the SERVER clock at read time, so a browser timer
 * drifting or being tampered with cannot keep a dead session alive.
 */
export async function getActiveCaptureSession(
  inspectionId: string,
): Promise<CaptureSessionView | null> {
  if (!isCaptureEnabled()) return null;
  const userId = await currentUserId();
  if (!userId) return null;

  const resolved = await resolveCaptureContext(String(inspectionId ?? ""), userId);
  if ("deny" in resolved) return null;
  const ctx = resolved.ctx;

  const db = supabaseAdmin();
  const { data } = await db
    .from("capture_sessions")
    .select("*")
    .eq("inspection_id", ctx.inspectionId)
    .eq("inspection_participant_id", ctx.participantId)
    .eq("status", "ACTIVE")
    .limit(1);

  const row = (data ?? [])[0] as CaptureSessionRow | undefined;
  if (!row) return null;

  const now = new Date();
  const like = { status: "ACTIVE" as const, startedAt: row.started_at, expiresAt: row.expires_at };
  if (!isSessionUsable(like, now)) {
    await db.from("capture_sessions").update({ status: "EXPIRED" }).eq("id", row.id);
    return null;
  }

  return {
    id: row.id,
    expiresAt: row.expires_at,
    minutesRemaining: sessionMinutesRemaining(like, now),
  };
}

/**
 * End a session early — surrendering capture authority before the TTL runs out.
 *
 * INTENTIONALLY UNCALLED IN THIS MILESTONE. Closing the camera is deliberately
 * NOT wired to this: one session covers a walk through several rooms, so ending
 * it every time the preview closes would force a fresh location check between
 * the kitchen and the bathroom. It gets its caller with the explicit "finish
 * capture" affordance in the next milestone. Left in place rather than deleted
 * because the session lifecycle is only complete with a close path, and the
 * expiry-only alternative would mean a surrendered session stays live.
 */
export async function closeCaptureSession(
  inspectionId: string,
): Promise<{ ok: boolean }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false };
  const resolved = await resolveCaptureContext(String(inspectionId ?? ""), userId);
  if ("deny" in resolved) return { ok: false };
  const ctx = resolved.ctx;

  const db = supabaseAdmin();
  const { error } = await db
    .from("capture_sessions")
    .update({ status: "CLOSED", closed_at: new Date().toISOString() })
    .eq("inspection_id", ctx.inspectionId)
    .eq("inspection_participant_id", ctx.participantId)
    .eq("status", "ACTIVE");
  if (error) {
    console.error("[capture-gate] close failed:", error.message);
    return { ok: false };
  }
  return { ok: true };
}
