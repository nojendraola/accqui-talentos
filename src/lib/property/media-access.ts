// Who may read property evidence. Pure module: no I/O.
//
// ── PHASE 1 RULE: THE UPLOADER, AND NOBODY ELSE ────────────────────────────
// Both SHARED and PRIVATE raw media are readable only by the occupancy that
// captured them, and for PRIVATE media that occupancy must also be the pinned
// subject.
//
// This is deliberately stricter than the eventual product. Housemates can
// already see from the dashboard that a room was worked on; handing them the
// photograph is a much larger disclosure — these are pictures of the inside of
// someone's home, and a shared kitchen shot routinely catches a bedroom door,
// a letter on a table, a person. Shared-evidence visibility needs its own
// temporal rule and its own review, and it is not required by anything the
// current UI does.
//
// Widening this later is a one-line change. Un-disclosing a photograph somebody
// has already seen is not possible at all, which is the whole reason to start
// closed.

import type { RoomScope } from "./media";

/** The pinned privacy facts of one media row, as stored. */
export interface MediaSubject {
  /** The occupancy that captured it. */
  capturedByOccupancyId: string;
  roomScopeSnapshot: RoomScope;
  /** Pinned at INSERT for PRIVATE rooms; null for SHARED. */
  subjectOccupancyId: string | null;
  status: string;
}

/** The occupancies the reader holds at this property. */
export interface MediaReader {
  occupancyIds: readonly string[];
}

export type MediaReadDecision =
  | { ok: true }
  | {
      ok: false;
      code:
        | "NOT_AN_OCCUPANT"
        | "NOT_THE_UPLOADER"
        | "NOT_THE_SUBJECT"
        | "NOT_READABLE_STATUS";
    };

/**
 * May this reader fetch the raw bytes of this media item?
 *
 * Note what is NOT consulted: the current `property_rooms.scope`, the current
 * room assignment, the current housemate list, or the tenancy. Privacy was
 * pinned when the evidence was created and is read back from the row —
 * recomputing it from today's state is exactly how a bedroom reassignment would
 * silently expose last year's photographs.
 */
export function canReadPropertyMedia(
  media: MediaSubject,
  reader: MediaReader,
): MediaReadDecision {
  if (reader.occupancyIds.length === 0) {
    return { ok: false, code: "NOT_AN_OCCUPANT" };
  }

  // Only committed evidence is readable. A PENDING_UPLOAD row has no verified
  // bytes behind it, and a QUARANTINED or PURGED one must not be served.
  if (media.status !== "READY") {
    return { ok: false, code: "NOT_READABLE_STATUS" };
  }

  const held = new Set(reader.occupancyIds);

  if (!held.has(media.capturedByOccupancyId)) {
    return { ok: false, code: "NOT_THE_UPLOADER" };
  }

  // For a private room the reader must ALSO be the pinned subject. In practice
  // the uploader of a private-room photo IS the subject, so this is a
  // belt-and-braces check against a future path that lets someone else capture
  // into a private room.
  if (media.roomScopeSnapshot === "PRIVATE") {
    if (media.subjectOccupancyId === null || !held.has(media.subjectOccupancyId)) {
      return { ok: false, code: "NOT_THE_SUBJECT" };
    }
  }

  return { ok: true };
}

/** How long a minted read URL lives. Short: it is a view, not a distribution. */
export const PROPERTY_MEDIA_READ_URL_TTL_SECONDS = 300;

// ── DERIVATIVES ────────────────────────────────────────────────────────────
//
// Derivatives are generated files. Some exist so a PERSON can glance at the
// evidence; some exist so a MACHINE can decode it. Those are different
// disclosures and the difference has to be structural, because both sit in the
// same bucket next to the same original.
//
// The database can express half of it: 0034 narrows the
// `property_media_derivatives` SELECT policy to POSTER. It cannot express the
// other half, because 0031 put the PHOTO derivatives on `property_media` itself
// as plain columns and Postgres has no column-level RLS. So the byte-read rule
// lives here, and this enum is the whole of it — a caller cannot ask for "the
// object at this path", only for a KIND the guard has approved.

/**
 * Every derivative a caller may name.
 *
 * Adding a member is a deliberate act with a privacy consequence. The two
 * INTERNAL kinds are the reason this type exists at all.
 */
export const EVIDENCE_DERIVATIVE_KINDS = [
  "PHOTO_THUMBNAIL",
  "PHOTO_ANALYSIS",
  "VIDEO_POSTER",
  "VIDEO_ANALYSIS",
] as const;

export type EvidenceDerivativeKind = (typeof EVIDENCE_DERIVATIVE_KINDS)[number];

/**
 * Which kinds a BROWSER may ever receive a signed read for.
 *
 * PHOTO_ANALYSIS is a 1600 px image of the inside of someone's home and
 * VIDEO_ANALYSIS is a second playable rendering of their walkthrough. Neither is
 * shown anywhere in the product; both exist for processing. A renter who wants
 * to look at their evidence has the original.
 */
const BROWSER_READABLE: ReadonlySet<EvidenceDerivativeKind> = new Set([
  "PHOTO_THUMBNAIL",
  "VIDEO_POSTER",
]);

export function isBrowserReadableDerivative(kind: unknown): kind is EvidenceDerivativeKind {
  return typeof kind === "string" && BROWSER_READABLE.has(kind as EvidenceDerivativeKind);
}

export type DerivativeReadDecision =
  | { ok: true }
  | {
      ok: false;
      code:
        | "UNKNOWN_DERIVATIVE_KIND"
        | "INTERNAL_DERIVATIVE"
        | "DERIVATIVE_NOT_READY"
        | "NOT_AN_OCCUPANT"
        | "NOT_THE_UPLOADER"
        | "NOT_THE_SUBJECT"
        | "NOT_READABLE_STATUS";
    };

/**
 * May this reader fetch the bytes of this derivative?
 *
 * Fails closed at every step, and deliberately checks in this order:
 *
 *   1. is the kind one we recognise at all      — an unknown string is not a
 *                                                 "maybe", it is a bug or an attack
 *   2. is the kind browser-facing               — before any lookup, so an
 *                                                 internal kind cannot even be probed
 *   3. is the derivative itself current         — READY only
 *   4. does the reader own the ORIGINAL         — the derivative inherits the
 *                                                 original's audience, never widens it
 *
 * Step 4 delegates to `canReadPropertyMedia` rather than restating the rule.
 * A derivative that could be read by someone who cannot read its original would
 * be a second, weaker access path to the same footage.
 */
export function canReadEvidenceDerivative(
  kind: unknown,
  derivativeStatus: string | null,
  media: MediaSubject,
  reader: MediaReader,
): DerivativeReadDecision {
  if (typeof kind !== "string" || !(EVIDENCE_DERIVATIVE_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, code: "UNKNOWN_DERIVATIVE_KIND" };
  }
  if (!BROWSER_READABLE.has(kind as EvidenceDerivativeKind)) {
    return { ok: false, code: "INTERNAL_DERIVATIVE" };
  }
  // 'READY' is the live vocabulary for both derivative systems: 0033's
  // property_media_derivatives.status and 0031's property_media.derivative_status.
  if (derivativeStatus !== "READY") {
    return { ok: false, code: "DERIVATIVE_NOT_READY" };
  }
  const original = canReadPropertyMedia(media, reader);
  if (!original.ok) return original;
  return { ok: true };
}
