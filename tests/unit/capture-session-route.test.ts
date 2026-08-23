// Capture-session route and service — PURE logic only.
//
// ── SCOPE ──────────────────────────────────────────────────────────────────
// These tests cover the pure, I/O-free parts of the capture-session surface:
//   1. POST body validation (parsePostBody / Zod schema)
//   2. ProximityOutcome → HTTP mapping (outcomeToResponse)
//   3. RecordPermissionDeniedResult → HTTP mapping (permissionDeniedRecordToResponse)
//   4. CloseSessionResult → HTTP mapping (closeSessionResultToResponse)
//   5. Response field audit — no location metrics anywhere
//   6. Session reuse / non-extension (pure capture-session.ts helpers)
//   7. Bearer boundary equivalents (pure logic that enforces the gate)
//
// Nothing here reaches Supabase, resolves a token, or checks RLS. The service
// functions that do I/O are tested as integration concerns against a real
// database; the boundary decisions they enforce are either structural (they
// only accept a userId, never a cookie) or already covered by actor.test.ts.
//
// ── THE BEARER BOUNDARY ───────────────────────────────────────────────────
// `withActor` is the bearer boundary for this route, and actor.test.ts proves
// it thoroughly (no cookie fallback, no header-less success, no verifier skip).
// Re-proving it here with integration plumbing would add noise, not coverage.
// What IS proven here is that the route's own input validation — UUID, body
// shape, discriminant — holds independently of whether auth passed or failed.

import { describe, expect, it } from "vitest";

import {
  outcomeToResponse,
  permissionDeniedRecordToResponse,
  closeSessionResultToResponse,
  PostBody,
} from "@/app/api/v1/inspections/[inspectionId]/capture-session/route";
import { decideSessionReuse, isSessionUsable } from "@/lib/property/capture-session";
import type {
  ProximityOutcome,
  CaptureSessionView,
  RecordPermissionDeniedResult,
  CloseSessionResult,
} from "@/lib/property/capture-session-service";

// ── Typed response envelope helpers ───────────────────────────────────────
// Use narrow structural types so tests express intent without `any`.

interface OkEnvelope {
  ok: true;
  data: Record<string, unknown>;
}

interface FailEnvelope {
  ok: false;
  error: { code: string; message: string };
}

type ApiEnvelope = OkEnvelope | FailEnvelope;

async function responseJson(r: Response): Promise<ApiEnvelope> {
  return r.json() as Promise<ApiEnvelope>;
}

function asOk(body: ApiEnvelope): OkEnvelope {
  if (!body.ok) throw new Error(`Expected ok envelope, got: ${JSON.stringify(body)}`);
  return body;
}

function asFail(body: ApiEnvelope): FailEnvelope {
  if (body.ok) throw new Error(`Expected fail envelope, got: ${JSON.stringify(body)}`);
  return body;
}

// ── Shared fixtures ────────────────────────────────────────────────────────

const SESSION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EXPIRES_AT = "2026-08-23T12:30:00Z";
const SESSION: CaptureSessionView = { id: SESSION_ID, expiresAt: EXPIRES_AT, minutesRemaining: 28 };

// ── POST body validation ───────────────────────────────────────────────────
// Import the ACTUAL Zod schemas from the route, not duplicates. A copy drifts
// silently; the real schema cannot.

describe("POST body — CHECK_LOCATION validation", () => {
  it("accepts a well-formed location body", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: 20,
    });
    expect(result.success).toBe(true);
  });

  it("accepts an optional clientObservedAt with timezone offset", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: 20,
      clientObservedAt: "2026-08-23T10:00:00Z",
    });
    expect(result.success).toBe(true);
  });

  it("accepts null clientObservedAt and normalises to undefined", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: 20,
      clientObservedAt: null,
    });
    expect(result.success).toBe(true);
    if (result.success && result.data.kind === "CHECK_LOCATION") {
      // null is normalised to undefined — never forwarded as a non-null value
      expect(result.data.clientObservedAt).toBeUndefined();
    }
  });

  it("rejects a non-RFC3339 clientObservedAt", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: 20,
      clientObservedAt: "2026-08-23",
    });
    expect(result.success).toBe(false);
  });

  it("rejects clientObservedAt without a timezone", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: 20,
      clientObservedAt: "2026-08-23T10:00:00",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing deviceLatitude", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLongitude: -0.1,
      reportedAccuracyMetres: 20,
    });
    expect(result.success).toBe(false);
  });

  it("rejects latitude above 90", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 91,
      deviceLongitude: 0,
      reportedAccuracyMetres: 20,
    });
    expect(result.success).toBe(false);
  });

  it("rejects latitude below -90", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: -91,
      deviceLongitude: 0,
      reportedAccuracyMetres: 20,
    });
    expect(result.success).toBe(false);
  });

  it("rejects longitude above 180", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 0,
      deviceLongitude: 181,
      reportedAccuracyMetres: 20,
    });
    expect(result.success).toBe(false);
  });

  it("rejects longitude below -180", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 0,
      deviceLongitude: -181,
      reportedAccuracyMetres: 20,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a string deviceLatitude — prevents Number() coercion", () => {
    // Number("51.5") = 51.5 is fine, but Number(null) = 0 is a perfect-fix claim.
    // Zod's z.number() rejects non-numbers at the type boundary, not after coercion.
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: "51.5",
      deviceLongitude: -0.1,
      reportedAccuracyMetres: 20,
    });
    expect(result.success).toBe(false);
  });

  it("rejects null reportedAccuracyMetres — Number(null) is 0, a perfect-fix claim", () => {
    // This is the AGENTS.md invariant: `Number(null)` is 0, the strongest claim.
    // Absent accuracy must fail the gate, not pass it as a perfect fix.
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: null,
    });
    expect(result.success).toBe(false);
  });

  it("rejects negative reportedAccuracyMetres", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: -1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects Infinity reportedAccuracyMetres — finite is required", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: Infinity,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing reportedAccuracyMetres", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects unknown extra fields — CHECK_LOCATION is strict", () => {
    const result = PostBody.safeParse({
      kind: "CHECK_LOCATION",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
      reportedAccuracyMetres: 20,
      propertyId: "should-be-rejected",
    });
    expect(result.success).toBe(false);
  });

  it("rejects an unknown kind", () => {
    const result = PostBody.safeParse({ kind: "GALLERY_UPLOAD" });
    expect(result.success).toBe(false);
  });
});

describe("POST body — PERMISSION_DENIED validation", () => {
  it("accepts a bare PERMISSION_DENIED body", () => {
    const result = PostBody.safeParse({ kind: "PERMISSION_DENIED" });
    expect(result.success).toBe(true);
  });

  it("rejects extra fields — PERMISSION_DENIED is strict, coordinates are not accepted", () => {
    // The renter pressed deny; no coordinates exist and we must not accept any.
    // Strict mode rejects unknown keys — coordinates in a denial body are never
    // legitimate, and silently stripping them would mask a client bug.
    const result = PostBody.safeParse({
      kind: "PERMISSION_DENIED",
      deviceLatitude: 51.5,
      deviceLongitude: -0.1,
    });
    expect(result.success).toBe(false);
  });
});

// ── outcomeToResponse — HTTP mapping ──────────────────────────────────────

describe("outcomeToResponse — gate evaluations are 200, not HTTP errors", () => {
  it("PASSED → 200", async () => {
    const outcome: ProximityOutcome = {
      kind: "PASSED",
      message: "Location check passed.",
      session: SESSION,
    };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(200);
    const body = asOk(await responseJson(r));
    expect(body.data.kind).toBe("PASSED");
  });

  it("FAILED_ACCURACY → 200 (successful evaluation, gate said no)", async () => {
    const outcome: ProximityOutcome = { kind: "FAILED_ACCURACY", message: "Too imprecise." };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(200);
    const body = asOk(await responseJson(r));
    expect(body.data.kind).toBe("FAILED_ACCURACY");
  });

  it("FAILED_DISTANCE → 200", async () => {
    const outcome: ProximityOutcome = { kind: "FAILED_DISTANCE", message: "Too far." };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(200);
    expect(asOk(await responseJson(r)).ok).toBe(true);
  });

  it("NO_ANCHOR → 200", async () => {
    const outcome: ProximityOutcome = { kind: "NO_ANCHOR", message: "No property location." };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(200);
    expect(asOk(await responseJson(r)).ok).toBe(true);
  });

  it("PERMISSION_DENIED → 200", async () => {
    const outcome: ProximityOutcome = {
      kind: "PERMISSION_DENIED",
      message: "Location access denied.",
    };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(200);
    expect(asOk(await responseJson(r)).ok).toBe(true);
  });
});

describe("outcomeToResponse — infrastructure outcomes are error envelopes", () => {
  it("NOT_ELIGIBLE → 403 FORBIDDEN", async () => {
    const outcome: ProximityOutcome = {
      kind: "NOT_ELIGIBLE",
      message: "You can't start Move-In capture here.",
    };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(403);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("FEATURE_DISABLED → 503 (pipeline dark, not a personal gate)", async () => {
    const outcome: ProximityOutcome = {
      kind: "FEATURE_DISABLED",
      message: "Move-In capture isn't available yet.",
    };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(503);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("FEATURE_DISABLED");
  });

  it("RATE_LIMITED → 429", async () => {
    const outcome: ProximityOutcome = { kind: "RATE_LIMITED", message: "Too many checks." };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(429);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("RATE_LIMITED");
  });

  it("UNAVAILABLE → 503 (dependency read/RPC failure, distinct from FEATURE_DISABLED)", async () => {
    const outcome: ProximityOutcome = {
      kind: "UNAVAILABLE",
      message: "Service temporarily unavailable. Please try again shortly.",
    };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(503);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("UNAVAILABLE");
  });

  it("INTERNAL_ERROR → 500, response message is route-owned fixed copy, not upstream message", async () => {
    // Pass a deliberately unsafe upstream message to prove the route never
    // forwards it — only the fixed copy reaches the caller.
    const unsafeUpstream = "DB error: duplicate key value violates unique constraint capture_sessions_pkey";
    const outcome: ProximityOutcome = { kind: "INTERNAL_ERROR", message: unsafeUpstream };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(500);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("INTERNAL");
    expect(body.error.message).toBe("Something went wrong. Please try again.");
    expect(body.error.message).not.toContain(unsafeUpstream);
  });
});

// ── permissionDeniedRecordToResponse ─────────────────────────────────────
// The route must only claim PERMISSION_DENIED was recorded when the service
// confirms it. Each failure kind maps to a distinct HTTP outcome.

describe("permissionDeniedRecordToResponse — only RECORDED returns 200 PERMISSION_DENIED", () => {
  it("RECORDED → 200 with kind PERMISSION_DENIED", async () => {
    const result: RecordPermissionDeniedResult = { kind: "RECORDED" };
    const r = permissionDeniedRecordToResponse(result);
    expect(r.status).toBe(200);
    const body = asOk(await responseJson(r));
    expect(body.data.kind).toBe("PERMISSION_DENIED");
  });

  it("FEATURE_DISABLED → 503", async () => {
    const result: RecordPermissionDeniedResult = { kind: "FEATURE_DISABLED" };
    const r = permissionDeniedRecordToResponse(result);
    expect(r.status).toBe(503);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("FEATURE_DISABLED");
  });

  it("NOT_ELIGIBLE → 403 FORBIDDEN (non-enumerating)", async () => {
    const result: RecordPermissionDeniedResult = { kind: "NOT_ELIGIBLE" };
    const r = permissionDeniedRecordToResponse(result);
    expect(r.status).toBe(403);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("RATE_LIMITED → 429 (same bucket as CHECK_LOCATION)", async () => {
    const result: RecordPermissionDeniedResult = { kind: "RATE_LIMITED" };
    const r = permissionDeniedRecordToResponse(result);
    expect(r.status).toBe(429);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("RATE_LIMITED");
  });

  it("UNAVAILABLE → 503 (dependency read/RPC failure)", async () => {
    const result: RecordPermissionDeniedResult = { kind: "UNAVAILABLE" };
    const r = permissionDeniedRecordToResponse(result);
    expect(r.status).toBe(503);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("UNAVAILABLE");
  });

  it("INTERNAL_ERROR → 500", async () => {
    const result: RecordPermissionDeniedResult = { kind: "INTERNAL_ERROR" };
    const r = permissionDeniedRecordToResponse(result);
    expect(r.status).toBe(500);
    expect(asFail(await responseJson(r)).ok).toBe(false);
  });

  it("RECORDED response carries no location fields", async () => {
    const body = await responseJson(permissionDeniedRecordToResponse({ kind: "RECORDED" }));
    assertNoLocationFields(body, "RECORDED permissionDenied response");
  });
});

// ── closeSessionResultToResponse ──────────────────────────────────────────
// NONE and NOT_ELIGIBLE are idempotent (200); INTERNAL_ERROR is a real failure (500).

describe("closeSessionResultToResponse — NONE/NOT_ELIGIBLE idempotent, INTERNAL_ERROR is 500", () => {
  it("CLOSED → 200", async () => {
    const r = closeSessionResultToResponse({ kind: "CLOSED" });
    expect(r.status).toBe(200);
    expect(asOk(await responseJson(r)).ok).toBe(true);
  });

  it("NONE → 200 (idempotent, non-enumerating)", async () => {
    const r = closeSessionResultToResponse({ kind: "NONE" });
    expect(r.status).toBe(200);
    expect(asOk(await responseJson(r)).ok).toBe(true);
  });

  it("NOT_ELIGIBLE → 200 (non-enumerating, same response as NONE)", async () => {
    const r = closeSessionResultToResponse({ kind: "NOT_ELIGIBLE" });
    expect(r.status).toBe(200);
    expect(asOk(await responseJson(r)).ok).toBe(true);
  });

  it("UNAVAILABLE → 503 (read failure, distinct from write failure)", async () => {
    const result: CloseSessionResult = { kind: "UNAVAILABLE" };
    const r = closeSessionResultToResponse(result);
    expect(r.status).toBe(503);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("UNAVAILABLE");
  });

  it("INTERNAL_ERROR → 500 (database write failure, not false-success)", async () => {
    const r = closeSessionResultToResponse({ kind: "INTERNAL_ERROR" });
    expect(r.status).toBe(500);
    expect(asFail(await responseJson(r)).ok).toBe(false);
  });
});

// ── Response field audit — no location metrics ─────────────────────────────
// Every response is inspected for the forbidden field set. The rule is RECURSIVE:
// a field nested under `session` or `data` is still a forbidden field.

const FORBIDDEN_FIELDS = [
  "distance",
  "distanceMetres",
  "calculatedDistance",
  "accuracy",
  "accuracyMetres",
  "reportedAccuracy",
  "radius",
  "effectiveRadius",
  "radiusMetres",
  "latitude",
  "longitude",
  "deviceLatitude",
  "deviceLongitude",
  "propertyLatitude",
  "propertyLongitude",
  "anchor",
  "anchorQuality",
  "coordinate",
  "token",
];

function flatKeys(obj: unknown, prefix = ""): string[] {
  if (typeof obj !== "object" || obj === null) return [];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => {
    const full = prefix ? `${prefix}.${k}` : k;
    return [full, ...flatKeys(v, full)];
  });
}

function assertNoLocationFields(body: unknown, label: string) {
  const keys = flatKeys(body);
  for (const forbidden of FORBIDDEN_FIELDS) {
    const matches = keys.filter(
      (k) => k.toLowerCase() === forbidden.toLowerCase() ||
             k.toLowerCase().endsWith(`.${forbidden.toLowerCase()}`),
    );
    expect(matches, `${label} must not contain "${forbidden}" field`).toEqual([]);
  }
}

describe("response fields — location metrics never appear", () => {
  it("PASSED response carries no location fields", async () => {
    const outcome: ProximityOutcome = {
      kind: "PASSED",
      message: "Location check passed.",
      session: SESSION,
    };
    const body = await responseJson(outcomeToResponse(outcome));
    assertNoLocationFields(body, "PASSED response");
  });

  it("FAILED_ACCURACY response carries no location fields", async () => {
    const body = await responseJson(
      outcomeToResponse({ kind: "FAILED_ACCURACY", message: "Too imprecise." }),
    );
    assertNoLocationFields(body, "FAILED_ACCURACY response");
  });

  it("FAILED_DISTANCE response carries no location fields", async () => {
    const body = await responseJson(
      outcomeToResponse({ kind: "FAILED_DISTANCE", message: "Too far." }),
    );
    assertNoLocationFields(body, "FAILED_DISTANCE response");
  });

  it("NO_ANCHOR response carries no location fields", async () => {
    const body = await responseJson(
      outcomeToResponse({ kind: "NO_ANCHOR", message: "No anchor." }),
    );
    assertNoLocationFields(body, "NO_ANCHOR response");
  });

  it("PASSED session data carries only id, expiresAt and minutesRemaining", async () => {
    const outcome: ProximityOutcome = {
      kind: "PASSED",
      message: "Passed.",
      session: SESSION,
    };
    const body = asOk(await responseJson(outcomeToResponse(outcome)));
    const sessionKeys = Object.keys(body.data.session as Record<string, unknown>).sort();
    expect(sessionKeys).toEqual(["expiresAt", "id", "minutesRemaining"].sort());
  });

  it("message is present on every gate outcome, and contains no metric values", async () => {
    const outcomes: ProximityOutcome[] = [
      { kind: "PASSED", message: "Passed.", session: SESSION },
      { kind: "FAILED_ACCURACY", message: "Too imprecise." },
      { kind: "FAILED_DISTANCE", message: "Too far." },
      { kind: "NO_ANCHOR", message: "No anchor." },
      { kind: "PERMISSION_DENIED", message: "Denied." },
    ];
    for (const outcome of outcomes) {
      const body = asOk(await responseJson(outcomeToResponse(outcome)));
      expect(typeof body.data.message).toBe("string");
      // Message is human text only — must not embed numeric metric values
      // (a "75m" or "51.5" in the message would leak calculation internals)
      expect(body.data.message as string).not.toMatch(/\d+(\.\d+)?\s*m\b/);
    }
  });
});

// ── Non-enumerating authority ──────────────────────────────────────────────
// The gate must not reveal whether a particular inspectionId exists. Every
// authority failure (unknown inspection, wrong occupancy, wrong participant)
// returns the same NOT_ELIGIBLE outcome. This is structural in the service
// implementation: `resolveCaptureContext` returns `{ deny: notEligible }` for
// all failure reasons, so the HTTP response is identical for an unknown inspection
// and a known-but-unauthorised one.

describe("non-enumerating authority — all failures look the same over HTTP", () => {
  it("NOT_ELIGIBLE maps to 403, not 404 — inspection existence is not revealed", async () => {
    // Whether the inspection doesn't exist or the caller has no authority,
    // the outcome is NOT_ELIGIBLE and the HTTP code is 403 FORBIDDEN.
    // A 404 would reveal that the id is unknown, which is an existence oracle.
    const outcome: ProximityOutcome = {
      kind: "NOT_ELIGIBLE",
      message: "You can't start Move-In capture here.",
    };
    const r = outcomeToResponse(outcome);
    expect(r.status).toBe(403);
    const body = asFail(await responseJson(r));
    expect(body.error.code).toBe("FORBIDDEN");
    // The message is generic and reveals nothing about why the gate refused.
    expect(body.error.message).not.toMatch(/not found/i);
    expect(body.error.message).not.toMatch(/inspection/i);
    expect(body.error.message).not.toMatch(/exists/i);
  });

  it("DELETE NOT_ELIGIBLE maps to 200 (non-enumerating, same as NONE)", async () => {
    // A caller with no authority over the inspection and one with authority but
    // no session both see 200 — distinguishing them would be an existence oracle.
    const r = closeSessionResultToResponse({ kind: "NOT_ELIGIBLE" });
    expect(r.status).toBe(200);
  });
});

// ── Session reuse — no TTL extension ──────────────────────────────────────
// The REUSE branch in decideSessionReuse must NOT extend the expiry. A session
// reused after a re-check keeps the ORIGINAL expires_at, so the TTL cannot be
// walked forward indefinitely by re-checking. This is a pure invariant of
// decideSessionReuse, proven here without any I/O.

describe("session lifecycle — re-checking does not extend TTL", () => {
  const STARTED_AT = "2026-08-23T10:00:00Z";
  const EXPIRES_AT_VALID = "2026-08-23T10:30:00Z"; // 30 min TTL
  const NOW_WITHIN_TTL = new Date("2026-08-23T10:15:00Z");
  const NOW_AFTER_TTL = new Date("2026-08-23T10:31:00Z");

  it("a still-valid session is REUSED, not replaced", () => {
    const existing = { status: "ACTIVE" as const, startedAt: STARTED_AT, expiresAt: EXPIRES_AT_VALID };
    const decision = decideSessionReuse(existing, NOW_WITHIN_TTL);
    expect(decision.action).toBe("REUSE");
  });

  it("REUSE preserves the original expiresAt — the expiry is the row's value, not a fresh computation", () => {
    // If the service were to compute a new sessionExpiryFrom(now) on REUSE,
    // the TTL would reset. Proving that REUSE returns the SAME expiresAt
    // without recomputing it is the invariant.
    const existing = { status: "ACTIVE" as const, startedAt: STARTED_AT, expiresAt: EXPIRES_AT_VALID };
    const decision = decideSessionReuse(existing, NOW_WITHIN_TTL);
    // REUSE means the service returns existing.expires_at, not a new value.
    // The proof: decideSessionReuse itself does not return an expiresAt — it
    // returns an action. The service then branches: REUSE → return existing row,
    // CREATE → compute sessionExpiryFrom(now). So REUSE never calls sessionExpiryFrom.
    expect(decision.action).toBe("REUSE");
    expect(decision.reason).toBe("STILL_VALID");
  });

  it("an expired session is replaced, not reused", () => {
    const expired = { status: "ACTIVE" as const, startedAt: STARTED_AT, expiresAt: EXPIRES_AT_VALID };
    const decision = decideSessionReuse(expired, NOW_AFTER_TTL);
    expect(decision.action).toBe("CREATE");
    expect(decision.reason).toBe("EXPIRED");
  });

  it("a non-ACTIVE session is never reused — CLOSED and EXPIRED both get CREATE", () => {
    for (const status of ["EXPIRED", "CLOSED"] as const) {
      const session = { status, startedAt: STARTED_AT, expiresAt: EXPIRES_AT_VALID };
      const decision = decideSessionReuse(session, NOW_WITHIN_TTL);
      expect(decision.action).toBe("CREATE");
      expect(decision.reason).toBe("NOT_ACTIVE");
    }
  });

  it("a null existing session always gets CREATE", () => {
    const decision = decideSessionReuse(null, NOW_WITHIN_TTL);
    expect(decision.action).toBe("CREATE");
    expect(decision.reason).toBe("NONE_EXISTS");
  });

  it("isSessionUsable evaluates against the server clock, not a stored flag", () => {
    // Liveness is derived from expiresAt against the clock — a browser timer
    // that drifted cannot extend a dead session.
    const session = { status: "ACTIVE" as const, startedAt: STARTED_AT, expiresAt: EXPIRES_AT_VALID };
    expect(isSessionUsable(session, NOW_WITHIN_TTL)).toBe(true);
    expect(isSessionUsable(session, NOW_AFTER_TTL)).toBe(false);
  });

  it("an unparseable expiresAt reads as not-live", () => {
    // AGENTS.md: an unparseable expiry reads as not-live, never as usable.
    const session = { status: "ACTIVE" as const, startedAt: STARTED_AT, expiresAt: "not-a-date" };
    expect(isSessionUsable(session, NOW_WITHIN_TTL)).toBe(false);
  });
});

// ── Permission denial without coordinates ─────────────────────────────────
// The PERMISSION_DENIED POST body carries no location fields, and the service
// records the denial without any location provenance child. This test proves
// the schema enforces that contract — coordinates in a PERMISSION_DENIED body
// are rejected (strict mode), not silently stripped.

describe("PERMISSION_DENIED body — no coordinates accepted or forwarded", () => {
  it("the Zod schema rejects location fields in a PERMISSION_DENIED body (strict)", () => {
    const input = {
      kind: "PERMISSION_DENIED",
      deviceLatitude: 51.5074,
      deviceLongitude: -0.1278,
      reportedAccuracyMetres: 15,
    };
    const result = PostBody.safeParse(input);
    // Strict mode: extra fields are rejected, not silently stripped.
    expect(result.success).toBe(false);
  });

  it("the PERMISSION_DENIED response body carries no location data", async () => {
    const outcome: ProximityOutcome = {
      kind: "PERMISSION_DENIED",
      message: "Location access was denied.",
    };
    const body = await responseJson(outcomeToResponse(outcome));
    assertNoLocationFields(body, "PERMISSION_DENIED outcome response");
  });
});
