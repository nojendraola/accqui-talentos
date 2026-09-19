import type { OfferedSlot } from "./offered-slots";

const INTERVIEW_CAPABILITY_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export function canonicalInterviewCapabilityId(value: string): string | null {
  const token = value.trim().toLowerCase();
  return INTERVIEW_CAPABILITY_ID.test(token) && token !== NIL_UUID
    ? token
    : null;
}

export function isInterviewCapabilityId(value: string): boolean {
  return canonicalInterviewCapabilityId(value) !== null;
}

export type MatchOfferedInterviewSlotResult =
  | { ok: true; slot: OfferedSlot }
  | { ok: false; error: string };

/**
 * Resolve a candidate's requested instant against the server-stored offer set.
 * Comparison is by instant, so equivalent ISO offsets still match.
 */
export function matchOfferedInterviewSlot(
  offeredSlots: unknown,
  requestedStart: string,
): MatchOfferedInterviewSlotResult {
  const offered = Array.isArray(offeredSlots) ? offeredSlots : [];
  const requestedMs = new Date(requestedStart).getTime();
  const match = offered.find((candidate) => {
    if (!candidate) return false;
    const start = (candidate as { start?: unknown }).start;
    return new Date(start as string).getTime() === requestedMs;
  }) as { start: unknown; durationMinutes?: unknown } | undefined;

  if (!match || Number.isNaN(requestedMs)) {
    return {
      ok: false,
      error: "That time is no longer available. Please pick another.",
    };
  }

  const duration = match.durationMinutes;
  return {
    ok: true,
    slot: {
      start: new Date(match.start as string).toISOString(),
      durationMinutes:
        typeof duration === "number" &&
        Number.isFinite(duration) &&
        duration > 0
          ? Math.round(duration)
          : 30,
    },
  };
}
