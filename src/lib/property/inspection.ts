// Inspection domain: window policy, status machine, vocabularies.
//
// Pure module — no I/O, no Supabase, no React. Everything here is unit tested,
// because these are the rules that decide who may participate in what and when.
//
// Mirrors the CHECK constraints in migration 0029. Where a rule exists in both
// places, the database is the guarantee and this is the useful error message.

import type { IsoDate } from "./occupancy";

// ── Vocabularies ───────────────────────────────────────────────────────────

/** Phase 1 supports MOVE_IN only. MOVE_OUT/PERIODIC/REPAIR are not implemented. */
export const INSPECTION_TYPES = ["MOVE_IN"] as const;
export type InspectionType = (typeof INSPECTION_TYPES)[number];

export const INSPECTION_STATUSES = [
  "DRAFT",
  "READY",
  "IN_PROGRESS",
  "REVIEW",
  "COMPLETED",
  "CANCELLED",
] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];

export const PARTICIPANT_ROLES = ["LEAD", "CONTRIBUTOR"] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export const PARTICIPANT_STATUSES = [
  "ACTIVE",
  "SUBMITTED",
  "LEFT",
  "REVOKED",
] as const;
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number];

export const INSPECTION_ROOM_STATUSES = [
  "NOT_STARTED",
  "IN_PROGRESS",
  "NEEDS_REVIEW",
  "COMPLETE",
  "SKIPPED",
] as const;
export type InspectionRoomStatus = (typeof INSPECTION_ROOM_STATUSES)[number];

export function isInspectionType(v: unknown): v is InspectionType {
  return typeof v === "string" && (INSPECTION_TYPES as readonly string[]).includes(v);
}

export function isInspectionStatus(v: unknown): v is InspectionStatus {
  return typeof v === "string" && (INSPECTION_STATUSES as readonly string[]).includes(v);
}

// ── Window policy ──────────────────────────────────────────────────────────

/**
 * Default length of a Move-In inspection window.
 *
 * 14 days. Reasoning, stated so it can be argued with rather than inherited:
 * a move-in record is worth most in the first days of a tenancy, but a household
 * of three coordinating around work rarely finishes in one evening, and UK
 * deposit-scheme practice treats the opening inventory as an early-tenancy
 * document rather than a day-one one. Two weeks covers a realistic collaborative
 * pass with slack for a weekend, without leaving a collaboration window open long
 * enough to catch an unrelated future occupant.
 *
 * This is a PRODUCT default, not a security limit — the security limit is
 * MOVE_IN_INSPECTION_MAX_WINDOW_DAYS below.
 */
export const MOVE_IN_INSPECTION_WINDOW_DAYS = 14;

/**
 * Hard ceiling on any inspection window. **This one is a security limit.**
 *
 * The Prompt 0.2 blocker was an unbounded window: an inspection opened and never
 * closed overlapped every later occupancy, so a tenant arriving years afterwards
 * became eligible for the original move-in record. Both window ends are NOT NULL
 * and this ceiling is a database CHECK, so the failure mode cannot return by way
 * of a forgotten close or a generous caller.
 */
export const MOVE_IN_INSPECTION_MAX_WINDOW_DAYS = 90;

/** Shortest sensible window. Guards a typo, not an attack. */
export const MOVE_IN_INSPECTION_MIN_WINDOW_DAYS = 1;

export interface InspectionWindow {
  startsAt: Date;
  endsAt: Date;
}

export type WindowDecision =
  | { ok: true; window: InspectionWindow }
  | { ok: false; code: WindowRejection; reason: string };

export type WindowRejection =
  | "INVALID_DATES"
  | "END_BEFORE_START"
  | "WINDOW_TOO_SHORT"
  | "WINDOW_TOO_LONG";

const DAY_MS = 86_400_000;

/**
 * Build the default window from a start instant. The SERVER calls this; the
 * browser never supplies a window.
 */
export function defaultInspectionWindow(startsAt: Date): InspectionWindow {
  return {
    startsAt,
    endsAt: new Date(startsAt.getTime() + MOVE_IN_INSPECTION_WINDOW_DAYS * DAY_MS),
  };
}

/** Validate a window against the product default and the security ceiling. */
export function validateInspectionWindow(
  startsAt: Date,
  endsAt: Date,
): WindowDecision {
  if (
    !(startsAt instanceof Date) ||
    !(endsAt instanceof Date) ||
    Number.isNaN(startsAt.getTime()) ||
    Number.isNaN(endsAt.getTime())
  ) {
    return { ok: false, code: "INVALID_DATES", reason: "Those dates aren't valid." };
  }
  const span = endsAt.getTime() - startsAt.getTime();
  if (span <= 0) {
    return {
      ok: false,
      code: "END_BEFORE_START",
      reason: "The inspection must end after it starts.",
    };
  }
  if (span < MOVE_IN_INSPECTION_MIN_WINDOW_DAYS * DAY_MS) {
    return {
      ok: false,
      code: "WINDOW_TOO_SHORT",
      reason: "An inspection needs at least a day.",
    };
  }
  if (span > MOVE_IN_INSPECTION_MAX_WINDOW_DAYS * DAY_MS) {
    return {
      ok: false,
      code: "WINDOW_TOO_LONG",
      reason: `An inspection can't run longer than ${MOVE_IN_INSPECTION_MAX_WINDOW_DAYS} days.`,
    };
  }
  return { ok: true, window: { startsAt, endsAt } };
}

// ── Status machine ─────────────────────────────────────────────────────────

/**
 * The allowed transition graph. Deliberately TypeScript rather than a trigger
 * per edge: the graph is clearer read in one place, and the database still
 * refuses incoherent states (COMPLETED without completed_at, etc.) via CHECKs.
 *
 * Note what is absent: COMPLETED and CANCELLED are terminal. Reopening either
 * needs an explicit recovery mechanism that does not exist yet, and silently
 * allowing it would let a finished record be edited after the fact.
 */
const TRANSITIONS: Record<InspectionStatus, readonly InspectionStatus[]> = {
  DRAFT: ["READY", "CANCELLED"],
  READY: ["IN_PROGRESS", "DRAFT", "CANCELLED"],
  IN_PROGRESS: ["REVIEW", "CANCELLED"],
  REVIEW: ["COMPLETED", "IN_PROGRESS"],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransition(
  from: InspectionStatus,
  to: InspectionStatus,
): boolean {
  return (TRANSITIONS[from] ?? []).includes(to);
}

export function allowedTransitions(
  from: InspectionStatus,
): readonly InspectionStatus[] {
  return TRANSITIONS[from] ?? [];
}

export function isTerminalStatus(s: InspectionStatus): boolean {
  return s === "COMPLETED" || s === "CANCELLED";
}

/**
 * The statuses that make a MOVE_IN inspection LIVE — meaning it occupies the
 * one-live-per-property slot that 0029 enforces with a partial unique index:
 *
 *   where inspection_type = 'MOVE_IN'
 *     and status in ('DRAFT','READY','IN_PROGRESS','REVIEW')
 *
 * ── WHY THIS EXISTS RATHER THAN A LITERAL AT THE CALL SITE ─────────────────
 * It did not, and the two drifted. The hub resolver looked for DRAFT and
 * IN_PROGRESS only, so a record sitting in READY or REVIEW was invisible to it
 * — while still occupying the slot. The hub therefore offered "start a
 * Move-In Record", the insert hit 23505, and the property was bricked with no
 * route forward: not visible enough to resume, not absent enough to replace.
 * Measured on the founder's own record.
 *
 * DERIVED, never re-listed. Live is exactly "not terminal", so adding a status
 * to INSPECTION_STATUSES puts it here automatically — and the accompanying
 * test fails until 0029's index is widened to match, which is the only way the
 * database and this file can be made to disagree again.
 */
export const LIVE_MOVE_IN_STATUSES: readonly InspectionStatus[] =
  INSPECTION_STATUSES.filter((s) => !isTerminalStatus(s));

/** Does this status occupy the one-live-Move-In slot? */
export function isLiveMoveInStatus(s: InspectionStatus): boolean {
  return !isTerminalStatus(s);
}

/** Statuses in which room work may happen. */
export function acceptsRoomWork(s: InspectionStatus): boolean {
  return s === "IN_PROGRESS";
}

/**
 * Timestamps a transition must set, so the service cannot produce a row the
 * database will reject.
 */
export function timestampsForTransition(to: InspectionStatus, now: Date): {
  started_at?: string;
  completed_at?: string;
  cancelled_at?: string;
} {
  switch (to) {
    case "IN_PROGRESS":
      return { started_at: now.toISOString() };
    case "COMPLETED":
      return { completed_at: now.toISOString() };
    case "CANCELLED":
      return { cancelled_at: now.toISOString() };
    default:
      return {};
  }
}

// ── Room claim policy ──────────────────────────────────────────────────────

/**
 * How long a room claim survives without a heartbeat.
 *
 * A claim is coordination, not a lock: it exists so two housemates don't scan
 * the kitchen simultaneously. A crashed browser must not leave a room reading
 * "Sarah is scanning" forever, so it expires and anyone eligible can reclaim.
 * 15 minutes is long enough to survive a phone call and short enough that an
 * abandoned room frees up within one sitting.
 */
export const ROOM_CLAIM_TTL_MINUTES = 15;

export function claimExpiryFrom(now: Date): Date {
  return new Date(now.getTime() + ROOM_CLAIM_TTL_MINUTES * 60_000);
}

export function isClaimExpired(
  claimExpiresAt: string | Date | null,
  now: Date,
): boolean {
  if (claimExpiresAt === null) return true;
  const t =
    claimExpiresAt instanceof Date
      ? claimExpiresAt.getTime()
      : Date.parse(claimExpiresAt);
  if (Number.isNaN(t)) return true;
  return t <= now.getTime();
}

export interface ClaimState {
  assignedParticipantId: string | null;
  claimExpiresAt: string | Date | null;
}

export type ClaimDecision =
  | { ok: true; reason: "FREE" | "EXPIRED" | "ALREADY_YOURS" }
  | { ok: false; code: "HELD_BY_OTHER" | "NOT_ASSIGNED_OCCUPANT" | "ROOM_CLOSED"; reason: string };

/**
 * May this participant take the claim?
 *
 * Rules:
 *   - free, or the previous claim expired, or the participant already holds it → yes
 *   - held live by someone else → NO. A claim is never silently stolen; the
 *     holder releases it or it expires.
 *   - PRIVATE rooms additionally require the caller to be the temporally
 *     assigned occupant, which the caller establishes separately (see
 *     canClaimPrivateRoom in inspection-access.ts) and passes in.
 */
export function evaluateClaim(
  state: ClaimState,
  participantId: string,
  now: Date,
  opts: { roomStatus: InspectionRoomStatus; isAssignedOccupantIfPrivate: boolean; isPrivate: boolean },
): ClaimDecision {
  if (opts.roomStatus === "COMPLETE" || opts.roomStatus === "SKIPPED") {
    return { ok: false, code: "ROOM_CLOSED", reason: "That room is already finished." };
  }
  if (opts.isPrivate && !opts.isAssignedOccupantIfPrivate) {
    return {
      ok: false,
      code: "NOT_ASSIGNED_OCCUPANT",
      reason: "Only the person that room belongs to can start it.",
    };
  }
  if (state.assignedParticipantId === participantId) {
    return { ok: true, reason: "ALREADY_YOURS" };
  }
  if (state.assignedParticipantId === null) {
    return { ok: true, reason: "FREE" };
  }
  if (isClaimExpired(state.claimExpiresAt, now)) {
    return { ok: true, reason: "EXPIRED" };
  }
  return {
    ok: false,
    code: "HELD_BY_OTHER",
    reason: "Someone else is working on that room right now.",
  };
}

// ── Misc ───────────────────────────────────────────────────────────────────

export interface OccupancyPeriodLike {
  startsOn: IsoDate;
  endsOn: IsoDate | null;
}
