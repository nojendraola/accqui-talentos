// PropertyJurisdiction — resolved ONCE at property creation, persisted on the
// property, and never re-inferred inside a downstream feature.
//
// Why this is a domain concept rather than a string check: UK renting law
// diverges by jurisdiction (deposit protection, prescribed information, notice
// regimes all differ between England, Wales, Scotland and Northern Ireland).
// Phase 1 supports ENGLAND ONLY. Adding a jurisdiction later must be a
// deliberate product decision in one place — this file plus one CHECK in SQL —
// not an accident of a downstream conditional.
//
// country_code ('GB') and jurisdiction ('ENGLAND') are different things and are
// stored separately. All four UK nations are country_code 'GB'.
//
// Pure module: no I/O, no Supabase, no provider SDK. Safe to unit test.

import type { ResolvedAddress } from "@/lib/address/types";

/** Jurisdictions the product can serve. Phase 1 accepts ENGLAND only. */
export const SUPPORTED_JURISDICTIONS = ["ENGLAND"] as const;
export type PropertyJurisdiction = (typeof SUPPORTED_JURISDICTIONS)[number];

/** Every UK jurisdiction we can NAME, including ones we do not yet serve. */
export const KNOWN_JURISDICTIONS = [
  "ENGLAND",
  "SCOTLAND",
  "WALES",
  "NORTHERN_IRELAND",
] as const;
export type KnownJurisdiction = (typeof KNOWN_JURISDICTIONS)[number];

export type JurisdictionOutcome =
  | { kind: "SUPPORTED_ENGLAND"; jurisdiction: "ENGLAND" }
  | { kind: "UNSUPPORTED_JURISDICTION"; jurisdiction: KnownJurisdiction }
  | { kind: "JURISDICTION_UNRESOLVED"; reason: string };

/**
 * Map the provider's country string to a jurisdiction we recognise.
 *
 * Deliberately strict: we match known nation names and nothing else. An
 * unrecognised, empty or absent value returns null, which the resolver turns
 * into JURISDICTION_UNRESOLVED. We never fall back to parsing a free-form
 * address line — a street called "Scotland Road" is in England, and a postcode
 * prefix is a weaker signal than the provider's own nation field.
 */
export function parseProviderCountry(
  raw: string | null | undefined,
): KnownJurisdiction | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (v === "england") return "ENGLAND";
  if (v === "scotland") return "SCOTLAND";
  if (v === "wales" || v === "cymru") return "WALES";
  if (v === "northern ireland" || v === "n ireland") return "NORTHERN_IRELAND";
  return null;
}

/**
 * The resolver. Its only current responsibility is: is this address in England?
 *
 * Fails CLOSED. If we cannot establish jurisdiction from trustworthy provider
 * metadata, the caller must not create an England-enabled property — it returns
 * JURISDICTION_UNRESOLVED and the property is refused, rather than silently
 * defaulting to ENGLAND.
 */
export function resolveJurisdiction(
  address: Pick<ResolvedAddress, "providerCountry" | "countryCode">,
): JurisdictionOutcome {
  if (address.countryCode !== "GB") {
    return {
      kind: "JURISDICTION_UNRESOLVED",
      reason: `unsupported country_code ${address.countryCode}`,
    };
  }

  const parsed = parseProviderCountry(address.providerCountry);
  if (parsed === null) {
    return {
      kind: "JURISDICTION_UNRESOLVED",
      reason: "provider did not return a recognised country",
    };
  }
  if (parsed === "ENGLAND") {
    return { kind: "SUPPORTED_ENGLAND", jurisdiction: "ENGLAND" };
  }
  return { kind: "UNSUPPORTED_JURISDICTION", jurisdiction: parsed };
}

/** True iff a jurisdiction is one Phase 1 will create properties for. */
export function isSupportedJurisdiction(
  value: string,
): value is PropertyJurisdiction {
  return (SUPPORTED_JURISDICTIONS as readonly string[]).includes(value);
}

const JURISDICTION_LABEL: Record<KnownJurisdiction, string> = {
  ENGLAND: "England",
  SCOTLAND: "Scotland",
  WALES: "Wales",
  NORTHERN_IRELAND: "Northern Ireland",
};

/**
 * User-facing explanation. Calm and factual; states the current limit without
 * implying it is permanent, and without any of the trust-lexicon vocabulary the
 * release gate bans.
 */
export function jurisdictionMessage(outcome: JurisdictionOutcome): string {
  switch (outcome.kind) {
    case "SUPPORTED_ENGLAND":
      return "";
    case "UNSUPPORTED_JURISDICTION":
      return `Accqui Move-In is currently available for properties in England. This address is in ${JURISDICTION_LABEL[outcome.jurisdiction]}.`;
    case "JURISDICTION_UNRESOLVED":
      return "We couldn't confirm where this property sits. Accqui Move-In is currently available for properties in England.";
  }
}
