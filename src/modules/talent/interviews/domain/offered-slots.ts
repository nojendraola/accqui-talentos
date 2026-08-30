export interface OfferedSlot {
  /** ISO 8601 start time (UTC) after normalization. */
  start: string;
  durationMinutes: number;
}

export type NormalizeOfferedSlotsResult =
  | { ok: true; slots: OfferedSlot[] }
  | { ok: false; error: string };

/**
 * Validate and canonicalize the set of times an administrator offers.
 *
 * A single invalid time rejects the whole set. Duplicate start times retain
 * the last supplied duration, matching the established admin workflow.
 */
export function normalizeOfferedSlots(
  slots: readonly OfferedSlot[],
): NormalizeOfferedSlotsResult {
  const normalized: OfferedSlot[] = [];

  for (const slot of slots) {
    const date = new Date((slot?.start ?? "").trim());
    if (Number.isNaN(date.getTime())) {
      return {
        ok: false,
        error: "One of the slots has an invalid date and time.",
      };
    }

    const duration = Number(slot?.durationMinutes);
    normalized.push({
      start: date.toISOString(),
      durationMinutes:
        Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 30,
    });
  }

  const byStart = new Map(normalized.map((slot) => [slot.start, slot]));
  return {
    ok: true,
    slots: [...byStart.values()].sort((left, right) =>
      left.start < right.start ? -1 : left.start > right.start ? 1 : 0,
    ),
  };
}
