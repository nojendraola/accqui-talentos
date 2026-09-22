// Whether this build is the LIVE ticketing site, and how one ticket is labelled.
//
// ── ONE SETTING, NOT TWO ────────────────────────────────────────────────────
// Customer copy ("test ticket", "not valid for entry", "development preview")
// is decided by the SAME build setting that decides which tickets the scanner
// accepts: scannerTrustDomain(). A production build whose scanner expects
// PRODUCTION credentials is live; hosted staging (a production build with
// NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN=DEVELOPMENT), local dev and CI are
// not. Deriving the copy from a separate flag would let the page say "valid"
// while the door says "untrusted", or the reverse.
//
// Both values are read as LITERAL `process.env.X` expressions in the default
// below because Next inlines them at BUILD time. The runtime image does not
// carry NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN (it is a builder-stage ENV in
// the Dockerfile), so reading it dynamically from `process.env` at request time
// would find nothing and call hosted staging live.

import { scannerTrustDomain } from "./scanner/verify-credential";

export type LiveTicketingEnv = {
  readonly NODE_ENV?: string | undefined;
  readonly NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN?: string | undefined;
};

export function isLiveTicketing(
  env: LiveTicketingEnv = {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN: process.env.NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN,
  },
): boolean {
  return env.NODE_ENV === "production"
    && scannerTrustDomain({
      nodeEnv: env.NODE_ENV,
      stagingTrustDomain: env.NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN,
    }) === "PRODUCTION";
}

/**
 * The words shown with ONE issued ticket's code, from that ticket's own trust
 * domain — never from the site. Only a PRODUCTION ticket is a real ticket; any
 * other domain (DEVELOPMENT, or a value this build does not know) is a test
 * ticket and not valid for entry, even on the live site. This matches the
 * booking service's own per-ticket `label`.
 */
export function ticketCodeLabels(trustDomain: string, reference: string): {
  caption: string | null;
  ariaLabel: string;
} {
  if (trustDomain === "PRODUCTION") {
    return { caption: null, ariaLabel: `Ticket code for ticket ${reference}.` };
  }
  return {
    caption: "Test ticket · development key · not valid for entry",
    ariaLabel: `Test ticket code for ticket ${reference}. Signed with a development key; not valid for entry.`,
  };
}

/**
 * The ticket email's subject prefix. Empty only when this is the live site AND
 * the service reports that every ticket in the message is PRODUCTION; anything
 * else, including a missing or unknown value, is marked "[TEST] ".
 */
export function ticketEmailLabel(input: { live: boolean; ticketsTrustDomain: unknown }): string {
  return input.live && input.ticketsTrustDomain === "PRODUCTION" ? "" : "[TEST] ";
}
