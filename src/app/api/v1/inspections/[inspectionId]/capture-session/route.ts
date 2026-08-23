// GET, POST, DELETE /api/v1/inspections/{inspectionId}/capture-session
//
// ── WHAT THIS ROUTE IS ────────────────────────────────────────────────────
// A transport for the server-authoritative proximity gate. Every rule about
// who may capture, whether the feature is on, what constitutes a pass, and
// how sessions are minted lives in `capture-session-service.ts`. Nothing is
// re-decided here; a check duplicated here is a check that can weaken silently.
//
// ── WHAT THE CLIENT SENDS, AND WHAT IT NEVER SENDS ───────────────────────
// POST body carries a TAGGED UNION of two request kinds:
//   CHECK_LOCATION — the device has a fix; POST the coordinates.
//   PERMISSION_DENIED — the device denied location; record it.
//
// The client NEVER sends: property id, participant id, occupancy id. Those are
// resolved server-side from the inspection id, which is the only thing in the
// path. Accepting them would let a client bypass the resolution logic.
//
// ── RESPONSE CONTRACT ─────────────────────────────────────────────────────
// Gate outcomes (PASSED, FAILED_*, NO_ANCHOR, PERMISSION_DENIED) are 200 data.
// Infrastructure failures (NOT_ELIGIBLE, FEATURE_DISABLED, RATE_LIMITED) are
// error envelopes. This keeps the protocol honest: a gate that evaluated and
// said "no" is a successful evaluation, not an HTTP error.
// UNAVAILABLE (503) is a dependency read/RPC failure — try again later.
//
// ── COORDINATES NEVER LEAVE HERE ─────────────────────────────────────────
// No distance, accuracy, radius, anchor coordinate, or device coordinate ever
// appears in a response body or a log line from this file. They live only in the
// deny-all provenance tables the service writes.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { z } from "zod";

import { ApiError, readJson, requireUuid, withActor } from "@/lib/api/v1/route";
import { ok, fail } from "@/lib/api/v1/response";
import {
  getActiveCaptureSessionForUser,
  verifyProximityForUser,
  recordPermissionDeniedForUser,
  closeCaptureSessionForUser,
  type ProximityOutcome,
  type CaptureSessionView,
  type RecordPermissionDeniedResult,
  type CloseSessionResult,
  type GetSessionResult,
} from "@/lib/property/capture-session-service";
import { proximityMessage } from "@/lib/property/proximity";

// Supabase admin SDK required for the service calls.
export const runtime = "nodejs";

// Per-actor gate state and session — never prerendered, never cached.
export const dynamic = "force-dynamic";

// ── Body schemas ───────────────────────────────────────────────────────────
//
// Exported so tests can import and validate the ACTUAL schemas rather than
// duplicating them. A duplicate drifts silently; the real schema cannot.

export const CheckLocationBody = z
  .object({
    kind: z.literal("CHECK_LOCATION"),
    deviceLatitude: z.number().finite().min(-90).max(90),
    deviceLongitude: z.number().finite().min(-180).max(180),
    // No `Number()` coercion — `Number(null)` is 0, claiming a perfect fix.
    // A non-number or non-finite reportedAccuracyMetres must fail the gate.
    reportedAccuracyMetres: z.number().finite().min(0),
    // Device clock stored as a claim only; null normalised to absent.
    clientObservedAt: z
      .string()
      .datetime({ offset: true })
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
  })
  .strict();

export const PermissionDeniedBody = z
  .object({
    kind: z.literal("PERMISSION_DENIED"),
    // No location fields accepted. Strict so extra fields are rejected, not
    // silently stripped — coordinates in a denial body are never legitimate.
  })
  .strict();

export const PostBody = z.discriminatedUnion("kind", [CheckLocationBody, PermissionDeniedBody]);

type PostBodyInput = z.infer<typeof PostBody>;

// ── Response projections ───────────────────────────────────────────────────

/**
 * The session as a client may see it.
 *
 * Only id, expiresAt and minutesRemaining. No token, no coordinates, no
 * internal identifiers beyond the session row's own id.
 */
function sessionView(s: CaptureSessionView) {
  return {
    id: s.id,
    expiresAt: s.expiresAt,
    minutesRemaining: s.minutesRemaining,
  };
}

// ── Outcome → response ─────────────────────────────────────────────────────

const UNAVAILABLE_COPY = "Service temporarily unavailable. Please try again shortly.";

/**
 * Map a ProximityOutcome to a route response.
 *
 * Gate evaluations (PASSED, FAILED_*, NO_ANCHOR, PERMISSION_DENIED) are 200
 * success data. Infrastructure/eligibility outcomes (NOT_ELIGIBLE,
 * FEATURE_DISABLED, RATE_LIMITED, UNAVAILABLE) are error envelopes.
 *
 * EXHAUSTIVE with no default: adding an outcome kind must break this switch at
 * compile time, so the new case is decided here rather than silently falling
 * through to whatever the default happened to be.
 */
export function outcomeToResponse(outcome: ProximityOutcome): Response {
  switch (outcome.kind) {
    case "PASSED":
      return ok({
        kind: "PASSED" as const,
        message: outcome.message,
        session: sessionView(outcome.session),
      });

    case "FAILED_ACCURACY":
    case "FAILED_DISTANCE":
    case "NO_ANCHOR":
    case "PERMISSION_DENIED":
      return ok({ kind: outcome.kind, message: outcome.message });

    case "NOT_ELIGIBLE":
      return fail("FORBIDDEN", 403, outcome.message);

    case "FEATURE_DISABLED":
      // 503: the pipeline itself is dark. Different from 403 (this person
      // lacks the gate) — a client that collapses the two shows "you can't
      // do this" when the right message is "try again later".
      return fail("FEATURE_DISABLED", 503, outcome.message);

    case "RATE_LIMITED":
      return fail("RATE_LIMITED", 429, outcome.message);

    case "UNAVAILABLE":
      // 503: a dependency read/RPC failed. Distinct from FEATURE_DISABLED
      // (pipeline dark) — this is a transient infrastructure failure.
      return fail("UNAVAILABLE", 503, outcome.message);

    case "INTERNAL_ERROR":
      // Fixed copy — never the upstream message, which may contain internal detail.
      return fail("INTERNAL", 500, "Something went wrong. Please try again.");
  }
}

/**
 * Map a RecordPermissionDeniedResult to a route response.
 *
 * RECORDED → 200 with PERMISSION_DENIED data (the only time we claim it was recorded).
 * FEATURE_DISABLED → 503 (same meaning as for CHECK_LOCATION).
 * UNAVAILABLE → 503 (dependency read/RPC failure — try again later).
 * NOT_ELIGIBLE → 403 FORBIDDEN (non-enumerating).
 * INTERNAL_ERROR → 500.
 *
 * EXHAUSTIVE: adding a result kind must break this switch at compile time.
 */
export function permissionDeniedRecordToResponse(result: RecordPermissionDeniedResult): Response {
  switch (result.kind) {
    case "RECORDED":
      return ok({
        kind: "PERMISSION_DENIED" as const,
        message: proximityMessage("PROXIMITY_PERMISSION_DENIED"),
      });
    case "FEATURE_DISABLED":
      return fail("FEATURE_DISABLED", 503, "Move-In capture isn't available yet.");
    case "UNAVAILABLE":
      return fail("UNAVAILABLE", 503, UNAVAILABLE_COPY);
    case "NOT_ELIGIBLE":
      return fail("FORBIDDEN", 403, "You can't start Move-In capture here.");
    case "RATE_LIMITED":
      return fail("RATE_LIMITED", 429, "That's a lot of location checks. Give it a minute and try again.");
    case "INTERNAL_ERROR":
      return fail("INTERNAL", 500, "Something went wrong. Please try again.");
  }
}

/**
 * Map a CloseSessionResult to a route response.
 *
 * CLOSED/NONE/NOT_ELIGIBLE → 200 null (idempotent and non-enumerating).
 * UNAVAILABLE → 503 (dependency read failure — try again later).
 * INTERNAL_ERROR → 500 (write failure).
 *
 * EXHAUSTIVE: adding a result kind must break this switch at compile time.
 */
export function closeSessionResultToResponse(result: CloseSessionResult): Response {
  switch (result.kind) {
    case "CLOSED":
    case "NONE":
    case "NOT_ELIGIBLE":
      return ok(null);
    case "UNAVAILABLE":
      return fail("UNAVAILABLE", 503, UNAVAILABLE_COPY);
    case "INTERNAL_ERROR":
      return fail("INTERNAL", 500, "Something went wrong. Please try again.");
  }
}

/**
 * Map a GetSessionResult to a route response.
 *
 * ACTIVE → 200 with session. NONE → 200 NONE. UNAVAILABLE → 503.
 *
 * EXHAUSTIVE: adding a result kind must break this switch at compile time.
 */
function getSessionResultToResponse(result: GetSessionResult): Response {
  switch (result.kind) {
    case "ACTIVE":
      return ok({ kind: "ACTIVE" as const, ...sessionView(result.session) });
    case "NONE":
      return ok({ kind: "NONE" as const });
    case "UNAVAILABLE":
      return fail("UNAVAILABLE", 503, UNAVAILABLE_COPY);
  }
}

// ── Handlers ──────────────────────────────────────────────────────────────

/**
 * GET — current session state, without touching the gate.
 *
 * Returns only two states: NONE (no usable session) or ACTIVE (a live one).
 * Expiry is always evaluated server-side. A browser clock that drifted or was
 * tampered with cannot keep a dead session alive.
 *
 * 400 if inspectionId is not a valid UUID.
 * 503 UNAVAILABLE if a dependency read failed.
 */
export const GET = withActor(async (userId, _request, { params }) => {
  const inspectionId = requireUuid(params.inspectionId, "inspection id");
  const result = await getActiveCaptureSessionForUser(inspectionId, userId);
  return getSessionResultToResponse(result);
});

/**
 * POST — run the gate or record a permission refusal.
 *
 * The body discriminant `kind` selects the action:
 *   CHECK_LOCATION   — evaluate proximity, record attempt, mint session if pass.
 *   PERMISSION_DENIED — record that the device denied location access.
 *
 * Neither path accepts property, participant or occupancy ids. Those are
 * resolved from the inspectionId in the path. Sending them would be ignored
 * at best and an injection vector at worst.
 */
export const POST = withActor(async (userId, request, { params }) => {
  const inspectionId = requireUuid(params.inspectionId, "inspection id");

  const raw = await readJson(request);
  const parsed = PostBody.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("That request body isn't valid.");
  }

  const body: PostBodyInput = parsed.data;

  if (body.kind === "PERMISSION_DENIED") {
    const result = await recordPermissionDeniedForUser(inspectionId, userId);
    return permissionDeniedRecordToResponse(result);
  }

  // CHECK_LOCATION
  const outcome = await verifyProximityForUser(
    {
      inspectionId,
      deviceLatitude: body.deviceLatitude,
      deviceLongitude: body.deviceLongitude,
      reportedAccuracyMetres: body.reportedAccuracyMetres,
      clientObservedAt: body.clientObservedAt,
    },
    userId,
  );

  return outcomeToResponse(outcome);
});

/**
 * DELETE — close this actor's active session early.
 *
 * Idempotent: if there is no active session, 200 is still the answer. Telling
 * a caller "there was nothing to close" is an existence oracle — a caller who
 * just surrendered their session and one who never had one should receive the
 * same response.
 *
 * 400 if inspectionId is not a valid UUID.
 * 503 UNAVAILABLE if a dependency read failed.
 */
export const DELETE = withActor(async (userId, _request, { params }) => {
  const inspectionId = requireUuid(params.inspectionId, "inspection id");

  const result = await closeCaptureSessionForUser(inspectionId, userId);
  return closeSessionResultToResponse(result);
});
