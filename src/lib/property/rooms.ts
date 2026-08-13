// Property room vocabulary and scope rules.
//
// scope has NO DEFAULT anywhere — not in SQL, not here. An unclassified room
// must fail closed rather than silently become SHARED: defaulting would be a
// privacy bug wearing the costume of a convenience.
//
// Pure module: no I/O. Mirrors the CHECK constraints in migration 0027.

export const ROOM_SCOPES = ["SHARED", "PRIVATE"] as const;
export type RoomScope = (typeof ROOM_SCOPES)[number];

export const ROOM_TYPES = [
  "bedroom",
  "living_room",
  "kitchen",
  "bathroom",
  "wc",
  "hallway",
  "stairs",
  "landing",
  "dining_room",
  "study",
  "utility",
  "garage",
  "garden",
  "balcony",
  "storage",
  "other",
] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export function isRoomScope(value: unknown): value is RoomScope {
  return typeof value === "string" && (ROOM_SCOPES as readonly string[]).includes(value);
}

export function isRoomType(value: unknown): value is RoomType {
  return typeof value === "string" && (ROOM_TYPES as readonly string[]).includes(value);
}

export interface RoomDraft {
  roomType: string;
  displayName: string;
  scope: string;
  sequence?: number;
}

export type RoomValidation =
  | { ok: true; room: { roomType: RoomType; displayName: string; scope: RoomScope; sequence: number } }
  | { ok: false; reason: string };

const DISPLAY_NAME_MAX = 80;

/**
 * Validate a room before it reaches the database. Every failure is explicit —
 * there is no branch that infers a scope.
 */
export function validateRoomDraft(draft: RoomDraft): RoomValidation {
  const displayName = String(draft?.displayName ?? "").trim();
  if (displayName === "") {
    return { ok: false, reason: "A room needs a name." };
  }
  if (displayName.length > DISPLAY_NAME_MAX) {
    return { ok: false, reason: `Room names are limited to ${DISPLAY_NAME_MAX} characters.` };
  }
  if (!isRoomType(draft?.roomType)) {
    return { ok: false, reason: "Unrecognised room type." };
  }
  // No default. An absent or unrecognised scope is a refusal.
  if (!isRoomScope(draft?.scope)) {
    return { ok: false, reason: "Every room must be marked shared or private." };
  }

  const rawSeq = draft.sequence;
  const sequence =
    typeof rawSeq === "number" && Number.isFinite(rawSeq)
      ? Math.max(0, Math.min(999, Math.trunc(rawSeq)))
      : 0;

  return {
    ok: true,
    room: { roomType: draft.roomType, displayName, scope: draft.scope, sequence },
  };
}

/**
 * Only PRIVATE rooms may be assigned to an occupancy. The database enforces this
 * too (room_assignment_guard); this is the same rule stated where the server
 * action can give a useful message instead of a constraint violation.
 */
export function canAssignRoomToOccupancy(scope: RoomScope): boolean {
  return scope === "PRIVATE";
}
