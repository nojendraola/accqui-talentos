// Shared evidence authorization. SERVER-ONLY — never import from a client
// component.
//
// ── WHY THIS IS ONE MODULE AND NOT TWO ─────────────────────────────────────
// Photo and video are the same evidence system with different bytes. Copying
// the actor resolution, room authority and session checks into a second file so
// video could have "its own" version would create two security surfaces that
// drift, and the newer one always drifts toward being the weaker one. When the
// Prompt 4.1 ordering bug was fixed, it had to be fixed in exactly one place;
// that property is worth preserving.
//
// Everything here runs on the service role, which BYPASSES RLS, so a missing
// check is a missing boundary. Nothing in this module returns data to a caller —
// it returns decisions.

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  resolveInspectionActor,
  type ActorOccupancy,
  type ActorParticipant,
} from "./inspection-actor";
import { isOccupancyAssignedToPrivateRoomAtInspection } from "./inspection-access";
import {
  inspectionAllowsCapture,
  isSessionUsable,
  participantAllowsCapture,
} from "./capture-session";
import { isUuid, type RoomScope } from "./media";
import type { InspectionStatus } from "./inspection";
import type { OccupancyStatus } from "./occupancy";

export interface ActorContext {
  userId: string;
  propertyId: string;
  inspectionId: string;
  participantId: string;
  occupancyId: string;
  inspectionStatus: InspectionStatus;
  windowStartsOn: string;
  windowEndsOn: string;
}

export interface RoomContext {
  inspectionRoomId: string;
  propertyRoomId: string;
  scope: RoomScope;
  /** Derived server-side. The browser never supplies this. */
  subjectOccupancyId: string | null;
}

export interface SessionContext {
  id: string;
  startedAt: string;
  expiresAt: string;
}

export type AuthorizationDenial =
  | "NOT_ELIGIBLE"
  | "ROOM_NOT_PERMITTED"
  | "SESSION_EXPIRED"
  | "BAD_REQUEST";

/**
 * Bind the caller to the EXACT participant and occupancy for this inspection.
 *
 * Never `getPropertyAuthority()`: that helper picks one occupancy (active, else
 * most recent), which is right for property-level questions and wrong for
 * evidence, because a person can occupy one property in two separate periods.
 * Here the inspection's own participant row selects the occupancy, and anything
 * ambiguous fails closed.
 */
export async function resolveInspectionActorContext(
  inspectionId: string,
  userId: string,
): Promise<{ ctx: ActorContext } | { deny: AuthorizationDenial }> {
  if (!isUuid(inspectionId)) return { deny: "NOT_ELIGIBLE" };
  const db = supabaseAdmin();

  const { data: inspection } = await db
    .from("property_inspections")
    .select("id, property_id, status, window_starts_at, window_ends_at")
    .eq("id", inspectionId)
    .maybeSingle();
  if (!inspection) return { deny: "NOT_ELIGIBLE" };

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

  const occupancies: ActorOccupancy[] = (occRows ?? []).map((o) => ({
    id: o.id,
    propertyId: o.property_id,
    userId: o.user_id,
    status: o.status as OccupancyStatus,
    startsOn: o.starts_on,
    endsOn: o.ends_on,
  }));
  const participants: ActorParticipant[] = (partRows ?? []).map((p) => ({
    id: p.id,
    inspectionId: p.inspection_id,
    propertyId: p.property_id,
    propertyOccupancyId: p.property_occupancy_id,
    status: p.status,
  }));

  const windowStartsOn = new Date(inspection.window_starts_at).toISOString().slice(0, 10);
  const windowEndsOn = new Date(Date.parse(inspection.window_ends_at) - 1)
    .toISOString()
    .slice(0, 10);

  const resolved = resolveInspectionActor(occupancies, participants, {
    id: inspection.id,
    propertyId: inspection.property_id,
    status: inspection.status as InspectionStatus,
    windowStartsOn,
    windowEndsOn,
  });
  if (!resolved.ok) return { deny: "NOT_ELIGIBLE" };
  if (!participantAllowsCapture(resolved.participant.status)) return { deny: "NOT_ELIGIBLE" };

  return {
    ctx: {
      userId,
      propertyId: inspection.property_id,
      inspectionId: inspection.id,
      participantId: resolved.participant.id,
      occupancyId: resolved.occupancy.id,
      inspectionStatus: inspection.status as InspectionStatus,
      windowStartsOn,
      windowEndsOn,
    },
  };
}

/**
 * Re-run every condition that must hold for THIS participant to persist evidence
 * into THIS room, right now. Identical for photo and video.
 *
 * Which changes block a save, decided deliberately:
 *   inspection no longer IN_PROGRESS  → BLOCK
 *   participant revoked / left        → BLOCK
 *   property archived / not England   → BLOCK
 *   private-room assignment invalid   → BLOCK (this is the privacy boundary)
 *   room claim expired                → ALLOW. A claim is coordination with a
 *                                       TTL, never an evidence right; losing one
 *                                       mid-walkthrough must not destroy work
 *                                       somebody just did.
 */
export async function authorizeRoomForEvidence(
  ctx: ActorContext,
  inspectionRoomId: string,
): Promise<{ room: RoomContext } | { deny: AuthorizationDenial }> {
  if (!isUuid(inspectionRoomId)) return { deny: "BAD_REQUEST" };
  const db = supabaseAdmin();

  if (!inspectionAllowsCapture(ctx.inspectionStatus)) return { deny: "NOT_ELIGIBLE" };

  const { data: property } = await db
    .from("properties")
    .select("id, status, jurisdiction")
    .eq("id", ctx.propertyId)
    .maybeSingle();
  if (!property || property.status !== "ACTIVE" || property.jurisdiction !== "ENGLAND") {
    return { deny: "NOT_ELIGIBLE" };
  }

  const { data: room } = await db
    .from("inspection_rooms")
    .select("id, inspection_id, property_id, property_room_id, room_scope")
    .eq("id", inspectionRoomId)
    .maybeSingle();
  // A room id from another inspection is a lookup that fails, never an
  // assertion we act on.
  if (!room || room.inspection_id !== ctx.inspectionId || room.property_id !== ctx.propertyId) {
    return { deny: "ROOM_NOT_PERMITTED" };
  }

  const scope = room.room_scope as RoomScope;

  if (scope === "PRIVATE") {
    const { data: assignments } = await db
      .from("room_occupancy_assignments")
      .select("room_id, property_occupancy_id, starts_on, ends_on")
      .eq("room_id", room.property_room_id);

    const allowed = isOccupancyAssignedToPrivateRoomAtInspection(
      ctx.occupancyId,
      room.property_room_id,
      (assignments ?? []).map((a) => ({
        roomId: a.room_id,
        propertyOccupancyId: a.property_occupancy_id,
        startsOn: a.starts_on,
        endsOn: a.ends_on,
      })),
      { windowStartsOn: ctx.windowStartsOn, windowEndsOn: ctx.windowEndsOn },
    );
    if (!allowed) return { deny: "ROOM_NOT_PERMITTED" };

    return {
      room: {
        inspectionRoomId: room.id,
        propertyRoomId: room.property_room_id,
        scope,
        subjectOccupancyId: ctx.occupancyId,
      },
    };
  }

  return {
    room: {
      inspectionRoomId: room.id,
      propertyRoomId: room.property_room_id,
      scope: "SHARED",
      subjectOccupancyId: null,
    },
  };
}

/**
 * The capture session must belong to THIS participant AND THIS inspection, and
 * be live by the SERVER clock.
 *
 * The composite FKs make a mismatched pairing unrepresentable at insert; this
 * gives an honest refusal before we get that far, and is the only place the
 * session's remaining life is judged for authorisation.
 */
export async function authorizeCaptureSession(
  ctx: ActorContext,
  captureSessionId: string,
  now: Date,
): Promise<{ session: SessionContext } | { deny: AuthorizationDenial }> {
  if (!isUuid(captureSessionId)) return { deny: "BAD_REQUEST" };
  const db = supabaseAdmin();

  const { data: session } = await db
    .from("capture_sessions")
    .select("id, inspection_id, inspection_participant_id, status, started_at, expires_at")
    .eq("id", captureSessionId)
    .maybeSingle();

  if (
    !session ||
    session.inspection_id !== ctx.inspectionId ||
    session.inspection_participant_id !== ctx.participantId ||
    !isSessionUsable(
      {
        status: session.status as "ACTIVE",
        startedAt: session.started_at,
        expiresAt: session.expires_at,
      },
      now,
    )
  ) {
    return { deny: "SESSION_EXPIRED" };
  }

  return {
    session: {
      id: session.id,
      startedAt: session.started_at,
      expiresAt: session.expires_at,
    },
  };
}
