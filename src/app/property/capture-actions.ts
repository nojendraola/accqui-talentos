"use server";

// The property proximity gate — cookie-backed server actions.
//
// Thin wrappers around `src/lib/property/capture-session-service.ts`, which
// contains the real logic. Each action resolves the cookie-backed userId and
// delegates. Bearer routes use the service module directly via withActor.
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
import { isCaptureEnabled } from "@/lib/property/capture-session";
import {
  verifyProximityForUser,
  recordPermissionDeniedForUser,
  getActiveCaptureSessionForUser,
  closeCaptureSessionForUser,
} from "@/lib/property/capture-session-service";
import type {
  CaptureSessionView,
  ProximityOutcome,
  VerifyProximityInput,
} from "@/lib/property/capture-contracts";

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

  return verifyProximityForUser(input, userId);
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
  const result = await recordPermissionDeniedForUser(inspectionId, userId);
  return { ok: result.kind === "RECORDED" };
}

/**
 * Current usable session for this participant, or null.
 *
 * Expiry is evaluated against the SERVER clock at read time, so a browser timer
 * drifting or being tampered with cannot keep a dead session alive.
 *
 * UNAVAILABLE is intentionally collapsed to null here — the cookie-backed UI
 * surface has no 503 path. Unavailability is indistinguishable from no session,
 * which is the safe failure mode (the user re-checks location). Bearer routes
 * use getActiveCaptureSessionForUser directly for the full tagged result.
 */
export async function getActiveCaptureSession(
  inspectionId: string,
): Promise<CaptureSessionView | null> {
  if (!isCaptureEnabled()) return null;
  const userId = await currentUserId();
  if (!userId) return null;
  const result = await getActiveCaptureSessionForUser(inspectionId, userId);
  return result.kind === "ACTIVE" ? result.session : null;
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
  const result = await closeCaptureSessionForUser(inspectionId, userId);
  return { ok: result.kind === "CLOSED" || result.kind === "NONE" };
}
