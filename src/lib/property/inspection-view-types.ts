// Read-model TYPES for a Move-In Record, in a PLAIN module (deliberately NOT
// `server-only`) so a client component can import a type from here without
// dragging a service-role reader into the browser bundle.
//
// The functions that PRODUCE these shapes live in `inspection-view.ts`, which is
// `server-only`. A client component importing `type InspectionView` from that
// module would rely on the `type` import being erased before bundling; splitting
// the shapes out here makes the guarantee structural instead of resting on that
// erasure — the reader can never accidentally reach a browser.
//
// ── TWO PROJECTIONS OF ONE INSPECTION, ON PURPOSE ──────────────────────────
//   • InspectionView   — the WEB dashboard's rich shape: server-computed
//     progress, private-room labels ("Your room"/"Taken"), viewerCanManage.
//   • InspectionDetail — the `/v1` wire contract a generated Swift/Kotlin client
//     consumes. Narrower and privacy-deliberate: no address, no progress, no
//     server-computed "mine". It sends `viewerParticipantId` plus each room's
//     `assignedParticipantId` and lets the client match — the one place the
//     private-room boundary is easiest to get wrong if the server guesses.
// Both are produced from ONE authority (`resolveInspectionContext`); this file
// only names their shapes so `docs/api/v1/openapi.yaml` and the code agree.

import type {
  InspectionRoomStatus,
  InspectionStatus,
  InspectionType,
  ParticipantRole,
  ParticipantStatus,
} from "@/lib/property/inspection";
import type { InspectionProgress } from "@/lib/property/inspection-progress";
import type { RoomScope, RoomType } from "@/lib/property/rooms";

// ── Web dashboard projection (InspectionView) ──────────────────────────────

export interface InspectionRoomView {
  id: string;
  propertyRoomId: string;
  displayName: string;
  roomType: string;
  scope: "SHARED" | "PRIVATE";
  status: InspectionRoomStatus;
  /** Display label for the private room's occupant, or null for shared rooms. */
  assignedOccupantLabel: string | null;
  /** True when the VIEWER is the assigned occupant of this private room. */
  isYours: boolean;
  claimedByParticipantId: string | null;
  claimExpiresAt: string | null;
  skipReason: string | null;
  skipAcceptedAt: string | null;
  /**
   * Accepted (server-saved, READY) photo evidence for this room, or `null` when
   * not disclosed. SHARED rooms carry the household aggregate; a PRIVATE room's
   * count is `null` for anyone but its assigned occupant (non-disclosure, never
   * `0`). See `evidence-counts.ts` and the 2A.2 data-contract audit.
   */
  acceptedPhotoCount: number | null;
}

export interface InspectionParticipantView {
  id: string;
  occupancyId: string;
  role: ParticipantRole;
  status: ParticipantStatus;
  isYou: boolean;
}

export interface InspectionView {
  id: string;
  propertyId: string;
  propertyAddress: string;
  status: InspectionStatus;
  windowStartsAt: string;
  windowEndsAt: string;
  progress: InspectionProgress;
  roomWorkflowComplete: boolean;
  participants: InspectionParticipantView[];
  rooms: InspectionRoomView[];
  viewerParticipantId: string | null;
  viewerCanManage: boolean;
}

/**
 * The web read's outcome — the SAME explicit failure semantics as the native
 * `InspectionDetailOutcome` below. NOT_FOUND is a real absence or a caller with
 * no overlapping occupancy (deliberately indistinguishable); READ_FAILED is a
 * database fault. Keeping them apart is what stops a query failure being served
 * as an empty, 0%-progress record (a fabricated inspection) or reported as a 404
 * ("your move-in isn't there") when the truth is that a read broke.
 */
export type InspectionViewOutcome =
  | { ok: true; data: InspectionView }
  | { ok: false; reason: "NOT_FOUND" | "READ_FAILED" };

// ── /v1 wire projection (InspectionDetail) ─────────────────────────────────
// These MIRROR the schemas of the same name in docs/api/v1/openapi.yaml. A
// change here without the matching change there is exactly the drift the
// contract test guards.

export interface InspectionRoom {
  id: string;
  inspectionId: string;
  propertyRoomId: string;
  /** Snapshot of the room's name at inspection open — not the live room's. */
  displayName: string;
  roomType: RoomType;
  roomScope: RoomScope;
  status: InspectionRoomStatus;
  /** Who currently holds this room; `null` means unclaimed. */
  assignedParticipantId: string | null;
  claimExpiresAt: string | null;
  skipReason: string | null;
  /**
   * Accepted (server-saved, READY) photo evidence for this room, or `null` when
   * not disclosed to this viewer.
   *
   * SHARED rooms carry the HOUSEHOLD aggregate — every authorised participant's
   * accepted photos — so a shared room reads coherently no matter who captured
   * them. A PRIVATE room's count is returned ONLY to its assigned occupant; for
   * anyone else it is `null` (non-disclosure, deliberately distinct from `0`).
   * The server computes this; the client never aggregates. It is the ONLY
   * evidence fact on the wire — no uploader identity, timestamp, path or media id.
   * "Room workflow complete" and "photos saved" stay separate: a COMPLETE room
   * still reports its own count, and workflow completion never implies evidence.
   */
  acceptedPhotoCount: number | null;
}

export interface InspectionParticipant {
  id: string;
  inspectionId: string;
  occupancyId: string;
  role: ParticipantRole;
  status: ParticipantStatus;
}

export interface InspectionDetail {
  id: string;
  propertyId: string;
  inspectionType: InspectionType;
  status: InspectionStatus;
  /** The rules THIS inspection was opened under — stored per-inspection. */
  inspectionContractVersion: number;
  windowStartsAt: string;
  windowEndsAt: string;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  rooms: InspectionRoom[];
  participants: InspectionParticipant[];
  /** Which participant the caller is, or `null` if a past occupant reads it. */
  viewerParticipantId: string | null;
}

/**
 * NOT_FOUND covers both "no such inspection" and "not yours" — deliberately
 * indistinguishable, so the endpoint is not an existence oracle. READ_FAILED
 * means the database refused to answer; it is separated so the route says "we
 * broke" (retryable 500) rather than "it isn't there" (404), because telling
 * someone their move-in does not exist when the truth is a failed query is the
 * most alarming way this endpoint could be wrong.
 */
export type InspectionDetailOutcome =
  | { ok: true; data: InspectionDetail }
  | { ok: false; reason: "NOT_FOUND" | "READ_FAILED" };
