import "server-only";

// The authority gate in front of the room AI view.
//
// ── WHY THIS IS NOT IN THE `"use server"` FILE ─────────────────────────────
// Everything exported from a `"use server"` module is a callable server action.
// `buildRoomAiView` takes an already-resolved occupancy, so exporting it there
// would let a browser pass someone else's occupancy id and read their private
// bedroom's AI review. The action resolves the session, this module proves the
// authority, and only then does the builder run. Same split as ai-service.ts.
//
// ── AND WHY IT REUSES THE EVIDENCE AUTHORITY PATH ──────────────────────────
// `resolveInspectionActorContext` + `authorizeRoomForEvidence` are the exact
// two calls `requestRoomAnalysisCore` makes. A second, hand-rolled version of
// "may this person see this room" would be a place for the two to disagree —
// and the one that drifts is always the read path, because nobody notices a
// read that returns too much.

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  authorizeRoomForEvidence,
  resolveInspectionActorContext,
} from "@/lib/property/media-authorization";
import { isUuid } from "@/lib/property/media";
import { buildRoomAiView, type RoomAiView } from "@/lib/property/ai-room-view";

/**
 * Resolve the caller, prove they may see this room, then build the view.
 *
 * Returns null — not an error shape — for every failure. Someone probing room
 * ids learns the same thing whether the room does not exist, belongs to another
 * property, or is a housemate's private bedroom.
 */
export async function getRoomAiViewCore(
  userId: string,
  inspectionId: string,
  inspectionRoomId: string,
): Promise<RoomAiView | null> {
  if (!isUuid(inspectionId) || !isUuid(inspectionRoomId)) return null;

  const resolved = await resolveInspectionActorContext(inspectionId, userId);
  if ("deny" in resolved) return null;
  const ctx = resolved.ctx;

  // Property ACTIVE + ENGLAND, inspection IN_PROGRESS, the room belongs to THIS
  // inspection, and private-room authority resolved from the temporal
  // assignment. Everything the write path checks.
  const authorized = await authorizeRoomForEvidence(ctx, inspectionRoomId);
  if ("deny" in authorized) return null;
  const room = authorized.room;

  const db = supabaseAdmin();
  const { data: roomRow } = await db
    .from("inspection_rooms")
    .select("status, display_name_snapshot")
    .eq("id", inspectionRoomId)
    .maybeSingle();
  if (!roomRow) return null;

  return buildRoomAiView({
    inspectionRoomId,
    // V1 analyses ONE participant's own media, even in a shared room — so the
    // view is scoped to the caller's own occupancy and a housemate's candidates
    // are unreachable rather than merely unrendered.
    requestedByOccupancyId: ctx.occupancyId,
    roomScope: room.scope,
    subjectOccupancyId: room.subjectOccupancyId,
    roomStatus: roomRow.status,
    viewerMayAct: true,
    displayName: roomRow.display_name_snapshot ?? "Room",
  });
}
