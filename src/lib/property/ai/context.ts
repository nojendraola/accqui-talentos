import "server-only";

// What the model may look at, chosen deterministically by the server.
//
// ── THE TWO RULES THAT SHAPE THIS FILE ─────────────────────────────────────
// 1. ONLY the requesting participant's own media. Even in a shared kitchen. A
//    candidate derived from Ola's footage, accepted by Sarah, would become a
//    finding reading "Documented by Sarah" over someone else's recording — which
//    silently breaks the first-hand rule the whole findings model rests on.
// 2. NEVER an original. Photos go in as the bounded analysis derivative, video
//    as the normalized ANALYSIS_VIDEO. The mock does not read bytes, but it must
//    exercise the same context shape a real provider will, or the shape is
//    unproven on the day it matters.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { MEDIA_PROCESSING_CONTRACT_VERSION } from "../media-processing/config";
import {
  PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
  PROPERTY_AI_CONTEXT_CONTRACT_VERSION,
  PROVIDER_INSTRUCTION_RULES,
} from "./contracts";
import { PROPERTY_CONDITION_TAXONOMY_VERSION } from "./taxonomy";
import type { AiMediaInput, RoomAnalysisContext } from "./types";

/** V1 ceilings. Five photos is a room; twenty is a bill. */
export const MAX_CONTEXT_PHOTOS = 5;
export const MAX_CONTEXT_VIDEOS = 1;

export interface RoomContextResult {
  context: RoomAnalysisContext;
  /** ref -> ORIGINAL media id. Persistence resolves output refs through this. */
  refToOriginalMediaId: ReadonlyMap<string, string>;
  /** SHA-256 of each selected ORIGINAL, for the fingerprint. */
  mediaHashes: readonly string[];
}

/**
 * Build one room's analysis context.
 *
 * Selection is `server_received_at DESC, id DESC` — newest first, id as a total
 * tie-break so two items committed in the same millisecond still order
 * deterministically. Newest was chosen over capture order because a renter who
 * retakes a photo has told us which one they think is right.
 *
 * No model chooses AI inputs.
 */
export async function buildRoomAnalysisContext(input: {
  inspectionRoomId: string;
  requestedByOccupancyId: string;
  roomScope: "SHARED" | "PRIVATE";
  subjectOccupancyId: string | null;
  imageEnabled: boolean;
  videoEnabled: boolean;
}): Promise<RoomContextResult | { error: "NO_ELIGIBLE_MEDIA" }> {
  const db = supabaseAdmin();

  const { data: room } = await db
    .from("inspection_rooms")
    .select("id, room_type_snapshot")
    .eq("id", input.inspectionRoomId)
    .maybeSingle();

  // Only READY evidence, only this room, only THIS occupancy's contributions.
  const { data: rows } = await db
    .from("property_media")
    .select(
      "id, media_type, status, sha256, server_received_at, analysis_object_path, derivative_status, room_scope_snapshot, subject_occupancy_id, property_occupancy_id",
    )
    .eq("inspection_room_id", input.inspectionRoomId)
    .eq("property_occupancy_id", input.requestedByOccupancyId)
    .eq("status", "READY")
    .order("server_received_at", { ascending: false })
    .order("id", { ascending: false });

  const all = rows ?? [];

  // Privacy re-asserted from the ROW, not from the request. A private-room item
  // must be pinned to the same subject the run is for.
  const eligible = all.filter((m) => {
    if (m.room_scope_snapshot !== input.roomScope) return false;
    if (input.roomScope === "PRIVATE" && m.subject_occupancy_id !== input.subjectOccupancyId) return false;
    return typeof m.sha256 === "string" && m.sha256.length === 64;
  });

  const media: AiMediaInput[] = [];
  const refToOriginalMediaId = new Map<string, string>();
  const mediaHashes: string[] = [];
  let next = 1;

  const push = (kind: AiMediaInput["kind"], objectPath: string, mediaId: string, sha: string) => {
    const ref = `m${next++}`;
    media.push({ ref, kind, objectPath, originalSha256: sha, originalMediaId: mediaId });
    refToOriginalMediaId.set(ref, mediaId);
    mediaHashes.push(sha);
  };

  if (input.imageEnabled) {
    const photos = eligible
      .filter((m) => m.media_type === "PHOTO")
      // The bounded analysis image, never the original. A photo whose derivative
      // failed or is missing is OMITTED rather than falling back to the full
      // original — the fallback would quietly hand a model the evidence itself.
      .filter((m) => m.derivative_status === "READY" && !!m.analysis_object_path)
      .slice(0, MAX_CONTEXT_PHOTOS);
    for (const p of photos) push("PHOTO_ANALYSIS", p.analysis_object_path!, p.id, p.sha256!);
  }

  if (input.videoEnabled) {
    const videoIds = eligible.filter((m) => m.media_type === "VIDEO").map((m) => m.id);
    if (videoIds.length > 0) {
      const { data: derivatives } = await db
        .from("property_media_derivatives")
        .select("media_id, object_path, status, derivative_type, processing_contract_version")
        .in("media_id", videoIds)
        .eq("derivative_type", "ANALYSIS_VIDEO")
        .eq("status", "READY")
        .eq("processing_contract_version", MEDIA_PROCESSING_CONTRACT_VERSION);

      const byMedia = new Map((derivatives ?? []).map((d) => [d.media_id, d]));
      const chosen = eligible
        .filter((m) => m.media_type === "VIDEO" && byMedia.has(m.id))
        .slice(0, MAX_CONTEXT_VIDEOS);
      for (const v of chosen) push("VIDEO_ANALYSIS", byMedia.get(v.id)!.object_path, v.id, v.sha256!);
    }
  }

  if (media.length === 0) return { error: "NO_ELIGIBLE_MEDIA" };

  return {
    context: {
      // The ONLY property fact a provider receives. Not the scope, not the
      // address, not who lives here.
      roomType: room?.room_type_snapshot ?? "room",
      media,
      taxonomyVersion: PROPERTY_CONDITION_TAXONOMY_VERSION,
      promptContractVersion: PROPERTY_AI_ANALYSIS_CONTRACT_VERSION,
      instructionRules: PROVIDER_INSTRUCTION_RULES,
    },
    refToOriginalMediaId,
    mediaHashes,
  };
}

export const CONTEXT_CONTRACT_VERSION = PROPERTY_AI_CONTEXT_CONTRACT_VERSION;
