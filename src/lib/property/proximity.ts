// The property proximity gate — configuration and the server-authoritative
// decision. Pure module: no I/O, no Supabase, no browser APIs.
//
// ── WHAT PASSING MEANS, AND WHAT IT DOES NOT ───────────────────────────────
// A PROXIMITY_PASSED result means exactly one thing: the device location the
// browser reported satisfied Accqui's configured proximity rule at that moment.
//
// It does NOT mean the person is who they say they are, that a tenancy is real,
// that they are entitled to a particular room, or that any property condition
// has been established. The input is client-supplied and a determined user can
// lie to it. Every name and message in this file is chosen to keep those ideas
// apart, because conflating them is how an evidence product starts overclaiming.

import { calculateDistanceMetres, isValidLatitude, isValidLongitude } from "./geo";

// ── Configuration ──────────────────────────────────────────────────────────
// Centralised so changing the gate is one deliberate edit, not a hunt for magic
// numbers. Mirrored by CHECK constraints in migration 0030 where the database
// can hold the line independently.

/**
 * Base radius, metres. The distance we would accept from a perfect anchor and a
 * perfect fix. 75m is roughly "this building and its immediate curtilage" in
 * dense English housing — big enough to cover a terrace's back garden or a
 * block's entrance, small enough that the neighbouring street is outside.
 */
export const MOVE_IN_GEOFENCE_BASE_RADIUS_METRES = 75;

/**
 * Worst reported device accuracy we will still act on. Beyond this the fix says
 * so little that "you are near the property" would be an unsupported claim, so
 * the attempt fails on ACCURACY rather than being silently folded into distance.
 * 100m admits most indoor phone fixes while excluding pure cell-tower estimates.
 */
export const MOVE_IN_MAX_LOCATION_ACCURACY_METRES = 100;

/**
 * Hard ceiling on the computed effective radius, whatever the inputs. Without
 * it, a poor fix plus an imprecise anchor would inflate the accepted radius
 * until the check meant nothing. This is the backstop that keeps a proximity
 * check from quietly becoming a neighbourhood check.
 */
export const MOVE_IN_MAX_EFFECTIVE_RADIUS_METRES = 150;

/**
 * How long a capture session stays valid after one successful check.
 *
 * 30 minutes. Long enough to walk a whole property room by room without
 * re-checking at every doorway; short enough that one check at the front door
 * does not hand out capture authority for the rest of the day. Session validity
 * is always re-read server-side — never trusted from a browser timer.
 */
export const MOVE_IN_CAPTURE_SESSION_TTL_MINUTES = 30;

/**
 * Bumped whenever the decision rule changes. Persisted on every attempt so an
 * old decision stays interpretable under the rule that actually produced it,
 * instead of being re-read under today's.
 */
export const PROXIMITY_ALGORITHM_VERSION = 1;

/**
 * Widest accuracy the provenance columns can hold — both are `numeric(8,2)`.
 *
 * Browsers do occasionally report absurd figures (an IP-derived fallback can
 * claim hundreds of kilometres). Such a value is not a finer claim, it is "I
 * have no idea", and the gate has already refused it on ACCURACY long before we
 * get here. Clamping is what keeps that refusal RECORDABLE: an unclamped value
 * raises 22003 numeric overflow on insert, which loses the entire attempt row
 * and downgrades a precise "your location fix was too vague" into a generic
 * "something went wrong" — throwing away the one number that explains it.
 */
export const MAX_RECORDABLE_ACCURACY_METRES = 999_999.99;

/**
 * Accuracy as it should be STORED: a usable, non-negative, representable number,
 * or null when the input is not a number at all.
 *
 * Both the decision row and its deny-all provenance child must use THIS value,
 * not the raw input — `capture_location_agrees_with_attempt()` requires the two
 * to be exactly equal, so clamping one and not the other would make the child
 * unwritable.
 */
export function recordableAccuracyMetres(value: unknown): number | null {
  const n = parseReportedAccuracy(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(n, MAX_RECORDABLE_ACCURACY_METRES);
}

/**
 * Read a client-supplied accuracy WITHOUT `Number()`'s empty-value coercion.
 *
 * `Number(null)`, `Number("")`, `Number(false)` and `Number([])` are all 0 —
 * which reads as a PERFECT fix, the strongest claim the field can make. Coercing
 * here would let a request that said NOTHING about its accuracy be recorded as
 * having the best possible one, and `decideProximity`'s own INVALID_FIX check
 * would never see it because 0 is a finite non-negative number.
 *
 * Anything that is not genuinely a number becomes NaN, which that check refuses.
 */
export function parseReportedAccuracy(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return Number.NaN;
}

/** Feature flag. Dark by default; the server action refuses when unset. */
export const CAPTURE_FLAG_ENV = "PROPERTY_MOVE_IN_CAPTURE_ENABLED";

// ── Anchor quality ─────────────────────────────────────────────────────────

/** Matches the live CHECK on property_address_anchors.coordinate_quality. */
export const ANCHOR_QUALITIES = [
  "ROOFTOP",
  "APPROXIMATE",
  "POSTCODE_CENTROID",
  "NONE",
] as const;
export type AnchorQuality = (typeof ANCHOR_QUALITIES)[number];

/**
 * Metres of uncertainty each anchor grade contributes to the effective radius.
 *
 * POSTCODE_CENTROID is deliberately NOT given a number — it is REFUSED outright
 * (see anchorUsability). A postcode centroid can sit well over 100m from the
 * actual door, so accepting one would turn this into a check that the renter is
 * somewhere in the neighbourhood. That is not the claim we want to be able to
 * make, and inflating the radius to cover it would be inventing precision we do
 * not have.
 *
 * The address provider currently only ever produces APPROXIMATE or NONE, so
 * ROOFTOP is here for when the anchor source improves, not as a present claim.
 */
const ANCHOR_UNCERTAINTY_METRES: Record<AnchorQuality, number> = {
  ROOFTOP: 0,
  APPROXIMATE: 25,
  POSTCODE_CENTROID: 0, // unused — refused before it reaches the formula
  NONE: 0, // unused — refused
};

export type AnchorUsability =
  | { usable: true; uncertaintyMetres: number }
  | { usable: false; reason: "NO_COORDINATE" | "TOO_IMPRECISE" };

export function anchorUsability(quality: AnchorQuality): AnchorUsability {
  if (quality === "NONE") return { usable: false, reason: "NO_COORDINATE" };
  if (quality === "POSTCODE_CENTROID") {
    return { usable: false, reason: "TOO_IMPRECISE" };
  }
  return { usable: true, uncertaintyMetres: ANCHOR_UNCERTAINTY_METRES[quality] };
}

// ── Result vocabulary ──────────────────────────────────────────────────────
// Mirrored by the CHECK on capture_gate_attempts.result in 0030.

export const PROXIMITY_RESULTS = [
  "PROXIMITY_PASSED",
  "PROXIMITY_FAILED_DISTANCE",
  "PROXIMITY_FAILED_ACCURACY",
  "PROXIMITY_PERMISSION_DENIED",
  "PROXIMITY_NO_PROPERTY_ANCHOR",
  "PROXIMITY_SESSION_EXPIRED",
] as const;
export type ProximityResult = (typeof PROXIMITY_RESULTS)[number];

export interface ProximityInput {
  deviceLatitude: number;
  deviceLongitude: number;
  reportedAccuracyMetres: number;
  propertyLatitude: number | null;
  propertyLongitude: number | null;
  anchorQuality: AnchorQuality;
}

export interface ProximityDecision {
  result: ProximityResult;
  /** Null when no distance was computed (no anchor, or bad input). */
  distanceMetres: number | null;
  /** Null when the decision never got as far as computing a radius. */
  effectiveRadiusMetres: number | null;
  algorithmVersion: number;
  /** Internal diagnostic. NEVER shown to a renter. */
  reason: string;
}

/**
 * The effective radius.
 *
 *   effective = min(
 *     base
 *       + min(reportedAccuracy, MAX_LOCATION_ACCURACY)
 *       + anchorUncertainty,
 *     MAX_EFFECTIVE_RADIUS
 *   )
 *
 * Each term earns its place: `base` is what we would accept from a perfect fix;
 * the accuracy term stops a merely-imprecise fix reading as "somewhere else";
 * the anchor term admits that our idea of where the property IS also carries
 * error. The outer cap is what stops those three compounding into a radius that
 * would accept half a postcode.
 *
 * The accuracy term is clamped even though a fix worse than the maximum is
 * already refused — belt and braces, so a future change to the accuracy gate
 * cannot silently widen this.
 */
export function effectiveRadiusMetres(
  reportedAccuracyMetres: number,
  anchorUncertaintyMetres: number,
): number {
  const accuracyTerm = Math.min(
    Math.max(0, reportedAccuracyMetres),
    MOVE_IN_MAX_LOCATION_ACCURACY_METRES,
  );
  const raw =
    MOVE_IN_GEOFENCE_BASE_RADIUS_METRES +
    accuracyTerm +
    Math.max(0, anchorUncertaintyMetres);
  return Math.min(raw, MOVE_IN_MAX_EFFECTIVE_RADIUS_METRES);
}

/**
 * The decision. SERVER-AUTHORITATIVE — the browser may show progress, but it
 * never computes this.
 *
 * ORDER MATTERS: accuracy is evaluated BEFORE distance. A renter standing in
 * their own hallway in a dense terrace often has a 60-80m fix; telling them
 * "you appear to be away from the property" would be both wrong and unhelpful,
 * where "your position is too imprecise" is true and actionable.
 */
export function decideProximity(input: ProximityInput): ProximityDecision {
  const base = {
    algorithmVersion: PROXIMITY_ALGORITHM_VERSION,
    distanceMetres: null,
    effectiveRadiusMetres: null,
  };

  // 1. Do we know where the property is? Nothing else matters if not.
  const usability = anchorUsability(input.anchorQuality);
  if (
    !usability.usable ||
    !isValidLatitude(input.propertyLatitude) ||
    !isValidLongitude(input.propertyLongitude)
  ) {
    return {
      ...base,
      result: "PROXIMITY_NO_PROPERTY_ANCHOR",
      reason: !usability.usable ? usability.reason : "ANCHOR_COORDINATE_INVALID",
    };
  }

  // 2. Is the device fix usable at all? Reject junk before trusting a number.
  if (
    !isValidLatitude(input.deviceLatitude) ||
    !isValidLongitude(input.deviceLongitude) ||
    typeof input.reportedAccuracyMetres !== "number" ||
    !Number.isFinite(input.reportedAccuracyMetres) ||
    input.reportedAccuracyMetres < 0
  ) {
    return { ...base, result: "PROXIMITY_FAILED_ACCURACY", reason: "INVALID_FIX" };
  }

  // 3. ACCURACY BEFORE DISTANCE.
  if (input.reportedAccuracyMetres > MOVE_IN_MAX_LOCATION_ACCURACY_METRES) {
    return {
      ...base,
      result: "PROXIMITY_FAILED_ACCURACY",
      reason: "ACCURACY_ABOVE_MAX",
    };
  }

  // 4. Distance.
  const distance = calculateDistanceMetres(
    { latitude: input.deviceLatitude, longitude: input.deviceLongitude },
    { latitude: input.propertyLatitude, longitude: input.propertyLongitude },
  );
  if (distance === null) {
    return { ...base, result: "PROXIMITY_FAILED_ACCURACY", reason: "DISTANCE_UNCOMPUTABLE" };
  }

  const radius = effectiveRadiusMetres(
    input.reportedAccuracyMetres,
    usability.uncertaintyMetres,
  );

  return {
    algorithmVersion: PROXIMITY_ALGORITHM_VERSION,
    distanceMetres: distance,
    effectiveRadiusMetres: radius,
    result: distance <= radius ? "PROXIMITY_PASSED" : "PROXIMITY_FAILED_DISTANCE",
    reason: distance <= radius ? "WITHIN_EFFECTIVE_RADIUS" : "OUTSIDE_EFFECTIVE_RADIUS",
  };
}

// ── Renter-facing copy ─────────────────────────────────────────────────────

/**
 * What the renter is told. Factual, actionable, and deliberately free of the
 * trust lexicon — no "verified", "certified", "official", "guaranteed",
 * "tamper-proof". These say what happened and what to do next, and never claim
 * the check proves presence.
 *
 * Note what is absent: no distance, no accuracy, no radius, no coordinates.
 * Those are internal provenance, not user-facing detail.
 */
export function proximityMessage(result: ProximityResult): string {
  switch (result) {
    case "PROXIMITY_PASSED":
      return "Location check passed. Your device is close enough to the property to start.";
    case "PROXIMITY_FAILED_ACCURACY":
      return "Your current location is too imprecise. Try moving near a window and check again.";
    case "PROXIMITY_FAILED_DISTANCE":
      return "You appear to be away from the property. Move-In capture works while you're there.";
    case "PROXIMITY_PERMISSION_DENIED":
      return "Accqui needs your device location to check you're at the property. You can allow it in your browser settings and try again.";
    case "PROXIMITY_NO_PROPERTY_ANCHOR":
      return "We don't have a precise enough location on file for this property yet, so we can't run the check. Get in touch and we'll sort it.";
    case "PROXIMITY_SESSION_EXPIRED":
      return "Your capture session has ended. Check your location again to carry on.";
  }
}
