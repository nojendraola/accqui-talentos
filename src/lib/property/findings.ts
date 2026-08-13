// Human-documented conditions. Pure module: no I/O, no AI, no media.
//
// ── WHAT A FINDING IS ──────────────────────────────────────────────────────
// A renter wrote down something they observed. It carries their authorship and
// nothing else's. Nothing in this file infers, scores, ranks or grades — a
// finding is an assertion, and the product's job is to record it faithfully, not
// to decide whether it is right.
//
// ── WHY THE TAXONOMY IS SHAPED THIS WAY ────────────────────────────────────
// Every category names what is VISIBLE, never what it means. "Mould-like
// marking", not "mould"; "crack or surface damage", not "structural crack". The
// renter is free to say whatever they like in their own description — that is
// their first-hand account. The CATEGORY is a filing label the product chooses
// the vocabulary for, and a label that reads as a diagnosis would put words in
// their mouth in a document that may end up in a deposit dispute.
//
// Deliberately absent: pest certainty, electrical/gas compliance, habitability,
// and every legal category. Those need evidence this product does not collect.

/** The V1 filing vocabulary. Mirrors the CHECK in 0035 exactly. */
export const FINDING_CATEGORIES = [
  "MOULD_LIKE_MARKING",
  "DAMP_OR_MOISTURE_MARKING",
  "WATER_STAIN",
  "CRACK_OR_SURFACE_DAMAGE",
  "PAINT_OR_PLASTER_DAMAGE",
  "CEILING_DAMAGE",
  "WALL_DAMAGE",
  "FLOOR_DAMAGE",
  "WINDOW_OR_DOOR_DAMAGE",
  "SEALANT_DAMAGE",
  "FIXTURE_OR_APPLIANCE_CONDITION",
  "GENERAL_CONDITION",
  "OTHER",
] as const;

export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

/** What a renter sees. Plain, cautious, and never a diagnosis. */
export const FINDING_CATEGORY_LABELS: Record<FindingCategory, string> = {
  MOULD_LIKE_MARKING: "Mould-like marking",
  DAMP_OR_MOISTURE_MARKING: "Damp or moisture marking",
  WATER_STAIN: "Water staining",
  CRACK_OR_SURFACE_DAMAGE: "Crack or surface damage",
  PAINT_OR_PLASTER_DAMAGE: "Paint or plaster damage",
  CEILING_DAMAGE: "Ceiling damage",
  WALL_DAMAGE: "Wall damage",
  FLOOR_DAMAGE: "Floor damage",
  WINDOW_OR_DOOR_DAMAGE: "Window or door damage",
  SEALANT_DAMAGE: "Sealant condition",
  FIXTURE_OR_APPLIANCE_CONDITION: "Fixture or appliance condition",
  GENERAL_CONDITION: "General condition",
  OTHER: "Something else",
};

export function isFindingCategory(value: unknown): value is FindingCategory {
  return typeof value === "string" && (FINDING_CATEGORIES as readonly string[]).includes(value);
}

export const FINDING_STATUSES = ["DOCUMENTED", "WITHDRAWN"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

/** V1 provenance. 0036 widens this to AI_ASSISTED when observations exist. */
export const FINDING_SOURCES = ["MANUAL"] as const;
export type FindingSource = (typeof FINDING_SOURCES)[number];

export const FINDING_DESCRIPTION_MIN = 3;
export const FINDING_DESCRIPTION_MAX = 2000;
export const FINDING_LOCATION_MAX = 300;
export const FINDING_IDEMPOTENCY_MIN = 8;
export const FINDING_IDEMPOTENCY_MAX = 128;

/**
 * Inspection states in which a renter may document a finding.
 *
 * IN_PROGRESS only, matching `CAPTURE_ELIGIBLE_INSPECTION_STATUSES` — and for
 * the same reason, which is worth restating because it is not obvious: REVIEW is
 * excluded not because documenting is unsafe there, but because it would make
 * "what was reviewed" a moving target. When review turns up a gap, the status
 * machine already allows REVIEW → IN_PROGRESS, and that is the correct move.
 *
 * DRAFT and READY have no room work under way; COMPLETED and CANCELLED are
 * terminal and must never accept new assertions.
 */
export const FINDING_ELIGIBLE_INSPECTION_STATUSES = ["IN_PROGRESS"] as const;

export function inspectionAllowsFindings(status: string): boolean {
  return (FINDING_ELIGIBLE_INSPECTION_STATUSES as readonly string[]).includes(status);
}

/** Participant states that may document. Mirrors the capture rule. */
export function participantAllowsFindings(status: string): boolean {
  return status === "ACTIVE";
}

export type FindingTextRejection =
  | "DESCRIPTION_REQUIRED"
  | "DESCRIPTION_TOO_LONG"
  | "LOCATION_TOO_LONG"
  | "CATEGORY_INVALID"
  | "IDEMPOTENCY_KEY_INVALID";

export interface NormalisedFindingText {
  description: string;
  locationDescription: string | null;
}

/**
 * Normalise and bound what the renter typed.
 *
 * Trims and collapses runs of whitespace, and nothing else. It does NOT rewrite
 * wording, soften claims, or run the AI cautious-language rules — those exist to
 * stop a MODEL overclaiming about someone's home. Applying them to a person's
 * own account would silently edit the renter, and the edited text is what would
 * end up in a report under their name.
 */
export function normaliseFindingText(input: {
  category: unknown;
  description: unknown;
  locationDescription?: unknown;
}): { ok: true; value: NormalisedFindingText } | { ok: false; code: FindingTextRejection } {
  if (!isFindingCategory(input.category)) return { ok: false, code: "CATEGORY_INVALID" };

  if (typeof input.description !== "string") return { ok: false, code: "DESCRIPTION_REQUIRED" };
  const description = input.description.replace(/\s+/g, " ").trim();
  if (description.length < FINDING_DESCRIPTION_MIN) return { ok: false, code: "DESCRIPTION_REQUIRED" };
  if (description.length > FINDING_DESCRIPTION_MAX) return { ok: false, code: "DESCRIPTION_TOO_LONG" };

  let locationDescription: string | null = null;
  if (input.locationDescription !== undefined && input.locationDescription !== null) {
    if (typeof input.locationDescription !== "string") return { ok: false, code: "LOCATION_TOO_LONG" };
    const loc = input.locationDescription.replace(/\s+/g, " ").trim();
    if (loc.length > FINDING_LOCATION_MAX) return { ok: false, code: "LOCATION_TOO_LONG" };
    locationDescription = loc.length > 0 ? loc : null;
  }

  return { ok: true, value: { description, locationDescription } };
}

export function isValidIdempotencyKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= FINDING_IDEMPOTENCY_MIN &&
    value.length <= FINDING_IDEMPOTENCY_MAX &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}

/**
 * The privacy facts a finding pins at insert.
 *
 * SERVER-DERIVED, always. The browser sends neither the scope nor the subject —
 * both are claims about whose evidence this is, and a client that could set them
 * could file a private-room finding as shared, or attribute one to another
 * occupant.
 */
export function deriveFindingPrivacy(
  roomScope: "SHARED" | "PRIVATE",
  actingOccupancyId: string,
): { roomScopeSnapshot: "SHARED" | "PRIVATE"; subjectOccupancyId: string | null } {
  return {
    roomScopeSnapshot: roomScope,
    // For a private room the documenter IS the subject — private-room authority
    // is checked separately and only the assigned occupancy gets that far.
    subjectOccupancyId: roomScope === "PRIVATE" ? actingOccupancyId : null,
  };
}

/** Only DOCUMENTED → WITHDRAWN. Mirrors `property_finding_guard()`. */
export function findingTransitionAllowed(from: string, to: string): boolean {
  return from === "DOCUMENTED" && to === "WITHDRAWN";
}

/**
 * Withdrawal is idempotent at the domain level.
 *
 * Withdrawing something already withdrawn is not an error — the caller's intent
 * is already satisfied, and returning a failure would make a double-tap look
 * like a bug to the renter.
 */
export function withdrawalOutcome(currentStatus: string): "WITHDRAW" | "ALREADY" | "ILLEGAL" {
  if (currentStatus === "WITHDRAWN") return "ALREADY";
  if (currentStatus === "DOCUMENTED") return "WITHDRAW";
  return "ILLEGAL";
}
