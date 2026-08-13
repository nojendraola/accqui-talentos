/**
 * Cost projection from MEASURED token usage.
 *
 * ── PRICING IS SUPPLIED, NEVER HARDCODED ───────────────────────────────────
 * The 7.4 spike could not extract Vertex pricing from the official tables (they
 * render client-side), so every figure quoted so far has carried an explicit
 * "unverified rate" caveat. Baking that rate into code would launder a caveat
 * into a constant. This module therefore REQUIRES a rate to be passed in, and
 * reports token counts alone when none is available.
 *
 * Thinking tokens are billed at the OUTPUT rate — every Vertex Gemini pricing
 * row reads "Text output (response and reasoning)" — and the spike measured them
 * at 76–84% of output, so they are counted, never dropped.
 */

export interface PricingPer1M {
  /** Where this rate came from, so a stale number is traceable. */
  source: string;
  /** Date the rate was read. */
  readAt: string;
  inputPer1M: number;
  /** Covers response AND reasoning tokens. */
  outputPer1M: number;
}

export interface UsageTotals {
  calls: number;
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
}

export interface Projection {
  perRoom: { promptTokens: number; outputTokens: number; thoughtsTokens: number; cost: number | null };
  perProperty: { rooms: number; cost: number | null };
  per100Inspections: number | null;
  per1000Inspections: number | null;
  pricing: PricingPer1M | null;
  note: string;
}

/**
 * @param roomsMeasured how many rooms the usage totals cover
 * @param roomsPerProperty typical inspection size; stated, not assumed silently
 * @param pricing null when no verified rate is available — the honest default
 */
export function project(
  usage: UsageTotals,
  roomsMeasured: number,
  roomsPerProperty: number,
  pricing: PricingPer1M | null,
): Projection {
  if (roomsMeasured <= 0) throw new Error("roomsMeasured must be > 0");

  const perRoom = {
    promptTokens: usage.promptTokens / roomsMeasured,
    outputTokens: usage.outputTokens / roomsMeasured,
    thoughtsTokens: usage.thoughtsTokens / roomsMeasured,
    cost: null as number | null,
  };

  if (pricing) {
    // Reasoning bills at the output rate, so it is summed with the answer.
    perRoom.cost =
      (perRoom.promptTokens / 1e6) * pricing.inputPer1M +
      ((perRoom.outputTokens + perRoom.thoughtsTokens) / 1e6) * pricing.outputPer1M;
  }

  const propertyCost = perRoom.cost === null ? null : perRoom.cost * roomsPerProperty;

  return {
    perRoom,
    perProperty: { rooms: roomsPerProperty, cost: propertyCost },
    per100Inspections: propertyCost === null ? null : propertyCost * 100,
    per1000Inspections: propertyCost === null ? null : propertyCost * 1000,
    pricing,
    note: pricing
      ? `rate from ${pricing.source} read ${pricing.readAt}`
      : "NO VERIFIED RATE SUPPLIED — token counts only, cost deliberately null",
  };
}

export function format(p: Projection): string {
  const money = (v: number | null) => (v === null ? "UNKNOWN" : `$${v.toFixed(4)}`);
  return [
    `per room     in=${Math.round(p.perRoom.promptTokens)} out=${Math.round(p.perRoom.outputTokens)} ` +
      `think=${Math.round(p.perRoom.thoughtsTokens)}  ${money(p.perRoom.cost)}`,
    `per property (${p.perProperty.rooms} rooms)  ${money(p.perProperty.cost)}`,
    `100 inspections    ${money(p.per100Inspections)}`,
    `1,000 inspections  ${money(p.per1000Inspections)}`,
    p.note,
  ].join("\n");
}
