// The controlled visual-condition vocabulary, and its mapping to findings.
//
// ── WHY THE AI VOCABULARY IS NOT THE FINDING VOCABULARY ────────────────────
// A renter filing their own observation may say "window or door damage" because
// they know which it was. A model looking at a frame does not, so it gets
// separate WINDOW_DAMAGE and DOOR_DAMAGE codes and they collapse on the way in.
// Keeping the two vocabularies separate means neither is bent to fit the other,
// and the mapping is one explicit table instead of string coincidence.
//
// Every code names what is VISIBLE, never what it means. `_LIKE` and "marking"
// are load-bearing: this text can end up in a deposit dispute, and a category
// that reads as a diagnosis puts a claim in the renter's mouth that no pixel
// supports.

import type { FindingCategory } from "../findings";

export const PROPERTY_CONDITION_TAXONOMY_VERSION = 1;

/** Copied verbatim from docs/architecture/findings-and-ai-implementation.md §7. */
export const AI_CATEGORIES = [
  "MOULD_LIKE_MARKING",
  "MOISTURE_OR_DAMP_LIKE_MARKING",
  "WATER_STAIN_LIKE",
  "PAINT_OR_PLASTER_DAMAGE",
  "CRACK_OR_SURFACE_DAMAGE",
  "CEILING_DAMAGE",
  "FLOOR_DAMAGE",
  "WINDOW_DAMAGE",
  "DOOR_DAMAGE",
  "SEALANT_DAMAGE",
  "FIXTURE_OR_APPLIANCE_CONDITION",
  "OTHER_VISIBLE_CONCERN",
] as const;

export type AiCategory = (typeof AI_CATEGORIES)[number];

export function isAiCategory(value: unknown): value is AiCategory {
  return typeof value === "string" && (AI_CATEGORIES as readonly string[]).includes(value);
}

/**
 * AI category -> finding category. Total over AI_CATEGORIES, by construction.
 *
 * An observation whose category cannot map here must never materialize a
 * finding; `mapToFindingCategory` returns null rather than guessing, and the
 * accept path refuses. WINDOW_DAMAGE and DOOR_DAMAGE both land on
 * WINDOW_OR_DOOR_DAMAGE — a deliberate many-to-one, not an oversight.
 */
const TO_FINDING: Record<AiCategory, FindingCategory> = {
  MOULD_LIKE_MARKING: "MOULD_LIKE_MARKING",
  MOISTURE_OR_DAMP_LIKE_MARKING: "DAMP_OR_MOISTURE_MARKING",
  WATER_STAIN_LIKE: "WATER_STAIN",
  PAINT_OR_PLASTER_DAMAGE: "PAINT_OR_PLASTER_DAMAGE",
  CRACK_OR_SURFACE_DAMAGE: "CRACK_OR_SURFACE_DAMAGE",
  CEILING_DAMAGE: "CEILING_DAMAGE",
  FLOOR_DAMAGE: "FLOOR_DAMAGE",
  WINDOW_DAMAGE: "WINDOW_OR_DOOR_DAMAGE",
  DOOR_DAMAGE: "WINDOW_OR_DOOR_DAMAGE",
  SEALANT_DAMAGE: "SEALANT_DAMAGE",
  FIXTURE_OR_APPLIANCE_CONDITION: "FIXTURE_OR_APPLIANCE_CONDITION",
  OTHER_VISIBLE_CONCERN: "OTHER",
};

export function mapToFindingCategory(value: unknown): FindingCategory | null {
  return isAiCategory(value) ? TO_FINDING[value] : null;
}

/** Renter-facing wording. Cautious by construction. */
export const AI_CATEGORY_LABELS: Record<AiCategory, string> = {
  MOULD_LIKE_MARKING: "Possible mould-like marking",
  MOISTURE_OR_DAMP_LIKE_MARKING: "Possible damp-like marking",
  WATER_STAIN_LIKE: "Possible water staining",
  PAINT_OR_PLASTER_DAMAGE: "Paint or plaster damage",
  CRACK_OR_SURFACE_DAMAGE: "Crack-like line or surface damage",
  CEILING_DAMAGE: "Ceiling damage",
  FLOOR_DAMAGE: "Floor damage",
  WINDOW_DAMAGE: "Window condition",
  DOOR_DAMAGE: "Door condition",
  SEALANT_DAMAGE: "Sealant condition",
  FIXTURE_OR_APPLIANCE_CONDITION: "Fixture or appliance condition",
  OTHER_VISIBLE_CONCERN: "Something else worth noting",
};
