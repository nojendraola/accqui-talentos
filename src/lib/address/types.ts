// Provider-agnostic address types.
//
// ZERO imports on purpose: this file is the seam between "whatever address
// provider we happen to use" and the property domain. Nothing here may name
// Ideal Postcodes, and nothing in the property domain may reach past it.
//
// The split that matters:
//   - ResolvedAddress is the SERVER-SIDE record. It carries coordinates and is
//     never serialised to a browser.
//   - AddressChoice is the BROWSER-SAFE projection. It carries no coordinates,
//     because the browser must never see or supply a trusted property anchor.

/** How good a coordinate fix is, as WE classify it from provider metadata. */
export type CoordinateQuality =
  | "ROOFTOP"
  | "APPROXIMATE"
  | "POSTCODE_CENTROID"
  | "NONE";

/**
 * A full address record as resolved server-side from the provider.
 * SERVER ONLY — never return this shape from a public route handler.
 */
export interface ResolvedAddress {
  /** Stable per-address id from the provider, used to re-select server-side. */
  providerAddressId: string;
  provider: string;

  line1: string;
  line2: string | null;
  postTown: string | null;
  postcode: string;

  /** Normalised, human-readable single line — this is property identity. */
  normalizedAddress: string;

  /** ISO 3166-1 alpha-2 for the state. "GB" for the whole UK. */
  countryCode: string;
  /**
   * The provider's country/nation string, verbatim and untrusted
   * ("England", "Scotland", "Wales", "Northern Ireland", or absent).
   * The jurisdiction resolver interprets this; nothing else may.
   */
  providerCountry: string | null;

  /** Absent for many addresses — its absence must never invalidate a property. */
  uprn: string | null;

  latitude: number | null;
  longitude: number | null;
  coordinateQuality: CoordinateQuality;
  /** Free-text provenance for the coordinate, for later audit. */
  coordinateSource: string | null;
}

/**
 * The browser-safe projection. Deliberately carries NO latitude/longitude and
 * no country/jurisdiction verdict — only enough to render a picker and send
 * back an opaque selection.
 */
export interface AddressChoice {
  /** Opaque to the browser; the server re-resolves the full record from it. */
  id: string;
  full: string;
  line1: string;
  town: string;
  postcode: string;
}

export type AddressLookupOutcome =
  | { kind: "ok"; addresses: ResolvedAddress[] }
  | { kind: "not_found" }
  | { kind: "not_configured" }
  | { kind: "provider_error"; reason: string };

/**
 * The seam. Implementations live in this directory and are the ONLY modules
 * permitted to know a provider's field names or wire format.
 */
export interface AddressProvider {
  readonly name: string;
  isConfigured(): boolean;
  /** Look up every address at a postcode. */
  lookupByPostcode(
    postcode: string,
    signal?: AbortSignal,
  ): Promise<AddressLookupOutcome>;
}

/**
 * Strip a resolved address down to what a browser may see.
 *
 * `full` is deliberately line1 + line2 only — the pre-existing GET /api/address
 * contract that the waitlist review flow already renders. It is NOT
 * normalizedAddress (which also carries town and postcode); changing it would
 * silently alter that flow's display. Only `id` is additive.
 */
export function toAddressChoice(a: ResolvedAddress): AddressChoice {
  return {
    id: a.providerAddressId,
    full: [a.line1, a.line2].filter(Boolean).join(", "),
    line1: a.line1,
    town: a.postTown ?? "",
    postcode: a.postcode,
  };
}

/** Basic UK postcode shape — enough to reject junk before an upstream call. */
export const UK_POSTCODE_RE = /^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/;

export function normalisePostcode(raw: string): string {
  return (raw ?? "").replace(/\s+/g, "").toUpperCase();
}
