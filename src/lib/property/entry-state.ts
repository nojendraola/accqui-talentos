// The Move-In entry state, as a type.
//
// Pure, and deliberately in its own module: `entry-actions.ts` is a "use server"
// file, where every export becomes a callable action reference — a re-exported
// TYPE there compiles to a runtime identifier that does not exist, which is a
// 500 on any page importing it. Learned the hard way on the AI actions file.
//
// A discriminated union rather than a bag of optional fields, so the hub cannot
// render "Continue" without an inspection id: the state that has the button is
// the only state that carries it.

export type MoveInEntryState =
  | { kind: "SIGNED_OUT" }
  /** The property-first product is in founder beta and this is not that person. */
  | { kind: "NOT_IN_BETA" }
  /** No home set up yet. */
  | { kind: "NO_PROPERTY" }
  /** A home exists, no live Move-In yet. */
  | {
      kind: "NO_INSPECTION";
      propertyId: string;
      propertyLabel: string;
      roomCount: number;
    }
  /** A live Move-In to carry on with. */
  | {
      kind: "IN_PROGRESS";
      propertyId: string;
      propertyLabel: string;
      inspectionId: string;
      windowEndsAt: string;
    };

/**
 * "You have until 4 September to finish this." — the renter-facing end of the
 * inspection window.
 *
 * The WINDOW is a security bound (0029 caps it at 90 days) but the DATE is just
 * a deadline, and a deadline is useful. What is never shown is the ceiling
 * itself, or how it was derived.
 */
export function formatWindowEnd(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
