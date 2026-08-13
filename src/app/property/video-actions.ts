"use server";

// Room walkthrough video — the server-action surface.
//
// These are THIN WRAPPERS. They resolve who is calling from the request session
// and delegate to `@/lib/property/video-service`, which holds every security
// decision: actor resolution, room authority, capture-session validation,
// idempotency, object-path generation and the finalisation probe.
//
// The split is deliberate. It lets the integration test drive the REAL
// authorisation path with an explicit `userId` instead of reimplementing it, and
// a security path that exists twice is a security path that drifts.

import { supabaseServer } from "@/lib/supabase/server";
import {
  authorizeVideoUpload,
  finalizeVideo,
  readVideo,
} from "@/lib/property/video-service";
import type {
  PropertyVideoView,
  VideoFinalizeResult,
  VideoUploadResult,
} from "@/lib/property/video-service";

export type {
  PropertyVideoView,
  VideoFinalizeResult,
  VideoUploadResult,
} from "@/lib/property/video-service";

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

export async function requestPropertyVideoUpload(input: {
  inspectionId: string;
  inspectionRoomId: string;
  captureSessionId: string;
  idempotencyKey: string;
  recordingMimeType: string;
  clientCapturedAt?: string;
}): Promise<VideoUploadResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, code: "NOT_ELIGIBLE", message: "Please sign in first." };
  return authorizeVideoUpload(userId, input);
}

export async function finalizePropertyVideo(mediaId: string): Promise<VideoFinalizeResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, code: "NOT_ELIGIBLE", message: "Please sign in first." };
  return finalizeVideo(userId, mediaId);
}

export async function getPropertyVideo(mediaId: string): Promise<PropertyVideoView | null> {
  const userId = await currentUserId();
  if (!userId) return null;
  return readVideo(userId, mediaId);
}
