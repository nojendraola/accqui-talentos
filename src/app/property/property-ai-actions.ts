"use server";

// Room analysis — the server actions.
//
// Deliberately THIN. Each one does exactly two things: resolve who is calling
// from the session cookie, and hand off to `ai-service.ts`.
//
// ── WHY THE SPLIT ──────────────────────────────────────────────────────────
// Everything exported from a `"use server"` file is a callable server action.
// A core function that accepts an already-resolved actor therefore cannot live
// here — exporting it would let a browser call it with a forged actor and skip
// authorisation entirely. The service is a plain module for that reason, and the
// only thing that crosses this boundary is a user id this file obtained itself.
//
// Same shape as the photo and video paths, where the actions are wrappers over
// `video-service.ts`.

import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getRoomAiViewCore } from "@/lib/property/ai-room-view-service";
import { isAiBetaVisible } from "@/lib/property/ai-beta";
import type { RoomAiView } from "@/lib/property/ai-room-view";
import {
  aiDeny as deny,
  requestRoomAnalysisCore,
  listRoomAiObservationsCore,
  acceptAiObservationCore,
  rejectAiObservationCore,
  type RequestAnalysisResult,
  type AcceptResult,
  type AiObservationView,
  type AiRejection,
  type AiSafeReason,
} from "@/lib/property/ai-service";

// NOTE: no `export type { … }` here. Everything exported from a "use server"
// module is compiled into a callable action reference, and a re-exported TYPE
// becomes a runtime identifier that is not defined — a 500 on any page that
// imports from this file. Consumers import these types from the service modules
// directly. Caught by the dev preview page rendering a ReferenceError.

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

const notSignedIn = {
  ok: false as const,
  code: "NOT_ELIGIBLE" as AiRejection,
  reason: "NONRETRYABLE_FAILURE" as AiSafeReason,
  message: "Please sign in.",
};

/** Bucketed per user+inspection+room. Analysis is the only paid action here. */
const ANALYSE_RATE_WINDOW_SECONDS = 60;
const ANALYSE_RATE_MAX = 4;

export async function requestRoomAnalysis(
  inspectionId: string,
  inspectionRoomId: string,
): Promise<RequestAnalysisResult> {
  const userId = await currentUserId();
  if (!userId) return notSignedIn;

  // ── RATE LIMIT BEFORE ANY WORK ──
  // A double-tapped button must not become two dispatches. The fingerprint
  // already makes a duplicate run logically impossible, but that is a DATABASE
  // guarantee reached after real work; this stops the work happening at all.
  // Deliberately NOT applied to the read/poll path — polling must stay free.
  const db = supabaseAdmin();
  const { data: allowed, error: rlError } = await db.rpc("rate_limit_hit", {
    p_bucket: `property-ai:${userId}:${inspectionId}:${inspectionRoomId}`,
    p_window_seconds: ANALYSE_RATE_WINDOW_SECONDS,
    p_max: ANALYSE_RATE_MAX,
  });
  if (rlError || allowed === false) {
    // RATE_LIMITED, not PROVIDER_UNAVAILABLE. Throttling and a genuinely dead
    // provider used to be the same answer, so a renter who tapped twice was
    // told the feature was unavailable, and telemetry could not tell a busy
    // minute from an outage. `rlError` folds in here too — a limiter that is
    // failing outright is not a reason to let spend through.
    if (rlError) console.error("[property-ai] rate_limit_hit failed:", rlError.message);
    return deny("RATE_LIMITED");
  }

  return requestRoomAnalysisCore(userId, inspectionId, inspectionRoomId);
}

/**
 * The polling/read path. Safe DTO only, and never rate-limited — a renter
 * watching a room analyse must not be locked out of seeing the result.
 */
/**
 * Is the AI surface visible to the caller at all?
 *
 * Rendering-only. Every AI server action re-checks its own authority, so a
 * `true` here buys nothing a forged request could exploit.
 */
export async function isAiVisible(): Promise<boolean> {
  return isAiBetaVisible(await currentUserId());
}

export async function getRoomAiView(
  inspectionId: string,
  inspectionRoomId: string,
): Promise<RoomAiView | null> {
  const userId = await currentUserId();
  if (!userId) return null;
  return getRoomAiViewCore(userId, inspectionId, inspectionRoomId);
}

export async function listRoomAiObservations(
  inspectionId: string,
  inspectionRoomId: string,
): Promise<{ ok: true; observations: AiObservationView[] } | { ok: false; code: AiRejection }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, code: "NOT_ELIGIBLE" };
  return listRoomAiObservationsCore(userId, inspectionId, inspectionRoomId);
}

export async function acceptAiObservation(input: {
  observationId: string;
  approvedDescription: string;
  approvedCategory?: string;
  idempotencyKey: string;
}): Promise<AcceptResult> {
  const userId = await currentUserId();
  if (!userId) return notSignedIn;
  return acceptAiObservationCore(userId, input);
}

export async function rejectAiObservation(
  observationId: string,
): Promise<{ ok: true; alreadyReviewed: boolean } | { ok: false; code: AiRejection; message: string }> {
  const userId = await currentUserId();
  if (!userId) return notSignedIn;
  return rejectAiObservationCore(userId, observationId);
}
