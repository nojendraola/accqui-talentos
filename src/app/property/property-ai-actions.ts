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
import {
  requestRoomAnalysisCore,
  listRoomAiObservationsCore,
  acceptAiObservationCore,
  rejectAiObservationCore,
  type RequestAnalysisResult,
  type AcceptResult,
  type AiObservationView,
  type AiRejection,
} from "@/lib/property/ai-service";

export type { AiObservationView, AiRejection, RequestAnalysisResult, AcceptResult };

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

const notSignedIn = { ok: false as const, code: "NOT_ELIGIBLE" as AiRejection, message: "Please sign in." };

export async function requestRoomAnalysis(
  inspectionId: string,
  inspectionRoomId: string,
): Promise<RequestAnalysisResult> {
  const userId = await currentUserId();
  if (!userId) return notSignedIn;
  return requestRoomAnalysisCore(userId, inspectionId, inspectionRoomId);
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
